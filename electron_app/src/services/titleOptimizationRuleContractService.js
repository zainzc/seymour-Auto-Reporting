function normalizeText(value) {
  return value == null ? '' : String(value).replace(/\s+/g, ' ').trim();
}

function normalizedKey(value) {
  return normalizeText(value).toLocaleLowerCase('en-US');
}

function completedDisposition(aiResult = {}) {
  if (Array.isArray(aiResult?.blockingIssues) && aiResult.blockingIssues.length) return false;
  const disposition = normalizeText(aiResult?.finalDisposition).toUpperCase();
  return disposition ? disposition === 'COMPLETED' : normalizedKey(aiResult?.titleReviewStatus) === 'completed';
}

function containsTerm(title, term) {
  const escaped = normalizeText(term).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  return Boolean(escaped && new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i').test(normalizeText(title)));
}

function suppliedEvidenceIds(promptArtifact = {}) {
  const listing = promptArtifact?.userPayload?.resolvedListing || {};
  const evidenceSources = listing.categoryPriorityEvidenceSources || [];
  const all = new Set(evidenceSources.map(item => normalizeText(item?.id)).filter(Boolean));
  const fitment = new Set();
  for (const row of listing.titleFitmentCandidates?.eligibleCandidates || []) {
    const id = normalizeText(row?.id);
    if (id) {
      all.add(id);
      fitment.add(id);
    }
    for (const sourceRow of row?.sourceRows || []) {
      const sourceRowId = normalizeText(sourceRow?.id);
      if (sourceRowId) {
        all.add(sourceRowId);
        fitment.add(sourceRowId);
      }
    }
  }
  for (const item of promptArtifact?.userPayload?.requiredDecisionCoverage?.explicitSideEvidence || []) {
    const id = normalizeText(item?.id);
    if (id) all.add(id);
  }
  return { all, fitment };
}

function validateTitleRuleContract({ aiResult = {}, sourceResolution = {}, ruleResolution = {}, promptArtifact = {}, candidateTitle = '' } = {}) {
  const checks = [];
  const violations = [];
  const fail = (checkId, message, relatedConfigIds = []) => {
    const check = { checkId, status: 'BLOCK', message, relatedConfigIds };
    checks.push(check);
    violations.push(check);
  };
  const pass = (checkId, message) => checks.push({ checkId, status: 'PASS', message, relatedConfigIds: [] });
  const warn = (checkId, message) => checks.push({ checkId, status: 'WARN', message, relatedConfigIds: [] });
  const existingTitle = normalizeText(promptArtifact?.userPayload?.existingTitle?.currentTitle ||
    sourceResolution?.resolved?.fields?.title?.resolvedValue);
  const contractSupplied = ['materialRestrictions', 'restrictedTermDecisions', 'titleSegments', 'ruleSelfAudit']
    .some(key => Object.prototype.hasOwnProperty.call(aiResult, key));
  if (!contractSupplied) return { passed: violations.length === 0, checks, violations, skipped: true };

  const evidenceIds = suppliedEvidenceIds(promptArtifact);
  const decisions = new Map((aiResult.restrictedTermDecisions || [])
    .map(item => [normalizedKey(item?.term), item]));

  for (const rule of ruleResolution?.restrictedTerms?.rules || []) {
    const term = normalizeText(rule?.term);
    if (!term) continue;
    const used = containsTerm(candidateTitle, term);
    const decision = decisions.get(normalizedKey(term));
    if (rule.ruleType === 'must-preserve' && containsTerm(existingTitle, term) && !used &&
        completedDisposition(aiResult)) {
      warn('restricted-term-preservation', `AI disposition removed configured must-preserve term ${term}.`);
    }
    if (!used) {
      if (decision?.used === true) warn('restricted-term-use-mismatch', `Restricted Term ${term} was reported as used but is absent from the assembled title.`);
      continue;
    }
    if (['never-introduce', 'remove-noise'].includes(rule.ruleType)) {
      fail('restricted-term-prohibited', `Restricted Term ${term} is not allowed in the generated title.`, [rule.id].filter(Boolean));
      continue;
    }
    if (rule.ruleType === 'requires-authorization') {
      const source = normalizeText(decision?.source);
      const evidence = normalizeText(decision?.evidence);
      const evidenceVerified = decision?.evidenceVerified === true || decision?.authorized === true;
      if (source && !evidenceIds.all.has(source)) {
        fail('restricted-term-authorization', `AI Evidence Check cited an unknown evidence ID for ${term}.`, [rule.id].filter(Boolean));
        continue;
      }
      if (decision?.used !== true || !evidenceVerified || !source || !evidence) {
        fail('restricted-term-authorization', `AI Evidence Check could not verify ${term} from a cited supplied listing source.`, [rule.id].filter(Boolean));
        continue;
      }
    }
    if (!decision || decision.used !== true) {
      warn('restricted-term-decision-missing', `Restricted Term ${term} appears in the title without duplicate AI audit metadata.`);
    }
    pass('restricted-term-decision', `Restricted Term ${term} decision is consistent with the title.`);
  }

  for (const restriction of aiResult.materialRestrictions || []) {
    const rowIds = Array.isArray(restriction?.evidenceIds)
      ? restriction.evidenceIds.map(normalizeText).filter(Boolean)
      : (restriction?.sourceRowIds || []).map(normalizeText).filter(Boolean);
    const invalidIds = rowIds.filter(id => !evidenceIds.all.has(id));
    if (invalidIds.length) {
      warn('material-restriction-citation', `Material restriction cites unknown source rows: ${invalidIds.join(', ')}.`);
    }
    const disposition = normalizeText(restriction?.disposition) || ({
      included: 'INCLUDED_MATERIAL',
      'omitted-safe': restriction?.material === true ? 'INVALID_MATERIAL_OMISSION' : 'OMITTED_NONMATERIAL_SAFE',
      'needs-review': 'NEEDS_REVIEW_MATERIAL',
      'not-applicable-to-selected-application': 'NOT_APPLICABLE'
    }[normalizeText(restriction?.titleTreatment)] || '');
    const canonicalDisposition = ({
      INCLUDED: 'INCLUDED_MATERIAL',
      SAFE_TO_OMIT: 'OMITTED_NONMATERIAL_SAFE',
      BLOCKING: 'NEEDS_REVIEW_MATERIAL'
    }[disposition] || disposition);
    if (canonicalDisposition === 'OMITTED_NONMATERIAL_SAFE' &&
        restriction?.appliesToAdvertisedTitle === true &&
        normalizeText(restriction?.buyerSelectionImpact) === 'CHANGES_SELECTION') {
      warn('material-safe-omission-contradiction',
        `AI marked buyer-selection detail ${normalizeText(restriction.detail)} safe to omit; finalDisposition remains authoritative.`);
    }
    if (canonicalDisposition === 'INVALID_MATERIAL_OMISSION') {
      warn('material-safe-omission-contradiction', `AI marked buyer-selection detail ${normalizeText(restriction.detail)} safe to omit; finalDisposition remains authoritative.`);
    } else if (canonicalDisposition === 'OMITTED_NONMATERIAL_SAFE') {
      const reason = normalizeText(restriction.omissionReason);
      if (!reason) {
        warn('material-restriction-omission-rationale', `Safe omission of ${normalizeText(restriction.detail)} has no explanation.`);
      } else {
        pass('material-restriction-safe-omission', `AI marked ${normalizeText(restriction.detail)} safe to omit: ${reason}`);
      }
    }
    if (canonicalDisposition === 'NEEDS_REVIEW_MATERIAL' &&
        completedDisposition(aiResult)) {
      warn('material-decision-contradiction', `AI returned Completed while material detail ${normalizeText(restriction.detail)} has needs-review treatment; finalDisposition remains authoritative.`);
    }
    if (canonicalDisposition === 'INCLUDED_MATERIAL') {
      pass('material-detail-included', `AI marked ${normalizeText(restriction.detail)} as included.`);
    }
  }

  const segments = Array.isArray(aiResult.titleSegments) ? aiResult.titleSegments : [];
  const completed = completedDisposition(aiResult);
  if (completed && segments.length === 0) {
    warn('title-segments-missing', 'Completed output is missing the optional title segment decisions.');
  }
  if (segments.length) {
    for (const segment of segments) {
      const ids = Array.isArray(segment?.evidenceIds) ? segment.evidenceIds.map(normalizeText).filter(Boolean) : [];
      const invalidIds = ids.filter(id => !evidenceIds.all.has(id));
      if (invalidIds.length) {
        fail('title-segment-evidence', `Title segment ${normalizeText(segment?.key)} cites unknown evidence: ${invalidIds.join(', ')}.`);
      }
      if (segment?.selection === 'REQUIRED' && !normalizeText(segment?.value)) {
        fail('required-title-segment', `Required title segment ${normalizeText(segment?.key)} is empty.`);
      }
      if (segment?.selection === 'REQUIRED' && segment?.removable === true) {
        fail('required-title-segment-removable', `Required title segment ${normalizeText(segment?.key)} cannot be removable.`);
      }
    }
    const reconstructed = normalizeText(segments.map(segment => normalizeText(segment?.value)).filter(Boolean).join(' '));
    const exactReconstruction = reconstructed === normalizeText(candidateTitle);
    if (!exactReconstruction) {
      warn('title-segment-reconstruction', 'Returned title segments do not reconstruct the generated title exactly.');
    } else {
      pass('title-segment-reconstruction', 'Returned title segments reconstruct the generated title.');
    }
    const configuredSegments = ruleResolution?.titleStructure?.selected?.segments || [];
    const configuredKeys = configuredSegments
      .map(segment => normalizeText(segment?.key)).filter(key => key && key !== 'sku');
    if (configuredSegments.length) configuredKeys.push('sku');
    if (configuredKeys.length) {
      let previousIndex = -1;
      const invalidOrder = segments.some(segment => {
        const index = configuredKeys.indexOf(normalizeText(segment?.key), previousIndex + 1);
        if (index < 0 || index <= previousIndex) return true;
        previousIndex = index;
        return false;
      });
      if (invalidOrder) {
        const message = 'Returned title segments do not follow the configured Title Structure order.';
        warn('title-segment-order', `${message} Runtime assembly uses the configured order.`);
      } else {
        pass('title-segment-order', 'Returned title segments follow the configured Title Structure order.');
      }
    }
  }

  const calculatedTitle = normalizeText(aiResult.calculatedTitle);
  const calculatedComparisonTitle = aiResult?.titleStructureAssembly?.omittedForLength?.length
    ? normalizeText(aiResult.titleStructureAssembly.preTrimTitle)
    : normalizeText(candidateTitle);
  if (calculatedTitle && calculatedTitle !== calculatedComparisonTitle) {
    warn('calculated-title-mismatch', 'AI calculatedTitle does not match the title assembled by runtime; runtime assembly remains authoritative.');
  }
  if (calculatedTitle && Number.isInteger(aiResult.calculatedCharacterCount) &&
      aiResult.calculatedCharacterCount !== calculatedTitle.length) {
    warn('calculated-character-count', `AI calculatedCharacterCount ${aiResult.calculatedCharacterCount} does not match ${calculatedTitle.length}; runtime character counting remains authoritative.`);
  }

  const configuredCategoryDetails = (ruleResolution?.categoryRules || [])
    .flatMap(entry => entry?.priorityDetails || entry?.rule?.priorityDetails || [])
    .map(normalizeText).filter(Boolean);
  const categoryDecisions = Array.isArray(aiResult.categoryPriorityDetails)
    ? aiResult.categoryPriorityDetails : [];
  for (const detail of configuredCategoryDetails) {
    const matching = categoryDecisions.filter(item => normalizedKey(item?.detail) === normalizedKey(detail));
    const used = containsTerm(candidateTitle, detail);
    if (!used) continue;
    const deterministicPart = ruleResolution?.deterministicTitlePart;
    if (normalizeText(deterministicPart?.source).startsWith('prefixRule.') &&
        containsTerm(deterministicPart?.value, detail)) {
      pass('category-detail-prefix-authority', `Category Rule detail ${detail} is supported by the deterministic Prefix Rule part.`);
      continue;
    }
    if (matching.length !== 1) {
      warn('category-detail-decision-count', `AI did not return exactly one decision for Category Rule detail ${detail}.`);
      continue;
    }
    const decision = matching[0];
    if (decision.verified !== true) {
      warn('category-detail-unverified-use', `AI marked Category Rule detail ${detail} unverified although it appears in the title.`);
      continue;
    }
    if (decision.verified === true) {
      const source = normalizeText(decision.source);
      const evidence = normalizeText(decision.evidence);
      if (source && !evidenceIds.all.has(source)) {
        fail('category-detail-citation', `Category Rule detail ${detail} cites an unknown evidence ID.`);
        continue;
      }
      if (!source || !evidence) {
        warn('category-detail-citation', `Category Rule detail ${detail} has incomplete evidence metadata.`);
        continue;
      }
    }
    pass('category-detail-decision', `Category Rule detail ${detail} decision is consistent with supplied evidence.`);
  }

  const audit = aiResult.ruleSelfAudit;
  const retainedExisting = normalizeText(aiResult.titleAction).toUpperCase() === 'RETAIN_EXISTING';
  if (completed && !audit) {
    warn('rule-self-audit-missing', 'Completed output is missing the rule self-audit.');
  }
  if (audit && completed) {
    if (audit.structureFollowed !== true) warn('structure-self-audit', retainedExisting
      ? 'AI retained the existing title and reported a structure variance.'
      : 'AI reported that the selected Title Structure was not followed.');
    if (audit.unresolvedSourceConflict === true) {
      warn('source-conflict-self-audit', 'AI returned Completed while its self-audit reports a source conflict; finalDisposition remains authoritative.');
    }
    if (audit.unsupportedClaim === true) {
      if (aiResult?.titleStructureAssembly?.convertedFromRetain === true) {
        fail('unsupported-reconstructed-retain',
          'Runtime reconstructed a retained title while the AI reported an unsupported claim.');
      } else {
        warn('unsupported-claim-self-audit', 'AI returned Completed while its self-audit reports an unsupported claim; finalDisposition remains authoritative.');
      }
    }
  }

  return { passed: violations.length === 0, checks, violations, skipped: false };
}

module.exports = {
  validateTitleRuleContract
};

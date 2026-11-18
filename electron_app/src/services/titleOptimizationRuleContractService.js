const { represents } = require('./titleOptimizationRepresentationService');
const { applyConfiguredTerminology, resolveTerminologyRenderingRules } = require('./titleOptimizationTitleAssemblyService');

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

function termUsedOutsideLongerMatches(title, term, longerTerms = []) {
  let remainder = normalizeText(title);
  for (const longerTerm of longerTerms) {
    const escaped = normalizeText(longerTerm).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    if (escaped) remainder = remainder.replace(new RegExp(`(?:^|[^a-z0-9])${escaped}(?=$|[^a-z0-9])`, 'gi'), ' ');
  }
  return containsTerm(remainder, term);
}

function approvedEquivalentTerms(term, ruleResolution = {}) {
  const key = normalizedKey(term);
  const terms = new Set([normalizeText(term)]);
  for (const rule of ruleResolution?.terminologyRules || []) {
    const pair = [normalizeText(rule?.sourceTerm), normalizeText(rule?.replacementTerm)].filter(Boolean);
    if (pair.some(value => normalizedKey(value) === key)) pair.forEach(value => terms.add(value));
  }
  for (const rule of ruleResolution?.synonyms || ruleResolution?.synonymRules || []) {
    const group = [normalizeText(rule?.primaryTerm), ...(rule?.synonyms || []).map(normalizeText)].filter(Boolean);
    if (group.some(value => normalizedKey(value) === key)) group.forEach(value => terms.add(value));
  }
  return [...terms];
}

function evidenceSupportsConfiguredTerm(evidence, term, ruleResolution = {}) {
  return approvedEquivalentTerms(term, ruleResolution).some(value => containsTerm(evidence, value));
}

function suppliedEvidenceIds(promptArtifact = {}) {
  const listing = promptArtifact?.userPayload?.resolvedListing || {};
  const evidenceSources = listing.categoryPriorityEvidenceSources || [];
  const all = new Set(evidenceSources.map(item => normalizeText(item?.id)).filter(Boolean));
  const byId = new Map(evidenceSources.map(item => [normalizeText(item?.id), normalizeText(item?.evidence)]));
  const sourceById = new Map(evidenceSources.map(item => [normalizeText(item?.id), normalizeText(item?.source)]));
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
  return { all, fitment, byId, sourceById };
}

function validateTitleRuleContract({ aiResult = {}, sourceResolution = {}, ruleResolution = {}, promptArtifact = {}, candidateTitle = '' } = {}) {
  ruleResolution = { ...ruleResolution, terminologyRules: resolveTerminologyRenderingRules(
    ruleResolution.terminologyRules || [], aiResult.terminologyDecisions || []) };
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
  const isExistingTitleOnlyEvidence = id => {
    const source = normalizedKey(evidenceIds.sourceById.get(normalizeText(id)));
    const evidence = normalizedKey(evidenceIds.byId.get(normalizeText(id)));
    return source === 'current ebay title' ||
      (evidence && existingTitle && evidence === normalizedKey(existingTitle));
  };
  const decisions = new Map((aiResult.restrictedTermDecisions || [])
    .map(item => [normalizedKey(item?.term), item]));

  const restrictedRules = ruleResolution?.restrictedTerms?.rules || [];
  const matchedRestrictedTerms = restrictedRules.map(rule => normalizeText(rule?.term))
    .filter(term => term && containsTerm(candidateTitle, term));
  for (const rule of restrictedRules) {
    const term = normalizeText(rule?.term);
    if (!term) continue;
    const longerMatchedTerms = matchedRestrictedTerms.filter(other =>
      other.length > term.length && normalizedKey(other).includes(normalizedKey(term)));
    const used = containsTerm(candidateTitle, term) &&
      termUsedOutsideLongerMatches(candidateTitle, term, longerMatchedTerms);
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
      const supportingSegment = (aiResult.titleSegments || []).find(segment =>
        segment?.evidenceVerified === true && containsTerm(normalizeText(segment?.value), term) &&
        (segment?.evidenceIds || []).some(id => {
          const suppliedEvidence = evidenceIds.byId.get(normalizeText(id));
          return suppliedEvidence && !isExistingTitleOnlyEvidence(id) &&
            evidenceSupportsConfiguredTerm(suppliedEvidence, term, ruleResolution);
        }));
      const segmentSource = supportingSegment?.evidenceIds?.find(id => {
        const suppliedEvidence = evidenceIds.byId.get(normalizeText(id));
        return suppliedEvidence && !isExistingTitleOnlyEvidence(id) &&
          evidenceSupportsConfiguredTerm(suppliedEvidence, term, ruleResolution);
      });
      const source = normalizeText(decision?.source || segmentSource);
      const evidence = normalizeText(decision?.evidence || evidenceIds.byId.get(source));
      const evidenceVerified = decision?.evidenceVerified === true || decision?.authorized === true || Boolean(segmentSource);
      if (source && !evidenceIds.all.has(source)) {
        fail('restricted-term-authorization', `AI Evidence Check cited an unknown evidence ID for ${term}.`, [rule.id].filter(Boolean));
        continue;
      }
      if (source && isExistingTitleOnlyEvidence(source)) {
        fail('restricted-term-authorization', `AI Evidence Check cannot authorize ${term} from the existing title alone.`, [rule.id].filter(Boolean));
        continue;
      }
      if (source && !evidenceSupportsConfiguredTerm(evidenceIds.byId.get(source), term, ruleResolution)) {
        fail('restricted-term-authorization',
          `AI Evidence Check source does not support ${term} or an approved configured equivalent.`,
          [rule.id].filter(Boolean));
        continue;
      }
      if (decision?.used !== true || !evidenceVerified || !source || !evidence) {
        if (segmentSource && evidenceVerified && source && evidence) {
          pass('restricted-term-segment-evidence', `Restricted Term ${term} is supported by its verified title segment evidence.`);
          continue;
        }
        fail('restricted-term-authorization', `AI Evidence Check could not verify ${term} from a cited supplied listing source.`, [rule.id].filter(Boolean));
        continue;
      }
    }
    if (!decision || decision.used !== true) {
      warn('restricted-term-decision-missing', `Restricted Term ${term} appears in the title without duplicate AI audit metadata.`);
    }
    pass('restricted-term-decision', `Restricted Term ${term} decision is consistent with the title.`);
  }

  const scopedClaimContract = Array.isArray(aiResult.claimDecisions) && aiResult.claimDecisions.length > 0;
  for (const [qualifierId, decision] of Object.entries(scopedClaimContract ? {} : (aiResult.explicitQualifierDecisions || {}))) {
    if (normalizeText(decision?.disposition).toUpperCase() !== 'INCLUDED') continue;
    const safelyRemovedOptionalReference = decision.projectionRequired === false && decision.titleUnitRefs?.length &&
      decision.titleUnitRefs.every(ref => {
        const unit = (aiResult.titleSegments || []).find(item => item.key === ref.segmentKey)?.contentUnits?.[ref.unitIndex];
        return unit && !normalizeText(unit.text) && unit.required === false;
      });
    if (safelyRemovedOptionalReference) {
      pass('optional-qualifier-removed', `Optional qualifier ${qualifierId} was removed by the configured length policy.`);
      continue;
    }
    const representation = applyConfiguredTerminology(normalizeText(decision?.titleRepresentation),
      resolveTerminologyRenderingRules(ruleResolution.terminologyRules || [], aiResult.terminologyDecisions || []));
    const selectedEquivalent = (aiResult.titleStructureAssembly?.compactedSegments || []).some(item =>
      item.equivalenceAuthority === 'ai' && item.literalInvariantsPreserved === true &&
      (!(decision.titleSegmentKeys || []).length || decision.titleSegmentKeys.includes(item.key)) &&
      represents(item.previousValue, representation) && represents(candidateTitle, item.value));
    if (!representation || !(aiResult.titleSegments || []).some(segment =>
      represents(segment.value, representation)) && !containsTerm(candidateTitle, representation) && !selectedEquivalent) {
      fail('included-qualifier-missing',
        `Included qualifier ${qualifierId}${representation ? ` (${representation})` : ''} is absent from the assembled title.`);
    } else {
      pass('included-qualifier-present', `Included qualifier ${qualifierId} is present in the assembled title.`);
    }
  }

  for (const restriction of scopedClaimContract ? [] : (aiResult.materialRestrictions || [])) {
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
    const configuredSegmentByKey = new Map((ruleResolution?.titleStructure?.selected?.segments || [])
      .map(segment => [normalizeText(segment?.key), segment]));
    for (const segment of segments) {
      const ids = Array.isArray(segment?.evidenceIds) ? segment.evidenceIds.map(normalizeText).filter(Boolean) : [];
      const invalidIds = ids.filter(id => !evidenceIds.all.has(id));
      if (invalidIds.length) {
        fail('title-segment-evidence', `Title segment ${normalizeText(segment?.key)} cites unknown evidence: ${invalidIds.join(', ')}.`);
      }
      if (segment?.selection === 'REQUIRED' && !normalizeText(segment?.value)) {
        const configuredSegment = configuredSegmentByKey.get(normalizeText(segment?.key));
        const configuredLiteral = configuredSegment?.kind === 'literal'
          ? normalizeText(configuredSegment?.label) : '';
        if (configuredLiteral && containsTerm(candidateTitle, configuredLiteral)) {
          pass('configured-literal-present',
            `Configured literal ${configuredLiteral} is present in the final title.`);
        } else {
          fail('required-title-segment', `Required title segment ${normalizeText(segment?.key)} is empty.`);
        }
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
      warn('unsupported-claim-self-audit', aiResult?.titleStructureAssembly?.convertedFromRetain === true
        ? 'Runtime reconstructed the title; the stale AI unsupported-claim self-audit is diagnostic only.'
        : 'AI returned Completed while its self-audit reports an unsupported claim; finalDisposition remains authoritative.');
    }
  }

  return { passed: violations.length === 0, checks, violations, skipped: false };
}

module.exports = {
  validateTitleRuleContract
};

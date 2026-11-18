const LEVELS = ['PREFERRED', 'COMPACT', 'MINIMUM_SAFE'];
const LEVELS_V2 = ['BEST', 'SAFE_FALLBACK'];
const LEVELS_V3 = ['FINAL'];

function text(value) {
  return value == null ? '' : String(value).replace(/\s+/g, ' ').trim();
}

function normalize(value) {
  return text(value).toLocaleLowerCase('en-US');
}

function collectIds(value, ids = new Set()) {
  if (Array.isArray(value)) value.forEach(item => collectIds(item, ids));
  else if (value && typeof value === 'object') {
    if (typeof value.id === 'string' && value.id.trim()) ids.add(value.id.trim());
    Object.values(value).forEach(item => collectIds(item, ids));
  }
  return ids;
}

function suppliedEvidenceIds(promptArtifact = {}) {
  const resolved = promptArtifact?.userPayload?.resolvedListing || {};
  const coverage = promptArtifact?.userPayload?.requiredDecisionCoverage || {};
  const canonicalApplications = promptArtifact?.userPayload?.canonicalListingContext?.vehicle?.eligibleApplications || [];
  const ids = collectIds({
    categoryPriorityEvidenceSources: resolved.categoryPriorityEvidenceSources || [],
    listingNoteEvidence: resolved.listingNoteEvidence || [],
    titleFitmentCandidates: resolved.titleFitmentCandidates || []
  });
  for (const item of coverage.explicitSideEvidence || []) {
    if (text(item.id)) ids.add(text(item.id));
  }
  for (const item of coverage.explicitExistingTitleQualifiers || []) {
    if (text(item.evidenceId)) ids.add(text(item.evidenceId));
  }
  for (const application of coverage.fitmentApplications || []) {
    if (text(application.applicationId)) ids.add(text(application.applicationId));
    for (const row of application.rows || []) if (text(row.id)) ids.add(text(row.id));
  }
  for (const application of canonicalApplications) {
    if (text(application.id)) ids.add(text(application.id));
    for (const id of application.sourceRowIds || []) if (text(id)) ids.add(text(id));
  }
  return ids;
}

function sourceSku(sourceResolution = {}, ruleResolution = {}) {
  return text(sourceResolution?.resolved?.fields?.sku?.resolvedValue ||
    sourceResolution?.normalized?.fields?.sku?.value || ruleResolution?.listingContext?.sku).replace(/^#+/, '');
}

function expectedSkuSuffix(sku, ruleResolution = {}) {
  const prefix = text(ruleResolution?.listingContext?.ipnPrefix || ruleResolution?.prefixRule?.normalizedPrefix);
  return prefix === '257' ? `#${sku}` : sku;
}

function skuOccurrences(title, sku) {
  if (!sku) return 0;
  const escaped = sku.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return (title.match(new RegExp(`(?<![A-Za-z0-9])#?${escaped}(?![A-Za-z0-9])`, 'gi')) || []).length;
}

function configuredNeverIntroduce(ruleResolution = {}) {
  return (ruleResolution?.restrictedTerms?.rules || []).filter(rule =>
    ['never-introduce', 'remove-noise'].includes(normalize(rule.ruleType))).map(rule => text(rule.term)).filter(Boolean);
}

function configuredEvidenceTerms(ruleResolution = {}) {
  return (ruleResolution?.restrictedTerms?.rules || []).filter(rule =>
    normalize(rule.ruleType) === 'requires-authorization').map(rule => ({
      id: text(rule.id), term: text(rule.term)
    })).filter(rule => rule.term);
}

function containsTerm(title, term) {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  return new RegExp(`(^|[^A-Za-z0-9])${escaped}(?=$|[^A-Za-z0-9])`, 'i').test(title);
}

function containsRepresentation(title, representation) {
  const phrase = text(representation);
  if (!phrase) return false;
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  return new RegExp(`(^|[^A-Za-z0-9])${escaped}(?=$|[^A-Za-z0-9])`, 'i').test(title);
}

function includedMaterialIds(aiResult = {}) {
  return (aiResult.materialQualifiers || []).filter(item =>
    ['required', 'included'].includes(normalize(item.disposition))).map(item => text(item.id)).filter(Boolean).sort();
}

function sameIds(actual = [], expected = []) {
  const left = [...new Set(actual.map(text).filter(Boolean))].sort();
  return left.length === expected.length && left.every((value, index) => value === expected[index]);
}

function uniqueChecks(checks = []) {
  const seen = new Set();
  return checks.filter(check => {
    const key = `${text(check.checkId)}\u0000${text(check.message)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function yearRangesCover(scope, applications = []) {
  const requested = text(scope).split(/\s*[,;]\s*/).map(item => {
    const match = item.match(/^((?:19|20)\d{2})(?:-((?:19|20)\d{2}))?$/);
    return match ? { start: Number(match[1]), end: Number(match[2] || match[1]) } : null;
  }).filter(Boolean);
  if (!requested.length) return true;
  const available = applications.map(item => ({ start: Number(item?.startYear), end: Number(item?.endYear) }))
    .filter(item => Number.isInteger(item.start) && Number.isInteger(item.end))
    .sort((left, right) => left.start - right.start || left.end - right.end);
  return requested.every(range => {
    let covered = range.start - 1;
    for (const candidate of available) {
      if (candidate.end < range.start || candidate.start > covered + 1) continue;
      covered = Math.max(covered, candidate.end);
      if (covered >= range.end) return true;
    }
    return false;
  });
}

function evaluateCandidate(candidate = {}, context = {}) {
  const title = text(candidate.title);
  const failedChecks = [];
  const add = (checkId, message) => failedChecks.push({ checkId, message });
  if (!title) add('blank-title', 'Candidate title is blank.');
  if (title.length > 80) add('length-80', `Candidate is ${title.length} characters; maximum is 80.`);
  if (context.sku) {
    const occurrences = skuOccurrences(title, context.sku);
    const suffixMatches = title.endsWith(context.skuSuffix) &&
      (context.skuSuffix.startsWith('#') || !title.endsWith(`#${context.sku}`));
    if (occurrences !== 1 || !suffixMatches) {
      add('sku-placement', `SKU must appear exactly once at the end as ${context.skuSuffix}.`);
    }
  } else add('sku-missing-source', 'A verified SKU is unavailable.');
  if (text(candidate.selectedApplicationId) !== context.applicationId) {
    add('selected-application', 'Candidate does not reference the selected application.');
  }
  if (context.preferredYearScope && context.selectedYearScope !== context.preferredYearScope) {
    add('preferred-year-scope',
      `Selected application year scope ${context.selectedYearScope || '(blank)'} must preserve preferred advertised scope ${context.preferredYearScope}.`);
  }
  if (!context.applicationEvidenceValid) {
    add('selected-application-evidence', 'Selected application cites evidence that was not supplied.');
  }
  const includedMaterial = [...new Set((candidate.includedMaterialQualifierIds || []).map(text).filter(Boolean))];
  if (context.materialIds.some(id => !includedMaterial.includes(id))) {
    add('material-coverage', 'Candidate does not reference the complete included material qualifier set.');
  }
  for (const id of includedMaterial) {
    if (!context.knownMaterialIds.has(id)) add('unknown-material-qualifier', `Unknown material qualifier ID ${id}.`);
  }
  const representationGroups = new Map();
  for (const item of candidate.requiredMaterialRepresentations || []) {
    const id = text(item.id);
    if (!id) continue;
    if (!representationGroups.has(id)) representationGroups.set(id, new Set());
    representationGroups.get(id).add(text(item.text));
  }
  const candidateRepresentations = new Map([...representationGroups].map(([id, values]) =>
    [id, [...values][0] || '']));
  if (!sameIds([...representationGroups.keys()], context.materialIds)) {
    add('material-representation-coverage', 'Candidate representations must cover every required qualifier exactly once.');
  }
  for (const [id, values] of representationGroups) {
    if (values.size > 1) add('material-representation-conflict',
      `Required qualifier ${id} has conflicting candidate representations.`);
  }
  for (const qualifier of context.materialQualifiers.filter(item =>
    ['required', 'included'].includes(normalize(item.disposition)))) {
    const qualifierId = text(qualifier.id);
    const represented = candidateRepresentations.get(qualifierId) || '';
    if (!represented || !containsRepresentation(title, represented)) {
      add('material-representation-missing', `Candidate omits required wording ${represented}.`);
    }
    if ((qualifier.evidenceIds || []).some(id => !context.evidenceIds.has(text(id)))) {
      add('material-evidence', `Material qualifier ${text(qualifier.id)} cites evidence that was not supplied.`);
    }
  }
  for (const id of candidate.includedOptionalFactIds || []) {
    const optional = context.optionalFacts.get(text(id));
    if (!optional) add('unknown-optional-fact', `Unknown optional fact ID ${text(id)}.`);
    else if ((optional.evidenceIds || []).some(evidenceId => !context.evidenceIds.has(text(evidenceId)))) {
      add('optional-evidence', `Optional fact ${text(id)} cites evidence that was not supplied.`);
    }
  }
  for (const id of candidate.restrictedTermDecisionIds || []) {
    const decision = context.restrictedDecisions.get(text(id));
    if (!decision) add('unknown-restricted-decision', `Unknown restricted-term decision ID ${text(id)}.`);
    else if (decision.used === true && (decision.evidenceVerified !== true ||
        !(decision.evidenceIds || []).length ||
        (decision.evidenceIds || []).some(id => !context.evidenceIds.has(text(id))))) {
      add('restricted-term-evidence', `Restricted term ${text(decision.term)} lacks verified supplied evidence.`);
    }
  }
  for (const configured of context.evidenceTerms) {
    if (!containsTerm(title, configured.term)) continue;
    const matching = [...context.restrictedDecisions.values()].find(decision =>
      normalize(decision.term) === normalize(configured.term) && decision.used === true);
    if (!matching || !(candidate.restrictedTermDecisionIds || []).includes(text(matching.id))) {
      add('missing-restricted-decision', `Candidate uses ${configured.term} without its verified restricted-term decision.`);
    }
  }
  for (const term of context.neverIntroduce) {
    if (containsTerm(title, term)) add('never-introduce', `Candidate contains prohibited term ${term}.`);
  }
  return {
    level: text(candidate.level).toUpperCase(),
    title,
    aiCharacterCount: Number(candidate.characterCount),
    runtimeCharacterCount: title.length,
    failedChecks,
    valid: failedChecks.length === 0
  };
}

function evaluateCandidateV2(candidate = {}, context = {}) {
  const title = text(candidate.title);
  const failedChecks = [];
  const add = (checkId, message) => failedChecks.push({ checkId, message });
  if (!title) add('blank-title', 'Candidate title is blank.');
  if (title.length > 80) add('length-80', `Candidate is ${title.length} characters; maximum is 80.`);
  if (context.sku) {
    const occurrences = skuOccurrences(title, context.sku);
    const suffixMatches = title.endsWith(context.skuSuffix) &&
      (context.skuSuffix.startsWith('#') || !title.endsWith(`#${context.sku}`));
    if (occurrences !== 1 || !suffixMatches) {
      add('sku-placement', `SKU must appear exactly once at the end as ${context.skuSuffix}.`);
    }
  } else add('sku-missing-source', 'A verified SKU is unavailable.');
  if (text(candidate.selectedApplicationId) !== context.applicationId) {
    add('selected-application', 'Candidate does not reference the selected application.');
  }
  if (!context.applicationEvidenceValid) {
    add('selected-application-evidence', 'Selected application cites evidence that was not supplied.');
  }
  if (context.preferredYearScope && context.selectedYearScope !== context.preferredYearScope) {
    add('preferred-year-scope',
      `Selected application year scope ${context.selectedYearScope || '(blank)'} must preserve preferred advertised scope ${context.preferredYearScope}.`);
  }
  if (context.requiresApplicationResolution && context.advertisedYearScopes.length > 1) {
    const selectedScopes = context.selectedYearScope.split(/\s*[,;]\s*/).map(text).filter(Boolean).sort();
    const advertisedScopes = [...context.advertisedYearScopes].map(text).filter(Boolean).sort();
    if (!sameIds(selectedScopes, advertisedScopes)) {
      add('advertised-year-scopes',
        `Selected application must preserve disconnected advertised scopes ${advertisedScopes.join(', ')}.`);
    }
  }
  for (const fact of context.requiredFacts.values()) {
    if ((fact.evidenceIds || []).some(id => !context.evidenceIds.has(text(id)))) {
      add('required-fact-evidence', `Required fact ${text(fact.id)} cites evidence that was not supplied.`);
    }
    const representation = text(fact.titleText);
    if (!representation || !containsRepresentation(title, representation)) {
      add('required-fact-representation',
        `Candidate omits required title wording ${representation || `(blank for ${text(fact.id)})`}.`);
    }
    const missingTokens = (fact.protectedTokens || []).map(text).filter(Boolean).filter(token =>
      !containsRepresentation(title, token));
    if (missingTokens.length) {
      add('required-fact-protected-token',
        `Candidate omits protected required token(s) for ${text(fact.id)}: ${missingTokens.join(', ')}.`);
    }
  }
  for (const id of candidate.restrictedTermDecisionIds || []) {
    const decision = context.restrictedDecisions.get(text(id));
    if (!decision) add('unknown-restricted-decision', `Unknown restricted-term decision ID ${text(id)}.`);
    else if (decision.used === true && (decision.evidenceVerified !== true ||
        !(decision.evidenceIds || []).length ||
        (decision.evidenceIds || []).some(evidenceId => !context.evidenceIds.has(text(evidenceId))))) {
      add('restricted-term-evidence', `Restricted term ${text(decision.term)} lacks verified supplied evidence.`);
    }
  }
  for (const configured of context.evidenceTerms) {
    if (!containsTerm(title, configured.term)) continue;
    const matching = [...context.restrictedDecisions.values()].find(decision =>
      normalize(decision.term) === normalize(configured.term) && decision.used === true);
    if (!matching || !(candidate.restrictedTermDecisionIds || []).includes(text(matching.id))) {
      add('missing-restricted-decision', `Candidate uses ${configured.term} without its verified restricted-term decision.`);
    }
  }
  for (const term of context.neverIntroduce) {
    if (containsTerm(title, term)) add('never-introduce', `Candidate contains prohibited term ${term}.`);
  }
  return { level: text(candidate.level).toUpperCase(), title,
    aiCharacterCount: Number(candidate.characterCount), runtimeCharacterCount: title.length,
    failedChecks, valid: failedChecks.length === 0 };
}

function selectTitleCandidateV2(aiResult = {}, ruleResolution = {}, sourceResolution = {}, promptArtifact = {}) {
  const sku = sourceSku(sourceResolution, ruleResolution);
  const requiredFacts = new Map((aiResult.requiredFacts || []).map(item => [text(item.id), item]));
  const restrictedDecisions = new Map((aiResult.restrictedTermDecisions || []).map(item => [text(item.id), item]));
  const vehicleContext = promptArtifact?.userPayload?.canonicalListingContext?.vehicle || {};
  const eligibleApplications = Array.isArray(vehicleContext.eligibleApplications)
    ? vehicleContext.eligibleApplications : [];
  const selectedApplicationIds = text(aiResult?.selectedApplication?.id)
    .split(/\s*[,;]\s*/).map(text).filter(Boolean);
  const selectedApplications = eligibleApplications.filter(application =>
    selectedApplicationIds.includes(text(application?.id)));
  const context = { sku, skuSuffix: expectedSkuSuffix(sku, ruleResolution),
    applicationId: text(aiResult?.selectedApplication?.id),
    selectedYearScope: text(aiResult?.selectedApplication?.yearRange),
    preferredYearScope: text(vehicleContext.preferredYearScope),
    advertisedYearScopes: Array.isArray(vehicleContext.advertisedYearScopes)
      ? vehicleContext.advertisedYearScopes : [],
    requiresApplicationResolution: vehicleContext.requiresApplicationResolution === true,
    requiredFacts, restrictedDecisions,
    evidenceIds: suppliedEvidenceIds(promptArtifact), neverIntroduce: configuredNeverIntroduce(ruleResolution),
    evidenceTerms: configuredEvidenceTerms(ruleResolution) };
  context.applicationEvidenceValid = (aiResult?.selectedApplication?.evidenceIds || []).every(id =>
    context.evidenceIds.has(text(id)));
  const byLevel = new Map((aiResult.titleCandidates || []).map(candidate =>
    [text(candidate.level).toUpperCase(), candidate]));
  const candidateEvaluations = LEVELS_V2.map(level => evaluateCandidateV2(byLevel.get(level) || { level }, context));
  if (eligibleApplications.length && (selectedApplications.length !== selectedApplicationIds.length ||
      !yearRangesCover(context.selectedYearScope, selectedApplications))) {
    for (const evaluation of candidateEvaluations) {
      evaluation.failedChecks.push({ checkId: 'selected-application-year-coverage',
        message: 'Selected year scope is not continuously covered by the cited application rows.' });
      evaluation.valid = false;
    }
  }
  const blockers = (aiResult.blockingIssues || []).filter(issue =>
    !/(?:length|character|80.?char|too.?long)/i.test(`${text(issue.code)} ${text(issue.detail)}`));
  const aiNeedsReview = blockers.length > 0;
  const existingTitle = text(sourceResolution?.normalized?.fields?.existingTitle?.value ||
    sourceResolution?.resolved?.fields?.title?.resolvedValue);
  if (text(aiResult.titleAction).toUpperCase() === 'RETAIN_EXISTING') {
    for (const evaluation of candidateEvaluations) {
      if (evaluation.title === existingTitle) continue;
      evaluation.failedChecks.push({ checkId: 'retain-existing-mismatch',
        message: 'RETAIN_EXISTING candidates must exactly equal the existing title.' });
      evaluation.valid = false;
    }
  }
  // Candidate order is policy: BEST is authoritative whenever it passes the
  // objective contracts. SAFE_FALLBACK is an emergency candidate, not a
  // competing title that runtime may prefer because it is shorter.
  const finalSelected = candidateEvaluations.find(item => item.valid) || null;
  const draft = candidateEvaluations.find(item => item.level === 'SAFE_FALLBACK' && item.title)?.title ||
    candidateEvaluations.find(item => item.title)?.title || existingTitle;
  return { status: finalSelected && !aiNeedsReview ? 'selected' : 'needs-review',
    selectedLevel: finalSelected?.level || null, selectedTitle: finalSelected?.title || '',
    generatedTitle: finalSelected?.title || draft,
    runtimeCharacterCount: finalSelected?.runtimeCharacterCount || draft.length,
    candidateEvaluations, reviewDraft: finalSelected?.title || draft,
    failedChecks: finalSelected ? [] : uniqueChecks(candidateEvaluations.flatMap(item => item.failedChecks)),
    genuineBlockingIssues: blockers };
}

function selectTitleCandidateV3(aiResult = {}, ruleResolution = {}, sourceResolution = {}, promptArtifact = {}) {
  const rawTitle = typeof aiResult.finalTitle === 'string' ? aiResult.finalTitle : '';
  const title = text(rawTitle);
  const failedChecks = [];
  const add = (checkId, message) => failedChecks.push({ checkId, message });
  const sku = sourceSku(sourceResolution, ruleResolution);
  const skuSuffix = expectedSkuSuffix(sku, ruleResolution);
  const evidenceIds = suppliedEvidenceIds(promptArtifact);
  const eligibleApplications = promptArtifact?.userPayload?.canonicalListingContext?.vehicle?.eligibleApplications || [];
  const applicationIds = new Set();
  for (const application of eligibleApplications) {
    if (text(application?.id)) applicationIds.add(text(application.id));
    for (const row of application?.sourceRows || []) if (text(row?.id)) applicationIds.add(text(row.id));
    for (const id of application?.sourceRowIds || []) if (text(id)) applicationIds.add(text(id));
  }
  if (!title) add('blank-title', 'Final title is blank.');
  if (title.length > 80) add('length-80', `Final title is ${title.length} characters; maximum is 80.`);
  if (!sku) add('sku-missing-source', 'A verified SKU is unavailable.');
  else {
    const occurrences = skuOccurrences(title, sku);
    const suffixMatches = title.endsWith(skuSuffix) &&
      (skuSuffix.startsWith('#') || !title.endsWith(`#${sku}`));
    if (occurrences !== 1 || !suffixMatches) {
      add('sku-placement', `SKU must appear exactly once at the end as ${skuSuffix}.`);
    }
  }
  const scope = aiResult.selectedApplicationScope || {};
  const selectedApplicationIds = (scope.applicationIds || []).map(text).filter(Boolean);
  if (applicationIds.size && !selectedApplicationIds.length) {
    add('selected-scope-application', 'Selected scope must reference at least one supplied eligible application.');
  }
  for (const id of selectedApplicationIds) {
    if (!applicationIds.has(id)) add('selected-scope-application',
      `Selected scope references unknown application ID ${id}.`);
  }
  const scopeEvidenceIds = (scope.evidenceIds || []).map(text).filter(Boolean);
  if (!selectedApplicationIds.length && !scopeEvidenceIds.length) {
    add('selected-scope-evidence', 'Selected scope must cite supplied application or evidence IDs.');
  }
  for (const id of scopeEvidenceIds) {
    if (!evidenceIds.has(id)) add('selected-scope-evidence', `Selected scope references unknown evidence ID ${id}.`);
  }
  if (!text(scope.productIdentity)) add('selected-scope-identity', 'Selected scope product identity is blank.');
  if (!text(scope.titleText) || !containsRepresentation(title, scope.titleText)) {
    add('selected-scope-representation',
      `Final title omits the declared selected application identity ${text(scope.titleText) || '(blank)'}.`);
  }
  for (const fact of aiResult.requiredFacts || []) {
    if (!text(fact.titleText) || !containsRepresentation(title, fact.titleText)) {
      add('required-fact-representation',
        `Final title omits required fact ${text(fact.fact) || text(fact.id)} using declared title wording ` +
        `${text(fact.titleText) || '(blank)'}.`);
    }
    if (!(fact.evidenceIds || []).map(text).filter(Boolean).length) {
      add('required-fact-evidence', `Required fact ${text(fact.id)} does not cite supplied evidence.`);
    }
    for (const id of fact.evidenceIds || []) {
      if (!evidenceIds.has(text(id))) add('required-fact-evidence',
        `Required fact ${text(fact.id)} references unknown evidence ID ${text(id)}.`);
    }
  }
  for (const fact of (aiResult.optionalFacts || []).filter(item => item.included === true)) {
    for (const id of fact.evidenceIds || []) {
      if (!evidenceIds.has(text(id))) add('optional-fact-evidence',
        `Included optional fact ${text(fact.id)} references unknown evidence ID ${text(id)}.`);
    }
  }
  const decisions = new Map((aiResult.restrictedTermDecisions || []).map(item => [normalize(item.term), item]));
  for (const decision of aiResult.restrictedTermDecisions || []) {
    for (const id of decision.evidenceIds || []) {
      if (!evidenceIds.has(text(id))) add('restricted-decision-evidence',
        `Restricted-term decision ${text(decision.id)} references unknown evidence ID ${text(id)}.`);
    }
  }
  for (const configured of configuredEvidenceTerms(ruleResolution)) {
    if (!containsTerm(title, configured.term)) continue;
    const decision = decisions.get(normalize(configured.term));
    if (!decision || decision.used !== true || decision.evidenceVerified !== true ||
        !(decision.evidenceIds || []).length ||
        (decision.evidenceIds || []).some(id => !evidenceIds.has(text(id)))) {
      add('restricted-term-evidence', `Restricted term ${configured.term} lacks verified supplied evidence.`);
    }
  }
  for (const term of configuredNeverIntroduce(ruleResolution)) {
    if (containsTerm(title, term)) add('never-introduce', `Final title contains prohibited term ${term}.`);
  }
  const existingValue = sourceResolution?.normalized?.fields?.existingTitle?.value ??
    sourceResolution?.resolved?.fields?.title?.resolvedValue ?? '';
  const rawExistingTitle = typeof existingValue === 'string' ? existingValue : String(existingValue);
  const existingTitle = text(rawExistingTitle);
  if (text(aiResult.titleAction).toUpperCase() === 'RETAIN_EXISTING' && rawTitle !== rawExistingTitle) {
    add('retain-existing-mismatch', 'RETAIN_EXISTING finalTitle must exactly equal the existing title.');
  }
  const evaluation = { level: 'FINAL', title, aiCharacterCount: Number(aiResult.characterCount),
    runtimeCharacterCount: title.length, failedChecks, valid: failedChecks.length === 0 };
  const blockers = aiResult.blockingIssues || [];
  const aiNeedsReview = text(aiResult.finalDisposition).toUpperCase() === 'NEEDS_REVIEW' || blockers.length > 0;
  return {
    status: evaluation.valid && !aiNeedsReview ? 'selected' : 'needs-review',
    selectedLevel: evaluation.valid ? 'FINAL' : null,
    selectedTitle: evaluation.valid ? title : '',
    generatedTitle: title || existingTitle,
    runtimeCharacterCount: title.length,
    candidateEvaluations: [evaluation],
    reviewDraft: title || existingTitle,
    failedChecks: uniqueChecks(failedChecks),
    genuineBlockingIssues: blockers
  };
}

function selectTitleCandidate(aiResult = {}, ruleResolution = {}, sourceResolution = {}, promptArtifact = {}) {
  if (Number(aiResult.titleCandidateContractVersion) === 3) {
    return selectTitleCandidateV3(aiResult, ruleResolution, sourceResolution, promptArtifact);
  }
  if (Number(aiResult.titleCandidateContractVersion) === 2) {
    return selectTitleCandidateV2(aiResult, ruleResolution, sourceResolution, promptArtifact);
  }
  const candidates = new Map((aiResult.titleCandidates || []).map(candidate =>
    [text(candidate.level).toUpperCase(), candidate]));
  const sku = sourceSku(sourceResolution, ruleResolution);
  const context = {
    sku,
    skuSuffix: expectedSkuSuffix(sku, ruleResolution),
    applicationId: text(aiResult?.selectedApplication?.id),
    selectedYearScope: text(aiResult?.selectedApplication?.yearRange),
    preferredYearScope: text(promptArtifact?.userPayload?.canonicalListingContext?.vehicle?.preferredYearScope),
    materialIds: includedMaterialIds(aiResult),
    knownMaterialIds: new Set((aiResult.materialQualifiers || []).map(item => text(item.id)).filter(Boolean)),
    optionalIds: new Set((aiResult.optionalFacts || []).map(item => text(item.id)).filter(Boolean)),
    optionalFacts: new Map((aiResult.optionalFacts || []).map(item => [text(item.id), item])),
    materialQualifiers: aiResult.materialQualifiers || [],
    restrictedIds: new Set((aiResult.restrictedTermDecisions || []).map(item => text(item.id)).filter(Boolean)),
    restrictedDecisions: new Map((aiResult.restrictedTermDecisions || []).map(item => [text(item.id), item])),
    evidenceIds: suppliedEvidenceIds(promptArtifact),
    neverIntroduce: configuredNeverIntroduce(ruleResolution),
    evidenceTerms: configuredEvidenceTerms(ruleResolution)
  };
  context.applicationEvidenceValid = (aiResult?.selectedApplication?.evidenceIds || []).every(id =>
    context.evidenceIds.has(text(id)));
  const candidateEvaluations = LEVELS.map(level => evaluateCandidate(candidates.get(level) || { level }, context));
  for (let index = 1; index < LEVELS.length; index += 1) {
    const prior = new Set((candidates.get(LEVELS[index - 1])?.includedOptionalFactIds || []).map(text));
    const current = (candidates.get(LEVELS[index])?.includedOptionalFactIds || []).map(text);
    if (current.some(id => !prior.has(id))) {
      candidateEvaluations[index].failedChecks.push({ checkId: 'optional-progression',
        message: `${LEVELS[index]} introduces an optional fact absent from ${LEVELS[index - 1]}.` });
      candidateEvaluations[index].valid = false;
    }
  }
  const existingTitle = text(sourceResolution?.normalized?.fields?.existingTitle?.value ||
    sourceResolution?.resolved?.fields?.title?.resolvedValue);
  if (text(aiResult.titleAction).toUpperCase() === 'RETAIN_EXISTING') {
    const retainMismatch = candidateEvaluations.some(evaluation => evaluation.title !== existingTitle);
    if (retainMismatch) {
      for (const evaluation of candidateEvaluations) {
        evaluation.failedChecks.push({ checkId: 'retain-existing-mismatch',
          message: 'RETAIN_EXISTING candidates must exactly equal the existing title.' });
        evaluation.valid = false;
      }
    }
  }
  const selected = candidateEvaluations.find(item => item.valid) || null;
  const genuineBlockers = (aiResult.blockingIssues || []).filter(issue =>
    !/(?:length|character|80.?char|too.?long)/i.test(`${text(issue.code)} ${text(issue.detail)}`));
  const qualifierBlockers = (aiResult.materialQualifiers || []).filter(item =>
    normalize(item.disposition) === 'blocking');
  const aiNeedsReview = genuineBlockers.length > 0 || qualifierBlockers.length > 0;
  const draft = [...candidateEvaluations].reverse().find(item => item.title)?.title ||
    existingTitle;
  return {
    status: selected && !aiNeedsReview ? 'selected' : 'needs-review',
    selectedLevel: selected?.level || null,
    selectedTitle: selected?.title || '',
    generatedTitle: selected?.title || draft,
    runtimeCharacterCount: selected?.runtimeCharacterCount || draft.length,
    candidateEvaluations,
    reviewDraft: selected && aiNeedsReview ? selected.title : draft,
    failedChecks: selected ? [] : uniqueChecks(candidateEvaluations.flatMap(item => item.failedChecks)),
    genuineBlockingIssues: genuineBlockers
  };
}

module.exports = { LEVELS, LEVELS_V2, LEVELS_V3, selectTitleCandidate, evaluateCandidate, evaluateCandidateV2,
  selectTitleCandidateV3 };

const LEVELS = ['PREFERRED', 'COMPACT', 'MINIMUM_SAFE'];
const LEVELS_V2 = ['BEST', 'SAFE_FALLBACK'];
const LEVELS_V3 = ['FINAL'];
const { validateV3Preservation } = require('./titleOptimizationV3PreservationService');

function text(value) {
  return value == null ? '' : String(value).replace(/\s+/g, ' ').trim();
}

function normalize(value) {
  return text(value).toLocaleLowerCase('en-US');
}

function stripConfiguredIdentityEquivalents(value, identity, ruleResolution = {}) {
  let output = ` ${normalize(value)} `;
  for (const entry of ruleResolution.terminologyRules || []) {
    const rule = entry?.rule || entry;
    const terms = [rule?.sourceTerm, rule?.replacementTerm].map(normalize).filter(Boolean);
    if (!terms.some(term => containsRepresentation(identity, term))) continue;
    for (const term of terms.sort((a, b) => b.length - a.length)) {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      output = output.replace(new RegExp(`(?:^|\\s)${escaped}(?=\\s|$)`, 'g'), ' ');
    }
  }
  return output.replace(/\s+/g, ' ').trim();
}

function normalizedIdentityTokens(value) {
  return normalize(value).replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/)
    .filter(Boolean)
    .map(token => token.endsWith('s') && token.length > 3 ? token.slice(0, -1) : token);
}

function looseAlphaNumericPhrase(title, value) {
  const compact = text(value).replace(/[^A-Za-z0-9]/g, '');
  if (!compact) return false;
  const pattern = [...compact].map(character => character.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('[^A-Za-z0-9]*');
  return new RegExp(`(^|[^A-Za-z0-9])${pattern}(?=$|[^A-Za-z0-9])`, 'i').test(text(title));
}

function identityComponentIsRepresented(title, value, ruleResolution = {}, component = '') {
  if (!text(value)) return true;
  if (component === 'year') {
    const groups = input => [...text(input).matchAll(/\b((?:19|20)\d{2})(?:\s*-\s*((?:19|20)\d{2}))?\b/g)]
      .map(match => match[2] ? `${match[1]}-${match[2]}` : match[1]);
    const expected = groups(value);
    const actual = new Set(groups(title));
    if (expected.length && expected.every(group => actual.has(group))) return true;
  }
  if (containsRepresentation(title, value) ||
      stripConfiguredIdentityEquivalents(title, value, ruleResolution) !== normalize(title)) return true;
  if (component === 'model' && looseAlphaNumericPhrase(title, value)) return true;
  if (component === 'make') {
    const tokens = text(value).split(/\s+/).filter(Boolean);
    const inventoryClasses = new Set(['truck']);
    if (tokens.length > 1 && inventoryClasses.has(normalize(tokens.at(-1)))) {
      return containsRepresentation(title, tokens.slice(0, -1).join(' '));
    }
  }
  return false;
}

function buyerFacingMake(value) {
  const tokens = text(value).split(/\s+/).filter(Boolean);
  return tokens.length > 1 && normalize(tokens.at(-1)) === 'truck'
    ? tokens.slice(0, -1).join(' ') : text(value);
}

function modelIsRepresented(title, make, model, ruleResolution = {}) {
  const value = text(model);
  if (!/^\d{1,2}$/.test(value)) {
    return identityComponentIsRepresented(title, value, ruleResolution, 'model');
  }
  const makes = [...new Set([text(make), buyerFacingMake(make)].filter(Boolean))];
  return makes.some(candidate => containsRepresentation(title, `${candidate} ${value}`));
}

function scopeIdentityIsRepresented(title, scope = {}, ruleResolution = {}) {
  const scalarPresent = identityComponentIsRepresented(title, scope.yearRange, ruleResolution, 'year') &&
    identityComponentIsRepresented(title, scope.make, ruleResolution, 'make') &&
    modelIsRepresented(title, scope.make, scope.model, ruleResolution);
  const productTokens = normalizedIdentityTokens(scope.productIdentity)
    .filter(token => !['assembly', 'assm', 'assy', 'with', 'without', 'and', 'for', 'of', 'the'].includes(token));
  const titleTokens = new Set(normalizedIdentityTokens(title));
  const configuredProductEquivalent = stripConfiguredIdentityEquivalents(title, scope.productIdentity, ruleResolution) !==
    normalize(title);
  return scalarPresent && productTokens.length > 0 &&
    (configuredProductEquivalent || productTokens.every(token => titleTokens.has(token)));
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

function sourceTitleEvidenceIds(promptArtifact = {}) {
  const currentTitle = normalize(promptArtifact?.userPayload?.existingTitle?.currentTitle ||
    promptArtifact?.userPayload?.canonicalListingContext?.existingTitle);
  return new Set((promptArtifact?.userPayload?.resolvedListing?.categoryPriorityEvidenceSources || [])
    .filter(item => normalize(item?.source) === 'current ebay title' ||
      (currentTitle && normalize(item?.evidence) === currentTitle))
    .map(item => text(item?.id)).filter(Boolean));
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

function semanticRepresentationTokens(value) {
  const aliases = new Map([
    ['driver', 'left'], ['lh', 'left'], ['left', 'left'],
    ['passenger', 'right'], ['rh', 'right'], ['right', 'right'],
    ['illuminated', 'illumination'], ['illum', 'illumination'],
    ['without', 'without'], ['wo', 'without'], ['with', 'with']
  ]);
  return normalizedIdentityTokens(value).map(token => aliases.get(token) || token)
    .filter(token => !['mounted', 'mounting'].includes(token));
}

function factRepresentationIsPresent(title, representation, ruleResolution = {}) {
  if (containsRepresentation(title, representation)) return true;
  const wanted = new Set(semanticRepresentationTokens(representation));
  const present = new Set(semanticRepresentationTokens(title));
  if (wanted.size && [...wanted].every(token => present.has(token))) return true;
  for (const entry of ruleResolution.terminologyRules || []) {
    const rule = entry?.rule || entry;
    const source = text(rule?.sourceTerm);
    const replacement = text(rule?.replacementTerm);
    if (source && replacement && containsRepresentation(representation, source) &&
        containsRepresentation(title, replacement)) return true;
    if (source && replacement && containsRepresentation(representation, replacement) &&
        containsRepresentation(title, source)) return true;
  }
  return false;
}

function removeWholeRepresentation(value, representation) {
  const phrase = text(representation);
  if (!phrase) return text(value);
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  return text(String(value || '').replace(new RegExp(`(^|[^A-Za-z0-9])${escaped}(?=$|[^A-Za-z0-9])`, 'gi'), '$1')
    .replace(/\s+([,;:])/g, '$1').replace(/([,;:])\s*$/g, ''));
}

function removeRedundantRepresentation(value, shorter, longer) {
  const marker = '__phase74_longer_optional__';
  const longPhrase = text(longer);
  if (!longPhrase) return text(value);
  const escaped = longPhrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  const protectedValue = text(value).replace(new RegExp(`(^|[^A-Za-z0-9])${escaped}(?=$|[^A-Za-z0-9])`, 'i'),
    (_, prefix) => `${prefix}${marker}`);
  return text(removeWholeRepresentation(protectedValue, shorter).replace(marker, longPhrase));
}

function stripSkuFromBody(value, sku, skuSuffix, legacy = false) {
  let body = text(value);
  if (!sku) return body;
  body = removeWholeRepresentation(body, skuSuffix);
  if (!skuSuffix.startsWith('#')) body = removeWholeRepresentation(body, `#${sku}`);
  if (legacy && body.length >= 79) {
    const trailing = body.match(/(?:^|\s)(#?[A-Za-z0-9]+)$/)?.[1] || '';
    const plain = trailing.replace(/^#/, '');
    if (plain && plain.length < sku.length && sku.toLocaleLowerCase('en-US').startsWith(plain.toLocaleLowerCase('en-US'))) {
      body = text(body.slice(0, body.length - trailing.length));
    }
  }
  return body;
}

function isBuyerUsefulOptionalFact(fact = {}) {
  return /\b(?:manufacturer\s+part\s+number|mpn\b|engine\s+(?:size|displacement|code)|\d(?:\.\d)?l\b|turbo(?:charged)?\b|cvt\b|transmission\s+(?:type|code)|automatic\s+transmission|manual\s+transmission|drive\s*train|drivetrain|awd\b|4wd\b|4x4\b|body\s+style|production\s+(?:date|restriction)|build\s+date|(?:thru|through|from|before|after)\s+(?:vin|\d{1,2}\/)|with(?:out)?\s+(?:sunroof|automatic\s+temperature\s+control))\b/i
    .test(`${text(fact?.id)} ${text(fact?.detail)} ${text(fact?.titleText)}`);
}

function factHasPartialSelectedScopeSupport(fact = {}, aiResult = {}, promptArtifact = {}) {
  const selectedIds = new Set((aiResult?.selectedApplicationScope?.applicationIds || []).map(text).filter(Boolean));
  if (selectedIds.size < 2) return false;
  const applications = (promptArtifact?.userPayload?.canonicalListingContext?.vehicle?.eligibleApplications || [])
    .filter(application => selectedIds.has(text(application?.id)) ||
      (application?.sourceRowIds || []).some(id => selectedIds.has(text(id))));
  if (applications.length < 2) return false;
  const representation = text(fact?.titleText);
  const supportCount = applications.filter(application => {
    const evidence = [application?.evidence, ...(application?.sourceRows || []).map(row => row?.evidence)]
      .map(text).filter(Boolean).join(' ');
    return factRepresentationIsPresent(evidence, representation);
  }).length;
  return supportCount > 0 && supportCount < applications.length;
}

function buildImmutableSkuTitle(aiResult = {}, sku = '', skuSuffix = '', sourceTitleIds = new Set(),
  suppliedIds = new Set(), promptArtifact = {}) {
  const hasBody = typeof aiResult.titleBody === 'string' && text(aiResult.titleBody);
  let body = stripSkuFromBody(hasBody ? aiResult.titleBody : aiResult.finalTitle, sku, skuSuffix, !hasBody);
  const retainExisting = normalize(aiResult.titleAction) === 'retain_existing';
  const removedOptionalFactIds = [];
  const removedOptionalFactReasons = {};
  const restoredOptionalFactIds = [];
  const requiredRepresentations = (aiResult.requiredFacts || []).map(item => text(item?.titleText)).filter(Boolean);
  const removalOrder = { SYNONYM: 1, DUPLICATE: 2, FILLER: 3, MPN: 4, DESCRIPTOR: 5, OTHER: 6 };
  const removable = (retainExisting ? [] : (aiResult.optionalFacts || [])).map((fact, index) => ({ fact, index,
    sourceTitlePriority: text(fact?.materiality).toUpperCase() === 'USEFUL_OPTIONAL' &&
      !['MPN', 'SYNONYM', 'DUPLICATE', 'FILLER'].includes(text(fact?.removalClass).toUpperCase()) &&
      (fact?.evidenceIds || []).some(id => sourceTitleIds.has(text(id))) }))
    .filter(({ fact }) => fact?.included === true &&
      text(fact?.materiality).toUpperCase() !== 'BUYER_CRITICAL' && text(fact?.titleText) &&
      !requiredRepresentations.some(required => normalize(required) === normalize(fact.titleText)))
    .sort((left, right) =>
      (removalOrder[text(left.fact?.removalClass).toUpperCase()] || 99) -
      (removalOrder[text(right.fact?.removalClass).toUpperCase()] || 99) ||
      Number(left.sourceTitlePriority) - Number(right.sourceTitlePriority) ||
      Number(right.fact?.buyerValueRank || 0) - Number(left.fact?.buyerValueRank || 0) ||
      right.index - left.index)
    .map(({ fact }) => fact);
  const includedOptional = (aiResult.optionalFacts || []).filter(item => item?.included === true &&
    text(item?.titleText));
  const restorable = (retainExisting ? [] : (aiResult.optionalFacts || []))
    .filter(fact => {
    const materiality = text(fact?.materiality).toUpperCase();
    const reason = text(fact?.omissionReason).toUpperCase();
    const citedIds = (fact?.evidenceIds || []).map(text).filter(Boolean);
    const citesSuppliedEvidence = citedIds.some(id => suppliedIds.has(id));
    const citesSourceTitle = citedIds.some(id => sourceTitleIds.has(id));
    const falseNoSpace = reason === 'NO_SPACE' && citesSuppliedEvidence &&
      (materiality === 'BUYER_CRITICAL' ||
        (materiality === 'USEFUL_OPTIONAL' && isBuyerUsefulOptionalFact(fact)));
    const avoidableSourceLoss = reason === 'LOWER_BUYER_VALUE' && materiality === 'USEFUL_OPTIONAL' &&
      citesSourceTitle && citesSuppliedEvidence && isBuyerUsefulOptionalFact(fact);
    return fact?.included !== true && text(fact?.titleText) &&
      (falseNoSpace || avoidableSourceLoss) && !factRepresentationIsPresent(body, fact.titleText) &&
      !factHasPartialSelectedScopeSupport(fact, aiResult, promptArtifact);
  })
    .sort((left, right) => Number(left?.buyerValueRank || 999) - Number(right?.buyerValueRank || 999));
  for (const fact of restorable) {
    const candidateBody = text(`${body} ${text(fact.titleText)}`);
    const candidateTitle = text([candidateBody, skuSuffix].filter(Boolean).join(' '));
    if (candidateTitle.length > 80) continue;
    body = candidateBody;
    restoredOptionalFactIds.push(text(fact.id));
  }
  for (const fact of removable) {
    const shorter = normalize(fact.titleText);
    const containing = includedOptional.find(other => other !== fact &&
      normalize(other.titleText) !== shorter && containsRepresentation(other.titleText, fact.titleText) &&
      factRepresentationIsPresent(body, other.titleText));
    if (!containing) continue;
    const reduced = removeRedundantRepresentation(body, fact.titleText, containing.titleText);
    if (reduced === body) continue;
    body = reduced;
    const id = text(fact.id);
    removedOptionalFactIds.push(id);
    removedOptionalFactReasons[id] = 'REDUNDANT';
  }
  const compose = () => text([body, skuSuffix].filter(Boolean).join(' '));
  let title = compose();
  for (const fact of removable) {
    if (title.length <= 80) break;
    if (removedOptionalFactIds.includes(text(fact.id))) continue;
    const reduced = removeWholeRepresentation(body, fact.titleText);
    if (reduced === body) continue;
    body = reduced;
    const id = text(fact.id);
    removedOptionalFactIds.push(id);
    removedOptionalFactReasons[id] = 'NO_SPACE';
    title = compose();
  }
  return { body, title, removedOptionalFactIds, removedOptionalFactReasons, restoredOptionalFactIds };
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

const EVIDENCE_FREE_OBJECTIVE_BLOCKERS = new Set([
  'MISSING_VERIFIED_SKU',
  'SKU_UNAVAILABLE',
  'VERIFIED_SKU_UNAVAILABLE'
]);

function normalizedBlockerCode(value) {
  return text(value).toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

function isObjectiveLengthBlocker(issue = {}) {
  const code = normalizedBlockerCode(issue.code);
  const detail = text(issue.detail);
  return code.includes('LENGTH') || code.includes('OVER_80') || code.includes('TOO_LONG') ||
    (code.includes('TITLE') && code.includes('CHAR')) ||
    /(?:over|exceed(?:s|ed)?|more than)\s*80|\d+[- ]character.*limit|character limit|character.*budget|body limit|title length|too long/i.test(detail);
}

function blockerEvidenceValidation(issue = {}, evidenceIds = new Set(), sku = '') {
  const code = normalizedBlockerCode(issue.code);
  const detail = text(issue.detail);
  const cited = (issue.evidenceIds || []).map(text).filter(Boolean);
  if (!code || !detail) return { valid: false, message: 'Blocking issue code and detail are required.' };
  if (cited.some(id => !evidenceIds.has(id))) {
    return { valid: false, message: `Blocking issue ${code} references evidence that was not supplied.` };
  }
  if (cited.length) return { valid: true };
  const missingSkuCode = EVIDENCE_FREE_OBJECTIVE_BLOCKERS.has(code) ||
    (code.includes('SKU') && /(?:MISSING|UNAVAILABLE|ABSENT|NOT_FOUND)/.test(code));
  if (!sku && missingSkuCode) return { valid: true };
  return { valid: false, message: `Blocking issue ${code} must cite supplied evidence.` };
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
  const failedChecks = [];
  const contractAdvisories = [];
  const add = (checkId, message) => failedChecks.push({ checkId, message });
  const sku = sourceSku(sourceResolution, ruleResolution);
  const skuSuffix = expectedSkuSuffix(sku, ruleResolution);
  const evidenceIds = suppliedEvidenceIds(promptArtifact);
  const built = buildImmutableSkuTitle(aiResult, sku, skuSuffix, sourceTitleEvidenceIds(promptArtifact), evidenceIds,
    promptArtifact);
  const title = built.title;
  const effectiveAiResult = { ...aiResult, finalTitle: title,
    optionalFacts: (aiResult.optionalFacts || []).map(fact => built.removedOptionalFactIds.includes(text(fact.id))
      ? { ...fact, included: false,
        omissionReason: built.removedOptionalFactReasons[text(fact.id)] || 'NO_SPACE' }
      : built.restoredOptionalFactIds.includes(text(fact.id))
        ? { ...fact, included: true, omissionReason: 'INCLUDED' }
        : fact) };
  const sourceFacts = Array.isArray(promptArtifact?.userPayload?.sourceFactInventory)
    ? promptArtifact.userPayload.sourceFactInventory : [];
  const sourceFactDecisions = aiResult.sourceFactDecisions && typeof aiResult.sourceFactDecisions === 'object'
    ? aiResult.sourceFactDecisions : {};
  const sourceFactIds = new Set(sourceFacts.map(item => text(item?.id)).filter(Boolean));
  const sourceFactBlockers = [];
  for (const fact of sourceFacts) {
    const id = text(fact?.id);
    const decision = sourceFactDecisions[id];
    if (!decision) {
      add('source-fact-decision-coverage', `Source fact ${id} was not assessed.`);
      continue;
    }
    const disposition = text(decision.disposition).toUpperCase();
    const cited = (decision.evidenceIds || []).map(text).filter(Boolean);
    if (!['INCLUDED', 'SAFE_TO_OMIT', 'NOT_APPLICABLE', 'BLOCKING'].includes(disposition)) {
      add('source-fact-decision-disposition', `Source fact ${id} has invalid disposition ${disposition || '(blank)'}.`);
    }
    if (!cited.length || cited.some(evidenceId => !evidenceIds.has(evidenceId))) {
      add('source-fact-decision-evidence', `Source fact ${id} must cite supplied evidence.`);
    }
    if (disposition === 'INCLUDED' && (!text(decision.titleText) ||
        !factRepresentationIsPresent(title, decision.titleText, ruleResolution))) {
      add('source-fact-representation',
        `Included source fact ${id} is absent from the final title using declared wording ${text(decision.titleText) || '(blank)'}.`);
    }
    if (disposition === 'BLOCKING') {
      sourceFactBlockers.push({ code: 'BLOCKING_SOURCE_FACT',
        detail: text(decision.reason) || `Source fact ${id} is unresolved.`, evidenceIds: cited });
    }
  }
  for (const id of Object.keys(sourceFactDecisions)) {
    if (!sourceFactIds.has(id)) add('source-fact-decision-coverage', `Unknown source fact decision ${id}.`);
  }
  const optionalRanks = (aiResult.optionalFacts || []).map(fact => Number(fact?.buyerValueRank));
  const reportedBodyCount = Number(aiResult.titleBodyCharacterCount);
  if (Number.isInteger(reportedBodyCount) && reportedBodyCount !== built.body.length) {
    contractAdvisories.push({ checkId: 'title-body-character-count',
      message: `AI reported ${reportedBodyCount} title-body characters; runtime counted ${built.body.length}.` });
  }
  const validOptionalRanks = optionalRanks.every(rank => Number.isInteger(rank) && rank > 0);
  const uniqueOptionalRanks = new Set(optionalRanks).size === optionalRanks.length;
  if (!validOptionalRanks) {
    add('optional-fact-rank',
      'Optional facts require unique positive buyerValueRank values where 1 is the highest buyer value.');
  } else if (!uniqueOptionalRanks) {
    contractAdvisories.push({ checkId: 'optional-fact-rank',
      message: 'Optional facts reused a buyerValueRank; response order was used as the deterministic tie-breaker.' });
  }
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
  let scope = aiResult.selectedApplicationScope || {};
  const preferredYearScope = text(
    promptArtifact?.userPayload?.canonicalListingContext?.vehicle?.preferredYearScope
  );
  if (preferredYearScope && text(scope.yearRange) !== preferredYearScope &&
      containsRepresentation(title, preferredYearScope) &&
      containsRepresentation(title, text(scope.titleText))) {
    contractAdvisories.push({ checkId: 'selected-scope-metadata',
      message: `Selected scope metadata reported ${text(scope.yearRange) || '(blank)'}; ` +
        `the title preserves supported advertised scope ${preferredYearScope}.` });
    scope = { ...scope, yearRange: preferredYearScope };
    effectiveAiResult.selectedApplicationScope = scope;
  }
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
  if (!text(scope.titleText) || !scopeIdentityIsRepresented(title, scope, ruleResolution)) {
    add('selected-scope-representation',
      `Final title omits the declared selected application identity ${text(scope.titleText) || '(blank)'}.`);
  }
  const scopeText = text(scope.titleText);
  const scopeIdentity = [scope.yearRange, scope.make, scope.model, scope.productIdentity].map(text).join(' ');
  const nonScopeRepresentations = [...(aiResult.requiredFacts || []), ...(aiResult.optionalFacts || [])]
    .map(item => text(item?.titleText)).filter(value => value && !containsRepresentation(scopeIdentity, value));
  const scopeTextMatchesIdentity = normalize(scopeText) === normalize(scopeIdentity) ||
    stripConfiguredIdentityEquivalents(scopeText, scopeIdentity, ruleResolution) ===
      stripConfiguredIdentityEquivalents(scopeIdentity, scopeIdentity, ruleResolution);
  if (!scopeTextMatchesIdentity || (sku && skuOccurrences(scopeText, sku)) ||
      nonScopeRepresentations.some(value => containsRepresentation(scopeText, value))) {
    const declaredDetail = (sku && skuOccurrences(scopeText, sku)) ||
      nonScopeRepresentations.some(value => containsRepresentation(scopeText, value));
    if (!scopeTextMatchesIdentity && !declaredDetail) {
      contractAdvisories.push({ checkId: 'undeclared-scope-detail', message:
        'Selected application titleText contains detail wording that is not declared by the supplied fact contract.' });
    } else {
      contractAdvisories.push({ checkId: 'selected-scope-title-text', message:
        'Selected application titleText should contain only year, make, model, and product identity—not SKU or detail facts.' });
    }
  }
  for (const fact of effectiveAiResult.requiredFacts || []) {
    // A compound make declaration may be rendered as two advertised make/model pairs.
    const makes = text(scope.make).split(' ');
    const models = text(scope.model).split(' ');
    const advertisedTitle = promptArtifact?.userPayload?.existingTitle?.currentTitle || '';
    const pairedMakes = text(fact.titleText) === text(scope.make) && makes.length === 2 &&
      models.length === 2 && new Set(makes).size === 2 && makes.every((make, index) => {
        const pair = make + ' ' + models[index];
        return containsRepresentation(advertisedTitle, pair) && containsRepresentation(title, pair);
      });
    if (!text(fact.titleText) || (!factRepresentationIsPresent(title, fact.titleText, ruleResolution) && !pairedMakes)) {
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
  for (const fact of (effectiveAiResult.optionalFacts || []).filter(item => item.included === true)) {
    if (!text(fact.titleText) || !factRepresentationIsPresent(title, fact.titleText, ruleResolution)) {
      const issue = { checkId: 'optional-fact-representation',
        message: `Final title omits included optional fact ${text(fact.detail) || text(fact.id)} using declared title wording ${text(fact.titleText) || '(blank)'}.` };
      if (text(fact.materiality).toUpperCase() === 'BUYER_CRITICAL') failedChecks.push(issue);
      else contractAdvisories.push(issue);
    }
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
  const preservation = validateV3Preservation({ aiResult: effectiveAiResult, promptArtifact, ruleResolution,
    finalTitle: title });
  for (const failure of preservation.violations) add(failure.checkId, failure.message);
  const existingValue = sourceResolution?.normalized?.fields?.existingTitle?.value ??
    sourceResolution?.resolved?.fields?.title?.resolvedValue ?? '';
  const rawExistingTitle = typeof existingValue === 'string' ? existingValue : String(existingValue);
  const existingTitle = text(rawExistingTitle);
  if (text(aiResult.titleAction).toUpperCase() === 'RETAIN_EXISTING' && title !== rawExistingTitle) {
    add('retain-existing-mismatch', 'RETAIN_EXISTING finalTitle must exactly equal the existing title.');
  }
  const genuineBlockers = [...sourceFactBlockers];
  for (const issue of aiResult.blockingIssues || []) {
    const validation = blockerEvidenceValidation(issue, evidenceIds, sku);
    if (validation.valid && isObjectiveLengthBlocker(issue) && title.length <= 80) {
      contractAdvisories.push({ checkId: 'resolved-length-blocker',
        message: `AI reported a length blocker, but runtime counted ${title.length} characters.` });
    } else if (validation.valid) genuineBlockers.push(issue);
    else add('blocking-issue-evidence', validation.message);
  }
  const onlyLengthFailures = failedChecks.length > 0 &&
    failedChecks.every(check => text(check.checkId) === 'length-80');
  const onlyLengthBlockers = genuineBlockers.every(isObjectiveLengthBlocker);
  const existingSkuValid = Boolean(sku && existingTitle && skuOccurrences(existingTitle, sku) === 1 &&
    existingTitle.endsWith(skuSuffix) && (skuSuffix.startsWith('#') || !existingTitle.endsWith(`#${sku}`)));
  const existingTermsValid = configuredNeverIntroduce(ruleResolution)
    .every(term => !containsTerm(existingTitle, term));
  if (title.length > 80 && onlyLengthFailures && onlyLengthBlockers && existingTitle.length <= 80 &&
      existingSkuValid && existingTermsValid) {
    const fallbackEvaluation = { level: 'EXISTING_TITLE_LENGTH_FALLBACK', title: existingTitle,
      aiCharacterCount: null, runtimeCharacterCount: existingTitle.length, failedChecks: [], valid: true };
    return {
      status: 'selected', selectedLevel: fallbackEvaluation.level, selectedTitle: existingTitle,
      generatedTitle: existingTitle, runtimeCharacterCount: existingTitle.length,
      candidateEvaluations: [{ level: 'FINAL', title, aiCharacterCount: Number(aiResult.characterCount),
        runtimeCharacterCount: title.length, failedChecks: uniqueChecks(failedChecks), valid: false },
      fallbackEvaluation],
      reviewDraft: existingTitle, failedChecks: [],
      advisories: [...contractAdvisories, ...preservation.advisories, { checkId: 'existing-title-length-fallback',
        message: 'Retained the mechanically compliant existing title because the AI rewrite could not fit within 80 characters.' }],
      normalizedOmissions: preservation.normalizedOmissions,
      restoredOptionalFactIds: built.restoredOptionalFactIds,
      removedOptionalFactIds: built.removedOptionalFactIds,
      removedOptionalFactReasons: built.removedOptionalFactReasons,
      genuineBlockingIssues: []
    };
  }
  const evaluation = { level: 'FINAL', title, aiCharacterCount: Number(aiResult.characterCount),
    runtimeCharacterCount: title.length, failedChecks, valid: failedChecks.length === 0 };
  const aiNeedsReview = genuineBlockers.length > 0;
  return {
    status: evaluation.valid && !aiNeedsReview ? 'selected' : 'needs-review',
    selectedLevel: evaluation.valid ? 'FINAL' : null,
    selectedTitle: evaluation.valid ? title : '',
    generatedTitle: title || existingTitle,
    runtimeCharacterCount: title.length,
    candidateEvaluations: [evaluation],
    reviewDraft: title || existingTitle,
    failedChecks: uniqueChecks(failedChecks),
    advisories: [...contractAdvisories, ...preservation.advisories],
    normalizedOmissions: preservation.normalizedOmissions,
    restoredOptionalFactIds: built.restoredOptionalFactIds,
    removedOptionalFactIds: built.removedOptionalFactIds,
    removedOptionalFactReasons: built.removedOptionalFactReasons,
    genuineBlockingIssues: genuineBlockers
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

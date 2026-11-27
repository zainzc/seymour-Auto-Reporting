const test = require('node:test');
const assert = require('node:assert/strict');
const { selectTitleCandidate } = require('../src/services/titleOptimizationCandidateSelectionService');

function input(overrides = {}) {
  return {
    titleCandidateContractVersion: 1,
    selectedApplication: { id: 'identity-1', evidenceIds: ['evidence-1'] },
    materialQualifiers: [{ id: 'mq-1', detail: 'Window Switch',
      disposition: 'REQUIRED', evidenceIds: ['evidence-1'] }],
    optionalFacts: [{ id: 'of-1', evidenceIds: ['evidence-1'] }],
    restrictedTermDecisions: [],
    finalDisposition: 'COMPLETED',
    blockingIssues: [],
    titleCandidates: [
      { level: 'PREFERRED', title: '2014 Buick Lacrosse Window Switch Premium 12345', characterCount: 48,
        selectedApplicationId: 'identity-1', includedMaterialQualifierIds: ['mq-1'],
        requiredMaterialRepresentations: [{ id: 'mq-1', text: 'Window Switch' }],
        includedOptionalFactIds: ['of-1'], restrictedTermDecisionIds: [] },
      { level: 'COMPACT', title: '2014 Buick Lacrosse Window Switch 12345', characterCount: 41,
        selectedApplicationId: 'identity-1', includedMaterialQualifierIds: ['mq-1'],
        requiredMaterialRepresentations: [{ id: 'mq-1', text: 'Window Switch' }],
        includedOptionalFactIds: [], restrictedTermDecisionIds: [] },
      { level: 'MINIMUM_SAFE', title: '2014 Buick Lacrosse Window Switch 12345', characterCount: 40,
        selectedApplicationId: 'identity-1', includedMaterialQualifierIds: ['mq-1'],
        requiredMaterialRepresentations: [{ id: 'mq-1', text: 'Window Switch' }],
        includedOptionalFactIds: [], restrictedTermDecisionIds: [] }
    ],
    ...overrides
  };
}

const source = { resolved: { fields: { sku: { resolvedValue: '12345' } } } };
const prompt = { userPayload: { resolvedListing: {
  categoryPriorityEvidenceSources: [{ id: 'evidence-1', evidence: 'supported' }]
} } };

test('selects preferred candidate when it passes mechanical contracts', () => {
  const result = selectTitleCandidate(input(), {}, source, prompt);
  assert.equal(result.status, 'selected');
  assert.equal(result.selectedLevel, 'PREFERRED');
  assert.equal(result.generatedTitle, '2014 Buick Lacrosse Window Switch Premium 12345');
});

test('selects compact candidate when preferred exceeds 80 characters', () => {
  const aiResult = input();
  aiResult.titleCandidates[0].title = `${'A'.repeat(75)} 12345`;
  const result = selectTitleCandidate(aiResult, {}, source, prompt);
  assert.equal(result.selectedLevel, 'COMPACT');
  assert.equal(result.candidateEvaluations[0].failedChecks.some(item => item.checkId === 'length-80'), true);
});

test('rejects a candidate missing a required material qualifier reference', () => {
  const aiResult = input();
  aiResult.titleCandidates[0].includedMaterialQualifierIds = [];
  const result = selectTitleCandidate(aiResult, {}, source, prompt);
  assert.equal(result.selectedLevel, 'COMPACT');
  assert.equal(result.candidateEvaluations[0].failedChecks.some(item => item.checkId === 'material-coverage'), true);
});

test('rejects a candidate that references a required qualifier but omits its exact title representation', () => {
  const aiResult = input();
  aiResult.titleCandidates[0].title = '2014 Buick Lacrosse Premium Control 12345';
  const result = selectTitleCandidate(aiResult, {}, source, prompt);
  assert.equal(result.selectedLevel, 'COMPACT');
  assert.equal(result.candidateEvaluations[0].failedChecks.some(item =>
    item.checkId === 'material-representation-missing'), true);
});

test('accepts candidate-specific concise wording for the same required semantic fact', () => {
  const aiResult = input();
  aiResult.materialQualifiers[0].detail = 'Automatic Transmission';
  aiResult.titleCandidates[0].title = `${'A'.repeat(75)} 12345`;
  aiResult.titleCandidates[0].requiredMaterialRepresentations[0].text = 'Automatic Transmission';
  aiResult.titleCandidates[1].title = '2014 Buick Lacrosse Window Switch AT 12345';
  aiResult.titleCandidates[1].requiredMaterialRepresentations[0].text = 'AT';
  aiResult.titleCandidates[2].title = '2014 Buick Lacrosse Window Switch Auto Trans 12345';
  aiResult.titleCandidates[2].requiredMaterialRepresentations[0].text = 'Auto Trans';
  const result = selectTitleCandidate(aiResult, {}, source, prompt);
  assert.equal(result.selectedLevel, 'COMPACT');
  assert.equal(result.candidateEvaluations[1].failedChecks.length, 0);
});

test('rejects incomplete candidate representation IDs', () => {
  const aiResult = input();
  aiResult.titleCandidates[0].requiredMaterialRepresentations = [];
  const result = selectTitleCandidate(aiResult, {}, source, prompt);
  assert.equal(result.selectedLevel, 'COMPACT');
  assert.equal(result.candidateEvaluations[0].failedChecks.some(item =>
    item.checkId === 'material-representation-coverage'), true);
});

test('accepts an optional material qualifier ID in candidate audit metadata', () => {
  const aiResult = input();
  aiResult.materialQualifiers.push({ id: 'mq-optional', detail: 'ECM', disposition: 'OPTIONAL',
    evidenceIds: ['evidence-1'] });
  aiResult.titleCandidates[0].includedMaterialQualifierIds.push('mq-optional');
  const result = selectTitleCandidate(aiResult, {}, source, prompt);
  assert.equal(result.status, 'selected');
  assert.equal(result.selectedLevel, 'PREFERRED');
});

test('accepts repeated identical representation metadata but rejects conflicting duplicate wording', () => {
  const identical = input();
  identical.titleCandidates[0].requiredMaterialRepresentations.push({ id: 'mq-1', text: 'Window Switch' });
  const accepted = selectTitleCandidate(identical, {}, source, prompt);
  assert.equal(accepted.selectedLevel, 'PREFERRED');

  const conflicting = input();
  conflicting.titleCandidates[0].requiredMaterialRepresentations.push({ id: 'mq-1', text: 'Window Control' });
  const rejected = selectTitleCandidate(conflicting, {}, source, prompt);
  assert.equal(rejected.selectedLevel, 'COMPACT');
  assert.equal(rejected.candidateEvaluations[0].failedChecks.some(item =>
    item.checkId === 'material-representation-conflict'), true);
});

test('rejects an unknown material qualifier ID in candidate audit metadata', () => {
  const aiResult = input();
  aiResult.titleCandidates[0].includedMaterialQualifierIds.push('invented-material');
  const result = selectTitleCandidate(aiResult, {}, source, prompt);
  assert.equal(result.selectedLevel, 'COMPACT');
  assert.equal(result.candidateEvaluations[0].failedChecks.some(item =>
    item.checkId === 'unknown-material-qualifier'), true);
});

test('rejects malformed SKU without rewriting the candidate', () => {
  const aiResult = input();
  aiResult.titleCandidates[0].title = '2014 Buick Lacrosse 12345 Window Switch';
  const result = selectTitleCandidate(aiResult, {}, source, prompt);
  assert.equal(result.selectedLevel, 'COMPACT');
  assert.equal(result.candidateEvaluations[0].title, '2014 Buick Lacrosse 12345 Window Switch');
  assert.equal(result.candidateEvaluations[0].failedChecks.some(item => item.checkId === 'sku-placement'), true);
});

test('uses minimum safe candidate as review draft when every candidate fails', () => {
  const aiResult = input({ finalDisposition: 'NEEDS_REVIEW', blockingIssues: [{ code: 'CONFLICT', detail: 'Confirm fitment.' }] });
  for (const candidate of aiResult.titleCandidates) candidate.title = `${'X'.repeat(81)} 12345`;
  const result = selectTitleCandidate(aiResult, {}, source, prompt);
  assert.equal(result.status, 'needs-review');
  assert.equal(result.reviewDraft, aiResult.titleCandidates[2].title);
  assert.equal(result.selectedLevel, null);
});

test('deduplicates the same failed contract check across all three candidates', () => {
  const aiResult = input();
  for (const candidate of aiResult.titleCandidates) {
    candidate.requiredMaterialRepresentations[0].text = 'Missing Required Detail';
  }
  const result = selectTitleCandidate(aiResult, {}, source, prompt);
  assert.equal(result.status, 'needs-review');
  assert.equal(result.failedChecks.filter(check =>
    check.checkId === 'material-representation-missing').length, 1);
});

test('supports the configured 257 hash SKU suffix', () => {
  const aiResult = input();
  aiResult.titleCandidates.forEach(candidate => { candidate.title = candidate.title.replace(/12345$/, '#12345'); });
  const result = selectTitleCandidate(aiResult, { listingContext: { ipnPrefix: '257' } }, source, prompt);
  assert.equal(result.selectedLevel, 'PREFERRED');
});

test('rejects a restricted-term candidate without verified supplied evidence', () => {
  const aiResult = input({ restrictedTermDecisions: [{ id: 'rt-1', term: 'Tested', used: true,
    evidenceVerified: false, evidenceIds: [] }] });
  aiResult.titleCandidates[0].title = '2014 Buick Lacrosse Tested Window Switch 12345';
  aiResult.titleCandidates[0].restrictedTermDecisionIds = ['rt-1'];
  const result = selectTitleCandidate(aiResult, {}, source, prompt);
  assert.equal(result.selectedLevel, 'COMPACT');
  assert.equal(result.candidateEvaluations[0].failedChecks.some(item =>
    item.checkId === 'restricted-term-evidence'), true);
});

test('rejects selected application evidence IDs that were not supplied', () => {
  const aiResult = input();
  aiResult.selectedApplication.evidenceIds = ['invented-evidence'];
  const result = selectTitleCandidate(aiResult, {}, source, prompt);
  assert.equal(result.status, 'needs-review');
  assert.equal(result.candidateEvaluations.every(item => item.failedChecks.some(check =>
    check.checkId === 'selected-application-evidence')), true);
});

test('rejects invented material and optional evidence IDs', () => {
  const aiResult = input();
  aiResult.materialQualifiers[0].evidenceIds = ['rule-id-not-evidence'];
  aiResult.optionalFacts[0].evidenceIds = ['rule-id-not-evidence'];
  const result = selectTitleCandidate(aiResult, {}, source, prompt);
  assert.equal(result.candidateEvaluations[0].failedChecks.some(check => check.checkId === 'material-evidence'), true);
  assert.equal(result.candidateEvaluations[0].failedChecks.some(check => check.checkId === 'optional-evidence'), true);
});

test('requires a verified decision when a configured evidence-check term appears', () => {
  const aiResult = input();
  aiResult.titleCandidates[0].title = '2014 Buick Lacrosse Tested Window Switch 12345';
  const rules = { restrictedTerms: { rules: [{ id: 'rule-tested', term: 'Tested', ruleType: 'requires-authorization' }] } };
  const result = selectTitleCandidate(aiResult, rules, source, prompt);
  assert.equal(result.selectedLevel, 'COMPACT');
  assert.equal(result.candidateEvaluations[0].failedChecks.some(check => check.checkId === 'missing-restricted-decision'), true);
});

test('rejects a compact candidate that introduces a new optional fact', () => {
  const aiResult = input();
  aiResult.titleCandidates[0].includedOptionalFactIds = [];
  aiResult.titleCandidates[1].includedOptionalFactIds = ['of-1'];
  const result = selectTitleCandidate(aiResult, {}, source, prompt);
  assert.equal(result.candidateEvaluations[1].failedChecks.some(check => check.checkId === 'optional-progression'), true);
});

test('binds RETAIN_EXISTING candidates to the exact existing title', () => {
  const aiResult = input({ titleAction: 'RETAIN_EXISTING' });
  const retainedSource = { resolved: { fields: { sku: { resolvedValue: '12345' } } },
    normalized: { fields: { existingTitle: { value: '2014 Buick Lacrosse Window Switch 12345' } } } };
  const result = selectTitleCandidate(aiResult, {}, retainedSource, prompt);
  assert.equal(result.status, 'needs-review');
  assert.equal(result.candidateEvaluations.some(item => item.failedChecks.some(check =>
    check.checkId === 'retain-existing-mismatch')), true);
});

test('non-257 SKU rejects a hash-prefixed suffix', () => {
  const aiResult = input();
  aiResult.titleCandidates[0].title = '2014 Buick Lacrosse Window Switch #12345';
  const result = selectTitleCandidate(aiResult, {}, source, prompt);
  assert.equal(result.selectedLevel, 'COMPACT');
  assert.equal(result.candidateEvaluations[0].failedChecks.some(check => check.checkId === 'sku-placement'), true);
});

test('accepts supplied explicit side evidence as material evidence', () => {
  const aiResult = input();
  aiResult.materialQualifiers[0].evidenceIds = ['side-evidence-001'];
  const sidePrompt = { userPayload: { resolvedListing: {
    categoryPriorityEvidenceSources: [{ id: 'evidence-1', evidence: 'supported' }]
  }, requiredDecisionCoverage: { explicitSideEvidence: [
    { id: 'side-evidence-001', source: 'Item Specifics', value: 'Driver Left' }
  ] } } };
  const result = selectTitleCandidate(aiResult, {}, source, sidePrompt);
  assert.equal(result.status, 'selected');
  assert.equal(result.selectedLevel, 'PREFERRED');
});

test('unused restricted-term audit references do not block a title without the term', () => {
  const aiResult = input({ restrictedTermDecisions: [{ id: 'rt-unused', term: 'HVAC', used: false,
    evidenceVerified: false, evidenceIds: [] }] });
  aiResult.titleCandidates.forEach(candidate => { candidate.restrictedTermDecisionIds = ['rt-unused']; });
  const rules = { restrictedTerms: { rules: [
    { id: 'rule-hvac', term: 'HVAC', ruleType: 'requires-authorization' }
  ] } };
  const result = selectTitleCandidate(aiResult, rules, source, prompt);
  assert.equal(result.status, 'selected');
  assert.equal(result.selectedLevel, 'PREFERRED');
});

test('runtime count is authoritative when AI reports an incorrect over-limit count', () => {
  const aiResult = input({ finalDisposition: 'NEEDS_REVIEW', blockingIssues: [
    { code: 'LENGTH_LIMIT', detail: 'AI counted 86 characters.', evidenceIds: [] }
  ] });
  aiResult.titleCandidates[0].characterCount = 86;
  const result = selectTitleCandidate(aiResult, {}, source, prompt);
  assert.equal(result.status, 'selected');
  assert.equal(result.selectedLevel, 'PREFERRED');
});

test('a genuine non-length blocker still requires review', () => {
  const aiResult = input({ finalDisposition: 'NEEDS_REVIEW', blockingIssues: [
    { code: 'SOURCE_CONFLICT', detail: 'Left and right sources conflict.', evidenceIds: ['evidence-1'] }
  ] });
  const result = selectTitleCandidate(aiResult, {}, source, prompt);
  assert.equal(result.status, 'needs-review');
  assert.equal(result.selectedLevel, 'PREFERRED');
});

test('unused optional qualifier evidence metadata does not block candidates', () => {
  const aiResult = input();
  aiResult.materialQualifiers.push({ id: 'mq-optional', detail: 'Color Black', disposition: 'OPTIONAL',
    evidenceIds: ['audit-id-not-supplied'] });
  const result = selectTitleCandidate(aiResult, {}, source, prompt);
  assert.equal(result.status, 'selected');
  assert.equal(result.selectedLevel, 'PREFERRED');
});

test('an audit qualifier ID is not accepted as a supplied evidence ID', () => {
  const aiResult = input();
  aiResult.materialQualifiers[0].evidenceIds = ['existing-title-qualifier-001'];
  const auditPrompt = { userPayload: { resolvedListing: {
    categoryPriorityEvidenceSources: [{ id: 'evidence-1', evidence: 'supported' }]
  }, requiredDecisionCoverage: { explicitExistingTitleQualifiers: [
    { id: 'existing-title-qualifier-001', evidenceId: 'evidence-1', value: 'Driver Left' }
  ] } } };
  const result = selectTitleCandidate(aiResult, {}, source, auditPrompt);
  assert.equal(result.status, 'needs-review');
  assert.equal(result.candidateEvaluations[0].failedChecks.some(check => check.checkId === 'material-evidence'), true);
});

test('rejects candidates that narrow a supported preferred advertised year scope', () => {
  const aiResult = input();
  aiResult.selectedApplication.yearRange = '2005';
  const yearPrompt = { userPayload: {
    resolvedListing: {
      categoryPriorityEvidenceSources: [{ id: 'evidence-1', evidence: 'supported' }]
    },
    canonicalListingContext: { vehicle: {
      allowedYearScopes: ['2003', '2005-2006'],
      preferredYearScope: '2005-2006'
    } }
  } };
  const result = selectTitleCandidate(aiResult, {}, source, yearPrompt);
  assert.equal(result.status, 'needs-review');
  assert.equal(result.candidateEvaluations.every(item => item.failedChecks.some(check =>
    check.checkId === 'preferred-year-scope')), true);
});

test('allows an advertised year choice when no preferred scope is established', () => {
  const aiResult = input();
  aiResult.selectedApplication.yearRange = '2005';
  const yearPrompt = { userPayload: {
    resolvedListing: {
      categoryPriorityEvidenceSources: [{ id: 'evidence-1', evidence: 'supported' }]
    },
    canonicalListingContext: { vehicle: {
      allowedYearScopes: ['2003', '2005-2006'],
      preferredYearScope: null
    } }
  } };
  const result = selectTitleCandidate(aiResult, {}, source, yearPrompt);
  assert.equal(result.status, 'selected');
});

function inputV2(overrides = {}) {
  return {
    titleCandidateContractVersion: 2,
    titleAction: 'REWRITE',
    selectedApplication: { id: 'identity-1', yearRange: '2014', evidenceIds: ['evidence-1'] },
    requiredFacts: [{ id: 'rf-1', detail: 'Driver Left', titleText: 'Driver Left',
      protectedTokens: ['Driver Left'], evidenceIds: ['evidence-1'] }],
    optionalFacts: [
      { id: 'of-1', detail: 'MPN 9060216', evidenceIds: ['evidence-1'], buyerValueRank: 1 },
      { id: 'of-2', detail: 'Black', evidenceIds: ['evidence-1'], buyerValueRank: 3 }
    ],
    restrictedTermDecisions: [], finalDisposition: 'COMPLETED', blockingIssues: [],
    titleCandidates: [
      { level: 'BEST', title: '2014 Buick Lacrosse Driver Left Window Switch MPN 9060216 12345', characterCount: 64,
        selectedApplicationId: 'identity-1', includedRequiredFactIds: ['rf-1'],
        includedOptionalFactIds: ['of-1'], restrictedTermDecisionIds: [] },
      { level: 'SAFE_FALLBACK', title: '2014 Buick Lacrosse Driver Left Window Switch 12345', characterCount: 53,
        selectedApplicationId: 'identity-1', includedRequiredFactIds: ['rf-1'],
        includedOptionalFactIds: [], restrictedTermDecisionIds: [] }
    ],
    ...overrides
  };
}

test('version 2 selects BEST when both finished titles pass objective checks', () => {
  const result = selectTitleCandidate(inputV2(), {}, source, prompt);
  assert.equal(result.status, 'selected');
  assert.equal(result.selectedLevel, 'BEST');
});

test('version 2 does not replace valid BEST merely because fallback is shorter', () => {
  const aiResult = inputV2();
  aiResult.titleCandidates[0].includedOptionalFactIds = [];
  const result = selectTitleCandidate(aiResult, {}, source, prompt);
  assert.equal(result.selectedLevel, 'BEST');
});

test('version 2 selection ignores contradictory optional ranking metadata', () => {
  const aiResult = inputV2();
  aiResult.titleCandidates[0].includedOptionalFactIds = [];
  aiResult.titleCandidates[1].includedOptionalFactIds = ['of-1'];

  const result = selectTitleCandidate(aiResult, {}, source, prompt);

  assert.equal(result.selectedLevel, 'BEST');
});

test('version 2 falls back when BEST exceeds 80 characters', () => {
  const aiResult = inputV2();
  aiResult.titleCandidates[0].title = `${'X'.repeat(75)} 12345`;
  const result = selectTitleCandidate(aiResult, {}, source, prompt);
  assert.equal(result.status, 'selected');
  assert.equal(result.selectedLevel, 'SAFE_FALLBACK');
});

test('version 2 rejects a title that omits an AI-declared required fact', () => {
  const aiResult = inputV2();
  aiResult.titleCandidates[0].title = '2014 Buick Lacrosse Window Switch MPN 9060216 12345';

  const result = selectTitleCandidate(aiResult, {}, source, prompt);

  assert.equal(result.selectedLevel, 'SAFE_FALLBACK');
  assert.equal(result.candidateEvaluations[0].failedChecks.some(check =>
    check.checkId === 'required-fact-representation'), true);
});

test('version 2 rejects vague required-fact wording that loses material identifiers', () => {
  const aiResult = inputV2();
  aiResult.requiredFacts = [{ id: 'rf-vin',
    detail: '2010 V70 thru VIN 118028', titleText: 'VIN Limits',
    protectedTokens: ['V70', '118028'], evidenceIds: ['evidence-1'] }];

  const result = selectTitleCandidate(aiResult, {}, source, prompt);

  assert.equal(result.status, 'needs-review');
  assert.equal(result.candidateEvaluations.every(item => item.failedChecks.some(check =>
    check.checkId === 'required-fact-protected-token')), true);
});

test('version 2 binds selected year coverage to the cited application rows', () => {
  const aiResult = inputV2();
  aiResult.selectedApplication = { id: 'app-lexus', yearRange: '2004-2013',
    make: 'Lexus', model: 'RX330', productIdentity: 'Rear Differential', evidenceIds: ['app-lexus'] };
  aiResult.titleCandidates.forEach(candidate => { candidate.selectedApplicationId = 'app-lexus'; });
  const atomicPrompt = { userPayload: {
    resolvedListing: { categoryPriorityEvidenceSources: [{ id: 'evidence-1', evidence: 'Driver Left' }] },
    canonicalListingContext: { vehicle: { preferredYearScope: null, advertisedYearScopes: [],
      eligibleApplications: [{ id: 'app-lexus', startYear: 2004, endYear: 2006,
        evidence: '2004-2006 Lexus RX330 Rear carrier' }] } }
  } };

  const result = selectTitleCandidate(aiResult, {}, source, atomicPrompt);

  assert.equal(result.status, 'needs-review');
  assert.equal(result.candidateEvaluations.every(item => item.failedChecks.some(check =>
    check.checkId === 'selected-application-year-coverage')), true);
});

test('version 2 does not create review from omitted duplicate required-fact audit IDs', () => {
  const aiResult = inputV2();
  aiResult.titleCandidates.forEach(candidate => { candidate.includedRequiredFactIds = []; });
  const result = selectTitleCandidate(aiResult, {}, source, prompt);
  assert.equal(result.status, 'selected');
  assert.equal(result.selectedLevel, 'BEST');
  assert.equal(result.failedChecks.some(check => check.checkId === 'required-fact-coverage'), false);
});

test('version 2 preserves genuine AI blockers even when a title is mechanically valid', () => {
  const aiResult = inputV2({ finalDisposition: 'NEEDS_REVIEW', blockingIssues: [
    { code: 'SOURCE_CONFLICT', detail: 'Opposite sides conflict.', evidenceIds: ['evidence-1'] }
  ] });
  const result = selectTitleCandidate(aiResult, {}, source, prompt);
  assert.equal(result.status, 'needs-review');
  assert.equal(result.selectedLevel, 'BEST');
});

test('version 2 rejects silent narrowing of disconnected advertised year scopes', () => {
  const aiResult = inputV2();
  aiResult.selectedApplication.yearRange = '2005';
  const disconnectedPrompt = { userPayload: {
    resolvedListing: { categoryPriorityEvidenceSources: [{ id: 'evidence-1', evidence: 'supported' }] },
    canonicalListingContext: { vehicle: {
      advertisedYearScopes: ['2003', '2005-2006'], requiresApplicationResolution: true,
      allowedYearScopes: ['2003', '2005-2006'], preferredYearScope: null
    } }
  } };

  const result = selectTitleCandidate(aiResult, {}, source, disconnectedPrompt);

  assert.equal(result.status, 'needs-review');
  assert.equal(result.failedChecks.some(check => check.checkId === 'advertised-year-scopes'), true);
});

test('version 2 accepts an exact combined representation of disconnected advertised scopes', () => {
  const aiResult = inputV2();
  aiResult.selectedApplication.yearRange = '2003, 2005-2006';
  const disconnectedPrompt = { userPayload: {
    resolvedListing: { categoryPriorityEvidenceSources: [{ id: 'evidence-1', evidence: 'supported' }] },
    canonicalListingContext: { vehicle: {
      advertisedYearScopes: ['2003', '2005-2006'], requiresApplicationResolution: true,
      allowedYearScopes: ['2003', '2005-2006'], preferredYearScope: null
    } }
  } };

  const result = selectTitleCandidate(aiResult, {}, source, disconnectedPrompt);

  assert.equal(result.status, 'selected');
});

function inputV3(overrides = {}) {
  return {
    titleCandidateContractVersion: 3,
    titleAction: 'REWRITE',
    selectedApplicationScope: { applicationIds: ['app-2009', 'app-2010'], yearRange: '2009-2010',
      make: 'Volvo', model: '70 Series', productIdentity: 'Engine Bay Fuse Box',
      titleText: '2009-2010 Volvo 70 Series Engine Bay Fuse Box', evidenceIds: ['evidence-1'] },
    requiredFacts: [{ id: 'rf-vin', fact: 'VIN-bounded application',
      titleText: 'Thru VIN 118028', evidenceIds: ['evidence-1'] }],
    optionalFacts: [], restrictedTermDecisions: [], sourceFactDecisions: {},
    finalTitle: '2009-2010 Volvo 70 Series Engine Bay Fuse Box Thru VIN 118028 12345',
    characterCount: 68, finalDisposition: 'COMPLETED', blockingIssues: [],
    ...overrides
  };
}

const promptV3 = { userPayload: {
  resolvedListing: { categoryPriorityEvidenceSources: [{ id: 'evidence-1', evidence: 'supported' }] },
  canonicalListingContext: { vehicle: { preferredYearScope: '2009-2010', eligibleApplications: [
    { id: 'app-2009', startYear: 2009, endYear: 2009, evidence: '2009 Volvo 70 Series fuse box' },
    { id: 'app-2010', startYear: 2010, endYear: 2010, evidence: '2010 Volvo 70 Series fuse box' }
  ] } }
} };

test('version 3 rejects a missing source-fact assessment instead of silently completing', () => {
  const factPrompt = structuredClone(promptV3);
  factPrompt.userPayload.sourceFactInventory = [{ id: 'fact-side', kind: 'SIDE', text: 'Driver Left',
    evidenceIds: ['evidence-1'], applicationIds: [], yearScopes: [] }];
  const result = selectTitleCandidate(inputV3(), {}, source, factPrompt);
  assert.equal(result.status, 'needs-review');
  assert.equal(result.failedChecks.some(check => check.checkId === 'source-fact-decision-coverage'), true);
});

test('version 3 accepts an assessed safe omission without creating review', () => {
  const factPrompt = structuredClone(promptV3);
  factPrompt.userPayload.sourceFactInventory = [{ id: 'fact-color', kind: 'SOURCE_TITLE_QUALIFIER', text: 'Black',
    evidenceIds: ['evidence-1'], applicationIds: [], yearScopes: [] }];
  const aiResult = inputV3({ sourceFactDecisions: { 'fact-color': { disposition: 'SAFE_TO_OMIT',
    titleText: '', evidenceIds: ['evidence-1'], reason: 'Color does not alter selected compatibility.' } } });
  const result = selectTitleCandidate(aiResult, {}, source, factPrompt);
  assert.equal(result.status, 'selected');
});

test('version 3 accepts canonical evidence for a source fact that was inventoried with a synthetic alias', () => {
  const factPrompt = structuredClone(promptV3);
  factPrompt.userPayload.sourceFactInventory = [{ id: 'fact-side', kind: 'SIDE', text: 'Driver Left LH',
    evidenceIds: ['side-evidence-001'], applicationIds: [], yearScopes: [] }];
  const aiResult = inputV3({
    titleBody: '2009-2010 Volvo 70 Series Engine Bay Fuse Box Driver Left Thru VIN 118028',
    finalTitle: '',
    sourceFactDecisions: { 'fact-side': { disposition: 'INCLUDED', titleText: 'Driver Left',
      evidenceIds: ['evidence-1'], reason: 'Canonical supplied title evidence supports the side.' } }
  });
  const result = selectTitleCandidate(aiResult, {}, source, factPrompt);
  assert.equal(result.status, 'selected');
  assert.equal(result.failedChecks.some(check => check.checkId === 'source-fact-decision-evidence'), false);
});

test('version 3 restores source-title-backed useful optionals one at a time while space remains', () => {
  const sourcePrompt = structuredClone(promptV3);
  sourcePrompt.userPayload.canonicalListingContext = { vehicle: {} };
  sourcePrompt.userPayload.resolvedListing.categoryPriorityEvidenceSources = [
    { id: 'evidence-1', source: 'Current eBay Title',
      evidence: '2010 Audi A6 Automatic Transmission 4.2L 6 Speed KKU 09L300041K 12345' }
  ];
  const aiResult = inputV3({
    selectedApplicationScope: { applicationIds: [], yearRange: '2010', make: 'Audi', model: 'A6',
      productIdentity: 'Automatic Transmission', titleText: '2010 Audi A6 Automatic Transmission',
      evidenceIds: ['evidence-1'] },
    requiredFacts: [], titleBody: '2010 Audi A6 Automatic Transmission 6 Speed', finalTitle: '',
    optionalFacts: [
      { id: 'size', detail: 'Engine displacement', titleText: '4.2L', evidenceIds: ['evidence-1'],
        buyerValueRank: 1, included: false, materiality: 'USEFUL_OPTIONAL', omissionReason: 'NO_SPACE',
        removalClass: 'DESCRIPTOR' },
      { id: 'code', detail: 'Transmission code', titleText: 'KKU', evidenceIds: ['evidence-1'],
        buyerValueRank: 2, included: false, materiality: 'USEFUL_OPTIONAL', omissionReason: 'NO_SPACE',
        removalClass: 'DESCRIPTOR' },
      { id: 'mpn', detail: 'Manufacturer part number', titleText: '09L300041K', evidenceIds: ['evidence-1'],
        buyerValueRank: 3, included: false, materiality: 'USEFUL_OPTIONAL', omissionReason: 'NO_SPACE',
        removalClass: 'MPN' }
    ]
  });
  const result = selectTitleCandidate(aiResult, {}, source, sourcePrompt);
  assert.equal(result.status, 'selected');
  assert.equal(result.selectedTitle, '2010 Audi A6 Automatic Transmission 6 Speed 4.2L KKU 09L300041K 12345');
  assert.deepEqual(result.restoredOptionalFactIds, ['size', 'code', 'mpn']);
});

test('version 3 restores verified buyer-useful source details omitted as lower buyer value when they fit', () => {
  const sourcePrompt = structuredClone(promptV3);
  sourcePrompt.userPayload.canonicalListingContext = { vehicle: {} };
  sourcePrompt.userPayload.resolvedListing.categoryPriorityEvidenceSources = [
    { id: 'evidence-title', source: 'Current eBay Title',
      evidence: '2012 Subaru Impreza Automatic Transmission 2.0L Without Turbo CVT 12345' },
    { id: 'evidence-fitment', source: 'Part Fitment',
      evidence: '2012 IMPREZA 2.0L, without turbo, CVT' }
  ];
  const aiResult = inputV3({
    selectedApplicationScope: { applicationIds: [], yearRange: '2012', make: 'Subaru', model: 'Impreza',
      productIdentity: 'Automatic Transmission', titleText: '2012 Subaru Impreza Automatic Transmission',
      evidenceIds: ['evidence-title', 'evidence-fitment'] },
    requiredFacts: [], titleBody: '2012 Subaru Impreza Automatic Transmission 2.0L', finalTitle: '',
    optionalFacts: [
      { id: 'without-turbo', detail: 'Without turbo configuration', titleText: 'Without Turbo',
        evidenceIds: ['evidence-title', 'evidence-fitment'], buyerValueRank: 1, included: false,
        materiality: 'USEFUL_OPTIONAL', omissionReason: 'LOWER_BUYER_VALUE', removalClass: 'DESCRIPTOR' },
      { id: 'cvt', detail: 'CVT transmission type', titleText: 'CVT',
        evidenceIds: ['evidence-title', 'evidence-fitment'], buyerValueRank: 2, included: false,
        materiality: 'USEFUL_OPTIONAL', omissionReason: 'LOWER_BUYER_VALUE', removalClass: 'DESCRIPTOR' }
    ]
  });
  const result = selectTitleCandidate(aiResult, {}, source, sourcePrompt);
  assert.equal(result.status, 'selected');
  assert.equal(result.selectedTitle,
    '2012 Subaru Impreza Automatic Transmission 2.0L Without Turbo CVT 12345');
  assert.deepEqual(result.restoredOptionalFactIds, ['without-turbo', 'cvt']);
});

test('version 3 restores an approved structured MPN omitted for space when it actually fits', () => {
  const mpnPrompt = structuredClone(promptV3);
  mpnPrompt.userPayload.canonicalListingContext = { vehicle: {} };
  mpnPrompt.userPayload.resolvedListing.categoryPriorityEvidenceSources = [
    { id: 'evidence-mpn', source: 'Item Specifics: Manufacturer Part Number', evidence: 'CC4369270D75' }
  ];
  const aiResult = inputV3({
    selectedApplicationScope: { applicationIds: [], yearRange: '2008-2010 2012-2017', make: 'Mazda', model: '5',
      productIdentity: 'Sun Visor', titleText: '2008-2010 2012-2017 Mazda 5 Sun Visor',
      evidenceIds: ['evidence-mpn'] },
    requiredFacts: [], titleBody: '2008-2010 2012-2017 Mazda 5 Sun Visor Passenger Right', finalTitle: '',
    optionalFacts: [{ id: 'mpn', detail: 'Manufacturer Part Number CC4369270D75', titleText: 'CC4369270D75',
      evidenceIds: ['evidence-mpn'], buyerValueRank: 1, included: false,
      materiality: 'USEFUL_OPTIONAL', omissionReason: 'NO_SPACE', removalClass: 'MPN' }]
  });
  const result = selectTitleCandidate(aiResult, {}, source, mpnPrompt);
  assert.equal(result.status, 'selected');
  assert.equal(result.selectedTitle,
    '2008-2010 2012-2017 Mazda 5 Sun Visor Passenger Right CC4369270D75 12345');
  assert.deepEqual(result.restoredOptionalFactIds, ['mpn']);
});

test('version 3 repairs a buyer-critical false no-space omission when the fact fits', () => {
  const sourcePrompt = structuredClone(promptV3);
  sourcePrompt.userPayload.canonicalListingContext = { vehicle: {} };
  sourcePrompt.userPayload.resolvedListing.categoryPriorityEvidenceSources = [
    { id: 'evidence-title', source: 'Current eBay Title',
      evidence: '2011-2015 Hyundai Sonata Driver Sun Visor Hybrid 12345' },
    { id: 'evidence-fitment', source: 'Part Fitment', evidence: '2011-2015 SONATA, Hybrid' }
  ];
  const aiResult = inputV3({
    selectedApplicationScope: { applicationIds: [], yearRange: '2011-2015', make: 'Hyundai', model: 'Sonata',
      productIdentity: 'Sun Visor', titleText: '2011-2015 Hyundai Sonata Sun Visor',
      evidenceIds: ['evidence-title', 'evidence-fitment'] },
    requiredFacts: [], titleBody: '2011-2015 Hyundai Sonata Sun Visor Driver Left', finalTitle: '',
    optionalFacts: [{ id: 'hybrid', detail: 'Hybrid-specific visor', titleText: 'Hybrid',
      evidenceIds: ['evidence-title', 'evidence-fitment'], buyerValueRank: 1, included: false,
      materiality: 'BUYER_CRITICAL', omissionReason: 'NO_SPACE', removalClass: 'DESCRIPTOR' }]
  });
  const result = selectTitleCandidate(aiResult, {}, source, sourcePrompt);
  assert.equal(result.status, 'selected');
  assert.equal(result.selectedTitle, '2011-2015 Hyundai Sonata Sun Visor Driver Left Hybrid 12345');
  assert.deepEqual(result.restoredOptionalFactIds, ['hybrid']);
  assert.equal(result.failedChecks.some(check => check.checkId === 'false-no-space'), false);
});

test('version 3 leaves a safely omitted source-title detail omitted even when space remains', () => {
  const sourcePrompt = structuredClone(promptV3);
  sourcePrompt.userPayload.canonicalListingContext = { vehicle: {} };
  sourcePrompt.userPayload.resolvedListing.categoryPriorityEvidenceSources = [
    { id: 'evidence-title', source: 'Current eBay Title', evidence: '2012 Subaru Impreza Fuel Door Black 12345' }
  ];
  const aiResult = inputV3({
    selectedApplicationScope: { applicationIds: [], yearRange: '2012', make: 'Subaru', model: 'Impreza',
      productIdentity: 'Fuel Door', titleText: '2012 Subaru Impreza Fuel Door', evidenceIds: ['evidence-title'] },
    requiredFacts: [], titleBody: '2012 Subaru Impreza Fuel Door', finalTitle: '',
    optionalFacts: [{ id: 'color', detail: 'Black color', titleText: 'Black', evidenceIds: ['evidence-title'],
      buyerValueRank: 1, included: false, materiality: 'USEFUL_OPTIONAL', omissionReason: 'SAFE_IN_FITMENT',
      removalClass: 'DESCRIPTOR' }]
  });
  const result = selectTitleCandidate(aiResult, {}, source, sourcePrompt);
  assert.equal(result.status, 'selected');
  assert.equal(result.selectedTitle, '2012 Subaru Impreza Fuel Door 12345');
  assert.deepEqual(result.restoredOptionalFactIds, []);
});

test('version 3 does not restore cosmetic no-space enrichment merely because it fits', () => {
  const sourcePrompt = structuredClone(promptV3);
  sourcePrompt.userPayload.canonicalListingContext = { vehicle: {} };
  sourcePrompt.userPayload.resolvedListing.categoryPriorityEvidenceSources = [
    { id: 'evidence-title', source: 'Current eBay Title', evidence: '2012 Subaru Impreza Fuel Door Gray 12345' }
  ];
  const aiResult = inputV3({
    selectedApplicationScope: { applicationIds: [], yearRange: '2012', make: 'Subaru', model: 'Impreza',
      productIdentity: 'Fuel Door', titleText: '2012 Subaru Impreza Fuel Door', evidenceIds: ['evidence-title'] },
    requiredFacts: [], titleBody: '2012 Subaru Impreza Fuel Door', finalTitle: '',
    optionalFacts: [{ id: 'color', detail: 'Gray color', titleText: 'Gray', evidenceIds: ['evidence-title'],
      buyerValueRank: 1, included: false, materiality: 'USEFUL_OPTIONAL', omissionReason: 'NO_SPACE',
      removalClass: 'DESCRIPTOR' }]
  });
  const result = selectTitleCandidate(aiResult, {}, source, sourcePrompt);
  assert.equal(result.status, 'selected');
  assert.equal(result.selectedTitle, '2012 Subaru Impreza Fuel Door 12345');
  assert.deepEqual(result.restoredOptionalFactIds, []);
});

test('version 3 does not mutate an exact RETAIN_EXISTING title while restoring optionals', () => {
  const existing = '2003-2007 Nissan Murano Air Filter Housing Box 12345';
  const existingSource = { resolved: { fields: { sku: { resolvedValue: '12345' },
    title: { resolvedValue: existing } } } };
  const sourcePrompt = structuredClone(promptV3);
  sourcePrompt.userPayload.canonicalListingContext = { vehicle: {} };
  sourcePrompt.userPayload.existingTitle = { currentTitle: existing };
  sourcePrompt.userPayload.resolvedListing.categoryPriorityEvidenceSources = [
    { id: 'evidence-mpn', source: 'Item Specifics: Manufacturer Part Number', evidence: '16500CA000' }
  ];
  const aiResult = inputV3({ titleAction: 'RETAIN_EXISTING',
    selectedApplicationScope: { applicationIds: [], yearRange: '2003-2007', make: 'Nissan', model: 'Murano',
      productIdentity: 'Air Filter Housing Box', titleText: '2003-2007 Nissan Murano Air Filter Housing Box',
      evidenceIds: ['evidence-mpn'] },
    requiredFacts: [], titleBody: existing.replace(/ 12345$/, ''), finalTitle: existing,
    optionalFacts: [{ id: 'mpn', detail: 'Manufacturer Part Number 16500CA000', titleText: '16500CA000',
      evidenceIds: ['evidence-mpn'], buyerValueRank: 1, included: false,
      materiality: 'USEFUL_OPTIONAL', omissionReason: 'NO_SPACE', removalClass: 'MPN' }]
  });
  const result = selectTitleCandidate(aiResult, {}, existingSource, sourcePrompt);
  assert.equal(result.status, 'selected');
  assert.equal(result.selectedTitle, existing);
  assert.deepEqual(result.restoredOptionalFactIds, []);
});

test('version 3 does not restore a qualifier supported by only part of the selected year scope', () => {
  const scopedPrompt = structuredClone(promptV3);
  scopedPrompt.userPayload.canonicalListingContext.vehicle = { preferredYearScope: '2011-2015',
    eligibleApplications: [
      { id: 'app-2011', startYear: 2011, endYear: 2011,
        evidence: '2011 Hyundai Sonata driver sun visor panoramic roof' },
      { id: 'app-2012-2015', startYear: 2012, endYear: 2015,
        evidence: '2012-2015 Hyundai Sonata driver sun visor panoramic roof Hybrid' }
    ] };
  scopedPrompt.userPayload.resolvedListing.categoryPriorityEvidenceSources = [
    { id: 'evidence-fitment', source: 'Part Fitment',
      evidence: '2011 Hyundai Sonata; 2012-2015 Hyundai Sonata Hybrid' }
  ];
  const aiResult = inputV3({
    selectedApplicationScope: { applicationIds: ['app-2011', 'app-2012-2015'], yearRange: '2011-2015',
      make: 'Hyundai', model: 'Sonata', productIdentity: 'Sun Visor',
      titleText: '2011-2015 Hyundai Sonata Sun Visor', evidenceIds: ['evidence-fitment'] },
    requiredFacts: [], titleBody: '2011-2015 Hyundai Sonata Sun Visor Driver Left Panoramic Roof', finalTitle: '',
    optionalFacts: [{ id: 'hybrid', detail: 'Hybrid-specific visor', titleText: 'Hybrid',
      evidenceIds: ['evidence-fitment'], buyerValueRank: 1, included: false,
      materiality: 'BUYER_CRITICAL', omissionReason: 'NO_SPACE', removalClass: 'DESCRIPTOR' }]
  });
  const result = selectTitleCandidate(aiResult, {}, source, scopedPrompt);
  assert.equal(result.generatedTitle.includes('Hybrid'), false);
  assert.deepEqual(result.restoredOptionalFactIds, []);
});

test('version 3 skips an oversized restoration and still tries the next shorter fact', () => {
  const sourcePrompt = structuredClone(promptV3);
  sourcePrompt.userPayload.canonicalListingContext = { vehicle: {} };
  sourcePrompt.userPayload.resolvedListing.categoryPriorityEvidenceSources = [
    { id: 'evidence-title', source: 'Current eBay Title',
      evidence: '2012 Subaru Impreza Automatic Transmission Without Automatic Temperature Control CVT 12345' }
  ];
  const aiResult = inputV3({
    selectedApplicationScope: { applicationIds: [], yearRange: '2012', make: 'Subaru', model: 'Impreza',
      productIdentity: 'Automatic Transmission', titleText: '2012 Subaru Impreza Automatic Transmission',
      evidenceIds: ['evidence-title'] },
    requiredFacts: [], titleBody: '2012 Subaru Impreza Automatic Transmission With Verified Configuration',
    finalTitle: '', optionalFacts: [
      { id: 'temp', detail: 'Without automatic temperature control',
        titleText: 'Without Automatic Temperature Control', evidenceIds: ['evidence-title'],
        buyerValueRank: 1, included: false, materiality: 'USEFUL_OPTIONAL', omissionReason: 'NO_SPACE',
        removalClass: 'DESCRIPTOR' },
      { id: 'cvt', detail: 'CVT transmission type', titleText: 'CVT', evidenceIds: ['evidence-title'],
        buyerValueRank: 2, included: false, materiality: 'USEFUL_OPTIONAL', omissionReason: 'NO_SPACE',
        removalClass: 'DESCRIPTOR' }
    ]
  });
  const result = selectTitleCandidate(aiResult, {}, source, sourcePrompt);
  assert.equal(result.generatedTitle.includes('Without Automatic Temperature Control'), false);
  assert.equal(result.generatedTitle.includes('CVT'), true);
  assert.deepEqual(result.restoredOptionalFactIds, ['cvt']);
});

test('version 3 never removes redundant or overlength optionals from RETAIN_EXISTING', () => {
  const existing = '2015 Jeep Renegade Instrument Cluster MPH 160 MPH 12345';
  const existingSource = { resolved: { fields: { sku: { resolvedValue: '12345' },
    title: { resolvedValue: existing } } } };
  const retainedPrompt = structuredClone(promptV3);
  retainedPrompt.userPayload.canonicalListingContext = { vehicle: {} };
  retainedPrompt.userPayload.existingTitle = { currentTitle: existing };
  const aiResult = inputV3({ titleAction: 'RETAIN_EXISTING',
    selectedApplicationScope: { applicationIds: [], yearRange: '2015', make: 'Jeep', model: 'Renegade',
      productIdentity: 'Instrument Cluster', titleText: '2015 Jeep Renegade Instrument Cluster',
      evidenceIds: ['evidence-1'] }, requiredFacts: [], titleBody: existing.replace(/ 12345$/, ''), finalTitle: existing,
    optionalFacts: [
      { id: 'mph', detail: 'MPH scale', titleText: 'MPH', evidenceIds: ['evidence-1'], buyerValueRank: 2,
        included: true, materiality: 'USEFUL_OPTIONAL', omissionReason: 'INCLUDED', removalClass: 'DESCRIPTOR' },
      { id: '160-mph', detail: '160 MPH scale', titleText: '160 MPH', evidenceIds: ['evidence-1'], buyerValueRank: 1,
        included: true, materiality: 'USEFUL_OPTIONAL', omissionReason: 'INCLUDED', removalClass: 'DESCRIPTOR' }
    ]
  });
  const result = selectTitleCandidate(aiResult, {}, existingSource, retainedPrompt);
  assert.equal(result.status, 'selected');
  assert.equal(result.selectedTitle, existing);
  assert.deepEqual(result.removedOptionalFactIds, []);
});

test('version 3 does not remove represented wording based only on absent longer metadata', () => {
  const aiResult = inputV3({ requiredFacts: [],
    selectedApplicationScope: { ...inputV3().selectedApplicationScope,
      productIdentity: 'Instrument Cluster', titleText: '2015 Jeep Renegade Instrument Cluster' },
    titleBody: '2015 Jeep Renegade Instrument Cluster MPH', finalTitle: '',
    optionalFacts: [
      { id: 'mph', detail: 'MPH scale', titleText: 'MPH', evidenceIds: ['evidence-1'], buyerValueRank: 2,
        included: true, materiality: 'USEFUL_OPTIONAL', omissionReason: 'INCLUDED', removalClass: 'DESCRIPTOR' },
      { id: '160-mph', detail: '160 MPH scale', titleText: '160 MPH', evidenceIds: ['evidence-1'], buyerValueRank: 1,
        included: true, materiality: 'USEFUL_OPTIONAL', omissionReason: 'INCLUDED', removalClass: 'DESCRIPTOR' }
    ]
  });
  const result = selectTitleCandidate(aiResult, {}, source, promptV3);
  assert.equal(result.generatedTitle.includes('Cluster MPH'), true);
});

test('version 3 requires included source facts to appear in the title', () => {
  const factPrompt = structuredClone(promptV3);
  factPrompt.userPayload.sourceFactInventory = [{ id: 'fact-side', kind: 'SIDE', text: 'Driver Left',
    evidenceIds: ['evidence-1'], applicationIds: [], yearScopes: [] }];
  const aiResult = inputV3({ sourceFactDecisions: { 'fact-side': { disposition: 'INCLUDED',
    titleText: 'Driver Left', evidenceIds: ['evidence-1'], reason: 'Side identifies the part.' } } });
  const result = selectTitleCandidate(aiResult, {}, source, factPrompt);
  assert.equal(result.status, 'needs-review');
  assert.equal(result.failedChecks.some(check => check.checkId === 'source-fact-representation'), true);
});

test('version 3 preserves a source-fact blocking decision as genuine review', () => {
  const factPrompt = structuredClone(promptV3);
  factPrompt.userPayload.sourceFactInventory = [{ id: 'fact-side', kind: 'SIDE', text: 'Driver Left or Passenger Right',
    evidenceIds: ['evidence-1'], applicationIds: [], yearScopes: [] }];
  const aiResult = inputV3({ finalDisposition: 'NEEDS_REVIEW', sourceFactDecisions: { 'fact-side': {
    disposition: 'BLOCKING', titleText: '', evidenceIds: ['evidence-1'], reason: 'Trusted side evidence conflicts.'
  } } });
  const result = selectTitleCandidate(aiResult, {}, source, factPrompt);
  assert.equal(result.status, 'needs-review');
  assert.equal(result.genuineBlockingIssues.some(issue => issue.code === 'BLOCKING_SOURCE_FACT'), true);
});

test('version 3 accepts one title backed by a multi-row advertised application scope', () => {
  const result = selectTitleCandidate(inputV3(), {}, source, promptV3);
  assert.equal(result.status, 'selected');
  assert.equal(result.selectedLevel, 'FINAL');
  assert.equal(result.selectedTitle, inputV3().finalTitle);
});

test('version 3 rejects narrowing a supported advertised scope to one row', () => {
  const aiResult = inputV3({ selectedApplicationScope: { ...inputV3().selectedApplicationScope,
    yearRange: '2009-2010', applicationIds: ['app-2010'] } });
  const result = selectTitleCandidate(aiResult, {}, source, promptV3);
  assert.equal(result.status, 'needs-review');
  assert.equal(result.failedChecks.some(check => check.checkId === 'selected-scope-application-coverage'), true);
});

test('version 3 rejects a partial-year VIN restriction flattened across the advertised range', () => {
  const partialPrompt = { userPayload: { resolvedListing: {
    categoryPriorityEvidenceSources: [{ id: 'evidence-1', evidence: 'Thru VIN 118028' }]
  }, canonicalListingContext: { vehicle: { preferredYearScope: '2009-2010', eligibleApplications: [
    { id: 'app-2009', startYear: 2009, endYear: 2009, evidence: '2009 Volvo V70 fuse box' },
    { id: 'app-2010', startYear: 2010, endYear: 2010,
      evidence: '2010 Volvo V70 fuse box thru VIN 118028' }
  ] } } } };
  const result = selectTitleCandidate(inputV3(), {}, source, partialPrompt);
  assert.equal(result.status, 'needs-review');
  assert.equal(result.failedChecks.some(check => check.checkId === 'partial-scope-restriction'), true);
});

test('version 3 exposes configured-equivalent duplication as advisory only', () => {
  const aiResult = inputV3({ requiredFacts: [],
    selectedApplicationScope: { ...inputV3().selectedApplicationScope, productIdentity: 'Engine Control Module',
      titleText: '2009-2010 Volvo 70 Series ECU Engine Control Module' },
    finalTitle: '2009-2010 Volvo 70 Series ECU Engine Control Module 12345' });
  const rules = { terminologyRules: [{ sourceTerm: 'Engine Control Module', replacementTerm: 'ECU' }] };
  const result = selectTitleCandidate(aiResult, rules, source, promptV3);
  assert.equal(result.status, 'selected');
  assert.equal(result.advisories.some(check => check.checkId === 'configured-redundancy'), true);
});

test('version 3 exposes justified omission normalization without blocking completion', () => {
  const aiResult = inputV3({ optionalFacts: [{ id: 'tested', detail: 'Tested wording', titleText: 'Tested',
    evidenceIds: ['evidence-1'], buyerValueRank: 1, included: false,
    materiality: 'NONMATERIAL', omissionReason: 'NO_SPACE' }] });
  const result = selectTitleCandidate(aiResult, {}, source, promptV3);
  assert.equal(result.status, 'selected');
  assert.deepEqual(result.normalizedOmissions, [{ id: 'tested', omissionReason: 'LOWER_BUYER_VALUE' }]);
});

test('version 3 rejects only objective title mechanics and invented references', () => {
  const overLimit = inputV3({ finalTitle: `${'X'.repeat(81)} 12345` });
  const badEvidence = inputV3({ requiredFacts: [
    { id: 'rf-vin', fact: 'VIN-bounded application',
      titleText: 'Thru VIN 118028', evidenceIds: ['invented-evidence'] }
  ] });
  assert.equal(selectTitleCandidate(overLimit, {}, source, promptV3).status, 'needs-review');
  const evidenceResult = selectTitleCandidate(badEvidence, {}, source, promptV3);
  assert.equal(evidenceResult.status, 'needs-review');
  assert.equal(evidenceResult.failedChecks.some(check => check.checkId === 'required-fact-evidence'), true);
});

test('version 3 preserves genuine AI blocking decisions', () => {
  const aiResult = inputV3({ finalDisposition: 'NEEDS_REVIEW', blockingIssues: [
    { code: 'UNRESOLVED_SIDE', detail: 'Trusted evidence conflicts on side.', evidenceIds: ['evidence-1'] }
  ] });
  const result = selectTitleCandidate(aiResult, {}, source, promptV3);
  assert.equal(result.status, 'needs-review');
  assert.equal(result.selectedTitle, aiResult.finalTitle);
  assert.equal(result.genuineBlockingIssues.length, 1);
});

test('version 3 rejects blocker evidence IDs that were not supplied', () => {
  const aiResult = inputV3({ finalDisposition: 'NEEDS_REVIEW', blockingIssues: [
    { code: 'UNRESOLVED_SIDE', detail: 'Trusted evidence conflicts on side.',
      evidenceIds: ['invented-evidence'] }
  ] });
  const result = selectTitleCandidate(aiResult, {}, source, promptV3);
  assert.equal(result.status, 'needs-review');
  assert.equal(result.failedChecks.some(check => check.checkId === 'blocking-issue-evidence'), true);
  assert.deepEqual(result.genuineBlockingIssues, []);
});

test('version 3 rejects evidence-free semantic blockers', () => {
  const aiResult = inputV3({ finalDisposition: 'NEEDS_REVIEW', blockingIssues: [
    { code: 'UNRESOLVED_SIDE', detail: 'Trusted evidence conflicts on side.', evidenceIds: [] }
  ] });
  const result = selectTitleCandidate(aiResult, {}, source, promptV3);
  assert.equal(result.failedChecks.some(check => check.checkId === 'blocking-issue-evidence'), true);
  assert.deepEqual(result.genuineBlockingIssues, []);
});

test('version 3 accepts an evidence-free missing-SKU blocker only when verified SKU is unavailable', () => {
  const aiResult = inputV3({ finalDisposition: 'NEEDS_REVIEW', blockingIssues: [
    { code: 'VERIFIED_SKU_UNAVAILABLE', detail: 'A verified SKU is unavailable.', evidenceIds: [] }
  ] });
  const result = selectTitleCandidate(aiResult, {}, { resolved: { fields: {} } }, promptV3);
  assert.equal(result.status, 'needs-review');
  assert.equal(result.failedChecks.some(check => check.checkId === 'blocking-issue-evidence'), false);
  assert.equal(result.genuineBlockingIssues.length, 1);
});

test('version 3 rejects finalTitle when an AI-declared required titleText is absent', () => {
  const aiResult = inputV3({ finalTitle: '2009-2010 Volvo 70 Series Engine Bay Fuse Box 12345' });
  const result = selectTitleCandidate(aiResult, {}, source, promptV3);
  assert.equal(result.status, 'needs-review');
  assert.equal(result.failedChecks.some(check => check.checkId === 'required-fact-representation'), true);
  assert.match(result.failedChecks.find(check => check.checkId === 'required-fact-representation').message,
    /VIN-bounded application.*Thru VIN 118028/i);
});

test('version 3 treats fact as semantic context and validates only exact titleText', () => {
  const aiResult = inputV3({ requiredFacts: [{ id: 'rf-ac', fact: 'air-conditioning compressor',
    titleText: 'AC Compressor', evidenceIds: ['evidence-1'] }],
  selectedApplicationScope: { ...inputV3().selectedApplicationScope,
    productIdentity: 'AC Compressor', titleText: '2009-2010 Volvo 70 Series AC Compressor' },
  finalTitle: '2009-2010 Volvo 70 Series AC Compressor 12345' });
  const result = selectTitleCandidate(aiResult, {}, source, promptV3);
  assert.equal(result.status, 'selected');
  assert.equal(result.failedChecks.length, 0);
});

test('version 3 application IDs must identify supplied eligible applications', () => {
  const unrelatedEvidence = inputV3({ selectedApplicationScope: { ...inputV3().selectedApplicationScope,
    applicationIds: ['evidence-1'] } });
  const emptyScope = inputV3({ selectedApplicationScope: { ...inputV3().selectedApplicationScope,
    applicationIds: [], evidenceIds: [] } });
  assert.equal(selectTitleCandidate(unrelatedEvidence, {}, source, promptV3).failedChecks.some(check =>
    check.checkId === 'selected-scope-application'), true);
  assert.equal(selectTitleCandidate(emptyScope, {}, source, promptV3).failedChecks.some(check =>
    check.checkId === 'selected-scope-evidence'), true);
});

test('version 3 rejects a final title that omits the selected application identity', () => {
  const aiResult = inputV3({ requiredFacts: [], finalTitle: 'Fuse Box 12345' });
  const result = selectTitleCandidate(aiResult, {}, source, promptV3);
  assert.equal(result.status, 'needs-review');
  assert.equal(result.failedChecks.some(check => check.checkId === 'selected-scope-representation'), true);
});

test('version 3 treats misplaced detail metadata in scope titleText as advisory when title facts remain valid', () => {
  const aiResult = inputV3({ selectedApplicationScope: { ...inputV3().selectedApplicationScope,
    titleText: '2009-2010 Volvo 70 Series Engine Bay Fuse Box Thru VIN 118028 12345' } });
  const result = selectTitleCandidate(aiResult, {}, source, promptV3);
  assert.equal(result.status, 'selected');
  assert.equal(result.advisories.some(check => check.checkId === 'selected-scope-title-text'), true);
});

test('version 3 reports undeclared scope metadata as advisory without overriding the title decision', () => {
  const aiResult = inputV3({ selectedApplicationScope: { ...inputV3().selectedApplicationScope,
    titleText: '2009-2010 Volvo 70 Series Black Engine Bay Fuse Box' },
  requiredFacts: [],
  finalTitle: '2009-2010 Volvo 70 Series Black Engine Bay Fuse Box 12345' });
  const result = selectTitleCandidate(aiResult, {}, source, promptV3);
  assert.equal(result.status, 'selected');
  assert.equal(result.failedChecks.some(check => check.checkId === 'undeclared-scope-detail'), false);
  assert.equal(result.advisories.some(check => check.checkId === 'undeclared-scope-detail'), true);
});

test('version 3 accepts identity components separated by a supported product modifier', () => {
  const aiResult = inputV3({ selectedApplicationScope: { ...inputV3().selectedApplicationScope,
    productIdentity: 'Fuse Box', titleText: '2009-2010 Volvo 70 Series Fuse Box' },
  requiredFacts: [{ id: 'rf-part', fact: 'Engine bay fuse box', titleText: 'Engine Bay Fuse Box',
    evidenceIds: ['evidence-1'] }],
  finalTitle: '2009-2010 Volvo 70 Series Engine Bay Fuse Box 12345' });
  const result = selectTitleCandidate(aiResult, {}, source, promptV3);
  assert.equal(result.status, 'selected');
  assert.equal(result.failedChecks.some(check => check.checkId === 'selected-scope-representation'), false);
});

test('version 3 ignores connector words when validating the same product identity', () => {
  const aiResult = inputV3({ selectedApplicationScope: { ...inputV3().selectedApplicationScope,
    productIdentity: 'AC heater climate control with manual controls',
    titleText: '2009-2010 Volvo 70 Series AC Heater Climate Control' },
  requiredFacts: [],
  titleBody: '2009-2010 Volvo 70 Series AC Heater Climate Control Manual Controls', finalTitle: '' });
  const result = selectTitleCandidate(aiResult, {}, source, promptV3);
  assert.equal(result.failedChecks.some(check => check.checkId === 'selected-scope-representation'), false);
});

test('version 3 does not accept a different product that shares only one identity token', () => {
  const aiResult = inputV3({ selectedApplicationScope: { ...inputV3().selectedApplicationScope,
    productIdentity: 'Engine Control Module', titleText: '2009-2010 Volvo 70 Series Engine Control Module' },
  requiredFacts: [], finalTitle: '2009-2010 Volvo 70 Series Engine Mount 12345' });
  const result = selectTitleCandidate(aiResult, {}, source, promptV3);
  assert.equal(result.status, 'needs-review');
  assert.equal(result.failedChecks.some(check => check.checkId === 'selected-scope-representation'), true);
});

test('version 3 requires included optional titleText to appear in the final title', () => {
  const aiResult = inputV3({ optionalFacts: [{ id: 'opt-cvt', detail: 'CVT', titleText: 'CVT',
    evidenceIds: ['evidence-1'], included: true, materiality: 'BUYER_CRITICAL', omissionReason: 'INCLUDED' }] });
  const result = selectTitleCandidate(aiResult, {}, source, promptV3);
  assert.equal(result.status, 'needs-review');
  assert.equal(result.failedChecks.some(check => check.checkId === 'optional-fact-representation'), true);
});

test('version 3 treats a missing noncritical included optional as advisory metadata', () => {
  const aiResult = inputV3({ optionalFacts: [{ id: 'opt-city', detail: 'Except City', titleText: 'exc. City',
    evidenceIds: ['evidence-1'], included: true, materiality: 'USEFUL_OPTIONAL', omissionReason: 'INCLUDED',
    buyerValueRank: 2, removalClass: 'OTHER' }] });
  const result = selectTitleCandidate(aiResult, {}, source, promptV3);
  assert.equal(result.status, 'selected');
  assert.equal(result.failedChecks.some(check => check.checkId === 'optional-fact-representation'), false);
  assert.equal(result.advisories.some(check => check.checkId === 'optional-fact-representation'), true);
});

test('version 3 keeps a missing buyer-critical included fact as a review failure', () => {
  const aiResult = inputV3({ optionalFacts: [{ id: 'opt-cvt', detail: 'CVT', titleText: 'CVT',
    evidenceIds: ['evidence-1'], included: true, materiality: 'BUYER_CRITICAL', omissionReason: 'INCLUDED',
    buyerValueRank: 1, removalClass: 'OTHER' }] });
  const result = selectTitleCandidate(aiResult, {}, source, promptV3);
  assert.equal(result.status, 'needs-review');
  assert.equal(result.failedChecks.some(check => check.checkId === 'optional-fact-representation'), true);
});

test('version 3 reports an inaccurate AI body count as advisory and trusts runtime length', () => {
  const body = inputV3().finalTitle.replace(/ 12345$/, '');
  const aiResult = inputV3({ titleBodyCharacterCount: body.length + 9 });
  const result = selectTitleCandidate(aiResult, {}, source, promptV3);
  assert.equal(result.status, 'selected');
  assert.equal(result.advisories.some(check => check.checkId === 'title-body-character-count'), true);
});

test('version 3 ignores an AI length-only blocker when runtime proves the complete title fits', () => {
  const titleBody = inputV3().finalTitle.replace(/ 12345$/, '');
  assert.equal(`${titleBody} 12345`.length <= 80, true);
  const aiResult = inputV3({ titleBody, finalTitle: '', titleBodyCharacterCount: 86,
    finalDisposition: 'NEEDS_REVIEW', blockingIssues: [{
      code: 'TITLE_OVER_80_CHARS', detail: 'AI counted the complete title above 80 characters.',
      evidenceIds: ['evidence-1']
    }] });
  const result = selectTitleCandidate(aiResult, {}, source, promptV3);
  assert.equal(result.status, 'selected');
  assert.deepEqual(result.genuineBlockingIssues, []);
  assert.equal(result.advisories.some(check => check.checkId === 'resolved-length-blocker'), true);
});

test('version 3 clears a minimum-truth length blocker after runtime removes optional facts', () => {
  const aiResult = inputV3({
    titleBody: '2009-2010 Volvo 70 Series Engine Bay Fuse Box Thru VIN 118028 w/o Garage Door Opener 1CQ85DW1AB',
    finalTitle: '', titleBodyCharacterCount: 111, finalDisposition: 'NEEDS_REVIEW',
    blockingIssues: [{ code: 'TITLE_TOO_LONG_MIN_TRUTH',
      detail: 'The shortest truthful title was reported over the character budget.',
      evidenceIds: ['evidence-1'] }],
    optionalFacts: [
      { id: 'opt-garage', detail: 'Without garage door opener', titleText: 'w/o Garage Door Opener',
        evidenceIds: ['evidence-1'], buyerValueRank: 1, included: true,
        materiality: 'USEFUL_OPTIONAL', omissionReason: 'INCLUDED', removalClass: 'DESCRIPTOR' },
      { id: 'opt-mpn', detail: 'Manufacturer Part Number', titleText: '1CQ85DW1AB',
        evidenceIds: ['evidence-1'], buyerValueRank: 2, included: true,
        materiality: 'USEFUL_OPTIONAL', omissionReason: 'INCLUDED', removalClass: 'MPN' }
    ]
  });
  const result = selectTitleCandidate(aiResult, {}, source, promptV3);
  assert.equal(result.generatedTitle.length <= 80, true);
  assert.equal(result.status, 'selected');
  assert.deepEqual(result.genuineBlockingIssues, []);
});

test('version 3 never clears a genuine evidence conflict merely because the title fits', () => {
  const aiResult = inputV3({ finalDisposition: 'NEEDS_REVIEW', blockingIssues: [{
    code: 'UNRESOLVED_SIDE_CONFLICT', detail: 'Trusted sources disagree between left and right.',
    evidenceIds: ['evidence-1']
  }] });
  const result = selectTitleCandidate(aiResult, {}, source, promptV3);
  assert.equal(result.generatedTitle.length <= 80, true);
  assert.equal(result.status, 'needs-review');
  assert.equal(result.genuineBlockingIssues.length, 1);
});

test('version 3 preserves an AI length blocker when the runtime title is actually over 80', () => {
  const titleBody = '2009-2010 Ford F-150 Sun Visor Driver Left Crew and Super Cab With Illumination';
  assert.equal(`${titleBody} 12345`.length > 80, true);
  const aiResult = inputV3({ titleBody, finalTitle: '', titleBodyCharacterCount: titleBody.length,
    finalDisposition: 'NEEDS_REVIEW', blockingIssues: [{
      code: 'TITLE_OVER_80_CHARS', detail: 'The complete title exceeds 80 characters.',
      evidenceIds: ['evidence-1']
    }] });
  const result = selectTitleCandidate(aiResult, {}, source, promptV3);
  assert.equal(result.status, 'needs-review');
  assert.equal(result.failedChecks.some(check => check.checkId === 'length-80'), true);
});

test('version 3 retains a mechanically compliant existing title instead of creating a length-only review', () => {
  const titleBody = '2009-2010 Volvo 70 Series Engine Bay Fuse Box Thru VIN 118028 With Sunroof Illuminated';
  const existing = '2009-2010 Volvo 70 Series Fuse Box Thru VIN 118028 12345';
  const existingSource = { normalized: { fields: { existingTitle: { value: existing } } },
    resolved: { fields: { sku: { resolvedValue: '12345' } } } };
  const aiResult = inputV3({ titleBody, finalTitle: '', titleBodyCharacterCount: titleBody.length,
    finalDisposition: 'NEEDS_REVIEW', blockingIssues: [{
      code: 'TITLE_OVER_80_CHARS', detail: 'The complete title exceeds 80 characters.',
      evidenceIds: ['evidence-1']
    }] });
  const result = selectTitleCandidate(aiResult, {}, existingSource, promptV3);
  assert.equal(result.status, 'selected');
  assert.equal(result.selectedTitle, existing);
  assert.equal(result.selectedLevel, 'EXISTING_TITLE_LENGTH_FALLBACK');
  assert.equal(result.genuineBlockingIssues.length, 0);
});

test('version 3 uses the existing-title fallback for a runtime-only overlength draft', () => {
  const existing = '2002-2006 Toyota Camry Driver Sun Visor Without Sunroof 12345';
  const existingSource = { normalized: { fields: { existingTitle: { value: existing } } },
    resolved: { fields: { sku: { resolvedValue: '12345' } } } };
  const aiResult = inputV3({
    titleBody: '2009-2010 Volvo 70 Series Engine Bay Fuse Box Thru VIN 118028 With Sunroof Illuminated',
    finalTitle: '', finalDisposition: 'COMPLETED', blockingIssues: []
  });
  const result = selectTitleCandidate(aiResult, {}, existingSource, promptV3);
  assert.equal(result.status, 'selected');
  assert.equal(result.selectedTitle, existing);
  assert.equal(result.selectedLevel, 'EXISTING_TITLE_LENGTH_FALLBACK');
});

test('version 3 normalizes stale scope year metadata when title preserves supported advertised scope', () => {
  const aiResult = inputV3({ selectedApplicationScope: { ...inputV3().selectedApplicationScope,
    applicationIds: ['app-2016'], yearRange: '2015-2023',
    titleText: '2016 Volvo 70 Series Engine Bay Fuse Box' },
  finalTitle: '2016 Volvo 70 Series Engine Bay Fuse Box Thru VIN 118028 12345' });
  const advertisedPrompt = { userPayload: { ...promptV3.userPayload,
    canonicalListingContext: { vehicle: { ...promptV3.userPayload.canonicalListingContext.vehicle,
      preferredYearScope: '2016', eligibleApplications: [
        { id: 'app-2016', startYear: 2016, endYear: 2016, evidence: '2016 Volvo 70 Series fuse box' }
      ] } } } };
  const result = selectTitleCandidate(aiResult, {}, source, advertisedPrompt);
  assert.equal(result.status, 'selected');
  assert.equal(result.failedChecks.some(check => check.checkId === 'selected-scope-representation'), false);
  assert.equal(result.advisories.some(check => check.checkId === 'selected-scope-metadata'), true);
});

test('version 3 validates every restricted-term decision evidence reference', () => {
  const aiResult = inputV3({ restrictedTermDecisions: [{ id: 'rt-unused', term: 'Tested', used: false,
    evidenceVerified: false, evidenceIds: ['invented-evidence'] }] });
  const result = selectTitleCandidate(aiResult, {}, source, promptV3);
  assert.equal(result.status, 'needs-review');
  assert.equal(result.failedChecks.some(check => check.checkId === 'restricted-decision-evidence'), true);
});

test('version 3 RETAIN_EXISTING requires byte-for-byte title equality', () => {
  const existingSource = { resolved: { fields: { sku: { resolvedValue: '12345' },
    title: { resolvedValue: '2009 Volvo  70 Series Fuse Box 12345' } } } };
  const aiResult = inputV3({ titleAction: 'RETAIN_EXISTING',
    finalTitle: '2009 Volvo 70 Series Fuse Box 12345', requiredFacts: [] });
  const result = selectTitleCandidate(aiResult, {}, existingSource, promptV3);
  assert.equal(result.status, 'needs-review');
  assert.equal(result.failedChecks.some(check => check.checkId === 'retain-existing-mismatch'), true);
});

test('version 3 appends the complete immutable SKU to a SKU-free title body', () => {
  const aiResult = inputV3({ titleBody: '2009-2010 Volvo 70 Series Engine Bay Fuse Box Thru VIN 118028',
    finalTitle: '' });
  const result = selectTitleCandidate(aiResult, {}, source, promptV3);
  assert.equal(result.status, 'selected');
  assert.equal(result.selectedTitle,
    '2009-2010 Volvo 70 Series Engine Bay Fuse Box Thru VIN 118028 12345');
});

test('version 3 removes one complete optional fact at a time and never truncates SKU', () => {
  const aiResult = inputV3({
    titleBody: '2009-2010 Volvo 70 Series Engine Bay Fuse Box Thru VIN 118028 Tested Genuine OEM',
    finalTitle: '',
    optionalFacts: [
      { id: 'opt-oem', detail: 'OEM keyword', titleText: 'Genuine OEM', evidenceIds: ['evidence-1'],
        buyerValueRank: 2, included: true, materiality: 'NONMATERIAL', omissionReason: 'INCLUDED',
        removalClass: 'FILLER' },
      { id: 'opt-tested', detail: 'Tested descriptor', titleText: 'Tested', evidenceIds: ['evidence-1'],
        buyerValueRank: 1, included: true, materiality: 'USEFUL_OPTIONAL', omissionReason: 'INCLUDED',
        removalClass: 'DESCRIPTOR' }
    ]
  });
  const result = selectTitleCandidate(aiResult, {}, source, promptV3);
  assert.equal(result.status, 'selected');
  assert.equal(result.selectedTitle.endsWith(' 12345'), true);
  assert.equal(result.selectedTitle.includes('OEM'), false);
  assert.equal(result.selectedTitle.includes('Tested'), true);
  assert.equal(result.selectedTitle.length <= 80, true);
  assert.deepEqual(result.removedOptionalFactIds, ['opt-oem']);
});

test('version 3 removes the larger buyer-value rank first within the same removal class', () => {
  const aiResult = inputV3({
    titleBody: '2009-2010 Volvo 70 Series Engine Bay Fuse Box Thru VIN 118028 Premium Tested',
    finalTitle: '',
    optionalFacts: [
      { id: 'opt-premium', detail: 'Premium descriptor', titleText: 'Premium', evidenceIds: ['evidence-1'],
        buyerValueRank: 1, included: true, materiality: 'USEFUL_OPTIONAL', omissionReason: 'INCLUDED',
        removalClass: 'DESCRIPTOR' },
      { id: 'opt-tested', detail: 'Tested descriptor', titleText: 'Tested', evidenceIds: ['evidence-1'],
        buyerValueRank: 3, included: true, materiality: 'USEFUL_OPTIONAL', omissionReason: 'INCLUDED',
        removalClass: 'DESCRIPTOR' }
    ]
  });
  const result = selectTitleCandidate(aiResult, {}, source, promptV3);
  assert.equal(result.status, 'selected');
  assert.equal(result.selectedTitle.includes('Premium'), true);
  assert.equal(result.selectedTitle.includes('Tested'), false);
  assert.deepEqual(result.removedOptionalFactIds, ['opt-tested']);
});

test('version 3 preserves a verified useful source-title optional before equal-class enrichment', () => {
  const aiResult = inputV3({
    titleBody: '2009-2010 Volvo 70 Series Engine Bay Fuse Box Thru VIN 118028 Roof Air Bag Premium',
    finalTitle: '',
    optionalFacts: [
      { id: 'opt-roof-airbag', detail: 'Roof air bag configuration', titleText: 'Roof Air Bag',
        evidenceIds: ['evidence-title'], buyerValueRank: 3, included: true,
        materiality: 'USEFUL_OPTIONAL', omissionReason: 'INCLUDED', removalClass: 'DESCRIPTOR' },
      { id: 'opt-premium', detail: 'Premium enrichment', titleText: 'Premium',
        evidenceIds: ['evidence-other'], buyerValueRank: 1, included: true,
        materiality: 'USEFUL_OPTIONAL', omissionReason: 'INCLUDED', removalClass: 'DESCRIPTOR' }
    ]
  });
  const evidencePrompt = { userPayload: { ...promptV3.userPayload,
    resolvedListing: { categoryPriorityEvidenceSources: [
      { id: 'evidence-1', source: 'Part Fitment', evidence: 'supported' },
      { id: 'evidence-title', source: 'Current eBay Title', evidence: 'Roof Air Bag' },
      { id: 'evidence-other', source: 'Item Specifics:Features', evidence: 'Premium' }
    ] } } };
  const result = selectTitleCandidate(aiResult, {}, source, evidencePrompt);
  assert.equal(result.status, 'selected');
  assert.equal(result.generatedTitle.includes('Roof Air Bag'), true);
  assert.equal(result.generatedTitle.includes('Premium'), false);
  assert.deepEqual(result.removedOptionalFactIds, ['opt-premium']);
});

test('version 3 treats duplicate buyer-value ranks as diagnostic and removes the later tie first', () => {
  const aiResult = inputV3({
    titleBody: '2009-2010 Volvo 70 Series Engine Bay Fuse Box Thru VIN 118028 Premium Tested',
    finalTitle: '',
    optionalFacts: [
      { id: 'opt-premium', detail: 'Premium descriptor', titleText: 'Premium', evidenceIds: ['evidence-1'],
        buyerValueRank: 1, included: true, materiality: 'USEFUL_OPTIONAL', omissionReason: 'INCLUDED',
        removalClass: 'DESCRIPTOR' },
      { id: 'opt-tested', detail: 'Tested descriptor', titleText: 'Tested', evidenceIds: ['evidence-1'],
        buyerValueRank: 1, included: true, materiality: 'NONMATERIAL', omissionReason: 'INCLUDED',
        removalClass: 'DESCRIPTOR' }
    ]
  });
  const result = selectTitleCandidate(aiResult, {}, source, promptV3);
  assert.equal(result.status, 'selected');
  assert.equal(result.failedChecks.some(check => check.checkId === 'optional-fact-rank'), false);
  assert.equal(result.advisories.some(check => check.checkId === 'optional-fact-rank'), true);
  assert.deepEqual(result.removedOptionalFactIds, ['opt-tested']);
});

test('version 3 accepts a reasonable missing-SKU blocker code only when SKU is actually unavailable', () => {
  const aiResult = inputV3({ finalDisposition: 'NEEDS_REVIEW', blockingIssues: [
    { code: 'SKU_MISSING_FROM_SOURCE', detail: 'No verified SKU was supplied.', evidenceIds: [] }
  ] });
  const missingSku = selectTitleCandidate(aiResult, {}, { resolved: { fields: {} } }, promptV3);
  assert.equal(missingSku.failedChecks.some(check => check.checkId === 'blocking-issue-evidence'), false);
  assert.equal(missingSku.genuineBlockingIssues.length, 1);

  const availableSku = selectTitleCandidate(aiResult, {}, source, promptV3);
  assert.equal(availableSku.failedChecks.some(check => check.checkId === 'blocking-issue-evidence'), true);
  assert.deepEqual(availableSku.genuineBlockingIssues, []);
});

test('version 3 repairs a legacy partial trailing SKU without preserving its fragment', () => {
  const aiResult = inputV3({ titleBody: undefined,
    finalTitle: '2009-2010 Volvo 70 Series Engine Bay Fuse Box Thru VIN 118028 Extra Long Optional Words 123' });
  const result = selectTitleCandidate(aiResult, {}, source, promptV3);
  assert.equal(result.reviewDraft.endsWith(' 12345'), true);
  assert.equal(result.reviewDraft.endsWith(' 123 12345'), false);
});

test('version 3 accepts concise equivalent wording for a required fact', () => {
  const aiResult = inputV3({
    requiredFacts: [{ id: 'rf-placement', fact: 'Quarter-panel mounted tail light',
      titleText: 'Quarter Panel Mounted', evidenceIds: ['evidence-1'] }],
    titleBody: '2009-2010 Volvo 70 Series Engine Bay Fuse Box Quarter Panel', finalTitle: ''
  });
  const result = selectTitleCandidate(aiResult, {}, source, promptV3);
  assert.equal(result.failedChecks.some(check => check.checkId === 'required-fact-representation'), false);
});

test('version 3 accepts canonical side equivalence without exact duplicated wording', () => {
  const aiResult = inputV3({
    requiredFacts: [{ id: 'rf-side', fact: 'Passenger right side',
      titleText: 'Passenger Right RH', evidenceIds: ['evidence-1'] }],
    titleBody: '2009-2010 Volvo 70 Series Engine Bay Fuse Box Passenger RH', finalTitle: ''
  });
  const result = selectTitleCandidate(aiResult, {}, source, promptV3);
  assert.equal(result.failedChecks.some(check => check.checkId === 'required-fact-representation'), false);
});

test('version 3 keeps complete SKU in the review draft when required content cannot fit', () => {
  const requiredBody = `2009-2010 Volvo 70 Series Engine Bay Fuse Box ${'RequiredCompatibility'.repeat(3)}`;
  const aiResult = inputV3({ titleBody: requiredBody, finalTitle: '', optionalFacts: [] });
  const result = selectTitleCandidate(aiResult, {}, source, promptV3);
  assert.equal(result.status, 'needs-review');
  assert.equal(result.reviewDraft.endsWith(' 12345'), true);
  assert.equal(result.reviewDraft.length > 80, true);
});

test('version 3 accepts buyer-facing make taxonomy and punctuated model equivalents', () => {
  const aiResult = inputV3({
    selectedApplicationScope: {
      ...inputV3().selectedApplicationScope,
      yearRange: '2009-2010', make: 'Ford Truck', model: 'F150',
      productIdentity: 'Sun Visor', titleText: '2009-2010 Ford F-150 Sun Visor'
    },
    requiredFacts: [
      { id: 'rf-year', fact: 'Supported years', titleText: '2009-2010', evidenceIds: ['evidence-1'] },
      { id: 'rf-make', fact: 'Ford make', titleText: 'Ford', evidenceIds: ['evidence-1'] },
      { id: 'rf-model', fact: 'F150 model', titleText: 'F-150', evidenceIds: ['evidence-1'] },
      { id: 'rf-part', fact: 'Sun visor', titleText: 'Sun Visor', evidenceIds: ['evidence-1'] }
    ],
    titleBody: '2009-2010 Ford F-150 Sun Visor', finalTitle: ''
  });
  const result = selectTitleCandidate(aiResult, {}, source, promptV3);
  assert.equal(result.failedChecks.some(check => check.checkId === 'selected-scope-representation'), false);
});

test('version 3 removes a redundant shorter optional fact even when the title already fits', () => {
  const aiResult = inputV3({
    requiredFacts: [],
    selectedApplicationScope: { ...inputV3().selectedApplicationScope,
      productIdentity: 'Instrument Cluster', titleText: '2015-2017 Jeep Renegade Instrument Cluster' },
    titleBody: '2015-2017 Jeep Renegade Instrument Cluster MPH 160 MPH 3.5 Display', finalTitle: '',
    optionalFacts: [
      { id: 'opt-mph', detail: 'MPH scale', titleText: 'MPH', evidenceIds: ['evidence-1'],
        buyerValueRank: 2, included: true, materiality: 'USEFUL_OPTIONAL', omissionReason: 'INCLUDED',
        removalClass: 'DESCRIPTOR' },
      { id: 'opt-160', detail: '160 MPH scale', titleText: '160 MPH', evidenceIds: ['evidence-1'],
        buyerValueRank: 1, included: true, materiality: 'USEFUL_OPTIONAL', omissionReason: 'INCLUDED',
        removalClass: 'DESCRIPTOR' }
    ]
  });
  const result = selectTitleCandidate(aiResult, {}, source, promptV3);
  assert.equal(result.generatedTitle.includes('Cluster MPH 160 MPH'), false);
  assert.equal(result.generatedTitle.includes('160 MPH'), true);
  assert.deepEqual(result.removedOptionalFactIds, ['opt-mph']);
  assert.deepEqual(result.removedOptionalFactReasons, { 'opt-mph': 'REDUNDANT' });
});

test('version 3 does not satisfy a short numeric model from an unrelated number', () => {
  const aiResult = inputV3({
    selectedApplicationScope: { ...inputV3().selectedApplicationScope,
      yearRange: '2015', make: 'Mazda', model: '5', productIdentity: 'Control Module',
      titleText: '2015 Mazda 5 Control Module' },
    requiredFacts: [],
    titleBody: '2015 Mazda CX-5 Control Module 5 Speed', finalTitle: ''
  });
  const result = selectTitleCandidate(aiResult, {}, source, promptV3);
  assert.equal(result.failedChecks.some(check => check.checkId === 'selected-scope-representation'), true);
});

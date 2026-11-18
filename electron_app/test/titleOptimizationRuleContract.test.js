const test = require('node:test');
const assert = require('node:assert/strict');

const { validateTitleRuleContract } = require('../src/services/titleOptimizationRuleContractService');

test('mechanically removed optional referenced wording does not create a false material review', () => {
  const args = inputs();
  args.ruleResolution.titleStructure.selected.segments.push({ key: 'detail', kind: 'field', optional: true });
  args.aiResult.titleSegments.push({ key: 'detail', value: '', contentUnits: [{ text: '', required: false }] });
  args.aiResult.explicitQualifierDecisions = { claim: { disposition: 'INCLUDED', titleRepresentation: 'Tested',
    projectionRequired: false, titleUnitRefs: [{ segmentKey: 'detail', unitIndex: 0 }] } };
  assert.equal(validateTitleRuleContract(args).violations.some(item => item.checkId === 'included-qualifier-missing'), false);
});

test('configured terminology satisfies an included qualifier without weakening missing-detail checks', () => {
  const args = inputs();
  args.candidateTitle = '2014 Control Module 12345';
  args.ruleResolution.terminologyRules = [{ sourceTerm: 'Chassis ECM', replacementTerm: 'Control Module', action: 'replace' }];
  args.aiResult.titleSegments[1].value = 'Control Module';
  args.aiResult.explicitQualifierDecisions = { product: { disposition: 'INCLUDED', titleRepresentation: 'Chassis ECM' } };
  assert.equal(validateTitleRuleContract(args).violations.some(item => item.checkId === 'included-qualifier-missing'), false);
  args.aiResult.explicitQualifierDecisions.size = { disposition: 'INCLUDED', titleRepresentation: '2.4L' };
  assert.equal(validateTitleRuleContract(args).violations.some(item => item.checkId === 'included-qualifier-missing'), true);
});

function inputs(overrides = {}) {
  return {
    candidateTitle: '2014 Engine 12345',
    ruleResolution: {
      restrictedTerms: { rules: [] },
      categoryRules: [],
      titleStructure: { selected: { segments: [
        { key: 'yearOrRange', kind: 'field' },
        { key: 'part', kind: 'field' },
        { key: 'sku', kind: 'field' }
      ] } }
    },
    promptArtifact: { userPayload: { resolvedListing: {
      categoryPriorityEvidenceSources: [{ id: 'evidence-001', evidence: 'Wiper switch' }],
      titleFitmentCandidates: { eligibleCandidates: [{ id: 'title-fitment-001' }] }
    } } },
    aiResult: {
      titleReviewStatus: 'Completed',
      materialRestrictions: [],
      restrictedTermDecisions: [],
      titleSegments: [
        { key: 'yearOrRange', value: '2014' },
        { key: 'part', value: 'Engine' },
        { key: 'sku', value: '12345' }
      ],
      ruleSelfAudit: {
        structureFollowed: true,
        unresolvedSourceConflict: false,
        unsupportedClaim: false,
        notes: 'Checked.'
      },
      categoryPriorityDetails: []
    },
    ...overrides
  };
}

test('reports AI segment order diagnostically because runtime assembles configured order', () => {
  const value = inputs();
  value.candidateTitle = 'Engine 2014 12345';
  value.aiResult.titleSegments = [
    { key: 'part', value: 'Engine' },
    { key: 'yearOrRange', value: '2014' },
    { key: 'sku', value: '12345' }
  ];

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, true);
  assert.equal(result.checks.some(item => item.checkId === 'title-segment-order' && item.status === 'WARN'), true);
});

test('material restrictions accept supplied non-fitment evidence IDs when fitment rows are unavailable', () => {
  const value = inputs();
  value.candidateTitle = '2014 Engine VIN J 12345';
  value.promptArtifact.userPayload.resolvedListing.titleFitmentCandidates.eligibleCandidates = [];
  value.aiResult.materialRestrictions = [{
    detail: 'VIN J', appliesTo: '2014', sourceRowIds: ['evidence-001'],
    material: true, titleTreatment: 'included'
  }];

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, true);
});

test('unknown material restriction citations are diagnostic when the title is otherwise safe', () => {
  const value = inputs();
  value.candidateTitle = '2014 Engine VIN J 12345';
  value.aiResult.materialRestrictions = [{
    detail: 'VIN J', appliesTo: '2014', sourceRowIds: ['currentTitleYearFallback'],
    material: true, titleTreatment: 'included'
  }];

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, true);
  assert.equal(result.violations.some(item => item.checkId === 'material-restriction-citation'), false);
  assert.equal(result.checks.some(item => item.checkId === 'material-restriction-citation' && item.status === 'WARN'), true);
});

test('material restrictions may cite an original fitment clause nested in a grouped application', () => {
  const value = inputs();
  value.promptArtifact.userPayload.resolvedListing.titleFitmentCandidates.eligibleCandidates = [{
    id: 'title-fitment-001',
    sourceRows: [{ id: 'title-fitment-001', evidence: '2014 Honda Accord sedan' },
      { id: 'title-fitment-002', evidence: '2014 Honda Accord coupe' }]
  }];
  value.aiResult.materialRestrictions = [{
    detail: 'Coupe', appliesTo: '2014 Honda Accord', sourceRowIds: ['title-fitment-002'],
    material: true, titleTreatment: 'included'
  }];

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, true);
  assert.equal(result.checks.some(item => item.checkId === 'material-restriction-citation'), false);
});

test('material treatment inconsistency is diagnostic after a completed disposition', () => {
  const value = inputs();
  value.candidateTitle = '2014 Engine Keyless Ignition 12345';
  value.aiResult.titleSegments[1].value = 'Engine Keyless Ignition';
  value.aiResult.materialRestrictions = [{
    detail: 'Keyless Ignition', appliesTo: '2014', sourceRowIds: ['title-fitment-001'],
    material: true, titleTreatment: 'needs-review'
  }];

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, true);
  assert.equal(result.checks.some(item =>
    item.checkId === 'material-decision-contradiction' && item.status === 'WARN'), true);
});

test('material wording mismatch does not override the AI fitment decision', () => {
  const value = inputs();
  value.candidateTitle = '2014 Power Side View Mirror 12345';
  value.aiResult.materialRestrictions = [{
    detail: 'Without heated glass', appliesTo: '2014', sourceRowIds: ['title-fitment-001'],
    material: true, titleTreatment: 'included'
  }];

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, true);
  assert.equal(result.violations.some(item => item.checkId === 'material-restriction-title-mismatch'), false);
});

test('a concise equivalent negative qualifier is accepted', () => {
  const value = inputs();
  value.candidateTitle = '2014 Non-Heated Side View Mirror 12345';
  value.aiResult.materialRestrictions = [{
    detail: 'Without heated glass', appliesTo: '2014', sourceRowIds: ['title-fitment-001'],
    material: true, titleTreatment: 'included'
  }];

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, true);
});

test('numeric fitment wording remains the AI decision rather than a code review gate', () => {
  const value = inputs();
  value.candidateTitle = '2014 Seat Belt Buckle 12345';
  value.aiResult.materialRestrictions = [{
    detail: '2-Point Harness design', appliesTo: '2014', sourceRowIds: ['title-fitment-001'],
    material: true, titleTreatment: 'included'
  }];

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, true);
  assert.equal(result.violations.some(item => item.checkId === 'material-restriction-title-mismatch'), false);
});

test('VIN and displacement qualifiers can be stated concisely', () => {
  const value = inputs();
  value.candidateTitle = '2014 Camry VIN B Hybrid 2.4L 12345';
  value.aiResult.materialRestrictions = [
    { detail: 'VIN B 5th digit', sourceRowIds: ['title-fitment-001'], material: true, titleTreatment: 'included' },
    { detail: 'Hybrid 2.4L engine', sourceRowIds: ['title-fitment-001'], material: true, titleTreatment: 'included' }
  ];

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, true);
});

test('year coverage wording is not mistaken for a missing negative feature', () => {
  const value = inputs();
  value.aiResult.materialRestrictions = [{
    detail: 'Year 2014 only (no broader range verified)', sourceRowIds: ['title-fitment-001'],
    material: true, titleTreatment: 'included'
  }];

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, true);
});

test('compatible alternative identifier audit does not override a completed title', () => {
  const value = inputs();
  value.aiResult.vehicleDecision = { resolved: true };
  value.aiResult.materialRestrictions = [{
    detail: 'Cluster ID 8L9T-10849-AA or 8L9T-10849-AB',
    appliesTo: '2008 Mercury Mountaineer',
    sourceRowIds: ['title-fitment-001'],
    material: true,
    titleTreatment: 'needs-review'
  }];

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, true);
  assert.equal(result.checks.some(item =>
    item.checkId === 'material-decision-contradiction' && item.status === 'WARN'), true);
});

test('a contradictory material audit flag remains diagnostic after Completed', () => {
  const value = inputs();
  value.aiResult.vehicleDecision = { resolved: true };
  value.aiResult.materialRestrictions = [{
    detail: 'VIN split J',
    appliesTo: '2014',
    sourceRowIds: ['title-fitment-001'],
    material: true,
    titleTreatment: 'needs-review'
  }];

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, true);
  assert.equal(result.checks.some(item =>
    item.checkId === 'material-decision-contradiction' && item.status === 'WARN'), true);
});

test('an explicitly safe omission does not escalate a completed title', () => {
  const value = inputs();
  value.aiResult.materialRestrictions = [{
    detail: 'Quarter panel mounted',
    appliesTo: '2014-2017 Mazda 6',
    sourceRowIds: ['title-fitment-001'],
    evidence: '2014-2017 Mazda 6 tail lamp, quarter panel mounted',
    material: false,
    titleTreatment: 'omitted-safe',
    omissionReason: 'This mounting description is common to the selected application and its omission does not broaden fitment.'
  }];

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, true);
  assert.equal(result.violations.some(item => item.checkId === 'material-restriction-unresolved'), false);
  assert.equal(result.checks.some(item => item.checkId === 'material-restriction-safe-omission' && item.status === 'PASS'), true);
});

test('a buyer-selection safe-omission contradiction is diagnostic under one final disposition', () => {
  const value = inputs();
  value.aiResult.materialRestrictions = [{
    detail: 'VIN Z for 2017',
    appliesTo: '2017 Acadia',
    evidenceIds: ['title-fitment-001'],
    evidence: '2017 Acadia VIN Z',
    appliesToAdvertisedTitle: true,
    buyerSelectionImpact: 'CHANGES_SELECTION',
    titleSegmentKeys: ['keyFitmentDetail'],
    titleRepresentation: 'VIN Z',
    disposition: 'SAFE_TO_OMIT',
    omissionReason: 'Placed in description.'
  }];

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, true);
  assert.equal(result.checks.some(item =>
    item.checkId === 'material-safe-omission-contradiction' && item.status === 'WARN'), true);
});

test('a questionable safe-omission audit does not invent a second status', () => {
  const value = inputs();
  value.aiResult.materialRestrictions = [{
    detail: 'Engine 2.0L', appliesTo: '2010-2011 Mazda 3',
    sourceRowIds: ['title-fitment-001'], evidence: '2010-2011 Mazda 3 2.0L',
    material: true, titleTreatment: 'omitted-safe',
    omissionReason: 'Buyers can confirm the engine in the description.'
  }];

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, true);
  assert.equal(result.checks.some(item =>
    item.checkId === 'material-safe-omission-contradiction' && item.status === 'WARN'), true);
});

test('used must-preserve terms do not require duplicate audit metadata', () => {
  const value = inputs();
  value.candidateTitle = '2014 ECM PCM 12345';
  value.aiResult.titleSegments[1].value = 'ECM PCM';
  value.ruleResolution.restrictedTerms.rules = [
    { id: 'ecm', term: 'ECM', ruleType: 'must-preserve' },
    { id: 'pcm', term: 'PCM', ruleType: 'must-preserve' }
  ];

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, true);
  assert.equal(result.checks.filter(item => item.checkId === 'restricted-term-decision-missing').every(item => item.status === 'WARN'), true);
});

test('AI may substantiate a restricted term from ordinary supplied listing evidence', () => {
  const value = inputs();
  value.candidateTitle = '2014 Engine Complete Assembly 12345';
  value.aiResult.titleSegments[1].value = 'Engine Complete Assembly';
  value.ruleResolution.restrictedTerms.rules = [{
    id: 'restricted-complete-assembly',
    term: 'Complete Assembly',
    ruleType: 'requires-authorization'
  }];
  value.promptArtifact.userPayload.resolvedListing.categoryPriorityEvidenceSources = [{
    id: 'evidence-001',
    source: 'Item Specifics:Type',
    evidence: 'Complete Assembly'
  }];
  value.aiResult.restrictedTermDecisions = [{
    term: 'Complete Assembly',
    used: true,
    evidenceVerified: true,
    source: 'evidence-001',
    evidence: 'Complete Assembly'
  }];

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, true);
  assert.equal(result.violations.some(item => item.checkId === 'restricted-term-authorization'), false);
});

test('a verified longest restricted phrase suppresses overlapping shorter-term checks', () => {
  const value = inputs();
  value.candidateTitle = '2008-2011 Ford Taurus Engine Complete Assembly 1608456';
  value.ruleResolution.restrictedTerms.rules = [
    { id: 'complete', term: 'Complete', ruleType: 'requires-authorization' },
    { id: 'complete-assembly', term: 'Complete Assembly', ruleType: 'requires-authorization' }
  ];
  value.promptArtifact.userPayload.resolvedListing.categoryPriorityEvidenceSources = [{
    id: 'evidence-004', source: 'Item Specifics:Type', evidence: 'Complete Assembly'
  }];
  value.aiResult.restrictedTermDecisions = [{
    term: 'Complete Assembly', used: true, evidenceVerified: true,
    source: 'evidence-004', evidence: 'Complete Assembly'
  }];

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, true);
  assert.equal(result.violations.some(item => item.relatedConfigIds?.includes('complete')), false);
});

test('verified title-segment evidence authorizes a used AI Evidence Check term without duplicate metadata', () => {
  const value = inputs();
  value.candidateTitle = '2008-2011 Ford Taurus Engine Complete Assembly 1608456';
  value.ruleResolution.restrictedTerms.rules = [
    { id: 'complete-assembly', term: 'Complete Assembly', ruleType: 'requires-authorization' }
  ];
  value.promptArtifact.userPayload.resolvedListing.categoryPriorityEvidenceSources = [{
    id: 'evidence-004', source: 'Item Specifics:Type', evidence: 'Complete Assembly'
  }];
  value.aiResult.restrictedTermDecisions = [];
  value.aiResult.titleSegments = [{
    key: 'approvedDescriptor', value: 'Complete Assembly', evidenceVerified: true,
    evidenceIds: ['evidence-004']
  }];

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, true);
  assert.equal(result.checks.some(item => item.checkId === 'restricted-term-segment-evidence' && item.status === 'PASS'), true);
});

test('an existing title cannot authorize its own AI Evidence Check claim', () => {
  const value = inputs();
  value.candidateTitle = '2014 Ford Engine Tested 12345';
  value.ruleResolution.restrictedTerms.rules = [
    { id: 'tested', term: 'Tested', ruleType: 'requires-authorization' }
  ];
  value.promptArtifact.userPayload.resolvedListing.categoryPriorityEvidenceSources = [{
    id: 'evidence-001', source: 'Current eBay Title', evidence: '2014 Ford Engine Tested 12345'
  }];
  value.aiResult.restrictedTermDecisions = [{
    term: 'Tested', used: true, evidenceVerified: true,
    source: 'evidence-001', evidence: '2014 Ford Engine Tested 12345'
  }];

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, false);
  assert.equal(result.violations.some(item => item.checkId === 'restricted-term-authorization'), true);
});

test('warranty evidence cannot authorize an unrelated Tested claim', () => {
  const value = inputs();
  value.candidateTitle = '2014 Ford Engine Tested 12345';
  value.ruleResolution.restrictedTerms.rules = [
    { id: 'tested', term: 'Tested', ruleType: 'requires-authorization' }
  ];
  value.promptArtifact.userPayload.resolvedListing.categoryPriorityEvidenceSources = [{
    id: 'evidence-012', source: 'Item Specifics:Manufacturer Warranty', evidence: '6 months'
  }];
  value.aiResult.restrictedTermDecisions = [{
    term: 'Tested', used: true, evidenceVerified: true,
    source: 'evidence-012', evidence: '6 months means the engine was tested'
  }];

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, false);
  assert.equal(result.violations.some(item => item.checkId === 'restricted-term-authorization'), true);
});

test('an approved terminology equivalent can authorize an AI Evidence Check claim', () => {
  const value = inputs();
  value.candidateTitle = '2014 Ford Engine Tested 12345';
  value.ruleResolution.restrictedTerms.rules = [
    { id: 'tested', term: 'Tested', ruleType: 'requires-authorization' }
  ];
  value.ruleResolution.terminologyRules = [{
    sourceTerm: 'Run Tested', replacementTerm: 'Tested', action: 'replace'
  }];
  value.promptArtifact.userPayload.resolvedListing.categoryPriorityEvidenceSources = [{
    id: 'evidence-020', source: 'Conditions & Options', evidence: 'Run Tested'
  }];
  value.aiResult.restrictedTermDecisions = [{
    term: 'Tested', used: true, evidenceVerified: true,
    source: 'evidence-020', evidence: 'Run Tested'
  }];

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, true);
});

test('an included explicit qualifier must survive runtime title assembly', () => {
  const value = inputs();
  value.candidateTitle = '2008-2011 Ford Taurus Engine 12345';
  value.aiResult.explicitQualifierDecisions = {
    displacement: { disposition: 'INCLUDED', evidenceIds: ['evidence-001'],
      titleSegmentKeys: ['engineSize'], titleRepresentation: '3.5L', reason: 'Supported.' }
  };

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, false);
  assert.equal(result.violations.some(item => item.checkId === 'included-qualifier-missing'), true);
});

test('scoped claim decisions supersede contradictory legacy qualifier audit metadata', () => {
  const value = inputs();
  value.aiResult.claimDecisions = [{ claimId: 'engine-code', disposition: 'NOT_APPLICABLE',
    text: 'ED6 Federal', applicationIds: ['application-ed6'], yearScopes: ['2018'] }];
  value.aiResult.explicitQualifierDecisions = {
    legacy: { disposition: 'INCLUDED', titleRepresentation: 'ED6 Federal' }
  };
  value.aiResult.materialRestrictions = [{ detail: 'ED6 Federal', disposition: 'BLOCKING',
    appliesToAdvertisedTitle: true, evidenceIds: ['evidence-001'] }];

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, true);
  assert.equal(result.violations.some(item => item.checkId === 'included-qualifier-missing'), false);
});

test('a standalone shorter restricted term is still checked beside a longer phrase', () => {
  const value = inputs();
  value.candidateTitle = 'Complete Engine Complete Assembly 12345';
  value.ruleResolution.restrictedTerms.rules = [
    { id: 'complete', term: 'Complete', ruleType: 'requires-authorization' },
    { id: 'complete-assembly', term: 'Complete Assembly', ruleType: 'requires-authorization' }
  ];
  value.promptArtifact.userPayload.resolvedListing.categoryPriorityEvidenceSources = [{
    id: 'evidence-004', source: 'Item Specifics:Type', evidence: 'Complete Assembly'
  }];
  value.aiResult.restrictedTermDecisions = [{
    term: 'Complete Assembly', used: true, evidenceVerified: true,
    source: 'evidence-004', evidence: 'Complete Assembly'
  }];

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, false);
  assert.equal(result.violations.some(item => item.relatedConfigIds?.includes('complete')), true);
});

test('unused restricted terms need no AI decision and cannot create a review', () => {
  const value = inputs();
  value.ruleResolution.restrictedTerms.rules = [
    { id: 'oem', term: 'OEM Part', ruleType: 'remove-noise' },
    { id: 'complete', term: 'Complete Assembly', ruleType: 'requires-authorization' }
  ];

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, true);
  assert.equal(result.violations.some(item => item.checkId === 'restricted-term-decision-missing'), false);
});

test('must-preserve semantic disagreement is diagnostic after the AI final disposition', () => {
  const value = inputs();
  value.promptArtifact.userPayload.existingTitle = { currentTitle: '2014 Engine ECM PCM 12345' };
  value.ruleResolution.restrictedTerms.rules = [
    { id: 'ecm', term: 'ECM', ruleType: 'must-preserve' },
    { id: 'pcm', term: 'PCM', ruleType: 'must-preserve' }
  ];

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, true);
  assert.equal(result.checks.filter(item => item.checkId === 'restricted-term-preservation' && item.status === 'WARN').length, 2);
});

test('missing AI evidence-check metadata blocks a conditionally prohibited configured term', () => {
  const value = inputs();
  value.candidateTitle = '2014 Complete Assembly 12345';
  value.ruleResolution.restrictedTerms.rules = [{
    id: 'complete', term: 'Complete Assembly', ruleType: 'requires-authorization'
  }];

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, false);
  assert.equal(result.violations.some(item => item.checkId === 'restricted-term-authorization'), true);
});

test('a cited supplied source can support an AI-evidence-check term', () => {
  const value = inputs();
  value.candidateTitle = '2014 Engine Complete Assembly 12345';
  value.aiResult.titleSegments[1].value = 'Engine Complete Assembly';
  value.ruleResolution.restrictedTerms.rules = [{
    id: 'restricted-complete-assembly',
    term: 'Complete Assembly',
    ruleType: 'requires-authorization'
  }];
  value.promptArtifact.userPayload.resolvedListing.categoryPriorityEvidenceSources = [{
    id: 'evidence-001',
    source: 'Resolved:condition',
    evidence: 'Complete Assembly'
  }];
  value.aiResult.restrictedTermDecisions = [{
    term: 'Complete Assembly',
    used: true,
    evidenceVerified: true,
    source: 'evidence-001',
    evidence: 'Complete Assembly'
  }];

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, true);
});

test('an evidence-verified restricted term still blocks when its source ID was not supplied', () => {
  const value = inputs();
  value.candidateTitle = '2014 Complete Assembly 12345';
  value.ruleResolution.restrictedTerms.rules = [{
    id: 'complete', term: 'Complete Assembly', ruleType: 'requires-authorization'
  }];
  value.aiResult.restrictedTermDecisions = [{
    term: 'Complete Assembly', used: true, evidenceVerified: true,
    source: 'invented-evidence-id', evidence: 'Complete Assembly'
  }];

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, false);
  assert.equal(result.violations.some(item => item.checkId === 'restricted-term-authorization'), true);
});

test('category verification disagreement is diagnostic after the AI final disposition', () => {
  const value = inputs();
  value.candidateTitle = '2014 Wiper Engine 12345';
  value.aiResult.titleSegments[1].value = 'Wiper Engine';
  value.ruleResolution.categoryRules = [{
    rule: { id: 'cat-switch', categoryName: 'Column Switches' },
    priorityDetails: ['Wiper']
  }];
  value.aiResult.categoryPriorityDetails = [{
    detail: 'Wiper', verified: false, source: null, evidence: null
  }];

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, true);
  assert.equal(result.checks.some(item => item.checkId === 'category-detail-unverified-use' && item.status === 'WARN'), true);
});

test('unused category priority details do not need individual AI decisions', () => {
  const value = inputs();
  value.ruleResolution.categoryRules = [{
    rule: { id: 'cat-switch', categoryName: 'Column Switches' },
    priorityDetails: ['Wiper', 'Turn Signal', 'Multifunction']
  }];

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, true);
  assert.equal(result.violations.some(item => item.checkId === 'category-detail-decision-count'), false);
});

test('a deterministic Prefix Rule part can verify the same category detail', () => {
  const value = inputs();
  value.candidateTitle = '2014 Speedometer 12345';
  value.ruleResolution.deterministicTitlePart = {
    value: 'Speedometer', source: 'prefixRule.approvedPartTerm', ruleId: 'prefix-257'
  };
  value.ruleResolution.categoryRules = [{
    rule: { id: 'cat-cluster', categoryName: 'Instrument Clusters' },
    priorityDetails: ['Speedometer']
  }];
  value.aiResult.categoryPriorityDetails = [{ detail: 'Speedometer', verified: false, source: null, evidence: null }];

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, true);
  assert.equal(result.violations.some(item => item.checkId === 'category-detail-unverified-use'), false);
});

test('self-audit fields remain diagnostic and do not override finalDisposition', () => {
  const value = inputs();
  value.aiResult.ruleSelfAudit.structureFollowed = false;

  const structureResult = validateTitleRuleContract(value);
  assert.equal(structureResult.passed, true);
  assert.equal(structureResult.checks.some(item => item.checkId === 'structure-self-audit' && item.status === 'WARN'), true);

  value.aiResult.ruleSelfAudit.unsupportedClaim = true;
  const claimResult = validateTitleRuleContract(value);
  assert.equal(claimResult.passed, true);
  assert.equal(claimResult.checks.some(item =>
    item.checkId === 'unsupported-claim-self-audit' && item.status === 'WARN'), true);

  value.aiResult.ruleSelfAudit.unsupportedClaim = false;
  value.aiResult.ruleSelfAudit.unresolvedSourceConflict = true;
  const conflictResult = validateTitleRuleContract(value);
  assert.equal(conflictResult.passed, true);
  assert.equal(conflictResult.checks.some(item =>
    item.checkId === 'source-conflict-self-audit' && item.status === 'WARN'), true);
});

test('a clean reconstructed title is not blocked by a stale unsupported-claim self-audit', () => {
  const value = inputs();
  value.aiResult.titleAction = 'REWRITE';
  value.aiResult.titleStructureAssembly = {
    status: 'assembled',
    convertedFromRetain: true,
    retentionRepairReasons: ['structure audit variance']
  };
  value.aiResult.ruleSelfAudit.unsupportedClaim = true;

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, true);
  assert.equal(result.violations.some(item => item.checkId === 'unsupported-reconstructed-retain'), false);
  assert.equal(result.checks.some(item => item.checkId === 'unsupported-claim-self-audit' && item.status === 'WARN'), true);
});

test('side decision evidence IDs are valid title segment evidence', () => {
  const value = inputs();
  value.promptArtifact.userPayload.requiredDecisionCoverage = {
    explicitSideEvidence: [{ id: 'side-evidence-001', source: 'itemSpecifics', value: 'Driver Left' }]
  };
  value.aiResult.titleSegments = [
    { key: 'yearOrRange', value: '2014', evidenceIds: ['evidence-001'] },
    { key: 'part', value: 'Engine Driver Left', evidenceIds: ['side-evidence-001'] },
    { key: 'sku', value: '12345', evidenceIds: [] }
  ];
  value.candidateTitle = '2014 Engine Driver Left 12345';

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, true);
  assert.equal(result.violations.some(item => item.checkId === 'title-segment-evidence'), false);
});

test('blocking qualifier is the authoritative review signal', () => {
  const value = inputs();
  value.aiResult.finalDisposition = 'COMPLETED';
  value.aiResult.titleReviewStatus = 'Needs Review';
  value.aiResult.blockingIssues = [{ reasonCode: 'MATERIAL_QUALIFIER', detail: 'VIN J', evidenceIds: ['title-fitment-001'] }];
  value.aiResult.materialRestrictions = [{
    detail: 'VIN J', appliesTo: '2014', evidenceIds: ['title-fitment-001'], evidence: '2014 VIN J',
    disposition: 'BLOCKING', omissionReason: ''
  }];

  const result = validateTitleRuleContract(value);
  assert.equal(result.passed, true);
  assert.equal(result.checks.some(item => item.checkId === 'material-decision-contradiction'), false);
});

test('runtime character count is authoritative and ignores the AI count', () => {
  const value = inputs();
  value.aiResult.finalDisposition = 'COMPLETED';
  value.aiResult.calculatedTitle = 'Different title 12345';
  value.aiResult.calculatedCharacterCount = 99;

  const result = validateTitleRuleContract(value);
  assert.equal(result.passed, true);
  assert.equal(result.violations.some(item => item.checkId === 'calculated-title-mismatch'), false);
  assert.equal(result.violations.some(item => item.checkId === 'calculated-character-count'), false);
  assert.equal(result.checks.some(item => item.checkId === 'calculated-title-mismatch' && item.status === 'WARN'), true);
  assert.equal(result.checks.some(item => item.checkId === 'calculated-character-count'), false);
});

test('runtime optional trimming validates the AI count against the pre-trim title', () => {
  const value = inputs();
  value.candidateTitle = '2014 Engine 12345';
  value.aiResult.calculatedTitle = '2014 Engine Optional Detail 12345';
  value.aiResult.calculatedCharacterCount = value.aiResult.calculatedTitle.length;
  value.aiResult.titleStructureAssembly = {
    preTrimTitle: value.aiResult.calculatedTitle,
    omittedForLength: ['keyFitmentDetail']
  };

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, true);
  assert.equal(result.violations.some(item => item.checkId === 'calculated-title-mismatch'), false);
});

test('exact existing-title retention is exempt from configured structure reconstruction', () => {
  const value = inputs();
  value.aiResult.titleAction = 'RETAIN_EXISTING';
  value.aiResult.ruleSelfAudit.structureFollowed = false;

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, true);
  assert.equal(result.violations.some(item => item.checkId === 'structure-self-audit'), false);
});

test('a configured runtime literal passes when it is present in the retained title', () => {
  const value = inputs();
  value.candidateTitle = '2014 Buick Lacrosse Automatic Transmission 2.4L 6 Speed 4CCW 1613869';
  value.ruleResolution.titleStructure.selected.segments = [
    { key: 'year', kind: 'field' },
    { key: 'automaticTransmissionLiteral', kind: 'literal', label: 'Automatic Transmission' },
    { key: 'sku', kind: 'field' }
  ];
  value.aiResult.titleSegments = [
    { key: 'year', value: '2014', selection: 'REQUIRED', removable: false },
    { key: 'automaticTransmissionLiteral', value: '', selection: 'REQUIRED', removable: false },
    { key: 'sku', value: '1613869', selection: 'REQUIRED', removable: false }
  ];
  value.aiResult.titleStructureAssembly = { status: 'retained', retainedExistingTitle: true };

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, true);
  assert.equal(result.violations.some(item => item.checkId === 'required-title-segment'), false);
  assert.equal(result.checks.some(item => item.checkId === 'configured-literal-present' && item.status === 'PASS'), true);
});

test('a missing configured runtime literal remains reviewable in a retained title', () => {
  const value = inputs();
  value.candidateTitle = '2014 Buick Lacrosse 2.4L 1613869';
  value.ruleResolution.titleStructure.selected.segments = [
    { key: 'year', kind: 'field' },
    { key: 'automaticTransmissionLiteral', kind: 'literal', label: 'Automatic Transmission' },
    { key: 'sku', kind: 'field' }
  ];
  value.aiResult.titleSegments = [
    { key: 'year', value: '2014', selection: 'REQUIRED', removable: false },
    { key: 'automaticTransmissionLiteral', value: '', selection: 'REQUIRED', removable: false },
    { key: 'sku', value: '1613869', selection: 'REQUIRED', removable: false }
  ];
  value.aiResult.titleStructureAssembly = { status: 'retained', retainedExistingTitle: true };

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, false);
  assert.equal(result.violations.some(item => item.checkId === 'required-title-segment'), true);
});

test('AI owns semantic side-conflict decisions rather than a keyword code gate', () => {
  const value = inputs();
  value.candidateTitle = '2008 Infiniti G35 Seat Belt Buckle Driver Left 12345';
  value.promptArtifact.userPayload.existingTitle = {
    currentTitle: '2008 Infiniti G35 Seat Belt Buckle Passenger Right 12345'
  };

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, true);
  assert.equal(result.checks.some(item => item.checkId === 'existing-title-side-conflict'), false);
});

test('missing title segments and self-audit do not alone make a title Needs Review', () => {
  const value = inputs();
  value.aiResult.titleSegments = [];
  value.aiResult.ruleSelfAudit = null;

  const result = validateTitleRuleContract(value);

  assert.equal(result.passed, true);
  assert.equal(result.violations.some(item => item.checkId === 'title-segments-missing'), false);
  assert.equal(result.checks.some(item => item.checkId === 'rule-self-audit-missing' && item.status === 'WARN'), true);
});

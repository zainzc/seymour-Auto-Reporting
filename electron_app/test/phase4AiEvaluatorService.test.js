const test = require('node:test');
const assert = require('node:assert/strict');

const Phase4AiEvaluatorService = require('../src/services/phase4AiEvaluatorService');

test('runtime generation schema requires structured rule decisions and parses them', async () => {
  const service = new Phase4AiEvaluatorService({ apiKey: 'test-key', maxAttempts: 1 });
  let requestBody;
  const responsePayload = {
    generatedDescription: 'Description',
    shortDescription: 'Short',
    reasoningSummary: 'Used supplied evidence.',
    finalDisposition: 'COMPLETED',
    blockingIssues: [],
    titleReviewReason: 'completed',
    titleReviewNotes: 'Selected one supported application.',
    titleAction: 'REWRITE',
    categoryPriorityDetails: [{ detail: 'Engine Code', verified: true, source: 'evidence-001', evidence: 'VIN J' }],
    vehicleDecision: { resolved: true, make: 'Honda', model: 'Accord', yearRange: '2014-2015', evidenceIds: ['title-fitment-001'], source: 'title-fitment-001', evidence: null, reason: 'Supported.' },
    sideDecision: { side: null, placement: null, evidenceIds: [], source: null, evidence: null,
      disposition: 'NOT_APPLICABLE', omissionReason: 'No side evidence.' },
    decisionCoverage: { sideEvidenceAssessed: true, fitmentEvidenceIdsAssessed: ['title-fitment-001'],
      productIdentityDecision: 'UPGRADE', productIdentityEvidenceIds: ['title-fitment-001'],
      productIdentityReason: 'Fitment provides the specific supported identity.' },
    fitmentRowAssessments: [{ rowId: 'title-fitment-001', appliesToAdvertisedTitle: true,
      allExplicitQualifiersAssessed: true, qualifierDetails: ['VIN J'] }],
    materialRestrictions: [{ detail: 'VIN J', appliesTo: '2014-2015', evidenceIds: ['title-fitment-001'], evidence: '2014-2015 Honda Accord VIN J', appliesToAdvertisedTitle: true, buyerSelectionImpact: 'CHANGES_SELECTION', titleSegmentKeys: ['yearOrRange'], titleRepresentation: '2014-2015', disposition: 'INCLUDED', omissionReason: '' }],
    restrictedTermDecisions: [{ term: 'Complete Assembly', used: false, evidenceVerified: false, source: null, evidence: null }],
    titleSegments: [
      { key: 'yearOrRange', value: '2014-2015', selection: 'REQUIRED', evidenceVerified: true, evidenceIds: ['title-fitment-001'], removable: false, retentionPriority: 100 },
      { key: 'sku', value: '1234567', selection: 'REQUIRED', evidenceVerified: true, evidenceIds: [], removable: false, retentionPriority: 100 }
    ],
    calculatedTitle: '2014-2015 1234567',
    calculatedCharacterCount: 17,
    ruleSelfAudit: { structureFollowed: true, unresolvedSourceConflict: false, unsupportedClaim: false, notes: 'All checks passed.' }
  };
  service.client = {
    post: async (_path, body) => {
      requestBody = body;
      return { data: { choices: [{ message: { content: JSON.stringify(responsePayload) } }] } };
    }
  };

  const result = await service.generateTitleAndDescriptionFromRuntimePrompt({
    systemMessage: 'Return valid JSON only.',
    userPayload: {
      titlePolicy: {
        categoryRules: [{ priorityDetails: [{ detail: 'Engine Code' }] }]
      },
      resolvedListing: {
        categoryPriorityEvidenceSources: [{ id: 'evidence-001', evidence: 'VIN J' }],
        titleFitmentCandidates: { eligibleCandidates: [{ id: 'title-fitment-001', evidence: '2014-2015 Honda Accord VIN J' }] }
      }
    },
    metadata: { configurationVersion: 'v5' }
  });

  const schema = requestBody.response_format.json_schema.schema;
  assert.equal(Object.hasOwn(schema.properties, 'generatedTitle'), false);
  assert.equal(schema.required.includes('generatedTitle'), false);
  assert.equal(schema.properties.titleReviewNotes.type, 'string');
  assert.equal(Object.hasOwn(schema.properties, 'titleReviewStatus'), false);
  assert.equal(schema.required.includes('finalDisposition'), true);
  assert.equal(schema.required.includes('blockingIssues'), true);
  assert.equal(schema.required.includes('calculatedTitle'), true);
  assert.equal(schema.required.includes('calculatedCharacterCount'), true);
  for (const key of ['titleAction', 'materialRestrictions', 'restrictedTermDecisions', 'titleSegments', 'ruleSelfAudit']) {
    assert.equal(schema.required.includes(key), true, key);
  }
  assert.deepEqual(schema.properties.materialRestrictions.items.properties.disposition.enum, [
    'INCLUDED',
    'SAFE_TO_OMIT',
    'BLOCKING',
    'NOT_APPLICABLE'
  ]);
  assert.equal(schema.properties.materialRestrictions.items.required.includes('omissionReason'), true);
  assert.equal(schema.properties.materialRestrictions.items.required.includes('buyerSelectionImpact'), true);
  assert.equal(schema.properties.materialRestrictions.items.required.includes('appliesToAdvertisedTitle'), true);
  assert.equal(schema.properties.materialRestrictions.items.required.includes('titleSegmentKeys'), true);
  assert.equal(schema.properties.materialRestrictions.items.required.includes('titleRepresentation'), true);
  assert.deepEqual(schema.properties.materialRestrictions.items.properties.buyerSelectionImpact.enum,
    ['CHANGES_SELECTION', 'NO_CHANGE', 'UNKNOWN']);
  assert.equal(schema.properties.materialRestrictions.items.properties.omissionReason.type, 'string');
  assert.equal(schema.properties.materialRestrictions.items.required.includes('evidence'), true);
  assert.deepEqual(schema.properties.materialRestrictions.items.properties.evidence.type, ['string', 'null']);
  assert.deepEqual(schema.properties.restrictedTermDecisions.items.required,
    ['term', 'used', 'evidenceVerified', 'source', 'evidence']);
  assert.equal(schema.properties.titleSegments.items.required.includes('evidenceIds'), true);
  assert.equal(schema.properties.titleSegments.items.required.includes('removable'), true);
  assert.deepEqual(schema.properties.titleSegments.items.properties.evidenceIds.items.enum,
    ['evidence-001', 'title-fitment-001']);
  assert.deepEqual(schema.properties.vehicleDecision.items, undefined);
  assert.deepEqual(schema.properties.vehicleDecision.properties.evidenceIds.items.enum,
    ['evidence-001', 'title-fitment-001']);
  assert.deepEqual(schema.properties.sideDecision.properties.evidenceIds.items.enum,
    ['evidence-001', 'title-fitment-001']);
  assert.deepEqual(schema.properties.sideDecision.properties.disposition.enum,
    ['INCLUDED', 'SAFE_TO_OMIT', 'BLOCKING', 'NOT_APPLICABLE']);
  assert.equal(schema.required.includes('decisionCoverage'), true);
  assert.equal(schema.required.includes('fitmentRowAssessments'), true);
  assert.deepEqual(schema.properties.decisionCoverage.properties.fitmentEvidenceIdsAssessed.items.enum,
    ['title-fitment-001']);
  assert.deepEqual(schema.properties.categoryPriorityDetails.items.properties.detail.enum, ['Engine Code']);
  assert.deepEqual(result.materialRestrictions, responsePayload.materialRestrictions);
  assert.deepEqual(result.restrictedTermDecisions, responsePayload.restrictedTermDecisions);
  assert.deepEqual(result.titleSegments, responsePayload.titleSegments);
  assert.equal(result.generatedTitle, '');
  assert.equal(result.finalDisposition, 'COMPLETED');
  assert.equal(result.titleReviewStatus, 'Completed');
  assert.deepEqual(result.blockingIssues, []);
  assert.deepEqual(result.decisionCoverage, responsePayload.decisionCoverage);
  assert.deepEqual(result.fitmentRowAssessments, responsePayload.fitmentRowAssessments);
  assert.deepEqual(result.ruleSelfAudit, responsePayload.ruleSelfAudit);
});

test('runtime disposition is derived from blockers instead of an unsupported review declaration', async () => {
  const service = new Phase4AiEvaluatorService({ apiKey: 'test-key', maxAttempts: 1 });
  const payload = {
    generatedDescription: 'Description', shortDescription: 'Short', reasoningSummary: 'Checked.',
    finalDisposition: 'NEEDS_REVIEW', blockingIssues: [], titleReviewReason: 'review',
    titleReviewNotes: 'No blocking issue was identified.', titleAction: 'REWRITE',
    categoryPriorityDetails: [],
    vehicleDecision: { resolved: true, make: 'Honda', model: 'Accord', yearRange: '2014',
      evidenceIds: ['title-fitment-001'], source: 'title-fitment-001', evidence: null, reason: 'Supported.' },
    sideDecision: { side: null, placement: null, evidenceIds: [], source: null, evidence: null },
    materialRestrictions: [], restrictedTermDecisions: [],
    titleSegments: [{ key: 'sku', value: '12345', selection: 'REQUIRED', evidenceVerified: true,
      evidenceIds: [], removable: false, retentionPriority: 100 }],
    calculatedTitle: '12345', calculatedCharacterCount: 5,
    ruleSelfAudit: { structureFollowed: true, unresolvedSourceConflict: false, unsupportedClaim: false, notes: 'Checked.' }
  };
  service.client = { post: async () => ({ data: { choices: [{ message: { content: JSON.stringify(payload) } }] } }) };

  const result = await service.generateTitleAndDescriptionFromRuntimePrompt({
    systemMessage: 'Return JSON.',
    userPayload: { titlePolicy: { categoryRules: [] }, resolvedListing: {
      categoryPriorityEvidenceSources: [],
      titleFitmentCandidates: { eligibleCandidates: [{ id: 'title-fitment-001' }] }
    } }
  });

  assert.equal(result.declaredFinalDisposition, 'NEEDS_REVIEW');
  assert.equal(result.finalDisposition, 'NEEDS_REVIEW');
  assert.equal(result.titleReviewStatus, 'Needs Review');
  assert.equal(result.blockingIssues[0].reasonCode, 'AI_DECLARED_REVIEW');
});

test('a blocking side disposition becomes the single AI review decision', async () => {
  const service = new Phase4AiEvaluatorService({ apiKey: 'test-key', maxAttempts: 1 });
  const payload = {
    generatedDescription: 'Description', shortDescription: 'Short', reasoningSummary: 'Checked.',
    finalDisposition: 'COMPLETED', blockingIssues: [], titleReviewReason: 'completed',
    titleReviewNotes: 'Side conflict requires confirmation.', titleAction: 'REWRITE',
    categoryPriorityDetails: [],
    vehicleDecision: { resolved: true, make: 'Ford', model: 'F-150', yearRange: '2004-2008',
      evidenceIds: ['title-fitment-001'], source: 'title-fitment-001', evidence: null, reason: 'Supported.' },
    sideDecision: { side: null, placement: null, evidenceIds: ['evidence-001'], source: 'evidence-001',
      evidence: 'Driver and passenger conflict', disposition: 'BLOCKING', omissionReason: 'Opposite sides conflict.' },
    decisionCoverage: { sideEvidenceAssessed: true, fitmentEvidenceIdsAssessed: ['title-fitment-001'],
      productIdentityDecision: 'BLOCKING', productIdentityEvidenceIds: ['evidence-001'],
      productIdentityReason: 'Opposite product identities conflict.' },
    materialRestrictions: [], restrictedTermDecisions: [],
    titleSegments: [{ key: 'sku', value: '12345', selection: 'REQUIRED', evidenceVerified: true,
      evidenceIds: [], removable: false, retentionPriority: 100 }],
    calculatedTitle: '12345', calculatedCharacterCount: 5,
    ruleSelfAudit: { structureFollowed: true, unresolvedSourceConflict: true, unsupportedClaim: false, notes: 'Side conflict.' }
  };
  service.client = { post: async () => ({ data: { choices: [{ message: { content: JSON.stringify(payload) } }] } }) };

  const result = await service.generateTitleAndDescriptionFromRuntimePrompt({
    systemMessage: 'Return JSON.',
    userPayload: { titlePolicy: { categoryRules: [] }, resolvedListing: {
      categoryPriorityEvidenceSources: [{ id: 'evidence-001' }],
      titleFitmentCandidates: { eligibleCandidates: [{ id: 'title-fitment-001' }] }
    } }
  });

  assert.equal(result.finalDisposition, 'NEEDS_REVIEW');
  assert.equal(result.blockingIssues[0].reasonCode, 'BLOCKING_SIDE');
});

test('incomplete decision coverage is diagnostic when the semantic decisions are resolved', async () => {
  const service = new Phase4AiEvaluatorService({ apiKey: 'test-key', maxAttempts: 1 });
  const payload = {
    generatedDescription: 'Description', shortDescription: 'Short', reasoningSummary: 'Checked.',
    finalDisposition: 'COMPLETED', blockingIssues: [], titleReviewReason: 'completed',
    titleReviewNotes: 'Checked.', titleAction: 'REWRITE', categoryPriorityDetails: [],
    vehicleDecision: { resolved: true, make: 'Ford', model: 'F-150', yearRange: '2004-2008',
      evidenceIds: ['application-1'], source: 'application-1', evidence: null, reason: 'Supported.' },
    sideDecision: { side: 'Driver', placement: null, evidenceIds: ['side-evidence-001'], source: 'side-evidence-001',
      evidence: 'Drivers Door', disposition: 'INCLUDED', omissionReason: '' },
    decisionCoverage: { sideEvidenceAssessed: false, fitmentEvidenceIdsAssessed: [],
      productIdentityDecision: 'SUPPORTS_EXISTING', productIdentityEvidenceIds: ['evidence-001'],
      productIdentityReason: 'Product identity is supported.' },
    materialRestrictions: [], restrictedTermDecisions: [],
    titleSegments: [{ key: 'sku', value: '12345', selection: 'REQUIRED', evidenceVerified: true,
      evidenceIds: [], removable: false, retentionPriority: 100 }],
    calculatedTitle: '12345', calculatedCharacterCount: 5,
    ruleSelfAudit: { structureFollowed: true, unresolvedSourceConflict: false, unsupportedClaim: false, notes: 'Resolved.' }
  };
  service.client = { post: async () => ({ data: { choices: [{ message: { content: JSON.stringify(payload) } }] } }) };
  const result = await service.generateTitleAndDescriptionFromRuntimePrompt({ systemMessage: 'Return JSON.', userPayload: {
    titlePolicy: { categoryRules: [] },
    requiredDecisionCoverage: { explicitSideEvidence: [{ id: 'side-evidence-001', value: 'Driver' }] },
    resolvedListing: { categoryPriorityEvidenceSources: [{ id: 'evidence-001' }],
      titleFitmentCandidates: { eligibleCandidates: [{ id: 'application-1', sourceRows: [
        { id: 'title-fitment-001' }, { id: 'title-fitment-002' }
      ] }] } }
  } });

  assert.equal(result.finalDisposition, 'COMPLETED');
  assert.equal(result.blockingIssues.length, 0);
  assert.equal(result.decisionDiagnostics.some(issue => issue.reasonCode === 'INCOMPLETE_DECISION_COVERAGE'), true);
  const coverageIssue = result.decisionDiagnostics.find(issue => issue.reasonCode === 'INCOMPLETE_DECISION_COVERAGE');
  assert.deepEqual(coverageIssue.evidenceIds, ['title-fitment-001', 'title-fitment-002']);
});

test('product identity audit inconsistencies are diagnostic when AI completes', async () => {
  const service = new Phase4AiEvaluatorService({ apiKey: 'test-key', maxAttempts: 1 });
  const payload = {
    generatedDescription: 'Description', shortDescription: 'Short', reasoningSummary: 'Checked.',
    finalDisposition: 'COMPLETED', blockingIssues: [], titleReviewReason: 'completed',
    titleReviewNotes: 'Checked.', titleAction: 'RETAIN_EXISTING', categoryPriorityDetails: [],
    vehicleDecision: { resolved: true, make: 'Honda', model: 'Pilot', yearRange: '2006-2008',
      evidenceIds: ['title-fitment-001'], source: 'title-fitment-001', evidence: null, reason: 'Supported.' },
    sideDecision: { side: null, placement: null, evidenceIds: [], source: null, evidence: null,
      disposition: 'NOT_APPLICABLE', omissionReason: 'No side evidence.' },
    decisionCoverage: { sideEvidenceAssessed: true, fitmentEvidenceIdsAssessed: ['title-fitment-001'],
      productIdentityDecision: 'UPGRADE', productIdentityEvidenceIds: ['title-fitment-001'],
      productIdentityReason: 'Evidence supports Air Bag Control Module.' },
    materialRestrictions: [], restrictedTermDecisions: [],
    titleSegments: [{ key: 'sku', value: '12345', selection: 'REQUIRED', evidenceVerified: true,
      evidenceIds: [], removable: false, retentionPriority: 100 }],
    calculatedTitle: '2006 Honda Pilot Control Module 12345', calculatedCharacterCount: 37,
    ruleSelfAudit: { structureFollowed: true, unresolvedSourceConflict: false, unsupportedClaim: false, notes: 'Checked.' }
  };
  service.client = { post: async () => ({ data: { choices: [{ message: { content: JSON.stringify(payload) } }] } }) };
  const prompt = { systemMessage: 'Return JSON.', userPayload: { titlePolicy: { categoryRules: [] },
    resolvedListing: { categoryPriorityEvidenceSources: [], titleFitmentCandidates: {
      eligibleCandidates: [{ id: 'application-1', sourceRows: [{ id: 'title-fitment-001' }] }]
    } } } };

  const unapplied = await service.generateTitleAndDescriptionFromRuntimePrompt(prompt);
  assert.equal(unapplied.finalDisposition, 'COMPLETED');
  assert.equal(unapplied.decisionDiagnostics.some(issue =>
    issue.reasonCode === 'UNAPPLIED_PRODUCT_IDENTITY_UPGRADE'), true);

  payload.titleAction = 'REWRITE';
  payload.decisionCoverage.productIdentityEvidenceIds = [];
  const ungrounded = await service.generateTitleAndDescriptionFromRuntimePrompt(prompt);
  assert.equal(ungrounded.finalDisposition, 'COMPLETED');
  assert.equal(ungrounded.decisionDiagnostics.some(issue =>
    issue.reasonCode === 'UNGROUNDED_PRODUCT_IDENTITY'), true);
});

test('a contradictory qualifier audit is diagnostic when AI completes', async () => {
  const service = new Phase4AiEvaluatorService({ apiKey: 'test-key', maxAttempts: 1 });
  const payload = {
    generatedDescription: 'Description', shortDescription: 'Short', reasoningSummary: 'Checked.',
    finalDisposition: 'COMPLETED', blockingIssues: [], titleReviewReason: 'completed',
    titleReviewNotes: 'Restriction is in the description.', titleAction: 'RETAIN_EXISTING', categoryPriorityDetails: [],
    vehicleDecision: { resolved: true, make: 'Chevrolet', model: 'Silverado 1500', yearRange: '2008',
      evidenceIds: ['title-fitment-001'], source: 'title-fitment-001', evidence: null, reason: 'Supported.' },
    sideDecision: { side: null, placement: null, evidenceIds: [], source: null, evidence: null,
      disposition: 'NOT_APPLICABLE', omissionReason: 'No side evidence.' },
    decisionCoverage: { sideEvidenceAssessed: true, fitmentEvidenceIdsAssessed: ['title-fitment-001'],
      productIdentityDecision: 'SUPPORTS_EXISTING', productIdentityEvidenceIds: ['title-fitment-001'],
      productIdentityReason: 'Supported.' },
    materialRestrictions: [{ detail: 'Without DL3', appliesTo: '2008 Silverado',
      evidenceIds: ['title-fitment-001'], evidence: 'without mirror option DL3',
      appliesToAdvertisedTitle: true, buyerSelectionImpact: 'CHANGES_SELECTION',
      titleSegmentKeys: [], titleRepresentation: '', disposition: 'SAFE_TO_OMIT',
      omissionReason: 'The description states the restriction.' }],
    restrictedTermDecisions: [],
    titleSegments: [{ key: 'sku', value: '12345', selection: 'REQUIRED', evidenceVerified: true,
      evidenceIds: [], removable: false, retentionPriority: 100 }],
    calculatedTitle: '12345', calculatedCharacterCount: 5,
    ruleSelfAudit: { structureFollowed: true, unresolvedSourceConflict: false, unsupportedClaim: false, notes: 'Checked.' }
  };
  service.client = { post: async () => ({ data: { choices: [{ message: { content: JSON.stringify(payload) } }] } }) };
  const result = await service.generateTitleAndDescriptionFromRuntimePrompt({ systemMessage: 'Return JSON.', userPayload: {
    titlePolicy: { categoryRules: [] }, resolvedListing: { categoryPriorityEvidenceSources: [],
      titleFitmentCandidates: { eligibleCandidates: [{ id: 'title-fitment-001' }] } }
  } });

  assert.equal(result.finalDisposition, 'COMPLETED');
  assert.equal(result.decisionDiagnostics.some(issue =>
    issue.reasonCode === 'UNSAFE_QUALIFIER_OMISSION'), true);
});

test('missing duplicate qualifier representation metadata is diagnostic', async () => {
  const service = new Phase4AiEvaluatorService({ apiKey: 'test-key', maxAttempts: 1 });
  const payload = {
    generatedDescription: 'Description', shortDescription: 'Short', reasoningSummary: 'Checked.',
    finalDisposition: 'COMPLETED', blockingIssues: [], titleReviewReason: 'completed', titleReviewNotes: 'Checked.',
    titleAction: 'REWRITE', categoryPriorityDetails: [],
    vehicleDecision: { resolved: true, make: 'Ford', model: 'F-150', yearRange: '2004-2008',
      evidenceIds: ['title-fitment-001'], source: 'title-fitment-001', evidence: null, reason: 'Supported.' },
    sideDecision: { side: null, placement: null, evidenceIds: [], source: null, evidence: null,
      disposition: 'NOT_APPLICABLE', omissionReason: 'No side evidence.' },
    decisionCoverage: { sideEvidenceAssessed: true, fitmentEvidenceIdsAssessed: ['title-fitment-001'],
      productIdentityDecision: 'SUPPORTS_EXISTING', productIdentityEvidenceIds: ['title-fitment-001'],
      productIdentityReason: 'Supported.' },
    materialRestrictions: [{ detail: 'Crew Cab', appliesTo: '2004-2008 F-150',
      evidenceIds: ['title-fitment-001'], evidence: 'Crew Cab', appliesToAdvertisedTitle: true,
      buyerSelectionImpact: 'CHANGES_SELECTION', titleSegmentKeys: [], titleRepresentation: '',
      disposition: 'INCLUDED', omissionReason: 'Stated in description.' }],
    restrictedTermDecisions: [],
    titleSegments: [{ key: 'part', value: 'Window Switch', selection: 'REQUIRED', evidenceVerified: true,
      evidenceIds: ['title-fitment-001'], removable: false, retentionPriority: 100 },
    { key: 'sku', value: '12345', selection: 'REQUIRED', evidenceVerified: true,
      evidenceIds: [], removable: false, retentionPriority: 100 }],
    calculatedTitle: 'Window Switch 12345', calculatedCharacterCount: 19,
    ruleSelfAudit: { structureFollowed: true, unresolvedSourceConflict: false, unsupportedClaim: false, notes: 'Checked.' }
  };
  service.client = { post: async () => ({ data: { choices: [{ message: { content: JSON.stringify(payload) } }] } }) };
  const result = await service.generateTitleAndDescriptionFromRuntimePrompt({ systemMessage: 'Return JSON.', userPayload: {
    titlePolicy: { categoryRules: [] }, selectedTitleStructure: { segments: [{ key: 'part' }, { key: 'sku' }] },
    resolvedListing: { categoryPriorityEvidenceSources: [],
      titleFitmentCandidates: { eligibleCandidates: [{ id: 'title-fitment-001' }] } }
  } });

  assert.equal(result.finalDisposition, 'COMPLETED');
  assert.equal(result.decisionDiagnostics.some(issue =>
    issue.reasonCode === 'MISSING_QUALIFIER_TITLE_REPRESENTATION'), true);
});

test('a qualifier outside the advertised title is not applicable and does not block completion', async () => {
  const service = new Phase4AiEvaluatorService({ apiKey: 'test-key', maxAttempts: 1 });
  const payload = {
    generatedDescription: 'Description', shortDescription: 'Short', reasoningSummary: 'Checked.',
    finalDisposition: 'COMPLETED', blockingIssues: [], titleReviewReason: 'completed', titleReviewNotes: 'Checked.',
    titleAction: 'REWRITE', categoryPriorityDetails: [],
    vehicleDecision: { resolved: true, make: 'GMC', model: 'Acadia', yearRange: '2007-2016',
      evidenceIds: ['title-fitment-001'], source: 'title-fitment-001', evidence: null, reason: 'Supported.' },
    sideDecision: { side: null, placement: null, evidenceIds: [], source: null, evidence: null,
      disposition: 'NOT_APPLICABLE', omissionReason: 'No side evidence.' },
    decisionCoverage: { sideEvidenceAssessed: true, fitmentEvidenceIdsAssessed: ['title-fitment-001'],
      productIdentityDecision: 'SUPPORTS_EXISTING', productIdentityEvidenceIds: ['title-fitment-001'],
      productIdentityReason: 'Supported.' },
    fitmentRowAssessments: [{ rowId: 'title-fitment-001', appliesToAdvertisedTitle: true,
      allExplicitQualifiersAssessed: true, qualifierDetails: [] }],
    materialRestrictions: [{ detail: '2017 VIN J', appliesTo: '2017 Acadia Limited',
      evidenceIds: ['title-fitment-002'], evidence: '2017 Acadia Limited VIN J', appliesToAdvertisedTitle: false,
      buyerSelectionImpact: 'CHANGES_SELECTION', titleSegmentKeys: [], titleRepresentation: '',
      disposition: 'NOT_APPLICABLE', omissionReason: 'The advertised title ends at 2016.' }],
    restrictedTermDecisions: [],
    titleSegments: [{ key: 'sku', value: '12345', selection: 'REQUIRED', evidenceVerified: true,
      evidenceIds: [], removable: false, retentionPriority: 100 }],
    calculatedTitle: '12345', calculatedCharacterCount: 5,
    ruleSelfAudit: { structureFollowed: true, unresolvedSourceConflict: false, unsupportedClaim: false, notes: 'Checked.' }
  };
  service.client = { post: async () => ({ data: { choices: [{ message: { content: JSON.stringify(payload) } }] } }) };
  const result = await service.generateTitleAndDescriptionFromRuntimePrompt({ systemMessage: 'Return JSON.', userPayload: {
    titlePolicy: { categoryRules: [] }, resolvedListing: { categoryPriorityEvidenceSources: [],
      titleFitmentCandidates: { eligibleCandidates: [
        { id: 'title-fitment-001' }, { id: 'title-fitment-002' }
      ] } }
  } });

  assert.equal(result.finalDisposition, 'COMPLETED');
  assert.equal(result.blockingIssues.length, 0);
});

test('missing fitment row audit metadata is diagnostic rather than a semantic blocker', async () => {
  const service = new Phase4AiEvaluatorService({ apiKey: 'test-key', maxAttempts: 1 });
  const payload = {
    generatedDescription: 'Description', shortDescription: 'Short', reasoningSummary: 'Checked.',
    finalDisposition: 'COMPLETED', blockingIssues: [], titleReviewReason: 'completed', titleReviewNotes: 'Checked.',
    titleAction: 'REWRITE', categoryPriorityDetails: [],
    vehicleDecision: { resolved: true, make: 'Ford', model: 'F-150', yearRange: '2000-2002',
      evidenceIds: ['title-fitment-001', 'title-fitment-002'], source: 'partFitment', evidence: null, reason: 'Supported.' },
    sideDecision: { side: null, placement: null, evidenceIds: [], source: null, evidence: null,
      disposition: 'NOT_APPLICABLE', omissionReason: 'No side evidence.' },
    decisionCoverage: { sideEvidenceAssessed: true,
      fitmentEvidenceIdsAssessed: ['title-fitment-001', 'title-fitment-002'],
      productIdentityDecision: 'SUPPORTS_EXISTING', productIdentityEvidenceIds: ['title-fitment-001'],
      productIdentityReason: 'Supported.' },
    fitmentRowAssessments: [{ rowId: 'title-fitment-001', appliesToAdvertisedTitle: true,
      allExplicitQualifiersAssessed: true, qualifierDetails: [] }],
    materialRestrictions: [], restrictedTermDecisions: [],
    titleSegments: [{ key: 'sku', value: '12345', selection: 'REQUIRED', evidenceVerified: true,
      evidenceIds: [], removable: false, retentionPriority: 100 }],
    calculatedTitle: '12345', calculatedCharacterCount: 5,
    ruleSelfAudit: { structureFollowed: true, unresolvedSourceConflict: false, unsupportedClaim: false, notes: 'Checked.' }
  };
  service.client = { post: async () => ({ data: { choices: [{ message: { content: JSON.stringify(payload) } }] } }) };
  const result = await service.generateTitleAndDescriptionFromRuntimePrompt({ systemMessage: 'Return JSON.', userPayload: {
    titlePolicy: { categoryRules: [] }, resolvedListing: { categoryPriorityEvidenceSources: [],
      titleFitmentCandidates: { eligibleCandidates: [
        { id: 'application-1', sourceRows: [{ id: 'title-fitment-001' }, { id: 'title-fitment-002' }] }
      ] } }
  } });

  assert.equal(result.finalDisposition, 'COMPLETED');
  assert.equal(result.blockingIssues.length, 0);
  assert.equal(result.decisionDiagnostics.some(issue =>
    issue.reasonCode === 'INCOMPLETE_FITMENT_ROW_ASSESSMENT'), true);
});

test('legacy title generation retains its generatedTitle response contract', async () => {
  const service = new Phase4AiEvaluatorService({ apiKey: 'test-key', maxAttempts: 1 });
  let requestBody;
  service.client = {
    post: async (_path, body) => {
      requestBody = body;
      return { data: { choices: [{ message: { content: JSON.stringify({
        generatedTitle: '2010 Honda Accord Starter Motor 12345',
        generatedDescription: 'Description',
        shortDescription: 'Short',
        reasoningSummary: 'Supported.',
        titleReviewStatus: 'Completed',
        titleReviewReason: 'completed',
        titleReviewNotes: 'Supported title.'
      }) } }] } };
    }
  };

  await service.generateTitleAndDescription({ phase74TitleRulesPrompt: 'Use the supplied title rules.' });

  const schema = requestBody.response_format.json_schema.schema;
  assert.equal(Object.hasOwn(schema.properties, 'generatedTitle'), true);
  assert.equal(schema.required.includes('generatedTitle'), true);
});

test('single-attempt runtime generation does not retry a transient HTTP failure', async () => {
  const service = new Phase4AiEvaluatorService({ apiKey: 'test-key', maxAttempts: 4 });
  let calls = 0;
  service.client = { post: async () => {
    calls += 1;
    const error = new Error('Temporary server error');
    error.response = { status: 503 };
    throw error;
  } };

  await assert.rejects(service.generateTitleAndDescriptionFromRuntimePrompt(
    { systemMessage: 'Return valid JSON.', userPayload: {} }, null, { singleAttempt: true }
  ), /Temporary server error/);
  assert.equal(calls, 1);
});

test('single-attempt runtime generation does not resend after a prompt-cache rejection', async () => {
  const service = new Phase4AiEvaluatorService({ apiKey: 'test-key', maxAttempts: 4, promptCacheKey: 'runtime-test' });
  let calls = 0;
  service.client = { post: async () => {
    calls += 1;
    const error = new Error('Unknown parameter: prompt_cache_key');
    error.response = { status: 400 };
    throw error;
  } };

  await assert.rejects(service.generateTitleAndDescriptionFromRuntimePrompt(
    { systemMessage: 'Return valid JSON.', userPayload: {} }, null, { singleAttempt: true }
  ), /prompt_cache_key/);
  assert.equal(calls, 1);
});

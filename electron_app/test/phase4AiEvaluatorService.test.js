const test = require('node:test');
const assert = require('node:assert/strict');

const Phase4AiEvaluatorService = require('../src/services/phase4AiEvaluatorService');

test('material decisions reference canonical units instead of inventing a second wording', async () => {
  let request;
  const service = new Phase4AiEvaluatorService({ apiKey: 'test-key', maxAttempts: 1 });
  const response = { finalDisposition: 'COMPLETED', blockingIssues: [], generatedDescription: 'Description',
    shortDescription: 'Short', titleSegments: [{ key: 'detail', contentUnits: [{ text: 'Without Turbo', required: false,
      presentInSourceTitle: true, evidenceIds: ['evidence-001'] }] }],
    materialRestrictions: [{ detail: 'Exclusion', disposition: 'INCLUDED', appliesToAdvertisedTitle: true,
      buyerSelectionImpact: 'CHANGES_SELECTION', evidenceIds: [], titleUnitRefs: [{ segmentKey: 'detail', unitIndex: 0 }] }] };
  service.client = { post: async (_url, body) => { request = body;
    return { data: { choices: [{ message: { content: JSON.stringify(response) } }] } }; } };
  const artifact = { systemMessage: 'Return JSON.', userPayload: { titlePolicy: { categoryRules: [],
    selectedTitleStructure: { segments: [{ key: 'detail', label: 'Fitment Detail', kind: 'field', optional: true }] } },
    resolvedListing: { categoryPriorityEvidenceSources: [
      { id: 'evidence-001', source: 'Item Specifics:Configuration', evidence: 'Without Turbo' }
    ] } } };
  let result = await service.generateTitleAndDescriptionFromRuntimePrompt(artifact);
  assert.equal(result.titleSegments[0].contentUnits[0].presentInSourceTitle, true);
  assert.equal(result.titleSegments[0].contentUnits[0].independentlyVerified, true);
  assert.equal(result.materialRestrictions[0].titleRepresentation, 'Without Turbo');
  assert.equal(result.titleSegments[0].contentUnits[0].required, true);
  response.titleSegments[0].selection = 'OPTIONAL_OMITTED';
  response.titleSegments[0].contentUnits.push({ text: 'Unselected Blue', required: false });
  result = await service.generateTitleAndDescriptionFromRuntimePrompt(artifact);
  assert.equal(result.titleSegments[0].selection, 'OPTIONAL_SELECTED');
  assert.equal(result.titleSegments[0].contentUnits[0].required, true);
  assert.equal(result.titleSegments[0].contentUnits[1].text, '');
  const { assembleTitleFromConfiguredSegments } = require('../src/services/titleOptimizationTitleAssemblyService');
  const rendered = assembleTitleFromConfiguredSegments(result, { titleStructure: { selected: artifact.userPayload.titlePolicy.selectedTitleStructure } },
    { resolved: { fields: { sku: { resolvedValue: '123' } } } });
  assert.equal(rendered.generatedTitle, 'Without Turbo 123');
  const material = request.response_format.json_schema.schema.properties.materialRestrictions.items.anyOf[0];
  assert.ok(material.required.includes('titleUnitRefs'));
  assert.equal(Object.hasOwn(material.properties, 'titleRepresentation'), false);
  response.materialRestrictions[0].titleUnitRefs[0].unitIndex = 5;
  result = await service.generateTitleAndDescriptionFromRuntimePrompt(artifact);
  assert.equal(result.finalDisposition, 'NEEDS_REVIEW');
  assert.ok(result.blockingIssues.some(item => item.reasonCode === 'INVALID_SELECTED_FACT_REFERENCE'));
});

test('configured segment schema isolates identity, literals and one verified primary MPN', async () => {
  let body;
  const service = new Phase4AiEvaluatorService({ apiKey: 'test-key', maxAttempts: 1 });
  service.client = { post: async (_url, request) => {
    body = request;
    return { data: { choices: [{ message: { content: JSON.stringify({ finalDisposition: 'COMPLETED',
      generatedDescription: 'Description', shortDescription: 'Short', titleSegments: [{ key: 'sku', value: '123' }] }) } }] } };
  } };
  await service.generateTitleAndDescriptionFromRuntimePrompt({ systemMessage: 'Return JSON.', userPayload: {
    canonicalListingContext: { vehicle: { allowedYearScopes: ['2014'] } },
    titlePolicy: { categoryRules: [], selectedTitleStructure: { segments: [
      { key: 'year', label: 'Year', kind: 'field' }, { key: 'model', label: 'Model', kind: 'field' },
      { key: 'fixed', label: 'Automatic Transmission', kind: 'literal' }, { key: 'mpn', kind: 'field', optional: true }
    ] } }, resolvedListing: { categoryPriorityEvidenceSources: [],
      authoritativeValues: { manufacturerPartNumber: { value: 'PRIMARY123, OTHER456' } } }
  } });
  const branches = body.response_format.json_schema.schema.properties.titleSegments.items.anyOf;
  const branch = key => branches.find(item => item.properties.key.enum[0] === key);
  assert.equal(branch('model'), undefined);
  assert.equal(branch('year'), undefined);
  assert.equal(branch('fixed'), undefined);
  assert.deepEqual(body.response_format.json_schema.schema.properties.vehicleDecision.properties.yearRange.enum, [null, '2014']);
  assert.deepEqual(branch('mpn').properties.contentUnits.items.properties.text.enum, ['PRIMARY123', 'OTHER456']);
});

test('unresolved canonical product identity remains a genuine AI blocker without duplicate coverage metadata', async () => {
  const service = new Phase4AiEvaluatorService({ apiKey: 'test-key', maxAttempts: 1 });
  const payload = { finalDisposition: 'COMPLETED', blockingIssues: [], generatedDescription: 'Description',
    shortDescription: 'Short', titleAction: 'REWRITE', productDecision: {
      resolved: false, part: '', evidenceIds: [], reason: 'Supplied sources disagree about the component.' },
    titleSegments: [{ key: 'part', contentUnits: [{ text: 'Module', required: true }] }] };
  service.client = { post: async () => ({ data: { choices: [{ message: { content: JSON.stringify(payload) } }] } }) };
  const result = await service.generateTitleAndDescriptionFromRuntimePrompt({ systemMessage: 'Return JSON.',
    userPayload: { titlePolicy: { categoryRules: [] }, resolvedListing: { categoryPriorityEvidenceSources: [] } } });
  assert.equal(result.finalDisposition, 'NEEDS_REVIEW');
  assert.ok(result.blockingIssues.some(item => item.reasonCode === 'UNRESOLVED_PRODUCT_IDENTITY'));
});

test('runtime generation schema requires structured rule decisions and parses them', async () => {
  const service = new Phase4AiEvaluatorService({ apiKey: 'test-key', maxAttempts: 1 });
  let requestBody;
  const responsePayload = {
    generatedDescription: 'Description',
    shortDescription: 'Short',
    reasoningSummary: 'Used supplied evidence.',
    finalDisposition: 'COMPLETED',
    blockingIssues: [],
    claimDecisions: [{ claimId: 'claim-vin-j', disposition: 'REQUIRED', text: 'VIN J', shortText: '',
      evidenceIds: ['title-fitment-001'], applicationIds: ['title-fitment-001'], yearScopes: ['2014-2015'],
      aliases: [], segmentKey: 'yearOrRange', unitIndex: 0, reason: 'Required by selected application.' }],
    titleReviewReason: 'completed',
    titleReviewNotes: 'Selected one supported application.',
    titleAction: 'REWRITE',
    categoryPriorityDetails: [{ detail: 'Engine Code', verified: true, source: 'evidence-001', evidence: 'VIN J' }],
    vehicleDecision: { resolved: true, make: 'Honda', model: 'Accord', yearRange: '2014-2015', evidenceIds: ['title-fitment-001'], source: 'title-fitment-001', evidence: null, reason: 'Supported.' },
    sideDecision: { side: null, placement: null, evidenceIds: [], source: null, evidence: null,
      disposition: 'NOT_APPLICABLE', omissionReason: 'No side evidence.' },
    explicitQualifierDecisions: {
      'existing-title-qualifier-001': {
        disposition: 'INCLUDED', evidenceIds: ['evidence-001'], titleSegmentKeys: ['part'],
        titleRepresentation: '3.5L', reason: 'Preserved supported engine displacement.'
      }
    },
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
        categoryPriorityEvidenceSources: [
          { id: 'evidence-001', source: 'Item Specifics:VIN', evidence: 'VIN J' },
          { id: 'evidence-current-title', source: 'Current eBay Title', evidence: '2014 Honda Engine Tested 12345' }
        ],
        titleFitmentCandidates: { eligibleCandidates: [{ id: 'title-fitment-001', evidence: '2014-2015 Honda Accord VIN J' }] }
      },
      existingTitle: { currentTitle: '2014 Honda Engine Tested 12345' },
      requiredDecisionCoverage: {
        explicitExistingTitleQualifiers: [{
          id: 'existing-title-qualifier-001', type: 'engine-displacement', value: '3.5L',
          evidenceId: 'evidence-001'
        }]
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
  assert.equal(schema.required.includes('claimDecisions'), true);
  assert.deepEqual(schema.properties.claimDecisions.items.properties.disposition.enum,
    ['REQUIRED', 'OPTIONAL', 'NOT_APPLICABLE', 'BLOCKING']);
  assert.deepEqual(schema.properties.claimDecisions.items.required,
    ['claimId', 'disposition', 'text', 'shortText', 'evidenceIds', 'applicationIds', 'yearScopes',
      'aliases', 'segmentKey', 'unitIndex', 'reason']);
  assert.deepEqual(schema.properties.claimDecisions.items.properties.applicationIds.items.enum,
    ['title-fitment-001']);
  assert.equal(schema.required.includes('calculatedTitle'), false);
  assert.equal(schema.required.includes('calculatedCharacterCount'), false);
  assert.equal(schema.required.includes('explicitQualifierDecisions'), true);
  assert.deepEqual(schema.properties.explicitQualifierDecisions.required, ['existing-title-qualifier-001']);
  assert.deepEqual(
    schema.properties.explicitQualifierDecisions.properties['existing-title-qualifier-001'].properties.disposition.enum,
    ['INCLUDED']
  );
  for (const key of ['titleAction', 'materialRestrictions', 'restrictedTermDecisions', 'titleSegments']) {
    assert.equal(schema.required.includes(key), true, key);
  }
  const materialBranches = schema.properties.materialRestrictions.items.anyOf;
  const materialSchema = materialBranches[0];
  assert.deepEqual(materialBranches.map(branch => branch.properties.disposition.enum[0]),
    ['INCLUDED', 'SAFE_TO_OMIT', 'BLOCKING', 'NOT_APPLICABLE']);
  assert.deepEqual(materialBranches[1].properties.buyerSelectionImpact.enum, ['NO_CHANGE']);
  assert.deepEqual(materialBranches[3].properties.appliesToAdvertisedTitle.enum, [false]);
  assert.equal(materialSchema.required.includes('omissionReason'), true);
  assert.equal(materialSchema.required.includes('buyerSelectionImpact'), true);
  assert.equal(materialSchema.required.includes('appliesToAdvertisedTitle'), true);
  assert.equal(materialSchema.required.includes('titleSegmentKeys'), true);
  assert.equal(materialSchema.required.includes('titleRepresentation'), true);
  assert.deepEqual(materialSchema.properties.buyerSelectionImpact.enum,
    ['CHANGES_SELECTION', 'NO_CHANGE', 'UNKNOWN']);
  assert.equal(materialSchema.properties.omissionReason.type, 'string');
  assert.equal(materialSchema.required.includes('evidence'), true);
  assert.deepEqual(materialSchema.properties.evidence.type, ['string', 'null']);
  assert.deepEqual(schema.properties.restrictedTermDecisions.items.required,
    ['term', 'used', 'evidenceVerified', 'source', 'evidence']);
  assert.equal(schema.properties.restrictedTermDecisions.items.properties.source.enum.includes('evidence-current-title'), false);
  assert.equal(schema.properties.titleSegments.items.required.includes('evidenceIds'), true);
  assert.equal(schema.properties.titleSegments.items.required.includes('removable'), true);
  assert.equal(Object.hasOwn(schema.properties.titleSegments.items.properties, 'value'), false);
  assert.equal(Object.hasOwn(schema.properties.titleSegments.items.properties, 'compactValue'), false);
  assert.deepEqual(schema.properties.titleSegments.items.properties.evidenceIds.items.enum,
    ['evidence-001', 'evidence-current-title', 'title-fitment-001']);
  assert.equal(result.explicitQualifierDecisions['existing-title-qualifier-001'].disposition, 'INCLUDED');
  assert.deepEqual(schema.properties.vehicleDecision.items, undefined);
  assert.deepEqual(schema.properties.vehicleDecision.properties.evidenceIds.items.enum,
    ['evidence-001', 'evidence-current-title', 'title-fitment-001']);
  assert.deepEqual(schema.properties.sideDecision.properties.evidenceIds.items.enum,
    ['evidence-001', 'evidence-current-title', 'title-fitment-001']);
  assert.deepEqual(schema.properties.sideDecision.properties.disposition.enum,
    ['INCLUDED', 'SAFE_TO_OMIT', 'BLOCKING', 'NOT_APPLICABLE']);
  for (const key of ['decisionCoverage', 'fitmentRowAssessments', 'ruleSelfAudit']) {
    assert.equal(schema.required.includes(key), false);
    assert.equal(Object.hasOwn(schema.properties, key), false);
  }
  assert.deepEqual(schema.properties.categoryPriorityDetails.items.properties.detail.enum, ['Engine Code']);
  assert.deepEqual(result.materialRestrictions, responsePayload.materialRestrictions);
  assert.deepEqual(result.restrictedTermDecisions, responsePayload.restrictedTermDecisions);
  assert.deepEqual(result.titleSegments, responsePayload.titleSegments.map(item => ({ compactValue: '', ...item })));
  assert.equal(result.generatedTitle, '');
  assert.equal(result.finalDisposition, 'COMPLETED');
  assert.equal(result.titleReviewStatus, 'Completed');
  assert.deepEqual(result.blockingIssues, []);
  assert.deepEqual(result.claimDecisions, responsePayload.claimDecisions);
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

test('a blocking explicit qualifier overrides an inconsistent Completed declaration', async () => {
  const service = new Phase4AiEvaluatorService({ apiKey: 'test-key', maxAttempts: 1 });
  const payload = {
    generatedDescription: 'Description', shortDescription: 'Short', reasoningSummary: 'Checked.',
    finalDisposition: 'COMPLETED', blockingIssues: [], titleReviewReason: 'completed',
    titleReviewNotes: 'Checked.', titleAction: 'REWRITE', categoryPriorityDetails: [],
    vehicleDecision: { resolved: true, make: 'Buick', model: 'LaCrosse', yearRange: '2014',
      evidenceIds: ['evidence-001'], source: 'evidence-001', evidence: '2014 Buick LaCrosse', reason: 'Supported.' },
    sideDecision: { side: null, placement: null, evidenceIds: [], source: null, evidence: null,
      disposition: 'NOT_APPLICABLE', omissionReason: 'No side evidence.' },
    explicitQualifierDecisions: { displacement: { disposition: 'BLOCKING', evidenceIds: ['evidence-001'],
      titleSegmentKeys: ['transmissionCode'], titleRepresentation: '2.4L', reason: 'Cannot verify displacement.' } },
    decisionCoverage: { sideEvidenceAssessed: true, fitmentEvidenceIdsAssessed: ['__NO_FITMENT_ROWS__'],
      productIdentityDecision: 'SUPPORTS_EXISTING', productIdentityEvidenceIds: ['evidence-001'],
      productIdentityReason: 'Supported.' },
    fitmentRowAssessments: [{ rowId: '__NO_FITMENT_ROWS__', appliesToAdvertisedTitle: true,
      allExplicitQualifiersAssessed: true, qualifierDetails: [] }],
    materialRestrictions: [], restrictedTermDecisions: [],
    titleSegments: [{ key: 'sku', value: '1613869', selection: 'REQUIRED', evidenceVerified: true,
      evidenceIds: [], removable: false, retentionPriority: 100 }],
    calculatedTitle: '2014 Buick LaCrosse Transmission 1613869', calculatedCharacterCount: 42,
    ruleSelfAudit: { structureFollowed: true, unresolvedSourceConflict: false, unsupportedClaim: false, notes: 'Checked.' }
  };
  service.client = { post: async () => ({ data: { choices: [{ message: { content: JSON.stringify(payload) } }] } }) };

  const result = await service.generateTitleAndDescriptionFromRuntimePrompt({ systemMessage: 'Return JSON.', userPayload: {
    titlePolicy: { categoryRules: [] },
    requiredDecisionCoverage: { explicitExistingTitleQualifiers: [
      { id: 'displacement', type: 'engine-displacement', value: '2.4L', evidenceId: 'evidence-001' }
    ] },
    resolvedListing: { categoryPriorityEvidenceSources: [{ id: 'evidence-001', evidence: '2.4L' }],
      titleFitmentCandidates: { eligibleCandidates: [] } }
  } });

  assert.equal(result.finalDisposition, 'NEEDS_REVIEW');
  assert.equal(result.blockingIssues.some(issue => issue.reasonCode === 'BLOCKING_EXPLICIT_QUALIFIER'), true);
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

test('a contradictory safe-to-omit qualifier is diagnostic and not a user-facing review', async () => {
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

test('candidate contract requests and parses three complete versioned title candidates', async () => {
  const service = new Phase4AiEvaluatorService({ apiKey: 'test-key', maxAttempts: 1 });
  let requestBody;
  const response = {
    titleCandidateContractVersion: 1,
    titleAction: 'REWRITE',
    selectedApplication: { id: 'identity-1', yearRange: '2014', make: 'Buick', model: 'Lacrosse',
      productIdentity: 'Window Switch', evidenceIds: ['evidence-1'] },
    materialQualifiers: [{ id: 'mq-1', detail: 'Driver Left',
      disposition: 'REQUIRED', evidenceIds: ['evidence-1'] }],
    optionalFacts: [{ id: 'of-1', detail: 'MPN 9060216', evidenceIds: ['evidence-1'], buyerValueRank: 1 }],
    restrictedTermDecisions: [],
    titleCandidates: ['PREFERRED', 'COMPACT', 'MINIMUM_SAFE'].map((level, index) => ({
      level, title: `2014 Buick Lacrosse Window Switch${index ? '' : ' Driver Left'} 1613896`,
      characterCount: 55, selectedApplicationId: 'identity-1', includedMaterialQualifierIds: ['mq-1'],
      requiredMaterialRepresentations: [{ id: 'mq-1', text: 'Driver Left' }],
      includedOptionalFactIds: [], restrictedTermDecisionIds: []
    })),
    generatedDescription: 'Description', shortDescription: 'Short', reasoningSummary: 'Supported.',
    finalDisposition: 'COMPLETED', blockingIssues: [], titleReviewReason: 'completed',
    titleReviewNotes: 'Generated a supported title.'
  };
  service.client = { post: async (_path, body) => { requestBody = body;
    return { data: { choices: [{ message: { content: JSON.stringify(response) } }] } }; } };
  const result = await service.generateTitleAndDescriptionFromRuntimePrompt({
    systemMessage: 'Return JSON.', metadata: { titleCandidateContractVersion: 1 },
    userPayload: { titleCandidateContractVersion: 1, resolvedListing: {
      categoryPriorityEvidenceSources: [{ id: 'evidence-1', evidence: 'Driver Left' }]
    }, titlePolicy: { categoryRules: [] } }
  });
  const schema = requestBody.response_format.json_schema.schema;
  assert.deepEqual(schema.properties.titleCandidateContractVersion.enum, [1]);
  assert.equal(schema.required.includes('titleCandidates'), true);
  assert.deepEqual(schema.properties.materialQualifiers.items.properties.disposition.enum,
    ['REQUIRED', 'OPTIONAL', 'NOT_APPLICABLE', 'BLOCKING']);
  assert.equal(schema.properties.materialQualifiers.items.required.includes('titleRepresentation'), false);
  assert.equal(schema.properties.titleCandidates.items.required.includes('requiredMaterialRepresentations'), true);
  assert.equal(Object.hasOwn(schema.properties, 'titleSegments'), false);
  assert.equal(result.titleCandidateContractVersion, 1);
  assert.equal(result.titleCandidates.length, 3);
  assert.equal(result.generatedDescription, 'Description');
});

test('version 2 candidate contract requests and parses BEST and SAFE_FALLBACK titles', async () => {
  const service = new Phase4AiEvaluatorService({ apiKey: 'test-key', maxAttempts: 1 });
  let requestBody;
  const response = {
    titleCandidateContractVersion: 2, titleAction: 'REWRITE',
    selectedApplication: { id: 'identity-1', yearRange: '2014', make: 'Buick', model: 'Lacrosse',
      productIdentity: 'Window Switch', evidenceIds: ['evidence-1'] },
    requiredFacts: [{ id: 'rf-1', detail: 'Driver Left', titleText: 'Driver Left',
      protectedTokens: ['Driver Left'], evidenceIds: ['evidence-1'] }],
    optionalFacts: [{ id: 'of-1', detail: 'MPN 9060216', evidenceIds: ['evidence-1'], buyerValueRank: 1 }],
    restrictedTermDecisions: [],
    titleCandidates: ['BEST', 'SAFE_FALLBACK'].map(level => ({ level,
      title: '2014 Buick Lacrosse Window Switch Driver Left 1613896', characterCount: 55,
      selectedApplicationId: 'identity-1', includedRequiredFactIds: ['rf-1'],
      includedOptionalFactIds: [], restrictedTermDecisionIds: [] })),
    generatedDescription: 'Description', shortDescription: 'Short', reasoningSummary: 'Supported.',
    finalDisposition: 'COMPLETED', blockingIssues: [], titleReviewReason: 'completed',
    titleReviewNotes: 'Generated a supported title.'
  };
  service.client = { post: async (_path, body) => { requestBody = body;
    return { data: { choices: [{ message: { content: JSON.stringify(response) } }] } }; } };
  const result = await service.generateTitleAndDescriptionFromRuntimePrompt({
    systemMessage: 'Return JSON.', metadata: { titleCandidateContractVersion: 2 },
    userPayload: { titleCandidateContractVersion: 2, resolvedListing: {
      categoryPriorityEvidenceSources: [{ id: 'evidence-1', evidence: 'Driver Left' }]
    } }
  });
  const schema = requestBody.response_format.json_schema.schema;
  assert.deepEqual(schema.properties.titleCandidateContractVersion.enum, [2]);
  assert.equal(schema.required.includes('requiredFacts'), true);
  assert.equal(schema.properties.requiredFacts.items.required.includes('titleText'), true);
  assert.equal(schema.properties.requiredFacts.items.required.includes('protectedTokens'), true);
  assert.deepEqual(schema.properties.titleCandidates.items.properties.level.enum, ['BEST', 'SAFE_FALLBACK']);
  assert.equal('includedRequiredFactIds' in schema.properties.titleCandidates.items.properties, false);
  assert.equal('includedOptionalFactIds' in schema.properties.titleCandidates.items.properties, false);
  assert.equal(schema.properties.titleCandidates.items.required.includes('requiredMaterialRepresentations'), false);
  assert.equal(result.titleCandidateContractVersion, 2);
  assert.equal(result.titleCandidates.length, 2);
});

test('version 3 contract requests and parses one application scope and final title', async () => {
  const service = new Phase4AiEvaluatorService({ apiKey: 'test-key', maxAttempts: 1 });
  let requestBody;
  const response = {
    titleCandidateContractVersion: 3, titleAction: 'REWRITE',
    selectedApplicationScope: { applicationIds: ['app-2009', 'app-2010'], yearRange: '2009-2010',
      make: 'Volvo', model: '70 Series', productIdentity: 'Engine Bay Fuse Box',
      titleText: '2009-2010 Volvo 70 Series Engine Bay Fuse Box', evidenceIds: ['evidence-1'] },
    requiredFacts: [{ id: 'rf-1', fact: 'VIN-bounded application',
      titleText: 'Thru VIN 118028', evidenceIds: ['evidence-1'] }],
    optionalFacts: [{ id: 'of-mpn', detail: 'Manufacturer Part Number 312528417',
      titleText: '312528417', evidenceIds: ['evidence-1'], buyerValueRank: 1,
      included: false, materiality: 'USEFUL_OPTIONAL', omissionReason: 'LOWER_BUYER_VALUE',
      removalClass: 'MPN' }],
    restrictedTermDecisions: [],
    sourceFactDecisions: { 'source-fact-001': { disposition: 'INCLUDED', titleText: 'Thru VIN 118028',
      evidenceIds: ['evidence-1'], reason: 'The VIN boundary controls selected compatibility.' } },
    titleBody: '2009-2010 Volvo 70 Series Engine Bay Fuse Box Thru VIN 118028',
    titleBodyCharacterCount: 64,
    generatedDescription: 'Description', shortDescription: 'Short', reasoningSummary: 'Supported.',
    finalDisposition: 'COMPLETED', blockingIssues: [], titleReviewReason: 'Completed',
    titleReviewNotes: 'Preserved the supported advertised scope and VIN restriction.'
  };
  service.client = { post: async (_path, body) => { requestBody = body;
    return { data: { choices: [{ message: { content: JSON.stringify(response) } }] } }; } };

  const result = await service.generateTitleAndDescriptionFromRuntimePrompt({
    systemMessage: 'Return JSON.', metadata: { titleCandidateContractVersion: 3 },
    userPayload: { titleCandidateContractVersion: 3,
      sourceFactInventory: [{ id: 'source-fact-001', kind: 'FITMENT_CUTOFF', text: 'Thru VIN 118028',
        evidenceIds: ['evidence-1'], applicationIds: ['app-2010'], yearScopes: ['2010'] }],
      resolvedListing: {
      categoryPriorityEvidenceSources: [{ id: 'evidence-1', evidence: 'supported' }]
    } }
  });

  const schema = requestBody.response_format.json_schema.schema;
  assert.deepEqual(schema.properties.titleCandidateContractVersion.enum, [3]);
  assert.equal(schema.required.includes('selectedApplicationScope'), true);
  assert.equal(schema.required.includes('titleBody'), true);
  assert.equal(schema.required.includes('titleBodyCharacterCount'), true);
  assert.equal(schema.properties.titleBodyCharacterCount.type, 'integer');
  assert.equal(Object.hasOwn(schema.properties, 'finalTitle'), false);
  assert.equal(Object.hasOwn(schema.properties, 'titleCandidates'), false);
  assert.equal(Object.hasOwn(schema.properties, 'characterCount'), false);
  assert.deepEqual(schema.properties.requiredFacts.items.required, ['id', 'fact', 'titleText', 'evidenceIds']);
  assert.equal(schema.properties.requiredFacts.items.properties.fact.minLength, 1);
  assert.equal(schema.properties.selectedApplicationScope.properties.productIdentity.minLength, 1);
  assert.equal(schema.properties.selectedApplicationScope.required.includes('titleText'), true);
  assert.equal(schema.properties.selectedApplicationScope.properties.titleText.minLength, 1);
  assert.equal(schema.properties.requiredFacts.items.properties.titleText.minLength, 1);
  assert.equal(schema.properties.requiredFacts.items.properties.evidenceIds.minItems, 1);
  assert.deepEqual(schema.properties.optionalFacts.items.required,
    ['id', 'detail', 'titleText', 'evidenceIds', 'buyerValueRank', 'included', 'materiality', 'omissionReason',
      'removalClass']);
  assert.deepEqual(schema.properties.optionalFacts.items.properties.materiality.enum,
    ['BUYER_CRITICAL', 'USEFUL_OPTIONAL', 'NONMATERIAL']);
  assert.deepEqual(schema.properties.optionalFacts.items.properties.omissionReason.enum,
    ['INCLUDED', 'NO_SPACE', 'REDUNDANT', 'UNSUPPORTED', 'CONTRADICTED', 'NOT_APPLICABLE', 'SAFE_IN_FITMENT',
      'LOWER_BUYER_VALUE']);
  assert.deepEqual(schema.properties.optionalFacts.items.properties.removalClass.enum,
    ['SYNONYM', 'DUPLICATE', 'FILLER', 'MPN', 'DESCRIPTOR', 'OTHER']);
  assert.equal(schema.properties.optionalFacts.items.properties.buyerValueRank.minimum, 1);
  assert.equal(schema.properties.blockingIssues.items.properties.code.minLength, 1);
  assert.equal(schema.properties.blockingIssues.items.properties.detail.minLength, 1);
  assert.equal(schema.required.includes('sourceFactDecisions'), true);
  assert.deepEqual(schema.properties.sourceFactDecisions.required, ['source-fact-001']);
  assert.deepEqual(schema.properties.sourceFactDecisions.properties['source-fact-001'].properties.disposition.enum,
    ['INCLUDED', 'SAFE_TO_OMIT', 'NOT_APPLICABLE', 'BLOCKING']);
  assert.equal(result.titleBody, response.titleBody);
  assert.equal(result.titleBodyCharacterCount, response.titleBodyCharacterCount);
  assert.equal(result.finalTitle, '');
  assert.deepEqual(result.selectedApplicationScope.applicationIds, ['app-2009', 'app-2010']);
  assert.deepEqual(result.optionalFacts[0], response.optionalFacts[0]);
  assert.deepEqual(result.sourceFactDecisions, response.sourceFactDecisions);
});

test('version 3 rejects fine-tuned models that do not support string length constraints', async () => {
  const service = new Phase4AiEvaluatorService({ apiKey: 'test-key', model: 'ft:gpt-5.1:org:title-model' });
  let posted = false;
  service.client = { post: async () => { posted = true; throw new Error('must not post'); } };

  await assert.rejects(() => service.generateTitleAndDescriptionFromRuntimePrompt({
    systemMessage: 'Return JSON.', metadata: { titleCandidateContractVersion: 3 },
    userPayload: { titleCandidateContractVersion: 3 }
  }), /fine-tuned models.*V3 strict schema/i);
  assert.equal(posted, false);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const { runTitleOptimizationRuntime: runRuntime } = require('../src/services/titleOptimizationRuntimeService');
const { decideAiTitle } = require('../src/services/titleOptimizationAiDecisionService');

const runTitleOptimizationRuntime = input => runRuntime({
  ...input,
  options: { enableAiFollowupCalls: true, enforceLengthValidation: true, ...input?.options }
});

test('production runtime cannot enable semantic follow-up or independent-review calls', () => {
  const source = fs.readFileSync(require.resolve('../src/services/titleOptimizationRuntimeService'), 'utf8');
  assert.match(source, /const aiFollowupCallsEnabled = false;/);
  assert.match(source, /const independentAiReviewEnabled = false;/);
  assert.doesNotMatch(source, /options\.enableAiFollowupCalls|titleOptimizationFitmentReviewService/);
  assert.match(source, /responseRetryEnabled/);
});

function aiLedDependencies(aiResult, overrides = {}) {
  return {
    loadSnapshot: async () => ({ metadata: { configurationVersion: 'v5' } }),
    resolveSource: () => ({ normalized: { recordId: 'rec-ai' }, resolved: { fields: {
      sku: { resolvedValue: '12345' }, title: { resolvedValue: 'Existing title 12345' }
    }, conflicts: [], missing: [] } }),
    resolveRules: () => ({ listingContext: { ipnPrefix: '641' }, flagReasons: [], systemRules: [] }),
    buildPrompt: () => ({ kind: 'prompt', userPayload: { resolvedListing: {
      titleFitmentCandidates: { eligibleCandidates: [] }
    } } }),
    executeAi: async () => aiResult,
    reviewTitleFitment: async () => ({ verdict: 'PASS', reason: 'The title matches the supplied application.', citedRowIds: [] }),
    logger: { info: () => {} },
    ...overrides
  };
}

test('a changed title never reports that the existing title was retained', async () => {
  const result = await runRuntime({ dependencies: aiLedDependencies({
    generatedTitle: 'Changed product title 12345', generatedDescription: 'Description',
    finalDisposition: 'COMPLETED', titleAction: 'REWRITE',
    titleReviewNotes: 'Existing title retained. Tested claim remains authorized.'
  }) });
  assert.equal(result.output.reviewStatus, 'Completed');
  assert.doesNotMatch(result.output.reviewNotes, /Existing title retained|Tested claim remains/);
});

test('candidate runtime selects compact title when preferred fails the 80 character contract', async () => {
  const response = {
    titleCandidateContractVersion: 1, titleAction: 'REWRITE',
    selectedApplication: { id: 'identity-1', evidenceIds: [] }, materialQualifiers: [], optionalFacts: [],
    restrictedTermDecisions: [], finalDisposition: 'COMPLETED', blockingIssues: [],
    titleCandidates: [
      { level: 'PREFERRED', title: `${'A'.repeat(75)} 12345`, characterCount: 81,
        selectedApplicationId: 'identity-1', includedMaterialQualifierIds: [], requiredMaterialRepresentations: [],
        includedOptionalFactIds: [], restrictedTermDecisionIds: [] },
      { level: 'COMPACT', title: '2014 Buick Lacrosse Window Switch 12345', characterCount: 41,
        selectedApplicationId: 'identity-1', includedMaterialQualifierIds: [], requiredMaterialRepresentations: [],
        includedOptionalFactIds: [], restrictedTermDecisionIds: [] },
      { level: 'MINIMUM_SAFE', title: '2014 Buick Switch 12345', characterCount: 23,
        selectedApplicationId: 'identity-1', includedMaterialQualifierIds: [], requiredMaterialRepresentations: [],
        includedOptionalFactIds: [], restrictedTermDecisionIds: [] }
    ], generatedDescription: 'Description', shortDescription: 'Short', titleReviewNotes: 'Used supported evidence.'
  };
  const result = await runRuntime({ dependencies: aiLedDependencies(response, {
    buildPrompt: () => ({ kind: 'prompt', metadata: { titleCandidateContractVersion: 1 },
      userPayload: { titleCandidateContractVersion: 1, resolvedListing: {
        categoryPriorityEvidenceSources: [], titleFitmentCandidates: { eligibleCandidates: [] }
      } } })
  }) });
  assert.equal(result.output.reviewStatus, 'Completed');
  assert.equal(result.output.title, '2014 Buick Lacrosse Window Switch 12345');
  assert.equal(result.aiResult.titleCandidateSelection.selectedLevel, 'COMPACT');
  assert.equal(result.ruleDecision.aiRuleDecisions.titleCandidateContractVersion, 1);
  assert.equal(result.ruleDecision.aiRuleDecisions.titleCandidateSelection.selectedLevel, 'COMPACT');
});

test('version 2 runtime selects the higher-value valid title without semantic rewriting', async () => {
  const response = {
    titleCandidateContractVersion: 2, titleAction: 'REWRITE',
    selectedApplication: { id: 'identity-1', yearRange: '2014', evidenceIds: [] },
    requiredFacts: [], optionalFacts: [
      { id: 'of-1', detail: 'MPN 9060216', evidenceIds: [], buyerValueRank: 1 }
    ], restrictedTermDecisions: [], finalDisposition: 'COMPLETED', blockingIssues: [],
    titleCandidates: [
      { level: 'BEST', title: '2014 Buick Lacrosse Window Switch 9060216 12345', characterCount: 48,
        selectedApplicationId: 'identity-1', includedRequiredFactIds: [],
        includedOptionalFactIds: ['of-1'], restrictedTermDecisionIds: [] },
      { level: 'SAFE_FALLBACK', title: '2014 Buick Lacrosse Window Switch 12345', characterCount: 41,
        selectedApplicationId: 'identity-1', includedRequiredFactIds: [],
        includedOptionalFactIds: [], restrictedTermDecisionIds: [] }
    ], generatedDescription: 'Description', shortDescription: 'Short', titleReviewNotes: 'Supported.'
  };
  const result = await runRuntime({ dependencies: aiLedDependencies(response, {
    buildPrompt: () => ({ kind: 'prompt', metadata: { titleCandidateContractVersion: 2 },
      userPayload: { titleCandidateContractVersion: 2, resolvedListing: {
        categoryPriorityEvidenceSources: [], titleFitmentCandidates: { eligibleCandidates: [] }
      } } })
  }) });
  assert.equal(result.output.reviewStatus, 'Completed');
  assert.equal(result.output.title, '2014 Buick Lacrosse Window Switch 9060216 12345');
  assert.equal(result.aiResult.titleCandidateSelection.selectedLevel, 'BEST');
});

test('version 3 runtime persists one mechanically valid AI title without semantic reinterpretation', async () => {
  const response = {
    titleCandidateContractVersion: 3, titleAction: 'REWRITE',
    selectedApplicationScope: { applicationIds: ['app-2009', 'app-2010'], yearRange: '2009-2010',
      make: 'Volvo', model: '70 Series', productIdentity: 'Engine Bay Fuse Box',
      titleText: '2009-2010 Volvo 70 Series Engine Bay Fuse Box', evidenceIds: [] },
    requiredFacts: [{ id: 'rf-vin', fact: 'VIN-bounded application',
      titleText: 'Thru VIN 118028', evidenceIds: ['evidence-1'] }],
    optionalFacts: [], restrictedTermDecisions: [],
    finalTitle: '2009-2010 Volvo 70 Series Engine Bay Fuse Box Thru VIN 118028 12345',
    characterCount: 68, finalDisposition: 'COMPLETED', blockingIssues: [],
    generatedDescription: 'Description', shortDescription: 'Short', titleReviewNotes: 'Supported.'
  };
  const result = await runRuntime({ dependencies: aiLedDependencies(response, {
    buildPrompt: () => ({ kind: 'prompt', metadata: { titleCandidateContractVersion: 3 },
      userPayload: { titleCandidateContractVersion: 3, resolvedListing: {
        categoryPriorityEvidenceSources: [{ id: 'evidence-1', evidence: 'Thru VIN 118028' }],
        titleFitmentCandidates: { eligibleCandidates: [] }
      }, canonicalListingContext: { vehicle: { eligibleApplications: [
        { id: 'app-2009' }, { id: 'app-2010' }
      ] } } } })
  }) });
  assert.equal(result.output.reviewStatus, 'Completed');
  assert.equal(result.output.title, response.finalTitle);
  assert.equal(result.aiResult.titleCandidateSelection.selectedLevel, 'FINAL');
  assert.deepEqual(result.ruleDecision.aiRuleDecisions.selectedApplicationScope.applicationIds,
    ['app-2009', 'app-2010']);
  assert.equal(result.ruleDecision.aiRuleDecisions.finalTitle, response.finalTitle);
  assert.equal(result.ruleDecision.aiRuleDecisions.requiredFacts[0].titleText, 'Thru VIN 118028');
  assert.equal(result.ruleDecision.aiRuleDecisions.runtimeCharacterCount, response.finalTitle.length);
});

test('runtime supplies the exact V3 title-body budget after reserving SKU and separator', async () => {
  let receivedArtifact;
  const response = {
    titleCandidateContractVersion: 3, titleAction: 'REWRITE',
    selectedApplicationScope: { applicationIds: [], yearRange: '2014', make: 'Buick', model: 'Lacrosse',
      productIdentity: 'Window Switch', titleText: '2014 Buick Lacrosse Window Switch', evidenceIds: [] },
    requiredFacts: [], optionalFacts: [], restrictedTermDecisions: [],
    titleBody: '2014 Buick Lacrosse Window Switch', titleBodyCharacterCount: 33,
    finalDisposition: 'COMPLETED', blockingIssues: [], generatedDescription: 'Description',
    shortDescription: 'Short', reasoningSummary: 'Supported.', titleReviewReason: 'Completed',
    titleReviewNotes: 'Supported.'
  };
  await runRuntime({ dependencies: aiLedDependencies(response, {
    buildPrompt: () => ({ kind: 'prompt', metadata: { titleCandidateContractVersion: 3 },
      userPayload: { titleCandidateContractVersion: 3, resolvedListing: {
        categoryPriorityEvidenceSources: [], titleFitmentCandidates: { eligibleCandidates: [] }
      } } }),
    executeAi: async ({ promptArtifact }) => { receivedArtifact = promptArtifact; return response; }
  }) });
  assert.equal(receivedArtifact.userPayload.runtimeBudgetContext.requiredSkuSuffix, '12345');
  assert.equal(receivedArtifact.userPayload.runtimeBudgetContext.maximumTitleBodyCharacters, 74);
});

test('candidate runtime completes an actually under-80 title despite an incorrect AI length blocker', async () => {
  const response = {
    titleCandidateContractVersion: 1, titleAction: 'REWRITE',
    selectedApplication: { id: 'identity-1', evidenceIds: [] }, materialQualifiers: [], optionalFacts: [],
    restrictedTermDecisions: [], finalDisposition: 'NEEDS_REVIEW', blockingIssues: [
      { code: 'LENGTH_LIMIT', detail: 'AI counted 86 characters.', evidenceIds: [] }
    ],
    titleCandidates: ['PREFERRED', 'COMPACT', 'MINIMUM_SAFE'].map(level => ({
      level, title: '2012-2013 Jeep Grand Cherokee Rack & Pinion LHD 4x4 3.6L 12345', characterCount: 86,
      selectedApplicationId: 'identity-1', includedMaterialQualifierIds: [], includedOptionalFactIds: [],
      requiredMaterialRepresentations: [],
      restrictedTermDecisionIds: []
    })), generatedDescription: 'Description', shortDescription: 'Short',
    titleReviewReason: 'Cannot preserve essential fitment within 80 characters',
    titleReviewNotes: 'Candidate exceeds 80 characters.'
  };
  const result = await runRuntime({ dependencies: aiLedDependencies(response, {
    buildPrompt: () => ({ kind: 'prompt', metadata: { titleCandidateContractVersion: 1 },
      userPayload: { titleCandidateContractVersion: 1, resolvedListing: {
        categoryPriorityEvidenceSources: [], titleFitmentCandidates: { eligibleCandidates: [] }
      } } })
  }) });
  assert.equal(result.output.reviewStatus, 'Completed');
  assert.equal(result.output.title,
    '2012-2013 Jeep Grand Cherokee Rack & Pinion LHD 4x4 3.6L 12345');
});

test('default runtime uses the first AI review decision without requesting correction or independent review', async () => {
  let calls = 0;
  let reviews = 0;
  const firstResponse = {
    generatedTitle: '2010 Ford Fusion Starter Motor 12345',
    titleReviewStatus: 'Needs Review',
    titleReviewReason: 'Cannot preserve essential fitment within 80 characters'
  };
  const result = await runRuntime({ dependencies: aiLedDependencies(firstResponse, {
    executeAi: async () => { calls += 1; return firstResponse; },
    reviewTitleFitment: async () => { reviews += 1; return { verdict: 'PASS', reason: 'Safe', citedRowIds: [] }; }
  }) });

  assert.equal(calls, 1);
  assert.equal(reviews, 0);
  assert.equal(result.attempts.length, 1);
  assert.equal(result.aiResult, firstResponse);
  assert.equal(result.output.reviewStatus, 'Needs Review');
});

test('default runtime does not independently review an AI-Completed title', async () => {
  let calls = 0;
  let reviews = 0;
  const result = await runRuntime({ dependencies: aiLedDependencies({
    generatedTitle: '2010 Ford Fusion Starter Motor 12345', titleReviewStatus: 'Completed'
  }, {
    executeAi: async () => { calls += 1; return {
      generatedTitle: '2010 Ford Fusion Starter Motor 12345', titleReviewStatus: 'Completed'
    }; },
    reviewTitleFitment: async () => { reviews += 1; return { verdict: 'PASS', reason: 'Safe', citedRowIds: [] }; }
  }) });

  assert.equal(calls, 1);
  assert.equal(reviews, 0);
  assert.equal(result.output.reviewStatus, 'Completed');
});

test('an AI-approved safe material omission completes without another API call', async () => {
  let calls = 0;
  const firstResponse = {
    generatedTitle: '2014-2017 Mazda 6 Left Tail Light GJR951160A 12345',
    titleReviewStatus: 'Completed',
    materialRestrictions: [{
      detail: 'Quarter panel mounted tail light',
      appliesTo: '2014-2017 Mazda 6',
      sourceRowIds: [],
      evidence: null,
      material: false,
      titleTreatment: 'omitted-safe',
      omissionReason: 'The mounting description is common to the selected application and its omission does not broaden fitment.'
    }]
  };
  const result = await runRuntime({ dependencies: aiLedDependencies(firstResponse, {
    executeAi: async () => { calls += 1; return firstResponse; }
  }) });

  assert.equal(calls, 1);
  assert.equal(result.output.reviewStatus, 'Completed');
});

test('a contradictory detail-level audit cannot override the first AI status', async () => {
  let calls = 0;
  const response = {
    generatedTitle: '2014 Nissan Altima Door Switch 12345',
    titleReviewStatus: 'Completed',
    materialRestrictions: [{
      detail: 'Keyless ignition', appliesTo: '2014 Nissan Altima',
      sourceRowIds: ['title-fitment-001'], evidence: '2014 Nissan Altima keyless ignition',
      material: true, titleTreatment: 'needs-review', omissionReason: ''
    }]
  };
  const result = await runRuntime({
    options: { enableAiFollowupCalls: false, enforceLengthValidation: true },
    dependencies: aiLedDependencies(response, {
      executeAi: async () => { calls += 1; return response; },
      buildPrompt: () => ({ kind: 'prompt', userPayload: { resolvedListing: {
        titleFitmentCandidates: { eligibleCandidates: [{ id: 'title-fitment-001', evidence: '2014 Nissan Altima keyless ignition' }] }
      } } })
    })
  });

  assert.equal(calls, 1);
  assert.equal(result.output.reviewStatus, 'Completed');
  assert.equal(result.ruleDecision.aiRuleDecisions.materialRestrictions[0].titleTreatment, 'needs-review');
  assert.match(JSON.stringify(result.ruleDecision.checks), /material-decision-contradiction/);
});

test('default runtime sends an overlength AI-Completed title to review without a compression call', async () => {
  let calls = 0;
  const longTitle = `${'A'.repeat(82)} 12345`;
  const result = await runRuntime({ dependencies: aiLedDependencies({
    generatedTitle: longTitle, titleReviewStatus: 'Completed'
  }, {
    executeAi: async () => { calls += 1; return { generatedTitle: longTitle, titleReviewStatus: 'Completed' }; }
  }) });

  assert.equal(calls, 1);
  assert.equal(result.attempts.length, 1);
  assert.equal(result.output.reviewStatus, 'Needs Review');
  assert.equal(result.output.title, longTitle);
});

test('runtime assembles AI-selected title segment content in the configured UI order', async () => {
  const aiResult = {
    generatedTitle: 'Left Tail Light 2014 Mazda 6 12345',
    titleReviewStatus: 'Completed',
    titleSegments: [
      { key: 'side', value: 'Left' },
      { key: 'part', value: 'Tail Light' },
      { key: 'model', value: '6' },
      { key: 'make', value: 'Mazda' },
      { key: 'yearOrRange', value: '2014' },
      { key: 'keyFitmentDetail', value: '' },
      { key: 'sku', value: '12345' }
    ],
    materialRestrictions: [],
    restrictedTermDecisions: [],
    ruleSelfAudit: {
      structureFollowed: true, unresolvedSourceConflict: false, unsupportedClaim: false, notes: 'Checked.'
    }
  };
  const result = await runRuntime({
    options: { enableAiFollowupCalls: false },
    dependencies: aiLedDependencies(aiResult, {
      resolveRules: () => ({
        listingContext: { ipnPrefix: '641' },
        restrictedTerms: { rules: [] },
        categoryRules: [],
        titleStructure: { selected: { id: 'custom-structure', segments: [
          { key: 'yearOrRange', label: 'Year / Year Range', kind: 'field' },
          { key: 'make', label: 'Make', kind: 'field' },
          { key: 'model', label: 'Model', kind: 'field' },
          { key: 'part', label: 'Part', kind: 'field' },
          { key: 'keyFitmentDetail', label: 'Key Fitment Detail', kind: 'field', optional: true },
          { key: 'sku', label: 'SKU', kind: 'field' },
          { key: 'side', label: 'Side', kind: 'field' },
        ] } },
        flagReasons: [], systemRules: []
      })
    })
  });

  assert.equal(result.aiResult.generatedTitle, '2014 Mazda 6 Tail Light Left 12345');
  assert.equal(result.output.title, '2014 Mazda 6 Tail Light Left 12345');
  assert.equal(result.output.reviewStatus, 'Completed');
  assert.equal(result.ruleDecision.aiRuleDecisions.titleStructureAssembly.status, 'assembled');
});

test('runtime uses configured literal text and keeps the 257 SKU suffix at the end', async () => {
  const result = await runRuntime({
    options: { enableAiFollowupCalls: false },
    dependencies: aiLedDependencies({
      generatedTitle: '2.5L Engine 2015 Toyota Camry 12345',
      titleReviewStatus: 'Completed',
      titleSegments: [
        { key: 'engineSize', value: '2.5L' },
        { key: 'engineLiteral', value: 'Engine' },
        { key: 'model', value: 'Camry' },
        { key: 'make', value: 'Toyota' },
        { key: 'year', value: '2015' },
        { key: 'sku', value: '12345' }
      ],
      materialRestrictions: [], restrictedTermDecisions: [],
      ruleSelfAudit: {
        structureFollowed: true, unresolvedSourceConflict: false, unsupportedClaim: false, notes: 'Checked.'
      }
    }, {
      resolveRules: () => ({
        listingContext: { ipnPrefix: '257' }, restrictedTerms: { rules: [] }, categoryRules: [],
        titleStructure: { selected: { id: 'custom-engine', segments: [
          { key: 'year', label: 'Year', kind: 'field' },
          { key: 'make', label: 'Make', kind: 'field' },
          { key: 'model', label: 'Model', kind: 'field' },
          { key: 'engineLiteral', label: 'Engine', kind: 'literal' },
          { key: 'engineSize', label: 'Size', kind: 'field' },
          { key: 'sku', label: 'SKU', kind: 'field' }
        ] } },
        flagReasons: [], systemRules: []
      })
    })
  });

  assert.equal(result.output.title, '2015 Toyota Camry Engine 2.5L #12345');
  assert.equal(result.output.reviewStatus, 'Completed');
});

test('runtime assembles configured segments when the independent AI title disagrees', async () => {
  const result = await runRuntime({
    options: { enableAiFollowupCalls: false },
    dependencies: aiLedDependencies({
      generatedTitle: '2014 Mazda 6 Tail Light 12345',
      titleReviewStatus: 'Completed',
      titleSegments: [
        { key: 'yearOrRange', value: '2014' },
        { key: 'make', value: 'Mazda' },
        { key: 'model', value: '6' },
        { key: 'part', value: 'Tail Light' },
        { key: 'side', value: 'Left' },
        { key: 'sku', value: '12345' }
      ],
      materialRestrictions: [], restrictedTermDecisions: [],
      ruleSelfAudit: {
        structureFollowed: true, unresolvedSourceConflict: false, unsupportedClaim: false, notes: 'Checked.'
      }
    }, {
      resolveRules: () => ({
        listingContext: { ipnPrefix: '641' }, restrictedTerms: { rules: [] }, categoryRules: [],
        titleStructure: { selected: { id: 'custom-structure', segments: [
          { key: 'yearOrRange', label: 'Year / Year Range', kind: 'field' },
          { key: 'make', label: 'Make', kind: 'field' },
          { key: 'model', label: 'Model', kind: 'field' },
          { key: 'part', label: 'Part', kind: 'field' },
          { key: 'side', label: 'Side', kind: 'field' },
          { key: 'sku', label: 'SKU', kind: 'field' }
        ] } },
        flagReasons: [], systemRules: []
      })
    })
  });

  assert.equal(result.aiResult.generatedTitle, '2014 Mazda 6 Tail Light Left 12345');
  assert.equal(result.output.title, '2014 Mazda 6 Tail Light Left 12345');
  assert.equal(result.output.reviewStatus, 'Completed');
  assert.equal(result.ruleDecision.aiRuleDecisions.titleStructureAssembly.status, 'assembled');
});

test('assembled titles still enforce the 80-character limit and final SKU placement', async () => {
  const result = await runRuntime({
    options: { enableAiFollowupCalls: false },
    dependencies: aiLedDependencies({
      titleReviewStatus: 'Completed',
      titleSegments: [{ key: 'part', value: 'A'.repeat(76) }],
      materialRestrictions: [], restrictedTermDecisions: [],
      ruleSelfAudit: {
        structureFollowed: true, unresolvedSourceConflict: false, unsupportedClaim: false, notes: 'Checked.'
      }
    }, {
      resolveRules: () => ({
        listingContext: { ipnPrefix: '641' }, restrictedTerms: { rules: [] }, categoryRules: [],
        titleStructure: { selected: { id: 'simple-structure', segments: [
          { key: 'part', label: 'Part', kind: 'field' },
          { key: 'sku', label: 'SKU', kind: 'field' }
        ] } },
        flagReasons: [], systemRules: []
      })
    })
  });

  assert.equal(result.aiResult.generatedTitle.length, 82);
  assert.equal(result.aiResult.generatedTitle.endsWith('12345'), true);
  assert.equal(result.output.title, result.aiResult.generatedTitle);
  assert.equal(result.output.reviewStatus, 'Needs Review');
});

test('default runtime does not retry a first response rejected by rule checks', async () => {
  let calls = 0;
  const firstResponse = {
    generatedTitle: '2010 Ford Fusion Starter Motor 12345',
    titleReviewStatus: 'Completed',
    materialRestrictions: [{ detail: 'VIN J', material: true, titleTreatment: 'needs-review' }]
  };
  const result = await runRuntime({ dependencies: aiLedDependencies(firstResponse, {
    executeAi: async () => { calls += 1; return firstResponse; }
  }) });

  assert.equal(calls, 1);
  assert.equal(result.attempts.length, 1);
  assert.equal(result.aiResult, firstResponse);
});

test('default runtime retries one malformed response without semantic reinterpretation', async () => {
  let calls = 0;
  const result = await runRuntime({ dependencies: aiLedDependencies({}, {
    executeAi: async () => { calls += 1; return {}; }
  }) });

  assert.equal(calls, 2);
  assert.equal(result.status, 'AI_RESPONSE_PARSE_FAILURE');
});

test('runtime retries one transient timeout without changing the prompt policy', async () => {
  let calls = 0;
  const result = await runRuntime({ dependencies: aiLedDependencies({}, {
    executeAi: async () => {
      calls += 1;
      if (calls === 1) throw new Error('OpenAI request timed out after 90000ms');
      return { generatedTitle: '2010 Ford Fusion Starter Motor 12345', finalDisposition: 'COMPLETED' };
    }
  }) });

  assert.equal(calls, 2);
  assert.equal(result.output.reviewStatus, 'Completed');
});

test('an unresolved vehicle decision cannot silently complete', async () => {
  const result = await runTitleOptimizationRuntime({ dependencies: aiLedDependencies({
    generatedTitle: '2010-2012 Ford Fusion Starter Motor 12345', generatedDescription: 'Description',
    titleReviewStatus: 'Completed', vehicleDecision: { resolved: false }
  }) });
  assert.equal(result.output.reviewStatus, 'Needs Review');
  assert.equal(result.output.title, '2010-2012 Ford Fusion Starter Motor 12345');
});

test('AI-led runtime log exposes the generator vehicle decision', async () => {
  let log = '';
  await runTitleOptimizationRuntime({ dependencies: aiLedDependencies({
    generatedTitle: '2010-2012 Ford Fusion Starter Motor 12345', titleReviewStatus: 'Completed',
    vehicleDecision: { resolved: true, make: 'Ford', model: 'Fusion', yearRange: '2010-2012',
      source: 'currentEbay' }
  }, { logger: { info: message => { log = message; } } }) });
  assert.match(log, /vehicleDecision=.*"make":"Ford"/);
  assert.match(log, /fitmentReview=null/);
});

test('a compliant unchanged AI title is retained with a clear review note', async () => {
  const currentTitle = '2010 Ford Fusion Starter Motor 12345';
  let calls = 0;
  const result = await runTitleOptimizationRuntime({
    options: { enableIndependentAiReview: false },
    dependencies: aiLedDependencies({}, {
      resolveSource: () => ({ normalized: { recordId: 'rec-ai' }, resolved: { fields: {
        sku: { resolvedValue: '12345' }, title: { resolvedValue: currentTitle }
      }, conflicts: [], missing: [] } }),
      buildPrompt: () => ({ kind: 'prompt', userPayload: {
        existingTitle: { currentTitle }, resolvedListing: { titleFitmentCandidates: { eligibleCandidates: [] } }
      } }),
      executeAi: async () => {
        calls += 1;
        return { generatedTitle: currentTitle, titleReviewStatus: 'Completed',
          titleReviewNotes: 'The current title already uses the verified vehicle, part, and SKU in the selected structure.',
          generatedDescription: 'Accurate product description.' };
      }
    })
  });

  assert.equal(calls, 1);
  assert.equal(result.output.title, currentTitle);
  assert.equal(result.output.reviewStatus, 'Completed');
  assert.equal(result.output.reviewReason, 'Existing title retained - already compliant');
  assert.equal(result.output.reviewNotes, 'The current title already uses the verified vehicle, part, and SKU in the selected structure.');
  assert.ok(result.output.reviewNotes.length <= 240);
});

test('completed review notes describe a runtime rewrite instead of a stale AI retain decision', async () => {
  const result = await runTitleOptimizationRuntime({ dependencies: aiLedDependencies({
    generatedTitle: '2008-2011 Ford Taurus Engine 3.5L 12345',
    titleReviewStatus: 'Completed',
    finalDisposition: 'COMPLETED',
    titleReviewNotes: 'Existing title retained because it was already compliant.',
    titleStructureAssembly: { status: 'assembled', convertedFromRetain: true, qualifierRepairs: [
      { qualifierId: 'displacement', key: 'engineSize', value: '3.5L' }
    ] }
  }) });

  assert.equal(result.output.reviewStatus, 'Completed');
  assert.doesNotMatch(result.output.reviewNotes, /retained/i);
  assert.match(result.output.reviewNotes, /updated/i);
});

test('runtime removes unsupported condition claims from generated descriptions', async () => {
  const result = await runTitleOptimizationRuntime({ dependencies: aiLedDependencies({
    generatedTitle: '2014 Ford Engine 12345',
    generatedDescription: 'Used OEM engine for a 2014 Ford.',
    shortDescription: 'Used Ford engine.',
    titleReviewStatus: 'Completed'
  }, {
    buildPrompt: () => ({ kind: 'prompt', userPayload: {
      resolvedListing: { categoryPriorityEvidenceSources: [
        { id: 'evidence-001', source: 'Item Specifics:Genuine OEM', evidence: 'Yes' }
      ], titleFitmentCandidates: { eligibleCandidates: [] } }
    } })
  }) });

  assert.equal(result.output.description, 'OEM engine for a 2014 Ford.');
  assert.equal(result.output.shortDescription, 'Ford engine.');
});

test('runtime preserves a description condition claim supported by supplied evidence', async () => {
  const result = await runTitleOptimizationRuntime({ dependencies: aiLedDependencies({
    generatedTitle: '2014 Ford Engine 12345',
    generatedDescription: 'Used OEM engine for a 2014 Ford.',
    shortDescription: 'Used Ford engine.',
    titleReviewStatus: 'Completed'
  }, {
    buildPrompt: () => ({ kind: 'prompt', userPayload: {
      resolvedListing: { categoryPriorityEvidenceSources: [
        { id: 'evidence-001', source: 'Condition', evidence: 'Used' }
      ], titleFitmentCandidates: { eligibleCandidates: [] } }
    } })
  }) });

  assert.match(result.output.description, /^Used OEM engine/);
  assert.match(result.output.shortDescription, /^Used Ford engine/);
});

test('runtime removes an unsupported configured evidence-check descriptor from descriptions', async () => {
  const result = await runTitleOptimizationRuntime({ dependencies: aiLedDependencies({
    generatedTitle: '2014 Ford Engine 12345',
    generatedDescription: 'Tested Ford engine for a 2014 vehicle.',
    shortDescription: 'Tested Ford engine.',
    titleReviewStatus: 'Completed'
  }, {
    resolveRules: () => ({
      listingContext: { ipnPrefix: '300' },
      restrictedTerms: { rules: [
        { id: 'tested', term: 'Tested', ruleType: 'requires-authorization', scope: 'engine' }
      ] },
      categoryRules: [], flagReasons: [], systemRules: []
    }),
    buildPrompt: () => ({ kind: 'prompt', userPayload: { resolvedListing: {
      categoryPriorityEvidenceSources: [], titleFitmentCandidates: { eligibleCandidates: [] }
    } } })
  }) });

  assert.equal(result.output.description, 'Ford engine for a 2014 vehicle.');
  assert.equal(result.output.shortDescription, 'Ford engine.');
  assert.equal(result.output.reviewStatus, 'Completed');
});

test('runtime preserves a configured evidence-check descriptor supported by supplied evidence', async () => {
  const result = await runTitleOptimizationRuntime({ dependencies: aiLedDependencies({
    generatedTitle: '2014 Ford Engine 12345',
    generatedDescription: 'Tested Ford engine.', shortDescription: 'Tested engine.',
    titleReviewStatus: 'Completed'
  }, {
    resolveRules: () => ({
      listingContext: { ipnPrefix: '300' },
      restrictedTerms: { rules: [
        { id: 'tested', term: 'Tested', ruleType: 'requires-authorization', scope: 'engine' }
      ] },
      categoryRules: [], flagReasons: [], systemRules: []
    }),
    buildPrompt: () => ({ kind: 'prompt', userPayload: { resolvedListing: {
      categoryPriorityEvidenceSources: [
        { id: 'evidence-tested', source: 'Existing Title', evidence: '2014 Ford Engine Tested' }
      ], titleFitmentCandidates: { eligibleCandidates: [] }
    } } })
  }) });

  assert.equal(result.output.description, 'Tested Ford engine.');
  assert.equal(result.output.shortDescription, 'Tested engine.');
});

test('runtime removes configured never-introduce terms from descriptions', async () => {
  const result = await runTitleOptimizationRuntime({ dependencies: aiLedDependencies({
    generatedTitle: '2014 Ford Engine 12345',
    generatedDescription: 'OEM long block assembly for a 2014 Ford.',
    shortDescription: 'Ford Long Block engine.',
    titleReviewStatus: 'Completed'
  }, {
    resolveRules: () => ({
      listingContext: { ipnPrefix: '300' },
      restrictedTerms: { rules: [
        { id: 'long-block', term: 'Long Block', ruleType: 'never-introduce', scope: 'engine' }
      ] },
      categoryRules: [], flagReasons: [], systemRules: []
    }),
    buildPrompt: () => ({ kind: 'prompt', userPayload: {
      resolvedListing: {
        categoryPriorityEvidenceSources: [],
        titleFitmentCandidates: { eligibleCandidates: [] }
      }
    } })
  }) });

  assert.equal(result.output.description, 'OEM assembly for a 2014 Ford.');
  assert.equal(result.output.shortDescription, 'Ford engine.');
});

test('an unchanged title with unresolved AI concerns remains Needs Review', async () => {
  const currentTitle = '2010 Ford Fusion Starter Motor 12345';
  const result = await runTitleOptimizationRuntime({
    options: { enableIndependentAiReview: false },
    dependencies: aiLedDependencies({
      generatedTitle: currentTitle, titleReviewStatus: 'Needs Review',
      titleReviewReason: 'Conflicting source data',
      titleReviewNotes: 'Part Fitment conflicts with the advertised application.'
    }, {
      buildPrompt: () => ({ kind: 'prompt', userPayload: {
        existingTitle: { currentTitle }, resolvedListing: { titleFitmentCandidates: { eligibleCandidates: [] } }
      } })
    })
  });

  assert.equal(result.output.reviewStatus, 'Needs Review');
  assert.equal(result.output.reviewReason, 'Conflicting source data');
});

test.skip('legacy semantic retry: unsupported 80-character review correction', async () => {
  const currentTitle = '2015 Dodge Truck Caravan ECM PCM Engine Control Module 3.6L 5150876AD 12345';
  const firstTitle = '2015 Dodge Truck Caravan Engine 3.6L Driver Left LH Front 12345';
  const correctedTitle = '2015 Dodge Truck Caravan ECM 3.6L Behind LH Front Bumper Cover 12345';
  let calls = 0;
  const result = await runTitleOptimizationRuntime({
    options: { enableIndependentAiReview: false },
    dependencies: aiLedDependencies({}, {
      resolveSource: () => ({ normalized: { recordId: 'rec-ai' }, resolved: { fields: {
        sku: { resolvedValue: '12345' }, title: { resolvedValue: currentTitle }
      }, conflicts: [], missing: [] } }),
      buildPrompt: () => ({ kind: 'prompt', userPayload: {
        existingTitle: { currentTitle }, resolvedListing: { titleFitmentCandidates: { eligibleCandidates: [] } }
      } }),
      executeAi: async ({ promptArtifact }) => {
        calls += 1;
        if (calls === 2) {
          assert.match(promptArtifact.userPayload.correction.instruction, /product identity/i);
          assert.equal(promptArtifact.userPayload.correction.previousTitle, firstTitle);
          assert.equal(promptArtifact.userPayload.correction.previousTitleCharacters, firstTitle.length);
        }
        return calls === 1
          ? { generatedTitle: firstTitle, titleReviewStatus: 'Needs Review',
            titleReviewReason: 'Cannot preserve verified material restriction within 80 characters',
            generatedDescription: 'ECM description.' }
          : { generatedTitle: correctedTitle, titleReviewStatus: 'Completed',
            generatedDescription: 'ECM description.', shortDescription: 'ECM.' };
      }
    })
  });

  assert.equal(calls, 2);
  assert.equal(result.output.reviewStatus, 'Completed');
  assert.equal(result.output.title, correctedTitle);
  assert.equal(result.output.reviewReason, 'completed');
});

test.skip('legacy semantic retry: length review qualifier correction', async () => {
  const firstTitle = '2013-2015 Nissan Sentra Front Chrome Door Handle Driver Left 12345';
  const correctedTitle = '2013-2015 Nissan Sentra Front Chrome Door Handle Keyless Ignition LH 12345';
  let calls = 0;
  const result = await runTitleOptimizationRuntime({
    options: { enableIndependentAiReview: false },
    dependencies: aiLedDependencies({}, {
      executeAi: async () => {
        calls += 1;
        return calls === 1
          ? { generatedTitle: firstTitle, titleReviewStatus: 'Needs Review',
            titleReviewReason: 'Cannot preserve verified fitment within 80 characters' }
          : { generatedTitle: correctedTitle, titleReviewStatus: 'Completed',
            generatedDescription: 'Door handle description.', shortDescription: 'Door handle.' };
      }
    })
  });

  assert.equal(calls, 2);
  assert.ok(correctedTitle.length <= 80);
  assert.equal(result.output.reviewStatus, 'Completed');
  assert.equal(result.output.title, correctedTitle);
});

test.skip('legacy semantic retry: repeated unsupported length claim', async () => {
  let calls = 0;
  const result = await runTitleOptimizationRuntime({
    options: { enableIndependentAiReview: false },
    dependencies: aiLedDependencies({}, {
      executeAi: async () => {
        calls += 1;
        return { generatedTitle: '2013-2015 Nissan Sentra Front Chrome Door Handle Left 12345',
          titleReviewStatus: 'Needs Review',
          titleReviewReason: 'Cannot preserve verified fitment within 80 characters' };
      }
    })
  });

  assert.equal(calls, 2);
  assert.equal(result.output.reviewStatus, 'Needs Review');
  assert.equal(result.output.reviewReason, 'Unresolved material title detail');
  assert.match(result.output.reviewNotes, /no over-limit title was demonstrated/i);
});

test.skip('legacy semantic retry: compliant title reconsideration', async () => {
  const currentTitle = '2010 Ford Fusion Starter Motor 12345';
  let calls = 0;
  const result = await runTitleOptimizationRuntime({
    options: { enableIndependentAiReview: false },
    dependencies: aiLedDependencies({}, {
      buildPrompt: () => ({ kind: 'prompt', userPayload: {
        existingTitle: { currentTitle }, resolvedListing: { titleFitmentCandidates: { eligibleCandidates: [] } }
      } }),
      executeAi: async () => {
        calls += 1;
        return { generatedTitle: currentTitle,
          titleReviewStatus: calls === 1 ? 'Needs Review' : 'Completed',
          titleReviewReason: calls === 1 ? 'Cannot preserve fitment within 80 characters' : 'Existing title retained - already compliant',
          titleReviewNotes: calls === 1 ? 'Length concern.' : 'The existing title follows the selected structure and evidence.',
          generatedDescription: 'Accurate description.', shortDescription: 'Accurate summary.' };
      }
    })
  });

  assert.equal(calls, 2);
  assert.equal(result.output.title, currentTitle);
  assert.equal(result.output.reviewStatus, 'Completed');
  assert.equal(result.output.reviewReason, 'Existing title retained - already compliant');
});

test.skip('legacy semantic retry: missing-year reconsideration', async () => {
  let calls = 0;
  const result = await runTitleOptimizationRuntime({
    options: { enableIndependentAiReview: false },
    dependencies: aiLedDependencies({}, {
      buildPrompt: () => ({ kind: 'prompt', userPayload: { resolvedListing: { titleEvidence: {
        partFitment: { value: '2010 Ford Fusion' }, currentTitleYearFallback: { value: null }
      } } } }),
      executeAi: async ({ promptArtifact }) => {
        calls += 1;
        if (calls === 2) assert.match(promptArtifact.userPayload.correction.instruction, /verify.*year.*evidence/i);
        return { generatedTitle: '2010 Ford Fusion Starter Motor 12345',
          titleReviewStatus: calls === 1 ? 'Needs Review' : 'Completed',
          titleReviewReason: calls === 1 ? 'Missing verified year' : 'completed',
          generatedDescription: 'Starter description.', shortDescription: 'Starter.' };
      }
    })
  });
  assert.equal(calls, 2);
  assert.equal(result.output.reviewStatus, 'Completed');
});

test('a year in the draft alone cannot trigger missing-year recovery without source evidence', async () => {
  let calls = 0;
  const result = await runTitleOptimizationRuntime({
    options: { enableIndependentAiReview: false },
    dependencies: aiLedDependencies({}, {
      executeAi: async () => {
        calls += 1;
        return { generatedTitle: '2010 Ford Fusion Starter Motor 12345',
          titleReviewStatus: 'Needs Review', titleReviewReason: 'Missing verified year' };
      }
    })
  });
  assert.equal(calls, 1);
  assert.equal(result.output.reviewStatus, 'Needs Review');
});

test('rule-contract failures are not mislabeled as mechanical validation failures', () => {
  const decision = decideAiTitle({
    aiResult: { generatedTitle: '2010 Ford Fusion Starter Motor 12345', titleReviewStatus: 'Completed' },
    validationResult: { validatedTitle: '2010 Ford Fusion Starter Motor 12345', violations: [
      { checkId: 'material-restriction-unresolved', message: 'Material restriction Keyless Ignition still requires review.' }
    ] }
  });
  assert.equal(decision.reviewReason, 'Title rule validation failed');
  assert.match(decision.reviewNotes, /Keyless Ignition/);
});

test('an AI Needs Review keeps its specific reason when rule checks also fail', () => {
  const decision = decideAiTitle({
    aiResult: { finalDisposition: 'NEEDS_REVIEW', titleReviewReason: 'Conflicting source data',
      titleReviewNotes: 'The advertised model conflicts with structured vehicle evidence.' },
    validationResult: { validatedTitle: '2010 Ford Engine 12345', violations: [
      { checkId: 'vehicle-evidence', message: 'The selected application is unsupported.' }
    ] }
  });

  assert.equal(decision.reviewReason, 'Conflicting source data');
  assert.match(decision.reviewNotes, /advertised model conflicts/i);
});

test('AI decision consumes finalDisposition without requiring legacy titleReviewStatus', () => {
  const decision = decideAiTitle({
    aiResult: { finalDisposition: 'COMPLETED', blockingIssues: [] },
    validationResult: { validatedTitle: '2010 Ford Fusion Starter Motor 12345', violations: [] }
  });

  assert.equal(decision.decision, 'ACCEPT_CANDIDATE');
  assert.equal(decision.reviewRequired, false);
});

test('a truly missing verified SKU keeps a mechanical review reason', () => {
  const decision = decideAiTitle({
    aiResult: { generatedTitle: '2010 Ford Fusion Starter Motor', titleReviewStatus: 'Completed' },
    validationResult: { validatedTitle: '2010 Ford Fusion Starter Motor', violations: [
      { checkId: 'sku-missing-source', message: 'A verified SKU is unavailable.' }
    ] }
  });
  assert.equal(decision.reviewReason, 'Title mechanical validation failed');
});

test('AI Needs Review is preserved without calling the independent reviewer', async () => {
  let reviews = 0;
  const result = await runTitleOptimizationRuntime({ dependencies: aiLedDependencies({
    generatedTitle: '2010-2012 Ford Fusion Starter Motor 12345', generatedDescription: 'Description',
    titleReviewStatus: 'Needs Review', titleReviewReason: 'Conflicting source data',
    titleReviewNotes: 'The supplied applications disagree.'
  }, { reviewTitleFitment: async () => { reviews += 1; return { verdict: 'PASS', reason: 'Safe', citedRowIds: [] }; } }) });
  assert.equal(reviews, 0);
  assert.equal(result.output.title, '2010-2012 Ford Fusion Starter Motor 12345');
  assert.equal(result.output.reviewStatus, 'Needs Review');
  assert.match(result.output.reviewNotes, /applications disagree/);
});

test('AI Needs Review for a side conflict keeps its candidate available as a draft', async () => {
  let calls = 0;
  const proposedTitle = '2008 Infiniti G35 Seat Belt Buckle Driver Left 12345';
  const result = await runTitleOptimizationRuntime({
    options: { enableIndependentAiReview: false },
    dependencies: aiLedDependencies({}, {
      buildPrompt: () => ({ kind: 'prompt', userPayload: {
        existingTitle: { currentTitle: '2008 Infiniti G35 Seat Belt Buckle Passenger Right 12345' },
        resolvedListing: { titleFitmentCandidates: { eligibleCandidates: [] } }
      } }),
      executeAi: async () => {
        calls += 1;
        return {
          generatedTitle: proposedTitle,
          titleReviewStatus: 'Needs Review',
          titleReviewReason: 'Conflicting source data',
          titleReviewNotes: 'Existing title indicates passenger right, while current fitment evidence indicates driver left. Confirm the correct side before publishing.',
          materialRestrictions: [], restrictedTermDecisions: [], titleSegments: [],
          ruleSelfAudit: { structureFollowed: true, unresolvedSourceConflict: false, unsupportedClaim: false }
        };
      }
    })
  });

  assert.equal(calls, 1);
  assert.equal(result.output.reviewStatus, 'Needs Review');
  assert.equal(result.output.title, proposedTitle);
  assert.equal(result.output.proposedTitle, proposedTitle);
  assert.match(result.output.reviewNotes, /passenger right|driver left/i);
  assert.ok(result.output.reviewNotes.length <= 240);
});

test('AI Completed is not downgraded by a material wording match', async () => {
  const proposedTitle = '2014 Power Side View Mirror 12345';
  const result = await runTitleOptimizationRuntime({
    options: { enableIndependentAiReview: false },
    dependencies: aiLedDependencies({}, {
      buildPrompt: () => ({ kind: 'prompt', userPayload: { resolvedListing: {
        titleFitmentCandidates: { eligibleCandidates: [{ id: 'title-fitment-001' }] }
      } } }),
      executeAi: async () => ({
        generatedTitle: proposedTitle, titleReviewStatus: 'Completed',
        materialRestrictions: [{ detail: 'Without heated glass', sourceRowIds: ['title-fitment-001'],
          material: true, titleTreatment: 'included' }],
        restrictedTermDecisions: [], titleSegments: [],
        ruleSelfAudit: { structureFollowed: true, unresolvedSourceConflict: false, unsupportedClaim: false }
      })
    })
  });

  assert.equal(result.output.reviewStatus, 'Completed');
  assert.equal(result.output.title, proposedTitle);
  assert.equal(result.output.proposedTitle, proposedTitle);
  assert.equal(result.attempts.length, 1);
});

test('a secondary self-audit flag does not override the final AI disposition', async () => {
  let calls = 0;
  const result = await runTitleOptimizationRuntime({
    options: { enableIndependentAiReview: false },
    dependencies: aiLedDependencies({}, {
      resolveRules: () => ({
        listingContext: { ipnPrefix: '641' },
        restrictedTerms: { rules: [{ id: 'oem', term: 'OEM Part', ruleType: 'remove-noise' }] },
        categoryRules: [], flagReasons: [], systemRules: []
      }),
      buildPrompt: () => ({ kind: 'prompt', userPayload: { resolvedListing: {
        categoryPriorityEvidenceSources: [],
        titleFitmentCandidates: { eligibleCandidates: [{ id: 'title-fitment-001' }] }
      } } }),
      executeAi: async () => {
        calls += 1;
        return {
          generatedTitle: '2010 Ford Fusion Starter Motor 12345', titleReviewStatus: 'Completed',
          materialRestrictions: [{ detail: 'Starter Motor', sourceRowIds: ['evidence-999'],
            material: true, titleTreatment: 'included' }],
          restrictedTermDecisions: [], titleSegments: [],
          ruleSelfAudit: { structureFollowed: false, unresolvedSourceConflict: false, unsupportedClaim: false }
        };
      }
    })
  });

  assert.equal(calls, 1);
  assert.equal(result.output.reviewStatus, 'Completed');
  assert.equal(result.output.proposedTitle, '2010 Ford Fusion Starter Motor 12345');
  assert.equal(result.ruleDecision.checks.some(item => item.status === 'BLOCK'), false);
});

test.skip('legacy independent reviewer: generator correction and final pass', async () => {
  let generations = 0;
  let reviews = 0;
  const result = await runTitleOptimizationRuntime({ dependencies: aiLedDependencies({}, {
    executeAi: async ({ promptArtifact }) => {
      generations += 1;
      if (generations === 2) assert.match(promptArtifact.userPayload.correction.instruction, /Reconsider your original Needs Review/i);
      return { generatedTitle: '2010-2012 Ford Fusion Starter Motor 12345',
        titleReviewStatus: generations === 1 ? 'Needs Review' : 'Completed',
        titleReviewReason: generations === 1 ? 'Possible year mismatch' : 'completed' };
    },
    reviewTitleFitment: async () => { reviews += 1; return { verdict: 'PASS',
      reason: 'Vehicle and title are supported.', citedRowIds: [] }; }
  }) });
  assert.equal(generations, 2);
  assert.equal(reviews, 2);
  assert.equal(result.output.reviewStatus, 'Completed');
});

test.skip('legacy independent reviewer: pass cannot overturn review', async () => {
  let reviews = 0;
  const result = await runTitleOptimizationRuntime({ dependencies: aiLedDependencies({}, {
    executeAi: async () => ({ generatedTitle: '2010-2012 Ford Fusion Starter Motor 12345',
      titleReviewStatus: 'Needs Review', titleReviewReason: 'Possible year mismatch' }),
    reviewTitleFitment: async () => { reviews += 1; return { verdict: 'PASS',
      reason: 'Fitment is supported.', citedRowIds: [] }; }
  }) });
  assert.equal(reviews, 1);
  assert.equal(result.output.reviewStatus, 'Needs Review');
  assert.equal(result.output.title, '2010-2012 Ford Fusion Starter Motor 12345');
});

test('mechanical SKU check normalizes the verified SKU exactly once at the end', async () => {
  const result = await runTitleOptimizationRuntime({ dependencies: aiLedDependencies({
    generatedTitle: '12345 2010-2012 Ford Fusion Starter Motor 12345',
    titleReviewStatus: 'Completed'
  }) });
  assert.equal(result.output.title, '2010-2012 Ford Fusion Starter Motor 12345');
});

test('overlength AI title is written as a Needs Review draft, not Completed', async () => {
  const longTitle = `${'Long descriptive automotive part name '.repeat(4)}12345`;
  const result = await runTitleOptimizationRuntime({ dependencies: aiLedDependencies({
    generatedTitle: longTitle, titleReviewStatus: 'Completed'
  }) });
  assert.equal(result.output.title, longTitle);
  assert.equal(result.output.reviewStatus, 'Needs Review');
});

test('missing verified SKU keeps the proposed Item Title as a Needs Review draft', async () => {
  const proposedTitle = '2010 Ford Fusion Starter Motor';
  const result = await runTitleOptimizationRuntime({
    options: { enableIndependentAiReview: false },
    dependencies: aiLedDependencies({ generatedTitle: proposedTitle, titleReviewStatus: 'Completed' }, {
      resolveSource: () => ({ normalized: { recordId: 'rec-ai' }, resolved: { fields: {
        title: { resolvedValue: 'Existing title' }
      }, conflicts: [], missing: ['sku'] } })
    })
  });

  assert.equal(result.output.reviewStatus, 'Needs Review');
  assert.equal(result.output.title, proposedTitle);
  assert.match(result.output.reviewNotes, /SKU/i);
});

test.skip('legacy semantic retry: mechanical correction', async () => {
  let calls = 0;
  const result = await runTitleOptimizationRuntime({ dependencies: aiLedDependencies({}, {
    executeAi: async ({ promptArtifact }) => {
      calls += 1;
      if (calls === 2) {
        assert.match(promptArtifact.userPayload.correction.instruction, /80 characters/);
        assert.doesNotMatch(promptArtifact.userPayload.correction.instruction, /invented citation/i);
        return { generatedTitle: '2010 Ford Fusion Starter 12345', titleReviewStatus: 'Completed' };
      }
      return { generatedTitle: `${'Long descriptive automotive part name '.repeat(4)}12345`,
        titleReviewStatus: 'Completed' };
    }
  }) });
  assert.equal(calls, 2);
  assert.equal(result.output.reviewStatus, 'Completed');
});

test.skip('legacy independent reviewer: veto completed title', async () => {
  const result = await runTitleOptimizationRuntime({ dependencies: aiLedDependencies({
    generatedTitle: '2010-2012 Ford Fusion Starter Motor 12345', titleReviewStatus: 'Completed'
  }, { reviewTitleFitment: async () => ({ verdict: 'REVIEW',
    reason: 'The selected years omit a required VIN restriction.', citedRowIds: [] }) }) });
  assert.equal(result.output.title, '2010-2012 Ford Fusion Starter Motor 12345');
  assert.equal(result.output.reviewStatus, 'Needs Review');
  assert.match(result.output.reviewNotes, /VIN restriction/);
});

test('disabled independent AI review uses the generator decision without calling the reviewer', async () => {
  let reviews = 0;
  const result = await runTitleOptimizationRuntime({
    options: { enableIndependentAiReview: false },
    dependencies: aiLedDependencies({
      generatedTitle: '2010-2012 Ford Fusion Starter Motor 12345',
      titleReviewStatus: 'Completed'
    }, {
      reviewTitleFitment: async () => {
        reviews += 1;
        return { verdict: 'REVIEW', reason: 'Reviewer veto.', citedRowIds: [] };
      }
    })
  });
  assert.equal(reviews, 0);
  assert.equal(result.output.title, '2010-2012 Ford Fusion Starter Motor 12345');
  assert.equal(result.output.reviewStatus, 'Completed');
});

test('disabled independent AI review preserves the generator Needs Review decision', async () => {
  let reviews = 0;
  const result = await runTitleOptimizationRuntime({
    options: { enableIndependentAiReview: false },
    dependencies: aiLedDependencies({
      generatedTitle: '2010-2012 Ford Fusion Starter Motor 12345',
      titleReviewStatus: 'Needs Review',
      titleReviewReason: 'Conflicting source data',
      titleReviewNotes: 'The supplied evidence remains materially ambiguous.'
    }, {
      reviewTitleFitment: async () => {
        reviews += 1;
        return { verdict: 'PASS', reason: 'Reviewer pass.', citedRowIds: [] };
      }
    })
  });
  assert.equal(reviews, 0);
  assert.equal(result.output.title, '2010-2012 Ford Fusion Starter Motor 12345');
  assert.equal(result.output.reviewStatus, 'Needs Review');
  assert.match(result.output.reviewNotes, /materially ambiguous/);
});

test('AI Evidence Check blocks a restricted claim without AI-supported cited evidence but keeps a draft', async () => {
  const result = await runTitleOptimizationRuntime({
    options: { enableIndependentAiReview: false },
    dependencies: aiLedDependencies({
      generatedTitle: '2014 Honda Accord Complete Assembly 12345',
      titleReviewStatus: 'Completed',
      restrictedTermDecisions: [{
        term: 'Complete Assembly', used: true, evidenceVerified: false, source: null, evidence: null
      }],
      materialRestrictions: [],
      titleSegments: [{ key: 'part', value: '2014 Honda Accord Complete Assembly' }, { key: 'sku', value: '12345' }],
      ruleSelfAudit: {
        structureFollowed: true, unresolvedSourceConflict: false, unsupportedClaim: false, notes: 'Checked.'
      }
    }, {
      resolveRules: () => ({
        listingContext: { ipnPrefix: '300' },
        restrictedTerms: {
          rules: [{ id: 'restricted-complete', term: 'Complete Assembly', ruleType: 'requires-authorization' }],
          groups: { 'requires-authorization': [{ id: 'restricted-complete', term: 'Complete Assembly', ruleType: 'requires-authorization' }] }
        },
        flagReasons: [],
        systemRules: []
      }),
      buildPrompt: () => ({ kind: 'prompt', userPayload: { resolvedListing: {
        titleFitmentCandidates: { eligibleCandidates: [] },
        categoryPriorityEvidenceSources: [{
          id: 'evidence-001', source: 'Item Specifics',
          evidence: 'Complete Assembly'
        }]
      } } })
    })
  });

  assert.equal(result.output.title, '2014 Honda Accord Complete Assembly 12345');
  assert.equal(result.output.proposedTitle, '2014 Honda Accord Complete Assembly 12345');
  assert.equal(result.output.reviewStatus, 'Needs Review');
  assert.match(result.output.reviewNotes, /Complete Assembly.*supporting listing evidence/i);
});

test('AI Evidence Check accepts a supported term with a valid ordinary listing source citation', async () => {
  const result = await runTitleOptimizationRuntime({
    options: { enableIndependentAiReview: false },
    dependencies: aiLedDependencies({
      generatedTitle: '2014 Honda Accord Complete Assembly 12345',
      titleReviewStatus: 'Completed',
      restrictedTermDecisions: [{
        term: 'Complete Assembly', used: true, evidenceVerified: true,
        source: 'evidence-001', evidence: 'Complete Assembly'
      }],
      materialRestrictions: [],
      titleSegments: [{ key: 'part', value: '2014 Honda Accord Complete Assembly' }, { key: 'sku', value: '12345' }],
      ruleSelfAudit: {
        structureFollowed: true, unresolvedSourceConflict: false, unsupportedClaim: false, notes: 'Checked.'
      }
    }, {
      resolveRules: () => ({
        listingContext: { ipnPrefix: '300' },
        restrictedTerms: {
          rules: [{ id: 'restricted-complete', term: 'Complete Assembly', ruleType: 'requires-authorization' }],
          groups: { 'requires-authorization': [{ id: 'restricted-complete', term: 'Complete Assembly', ruleType: 'requires-authorization' }] }
        },
        flagReasons: [],
        systemRules: []
      }),
      buildPrompt: () => ({ kind: 'prompt', userPayload: { resolvedListing: {
        titleFitmentCandidates: { eligibleCandidates: [] },
        categoryPriorityEvidenceSources: [{
          id: 'evidence-001', source: 'Item Specifics:Condition',
          evidence: 'Complete Assembly'
        }]
      } } })
    })
  });

  assert.equal(result.output.reviewStatus, 'Completed');
  assert.equal(result.output.title, '2014 Honda Accord Complete Assembly 12345');
});

test('manual title override still bypasses generation and writes no replacement', async () => {
  let calls = 0;
  const result = await runTitleOptimizationRuntime({ dependencies: aiLedDependencies({}, {
    buildPrompt: () => ({ kind: 'title-generation-bypass', userPayload: {} }),
    executeAi: async () => { calls += 1; return {}; }
  }) });
  assert.equal(calls, 0);
  assert.equal(result.output.title, '');
  assert.equal(result.output.reviewStatus, 'Skipped - Manual Override');
});

test('Prefix 257 keeps the verified SKU once with a hash suffix', async () => {
  const result = await runTitleOptimizationRuntime({ dependencies: aiLedDependencies({
    generatedTitle: '2010 Ford Cluster 12345', titleReviewStatus: 'Completed'
  }, { resolveRules: () => ({ listingContext: { ipnPrefix: '257' }, flagReasons: [], systemRules: [] }) }) });
  assert.equal(result.output.title, '2010 Ford Cluster #12345');
});

function dependencies(overrides = {}) {
  const calls = [];
  return {
    loadSnapshot: async () => {
      calls.push('snapshot');
      return { runtimeReady: true, metadata: { configurationVersion: 'v5' } };
    },
    resolveSource: () => {
      calls.push('source');
      return { normalized: { recordId: 'rec-1' }, resolved: { fields: {}, conflicts: [], missing: [] } };
    },
    resolveRules: () => {
      calls.push('rules');
      return { runtimeReady: true, flagReasons: [], systemRules: [] };
    },
    buildPrompt: () => {
      calls.push('prompt');
      return { kind: 'prompt', metadata: { selectedStructureId: 'general' } };
    },
    executeAi: async () => {
      calls.push('ai');
      return {
        generatedTitle: '2010-2012 Subaru Outback Legacy Column Switch 00123',
        generatedDescription: 'Runtime description',
        shortDescription: 'Runtime short description',
        titleReviewStatus: 'Completed',
        titleReviewReason: 'completed',
        titleReviewNotes: 'Runtime accepted'
      };
    },
    reviewTitleFitment: async () => ({ verdict: 'PASS', reason: 'Final title preserves the cited application.', citedRowIds: [] }),
    validate: () => {
      calls.push('validate');
      return {
        outcome: 'PASS',
        validatedTitle: '2010-2012 Subaru Outback Legacy Column Switch 00123',
        corrections: [],
        violations: [],
        warnings: []
      };
    },
    decide: () => {
      calls.push('decide');
      return {
        decision: 'ACCEPT_CANDIDATE',
        finalTitle: '2010-2012 Subaru Outback Legacy Column Switch 00123',
        reviewRequired: false,
        reviewReason: null,
        reviewNotes: ''
      };
    },
    logger: { info: () => calls.push('log') },
    calls,
    ...overrides
  };
}

test.skip('legacy semantic retry: rejected proposal correction', async () => {
  let aiCalls = 0;
  let validations = 0;
  const deps = dependencies({
    executeAi: async ({ promptArtifact }) => {
      aiCalls += 1;
      if (aiCalls === 2) assert.match(JSON.stringify(promptArtifact.userPayload.correction), /Missing Sedan/);
      return { generatedTitle: aiCalls === 1 ? 'Initial title' : 'Corrected Sedan title', titleReviewStatus: 'Completed' };
    },
    validate: ({ candidateTitle }) => { validations += 1; return { validatedTitle: candidateTitle, violations: [], warnings: [] }; },
    decide: ({ validationResult }) => ({
      decision: aiCalls === 1 ? 'RETAIN_EXISTING' : 'ACCEPT_CANDIDATE',
      finalTitle: aiCalls === 1 ? 'Existing title' : validationResult.validatedTitle,
      reviewRequired: aiCalls === 1,
      degradationChecks: aiCalls === 1 ? [{ status: 'FAIL', checkId: 'detail', message: 'Missing Sedan' }] : []
    })
  });
  const result = await runTitleOptimizationRuntime({ dependencies: deps });
  assert.equal(aiCalls, 2);
  assert.equal(validations, 2);
  assert.equal(result.output.title, 'Corrected Sedan title');
  assert.equal(result.attempts.length, 2);
});

test.skip('legacy independent reviewer: failed review draft', async () => {
  const seen = [];
  const result = await runTitleOptimizationRuntime({ dependencies: dependencies({
    reviewTitleFitment: async input => {
      seen.push(input.title);
      return { verdict: 'REVIEW', reason: '2014-2015 requires VIN J; the title claims unrestricted fitment.',
        citedRowIds: ['title-fitment-002'], rowAssessments: [{ rowId: 'title-fitment-002',
          yearScope: '2014-2015', conditions: 'VIN J', titleCoverage: 'UNCLEAR',
          explanation: 'The restriction is not scoped to 2014-2015.' }] };
    },
    buildPrompt: () => ({ kind: 'prompt', userPayload: { resolvedListing: { titleFitmentCandidates: {
      eligibleCandidates: [{ id: 'title-fitment-002', evidence: '2014-2015 Nissan Rogue VIN J' }]
    } } } }),
    executeAi: async ({ promptArtifact }) => ({ generatedTitle: promptArtifact.userPayload.correction
      ? '2008-2015 Nissan Rogue Starter Motor 1591087'
      : '2008-2015 Nissan Rogue Starter Motor VIN J 1591087' }),
    validate: ({ candidateTitle }) => ({ outcome: 'PASS', validatedTitle: candidateTitle, violations: [], warnings: [] }),
    decide: ({ validationResult }) => ({ decision: 'ACCEPT_CANDIDATE', finalTitle: validationResult.validatedTitle,
      reviewRequired: false, degradationChecks: [] })
  }) });
  assert.equal(seen.length, 2);
  assert.equal(result.output.title, '2008-2015 Nissan Rogue Starter Motor 1591087');
  assert.equal(result.output.reviewStatus, 'Needs Review');
  assert.match(result.output.reviewNotes, /2014-2015 requires VIN J/);
});

test.skip('legacy independent reviewer: corrected title review', async () => {
  const seen = [];
  let generationCalls = 0;
  const result = await runTitleOptimizationRuntime({ dependencies: dependencies({
    executeAi: async () => ({ generatedTitle: ++generationCalls === 1 ? 'Unsafe title 123' : 'Corrected title 123' }),
    reviewTitleFitment: async input => {
      seen.push(input.title);
      return { verdict: seen.length === 1 ? 'REVIEW' : 'PASS',
        reason: seen.length === 1 ? 'A material condition is missing.' : 'Condition is preserved.', citedRowIds: [] };
    },
    validate: ({ candidateTitle }) => ({ outcome: 'PASS', validatedTitle: candidateTitle, violations: [], warnings: [] }),
    decide: ({ validationResult }) => ({ decision: 'ACCEPT_CANDIDATE', finalTitle: validationResult.validatedTitle,
      reviewRequired: false, degradationChecks: [] })
  }) });
  assert.deepEqual(seen, ['Unsafe title 123', 'Corrected title 123']);
  assert.equal(result.output.title, 'Corrected title 123');
  assert.equal(result.output.reviewStatus, 'Completed');
});

test.skip('legacy semantic retry: compressed correction', async () => {
  let calls = 0;
  const reviewed = [];
  const longTitle = `2010-2012 Ford Fusion ${'Verified '.repeat(7)}Switch 12345`;
  const result = await runTitleOptimizationRuntime({ dependencies: aiLedDependencies({}, {
    executeAi: async ({ promptArtifact }) => {
      calls += 1;
      if (calls === 3) {
        assert.match(promptArtifact.userPayload.correction.instruction, /compression-only/i);
        assert.match(promptArtifact.userPayload.correction.fitmentReview.reason, /Sedan/);
        assert.equal(promptArtifact.userPayload.titleBudget.maximumCharactersBeforeSku, 74);
        assert.equal(promptArtifact.userPayload.titleBudget.previousTitleCharactersAfterSku, longTitle.length);
      }
      return { generatedTitle: calls === 1 ? '2010-2012 Ford Fusion Switch 12345'
        : calls === 2 ? longTitle : '2010-2012 Ford Fusion Sedan Switch 12345', titleReviewStatus: 'Completed' };
    },
    reviewTitleFitment: async input => {
      reviewed.push(input.title);
      return { verdict: reviewed.length === 1 ? 'REVIEW' : 'PASS',
        reason: reviewed.length === 1 ? 'Sedan must be preserved.' : 'Sedan restriction preserved.', citedRowIds: [] };
    }
  }) });
  assert.equal(calls, 3);
  assert.deepEqual(reviewed, ['2010-2012 Ford Fusion Switch 12345']);
  assert.equal(result.output.reviewStatus, 'Needs Review');
});

test.skip('legacy independent reviewer: failure handling', async () => {
  const result = await runTitleOptimizationRuntime({ dependencies: dependencies({
    reviewTitleFitment: async () => { throw new Error('review unavailable'); }
  }) });
  assert.equal(result.output.title, '2010-2012 Subaru Outback Legacy Column Switch 00123');
  assert.equal(result.output.reviewStatus, 'Needs Review');
  assert.match(result.output.reviewNotes, /review unavailable/i);
});

test.skip('legacy independent reviewer: invalid response retry', async () => {
  let calls = 0;
  const result = await runTitleOptimizationRuntime({ dependencies: dependencies({
    reviewTitleFitment: async input => {
      calls += 1;
      if (calls === 1) return { verdict: 'PASS', reason: 'Looks safe.', citedRowIds: ['row-1'] };
      assert.match(input.reviewFeedback, /every selected row/);
      return { verdict: 'PASS', reason: 'The selected row is accurately represented.',
        citedRowIds: ['row-1'], rowAssessments: [{ rowId: 'row-1', yearScope: '2010-2012',
          conditions: 'none', titleCoverage: 'ACCURATE', explanation: 'Title covers the row.' }] };
    },
    buildPrompt: () => ({ kind: 'prompt', userPayload: { resolvedListing: { titleFitmentCandidates: {
      eligibleCandidates: [{ id: 'row-1', startYear: 2010, endYear: 2012,
        evidence: '2010-2012 Subaru Outback Legacy Column Switch' }]
    } } } })
  }) });
  assert.equal(calls, 2);
  assert.equal(result.output.reviewStatus, 'Completed');
});

test.skip('legacy independent reviewer: rejected correction notes', async () => {
  let generationCalls = 0;
  const result = await runTitleOptimizationRuntime({ dependencies: dependencies({
    executeAi: async () => ({ generatedTitle: ++generationCalls === 1 ? 'Initial title 123' : 'Still unsafe 123' }),
    reviewTitleFitment: async () => ({ verdict: 'REVIEW', reason: 'Later years require a build restriction.', citedRowIds: [] }),
    validate: ({ candidateTitle }) => ({ outcome: 'PASS', validatedTitle: candidateTitle, violations: [] }),
    decide: ({ validationResult }) => ({
      decision: generationCalls === 1 ? 'ACCEPT_CANDIDATE' : 'RETAIN_EXISTING',
      finalTitle: validationResult.validatedTitle,
      reviewRequired: generationCalls !== 1,
      reviewNotes: 'Correction did not meet title requirements.',
      degradationChecks: []
    })
  }) });
  assert.equal(result.output.title, 'Still unsafe 123');
  assert.match(result.output.reviewNotes, /Corrected title still requires review/);
  assert.match(result.output.reviewNotes, /Correction did not meet title requirements/);
  assert.match(result.output.reviewNotes, /Later years require a build restriction/);
});

test.skip('legacy semantic retry: correction wording', async () => {
  let calls = 0;
  const vehicleVerification = { verified: true, decision: { make: 'Ford', model: 'Fusion', yearRange: '2010-2012' } };
  const result = await runTitleOptimizationRuntime({ dependencies: dependencies({
    buildPrompt: () => ({ kind: 'prompt', userPayload: {} }),
    executeAi: async ({ promptArtifact }) => {
      if (++calls === 2) {
        assert.deepEqual(promptArtifact.userPayload.correction.verifiedVehicleDecision, vehicleVerification.decision);
        assert.match(promptArtifact.userPayload.correction.instruction, /selected Part Fitment application/);
        assert.match(promptArtifact.userPayload.correction.instruction, /overlapping or repeated part-name wording first/);
        assert.match(promptArtifact.userPayload.correction.instruction, /unsupported year/i);
        assert.match(promptArtifact.userPayload.correction.instruction, /make or model/i);
        assert.match(promptArtifact.userPayload.correction.instruction, /side/i);
        assert.match(promptArtifact.userPayload.correction.instruction, /80 characters/i);
      }
      return { generatedTitle: calls === 1 ? 'Ford Fusion VIN 3 123' : 'Ford Fusion VIN 3 8th Digit 123' };
    },
    validate: ({ candidateTitle }) => ({ validatedTitle: candidateTitle, vehicleVerification }),
    decide: ({ validationResult }) => ({ decision: calls === 1 ? 'RETAIN_EXISTING' : 'ACCEPT_CANDIDATE',
      finalTitle: validationResult.validatedTitle, reviewRequired: calls === 1,
      degradationChecks: calls === 1 ? [{ status: 'FAIL', message: 'Missing 8th Digit' }] : [] })
  }) });
  assert.equal(result.output.title, 'Ford Fusion VIN 3 8th Digit 123');
});

test('contradictory category audit remains diagnostic without a correction call', async () => {
  const originalInstructions = Array.from({ length: 12 }, (_, index) => `Original title instruction ${index}`);
  const systemRules = [{ id: 'system-1', behavior: 'Keep verified fitment in the title.' }];
  const title = '2004-2005 Ford Explorer Speedometer Cluster No Sport Trac #1592301';
  let calls = 0;
  const result = await runTitleOptimizationRuntime({
    options: { enableIndependentAiReview: false },
    dependencies: aiLedDependencies({}, {
      resolveSource: () => ({ normalized: { recordId: 'rec-ai' }, resolved: { fields: {
        sku: { resolvedValue: '1592301' }, title: { resolvedValue: '2004 Ford Explorer Speedometer Instrument Cluster 1592301' }
      }, conflicts: [], missing: [] } }),
      resolveRules: () => ({ listingContext: { ipnPrefix: '257' },
        categoryRules: [{ priorityDetails: ['Speedometer'] }], restrictedTerms: { rules: [] } }),
      buildPrompt: () => ({ kind: 'prompt', systemMessage: 'Follow all configured rules.', userPayload: {
        titlePolicy: { instructions: originalInstructions, systemRules,
          categoryRules: [{ priorityDetails: [{ detail: 'Speedometer' }] }] },
        resolvedListing: {
          titleFitmentCandidates: { eligibleCandidates: [{ id: 'title-fitment-001',
            evidence: '2004-2005 Ford Explorer speedometer, except Sport Trac' }] },
          categoryPriorityEvidenceSources: [{ id: 'evidence-001', source: 'Current eBay Title',
            evidence: '2004 Ford Explorer Speedometer Instrument Cluster' }]
        },
        existingTitle: { currentTitle: '2004 Ford Explorer Speedometer Instrument Cluster 1592301' }
      } }),
      executeAi: async ({ promptArtifact }) => {
        calls += 1;
        assert.equal(promptArtifact.userPayload.correction, undefined);
        return {
          generatedTitle: '2004-2005 Ford Explorer Speedometer Cluster #1592301',
          titleReviewStatus: 'Completed',
          materialRestrictions: [{ detail: 'Except Sport Trac', material: true,
            titleTreatment: 'needs-review', sourceRowIds: ['title-fitment-001'] }],
          categoryPriorityDetails: [{ detail: 'Speedometer', verified: false, source: null, evidence: null }]
        };
      }
    })
  });
  assert.equal(calls, 1);
  assert.deepEqual(result.errors, []);
  assert.equal(result.output.reviewStatus, 'Completed');
  assert.equal(result.output.title, '2004-2005 Ford Explorer Speedometer Cluster #1592301');
});

test('a contradictory detail audit does not override Completed when followups are disabled', async () => {
  let calls = 0;
  const result = await runTitleOptimizationRuntime({
    options: { enableAiFollowupCalls: false, enforceLengthValidation: true },
    dependencies: aiLedDependencies({
      generatedTitle: '2004-2005 Ford Explorer Cluster 12345', titleReviewStatus: 'Completed',
      materialRestrictions: [{ detail: 'Except Sport Trac', material: true, titleTreatment: 'needs-review' }]
    }, { executeAi: async () => {
      calls += 1;
      return { generatedTitle: '2004-2005 Ford Explorer Cluster 12345', titleReviewStatus: 'Completed',
        materialRestrictions: [{ detail: 'Except Sport Trac', material: true, titleTreatment: 'needs-review' }] };
    } })
  });
  assert.equal(calls, 1);
  assert.equal(result.output.reviewStatus, 'Completed');
  assert.match(JSON.stringify(result.ruleDecision.checks), /material-decision-contradiction/);
});

test('contradictory audit metadata remains diagnostic without a second AI call', async () => {
  let calls = 0;
  const result = await runTitleOptimizationRuntime({
    options: { enableIndependentAiReview: false },
    dependencies: aiLedDependencies({}, {
      resolveRules: () => ({ listingContext: { ipnPrefix: '641' }, restrictedTerms: { rules: [] },
        categoryRules: [{ priorityDetails: ['Legacy'] }], flagReasons: [], systemRules: [] }),
      buildPrompt: () => ({ kind: 'prompt', systemMessage: 'Follow rules.', userPayload: {
        titlePolicy: { instructions: ['Original instruction'], categoryRules: [{ priorityDetails: [{ detail: 'Legacy' }] }] },
        resolvedListing: { titleFitmentCandidates: { eligibleCandidates: [] },
          categoryPriorityEvidenceSources: [{ id: 'evidence-003', source: 'Part Fitment',
            evidence: '2015 Subaru Legacy 2.5L CVT without pre-crash system' }] }
      } }),
      executeAi: async ({ promptArtifact }) => {
        calls += 1;
        assert.equal(promptArtifact.userPayload.correction, undefined);
        return { generatedTitle: '2015 Subaru Legacy Cluster 12345',
          titleReviewStatus: 'Completed',
          materialRestrictions: [{ detail: 'without pre-crash system', material: true,
            titleTreatment: 'needs-review', sourceRowIds: ['evidence-003'] }],
          categoryPriorityDetails: [] };
      }
    })
  });
  assert.equal(calls, 1);
  assert.deepEqual(result.errors, []);
  assert.equal(result.output.reviewStatus, 'Completed');
});

test.skip('legacy independent reviewer: reuse vehicle decision', async () => {
  const verifiedVehicle = { resolved: true, make: 'Chevrolet', model: 'Equinox',
    yearRange: '2010-2017', source: 'title-fitment-001',
    evidence: '2010-2017 Chevrolet Equinox 2.4L', reason: 'Cited fitment row.' };
  let calls = 0;
  const result = await runTitleOptimizationRuntime({ dependencies: dependencies({
    buildPrompt: () => ({ kind: 'prompt', userPayload: { resolvedListing: {
      titleFitmentCandidates: { eligibleCandidates: [{ id: 'title-fitment-001',
        startYear: 2010, endYear: 2017, evidence: verifiedVehicle.evidence }] }
    } } }),
    executeAi: async ({ promptArtifact }) => {
      calls += 1;
      if (calls === 2) assert.deepEqual(promptArtifact.userPayload.correction.verifiedVehicleDecision, verifiedVehicle);
      return { generatedTitle: calls === 1 ? '2010-2017 Chevrolet Equinox Starter 123' :
        '2010-2017 Chevrolet Equinox Starter 2.4L 123',
      vehicleDecision: calls === 1 ? verifiedVehicle : null };
    },
    validate: ({ candidateTitle, vehicleDecision }) => ({ outcome: 'PASS', validatedTitle: candidateTitle,
      vehicleVerification: { verified: vehicleDecision === verifiedVehicle, decision: vehicleDecision },
      violations: [], warnings: [] }),
    decide: ({ validationResult }) => ({ decision: 'ACCEPT_CANDIDATE',
      finalTitle: validationResult.validatedTitle, reviewRequired: false, degradationChecks: [] }),
    reviewTitleFitment: async input => ({ verdict: calls === 1 ? 'REVIEW' : 'PASS',
      reason: calls === 1 ? '2.4L is missing.' : '2.4L is present.', citedRowIds: ['title-fitment-001'],
      rowAssessments: [{ rowId: 'title-fitment-001', yearScope: '2010-2017', conditions: '2.4L',
        titleCoverage: calls === 1 ? 'OMITTED' : 'ACCURATE', explanation: 'Checked against fitment.' }] })
  }) });
  assert.equal(result.output.reviewStatus, 'Completed');
  assert.match(result.output.title, /2\.4L/);
});

test.skip('legacy semantic retry: failed correction', async () => {
  let aiCalls = 0;
  const result = await runTitleOptimizationRuntime({ dependencies: dependencies({
    executeAi: async () => { if (++aiCalls === 2) throw new Error('unavailable'); return { generatedTitle: 'Initial title' }; },
    decide: () => ({ decision: 'RETAIN_EXISTING', finalTitle: 'Existing safe title', reviewRequired: true, degradationChecks: [{ status: 'FAIL', message: 'Missing detail' }] })
  }) });
  assert.equal(aiCalls, 2);
  assert.equal(result.output.title, 'Initial title');
  assert.equal(result.output.proposedTitle, 'Initial title');
  assert.equal(result.output.reviewStatus, 'Needs Review');
  assert.match(result.output.reviewNotes, /Needs Review: Missing detail/);
});

test('malformed first response gets one retry within the same two-call budget', async () => {
  let calls = 0;
  const result = await runTitleOptimizationRuntime({ dependencies: dependencies({
    executeAi: async () => ++calls === 1 ? {} : { generatedTitle: 'Corrected title' },
    decide: () => ({ decision: 'RETAIN_EXISTING', finalTitle: 'Safe title', reviewRequired: true, degradationChecks: [{ status: 'FAIL', message: 'Unresolved' }] })
  }) });
  assert.equal(calls, 2);
  assert.equal(result.output.title, 'Corrected title');
  assert.equal(result.output.proposedTitle, 'Corrected title');
  assert.match(result.output.reviewNotes, /Needs Review: Unresolved/);
});

test('invalid material fitment date stops before AI and returns a specific review reason', async () => {
  let aiCalls = 0;
  const messages = [];
  const result = await runTitleOptimizationRuntime({ dependencies: dependencies({
    buildPrompt: () => ({
      kind: 'prompt',
      metadata: {},
      userPayload: { resolvedListing: { titleFitmentCandidates: {
        resolution: 'AMBIGUOUS',
        distinctApplications: [],
        sourceIssues: [{
          code: 'INVALID_FITMENT_DATE',
          value: '09/31/04',
          evidence: '2005 Toyota Tundra master switch, built through 09/31/04',
          message: 'Part Fitment contains an invalid calendar date (09/31/04).'
        }]
      } } }
    }),
    executeAi: async () => { aiCalls += 1; return { generatedTitle: 'Unsafe title' }; },
    logger: { info: message => messages.push(message) }
  }) });

  assert.equal(aiCalls, 0);
  assert.equal(result.status, 'COMPLETED');
  assert.equal(result.output.title, '');
  assert.equal(result.output.proposedTitle, '');
  assert.equal(result.output.reviewStatus, 'Needs Review');
  assert.equal(result.output.reviewReason, 'Invalid Part Fitment date');
  assert.equal(result.output.generationSkipped, true);
  assert.match(result.output.reviewNotes, /09\/31\/04/);
  assert.match(result.output.reviewNotes, /correct the source data/i);
  assert.equal(result.attempts.length, 0);
  assert.match(messages[0], /generationCalls=0/);
  assert.match(messages[0], /invalid-fitment-date/);
});

test('production validation also blocks an invalid fitment date before AI', async () => {
  let aiCalls = 0;
  const deps = dependencies({
    buildPrompt: () => ({ kind: 'prompt', userPayload: { resolvedListing: {
      titleFitmentCandidates: { sourceIssues: [{ code: 'INVALID_FITMENT_DATE', value: '09/31/04',
        evidence: 'built through 09/31/04', message: 'Invalid Part Fitment date.' }] }
    } } }),
    executeAi: async () => { aiCalls += 1; return { generatedTitle: 'Unsafe title' }; }
  });
  delete deps.validate;
  delete deps.decide;
  const result = await runTitleOptimizationRuntime({ dependencies: deps });
  assert.equal(aiCalls, 0);
  assert.equal(result.output.reviewStatus, 'Needs Review');
  assert.equal(result.output.reviewReason, 'Invalid Part Fitment date');
});

test.skip('legacy semantic retry: focused compression', async () => {
  let aiCalls = 0;
  const overLimit = '2003-2004 Honda Accord Master Power Window Switch Driver Front Door EX Coupe 1590671';
  const compressed = '2003-2004 Honda Accord Master Window Switch Driver Door EX Coupe 1590671';
  const result = await runTitleOptimizationRuntime({ dependencies: dependencies({
    buildPrompt: () => ({ kind: 'prompt', userPayload: {} }),
    executeAi: async ({ promptArtifact }) => {
      aiCalls += 1;
      if (aiCalls === 3) {
        assert.match(promptArtifact.userPayload.correction.instruction, /compression-only/i);
        assert.doesNotMatch(promptArtifact.userPayload.correction.instruction, /removing Power when/i);
        assert.match(promptArtifact.userPayload.correction.instruction, /Judge each phrase using this listing's evidence/i);
        assert.match(promptArtifact.userPayload.correction.instruction, /optional manufacturer part number/i);
        assert.match(promptArtifact.userPayload.correction.instruction, /84 characters/i);
        assert.match(promptArtifact.userPayload.correction.instruction, /80 characters or fewer/i);
        return { generatedTitle: compressed, generatedDescription: 'Description' };
      }
      return { generatedTitle: overLimit, generatedDescription: 'Description' };
    },
    validate: ({ candidateTitle }) => ({
      validatedTitle: candidateTitle,
      safeToContinue: candidateTitle.length <= 80,
      outcome: candidateTitle.length <= 80 ? 'PASS' : 'RETAIN_EXISTING_REQUIRED',
      violations: candidateTitle.length <= 80 ? [] : [{ checkId: 'length-80', status: 'RETAIN_EXISTING_REQUIRED', message: 'Candidate exceeds 80 characters.' }],
      warnings: []
    }),
    decide: ({ validationResult }) => ({
      decision: validationResult.safeToContinue ? 'ACCEPT_CANDIDATE' : 'RETAIN_EXISTING',
      finalTitle: validationResult.safeToContinue ? validationResult.validatedTitle : 'Existing title',
      reviewRequired: !validationResult.safeToContinue,
      degradationChecks: validationResult.safeToContinue ? [] : [{ checkId: 'phase-e:length-80', status: 'FAIL', message: 'Candidate exceeds 80 characters.' }]
    })
  }) });

  assert.equal(aiCalls, 3);
  assert.equal(result.output.title, compressed);
  assert.equal(result.output.reviewStatus, 'Completed');
  assert.equal(result.attempts.length, 3);
});

test.skip('legacy semantic retry: MPN-free compression', async () => {
  const longTitle = '2015-2016 Subaru Legacy Master Power Window Switch Driver Door 83071AL04A 1595206';
  const shorterTitle = '2015-2016 Subaru Legacy Master Power Window Switch Driver Door 1595206';
  let calls = 0;
  const result = await runTitleOptimizationRuntime({ dependencies: aiLedDependencies({}, {
    resolveSource: () => ({ normalized: { recordId: 'rec-mpn' }, resolved: { fields: {
      sku: { resolvedValue: '1595206' }, title: { resolvedValue: '2015 Subaru Legacy Switch 1595206' },
      manufacturerPartNumber: { resolvedValue: '83071AL04A' }
    } } }),
    executeAi: async ({ promptArtifact }) => {
      calls += 1;
      if (calls === 3) {
        assert.equal(promptArtifact.userPayload.correction.suggestedShorterTitle, shorterTitle);
        return { generatedTitle: shorterTitle, titleReviewStatus: 'Completed' };
      }
      return { generatedTitle: longTitle, titleReviewStatus: 'Completed' };
    }
  }) });
  assert.equal(result.output.reviewStatus, 'Completed');
  assert.equal(result.output.title, shorterTitle);
});

test('needs review exposes the generated title for writing without inheriting contradictory AI review text', async () => {
  const result = await runTitleOptimizationRuntime({ dependencies: dependencies({
    executeAi: async () => ({
      generatedTitle: 'Risky proposal 00123',
      titleReviewStatus: 'Completed',
      titleReviewReason: 'No issues identified',
      titleReviewNotes: 'Runtime accepted'
    }),
    decide: () => ({
      decision: 'NEEDS_REVIEW',
      finalTitle: 'Risky proposal 00123',
      reviewRequired: true,
      reviewReason: 'Multiple year ranges require review',
      reviewNotes: '2010-2012 Honda Accord | 2013 Honda Crosstour',
      degradationChecks: []
    })
  }) });

  assert.equal(result.output.title, 'Risky proposal 00123');
  assert.equal(result.output.proposedTitle, 'Risky proposal 00123');
  assert.equal(result.output.reviewStatus, 'Needs Review');
  assert.equal(result.output.reviewReason, 'Multiple year ranges require review');
  assert.doesNotMatch(result.output.reviewNotes, /Runtime accepted|No issues identified/);
});

test('accepted output clears stale model review text', async () => {
  const result = await runTitleOptimizationRuntime({ dependencies: dependencies({
    executeAi: async () => ({
      generatedTitle: 'Accepted title 00123',
      titleReviewStatus: 'Needs Review',
      titleReviewReason: 'Conflicting source data',
      titleReviewNotes: 'Old warning'
    }),
    validate: () => ({ outcome: 'PASS', validatedTitle: 'Accepted title 00123', violations: [], warnings: [] }),
    decide: () => ({ decision: 'ACCEPT_CANDIDATE', finalTitle: 'Accepted title 00123', reviewRequired: false,
      reviewReason: null, reviewNotes: '', degradationChecks: [] })
  }) });

  assert.equal(result.output.title, 'Accepted title 00123');
  assert.equal(result.output.reviewStatus, 'Completed');
  assert.equal(result.output.reviewReason, 'completed');
  assert.match(result.output.reviewNotes, /AI marked the title complete after reviewing supplied evidence/i);
  assert.ok(result.output.reviewNotes.length <= 240);
});

test('accepted output stores only the first concise AI decision sentence', async () => {
  const result = await runTitleOptimizationRuntime({ dependencies: dependencies({
    executeAi: async () => ({
      generatedTitle: '2010 Ford Fusion Starter Motor 12345',
      finalDisposition: 'COMPLETED',
      titleReviewNotes: 'Title updated with verified fitment. BEST and SAFE_FALLBACK were evaluated with internal evidence details.'
    }),
    validate: () => ({ outcome: 'PASS', validatedTitle: '2010 Ford Fusion Starter Motor 12345', violations: [], warnings: [] }),
    decide: () => ({ decision: 'ACCEPT_CANDIDATE', finalTitle: '2010 Ford Fusion Starter Motor 12345', reviewRequired: false,
      reviewReason: null, reviewNotes: '', degradationChecks: [] })
  }) });

  assert.equal(result.output.reviewNotes, 'Title updated with verified fitment.');
});

test('AI review notes are concise and do not copy long internal reasoning into Airtable', async () => {
  const longNotes = `${'The listing has several details to check. '.repeat(40)} Confirm the correct fitment.`;
  const result = await runTitleOptimizationRuntime({ dependencies: dependencies({
    executeAi: async () => ({
      generatedTitle: '2010 Ford Fusion Starter Motor 12345',
      titleReviewStatus: 'Needs Review',
      titleReviewReason: 'Conflicting source data',
      titleReviewNotes: longNotes,
      generatedDescription: 'Description'
    }),
    validate: () => ({ outcome: 'PASS', validatedTitle: '2010 Ford Fusion Starter Motor 12345', violations: [], warnings: [] }),
    decide: () => ({ decision: 'NEEDS_REVIEW', finalTitle: '', reviewRequired: true,
      reviewReason: 'Conflicting source data', reviewNotes: longNotes, degradationChecks: [] })
  }) });

  assert.equal(result.output.reviewStatus, 'Needs Review');
  assert.ok(result.output.reviewNotes.length <= 240);
  assert.doesNotMatch(result.output.reviewNotes, /The listing has several details to check\. The listing has several details/);
});

test('runtime-generated review uses the actual failed check instead of stale AI completion notes', async () => {
  const result = await runTitleOptimizationRuntime({ dependencies: dependencies({
    executeAi: async () => ({
      generatedTitle: '2008-2011 Ford Taurus Engine Complete Assembly 1608456',
      finalDisposition: 'COMPLETED',
      titleReviewNotes: 'Kept 3.5L in the optimized title.'
    }),
    validate: () => ({ outcome: 'RETAIN_EXISTING_REQUIRED',
      validatedTitle: '2008-2011 Ford Taurus Engine Complete Assembly 1608456',
      violations: [{ checkId: 'vehicle-evidence', status: 'FAIL',
        message: 'Vehicle year range is unsupported by the cited evidence.' }], warnings: [] }),
    decide: () => ({ decision: 'NEEDS_REVIEW', finalTitle: '', reviewRequired: true,
      reviewReason: 'Title rule validation failed', reviewNotes: 'Kept 3.5L in the optimized title.',
      degradationChecks: [{ checkId: 'phase-e:vehicle-evidence', status: 'FAIL',
        message: 'Vehicle year range is unsupported by the cited evidence.' }] })
  }) });

  assert.match(result.output.reviewNotes, /year range is unsupported/i);
  assert.doesNotMatch(result.output.reviewNotes, /Kept 3\.5L/i);
});

test('accepted output uses concise user-facing notes', async () => {
  const note = 'Title updated to include the supported 2014-2015 VIN J restriction.';
  const result = await runTitleOptimizationRuntime({ dependencies: dependencies({
    executeAi: async () => ({
      generatedTitle: '2007-2013 Suzuki SX4 Steering Column No Shaft 1448110',
      titleReviewStatus: 'Completed',
      titleReviewNotes: note,
      vehicleDecision: { resolved: true, make: 'Suzuki', model: 'SX4', yearRange: '2007-2013', source: 'fitment-1;fitment-2' },
      sideDecision: { side: 'Driver', placement: 'Front' },
      categoryPriorityDetails: [{ detail: 'Steering Column', verified: true }]
    }),
    validate: () => ({ outcome: 'PASS', validatedTitle: '2007-2013 Suzuki SX4 Steering Column No Shaft 1448110', violations: [], warnings: [] }),
    decide: () => ({ decision: 'ACCEPT_CANDIDATE', finalTitle: '2007-2013 Suzuki SX4 Steering Column No Shaft 1448110', reviewRequired: false,
      reviewReason: null, reviewNotes: '', degradationChecks: [] })
  }) });

  assert.equal(result.output.reviewNotes, note);
  assert.ok(result.output.reviewNotes.length <= 240);
  assert.doesNotMatch(result.output.reviewNotes, /internal|cited fitment rows/i);
});

test('accepted AI review notes are capped at 160 characters', async () => {
  const note = 'The title uses the advertised application supported by the supplied fitment rows. '.repeat(5);
  const result = await runTitleOptimizationRuntime({ dependencies: dependencies({
    executeAi: async () => ({ generatedTitle: 'Accepted title 00123', titleReviewStatus: 'Completed', titleReviewNotes: note }),
    validate: () => ({ outcome: 'PASS', validatedTitle: 'Accepted title 00123', violations: [], warnings: [] }),
    decide: () => ({ decision: 'ACCEPT_CANDIDATE', finalTitle: 'Accepted title 00123', reviewRequired: false,
      reviewReason: null, reviewNotes: '', degradationChecks: [] })
  }) });

  assert.ok(result.output.reviewNotes.length <= 160);
  assert.match(result.output.reviewNotes, /^The title uses the advertised application/);
});

test('authoritative runtime executes the configured pipeline and returns writable output', async () => {
  const deps = dependencies();
  const result = await runTitleOptimizationRuntime({
    listing: { recordId: 'rec-1', ipn: '629-50937A', listingRecord: { id: 'rec-1', fields: {} }, masterRecord: { fields: {} } },
    dependencies: deps
  });

  assert.deepEqual(deps.calls.filter(value => value !== 'log'), ['snapshot', 'source', 'rules', 'prompt', 'ai', 'validate', 'decide']);
  assert.equal(result.status, 'COMPLETED');
  assert.equal(result.authoritative, true);
  assert.equal(result.output.title, '2010-2012 Subaru Outback Legacy Column Switch 00123');
  assert.equal(result.output.description, 'Runtime description');
  assert.equal(result.output.shortDescription, 'Runtime short description');
  assert.equal(result.output.reviewStatus, 'Completed');
});

test('runtime failure is authoritative and never requests a legacy fallback', async () => {
  const result = await runTitleOptimizationRuntime({
    listing: { recordId: 'rec-1', ipn: '629-50937A', listingRecord: { id: 'rec-1', fields: {} }, masterRecord: { fields: {} } },
    dependencies: dependencies({ loadSnapshot: async () => { throw new Error('snapshot unavailable secret-value'); } })
  });

  assert.equal(result.status, 'CONFIG_SNAPSHOT_FAILURE');
  assert.equal(result.authoritative, true);
  assert.equal(result.output, null);
  assert.equal(result.errors.length, 1);
  assert.doesNotMatch(JSON.stringify(result.errors), /secret-value/);
});

test('runtime log exposes the proposed title and failed no-degrade checks', async () => {
  const messages = [];
  const deps = dependencies({
    decide: () => ({
      decision: 'RETAIN_EXISTING',
      finalTitle: 'Existing safe title 00123',
      reviewRequired: true,
      reviewReason: 'Proposed title would degrade existing title',
      reviewNotes: '',
      degradationChecks: [
        { checkId: 'critical-data-loss', status: 'FAIL', field: 'model', message: 'Candidate lost verified model.' }
      ]
    }),
    logger: { info: message => messages.push(message) }
  });

  const result = await runTitleOptimizationRuntime({
    listing: { recordId: 'rec-1', ipn: '629-50937A', listingRecord: { id: 'rec-1', fields: {} }, masterRecord: { fields: {} } },
    dependencies: deps
  });

  assert.equal(result.decision.decision, 'RETAIN_EXISTING');
  assert.match(messages[0], /proposedTitle='2010-2012 Subaru Outback Legacy Column Switch 00123'/);
  assert.match(messages[0], /acceptedTitle='2010-2012 Subaru Outback Legacy Column Switch 00123'/);
  assert.match(messages[0], /titleWriteAction='WRITE_ITEM_TITLE'/);
  assert.match(messages[0], /failedChecks='critical-data-loss:model:Candidate lost verified model\.'/);
});

test('runtime log exposes category priority verification decisions and evidence', async () => {
  const messages = [];
  const deps = dependencies({
    executeAi: async () => ({
      generatedTitle: '2000-2006 Hyundai Accent Turn Signal Switch 1482657',
      generatedDescription: 'Runtime description',
      shortDescription: 'Runtime short description',
      titleReviewStatus: 'Completed',
      titleReviewReason: 'completed',
      titleReviewNotes: 'Runtime accepted',
      categoryPriorityDetails: [
        {
          detail: 'Turn Signal',
          verified: true,
          source: 'Part Fitment',
          evidence: 'Hyundai Accent turn signal'
        },
        {
          detail: 'Multifunction',
          verified: false,
          source: null,
          evidence: null
        }
      ]
    }),
    logger: { info: message => messages.push(message) }
  });

  await runTitleOptimizationRuntime({
    listing: { recordId: 'rec-2', ipn: '629-59774', listingRecord: { id: 'rec-2', fields: {} }, masterRecord: { fields: {} } },
    dependencies: deps
  });

  assert.match(messages[0], /categoryPriorityDetails=/);
  assert.match(messages[0], /"detail":"Turn Signal","verified":true,"source":"Part Fitment","evidence":"Hyundai Accent turn signal"/);
  assert.match(messages[0], /"detail":"Multifunction","verified":false,"source":null,"evidence":null/);
});

test('runtime exposes a compact rule decision for persisted diagnostics', async () => {
  const result = await runTitleOptimizationRuntime({
    options: { enableIndependentAiReview: false },
    dependencies: aiLedDependencies({
      generatedTitle: '2010-2012 Ford Fusion Starter Motor 12345',
      titleReviewStatus: 'Completed',
      materialRestrictions: [],
      restrictedTermDecisions: [],
      titleSegments: [{ key: 'part', value: '2010-2012 Ford Fusion Starter Motor' }, { key: 'sku', value: '12345' }],
      ruleSelfAudit: {
        structureFollowed: true, unresolvedSourceConflict: false, unsupportedClaim: false, notes: 'Checked.'
      }
    }, {
      resolveRules: () => ({
        listingContext: { ipnPrefix: '641' },
        listingClassification: { family: 'general', resolved: false, sources: [], conflicts: [], reason: 'no-specialized-family-evidence' },
        restrictedTerms: { rules: [], groups: {} },
        categoryRules: [],
        titleStructure: { selected: { id: 'structure-general', structureName: 'General', segments: [] }, reason: 'general-fallback' },
        flagReasons: [],
        systemRules: []
      })
    })
  });

  assert.equal(result.ruleDecision.classification.family, 'general');
  assert.equal(result.ruleDecision.selectedStructure.id, 'structure-general');
  assert.equal(result.ruleDecision.finalDisposition, 'ACCEPT_CANDIDATE');
  assert.deepEqual(result.ruleDecision.applicableRestrictedTerms, []);
  assert.doesNotMatch(JSON.stringify(result.ruleDecision), /<html|authorization|bearer/i);
});

test('runtime does not pass or log removed semantic audit metadata', async () => {
  const messages = [];
  let receivedSafetyDecision = null;
  const safetyDecision = {
    safeToPublish: true,
    reason: 'Equivalent brand wording preserves the supported vehicle identity.',
    concerns: []
  };
  const result = await runTitleOptimizationRuntime({ dependencies: dependencies({
    executeAi: async () => ({ generatedTitle: '2011 Ford E350 Window Switch 00123', safetyDecision }),
    validate: inputs => {
      receivedSafetyDecision = inputs.safetyDecision;
      return {
        outcome: 'PASS',
        validatedTitle: inputs.candidateTitle,
        safeToContinue: true,
        violations: [],
        warnings: [],
        semanticSafety: { supplied: true, ...inputs.safetyDecision }
      };
    },
    decide: ({ validationResult }) => ({
      decision: 'ACCEPT_CANDIDATE', finalTitle: validationResult.validatedTitle,
      reviewRequired: false, degradationChecks: []
    }),
    logger: { info: message => messages.push(message) }
  }) });

  assert.equal(receivedSafetyDecision, undefined);
  assert.equal(result.output.reviewStatus, 'Completed');
  assert.doesNotMatch(messages[0], /safetyDecision=/);
  assert.doesNotMatch(messages[0], /Equivalent brand wording/);
});

test('runtime accepted notes stay concise instead of reproducing structured audit detail', async () => {
  const selectedTitleFacts = {
    yearRange: '2007-2012',
    make: 'Nissan',
    model: 'Altima',
    part: 'Door Switch',
    side: 'Driver',
    placement: 'Front',
    keyDetails: ['Lock And Window'],
    evidenceSummary: 'Selected facts are supported by title and fitment evidence.'
  };
  const removedTitleDetails = [
    { detail: 'Fits', reason: 'Raw fitment connector word is not part of the title structure.', safeToRemove: true }
  ];
  const result = await runTitleOptimizationRuntime({ dependencies: dependencies({
    executeAi: async () => ({
      generatedTitle: '2007-2012 Nissan Altima Driver Front Door Switch Lock Window 1375500',
      generatedDescription: 'Description',
      selectedTitleFacts,
      removedTitleDetails,
      vehicleDecision: {
        resolved: true,
        make: 'Nissan',
        model: 'Altima',
        yearRange: '2007-2012',
        source: 'partFitment',
        evidence: '2007 Nissan Altima driver front door switch; 2008-2012 Nissan Altima driver front door switch',
        reason: 'Continuous application.'
      },
      safetyDecision: {
        safeToPublish: true,
        reason: 'All material title claims are supported.',
        concerns: [],
        claims: [{ titleClaim: 'Driver Front Door Switch', dimension: 'product_identity', status: 'supported', evidence: 'Driver Front Door Switch', material: true }]
      }
    }),
    validate: inputs => ({
      outcome: 'PASS',
      validatedTitle: inputs.candidateTitle,
      safeToContinue: true,
      violations: [],
      warnings: [],
      semanticSafety: { supplied: true, ...inputs.safetyDecision }
    }),
    decide: ({ validationResult }) => ({
      decision: 'ACCEPT_CANDIDATE',
      finalTitle: validationResult.validatedTitle,
      reviewRequired: false,
      degradationChecks: []
    })
  }) });

  assert.equal(result.output.reviewStatus, 'Completed');
  assert.match(result.output.reviewNotes, /AI marked the title complete/i);
  assert.ok(result.output.reviewNotes.length <= 240);
  assert.doesNotMatch(result.output.reviewNotes, /Selected facts|Kept key detail|Safely omitted/);
  assert.doesNotMatch(result.output.reviewNotes, /deterministic validation/i);
});

test('legacy semantic audit metadata does not trigger a correction call', async () => {
  let aiCalls = 0;
  const result = await runTitleOptimizationRuntime({ dependencies: dependencies({
    executeAi: async () => {
      aiCalls += 1;
      return aiCalls === 1 ? {
        generatedTitle: 'Wrong semantic title 00123',
        generatedDescription: 'Description',
        safetyDecision: {
          safeToPublish: false,
          reason: 'A material title claim contradicts supplied evidence.',
          concerns: ['Vehicle identity contradiction'],
          claims: [{ titleClaim: 'Wrong vehicle', dimension: 'vehicle_identity', status: 'contradictory', evidence: 'Correct vehicle', material: true }]
        }
      } : {
        generatedTitle: 'Correct semantic title 00123',
        generatedDescription: 'Description',
        safetyDecision: {
          safeToPublish: true,
          reason: 'All material claims are supported.',
          concerns: [],
          claims: [{ titleClaim: 'Correct vehicle', dimension: 'vehicle_identity', status: 'supported', evidence: 'Correct vehicle', material: true }]
        }
      };
    },
    validate: ({ candidateTitle }) => ({
      outcome: 'PASS', validatedTitle: candidateTitle, safeToContinue: true,
      violations: [], warnings: []
    }),
    decide: ({ validationResult }) => ({
      decision: 'ACCEPT_CANDIDATE', finalTitle: validationResult.validatedTitle,
      reviewRequired: false, degradationChecks: []
    })
  }) });

  assert.equal(aiCalls, 1);
  assert.equal(result.output.title, 'Wrong semantic title 00123');
  assert.equal(result.output.reviewStatus, 'Completed');
});

test('runtime log identifies the canonical title override status', async () => {
  const messages = [];
  const deps = dependencies({
    resolveSource: () => ({
      normalized: {
        recordId: 'rec-1',
        manualOverride: { active: true, canonicalStatus: 'Manually Approved' }
      },
      resolved: { fields: {}, conflicts: [], missing: [] }
    }),
    buildPrompt: () => ({ kind: 'title-generation-bypass', metadata: {} }),
    validate: () => ({ outcome: 'BYPASSED', validatedTitle: '', violations: [], warnings: [] }),
    decide: () => ({
      decision: 'BYPASSED_MANUAL_OVERRIDE',
      finalTitle: 'Existing approved title',
      reviewRequired: true,
      reviewReason: 'manual_override',
      reviewNotes: 'Title is manually approved; automated title generation was skipped.',
      degradationChecks: []
    }),
    logger: { info: message => messages.push(message) }
  });

  const result = await runTitleOptimizationRuntime({
    listing: { recordId: 'rec-1', ipn: '629-50937A', listingRecord: { id: 'rec-1', fields: {} } },
    dependencies: deps
  });

  assert.equal(result.status, 'BYPASSED');
  assert.equal(result.output.title, '');
  assert.equal(result.output.reviewStatus, 'Skipped - Manual Override');
  assert.equal(result.output.reviewReason, 'manual_override');
  assert.equal(result.output.reviewNotes, 'Title is manually approved; automated title generation was skipped.');
  assert.match(messages[0], /overrideStatus='Manually Approved'/);
  assert.equal(deps.calls.includes('ai'), false);
});

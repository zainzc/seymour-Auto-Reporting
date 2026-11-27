const test = require('node:test');
const assert = require('node:assert/strict');

const { normalizeAndResolveListing } = require('../src/services/titleOptimizationRuntimeSourceResolutionService');
const { resolveApplicableTitleOptimizationRules } = require('../src/services/titleOptimizationRuntimeRuleResolutionService');
const { buildTitleOptimizationRuntimePrompt, extractExplicitTitleQualifiers, buildSourceFactInventory } = require('../src/services/titleOptimizationRuntimePromptBuilderService');

test('extracts ordinary, date-cutoff, and configured restricted qualifiers from a source title', () => {
  const qualifiers = extractExplicitTitleQualifiers(
    'Engine 3.5L Thru 11/28/10 Fits 08-11 TAURUS Tested 1608456',
    [{ term: 'Tested', ruleType: 'requires-authorization' }],
    'evidence-001'
  );

  assert.deepEqual(qualifiers.map(item => [item.type, item.value, item.evidenceId]), [
    ['engine-displacement', '3.5L', 'evidence-001'],
    ['build-date-cutoff', 'Thru 11/28/10', 'evidence-001'],
    ['configured-restricted-term', 'Tested', 'evidence-001']
  ]);
});

test('builds a deterministic source fact inventory from explicit source and fitment facts', () => {
  const inputs = buildInputs({
    'Item Title': '2010 Ford Taurus Engine 3.5L Thru 11/28/10 12345',
    SKU: '12345', IPN: '300-10000', 'C:Brand': 'Ford', 'Category Name': 'Engine'
  });
  const artifact = buildTitleOptimizationRuntimePrompt(inputs);
  const inventory = artifact.userPayload.sourceFactInventory;

  assert.ok(inventory.some(item => item.kind === 'SOURCE_TITLE_QUALIFIER' && item.text === '3.5L'));
  assert.ok(inventory.some(item => item.kind === 'SOURCE_TITLE_QUALIFIER' && item.text === 'Thru 11/28/10'));
  assert.equal(new Set(inventory.map(item => item.id)).size, inventory.length);
  assert.equal(inventory.every(item => item.evidenceIds.length > 0), true);

  const parsedFitment = buildSourceFactInventory({}, [{ applicationId: 'app-1', rowId: 'row-1',
    exclusions: ['without sunroof'], cutoffs: ['thru 11/28/10'] }]);
  assert.ok(parsedFitment.some(item => item.kind === 'FITMENT_EXCLUSION' && item.text === 'without sunroof'));
  assert.ok(parsedFitment.some(item => item.kind === 'FITMENT_CUTOFF' && item.text === 'thru 11/28/10'));
});


function section(items, extras = {}) {
  return { available: true, items, warnings: [], warningCount: 0, ...extras };
}

function snapshot(overrides = {}) {
  const base = {
    mode: 'authoritative',
    runtimeReady: true,
    blockingSections: [],
    metadata: { configurationVersion: 'v5', configurationDigest: 'config-digest-123' },
    sections: {
      sourceFields: section([
        { id: 'source-existingTitle', logicalKey: 'existingTitle', sourceFieldName: 'Item Title', enabled: true },
        { id: 'source-manualOverrideStatus', logicalKey: 'manualOverrideStatus', sourceFieldName: 'Title Override Status', enabled: true },
        { id: 'source-manualOverrideTitle', logicalKey: 'manualOverrideTitle', sourceFieldName: 'Manual Override Title', enabled: true },
        { id: 'source-sku', logicalKey: 'sku', sourceFieldName: 'SKU', enabled: true },
        { id: 'source-ipnPrefix', logicalKey: 'ipnPrefix', sourceFieldName: 'IPN', enabled: true },
        { id: 'source-brandMake', logicalKey: 'brandMake', sourceFieldName: 'C:Brand', enabled: true },
        { id: 'source-categoryPart', logicalKey: 'categoryPart', sourceFieldName: 'Category Name', enabled: true },
        { id: 'source-itemSpecifics', logicalKey: 'itemSpecifics', sourceFieldName: 'Item Specifics', enabled: true },
        { id: 'source-conditionsOptions', logicalKey: 'conditionsOptions', sourceFieldName: 'Conditions & Options', enabled: true },
        { id: 'source-manufacturerPartNumber', logicalKey: 'manufacturerPartNumber', sourceFieldName: 'MPN', enabled: true }
      ]),
      sourcePriority: section([
        { key: 'manualOverride', priority: 1 },
        { key: 'lockedFixedIpn', priority: 2 },
        { key: 'itemSpecifics', priority: 3 },
        { key: 'categoryConditions', priority: 4 },
        { key: 'manufacturerPartNumber', priority: 5 },
        { key: 'brandMake', priority: 6 },
        { key: 'otherStructuredFields', priority: 7 },
        { key: 'currentEbay', priority: 8 },
        { key: 'rawHollander', priority: 9 }
      ]),
      terminologyRules: section([
        { id: 'term-10', sourceTerm: 'Door Mirror', replacementTerm: 'Side View Mirror', action: 'replace', condition: 'always', appliesTo: 'all', priority: 10, enabled: true },
        { id: 'term-disabled', sourceTerm: 'Disabled', replacementTerm: 'No', action: 'replace', condition: 'always', appliesTo: 'all', priority: 20, enabled: false }
      ]),
      synonyms: section([
        { id: 'syn-10', primaryTerm: 'Side View Mirror', synonyms: ['Door Mirror'], condition: 'always', appliesTo: 'all', priority: 10, enabled: true }
      ], { enabled: true }),
      prefixRules: section([
        { id: 'prefix-257', prefix: '257', approvedPartTerms: ['Speedometer', 'Instrument Cluster'], note: 'Use #SKU context only when confirmed.', priority: 10, enabled: true },
        { id: 'prefix-0641', prefix: '0641', approvedPartTerms: ['Master Power Window Switch'], priority: 20, enabled: true }
      ]),
      restrictedTerms: section([
        { id: 'client-v5-long-block', term: 'Long Block', ruleType: 'never-introduce', scope: 'engine', locked: true, priority: 10, enabled: true },
        { id: 'noise', term: 'OEM Part', ruleType: 'remove-noise', scope: 'all', priority: 20, enabled: true },
        { id: 'protect', term: 'ABS', ruleType: 'must-preserve', scope: 'all', priority: 30, enabled: true }
      ]),
      categoryRules: section([
        { id: 'cat-mirror', categoryName: 'Mirrors', prefixRefs: [], seriesRefs: [], priorityDetails: ['Adjustment', 'Type'], note: 'Use mirror adjustment only when verified.', origin: 'client-v5', seedOrder: 3, enabled: true },
        { id: 'cat-prefix', categoryName: 'Window Switches', prefixRefs: ['0641'], seriesRefs: [], priorityDetails: ['Switch Type'], note: 'Prefix matched switch context.', origin: 'custom', enabled: true }
      ]),
      titleStructures: section([
        { id: 'structure-general', structureName: 'General', appliesTo: 'General / Default', segments: [
          { key: 'yearOrRange', label: 'Year / Year Range', kind: 'field' },
          { key: 'part', label: 'Part', kind: 'field' },
          { key: 'sku', label: 'SKU', kind: 'field' }
        ], origin: 'client-v5', seedOrder: 1, enabled: true },
        { id: 'structure-engine', structureName: 'Engines', appliesTo: 'Engines', segments: [
          { key: 'engineLiteral', label: 'Engine', kind: 'literal' },
          { key: 'sku', label: 'SKU', kind: 'field' }
        ], origin: 'client-v5', seedOrder: 2, enabled: true },
        { id: 'structure-trans', structureName: 'Transmissions', appliesTo: 'Transmissions', segments: [
          { key: 'automaticTransmissionLiteral', label: 'Automatic Transmission', kind: 'literal' },
          { key: 'sku', label: 'SKU', kind: 'field' }
        ], origin: 'client-v5', seedOrder: 3, enabled: true },
        { id: 'structure-custom-mirror', structureName: 'Mirror Structure', appliesTo: 'Mirrors', segments: [
          { key: 'part', label: 'Part', kind: 'field' },
          { key: 'withLiteral', label: 'with', kind: 'literal' },
          { key: 'sku', label: 'SKU', kind: 'field' }
        ], origin: 'custom', enabled: true }
      ]),
      flagReasons: section([
        { id: 'flag-1', reason: 'Missing verified year', origin: 'client-v5', seedOrder: 1, required: true, enabled: true },
        { id: 'flag-2', reason: 'Conflicting source data', origin: 'client-v5', seedOrder: 2, required: true, enabled: true },
        { id: 'flag-custom', reason: 'Custom QA Reason', origin: 'custom', required: false, enabled: true }
      ]),
      systemRules: section([
        { id: 'SR-01', title: 'Never Guess or Invent', behavior: 'Never invent unsupported fitment or product information.', order: 1, category: 'Safety', version: 'v5', locked: true },
        { id: 'SR-05', title: 'SKU Exactly Once at End', behavior: 'SKU must appear exactly once. SKU belongs at the end.', order: 5, category: 'SKU', version: 'v5', locked: true },
        { id: 'SR-06', title: 'Prefix 257 #SKU Exception', behavior: '#SKU is valid for confirmed cluster/speedometer/gauge listings.', order: 6, category: 'SKU', version: 'v5', locked: true },
        { id: 'SR-07', title: '80 Character Maximum', behavior: 'Maximum title length: 80 characters. Never truncate a word.', order: 7, category: 'Length', version: 'v5', locked: true },
        { id: 'SR-14', title: 'No-Degrade / Idempotency', behavior: 'Do not replace an existing title if the proposal would be worse.', order: 14, category: 'Protection', version: 'v5', locked: true }
      ])
    },
    warnings: [],
    unavailableSections: [],
    ...overrides
  };
  return base;
}

test('runtime prompt requests one title body with an immutable runtime SKU suffix', () => {
  const artifact = buildTitleOptimizationRuntimePrompt(buildInputs());
  assert.equal(artifact.metadata.titleCandidateContractVersion, 3);
  assert.equal(artifact.userPayload.titleCandidateContractVersion, 3);
  assert.equal(artifact.userPayload.outputContract.singleTitleBody, true);
  assert.equal(Object.hasOwn(artifact.userPayload.outputContract, 'singleFinalTitle'), false);
  assert.equal(artifact.userPayload.outputContract.aiReturnsSkuFreeTitleBody, true);
  assert.equal(artifact.userPayload.outputContract.runtimeOwnsImmutableSkuSuffix, true);
  assert.equal(artifact.userPayload.outputContract.runtimeRemovesOnlyCompleteOptionalFacts, true);
  assert.equal(artifact.userPayload.outputContract.runtimeDoesNotRewriteTitleWording, false);
  const instructions = artifact.userPayload.titlePolicy.instructions.join(' ');
  const skuSegment = artifact.userPayload.titlePolicy.segmentContract.segments.find(segment => segment.role === 'sku');
  assert.match(skuSegment.instruction, /runtime.*append/i);
  assert.match(skuSegment.instruction, /do not include.*titleBody/i);
  assert.doesNotMatch(artifact.systemMessage, /65 characters/i);
  assert.match(instructions, /one concise product identity/i);
  assert.match(instructions, /titleBody.*selected scope and every requiredFact\.titleText/i);
  assert.match(instructions, /titleText is the only required-fact title representation/i);
  assert.match(instructions, /alternative application/i);
  assert.match(instructions, /BCM or Body Control Module/i);
  assert.match(instructions, /Return titleBody without the SKU/i);
  assert.doesNotMatch(instructions, /exact canonical wording into every candidate/i);
  assert.match(instructions, /runtime appends the complete verified SKU/i);
});

function buildInputs(fieldOverrides = {}, snapshotOverrides = {}) {
  const runtimeSnapshot = snapshot(snapshotOverrides);
  const listingResolution = normalizeAndResolveListing({
    runtimeSnapshot,
    listingRecord: {
      id: 'rec-1',
      fields: {
        'Item Title': '2011 Honda Door Mirror 00123',
        SKU: '00123',
        IPN: '0641-00641L',
        'C:Brand': 'Toyota',
        'Category Name': 'Mirrors',
        'Conditions & Options': 'Power door mirror',
        MPN: 'MPN-9',
        'Item Specifics': JSON.stringify({ 'C:Brand': 'Honda', 'C:Part': 'Mirrors', Series: '300 Series' }),
        ...fieldOverrides
      }
    },
    masterRecord: { fields: { 'Part Fitment': 'Fits 2011 Honda Accord from donor vehicle' } },
    fields: ['title', 'brandMake', 'part', 'manufacturerPartNumber', 'sku', 'year']
  });
  const applicableRules = resolveApplicableTitleOptimizationRules({ runtimeSnapshot, listingResolution });
  return { runtimeSnapshot, listingResolution, applicableRules };
}

test.skip('optional selection prioritizes verified useful source-title facts within the remaining budget (legacy segment contract)', () => {
  const artifact = buildTitleOptimizationRuntimePrompt(buildInputs());
  const policy = artifact.userPayload.titlePolicy.optionalSelection;
  assert.equal(policy.minimumIndependentSources, 1);
  assert.equal(policy.preferSupportedSourceTitleDetails, true);
  assert.equal(policy.selectMinimalUsefulSet, true);
  assert.equal(policy.requireBuyerValue, true);
  assert.equal(policy.omissionMustPreserveIdentityAndFitment, true);
  assert.equal(policy.appliesToRequiredFacts, false);
  assert.equal(policy.insufficientOptionalEvidenceCreatesReview, false);
  assert.match(artifact.systemMessage, /Applicable UI configuration takes precedence/);
  assert.match(artifact.systemMessage, /Do not apply disabled, unmatched, or unrelated rules/);
  assert.match(artifact.userPayload.titlePolicy.instructions.join(' '), /One trusted supplied source is sufficient/);
  assert.equal(artifact.userPayload.titlePolicy.optionalSelection.preferVerifiedSourceTitleFacts, true);
  assert.match(artifact.userPayload.titlePolicy.instructions.join(' '),
    /source-title.*configured lower authority|source-title.*configured source priority/i);
  assert.equal(artifact.userPayload.titlePolicy.titlePlanning.optionalFactPriority.sourceTitleUsesConfiguredAuthority, true);
  assert.equal(artifact.userPayload.titlePolicy.titlePlanning.optionalFactPriority.sourceTitlePresenceIsNotEvidence, undefined);
  assert.match(artifact.userPayload.titlePolicy.instructions.join(' '),
    /add.*one at a time.*complete rendered title.*80/i);
  assert.doesNotMatch(artifact.userPayload.titlePolicy.instructions.join(' '),
    /No source-title preference applies to optional enrichment/);
  assert.doesNotMatch(artifact.userPayload.titlePolicy.instructions.join(' '), /at least two independent supplied/);
});

test.skip('builds deterministic prompt artifact with output contract and no giant prompt dependency (legacy segment contract)', () => {
  const inputs = buildInputs();
  const first = buildTitleOptimizationRuntimePrompt({ ...inputs, phase74TitleRulesPrompt: 'GIANT PROMPT SHOULD NOT APPEAR' });
  const second = buildTitleOptimizationRuntimePrompt({ ...inputs, phase74TitleRulesPrompt: 'DIFFERENT GIANT PROMPT' });

  assert.deepEqual(second, first);
  assert.equal(first.runtimeMode, 'authoritative');
  assert.equal(first.metadata.configurationVersion, 'v5');
  assert.equal(first.metadata.configurationDigest, 'config-digest-123');
  assert.equal(first.metadata.selectedStructureId, 'structure-custom-mirror');
  assert.deepEqual(first.metadata.applicableTerminologyRuleIds, ['term-10']);
  assert.deepEqual(first.metadata.applicableSynonymRuleIds, ['syn-10']);
  assert.equal(first.metadata.prefixRuleId, 'prefix-0641');
  assert.deepEqual(first.metadata.categoryRuleIds, ['cat-mirror', 'cat-prefix']);
  assert.deepEqual(first.metadata.systemRuleIds, ['SR-01', 'SR-05', 'SR-06', 'SR-07', 'SR-14']);
  assert.equal(first.userPayload.canonicalListingContext.contractVersion, 1);
  assert.equal(first.userPayload.canonicalListingContext.policy.vehicleIdentityIsAtomic, true);
  assert.deepEqual(first.userPayload.canonicalListingContext.applicableRuleIds.titleStructure,
    ['structure-custom-mirror']);

  const text = `${first.systemMessage}\n${JSON.stringify(first.userPayload)}`;
  assert.doesNotMatch(text, /GIANT PROMPT|DIFFERENT GIANT PROMPT/);
  assert.match(text, /valid JSON only/i);
  for (const key of ['generatedDescription', 'shortDescription', 'reasoningSummary', 'finalDisposition', 'blockingIssues', 'titleAction', 'titleSegments', 'titleReviewReason', 'titleReviewNotes']) {
    assert.match(text, new RegExp(key));
  }
  assert.match(text, /80 characters.*hard maximum/i);
  assert.doesNotMatch(text, /65 characters.*target/i);
  assert.match(text, /AI has selection priority for the Year \/ Year Range segment/i);
  assert.match(text, /follow the selectedTitleStructure segments strictly/i);
  assert.match(text, /do not keep raw fitment wording/i);
  assert.doesNotMatch(text, /resolved authoritative year or yearRange/i);
  assert.doesNotMatch(text, /13-15/);
});

test('v5 prompt distinguishes optional specialized details from expected unresolved fitment', () => {
  const engine = buildTitleOptimizationRuntimePrompt(buildInputs({
    IPN: '300-09186C',
    'Category Name': 'Engine',
    'Item Specifics': JSON.stringify({ 'C:Brand': 'Honda', 'C:Part': 'Engine', Series: '300 Series' })
  }));
  const text = engine.userPayload.titlePolicy.instructions.join(' ');
  assert.match(text, /engine size.*engine code.*VIN/i);
  assert.match(text, /non-applicable.*safe.*optional/i);
  assert.match(text, /expected.*material.*Required engine fitment missing/i);
  assert.match(text, /transmission code.*Transmission code cannot be verified/i);
  assert.match(text, /do not create review solely because an optional specialized segment is blank/i);
});

test.skip('prompt applies source hierarchy to ordinary existing-title qualifiers without weakening protected claims (legacy segment contract)', () => {
  const inputs = buildInputs();
  const artifact = buildTitleOptimizationRuntimePrompt(inputs);
  const instructions = artifact.userPayload.titlePolicy.instructions.join(' ');

  assert.match(instructions, /every explicit.*existing-title qualifier/i);
  assert.match(instructions, /production date|build date/i);
  assert.match(instructions, /INCLUDED.*SAFE_TO_OMIT.*BLOCKING.*NOT_APPLICABLE/i);
  assert.match(instructions, /explicitQualifierDecisions.*every.*explicitExistingTitleQualifiers/i);
  assert.match(instructions, /ordinary existing-title detail.*own supplied title evidence.*no stronger source contradicts/i);
  assert.match(instructions, /lack of repetition.*another source.*not.*contradiction/i);
  assert.match(instructions, /higher-priority.*contradicts.*higher-priority value wins/i);
  assert.doesNotMatch(instructions, /material existing-title qualifier requires corroborating supplied evidence/i);
  assert.match(instructions, /existing title alone cannot.*Manufacturer Part Number|Manufacturer Part Number.*existing title alone cannot/i);
  assert.match(instructions, /Restricted claims require direct supplied evidence/i);
  assert.match(instructions, /description.*title.*same evidence/i);
  assert.match(instructions, /do not assert.*description.*unverified/i);
  assert.match(instructions, /do not invent.*included components.*exclusions.*warranty.*condition/i);
  assert.match(instructions, /condition words.*Used.*New.*Rebuilt.*Remanufactured.*explicit supplied evidence/i);
});

test.skip('prompt requires a minimal sufficient title and incremental optional-segment budgeting (legacy segment contract)', () => {
  const artifact = buildTitleOptimizationRuntimePrompt(buildInputs());
  const instructions = artifact.userPayload.titlePolicy.instructions.join(' ');
  const planning = artifact.userPayload.titlePolicy.titlePlanning;

  assert.match(instructions, /minimal sufficient title/i);
  assert.match(instructions, /verified.*alone.*not.*reason.*include|verified does not make a fact required/i);
  assert.match(instructions, /add.*optional.*one at a time.*recount/i);
  assert.match(instructions, /stop adding.*80/i);
  assert.match(instructions, /across all.*segments.*duplicate/i);
  assert.equal(planning.strategy, 'required-first-budgeted-optionals');
  assert.equal(planning.maximumOptionalFacts, null);
  assert.equal(planning.runtimeRemovalIsFallbackOnly, true);
  assert.equal(planning.optionalFactRequirements.verified, true);
  assert.equal(planning.optionalFactRequirements.applicableToSelectedListing, true);
  assert.equal(planning.optionalFactRequirements.buyerValue, true);
  assert.equal(planning.optionalFactRequirements.nonredundant, true);
  assert.equal(planning.optionalFactRequirements.fitsRemainingBudget, true);
  assert.equal(planning.optionalFactPriority.verifiedSourceTitlePresence, 'preferred');
  assert.match(instructions, /no fixed maximum number of optional facts/i);
  assert.match(instructions, /runtime removal.*defensive fallback/i);
  assert.match(instructions, /do not select.*merely because.*available/i);
  assert.match(instructions, /verified.*does not make.*required/i);
  assert.match(instructions, /source-title.*configured source priority|source-title.*configured lower authority/i);
  assert.match(instructions, /candidates from stronger supplied sources remain eligible/i);
  assert.match(instructions, /repeat a year only.*scopes.*qualifier.*same.*unit/i);
  const instructionCharacters = JSON.stringify(artifact.userPayload.titlePolicy.instructions).length;
  assert.ok(instructionCharacters < 27000,
    `executable workflow should not retain overlapping legacy budgeting instructions (${instructionCharacters} chars)`);
  assert.equal(artifact.userPayload.titlePolicy.instructions.filter(item =>
    /runtime removal.*defensive fallback/i.test(item)).length, 1);
});

test('prompt requires atomic required and optional classification by omission impact', () => {
  const artifact = buildTitleOptimizationRuntimePrompt(buildInputs());
  const instructions = artifact.userPayload.titlePolicy.instructions.join(' ');
  const classification = artifact.userPayload.titlePolicy.factClassification;

  assert.equal(classification.verificationEstablishesEligibilityNotNecessity, true);
  assert.equal(classification.splitCompositeEvidenceIntoAtomicFacts, true);
  assert.equal(classification.requiredOnlyWhenOmissionChangesIdentityOrCompatibility, true);
  assert.equal(classification.safeOptionalOmissionsAllowed, true);
  assert.equal(classification.supportedBuyerSelectionDetailsCheckedAgainstFinalTitle, true);
  assert.match(instructions, /split.*combined.*feature.*smallest meaningful.*facts/i);
  assert.match(instructions, /do not mark.*entire.*feature bundle.*required/i);
  assert.match(instructions, /navigation.*RA4.*8\.4.*touchscreen.*Bluetooth/i);
  assert.match(instructions, /classify each.*independently/i);
  assert.match(instructions, /verified.*eligible.*not.*mandatory/i);
  assert.match(instructions, /required only when omission.*misidentify.*materially.*compatibility/i);
  assert.match(instructions, /optional omitted.*must not.*Needs Review/i);
  assert.match(instructions, /Verification alone does not make a fact required/i);
  assert.doesNotMatch(instructions, /existing title.*supported carry-forward evidence.*no stronger source contradicts/i);
});

test.skip('prompt prevents common fitment facts and MPN from displacing variant-specific restrictions (legacy segment contract)', () => {
  const artifact = buildTitleOptimizationRuntimePrompt(buildInputs());
  const instructions = artifact.userPayload.titlePolicy.instructions.join(' ');

  assert.match(instructions, /do not claim a qualifier is shared unless every selected application supports it/i);
  assert.match(instructions, /materialRestrictions.*every distinct qualifier.*selected advertised scope/i);
  assert.match(instructions, /MPN.*never.*displace.*fitment qualifier/i);
  assert.match(instructions, /selected year or year range.*shared by every.*application/i);
  assert.match(instructions, /single year.*only applications.*cover.*year/i);
  assert.match(instructions, /never concatenate.*variant-specific.*phrases/i);
  assert.match(instructions, /fitmentRowAssessments.*authoritative selected-application set/i);
  assert.match(instructions, /appliesToAdvertisedTitle=true.*stronger supplied item-specific evidence/i);
});

test('serializes resolved evidence, conflicts, title-authority partFitment, and no-degrade context', () => {
  const artifact = buildTitleOptimizationRuntimePrompt(buildInputs());
  const titlePolicy = artifact.userPayload.titlePolicy;
  const listing = artifact.userPayload.resolvedListing;

  assert.equal(listing.authoritativeValues.brandMake.value, 'Honda');
  assert.equal(listing.authoritativeValues.brandMake.source, 'itemSpecifics');
  assert.equal(listing.supportingAndConflictingEvidence.brandMake.conflicts[0].value, 'Toyota');
  assert.equal(listing.titleEvidence.partFitment.value, 'Fits 2011 Honda Accord from donor vehicle');
  assert.equal(listing.titleEvidence.partFitment.titleIdentityAllowed, true);
  assert.equal(listing.missing.includes('year'), false);
  assert.equal(artifact.userPayload.existingTitle.currentTitle, '2011 Honda Door Mirror 00123');
  assert.equal(artifact.userPayload.existingTitle.finalNoDegradeDecisionInThisPhase, false);
  assert.match(JSON.stringify(titlePolicy), /Part Fitment is title evidence/i);
});

test.skip('AI payload prefers exact reuse only after checking the current title against all applicable rules (legacy segment contract)', () => {
  const artifact = buildTitleOptimizationRuntimePrompt(buildInputs());
  const instructions = artifact.userPayload.titlePolicy.instructions.join(' ');

  assert.equal(artifact.userPayload.existingTitle.currentTitle, '2011 Honda Door Mirror 00123');
  assert.match(instructions, /audit the existing title before drafting/i);
  assert.match(instructions, /retain a compliant title byte-for-byte/i);
  assert.match(instructions, /selectedTitleStructure/i);
  assert.match(instructions, /every applicable UI rule/i);
  assert.match(instructions, /80.character.*SKU/i);
  assert.match(instructions, /do not rewrite.*cosmetic/i);
  assert.match(instructions, /otherwise use REWRITE/i);
  assert.match(instructions, /Retaining still requires generatedDescription and shortDescription/i);
  assert.match(instructions, /product identity.*existing title.*titleSegments/i);
  assert.match(instructions, /literal JavaScript-style character count/i);
  assert.match(instructions, /generic.*Features.*optional evidence/i);
  assert.match(instructions, /build.date.*cutoff.*year/i);
  assert.match(instructions, /currentTitleYearFallback.*Part Fitment.*unavailable/i);
  assert.match(instructions, /final audit.*assembled title/i);
});

test.skip('AI repairs an evidence-supported missing qualifier before its single final response (legacy segment contract)', () => {
  const artifact = buildTitleOptimizationRuntimePrompt(buildInputs());
  const instructions = artifact.userPayload.titlePolicy.instructions.join(' ');

  assert.match(instructions, /include it with concise supported wording/i);
  assert.match(instructions, /return every required editable segment/i);
  assert.match(instructions, /return evidenceIds and exact scope/i);
  assert.match(instructions, /SAFE_TO_OMIT means omission does not change buyer selection/i);
  assert.match(instructions, /BLOCKING is reserved for a genuine unresolved advertised-scope conflict/i);
  assert.match(instructions, /assemble the exact segment values plus SKU internally/i);
  assert.match(instructions, /Return Needs Review only for.*genuine unresolved material conflict/i);
  assert.match(instructions, /every factual description claim must agree with selected evidence and the assembled title/i);
});

test('generic Features remain visible to AI without becoming a required title segment', () => {
  const { runtimeSnapshot, listingResolution, applicableRules } = buildInputs({
    'Item Specifics': JSON.stringify({ 'C:Brand': 'Honda', Features: 'Easy Installation' })
  });
  const prompt = buildTitleOptimizationRuntimePrompt({ runtimeSnapshot, listingResolution, applicableRules });
  assert.equal(prompt.userPayload.resolvedListing.authoritativeValues.keyFitmentDetail, undefined);
  assert.ok(prompt.userPayload.resolvedListing.categoryPriorityEvidenceSources.some(item =>
    item.source === 'Item Specifics:Features' && item.evidence === 'Easy Installation'));
  assert.match(prompt.userPayload.titlePolicy.instructions.join(' '),
    /Item Specifics.*evidence candidate.*not automatic title content/i);
});

test('V3 budgets remaining space for supported buyer-useful identity details', () => {
  const artifact = buildTitleOptimizationRuntimePrompt(buildInputs());
  const instructions = artifact.userPayload.titlePolicy.instructions.join(' ');

  assert.match(instructions, /maximize buyer-useful information/i);
  assert.match(instructions, /engine size.*engine code.*transmission type.*production restriction/i);
  assert.match(instructions, /LOWER_BUYER_VALUE.*specific supported reason/i);
  assert.match(instructions, /do not return an intentionally sparse title/i);
  assert.match(instructions, /verified MPN.*remaining space/i);
});

test('serialized V3 request gives the model ownership of year groups, SKU and length reduction', () => {
  const payload = JSON.parse(JSON.stringify(buildTitleOptimizationRuntimePrompt(buildInputs()).userPayload));
  const policy = payload.titlePolicy;
  assert.equal(policy.titlePlanning.runtimeRewritesOverlengthTitle, false);
  assert.equal(policy.segmentContract.runtimeRenderedKeys, undefined);
  assert.doesNotMatch(JSON.stringify(policy.segmentContract), /runtime places|only the selected year or continuous/i);
  assert.equal(payload.outputContract.singleTitleBody, true);
  assert.equal(Object.hasOwn(payload.outputContract, 'singleFinalTitle'), false);
});

test('specific supported product identity outranks a broad category label', () => {
  const inputs = buildInputs();
  inputs.listingResolution.normalized.fields.existingTitle.value =
    '2010 Volkswagen Golf Automatic Headlight Dimmer 1568947';
  inputs.listingResolution.resolved.fields.part = {
    field: 'part',
    candidates: [
      { source: 'currentEbay', value: 'Automatic Headlight Dimmer', priority: 2 },
      { source: 'categoryConditions', value: 'Other Starters, Alternators, ECUs & Wiring', priority: 4 }
    ],
    conflicts: [],
    resolvedValue: 'Other Starters, Alternators, ECUs & Wiring',
    resolvedSource: 'categoryConditions',
    missing: false
  };

  const artifact = buildTitleOptimizationRuntimePrompt(inputs);
  const identity = artifact.userPayload.requiredDecisionCoverage.productIdentityEvidence;
  const instructions = artifact.userPayload.titlePolicy.instructions.join(' ');

  assert.equal(identity.partCandidates[0].specificityRole, 'specific-listing-evidence');
  assert.equal(identity.partCandidates[1].specificityRole, 'broad-category-evidence');
  assert.match(identity.policy, /broad category.*must not replace.*specific supported product identity/i);
  assert.match(instructions, /broad category.*must not replace.*specific supported product identity/i);
});

test.skip('sends title-year fallback and general AI redundancy instructions (legacy segment contract)', () => {
  const inputs = buildInputs();
  inputs.listingResolution.normalized.titleAuthority = {
    partFitment: { value: null, titleAuthority: true },
    titleYearFallback: { value: '2013-2015', source: 'currentEbay', fallbackOnly: true },
    importantExistingTitleDetails: [
      { key: 'bodyStyle', value: 'Coupe', acceptedValues: ['Coupe'] },
      { key: 'emissions', value: 'Federal Emissions', acceptedValues: ['Federal Emissions', 'Federal'] }
    ]
  };

  const artifact = buildTitleOptimizationRuntimePrompt(inputs);
  const evidence = artifact.userPayload.resolvedListing.titleEvidence;
  const text = JSON.stringify(artifact.userPayload);

  assert.equal(evidence.partFitment.value, null);
  assert.equal(evidence.currentTitleYearFallback.value, '2013-2015');
  assert.equal(evidence.currentTitleYearFallback.useOnlyWhenPartFitmentUnavailable, true);
  assert.equal(evidence.importantExistingTitleDetails, undefined);
  assert.match(text, /Preserve a useful non-conflicting existing-title detail/i);
  assert.match(text, /remove duplicate wording, optional enrichment, and optional MPN/i);
  assert.match(text, /configured order and appends the verified SKU once/i);
  assert.match(text, /Final audit title and descriptions together/i);
  assert.match(text, /literal JavaScript-style character count/i);
  assert.match(text, /Allocate space to supported vehicle identity, product identity, and material qualifiers/i);
  assert.equal(artifact.userPayload.outputContract.requiredJsonKeys.includes('detailAssessment'), false);
});

test('sends every resolved client-critical fitment field as authoritative evidence', () => {
  const inputs = buildInputs();
  const values = {
    engineDisplacement: '2.4L', engineCode: 'K24W1', transmissionCode: 'CVT2',
    drivetrain: 'FWD', transmissionSpeedType: '6-Speed', vinIdentifier: 'VIN 1',
    illumination: 'Illuminated', paintCode: 'NH731P', trim: 'EX-L', lightingTechnology: 'LED'
  };
  for (const [field, value] of Object.entries(values)) {
    inputs.listingResolution.resolved.fields[field] = {
      field, resolvedValue: value, resolvedSource: 'itemSpecifics', candidates: [], conflicts: [], missing: false
    };
  }

  const artifact = buildTitleOptimizationRuntimePrompt(inputs);
  for (const [field, value] of Object.entries(values)) {
    assert.equal(artifact.userPayload.resolvedListing.authoritativeValues[field].value, value);
    assert.equal(artifact.userPayload.resolvedListing.supportingAndConflictingEvidence[field].deterministicWinner, 'itemSpecifics');
  }
});

test.skip('treats a structured single year as evidence while AI selects a supported fitment range (legacy segment contract)', () => {
  const inputs = buildInputs();
  inputs.listingResolution.resolved.fields.year = {
    field: 'year',
    candidates: [{ source: 'otherStructuredFields', value: '2011', priority: 7 }],
    conflicts: [],
    resolvedValue: '2011',
    resolvedSource: 'otherStructuredFields',
    missing: false
  };

  const artifact = buildTitleOptimizationRuntimePrompt(inputs);
  const listing = artifact.userPayload.resolvedListing;
  const text = JSON.stringify(artifact.userPayload);

  assert.equal(listing.authoritativeValues.year, undefined);
  assert.equal(listing.supportingAndConflictingEvidence.year.deterministicWinner, 'otherStructuredFields');
  assert.equal(listing.supportingAndConflictingEvidence.year.aiMayOverrideWinner, true);
  assert.match(text, /single structured year is evidence/i);
  assert.match(text, /advertised application/i);
  assert.match(text, /cite.*supporting/i);
  assert.match(text, /adjacent/i);
  assert.match(text, /evaluate each original clause in sourceRows/i);
  assert.match(text, /donor year alone cannot select or narrow/i);
  assert.match(text, /scope build-date cutoffs.*to their exact rows, years, and variants/i);
  assert.match(text, /do not drop verified advertised years/i);
  assert.match(text, /put every selected eligible\/source row ID in evidenceIds/i);
  assert.match(text, /build-date cutoffs, VIN splits, engines, transmissions, body styles, trims, cab\/door variants/i);
  assert.match(text, /malformed, impossible, or internally inconsistent/i);
  assert.match(text, /no truthful title preserving material details can fit within 80 characters/i);
  assert.match(text, /include a shared material qualifier with concise supported wording/i);
  assert.match(text, /always remove optional MPN before material qualifiers/i);
  assert.equal(listing.titleFitmentCandidates.decisionPolicy.owner, 'AI');
  assert.deepEqual(listing.titleFitmentCandidates.decisionPolicy.allowedOutcomes, [
    'COMBINE_COMPATIBLE_CONTINUOUS_ROWS',
    'UNRESOLVED_MATERIAL_QUALIFIER_CONFLICT'
  ]);
  assert.match(text, /ordinary compatibility rows/i);
  assert.match(text, /genuine contradiction/i);
});

test('separates an advertised Fits range from a single structured year and preserves it only when supported', () => {
  const inputs = buildInputs({
    'Item Title': 'Door Switch Fits 07-12 ALTIMA 1588507',
    'C:Brand': 'Nissan',
    'Item Specifics': JSON.stringify({ 'C:Brand': 'Nissan', 'C:Model': 'Altima' })
  });
  inputs.listingResolution.normalized.fields.existingTitle.value = 'Door Switch Fits 07-12 ALTIMA 1588507';
  inputs.listingResolution.normalized.titleAuthority.partFitment.value =
    'Fits 2007-2009 Nissan Altima Door Switch; Fits 2010-2012 Nissan Altima Door Switch';
  inputs.listingResolution.resolved.fields.year = {
    field: 'year', candidates: [], conflicts: [], resolvedValue: '2009',
    resolvedSource: 'currentEbay', missing: false
  };
  inputs.listingResolution.resolved.fields.brandMake = {
    field: 'brandMake', candidates: [], conflicts: [], resolvedValue: 'Nissan',
    resolvedSource: 'itemSpecifics', missing: false
  };
  inputs.listingResolution.resolved.fields.model = {
    field: 'model', candidates: [], conflicts: [], resolvedValue: 'Altima',
    resolvedSource: 'itemSpecifics', missing: false
  };

  const artifact = buildTitleOptimizationRuntimePrompt(inputs);
  const selection = artifact.userPayload.resolvedListing.titleFitmentCandidates;
  const prompt = artifact.userPayload.titlePolicy.instructions.join(' ');

  assert.equal(selection.advertisedApplicationHint.yearRange, '2007-2012');
  assert.equal(selection.advertisedApplicationHint.role, 'advertised-compatibility');
  assert.equal(selection.advertisedApplicationHint.source, 'existingTitle Fits application');
  assert.equal(selection.selectionFacts.year, 2009);
  assert.equal(selection.eligibleCandidates.length, 2);
  assert.match(selection.decisionPolicy.instruction, /preserve.*complete.*range.*continuously support/i);
  assert.match(selection.decisionPolicy.instruction, /do not narrow.*donor year/i);
  assert.equal(selection.advertisedYearScope.yearRange, '2007-2012');
  assert.match(prompt, /text after Fits is advertised fitment/i);
  assert.match(prompt, /preserve the existing advertised vehicle and year scope/i);
  assert.match(prompt, /never bridge unsupported gaps.*expand to unrelated applications/i);
});

test('keeps distinct fitment applications ambiguous even when donor facts match one candidate', () => {
  const inputs = buildInputs();
  inputs.listingResolution.resolved.fields.year = {
    field: 'year', candidates: [], conflicts: [], resolvedValue: '2005',
    resolvedSource: 'otherStructuredFields', missing: false
  };
  inputs.listingResolution.resolved.fields.brandMake = {
    field: 'brandMake', candidates: [], conflicts: [], resolvedValue: 'Hyundai',
    resolvedSource: 'itemSpecifics', missing: false
  };
  inputs.listingResolution.resolved.fields.model = {
    field: 'model', candidates: [], conflicts: [], resolvedValue: 'Accent',
    resolvedSource: 'itemSpecifics', missing: false
  };
  inputs.listingResolution.normalized.titleAuthority.partFitment.value =
    'Fits 2001-2005 Hyundai Accent throttle body 1.6L DOHC; 2006 Hyundai Accent throttle body 1.6L DOHC Canada market hatchback 3-door; 2006 Hyundai Accent throttle body 1.6L DOHC Canada market hatchback 5-door';

  const artifact = buildTitleOptimizationRuntimePrompt(inputs);
  const selection = artifact.userPayload.resolvedListing.titleFitmentCandidates;

  assert.equal(selection.status, 'MULTIPLE_DISTINCT_APPLICATIONS');
  assert.equal(selection.resolution, 'AMBIGUOUS');
  assert.equal(selection.candidates.length, 2);
  assert.equal(selection.distinctApplications.length, 2);
  assert.equal(selection.candidates[0].id, 'title-fitment-001');
  assert.match(selection.candidates[0].evidence, /2001-2005 Hyundai Accent/);
  assert.match(JSON.stringify(selection.candidates), /2006 Hyundai Accent/);
  assert.match(selection.candidates[1].evidence, /hatchback 3-door/);
  assert.match(selection.candidates[1].evidence, /hatchback 5-door/);
  assert.deepEqual(selection.selectionFacts.appliedFilters, []);
});

test('keeps separate fitment candidates when trusted data cannot safely narrow them', () => {
  const inputs = buildInputs();
  inputs.listingResolution.resolved.fields.year = {
    field: 'year', candidates: [], conflicts: [], resolvedValue: null,
    resolvedSource: null, missing: true
  };
  inputs.listingResolution.normalized.titleAuthority.partFitment.value =
    'Fits 2001-2005 Hyundai Accent throttle body; 2006 Hyundai Accent hatchback 3-door';

  const selection = buildTitleOptimizationRuntimePrompt(inputs).userPayload.resolvedListing.titleFitmentCandidates;

  assert.equal(selection.status, 'MULTIPLE_DISTINCT_APPLICATIONS');
  assert.equal(selection.resolution, 'AMBIGUOUS');
  assert.equal(selection.candidates.length, 2);
  assert.notEqual(selection.candidates[0].id, selection.candidates[1].id);
});

test('newline-delimited fitment rows keep independent year-scoped evidence', () => {
  const inputs = buildInputs({ 'Item Title': '2014 Nissan Starter Fits 08-15 ROGUE 1234567' });
  inputs.listingResolution.normalized.fields.existingTitle.value =
    '2014 Nissan Starter Fits 08-15 ROGUE 1234567';
  inputs.listingResolution.normalized.titleAuthority.partFitment.value =
    '2008-2013 Nissan Rogue Starter\n2014-2015 Nissan Rogue Starter VIN J';
  const selection = buildTitleOptimizationRuntimePrompt(inputs).userPayload.resolvedListing.titleFitmentCandidates;
  assert.deepEqual(selection.eligibleCandidates.map(row => [row.startYear, row.endYear]), [
    [2008, 2013], [2014, 2015]
  ]);
});

test('restricts eligible fitment candidates to the application advertised after Fits', () => {
  const inputs = buildInputs({
    'Item Title': '2008 Jeep Liberty Starter Motor Fits 07-09 NITRO 04801292AC 1589513'
  });
  inputs.listingResolution.resolved.fields.year = {
    field: 'year', candidates: [], conflicts: [], resolvedValue: '2008',
    resolvedSource: 'otherStructuredFields', missing: false
  };
  inputs.listingResolution.resolved.fields.brandMake = {
    field: 'brandMake', candidates: [], conflicts: [], resolvedValue: 'Jeep',
    resolvedSource: 'itemSpecifics', missing: false
  };
  inputs.listingResolution.resolved.fields.model = {
    field: 'model', candidates: [], conflicts: [], resolvedValue: 'Liberty',
    resolvedSource: 'currentEbay', missing: false
  };
  inputs.listingResolution.normalized.fields.existingTitle.value =
    '2008 Jeep Liberty Starter Motor Fits 07-09 NITRO 04801292AC 1589513';
  inputs.listingResolution.normalized.titleAuthority.partFitment.value =
    '2007-2009 Dodge Nitro Starter Motor 3.7L; 2008-2012 Jeep Liberty Starter Motor 3.7L';

  const selection = buildTitleOptimizationRuntimePrompt(inputs).userPayload.resolvedListing.titleFitmentCandidates;

  assert.equal(selection.advertisedApplicationHint.modelText, 'NITRO');
  assert.equal(selection.selectionBasis, 'EXISTING_TITLE_FITS_APPLICATION');
  assert.equal(selection.eligibleCandidates.length, 1);
  assert.match(selection.eligibleCandidates[0].evidence, /Dodge Nitro/i);
  assert.doesNotMatch(selection.eligibleCandidates[0].evidence, /Jeep Liberty/i);
});

test('a title without Fits keeps its advertised model instead of switching to another compatible model', () => {
  const inputs = buildInputs({ 'Item Title': '1998-2005 Lexus GS300 Right Tail Light 1056292' });
  inputs.listingResolution.resolved.fields.model = {
    field: 'model', resolvedValue: 'GS300', resolvedSource: 'currentEbay', conflicts: [], missing: false
  };
  inputs.listingResolution.normalized.fields.existingTitle.value =
    '1998-2005 Lexus GS300 Right Tail Light 1056292';
  inputs.listingResolution.normalized.titleAuthority.partFitment.value =
    '1998-2005 Lexus GS300 right decklid tail light; 1998-2000 Lexus GS400 right decklid tail light';

  const selection = buildTitleOptimizationRuntimePrompt(inputs).userPayload.resolvedListing.titleFitmentCandidates;
  assert.equal(selection.selectionBasis, 'EXISTING_TITLE_MODEL_APPLICATION');
  assert.deepEqual(selection.eligibleCandidates.map(row => row.evidence), [
    '1998-2005 Lexus GS300 right decklid tail light'
  ]);
});

test('a no-Fits title identifies its unique advertised model even without a mapped model field', () => {
  const inputs = buildInputs({ 'Item Title': '1998-2005 Lexus GS300 Right Tail Light 1056292' });
  inputs.listingResolution.normalized.fields.existingTitle.value =
    '1998-2005 Lexus GS300 Right Tail Light 1056292';
  inputs.listingResolution.normalized.titleAuthority.partFitment.value =
    '1998-2005 Lexus GS300 right decklid tail light; 1998-2000 Lexus GS400 right decklid tail light';

  const selection = buildTitleOptimizationRuntimePrompt(inputs).userPayload.resolvedListing.titleFitmentCandidates;
  assert.equal(selection.selectionBasis, 'EXISTING_TITLE_MODEL_APPLICATION');
  assert.deepEqual(selection.eligibleCandidates.map(row => row.evidence), [
    '1998-2005 Lexus GS300 right decklid tail light'
  ]);
});

test('a short model name does not automatically select a longer distinct model', () => {
  const inputs = buildInputs({ 'Item Title': '2002 Ford Explorer Left Tail Light 382223' });
  inputs.listingResolution.normalized.fields.existingTitle.value =
    '2002 Ford Explorer Left Tail Light 382223';
  inputs.listingResolution.normalized.titleAuthority.partFitment.value =
    '2001-2005 Ford Explorer Sport Trac left tail light; 2001-2005 Ford Taurus left tail light';

  const selection = buildTitleOptimizationRuntimePrompt(inputs).userPayload.resolvedListing.titleFitmentCandidates;
  assert.equal(selection.selectionBasis, 'AI_APPLICATION_SELECTION');
  assert.equal(selection.eligibleCandidates.length, 2);
});

test('an unmatched advertised model is left for AI assessment without discarding source rows', () => {
  const inputs = buildInputs({ 'Item Title': '1998-2005 Lexus GS300 Right Tail Light 1056292' });
  inputs.listingResolution.resolved.fields.model = {
    field: 'model', resolvedValue: 'GS300', resolvedSource: 'currentEbay', conflicts: [], missing: false
  };
  inputs.listingResolution.normalized.fields.existingTitle.value =
    '1998-2005 Lexus GS300 Right Tail Light 1056292';
  inputs.listingResolution.normalized.titleAuthority.partFitment.value =
    '1998-2000 Lexus GS400 right decklid tail light';

  const selection = buildTitleOptimizationRuntimePrompt(inputs).userPayload.resolvedListing.titleFitmentCandidates;
  assert.equal(selection.selectionBasis, 'EXISTING_TITLE_MODEL_APPLICATION_UNMATCHED');
  assert.equal(selection.resolution, 'AI_SELECTION_REQUIRED');
  assert.equal(selection.eligibleCandidates.length, 1);
});

test('advertised application selection supports alphanumeric and multiword models', () => {
  const inputs = buildInputs({
    'Item Title': '2011 Lexus IS250 Starter Motor Fits 06-17 LEXUS IS350 2810031071 1591344'
  });
  inputs.listingResolution.normalized.fields.existingTitle.value =
    '2011 Lexus IS250 Starter Motor Fits 06-17 LEXUS IS350 2810031071 1591344';
  inputs.listingResolution.normalized.titleAuthority.partFitment.value =
    '2006-2017 Lexus IS350 Starter Motor; 2006-2015 Lexus IS250 Starter Motor';

  const selection = buildTitleOptimizationRuntimePrompt(inputs).userPayload.resolvedListing.titleFitmentCandidates;

  assert.equal(selection.advertisedApplicationHint.modelText, 'LEXUS IS350');
  assert.deepEqual(selection.eligibleCandidates.map(item => item.evidence), [
    '2006-2017 Lexus IS350 Starter Motor'
  ]);
});

test('advertised multiword model does not match a different model sharing its last word', () => {
  const inputs = buildInputs({ 'Item Title': '2008 Ford Starter Fits 08-10 TAURUS X 1234567' });
  inputs.listingResolution.normalized.fields.existingTitle.value =
    '2008 Ford Starter Fits 08-10 TAURUS X 1234567';
  inputs.listingResolution.normalized.titleAuthority.partFitment.value =
    '2008-2010 Ford Taurus X Starter; 2008-2010 Ford Model X Starter';
  const selection = buildTitleOptimizationRuntimePrompt(inputs).userPayload.resolvedListing.titleFitmentCandidates;
  assert.deepEqual(selection.eligibleCandidates.map(item => item.evidence), [
    '2008-2010 Ford Taurus X Starter'
  ]);
});

test('advertised model matches equivalent letter-number spacing without matching other models', () => {
  const inputs = buildInputs({ 'Item Title': '2011 Mazda Cluster Fits 10-11 MAZDA3 1234567' });
  inputs.listingResolution.normalized.fields.existingTitle.value =
    '2011 Mazda Cluster Fits 10-11 MAZDA3 1234567';
  inputs.listingResolution.normalized.titleAuthority.partFitment.value =
    '2010-2011 Mazda 3 Instrument Cluster; 2010-2011 Mazda 6 Instrument Cluster';
  const selection = buildTitleOptimizationRuntimePrompt(inputs).userPayload.resolvedListing.titleFitmentCandidates;
  assert.deepEqual(selection.eligibleCandidates.map(row => row.evidence), [
    '2010-2011 Mazda 3 Instrument Cluster'
  ]);
});

test('advertised application matching ignores trailing product qualifiers', () => {
  const inputs = buildInputs({
    'Item Title': '2011 Hyundai Alternator Fits 11-13 SONATA 110A 373002G150 1589899'
  });
  inputs.listingResolution.normalized.fields.existingTitle.value =
    '2011 Hyundai Alternator Fits 11-13 SONATA 110A 373002G150 1589899';
  inputs.listingResolution.normalized.titleAuthority.partFitment.value =
    '2011-2013 Hyundai Sonata Alternator VIN C; 2011-2013 Hyundai Elantra Alternator';

  const selection = buildTitleOptimizationRuntimePrompt(inputs).userPayload.resolvedListing.titleFitmentCandidates;

  assert.equal(selection.advertisedApplicationHint.modelText, 'SONATA');
  assert.deepEqual(selection.eligibleCandidates.map(item => item.evidence), [
    '2011-2013 Hyundai Sonata Alternator VIN C'
  ]);
});

test('unmatched advertised application retains its hint while exposing rows for AI assessment', () => {
  const inputs = buildInputs({
    'Item Title': '2008 Jeep Liberty Starter Motor Fits 07-09 NITRO 1589513'
  });
  inputs.listingResolution.normalized.fields.existingTitle.value =
    '2008 Jeep Liberty Starter Motor Fits 07-09 NITRO 1589513';
  inputs.listingResolution.normalized.titleAuthority.partFitment.value =
    '2008-2012 Jeep Liberty Starter Motor 3.7L';

  const selection = buildTitleOptimizationRuntimePrompt(inputs).userPayload.resolvedListing.titleFitmentCandidates;

  assert.equal(selection.selectionBasis, 'EXISTING_TITLE_FITS_APPLICATION_UNMATCHED');
  assert.equal(selection.status, 'ADVERTISED_APPLICATION_REQUIRES_NORMALIZATION');
  assert.equal(selection.resolution, 'AI_SELECTION_REQUIRED');
  assert.equal(selection.advertisedApplicationHint.modelText, 'NITRO');
  assert.equal(selection.eligibleCandidates.length, 1);
});

test('collapses equivalent duplicate fitment clauses into one unambiguous application', () => {
  const inputs = buildInputs();
  inputs.listingResolution.normalized.titleAuthority.partFitment.value =
    'Fits 2011-2014 Hyundai Sonata Sedan; 2011 - 2014 HYUNDAI SONATA sedan.';

  const selection = buildTitleOptimizationRuntimePrompt(inputs).userPayload.resolvedListing.titleFitmentCandidates;

  assert.equal(selection.status, 'ONE_DISTINCT_APPLICATION');
  assert.equal(selection.resolution, 'UNAMBIGUOUS');
  assert.equal(selection.candidates.length, 1);
  assert.equal(selection.distinctApplications.length, 1);
  assert.match(selection.candidates[0].evidence, /2011-2014 Hyundai Sonata Sedan/);
});

test('collapses same vehicle and year fitment variants into one title application', () => {
  const inputs = buildInputs();
  inputs.listingResolution.resolved.fields.year = {
    field: 'year', candidates: [], conflicts: [], resolvedValue: '2009',
    resolvedSource: 'otherStructuredFields', missing: false
  };
  inputs.listingResolution.resolved.fields.brandMake = {
    field: 'brandMake', candidates: [], conflicts: [], resolvedValue: 'Nissan',
    resolvedSource: 'itemSpecifics', missing: false
  };
  inputs.listingResolution.resolved.fields.model = {
    field: 'model', candidates: [], conflicts: [], resolvedValue: 'Altima',
    resolvedSource: 'itemSpecifics', missing: false
  };
  inputs.listingResolution.normalized.titleAuthority.partFitment.value =
    'Fits 2009 Nissan Altima Air Bag front center console Sedan Base; ' +
    '2009 Nissan Altima Air Bag front center console Sedan S; ' +
    '2009 Nissan Altima Air Bag front center console Sedan SE; ' +
    '2009 Nissan Altima Air Bag front center console Sedan SL';

  const selection = buildTitleOptimizationRuntimePrompt(inputs).userPayload.resolvedListing.titleFitmentCandidates;

  assert.equal(selection.status, 'ONE_DISTINCT_APPLICATION');
  assert.equal(selection.resolution, 'UNAMBIGUOUS');
  assert.equal(selection.candidates.length, 1);
  assert.equal(selection.candidates[0].startYear, 2009);
  assert.equal(selection.candidates[0].endYear, 2009);
  assert.equal(selection.candidates[0].variantEvidence.length, 4);
  assert.deepEqual(selection.candidates[0].sourceRows.map(row => row.id), [
    'title-fitment-001', 'title-fitment-002', 'title-fitment-003', 'title-fitment-004'
  ]);
  assert.match(selection.candidates[0].sourceRows[0].evidence, /Sedan Base/);
  assert.match(selection.candidates[0].sourceRows[3].evidence, /Sedan SL/);
  assert.match(selection.candidates[0].evidence, /Sedan Base/);
  assert.match(selection.candidates[0].evidence, /Sedan SL/);
});

test('fitment instructions compare original application rows without treating variant alternatives as cumulative restrictions', () => {
  const artifact = buildTitleOptimizationRuntimePrompt(buildInputs());
  const instructions = artifact.userPayload.titlePolicy.instructions.join(' ');

  assert.match(instructions, /inspect every original clause in titleFitmentCandidates.sourceRows/i);
  assert.match(instructions, /separate clauses are alternative variants and are not automatically cumulative/i);
  assert.match(instructions, /finalDisposition is the single semantic status/i);
  assert.match(instructions, /TITLE_REQUIRED include concise supported wording/i);
});

test('requires make and model to come from the same selected application', () => {
  const inputs = buildInputs({
    'Item Title': '2004 Ford Truck Explorer Speedometer 12345',
    'C:Brand': 'Ford Truck',
    'Item Specifics': JSON.stringify({ 'C:Brand': 'Ford Truck', 'C:Model': 'Explorer' })
  });
  const artifact = buildTitleOptimizationRuntimePrompt(inputs);
  const instructions = artifact.userPayload.titlePolicy.instructions.join(' ');

  assert.equal(artifact.userPayload.resolvedListing.authoritativeValues.brandMake.value, 'Ford Truck');
  assert.match(instructions, /make and model together from the same selected advertised application/i);
  assert.match(instructions, /structured brandMake is a source candidate/i);
});

test('requires omission reasons to stay within supplied fitment evidence', () => {
  const artifact = buildTitleOptimizationRuntimePrompt(buildInputs());
  const instructions = artifact.userPayload.titlePolicy.instructions.join(' ');

  assert.match(instructions, /do not justify an omission with general automotive or product knowledge/i);
  assert.match(instructions, /absence of a qualifier from a row is unknown/i);
  assert.match(instructions, /do not claim a qualifier is shared unless every selected application supports it/i);
  assert.match(instructions, /available evidence.*omission.*buyer selection/i);
  assert.match(instructions, /include it truthfully when possible; otherwise return Needs Review/i);
});

test('marks malformed fitment unavailable and requires another supplied source', () => {
  const inputs = buildInputs();
  inputs.listingResolution.normalized.titleAuthority.partFitment.value = 'Fits Hyundai Sonata, years unknown';

  const artifact = buildTitleOptimizationRuntimePrompt(inputs);
  const selection = artifact.userPayload.resolvedListing.titleFitmentCandidates;
  const instructions = JSON.stringify(artifact.userPayload.titlePolicy.instructions);

  assert.equal(selection.resolution, 'UNAVAILABLE');
  assert.deepEqual(selection.distinctApplications, []);
  assert.match(instructions, /cite approved source evidence/i);
});

test('reports impossible calendar dates as material fitment source issues', () => {
  const inputs = buildInputs();
  inputs.listingResolution.normalized.titleAuthority.partFitment.value =
    'Fits 2000-2003 Toyota Tundra master switch; ' +
    '2005 Toyota Tundra master switch, built through 09/31/04';

  const selection = buildTitleOptimizationRuntimePrompt(inputs)
    .userPayload.resolvedListing.titleFitmentCandidates;

  assert.deepEqual(selection.sourceIssues, [{
    code: 'INVALID_FITMENT_DATE',
    value: '09/31/04',
    evidence: '2005 Toyota Tundra master switch, built through 09/31/04',
    message: 'Part Fitment contains an invalid calendar date (09/31/04).'
  }]);
});

test.skip('serializes selected structure, terminology, synonyms, prefix, categories, restricted terms, flags, and system rules only (legacy segment contract)', () => {
  const artifact = buildTitleOptimizationRuntimePrompt(buildInputs());
  const policy = artifact.userPayload.titlePolicy;

  assert.deepEqual(policy.selectedTitleStructure.segments.map(segment => [segment.kind, segment.label]), [
    ['field', 'Part'],
    ['literal', 'with'],
    ['field', 'SKU']
  ]);
  assert.deepEqual(policy.terminologyRules.map(rule => rule.id), ['term-10']);
  assert.deepEqual(policy.synonyms.map(rule => rule.id), ['syn-10']);
  assert.equal(policy.synonymEnrichment.optional, true);
  assert.equal(policy.prefixRule.id, 'prefix-0641');
  assert.deepEqual(policy.categoryRules.map(entry => entry.id), ['cat-mirror', 'cat-prefix']);
  assert.deepEqual(Object.keys(policy.restrictedTerms.groups).sort(), ['must-preserve', 'remove-noise']);
  assert.deepEqual(policy.flagReasons.map(reason => reason.reason), ['Missing verified year', 'Conflicting source data', 'Custom QA Reason']);
  assert.deepEqual(policy.systemRules.map(rule => rule.id), ['SR-01', 'SR-05', 'SR-06', 'SR-07', 'SR-14']);
  assert.doesNotMatch(JSON.stringify(policy), /Disabled|term-disabled/);
  assert.equal(artifact.userPayload.outputContract.requiredJsonKeys.includes('safetyDecision'), false);
  assert.equal(artifact.userPayload.outputContract.requiredJsonKeys.includes('selectedTitleFacts'), false);
  assert.equal(artifact.userPayload.outputContract.requiredJsonKeys.includes('removedTitleDetails'), false);
  assert.match(JSON.stringify(policy.instructions), /Final audit title and descriptions together/i);
  assert.match(JSON.stringify(policy.instructions), /repair contradictions before returning/i);
  assert.match(JSON.stringify(policy.instructions), /Return Needs Review only for/i);
  assert.match(JSON.stringify(policy.instructions), /INCLUDED identifies the concise title wording/i);
  assert.doesNotMatch(JSON.stringify(policy.instructions), /optional_omission|claims array|safeToPublish/i);
});

test.skip('sends optional segment metadata and clear omission rules to the AI (legacy segment contract)', () => {
  const inputs = buildInputs();
  const part = inputs.applicableRules.titleStructure.selected.segments.find(segment => segment.key === 'part');
  part.optional = true;
  const artifact = buildTitleOptimizationRuntimePrompt(inputs);
  const selected = artifact.userPayload.titlePolicy.selectedTitleStructure.segments.find(segment => segment.key === 'part');
  const instructions = artifact.userPayload.titlePolicy.instructions.join(' ');

  assert.equal(selected.optional, true);
  assert.equal(selected.required, false);
  assert.equal(selected.omitIfUnavailable, true);
  assert.match(instructions, /OPTIONAL_SELECTED may use removable=true only when omission is nonmaterial and safe/i);
  assert.match(instructions, /Return every required editable segment/i);
  assert.match(instructions, /OPTIONAL_OMITTED has an empty value/i);
  assert.doesNotMatch(instructions, /Return exactly one titleSegments entry for every configured segment/i);
});

test('omits synonym and prefix instructions when unavailable or unmatched without inventing fallback rules', () => {
  const inputs = buildInputs({ IPN: '777-00001' }, {
    sections: {
      ...snapshot().sections,
      synonyms: section(snapshot().sections.synonyms.items, { enabled: false })
    }
  });
  const artifact = buildTitleOptimizationRuntimePrompt(inputs);

  assert.equal(artifact.userPayload.titlePolicy.synonymEnrichment.enabled, false);
  assert.deepEqual(artifact.userPayload.titlePolicy.synonyms, []);
  assert.equal(artifact.userPayload.titlePolicy.prefixRule, null);
  assert.match(JSON.stringify(artifact.userPayload.warnings), /No matching Prefix Rule/);
});

test('includes 257 prefix rule with SR-06 context without deterministic SKU rewriting', () => {
  const artifact = buildTitleOptimizationRuntimePrompt(buildInputs({
    IPN: '257-12345',
    'Category Name': 'Unmapped',
    'Item Specifics': '{}'
  }));

  assert.equal(artifact.userPayload.titlePolicy.prefixRule.id, 'prefix-257');
  assert.equal(artifact.userPayload.titlePolicy.prefixRule.systemRule.id, 'SR-06');
  assert.equal(artifact.userPayload.titlePolicy.skuGuidance.deterministicRewriteInThisPhase, false);
  assert.match(JSON.stringify(artifact.userPayload.titlePolicy.skuGuidance), /SKU exactly once/i);
});

test.skip('manual override returns title-generation bypass artifact while preserving description boundary (legacy segment contract)', () => {
  const artifact = buildTitleOptimizationRuntimePrompt(buildInputs({
    'Title Override Status': 'Manually Approved',
    'Manual Override Title': 'Approved Manual Title'
  }));

  assert.equal(artifact.kind, 'title-generation-bypass');
  assert.equal(artifact.bypass.reason, 'manual_override');
  assert.equal(artifact.bypass.titleGenerationBypassed, true);
  assert.equal(artifact.userPayload.outputContract.requiredJsonKeys.includes('generatedDescription'), true);
  assert.equal(artifact.userPayload.descriptionPolicy.descriptionGenerationStillAllowed, true);
  assert.match(artifact.systemMessage, /do not create a replacement title/i);
  assert.doesNotMatch(artifact.systemMessage, /Use the supplied authoritative resolved values.*create a safe replacement title/i);
});

test('uses deterministic prefix replacement as the authoritative title part', () => {
  const runtimeSnapshot = snapshot({
    sections: {
      ...snapshot().sections,
      prefixRules: section([{
        id: 'prefix-629',
        prefix: '629',
        approvedPartTerms: ['Wiper Switch', 'Turn Signal Switch', 'Multifunction Switch'],
        specialTrigger: 'Column Switch',
        specialReplacement: 'Wiper / Turn Signal / Multifunction Switch',
        enabled: true
      }]),
      categoryRules: section([{
        id: 'cat-column',
        categoryName: 'Column Switch',
        prefixRefs: ['629'],
        seriesRefs: [],
        priorityDetails: ['Wiper / Turn Signal / Multifunction'],
        enabled: true
      }])
    }
  });
  const listingResolution = normalizeAndResolveListing({
    runtimeSnapshot,
    listingRecord: {
      id: 'rec-629',
      fields: {
        'Item Title': '2010-2012 Subaru Outback Column Switch Assembly 1459826',
        SKU: '1459826',
        IPN: '629-50937A',
        'C:Brand': 'Subaru',
        'Category Name': 'Switches & Controls',
        'Item Specifics': JSON.stringify({ 'C:Part': 'Column Switch Assembly' })
      }
    },
    masterRecord: { fields: { 'Part Fitment': 'Fits 2010-2012 Subaru Legacy Column Switch Assembly Outback, with fog lamps' } },
    fields: ['title', 'brandMake', 'model', 'part', 'year', 'yearRange', 'sku']
  });
  const applicableRules = resolveApplicableTitleOptimizationRules({ runtimeSnapshot, listingResolution });
  const artifact = buildTitleOptimizationRuntimePrompt({ runtimeSnapshot, listingResolution, applicableRules });

  assert.equal(applicableRules.deterministicTitlePart.value, 'Wiper Turn Signal Multifunction Switch');
  assert.equal(artifact.userPayload.resolvedListing.authoritativeValues.part.value, 'Column Switch Assembly');
  assert.equal(artifact.userPayload.resolvedListing.authoritativeValues.part.source, 'itemSpecifics');
  assert.equal(artifact.userPayload.titlePolicy.deterministicTitlePart.value, 'Wiper Turn Signal Multifunction Switch');
  assert.equal(artifact.userPayload.resolvedListing.authoritativeValues.yearRange, undefined);
  assert.equal(
    artifact.userPayload.resolvedListing.titleEvidence.partFitment.value,
    'Fits 2010-2012 Subaru Legacy Column Switch Assembly Outback, with fog lamps'
  );
});

test('keeps exact 629 model ambiguity reviewable without overriding source priority', () => {
  const inputs = buildInputs({
    'Item Title': '2010-2012 Subaru Outback Column Switch Assembly Station Wgn LEGACY 1459826',
    IPN: '629-50937A',
    'C:Brand': 'Subaru',
    'Category Name': 'Switches & Controls',
    'Item Specifics': JSON.stringify({ Model: 'OUTBAKLEG', 'C:Part': 'Column Switch Assembly' })
  }, {
    sections: {
      ...snapshot().sections,
      prefixRules: section([{
        id: 'prefix-629', prefix: '629', approvedPartTerms: ['Wiper Switch', 'Turn Signal Switch', 'Multifunction Switch'],
        specialTrigger: 'Column Switch', specialReplacement: 'Wiper / Turn Signal / Multifunction Switch', enabled: true
      }]),
      categoryRules: section([{ id: 'cat-column', categoryName: 'Column Switch', prefixRefs: ['629'], seriesRefs: [], priorityDetails: ['Wiper / Turn Signal / Multifunction'], enabled: true }]),
      flagReasons: section([
        ...snapshot().sections.flagReasons.items,
        { id: 'flag-model', reason: 'Model cannot be normalized safely', enabled: true }
      ])
    }
  });
  inputs.listingResolution.normalized.titleAuthority.partFitment.value = 'Fits 2010-2012 Subaru Legacy Column Switch Assembly Outback, with fog lamps';
  inputs.listingResolution.resolved.modelAmbiguity = {
    ambiguous: true,
    candidates: [{ value: 'OUTBAKLEG', sources: ['itemSpecifics'] }, { value: 'OUTBACK', sources: ['currentEbay'] }, { value: 'LEGACY', sources: ['currentEbay', 'partFitment'] }]
  };
  inputs.listingResolution.resolved.fields.model = { resolvedValue: 'OUTBAKLEG', resolvedSource: 'itemSpecifics', missing: false };
  const artifact = buildTitleOptimizationRuntimePrompt({
    ...inputs,
    applicableRules: {
      ...inputs.applicableRules,
      deterministicTitlePart: {
        value: 'Wiper Turn Signal Multifunction Switch',
        source: 'prefixRule.specialReplacement',
        ruleId: 'prefix-629'
      }
    }
  });

  assert.equal(artifact.userPayload.resolvedListing.authoritativeValues.model.value, 'OUTBAKLEG');
  assert.equal(artifact.userPayload.resolvedListing.supportingAndConflictingEvidence.model.aiMayOverrideWinner, true);
  assert.equal(artifact.userPayload.titlePolicy.deterministicTitlePart.value, 'Wiper Turn Signal Multifunction Switch');
  assert.equal(artifact.userPayload.resolvedListing.titleEvidence.partFitment.titleIdentityAllowed, true);
  assert.match(JSON.stringify(artifact.userPayload.titlePolicy), /Normalize compressed models/i);
  assert.match(JSON.stringify(artifact.userPayload.titlePolicy), /preserve all corroborated model names/i);
  assert.doesNotMatch(JSON.stringify(artifact.userPayload), /derive the best title|Choose the displayed title year/);
});

test.skip('AI payload marks category details pending and supplies auditable evidence sources (legacy segment contract)', () => {
  const inputs = buildInputs();
  const artifact = buildTitleOptimizationRuntimePrompt(inputs);
  const categoryDetails = artifact.userPayload.titlePolicy.categoryRules.flatMap(rule => rule.priorityDetails);
  const evidenceSources = artifact.userPayload.resolvedListing.categoryPriorityEvidenceSources;

  assert.equal(categoryDetails.every(item => item.verificationStatus === 'pending'), true);
  assert.equal(categoryDetails.every(item => typeof item.detail === 'string'), true);
  assert.equal(evidenceSources.some(item => item.source === 'Part Fitment'), true);
  assert.equal(evidenceSources.some(item => item.source.startsWith('Item Specifics:')), true);
  assert.equal(evidenceSources.every(item => /^evidence-\d{3}$/.test(item.id)), true);
  assert.equal(new Set(evidenceSources.map(item => item.id)).size, evidenceSources.length);
  assert.match(JSON.stringify(artifact.userPayload.titlePolicy.instructions), /use only verified details/i);
  assert.match(JSON.stringify(artifact.userPayload.outputContract), /categoryPriorityDetails/);
});

test('AI payload uses independently normalized category details and includes match provenance', () => {
  const inputs = buildInputs();
  const mirrorRule = inputs.applicableRules.categoryRules.find(entry => entry.rule.id === 'cat-mirror');
  mirrorRule.rule.priorityDetails = ['Wiper / Turn Signal / Multifunction'];
  mirrorRule.priorityDetails = ['Wiper', 'Turn Signal', 'Multifunction'];
  mirrorRule.matchEvidence = [{
    source: 'resolved-category-part',
    value: 'Mirrors',
    method: 'normalized-exact'
  }];

  const artifact = buildTitleOptimizationRuntimePrompt(inputs);
  const category = artifact.userPayload.titlePolicy.categoryRules.find(rule => rule.id === 'cat-mirror');

  assert.deepEqual(category.priorityDetails.map(item => item.detail), ['Wiper', 'Turn Signal', 'Multifunction']);
  assert.deepEqual(category.matchEvidence, mirrorRule.matchEvidence);
});

test.skip('AI payload requires structured rule decisions from the same generation call (legacy segment contract)', () => {
  const artifact = buildTitleOptimizationRuntimePrompt(buildInputs());
  const required = artifact.userPayload.outputContract.requiredJsonKeys;
  const instructions = JSON.stringify(artifact.userPayload.titlePolicy.instructions);

  assert.equal(artifact.userPayload.titlePolicy.listingClassification.family, 'general');
  for (const key of ['claimDecisions', 'materialRestrictions', 'restrictedTermDecisions', 'titleSegments']) {
    assert.equal(required.includes(key), true, key);
  }
  for (const key of ['decisionCoverage', 'fitmentRowAssessments', 'ruleSelfAudit']) assert.equal(required.includes(key), false);
  assert.match(instructions, /return one unambiguous disposition for each applicable qualifier/i);
  assert.match(instructions, /when parsed rows are unavailable, cite approved source evidence/i);
  assert.match(instructions, /restrictedTermDecisions/);
  assert.match(instructions, /AI Evidence Check terms, no separate human approval is required/i);
  assert.match(instructions, /evidenceVerified=true/i);
  assert.doesNotMatch(instructions, /authorizesRestrictedTerms/);
  assert.match(instructions, /only for configured terms actually used in the title assembled from titleSegments/i);
  assert.doesNotMatch(instructions, /Return exactly one restrictedTermDecisions entry for every term/i);
  assert.match(instructions, /Unsupported category details are optional and their omission alone is not Needs Review/i);
  assert.match(instructions, /existing title is approved lower-priority evidence, not an automatic override/i);
  assert.match(instructions, /titleSegments/);
  assert.match(instructions, /runtime assembles segments in configured order/i);
  assert.match(instructions, /return every required editable segment/i);
  assert.match(instructions, /alternative applications.*must not contribute claims/i);
  assert.match(instructions, /year-scoped.*must remain scoped/i);
  assert.match(instructions, /REQUIRED, OPTIONAL, NOT_APPLICABLE, or BLOCKING/i);
  assert.match(instructions, /ordinary source-title fact.*configured lower authority.*uncontradicted/i);
  assert.match(instructions, /claim text is audit metadata.*never title wording/i);
  assert.match(instructions, /only contentUnits.*may be rendered/i);
  assert.match(instructions, /COMPLETED.*no BLOCKING claims.*empty blockingIssues/i);
  assert.match(instructions, /Check finalDisposition against the actual assembled selected facts/);
  assert.match(instructions, /finalDisposition/);
  assert.doesNotMatch(instructions, /titleReviewStatus/);
});

test.skip('AI treats unsupported optional restricted claims as removable rather than blocking (legacy segment contract)', () => {
  const artifact = buildTitleOptimizationRuntimePrompt(buildInputs());
  const instructions = JSON.stringify(artifact.userPayload.titlePolicy.instructions);

  assert.match(instructions, /Remove unsupported optional.*testing.*warranty.*without blocking/i);
  assert.match(instructions, /without blocking when removal does not change buyer selection/i);
  assert.match(instructions, /material existing-title qualifier.*INCLUDED.*own supplied title evidence.*no higher-priority source contradicts/i);
  assert.match(instructions, /unsupported restricted claim.*REWRITE.*never RETAIN_EXISTING/i);
});

test('description policy rejects unsupported promotional and included-component claims', () => {
  const artifact = buildTitleOptimizationRuntimePrompt(buildInputs());
  const instructions = JSON.stringify(artifact.userPayload.titlePolicy.instructions);

  assert.match(instructions, /easy installation.*explicit supplied evidence/i);
  assert.match(instructions, /included components.*explicit supplied evidence/i);
  assert.match(instructions, /warranty.*explicit supplied evidence/i);
});

test('candidate contract requires atomic qualifiers and one nonredundant identity expression', () => {
  const artifact = buildTitleOptimizationRuntimePrompt(buildInputs());
  const instructions = JSON.stringify(artifact.userPayload.titlePolicy.instructions);

  assert.match(instructions, /required only when omission could misidentify/i);
  assert.match(instructions, /Split independent facts into independent requiredFacts IDs/i);
  assert.match(instructions, /one concise product identity/i);
  assert.match(instructions, /Never stack an acronym with its expansion/i);
});

test('accuracy-first contract protects material side in one title body', () => {
  const artifact = buildTitleOptimizationRuntimePrompt(buildInputs());
  const instructions = JSON.stringify(artifact.userPayload.titlePolicy.instructions);

  assert.match(instructions, /Return titleBody without the SKU/i);
  assert.doesNotMatch(instructions, /SAFE_FALLBACK/i);
  assert.match(instructions, /side-specific product/i);
  assert.match(instructions, /must remain in the final title/i);
  assert.match(instructions, /selected Title Structure order/i);
  assert.match(instructions, /one optional fact at a time/i);
  assert.doesNotMatch(instructions, /Use includedOptionalFactIds only for optional-value selection/i);
});

test('candidate contract reconciles required facts and one atomic advertised application', () => {
  const artifact = buildTitleOptimizationRuntimePrompt(buildInputs());
  const instructions = JSON.stringify(artifact.userPayload.titlePolicy.instructions);

  assert.equal(artifact.userPayload.outputContract.singleTitleBody, true);
  assert.equal('runtimeSelectsHighestBuyerValueThenShortest' in artifact.userPayload.outputContract, false);
  assert.doesNotMatch(artifact.systemMessage, /selects by buyer value, then shorter wording/i);
  assert.match(instructions, /titleText/i);
  assert.doesNotMatch(instructions, /protectedTokens/i);
  assert.match(instructions, /selectedApplicationScope/i);
  assert.match(instructions, /make and model together/i);
  assert.match(instructions, /Before returning COMPLETED.*inspect titleBody/i);
});

test('runtime V3 prompt separates semantic facts from exact title representations and compacts once', () => {
  const artifact = buildTitleOptimizationRuntimePrompt(buildInputs());
  const instructions = JSON.stringify(artifact.userPayload.titlePolicy.instructions);
  assert.match(instructions, /fact describes the semantic requirement/i);
  assert.match(instructions, /titleText must be copied exactly from titleBody/i);
  assert.match(instructions, /one optional at a time in configured order and stop immediately when it fits/i);
  assert.match(instructions, /shorten required titleText only with a supplied or configured meaning-preserving equivalent/i);
  assert.match(instructions, /exact configured term/i);
});

test('runtime V3 prompt uses one SR-driven character budget sequence and structured omission reasons', () => {
  const artifact = buildTitleOptimizationRuntimePrompt(buildInputs());
  const instructions = artifact.userPayload.titlePolicy.instructions;
  const joined = instructions.join(' ');
  assert.equal(instructions.filter(item => /Character budget sequence:/i.test(item)).length, 1);
  assert.match(joined, /SR-03, SR-07, SR-08, SR-14, and SR-15/i);
  assert.match(joined, /specific product identity.*buyer-critical fitment.*verified SKU/i);
  assert.match(joined, /synonym.*duplicate.*filler.*MPN.*descriptor/i);
  assert.match(joined, /materiality.*omissionReason.*NO_SPACE/i);
  assert.match(joined, /Do not include an optional fact merely because space remains/i);
  assert.match(joined, /verified MPN.*space permits.*must not displace compatibility/i);
  assert.match(joined, /buyerValueRank 1 means highest buyer value/i);
  assert.match(joined, /larger rank numbers first within the same.*removal class/i);
  assert.match(joined, /verified SKU is unavailable.*VERIFIED_SKU_UNAVAILABLE/i);
  assert.match(joined, /CVT.*engine configuration.*vehicle variant.*production restriction/i);
  assert.match(joined, /NO_SPACE.*actual final title length/i);
  assert.match(joined, /Never invent or generalize vehicle compatibility/i);
  assert.match(joined, /no atomic application row.*separate sources.*make\/model pair/i);
});

test('candidate contract preserves the preferred advertised year scope when supplied', () => {
  const artifact = buildTitleOptimizationRuntimePrompt(buildInputs());
  const instructions = JSON.stringify(artifact.userPayload.titlePolicy.instructions);

  assert.match(instructions, /preferredYearScope exactly when supported/i);
  assert.match(instructions, /Never narrow to one donor row/i);
  assert.match(instructions, /advertisedMakeHint.*advertisedModelHint.*binding source identity/i);
});

test('candidate contract preserves disconnected advertised year groups together', () => {
  const artifact = buildTitleOptimizationRuntimePrompt(buildInputs());
  const instructions = JSON.stringify(artifact.userPayload.titlePolicy.instructions);

  assert.match(instructions, /multiple supplied application rows/i);
  assert.match(instructions, /support the advertised vehicle and year scope/i);
});

test('V3 prompt distinguishes selected title scope from compatibility rows and shared restrictions', () => {
  const artifact = buildTitleOptimizationRuntimePrompt(buildInputs());
  const instructions = JSON.stringify(artifact.userPayload.titlePolicy.instructions);

  assert.match(instructions, /applicationIds.*smallest supporting set.*advertised year, make, model, and product scope/i);
  assert.match(instructions, /qualifier shared by every selected application.*buyer selection.*TITLE_REQUIRED/i);
  assert.match(instructions, /partial-year.*affected years.*never.*entire range/i);
});

test('exposes donor notes as optional material-detail evidence without making them mandatory', () => {
  const inputs = buildInputs();
  inputs.listingResolution.normalized.structured.currentEbayFields = {
    value: { donorNotes: 'W/ OUT STEERING SHAFT', donorStockNumber: '06947', donorYear: '2007' }
  };

  const artifact = buildTitleOptimizationRuntimePrompt(inputs);
  const listing = artifact.userPayload.resolvedListing;
  const text = JSON.stringify(artifact.userPayload.titlePolicy.instructions);

  assert.deepEqual(listing.listingNoteEvidence.map(item => item.evidence), ['W/ OUT STEERING SHAFT']);
  assert.equal(listing.listingNoteEvidence.some(item => /06947|2007/.test(item.evidence)), false);
  assert.match(text, /materially changes fitment, configuration, function, or what is included/i);
  assert.match(text, /Do not automatically include every note/i);
});

test('includes extracted legacy Description donor notes without sending legacy HTML', () => {
  const inputs = buildInputs();
  inputs.listingResolution.normalized.titleAuthority.legacyDonorNote = { value: 'TRUNK LATCH ACTUATOR' };
  const listing = buildTitleOptimizationRuntimePrompt(inputs).userPayload.resolvedListing;
  assert.deepEqual(listing.listingNoteEvidence.map(item => item.evidence), ['TRUNK LATCH ACTUATOR']);
  assert.equal(listing.categoryPriorityEvidenceSources.some(item =>
    item.source === 'Legacy Description Donor Note' && item.evidence === 'TRUNK LATCH ACTUATOR'), true);
});

test('V3 contract aligns scope identity, authoritative make, omissions, and descriptions', () => {
  const artifact = buildTitleOptimizationRuntimePrompt(buildInputs());
  const instructions = JSON.stringify(artifact.userPayload.titlePolicy.instructions);

  assert.match(instructions, /selectedApplicationScope\.titleText.*only.*year.*make.*model.*product identity/i);
  assert.match(instructions, /resolved authoritative make.*configured equivalent/i);
  assert.match(instructions, /NO_SPACE.*invalid.*fits/i);
  assert.match(instructions, /verified (?:MPN|Manufacturer Part Number).*remaining space/i);
  assert.match(instructions, /restrictedTermDecisions.*title use/i);
  assert.match(instructions, /description.*same supplied evidence/i);
  assert.match(instructions, /Part Fitment is unavailable.*advertised.*not independently verified/i);
  assert.match(instructions, /reserve.*complete.*SKU.*before.*optional/i);
  assert.match(instructions, /never truncate.*SKU/i);
});

test('V3 contract assigns runtime ownership of the immutable SKU suffix', () => {
  const artifact = buildTitleOptimizationRuntimePrompt(buildInputs());
  const instructions = JSON.stringify(artifact.userPayload.titlePolicy.instructions);
  assert.match(instructions, /return titleBody without the SKU/i);
  assert.match(instructions, /runtime appends the complete verified SKU/i);
  assert.match(instructions, /removalClass/i);
});

test('V3 contract separates canonical identity, display wording and semantic exclusions', () => {
  const artifact = buildTitleOptimizationRuntimePrompt(buildInputs());
  const instructions = JSON.stringify(artifact.userPayload.titlePolicy.instructions);
  assert.match(instructions, /canonical source identity.*buyer-facing display wording/i);
  assert.match(instructions, /shared exclusion.*not automatically title-required/i);
  assert.match(instructions, /classify.*TITLE_REQUIRED.*SAFE_IN_FITMENT.*NOT_APPLICABLE.*UNRESOLVED/i);
  assert.match(instructions, /remove semantic duplicates.*before.*character budget/i);
  assert.doesNotMatch(instructions, /Never bridge gaps or expand coverage/i);
  assert.match(instructions, /TITLE_REQUIRED.*requiredFacts/i);
  assert.match(instructions, /SAFE_IN_FITMENT.*optionalFacts/i);
  assert.match(instructions, /UNRESOLVED.*blockingIssues/i);
  assert.match(instructions, /titleText.*exact contiguous identity substring/i);
});

test('V3 contract uses one side phrase and runtime-authoritative length decisions', () => {
  const artifact = buildTitleOptimizationRuntimePrompt(buildInputs());
  const instructions = JSON.stringify(artifact.userPayload.titlePolicy.instructions);
  assert.deepEqual(artifact.userPayload.titlePolicy.titleBudget.canonicalSideValues,
    { left: 'Driver Left', right: 'Passenger Right' });
  assert.match(instructions, /smallest supporting set.*application/i);
  assert.match(instructions, /do not return NEEDS_REVIEW solely.*titleBodyCharacterCount/i);
  assert.match(instructions, /runtime.*actual.*character count.*authoritative/i);
  assert.match(instructions, /shared by every selected application.*buyer selection.*TITLE_REQUIRED/i);
  assert.match(instructions, /partial-year.*affected years.*never.*entire range/i);
});

test('V3 contract prioritizes verified useful source-title optionals without making them mandatory', () => {
  const artifact = buildTitleOptimizationRuntimePrompt(buildInputs());
  const instructions = JSON.stringify(artifact.userPayload.titlePolicy.instructions);
  assert.match(instructions, /verified.*source-title.*optional.*priority/i);
  assert.match(instructions, /does not make.*required/i);
  assert.match(instructions, /unsupported.*contradicted.*redundant/i);
});

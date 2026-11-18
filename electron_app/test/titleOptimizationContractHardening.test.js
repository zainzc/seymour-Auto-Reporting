const test = require('node:test');
const assert = require('node:assert/strict');
const { assembleTitleFromConfiguredSegments } = require('../src/services/titleOptimizationTitleAssemblyService');
const { buildCanonicalListingContext } = require('../src/services/titleOptimizationCanonicalContextService');
const { applicationsCoverRange } = require('../src/services/titleOptimizationVehicleDecisionService');
const { resolveVehicleDecision } = require('../src/services/titleOptimizationVehicleDecisionService');
const { selectTitleFitmentCandidates } = require('../src/services/titleOptimizationFitmentSelectionService');

const source = { resolved: { fields: { sku: { resolvedValue: '123' } } } };
const rules = { titleStructure: { selected: { segments: [{ key: 'part', kind: 'field' },
  { key: 'detail', kind: 'field', optional: true }] } } };

test('vehicle coverage accepts configured exact equivalents without inventing aliases', () => {
  const evidence = '2010-2012 Brand X ModelAlpha';
  const terms = [{ action: 'replace', sourceTerm: 'ModelAlpha', replacementTerm: 'Model Alpha', condition: 'always' }];
  assert.equal(applicationsCoverRange(evidence, 'Brand X', 'Model Alpha', 2010, 2012, terms), true);
  assert.equal(applicationsCoverRange(evidence, 'Brand X', 'Model Beta', 2010, 2012, terms), false);
});

test('shortening cannot reverse a negative option or report it as preserved', () => {
  const result = assembleTitleFromConfiguredSegments({ titleSegments: [
    { key: 'part', value: 'A'.repeat(65), contentUnits: [{ text: 'A'.repeat(65), required: true }] },
    { key: 'detail', value: 'Without Power Folding', contentUnits: [
      { text: 'Without Power Folding', shortText: 'Power Folding', required: true }] }
  ] }, rules, source);
  assert.match(result.generatedTitle, /Without Power Folding/);
  assert.equal(result.titleStructureAssembly.compactedSegments.length, 0);
});

test('duplicate reduction does not silently resolve positive versus negative facts', () => {
  const result = assembleTitleFromConfiguredSegments({ titleSegments: [
    { key: 'part', value: 'Mirror', contentUnits: [{ text: 'Mirror', required: true }] },
    { key: 'detail', value: 'Without Sunroof Sunroof', contentUnits: [
      { text: 'Without Sunroof', required: true }, { text: 'Sunroof', required: true }] }
  ] }, rules, source);
  assert.match(result.generatedTitle, /Without Sunroof Sunroof/);
});

test('cross-segment and legacy duplicate reduction also preserve explicit polarity', () => {
  const result = assembleTitleFromConfiguredSegments({ titleSegments: [
    { key: 'part', value: 'Console Without Sunroof' }, { key: 'detail', value: 'Sunroof', selection: 'OPTIONAL_SELECTED' }
  ] }, rules, source);
  assert.match(result.generatedTitle, /Without Sunroof Sunroof/);
});

test('advertised scope is not marked verified when eligible rows do not support it', () => {
  const context = buildCanonicalListingContext({ titleFitmentCandidates: {
    advertisedYearScope: { yearRange: '2000-2010', source: 'existingTitle' },
    eligibleCandidates: [{ id: 'row', startYear: 2005, endYear: 2006, evidence: '2005-2006 Honda Accord' }]
  } });
  assert.equal(context.vehicle.advertisedYearScope.state, 'UNSUPPORTED');
  assert.deepEqual(context.vehicle.advertisedYearScope.supportingApplicationIds, []);
});

test('higher-priority winner is distinguished from equal-priority unresolved disagreement', () => {
  const field = { resolvedValue: 'Honda', resolvedSource: 'structured', candidates: [
    { value: 'Honda', source: 'structured', priority: 1 }, { value: 'Toyota', source: 'title', priority: 8 }] };
  const conflicts = [{ field: 'brandMake', conflicts: [field.candidates[1]] }];
  const context = buildCanonicalListingContext({ listingResolution: { resolved: { fields: { brandMake: field }, conflicts } } });
  assert.equal(context.fields.brandMake.state, 'RESOLVED_WITH_ALTERNATIVES');
});

test('conditional terminology uses the selected fallback instead of unconditional replacement', () => {
  const result = assembleTitleFromConfiguredSegments({ terminologyDecisions: [
    { ruleId: 'conditional', outcome: 'FALLBACK', evidenceIds: ['source'], reason: 'Pump not verified' }
  ], titleSegments: [{ key: 'part', value: 'Anti-Lock Brake Part', contentUnits: [
    { text: 'Anti-Lock Brake Part', required: true }] }] }, {
    ...rules, terminologyRules: [{ id: 'conditional', action: 'replace', sourceTerm: 'Anti-Lock Brake Part',
      replacementTerm: 'ABS Pump', condition: 'context-verified',
      conditionConfig: { criterion: 'pump-verified', whenVerified: 'ABS Pump', otherwise: 'ABS Module' } }]
  }, source);
  assert.equal(result.generatedTitle, 'ABS Module 123');
});

test('unresolved conditional terminology does not manufacture a verified component', () => {
  const result = assembleTitleFromConfiguredSegments({ titleSegments: [{ key: 'part', value: 'Coil / Ignitor' }] }, {
    ...rules, terminologyRules: [{ id: 'conditional', action: 'replace', sourceTerm: 'Coil / Ignitor',
      replacementTerm: 'Ignition Coil', condition: 'context-verified',
      conditionConfig: { criterion: 'identity-confirmed', whenVerified: 'Ignition Coil', otherwise: null } }]
  }, source);
  assert.equal(result.generatedTitle, 'Coil / Ignitor 123');
});

test('configured remove actions remove noise from both units and rendered title', () => {
  const result = assembleTitleFromConfiguredSegments({ titleSegments: [{ key: 'part', value: 'Mirror User Defined',
    contentUnits: [{ text: 'Mirror', required: true }, { text: 'User Defined', required: false }] }] }, {
    ...rules, terminologyRules: [{ id: 'noise', action: 'remove', sourceTerm: 'User Defined' }]
  }, source);
  assert.equal(result.generatedTitle, 'Mirror 123');
});

test('an AI-selected material fact is rendered when a duplicate segment field omitted it', () => {
  const result = assembleTitleFromConfiguredSegments({ titleSegments: [
    { key: 'part', contentUnits: [{ text: 'Transmission', required: true }] },
    { key: 'detail', value: '', contentUnits: [], selection: 'OPTIONAL_OMITTED' }
  ], materialRestrictions: [{ disposition: 'INCLUDED', appliesToAdvertisedTitle: true,
    buyerSelectionImpact: 'CHANGES_SELECTION', titleRepresentation: '2.4L', titleSegmentKeys: ['detail'], evidenceIds: ['size'] }]
  }, rules, source);
  assert.equal(result.generatedTitle, 'Transmission 2.4L 123');
  assert.equal(result.titleSegments.find(item => item.key === 'detail').contentUnits[0].required, true);
});

test('vehicle binding relocates a selected qualifier instead of deleting it with Model', () => {
  const result = assembleTitleFromConfiguredSegments({ vehicleDecision: { resolved: true,
    yearRange: '2014', make: 'Example', model: 'Vehicle', evidenceIds: ['vehicle'] },
    titleSegments: [{ key: 'model', contentUnits: [{ text: 'Vehicle 2.4L', required: true }] },
      { key: 'transmissionSpeedType', selection: 'OPTIONAL_SELECTED', contentUnits: [{ text: '6 Speed', required: true }] }],
    explicitQualifierDecisions: { size: { disposition: 'INCLUDED', titleRepresentation: '2.4L',
      titleSegmentKeys: ['model'], evidenceIds: ['size'] } }
  }, { titleStructure: { selected: { segments: [{ key: 'model', kind: 'field' },
    { key: 'transmissionSpeedType', label: 'Speed / Type', kind: 'field', optional: true }] } } }, source);
  assert.equal(result.generatedTitle, 'Vehicle 6 Speed 2.4L 123');
  assert.equal(result.titleSegments.find(item => item.key === 'model').value, 'Vehicle');
});

test('material audit prose does not get appended over existing canonical units', () => {
  const result = assembleTitleFromConfiguredSegments({ titleSegments: [
    { key: 'part', contentUnits: [{ text: 'ECM', required: true }] },
    { key: 'detail', contentUnits: [{ text: 'gasoline 1.8L SOHC automatic Canada', required: true }] }
  ], materialRestrictions: [{ disposition: 'INCLUDED', appliesToAdvertisedTitle: true, buyerSelectionImpact: 'CHANGES_SELECTION',
    titleRepresentation: '1.8L SOHC gasoline automatic transmission', titleSegmentKeys: ['detail'], evidenceIds: ['row'] }]
  }, rules, source);
  assert.equal(result.generatedTitle, 'ECM gasoline 1.8L SOHC automatic transmission Canada 123');
});

test('a genuinely absent negative material fact is preserved in a nonempty canonical field', () => {
  const result = assembleTitleFromConfiguredSegments({ titleSegments: [
    { key: 'part', contentUnits: [{ text: 'Engine', required: true }] },
    { key: 'detail', contentUnits: [{ text: '2.4L', required: true }] }
  ], materialRestrictions: [{ disposition: 'INCLUDED', appliesToAdvertisedTitle: true, buyerSelectionImpact: 'CHANGES_SELECTION',
    titleRepresentation: 'Without Turbo', titleSegmentKeys: ['detail'], evidenceIds: ['row'] }]
  }, rules, source);
  assert.equal(result.generatedTitle, 'Engine 2.4L Without Turbo 123');
});

test('scattered position and configuration words do not prove a selected material fact', () => {
  const result = assembleTitleFromConfiguredSegments({ titleSegments: [
    { key: 'part', contentUnits: [{ text: 'Brake Assembly', required: true }] },
    { key: 'detail', contentUnits: [{ text: 'Front Drum Rear Disc', required: true }] }
  ], materialRestrictions: [{ disposition: 'INCLUDED', appliesToAdvertisedTitle: true, buyerSelectionImpact: 'CHANGES_SELECTION',
    titleRepresentation: 'Front Disc', titleSegmentKeys: ['detail'], evidenceIds: ['row'] }]
  }, rules, source);
  assert.equal(result.titleStructureAssembly.status, 'invalid');
});

test('runtime renders identity, supported side and literals without duplicate AI segments', () => {
  const result = assembleTitleFromConfiguredSegments({ vehicleDecision: { resolved: true, make: 'Example',
    model: 'Vehicle', yearRange: '2014', evidenceIds: ['vehicle'] },
    sideDecision: { disposition: 'INCLUDED', side: 'Left', evidenceIds: ['side'] },
    titleSegments: [{ key: 'detail', contentUnits: [{ text: 'Variant', required: true }] }]
  }, { titleStructure: { selected: { segments: [{ key: 'year', kind: 'field' }, { key: 'make', kind: 'field' },
    { key: 'model', kind: 'field' }, { key: 'literalPart', label: 'Configured Part', kind: 'literal' },
    { key: 'side', label: 'Side', kind: 'field', optional: true }, { key: 'detail', kind: 'field', optional: true }] } } }, source);
  assert.equal(result.titleStructureAssembly.status, 'assembled');
  assert.equal(result.generatedTitle, '2014 Example Vehicle Configured Part Driver Left LH Variant 123');
});

test('runtime-owned identity slots do not force a compliant retained title to be rewritten', () => {
  const title = '2014 Example Vehicle Product 123';
  const result = assembleTitleFromConfiguredSegments({ titleAction: 'RETAIN_EXISTING',
    vehicleDecision: { resolved: true, make: 'Example', model: 'Vehicle', yearRange: '2014', evidenceIds: ['vehicle'] },
    titleSegments: [{ key: 'part', value: 'Product', evidenceVerified: true,
      contentUnits: [{ text: 'Product', required: true }] }]
  }, { titleStructure: { selected: { segments: [{ key: 'year', kind: 'field' }, { key: 'make', kind: 'field' },
    { key: 'model', kind: 'field' }, { key: 'part', kind: 'field' }, { key: 'sku', kind: 'field' }] } } },
  { ...source, normalized: { fields: { existingTitle: { value: title } } } });
  assert.equal(result.generatedTitle, title);
  assert.equal(result.titleStructureAssembly.status, 'retained');
});

test('configured replacement does not produce repeated canonical product wording', () => {
  const result = assembleTitleFromConfiguredSegments({ titleSegments: [{ key: 'part', contentUnits: [
    { text: 'Canonical Name High Old Name', shortText: 'Canonical Name', required: true }] }] }, {
    ...rules, terminologyRules: [{ action: 'replace', sourceTerm: 'High Full Old Name', replacementTerm: 'Canonical Name' },
      { action: 'replace', sourceTerm: 'Old Name', replacementTerm: 'Canonical Name' }]
  }, source);
  assert.equal(result.generatedTitle, 'Canonical Name 123');
});

test('separate advertised ranges are exposed instead of collapsed to their first year', () => {
  const candidates = selectTitleFitmentCandidates({ normalized: { fields: { existingTitle: {
    value: '2003 2005-2006 Example Vehicle BCM 123' } } }, resolved: { fields: {} } });
  assert.deepEqual(candidates.advertisedYearScope.ranges, ['2003', '2005-2006']);
  assert.equal(candidates.advertisedYearScope.requiresApplicationResolution, true);
});

test('a range advertised for one model cannot be paired with a different donor model', () => {
  const artifact = { userPayload: { existingTitle: { currentTitle: '2014-2021 Example ModelA Compressor 123' },
    canonicalListingContext: { vehicle: { allowedYearScopes: ['2014-2021'], sourceFields: { make: 'Example', model: 'ModelB' } } },
    resolvedListing: { categoryPriorityEvidenceSources: [
      { id: 'title', source: 'Current Title', evidence: '2014-2021 Example ModelA Compressor 123' },
      { id: 'model', source: 'Donor Model', evidence: 'ModelB' }
    ], titleFitmentCandidates: { candidates: [], eligibleCandidates: [], resolution: 'UNAVAILABLE' },
    titleEvidence: { currentTitleYearFallback: { value: '2014-2021', useOnlyWhenPartFitmentUnavailable: true } } }
  } };
  assert.equal(resolveVehicleDecision({ resolved: true, make: 'Example', model: 'ModelB', yearRange: '2014-2021',
    evidenceIds: ['title', 'model'], evidence: 'Supported', source: 'title;model' }, artifact,
  '2014-2021 Example ModelB Compressor 123').verified, false);
});

test('a bundle of verified alternative MPNs cannot force removal of the primary MPN', () => {
  const result = assembleTitleFromConfiguredSegments({ titleSegments: [
    { key: 'part', value: 'A'.repeat(50) }, { key: 'mpn', selection: 'OPTIONAL_SELECTED',
      contentUnits: [{ text: 'PRIMARY123 OTHER456 THIRD789 FOURTH012', required: false, removalClass: 'mpn' }] }
  ] }, { titleStructure: { selected: { segments: [{ key: 'part', kind: 'field' },
    { key: 'mpn', label: 'MPN', kind: 'field', optional: true }] } } }, {
    resolved: { fields: { sku: { resolvedValue: '123' }, manufacturerPartNumber: {
      resolvedValue: 'PRIMARY123, OTHER456, THIRD789, FOURTH012' } } }
  });
  assert.equal(result.generatedTitle, `${'A'.repeat(50)} PRIMARY123 123`);
});

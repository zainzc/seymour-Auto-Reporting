const test = require('node:test');
const assert = require('node:assert/strict');
const { validateV3Preservation } = require('../src/services/titleOptimizationV3PreservationService');

test('variant omission is safe while global wording fails and explicitly scoped wording passes', () => {
  const vehicle = { eligibleApplications: [
    {id:'a', startYear:2011, endYear:2012, evidence:'Part (AWD)'},
    {id:'b', startYear:2013, endYear:2013, evidence:'Part (AWD, Coupe)'}
  ] };
  const check = finalTitle => validate({finalTitle, selectedApplicationScope:{yearRange:'2011-2013', applicationIds:['a','b']}}, vehicle);
  assert.equal(check('2011-2013 Part AWD 123').passed, true);
  assert.equal(check('2011-2013 Part AWD Coupe 123').passed, false);
  assert.equal(check('2011-2013 Part AWD 2013 Coupe 123').passed, true);
});

test('a source cutoff missing from the AI inventory requires support in each original clause', () => {
  const rows = [{ evidence: 'Module thru 04/01/17' }, { evidence: 'Module thru 04/01/17' }];
  const input = { aiResult: { finalTitle: '2017 Model Module 12345', selectedApplicationScope: { applicationIds: ['one'] } },
    promptArtifact: { userPayload: { canonicalListingContext: { vehicle: { eligibleApplications: [{ id: 'one', sourceRows: rows }] } },
      requiredDecisionCoverage: { explicitExistingTitleQualifiers: [{ type: 'build-date-cutoff', value: 'Thru 04/01/17' }] } } } };
  assert.ok(validateV3Preservation(input).violations.some(v => v.checkId === 'omitted-shared-cutoff'));
  rows[1].evidence = 'Module';
  assert.ok(!validateV3Preservation(input).violations.some(v => v.checkId === 'omitted-shared-cutoff'));
});

function validate(aiResult, vehicle = {}, ruleResolution = {}) {
  return validateV3Preservation({ aiResult, ruleResolution, promptArtifact: {
    userPayload: { canonicalListingContext: { vehicle } }
  } });
}

test('preserves a supported preferred advertised year scope', () => {
  const result = validate({ finalTitle: '2005 Saab 9-3 BCM 1535640',
    selectedApplicationScope: { yearRange: '2005', model: '9-3', applicationIds: ['app-2005'] },
    optionalFacts: [] }, { preferredYearScope: '2003-2006', advertisedModelHint: '9-3',
    eligibleApplications: [{ id: 'app-2005', startYear: 2005, endYear: 2005, evidence: '2005 Saab 9-3 BCM' }] });
  assert.equal(result.violations.some(item => item.checkId === 'advertised-scope-preservation'), true);
});

test('does not widen an advertised year scope merely because broader compatibility is supported', () => {
  const result = validate({ finalTitle: '2005-2006 Saab 9-3 BCM 1535640',
    selectedApplicationScope: { yearRange: '2005-2006', model: '9-3', productIdentity: 'BCM',
      applicationIds: ['app-2005-2006'] }, optionalFacts: [] },
  { preferredYearScope: '2005', advertisedModelHint: '9-3', eligibleApplications: [
    { id: 'app-2005-2006', startYear: 2005, endYear: 2006, evidence: '2005-2006 Saab 9-3 BCM' }
  ] });
  assert.equal(result.violations.some(item => item.checkId === 'advertised-scope-preservation'), true);
});

test('does not replace the advertised source model with another compatible model', () => {
  const result = validate({ finalTitle: '2006-2013 Volvo C70 Rear View Mirror 1605450',
    selectedApplicationScope: { yearRange: '2006-2013', make: 'Volvo', model: 'C70',
      productIdentity: 'Rear View Mirror', applicationIds: ['c70'] }, optionalFacts: [] },
  { preferredYearScope: '2006-2013', advertisedMakeHint: 'Volvo', advertisedModelHint: 'V50',
    eligibleApplications: [
      { id: 'v50', startYear: 2006, endYear: 2011, evidence: '2006-2011 Volvo V50 rear view mirror' },
      { id: 'c70', startYear: 2006, endYear: 2013, evidence: '2006-2013 Volvo C70 rear view mirror' }
    ] });
  assert.equal(result.violations.some(item => item.checkId === 'advertised-model-preservation'), true);
});

test('does not replace an advertised source make when the model token happens to match', () => {
  const result = validate({ finalTitle: '2006 Ford Truck E250 Windshield Wiper Arm 1600978',
    selectedApplicationScope: { yearRange: '2006', make: 'Ford Truck', model: 'E250',
      productIdentity: 'Windshield Wiper Arm', applicationIds: ['ford'] }, optionalFacts: [] },
  { preferredYearScope: '2006', advertisedMakeHint: 'Mercedes', advertisedModelHint: 'E250',
    eligibleApplications: [
      { id: 'ford', startYear: 2006, endYear: 2006, evidence: '2006 Ford Truck E250 windshield wiper arm' }
    ] });
  assert.equal(result.violations.some(item => item.checkId === 'advertised-make-preservation'), true);
});

test('allows advertised-scope narrowing when excluded years describe a different product', () => {
  const result = validate({ finalTitle: '2006 Chrysler Sebring Body Control Module BCM 1292097',
    selectedApplicationScope: { yearRange: '2006', model: 'Sebring',
      productIdentity: 'Body Control Module BCM under dash', applicationIds: ['app-2006'] },
    optionalFacts: [] }, { preferredYearScope: '2003-2006', eligibleApplications: [
    { id: 'app-2003-2005', startYear: 2003, endYear: 2005,
      evidence: '2003-2005 Chrysler Sebring Lamps headlamp control module' },
    { id: 'app-2006', startYear: 2006, endYear: 2006,
      evidence: '2006 Chrysler Sebring Body Control Module BCM under dash' },
    { id: 'other-model', startYear: 2003, endYear: 2006,
      evidence: '2003-2006 Dodge Stratus Body Control Module BCM under dash' }
  ] });
  assert.equal(result.violations.some(item => item.checkId === 'advertised-scope-preservation'), false);
  assert.equal(result.violations.some(item => item.checkId === 'partial-scope-fact'), false);
});

test('supports an exact representation of nonconsecutive advertised years', () => {
  const vehicle = { advertisedYearScopes: ['2003', '2005-2006'], requiresApplicationResolution: true,
    eligibleApplications: [
      { id: 'app-2003', startYear: 2003, endYear: 2003, evidence: '2003 Saab 9-3 BCM' },
      { id: 'app-2005', startYear: 2005, endYear: 2006, evidence: '2005-2006 Saab 9-3 BCM' }
    ] };
  const accepted = validate({ finalTitle: '2003 2005-2006 Saab 9-3 BCM 1535640',
    selectedApplicationScope: { yearRange: '2003, 2005-2006', model: '9-3',
      applicationIds: ['app-2003', 'app-2005'] }, optionalFacts: [] }, vehicle);
  const narrowed = validate({ finalTitle: '2005 Saab 9-3 BCM 1535640',
    selectedApplicationScope: { yearRange: '2005', model: '9-3', applicationIds: ['app-2005'] },
    optionalFacts: [] }, vehicle);
  assert.equal(accepted.violations.length, 0);
  assert.equal(narrowed.violations.some(item => item.checkId === 'advertised-year-scopes'), true);
});

test('rejects a selected model that is absent from its cited applications', () => {
  const result = validate({ finalTitle: '2009-2010 Volvo XC90 Fuse Box 986134',
    selectedApplicationScope: { yearRange: '2009-2010', model: 'XC90',
      applicationIds: ['app-2009', 'app-2010'] }, optionalFacts: [] },
  { preferredYearScope: '2009-2010', eligibleApplications: [
    { id: 'app-2009', startYear: 2009, endYear: 2009, evidence: '2009 Volvo 70 Series XC70 fuse box' },
    { id: 'app-2010', startYear: 2010, endYear: 2010, evidence: '2010 Volvo 70 Series V70 fuse box' }
  ] });
  assert.equal(result.violations.some(item => item.checkId === 'selected-model-application'), true);
});

test('does not reinterpret selected model when replay metadata has no application evidence text', () => {
  const result = validate({ finalTitle: '2009-2010 Volvo 70 Series Fuse Box 986134',
    selectedApplicationScope: { yearRange: '2009-2010', model: '70 Series',
      applicationIds: ['app-2009', 'app-2010'] }, optionalFacts: [] },
  { eligibleApplications: [{ id: 'app-2009' }, { id: 'app-2010' }] });
  assert.equal(result.violations.some(item => item.checkId === 'selected-model-application'), false);
});

test('rejects a year-specific VIN restriction flattened across selected years', () => {
  const result = validate({
    finalTitle: '2003-2004 Volvo XC90 Fuse Box Thru VIN 32123 1043456',
    selectedApplicationScope: { yearRange: '2003-2004', model: 'XC90',
      applicationIds: ['app-2003', 'app-2004'] }, optionalFacts: []
  }, { preferredYearScope: '2003-2004', advertisedModelHint: 'XC90', eligibleApplications: [
    { id: 'app-2003', startYear: 2003, endYear: 2003, evidence: '2003 Volvo XC90 engine bay fuse box' },
    { id: 'app-2004', startYear: 2004, endYear: 2004,
      evidence: '2004 Volvo XC90 engine bay fuse box thru VIN 32123' }
  ] });
  assert.equal(result.violations.some(item => item.checkId === 'partial-scope-restriction'), true);
});

test('allows safe omission of a partial-year VIN restriction', () => {
  const result = validate({ finalTitle: '2003-2004 Volvo XC90 Engine Bay Fuse Box 1043456',
    selectedApplicationScope: { yearRange: '2003-2004', model: 'XC90',
      applicationIds: ['app-2003', 'app-2004'] }, optionalFacts: [] },
  { preferredYearScope: '2003-2004', eligibleApplications: [
    { id: 'app-2003', evidence: '2003 Volvo XC90 engine bay fuse box' },
    { id: 'app-2004', evidence: '2004 Volvo XC90 engine bay fuse box thru VIN 32123' }
  ] });
  assert.equal(result.violations.some(item => item.checkId === 'partial-scope-restriction'), false);
});

test('treats an omitted year-specific cutoff as advisory when the title does not globalize it', () => {
  const result = validate({ finalTitle: '2009-2018 Volkswagen Tiguan Transfer Case AWD 1613498',
    selectedApplicationScope: { yearRange: '2009-2018', make: 'Volkswagen', model: 'Tiguan',
      productIdentity: 'Transfer Case', applicationIds: ['early', 'late'] }, optionalFacts: [] },
  { preferredYearScope: '2009-2018', eligibleApplications: [
    { id: 'early', startYear: 2009, endYear: 2017,
      evidence: '2009-2017 Volkswagen Tiguan transfer case' },
    { id: 'late', startYear: 2018, endYear: 2018,
      evidence: '2018 Volkswagen Tiguan transfer case Germany built, VIN starts with W' }
  ] });
  assert.equal(result.violations.some(item => item.checkId === 'omitted-year-specific-condition'), false);
  assert.equal(result.advisories.some(item => item.checkId === 'omitted-year-specific-condition'), true);
});

test('recognizes conventional compact wording for a shared exclusion', () => {
  const result = validate({ finalTitle: '2000 Infiniti I30 Cruise Control Module w/o Trac Ctrl 1028836',
    selectedApplicationScope: { yearRange: '2000', make: 'Infiniti', model: 'I30',
      productIdentity: 'Cruise Control Module', applicationIds: ['app'] }, optionalFacts: [] },
  { preferredYearScope: '2000', eligibleApplications: [
    { id: 'app', startYear: 2000, endYear: 2000,
      evidence: '2000 Infiniti I30 Cruise Control Module without traction control' }
  ] });
  assert.equal(result.violations.some(item => item.checkId === 'missing-shared-exclusion'), false);
});

test('ignores unrelated cited compatibility rows when matching advertised application identity', () => {
  const result = validate({ finalTitle: '2004-2013 Toyota Highlander Rear Differential AWD 1618669',
    selectedApplicationScope: { yearRange: '2004-2013', make: 'Toyota', model: 'Highlander',
      productIdentity: 'Rear Differential', applicationIds: ['toyota', 'lexus'] }, optionalFacts: [] },
  { preferredYearScope: '2004-2013', eligibleApplications: [
    { id: 'toyota', startYear: 2004, endYear: 2013,
      evidence: '2004-2013 Toyota Highlander Rear Differential AWD' },
    { id: 'lexus', startYear: 2004, endYear: 2009,
      evidence: '2004-2009 Lexus RX350 Rear Differential AWD' }
  ] });
  assert.equal(result.violations.some(item => item.checkId === 'selected-model-application'), false);
  assert.equal(result.violations.some(item => item.checkId === 'selected-make-application'), false);
  assert.equal(result.advisories.some(item => item.checkId === 'unrelated-selected-application'), true);
});

test('uses the exact retained advertised application instead of unrelated cited rows', () => {
  const currentTitle = '2002-2009 GMC Envoy Ignition Switch 15242754 1028923';
  const result = validateV3Preservation({
    aiResult: { finalTitle: currentTitle, titleAction: 'RETAIN_EXISTING',
      selectedApplicationScope: { yearRange: '2002-2009', make: 'GMC Truck', model: 'ENVOY XUV',
        productIdentity: 'Ignition Switch', applicationIds: ['envoy', 'xuv', 'trailblazer'] }, optionalFacts: [] },
    promptArtifact: { userPayload: { existingTitle: { currentTitle }, canonicalListingContext: { vehicle: {
      preferredYearScope: '2002-2009', eligibleApplications: [
        { id: 'envoy', startYear: 2002, endYear: 2009,
          evidence: '2002-2009 GMC Envoy Ignition Switch' },
        { id: 'xuv', startYear: 2004, endYear: 2005,
          evidence: '2004-2005 GMC Envoy XUV Ignition Switch' },
        { id: 'trailblazer', startYear: 2002, endYear: 2009,
          evidence: '2002-2009 Chevrolet TrailBlazer Ignition Switch' }
      ] } } } }, ruleResolution: {}
  });
  assert.equal(result.violations.some(item => item.checkId === 'selected-model-application'), false);
  assert.equal(result.violations.some(item => item.checkId === 'selected-make-application'), false);
  assert.equal(result.advisories.some(item => item.checkId === 'unrelated-selected-application'), true);
});

test('uses an exact rewritten advertised application instead of conflicting scope metadata', () => {
  const result = validateV3Preservation({
    aiResult: { finalTitle: '2000-2006 Chevrolet Suburban 1500 Rear Drive Shaft 4x4 1615696',
      titleAction: 'REWRITE', selectedApplicationScope: { yearRange: '2000-2006',
        make: 'Chevrolet Truck', model: 'AVALNCH15', productIdentity: 'Rear Drive Shaft',
        applicationIds: ['avalanche', 'suburban', 'yukon'] }, optionalFacts: [] },
    promptArtifact: { userPayload: { existingTitle: { currentTitle: 'Source title' },
      canonicalListingContext: { vehicle: { preferredYearScope: '2000-2006', eligibleApplications: [
        { id: 'avalanche', startYear: 2002, endYear: 2006,
          evidence: '2002-2006 Chevrolet Avalanche 1500 rear drive shaft 4x4' },
        { id: 'suburban', startYear: 2000, endYear: 2006,
          evidence: '2000-2006 Chevrolet Suburban 1500 rear drive shaft 4x4' },
        { id: 'yukon', startYear: 2000, endYear: 2006,
          evidence: '2000-2006 GMC Yukon XL 1500 rear drive shaft 4x4' }
      ] } } } }, ruleResolution: {}
  });
  assert.equal(result.violations.some(item => item.checkId === 'selected-model-application'), false);
  assert.equal(result.violations.some(item => item.checkId === 'selected-make-application'), false);
  assert.equal(result.violations.some(item => item.checkId === 'partial-scope-qualifier'), false);
  assert.equal(result.advisories.some(item => item.checkId === 'unrelated-selected-application'), true);
});

test('prefers the minimum exact model-product application set over a cited model variant', () => {
  const result = validateV3Preservation({ aiResult: {
    titleAction: 'REWRITE', finalTitle: '2002-2009 Chevrolet Trailblazer Driver Left Tail Light 1622347',
    selectedApplicationScope: { yearRange: '2002-2009', make: 'Chevrolet', model: 'Trailblazer',
      productIdentity: 'Tail Light', applicationIds: ['base', 'ext'] },
    requiredFacts: [{ id: 'year', fact: 'Advertised year range', titleText: '2002-2009', evidenceIds: [] }],
    optionalFacts: []
  }, promptArtifact: { userPayload: {
    existingTitle: { currentTitle: '2002-2009 Chevrolet Trailblazer Driver Left Tail Light 1622347' },
    canonicalListingContext: { vehicle: { preferredYearScope: '2002-2009', eligibleApplications: [
      { id: 'base', startYear: 2002, endYear: 2009,
        evidence: '2002-2009 Chevrolet Trailblazer tail light left side' },
      { id: 'ext', startYear: 2002, endYear: 2006,
        evidence: '2002-2006 Chevrolet Trailblazer EXT tail light left side' }
    ] } }, resolvedListing: { categoryPriorityEvidenceSources: [] }
  } } });
  assert.equal(result.violations.some(item => item.checkId === 'partial-scope-fact'), false);
  assert.equal(result.advisories.some(item => item.checkId === 'unrelated-selected-application'), true);
});

test('rejects only an explicit NO_SPACE omission whose concise text clearly fits', () => {
  const result = validate({ finalTitle: '2013 Nissan Versa ECU 1.6L Automatic 1617704',
    selectedApplicationScope: { yearRange: '2013', applicationIds: [] },
    optionalFacts: [{ id: 'cvt', detail: 'CVT transmission', titleText: 'CVT', included: false,
      materiality: 'BUYER_CRITICAL', omissionReason: 'NO_SPACE' },
    { id: 'mpn', detail: 'MPN', titleText: '123456789012345678901234567890', included: false,
      materiality: 'USEFUL_OPTIONAL', omissionReason: 'LOWER_BUYER_VALUE' }] });
  assert.equal(result.violations.some(item => item.checkId === 'false-no-space'), true);
  assert.equal(result.violations.filter(item => item.checkId === 'false-no-space').length, 1);
});

test('reports false NO_SPACE for a verified useful optional MPN as advisory', () => {
  const result = validate({ finalTitle: '2000-2006 Chevrolet Suburban Rear Drive Shaft 1615696',
    selectedApplicationScope: { yearRange: '2000-2006', applicationIds: [] },
    optionalFacts: [{ id: 'mpn', detail: 'Manufacturer Part Number', titleText: '15109397',
      evidenceIds: ['mpn-evidence'], buyerValueRank: 1, included: false,
      materiality: 'USEFUL_OPTIONAL', omissionReason: 'NO_SPACE' }] });
  assert.equal(result.violations.some(item => item.checkId === 'false-no-space'), false);
  assert.equal(result.advisories.some(item => item.checkId === 'inconsistent-no-space'), true);
  assert.deepEqual(result.normalizedOmissions, []);
});

test('keeps a nonmaterial verified MPN omission advisory', () => {
  const result = validate({ finalTitle: '2006 Honda Pilot Air Bag Control Module 1454645',
    selectedApplicationScope: { yearRange: '2006', applicationIds: [] },
    optionalFacts: [{ id: 'manufacturer-part-number', detail: 'Manufacturer Part Number',
      titleText: '77960S9VA51', evidenceIds: ['mpn-evidence'], included: false,
      materiality: 'NONMATERIAL', omissionReason: 'NO_SPACE' }] });
  assert.equal(result.violations.some(item => item.checkId === 'false-no-space'), false);
  assert.equal(result.advisories.some(item => item.checkId === 'inconsistent-no-space'), true);
});

test('accepts a buyer-facing make when authoritative value adds an inventory taxonomy suffix', () => {
  const input = {
    aiResult: { finalTitle: '2012-2016 GMC Terrain Engine 2.4L LEA NU6 1617747',
      selectedApplicationScope: { yearRange: '2012-2016', make: 'GMC Truck', model: 'Terrain',
        productIdentity: 'Engine', applicationIds: [], evidenceIds: ['make'] }, optionalFacts: [] },
    promptArtifact: { userPayload: {
      canonicalListingContext: { vehicle: {} },
      resolvedListing: {
        authoritativeValues: { brandMake: { value: 'GMC Truck', source: 'itemSpecifics', missing: false } },
        categoryPriorityEvidenceSources: [{ id: 'make', source: 'Source:itemSpecifics', evidence: 'GMC TRUCK' }]
      }
    } },
    ruleResolution: {}
  };
  const displayAccepted = validateV3Preservation(input);
  assert.equal(displayAccepted.violations.some(item => item.checkId === 'authoritative-make-preservation'), false);

  input.ruleResolution.terminologyRules = [{ sourceTerm: 'GMC Truck', replacementTerm: 'GMC' }];
  const accepted = validateV3Preservation(input);
  assert.equal(accepted.violations.some(item => item.checkId === 'authoritative-make-preservation'), false);
});

test('selected application make outranks a conflicting structured make from another application', () => {
  const result = validateV3Preservation({
    aiResult: { finalTitle: '2009-2020 Nissan 370Z Starter Motor 1508358',
      selectedApplicationScope: { yearRange: '2009-2020', make: 'Nissan', model: '370Z',
        productIdentity: 'Starter Motor', applicationIds: ['nissan-app'] }, optionalFacts: [] },
    promptArtifact: { userPayload: { canonicalListingContext: { vehicle: { eligibleApplications: [
      { id: 'nissan-app', startYear: 2009, endYear: 2020,
        evidence: '2009-2020 Nissan 370Z starter motor' }
    ] } }, resolvedListing: { authoritativeValues: {
      brandMake: { value: 'Infiniti', source: 'itemSpecifics', missing: false }
    } } } }, ruleResolution: {}
  });
  assert.equal(result.violations.some(item => item.checkId === 'authoritative-make-preservation'), false);
  assert.equal(result.advisories.some(item => item.checkId === 'authoritative-make-conflict'), true);
});

test('inventory taxonomy display normalization does not depend on a conditional terminology branch', () => {
  const result = validateV3Preservation({
    aiResult: { finalTitle: '2012-2016 GMC Terrain Engine 1617747',
      selectedApplicationScope: { yearRange: '2012-2016', make: 'GMC Truck', model: 'Terrain',
        productIdentity: 'Engine', applicationIds: [], evidenceIds: ['make'] }, optionalFacts: [] },
    promptArtifact: { userPayload: { canonicalListingContext: { vehicle: {} }, resolvedListing: {
      authoritativeValues: { brandMake: { value: 'GMC Truck', source: 'itemSpecifics', missing: false } },
      categoryPriorityEvidenceSources: [{ id: 'make', source: 'Item Specifics', evidence: 'GMC TRUCK' }]
    } } },
    ruleResolution: { terminologyRules: [{ sourceTerm: 'GMC Truck', whenVerified: 'GMC',
      fallback: 'GMC Truck' }] }
  });
  assert.equal(result.violations.some(item => item.checkId === 'authoritative-make-preservation'), false);
});

test('normalizes a false NO_SPACE reason only for a nonmaterial evidenced fact', () => {
  const result = validate({ finalTitle: '2008 Ford Escape Fuse Box 1035968',
    selectedApplicationScope: { yearRange: '2008', applicationIds: [] },
    optionalFacts: [{ id: 'tested', detail: 'Tested wording', titleText: 'Tested',
      evidenceIds: ['title-evidence'], buyerValueRank: 1, included: false,
      materiality: 'NONMATERIAL', omissionReason: 'NO_SPACE' }] });
  assert.deepEqual(result.normalizedOmissions, [{ id: 'tested', omissionReason: 'LOWER_BUYER_VALUE' }]);
});

test('keeps false NO_SPACE blocking for a buyer-critical production restriction', () => {
  const result = validate({ finalTitle: '2013-2015 Ford C-MAX Automatic Transmission 1616508',
    selectedApplicationScope: { yearRange: '2013-2015', applicationIds: [] },
    optionalFacts: [{ id: 'build-date', detail: 'Build date restriction', titleText: 'Thru 03/01/15',
      evidenceIds: ['fitment-evidence'], buyerValueRank: 1, included: false,
      materiality: 'BUYER_CRITICAL', omissionReason: 'NO_SPACE' }] });
  assert.equal(result.violations.some(item => item.checkId === 'false-no-space'), true);
  assert.deepEqual(result.normalizedOmissions, []);
});

test('reports avoidable useful-detail loss without overriding an otherwise completed title', () => {
  const result = validateV3Preservation({
    aiResult: {
      finalDisposition: 'COMPLETED',
      finalTitle: '2013-2016 Ford Fusion Engine 1619183',
      selectedApplicationScope: { yearRange: '2013-2016', applicationIds: [] },
      optionalFacts: [{ id: 'engine-size', detail: 'Engine displacement 2.0L', titleText: '2.0L',
        evidenceIds: ['evidence-title'], buyerValueRank: 1, included: false,
        materiality: 'USEFUL_OPTIONAL', omissionReason: 'LOWER_BUYER_VALUE' }]
    },
    promptArtifact: { userPayload: {
      canonicalListingContext: { vehicle: {} },
      resolvedListing: { categoryPriorityEvidenceSources: [{ id: 'evidence-title',
        source: 'Source:currentEbay',
        evidence: '2013-2016 Ford Fusion Engine 2.0L Turbo GS7Z6007A 1619183' }] }
    } },
    ruleResolution: {}
  });
  assert.equal(result.violations.some(item => item.checkId === 'avoidable-information-loss'), false);
  assert.equal(result.advisories.some(item => item.checkId === 'avoidable-information-loss'), true);
});

test('allows a supported useful detail to remain omitted when its concise wording does not fit', () => {
  const title = `${'X'.repeat(74)} 1619183`;
  const result = validateV3Preservation({
    aiResult: {
      finalDisposition: 'COMPLETED', finalTitle: title,
      selectedApplicationScope: { applicationIds: [] },
      optionalFacts: [{ id: 'engine-size', detail: 'Engine displacement 2.0L', titleText: '2.0L',
        evidenceIds: ['evidence-title'], buyerValueRank: 1, included: false,
        materiality: 'USEFUL_OPTIONAL', omissionReason: 'LOWER_BUYER_VALUE' }]
    },
    promptArtifact: { userPayload: {
      canonicalListingContext: { vehicle: {} },
      resolvedListing: { categoryPriorityEvidenceSources: [{ id: 'evidence-title',
        source: 'Source:currentEbay', evidence: 'Engine 2.0L' }] }
    } }, ruleResolution: {}
  });
  assert.equal(result.violations.some(item => item.checkId === 'avoidable-information-loss'), false);
});

test('does not promote generic promotional source-title wording into a required detail', () => {
  const result = validateV3Preservation({
    aiResult: {
      finalDisposition: 'COMPLETED', finalTitle: '2008 Ford Escape Fuse Box 1035968',
      selectedApplicationScope: { applicationIds: [] },
      optionalFacts: [{ id: 'tested', detail: 'Tested condition wording', titleText: 'Tested',
        evidenceIds: ['evidence-title'], buyerValueRank: 1, included: false,
        materiality: 'USEFUL_OPTIONAL', omissionReason: 'LOWER_BUYER_VALUE' }]
    },
    promptArtifact: { userPayload: {
      canonicalListingContext: { vehicle: {} },
      resolvedListing: { categoryPriorityEvidenceSources: [{ id: 'evidence-title',
        source: 'Source:currentEbay', evidence: '2008 Ford Escape Fuse Box Tested 1035968' }] }
    } }, ruleResolution: {}
  });
  assert.equal(result.violations.some(item => item.checkId === 'avoidable-information-loss'), false);
});

test('does not force a source-title date restriction across applications that do not all support it', () => {
  const result = validateV3Preservation({
    aiResult: {
      finalDisposition: 'COMPLETED', finalTitle: '2013-2015 Ford C-MAX Automatic Transmission 1616508',
      selectedApplicationScope: { applicationIds: ['early', 'late'] },
      optionalFacts: [{ id: 'build-date', detail: 'Production restriction', titleText: 'Thru 03/01/15',
        evidenceIds: ['evidence-title'], buyerValueRank: 1, included: false,
        materiality: 'USEFUL_OPTIONAL', omissionReason: 'LOWER_BUYER_VALUE' }]
    },
    promptArtifact: { userPayload: {
      canonicalListingContext: { vehicle: { eligibleApplications: [
        { id: 'early', evidence: '2013-2014 Ford C-MAX Automatic Transmission' },
        { id: 'late', evidence: '2015 Ford C-MAX Automatic Transmission Thru 03/01/15' }
      ] } },
      resolvedListing: { categoryPriorityEvidenceSources: [{ id: 'evidence-title',
        source: 'Source:currentEbay',
        evidence: '2013-2015 Ford C-MAX Automatic Transmission Thru 03/01/15 1616508' }] }
    } }, ruleResolution: {}
  });
  assert.equal(result.violations.some(item => item.checkId === 'avoidable-information-loss'), false);
});

test('reports a body-style qualifier flattened across years without token-based rejection', () => {
  const result = validate({ finalTitle: '2007-2013 BMW 328i Front Drive Shaft AWD Coupe 1614271',
    selectedApplicationScope: { yearRange: '2007-2013', make: 'BMW', model: '328i',
      productIdentity: 'Front Drive Shaft', applicationIds: ['early', 'late'] }, optionalFacts: [] }, {
    preferredYearScope: '2007-2013', eligibleApplications: [
      { id: 'early', startYear: 2007, endYear: 2012,
        evidence: '2007-2012 BMW 328i front drive shaft AWD' },
      { id: 'late', startYear: 2013, endYear: 2013,
        evidence: '2013 BMW 328i front drive shaft AWD Coupe' }
    ]
  });
  assert.equal(result.violations.some(item => item.checkId === 'partial-scope-qualifier'), false);
  assert.equal(result.advisories.some(item => item.checkId === 'partial-scope-qualifier'), true);
});

test('shared exclusion remains blocking when omission broadens selectable compatibility', () => {
  const result = validate({ finalTitle: '2014-2015 Lexus GS350 Power Window Switch 1627036',
    selectedApplicationScope: { yearRange: '2014-2015', make: 'Lexus', model: 'GS350',
      productIdentity: 'Power Window Switch', applicationIds: ['app'] }, optionalFacts: [] }, {
    eligibleApplications: [{ id: 'app', startYear: 2014, endYear: 2015,
      evidence: '2014-2015 Lexus GS350 power window switch without blind spot alert' }]
  });
  assert.equal(result.violations.some(item => item.checkId === 'missing-shared-exclusion'), false);
  assert.equal(result.advisories.some(item => item.checkId === 'missing-shared-exclusion'), true);
});

test('AI-declared buyer-critical shared exclusion remains blocking when omitted', () => {
  const result = validate({ finalTitle: '2014-2015 Lexus GS350 Power Window Switch 1627036',
    selectedApplicationScope: { yearRange: '2014-2015', make: 'Lexus', model: 'GS350',
      productIdentity: 'Power Window Switch', applicationIds: ['app'] },
    optionalFacts: [{ id: 'blind-spot', detail: 'Without blind spot alert',
      titleText: 'Without Blind Spot Alert', included: true, materiality: 'BUYER_CRITICAL' }] }, {
    eligibleApplications: [{ id: 'app', startYear: 2014, endYear: 2015,
      evidence: '2014-2015 Lexus GS350 power window switch without blind spot alert' }]
  });
  assert.equal(result.violations.some(item => item.checkId === 'missing-shared-exclusion'), true);
});

test('rejects a coherent supported expansion without an explicit expansion policy', () => {
  const result = validate({ finalTitle: '2003-2005 Mercedes-Benz C240 Window Switch 12345',
    selectedApplicationScope: { yearRange: '2003-2005', make: 'Mercedes-Benz', model: 'C240',
      productIdentity: 'Window Switch', applicationIds: ['app'] }, optionalFacts: [] }, {
    preferredYearScope: '2003', advertisedModelHint: 'C240', eligibleApplications: [
      { id: 'app', startYear: 2003, endYear: 2005,
        evidence: '2003-2005 Mercedes-Benz C240 window switch' }
    ]
  });
  assert.equal(result.violations.some(item => item.checkId === 'advertised-scope-preservation'), true);
});

test('accepts buyer-facing make without an inventory taxonomy suffix when selected evidence supports it', () => {
  const result = validateV3Preservation({
    aiResult: { finalTitle: '2009-2010 Ford F-150 Sun Visor 12345',
      selectedApplicationScope: { yearRange: '2009-2010', make: 'Ford Truck', model: 'F150',
        productIdentity: 'Sun Visor', applicationIds: ['app'] }, optionalFacts: [] },
    promptArtifact: { userPayload: {
      canonicalListingContext: { vehicle: { eligibleApplications: [
        { id: 'app', startYear: 2009, endYear: 2010, evidence: '2009-2010 Ford F-150 sun visor' }
      ] } },
      resolvedListing: { authoritativeValues: { brandMake: { value: 'Ford Truck' } } }
    } }, ruleResolution: {}
  });
  assert.equal(result.violations.some(item => item.checkId === 'authoritative-make-preservation'), false);
  assert.equal(result.violations.some(item => item.checkId === 'selected-model-application'), false);
  assert.equal(result.violations.some(item => item.checkId === 'selected-make-application'), false);
});

test('does not accept a short numeric model from an unrelated application number', () => {
  const result = validateV3Preservation({
    aiResult: { finalTitle: '2015 Mazda 5 Control Module 5 Speed 12345',
      selectedApplicationScope: { yearRange: '2015', make: 'Mazda', model: '5',
        productIdentity: 'Control Module', applicationIds: ['app'] }, optionalFacts: [] },
    promptArtifact: { userPayload: {
      canonicalListingContext: { vehicle: { eligibleApplications: [
        { id: 'app', startYear: 2015, endYear: 2015,
          evidence: '2015 Mazda CX-5 control module 5 speed' }
      ] } },
      resolvedListing: { authoritativeValues: { brandMake: { value: 'Mazda' } } }
    } }, ruleResolution: {}
  });
  assert.equal(result.violations.some(item => item.checkId === 'selected-model-application'), true);
});

test('AI-declared atomic qualifier cannot be flattened across only part of selected scope', () => {
  const result = validate({ finalTitle: '2013-2017 Audi Q5 Climate Control VIN FP 1622074',
    selectedApplicationScope: { yearRange: '2013-2017', make: 'Audi', model: 'Q5',
      productIdentity: 'Climate Control', applicationIds: ['early', 'late'] },
    requiredFacts: [{ id: 'vin-fp', fact: '2017 VIN FP application', titleText: 'VIN FP' }],
    optionalFacts: [] }, { eligibleApplications: [
    { id: 'early', startYear: 2013, endYear: 2016, evidence: '2013-2016 Audi Q5 climate control' },
    { id: 'late', startYear: 2017, endYear: 2017, evidence: '2017 Audi Q5 climate control VIN FP' }
  ] });
  assert.equal(result.violations.some(item => item.checkId === 'partial-scope-fact'), true);
});

test('allows a qualifier shared by every selected application', () => {
  const result = validate({ finalTitle: '2007-2013 BMW 328i Front Drive Shaft AWD 1614271',
    selectedApplicationScope: { yearRange: '2007-2013', make: 'BMW', model: '328i',
      productIdentity: 'Front Drive Shaft', applicationIds: ['early', 'late'] }, optionalFacts: [] }, {
    preferredYearScope: '2007-2013', eligibleApplications: [
      { id: 'early', startYear: 2007, endYear: 2012,
        evidence: '2007-2012 BMW 328i front drive shaft AWD' },
      { id: 'late', startYear: 2013, endYear: 2013,
        evidence: '2013 BMW 328i front drive shaft AWD Coupe' }
    ]
  });
  assert.equal(result.violations.some(item => item.checkId === 'partial-scope-qualifier'), false);
});

test('rejects selected applications that describe another make or product function', () => {
  const result = validate({ finalTitle: '2003-2006 Chrysler Sebring Body Control Module 1292097',
    selectedApplicationScope: { yearRange: '2003-2006', make: 'Chrysler', model: 'Sebring',
      productIdentity: 'Body Control Module', applicationIds: ['lamps', 'dodge-bcm'] }, optionalFacts: [] }, {
    preferredYearScope: '2003-2006', eligibleApplications: [
      { id: 'lamps', startYear: 2003, endYear: 2005,
        evidence: '2003-2005 Chrysler Sebring Lamps under dash' },
      { id: 'dodge-bcm', startYear: 2006, endYear: 2006,
        evidence: '2006 Dodge Stratus Body Control Module under dash' }
    ]
  });
  assert.equal(result.violations.some(item => item.checkId === 'selected-make-application'), true);
  assert.equal(result.violations.some(item => item.checkId === 'selected-product-application'), true);
});

test('reports configured equivalent duplication as advisory', () => {
  const result = validate({ finalTitle: '2013 Hyundai Tucson ECU Engine Control Module 1617847',
    selectedApplicationScope: { yearRange: '2013', applicationIds: [] }, optionalFacts: [] }, {}, {
    terminologyRules: [{ sourceTerm: 'Engine Control Module', replacementTerm: 'ECU' }], synonyms: []
  });
  assert.equal(result.violations.length, 0);
  assert.equal(result.advisories.some(item => item.checkId === 'configured-redundancy'), true);
});

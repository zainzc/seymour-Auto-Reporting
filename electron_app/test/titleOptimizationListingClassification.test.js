const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyTitleOptimizationListing } = require('../src/services/titleOptimizationListingClassificationService');

test('an incidental transmission word in an existing control-module title does not select the transmission family', () => {
  const result = classifyTitleOptimizationListing({
    listingResolution: { normalized: { fields: { existingTitle: {
      value: 'Chassis ECM Transmission Right Hand Dash Fits 14-17 LEXUS CT200H'
    } } } },
    context: { ipnPrefix: '591', itemSpecificPart: 'Control Module' }
  });

  assert.equal(result.family, 'general');
  assert.equal(result.sources.some(source => source.type === 'existing-title'), false);
});

test('an authoritative structured transmission identity selects the transmission family', () => {
  const result = classifyTitleOptimizationListing({
    context: { ipnPrefix: '400', itemSpecificPart: 'Automatic Transmission' }
  });

  assert.equal(result.family, 'transmission');
  assert.equal(result.resolved, true);
});

test('transmission parts and control modules do not select the transmission assembly family', () => {
  for (const itemSpecificPart of ['Automatic Transmission Parts', 'Transmission Valve Body',
    'Transmission Control Module', 'Chassis ECM Transmission']) {
    const result = classifyTitleOptimizationListing({ context: { itemSpecificPart } });
    assert.equal(result.family, 'general', itemSpecificPart);
  }
});

test('prefix 300 remains the authoritative engine classifier', () => {
  const result = classifyTitleOptimizationListing({ context: { ipnPrefix: '300' } });
  assert.equal(result.family, 'engine');
  assert.equal(result.reason, 'canonical-ipn-prefix');
});

test('exact prefix 400 selects a complete transmission but adjacent transmission-part prefixes do not', () => {
  const complete = classifyTitleOptimizationListing({ context: { ipnPrefix: '400' } });
  assert.equal(complete.family, 'transmission');
  assert.equal(complete.reason, 'canonical-ipn-prefix');

  for (const prefix of ['408', '419', '4000']) {
    const component = classifyTitleOptimizationListing({
      context: { ipnPrefix: prefix, categoryPart: 'Transmission Parts' }
    });
    assert.equal(component.family, 'general', prefix);
  }
});

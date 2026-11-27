const test = require('node:test');
const assert = require('node:assert/strict');
const { buildCanonicalListingContext } = require('../src/services/titleOptimizationCanonicalContextService');

test('canonical context preserves supported advertised scope and keeps vehicle as one tuple', () => {
  const context = buildCanonicalListingContext({
    listingResolution: {
      normalized: { fields: { existingTitle: { value: '2015 Mazda 6 Tail Light 1588507' } } },
      resolved: { fields: {
        year: { resolvedValue: '2015', resolvedSource: 'currentEbay' },
        brandMake: { resolvedValue: 'Mazda', resolvedSource: 'itemSpecifics' },
        model: { resolvedValue: '6', resolvedSource: 'currentEbay' },
        part: { resolvedValue: 'Tail Light', resolvedSource: 'itemSpecifics' },
        sku: { resolvedValue: '1588507', resolvedSource: 'sku' }
      }, conflicts: [] }
    },
    ruleResolution: {
      titleStructure: { selected: { id: 'general' } },
      terminologyRules: [{ id: 'term-1' }], categoryRules: [{ id: 'cat-1' }],
      restrictedTerms: { rules: [{ id: 'restricted-1' }] }, systemRules: [{ id: 'sr-1' }]
    },
    titleFitmentCandidates: {
      advertisedYearScope: { yearRange: '2015', source: 'existingTitle' },
      advertisedApplicationHint: { modelText: '6', source: 'existingTitle' },
      eligibleCandidates: [{ id: 'title-fitment-001', startYear: 2014, endYear: 2017,
        evidence: '2014-2017 Mazda 6 tail light' }]
    }
  });

  assert.equal(context.vehicle.advertisedYearScope.value, '2015');
  assert.equal(context.vehicle.advertisedYearScope.state, 'VERIFIED');
  assert.deepEqual(context.vehicle.sourceFields, { year: '2015', make: 'Mazda', model: '6' });
  assert.equal(context.vehicle.selectionPolicy, 'RESOLVE_ONE_ATOMIC_TUPLE_FROM_ONE_ADVERTISED_APPLICATION');
  assert.deepEqual(context.vehicle.eligibleApplicationIds, ['title-fitment-001']);
  assert.deepEqual(context.vehicle.allowedYearScopes, ['2015', '2014-2017']);
  assert.equal(context.vehicle.preferredYearScope, '2015');
  assert.equal(context.vehicle.advertisedMakeHint, 'Mazda');
  assert.equal(context.product.part.value, 'Tail Light');
  assert.equal(context.sku.value, '1588507');
  assert.deepEqual(context.applicableRuleIds, {
    titleStructure: ['general'], terminology: ['term-1'], synonyms: [], prefix: [],
    category: ['cat-1'], restrictedTerms: ['restricted-1'], systemRules: ['sr-1'], flagReasons: []
  });
});

test('canonical context exposes source conflicts instead of guessing a winner', () => {
  const context = buildCanonicalListingContext({ listingResolution: { resolved: {
    fields: { side: { resolvedValue: 'Driver Left', resolvedSource: 'itemSpecifics' } },
    conflicts: [{ field: 'side', winner: 'Driver Left', alternatives: [{ value: 'Passenger Right' }] }]
  } } });

  assert.equal(context.fields.side.state, 'CONFLICTING');
  assert.equal(context.conflicts.length, 1);
});

test('canonical context does not prefer an advertised range with a coverage gap', () => {
  const context = buildCanonicalListingContext({
    listingResolution: { resolved: { fields: {}, conflicts: [] } },
    titleFitmentCandidates: {
      advertisedYearScope: { yearRange: '2010-2014', source: 'existingTitle' },
      eligibleCandidates: [
        { id: 'row-1', startYear: 2010, endYear: 2011, evidence: '2010-2011 Ford Fusion' },
        { id: 'row-2', startYear: 2013, endYear: 2014, evidence: '2013-2014 Ford Fusion' }
      ]
    }
  });

  assert.equal(context.vehicle.preferredYearScope, null);
  assert.deepEqual(context.vehicle.allowedYearScopes, ['2010-2011', '2013-2014']);
});

test('canonical context supplies a trusted fallback year when parsed fitment is unavailable', () => {
  const context = buildCanonicalListingContext({
    listingResolution: { resolved: { fields: {
      year: { resolvedValue: '2012', resolvedSource: 'currentEbay' }
    }, conflicts: [] } },
    titleFitmentCandidates: { eligibleCandidates: [] }
  });

  assert.deepEqual(context.vehicle.allowedYearScopes, ['2012']);
  assert.equal(context.vehicle.preferredYearScope, '2012');
});

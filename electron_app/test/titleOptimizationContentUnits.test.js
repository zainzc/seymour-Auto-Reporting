const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeContentUnits, removalRank } = require('../src/services/titleOptimizationContentUnitsService');

test('parenthetical grouping preserves mandatory evidence and never permits partial removal', () => {
  const units = normalizeContentUnits([{ text: '(VIN', required: false, evidenceIds: ['a'] },
    { text: 'Z)', required: true, evidenceIds: ['b'] }]);
  assert.equal(units.length, 1);
  assert.equal(units[0].text, '(VIN Z)');
  assert.equal(units[0].required, true);
  assert.deepEqual(units[0].evidenceIds, ['a', 'b']);
});

test('removal order follows configured rule rather than a fixed MPN-first policy', () => {
  const rules = [{ id: 'SR-08', behavior: '1. Synonym enrichment 2. Redundant duplicates 3. Filler 4. Optional MPN 5. Descriptors' }];
  assert.ok(removalRank('synonym', rules) < removalRank('mpn', rules));
  assert.ok(removalRank('mpn', rules) < removalRank('descriptor', rules));
  assert.equal(removalRank('mpn', [{ id: 'SR-08', behavior: '1. MPN 2. Synonyms' }]), 0);
});

test('structured removal policy takes precedence over explanatory prose', () => {
  const rules = [{ id: 'SR-08', behavior: '1. MPN 2. Synonyms',
    removalOrder: ['synonym', 'duplicate', 'filler', 'mpn', 'descriptor'] }];
  assert.equal(removalRank('synonym', rules), 0);
  assert.equal(removalRank('mpn', rules), 3);
});

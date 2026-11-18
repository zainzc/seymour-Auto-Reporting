const test = require('node:test');
const assert = require('node:assert/strict');
const { represents } = require('../src/services/titleOptimizationRepresentationService');

test('negative option wording cannot match unrelated scattered words', () => {
  assert.equal(represents('Without heating; Power Folding', 'Without Power Folding'), false);
  assert.equal(represents('w/o power folding', 'without power folding'), true);
  assert.equal(represents('Engine Control Module ECU ECM', 'Engine Control Module ECM'), true);
  assert.equal(represents('Thru 12/31/08', 'Thru 12/31/07'), false);
});

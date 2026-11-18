const test = require('node:test');
const assert = require('node:assert/strict');
const fixtures = require('./fixtures/phase74-rendering-acceptance.json');
const { evaluateFixture } = require('../scripts/evaluate-phase74-fixtures.cjs');
for (const fixture of fixtures) test(`labeled rendering: ${fixture.name}`, () => {
  const result = evaluateFixture(fixture);
  assert.deepEqual(result.failures, []);
});

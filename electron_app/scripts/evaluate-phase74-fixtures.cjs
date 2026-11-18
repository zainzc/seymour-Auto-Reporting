// Labeled offline renderer evaluation. No network, credentials or Airtable writes.
const fs = require('node:fs');
const path = require('node:path');
const { assembleTitleFromConfiguredSegments } = require('../src/services/titleOptimizationTitleAssemblyService');
const { validateMechanicalTitle } = require('../src/services/titleOptimizationAiDecisionService');

function evaluateFixture(item) {
  const sourceResolution = item.sourceResolution || { resolved: { fields: { sku: { resolvedValue: '123' } } } };
  const ruleResolution = item.ruleResolution || { titleStructure: { selected: { segments: [
    { key: 'part', kind: 'field' }, { key: 'detail', kind: 'field', optional: true }] } } };
  const result = assembleTitleFromConfiguredSegments(item.aiResult, ruleResolution, sourceResolution);
  const checked = validateMechanicalTitle({ sourceResolution, ruleResolution, candidateTitle: result.generatedTitle });
  const failures = [];
  for (const phrase of item.expected.includes || []) if (!checked.validatedTitle.includes(phrase)) failures.push(`Missing: ${phrase}`);
  for (const phrase of item.expected.excludes || []) if (checked.validatedTitle.includes(phrase)) failures.push(`Unexpected: ${phrase}`);
  if (item.expected.title && checked.validatedTitle !== item.expected.title) failures.push('Title differs from approved result');
  if (typeof item.expected.lengthReview === 'boolean' &&
      checked.violations.some(check => check.checkId === 'length-80') !== item.expected.lengthReview) failures.push('Incorrect length decision');
  return { name: item.name, passed: !failures.length, title: checked.validatedTitle, failures };
}

if (require.main === module) {
  const file = process.argv[2] || path.join(__dirname, '../test/fixtures/phase74-rendering-acceptance.json');
  const results = JSON.parse(fs.readFileSync(file, 'utf8')).map(evaluateFixture);
  console.log(JSON.stringify({ mode: 'offline-labeled-rendering', total: results.length,
    passed: results.filter(item => item.passed).length, results }, null, 2));
  process.exitCode = results.some(item => !item.passed) ? 1 : 0;
}
module.exports = { evaluateFixture };

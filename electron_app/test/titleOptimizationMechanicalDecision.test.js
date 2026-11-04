const test = require('node:test');
const assert = require('node:assert/strict');
const { validateMechanicalTitle } = require('../src/services/titleOptimizationAiDecisionService');

test('production mechanical gate rejects a vehicle tuple unsupported by its cited fitment row', () => {
  const result = validateMechanicalTitle({
    sourceResolution: { resolved: { fields: { sku: { resolvedValue: '12345' } } } },
    candidateTitle: '2008 Nissan QX56 Door Mirror 12345',
    vehicleDecision: { resolved: true, yearRange: '2008', make: 'Nissan', model: 'QX56',
      evidenceIds: ['title-fitment-001'], source: 'title-fitment-001', evidence: null,
      reason: 'Selected application.' },
    promptArtifact: { userPayload: { resolvedListing: { titleFitmentCandidates: {
      candidates: [{ id: 'title-fitment-001', evidence: '2008 Infiniti QX56 door mirror' }],
      eligibleCandidates: [{ id: 'title-fitment-001', evidence: '2008 Infiniti QX56 door mirror' }]
    } } } }
  });

  assert.equal(result.outcome, 'RETAIN_EXISTING_REQUIRED');
  assert.equal(result.violations.some(item => item.checkId === 'vehicle-evidence'), true);
});

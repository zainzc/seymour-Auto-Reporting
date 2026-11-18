const test = require('node:test');
const assert = require('node:assert/strict');
const { validateMechanicalTitle } = require('../src/services/titleOptimizationAiDecisionService');

test('review notes describe the actual AI blocker rather than a successful rewrite', () => {
  const { decideAiTitle } = require('../src/services/titleOptimizationAiDecisionService');
  const result = decideAiTitle({ validationResult: { validatedTitle: '2020 Buick Speedometer 123', violations: [] },
    aiResult: { finalDisposition: 'NEEDS_REVIEW', titleReviewReason: 'UPGRADE_SUPPORTED_IDENTITY',
      titleReviewNotes: 'Rewrote title successfully.', blockingIssues: [
        { reasonCode: 'FITMENT_CONFLICT', detail: 'Confirm whether this cluster supports navigation.' }
      ] } });
  assert.equal(result.reviewNotes, 'Confirm whether this cluster supports navigation.');
  assert.doesNotMatch(result.reviewReason, /UPGRADE/);
});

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

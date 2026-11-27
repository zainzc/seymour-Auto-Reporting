const test = require('node:test');
const assert = require('node:assert/strict');
const { replayEvents } = require('../scripts/audit-phase74-log.cjs');

test('offline audit replays V3 through the active candidate selector', () => {
  const payload = { titleCandidateContractVersion: 3,
    existingTitle: { currentTitle: '2010 Ford Taurus Fuse Box 12345' },
    resolvedListing: { authoritativeValues: { sku: { value: '12345' } },
      categoryPriorityEvidenceSources: [{ id: 'evidence-1', evidence: '2010 Ford Taurus Fuse Box' }] },
    canonicalListingContext: { vehicle: { preferredYearScope: '2010', eligibleApplications: [
      { id: 'app-1', startYear: 2010, endYear: 2010, evidence: '2010 Ford Taurus Fuse Box' }
    ] } }, sourceFactInventory: [] };
  const ai = { titleCandidateContractVersion: 3, titleAction: 'REWRITE',
    selectedApplicationScope: { applicationIds: ['app-1'], yearRange: '2010', make: 'Ford', model: 'Taurus',
      productIdentity: 'Fuse Box', titleText: '2010 Ford Taurus Fuse Box', evidenceIds: ['evidence-1'] },
    requiredFacts: [], optionalFacts: [], sourceFactDecisions: {}, restrictedTermDecisions: [],
    titleBody: '2010 Ford Taurus Fuse Box', titleBodyCharacterCount: 25,
    finalDisposition: 'COMPLETED', blockingIssues: [], generatedDescription: 'Description',
    shortDescription: 'Short', titleReviewReason: 'Completed', titleReviewNotes: 'Completed.' };
  const request = { event: 'request', attemptId: 'one', ipn: '646-00001', requestBody: { messages: [
    { role: 'user', content: JSON.stringify(payload) }
  ] } };
  const response = { event: 'response', attemptId: 'one', ipn: '646-00001', recordId: 'rec-1',
    responseBody: { choices: [{ message: { content: JSON.stringify(ai) } }] } };
  const result = replayEvents([request, response]);
  assert.equal(result.mode, 'offline-active-v3-replay');
  assert.equal(result.passing, 1);
  assert.equal(result.results[0].title, '2010 Ford Taurus Fuse Box 12345');
});

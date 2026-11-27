// Offline replay of saved V3 model decisions through the active production selector. No API or Airtable writes.
const fs = require('node:fs');
const { selectTitleCandidate } = require('../src/services/titleOptimizationCandidateSelectionService');
const { decideAiTitle } = require('../src/services/titleOptimizationAiDecisionService');

function text(value) { return value == null ? '' : String(value).replace(/\s+/g, ' ').trim(); }

function replayEvents(events = []) {
  const attempts = new Map();
  const records = [];
  for (const event of events) {
    if (event.event === 'request') attempts.set(event.attemptId, event);
    if (event.event !== 'response') continue;
    const request = attempts.get(event.attemptId);
    if (!request) throw new Error(`Missing request for ${event.attemptId}`);
    const payload = JSON.parse(request.requestBody.messages.find(item => item.role === 'user').content);
    const ai = JSON.parse(event.responseBody.choices[0].message.content);
    const authoritative = payload.resolvedListing?.authoritativeValues || {};
    const value = field => authoritative[field] && typeof authoritative[field] === 'object'
      ? authoritative[field].value : authoritative[field];
    const source = { normalized: { fields: { existingTitle: { value: payload.existingTitle?.currentTitle || '' } } },
      resolved: { fields: { sku: { resolvedValue: value('sku') } } } };
    const policy = payload.titlePolicy || {};
    const rules = { listingContext: { ipnPrefix: text(request.ipn).split(/[-.]/)[0], sku: value('sku') },
      restrictedTerms: { rules: Object.values(policy.restrictedTerms?.groups || {}).flat() },
      terminologyRules: policy.terminologyRules || [], categoryRules: policy.categoryRules || [],
      deterministicTitlePart: policy.deterministicTitlePart,
      titleStructure: { selected: policy.selectedTitleStructure } };
    const promptArtifact = { userPayload: payload };
    const selection = selectTitleCandidate(ai, rules, source, promptArtifact);
    const resolvedLengthOnlyReview = selection.status === 'selected' &&
      text(ai.finalDisposition).toUpperCase() === 'NEEDS_REVIEW' &&
      !(selection.genuineBlockingIssues || []).length;
    const effectiveAi = resolvedLengthOnlyReview
      ? { ...ai, finalDisposition: 'COMPLETED', blockingIssues: [], titleReviewStatus: 'Completed' } : ai;
    const violations = selection.status === 'selected' ? [] : (selection.failedChecks || []).map(item => ({
      checkId: item.checkId || 'title-candidate-contract', status: 'RETAIN_EXISTING_REQUIRED',
      message: item.message || 'No valid title candidate was returned.' }));
    const validation = { outcome: violations.length ? 'RETAIN_EXISTING_REQUIRED' : 'PASS',
      validatedTitle: selection.selectedTitle || selection.reviewDraft || selection.generatedTitle || '',
      violations, warnings: [], checks: selection.candidateEvaluations || [] };
    const decision = decideAiTitle({ validationResult: validation, aiResult: effectiveAi, promptArtifact });
    records.push({ recordId: event.recordId, ipn: event.ipn, title: validation.validatedTitle,
      characters: validation.validatedTitle.length, status: decision.reviewRequired ? 'NEEDS_REVIEW' : 'COMPLETED',
      blockers: [...new Set([...(selection.failedChecks || []).map(item => item.checkId),
        ...(selection.genuineBlockingIssues || []).map(item => item.code || item.reasonCode)].filter(Boolean))],
      advisories: (selection.advisories || []).map(item => item.checkId), aiDisposition: ai.finalDisposition });
  }
  const blockerCounts = {};
  for (const record of records) for (const blocker of record.blockers) {
    blockerCounts[blocker] = (blockerCounts[blocker] || 0) + 1;
  }
  return { mode: 'offline-active-v3-replay', records: records.length,
    passing: records.filter(item => item.status === 'COMPLETED').length,
    needsReview: records.filter(item => item.status === 'NEEDS_REVIEW').length,
    blockerCounts, failures: records.filter(item => item.status === 'NEEDS_REVIEW'), results: records };
}

function readEvents(path) {
  return fs.readFileSync(path, 'utf8').split(/\r?\n/).filter(line => line.trim()).map((line, index) => {
    try { return JSON.parse(line); } catch { throw new Error(`Invalid JSONL at line ${index + 1}`); }
  });
}

if (require.main === module) {
  const path = process.argv[2];
  if (!path) throw new Error('Usage: node scripts/audit-phase74-log.cjs <run.jsonl>');
  console.log(JSON.stringify(replayEvents(readEvents(path)), null, 2));
}

module.exports = { replayEvents, readEvents };

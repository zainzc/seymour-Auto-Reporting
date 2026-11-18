// Offline replay of saved model decisions. No API calls or Airtable writes.
const fs = require('node:fs');
const { assembleTitleFromConfiguredSegments } = require('../src/services/titleOptimizationTitleAssemblyService');
const { validateMechanicalTitle } = require('../src/services/titleOptimizationAiDecisionService');
const { validateTitleRuleContract } = require('../src/services/titleOptimizationRuleContractService');

const path = process.argv[2];
if (!path) throw new Error('Usage: node scripts/audit-phase74-log.cjs <run.jsonl>');
const attempts = new Map();
const records = [];
for (const [index, line] of fs.readFileSync(path, 'utf8').split(/\r?\n/).entries()) {
  if (!line.trim()) continue;
  let event;
  try { event = JSON.parse(line); } catch { throw new Error(`Invalid JSONL at line ${index + 1}`); }
  if (event.event === 'request') attempts.set(event.attemptId, event);
  if (event.event !== 'response') continue;
  const request = attempts.get(event.attemptId);
  if (!request) throw new Error(`Missing request for ${event.attemptId}`);
  const payload = JSON.parse(request.requestBody.messages.find(item => item.role === 'user').content);
  const ai = JSON.parse(event.responseBody.choices[0].message.content);
  const policy = payload.titlePolicy;
  const authoritative = payload.resolvedListing.authoritativeValues || {};
  const value = field => {
    const candidate = authoritative[field];
    return typeof candidate === 'object' && candidate !== null ? candidate.value : candidate;
  };
  const source = { normalized: { fields: { existingTitle: { value: payload.existingTitle.currentTitle } } },
    resolved: { fields: { sku: { resolvedValue: value('sku') } } } };
  const rules = {
    titleStructure: { selected: policy.selectedTitleStructure },
    listingContext: { ipnPrefix: request.ipn.split(/[-.]/)[0], sku: value('sku') },
    restrictedTerms: { rules: Object.values(policy.restrictedTerms?.groups || {}).flat() },
    terminologyRules: policy.terminologyRules || [],
    categoryRules: policy.categoryRules || [], deterministicTitlePart: policy.deterministicTitlePart
  };
  const assembled = assembleTitleFromConfiguredSegments(ai, rules, source);
  const mechanical = validateMechanicalTitle({ sourceResolution: source, ruleResolution: rules,
    promptArtifact: { userPayload: payload }, candidateTitle: assembled.generatedTitle,
    vehicleDecision: ai.vehicleDecision });
  const contract = validateTitleRuleContract({ aiResult: assembled, sourceResolution: source,
    ruleResolution: rules, promptArtifact: { userPayload: payload }, candidateTitle: mechanical.validatedTitle });
  const blockers = [
    ...(ai.blockingIssues || []).map(item => item.reasonCode),
    ...Object.values(ai.explicitQualifierDecisions || {}).filter(item => item.disposition === 'BLOCKING').map(() => 'AI_QUALIFIER'),
    ...(ai.materialRestrictions || []).filter(item => item.disposition === 'BLOCKING').map(() => 'AI_MATERIAL'),
    ...mechanical.violations.map(item => item.checkId), ...contract.violations.map(item => item.checkId)
  ];
  records.push({ recordId: event.recordId, ipn: event.ipn, title: mechanical.validatedTitle,
    characters: mechanical.validatedTitle.length, blockers: [...new Set(blockers)],
    aiDisposition: ai.finalDisposition, repairs: assembled.titleStructureAssembly });
}
const counts = {};
for (const record of records) for (const blocker of record.blockers) counts[blocker] = (counts[blocker] || 0) + 1;
console.log(JSON.stringify({ mode: 'offline-saved-response-replay', records: records.length,
  passing: records.filter(item => !item.blockers.length && item.aiDisposition === 'COMPLETED').length,
  blockerCounts: counts, failures: records.filter(item => item.blockers.length) }, null, 2));

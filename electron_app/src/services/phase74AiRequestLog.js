const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function buildIdentity() {
  const hash = crypto.createHash('sha256');
  for (const file of ['titleOptimizationRuntimeService.js', 'titleOptimizationRuntimePromptBuilderService.js',
    'titleOptimizationTitleAssemblyService.js', 'titleOptimizationFactRenderingService.js',
    'titleOptimizationRuleContractService.js', 'titleOptimizationCanonicalContextService.js',
    'titleOptimizationRuntimeSourceResolutionService.js', 'titleOptimizationRuntimeRuleResolutionService.js',
    'titleOptimizationContentUnitsService.js', 'titleOptimizationEvidencePolicy.js',
    'titleOptimizationCandidateSelectionService.js',
    'titleOptimizationSegmentContractService.js',
    'titleOptimizationFitmentSelectionService.js', 'phase74TitleDescriptionService.js',
    'titleOptimizationVehicleDecisionService.js', 'phase4AiEvaluatorService.js']) {
    hash.update(file).update(fs.readFileSync(path.join(__dirname, file)));
  }
  return { appVersion: require('../../package.json').version, contractVersion: 4,
    rendererDigest: hash.digest('hex'), commit: process.env.PHASE74_BUILD_COMMIT || null };
}

function recordPersistence(log, batch, state, error = null) {
  if (!log) return;
  for (const record of batch) {
    try {
      log.append({ event: 'persistence', kind: 'airtable-write', listing: { recordId: record.id },
        persistence: { state, fields: Object.keys(record.fields || {}), error: error ? String(error.message || error) : null } });
    } catch (failure) { console.warn(`[Phase7.4 AI Request Log] Persistence logging failed: ${failure.message}`); }
  }
}

function defaultLogDirectory() {
  try {
    const { app } = require('electron');
    if (app && typeof app.getPath === 'function') {
      return path.join(app.getPath('userData'), 'phase74-ai-logs');
    }
  } catch (_) {
    // Node tests and non-Electron runs use the local application directory.
  }
  return path.join(process.cwd(), 'phase74-ai-logs');
}

function createPhase74AiRequestLog({ directory = defaultLogDirectory(), now = new Date() } = {}) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const filePath = path.join(directory, `phase74-ai-requests-${stamp}-${process.pid}.jsonl`);
  const identity = buildIdentity();
  fs.writeFileSync(filePath, '', { flag: 'wx', mode: 0o600 });
  return {
    filePath,
    append({ event, attemptId, kind, listing, requestBody, responseBody, error, result, persistence }) {
      fs.appendFileSync(filePath, `${JSON.stringify({
        time: new Date().toISOString(),
        event,
        buildIdentity: identity,
        attemptId,
        kind,
        recordId: listing?.recordId || null,
        ipn: listing?.ipn || null,
        ...(event === 'request' ? { requestBody } : {}),
        ...(event === 'response' ? { responseBody } : {}),
        ...(event === 'error' ? { error } : {}),
        ...(event === 'result' ? { result } : {}),
        ...(event === 'persistence' ? { persistence } : {})
      })}\n`);
    }
  };
}

module.exports = { createPhase74AiRequestLog, recordPersistence };

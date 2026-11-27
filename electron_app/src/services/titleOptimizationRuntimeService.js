const { normalizeAndResolveListing } = require('./titleOptimizationRuntimeSourceResolutionService');
const { resolveApplicableTitleOptimizationRules } = require('./titleOptimizationRuntimeRuleResolutionService');
const { buildTitleOptimizationRuntimePrompt } = require('./titleOptimizationRuntimePromptBuilderService');
const { validateMechanicalTitle, decideAiTitle } = require('./titleOptimizationAiDecisionService');
const { validateTitleRuleContract } = require('./titleOptimizationRuleContractService');
const { assembleTitleFromConfiguredSegments } = require('./titleOptimizationTitleAssemblyService');
const { selectTitleCandidate } = require('./titleOptimizationCandidateSelectionService');

const RUNTIME_STATUSES = Object.freeze({
  COMPLETED: 'COMPLETED',
  BYPASSED: 'BYPASSED',
  CONFIG_SNAPSHOT_FAILURE: 'CONFIG_SNAPSHOT_FAILURE',
  SOURCE_RESOLUTION_FAILURE: 'SOURCE_RESOLUTION_FAILURE',
  RULE_RESOLUTION_FAILURE: 'RULE_RESOLUTION_FAILURE',
  PROMPT_BUILD_FAILURE: 'PROMPT_BUILD_FAILURE',
  AI_FAILURE: 'AI_FAILURE',
  AI_RESPONSE_PARSE_FAILURE: 'AI_RESPONSE_PARSE_FAILURE',
  VALIDATOR_FAILURE: 'VALIDATOR_FAILURE',
  DECISION_FAILURE: 'DECISION_FAILURE'
});

function normalizeText(value) {
  if (Array.isArray(value)) return normalizeText(value[0]);
  if (value === null || value === undefined) return '';
  return String(value).replace(/\s+/g, ' ').trim();
}

function containsWholeWord(value, term) {
  const escaped = normalizeText(term).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return Boolean(escaped && new RegExp(`(?:^|[^a-z0-9])${escaped}(?=$|[^a-z0-9])`, 'i').test(normalizeText(value)));
}

function removeUnsupportedDescriptionConditions(aiResult = {}, promptArtifact = {}, ruleResolution = {}) {
  const evidence = (promptArtifact?.userPayload?.resolvedListing?.categoryPriorityEvidenceSources || [])
    .map(item => normalizeText(item?.evidence)).filter(Boolean);
  const unsupportedConditions = ['Used', 'New', 'Rebuilt', 'Remanufactured']
    .filter(term => !evidence.some(value => containsWholeWord(value, term)));
  const neverIntroduce = (ruleResolution?.restrictedTerms?.rules || [])
    .filter(rule => normalizeText(rule?.ruleType).toLowerCase() === 'never-introduce')
    .map(rule => normalizeText(rule?.term))
    .filter(Boolean);
  const evidenceCheckTerms = (ruleResolution?.restrictedTerms?.rules || [])
    .filter(rule => normalizeText(rule?.ruleType).toLowerCase() === 'requires-authorization')
    .map(rule => normalizeText(rule?.term))
    .filter(term => term && !evidence.some(value => containsWholeWord(value, term)));
  const unsupported = [...new Set([...unsupportedConditions, ...neverIntroduce, ...evidenceCheckTerms])];
  if (!unsupported.length) return aiResult;
  const clean = value => {
    let output = normalizeText(value);
    for (const term of unsupported) {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      output = output.replace(new RegExp(`(^|[^a-z0-9])${escaped}(?=$|[^a-z0-9])`, 'ig'), '$1');
    }
    return normalizeText(output).replace(/\s+([,.;:])/g, '$1');
  };
  let sanitized = aiResult;
  if (typeof aiResult.generatedDescription === 'string') {
    const generatedDescription = clean(aiResult.generatedDescription);
    if (generatedDescription !== aiResult.generatedDescription) {
      sanitized = { ...sanitized, generatedDescription };
    }
  }
  if (typeof aiResult.shortDescription === 'string') {
    const shortDescription = clean(aiResult.shortDescription);
    if (shortDescription !== aiResult.shortDescription) {
      sanitized = { ...sanitized, shortDescription };
    }
  }
  return sanitized;
}

function assertRuntimeTitleAvailable(aiResult = {}, stage = 'Runtime') {
  if (!normalizeText(aiResult.generatedTitle) && aiResult?.titleStructureAssembly?.status !== 'invalid') {
    throw new Error(`${stage} AI response is missing generatedTitle.`);
  }
}


function sanitizeError(error) {
  const text = normalizeText(error?.message || error || 'Unknown runtime failure');
  return text
    .replace(/(api[_-]?key|authorization|bearer|token|secret)\s*[:=]?\s*[^\s,;]+/gi, '$1=[redacted]')
    .slice(0, 300);
}

function isRetryableAiTransportFailure(error) {
  const message = normalizeText(error?.message || error);
  const status = Number(error?.response?.status || error?.status || 0);
  return /timeout|timed out|econnreset|econnrefused|socket hang up|network error|temporar/i.test(message) ||
    status === 408 || status === 429 || status >= 500;
}

function baseResult(listing = {}) {
  return {
    contractVersion: 1,
    runtimeMode: 'authoritative',
    authoritative: true,
    status: 'PENDING',
    listing: {
      recordId: listing.recordId || listing.listingRecord?.id || null,
      ipn: listing.ipn || null
    },
    configuration: { version: null, digest: null },
    output: null,
    sourceResolution: null,
    ruleResolution: null,
    promptMetadata: null,
    canonicalContext: null,
    aiResult: null,
    validation: null,
    decision: null,
    attempts: [],
    fitmentReview: null,
    ruleDecision: null,
    errors: []
  };
}

function fail(result, status, error) {
  result.status = status;
  result.errors.push({ stage: status, message: sanitizeError(error) });
  return result;
}

function writableOutput(aiResult = {}, decision = {}, proposedTitle = '', existingTitle = '', fitmentReview = null) {
  const bypassed = decision.decision === 'BYPASSED_MANUAL_OVERRIDE';
  const accepted = decision.decision === 'ACCEPT_CANDIDATE' && decision.reviewRequired !== true;
  const retainedExistingTitle = accepted && Boolean(existingTitle) &&
    String(existingTitle).trim() === normalizeText(decision.finalTitle);
  const proposal = normalizeText(proposedTitle || aiResult.generatedTitle);
  const reviewProposal = ['NEEDS_REVIEW', 'RETAIN_EXISTING'].includes(decision.decision)
    ? proposal
    : '';
  return {
    title: accepted ? normalizeText(decision.finalTitle) : reviewProposal,
    proposedTitle: proposal,
    description: normalizeText(aiResult.generatedDescription),
    shortDescription: normalizeText(aiResult.shortDescription),
    reviewStatus: bypassed ? 'Skipped - Manual Override' : accepted ? 'Completed' : 'Needs Review',
    reviewReason: bypassed ? normalizeText(decision.reviewReason) || 'manual_override' :
      accepted ? retainedExistingTitle ? 'Existing title retained - already compliant' : 'completed' :
        normalizeText(decision.reviewReason) || 'manual_review_required',
    reviewNotes: bypassed ? normalizeText(decision.reviewNotes) || 'Automated title generation was skipped.' :
      accepted ? acceptedReviewNotes(aiResult, decision, retainedExistingTitle) : conciseReviewNotes(aiResult, decision, fitmentReview)
  };
}

function conciseText(value, maximum = 220) {
  const text = normalizeText(value).replace(/<[^>]+>/g, '');
  if (text.length <= maximum) return text;
  return `${text.slice(0, Math.max(0, maximum - 3)).trimEnd()}...`;
}

function conciseSentence(value, maximum = 220) {
  const normalized = normalizeText(value).replace(/<[^>]+>/g, '');
  const first = normalized.match(/^(.+?[.!?])(?:\s|$)/)?.[1] || normalized;
  return conciseText(first, maximum);
}

function acceptedReviewNotes(aiResult = {}, _decision = {}, retainedExistingTitle = false) {
  if (retainedExistingTitle) {
    const notes = normalizeText(aiResult.titleReviewNotes);
    return notes && !/\b(?:rewrote|rewritten|removed|conflicts?|unsupported|unresolved|needs review)\b/i.test(notes)
      ? conciseSentence(notes, 160)
      : 'Existing title retained: it already meets the supplied evidence and configured title rules.';
  }
  const assembly = aiResult.titleStructureAssembly || {};
  if (assembly.lengthAdjustments?.length || assembly.compactedSegments?.length) {
    return `Title updated using configured structure; optional wording was reduced or shortened. Final length: ${assembly.finalCharacterCount} characters.`;
  }
  if (!retainedExistingTitle && assembly.convertedFromRetain === true) {
    return assembly.qualifierRepairs?.length
      ? 'Title updated from supplied evidence and configured structure; verified source-title qualifiers were preserved.'
      : 'Title updated from supplied evidence to follow the configured title structure.';
  }
  if (assembly.omittedForLength?.length) {
    return 'Title updated from supplied evidence; lower-priority optional wording was omitted to meet the 80-character limit.';
  }
  if (assembly.omittedAsDuplicate?.length) {
    return 'Title updated from supplied evidence; duplicate optional wording was omitted.';
  }
  const aiNotes = normalizeText(aiResult.titleReviewNotes);
  if (/\b(?:existing|previous|source|current)\s+title\s+(?:was\s+|is\s+)?retained\b|\bretained\s+(?:the\s+)?(?:existing|previous|source|current)\s+title\b/i.test(aiNotes)) {
    return 'Title updated from supplied evidence using the configured structure; the previous title was not retained.';
  }
  const aiMarkedCompleted = normalizeText(aiResult.finalDisposition).toUpperCase() === 'COMPLETED' ||
    normalizeText(aiResult.titleReviewStatus).toLocaleLowerCase('en-US') === 'completed';
  if (aiMarkedCompleted && aiNotes && !/\b(?:needs review|unresolved|cannot verify|unsupported claim)\b/i.test(aiNotes)) {
    return conciseSentence(aiNotes, 160);
  }
  if (retainedExistingTitle) {
    return 'Existing title retained: it already meets the supplied evidence and configured title rules.';
  }
  return 'AI marked the title complete after reviewing supplied evidence and configured rules; SKU and 80-character checks passed.';
}

function conciseReviewNotes(aiResult = {}, decision = {}, fitmentReview = null) {
  const failures = (decision.degradationChecks || [])
    .filter(check => ['FAIL', 'BLOCK', 'RETAIN_EXISTING_REQUIRED'].includes(check?.status));
  const failure = failures[0];
  if (failure?.checkId?.endsWith('length-80')) {
    const length = normalizeText(failure.message).match(/(\d+)\s+characters?/i)?.[1];
    return `Needs Review: Title is ${length || 'over'} characters (80 max). Shorten without removing verified fitment.`;
  }
  if (failure?.checkId?.endsWith('restricted-term-authorization')) {
    const term = normalizeText(failure.message).match(/verify\s+(.+?)\s+from/i)?.[1];
    return `Needs Review: ${term ? `"${term}"` : 'A restricted claim'} lacks supporting listing evidence. Confirm it or remove it.`;
  }
  if (failure?.checkId?.endsWith('restricted-term-prohibited')) {
    return `Needs Review: A configured prohibited term appears in the title. Remove it before publishing.`;
  }
  if (failure?.checkId?.endsWith('unsupported-claim-self-audit')) {
    return 'Needs Review: AI flagged an unsupported title claim. Verify it against the listing evidence.';
  }
  if (failure?.checkId?.endsWith('source-conflict-self-audit')) {
    return 'Needs Review: AI found conflicting source evidence. Confirm the correct listing detail.';
  }
  if (failure?.checkId?.endsWith('title-structure-assembly')) {
    const aiNote = normalizeText(aiResult.titleReviewNotes);
    return aiNote && normalizeText(aiResult.titleReviewStatus).toLowerCase() === 'needs review'
      ? conciseText(aiNote, 240)
      : 'Needs Review: The title could not be assembled from the configured structure. Confirm the unresolved listing identity.';
  }
  if (failure?.checkId?.endsWith('invalid-fitment-date')) {
    const date = normalizeText(failure.message).match(/\(([^)]+)\)/)?.[1];
    return `Needs Review: Part Fitment has an invalid date${date ? ` (${date})` : ''}. Correct the source data before rerunning.`;
  }
  if (failure?.checkId?.endsWith('ai-fitment-review')) {
    const detail = normalizeText(failure.message);
    return conciseText(`Needs Review: Fitment could not be confirmed. ${detail}`, 240);
  }

  const reason = normalizeText(decision.reviewReason || aiResult.titleReviewReason)
    .replace(/[_-]+/g, ' ');
  const aiNeedsReview = normalizeText(aiResult.finalDisposition).toUpperCase() === 'NEEDS_REVIEW' ||
    normalizeText(aiResult.titleReviewStatus).toLowerCase() === 'needs review';
  const fitmentNote = fitmentReview?.verdict === 'REVIEW'
    ? normalizeText(fitmentReview.reason).match(/Earlier title finding:\s*(.+)$/i)?.[1] || fitmentReview.reason
    : '';
  const blockerDetail = (aiResult.blockingIssues || []).find(item => normalizeText(item.detail))?.detail;
  const sourceNote = normalizeText(fitmentNote || (aiNeedsReview ? blockerDetail || aiResult.titleReviewNotes : '') ||
    (!aiNeedsReview && failure ? failure.message : '') || decision.reviewNotes ||
    aiResult.titleReviewNotes || failedCheckSummary(decision))
    .replace(/\b(?:Runtime accepted|No issues identified)\.?/gi, ' ')
    .replace(/\s+/g, ' ').trim();
  const sentence = sourceNote.match(/^(.+?[.!?])(?:\s|$)/)?.[1] || sourceNote;
  const details = conciseText(sentence, 160);
  const normalizedReason = reason && !['manual review required', 'manual_review_required'].includes(reason.toLowerCase())
    ? conciseText(reason, 65)
    : '';
  const content = [normalizedReason, details && normalizedReason && details.toLowerCase().includes(normalizedReason.toLowerCase())
    ? '' : details].filter(Boolean).join('. ');
  return conciseText(`Needs Review: ${content || 'Check the listing evidence and confirm the unresolved title detail.'}`, 240);
}

function failedCheckSummary(decision = {}) {
  return (decision.degradationChecks || [])
    .filter(check => check?.status === 'FAIL')
    .map(check => [check.checkId, check.field, check.message].map(normalizeText).filter(Boolean).join(':'))
    .join(' | ');
}

function categoryPriorityDetailsSummary(aiResult = {}) {
  const details = Array.isArray(aiResult.categoryPriorityDetails) ? aiResult.categoryPriorityDetails : [];
  return JSON.stringify(details.map(item => ({
    detail: normalizeText(item?.detail),
    verified: item?.verified === true,
    source: item?.source == null ? null : normalizeText(item.source),
    evidence: item?.evidence == null ? null : normalizeText(item.evidence)
  })));
}

function compactValue(value, maximum = 180) {
  return normalizeText(value).replace(/<[^>]+>/g, '').slice(0, maximum);
}

function buildRuleDecision({ sourceResolution = {}, ruleResolution = {}, validation = {}, decision = {}, aiResult = {} } = {}) {
  const classification = ruleResolution.listingClassification || null;
  const ignoredEvidence = Object.values(sourceResolution?.normalized?.derived || {})
    .filter(item => item?.contentRole === 'boilerplate')
    .map(item => ({
      logicalKey: item.logicalKey || null,
      sourceFieldName: compactValue(item.sourceFieldName) || null,
      reason: 'boilerplate'
    }));
  return {
    classification: classification ? {
      family: classification.family,
      resolved: classification.resolved === true,
      reason: classification.reason || null,
      sources: (classification.sources || []).map(item => ({
        type: item.type,
        value: compactValue(item.value),
        family: item.family
      })),
      conflicts: (classification.conflicts || []).map(item => ({
        type: item.type,
        value: compactValue(item.value),
        family: item.family
      }))
    } : null,
    ignoredEvidence,
    matchedCategoryRules: (ruleResolution.categoryRules || []).map(entry => ({
      id: entry.rule?.id || null,
      categoryName: entry.rule?.categoryName || null,
      matchedBy: entry.matchedBy || [],
      priorityDetails: entry.priorityDetails || entry.rule?.priorityDetails || []
    })),
    selectedStructure: ruleResolution.titleStructure?.selected ? {
      id: ruleResolution.titleStructure.selected.id,
      name: ruleResolution.titleStructure.selected.structureName,
      reason: ruleResolution.titleStructure.reason
    } : null,
    applicableRestrictedTerms: (ruleResolution.restrictedTerms?.rules || []).map(rule => ({
      id: rule.id || null,
      term: rule.term,
      ruleType: rule.ruleType,
      scope: rule.scope || null
    })),
    sourceConflicts: (sourceResolution?.resolved?.conflicts || []).map(conflict => ({
      field: conflict.field,
      winner: compactValue(conflict.resolvedValue),
      alternatives: (conflict.conflicts || []).map(item => ({
        source: item.source,
        value: compactValue(item.value)
      }))
    })),
    aiRuleDecisions: {
      productDecision: aiResult.productDecision || null,
      vehicleDecision: aiResult.vehicleDecision || null,
      selectedApplicationScope: aiResult.selectedApplicationScope || null,
      finalDisposition: aiResult.finalDisposition || null,
      blockingIssues: aiResult.blockingIssues || [],
      titleCandidateContractVersion: aiResult.titleCandidateContractVersion || null,
      titleAction: aiResult.titleAction || null,
      finalTitle: aiResult.finalTitle || null,
      requiredFacts: aiResult.requiredFacts || [],
      optionalFacts: aiResult.optionalFacts || [],
      titleCandidates: aiResult.titleCandidates || [],
      titleCandidateSelection: aiResult.titleCandidateSelection || null,
      runtimeCharacterCount: Number.isInteger(aiResult?.titleCandidateSelection?.runtimeCharacterCount)
        ? aiResult.titleCandidateSelection.runtimeCharacterCount : null,
      calculatedTitle: aiResult.calculatedTitle || null,
      calculatedCharacterCount: Number.isInteger(aiResult.calculatedCharacterCount)
        ? aiResult.calculatedCharacterCount : null,
      categoryPriorityDetails: aiResult.categoryPriorityDetails || [],
      materialRestrictions: aiResult.materialRestrictions || [],
      restrictedTermDecisions: aiResult.restrictedTermDecisions || [],
      titleStructureAssembly: aiResult.titleStructureAssembly || null,
      terminologyDecisions: aiResult.terminologyDecisions || [],
      ruleSelfAudit: aiResult.ruleSelfAudit || null
    },
    checks: validation.ruleContract?.checks || validation.violations || [],
    finalDisposition: decision.decision || null,
    reviewReason: decision.reviewReason || null
  };
}

async function runTitleOptimizationRuntime({ listing = {}, options = {}, dependencies = {} } = {}) {
  const result = baseResult(listing);
  const logger = dependencies.logger || console;
  // Production architecture: one semantic decision per listing. A second call may
  // repair only an unusable transport/schema response; it must not reinterpret a
  // valid semantic decision, compress a title, or independently review fitment.
  const aiFollowupCallsEnabled = false;
  const responseRetryEnabled = options.enableAiResponseRetry !== false;
  const independentAiReviewEnabled = false;
  let snapshot;
  let sourceResolution;
  let ruleResolution;
  let promptArtifact;
  let aiResult = {};
  let validation;
  let decision;
  let generationCalls = 0;
  const executeAi = async artifact => {
    generationCalls += 1;
    const sku = normalizeText(sourceResolution?.resolved?.fields?.sku?.resolvedValue ||
      sourceResolution?.normalized?.fields?.sku?.value || ruleResolution?.listingContext?.sku).replace(/^#+/, '');
    const prefix = normalizeText(ruleResolution?.listingContext?.ipnPrefix || ruleResolution?.prefixRule?.normalizedPrefix);
    const suffix = sku ? `${prefix === '257' ? '#' : ''}${sku}` : '';
    const previousTitle = artifact?.userPayload?.correction?.previousTitle;
    const previousNormalized = previousTitle ? validateMechanicalTitle({ sourceResolution, ruleResolution,
      candidateTitle: previousTitle }).validatedTitle : null;
    const response = await dependencies.executeAi({ promptArtifact: { ...artifact, userPayload: { ...artifact.userPayload,
      runtimeBudgetContext: {
        requiredSkuSuffix: suffix || null,
        maximumTitleBodyCharacters: suffix ? 80 - suffix.length - 1 : null,
        previousTitleCharactersAfterSku: previousNormalized?.length ?? null
      }
    } }, listing, options });
    const evidenceSafeResponse = removeUnsupportedDescriptionConditions(response, artifact, ruleResolution);
    if ([1, 2, 3].includes(Number(evidenceSafeResponse?.titleCandidateContractVersion))) {
      const titleCandidateSelection = selectTitleCandidate(
        evidenceSafeResponse, ruleResolution, sourceResolution, artifact
      );
      const runtimeResolvedLengthOnlyReview = titleCandidateSelection.status === 'selected' &&
        normalizeText(evidenceSafeResponse.finalDisposition).toUpperCase() === 'NEEDS_REVIEW' &&
        !(titleCandidateSelection.genuineBlockingIssues || []).length;
      return {
        ...evidenceSafeResponse,
        generatedTitle: titleCandidateSelection.generatedTitle,
        titleCandidateSelection,
        ...(runtimeResolvedLengthOnlyReview ? {
          finalDisposition: 'COMPLETED',
          titleReviewStatus: 'Completed',
          blockingIssues: [],
          titleReviewReason: 'completed',
          titleReviewNotes: 'Runtime verified the selected complete title is within the 80-character limit.'
        } : {})
      };
    }
    return assembleTitleFromConfiguredSegments(evidenceSafeResponse, ruleResolution, sourceResolution);
  };
  const validateAiResult = (artifact, currentAiResult) => {
    if ([1, 2, 3].includes(Number(currentAiResult?.titleCandidateContractVersion))) {
      const selection = currentAiResult.titleCandidateSelection || {};
      const violations = selection.status === 'selected' ? [] : (selection.failedChecks || []).map(item => ({
        checkId: item.checkId || 'title-candidate-contract', status: 'RETAIN_EXISTING_REQUIRED',
        message: item.message || 'No mechanically valid title candidate was returned.'
      }));
      return {
        outcome: violations.length ? 'RETAIN_EXISTING_REQUIRED' : 'PASS',
        validatedTitle: selection.selectedTitle || selection.reviewDraft || currentAiResult.generatedTitle || '',
        violations,
        warnings: [],
        checks: selection.candidateEvaluations || [],
        ruleContract: { passed: violations.length === 0, checks: selection.candidateEvaluations || [], violations }
      };
    }
    const validationInputs = {
      snapshot,
      sourceResolution,
      ruleResolution,
      promptArtifact: artifact,
      candidateTitle: currentAiResult.generatedTitle || '',
      enforceLengthValidation: options.enforceLengthValidation === true,
      categoryPriorityDetails: currentAiResult.categoryPriorityDetails || [],
      sideDecision: currentAiResult.sideDecision,
      vehicleDecision: currentAiResult.vehicleDecision
    };
    const mechanical = { ...(dependencies.validate || validateMechanicalTitle)(validationInputs) };
    if (currentAiResult?.titleStructureAssembly?.status === 'invalid') {
      const violation = {
        checkId: 'title-structure-assembly',
        status: 'RETAIN_EXISTING_REQUIRED',
        message: currentAiResult.titleStructureAssembly.errors.join(' ')
      };
      mechanical.outcome = 'RETAIN_EXISTING_REQUIRED';
      mechanical.violations = [...(mechanical.violations || []), violation];
    }
    const contract = validateTitleRuleContract({
      aiResult: currentAiResult,
      sourceResolution,
      ruleResolution,
      promptArtifact: artifact,
      candidateTitle: mechanical.validatedTitle || validationInputs.candidateTitle
    });
    if (contract.passed) return { ...mechanical, ruleContract: contract };
    return {
      ...mechanical,
      outcome: 'RETAIN_EXISTING_REQUIRED',
      valid: false,
      safeToContinue: false,
      checks: [...(mechanical.checks || []), ...contract.checks],
      violations: [...(mechanical.violations || []), ...contract.violations],
      ruleContract: contract
    };
  };

  try {
    if (typeof dependencies.loadSnapshot !== 'function') throw new Error('Runtime snapshot loader is not configured.');
    snapshot = await dependencies.loadSnapshot({ listing, options });
    result.configuration.version = snapshot?.metadata?.configurationVersion || null;
    result.configuration.digest = snapshot?.metadata?.configurationDigest || null;
  } catch (error) {
    return fail(result, RUNTIME_STATUSES.CONFIG_SNAPSHOT_FAILURE, error);
  }

  try {
    sourceResolution = (dependencies.resolveSource || normalizeAndResolveListing)({
      runtimeSnapshot: snapshot,
      listingRecord: listing.listingRecord,
      masterRecord: listing.masterRecord,
      fields: options.fields || []
    });
    result.sourceResolution = sourceResolution;
  } catch (error) {
    return fail(result, RUNTIME_STATUSES.SOURCE_RESOLUTION_FAILURE, error);
  }

  try {
    ruleResolution = (dependencies.resolveRules || resolveApplicableTitleOptimizationRules)({
      runtimeSnapshot: snapshot,
      listingResolution: sourceResolution
    });
    result.ruleResolution = ruleResolution;
  } catch (error) {
    return fail(result, RUNTIME_STATUSES.RULE_RESOLUTION_FAILURE, error);
  }

  try {
    promptArtifact = (dependencies.buildPrompt || buildTitleOptimizationRuntimePrompt)({
      runtimeSnapshot: snapshot,
      listingResolution: sourceResolution,
      applicableRules: ruleResolution
    });
    result.promptMetadata = promptArtifact?.metadata || null;
    result.canonicalContext = promptArtifact?.userPayload?.canonicalListingContext || null;
  } catch (error) {
    return fail(result, RUNTIME_STATUSES.PROMPT_BUILD_FAILURE, error);
  }

  const fitmentSelection = promptArtifact?.userPayload?.resolvedListing?.titleFitmentCandidates || {};
  const blockingFitmentIssue = (fitmentSelection.sourceIssues || []).find(issue =>
    issue?.code === 'INVALID_FITMENT_DATE');
  if (blockingFitmentIssue) {
    const issueValue = normalizeText(blockingFitmentIssue.value);
    const issueEvidence = normalizeText(blockingFitmentIssue.evidence);
    const reviewNotes = `${normalizeText(blockingFitmentIssue.message)} Correct the source data before generating a title` +
      `${issueEvidence ? `; source evidence: ${issueEvidence}` : ''}.`;
    result.status = RUNTIME_STATUSES.COMPLETED;
    result.validation = {
      outcome: 'BLOCK',
      validatedTitle: '',
      violations: [{ checkId: 'invalid-fitment-date', message: reviewNotes }],
      warnings: []
    };
    const existingTitle = normalizeText(promptArtifact?.userPayload?.existingTitle?.currentTitle ||
      sourceResolution?.resolved?.fields?.title?.resolvedValue || sourceResolution?.normalized?.fields?.existingTitle?.value);
    result.decision = {
      decision: 'NEEDS_REVIEW',
      finalTitle: existingTitle,
      reviewRequired: true,
      reviewReason: 'Invalid Part Fitment date',
      reviewNotes,
      degradationChecks: [{ checkId: 'invalid-fitment-date', status: 'BLOCK', message: reviewNotes }]
    };
    result.output = writableOutput({}, result.decision, existingTitle, existingTitle);
    result.output.generationSkipped = true;
    logger.info?.(
      `[Phase7.4 Runtime] recordId='${result.listing.recordId || ''}' ipn='${result.listing.ipn || ''}' ` +
      `config='${result.configuration.version || ''}' status='${result.status}' ` +
      `acceptedTitle='${result.output.title}' titleWriteAction='${result.output.title ? 'WRITE_ITEM_TITLE' : 'PRESERVE_ITEM_TITLE'}' ` +
      `fitmentResolution='${normalizeText(fitmentSelection.resolution)}' ` +
      `decision='NEEDS_REVIEW' reviewReason='Invalid Part Fitment date' ` +
      `failedChecks='invalid-fitment-date:${reviewNotes}' generationCalls=0 invalidValue='${issueValue}'`
    );
    return result;
  }

  if (promptArtifact?.kind !== 'title-generation-bypass') {
    try {
      if (typeof dependencies.executeAi !== 'function') throw new Error('Runtime AI executor is not configured.');
      aiResult = await executeAi(promptArtifact);
      assertRuntimeTitleAvailable(aiResult);
      result.aiResult = aiResult;
    } catch (error) {
      const status = /missing generatedTitle|titleSegments|title candidate|candidate contract|assembled title|json|parse/i.test(String(error?.message || error))
        ? RUNTIME_STATUSES.AI_RESPONSE_PARSE_FAILURE
        : RUNTIME_STATUSES.AI_FAILURE;
      const retryableFailure = status === RUNTIME_STATUSES.AI_RESPONSE_PARSE_FAILURE ||
        isRetryableAiTransportFailure(error);
      const candidateContract = [1, 2, 3].includes(Number(promptArtifact?.metadata?.titleCandidateContractVersion ||
        promptArtifact?.userPayload?.titleCandidateContractVersion));
      if (candidateContract || !retryableFailure || !responseRetryEnabled) return fail(result, status, error);
      try {
        aiResult = await executeAi({
          ...promptArtifact,
          userPayload: { ...promptArtifact.userPayload, correction: {
            instruction: status === RUNTIME_STATUSES.AI_RESPONSE_PARSE_FAILURE
              ? 'The previous response could not be parsed or did not satisfy the required title-candidate contract. Return the complete unchanged JSON contract using only the original supplied evidence.'
              : 'The previous request failed before a usable response was received. Process the unchanged original evidence and return the complete required JSON contract.'
          } }
        });
        assertRuntimeTitleAvailable(aiResult);
        result.aiResult = aiResult;
      } catch (retryError) {
        return fail(result, RUNTIME_STATUSES.AI_RESPONSE_PARSE_FAILURE, retryError);
      }
    }
  }

  try {
    validation = validateAiResult(promptArtifact, aiResult);
    result.validation = validation;
  } catch (error) {
    return fail(result, RUNTIME_STATUSES.VALIDATOR_FAILURE, error);
  }

  try {
    decision = (dependencies.decide || decideAiTitle)({
      snapshot,
      sourceResolution,
      ruleResolution,
      promptArtifact,
      validationResult: validation,
      aiResult
    });
    result.decision = decision;
  } catch (error) {
    return fail(result, RUNTIME_STATUSES.DECISION_FAILURE, error);
  }

  const recordAttempt = () => ({
    proposedTitle: normalizeText(aiResult.generatedTitle),
    finalTitle: decision?.finalTitle || '',
    decision: decision?.decision,
    failedChecks: failedCheckSummary(decision)
  });
  if (promptArtifact?.kind !== 'title-generation-bypass') result.attempts.push(recordAttempt());
  // One semantic result per listing. Only the transport/schema recovery above
  // may repeat a request; title correction, compression and reviewer calls are
  // intentionally absent from the production execution path.

  result.status = decision?.decision === 'BYPASSED_MANUAL_OVERRIDE' ? RUNTIME_STATUSES.BYPASSED : RUNTIME_STATUSES.COMPLETED;
  const existingTitle = normalizeText(sourceResolution?.resolved?.fields?.title?.resolvedValue || sourceResolution?.normalized?.fields?.existingTitle?.value);
  const reviewProposal = normalizeText(aiResult.generatedTitle);
  result.output = writableOutput(aiResult, decision, reviewProposal,
    promptArtifact?.userPayload?.existingTitle?.currentTitle || existingTitle, result.fitmentReview);
  result.ruleDecision = buildRuleDecision({ sourceResolution, ruleResolution, validation, decision, aiResult });
  const titleWriteAction = result.output.title ? 'WRITE_ITEM_TITLE' : 'PRESERVE_ITEM_TITLE';
  logger.info?.(
    `[Phase7.4 Runtime] recordId='${result.listing.recordId || ''}' ipn='${result.listing.ipn || ''}' ` +
      `config='${result.configuration.version || ''}' status='${result.status}' ` +
      `configDigest='${result.configuration.digest || ''}' ` +
      `overrideStatus='${normalizeText(sourceResolution?.normalized?.manualOverride?.canonicalStatus)}' ` +
      `existingTitle='${existingTitle}' proposedTitle='${normalizeText(aiResult.generatedTitle)}' ` +
      `acceptedTitle='${result.output.title}' titleWriteAction='${titleWriteAction}' ` +
      `fitmentResolution='${normalizeText(fitmentSelection.resolution)}' ` +
      `fitmentApplications=${JSON.stringify(fitmentSelection.distinctApplications || [])} ` +
      `decision='${decision?.decision || ''}' reviewReason='${result.output.reviewReason}' ` +
      `failedChecks='${failedCheckSummary(decision)}' ` +
      `generationCalls=${generationCalls} ` +
      `fitmentReview=${JSON.stringify(result.fitmentReview)} ` +
      `sideDecision=${JSON.stringify(aiResult.sideDecision || null)} ` +
      `vehicleDecision=${JSON.stringify(validation.vehicleVerification || aiResult.vehicleDecision || null)} ` +
      `canonicalContext=${JSON.stringify(result.canonicalContext)} ` +
      `attempts=${JSON.stringify(result.attempts)} ` +
      `categoryPriorityDetails=${categoryPriorityDetailsSummary(aiResult)} ` +
      `ruleDecision=${JSON.stringify(result.ruleDecision)}`
  );
  return result;
}

module.exports = {
  RUNTIME_STATUSES,
  runTitleOptimizationRuntime
};

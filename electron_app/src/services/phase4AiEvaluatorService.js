const axios = require('axios');
const crypto = require('crypto');
const { retryWithBackoff } = require('../utils/retry');
const { buildSegmentContract } = require('./titleOptimizationSegmentContractService');

function normalizeText(value) {
  return String(value || '').trim();
}

function clampConfidence(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 0;
  if (parsed < 0) return 0;
  if (parsed > 1) return 1;
  return parsed;
}

function tryParseJson(text) {
  try {
    return JSON.parse(text);
  } catch (error) {
    return null;
  }
}

function extractJsonObject(text) {
  const direct = tryParseJson(text);
  if (direct) return direct;
  const match = String(text || '').match(/\{[\s\S]*\}/);
  if (!match) return null;
  return tryParseJson(match[0]);
}

function readParsedText(parsed = {}, keys = []) {
  for (const key of keys) {
    const value = normalizeText(parsed?.[key]);
    if (value) return value;
  }
  return '';
}

function isPromptCacheUnsupported(error) {
  const status = Number(error?.response?.status || 0);
  if (status !== 400) return false;
  const body =
    String(error?.response?.data?.error?.message || '') ||
    String(error?.response?.data?.message || '') ||
    String(error?.message || '');
  const text = body.toLowerCase();
  return text.includes('prompt_cache_key') || text.includes('unknown parameter');
}

function parseIpnSet(value) {
  const text = String(value || '');
  if (!text.trim()) return new Set();
  return new Set(
    text
      .split(/[\n,;|]+/)
      .map(item => normalizeText(item).toUpperCase())
      .filter(Boolean)
  );
}

function normalizeTextArray(values = [], maxItems = 500) {
  if (!Array.isArray(values)) return [];
  const out = [];
  for (const value of values) {
    const text = normalizeText(value);
    if (!text) continue;
    out.push(text);
    if (out.length >= maxItems) break;
  }
  return out;
}

function cleanupFitmentApplicationText(value) {
  return normalizeText(value)
    .replace(/^(?:fits\b\s*)+/i, '')
    .replace(/[.;,\s]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function normalizeFitmentRewriteOutput(value) {
  const normalized = normalizeText(value)
    .replace(/\r/g, '\n')
    .replace(/\.\s+(?=\d{4}(?:-\d{4})?\b)/g, ';\n')
    .replace(/\n+/g, '\n');

  if (!normalized) return '';

  const applications = normalized
    .split(/(?:\s*;\s*|\n+)/)
    .map(item => cleanupFitmentApplicationText(item))
    .filter(Boolean);

  if (applications.length === 0) {
    const single = cleanupFitmentApplicationText(normalized);
    return single ? `Fits ${single}` : '';
  }

  return [`Fits ${applications[0]}`, ...applications.slice(1)].join('; ');
}

const PHASE74_TITLE_RESPONSE_FORMAT = Object.freeze({
  type: 'json_schema',
  json_schema: {
    name: 'phase74_title_description_output',
    strict: true,
    schema: {
      type: 'object',
      additionalProperties: false,
      required: [
        'generatedTitle',
        'generatedDescription',
        'shortDescription',
        'reasoningSummary',
        'titleReviewStatus',
        'titleReviewReason',
        'titleReviewNotes',
        'categoryPriorityDetails'
      ],
      properties: {
        generatedTitle: { type: 'string' },
        generatedDescription: { type: 'string' },
        shortDescription: { type: 'string' },
        reasoningSummary: { type: 'string' },
        titleReviewStatus: {
          type: 'string',
          enum: ['Completed', 'Needs Review', 'Skipped - Manual Override']
        },
        titleReviewReason: { type: 'string' },
        titleReviewNotes: { type: 'string' },
        categoryPriorityDetails: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['detail', 'verified', 'source', 'evidence'],
            properties: {
              detail: { type: 'string' },
              verified: { type: 'boolean' },
              source: { type: ['string', 'null'] },
              evidence: { type: ['string', 'null'] }
            }
          }
        }
      }
    }
  }
});

function phase74TitleResponseFormat({ titleSegmentsAreCanonical = false } = {}) {
  const responseFormat = JSON.parse(JSON.stringify(PHASE74_TITLE_RESPONSE_FORMAT));
  if (titleSegmentsAreCanonical) {
    responseFormat.json_schema.schema.required = responseFormat.json_schema.schema.required
      .filter(key => key !== 'generatedTitle');
    delete responseFormat.json_schema.schema.properties.generatedTitle;
  }
  return responseFormat;
}

function phase74TitleCandidateResponseFormat() {
  const stringArray = { type: 'array', items: { type: 'string' } };
  const candidate = {
    type: 'object', additionalProperties: false,
    required: ['level', 'title', 'characterCount', 'selectedApplicationId',
      'includedMaterialQualifierIds', 'requiredMaterialRepresentations', 'includedOptionalFactIds', 'restrictedTermDecisionIds'],
    properties: {
      level: { type: 'string', enum: ['PREFERRED', 'COMPACT', 'MINIMUM_SAFE'] },
      title: { type: 'string' }, characterCount: { type: 'integer' }, selectedApplicationId: { type: 'string' },
      includedMaterialQualifierIds: stringArray,
      requiredMaterialRepresentations: { type: 'array', items: { type: 'object', additionalProperties: false,
        required: ['id', 'text'], properties: { id: { type: 'string' }, text: { type: 'string' } } } },
      includedOptionalFactIds: stringArray,
      restrictedTermDecisionIds: stringArray
    }
  };
  return { type: 'json_schema', json_schema: { name: 'phase74_title_candidates_v1', strict: true, schema: {
    type: 'object', additionalProperties: false,
    required: ['titleCandidateContractVersion', 'titleAction', 'selectedApplication', 'materialQualifiers',
      'optionalFacts', 'restrictedTermDecisions', 'titleCandidates', 'generatedDescription', 'shortDescription',
      'reasoningSummary', 'finalDisposition', 'blockingIssues', 'titleReviewReason', 'titleReviewNotes'],
    properties: {
      titleCandidateContractVersion: { type: 'integer', enum: [1] },
      titleAction: { type: 'string', enum: ['RETAIN_EXISTING', 'REWRITE'] },
      selectedApplication: { type: 'object', additionalProperties: false,
        required: ['id', 'yearRange', 'make', 'model', 'productIdentity', 'evidenceIds'], properties: {
          id: { type: 'string' }, yearRange: { type: ['string', 'null'] }, make: { type: ['string', 'null'] },
          model: { type: ['string', 'null'] }, productIdentity: { type: 'string' }, evidenceIds: stringArray
        } },
      materialQualifiers: { type: 'array', items: { type: 'object', additionalProperties: false,
        required: ['id', 'detail', 'disposition', 'evidenceIds'], properties: { id: { type: 'string' },
          detail: { type: 'string' },
          disposition: { type: 'string', enum: ['REQUIRED', 'OPTIONAL', 'NOT_APPLICABLE', 'BLOCKING'] },
          evidenceIds: stringArray } } },
      optionalFacts: { type: 'array', items: { type: 'object', additionalProperties: false,
        required: ['id', 'detail', 'evidenceIds', 'buyerValueRank'], properties: { id: { type: 'string' },
          detail: { type: 'string' }, evidenceIds: stringArray, buyerValueRank: { type: 'integer' } } } },
      restrictedTermDecisions: { type: 'array', items: { type: 'object', additionalProperties: false,
        required: ['id', 'term', 'used', 'evidenceVerified', 'evidenceIds'], properties: { id: { type: 'string' },
          term: { type: 'string' }, used: { type: 'boolean' }, evidenceVerified: { type: 'boolean' }, evidenceIds: stringArray } } },
      titleCandidates: { type: 'array', minItems: 3, maxItems: 3, items: candidate },
      generatedDescription: { type: 'string' }, shortDescription: { type: 'string' }, reasoningSummary: { type: 'string' },
      finalDisposition: { type: 'string', enum: ['COMPLETED', 'NEEDS_REVIEW'] },
      blockingIssues: { type: 'array', items: { type: 'object', additionalProperties: false,
        required: ['code', 'detail', 'evidenceIds'], properties: { code: { type: 'string' }, detail: { type: 'string' },
          evidenceIds: stringArray } } },
      titleReviewReason: { type: 'string' }, titleReviewNotes: { type: 'string' }
    }
  } } };
}

function phase74TitleCandidateResponseFormatV2() {
  const stringArray = { type: 'array', items: { type: 'string' } };
  const candidate = { type: 'object', additionalProperties: false,
    required: ['level', 'title', 'characterCount', 'selectedApplicationId',
      'restrictedTermDecisionIds'],
    properties: {
      level: { type: 'string', enum: ['BEST', 'SAFE_FALLBACK'] }, title: { type: 'string' },
      characterCount: { type: 'integer' }, selectedApplicationId: { type: 'string' },
      restrictedTermDecisionIds: stringArray
    } };
  return { type: 'json_schema', json_schema: { name: 'phase74_title_candidates_v2', strict: true, schema: {
    type: 'object', additionalProperties: false,
    required: ['titleCandidateContractVersion', 'titleAction', 'selectedApplication', 'requiredFacts',
      'optionalFacts', 'restrictedTermDecisions', 'titleCandidates', 'generatedDescription', 'shortDescription',
      'reasoningSummary', 'finalDisposition', 'blockingIssues', 'titleReviewReason', 'titleReviewNotes'],
    properties: {
      titleCandidateContractVersion: { type: 'integer', enum: [2] },
      titleAction: { type: 'string', enum: ['RETAIN_EXISTING', 'REWRITE'] },
      selectedApplication: { type: 'object', additionalProperties: false,
        required: ['id', 'yearRange', 'make', 'model', 'productIdentity', 'evidenceIds'], properties: {
          id: { type: 'string' }, yearRange: { type: ['string', 'null'] }, make: { type: ['string', 'null'] },
          model: { type: ['string', 'null'] }, productIdentity: { type: 'string' }, evidenceIds: stringArray
        } },
      requiredFacts: { type: 'array', items: { type: 'object', additionalProperties: false,
        required: ['id', 'detail', 'titleText', 'protectedTokens', 'evidenceIds'], properties: { id: { type: 'string' },
          detail: { type: 'string' }, titleText: { type: 'string' }, protectedTokens: stringArray,
          evidenceIds: stringArray } } },
      optionalFacts: { type: 'array', items: { type: 'object', additionalProperties: false,
        required: ['id', 'detail', 'evidenceIds', 'buyerValueRank'], properties: { id: { type: 'string' },
          detail: { type: 'string' }, evidenceIds: stringArray, buyerValueRank: { type: 'integer' } } } },
      restrictedTermDecisions: { type: 'array', items: { type: 'object', additionalProperties: false,
        required: ['id', 'term', 'used', 'evidenceVerified', 'evidenceIds'], properties: { id: { type: 'string' },
          term: { type: 'string' }, used: { type: 'boolean' }, evidenceVerified: { type: 'boolean' },
          evidenceIds: stringArray } } },
      titleCandidates: { type: 'array', minItems: 2, maxItems: 2, items: candidate },
      generatedDescription: { type: 'string' }, shortDescription: { type: 'string' },
      reasoningSummary: { type: 'string' },
      finalDisposition: { type: 'string', enum: ['COMPLETED', 'NEEDS_REVIEW'] },
      blockingIssues: { type: 'array', items: { type: 'object', additionalProperties: false,
        required: ['code', 'detail', 'evidenceIds'], properties: { code: { type: 'string' },
          detail: { type: 'string' }, evidenceIds: stringArray } } },
      titleReviewReason: { type: 'string' }, titleReviewNotes: { type: 'string' }
    }
  } } };
}

function phase74TitleCandidateResponseFormatV3() {
  const stringArray = { type: 'array', items: { type: 'string' } };
  const nonEmptyStringArray = { type: 'array', minItems: 1, items: { type: 'string', minLength: 1 } };
  return { type: 'json_schema', json_schema: { name: 'phase74_single_title_v3', strict: true, schema: {
    type: 'object', additionalProperties: false,
    required: ['titleCandidateContractVersion', 'titleAction', 'selectedApplicationScope', 'requiredFacts',
      'optionalFacts', 'restrictedTermDecisions', 'titleBody', 'titleBodyCharacterCount', 'generatedDescription',
      'shortDescription', 'reasoningSummary', 'finalDisposition', 'blockingIssues', 'titleReviewReason',
      'titleReviewNotes'],
    properties: {
      titleCandidateContractVersion: { type: 'integer', enum: [3] },
      titleAction: { type: 'string', enum: ['RETAIN_EXISTING', 'REWRITE'] },
      selectedApplicationScope: { type: 'object', additionalProperties: false,
        required: ['applicationIds', 'yearRange', 'make', 'model', 'productIdentity', 'titleText', 'evidenceIds'], properties: {
          applicationIds: stringArray, yearRange: { type: ['string', 'null'] },
          make: { type: ['string', 'null'] }, model: { type: ['string', 'null'] },
          productIdentity: { type: 'string', minLength: 1 },
          titleText: { type: 'string', minLength: 1 }, evidenceIds: stringArray
        } },
      requiredFacts: { type: 'array', items: { type: 'object', additionalProperties: false,
        required: ['id', 'fact', 'titleText', 'evidenceIds'], properties: {
          id: { type: 'string', minLength: 1 }, fact: { type: 'string', minLength: 1 },
          titleText: { type: 'string', minLength: 1 },
          evidenceIds: nonEmptyStringArray
        } } },
      optionalFacts: { type: 'array', items: { type: 'object', additionalProperties: false,
        required: ['id', 'detail', 'titleText', 'evidenceIds', 'buyerValueRank', 'included',
          'materiality', 'omissionReason', 'removalClass'], properties: {
          id: { type: 'string' }, detail: { type: 'string' }, titleText: { type: 'string' },
          evidenceIds: stringArray, buyerValueRank: { type: 'integer', minimum: 1 }, included: { type: 'boolean' },
          materiality: { type: 'string', enum: ['BUYER_CRITICAL', 'USEFUL_OPTIONAL', 'NONMATERIAL'] },
          omissionReason: { type: 'string', enum: ['INCLUDED', 'NO_SPACE', 'REDUNDANT', 'UNSUPPORTED',
            'CONTRADICTED', 'NOT_APPLICABLE', 'SAFE_IN_FITMENT', 'LOWER_BUYER_VALUE'] },
          removalClass: { type: 'string', enum: ['SYNONYM', 'DUPLICATE', 'FILLER', 'MPN', 'DESCRIPTOR', 'OTHER'] }
        } } },
      restrictedTermDecisions: { type: 'array', items: { type: 'object', additionalProperties: false,
        required: ['id', 'term', 'used', 'evidenceVerified', 'evidenceIds'], properties: {
          id: { type: 'string' }, term: { type: 'string' }, used: { type: 'boolean' },
          evidenceVerified: { type: 'boolean' }, evidenceIds: stringArray
        } } },
      titleBody: { type: 'string', minLength: 1 },
      titleBodyCharacterCount: { type: 'integer', minimum: 1 },
      generatedDescription: { type: 'string' }, shortDescription: { type: 'string' },
      reasoningSummary: { type: 'string' },
      finalDisposition: { type: 'string', enum: ['COMPLETED', 'NEEDS_REVIEW'] },
      blockingIssues: { type: 'array', items: { type: 'object', additionalProperties: false,
        required: ['code', 'detail', 'evidenceIds'], properties: {
          code: { type: 'string', minLength: 1 }, detail: { type: 'string', minLength: 1 }, evidenceIds: stringArray
        } } },
      titleReviewReason: { type: 'string' }, titleReviewNotes: { type: 'string' }
    }
  } } };
}

const { EVIDENCE_POLICY } = require('./titleOptimizationEvidencePolicy');

class Phase4AiEvaluatorService {
  static sharedFieldResolutionCache = new Map();

  constructor(config = {}) {
    this.apiKey = normalizeText(config.apiKey);
    this.model = normalizeText(config.model || 'gpt-5.1');
    this.baseUrl = normalizeText(config.baseUrl || 'https://api.openai.com/v1');
    this.timeoutMs = Number(config.timeoutMs || 45000);
    this.webSearchTimeoutMs = Math.max(
      Number(config.webSearchTimeoutMs || process.env.PHASE4_WEB_SEARCH_TIMEOUT_MS || 90000),
      this.timeoutMs
    );
    this.maxAttempts = Number(config.maxAttempts || 4);
    this.baseDelayMs = Number(config.baseDelayMs || 700);
    this.promptCacheKey = normalizeText(config.promptCacheKey || '');
    this.promptCacheEnabled = config.promptCacheEnabled !== false;
    this.logPhase74AiPayload =
      config.logPhase74AiPayload === true ||
      String(process.env.PHASE74_LOG_AI_PAYLOAD || '').trim().toLowerCase() === 'true';
    this.onPhase74Request = typeof config.onPhase74Request === 'function' ? config.onPhase74Request : null;
    this.phase74RequestSequence = 0;
    this.lowConfidenceThreshold = clampConfidence(
      Number.isFinite(Number(config.lowConfidenceThreshold))
        ? Number(config.lowConfidenceThreshold)
        : Number(process.env.PHASE4_LOW_CONFIDENCE_THRESHOLD || 0.75)
    );
    this.webSearchEnabled =
      config.webSearchEnabled !== false &&
      String(process.env.PHASE4_WEB_SEARCH_ENABLED || 'true').trim().toLowerCase() !== 'false';
    this.webSearchModel = normalizeText(
      config.webSearchModel || process.env.PHASE4_WEB_SEARCH_MODEL || this.model || 'gpt-5.1'
    );
    this.webSearchAllowedDomains = Array.isArray(config.webSearchAllowedDomains) && config.webSearchAllowedDomains.length > 0
      ? config.webSearchAllowedDomains.map(value => normalizeText(value)).filter(Boolean)
      : ['ebay.com', 'www.ebay.com', 'go-parts.com', 'www.go-parts.com'];
    this.debugPromptIpn = normalizeText(
      config.debugPromptIpn || process.env.PHASE4B_DEBUG_PROMPT_IPN || process.env.PHASE4_DEBUG_PROMPT_IPN || ''
    ).toUpperCase();
    this.debugPromptIpnSet = parseIpnSet(this.debugPromptIpn);
    this.loggedDebugPromptKeys = new Set();

    if (!this.apiKey) {
      throw new Error('Missing OpenAI API key for Phase 4B-lite.');
    }

    this.client = axios.create({
      baseURL: this.baseUrl,
      timeout: this.timeoutMs,
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json'
      }
    });
  }

  shouldDebugIpn(ipn = '') {
    const value = normalizeText(ipn).toUpperCase();
    if (!value) return false;
    return this.debugPromptIpnSet.size > 0 && this.debugPromptIpnSet.has(value);
  }

  buildFieldPromptInput(payload = {}) {
    return {
      recordKey: normalizeText(payload.recordKey),
      ipn: normalizeText(payload.ipn),
      prefix: normalizeText(payload.prefix),
      tableName: normalizeText(payload.tableName),
      fieldName: normalizeText(payload.fieldName),
      ruleType: normalizeText(payload.ruleType).toUpperCase(),
      masterPartsData: payload.masterPartsData || {},
      allowedValues: Array.isArray(payload.allowedValues) ? payload.allowedValues : [],
      listingTitle: normalizeText(payload.listingTitle),
      listingDescription: normalizeText(payload.listingDescription),
      listingConditionsAndOptions: normalizeText(payload.listingConditionsAndOptions),
      listingItemSpecifics: normalizeText(payload.listingItemSpecifics),
      listingItemSpecificsAllCValuesRelevantToItem: normalizeText(
        payload.listingItemSpecificsAllCValuesRelevantToItem
      ),
      fieldInstructions: normalizeText(payload.fieldInstructions),
      webEvidence: normalizeText(payload.webEvidence)
    };
  }

  buildFieldCacheKey(promptInput = {}) {
    return JSON.stringify({
      ipn: normalizeText(promptInput.ipn).toUpperCase(),
      prefix: normalizeText(promptInput.prefix),
      tableName: normalizeText(promptInput.tableName),
      fieldName: normalizeText(promptInput.fieldName),
      ruleType: normalizeText(promptInput.ruleType).toUpperCase(),
      masterPartsData: promptInput.masterPartsData || {},
      allowedValues: Array.isArray(promptInput.allowedValues) ? promptInput.allowedValues : [],
      listingTitle: normalizeText(promptInput.listingTitle),
      listingDescription: normalizeText(promptInput.listingDescription),
      listingConditionsAndOptions: normalizeText(promptInput.listingConditionsAndOptions),
      listingItemSpecifics: normalizeText(promptInput.listingItemSpecifics),
      listingItemSpecificsAllCValuesRelevantToItem: normalizeText(
        promptInput.listingItemSpecificsAllCValuesRelevantToItem
      ),
      fieldInstructions: normalizeText(promptInput.fieldInstructions),
      webEvidence: normalizeText(promptInput.webEvidence)
    });
  }

  getCachedFieldResult(promptInput = {}) {
    const key = this.buildFieldCacheKey(promptInput);
    return Phase4AiEvaluatorService.sharedFieldResolutionCache.get(key) || null;
  }

  setCachedFieldResult(promptInput = {}, result = null) {
    if (!result) return;
    const key = this.buildFieldCacheKey(promptInput);
    Phase4AiEvaluatorService.sharedFieldResolutionCache.set(key, {
      value: normalizeText(result.value),
      confidence: clampConfidence(result.confidence),
      reason: normalizeText(result.reason),
      webSearchUsed: Boolean(result.webSearchUsed),
      webSources: Array.isArray(result.webSources) ? result.webSources : []
    });
  }

  buildFieldResolutionSystemPrompt() {
    return [
      'Return only valid JSON.',
      'You are resolving exactly one eBay item-specific field for an automotive part.',
      'Use only the evidence provided in masterPartsData, listingTitle, listingDescription, listingConditionsAndOptions, listingItemSpecifics, listingItemSpecificsAllCValuesRelevantToItem, fieldInstructions, allowedValues, and webEvidence.',
      'Never guess.',
      'Do not infer a technical value from category, table name, IPN prefix, or part type alone unless the evidence explicitly supports it.',
      'If evidence is missing, weak, ambiguous, or conflicting, return an empty string and low confidence.',
      'If allowedValues is non-empty, the value must exactly match one of those allowedValues.',
      'Keep reason short and evidence-based.',
      'Output JSON in exactly this shape: {"value":"string_or_empty","confidence":0,"reason":"short_reason"}'
    ].join(' ');
  }

  buildFieldResolutionUserPayload(promptInput, task = 'phase4_field_resolution') {
    return {
      task,
      expectedOutput: {
        value: 'string_or_empty',
        confidence: 'number_0_to_1',
        reason: 'short_reason'
      },
      input: promptInput
    };
  }

  parseChatCompletionJson(response) {
    const content = String(response?.data?.choices?.[0]?.message?.content || '').trim();
    return extractJsonObject(content) || {};
  }

  extractResponsesText(data = {}) {
    const direct = normalizeText(data?.output_text);
    if (direct) return direct;
    const chunks = [];
    const output = Array.isArray(data?.output) ? data.output : [];
    for (const item of output) {
      if (item?.type !== 'message') continue;
      const content = Array.isArray(item?.content) ? item.content : [];
      for (const part of content) {
        const text = normalizeText(part?.text || part?.output_text || '');
        if (text) chunks.push(text);
      }
    }
    return chunks.join('\n').trim();
  }

  extractWebSources(data = {}) {
    const urls = new Set();
    const addSources = sources => {
      if (!Array.isArray(sources)) return;
      for (const src of sources) {
        const url = normalizeText(src?.url || src?.link || '');
        if (url) urls.add(url);
      }
    };
    addSources(data?.web_search_call?.action?.sources);
    const output = Array.isArray(data?.output) ? data.output : [];
    for (const item of output) {
      addSources(item?.action?.sources);
    }
    return Array.from(urls);
  }

  async evaluateFieldsWithSharedWebSearch(payloads = []) {
    const items = Array.isArray(payloads) ? payloads : [];
    if (items.length === 0) {
      return {
        resultsByField: new Map(),
        webSources: []
      };
    }

    const first = items[0] || {};
    const ipn = normalizeText(first.ipn);
    const sharedContext = {
      ipn,
      prefix: normalizeText(first.prefix),
      tableName: normalizeText(first.tableName),
      masterPartsData: first.masterPartsData || {},
      listingTitle: normalizeText(first.listingTitle),
      listingDescription: normalizeText(first.listingDescription),
      listingConditionsAndOptions: normalizeText(first.listingConditionsAndOptions),
      listingItemSpecifics: normalizeText(first.listingItemSpecifics),
      listingItemSpecificsAllCValuesRelevantToItem: normalizeText(
        first.listingItemSpecificsAllCValuesRelevantToItem
      )
    };
    const fields = items.map(item => ({
      fieldName: normalizeText(item.fieldName),
      ruleType: normalizeText(item.ruleType).toUpperCase(),
      allowedValues: Array.isArray(item.allowedValues) ? item.allowedValues : []
    }));

    const requestBody = {
      model: this.webSearchModel,
      reasoning: { effort: 'low' },
      tool_choice: 'auto',
      include: ['web_search_call.action.sources'],
      tools: [
        {
          type: 'web_search',
          filters: {
            allowed_domains: this.webSearchAllowedDomains
          }
        }
      ],
      input: [
        {
          role: 'system',
          content: [
            {
              type: 'input_text',
              text: [
                'Return only valid JSON.',
                'Resolve multiple item-specific fields for one automotive part using allowed web_search domains only.',
                `Allowed domains: ${this.webSearchAllowedDomains.join(', ')}.`,
                'Do not guess.',
                'Use only the provided evidence for each field (masterPartsData, listingTitle, listingDescription, listingConditionsAndOptions, listingItemSpecifics, listingItemSpecificsAllCValuesRelevantToItem, fieldInstructions, allowedValues, webEvidence).',
                'For each requested field, if evidence is weak/missing/conflicting, return empty value and low confidence.',
                'If allowedValues for a field is non-empty, value must exactly match one allowed value.',
                'Output exact JSON shape: {"results":[{"fieldName":"string","value":"string_or_empty","confidence":0,"reason":"short_reason"}]}'
              ].join(' ')
            }
          ]
        },
        {
          role: 'user',
          content: [
            {
              type: 'input_text',
              text: JSON.stringify({
                task: 'phase4_field_resolution_web_search_batch',
                context: sharedContext,
                fields
              })
            }
          ]
        }
      ]
    };
    const response = await retryWithBackoff(
      async () =>
        this.client.post('/responses', requestBody, {
          timeout: this.webSearchTimeoutMs
        }),
      {
        maxAttempts: this.maxAttempts,
        baseDelayMs: this.baseDelayMs
      }
    );

    const text = this.extractResponsesText(response?.data || {});
    const parsed = extractJsonObject(text) || {};
    const list = Array.isArray(parsed?.results) ? parsed.results : [];
    const sources = this.extractWebSources(response?.data || {});
    const resultsByField = new Map();
    for (const row of list) {
      const fieldName = normalizeText(row?.fieldName);
      if (!fieldName) continue;
      const result = {
        value: normalizeText(row?.value),
        confidence: clampConfidence(row?.confidence),
        reason: normalizeText(row?.reason),
        webSearchUsed: true,
        webSources: sources
      };
      resultsByField.set(fieldName, result);
    }
    for (const item of items) {
      const fieldName = normalizeText(item?.fieldName);
      if (!fieldName) continue;
      const result = resultsByField.get(fieldName);
      if (!result) continue;
      this.setCachedFieldResult(this.buildFieldPromptInput(item), result);
    }
    return {
      resultsByField,
      webSources: sources
    };
  }

  async evaluateFieldsWithSharedWebSearchBatch(payloads = [], options = {}) {
    const items = Array.isArray(payloads) ? payloads : [];
    const ipnBatchSize = Math.max(
      1,
      Math.min(300, Number(options?.ipnBatchSize || process.env.PHASE4_AI_IPN_BATCH_SIZE || 250) || 250)
    );
    const maxItemsPerCall = Math.max(
      1,
      Math.min(800, Number(options?.maxItemsPerCall || process.env.PHASE4_WEB_MAX_ITEMS_PER_CALL || 400) || 400)
    );
    const resultsByRequestId = new Map();

    const unresolved = [];
    for (let i = 0; i < items.length; i += 1) {
      const raw = items[i] || {};
      const requestId = normalizeText(raw.requestId || `${i + 1}`);
      const promptInput = this.buildFieldPromptInput(raw);
      const cached = this.getCachedFieldResult(promptInput);
      const canUseCachedForWebSearch =
        Boolean(cached) &&
        (Boolean(cached?.webSearchUsed) ||
          (Boolean(cached?.value) && Number(cached?.confidence || 0) >= this.lowConfidenceThreshold));
      if (canUseCachedForWebSearch) {
        resultsByRequestId.set(requestId, { ...cached });
      } else {
        unresolved.push({ requestId, promptInput });
      }
    }
    if (unresolved.length === 0) {
      return { resultsByRequestId, failedCount: 0 };
    }

    const byPrefix = new Map();
    for (const item of unresolved) {
      const prefix = normalizeText(item?.promptInput?.prefix).toUpperCase() || '__NO_PREFIX__';
      if (!byPrefix.has(prefix)) byPrefix.set(prefix, []);
      byPrefix.get(prefix).push(item);
    }

    const requestBatches = [];
    for (const prefixItems of byPrefix.values()) {
      const byIpn = new Map();
      for (const item of prefixItems) {
        const ipn = normalizeText(item?.promptInput?.ipn).toUpperCase() || '__NO_IPN__';
        if (!byIpn.has(ipn)) byIpn.set(ipn, []);
        byIpn.get(ipn).push(item);
      }
      const ipnGroups = Array.from(byIpn.values());
      let cursor = [];
      let cursorIpns = 0;
      for (const group of ipnGroups) {
        const nextIpns = cursorIpns + 1;
        const nextItems = cursor.length + group.length;
        if (cursor.length > 0 && (nextIpns > ipnBatchSize || nextItems > maxItemsPerCall)) {
          requestBatches.push(cursor);
          cursor = [];
          cursorIpns = 0;
        }
        cursor.push(...group);
        cursorIpns += 1;
      }
      if (cursor.length > 0) requestBatches.push(cursor);
    }

    let failedCount = 0;
    for (let b = 0; b < requestBatches.length; b += 1) {
      const batch = requestBatches[b];
      const debugBatchItems = batch.filter(item => this.shouldDebugIpn(item?.promptInput?.ipn));
      const requestBody = {
        model: this.webSearchModel,
        reasoning: { effort: 'low' },
        tool_choice: 'auto',
        include: ['web_search_call.action.sources'],
        tools: [
          {
            type: 'web_search',
            filters: {
              allowed_domains: this.webSearchAllowedDomains
            }
          }
        ],
        input: [
          {
            role: 'system',
            content: [
              {
                type: 'input_text',
                text: [
                  'Return only valid JSON.',
                  'Resolve multiple item-specific fields for multiple automotive IPNs.',
                  `Allowed domains: ${this.webSearchAllowedDomains.join(', ')}.`,
                  'Do not guess.',
                  'Each result must be evidence-based for that exact item.',
                  'Use only each item input evidence (masterPartsData, listingTitle, listingDescription, listingConditionsAndOptions, listingItemSpecifics, listingItemSpecificsAllCValuesRelevantToItem, fieldInstructions, allowedValues, webEvidence).',
                  'If evidence is weak/missing/conflicting, return empty value and low confidence.',
                  'If allowedValues is non-empty, value must exactly match one allowed value.',
                  'Output exact JSON shape: {"results":[{"requestId":"string","value":"string_or_empty","confidence":0,"reason":"short_reason"}]}'
                ].join(' ')
              }
            ]
          },
          {
            role: 'user',
            content: [
              {
                type: 'input_text',
                text: JSON.stringify({
                  task: 'phase4_field_resolution_web_search_batch_multi_ipn',
                  items: batch.map(item => ({
                    requestId: item.requestId,
                    input: item.promptInput
                  }))
                })
              }
            ]
          }
        ]
      };
      if (debugBatchItems.length > 0) {
        const debugIpns = Array.from(
          new Set(debugBatchItems.map(item => normalizeText(item?.promptInput?.ipn).toUpperCase()).filter(Boolean))
        );
        console.log(
          '[Phase4AiEvaluatorService][DEBUG_PROMPT] Web-search batch requestBody:',
          JSON.stringify(
            {
              debugIpns,
              batchSize: batch.length,
              requestBody
            },
            null,
            2
          )
        );
      }

      let response;
      let batchFailed = false;
      try {
        response = await retryWithBackoff(
          async () =>
            this.client.post('/responses', requestBody, {
              timeout: this.webSearchTimeoutMs
            }),
          {
            maxAttempts: this.maxAttempts,
            baseDelayMs: this.baseDelayMs
          }
        );
      } catch (error) {
        batchFailed = true;
      }
      if (debugBatchItems.length > 0) {
        const debugIpns = Array.from(
          new Set(debugBatchItems.map(item => normalizeText(item?.promptInput?.ipn).toUpperCase()).filter(Boolean))
        );
        console.log(
          '[Phase4AiEvaluatorService][DEBUG_PROMPT] Web-search batch raw response:',
          JSON.stringify(
            {
              debugIpns,
              batchSize: batch.length,
              response: response?.data || {}
            },
            null,
            2
          )
        );
      }

      if (batchFailed || !response) {
        failedCount += batch.length;
        for (const item of batch) {
          resultsByRequestId.set(item.requestId, {
            value: '',
            confidence: 0,
            reason: 'web-search batch failed',
            webSearchUsed: false,
            webSources: []
          });
        }
        continue;
      }

      const text = this.extractResponsesText(response?.data || {});
      const parsed = extractJsonObject(text) || {};
      const rows = Array.isArray(parsed?.results) ? parsed.results : [];
      const sources = this.extractWebSources(response?.data || {});
      const parsedById = new Map();
      for (const row of rows) {
        const requestId = normalizeText(row?.requestId);
        if (!requestId) continue;
        parsedById.set(requestId, {
          value: normalizeText(row?.value),
          confidence: clampConfidence(row?.confidence),
          reason: normalizeText(row?.reason),
          webSearchUsed: true,
          webSources: sources
        });
      }
      for (const item of batch) {
        const result = parsedById.get(item.requestId) || {
          value: '',
          confidence: 0,
          reason: 'no web-search result returned',
          webSearchUsed: true,
          webSources: sources
        };
        resultsByRequestId.set(item.requestId, result);
        this.setCachedFieldResult(item.promptInput, result);
      }

      if (typeof options?.onBatchComplete === 'function') {
        options.onBatchComplete({
          index: b + 1,
          total: requestBatches.length,
          size: batch.length
        });
      }
    }

    return { resultsByRequestId, failedCount };
  }

  async evaluateFieldChat(promptInput = {}) {
    const requestBody = {
      model: this.model,
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content: this.buildFieldResolutionSystemPrompt()
        },
        {
          role: 'user',
          content: JSON.stringify(this.buildFieldResolutionUserPayload(promptInput, 'phase4_field_resolution'))
        }
      ]
    };

    const shouldUsePromptCache = this.promptCacheEnabled && this.promptCacheKey;
    if (shouldUsePromptCache) {
      requestBody.prompt_cache_key = this.promptCacheKey;
    }

    let response;
    try {
      response = await retryWithBackoff(
        async () => this.client.post('/chat/completions', requestBody),
        {
          maxAttempts: this.maxAttempts,
          baseDelayMs: this.baseDelayMs
        }
      );
    } catch (error) {
      if (!shouldUsePromptCache || !isPromptCacheUnsupported(error)) {
        throw error;
      }
      this.promptCacheEnabled = false;
      delete requestBody.prompt_cache_key;
      response = await retryWithBackoff(
        async () => this.client.post('/chat/completions', requestBody),
        {
          maxAttempts: this.maxAttempts,
          baseDelayMs: this.baseDelayMs
        }
      );
    }

    const parsed = this.parseChatCompletionJson(response);
    return {
      value: normalizeText(parsed.value),
      confidence: clampConfidence(parsed.confidence),
      reason: normalizeText(parsed.reason),
      webSearchUsed: false,
      webSources: []
    };
  }

  async evaluateFieldChatBatch(payloads = [], options = {}) {
    const items = Array.isArray(payloads) ? payloads : [];
    const ipnBatchSize = Math.max(
      1,
      Math.min(300, Number(options?.ipnBatchSize || process.env.PHASE4_AI_IPN_BATCH_SIZE || 250) || 250)
    );
    const maxItemsPerCall = Math.max(
      1,
      Math.min(1200, Number(options?.maxItemsPerCall || process.env.PHASE4_AI_MAX_ITEMS_PER_CALL || 600) || 600)
    );

    const resultsByRequestId = new Map();
    const unresolved = [];
    for (let i = 0; i < items.length; i += 1) {
      const raw = items[i] || {};
      const requestId = normalizeText(raw.requestId || `${i + 1}`);
      const promptInput = this.buildFieldPromptInput(raw);
      const cached = this.getCachedFieldResult(promptInput);
      if (cached) {
        resultsByRequestId.set(requestId, { ...cached });
      } else {
        unresolved.push({ requestId, promptInput });
      }
    }
    if (unresolved.length === 0) {
      return { resultsByRequestId, failedCount: 0 };
    }

    const byPrefix = new Map();
    for (const item of unresolved) {
      const prefix = normalizeText(item?.promptInput?.prefix).toUpperCase() || '__NO_PREFIX__';
      if (!byPrefix.has(prefix)) byPrefix.set(prefix, []);
      byPrefix.get(prefix).push(item);
    }

    const requestBatches = [];
    for (const prefixItems of byPrefix.values()) {
      const byIpn = new Map();
      for (const item of prefixItems) {
        const ipn = normalizeText(item?.promptInput?.ipn).toUpperCase() || '__NO_IPN__';
        if (!byIpn.has(ipn)) byIpn.set(ipn, []);
        byIpn.get(ipn).push(item);
      }
      const ipnGroups = Array.from(byIpn.values());
      let cursor = [];
      let cursorIpns = 0;
      for (const group of ipnGroups) {
        const nextIpns = cursorIpns + 1;
        const nextItems = cursor.length + group.length;
        if (cursor.length > 0 && (nextIpns > ipnBatchSize || nextItems > maxItemsPerCall)) {
          requestBatches.push(cursor);
          cursor = [];
          cursorIpns = 0;
        }
        cursor.push(...group);
        cursorIpns += 1;
      }
      if (cursor.length > 0) requestBatches.push(cursor);
    }

    let failedCount = 0;
    for (let b = 0; b < requestBatches.length; b += 1) {
      const batch = requestBatches[b];
      const requestBody = {
        model: this.model,
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: [
              'Return only valid JSON.',
              'Resolve multiple item-specific fields for multiple IPNs.',
              'Never guess.',
              'Use only each item input evidence (masterPartsData, listingTitle, listingDescription, listingConditionsAndOptions, listingItemSpecifics, listingItemSpecificsAllCValuesRelevantToItem, fieldInstructions, allowedValues, webEvidence).',
              'If evidence is weak or missing, return empty value and low confidence.',
              'If allowedValues is non-empty, value must exactly match one allowed value.',
              'Output exact JSON shape: {"results":[{"requestId":"string","value":"string_or_empty","confidence":0,"reason":"short_reason"}]}'
            ].join(' ')
          },
          {
            role: 'user',
            content: JSON.stringify({
              task: 'phase4_field_resolution_first_pass_batch',
              items: batch.map(item => ({
                requestId: item.requestId,
                input: item.promptInput
              }))
            })
          }
        ]
      };
      const shouldUsePromptCache = this.promptCacheEnabled && this.promptCacheKey;
      if (shouldUsePromptCache) {
        requestBody.prompt_cache_key = `${this.promptCacheKey}_batch`;
      }
      const debugBatchItems = batch.filter(item => this.shouldDebugIpn(item?.promptInput?.ipn));
      if (debugBatchItems.length > 0) {
        const debugIpns = Array.from(
          new Set(debugBatchItems.map(item => normalizeText(item?.promptInput?.ipn).toUpperCase()).filter(Boolean))
        );
        console.log(
          '[Phase4AiEvaluatorService][DEBUG_PROMPT] First-pass batch requestBody:',
          JSON.stringify(
            {
              debugIpns,
              batchSize: batch.length,
              requestBody
            },
            null,
            2
          )
        );
      }

      let response;
      let batchFailed = false;
      try {
        response = await retryWithBackoff(
          async () => this.client.post('/chat/completions', requestBody),
          {
            maxAttempts: this.maxAttempts,
            baseDelayMs: this.baseDelayMs
          }
        );
      } catch (error) {
        if (shouldUsePromptCache && isPromptCacheUnsupported(error)) {
          this.promptCacheEnabled = false;
          delete requestBody.prompt_cache_key;
          try {
            response = await retryWithBackoff(
              async () => this.client.post('/chat/completions', requestBody),
              {
                maxAttempts: this.maxAttempts,
                baseDelayMs: this.baseDelayMs
              }
            );
          } catch (retryError) {
            batchFailed = true;
          }
        } else {
          batchFailed = true;
        }
      }
      if (debugBatchItems.length > 0) {
        const debugIpns = Array.from(
          new Set(debugBatchItems.map(item => normalizeText(item?.promptInput?.ipn).toUpperCase()).filter(Boolean))
        );
        console.log(
          '[Phase4AiEvaluatorService][DEBUG_PROMPT] First-pass batch raw response:',
          JSON.stringify(
            {
              debugIpns,
              batchSize: batch.length,
              response: response?.data || {}
            },
            null,
            2
          )
        );
      }

      if (batchFailed || !response) {
        failedCount += batch.length;
        for (const item of batch) {
          resultsByRequestId.set(item.requestId, {
            value: '',
            confidence: 0,
            reason: 'batch first-pass failed',
            webSearchUsed: false,
            webSources: []
          });
        }
        continue;
      }

      const parsed = this.parseChatCompletionJson(response);
      const rows = Array.isArray(parsed?.results) ? parsed.results : [];
      const parsedById = new Map();
      for (const row of rows) {
        const requestId = normalizeText(row?.requestId);
        if (!requestId) continue;
        parsedById.set(requestId, {
          value: normalizeText(row?.value),
          confidence: clampConfidence(row?.confidence),
          reason: normalizeText(row?.reason),
          webSearchUsed: false,
          webSources: []
        });
      }

      for (const item of batch) {
        const result = parsedById.get(item.requestId) || {
          value: '',
          confidence: 0,
          reason: 'no result returned',
          webSearchUsed: false,
          webSources: []
        };
        resultsByRequestId.set(item.requestId, result);
        this.setCachedFieldResult(item.promptInput, result);
      }

      if (typeof options?.onBatchComplete === 'function') {
        options.onBatchComplete({
          index: b + 1,
          total: requestBatches.length,
          size: batch.length
        });
      }
    }

    return { resultsByRequestId, failedCount };
  }

  async evaluateFieldWithWebSearch(promptInput = {}) {
    const webPromptInput = {
      ...promptInput,
      webEvidence:
        'Use web_search results only from allowed domains. Prefer direct listing/spec text over generic category pages.'
    };
    const requestBody = {
      model: this.webSearchModel,
      reasoning: { effort: 'low' },
      tool_choice: 'auto',
      include: ['web_search_call.action.sources'],
      tools: [
        {
          type: 'web_search',
          filters: {
            allowed_domains: this.webSearchAllowedDomains
          }
        }
      ],
      input: [
        {
          role: 'system',
          content: [
            {
              type: 'input_text',
              text:
                this.buildFieldResolutionSystemPrompt() +
                ` Only use web search sources from these domains: ${this.webSearchAllowedDomains.join(', ')}.`
            }
          ]
        },
        {
          role: 'user',
          content: [
            {
              type: 'input_text',
              text: JSON.stringify(this.buildFieldResolutionUserPayload(webPromptInput, 'phase4_field_resolution_web_search'))
            }
          ]
        }
      ]
    };

    const response = await retryWithBackoff(
      async () =>
        this.client.post('/responses', requestBody, {
          timeout: this.webSearchTimeoutMs
        }),
      {
        maxAttempts: this.maxAttempts,
        baseDelayMs: this.baseDelayMs
      }
    );
    const text = this.extractResponsesText(response?.data || {});
    const parsed = extractJsonObject(text) || {};
    return {
      value: normalizeText(parsed.value),
      confidence: clampConfidence(parsed.confidence),
      reason: normalizeText(parsed.reason),
      webSearchUsed: true,
      webSources: this.extractWebSources(response?.data || {})
    };
  }

  async evaluateField(payload = {}) {
    const promptInput = this.buildFieldPromptInput(payload);
    const cached = this.getCachedFieldResult(promptInput);
    if (cached) return { ...cached };

    const currentIpn = normalizeText(promptInput.ipn).toUpperCase();
    const currentField = normalizeText(promptInput.fieldName);
    const debugKey = `${currentIpn}::${currentField}`.toUpperCase();
    const shouldDebug = this.shouldDebugIpn(currentIpn);
    if (shouldDebug && !this.loggedDebugPromptKeys.has(debugKey)) {
      console.log(
        '[Phase4AiEvaluatorService][DEBUG_PROMPT] Input payload for IPN:',
        currentIpn,
        JSON.stringify(promptInput, null, 2)
      );
    }

    const firstPass = await this.evaluateFieldChat(promptInput);

    if (shouldDebug && !this.loggedDebugPromptKeys.has(debugKey)) {
      console.log(
        '[Phase4AiEvaluatorService][DEBUG_PROMPT] First-pass result for IPN:',
        currentIpn,
        JSON.stringify(firstPass, null, 2)
      );
    }

    const skipWebSearch = payload?.skipWebSearch === true;
    const firstPassHigh =
      Boolean(firstPass?.value) && Number(firstPass?.confidence || 0) >= this.lowConfidenceThreshold;
    if (firstPassHigh || !this.webSearchEnabled || skipWebSearch) {
      if (shouldDebug && !this.loggedDebugPromptKeys.has(debugKey)) {
        this.loggedDebugPromptKeys.add(debugKey);
      }
      this.setCachedFieldResult(promptInput, firstPass);
      return firstPass;
    }

    if (shouldDebug && !this.loggedDebugPromptKeys.has(debugKey)) {
      console.log(
        '[Phase4AiEvaluatorService][DEBUG_PROMPT] Triggering web_search second pass for IPN:',
        currentIpn
      );
    }
    let secondPass;
    try {
      secondPass = await this.evaluateFieldWithWebSearch(promptInput);
    } catch (error) {
      if (shouldDebug && !this.loggedDebugPromptKeys.has(debugKey)) {
        const errorBody = error?.response?.data ? JSON.stringify(error.response.data) : '';
        console.log(
          '[Phase4AiEvaluatorService][DEBUG_PROMPT] web_search second pass failed for IPN:',
          currentIpn,
          error?.message || error,
          errorBody
        );
        this.loggedDebugPromptKeys.add(debugKey);
      }
      this.setCachedFieldResult(promptInput, firstPass);
      return firstPass;
    }
    if (shouldDebug && !this.loggedDebugPromptKeys.has(debugKey)) {
      console.log(
        '[Phase4AiEvaluatorService][DEBUG_PROMPT] Web-search result for IPN:',
        currentIpn,
        JSON.stringify(secondPass, null, 2)
      );
      this.loggedDebugPromptKeys.add(debugKey);
    }
    const secondPassHigh =
      Boolean(secondPass?.value) && Number(secondPass?.confidence || 0) >= this.lowConfidenceThreshold;
    if (secondPassHigh) {
      this.setCachedFieldResult(promptInput, secondPass);
      return secondPass;
    }

    const fallback = secondPass.confidence >= firstPass.confidence ? secondPass : firstPass;
    const finalResult = {
      ...fallback,
      webSearchUsed: true,
      webSources: secondPass.webSources || []
    };
    this.setCachedFieldResult(promptInput, finalResult);
    return finalResult;
  }

  async rewriteFitment(payload = {}) {
    const promptInput = {
      ipn: normalizeText(payload.ipn),
      productTitle: normalizeText(payload.productTitle),
      conditionsAndOptions: normalizeText(payload.conditionsAndOptions),
      rawFitmentText: normalizeText(payload.rawFitmentText)
    };

    const requestBody = {
      model: this.model,
      temperature: 0.2,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content:
            [
              'Return only JSON.',
              'Rewrite compatibility text into concise buyer-friendly wording.',
              'Preserve meaning, avoid verbatim copying, avoid unsupported assumptions, and do not add marketing fluff.',
              'Use this exact front-loaded format for each fitment entry:',
              'Fits [Year or Year-Range] [Make] [Model] [Part] [Side/Detail]; [Year or Year-Range] [Make] [Model] [Part] [Side/Detail]; etc.',
              'Each semicolon-separated application should use the year, make, model, part, and detail values supported by the source text.',
              'Put Fits only at the start of the first entry.',
              'Do not repeat Fits after semicolons.',
              'Separate multiple applications with semicolons and a single space after each semicolon.',
              'Do not use bullets or introductory text.'
            ].join(' ')
        },
        {
          role: 'user',
          content: JSON.stringify({
            task: 'phase6_fitment_rewrite',
            formatRequirement:
              'Fits [Year or Year-Range] [Make] [Model] [Part] [Side/Detail]; [Year or Year-Range] [Make] [Model] [Part] [Side/Detail]; etc.',
            entryVariation:
              'Each entry should reflect the source text exactly and may or may not share values with other entries.',
            expectedOutput: {
              fitment: 'rewritten_text_only'
            },
            input: promptInput
          })
        }
      ]
    };

    const shouldUsePromptCache = this.promptCacheEnabled && this.promptCacheKey;
    if (shouldUsePromptCache) {
      requestBody.prompt_cache_key = this.promptCacheKey;
    }

    let response;
    try {
      response = await retryWithBackoff(
        async () => this.client.post('/chat/completions', requestBody),
        {
          maxAttempts: this.maxAttempts,
          baseDelayMs: this.baseDelayMs
        }
      );
    } catch (error) {
      if (!shouldUsePromptCache || !isPromptCacheUnsupported(error)) {
        throw error;
      }
      this.promptCacheEnabled = false;
      delete requestBody.prompt_cache_key;
      response = await retryWithBackoff(
        async () => this.client.post('/chat/completions', requestBody),
        {
          maxAttempts: this.maxAttempts,
          baseDelayMs: this.baseDelayMs
        }
      );
    }

    const content = String(
      response?.data?.choices?.[0]?.message?.content || ''
    ).trim();
    const parsed = extractJsonObject(content) || {};
    const fitment = normalizeFitmentRewriteOutput(
      parsed.fitment || parsed.value || parsed.rewrittenFitment || ''
    );

    return {
      fitment
    };
  }

  async generateTitleAndDescription(payload = {}) {
    const uiTitleRulesPrompt = normalizeText(
      payload.phase74TitleRulesPrompt || ''
    );
    if (!uiTitleRulesPrompt) {
      throw new Error('Phase 7.4 title rules prompt is required. Paste and save the client-approved prompt in the UI.');
    }
    const promptInput = {
      ipn: normalizeText(payload.ipn),
      customLabelSku: normalizeText(payload.customLabelSku || payload.sku),
      categoryContext: payload.categoryContext || {},
      conditionsAndOptions: normalizeText(payload.conditionsAndOptions),
      condition: normalizeText(payload.condition),
      conditionNote: normalizeText(payload.conditionNote),
      itemSpecifics: payload.itemSpecifics || {},
      donorVehicle: payload.donorVehicle || {},
      currentTitle: normalizeText(payload.currentTitle),
      currentLegacyTitle: normalizeText(payload.currentLegacyTitle),
      titleEvidence: {
        currentTitle: normalizeText(payload.currentTitle),
        currentLegacyTitle: normalizeText(payload.currentLegacyTitle),
        donorVehicle: payload.donorVehicle || {},
        itemSpecifics: payload.itemSpecifics || {},
        conditionsAndOptions: normalizeText(payload.conditionsAndOptions),
        categoryContext: payload.categoryContext || {}
      },
      descriptionContext: {
        partFitment: normalizeText(payload.partFitment)
      },
      requiredTitleLength: { min: 65, max: 80 }
    };

    const titleRulesPrompt = uiTitleRulesPrompt;

    const promptKeySource = titleRulesPrompt;
    const promptDigest = crypto
      .createHash('sha256')
      .update(promptKeySource, 'utf8')
      .digest('hex')
      .slice(0, 16);

    const requestBody = {
      model: this.model,
      temperature: 0,
      response_format: phase74TitleResponseFormat(),
      messages: [
        {
          role: 'system',
          content: [
            'Return only valid JSON.',
            'Generate an optimized eBay title and buyer-visible description from provided structured listing data.',
            'The UI-provided titleRulesPrompt is the sole source for title wording, ordering, terminology, length, flagging, duplicate, idempotency, and special-category rules.',
            'Do not apply any other title policy beyond the UI-provided titleRulesPrompt and these JSON/source-boundary instructions.',
            'Do not invent facts or compatibility claims.',
            'Do not include HTML.',
            'Use only fields included in input and follow the source hierarchy inside titleRulesPrompt exactly.',
            'Part Fitment is allowed as verified title evidence when supplied in input.titleEvidence or source-resolved title evidence.',
            'Do not invent facts or compatibility claims beyond the supplied evidence.',
            'Description must still be generated even when some optional item specifics are blank.',
            'Return exactly these top-level keys and no others: generatedTitle, generatedDescription, shortDescription, reasoningSummary, titleReviewStatus, titleReviewReason, titleReviewNotes.',
            'Treat titleRulesPrompt as title policy only; ignore any instruction that changes the required JSON keys or asks for title-only output.',
            'If title rules require flagging/manual review, keep the best safe title per the rules and put the manual-review reason in reasoningSummary.'
          ].join(' ')
        },
        {
          role: 'user',
          content: JSON.stringify({
            task: 'phase74_title_description_generation_v2',
            titleRulesPrompt,
            requirements: [
              'Use the UI-provided titleRulesPrompt as the sole source for title optimization rules.',
              'Use currentTitle/currentLegacyTitle, Item Specifics - All C values, itemSpecifics, donorVehicle, conditionsAndOptions, categoryContext, customLabelSku, condition, and conditionNote only as supplied input evidence.',
              'Resolve source conflicts using the source hierarchy in titleRulesPrompt.',
              'Use titleEvidence as the title evidence bundle.',
              'Use descriptionContext.partFitment for descriptions, and use title-authorized fitment evidence only when it is present in titleEvidence/source-resolved title evidence.',
              'Keep description practical and buyer-readable.',
              'Return exact JSON keys: generatedTitle, generatedDescription, shortDescription, reasoningSummary, titleReviewStatus, titleReviewReason, titleReviewNotes.',
              'Do not rename the output keys.',
              'Treat titleRulesPrompt as title policy only, not as the response schema.',
              'Ignore any titleRulesPrompt output-format section that asks for keys other than generatedTitle/generatedDescription/shortDescription/reasoningSummary/titleReviewStatus/titleReviewReason/titleReviewNotes.',
              'Always generate generatedDescription as plain text using the confirmed listing data, even when the title rules prompt only discusses title format.',
              'Set titleReviewStatus to exactly one of: Completed, Needs Review, Skipped - Manual Override.',
              'Set titleReviewReason to a short machine-friendly reason from titleRulesPrompt when possible, such as completed, missing_year, unknown_make, unmapped_model, multi_year_range, uncertain_side, uncertain_part, missing_engine_fitment, transmission_code_unverified, conflicting_source_data, title_too_long_fitment_risk, proposed_title_degrade, duplicate_unresolved, or manual_override.',
              'Set titleReviewNotes to a short buyer-invisible explanation for the manual review queue.',
              'If a strict rule cannot be fully satisfied due to missing source data, do not guess; preserve the safest title wording and explain the manual-review flag briefly in reasoningSummary and titleReviewNotes.'
            ],
            expectedOutput: {
              generatedTitle: 'string',
              generatedDescription: 'string',
              shortDescription: 'string_optional',
              reasoningSummary: 'string_short',
              titleReviewStatus: 'Completed|Needs Review|Skipped - Manual Override',
              titleReviewReason: 'string_short',
              titleReviewNotes: 'string_short'
            },
            input: promptInput
          })
        }
      ]
    };

    const shouldUsePromptCache = this.promptCacheEnabled && this.promptCacheKey;
    if (shouldUsePromptCache) {
      requestBody.prompt_cache_key = `${this.promptCacheKey}:${promptDigest}`;
    }

    if (this.logPhase74AiPayload) {
      console.log(
        `[Phase7.4 AI Payload] ipn='${promptInput.ipn || ''}'\n${JSON.stringify(requestBody, null, 2)}`
      );
    }

    let response;
    try {
      response = await retryWithBackoff(
        async () => this.client.post('/chat/completions', requestBody),
        {
          maxAttempts: this.maxAttempts,
          baseDelayMs: this.baseDelayMs
        }
      );
    } catch (error) {
      if (!shouldUsePromptCache || !isPromptCacheUnsupported(error)) {
        throw error;
      }
      this.promptCacheEnabled = false;
      delete requestBody.prompt_cache_key;
      response = await retryWithBackoff(
        async () => this.client.post('/chat/completions', requestBody),
        {
          maxAttempts: this.maxAttempts,
          baseDelayMs: this.baseDelayMs
        }
      );
    }

    const content = String(
      response?.data?.choices?.[0]?.message?.content || ''
    ).trim();
    const parsed = extractJsonObject(content) || {};
    const generatedTitle = readParsedText(parsed, ['generatedTitle', 'title', 'optimizedTitle']);
    const generatedDescription = readParsedText(parsed, ['generatedDescription', 'description', 'aiDescription']);
    const titleReviewStatus = readParsedText(parsed, ['titleReviewStatus', 'reviewStatus']);
    const titleReviewReason = readParsedText(parsed, ['titleReviewReason', 'reviewReason']);
    const titleReviewNotes = readParsedText(parsed, ['titleReviewNotes', 'reviewNotes']);
    const recognizedKeys = Object.keys(parsed).filter(key =>
      [
        'generatedTitle',
        'title',
        'optimizedTitle',
        'generatedDescription',
        'description',
        'aiDescription',
        'shortDescription',
        'reasoningSummary',
        'titleReviewStatus',
        'reviewStatus',
        'titleReviewReason',
        'reviewReason',
        'titleReviewNotes',
        'reviewNotes',
        'titleAction',
        'categoryPriorityDetails'
      ].includes(key)
    );
    return {
      generatedTitle,
      generatedDescription,
      shortDescription: normalizeText(parsed.shortDescription),
      reasoningSummary: normalizeText(parsed.reasoningSummary),
      titleReviewStatus,
      titleReviewReason,
      titleReviewNotes,
      categoryPriorityDetails: Array.isArray(parsed.categoryPriorityDetails) ? parsed.categoryPriorityDetails.map(item => ({
        detail: normalizeText(item?.detail),
        verified: item?.verified === true,
        source: item?.source == null ? null : normalizeText(item.source),
        evidence: item?.evidence == null ? null : normalizeText(item.evidence)
      })) : [],
      rawContent: content,
      parsedKeys: Object.keys(parsed),
      recognizedKeys
    };
  }

  async postPhase74Logged(kind, listing, requestBody) {
    const attemptId = `${process.pid}-${Date.now()}-${++this.phase74RequestSequence}`;
    const emit = entry => this.onPhase74Request?.({ attemptId, kind, listing, ...entry });
    emit({ event: 'request', requestBody });
    try {
      const response = await this.client.post('/chat/completions', requestBody);
      emit({ event: 'response', responseBody: response?.data || null });
      return response;
    } catch (error) {
      emit({ event: 'error', error: {
        message: String(error?.message || 'AI request failed').slice(0, 500),
        status: error?.response?.status || null
      } });
      throw error;
    }
  }

  async reviewTitleFitment(input = {}) {
    const systemMessage = [
      'You independently review an automotive listing title against supplied fitment evidence.',
      'Judge the exact final title, not the generator reasoning or its review status. Use only supplied evidence.',
      ...EVIDENCE_POLICY,
      'Check the final title against applicableTitleRules as well as the source evidence. The selected title structure, authoritative prefix replacement, restricted terms, and active system rules remain binding; do not PASS a material rule violation.',
      'Check the advertised vehicle, complete year coverage, and every material fitment condition.',
      'The current title\'s single year is not a ceiling on a supported fitment range. Adding years cited by matching, compatible Part Fitment rows is not by itself an identity conflict. Evaluate the truth of the stated application and preservation of verified advertised coverage separately from additional compatible applications.',
      'Check the generator vehicleDecision against the existing advertised title and eligible rows. Another compatible model in Part Fitment must not silently replace the advertised model. If the selected source IDs do not identify eligible rows or the advertised identity cannot be supported, return REVIEW.',
      'Before assessing row coverage, identify the vehicle advertised in currentTitle even when it has no Fits phrase or a year/model appears elsewhere. Compare that identity with finalTitle and vehicleDecision. A compatibility row for a different make or model is not permission to switch the advertised product. If the advertised identity is ambiguous, explain that and return REVIEW; never silently choose a different compatible vehicle.',
      'Assess EVERY selected fitment row separately using its supplied startYear, endYear, and evidence. For each row, state its material conditions or none, whether the final title accurately covers that row, and why. Use the variant evidence within a grouped row rather than treating its combined text as one unrestricted application.',
      'List each independently narrowing condition in the row assessment before deciding titleCoverage. Do not let one condition substitute for another: a trim does not imply a body style, and a generic product name does not imply a specific button count or function. If a condition is omitted, decide whether that omission broadens the advertised application; request correction when it does.',
      'Do not treat an advertised model as interchangeable with a longer model name that merely contains it as a prefix; require explicit supplied evidence for that identity.',
      'A title-level condition must not be projected onto years or variants whose rows do not support it. Conversely, do not omit a row-specific restriction so the title appears universally compatible. Check both false inclusions and false exclusions.',
      'For every qualifier stated in finalTitle, test its scope against EACH selected year and variant, including rows where the qualifier is absent. A VIN, build-date, trim, or equipment condition supported by one row is not automatically true for the whole title year range. Mark the other row OVERAPPLIED when the title makes that restricted condition appear to cover it. Do not PASS merely because every word appears somewhere in the combined fitment evidence.',
      'Compare the current title and other trusted evidence for material details lost by the final title. A supported displacement, market, body style, or equipment restriction takes priority over an optional part number or filler when space is tight.',
      'Compare donor notes with product identity and placement using sourcePriority and sourceEvidence. A specific contrary part/location claim needs a hierarchy-based resolution or REVIEW; a broad category or duplicate derived value is not an equal-authority contradiction. Explain the decisive sources.',
      'Report productIdentityAssessment separately from vehicle identity and qualifier scope. Use SUPPORTED when the actual part and placement are established under the configured source hierarchy, CONFLICT for an unresolved material disagreement, or UNCLEAR when identity cannot be established. PASS requires SUPPORTED.',
      'Pay particular attention when a condition applies to only some years or variants. A title must not apply that condition to other years, or omit it so restricted years appear unrestricted.',
      'Conditions can include VIN, build origin or date, engine, transmission, trim, body style, drivetrain, side, placement, and included or excluded features. These are examples, not an exhaustive list.',
      'Do not assume that a row without a restriction establishes unrestricted compatibility for another row. Do not accept a title that is made to look safe by simply removing a material condition.',
      'Inspect additional eligible rows for missing years or material conditions, but do not treat an alternate trim or compatible variant as an automatic conflict.',
      'Other trusted listing evidence may support a product qualifier absent from the fitment rows. Do not use it to broaden fitment years or override a row-specific restriction.',
      'Return materialOmissions listing every verified material restriction absent from the final title without an accurate configured equivalent. Return unsupportedClaims listing unsupported or overapplied title claims. Both arrays must be empty for PASS. Do not describe omission of a material restriction as conservative: removing a restriction broadens the apparent application. Include a concise actionable correction in reason for REVIEW, and cite the source that makes it necessary.',
      'Return PASS only if every selected row assessment is ACCURATE and the exact title truthfully represents the advertised application without broadening, over-restricting, or contradicting a material condition. Cite every selected row ID for PASS.',
      'In the PASS reason, name the advertised make/model and explain why it matches the final make/model; for multiple selected rows, explain why title-level qualifiers remain accurate across their full year range. If you cannot explain either, return REVIEW.',
      'Set advertisedIdentityAssessment to SUPPORTED only when the final vehicle is the advertised vehicle and its identity is supported by the supplied evidence; otherwise use CHANGED or UNCLEAR. Set qualifierScopeAssessment to ACCURATE only when every title-level restriction applies to all years and variants that the title appears to cover; otherwise use INACCURATE or UNCLEAR. PASS requires SUPPORTED and ACCURATE.',
      'Return REVIEW with a specific explanation and relevant row IDs when a material claim is wrong, unsupported, missing, or cannot be expressed safely. Uncertainty is REVIEW.',
      'You are a reviewer only. Do not rewrite the title or use external knowledge.'
    ].join(' ');
    const reviewInput = {
      finalTitle: normalizeText(input.title),
      reviewFeedback: normalizeText(input.reviewFeedback) || null,
      currentTitle: normalizeText(input.existingTitle),
      advertisedApplication: input.advertisedApplication || null,
      vehicleDecision: input.vehicleDecision || null,
      applicableTitleRules: input.applicableTitleRules || null,
      sourcePriority: input.sourcePriority || [],
      authoritativeValues: input.authoritativeValues || {},
      sourceEvidence: input.sourceEvidence || {},
      selectedFitmentRows: Array.isArray(input.selectedRows) ? input.selectedRows.map(row => ({
        id: normalizeText(row.id), startYear: row.startYear ?? null, endYear: row.endYear ?? null,
        evidence: normalizeText(row.evidence),
        variantEvidence: Array.isArray(row.variantEvidence) ? row.variantEvidence.map(normalizeText) : []
      })) : [],
      additionalEligibleRows: Array.isArray(input.additionalEligibleRows) ? input.additionalEligibleRows.map(row => ({
        id: normalizeText(row.id), startYear: row.startYear ?? null, endYear: row.endYear ?? null,
        evidence: normalizeText(row.evidence),
        variantEvidence: Array.isArray(row.variantEvidence) ? row.variantEvidence.map(normalizeText) : []
      })) : [],
      listingNoteEvidence: Array.isArray(input.listingNoteEvidence) ? input.listingNoteEvidence.map(row => ({
        id: normalizeText(row.id), source: normalizeText(row.source), evidence: normalizeText(row.evidence)
      })) : [],
        otherTrustedEvidence: Array.isArray(input.otherTrustedEvidence) ? input.otherTrustedEvidence.map(row => ({
          id: normalizeText(row.id), source: normalizeText(row.source), evidence: normalizeText(row.evidence)
        })) : [],
      fallbackTitleEvidence: input.fallbackTitleEvidence || null
    };
    if (!reviewInput.finalTitle) throw new Error('Fitment review requires a final title.');
    const requestBody = {
      model: this.model,
      temperature: 0,
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: 'phase74_final_fitment_review',
          strict: true,
          schema: {
            type: 'object', additionalProperties: false,
            required: ['verdict', 'reason', 'citedRowIds', 'advertisedIdentityAssessment', 'qualifierScopeAssessment', 'productIdentityAssessment', 'materialOmissions', 'unsupportedClaims', 'rowAssessments'],
            properties: {
              verdict: { type: 'string', enum: ['PASS', 'REVIEW'] },
              reason: { type: 'string' },
              citedRowIds: { type: 'array', items: { type: 'string' } },
              advertisedIdentityAssessment: { type: 'string', enum: ['SUPPORTED', 'CHANGED', 'UNCLEAR'] },
              qualifierScopeAssessment: { type: 'string', enum: ['ACCURATE', 'INACCURATE', 'UNCLEAR'] },
              productIdentityAssessment: { type: 'string', enum: ['SUPPORTED', 'CONFLICT', 'UNCLEAR'] },
              materialOmissions: { type: 'array', items: { type: 'string' } },
              unsupportedClaims: { type: 'array', items: { type: 'string' } },
              rowAssessments: { type: 'array', items: { type: 'object', additionalProperties: false,
                required: ['rowId', 'conditions', 'titleCoverage', 'explanation'],
                properties: {
                  rowId: { type: 'string' },
                  conditions: { type: 'string' },
                  titleCoverage: { type: 'string', enum: ['ACCURATE', 'OMITTED', 'OVERAPPLIED', 'UNSUPPORTED', 'UNCLEAR'] },
                  explanation: { type: 'string' }
                } } }
            }
          }
        }
      },
      messages: [
        { role: 'system', content: systemMessage },
        { role: 'user', content: JSON.stringify(reviewInput) }
      ]
    };
    if (this.logPhase74AiPayload) {
      console.log(`[Phase7.4 Fitment Review AI Payload]\n${JSON.stringify(requestBody, null, 2)}`);
    }
    const response = await retryWithBackoff(
      async () => this.postPhase74Logged('fitment-review', input.listing, requestBody),
      { maxAttempts: this.maxAttempts, baseDelayMs: this.baseDelayMs }
    );
    const content = String(response?.data?.choices?.[0]?.message?.content || '').trim();
    const parsed = extractJsonObject(content);
    if (!parsed || !['PASS', 'REVIEW'].includes(parsed.verdict) ||
        !normalizeText(parsed.reason) || !Array.isArray(parsed.citedRowIds) ||
        !Array.isArray(parsed.rowAssessments) ||
        !Array.isArray(parsed.materialOmissions) || !Array.isArray(parsed.unsupportedClaims) ||
        !['SUPPORTED', 'CHANGED', 'UNCLEAR'].includes(parsed.advertisedIdentityAssessment) ||
        !['ACCURATE', 'INACCURATE', 'UNCLEAR'].includes(parsed.qualifierScopeAssessment) ||
        !['SUPPORTED', 'CONFLICT', 'UNCLEAR'].includes(parsed.productIdentityAssessment)) {
      throw new Error('Fitment review returned an invalid response.');
    }
    return {
      verdict: parsed.verdict,
      reason: normalizeText(parsed.reason),
      citedRowIds: parsed.citedRowIds,
      advertisedIdentityAssessment: parsed.advertisedIdentityAssessment,
      qualifierScopeAssessment: parsed.qualifierScopeAssessment,
      productIdentityAssessment: parsed.productIdentityAssessment,
      materialOmissions: parsed.materialOmissions,
      unsupportedClaims: parsed.unsupportedClaims,
      rowAssessments: parsed.rowAssessments
    };
  }

  async generateTitleAndDescriptionFromRuntimePrompt(promptArtifact = {}, listing = null, options = {}) {
    if (!promptArtifact || promptArtifact.kind === 'title-generation-bypass') {
      return {
        generatedTitle: '',
        generatedDescription: '',
        shortDescription: '',
        reasoningSummary: 'Config-driven runtime prompt bypassed title generation.',
        titleReviewStatus: 'Skipped - Manual Override',
        titleReviewReason: 'manual_override',
        titleReviewNotes: 'Manual override bypassed shadow title generation.',
        explicitQualifierDecisions: {},
        materialRestrictions: [],
        restrictedTermDecisions: [],
        titleSegments: [],
        ruleSelfAudit: null,
        rawContent: '',
        parsedKeys: [],
        recognizedKeys: []
      };
    }
    if ([1, 2, 3].includes(Number(promptArtifact?.metadata?.titleCandidateContractVersion)) ||
        [1, 2, 3].includes(Number(promptArtifact?.userPayload?.titleCandidateContractVersion))) {
      return this.generateTitleCandidatesFromRuntimePrompt(promptArtifact, listing, options);
    }
    const systemMessage = normalizeText(promptArtifact.systemMessage);
    if (!systemMessage) throw new Error('Runtime prompt artifact is missing systemMessage.');

    const promptKeySource = JSON.stringify({
      systemMessage,
      userPayload: promptArtifact.userPayload || {}
    });
    const promptDigest = crypto
      .createHash('sha256')
      .update(promptKeySource, 'utf8')
      .digest('hex')
      .slice(0, 16);

    const requestBody = {
      model: this.model,
      temperature: 0,
      response_format: phase74TitleResponseFormat({ titleSegmentsAreCanonical: true }),
      messages: [
        { role: 'system', content: systemMessage },
        { role: 'user', content: JSON.stringify(promptArtifact.userPayload || {}) }
      ]
    };
    const configuredDetails = [...new Set((promptArtifact.userPayload?.titlePolicy?.categoryRules || [])
      .flatMap(rule => rule.priorityDetails || []).map(item => normalizeText(item.detail)).filter(Boolean))];
    const runtimeSchema = requestBody.response_format.json_schema.schema;
    runtimeSchema.required = runtimeSchema.required.filter(key => key !== 'titleReviewStatus');
    delete runtimeSchema.properties.titleReviewStatus;
    const listingEvidence = promptArtifact.userPayload?.resolvedListing || {};
    const suppliedEvidenceIds = new Set((listingEvidence.categoryPriorityEvidenceSources || [])
      .map(item => normalizeText(item?.id)).filter(Boolean));
    for (const candidate of listingEvidence.titleFitmentCandidates?.eligibleCandidates || []) {
      const candidateId = normalizeText(candidate?.id);
      if (candidateId) suppliedEvidenceIds.add(candidateId);
      for (const row of candidate?.sourceRows || []) {
        const rowId = normalizeText(row?.id);
        if (rowId) suppliedEvidenceIds.add(rowId);
      }
    }
    for (const item of promptArtifact.userPayload?.requiredDecisionCoverage?.explicitSideEvidence || []) {
      const sideEvidenceId = normalizeText(item?.id);
      if (sideEvidenceId) suppliedEvidenceIds.add(sideEvidenceId);
    }
    const explicitQualifiers = promptArtifact.userPayload?.requiredDecisionCoverage?.explicitExistingTitleQualifiers || [];
    const materialExistingQualifierTypes = new Set([
      'engine-displacement', 'build-date-cutoff', 'vin-split', 'engine-variant',
      'transmission-variant', 'body-style', 'trim', 'drivetrain', 'side',
      'configuration-exclusion'
    ]);
    const qualifierSourceFields = {
      'engine-displacement': ['engineDisplacement'],
      'engine-variant': ['engineCode'],
      'transmission-variant': ['transmissionCode', 'transmissionSpeedType'],
      drivetrain: ['drivetrain'],
      trim: ['trim'],
      side: ['side']
    };
    const resolvedSourceEvidence = promptArtifact.userPayload?.resolvedListing?.supportingAndConflictingEvidence ||
      promptArtifact.userPayload?.resolvedListing?.sourceEvidence || {};
    const hasStrongerQualifierContradiction = qualifier => {
      const qualifierValue = normalizeText(qualifier?.value).toLowerCase();
      const fields = qualifierSourceFields[normalizeText(qualifier?.type).toLowerCase()] || [];
      const currentTitlePriority = (promptArtifact.userPayload?.sourcePriority || [])
        .find(row => (row.key || row.sourceKey) === 'currentEbay')?.priority;
      const equivalentValue = value => {
        let output = normalizeText(value).toLowerCase();
        for (const rule of promptArtifact.userPayload?.titlePolicy?.terminologyRules || []) {
          if (rule.action === 'replace' && output === normalizeText(rule.sourceTerm).toLowerCase()) {
            output = normalizeText(rule.replacementTerm).toLowerCase();
          }
        }
        return output;
      };
      return fields.some(field => {
        const evidence = resolvedSourceEvidence[field] || {};
        return [...(evidence.conflicts || []), ...(evidence.candidates || [])].some(candidate => {
          const value = normalizeText(candidate?.value).toLowerCase();
          return value && qualifierValue && equivalentValue(value) !== equivalentValue(qualifierValue) &&
            !value.includes(qualifierValue) && candidate?.source !== 'currentEbay' &&
            Number.isFinite(Number(currentTitlePriority)) && Number.isFinite(Number(candidate.priority)) &&
            Number(candidate.priority) < Number(currentTitlePriority);
        });
      });
    };
    for (const item of explicitQualifiers) {
      const qualifierEvidenceId = normalizeText(item?.evidenceId);
      if (qualifierEvidenceId) suppliedEvidenceIds.add(qualifierEvidenceId);
    }
    const evidenceIdEnum = [...suppliedEvidenceIds];
    const existingTitle = normalizeText(promptArtifact.userPayload?.existingTitle?.currentTitle).toLowerCase();
    const sourceTitleEvidenceIds = new Set((listingEvidence.categoryPriorityEvidenceSources || [])
      .filter(item => normalizeText(item?.source).toLowerCase() === 'current ebay title')
      .map(item => normalizeText(item?.id)).filter(Boolean));
    const restrictedEvidenceIdEnum = (listingEvidence.categoryPriorityEvidenceSources || [])
      .filter(item => {
        const source = normalizeText(item?.source).toLowerCase();
        const evidence = normalizeText(item?.evidence).toLowerCase();
        return source !== 'current ebay title' && !(existingTitle && evidence === existingTitle);
      })
      .map(item => normalizeText(item?.id)).filter(Boolean);
    const evidenceItemSchema = evidenceIdEnum.length
      ? { type: 'string', enum: evidenceIdEnum }
      : { type: 'string', enum: ['__NO_SUPPLIED_EVIDENCE__'] };
    const applicationIdEnum = [...new Set((listingEvidence.titleFitmentCandidates?.eligibleCandidates || [])
      .flatMap(candidate => [normalizeText(candidate?.id),
        ...(candidate?.sourceRows || []).map(row => normalizeText(row?.id))]).filter(Boolean))];
    const applicationIdSchema = { type: 'string', enum: applicationIdEnum.length
      ? applicationIdEnum : ['__NO_SELECTED_APPLICATION__'] };
    runtimeSchema.required.push('finalDisposition', 'blockingIssues');
    runtimeSchema.properties.finalDisposition = { type: 'string', enum: ['COMPLETED', 'NEEDS_REVIEW'] };
    runtimeSchema.properties.blockingIssues = {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['reasonCode', 'detail', 'evidenceIds'],
        properties: {
          reasonCode: { type: 'string' },
          detail: { type: 'string' },
          evidenceIds: { type: 'array', items: evidenceItemSchema }
        }
      }
    };
    runtimeSchema.required.push('claimDecisions');
    runtimeSchema.properties.claimDecisions = {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['claimId', 'disposition', 'text', 'shortText', 'evidenceIds', 'applicationIds',
          'yearScopes', 'aliases', 'segmentKey', 'unitIndex', 'reason'],
        properties: {
          claimId: { type: 'string' },
          disposition: { type: 'string', enum: ['REQUIRED', 'OPTIONAL', 'NOT_APPLICABLE', 'BLOCKING'] },
          text: { type: 'string' }, shortText: { type: 'string' },
          evidenceIds: { type: 'array', items: evidenceItemSchema },
          applicationIds: { type: 'array', items: applicationIdSchema },
          yearScopes: { type: 'array', items: { type: 'string' } },
          aliases: { type: 'array', items: { type: 'string' } },
          segmentKey: { type: ['string', 'null'] }, unitIndex: { type: ['integer', 'null'] },
          reason: { type: 'string' }
        }
      }
    };
    runtimeSchema.required.push('explicitQualifierDecisions');
    runtimeSchema.properties.explicitQualifierDecisions = {
      type: 'object',
      additionalProperties: false,
      required: explicitQualifiers.map(item => normalizeText(item?.id)).filter(Boolean),
      properties: Object.fromEntries(explicitQualifiers
        .map(item => normalizeText(item?.id)).filter(Boolean)
        .map(id => {
          const qualifier = explicitQualifiers.find(item => normalizeText(item?.id) === id);
          const isMaterialExistingQualifier = materialExistingQualifierTypes.has(
            normalizeText(qualifier?.type).toLowerCase()
          );
          const dispositionValues = isMaterialExistingQualifier
            ? (hasStrongerQualifierContradiction(qualifier) ? ['INCLUDED', 'BLOCKING'] : ['INCLUDED'])
            : ['INCLUDED', 'SAFE_TO_OMIT', 'BLOCKING', 'NOT_APPLICABLE'];
          return [id, {
          type: 'object',
          additionalProperties: false,
          required: ['disposition', 'evidenceIds', 'titleSegmentKeys', 'titleRepresentation', 'reason'],
          properties: {
            disposition: { type: 'string', enum: dispositionValues },
            evidenceIds: { type: 'array', items: evidenceItemSchema },
            titleSegmentKeys: { type: 'array', items: { type: 'string' } },
            titleRepresentation: { type: 'string' },
            reason: { type: 'string' }
          }
        }];
        }))
    };
    runtimeSchema.required.push('vehicleDecision');
    runtimeSchema.required.push('productDecision');
    runtimeSchema.properties.productDecision = {
      type: 'object', additionalProperties: false,
      required: ['resolved', 'part', 'evidenceIds', 'reason'],
      properties: {
        resolved: { type: 'boolean' }, part: { type: ['string', 'null'] },
        evidenceIds: { type: 'array', items: evidenceItemSchema }, reason: { type: 'string' }
      }
    };
    runtimeSchema.properties.vehicleDecision = {
      type: 'object', additionalProperties: false,
      required: ['resolved', 'make', 'model', 'yearRange', 'evidenceIds', 'source', 'evidence', 'reason'],
      properties: { resolved: { type: 'boolean' },
        evidenceIds: { type: 'array', items: evidenceItemSchema },
        ...Object.fromEntries(['make', 'model', 'yearRange', 'source', 'evidence', 'reason'].map(key => [key, { type: ['string', 'null'] }])) }
    };
    const allowedYearScopes = promptArtifact.userPayload?.canonicalListingContext?.vehicle?.allowedYearScopes || [];
    if (allowedYearScopes.length) runtimeSchema.properties.vehicleDecision.properties.yearRange.enum = [null, ...allowedYearScopes];
    runtimeSchema.required.push('sideDecision');
    runtimeSchema.properties.sideDecision = {
      type: 'object', additionalProperties: false,
      required: ['side', 'placement', 'evidenceIds', 'source', 'evidence', 'disposition', 'omissionReason'],
      properties: {
        evidenceIds: { type: 'array', items: evidenceItemSchema },
        disposition: { type: 'string', enum: ['INCLUDED', 'SAFE_TO_OMIT', 'BLOCKING', 'NOT_APPLICABLE'] },
        omissionReason: { type: 'string' },
        ...Object.fromEntries(['side', 'placement', 'source', 'evidence'].map(key => [key, { type: ['string', 'null'] }]))
      }
    };
    const fitmentEvidenceIds = [...new Set((listingEvidence.titleFitmentCandidates?.eligibleCandidates || [])
      .flatMap(candidate => candidate?.sourceRows?.length ? candidate.sourceRows : [candidate])
      .map(row => normalizeText(row?.id)).filter(Boolean))];
    const fitmentEvidenceItemSchema = fitmentEvidenceIds.length
      ? { type: 'string', enum: fitmentEvidenceIds }
      : { type: 'string', enum: ['__NO_FITMENT_ROWS__'] };
    const conditionalTerminology = (promptArtifact.userPayload?.titlePolicy?.terminologyRules || [])
      .filter(rule => rule.condition === 'context-verified');
    runtimeSchema.required.push('terminologyDecisions');
    runtimeSchema.properties.terminologyDecisions = {
      type: 'array', ...(conditionalTerminology.length ? {} : { maxItems: 0 }),
      items: { type: 'object', additionalProperties: false,
        required: ['ruleId', 'outcome', 'evidenceIds', 'reason'], properties: {
          ruleId: { type: 'string', enum: conditionalTerminology.length ? conditionalTerminology.map(rule => rule.id) : ['__NONE__'] },
          outcome: { type: 'string', enum: ['VERIFIED', 'FALLBACK', 'NOT_APPLICABLE'] },
          evidenceIds: { type: 'array', items: evidenceItemSchema }, reason: { type: 'string' }
        } }
    };
    runtimeSchema.required.push('decisionCoverage');
    runtimeSchema.properties.decisionCoverage = {
      type: 'object', additionalProperties: false,
      required: ['sideEvidenceAssessed', 'fitmentEvidenceIdsAssessed', 'productIdentityDecision',
        'productIdentityEvidenceIds', 'productIdentityReason'],
      properties: {
        sideEvidenceAssessed: { type: 'boolean' },
        fitmentEvidenceIdsAssessed: { type: 'array', items: fitmentEvidenceItemSchema },
        productIdentityDecision: { type: 'string', enum: ['SUPPORTS_EXISTING', 'UPGRADE', 'BLOCKING'] },
        productIdentityEvidenceIds: { type: 'array', items: evidenceItemSchema },
        productIdentityReason: { type: 'string' }
      }
    };
    runtimeSchema.required.push('fitmentRowAssessments');
    runtimeSchema.properties.fitmentRowAssessments = {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['rowId', 'appliesToAdvertisedTitle', 'allExplicitQualifiersAssessed', 'qualifierDetails'],
        properties: {
          rowId: fitmentEvidenceItemSchema,
          appliesToAdvertisedTitle: { type: 'boolean' },
          allExplicitQualifiersAssessed: { type: 'boolean' },
          qualifierDetails: { type: 'array', items: { type: 'string' } }
        }
      }
    };
    runtimeSchema.required.push(
      'titleAction',
      'materialRestrictions',
      'restrictedTermDecisions',
      'titleSegments',
      'ruleSelfAudit'
    );
    runtimeSchema.properties.titleAction = {
      type: 'string', enum: ['RETAIN_EXISTING', 'REWRITE']
    };
    runtimeSchema.properties.materialRestrictions = {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['detail', 'appliesTo', 'evidenceIds', 'evidence', 'appliesToAdvertisedTitle',
          'buyerSelectionImpact', 'titleSegmentKeys', 'titleRepresentation', 'disposition', 'omissionReason'],
        properties: {
          detail: { type: 'string' },
          appliesTo: { type: ['string', 'null'] },
          evidenceIds: { type: 'array', items: evidenceItemSchema },
          evidence: { type: ['string', 'null'] },
          appliesToAdvertisedTitle: { type: 'boolean' },
          buyerSelectionImpact: { type: 'string', enum: ['CHANGES_SELECTION', 'NO_CHANGE', 'UNKNOWN'] },
          titleSegmentKeys: { type: 'array', items: { type: 'string' } },
          titleRepresentation: { type: 'string' },
          omissionReason: { type: 'string' },
          disposition: {
            type: 'string',
            enum: ['INCLUDED', 'SAFE_TO_OMIT', 'BLOCKING', 'NOT_APPLICABLE']
          }
        }
      }
    };
    const materialTemplate = runtimeSchema.properties.materialRestrictions.items;
    runtimeSchema.properties.materialRestrictions.items = {
      anyOf: ['INCLUDED', 'SAFE_TO_OMIT', 'BLOCKING', 'NOT_APPLICABLE'].map(disposition => {
        const branch = JSON.parse(JSON.stringify(materialTemplate));
        branch.properties.disposition.enum = [disposition];
        branch.properties.appliesToAdvertisedTitle.enum = [disposition !== 'NOT_APPLICABLE'];
        if (disposition === 'SAFE_TO_OMIT') branch.properties.buyerSelectionImpact.enum = ['NO_CHANGE'];
        return branch;
      })
    };
    runtimeSchema.properties.restrictedTermDecisions = {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['term', 'used', 'evidenceVerified', 'source', 'evidence'],
        properties: {
          term: { type: 'string' },
          used: { type: 'boolean' },
          evidenceVerified: { type: 'boolean' },
          source: { type: ['string', 'null'] },
          evidence: { type: ['string', 'null'] }
        }
      }
    };
    runtimeSchema.properties.titleSegments = {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['key', 'value', 'compactValue', 'contentUnits', 'selection', 'evidenceVerified', 'evidenceIds', 'removable', 'retentionPriority'],
        properties: {
          key: { type: 'string' },
          value: { type: 'string' },
          compactValue: { type: 'string' },
          contentUnits: { type: 'array', items: { type: 'object', additionalProperties: false,
            required: ['text', 'shortText', 'removalClass', 'required', 'retentionPriority', 'presentInSourceTitle', 'evidenceIds'], properties: {
              text: { type: 'string' }, required: { type: 'boolean' },
              shortText: { type: 'string' },
              removalClass: { type: 'string', enum: ['material', 'synonym', 'duplicate', 'filler', 'mpn', 'descriptor'] },
              retentionPriority: { type: 'integer', minimum: 0, maximum: 100 },
              presentInSourceTitle: { type: 'boolean' },
              evidenceIds: { type: 'array', items: evidenceItemSchema }
            } } },
          selection: { type: 'string', enum: ['REQUIRED', 'OPTIONAL_SELECTED', 'OPTIONAL_OMITTED'] },
          evidenceVerified: { type: 'boolean' },
          evidenceIds: { type: 'array', items: evidenceItemSchema },
          removable: { type: 'boolean' },
          retentionPriority: { type: 'integer', minimum: 0, maximum: 100 }
        }
      }
    };
    const configuredSegmentKeys = [...new Set([
      ...(promptArtifact.userPayload?.titlePolicy?.selectedTitleStructure?.segments || [])
        .map(segment => normalizeText(segment.key)).filter(Boolean), 'sku'
    ])];
    // Version 2 has one title wording authority: contentUnits. Older saved
    // responses still parse below, but new requests do not ask for duplicate
    // segment prose or independently composed compact segment values.
    for (const key of ['value', 'compactValue']) {
      delete runtimeSchema.properties.titleSegments.items.properties[key];
      runtimeSchema.properties.titleSegments.items.required = runtimeSchema.properties.titleSegments.items.required.filter(item => item !== key);
    }
    for (const key of ['decisionCoverage', 'fitmentRowAssessments', 'ruleSelfAudit']) {
      delete runtimeSchema.properties[key];
      runtimeSchema.required = runtimeSchema.required.filter(item => item !== key);
    }
    if (configuredSegmentKeys.length > 1) {
      runtimeSchema.properties.titleSegments.items.properties.key.enum = configuredSegmentKeys;
    }
    if (configuredDetails.length) {
      requestBody.response_format.json_schema.schema.properties.categoryPriorityDetails.items.properties.detail.enum = configuredDetails;
    } else {
      runtimeSchema.properties.categoryPriorityDetails.maxItems = 0;
    }
    if (evidenceIdEnum.length) {
      runtimeSchema.properties.categoryPriorityDetails.items.properties.source.enum = [null, ...evidenceIdEnum];
      runtimeSchema.properties.restrictedTermDecisions.items.properties.source.enum = [null, ...restrictedEvidenceIdEnum];
    }

    const configuredSegments = promptArtifact.userPayload?.titlePolicy?.selectedTitleStructure?.segments || [];
    if (configuredSegments.length) {
      const contract = buildSegmentContract(configuredSegments);
      const template = runtimeSchema.properties.titleSegments.items;
      const unitTemplate = template.properties.contentUnits.items;
      runtimeSchema.$defs = { ...(runtimeSchema.$defs || {}), titleEvidence: evidenceItemSchema };
      const mpnValue = promptArtifact.userPayload?.resolvedListing?.authoritativeValues?.manufacturerPartNumber;
      const mpns = normalizeText(typeof mpnValue === 'object' ? mpnValue?.value : mpnValue)
        .split(/[,;\n]+/).map(normalizeText).filter(Boolean);
      const editableSegments = configuredSegments.filter(segment => !contract.runtimeRenderedKeys.includes(segment.key) &&
        !(segment.key === 'part' && promptArtifact.userPayload?.titlePolicy?.deterministicTitlePart?.value));
      if (!editableSegments.length) runtimeSchema.properties.titleSegments.maxItems = 0;
      runtimeSchema.properties.titleSegments.items = { anyOf: (editableSegments.length ? editableSegments : configuredSegments.slice(0, 1)).map(segment => {
        const branch = JSON.parse(JSON.stringify(template));
        const spec = contract.segments.find(item => item.key === segment.key);
        branch.properties.key.enum = [segment.key];
        branch.description = `${segment.label || segment.key}: ${spec.instruction} ${spec.supplementalInstruction || ''}`.trim();
        branch.properties.evidenceIds.items = { $ref: '#/$defs/titleEvidence' };
        const unit = JSON.parse(JSON.stringify(unitTemplate));
        unit.properties.evidenceIds.items = { $ref: '#/$defs/titleEvidence' };
        unit.properties.text.description = spec.instruction;
        branch.properties.contentUnits.items = unit;
        if (spec.role !== 'detail') {
          branch.properties.contentUnits.maxItems = 1;
          branch.properties.contentUnits.minItems = segment.optional ? 0 : 1;
        }
        if (['year', 'make', 'model', 'side', 'literal', 'sku'].includes(spec.role)) {
          unit.properties.shortText.enum = [''];
          unit.properties.required.enum = [true];
          unit.properties.removalClass.enum = ['material'];
        }
        if (spec.role === 'literal') unit.properties.text.enum = [segment.label];
        if (spec.role === 'year' && (promptArtifact.userPayload?.canonicalListingContext?.vehicle?.allowedYearScopes || []).length)
          unit.properties.text.enum = promptArtifact.userPayload.canonicalListingContext.vehicle.allowedYearScopes;
        if (spec.role === 'mpn') {
          if (mpns.length) unit.properties.text.enum = mpns;
          else {
            branch.properties.contentUnits.minItems = 0;
            branch.properties.contentUnits.maxItems = 0;
          }
        }
        return branch;
      }) };
      runtimeSchema.$defs.titleUnitReference = { type: 'object', additionalProperties: false,
        required: ['segmentKey', 'unitIndex'], properties: {
          segmentKey: { type: 'string', enum: configuredSegments.map(segment => segment.key) },
          unitIndex: { type: 'integer', minimum: 0 }
        } };
      const useUnitReferences = (object, included) => {
        for (const key of ['titleRepresentation', 'titleSegmentKeys']) {
          delete object.properties[key];
          object.required = object.required.filter(item => item !== key);
        }
        object.properties.titleUnitRefs = { type: 'array', items: { $ref: '#/$defs/titleUnitReference' },
          ...(included === true ? { minItems: 1 } : included === false ? { maxItems: 0 } : {}) };
        object.required.push('titleUnitRefs');
      };
      for (const branch of runtimeSchema.properties.materialRestrictions.items.anyOf)
        useUnitReferences(branch, branch.properties.disposition.enum[0] === 'INCLUDED');
      for (const decision of Object.values(runtimeSchema.properties.explicitQualifierDecisions.properties || {})) {
        if (decision.properties.disposition.enum.length === 1 && decision.properties.disposition.enum[0] === 'INCLUDED')
          decision.properties.disposition.enum.push('BLOCKING');
        useUnitReferences(decision, null);
      }
    }


    const shouldUsePromptCache = this.promptCacheEnabled && this.promptCacheKey;
    if (shouldUsePromptCache) {
      requestBody.prompt_cache_key = `${this.promptCacheKey}:runtime:${promptDigest}`;
    }

    if (this.logPhase74AiPayload) {
      console.log(
        `[Phase7.4 Runtime AI Payload] configVersion='${promptArtifact?.metadata?.configurationVersion || ''}' ` +
          `configDigest='${promptArtifact?.metadata?.configurationDigest || ''}' ` +
          `promptDigest='${promptDigest}'\n${JSON.stringify(requestBody, null, 2)}`
      );
    }
    const postRuntimeRequest = async () => this.postPhase74Logged('title-generation', listing, requestBody);

    let response;
    try {
      response = await retryWithBackoff(
        postRuntimeRequest,
        {
          maxAttempts: options.singleAttempt === true ? 1 : this.maxAttempts,
          baseDelayMs: this.baseDelayMs
        }
      );
    } catch (error) {
      if (options.singleAttempt === true || !shouldUsePromptCache || !isPromptCacheUnsupported(error)) {
        throw error;
      }
      this.promptCacheEnabled = false;
      delete requestBody.prompt_cache_key;
      response = await retryWithBackoff(
        postRuntimeRequest,
        {
          maxAttempts: this.maxAttempts,
          baseDelayMs: this.baseDelayMs
        }
      );
    }

    const content = String(response?.data?.choices?.[0]?.message?.content || '').trim();
    const parsed = extractJsonObject(content) || {};
    const unitReferenceErrors = [];
    const promotedMaterialUnits = new Map();
    const runtimeReferenceUnit = ref => {
      if (ref.unitIndex !== 0) return undefined;
      const segment = configuredSegments.find(item => item.key === ref.segmentKey);
      const role = buildSegmentContract(configuredSegments).segments.find(item => item.key === ref.segmentKey)?.role;
      const identity = { year: parsed.vehicleDecision?.yearRange, make: parsed.vehicleDecision?.make, model: parsed.vehicleDecision?.model };
      let value = parsed.vehicleDecision?.resolved === true ? identity[role] : null;
      if (role === 'literal') value = segment.label;
      if (role === 'side' && parsed.sideDecision?.disposition === 'INCLUDED') value = parsed.sideDecision.side;
      if (role === 'part') value = promptArtifact.userPayload?.titlePolicy?.deterministicTitlePart?.value;
      return normalizeText(value) ? { text: normalizeText(value) } : undefined;
    };
    const bindUnitReferences = (decision, requiredProjection = false) => {
      if (!Array.isArray(decision?.titleUnitRefs)) return decision;
      const resolved = decision.titleUnitRefs.map(ref => (parsed.titleSegments || []).find(segment => segment.key === ref.segmentKey)
        ?.contentUnits?.[ref.unitIndex] || runtimeReferenceUnit(ref));
      if (decision.disposition === 'INCLUDED' && (!resolved.length || resolved.some(unit => !normalizeText(unit?.text))))
        unitReferenceErrors.push({ reasonCode: 'INVALID_SELECTED_FACT_REFERENCE',
          detail: 'A selected material fact references a missing title unit.', evidenceIds: decision.evidenceIds || [] });
      if (decision.disposition === 'INCLUDED') {
        for (const ref of decision.titleUnitRefs) {
          const segment = (parsed.titleSegments || []).find(item => item.key === ref.segmentKey);
          if (!segment || !normalizeText(segment.contentUnits?.[ref.unitIndex]?.text)) continue;
          if (!promotedMaterialUnits.has(segment.key)) promotedMaterialUnits.set(segment.key, new Map());
          const indices = promotedMaterialUnits.get(segment.key);
          indices.set(ref.unitIndex, indices.get(ref.unitIndex) === true || requiredProjection);
        }
      }
      return { ...decision, projectionRequired: requiredProjection,
        titleSegmentKeys: [...new Set(decision.titleUnitRefs.map(ref => ref.segmentKey))],
        titleRepresentation: resolved.map(unit => normalizeText(unit?.text)).filter(Boolean).join(' ') };
    };
    const hasScopedClaimContract = Array.isArray(parsed.claimDecisions) && parsed.claimDecisions.length > 0;
    if (!hasScopedClaimContract && Array.isArray(parsed.materialRestrictions)) parsed.materialRestrictions = parsed.materialRestrictions.map(decision => bindUnitReferences(decision,
      decision.buyerSelectionImpact === 'CHANGES_SELECTION' || decision.buyerSelectionImpact === 'UNKNOWN'));
    if (!hasScopedClaimContract && parsed.explicitQualifierDecisions) parsed.explicitQualifierDecisions = Object.fromEntries(
      Object.entries(parsed.explicitQualifierDecisions).map(([key, decision]) => [key, bindUnitReferences(decision,
        materialExistingQualifierTypes.has(normalizeText(explicitQualifiers.find(item => item.id === key)?.type).toLowerCase()))]));
    for (const segment of parsed.titleSegments || []) {
      const selected = promotedMaterialUnits.get(segment.key);
      if (!selected) continue;
      const wasOmitted = segment.selection === 'OPTIONAL_OMITTED';
      if (wasOmitted) segment.selection = 'OPTIONAL_SELECTED';
      segment.evidenceVerified = true;
      if ([...selected.values()].some(Boolean)) segment.removable = false;
      segment.contentUnits = segment.contentUnits.map((unit, index) => selected.get(index) === true
        ? { ...unit, required: true, removalClass: 'material' } : wasOmitted && !selected.has(index) ? { ...unit, text: '', shortText: '' } : unit);
    }
    const generatedTitle = readParsedText(parsed, ['generatedTitle', 'title', 'optimizedTitle']);
    const generatedDescription = readParsedText(parsed, ['generatedDescription', 'description', 'aiDescription']);
    const declaredFinalDisposition = readParsedText(parsed, ['finalDisposition']);
    const titleReviewReason = readParsedText(parsed, ['titleReviewReason', 'reviewReason']);
    const titleReviewNotes = readParsedText(parsed, ['titleReviewNotes', 'reviewNotes']);
    const blockingIssues = Array.isArray(parsed.blockingIssues) ? parsed.blockingIssues.map(item => ({
      reasonCode: normalizeText(item?.reasonCode),
      detail: normalizeText(item?.detail),
      evidenceIds: normalizeTextArray(item?.evidenceIds)
    })) : [];
    const decisionDiagnostics = [];
    blockingIssues.push(...unitReferenceErrors);
    const claimDecisions = Array.isArray(parsed.claimDecisions) ? parsed.claimDecisions.map(item => ({
      claimId: normalizeText(item?.claimId), disposition: normalizeText(item?.disposition).toUpperCase(),
      text: normalizeText(item?.text), shortText: normalizeText(item?.shortText),
      evidenceIds: normalizeTextArray(item?.evidenceIds), applicationIds: normalizeTextArray(item?.applicationIds),
      yearScopes: normalizeTextArray(item?.yearScopes), aliases: normalizeTextArray(item?.aliases),
      segmentKey: item?.segmentKey == null ? null : normalizeText(item.segmentKey),
      unitIndex: Number.isInteger(item?.unitIndex) ? item.unitIndex : null,
      reason: normalizeText(item?.reason)
    })) : [];
    for (const claim of claimDecisions) {
      if (claim.disposition !== 'BLOCKING') continue;
      blockingIssues.push({ reasonCode: 'BLOCKING_SCOPED_CLAIM',
        detail: claim.reason || claim.text || 'A scoped listing claim could not be resolved safely.',
        evidenceIds: claim.evidenceIds });
    }
    for (const [qualifierId, decision] of Object.entries(claimDecisions.length ? {} : (parsed.explicitQualifierDecisions || {}))) {
      if (normalizeText(decision?.disposition) !== 'BLOCKING') continue;
      blockingIssues.push({
        reasonCode: 'BLOCKING_EXPLICIT_QUALIFIER',
        detail: normalizeText(decision?.reason) || `Explicit qualifier ${qualifierId} could not be resolved safely.`,
        evidenceIds: normalizeTextArray(decision?.evidenceIds)
      });
    }
    for (const restriction of claimDecisions.length ? [] : (parsed.materialRestrictions || [])) {
      if (normalizeText(restriction?.disposition) !== 'BLOCKING') continue;
      const detail = normalizeText(restriction?.detail);
      const alreadyRepresented = blockingIssues.some(issue => normalizeText(issue.detail) === detail);
      if (!alreadyRepresented) blockingIssues.push({
        reasonCode: 'BLOCKING_QUALIFIER', detail, evidenceIds: normalizeTextArray(restriction?.evidenceIds)
      });
    }
    for (const restriction of parsed.materialRestrictions || []) {
      if (normalizeText(restriction?.disposition) !== 'SAFE_TO_OMIT' ||
          normalizeText(restriction?.buyerSelectionImpact) === 'NO_CHANGE') continue;
      const detail = normalizeText(restriction?.detail);
      if (!blockingIssues.some(issue => issue.reasonCode === 'UNSAFE_QUALIFIER_OMISSION' &&
          normalizeText(issue.detail) === detail)) {
        decisionDiagnostics.push({
          reasonCode: 'UNSAFE_QUALIFIER_OMISSION',
          detail: detail || 'A buyer-selection qualifier was omitted without establishing that omission is safe.',
          evidenceIds: normalizeTextArray(restriction?.evidenceIds)
        });
      }
    }
    for (const restriction of parsed.materialRestrictions || []) {
      const disposition = normalizeText(restriction?.disposition);
      const applies = restriction?.appliesToAdvertisedTitle === true;
      const detail = normalizeText(restriction?.detail);
      if (!applies && disposition !== 'NOT_APPLICABLE') {
        decisionDiagnostics.push({
          reasonCode: 'QUALIFIER_APPLICABILITY_CONTRADICTION',
          detail: detail || 'A qualifier outside the advertised title was not marked NOT_APPLICABLE.',
          evidenceIds: normalizeTextArray(restriction?.evidenceIds)
        });
        continue;
      }
      if (applies && disposition === 'NOT_APPLICABLE') {
        decisionDiagnostics.push({
          reasonCode: 'QUALIFIER_APPLICABILITY_CONTRADICTION',
          detail: detail || 'A qualifier belonging to the advertised title was marked NOT_APPLICABLE.',
          evidenceIds: normalizeTextArray(restriction?.evidenceIds)
        });
        continue;
      }
      if (!applies || disposition !== 'INCLUDED') continue;
      const segmentKeys = normalizeTextArray(restriction?.titleSegmentKeys);
      const representation = normalizeText(restriction?.titleRepresentation);
      const segmentValues = (parsed?.titleSegments || [])
        .filter(segment => segmentKeys.includes(normalizeText(segment?.key)))
        .map(segment => Array.isArray(segment.contentUnits) ? normalizeText(segment.contentUnits.map(unit => unit.text).join(' ')) : normalizeText(segment?.value)).filter(Boolean).join(' ');
      if (!segmentKeys.length || !representation ||
          !segmentValues.toLocaleLowerCase('en-US').includes(representation.toLocaleLowerCase('en-US'))) {
        decisionDiagnostics.push({
          reasonCode: 'MISSING_QUALIFIER_TITLE_REPRESENTATION',
          detail: detail || 'An included qualifier is not represented in its cited title segment.',
          evidenceIds: normalizeTextArray(restriction?.evidenceIds)
        });
      }
    }
    if (normalizeText(parsed?.sideDecision?.disposition) === 'BLOCKING' &&
        !blockingIssues.some(issue => issue.reasonCode === 'BLOCKING_SIDE')) {
      blockingIssues.push({
        reasonCode: 'BLOCKING_SIDE',
        detail: normalizeText(parsed?.sideDecision?.omissionReason) || 'Side evidence could not be resolved safely.',
        evidenceIds: normalizeTextArray(parsed?.sideDecision?.evidenceIds)
      });
    }
    if (declaredFinalDisposition === 'NEEDS_REVIEW' && !blockingIssues.length) {
      blockingIssues.push({
        reasonCode: 'AI_DECLARED_REVIEW',
        detail: titleReviewReason || titleReviewNotes || 'AI identified an unresolved title issue.',
        evidenceIds: []
      });
    }
    if (parsed?.productDecision?.resolved === false) {
      blockingIssues.push({ reasonCode: 'UNRESOLVED_PRODUCT_IDENTITY',
        detail: normalizeText(parsed.productDecision.reason) || 'Product identity could not be resolved.',
        evidenceIds: normalizeTextArray(parsed.productDecision.evidenceIds) });
    }
    if (parsed?.vehicleDecision?.resolved === false) {
      blockingIssues.push({
        reasonCode: 'UNRESOLVED_VEHICLE_IDENTITY',
        detail: normalizeText(parsed?.vehicleDecision?.reason) || 'Vehicle identity could not be resolved.',
        evidenceIds: normalizeTextArray(parsed?.vehicleDecision?.evidenceIds)
      });
    }
    const coverage = parsed?.decisionCoverage;
    if (coverage && typeof coverage === 'object') {
      const eligibleCandidates = listingEvidence.titleFitmentCandidates?.eligibleCandidates || [];
      const rowsByApplicationId = new Map(eligibleCandidates.map(candidate => [
        normalizeText(candidate?.id),
        (candidate?.sourceRows?.length ? candidate.sourceRows : [candidate])
          .map(row => normalizeText(row?.id)).filter(Boolean)
      ]));
      const expectedSelectedFitmentIds = [...new Set(normalizeTextArray(parsed?.vehicleDecision?.evidenceIds)
        .flatMap(id => rowsByApplicationId.get(id) || (fitmentEvidenceIds.includes(id) ? [id] : [])))];
      const assessedFitmentIds = new Set(normalizeTextArray(coverage.fitmentEvidenceIdsAssessed));
      const missingFitmentIds = expectedSelectedFitmentIds.filter(id => !assessedFitmentIds.has(id));
      const rowAssessments = new Map((parsed?.fitmentRowAssessments || [])
        .map(item => [normalizeText(item?.rowId), item]).filter(([id]) => id));
      const incompleteRowAssessments = expectedSelectedFitmentIds.filter(id => {
        const assessment = rowAssessments.get(id);
        return !assessment || assessment.allExplicitQualifiersAssessed !== true;
      });
      const expectedSideEvidenceIds = (promptArtifact?.userPayload?.requiredDecisionCoverage?.explicitSideEvidence || [])
        .map(item => normalizeText(item?.id)).filter(Boolean);
      const assessedSideEvidenceIds = new Set(normalizeTextArray(parsed?.sideDecision?.evidenceIds));
      const missingSideEvidenceIds = expectedSideEvidenceIds.filter(id => !assessedSideEvidenceIds.has(id));
      if ((expectedSideEvidenceIds.length && coverage.sideEvidenceAssessed !== true) ||
          missingSideEvidenceIds.length || missingFitmentIds.length) {
        const missingIds = [...missingSideEvidenceIds, ...missingFitmentIds];
        decisionDiagnostics.push({
          reasonCode: 'INCOMPLETE_DECISION_COVERAGE',
          detail: missingSideEvidenceIds.length
            ? `Explicit side evidence was not assessed: ${missingSideEvidenceIds.join(', ')}.`
            : missingFitmentIds.length
            ? `Selected fitment evidence was not assessed: ${missingFitmentIds.join(', ')}.`
            : 'Explicit side evidence was not assessed.',
          evidenceIds: missingIds
        });
      }
      if (incompleteRowAssessments.length) {
        decisionDiagnostics.push({
          reasonCode: 'INCOMPLETE_FITMENT_ROW_ASSESSMENT',
          detail: `Selected fitment rows lack complete qualifier assessment: ${incompleteRowAssessments.join(', ')}.`,
          evidenceIds: incompleteRowAssessments
        });
      }
      const identityDecision = normalizeText(coverage.productIdentityDecision);
      const identityEvidenceIds = normalizeTextArray(coverage.productIdentityEvidenceIds);
      if (identityDecision === 'BLOCKING') {
        blockingIssues.push({
          reasonCode: 'BLOCKING_PRODUCT_IDENTITY',
          detail: normalizeText(coverage.productIdentityReason) || 'Product identity could not be resolved.',
          evidenceIds: identityEvidenceIds
        });
      } else if (!identityEvidenceIds.length) {
        decisionDiagnostics.push({
          reasonCode: 'UNGROUNDED_PRODUCT_IDENTITY',
          detail: 'The product identity decision did not cite supplied evidence.',
          evidenceIds: []
        });
      } else if (identityDecision === 'UPGRADE' && normalizeText(parsed?.titleAction) === 'RETAIN_EXISTING') {
        decisionDiagnostics.push({
          reasonCode: 'UNAPPLIED_PRODUCT_IDENTITY_UPGRADE',
          detail: 'Stronger product identity evidence requires rewriting the existing title.',
          evidenceIds: identityEvidenceIds
        });
      }
    }
    const finalDisposition = blockingIssues.length ? 'NEEDS_REVIEW' : 'COMPLETED';
    const titleReviewStatus = finalDisposition === 'NEEDS_REVIEW' ? 'Needs Review' : 'Completed';
    const recognizedKeys = Object.keys(parsed).filter(key =>
      [
        'generatedTitle',
        'title',
        'optimizedTitle',
        'generatedDescription',
        'description',
        'aiDescription',
        'shortDescription',
        'reasoningSummary',
        'finalDisposition',
        'blockingIssues',
        'claimDecisions',
        'calculatedTitle',
        'calculatedCharacterCount',
        'titleReviewReason',
        'reviewReason',
        'titleReviewNotes',
        'reviewNotes',
        'titleAction',
        'explicitQualifierDecisions',
        'categoryPriorityDetails',
        'materialRestrictions',
        'restrictedTermDecisions',
        'titleSegments',
        'ruleSelfAudit'
      ].includes(key)
    );
    return {
      generatedTitle,
      generatedDescription,
      shortDescription: normalizeText(parsed.shortDescription),
      reasoningSummary: normalizeText(parsed.reasoningSummary),
      titleReviewStatus,
      finalDisposition,
      declaredFinalDisposition,
      blockingIssues,
      claimDecisions,
      decisionDiagnostics,
      calculatedTitle: normalizeText(parsed.calculatedTitle),
      calculatedCharacterCount: Number.isInteger(parsed.calculatedCharacterCount)
        ? parsed.calculatedCharacterCount : 0,
      titleReviewReason,
      titleReviewNotes,
      titleAction: normalizeText(parsed.titleAction),
      productDecision: parsed.productDecision && typeof parsed.productDecision === 'object' ? {
        resolved: parsed.productDecision.resolved === true,
        part: normalizeText(parsed.productDecision.part),
        evidenceIds: normalizeTextArray(parsed.productDecision.evidenceIds),
        reason: normalizeText(parsed.productDecision.reason)
      } : null,
      explicitQualifierDecisions: Object.fromEntries(Object.entries(
        parsed.explicitQualifierDecisions && typeof parsed.explicitQualifierDecisions === 'object'
          ? parsed.explicitQualifierDecisions : {}
      ).map(([id, decision]) => [normalizeText(id), {
        disposition: normalizeText(decision?.disposition),
        evidenceIds: normalizeTextArray(decision?.evidenceIds),
        titleSegmentKeys: normalizeTextArray(decision?.titleSegmentKeys),
        titleRepresentation: normalizeText(decision?.titleRepresentation),
        ...(Array.isArray(decision?.titleUnitRefs) ? { titleUnitRefs: decision.titleUnitRefs } : {}),
        ...(Array.isArray(decision?.titleUnitRefs) ? { projectionRequired: decision.projectionRequired === true } : {}),
        reason: normalizeText(decision?.reason)
      }])),
      categoryPriorityDetails: Array.isArray(parsed.categoryPriorityDetails) ? parsed.categoryPriorityDetails.map(item => ({
        detail: normalizeText(item?.detail),
        verified: item?.verified === true,
        source: item?.source == null ? null : normalizeText(item.source),
        evidence: item?.verified === false ? null :
          normalizeText((listingEvidence.categoryPriorityEvidenceSources || []).find(source => source.id === item?.source)?.evidence) ||
          (item?.evidence == null ? null : normalizeText(item.evidence))
      })) : [],
      sideDecision: parsed.sideDecision && typeof parsed.sideDecision === 'object' ? {
        ...parsed.sideDecision,
        disposition: normalizeText(parsed.sideDecision.disposition),
        omissionReason: normalizeText(parsed.sideDecision.omissionReason),
        evidenceIds: normalizeTextArray(parsed.sideDecision.evidenceIds),
        source: normalizeTextArray(parsed.sideDecision.evidenceIds).join('; ') || null
      } : null,
      decisionCoverage: parsed.decisionCoverage && typeof parsed.decisionCoverage === 'object' ? {
        sideEvidenceAssessed: parsed.decisionCoverage.sideEvidenceAssessed === true,
        fitmentEvidenceIdsAssessed: normalizeTextArray(parsed.decisionCoverage.fitmentEvidenceIdsAssessed),
        productIdentityDecision: normalizeText(parsed.decisionCoverage.productIdentityDecision),
        productIdentityEvidenceIds: normalizeTextArray(parsed.decisionCoverage.productIdentityEvidenceIds),
        productIdentityReason: normalizeText(parsed.decisionCoverage.productIdentityReason)
      } : null,
      fitmentRowAssessments: Array.isArray(parsed.fitmentRowAssessments) ? parsed.fitmentRowAssessments.map(item => ({
        rowId: normalizeText(item?.rowId),
        appliesToAdvertisedTitle: item?.appliesToAdvertisedTitle === true,
        allExplicitQualifiersAssessed: item?.allExplicitQualifiersAssessed === true,
        qualifierDetails: normalizeTextArray(item?.qualifierDetails)
      })) : [],
      vehicleDecision: parsed.vehicleDecision && typeof parsed.vehicleDecision === 'object' ? {
        ...parsed.vehicleDecision,
        evidenceIds: normalizeTextArray(parsed.vehicleDecision.evidenceIds),
        source: normalizeTextArray(parsed.vehicleDecision.evidenceIds).join('; ') || null
      } : null,
      materialRestrictions: Array.isArray(parsed.materialRestrictions) ? parsed.materialRestrictions.map(item => ({
        detail: normalizeText(item?.detail),
        appliesTo: item?.appliesTo == null ? null : normalizeText(item.appliesTo),
        evidenceIds: normalizeTextArray(item?.evidenceIds),
        evidence: item?.evidence == null ? null : normalizeText(item.evidence),
        appliesToAdvertisedTitle: item?.appliesToAdvertisedTitle === true,
        buyerSelectionImpact: normalizeText(item?.buyerSelectionImpact),
        titleSegmentKeys: normalizeTextArray(item?.titleSegmentKeys),
        titleRepresentation: normalizeText(item?.titleRepresentation),
        ...(Array.isArray(item?.titleUnitRefs) ? { titleUnitRefs: item.titleUnitRefs } : {}),
        disposition: normalizeText(item?.disposition),
        omissionReason: normalizeText(item?.omissionReason)
      })) : [],
      restrictedTermDecisions: Array.isArray(parsed.restrictedTermDecisions) ? parsed.restrictedTermDecisions.map(item => ({
        term: normalizeText(item?.term),
        used: item?.used === true,
        evidenceVerified: item?.evidenceVerified === true || item?.authorized === true,
        source: item?.source == null ? null : normalizeText(item.source),
        evidence: item?.evidence == null ? null : normalizeText(item.evidence)
      })) : [],
      terminologyDecisions: Array.isArray(parsed.terminologyDecisions) ? parsed.terminologyDecisions.map(item => ({
        ruleId: normalizeText(item.ruleId), outcome: normalizeText(item.outcome),
        evidenceIds: normalizeTextArray(item.evidenceIds), reason: normalizeText(item.reason)
      })) : [],
      titleSegments: Array.isArray(parsed.titleSegments) ? parsed.titleSegments.map(item => ({
        ...(Array.isArray(item.contentUnits) ? { contentUnits: item.contentUnits.map(unit => ({
          text: normalizeText(unit.text), required: unit.required === true,
          shortText: normalizeText(unit.shortText), removalClass: normalizeText(unit.removalClass),
          retentionPriority: Number.isInteger(unit.retentionPriority) ? unit.retentionPriority : 100,
          presentInSourceTitle: unit.presentInSourceTitle === true,
          independentlyVerified: normalizeTextArray(unit.evidenceIds).some(id => !sourceTitleEvidenceIds.has(id)),
          evidenceIds: normalizeTextArray(unit.evidenceIds)
        })) } : {}),
        compactValue: normalizeText(item?.compactValue),
        key: normalizeText(item?.key),
        value: Array.isArray(item.contentUnits) ? normalizeText(item.contentUnits.map(unit => normalizeText(unit.text)).filter(Boolean).join(' ')) : normalizeText(item?.value),
        selection: normalizeText(item?.selection),
        evidenceVerified: item?.evidenceVerified === true,
        evidenceIds: normalizeTextArray(item?.evidenceIds),
        removable: item?.removable === true,
        retentionPriority: Number.isInteger(item?.retentionPriority) ? item.retentionPriority : 0
      })) : [],
      ruleSelfAudit: parsed.ruleSelfAudit && typeof parsed.ruleSelfAudit === 'object' ? {
        structureFollowed: parsed.ruleSelfAudit.structureFollowed === true,
        unresolvedSourceConflict: parsed.ruleSelfAudit.unresolvedSourceConflict === true,
        unsupportedClaim: parsed.ruleSelfAudit.unsupportedClaim === true,
        notes: normalizeText(parsed.ruleSelfAudit.notes)
      } : null,
      rawContent: content,
      parsedKeys: Object.keys(parsed),
      recognizedKeys
    };
  }

  async generateTitleCandidatesFromRuntimePrompt(promptArtifact = {}, listing = null, options = {}) {
    const systemMessage = normalizeText(promptArtifact.systemMessage);
    if (!systemMessage) throw new Error('Runtime prompt artifact is missing systemMessage.');
    const contractVersion = Number(promptArtifact?.metadata?.titleCandidateContractVersion ||
      promptArtifact?.userPayload?.titleCandidateContractVersion || 1);
    if (contractVersion === 3 && /^ft:/i.test(this.model)) {
      throw new Error('Fine-tuned models are not supported by the Phase 7.4 V3 strict schema length constraints.');
    }
    const requestBody = {
      model: this.model,
      temperature: 0,
      response_format: contractVersion === 3
        ? phase74TitleCandidateResponseFormatV3()
        : contractVersion === 2 ? phase74TitleCandidateResponseFormatV2() : phase74TitleCandidateResponseFormat(),
      messages: [
        { role: 'system', content: systemMessage },
        { role: 'user', content: JSON.stringify(promptArtifact.userPayload || {}) }
      ]
    };
    if (contractVersion === 3) {
      const sourceFacts = Array.isArray(promptArtifact?.userPayload?.sourceFactInventory)
        ? promptArtifact.userPayload.sourceFactInventory : [];
      const schema = requestBody.response_format.json_schema.schema;
      schema.required.push('sourceFactDecisions');
      schema.properties.sourceFactDecisions = {
        type: 'object', additionalProperties: false,
        required: sourceFacts.map(item => normalizeText(item?.id)).filter(Boolean),
        properties: Object.fromEntries(sourceFacts.map(item => normalizeText(item?.id)).filter(Boolean).map(id => [id, {
          type: 'object', additionalProperties: false,
          required: ['disposition', 'titleText', 'evidenceIds', 'reason'],
          properties: {
            disposition: { type: 'string', enum: ['INCLUDED', 'SAFE_TO_OMIT', 'NOT_APPLICABLE', 'BLOCKING'] },
            titleText: { type: 'string' },
            evidenceIds: { type: 'array', minItems: 1, items: { type: 'string', minLength: 1 } },
            reason: { type: 'string', minLength: 1 }
          }
        }]))
      };
    }
    if (this.promptCacheEnabled && this.promptCacheKey) requestBody.prompt_cache_key = this.promptCacheKey;
    const post = async () => this.postPhase74Logged('title-generation', listing, requestBody);
    let response;
    try {
      response = await retryWithBackoff(post, { maxAttempts: options.singleAttempt === true ? 1 : Math.min(2, this.maxAttempts),
        baseDelayMs: this.baseDelayMs });
    } catch (error) {
      if (options.singleAttempt === true || !requestBody.prompt_cache_key || !isPromptCacheUnsupported(error)) throw error;
      this.promptCacheEnabled = false;
      delete requestBody.prompt_cache_key;
      response = await retryWithBackoff(post, { maxAttempts: 1, baseDelayMs: this.baseDelayMs });
    }
    const content = String(response?.data?.choices?.[0]?.message?.content || '').trim();
    const parsed = extractJsonObject(content) || {};
    if (parsed.titleCandidateContractVersion !== contractVersion) {
      throw new Error('AI response has an invalid title candidate contract version.');
    }
    if (contractVersion !== 3) {
      const levels = (parsed.titleCandidates || []).map(item => normalizeText(item?.level).toUpperCase());
      const requiredLevels = contractVersion === 2 ? ['BEST', 'SAFE_FALLBACK'] : ['PREFERRED', 'COMPACT', 'MINIMUM_SAFE'];
      if (levels.length !== requiredLevels.length || new Set(levels).size !== requiredLevels.length ||
          !requiredLevels.every(level => levels.includes(level))) {
        throw new Error('AI response must contain exactly one candidate for every required title level.');
      }
    }
    const blockers = Array.isArray(parsed.blockingIssues) ? parsed.blockingIssues.map(item => ({
      code: normalizeText(item?.code), detail: normalizeText(item?.detail), evidenceIds: normalizeTextArray(item?.evidenceIds)
    })) : [];
    for (const [id, decision] of Object.entries(parsed.sourceFactDecisions || {})) {
      if (normalizeText(decision?.disposition).toUpperCase() !== 'BLOCKING') continue;
      const detail = normalizeText(decision?.reason) || `Source fact ${normalizeText(id)} is unresolved.`;
      if (!blockers.some(item => item.code === 'BLOCKING_SOURCE_FACT' && item.detail === detail)) {
        blockers.push({ code: 'BLOCKING_SOURCE_FACT', detail,
          evidenceIds: normalizeTextArray(decision?.evidenceIds) });
      }
    }
    const disposition = blockers.length ? 'NEEDS_REVIEW' : normalizeText(parsed.finalDisposition).toUpperCase();
    if ((disposition === 'COMPLETED' && blockers.length) || (disposition === 'NEEDS_REVIEW' && !blockers.length)) {
      throw new Error('AI candidate disposition and blocking issues are inconsistent.');
    }
    if (!normalizeText(parsed.generatedDescription) || !normalizeText(parsed.shortDescription)) {
      throw new Error('AI candidate response must include nonempty generatedDescription and shortDescription.');
    }
    return {
      ...parsed,
      titleCandidateContractVersion: contractVersion,
      titleAction: normalizeText(parsed.titleAction).toUpperCase(),
      selectedApplicationScope: parsed.selectedApplicationScope ? { ...parsed.selectedApplicationScope,
        applicationIds: normalizeTextArray(parsed.selectedApplicationScope.applicationIds),
        yearRange: normalizeText(parsed.selectedApplicationScope.yearRange) || null,
        make: normalizeText(parsed.selectedApplicationScope.make) || null,
        model: normalizeText(parsed.selectedApplicationScope.model) || null,
        productIdentity: normalizeText(parsed.selectedApplicationScope.productIdentity),
        titleText: normalizeText(parsed.selectedApplicationScope.titleText),
        evidenceIds: normalizeTextArray(parsed.selectedApplicationScope.evidenceIds) } : undefined,
      requiredFacts: (parsed.requiredFacts || []).map(item => ({ ...item,
        id: normalizeText(item?.id), fact: normalizeText(item?.fact), detail: normalizeText(item?.detail),
        titleText: normalizeText(item?.titleText), protectedTokens: normalizeTextArray(item?.protectedTokens),
        evidenceIds: normalizeTextArray(item?.evidenceIds) })),
      optionalFacts: (parsed.optionalFacts || []).map(item => ({ ...item,
        id: normalizeText(item?.id), detail: normalizeText(item?.detail), titleText: normalizeText(item?.titleText),
        evidenceIds: normalizeTextArray(item?.evidenceIds), buyerValueRank: Number(item?.buyerValueRank),
        included: item?.included === true, materiality: normalizeText(item?.materiality).toUpperCase(),
        omissionReason: normalizeText(item?.omissionReason).toUpperCase(),
        removalClass: normalizeText(item?.removalClass).toUpperCase() || 'OTHER' })),
      sourceFactDecisions: Object.fromEntries(Object.entries(parsed.sourceFactDecisions || {}).map(([id, decision]) => [
        normalizeText(id), {
          disposition: normalizeText(decision?.disposition).toUpperCase(),
          titleText: normalizeText(decision?.titleText),
          evidenceIds: normalizeTextArray(decision?.evidenceIds),
          reason: normalizeText(decision?.reason)
        }
      ])),
      titleCandidates: (parsed.titleCandidates || []).map(item => ({ ...item, level: normalizeText(item.level).toUpperCase(),
        title: normalizeText(item.title), characterCount: Number(item.characterCount),
        selectedApplicationId: normalizeText(item.selectedApplicationId),
        includedMaterialQualifierIds: normalizeTextArray(item.includedMaterialQualifierIds),
        requiredMaterialRepresentations: (item.requiredMaterialRepresentations || []).map(entry => ({
          id: normalizeText(entry?.id), text: normalizeText(entry?.text)
        })),
        includedRequiredFactIds: normalizeTextArray(item.includedRequiredFactIds),
        includedOptionalFactIds: normalizeTextArray(item.includedOptionalFactIds),
        restrictedTermDecisionIds: normalizeTextArray(item.restrictedTermDecisionIds) })),
      titleBody: typeof parsed.titleBody === 'string' ? normalizeText(parsed.titleBody) : '',
      titleBodyCharacterCount: Number(parsed.titleBodyCharacterCount),
      finalTitle: typeof parsed.finalTitle === 'string' ? parsed.finalTitle : '',
      generatedDescription: normalizeText(parsed.generatedDescription), shortDescription: normalizeText(parsed.shortDescription),
      reasoningSummary: normalizeText(parsed.reasoningSummary), finalDisposition: disposition,
      titleReviewStatus: disposition === 'COMPLETED' ? 'Completed' : 'Needs Review',
      blockingIssues: blockers, titleReviewReason: normalizeText(parsed.titleReviewReason),
      titleReviewNotes: normalizeText(parsed.titleReviewNotes), rawContent: content,
      parsedKeys: Object.keys(parsed), recognizedKeys: Object.keys(parsed)
    };
  }
}

module.exports = Phase4AiEvaluatorService;

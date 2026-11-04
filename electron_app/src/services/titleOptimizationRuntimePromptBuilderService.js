const OUTPUT_KEYS = Object.freeze([
  'generatedDescription',
  'shortDescription',
  'reasoningSummary',
  'finalDisposition',
  'blockingIssues',
  'titleReviewReason',
  'titleReviewNotes',
  'titleAction',
  'categoryPriorityDetails',
  'sideDecision',
  'decisionCoverage',
  'vehicleDecision',
  'materialRestrictions',
  'restrictedTermDecisions',
  'titleSegments',
  'calculatedTitle',
  'calculatedCharacterCount',
  'ruleSelfAudit'
]);

const PROMPT_SECTION_ORDER = Object.freeze([
  'stablePolicy',
  'canonicalSystemRules',
  'outputContract',
  'canonicalListingContext',
  'resolvedListingData',
  'sourceEvidence',
  'selectedTitleStructure',
  'applicableTerminologyRules',
  'applicableSynonyms',
  'applicablePrefixRule',
  'applicableCategoryRules',
  'restrictedTerms',
  'approvedFlagReasons',
  'existingTitleNoDegradeContext',
  'descriptionBoundaryEvidence'
]);

const { selectTitleFitmentCandidates } = require('./titleOptimizationFitmentSelectionService');
const { buildCanonicalListingContext } = require('./titleOptimizationCanonicalContextService');
const { EVIDENCE_POLICY } = require('./titleOptimizationEvidencePolicy');

function normalizeText(value) {
  if (Array.isArray(value)) return normalizeText(value[0]);
  if (value === null || value === undefined) return '';
  return String(value).trim().replace(/\s+/g, ' ');
}

function stripVolatile(value) {
  if (Array.isArray(value)) return value.map(stripVolatile);
  if (!value || typeof value !== 'object') return value;
  const out = {};
  for (const key of Object.keys(value).sort()) {
    if (['createdAt', 'createdBy', 'updatedAt', 'updatedBy', 'deletedAt', 'deletedBy'].includes(key)) continue;
    out[key] = stripVolatile(value[key]);
  }
  return out;
}

function resolvedField(listingResolution = {}, field) {
  const item = listingResolution?.resolved?.fields?.[field];
  if (!item) return null;
  return {
    value: item.resolvedValue ?? null,
    source: item.resolvedSource || null,
    missing: Boolean(item.missing)
  };
}

function sourceEvidence(listingResolution = {}, field) {
  const item = listingResolution?.resolved?.fields?.[field];
  if (!item) return { candidates: [], conflicts: [] };
  return {
    candidates: (item.candidates || []).map(candidate => ({
      source: candidate.source,
      value: candidate.value,
      priority: candidate.priority,
      derived: candidate.evidence?.derived === true,
      sourceFieldName: candidate.evidence?.sourceFieldName || null,
      role: candidate.evidence?.role || null,
      contentRole: candidate.evidence?.contentRole || 'listing-specific'
    })),
    conflicts: (item.conflicts || []).map(conflict => ({
      source: conflict.source,
      value: conflict.value,
      priority: conflict.priority
    })),
    deterministicWinner: item.resolvedSource || null,
    aiMayOverrideWinner: field === 'year' || field === 'model'
  };
}

function requiredDecisionCoverage(listingResolution = {}, titleFitmentCandidates = {}) {
  const side = sourceEvidence(listingResolution, 'side');
  const fitmentApplications = [];
  for (const candidate of titleFitmentCandidates?.eligibleCandidates || titleFitmentCandidates?.candidates || []) {
    const rows = candidate?.sourceRows?.length ? candidate.sourceRows : [candidate];
    const seenRows = new Set();
    const applicationRows = [];
    for (const row of rows) {
      const id = normalizeText(row?.id);
      const evidence = normalizeText(row?.evidence);
      if (!id || !evidence || seenRows.has(id)) continue;
      seenRows.add(id);
      applicationRows.push({ id, evidence });
    }
    if (applicationRows.length) fitmentApplications.push({
      applicationId: normalizeText(candidate?.id) || applicationRows[0].id,
      rows: applicationRows
    });
  }
  const currentTitle = fieldValue(listingResolution, 'existingTitle') ||
    normalizeText(listingResolution?.resolved?.fields?.title?.resolvedValue);
  const partFitment = normalizeText(titleEvidence(listingResolution)?.partFitment?.value);
  const part = sourceEvidence(listingResolution, 'part');
  return {
    instruction: 'Assess every listed item in the same response. Do not silently skip explicit side, a selected-row qualifier, or stronger product-identity evidence.',
    explicitSideEvidence: [...side.candidates, ...side.conflicts]
      .filter(item => normalizeText(item?.value))
      .map((item, index) => ({
        id: `side-evidence-${String(index + 1).padStart(3, '0')}`,
        source: item.source || null,
        value: normalizeText(item.value),
        priority: item.priority ?? null
      })),
    fitmentApplications,
    productIdentityEvidence: {
      currentTitle: currentTitle || null,
      authoritativePart: resolvedField(listingResolution, 'part')?.value || null,
      partFitment: partFitment || null,
      partCandidates: [...part.candidates, ...part.conflicts]
        .filter(item => normalizeText(item?.value))
        .map(item => ({
          source: item.source || null,
          value: normalizeText(item.value),
          priority: item.priority ?? null,
          specificityRole: /category|conditions/i.test(normalizeText(item.source))
            ? 'broad-category-evidence'
            : 'specific-listing-evidence'
        })),
      policy: 'A broad category is classification context and must not replace a specific supported product identity. Preserve the specific identity unless stronger direct listing evidence or an authoritative configured Prefix Rule contradicts it.'
    }
  };
}

function fieldValue(listingResolution = {}, key) {
  return normalizeText(listingResolution?.normalized?.fields?.[key]?.value);
}

function selectedStructure(applicableRules = {}) {
  const selected = applicableRules?.titleStructure?.selected;
  if (!selected) return null;
  return {
    id: selected.id,
    structureName: selected.structureName,
    appliesTo: selected.appliesTo,
    reason: applicableRules.titleStructure.reason,
    fallback: Boolean(applicableRules.titleStructure.fallback),
    segments: (selected.segments || []).map(segment => ({
      key: segment.key,
      label: segment.label,
      kind: segment.kind,
      optional: segment.optional === true,
      required: segment.optional !== true,
      omitIfUnavailable: segment.optional === true && segment.kind === 'field',
      doNotInventMissingValue: segment.kind === 'field'
    }))
  };
}

function terminologyRules(applicableRules = {}) {
  return (applicableRules.terminologyRules || []).map(rule => ({
    id: rule.id,
    sourceTerm: rule.sourceTerm,
    action: rule.action,
    replacementTerm: rule.replacementTerm ?? null,
    condition: rule.condition,
    appliesTo: rule.appliesTo
  }));
}

function synonymPolicy(applicableRules = {}) {
  const synonyms = applicableRules.synonyms || [];
  return {
    enabled: synonyms.length > 0,
    optional: true,
    neverOverrideSafetyOrFitment: true,
    rules: synonyms.map(rule => ({
      id: rule.id,
      primaryTerm: rule.primaryTerm,
      synonyms: [...(rule.synonyms || [])],
      condition: rule.condition,
      appliesTo: rule.appliesTo
    }))
  };
}

function prefixRule(applicableRules = {}) {
  const entry = applicableRules.prefixRule;
  if (!entry?.rule) return null;
  return {
    id: entry.rule.id,
    prefix: entry.rule.prefix,
    approvedPartTerms: [...(entry.rule.approvedPartTerms || [])],
    specialTrigger: entry.rule.specialTrigger || null,
    specialReplacement: entry.rule.specialReplacement || null,
    note: entry.rule.note || null,
    normalizedPrefix: entry.normalizedPrefix,
    matchType: entry.matchType,
    systemRule: entry.systemRule ? stripVolatile(entry.systemRule) : null,
    deterministicSkuRewriteInThisPhase: false
  };
}

function categoryRules(applicableRules = {}) {
  return (applicableRules.categoryRules || []).map(entry => ({
    id: entry.rule.id,
    categoryName: entry.rule.categoryName,
    matchedBy: [...entry.matchedBy],
    matchEvidence: (entry.matchEvidence || []).map(item => ({ ...item })),
    priorityDetails: (entry.priorityDetails || entry.rule.priorityDetails || []).map(detail => ({
      detail,
      verificationStatus: 'pending',
      instruction: 'Verify against categoryPriorityEvidenceSources before using this detail.'
    })),
    prefixRefs: [...(entry.rule.prefixRefs || [])],
    seriesRefs: [...(entry.rule.seriesRefs || [])],
    note: entry.rule.note || null
  }));
}

function restrictedTerms(applicableRules = {}) {
  const groups = applicableRules?.restrictedTerms?.groups || {};
  const out = {};
  for (const key of Object.keys(groups).sort()) {
    out[key] = groups[key].map(rule => ({
      id: rule.id,
      term: rule.term,
      ruleType: rule.ruleType,
      scope: rule.scope,
      locked: Boolean(rule.locked),
      note: rule.note || null
    }));
  }
  return { groups: out };
}

function flagReasons(applicableRules = {}) {
  return (applicableRules.flagReasons || []).map(reason => ({
    id: reason.id,
    reason: reason.reason,
    required: Boolean(reason.required),
    origin: reason.origin
  }));
}

function systemRules(applicableRules = {}) {
  return (applicableRules.systemRules || []).map(rule => ({
    id: rule.id,
    title: rule.title,
    category: rule.category,
    behavior: rule.behavior || null,
    order: rule.order,
    version: rule.version,
    locked: Boolean(rule.locked)
  }));
}

function stablePolicy() {
  return {
    summary: 'Use only supplied verified evidence and authoritative configuration to propose buyer-readable title JSON.',
    instructions: [
      'Use only supplied verified evidence; never invent unsupported facts.',
      'Accuracy and safety outrank enrichment, wording preferences, and title length targets.',
      'Obey the supplied canonical System Rules and applicable configuration.',
      'Part Fitment is supplied title evidence and may be used for title year, make, model, side, and part identity when it is the best verified source.',
      'AI has selection priority for the Year / Year Range segment and must select the advertised application using the existing title and supplied evidence.',
      'A single structured year is evidence, not a mandatory final title year.',
      'Identify the supporting Part Fitment row IDs for the selected advertised application; the application reads their exact evidence from the supplied rows.',
      'If the evidence supports only one year, use that year.',
      'Ordinary compatibility rows for other vehicles, trims, or adjacent years are not automatically conflicts.',
      'Adjacent or overlapping rows for the same advertised make and model may support one continuous range when every year is covered.',
      'Evaluate the supplied Part Fitment rows and select the advertised application using evidencePolicy. A donor year alone cannot select or narrow compatibility.',
      'AI decides whether qualifiers across continuous rows are compatible. Preserve verified advertised coverage, distinguish alternative applications, and request review when that coverage and its material restrictions cannot fit truthfully within 80 characters.',
      'Request review only for a genuine contradiction, an unsupported advertised application, an unavailable verified SKU, a hard configured safety rule that cannot be met safely, or when no truthful title preserving material details can fit within 80 characters; never invent or bridge unsupported years.',
      'AI may normalize compressed model identifiers when the current title or Part Fitment corroborates the clear model names; preserve all corroborated model names in the generated title.',
      'Follow the selectedTitleStructure segments strictly; use its field and literal segment order for the generated title.',
      'Treat selectedTitleStructure optional=true as conditional, not unimportant: include the segment when trusted evidence verifies a material buyer-selection detail and it fits without displacing a more important fact; omit it without review when unavailable, unsupported, unauthorized, nonmaterial, or necessary to preserve higher-value fitment. Required segments must always be supplied. Never invent either kind.',
      'Normalize raw fitment wording into the selectedTitleStructure fields; do not keep raw fitment wording when the structure provides separate year, make, model, or part segments.',
      'Resolve make, model and year together using vehicleDecision and supplied application evidence. Other deterministic source winners remain authoritative.',
      'Use deterministicTitlePart as the authoritative part when supplied; do not substitute a generic category part.',
      'If the verified SKU is unavailable, do not invent it; return Needs Review because a Completed title must end with the verified SKU.',
      'Omit unavailable optional field segments instead of inventing values.',
      'The AI must make the semantic no-degrade decision before returning: retain an existing title when compliant and do not replace it with a worse proposal. Runtime code checks SKU placement and the 80-character limit but does not independently judge semantic title quality.',
      'Treat each existing-title detail as a carry-forward candidate, not automatically as a verified fact. When supplied evidence supports it or no stronger source contradicts it, preserve a useful existing-title detail before adding new optional enrichment; higher-priority contrary evidence still controls.',
      'Return valid JSON only using the supplied output contract.',
      'Keep titleReviewNotes concise and user-facing: maximum 240 characters, no more than two short sentences. State the exact title decision and its key evidence-based reason; for Needs Review, name the unresolved issue and what needs confirmation. For Completed, say what changed or that the existing title was retained and why. Do not list passed checks, repeat reasoningSummary, or describe internal processing.'
    ],
    promptBuilderDoesNotConsumeLegacyGiantPrompt: true
  };
}

function compactTitleWorkflowInstructions() {
  return [
    'Step 1: Audit the existing title before drafting. Compare it with trusted evidence, source priority, every applicable UI rule, selectedTitleStructure, the 80-character maximum, and SKU exactly once at the end. RETAIN_EXISTING only when the existing title itself contains every required configured segment, every material qualifier for its advertised scope, the verified SKU, no unsupported claim, and no clearly useful supported improvement. Otherwise use REWRITE with the complete supported titleSegments in this same response. Retain a compliant title byte-for-byte; do not rewrite for cosmetic variation or merely to show that AI worked. In RETAIN_EXISTING, titleSegments must accurately map the retained buyer-facing wording. Retaining still requires generatedDescription and shortDescription.',
    'Step 2: Resolve facts from supplied evidence only. Part Fitment is title evidence. Prefer the highest-priority direct source sufficiently specific to the fact; the existing title is evidence to assess, not an automatic override. Treat each existing-title detail as a carry-forward candidate, not automatically as a verified fact. Preserve a useful supported, non-conflicting existing-title detail before adding new synonym, category, or other optional enrichment. If higher-priority or more-specific evidence contradicts it, omit or correct it. The existing title alone cannot authorize a Manufacturer Part Number or a restricted claim. Use configured Terminology Rules or Synonyms only as approved equivalents. Resolve make and model together from the same selected advertised application; a structured brandMake is a source candidate, not permission to combine its make with a different fitment model. Put the selected make in Make and selected model in Model, preserving their supported wording unless an exact configured replacement applies. Never invent. Manufacturer Part Number requires an approved structured MPN source; current/raw title, SKU, IPN, and Hollander alone cannot authorize it. Treat generic Item Specifics Features as optional evidence, not a required title detail. Evaluate listingNoteEvidence optionally: preserve a note only when it materially changes fitment, configuration, function, or what is included; do not automatically include every note.',
    'Step 3: Select one advertised application before optimizing wording. Text after Fits is advertised fitment; text before Fits is donor context. Treat canonicalListingContext.vehicle.allowedYearScopes as the supplied choices and use preferredYearScope whenever it is non-null. Do not construct a different range. Preserve the existing advertised vehicle and year scope when supplied fitment supports it; do not expand to every compatible year or application merely because it is available. vehicleDecision must describe exactly the application and rows represented by the final advertised title, not compatible alternatives excluded from it. Inspect every original clause in titleFitmentCandidates.sourceRows: qualifiers inside one clause belong together, while separate clauses are alternatives and are not automatically cumulative. Preserve a supported advertised range with continuous cited coverage; do not drop verified advertised years. Never bridge gaps, combine different makes/models, expand coverage, or let a donor/structured single year silently narrow it. For REWRITE use four-digit year formatting such as 2007 or 2007-2009; short forms such as 07-09 are allowed only inside a byte-for-byte RETAIN_EXISTING title. Use currentTitleYearFallback only when Part Fitment is unavailable.',
    'Step 4: Resolve vehicle and qualifier scope. Preserve the supported advertised scope first; do not widen it to every compatible application. Compatible applications outside that scope are NOT_APPLICABLE and must not create review work. Use requiredDecisionCoverage as an audit checklist, not as an independent reason for Needs Review. Return fitmentRowAssessments for cited rows and inspect explicit phrases, but missing duplicate audit metadata alone is not a buyer-facing blocker. For each qualifier that actually applies to the advertised year/make/model scope, decide whether omission changes compatibility or buyer selection. Scope build-date cutoffs, VIN splits, engines, transmissions, body styles, trims, cab/door variants, included/excluded components, and configuration to their exact rows, years, and variants; scope all material qualifiers to their exact rows, years, and variants. Do not justify an omission with general automotive or product knowledge. Absence of a qualifier from a row is unknown, not proof that it applies or does not apply, and do not claim a qualifier applies to every selected row unless each cited row supports it. Include a material qualifier with concise supported wording whenever that produces a truthful title within 80 characters. If available evidence cannot resolve whether omission would materially change compatibility or buyer part selection, include it truthfully when possible; otherwise return Needs Review. If it cannot fit, narrow the advertised scope to a supported application when doing so preserves the existing advertised scope. Use BLOCKING only when supplied evidence leaves a genuine unresolved conflict, malformed, impossible, or internally inconsistent material fitment, or no truthful supported title can be produced. Use SAFE_TO_OMIT for nonmaterial details and NOT_APPLICABLE for excluded applications. Never request review merely because a title is being upgraded, rewritten, retained, or because an audit field is incomplete.',
    'Step 5: Resolve side and placement independently. Side means Left/Right, Driver/Passenger, LH/RH; placement means Front/Rear/Upper/Lower. When requiredDecisionCoverage.explicitSideEvidence is nonempty, sideDecision must cite every assessed explicitSideEvidence id and use INCLUDED, SAFE_TO_OMIT, or BLOCKING with an explanation; it may not be NOT_APPLICABLE. A verified side that changes buyer selection is INCLUDED in a non-removable title segment, or BLOCKING if it cannot fit safely. SAFE_TO_OMIT is allowed only when the supplied evidence establishes that omission cannot mislead selection. Never infer side from IPN, part number, or common usage. Higher-priority explicit evidence wins; unresolved opposite sides require Needs Review.',
    'Step 6: Apply configured identity rules. deterministicTitlePart from a Prefix Rule is authoritative. A broad category is classification context and must not replace a specific supported product identity from the existing title or direct listing evidence; preserve the specific identity unless stronger direct evidence or an authoritative configured Prefix Rule contradicts it. Evaluate every Category Rule priority detail separately against supplied evidence or an applicable configured equivalent; return exactly one categoryPriorityDetails decision per configured detail, cite the exact evidence ID and excerpt when verified, and use only verified details. Unsupported category details are optional and their omission alone is not Needs Review. Synonym enrichment is optional and must never override product identity, fitment, or safety.',
    'Step 7: Apply Restricted Terms exactly as configured. Never introduce never-introduce or remove-noise terms. Preserve must-preserve terms semantically unless stronger evidence makes the existing claim unsafe. Return restrictedTermDecisions only for configured terms actually used in the title assembled from titleSegments. For AI Evidence Check terms, no separate human approval is required: use a term only when supplied listing evidence supports it, then return one decision with evidenceVerified=true, the exact supplied evidence ID, and supporting excerpt. A configured rule or unsupported existing-title claim is not evidence.',
    'Step 8: Build canonical titleSegments using selectedTitleStructure. Return every required segment with selection, evidenceVerified, evidenceIds, removable, and retentionPriority. evidenceIds contains every exact supplied evidence ID supporting the value; use an empty array only for configured literals, verified SKU, or omitted segments. REQUIRED segments and segments carrying material identity or fitment use removable=false. OPTIONAL_SELECTED may use removable=true only when omission is nonmaterial and safe. OPTIONAL_OMITTED has an empty value. When space is needed, remove eligible segments with the lowest retentionPriority first. Runtime assembles segments in configured order and appends the verified SKU once.',
    'Step 9: Optimize within the single supplied titleBudget. Reserve SKU first and choose the final set in this response. Allocate space to supported vehicle identity, product identity, and material qualifiers before optional MPN, repeated side synonyms, category enrichment, or wider optional coverage. Use concise truthful wording supported by the same evidence. Remove duplicate wording, optional enrichment, and optional MPN before buyer-critical facts; always remove optional MPN before material qualifiers. Assemble the exact segment values plus SKU into calculatedTitle and return its literal JavaScript-style character count in calculatedCharacterCount. Revise before returning when the count exceeds 80. Runtime may remove only OPTIONAL_SELECTED segments explicitly marked removable=true. If non-removable content cannot fit within 80 characters after removing all lower-priority content, add one precise blockingIssue and use finalDisposition NEEDS_REVIEW.',
    'Step 10: Return one unambiguous disposition for each applicable qualifier, and use NOT_APPLICABLE for each assessed qualifier outside the advertised title. INCLUDED identifies the concise title wording carrying a material qualifier. SAFE_TO_OMIT means omission does not change buyer selection. BLOCKING is reserved for a genuine unresolved advertised-scope conflict, not missing audit metadata, a supported rewrite, an upgrade, or a compliant retained title. A description-only disclosure is not inclusion. Return evidenceIds and exact scope when available. Repair inconsistent audit fields before returning. COMPLETED requires zero genuine blockingIssues and zero genuinely BLOCKING qualifiers.',
    'Step 11: Return vehicleDecision from the selected supplied application with resolved, make, model, yearRange, evidenceIds, source, evidence, and reason. Choose yearRange exactly from canonicalListingContext.vehicle.allowedYearScopes and prefer preferredYearScope when supplied. Put every selected eligible/source row ID in evidenceIds exactly; evidence IDs are authoritative and runtime retrieves their exact text, so source and evidence are explanatory only. When parsed rows are unavailable, cite approved source evidence. AI_SELECTION_REQUIRED means code found no exact model match, not that a conflict is proven. Normalize compressed models only when current-title or Part Fitment evidence corroborates the clear names, and preserve all corroborated model names. Never switch vehicles because another compatibility row exists.',
    'Step 12: Set one finalDisposition. Return Needs Review only for a genuine unresolved material conflict, unsupported advertised application, unavailable SKU, malformed material fitment, an unsatisfied hard configured rule, or when no truthful title can preserve buyer-critical details within 80 characters. A supported rewrite, broader available compatibility, retained compliant title, optional omission, or incomplete duplicate audit metadata is never by itself a blocker. Solve the title in this response whenever supplied evidence allows it. Otherwise use COMPLETED with an empty blockingIssues array.',
    'Step 13: Final audit title and descriptions together. SUPPORTS_EXISTING and UPGRADE product identity decisions should cite supplied evidence. UPGRADE should use REWRITE when the stronger identity is supported and safe. Do not widen a supported advertised scope merely because additional compatible applications exist. RETAIN_EXISTING is invalid only when the retained buyer-facing title violates an applicable rule, conflicts with stronger evidence, or omits a material qualifier for its own advertised scope. Every factual description claim must agree with selected evidence and calculatedTitle. Repair contradictions before returning. finalDisposition is the single semantic status; audit metadata reports reasoning but must not invent a second status.',
    'Step 14: Return valid JSON once using the complete output contract and only final titleSegments, never an intermediate title. Never wrap an evidence citation in quotation marks, apostrophes, backticks, or smart quotes; return the exact excerpt directly. Keep ruleSelfAudit honest and consistent with the assembled title. Keep titleReviewNotes user-facing, at most 240 characters and two short sentences: for Completed state the change or compliant retention and one key reason; for Needs Review state the exact unresolved issue and what must be confirmed. Do not repeat routine checks or internal reasoning.'
  ];
}

function outputContract() {
  return {
    responseFormat: 'valid JSON only',
    requiredJsonKeys: [...OUTPUT_KEYS],
    titleSegmentsAreCanonical: true,
    finalTitleAssembledByRuntime: true,
    titleActionValues: ['RETAIN_EXISTING', 'REWRITE'],
    titleSegmentDecisionFields: ['key', 'value', 'selection', 'evidenceVerified', 'evidenceIds', 'removable', 'retentionPriority'],
    titleSegmentSelectionValues: ['REQUIRED', 'OPTIONAL_SELECTED', 'OPTIONAL_OMITTED'],
    finalDispositionValues: ['COMPLETED', 'NEEDS_REVIEW'],
    qualifierDispositionValues: ['INCLUDED', 'SAFE_TO_OMIT', 'BLOCKING', 'NOT_APPLICABLE'],
    restrictedTermDecisionFields: ['term', 'used', 'evidenceVerified', 'source', 'evidence'],
    titleReviewReasonMustUseApprovedVocabularyWhenPossible: true,
    arbitraryReviewReasonsAreNotAuthoritative: true,
    titleReviewNotesMaximumCharacters: 240
  };
}

function titleLengthPolicy() {
  return {
    hardMaximumCharacters: 80,
    generationTargetCharacters: 65,
    guidance: '80 characters is the hard maximum. 65 characters is a target only when enough verified useful information exists; shorter than 65 characters is not automatically an error.',
    noMinimumValidator: true
  };
}

function titleBudget(listingResolution = {}, applicableRules = {}) {
  const sku = normalizeText(listingResolution?.resolved?.fields?.sku?.resolvedValue ||
    listingResolution?.normalized?.fields?.sku?.value || applicableRules?.listingContext?.sku).replace(/^#+/, '');
  const prefix = normalizeText(applicableRules?.listingContext?.ipnPrefix || applicableRules?.prefixRule?.normalizedPrefix);
  const reservedSku = sku ? `${prefix === '257' ? '#' : ''}${sku}` : '';
  const separatorCharacters = reservedSku ? 1 : 0;
  return {
    hardMaximumCharacters: 80,
    reservedSku,
    reservedSkuCharacters: reservedSku.length,
    separatorCharacters,
    availableBeforeSku: Math.max(0, 80 - reservedSku.length - separatorCharacters),
    instruction: 'Build required segments first, then select only optional segments that fit in this budget in the first response.'
  };
}

function yearFormattingPolicy() {
  return {
    rewriteStyle: 'four-digit years',
    rewriteSingleYearExample: '2007',
    rewriteRangeExample: '2007-2009',
    retainExistingTitleStyle: true,
    instruction: 'For REWRITE, use YYYY or YYYY-YYYY. Use a short range such as 07-09 only when RETAIN_EXISTING preserves that exact source title byte-for-byte.'
  };
}

function skuGuidance(applicableRules = {}) {
  const sr05 = (applicableRules.systemRules || []).find(rule => rule.id === 'SR-05') || null;
  const sr06 = (applicableRules.systemRules || []).find(rule => rule.id === 'SR-06') || applicableRules.prefixRule?.systemRule || null;
  return {
    summary: 'SKU exactly once at the end; applicable #SKU exception follows canonical SR-06.',
    skuSystemRule: sr05 ? stripVolatile(sr05) : null,
    hashSkuExceptionRule: sr06 ? stripVolatile(sr06) : null,
    deterministicRewriteInThisPhase: false
  };
}

function authoritativeValues(listingResolution = {}, applicableRules = {}) {
  const keys = [
    'title', 'brandMake', 'model', 'part', 'manufacturerPartNumber', 'side', 'sku',
    'componentType', 'color', 'placement', 'keyFitmentDetail', 'engineDisplacement',
    'engineCode', 'transmissionCode', 'drivetrain', 'transmissionSpeedType',
    'vinIdentifier', 'illumination', 'paintCode', 'trim', 'lightingTechnology'
  ];
  const out = {};
  for (const key of keys) {
    const value = resolvedField(listingResolution, key);
    if (value) out[key] = value;
  }
  return out;
}

function sourceEvidenceMap(listingResolution = {}) {
  const keys = [
    'title', 'brandMake', 'model', 'part', 'manufacturerPartNumber', 'side', 'year', 'sku',
    'componentType', 'color', 'placement', 'keyFitmentDetail', 'engineDisplacement',
    'engineCode', 'transmissionCode', 'drivetrain', 'transmissionSpeedType',
    'vinIdentifier', 'illumination', 'paintCode', 'trim', 'lightingTechnology'
  ];
  const out = {};
  for (const key of keys) out[key] = sourceEvidence(listingResolution, key);
  return out;
}

function titleEvidence(listingResolution = {}) {
  const partFitment = listingResolution?.normalized?.titleAuthority?.partFitment || {};
  const titleYearFallback = listingResolution?.normalized?.titleAuthority?.titleYearFallback || {};
  return {
    partFitment: {
      value: partFitment.value || null,
      boundary: 'TITLE EVIDENCE',
      titleIdentityAllowed: true
    },
    currentTitleYearFallback: {
      value: titleYearFallback.value || null,
      source: titleYearFallback.source || 'currentEbay',
      useOnlyWhenPartFitmentUnavailable: true
    }
  };
}

function categoryPriorityEvidenceSources(listingResolution = {}) {
  const sources = [];
  const seenEvidence = new Set();
  const add = (source, evidence) => {
    const text = typeof evidence === 'string' ? normalizeText(evidence) : evidence && typeof evidence === 'object' ? JSON.stringify(evidence) : '';
    const evidenceKey = normalizeText(text).toLocaleLowerCase('en-US');
    if (!text || seenEvidence.has(evidenceKey)) return;
    seenEvidence.add(evidenceKey);
    sources.push({
      id: `evidence-${String(sources.length + 1).padStart(3, '0')}`,
      source,
      evidence: text
    });
  };
  for (const [field, resolved] of Object.entries(listingResolution?.resolved?.fields || {})) {
    for (const candidate of resolved?.candidates || []) add(`Source:${candidate.source}`, candidate.value);
    if (resolved?.resolvedValue) add(`Resolved:${field}`, resolved.resolvedValue);
  }
  add('Part Fitment', listingResolution?.normalized?.titleAuthority?.partFitment?.value);
  const itemSpecifics = listingResolution?.normalized?.structured?.itemSpecifics?.value || {};
  for (const [field, value] of Object.entries(itemSpecifics)) add(`Item Specifics:${field}`, value);
  add('Conditions & Options', listingResolution?.normalized?.fields?.conditionsOptions?.value);
  add('Current eBay Title', listingResolution?.normalized?.fields?.existingTitle?.value);
  add('Legacy Description Donor Note', listingResolution?.normalized?.titleAuthority?.legacyDonorNote?.value);
  const currentFields = listingResolution?.normalized?.structured?.currentEbayFields?.value || {};
  for (const [field, value] of Object.entries(currentFields)) {
    if (/(?:notes?|remarks?|comments?)/i.test(field) && !/<(?:!doctype|html|div|table|script)\b/i.test(String(value || ''))) {
      add(`Current eBay Note:${field}`, value);
    }
  }
  for (const [field, value] of Object.entries(currentFields)) {
    const text = normalizeText(value);
    if (!text || text.length > 1000 || /<(?:!doctype|html|div|table|script)\b/i.test(text)) continue;
    add(`Current eBay:${field}`, value);
  }
  return sources;
}

function listingNoteEvidence(evidenceSources = []) {
  return evidenceSources
    .filter(item => item.source.startsWith('Current eBay Note:') || item.source === 'Legacy Description Donor Note')
    .map(item => ({ id: item.id, source: item.source, evidence: item.evidence, required: false }));
}

function manualOverrideActive(listingResolution = {}) {
  return Boolean(listingResolution?.normalized?.manualOverride?.active);
}

function buildTitleOptimizationRuntimePrompt({ runtimeSnapshot = {}, listingResolution = {}, applicableRules = {} } = {}) {
  const bypass = manualOverrideActive(listingResolution);
  const systems = systemRules(applicableRules);
  const synonyms = synonymPolicy(applicableRules);
  const selected = selectedStructure(applicableRules);
  const prefix = prefixRule(applicableRules);
  const cats = categoryRules(applicableRules);
  const terms = terminologyRules(applicableRules);
  const restricted = restrictedTerms(applicableRules);
  const flags = flagReasons(applicableRules);
  const authoritative = authoritativeValues(listingResolution, applicableRules);
  const evidence = sourceEvidenceMap(listingResolution);
  const titleEvidencePayload = titleEvidence(listingResolution);
  const evidenceSources = categoryPriorityEvidenceSources(listingResolution);
  const titleFitmentCandidates = selectTitleFitmentCandidates(listingResolution);
  const canonicalListingContext = buildCanonicalListingContext({
    listingResolution,
    ruleResolution: applicableRules,
    titleFitmentCandidates
  });
  const currentTitle = fieldValue(listingResolution, 'existingTitle') || authoritative.title?.value || null;

  const userPayload = {
    sectionOrder: [...PROMPT_SECTION_ORDER],
    stablePolicy: stablePolicy(),
    evidencePolicy: [...EVIDENCE_POLICY],
    sourcePriority: (runtimeSnapshot?.sections?.sourcePriority?.items || [])
      .filter(row => row.enabled !== false && !row.deletedAt).map(stripVolatile),
    titlePolicy: {
      systemRules: systems,
      titleLength: titleLengthPolicy(),
      titleBudget: titleBudget(listingResolution, applicableRules),
      yearFormatting: yearFormattingPolicy(),
      skuGuidance: skuGuidance(applicableRules),
      selectedTitleStructure: selected,
      listingClassification: applicableRules.listingClassification || null,
      terminologyRules: terms,
      synonymEnrichment: { enabled: synonyms.enabled, optional: true, neverOverrideSafetyOrFitment: true },
      synonyms: synonyms.rules,
      prefixRule: prefix,
      categoryRules: cats,
      deterministicTitlePart: applicableRules.deterministicTitlePart || null,
      restrictedTerms: restricted,
      flagReasons: flags,
      instructions: bypass
        ? [
          'Manual title override is active; do not create a replacement title in this shadow artifact.',
          'Part Fitment remains available as verified title evidence for explanation only.'
        ]
        : [
          'First assess the existing title before drafting a replacement. Compare existingTitle.currentTitle with the supplied source evidence, material Part Fitment restrictions, source priority, all applicable UI rules (Terminology Rules, Synonyms, Prefix Rules, Restricted Terms, Category Rules, Title Structure, and System Rules), selectedTitleStructure, the 80-character limit, and SKU exactly once at the end. If the existing title already satisfies all mandatory requirements without losing a useful verified detail, represent it exactly through titleSegments and return finalDisposition COMPLETED with titleReviewReason Existing title retained - already compliant; explain in titleReviewNotes why the existing title already complied. Retaining the existing title must still produce a nonempty generatedDescription and shortDescription; do not skip description generation merely because no title rewrite was needed. Do not use Needs Review merely because no rewrite was needed. Do not rewrite a compliant title for cosmetic changes, stylistic variation, the 65-character target, or simply to demonstrate optimization. Rewrite only when an actual evidence or rule issue requires it; preserve all correct existing details and do not degrade the title.',
          'Before selecting titleSegments, inspect every original clause in titleFitmentCandidates.sourceRows. Treat each clause as one application record: qualifiers within that clause apply together, while qualifiers in separate clauses describe separate alternatives and are not automatically cumulative. Select the advertised application, then compare the title it implies with the exact selected row evidence and each row year/variant scope. A qualifier may be omitted only when the resulting title does not imply compatibility beyond the selected evidence and does not mislead part selection. Compose a clear truthful year/make/model/part claim with genuinely scope-limiting details first, then optional enrichment. Do not shorten an accurate title merely to approach the 65-character target or assume a limiting qualifier is optional because the old title omits it.',
          'Compare the verified product identity in the existing title and source evidence with the title that will be assembled from titleSegments before declaring it Completed. Keep the specific part class and function; a broader related component is not an equivalent replacement. Preserve verified vehicle, year coverage, side, placement, and buyer-critical restrictions. If a replacement loses or changes one of these, repair the segment values using the remaining character budget rather than accepting a degraded title. Retain the existing title only when the AI has checked that it satisfies all applicable UI rules and title structure; then return Completed, not Needs Review.',
          'Spend the 80-character budget on accurate fitment and product identity first. Include every required field segment and place its verified resolved value in the exact configured position. For optional segments, include a verified material value when it fits and does not displace a more important detail; omit it without review when unavailable, unsupported, unauthorized, nonmaterial, or necessary to preserve more important fitment or identity. Remove repeated category or part wording, synonyms, and generic filler first. Use a concise supported equivalent where available; never imply that a restricted application is unrestricted.',
          'Before finalizing titleSegments, evaluate every candidate word or phrase in the context of this specific listing. Keep useful verified details when the assembled title fits within 80 characters. Remove wording only when it is truly duplicated, redundant, filler, unnecessary for this listing, or must be removed to satisfy the 80-character maximum.',
          'Preserve any detail whose removal could change fitment, compatible vehicle/version, product identity, configuration, function, side, placement, appearance, or a buyer\'s ability to select the correct part. Do not rely on a fixed list of protected words.',
          'When the title would exceed 80 characters, remove the least important and most redundant wording first. Prefer repeated synonyms and duplicate concepts before any useful verified listing detail. Do not remove a useful detail merely to make the title shorter than 80 characters. If a safe title cannot fit, return Needs Review instead of silently removing an important detail.',
          'A claimed 80-character conflict must be based on an actual complete candidate after replacing redundant wording and optional enrichment with the verified material detail, not on an estimate or on the length of the existing title. Count spaces and final SKU. If a supported complete candidate fits, use it and return Completed. If source evidence itself is conflicting, name that conflict rather than calling it a character-limit problem.',
          'Final audit: compare every material vehicle, fitment, product, and side claim with its supporting evidence; check every title-level qualifier against each selected year and variant. Replace duplicate wording with useful verified details, then recount the title including spaces and final SKU and verify the selectedTitleStructure order.',
          'Unused characters are not a target: do not add optional details just to fill space. Add a verified qualifier only when it materially improves accurate buyer identification or is needed to comply with an applicable rule; leave a compliant existing title unchanged otherwise.',
          'Treat generic Item Specifics Features as optional evidence, not an authoritative Key Fitment Detail. Include a feature in the assembled title only when it materially identifies the actual part or compatible application. Promotional or convenience wording must not displace verified fitment, product identity, color, or an available manufacturer part number.',
          'Never wrap an evidence citation in quotation marks, apostrophes, backticks, or smart quotes. Return the exact source excerpt directly in every evidence field.',
          'Return vehicleDecision with resolved, make, model, yearRange, source and evidence. The application after Fits is advertised fitment; vehicle information before Fits is donor context. Otherwise identify the advertised model from supplied listing evidence. Select compatible eligibleCandidates under evidencePolicy and cite every selected row ID in source, separated by semicolons; evidence may be null because exact rows are retrieved by ID. AI_SELECTION_REQUIRED means text matching found no exact model match, not a confirmed identity conflict: use all supplied evidence and configured normalization rules to establish one unambiguous advertised identity or request review. Never switch to another compatible vehicle simply because a row exists. When no parsed candidates exist, cite approved source evidence; their absence alone is not a review reason. Represent the selected vehicle application in the appropriate titleSegments.',
          'Keep titleReviewNotes concise: maximum 240 characters and at most two short sentences. For Completed, state the title change or retention and the single most important reason. For Needs Review, name the exact conflict or missing evidence and what must be confirmed. Do not repeat the reasoning summary, enumerate routine passing checks, or explain internal pipeline steps.',
          'When combining fitment rows, use sourceRows to compare the original clauses, not only their combined evidence string. Identify restrictions that apply to only some selected years or variants. Material restrictions can include build dates, VIN splits, engine or transmission variants, body styles, trims, cab types, door counts, side, placement, and included or excluded components; this is an open set, not a fixed keyword list. Preserve a qualifier when its omission would broaden the title\'s implied fitment or mislead a buyer, and scope it only to the rows/years it limits.',
          'Scope restrictions to the years and variants they describe. Preserve verified advertised coverage under evidencePolicy; do not shorten a verified advertised range merely to fit or broaden a restricted application.',
          'A build-date cutoff or similar within-year restriction limits that year. Never turn a year supported only through a manufacture cutoff into an unrestricted full-year claim; state the supported cutoff concisely in titleSegments or keep Needs Review if the supported application cannot be stated truthfully.',
          'If a material fitment qualifier is malformed, impossible, or internally inconsistent, do not silently correct, reinterpret, or omit it. Set vehicleDecision.resolved false and return Needs Review with a concise explanation. If the complete application and its material restriction cannot be represented accurately within 80 characters, return Needs Review instead of broadening compatibility or dropping the restriction.',
          'When the exact resolved brandMake value is present, put that exact value in the Make segment of titleSegments and keep the selected model in its own Model segment. Do not shorten, remove, reorder, or merge words from the authoritative make (including words such as Truck), and do not infer a make alias from fitment wording. Change the make wording only when an applicable configured Terminology Rule explicitly maps that exact make term. Use the same resolved make in vehicleDecision.make; if selected application evidence genuinely conflicts with it and the configured source priority cannot resolve the conflict, return Needs Review rather than silently changing the make.',
          'Part Fitment is title evidence when it is the best verified source. Qualifiers attached to the selected fitment application take priority over overlapping synonyms and repeated part-name wording.',
          'Evaluate resolvedListing.listingNoteEvidence as optional product evidence. Preserve a concise note detail when it materially changes fitment, configuration, function, or what is included with the item. Do not automatically include every note, and ignore administrative data, stock references, mileage, ordinary condition wording, or internal workflow text.',
          'AI selects side and placement independently from the supplied listing evidence. Front/Rear/Upper/Lower are placement; Left/Right/Driver/Passenger/LH/RH are side. They can coexist and do not conflict across dimensions.',
          'Return sideDecision with side, placement, source and evidence. Put the exact supporting categoryPriorityEvidenceSources id in source and cite a verbatim excerpt that explicitly supports the selected side. For no verified side return null side, source and evidence. Never infer side from part number, IPN or common automotive knowledge. Actual Left versus Right contradictions require review. Preserve a verified side in the appropriate titleSegments.',
          'Verify side only from explicit side wording in trusted supplied evidence such as Item Specifics, Part Fitment, Conditions & Options, or a non-conflicting current title. Resolve sources by configured priority and specificity; do not treat an absent side as a contradiction. If equally authoritative explicit sources conflict on Left/Right or Driver/Passenger, return Needs Review.',
          'Use Manufacturer Part Number only from an approved structured MPN or equivalent configured source. A number appearing only in the current title, raw title, SKU, IPN, or Hollander data does not authorize the Manufacturer Part Number segment. Omit an unavailable optional MPN without review; return Needs Review only when trusted structured MPN sources materially conflict.',
          'For every semantic fact, prefer the highest-priority direct source that is sufficiently specific to that fact. Apply configured Terminology Rules and Synonyms when they establish an approved equivalent. A higher-priority generic value does not automatically override a lower-priority explicit qualifier; unresolved conflicts between equally authoritative, equally specific material evidence require Needs Review.',
          'Within this one request, select titleSegments and compare the title they will assemble into with every selected original source row and applicable UI rule. If a supported qualifier is needed to keep the title\'s implied fitment accurate, revise the relevant segment values before returning JSON; remove repeated wording and optional enrichment first. Return Needs Review only if the evidence leaves a genuine material ambiguity/conflict, no truthful title preserving material details fits within 80 characters including SKU, the verified SKU is unavailable, or a hard configured safety rule cannot be met safely. If a qualifier can be safely omitted without broadening fitment or misleading part selection, use omitted-safe and give a concise reason. After any revision, recount the assembled title against the 80-character limit including spaces and final SKU, and verify configured Title Structure order. Return only final titleSegments and the final decision, never an intermediate title. finalDisposition is the single semantic status; a detail-level flag alone must not contradict it. Runtime may still enforce hard mechanical and configured safety gates. For Completed, every genuinely limiting qualifier must appear in titleSegments or be explicitly classified omitted-safe with a reason. Correct any unsupported, contradictory, or meaning-changing wording before returning JSON.',
          'Return Needs Review only for a genuine material conflict or ambiguity or unsupported advertised application that cannot be resolved safely under the configured rules, an unavailable verified SKU, a hard configured safety rule that cannot be met safely, or when no truthful title preserving material details can fit within 80 characters. Do not request review for harmless abbreviation, capitalization, equivalent terminology, removal of generic connector words, or omission of nonmaterial redundant wording.',
          'Use professional title capitalization in titleSegments while preserving conventional uppercase abbreviations, identifiers, part numbers, and SKU formatting.',
          'Donor vehicle year/model describe where the part came from, not every compatible application. Keep them separate from advertised fitment. Do not treat other compatible vehicles in Part Fitment as conflicting listing identities or require every application in the title. Select the application supported by the current title and approved identity fields; flag an unresolved actual identity conflict.',
          'Follow the selectedTitleStructure segments strictly. Use its exact field and literal segment order as the pattern for this listing. Include every required segment; for optional=true segments, include the verified value when useful and safe, or omit it only when unavailable, unsupported, unauthorized by applicable rules, or necessary to preserve a more important material fitment or identity detail. Never omit a required segment merely for style or convenience.',
          'Use titleEvidence.partFitment to select rows matching the advertised application. Multiple rows do not require review merely because they contain other compatible vehicles, trims, body styles, or adjacent year segments.',
          'Treat a single structured year as identity context, not authority to narrow fitment. When titleFitmentCandidates.advertisedApplicationHint includes a yearRange, that range comes from the existing title Fits clause and describes advertised compatibility, not the donor vehicle. Preserve the full range in vehicleDecision and the appropriate titleSegments when cited rows for the same make/model continuously support it and its material qualifiers can be represented accurately. Never narrow it to a single structured or donor year, and never expand beyond continuously cited fitment. Keep year- or variant-specific restrictions scoped to only the years or variants they affect; do not apply a limited-year restriction to the whole range. If the advertised range is unsupported, use only the supported coverage and request review only for a genuine unresolved material conflict.',
          'A single donor year does not override compatible fitment years. Select the advertised application under evidencePolicy and explain any unresolved coverage conflict.',
          'Use titleEvidence.currentTitleYearFallback only when Part Fitment is unavailable. If the existing title supplies a supported advertised range in that case, preserve the range rather than silently narrowing it to the donor year. If the range is not supportable from supplied evidence, explain that specific uncertainty instead of marking a narrowed title Completed.',
          'Do not combine rows from different makes or models, expand beyond cited evidence, or bridge a gap between unsupported years. Qualifier differences matter only when they contradict the advertised item or would make the title inaccurate.',
          'Compare side and placement across the existing title and all supplied authoritative listing evidence. Do not infer a side from common usage. If reliable sources genuinely conflict and source priority cannot resolve the correct side, return Needs Review; otherwise use the supported side. The existing title is evidence to assess, not an automatic override.',
          'For compressed model identifiers, AI may normalize from current title and titleEvidence.partFitment only when the clear model names are corroborated; preserve all corroborated model names.',
          'Evaluate every Category Rule priority detail against categoryPriorityEvidenceSources and return one categoryPriorityDetails decision for each configured detail.',
          'Mark a Category Rule detail verified only when supplied trusted evidence supports it directly or through an applicable approved terminology rule or synonym.',
          'A citation must establish the specific detail, not merely the broad category or part identity. Generic category names do not verify specific features. Negated or absent features are not verified.',
          'The cited evidence must contain the detail or its applicable configured terminology/synonym equivalent. If wording cannot be corroborated through those approved equivalents, mark the detail unverified. Do not treat a Prefix Rule replacement as a listing-source citation; its authority is separate.',
          'For each verified Category Rule detail, put the exact supporting categoryPriorityEvidenceSources id in source and cite a verbatim evidence excerpt. Mark unsupported details unverified with null source and evidence.',
          'Use only verified Category Rule priority details in titleSegments. Never infer or invent an unverified Category Rule detail.',
          'Category details are optional priorities: omit an unsupported optional detail without requesting review solely for its absence. Return only the exact configured detail names, each once; return an empty array when no Category Rule details are configured.',
          'Do not request review solely for an omitted optional detail, unused restricted term, citation format, or a cosmetic descriptor that does not change the buyer\'s product or fitment decision. Keep the selected UI structure and every material fitment restriction accurate.',
          'An applicable deterministic Prefix Rule replacement remains authoritative independently of Category Rule detail verification.',
          'Return materialRestrictions for applicable qualifiers considered for the selected application. Define material=true only when omission could change fitment, product identity, configuration, function, appearance, or buyer selection. Every material=true detail must be included in titleSegments as the exact detail or a concise supported equivalent; if it cannot be stated truthfully within 80 characters after removing optional enrichment, set finalDisposition to NEEDS_REVIEW and add one precise blockingIssue. A material=true detail can never use omitted-safe. Use material=false with omitted-safe only when supplied evidence establishes that omission cannot broaden compatibility or mislead selection. Use not-applicable-to-selected-application for unrelated alternatives. For each entry, provide exact sourceRowIds, verbatim evidence, and exact year/variant scope. Description, notes, photos, fitment tables/tools, part-number lookup, or asking the buyer to confirm do not satisfy or justify omission of a material title qualifier. Do not use needs-review merely because a detail was considered. Source presence alone does not make a detail restrictive, and a fixed keyword list must not decide materiality.',
          'Do not justify an omission with general automotive or product knowledge; ground every qualifier decision and omitted-safe reason in the supplied selected source rows and configured UI rules. Do not justify omission with unsupported claims such as “this model has only one” or “all years have this feature.” Absence of a qualifier from a row is unknown, not proof that the qualifier applies or does not apply; do not claim a qualifier applies to every selected row unless each cited row supports it. Scope sourceRowIds and appliesTo to the exact rows, years, and variants that support the qualifier. If available evidence cannot resolve whether omitting it would materially change compatibility or buyer part selection, include it when it can be stated truthfully within 80 characters; otherwise return Needs Review. For a safely omitted nonmaterial detail, give only an evidence-grounded reason and make no unsupported universal claim.',
          'Return restrictedTermDecisions only for configured terms actually used in the title assembled from titleSegments, using each exact configured term once. Never include a never-introduce or remove-noise term. The stored requires-authorization rule type is presented to users as AI Evidence Check: it does not require separate human approval. For each such term, inspect all supplied listing evidence, decide whether it confirms the claim for this item, and include it only when supported. Set evidenceVerified=true and cite the exact supplied categoryPriorityEvidenceSources ID plus a supporting excerpt; if unsupported, omit the term. A configured rule or an unsupported claim in the existing title is not proof by itself. Return an empty array when no restricted term is used.',
          'Return exactly one titleSegments entry for every required segment in selectedTitleStructure, using that segment key. An optional=true segment becomes REQUIRED when trusted evidence verifies it and omitting it would materially change fitment, product identity, configuration, function, appearance, or buyer selection; otherwise it may be omitted without review. For a supplied literal segment, return its configured label exactly. titleSegments are the only source of title wording. Keep values non-overlapping: the Make segment contains only the make, and the Model segment must not repeat that make (for make Mazda and model Mazda 3, return model 3). The runtime assembles segments in configured order and places verified SKU exactly once at the end. Base finalDisposition, materialRestrictions dispositions, and ruleSelfAudit on this assembled title. Mark a material restriction included only when the exact detail or a concise supported equivalent appears in titleSegments; otherwise use BLOCKING, never SAFE_TO_OMIT.',
          'Return ruleSelfAudit after finalizing: confirm structureFollowed, unresolvedSourceConflict, unsupportedClaim, and concise notes. In ruleSelfAudit notes, compare the existing title with the title assembled from titleSegments for advertised year coverage, product identity, material restrictions, and applicable UI rules. COMPLETED requires every applicable materialRestrictions entry to agree with the assembled title, not an earlier draft; safe omissions must be explicitly classified and explained, no unresolved BLOCKING restriction may remain, and all three safety booleans must indicate a safe result. Before returning JSON, repair any contradiction between finalDisposition, blockingIssues, materialRestrictions, restrictedTermDecisions, titleSegments, and ruleSelfAudit; finalDisposition is the single semantic status.',
          'Do not keep raw fitment wording in titleSegments when the selected structure has separate fields for that information.'
        ]
    },
    requiredDecisionCoverage: requiredDecisionCoverage(listingResolution, titleFitmentCandidates),
    canonicalListingContext,
    outputContract: outputContract(),
    resolvedListing: {
      recordId: listingResolution?.normalized?.recordId || null,
      authoritativeValues: authoritative,
      missing: (listingResolution?.resolved?.missing || []).filter(field => field !== 'year' && field !== 'yearRange'),
      supportingAndConflictingEvidence: evidence,
      titleEvidence: titleEvidencePayload,
      titleFitmentCandidates,
      categoryPriorityEvidenceSources: evidenceSources,
      listingNoteEvidence: listingNoteEvidence(evidenceSources)
    },
    existingTitle: {
      currentTitle,
      mustNotDegrade: true,
      finalNoDegradeDecisionInThisPhase: false
    },
    descriptionPolicy: {
      descriptionGenerationStillAllowed: true,
      preserveExistingPhase74DescriptionBehavior: true,
      titleOptimizationConfigPrimarilyGovernsTitle: true
    },
    warnings: applicableRules.warnings || [],
    unresolved: applicableRules.unresolved || []
  };

  if (!bypass) userPayload.titlePolicy.instructions = compactTitleWorkflowInstructions();

  const systemMessage = [
    'You are the authoritative config-driven Phase 7.4 title/description assistant.',
    'Return valid JSON only using the required output contract.',
    bypass
      ? 'Manual override is active: preserve title authority and do not create a replacement title.'
    : 'Assess the existing title against supplied evidence and all applicable rules first; retain it exactly when compliant, otherwise create a safe corrected title through titleSegments only. The runtime assembles the final title; do not output a separate generatedTitle.',
    'System Rules in the payload are mandatory.',
    'Apply evidencePolicy consistently when selecting facts, composing the title, and deciding review status.',
    '80 characters is the hard maximum; 65 characters is a target only, not a minimum.',
    'Part Fitment is allowed as verified title evidence.'
  ].join(' ');

  return {
    contractVersion: 1,
    runtimeMode: 'authoritative',
    kind: bypass ? 'title-generation-bypass' : 'prompt',
    systemMessage,
    userPayload,
    metadata: {
      configurationVersion: runtimeSnapshot?.metadata?.configurationVersion || null,
      selectedStructureId: selected?.id || null,
      applicableRuleCounts: {
        terminologyRules: terms.length,
        synonyms: synonyms.rules.length,
        categoryRules: cats.length,
        restrictedTerms: Object.values(restricted.groups).reduce((sum, group) => sum + group.length, 0),
        flagReasons: flags.length,
        systemRules: systems.length
      },
      applicableTerminologyRuleIds: terms.map(rule => rule.id),
      applicableSynonymRuleIds: synonyms.rules.map(rule => rule.id),
      prefixRuleId: prefix?.id || null,
      categoryRuleIds: cats.map(rule => rule.id),
      restrictedTermIds: Object.values(restricted.groups).flat().map(rule => rule.id),
      systemRuleIds: systems.map(rule => rule.id)
    },
    bypass: bypass ? {
      reason: 'manual_override',
      titleGenerationBypassed: true,
      manualOverrideStatus: listingResolution?.normalized?.manualOverride?.status?.value || null,
      manualOverrideTitle: listingResolution?.normalized?.manualOverride?.title?.value || null
    } : null
  };
}

module.exports = {
  OUTPUT_KEYS,
  PROMPT_SECTION_ORDER,
  buildTitleOptimizationRuntimePrompt
};

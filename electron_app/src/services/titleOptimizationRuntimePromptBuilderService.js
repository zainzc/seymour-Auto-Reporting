const OUTPUT_KEYS = Object.freeze([
  'generatedDescription',
  'shortDescription',
  'reasoningSummary',
  'finalDisposition',
  'blockingIssues',
  'claimDecisions',
  'titleReviewReason',
  'titleReviewNotes',
  'titleAction',
  'categoryPriorityDetails',
  'sideDecision',
  'explicitQualifierDecisions',
  'vehicleDecision',
  'productDecision',
  'terminologyDecisions',
  'materialRestrictions',
  'restrictedTermDecisions',
  'sourceFactDecisions',
  'titleSegments'
]);

const PROMPT_SECTION_ORDER = Object.freeze([
  'evidencePolicy',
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
const { buildSegmentContract } = require('./titleOptimizationSegmentContractService');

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

function phrasePattern(value) {
  return new RegExp(`(^|[^a-z0-9])${normalizeText(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}(?=$|[^a-z0-9])`, 'i');
}

function extractExplicitTitleQualifiers(currentTitle, restrictedRules = [], evidenceId = null) {
  const title = normalizeText(currentTitle);
  if (!title) return [];
  const qualifiers = [];
  const seen = new Set();
  const add = (type, value) => {
    const clean = normalizeText(value);
    const key = `${type}:${clean.toLowerCase()}`;
    if (!clean || seen.has(key)) return;
    seen.add(key);
    qualifiers.push({
      id: `existing-title-qualifier-${String(qualifiers.length + 1).padStart(3, '0')}`,
      type,
      value: clean,
      source: 'existingTitle',
      evidenceId: evidenceId || null
    });
  };

  for (const match of title.matchAll(/\b\d+(?:\.\d+)?L\b/gi)) add('engine-displacement', match[0]);
  for (const match of title.matchAll(/\b(?:Thru|Through|From|After|Before|Up\s+To)\s+\d{1,2}\/\d{1,2}\/(?:\d{2}|\d{4})\b/gi)) {
    add('build-date-cutoff', match[0]);
  }
  for (const rule of restrictedRules || []) {
    const term = normalizeText(rule?.term);
    if (term && phrasePattern(term).test(title)) add('configured-restricted-term', term);
  }
  return qualifiers;
}

function requiredDecisionCoverage(listingResolution = {}, titleFitmentCandidates = {}, restrictedRules = [], evidenceSources = []) {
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
  const currentTitleEvidence = (evidenceSources || []).find(item =>
    normalizeText(item?.evidence).toLowerCase() === normalizeText(currentTitle).toLowerCase());
  const partFitment = normalizeText(titleEvidence(listingResolution)?.partFitment?.value);
  const part = sourceEvidence(listingResolution, 'part');
  return {
    instruction: 'Assess every listed item in the same response. Do not silently skip explicit side, an explicit existing-title qualifier, a selected-row qualifier, or stronger product-identity evidence.',
    checklistIsExhaustive: false,
    scopeInstruction: 'This extracted checklist is not a complete inventory of facts. Read the complete supplied title and selected fitment rows: identify every material configuration, exclusion, code and placement even when it is not extracted here. Classify meaning from evidence, not from membership in this checklist.',
    explicitExistingTitleQualifiers: extractExplicitTitleQualifiers(
      currentTitle,
      restrictedRules,
      normalizeText(currentTitleEvidence?.id) || null
    ),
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

function buildSourceFactInventory(coverage = {}, fitmentDraftingEvidence = []) {
  const facts = [];
  const seen = new Set();
  const add = (kind, value, evidenceIds = [], applicationIds = [], yearScopes = []) => {
    const factText = normalizeText(value);
    const evidence = [...new Set(evidenceIds.map(normalizeText).filter(Boolean))];
    if (!factText || !evidence.length) return;
    const fingerprint = `${kind}:${factText.toLowerCase()}:${evidence.join('|')}`;
    if (seen.has(fingerprint)) return;
    seen.add(fingerprint);
    facts.push({ id: `source-fact-${String(facts.length + 1).padStart(3, '0')}`, kind, text: factText,
      evidenceIds: evidence,
      applicationIds: [...new Set(applicationIds.map(normalizeText).filter(Boolean))],
      yearScopes: [...new Set(yearScopes.map(normalizeText).filter(Boolean))] });
  };
  for (const qualifier of coverage.explicitExistingTitleQualifiers || []) {
    add('SOURCE_TITLE_QUALIFIER', qualifier.value, [qualifier.evidenceId]);
  }
  for (const side of coverage.explicitSideEvidence || []) add('SIDE', side.value, [side.id]);
  for (const row of fitmentDraftingEvidence || []) {
    for (const exclusion of row.exclusions || []) {
      add('FITMENT_EXCLUSION', exclusion, [row.rowId], [row.applicationId]);
    }
    for (const cutoff of row.cutoffs || []) add('FITMENT_CUTOFF', cutoff, [row.rowId], [row.applicationId]);
  }
  return facts;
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
    conditionConfig: rule.conditionConfig || null,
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

function productionCandidateWorkflowV2() {
  return [
    'Use only supplied evidence and applicable enabled UI configuration. Never invent a title fact, evidence ID, application, year, code, side, option, condition, or claim.',
    'Select one advertised application before drafting. Preserve canonicalListingContext.vehicle.preferredYearScope exactly when it is non-null. When requiresApplicationResolution is true and advertisedYearScopes contains disconnected advertised year groups, preserve every supported group together in selectedApplication.yearRange using comma-separated four-digit scopes; never silently narrow them to one donor or structured year. Otherwise choose only a supplied allowedYearScope supported by cited application evidence.',
    'The existing title is approved lower-priority evidence and the optimization starting point. Preserve its useful supported identity and qualifiers unless stronger supplied evidence or an applicable configured rule corrects them. Do not rewrite merely for cosmetic variation.',
    'Apply every applicable supplied UI rule: selected Title Structure, System Rules, Prefix Rule, Category Rules, Terminology Rules, Synonyms, Restricted Terms, source priorities, and flag reasons. Do not apply disabled or unmatched rules. A rule controls behavior but is not listing evidence.',
    'Part Fitment is title evidence. Text after Fits is advertised fitment; preserve the existing advertised vehicle and year scope when continuously supported. Never bridge gaps, expand coverage, or narrow to a donor year.',
    'Resolve make and model together from the same selected advertised application. A structured brandMake is a source candidate, not permission to combine its make with a model from another application. Normalize compressed models only when supplied title or fitment evidence supports the clear model, and preserve all corroborated model names.',
    'A broad category must not replace a specific supported product identity. Item Specifics values are evidence candidates, not automatic title content.',
    'Resolve one concise product identity. Never stack an acronym with its expansion or duplicate synonyms: choose ECU or Engine Control Module, BCM or Body Control Module, ECM or Engine Control Module, and AC Control or Climate Control—not both forms.',
    'A fact is required only when omission could misidentify the product or materially change compatibility, side, placement, selectable configuration, or supported advertised year scope. Verification alone does not make a fact required. For each requiredFact, detail explains the fact, titleText is the concise exact buyer-facing wording present in both titles, and protectedTokens contains only the exact numbers, codes, polarity words, cutoffs, sides, or actual threshold values that materially must appear somewhere in each complete title. Do not put evidence-row IDs, explanatory prose, redundant year tokens, or safely implicit wording in protectedTokens. Never replace an exact restriction with a vague placeholder such as VIN Limits. For a side-specific product, express one canonical side exactly once and it must remain in both titles; never duplicate equivalent wording such as Driver Left LH.',
    'Split combined feature bundles into the smallest meaningful facts and classify each independently. Do not mark an entire feature bundle required. Navigation, RA4, 8.4 Touchscreen, Uconnect, and Bluetooth are verified eligible facts, not automatically mandatory. Optional omitted facts must not cause Needs Review.',
    'Treat separate fitment clauses as alternative applications unless supplied evidence explicitly combines or selects them. Do not accumulate every compatible-row qualifier into one title. A variant-only fact outside the selected advertised application is not required.',
    'Inspect every original clause in titleFitmentCandidates.sourceRows. Separate clauses are alternative variants and are not automatically cumulative. Do not claim a qualifier is shared unless every selected application supports it; then include it with concise supported wording. finalDisposition is the single semantic status.',
    'Do not justify an omission with general automotive or product knowledge. Absence of a qualifier from a row is unknown. When available evidence cannot prove omission is safe for buyer selection, include it truthfully when possible; otherwise return Needs Review. If parsed fitment is unavailable, cite approved source evidence.',
    'Preserve explicit polarity, build dates, VIN limits, exclusions, sides, and codes when they materially restrict the selected advertised application. Split independent facts into independent requiredFacts IDs.',
    'For Engine and Transmission structures, engine size, engine code, VIN, transmission code, speed/type, and drivetrain may be non-applicable or safely optional. Do not create review solely because an optional specialized segment is blank. When an expected material engine fact is unresolved use Required engine fitment missing; for transmission use Transmission code cannot be verified.',
    'Create optionalFacts only for verified, relevant, nonconflicting, useful, nonredundant details. A supported useful source-title optional receives priority over lower-value enrichment, but UI rules and stronger contrary evidence still control. Add one optional fact at a time in buyer-value order, recount the complete title after each addition, and stop before 80 characters. Never remove or demote a material side, fitment restriction, configuration, or product identity merely to make room for an optional fact.',
    'Return exactly two independently usable natural eBay titles: BEST and SAFE_FALLBACK. Build both in the selected Title Structure order, omitting only genuinely non-applicable or optional segments. Each title itself must express the selected application and every required fact through the exact requiredFact.titleText, then end with the verified SKU exactly once. The selected application must be one atomic year, make, and model tuple: its year scope must be continuously covered by the exact application row IDs in selectedApplication.id; never combine a year range from one vehicle with make/model rows from another vehicle. Semantic completeness is established by the finished title and finalDisposition, not by a duplicate candidate-specific fact-ID checklist. Do not return fragments or rely on audit IDs to claim wording that is absent.',
    'Before returning COMPLETED, perform a final consistency check against the actual candidate text: selected Title Structure order is respected; every requiredFact.titleText and every requiredFact.protectedTokens value appears in both titles; exact material restrictions remain exact; selectedApplication.productIdentity appears exactly once and no alternative acronym or expanded identity is added; side appears once in one canonical form; placement is not repeated; configured formatting such as AC versus A/C is followed; and no advertised make/model/year tuple was substituted. Repair the candidates in this same response when any check fails.',
    'BEST is the authoritative optimized title. Runtime must use SAFE_FALLBACK only when BEST fails an objective runtime check such as the 80-character limit, SKU placement, supplied evidence IDs, or a configured restricted-term rule; runtime must not replace a valid BEST merely because fallback is shorter.',
    'BEST may include the highest-value optional facts that fit. SAFE_FALLBACK must preserve the same required product identity and material compatibility, including every material side, fitment, placement, and configuration fact, while removing only the lowest-value nonessential optional facts, one optional fact at a time. Both must be at most 80 JavaScript-style characters including spaces and SKU.',
    'Return NEEDS_REVIEW only for a genuine unresolved conflict in the selected advertised application, unavailable verified SKU, an unsatisfied applicable hard rule, or when no truthful SAFE_FALLBACK can fit within 80 characters. Optional omission, alternative compatible applications, and internal audit formatting are not review reasons.',
    'For RETAIN_EXISTING, both titles must equal the existing title byte-for-byte and the title must already satisfy applicable rules, required facts, SKU, and length. Otherwise use REWRITE.',
    'Keep titleReviewReason and titleReviewNotes concise. For review, state the one genuine unresolved issue and what requires confirmation. For completion, state the meaningful improvement or compliant retention without internal implementation details.',
    'Use listing notes only when a note materially changes fitment, configuration, function, or what is included. Do not automatically include every note.',
    'Always return supported generatedDescription and shortDescription. Easy installation, included components, warranty, condition, testing, completeness, rebuilding, and remanufacture require explicit supplied evidence.'
  ];
}

function productionSingleTitleWorkflowV3() {
  return [
    'Use runtimeBudgetContext.maximumTitleBodyCharacters as the exact titleBody limit after runtime reserves one separator and the immutable SKU. Return titleBodyCharacterCount as the JavaScript-style character count of titleBody only: count every visible character and space in titleBody exactly once, exclude JSON quotes/escaping and exclude the SKU. Before returning, recount the final titleBody after every optional removal. Runtime independently recounts the finished title and its actual character count is authoritative. Do not return NEEDS_REVIEW solely from titleBodyCharacterCount when the body is within maximumTitleBodyCharacters; use a length blocker only after the shortest truthful body still exceeds that supplied limit.',
    'Use fitmentDraftingEvidence before composing. Match application IDs to the advertised scope, compare exclusions across selected rows and keep cutoffs attached to their original year and variant. Reserve the full SKU first. Use concise equivalents such as w/o Auto Temp Ctrl, and drop duplicate identity wording and optional identifiers before sacrificing a material distinction. Original clauses control the meaning of extracted phrases.',
    'Before finalizing, read the proposed title as a buyer for EACH advertised year group. Contrast the original selected fitment clauses, including shared exclusions and narrower later variants. Removing a global qualifier can still advertise an excluded configuration. Keep necessary distinctions with their affected years using concise supported wording; preserve polarity and thresholds. Prefer these distinctions over synonyms, placement repetition and optional identifiers. Consider the existing title only if it passes the same comparison. If no supported wording fits, identify the actual unresolved compatibility boundary. State detailed year/variant restrictions in the description as well.',
    'Check every NO_SPACE omission against the finished title including the inventory ID. If a verified distinguishing detail fits the advertised application and budget, restore it before responding. For a partial-scope restriction give the supported year or variant and its actual threshold, or omit it only when the remaining claim is accurate. When the donor model differs, verify the advertised make/model together before borrowing a donor make. Apply the same decision to the title and descriptions.',
    'Draft by editing the advertised title in place. Inventory its identifying details before shortening. For each change, compare the actual before/after titles: can a buyer still distinguish the same part, function, model variant and configuration? Restore supported distinctions in configured order when they fit. Reserve the complete inventory ID. Test NO_SPACE by inserting the actual concise wording before the SKU and counting that string. Use one required fact per make/model pair. For disconnected advertised years, cover each supported group. For a year-specific restriction, qualify it with the affected year or variant, or safely omit it rather than presenting it across the entire advertised range. Keep installation location separate from part handedness. If makes and models are sourced separately and their pairing cannot be supported, report the identity conflict before optional omissions.',
    'Use only supplied evidence and applicable enabled UI configuration. Never invent a title fact, evidence ID, application, year, code, side, option, condition, or claim.',
    'Select one advertised application scope before drafting. selectedApplicationScope.applicationIds must be the smallest supporting set of application rows needed to prove the advertised year, make, model, and product scope. Do not cite a narrower trim, body, model variant, or alternate compatible row when another selected row already supports the complete advertised scope; include multiple rows only when they are jointly necessary to cover that scope. Do not cite unrelated compatible makes or models. Multiple supplied application rows are allowed when together they support the advertised vehicle and year scope, including disconnected advertised year groups when the existing title truthfully advertises them. selectedApplicationScope.titleText must be the exact contiguous identity substring inside titleBody and contain only the concise advertised year, make, model, and product identity representation; do not include SKU, MPN, side, fitment restrictions, or optional detail facts in scope titleText. Treat canonicalListingContext.vehicle.advertisedMakeHint and advertisedModelHint as binding source identity when supplied; a different compatible application is not an optimization. Preserve canonicalListingContext.vehicle.preferredYearScope exactly when supported. Do not widen merely because other compatible years or applications exist. Never narrow to one donor row or structured year, bridge unsupported years, or combine different vehicles. Correct the advertised scope only when stronger supplied evidence proves it unsupported; additional compatibility is not a correction.',
    'The existing title is approved lower-priority evidence and the optimization starting point. Preserve its useful supported identity and qualifiers unless stronger supplied evidence or an applicable configured rule corrects them. Do not rewrite merely for cosmetic variation.',
    'Apply every applicable supplied UI rule: selected Title Structure, System Rules, Prefix Rule, Category Rules, Terminology Rules, Synonyms, Restricted Terms, source priorities, and flag reasons. Do not apply disabled or unmatched rules. A rule controls behavior but is not listing evidence.',
    'Part Fitment is title evidence. Text after Fits is advertised fitment; preserve the existing advertised vehicle and year scope when supported. Never bridge unsupported gaps or expand to unrelated applications merely because broader compatibility is available. Inspect every original clause in titleFitmentCandidates.sourceRows. Separate clauses are alternative variants and are not automatically cumulative. An alternative application must not contribute claims to the selected advertised scope.',
    'Resolve make and model together from the same selected advertised application scope. Distinguish canonical source identity from concise buyer-facing display wording. Preserve the resolved authoritative make or a configured equivalent; selected application evidence may also establish supported display wording, but never invent a shorter make alias. Inventory taxonomy suffixes are not automatically required buyer-facing title words when the same selected application establishes the displayed make. When there is no atomic application row and make and model come from separate sources, verify that the make/model pair is coherent from supplied evidence; do not silently combine a conflicting structured brand with an advertised model. A structured brandMake is a source candidate, not permission to substitute or narrow the advertised vehicle. Normalize compressed models only when supplied title or fitment evidence supports the clear model and preserve all corroborated model names. A broad category must not replace a specific supported product identity. Item Specifics values are evidence candidates, not automatic title content. A configured evidence-controlled descriptor is not the primary product identity when a supported specific product noun is available.',
    'Resolve one concise product identity. Never stack an acronym with its expansion or duplicate synonyms: choose ECU or Engine Control Module, BCM or Body Control Module, ECM or Engine Control Module, and AC Control or Climate Control, not both forms.',
    'A fact is required only when omission could misidentify the product or materially change compatibility, side, placement, selectable configuration, or supported advertised year scope. Verification alone does not make a fact required. Split a combined feature bundle into the smallest meaningful facts, classify each independently, and do not mark an entire feature bundle required. Navigation, RA4, 8.4 Touchscreen, Uconnect, and Bluetooth are verified eligible facts, not automatically mandatory. Optional omitted facts must not cause Needs Review.',
    'For every required fact, fact describes the semantic requirement and titleText must be copied exactly from titleBody as its one concise buyer-facing representation. titleText is the only required-fact title representation. Cite supplied evidence IDs. Never put a verbose source phrase in titleText when titleBody uses a shorter supported representation. Do not create explanatory duplicate text or protected token lists. Split independent facts into independent requiredFacts IDs.',
    'For a side-specific product, express one canonical side exactly once and it must remain in the final title. Use Driver Left, Passenger Right, LH, or RH as one representation; never stack equivalent aliases such as Driver Left LH or Passenger Right RH. Preserve exact material polarity, build dates, VIN limits, exclusions, sides, and codes when they materially control the selected advertised compatibility. A qualifier shared by every selected application that changes buyer selection or compatible configuration is TITLE_REQUIRED; do not demote it merely to gain space. A shared exclusion is not automatically title-required merely because every selected row mentions it: classify it from its buyer-selection effect. Map each decision into the response contract: TITLE_REQUIRED to requiredFacts; SAFE_IN_FITMENT to optionalFacts with included=false and omissionReason=SAFE_IN_FITMENT only when omission leaves the title claim truthful; NOT_APPLICABLE to optionalFacts with included=false and omissionReason=NOT_APPLICABLE; UNRESOLVED to blockingIssues only for a genuine evidence conflict. For TITLE_REQUIRED include concise supported wording before optional identifiers. Keep SAFE_IN_FITMENT details in compatibility and description. Do not claim a qualifier is shared unless every selected application supports it. A partial-year or variant restriction must stay attached to its affected years or variant and must never be presented across the entire range; safely omit it only when the remaining broad claim stays truthful. Never replace an exact restriction with a vague placeholder.',
    'Character budget sequence: apply SR-03, SR-07, SR-08, SR-14, and SR-15 with the applicable UI configuration as one policy. First reserve the supported source-title year/make/model scope, one specific product identity and function, every buyer-critical fitment fact, and the verified SKU. Then maximize buyer-useful information without exceeding 80 characters: rank verified, relevant, nonconflicting and nonredundant details, add one optional fact at a time, and recount the complete title after each addition. Give a verified useful source-title optional priority over equal-class enrichment from other sources; this priority does not make the detail required, and it does not preserve unsupported, contradicted, redundant, restricted, filler, or source-title-only MPN claims. buyerValueRank 1 means highest buyer value; use unique positive ranks, and runtime removes larger rank numbers first within the same SR-08 removal class after applying that source-title tie-breaker. Source-title engine size, engine code, transmission type, CVT, turbo, drivetrain, body style, production restriction, side, exclusion and model variant are high-value identity or compatibility details when supported for the selected scope; CVT, engine configuration, vehicle variant, and production restriction always outrank generic enrichment when material. Do not return an intentionally sparse title while one of these concise details fits. Do not include an optional fact merely because space remains; include it when it improves buyer identification or compatibility. Preserve a verified MPN (Manufacturer Part Number) with remaining space when valuable and space permits after compatibility details, but it must not displace compatibility. Generic condition, Tested, OEM, cosmetic wording, broad SEO terms and promotional text remain low value unless an applicable UI rule says otherwise. Use configured Terminology and Synonyms for concise meaning-preserving wording. When over limit, apply SR-08 exactly: use the enabled UI removal order for synonym, duplicate, filler, MPN and descriptor classes, recounting after each removal; never drop required compatibility. For every optionalFact return concise titleText, materiality, and omissionReason. included=true requires INCLUDED. For an omission use only NO_SPACE, REDUNDANT, UNSUPPORTED, CONTRADICTED, NOT_APPLICABLE, SAFE_IN_FITMENT, or LOWER_BUYER_VALUE. LOWER_BUYER_VALUE requires a specific supported reason and is invalid for a buyer-useful source-title identity detail that fits unless a higher-ranked included detail consumes that budget. NO_SPACE is invalid when the actual concise wording fits before the final SKU. Before claiming NO_SPACE, calculate the actual final title length with the configured Title Structure and final SKU. If a draft exceeds 80, remove one optional at a time in configured order and stop immediately when it fits, then shorten required titleText only with a supplied or configured meaning-preserving equivalent. Never drop a required semantic fact. Never invent or generalize vehicle compatibility.',
    'Reserve the complete verified SKU and its separator before any optional content. Draft optional content before that reserved suffix, and never truncate, abbreviate, partially emit, or replace the SKU to satisfy the 80-character limit.',
    'For Engine and Transmission structures, engine size, engine code, VIN, transmission code, speed/type, and drivetrain may be non-applicable or safely optional. Do not create review solely because an optional specialized segment is blank. When an expected material engine fact is unresolved use Required engine fitment missing; for transmission use Transmission code cannot be verified. If parsed fitment is unavailable or malformed, cite approved source evidence rather than guessing.',
    'Evaluate Category Rule details independently and use only verified details. Unsupported category details are optional and their omission alone is not Needs Review.',
    'For AI Evidence Check terms, no separate human approval is required. restrictedTermDecisions report title use only. For each configured term matched anywhere in titleBody, return one restrictedTermDecision keyed by that exact configured term, even when it appears inside a longer phrase such as Complete Assembly. Set used=true only with evidenceVerified=true and supplied evidence IDs. A description may use an evidence-controlled term only when the same supplied evidence directly supports that description claim. Never Introduce terms must not appear in the title or descriptions.',
    'Return titleBody without the SKU. Follow the selected Title Structure order, include the selected scope and every requiredFact.titleText, and use only included optional facts. Remove semantic duplicates before applying the character budget: retain the most specific useful representation and do not stack an acronym with its expansion or a broad value with its more specific value. For every optionalFact return removalClass as SYNONYM, DUPLICATE, FILLER, MPN, DESCRIPTOR, or OTHER. Runtime appends the complete verified SKU exactly once and owns the final suffix.',
    'Before returning COMPLETED, inspect titleBody itself: every requiredFact.titleText is copied exactly from titleBody and each requiredFact.fact remains represented; the selected scope is represented truthfully; product identity appears once; side and placement are not duplicated; use AC and never A/C when SR-09 applies; and every matched configured restricted term has its exact decision. Calculate titleBody plus one separator plus the complete SKU. If that exceeds 80 characters, remove one complete optional fact at a time in SR-08 removalClass order, recount after each removal, and stop immediately when it fits. Never truncate any word, MPN, or SKU.',
    'finalDisposition is the single semantic status and decision. Do not justify an omission with general automotive or product knowledge. Absence of a qualifier from a row is unknown. Omission reasons must stay within supplied fitment evidence: when available evidence cannot establish that omission is safe for buyer selection, include it truthfully when possible; otherwise return Needs Review. Return NEEDS_REVIEW only for a genuine unresolved evidence conflict, unsupported advertised application, unavailable verified SKU, unsatisfied applicable hard rule, or when no truthful required title can fit within 80 characters. When the verified SKU is unavailable, use blocker code VERIFIED_SKU_UNAVAILABLE. Optional omission, alternate compatible applications, and audit formatting are not review reasons.',
    'For RETAIN_EXISTING, titleBody plus the runtime SKU suffix must equal the existing title byte-for-byte and already satisfy all applicable rules, required facts, SKU, and length. Otherwise use REWRITE.',
    'Keep titleReviewReason and titleReviewNotes concise. For review, state one genuine unresolved issue and what needs confirmation. For completion, state the meaningful improvement or compliant retention without internal implementation details.',
    'Use listing notes only when a note materially changes fitment, configuration, function, or what is included. Do not automatically include every note.',
    'Always return supported generatedDescription and shortDescription. Easy installation, included components, warranty, condition, testing, completeness, rebuilding, and remanufacture require explicit supplied evidence. When Part Fitment is unavailable and the range comes from currentTitleYearFallback, preserve that uncontradicted advertised scope but describe it as the listing advertised application and not independently verified fitment.'
  ];
}

function compactTitleWorkflowInstructions() {
  return [
    'AI has selection priority for the Year / Year Range segment using the supported advertised application. A single structured year is evidence, not a mandatory final title year. Preserve supported advertised coverage; a donor year alone cannot select or narrow compatibility. Follow the selectedTitleStructure segments strictly using their configured order without inventing values.',
    'Do not keep raw fitment wording when configured fields separately represent it. Request review for genuine unresolved material uncertainty or when no truthful title preserving material details can fit within 80 characters; optional enrichment is never a reason to lose material facts.',
    'Ordinary compatibility rows for other applications are not a genuine contradiction and do not by themselves require review of the selected advertised application.',
    'Step 1: Audit the existing title before drafting. Compare it with trusted evidence, source priority, every applicable UI rule, selectedTitleStructure, the 80-character maximum, and SKU exactly once at the end. RETAIN_EXISTING only when the existing title itself contains every required configured segment, every material qualifier for its advertised scope, the verified SKU, no unsupported claim, and no clearly useful supported improvement. Otherwise use REWRITE with the complete supported titleSegments in this same response. Retain a compliant title byte-for-byte; do not rewrite for cosmetic variation or merely to show that AI worked. In RETAIN_EXISTING, titleSegments must accurately map the retained buyer-facing wording. Retaining still requires generatedDescription and shortDescription.',
    'Step 2: Resolve facts from supplied evidence and configured source priority. Part Fitment is title evidence. The existing title is approved lower-priority evidence, not an automatic override. An ordinary existing-title detail may be verified from its own supplied title evidence when relevant, coherent, and no stronger source contradicts it; lack of repetition in another source is not a contradiction. When higher-priority evidence contradicts it, the higher-priority value wins. Preserve a useful non-conflicting existing-title detail before optional enrichment. The existing title alone cannot authorize a Manufacturer Part Number or evidence-controlled restricted claim. Use configured equivalents only. Resolve make and model together from the same selected advertised application. A structured brandMake is a source candidate, not permission to combine its make with a different fitment model. Preserve supported wording unless an exact configured replacement applies. Manufacturer Part Number requires an approved structured MPN source; current/raw title, SKU, IPN, and Hollander cannot authorize it. Item Specifics values are evidence candidates, not automatic title content. Generic Item Specifics Features are optional evidence. Preserve listingNoteEvidence only when it materially changes fitment, configuration, function, or what is included. Do not automatically include every note.',
    'Step 3: Select the advertised vehicle and year scope before optimizing wording. Text after Fits is advertised fitment; text before Fits is donor context. Treat canonicalListingContext.vehicle.allowedYearScopes as the supplied choices and use preferredYearScope whenever it is non-null. Do not construct a different range. Preserve the existing advertised vehicle and year scope when supplied fitment supports it; do not expand to every compatible year or application merely because it is available. vehicleDecision must cite every supplied application row represented by that advertised scope. Inspect every original clause in titleFitmentCandidates.sourceRows: qualifiers inside one clause belong together, while separate clauses are alternative variants and are not automatically cumulative. Preserve a supported advertised range with continuous cited coverage; do not drop verified advertised years. Never bridge gaps, combine different makes/models, expand coverage, or let a donor/structured single year silently narrow it. For REWRITE use four-digit year formatting such as 2007 or 2007-2009; short forms such as 07-09 are allowed only inside a byte-for-byte RETAIN_EXISTING title. Use currentTitleYearFallback only when Part Fitment is unavailable.',
    'Step 4: Resolve vehicle and qualifier scope. Preserve the supported advertised scope first; do not widen it to every compatible application. Compatible applications outside that scope are NOT_APPLICABLE and must not create review work. Use requiredDecisionCoverage as an audit checklist, not as an independent reason for Needs Review. Return fitmentRowAssessments for every cited row: rows with appliesToAdvertisedTitle=true form the authoritative selected-application set used for shared-fact coverage. Set appliesToAdvertisedTitle=true for only one otherwise compatible variant only when stronger supplied item-specific evidence uniquely selects that variant; ordinary compatibility-row citation alone is not stronger selection evidence. Missing duplicate audit metadata alone is not a buyer-facing blocker. For the selected year or year range, include a fitment fact only when it is shared by every application covered by that advertised scope. For a selected single year, compare only applications that cover that year. Split shared facts and variant-specific facts into separate atomic contentUnits: for example, 2.4L may be shared while ED8 PZEV and ED6 Federal are mutually exclusive variants. Variant-specific facts are NOT_APPLICABLE to the shared title unless stronger supplied item-specific evidence uniquely selects that variant. Scope build-date cutoffs, VIN splits, engines, transmissions, body styles, trims, cab/door variants, included/excluded components, and configuration to their exact rows, years, and variants. Return a materialRestrictions decision for every distinct qualifier in the selected advertised scope; merely listing it in fitmentRowAssessments is not a decision. Never concatenate mutually exclusive or variant-specific application phrases into one title. claimDecisions and titleSegments must agree; claim metadata cannot promote a contentUnit whose required value is false. Do not justify an omission with general automotive or product knowledge. Absence of a qualifier from a row is unknown, not proof that it applies or does not apply, and do not claim a qualifier is shared unless every selected application supports it. Include a shared material qualifier with concise supported wording whenever that produces a truthful title within 80 characters. If available evidence cannot resolve whether omission would materially change compatibility or buyer part selection, include it truthfully when possible; otherwise return Needs Review. Use BLOCKING only when supplied evidence leaves a genuine unresolved conflict, malformed, impossible, or internally inconsistent material fitment, or no truthful supported title can be produced. Use SAFE_TO_OMIT for nonmaterial details and NOT_APPLICABLE for excluded applications and variant-only facts. Never request review merely because a title is being upgraded, rewritten, retained, or because an audit field is incomplete.',
    'Return explicitQualifierDecisions for every explicitExistingTitleQualifiers id as INCLUDED, SAFE_TO_OMIT, BLOCKING, or NOT_APPLICABLE, citing supplied evidence and its title unit when included. An ordinary material existing-title qualifier may be INCLUDED from its own supplied title evidence when no higher-priority source contradicts it; no repeated source is required. A genuine unresolved contradiction or uncertain material omission is BLOCKING. SAFE_TO_OMIT requires evidence of nonmateriality. Carry-forward never authorizes MPN or evidence-controlled claims. Remove unsupported optional testing, warranty, rebuilt, remanufactured, completeness, or condition claims without blocking when removal does not change buyer selection. Assess every explicit qualifier, including production/build dates, and never silently drop one.',
    'Step 5: Resolve side and placement independently. Side means Left/Right, Driver/Passenger, LH/RH; placement means Front/Rear/Upper/Lower. When requiredDecisionCoverage.explicitSideEvidence is nonempty, sideDecision must cite every assessed explicitSideEvidence id and use INCLUDED, SAFE_TO_OMIT, or BLOCKING with an explanation; it may not be NOT_APPLICABLE. A verified side that changes buyer selection is INCLUDED in a non-removable title segment, or BLOCKING if it cannot fit safely. SAFE_TO_OMIT is allowed only when the supplied evidence establishes that omission cannot mislead selection. Never infer side from IPN, part number, or common usage. Higher-priority explicit evidence wins; unresolved opposite sides require Needs Review.',
    'Step 6: Apply configured identity rules. deterministicTitlePart from a Prefix Rule is authoritative. A broad category is classification context and must not replace a specific supported product identity from the existing title or direct listing evidence; preserve the specific identity unless stronger direct evidence or an authoritative configured Prefix Rule contradicts it. Evaluate every Category Rule priority detail separately against supplied evidence or an applicable configured equivalent; return exactly one categoryPriorityDetails decision per configured detail, cite the exact evidence ID and excerpt when verified, and use only verified details. Unsupported category details are optional and their omission alone is not Needs Review. Synonym enrichment is optional and must never override product identity, fitment, or safety.',
    'Step 7: Apply Restricted Terms exactly as configured to both titles and descriptions. Never introduce never-introduce or remove-noise terms in calculatedTitle, generatedDescription, or shortDescription. Preserve must-preserve terms semantically unless stronger evidence makes the existing claim unsafe. Return restrictedTermDecisions only for configured terms actually used in the title assembled from titleSegments. For AI Evidence Check terms, no separate human approval is required: use a term only when supplied listing evidence supports it, then return one decision with evidenceVerified=true, the exact supplied evidence ID, and supporting excerpt. If an unsupported optional AI Evidence Check claim already appears in the existing title, remove it safely without BLOCKING unless its removal changes buyer selection. An existing title containing an unsupported restricted claim requires titleAction REWRITE with clean final titleSegments; never RETAIN_EXISTING while calculatedTitle or the retained title still contains that unsupported claim. A configured rule or unsupported existing-title claim is not evidence.',
    'Step 8: Build the minimal sufficient title through canonical titleSegments using selectedTitleStructure. Return every required segment with selection, evidenceVerified, evidenceIds, removable, and retentionPriority. A value being verified alone is not a reason to include it. Classify optional content by buyer impact: include and protect material compatibility or identity details; consider useful nonmaterial details only after the complete required and material title fits; omit redundant, cosmetic, generic, unsupported, or lower-value enrichment. evidenceIds contains every exact supplied evidence ID supporting the value; use an empty array only for configured literals, verified SKU, or omitted segments. REQUIRED segments and segments carrying material identity or fitment use removable=false. OPTIONAL_SELECTED may use removable=true only when omission is nonmaterial and safe. OPTIONAL_OMITTED has an empty value. Search across all title segments before adding a qualifier and never duplicate or represent the same fact twice in different segments. Runtime assembles segments in configured order and appends the verified SKU once.',
    'For confirmed Engine and Transmission structures, assess specialized evidence explicitly. Engine size, engine code, and VIN plus transmission code, speed/type, and drivetrain may be non-applicable or safely optional when the supplied listing does not establish that the value is expected for buyer selection; do not create review solely because an optional specialized segment is blank. When supplied evidence establishes that an Engine size/code/VIN is expected and material but it cannot be verified, use BLOCKING with Required engine fitment missing. When a Transmission code is expected and material but cannot be verified, use BLOCKING with Transmission code cannot be verified. Include a verified expected value when truthful and within the title budget. Do not infer an expected value from category or prefix alone.',
    'Step 9: Optimize incrementally within the single supplied titleBudget. Reserve SKU first. Allocate space to supported vehicle identity, product identity, and material qualifiers before optional content. Assemble required identity and material qualifiers, remove duplicate wording, optional enrichment, and optional MPN where necessary, and recount; always remove optional MPN before material qualifiers. An MPN is useful optional identification and must never displace an applicable fitment qualifier. Rank remaining useful optional candidates by buyer value and add each optional candidate one at a time, recounting the complete title after every addition. Stop adding optional content when the next candidate would exceed 80 characters; mark that candidate OPTIONAL_OMITTED rather than selecting several details and repairing the result afterward. Optional MPN, repeated side synonyms, category enrichment, cosmetic attributes, generic filler, and wider optional coverage never displace supported vehicle identity, product identity, or material qualifiers. Use concise truthful wording supported by the same evidence. Assemble the exact segment values plus SKU into calculatedTitle and return its literal JavaScript-style character count in calculatedCharacterCount. Revise before returning when the count exceeds 80; runtime character counting is authoritative. Runtime may remove only OPTIONAL_SELECTED segments explicitly marked removable=true, one at a time with a recount after each removal. If non-removable content cannot fit within 80 characters after removing all lower-priority content, add one precise blockingIssue and use finalDisposition NEEDS_REVIEW.',
    'Step 10: Return one unambiguous disposition for each applicable qualifier, and use NOT_APPLICABLE for each assessed qualifier outside the advertised title. INCLUDED identifies the concise title wording carrying a material qualifier. SAFE_TO_OMIT means omission does not change buyer selection. BLOCKING is reserved for a genuine unresolved advertised-scope conflict, not missing audit metadata, a supported rewrite, an upgrade, or a compliant retained title. A description-only disclosure is not inclusion. Return evidenceIds and exact scope when available. Repair inconsistent audit fields before returning. COMPLETED requires zero genuine blockingIssues and zero genuinely BLOCKING qualifiers.',
    'Step 11: Return vehicleDecision from the selected supplied application with resolved, make, model, yearRange, evidenceIds, source, evidence, and reason. Choose yearRange exactly from canonicalListingContext.vehicle.allowedYearScopes and prefer preferredYearScope when supplied. Put every selected eligible/source row ID in evidenceIds exactly; evidence IDs are authoritative and runtime retrieves their exact text, so source and evidence are explanatory only. When parsed rows are unavailable, cite approved source evidence. AI_SELECTION_REQUIRED means code found no exact model match, not that a conflict is proven. Normalize compressed models only when current-title or Part Fitment evidence corroborates the clear names, and preserve all corroborated model names. Never switch vehicles because another compatibility row exists.',
    'Step 12: Set one finalDisposition. Return Needs Review only for a genuine unresolved material conflict, unsupported advertised application, unavailable SKU, malformed material fitment, an unsatisfied hard configured rule, or when no truthful title can preserve buyer-critical details within 80 characters. A supported rewrite, broader available compatibility, retained compliant title, optional omission, or incomplete duplicate audit metadata is never by itself a blocker. Solve the title in this response whenever supplied evidence allows it. Otherwise use COMPLETED with an empty blockingIssues array.',
    'Step 13: Final audit title and descriptions together. Audit calculatedTitle, titleSegments, generatedDescription, and shortDescription as one evidence-consistent output. SUPPORTS_EXISTING and UPGRADE product identity decisions should cite supplied evidence. UPGRADE should use REWRITE when the stronger identity is supported and safe. Do not widen a supported advertised scope merely because additional compatible applications exist. RETAIN_EXISTING is invalid only when the retained buyer-facing title violates an applicable rule, conflicts with stronger evidence, or omits a material qualifier for its own advertised scope. Every factual description claim must agree with selected evidence and calculatedTitle. Title and description claims must use the same evidence status: do not assert a detail in generatedDescription or shortDescription when it is unverified in the title decisions, and do not call a supported title detail unverified while asserting it in a description. Do not invent included components, exclusions, warranty, condition, testing, accessories, or installation claims that are not explicitly supported by supplied evidence. Do not claim easy installation without explicit supplied evidence. Included components, accessories, and installation hardware require explicit supplied evidence. A warranty requires explicit supplied evidence establishing its exact duration and scope. Condition words such as Used, New, Rebuilt, and Remanufactured require explicit supplied evidence; category conventions and assumptions are not evidence. A verified useful existing-title detail should be retained in its applicable segment when space permits. Repair contradictions before returning. finalDisposition is the single semantic status; audit metadata reports reasoning but must not invent a second status.',
    'Step 14: Return valid JSON once using the complete output contract and only final titleSegments, never an intermediate title. Never wrap an evidence citation in quotation marks, apostrophes, backticks, or smart quotes; return the exact excerpt directly. Keep ruleSelfAudit honest and consistent with the assembled title. Keep titleReviewNotes user-facing, at most 240 characters and two short sentences: for Completed state the change or compliant retention and one key reason; for Needs Review state the exact unresolved issue and what must be confirmed. Do not repeat routine checks or internal reasoning.'
  ];
}

function outputContract() {
  return {
    responseFormat: 'valid JSON only',
    requiredJsonKeys: [...OUTPUT_KEYS],
    titleSegmentsAreCanonical: true,
    runtimeRendersCanonicalIdentityAndLiterals: true,
    finalTitleAssembledByRuntime: true,
    titleActionValues: ['RETAIN_EXISTING', 'REWRITE'],
    titleSegmentDecisionFields: ['key', 'contentUnits', 'selection', 'evidenceVerified', 'evidenceIds', 'removable', 'retentionPriority'],
    renderingContractVersion: 3,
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
    guidance: '80 characters is the hard maximum. Preserve required compatibility and add only valuable verified optional information that fits.',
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
    canonicalSideValues: { left: 'Driver Left', right: 'Passenger Right' },
    canonicalSideCharacters: { left: 11, right: 15 },
    configuredLiteralValues: (applicableRules?.titleStructure?.selected?.segments || [])
      .filter(segment => segment.kind === 'literal').map(segment => ({ key: segment.key,
        value: normalizeText(segment.label), characters: normalizeText(segment.label).length })),
    authoritativePart: normalizeText(applicableRules?.deterministicTitlePart?.value) || null,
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
    skuSystemRuleId: sr05?.id || null,
    hashSkuExceptionRuleId: sr06?.id || null,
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
      segmentContract: buildSegmentContract(selected?.segments || []),
      listingClassification: applicableRules.listingClassification || null,
      terminologyRules: terms,
      synonymEnrichment: { enabled: synonyms.enabled, optional: true, neverOverrideSafetyOrFitment: true },
      optionalSelection: {
        minimumIndependentSources: 1,
        preferSupportedSourceTitleDetails: true,
        preferVerifiedSourceTitleFacts: true,
        selectMinimalUsefulSet: true,
        requireBuyerValue: true,
        omissionMustPreserveIdentityAndFitment: true,
        appliesToRequiredFacts: false,
        insufficientOptionalEvidenceCreatesReview: false
      },
      factClassification: {
        verificationEstablishesEligibilityNotNecessity: true,
        splitCompositeEvidenceIntoAtomicFacts: true,
        requiredOnlyWhenOmissionChangesIdentityOrCompatibility: true,
        safeOptionalOmissionsAllowed: true,
        supportedBuyerSelectionDetailsCheckedAgainstFinalTitle: true
      },
      titlePlanning: {
        strategy: 'required-first-budgeted-optionals',
        maximumOptionalFacts: null,
        runtimeRewritesOverlengthTitle: false,
        reductionGuidance: 'Apply the configured SR-08 order while drafting. Count the complete title after each removal.',
        requiredPlanningOrder: [
          'reserve-configured-identity-and-complete-sku',
          'select-supported-required-identity-and-material-fitment',
          'render-concisely-within-hard-limit',
          'consider-optional-facts-one-at-a-time',
          'stop-before-next-optional-fact-exceeds-budget'
        ],
        optionalFactRequirements: {
          verified: true,
          applicableToSelectedListing: true,
          buyerValue: true,
          nonredundant: true,
          fitsRemainingBudget: true
        },
        optionalFactPriority: {
          verifiedSourceTitlePresence: 'preferred',
          sourceTitleUsesConfiguredAuthority: true,
          applicableUiRulesRemainAuthoritative: true
        }
      },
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
    requiredDecisionCoverage: requiredDecisionCoverage(
      listingResolution,
      titleFitmentCandidates,
      Object.values(restricted.groups).flat(),
      evidenceSources
    ),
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

  if (!bypass) {
    userPayload.titlePolicy.instructions = compactTitleWorkflowInstructions().map(instruction => instruction
      .replace('Assemble the exact segment values plus SKU into calculatedTitle and return its literal JavaScript-style character count in calculatedCharacterCount.',
        'Assemble the exact segment values plus SKU internally and check its literal JavaScript-style character count. Return titleSegments only; runtime produces the final title and count.')
      .replace(/calculatedTitle/g, 'the assembled title'));
    userPayload.titlePolicy.instructions.push(
      'Budget the actual runtime rendering before choosing optional content. Side renders as Driver Left LH or Passenger Right RH when applicable; Prefix Rule part replacements and configured literal labels render exactly. Reserve the full year/make/model, canonical side, authoritative part, material qualifiers, spaces, and final SKU first. titleSegments define the title. Do not count a shorter side or part phrase that runtime will expand.',
      'Return only canonical contentUnits for title wording; do not output a separate segment value or compactValue. For a complete unit, shortText may supply a shorter evidence-supported equivalent preserving its entire identity, compatibility, exclusions, year scope, and buyer meaning, or empty string when none exists. Never alter a code, date, numeric identifier, or negative condition. Required segments remain non-removable. Resolve the complete title within 80 in this response by choosing concise mandatory wording before optional enrichment.'
    );
    userPayload.titlePolicy.instructions.push(
      'Return claimDecisions as REQUIRED, OPTIONAL, NOT_APPLICABLE, or BLOCKING. Claim text is audit metadata, never title wording; only contentUnits may be rendered. Bind claims by segmentKey/unitIndex without altering text. Alternative applications must not contribute claims; year-scoped facts must remain scoped. An ordinary source-title fact is verified at its configured lower authority when uncontradicted; it cannot override stronger evidence or authorize protected claims. COMPLETED requires no BLOCKING claims and empty blockingIssues.'
    );
    userPayload.titlePolicy.instructions.push(
      'The runtime owns segmentContract.runtimeRenderedKeys: do not return Year, Make, Model, Side, SKU or required literal segments in titleSegments. Provide vehicle identity once in vehicleDecision and supported side once in sideDecision; runtime renders those at the configured positions. Do not return Part either when deterministicTitlePart supplies it. Return only editable product/detail/descriptor/MPN fields. For INCLUDED materialRestrictions and explicitQualifierDecisions, titleUnitRefs must point to the exact existing editable segmentKey and zero-based unitIndex containing the fact. Do not return titleRepresentation or titleSegmentKeys prose; runtime derives them from the referenced units. Omitted or blocking facts have empty references. Do not duplicate vehicle or side assessments in materialRestrictions; those already have their own canonical decisions. A reference must genuinely express the described fact: Power is not Power Folding, and a displacement unit does not represent a different engine configuration. Before returning, check each reference and ensure every material fact has an accurate unit in the designated field.',
      'Follow segmentContract exactly. Year, Make and Model contain only vehicle identity; Part is one canonical product name; Side only canonical side; literals exactly their labels. Put configuration qualifiers only in their configured detail field or materialDetailDestination. Keep contentUnits atomic: no evidence prose, stacked qualifiers, or repeated make/model. Use one verified primary MPN without labels unless configured. Mentally render the configured order: every fact once, required facts present, useful optionals only, and at most 80 characters. materialRestrictions and explicitQualifierDecisions audit these same units and never add title wording.',
      'Return productDecision as the canonical selected product wording: resolved, part, evidenceIds, reason. For General structures, part must contain the complete specific product name and any essential identity wording, and must agree with the Part segment. Vehicle model text cannot substitute for a product name. If the existing title says Air Cleaner, a title consisting only of Engine ID and displacement is not an air cleaner title. A broad category cannot change a specific component into an assembly. Prefix Rule wording and configured literals remain authoritative. Compact alternatives must preserve all INCLUDED material titleRepresentation phrases; when a mixed optional segment is removable, runtime retains its material phrases. Never mark a material phrase included if it is absent from both the full and compact segment wording. If stronger evidence resolves an inaccurate old term, correct it and complete rather than treating a resolved conflict as a blocker. Preserve exact year scope on cutoffs and exclusions.'
    );
    userPayload.titlePolicy.instructions.push(
      'Use one concise titleRepresentation for each material fact and reuse that exact representation across explicitQualifierDecisions, materialRestrictions, and titleSegments. Do not append a second wording of the same build-date, side, engine, or option qualifier. Where compactValue is supplied, keep each material titleRepresentation intact within both alternatives; shorten surrounding redundant wording. A citation must reflect the supplied row text: never claim a cited row names a different model or year. If a source category is broader than the specific product in the existing title, preserve the specific product unless stronger direct evidence contradicts it.'
    );
    userPayload.titlePolicy.instructions.push(
      'For each nonempty field segment return contentUnits in rendering order, each with text, shortText, removalClass, required, retentionPriority, presentInSourceTitle, and evidenceIds. Their text joined by single spaces must equal value exactly. Each unit must be a complete independently removable phrase, never individual words, partial parentheses, a partial code, date, or negation. Mark product identity, material fitment, material source-title qualifiers that must be preserved, required codes/dates, negative options, and configured must-preserve content required=true. Verification or source-title presence alone never makes a unit required. Nonmaterial enrichment is required=false. removalClass is material, synonym, duplicate, filler, mpn, or descriptor. Follow the applicable configured System Rule removal order; retentionPriority orders units within that class. Runtime removes one optional unit, counts the complete title including SKU, and stops immediately at 80 or fewer. shortText is empty unless a shorter evidence-supported equivalent preserves the entire fact, including exclusions and date/year scope. Required means the fact is mandatory, not that verbose explanatory wording is mandatory. Do not combine an optional color or synonym with a mandatory date in a single unit. Required/literal identity must remain accurate after any optional unit is removed. Literal and omitted segments may return []. Do not rely on runtime adding missing qualifier prose: include every necessary fact in the selected units before returning.',
      'Before finalDisposition, reconcile every applicable qualifier with the actual selected title units. SAFE_TO_OMIT means omission does not change buyer selection; never pair it with CHANGES_SELECTION. An applicable compatibility restriction must be represented or declared BLOCKING. NOT_APPLICABLE requires the restriction to be outside the advertised application. A description is not a substitute for a necessary title qualifier. Keep make/model fields limited to the selected vehicle identity; place displacement and other configuration facts in their configured segments. Preserve supported advertised source-title scope rather than silently substituting a donor year. Return concise notes about the final decision only, without repeating source data or claiming omitted optional facts remain in the final title.',
      'Apply optionalSelection only after required identity and material fitment. Verified does not make a fact required: REQUIRED means omission could misidentify the product, compatibility, side, or selectable configuration. Evaluate candidates against supplied evidence and UI hierarchy. Rank a useful uncontradicted source-title optional according to its configured lower authority; useful verified candidates from other supplied sources remain eligible and may outrank it when their authority or buyer impact is greater. Set presentInSourceTitle=true only when represented there. Select only useful, nonredundant facts that fit; omit fluff and never fill space merely because it exists. Do not repeat runtime Year, Make, Model, Side, Part, or aliases in an optional unit. Repeat a year only when it scopes a material qualifier in that same atomic unit; a year already contained by the main range is otherwise redundant. Unsupported, conflicting, irrelevant or unselected optionals use OPTIONAL_OMITTED and do not create review. UI restrictions remain authoritative. A selectable distinction such as manual/automatic or folding/non-folding is material when evidence establishes it; never call it optional merely to fit.',
      'Split combined features into smallest meaningful facts. Do not mark entire feature bundle required. Classify each independently: Navigation/RA4/8.4 Touchscreen/Uconnect/Bluetooth. Verified: eligible, not mandatory. Required only when omission could misidentify product or materially change compatibility; else optional. Optional omitted must not cause Needs Review. A required=false unit uses a nonmaterial removalClass, never material.',
      'Use titlePlanning as the controlling flow; there is no fixed maximum number of optional facts. Reserve configured identity, literals, Prefix Rule wording, canonical side, separators and final SKU, then produce the minimal sufficient required title. Verified does not make a fact required; REQUIRED means omission could misidentify the product or buyer-selectable compatibility. After required content fits, rank useful verified optionals and add them one at a time, recounting the complete rendered title after each; stop before the next exceeds 80. Rank an uncontradicted source-title optional using configured source priority, while useful candidates from stronger supplied sources remain eligible and may rank higher by authority or buyer impact. Optionals must be nonredundant and useful; optional MPN never displaces material fitment. Repeat a year only when it scopes a material qualifier in the same atomic unit. Do not select an optional fact merely because it is available. Runtime assembles configured order and SKU once. Needs Review is only for genuine unresolved material conflict or required content that cannot truthfully fit. Runtime removal is a defensive fallback, not normal title planning.',
      'One trusted supplied source is sufficient when uncontradicted. Produce the minimal sufficient title and return every required editable segment. Optional MPN must never displace a fitment qualifier; always remove optional MPN before material qualifiers. Check the literal JavaScript-style character count. OPTIONAL_SELECTED may use removable=true only when omission is nonmaterial and safe. Runtime assembles segments in configured order and appends the verified SKU once.',
      'Treat ordinary source-title facts as supplied lower-authority evidence when uncontradicted. Their presence alone does not make them useful, material, or required, and they cannot authorize an MPN or evidence-controlled restricted claim. One trusted supplied source is sufficient when uncontradicted. Assemble the exact segment values plus SKU internally and verify the literal JavaScript-style character count. Return every required editable segment. Runtime assembles segments in configured order and appends the verified SKU once. OPTIONAL_SELECTED may use removable=true only when omission is nonmaterial and safe; OPTIONAL_OMITTED has an empty value.',
      'Allocate space to supported vehicle identity, product identity, and material qualifiers first. Stop adding optional facts before the title exceeds 80 characters.',
      'Across all title segments, never duplicate the same fact or a declared semantic alias.',
      'Choose one concise product identity, not a catalog of synonyms. A required fact does not make every synonym or explanatory word required. Do not repeat side inside Part when Side represents it. Never repeat an engine option/code in VIN Identifier: an option code is not a VIN position. Optional enrichment must improve identification and fit after configured terminology expansions. Supply shorter equivalent wording without erasing exclusions or replacing Power Folding with generic Power.',
      'Restricted claims require direct supplied evidence or a configured equivalent. Warranty does not establish Tested, completeness, rebuilding, or remanufacture. Existing title alone cannot corroborate these claims. Omit an unsupported optional claim rather than invent authorization. Notes must describe the actual action: never say rewritten for an unchanged title or say a fact was removed when it remains.',
      'Always return nonempty generatedDescription and shortDescription for REWRITE, RETAIN_EXISTING, and NEEDS_REVIEW, unless a supplied manual override explicitly bypasses generation. Required JSON keys with empty strings do not satisfy the output contract. Describe only the supplied supported product and fitment; never use a missing description as a reason for human title review.'
    );
  }

  if (!bypass) {
    userPayload.titlePolicy.instructions = userPayload.titlePolicy.instructions.map(instruction => instruction
      .replace('Their text joined by single spaces must equal value exactly.', 'Their text joined by single spaces is the sole segment rendering.')
      .replace('Return every required segment with selection', 'Return every required editable segment with selection')
      .replace('titleSegments define the title.', 'Editable titleSegments and runtime-owned canonical identity define the title.')
      .replace('For each nonempty field segment return contentUnits', 'For each nonempty editable field segment return contentUnits')
      .replace('Literal and omitted segments may return [].', 'Omitted editable segments return []; do not return runtime-owned literal slots.')
      .replace('titleSegments must accurately map the retained buyer-facing wording.', 'Editable titleSegments must accurately map their retained wording; runtime maps canonical identity and literal slots.')
      .replace('Return fitmentRowAssessments for cited rows and inspect explicit phrases, but missing duplicate audit metadata alone is not a buyer-facing blocker.', 'Inspect every cited row and its explicit phrases; do not return independent row-coverage judgments.')
      .replace('merely listing it in fitmentRowAssessments is not a decision', 'merely listing it in the evidence checklist is not a decision')
      .replace('Keep ruleSelfAudit honest and consistent with the assembled title.', 'Check finalDisposition against the actual assembled selected facts before returning.')
      .replace('A verified useful existing-title detail should be retained in its applicable segment when space permits.', 'Prioritize a useful ordinary source-title optional detail when it is uncontradicted under configured source priority and the complete rendered title remains within 80 characters; its presence does not authorize an MPN or evidence-controlled restricted claim.')
      .replace('exact existing editable segmentKey and zero-based unitIndex', 'exact configured segmentKey and zero-based unitIndex (runtime-owned identity/literal slots have index 0)')
      .replace('If it cannot fit, narrow the advertised scope to a supported application when doing so preserves the existing advertised scope.', 'Do not narrow verified advertised coverage merely to meet length; shorten optional wording first.')
      .replace(/compactValue/g, 'legacy compact wording'));
    const supersededPlanningInstructions = [
      /^Step 8: Build the minimal sufficient title /,
      /^Step 9: Optimize incrementally /,
      /^Budget the actual runtime rendering /,
      /^Apply optionalSelection only after required identity and material fitment\./,
      /^Use one concise titleRepresentation for each material fact /,
      /^Choose one concise product identity, not a catalog of synonyms\./
    ];
    userPayload.titlePolicy.instructions = userPayload.titlePolicy.instructions.filter(instruction =>
      !supersededPlanningInstructions.some(pattern => pattern.test(instruction)));

    userPayload.titlePolicy.instructions = userPayload.titlePolicy.instructions.filter(instruction =>
      !/titleSegments|contentUnits|calculatedTitle|runtime assembles|titleUnitRefs|titleRepresentation/i.test(instruction));
    userPayload.titlePolicy.instructions.push(
      'Return exactly three complete natural title candidates named PREFERRED, COMPACT, and MINIMUM_SAFE. These are finished buyer-facing eBay titles, not fragments or segments for code to concatenate.',
      'Follow selectedTitleStructure as a strong ordering requirement while writing each complete candidate. Include every required concept and every material qualifier, but use natural concise wording and never repeat the same fact.',
      'Use one canonical product identity. Never stack aliases such as Roof Console and Overhead Console, Radio and Radio Stereo Receiver, or ECM and Engine Control Module in the same title.',
      'Use one concise representation for side, placement, engine, transmission, fitment, and product identity. Do not repeat Driver Left LH, Passenger Right RH, Assembly, Module, or other equivalent wording unless distinct supplied evidence proves separate meanings.',
      'First create a truthful required core containing the selected vehicle identity, one canonical product identity, every buyer-critical fitment or configuration qualifier, and the final SKU. Classify those facts REQUIRED. Classify a verified useful fact OPTIONAL only when removing it cannot change product identity, fitment, side, placement, configuration, year coverage, or buyer selection. Use NOT_APPLICABLE only outside the selected advertised application and BLOCKING only for a genuine unresolved material conflict.',
      'Use the identical REQUIRED fact set and identical includedMaterialQualifierIds set in PREFERRED, COMPACT, and MINIMUM_SAFE. Never compact, abbreviate away, or reclassify a REQUIRED fact between candidates. Only includedOptionalFactIds may decrease across candidate levels.',
      'Keep core identity separate from material qualifiers. Year or year range, Make, Model, Product Identity, and SKU belong only to selectedApplication and the finished title; do not repeat those same concepts as materialQualifiers. A material qualifier is only a separate buyer-selection restriction such as side, placement, engine or transmission variant, body style, trim, configuration exclusion, build date, VIN split, or verified technology distinction.',
      'For every REQUIRED materialQualifiers item, each candidate must return exactly one requiredMaterialRepresentations entry with that qualifier ID and the exact candidate-specific wording visibly used in that title. The semantic required ID set must remain identical across PREFERRED, COMPACT, and MINIMUM_SAFE, but wording may become shorter through an unambiguous equivalent such as Without Automatic Temperature Control, Without Auto Temp Control, and w/o Auto Temp Ctrl. Candidate-specific shortening must preserve polarity, numbers, dates, side, and configuration meaning.',
      'Each materialQualifiers item must represent one atomic buyer-selection fact. Split every compound qualifier into separate materialQualifiers before drafting: side, placement, engine, transmission, technology, inclusion or exclusion, build date, and each VIN limit receive independent IDs when they express independent facts. Never hide several facts behind one qualifier ID or one broad label such as VIN Limits. Each REQUIRED atomic fact needs its own visible requiredMaterialRepresentations entry in every candidate.',
      'Use one expression per semantic concept. Do not stack aliases or repeat the same concept in different forms, such as ECU Engine Control Module ECM, Body Control Module BCM plus a second BCM qualifier, 4x4 plus 4WD, Wiper Arm plus Wiper Arms, or Driver Left LH plus Left Hand when Left Hand merely repeats side rather than a distinct dash location.',
      'Use exactly one product-identity expression in each title. Do not combine an acronym with its expanded form: use ECU or Engine Control Module, BCM or Body Control Module, and ECM or Engine Control Module, never both. Do not repeat side aliases: choose one concise supported buyer-facing form such as Driver Left, Passenger Right, LH, or RH; preserve a separate placement such as Left Dash only when it conveys a genuinely different location fact.',
      'Scope every qualifier to the selected advertised application. Separate fitment clauses are alternative applications or variants unless evidence explicitly selects or combines them. A restriction belonging only to an excluded or alternative application is NOT_APPLICABLE and must not be accumulated into the selected title. Never create one generic application and then require mutually scoped V70, XC70, trim, body-style, or year-specific restrictions from separate alternatives in the same title.',
      'Use one concise buyer-facing product identity in each candidate. Prefer BCM, ECM, ECU, PCM, or another supplied recognized acronym by itself in COMPACT and MINIMUM_SAFE when it unambiguously carries the same product identity; use BCM, not Body Control Module BCM, and ECU, not ECU Engine Control Module. Do not add promotional pairs such as OEM Genuine, and do not repeat AC with Climate when both express the same product concept.',
      'When PREFERRED exceeds 80 characters, COMPACT must be genuinely shorter, and MINIMUM_SAFE must be no longer than COMPACT. Shorten product wording and required representations through unambiguous equivalents before declaring a length blocker. Do not return three identical over-limit candidates. A length blocker is valid only after MINIMUM_SAFE uses the shortest truthful product identity and candidate-specific required representations while preserving every required semantic fact.',
      'Rank verified optional facts by buyer value. PREFERRED may include useful optionals that fit; COMPACT removes lower-value optionals; MINIMUM_SAFE contains only the shortest truthful required core. Optional facts may decrease across levels but material facts may not.',
      'Every candidate must be 80 characters or fewer including spaces and the final SKU. Count each complete title before returning it. Never solve length by dropping a material qualifier or changing the advertised application.',
      'The runtime-calculated character count is authoritative. If your own count is uncertain, still return the shortest truthful required core; never create a length blocker for a candidate whose actual complete title is 80 characters or fewer.',
      'Every candidate must contain the verified SKU exactly once at the end. Use the configured #SKU form when supplied by the title budget. Do not rely on runtime to repair placement.',
      'Reference only supplied IDs: selectedApplicationId identifies selectedApplication; includedMaterialQualifierIds identifies included materialQualifiers; includedOptionalFactIds identifies optionalFacts used; restrictedTermDecisionIds identifies restricted terms actually used by that candidate.',
      'Return NEEDS_REVIEW only for a genuine unresolved material conflict, unavailable verified SKU, unsatisfied hard configured rule, or when even MINIMUM_SAFE cannot express the truthful required core within 80 characters. Candidate fallback and optional omission are not review reasons.',
      'For RETAIN_EXISTING, return the compliant existing title as all three candidates and explain the retention concisely. Still return generatedDescription and shortDescription.'
      ,'One trusted supplied source is sufficient for an ordinary optional fact when it is relevant, coherent, and no stronger source contradicts it; source-title evidence still follows configured source priority.'
      ,'Restricted claims require direct supplied evidence. Every factual description claim must agree with selected evidence and the selected title; do not assert an unverified title detail in a description.'
      ,'Do not invent included components, exclusions, warranty, condition, testing, accessories, or installation claims. Condition words Used, New, Rebuilt, and Remanufactured require explicit supplied evidence. Easy installation, included components, and warranty claims require explicit supplied evidence.'
      ,'Build a minimal sufficient title. Verification alone is not a reason to include an optional fact. Add optional facts one at a time and recount the complete candidate; stop adding before 80 characters. Search across all title content for duplicate concepts.'
      ,'Keep each fact in its proper semantic role. Do not add side or placement to an unrelated product merely because that evidence exists elsewhere in the listing. Never produce alias stacks or duplicates such as ECU Engine Control Module, Wiper Arm Wiper Arms, Rear Drive Shaft rear, or Driver Left LH when the configured canonical side already expresses the same side once.'
      ,'Preserve the selected advertised make, model, and supported year scope across all candidates. Do not narrow, widen, or substitute another product identity in COMPACT or MINIMUM_SAFE. A shorter candidate is not valid when it loses a REQUIRED fact.'
      ,'canonicalListingContext.vehicle.preferredYearScope is binding when non-null. Use it exactly in selectedApplication.yearRange and every candidate; never narrow it to one supported year, widen it, or choose another allowed scope. When preferredYearScope is null, select only from allowedYearScopes and explain the evidence-based choice.'
      ,'Do not claim a qualifier is shared unless every selected application supports it. For the selected year or year range, a shared fact must be supported by every covered application; for a single year compare only applications covering that year. Never concatenate variant-specific phrases.'
      ,'Return one materialQualifiers decision for every distinct qualifier in the selected advertised scope. The selected application evidence forms the authoritative selected-application set; choose one variant only when stronger supplied item-specific evidence selects it.'
      ,'An optional MPN never displaces a material fitment qualifier. Include a shared material qualifier with concise supported wording in all candidates or mark it BLOCKING when it cannot be represented truthfully.'
      ,'Audit the existing title before drafting against every applicable UI rule, selectedTitleStructure, the 80-character maximum, and SKU. Retain a compliant title byte-for-byte and do not rewrite it for cosmetic variation; otherwise use REWRITE.'
      ,'Inspect every original clause in titleFitmentCandidates.sourceRows. Qualifiers inside one clause belong together; separate clauses are alternative variants and are not automatically cumulative. finalDisposition is the single semantic status.'
      ,'Do not justify an omission with general automotive or product knowledge. Absence of a qualifier from a row is unknown. If available evidence cannot establish that omission is safe for buyer selection, include it truthfully when possible; otherwise return Needs Review.'
      ,'Evaluate Category Rule details independently and use only verified details. Unsupported category details are optional and their omission alone is not Needs Review.'
      ,'For AI Evidence Check terms, no separate human approval is required. Return restrictedTermDecisions only for terms actually used by a candidate, with evidenceVerified=true and supplied evidence IDs. Remove an unsupported optional restricted claim through REWRITE, never RETAIN_EXISTING, without blocking when removal does not change buyer selection.'
    );
  }

  if (!bypass) {
    const policy = userPayload.titlePolicy;
    policy.instructions = productionSingleTitleWorkflowV3();
    const { fitmentFacts } = require('./titleOptimizationV3PreservationService');
    userPayload.fitmentDraftingEvidence = userPayload.requiredDecisionCoverage.fitmentApplications.flatMap(application =>
      application.rows.map(row => ({ applicationId: application.applicationId, rowId: row.id, ...fitmentFacts(row.evidence) }))
        .filter(row => row.exclusions.length || row.cutoffs.length));
    userPayload.sourceFactInventory = buildSourceFactInventory(
      userPayload.requiredDecisionCoverage,
      userPayload.fitmentDraftingEvidence
    );
    delete policy.segmentContract.runtimeRenderedKeys;
    for (const segment of policy.segmentContract.segments) {
      if (segment.role === 'year') segment.instruction = 'Write all supported advertised year groups. Preserve gaps.';
      if (segment.role === 'sku') segment.instruction =
        'Runtime appends the verified SKU exactly once at the end. Reserve its exact length but do not include it in titleBody.';
    }
    policy.systemRules = systems.map(rule => rule.id === 'SR-15' ? { ...rule,
      behavior: String(rule.behavior || '').replace(
        'The runtime assembles AI-selected segments in the configured Title Structure order and binds Year, Make, and Model to the AI-selected supported vehicle tuple.',
        'Write the finished title in configured Title Structure order using the supported vehicle tuple. Runtime validates the finished title.')
    } : rule);
  }
  userPayload.titleCandidateContractVersion = 3;
  userPayload.outputContract = {
    contractVersion: 3,
    singleTitleBody: true,
    runtimeChecksObjectiveMechanicsOnly: false,
    runtimeDoesNotRewriteTitleWording: false,
    aiReturnsSkuFreeTitleBody: true,
    runtimeOwnsImmutableSkuSuffix: true,
    runtimeRemovesOnlyCompleteOptionalFacts: true,
    descriptionsRemainRequired: true
  };

  const systemMessage = [
    'You are the authoritative config-driven Phase 7.4 title/description assistant.',
    'Return valid JSON only using the required output contract.',
    bypass
      ? 'Manual override is active: preserve title authority and do not create a replacement title.'
    : 'Assess the existing title against supplied evidence and applicable rules first; retain it exactly when compliant, otherwise return one evidence-backed titleBody without SKU. Runtime appends the immutable complete SKU, checks mechanics, source preservation and cited application scope, and may remove only complete declared optional facts to meet 80 characters. Before requesting review, assess the existing title independently against these same rules and retain it if fully compliant. Compare requiredDecisionCoverage.explicitExistingTitleQualifiers against the final wording and preserve each supported buyer-critical distinction.',
    'Applicable UI configuration takes precedence over optional enrichment preferences and source-title retention preferences. Apply every enabled supplied rule whose category, prefix, condition, and listing scope match this listing, including global System Rules, selected Title Structure, Prefix Rules, Category Rules, Terminology Rules, Synonyms, Restricted Terms, source priorities, and flag reasons according to their configured behavior. Do not apply disabled, unmatched, or unrelated rules or extrapolate an engine-specific rule to a non-engine listing. A preferred source-title detail cannot override an applicable configured replacement, prohibition, evidence requirement, or required segment. A rule establishes instructions, not unsupported listing facts.',
    'Apply each applicable context-verified Terminology Rule directly while drafting titleBody. VERIFIED requires supplied evidence satisfying conditionConfig.criterion and uses whenVerified; otherwise use the configured fallback without inventing the verified condition. Source-term presence alone does not verify the criterion.',
    'System Rules in the payload are mandatory.',
    'Apply evidencePolicy consistently when selecting facts, composing the title, and deciding review status.',
    'Assess every sourceFactInventory item exactly once in sourceFactDecisions. Inventory membership requires assessment, not inclusion. Use INCLUDED only when represented in titleBody, SAFE_TO_OMIT only when omission remains truthful, NOT_APPLICABLE only outside the selected scope, and BLOCKING only for a genuine unresolved material issue. For BLOCKING also return one matching blockingIssues entry; otherwise keep blockingIssues empty.',
    '80 characters is the hard maximum. Preserve required compatibility and add only valuable verified optional information that fits.',
    'Part Fitment is allowed as verified title evidence.'
  ].join(' ');

  return {
    contractVersion: 3,
    runtimeMode: 'authoritative',
    kind: bypass ? 'title-generation-bypass' : 'prompt',
    systemMessage,
    userPayload,
    metadata: {
      titleCandidateContractVersion: 3,
      configurationVersion: runtimeSnapshot?.metadata?.configurationVersion || null,
      configurationDigest: runtimeSnapshot?.metadata?.configurationDigest || null,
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
  extractExplicitTitleQualifiers,
  buildSourceFactInventory,
  buildTitleOptimizationRuntimePrompt
};

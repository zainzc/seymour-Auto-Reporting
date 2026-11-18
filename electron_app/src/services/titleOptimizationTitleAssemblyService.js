const { represents, tokens } = require('./titleOptimizationRepresentationService');
const { normalizeContentUnits, removalRank } = require('./titleOptimizationContentUnitsService');
const { sameRenderingInvariants, renderingSignature } = require('./titleOptimizationFactRenderingService');
const { buildSegmentContract } = require('./titleOptimizationSegmentContractService');

function normalizeText(value) {
  return value == null ? '' : String(value).replace(/\s+/g, ' ').trim();
}

function yearBounds(value) {
  const match = normalizeText(value).match(/^((?:19|20)\d{2})(?:-((?:19|20)\d{2}))?$/);
  if (!match) return null;
  return [Number(match[1]), Number(match[2] || match[1])];
}

function yearScopesOverlap(left, right) {
  const a = yearBounds(left);
  const b = yearBounds(right);
  return !a || !b || (a[0] <= b[1] && b[0] <= a[1]);
}

function removeSkuToken(value, sku) {
  const bareSku = normalizeText(sku).replace(/^#+/, '').toLocaleLowerCase('en-US');
  if (!bareSku) return normalizeText(value);
  return normalizeText(value).split(' ').filter(token => {
    const word = token.replace(/^[^\p{L}\p{N}#]+|[^\p{L}\p{N}#]+$/gu, '').replace(/^#+/, '');
    return word.toLocaleLowerCase('en-US') !== bareSku;
  }).join(' ');
}

function containsWholeValue(text, value) {
  const escaped = normalizeText(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  return Boolean(escaped && new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i').test(normalizeText(text)));
}

function normalizeQualifierRepresentation(value) {
  return normalizeText(value).replace(
    /^(\b(?:Thru|Through|From|After|Before|Up\s+To)\s+\d{1,2}\/\d{1,2}\/(?:\d{2}|\d{4}))\s+Fits$/i,
    '$1'
  );
}

function isRuntimeIdentityOnly(value, identityValue) {
  const candidate = tokens(value).filter(token => !['fit', 'fits', 'for'].includes(token));
  if (!candidate.length) return false;
  const identity = new Set(tokens(identityValue));
  return candidate.every(token => identity.has(token));
}

function removeCanonicalSideAliases(value, sideValue) {
  const side = normalizeText(sideValue);
  const driver = /\bdriver\b|\bleft\b|\blh\b/i.test(side);
  const passenger = /\bpassenger\b|\bright\b|\brh\b/i.test(side);
  if (driver === passenger) return normalizeText(value);
  const pattern = driver
    ? /\b(?:driver(?:['â€™]s)?|left(?:\s+hand)?|lh)\b/ig
    : /\b(?:passenger(?:['â€™]s)?|right(?:\s+hand)?|rh)\b/ig;
  return normalizeText(normalizeText(value).replace(pattern, ' '));
}

function wholeValueIndex(text, value) {
  const escaped = normalizeText(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  if (!escaped) return -1;
  const match = new RegExp(`(?:^|[^a-z0-9])(${escaped})(?:$|[^a-z0-9])`, 'i').exec(normalizeText(text));
  return match ? match.index + match[0].indexOf(match[1]) : -1;
}

function segmentRole(segment = {}) {
  const key = normalizeText(segment.key).toLocaleLowerCase('en-US');
  const label = normalizeText(segment.label).toLocaleLowerCase('en-US');
  if (['year', 'yearorrange', 'yearrange'].includes(key) ||
      ['year', 'year / year range', 'year/year range', 'year range'].includes(label)) return 'year';
  if (['make', 'brandmake', 'brand'].includes(key) || ['make', 'brand / make', 'brand/make'].includes(label)) return 'make';
  if (['model', 'vehiclemodel'].includes(key) || label === 'model') return 'model';
  if (key === 'part' || label === 'part') return 'part';
  if (key === 'side' || label === 'side') return 'side';
  return null;
}

function isManufacturerPartNumberSegment(segment = {}) {
  const key = normalizeText(segment.key).toLocaleLowerCase('en-US');
  const label = normalizeText(segment.label).toLocaleLowerCase('en-US');
  return ['manufacturerpartnumber', 'manufacturer-part-number', 'mpn'].includes(key) ||
    ['manufacturer part number', 'mpn'].includes(label);
}

function canonicalV5Side(sideDecision = {}, suppliedValue = '', evidenceVerified = false) {
  if (normalizeText(sideDecision?.disposition).toUpperCase() !== 'INCLUDED' || evidenceVerified !== true ||
      !Array.isArray(sideDecision?.evidenceIds) || sideDecision.evidenceIds.length === 0) return normalizeText(suppliedValue);
  const side = normalizeText(sideDecision.side);
  if (!side || /\b(?:driver|passenger)['’]s\b/i.test(side)) return normalizeText(suppliedValue);
  const driver = /\bdriver\b|\bleft(?:\s+hand)?\b|\blh\b/i.test(side);
  const passenger = /\bpassenger\b|\bright(?:\s+hand)?\b|\brh\b/i.test(side);
  if (driver === passenger) return normalizeText(suppliedValue);
  const canonical = driver ? 'Driver Left LH' : 'Passenger Right RH';
  const remainder = normalizeText(suppliedValue)
    .replace(/\b(?:driver|passenger|left(?:\s+hand)?|right(?:\s+hand)?|lh|rh)\b/ig, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return normalizeText([canonical, remainder].filter(Boolean).join(' '));
}

function removeRepeatedMakePrefix(model, make) {
  const modelText = normalizeText(model);
  const makeText = normalizeText(make);
  if (!modelText || !makeText || modelText.length <= makeText.length) return modelText;
  if (modelText.slice(0, makeText.length).toLocaleLowerCase('en-US') !== makeText.toLocaleLowerCase('en-US')) return modelText;
  if (!/^\s+/.test(modelText.slice(makeText.length))) return modelText;
  return normalizeText(modelText.slice(makeText.length));
}

function resolveTerminologyRenderingRules(rules = [], decisions = []) {
  return rules.map(entry => {
    const rule = entry.rule || entry;
    if (rule.condition !== 'context-verified') return rule;
    const decision = decisions.find(item => item.ruleId === rule.id);
    const replacement = decision?.outcome === 'VERIFIED' && decision.evidenceIds?.length
      ? rule.conditionConfig?.whenVerified : decision?.outcome === 'FALLBACK' ? rule.conditionConfig?.otherwise : null;
    return { ...rule, action: replacement ? 'replace' : 'skip', replacementTerm: replacement };
  });
}

function applyConfiguredTerminology(value, rules = [], replacements = []) {
  let output = normalizeText(value);
  for (const entry of rules) {
    const rule = entry?.rule || entry || {};
    const action = normalizeText(rule.action).toLowerCase();
    if (!['replace', 'remove'].includes(action)) continue;
    if (rule.condition === 'context-verified' && !Object.prototype.hasOwnProperty.call(rule, 'replacementTerm')) continue;
    const sourceTerm = normalizeText(rule.sourceTerm);
    const replacementTerm = normalizeText(rule.replacementTerm);
    if (!sourceTerm || (action === 'replace' && !replacementTerm) || !containsWholeValue(output, sourceTerm)) continue;
    const escaped = sourceTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    const replacementAlreadyPresent = action === 'replace' && containsWholeValue(output, replacementTerm);
    output = normalizeText(output.replace(new RegExp(`(^|[^a-z0-9])(${escaped})(?=$|[^a-z0-9])`, 'ig'),
      (match, prefix, _source, offset, original) => {
        const following = original.slice(offset + prefix.length, offset + prefix.length + replacementTerm.length);
        if (action === 'replace' && following.toLowerCase() === replacementTerm.toLowerCase()) return match;
        return replacementAlreadyPresent ? prefix : `${prefix}${replacementTerm}`;
      }));
    output = output.split(' ').filter((word, index, words) =>
      index === 0 || word.toLowerCase() !== words[index - 1].toLowerCase()).join(' ');
    replacements.push({ ruleId: normalizeText(rule.id) || null, sourceTerm, replacementTerm });
  }
  return output;
}

function assembleTitleFromConfiguredSegments(aiResult = {}, ruleResolution = {}, sourceResolution = {}) {
  ruleResolution = { ...ruleResolution, terminologyRules: resolveTerminologyRenderingRules(
    ruleResolution.terminologyRules || [], aiResult.terminologyDecisions || []) };
  const selected = ruleResolution?.titleStructure?.selected;
  const configured = Array.isArray(selected?.segments) ? selected.segments : [];
  if (!configured.length) return aiResult;
  const advertisedYearScope = normalizeText(aiResult.vehicleDecision?.yearRange);
  const mappedScopedClaims = (aiResult.claimDecisions || []).filter(claim =>
    normalizeText(claim?.segmentKey) && Number.isInteger(claim?.unitIndex) &&
    (claim?.applicationIds || []).map(normalizeText).filter(Boolean).length &&
    (!(claim?.yearScopes || []).map(normalizeText).filter(Boolean).length ||
      (claim.yearScopes || []).some(scope => yearScopesOverlap(scope, advertisedYearScope))));
  const candidateApplicationIds = new Set(mappedScopedClaims.flatMap(claim =>
    (claim.applicationIds || []).map(normalizeText).filter(Boolean)));
  const assessedApplicationIds = (aiResult.fitmentRowAssessments || [])
    .filter(row => row?.appliesToAdvertisedTitle === true)
    .map(row => normalizeText(row?.rowId)).filter(Boolean);
  const selectedEvidenceApplicationIds = (aiResult.vehicleDecision?.evidenceIds || [])
    .map(normalizeText).filter(id => candidateApplicationIds.has(id));
  const selectedApplicationIds = new Set(assessedApplicationIds.length ? assessedApplicationIds
    : selectedEvidenceApplicationIds.length ? selectedEvidenceApplicationIds : candidateApplicationIds);
  const isSharedAcrossSelectedScope = claim => {
    const applicationIds = new Set((claim?.applicationIds || []).map(normalizeText).filter(Boolean));
    return !selectedApplicationIds.size || !applicationIds.size ||
      [...selectedApplicationIds].every(id => applicationIds.has(id));
  };
  const claimsByUnit = new Map((aiResult.claimDecisions || []).filter(claim =>
    normalizeText(claim?.segmentKey) && Number.isInteger(claim?.unitIndex))
    .map(claim => [`${normalizeText(claim.segmentKey)}:${claim.unitIndex}`, claim]));
  const scopedClaimErrors = (aiResult.claimDecisions || []).flatMap(claim => {
    const scopes = (claim.yearScopes || []).map(normalizeText).filter(Boolean);
    if (normalizeText(claim.disposition).toUpperCase() !== 'REQUIRED' || !advertisedYearScope ||
        !isSharedAcrossSelectedScope(claim) ||
        scopes.length !== 1 || scopes[0] === advertisedYearScope || containsWholeValue(claim.text, scopes[0])) return [];
    return [`Required claim ${normalizeText(claim.claimId) || normalizeText(claim.text)} has ${scopes[0]} scope ` +
      `inside advertised ${advertisedYearScope} but its title wording does not preserve that scope.`];
  });
  aiResult = { ...aiResult, titleSegments: (aiResult.titleSegments || []).map(segment => ({ ...segment,
    contentUnits: (segment.contentUnits || []).map((unit, unitIndex) => {
      const claim = claimsByUnit.get(`${normalizeText(segment.key)}:${unitIndex}`);
      if (!claim) return unit;
      const disposition = normalizeText(claim.disposition).toUpperCase();
      const sharedAcrossSelectedScope = isSharedAcrossSelectedScope(claim);
      if (!sharedAcrossSelectedScope) return { ...unit, text: '', shortText: '', required: false,
        scopedClaimId: normalizeText(claim.claimId), scopedDisposition: 'NOT_APPLICABLE' };
      if (['NOT_APPLICABLE', 'BLOCKING'].includes(disposition)) return { ...unit, text: '', shortText: '',
        required: false, scopedClaimId: normalizeText(claim.claimId), scopedDisposition: disposition };
      return { ...unit,
        // titleSegments are the canonical rendering contract. claimDecisions
        // audit the same unit but must not promote an explicitly optional
        // alternative application into non-removable title content.
        required: unit.required === true,
        shortText: normalizeText(claim.shortText) || normalizeText(unit.shortText),
        semanticAliases: [...new Set([...(unit.semanticAliases || []), ...(claim.aliases || [])].map(normalizeText).filter(Boolean))],
        applicationIds: (claim.applicationIds || []).map(normalizeText).filter(Boolean),
        yearScopes: (claim.yearScopes || []).map(normalizeText).filter(Boolean),
        scopedClaimId: normalizeText(claim.claimId), scopedDisposition: disposition };
    })
  })) };
  // Populate runtime-owned slots before the retain decision as well as assembly;
  // otherwise omitting duplicate AI identity slots would force a valid retained
  // title into REWRITE merely because its audit map lacked those keys.
  const suppliedKeys = new Set((aiResult.titleSegments || []).map(segment => segment.key));
  const runtimeEntries = configured.flatMap(segment => {
    if (suppliedKeys.has(segment.key) || segment.key === 'sku') return [];
    const role = segmentRole(segment);
    const identity = { year: aiResult.vehicleDecision?.yearRange, make: aiResult.vehicleDecision?.make,
      model: aiResult.vehicleDecision?.model };
    let value = aiResult.vehicleDecision?.resolved === true ? normalizeText(identity[role]) : '';
    let evidenceIds = aiResult.vehicleDecision?.evidenceIds || [];
    if (segment.kind === 'literal' && !segment.optional) { value = normalizeText(segment.label); evidenceIds = []; }
    if (role === 'part' && ruleResolution.deterministicTitlePart?.value) { value = normalizeText(ruleResolution.deterministicTitlePart.value); evidenceIds = []; }
    if (role === 'side') {
      value = aiResult.sideDecision?.disposition === 'INCLUDED' && aiResult.sideDecision.evidenceIds?.length
        ? canonicalV5Side(aiResult.sideDecision, aiResult.sideDecision.side, true) : '';
      evidenceIds = aiResult.sideDecision?.evidenceIds || [];
    }
    if (!value) return [];
    return [{ key: segment.key, value, contentUnits: [{ text: value, required: true, removalClass: 'material',
      evidenceIds, shortText: '', retentionPriority: 100 }], evidenceVerified: true, evidenceIds,
      selection: segment.optional ? 'OPTIONAL_SELECTED' : 'REQUIRED', removable: false, retentionPriority: 100 }];
  });
  if (runtimeEntries.length) aiResult = { ...aiResult, titleSegments: [...(aiResult.titleSegments || []), ...runtimeEntries] };

  const safeRemovedTerms = (ruleResolution?.restrictedTerms?.rules || []).filter(rule => {
    if (rule.ruleType !== 'requires-authorization') return false;
    const decision = (aiResult.restrictedTermDecisions || []).find(item =>
      normalizeText(item.term).toLowerCase() === normalizeText(rule.term).toLowerCase());
    return decision?.evidenceVerified === false && (aiResult.materialRestrictions || []).some(item =>
      normalizeText(item.detail).toLowerCase() === normalizeText(rule.term).toLowerCase() &&
      item.disposition === 'SAFE_TO_OMIT' && item.buyerSelectionImpact === 'NO_CHANGE');
  }).map(rule => normalizeText(rule.term)).filter(Boolean);
  const removeSafeTerms = value => {
    let output = normalizeText(value);
    for (const term of safeRemovedTerms) {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      output = normalizeText(output.replace(new RegExp(`(^|[^a-z0-9])${escaped}(?=$|[^a-z0-9])`, 'ig'), '$1'));
    }
    return output;
  };
  if (safeRemovedTerms.length) aiResult = { ...aiResult, titleAction: 'REWRITE',
    titleSegments: (aiResult.titleSegments || []).map(item => ({ ...item,
      value: removeSafeTerms(item.value), compactValue: removeSafeTerms(item.compactValue) })) };

  // Recover a known product phrase before vehicle binding overwrites a misplaced
  // Model value. Only exact configured terminology and supplied title evidence
  // authorize this compatibility repair for older responses.
  if (!aiResult.productDecision) {
    const modelKey = configured.find(segment => segmentRole(segment) === 'model')?.key;
    const misplaced = (aiResult.titleSegments || []).find(segment => segment.key === modelKey);
    const existingTitle = sourceResolution?.normalized?.fields?.existingTitle?.value ||
      sourceResolution?.resolved?.fields?.title?.resolvedValue;
    const knownProduct = (ruleResolution.terminologyRules || []).some(entry => {
      const rule = entry.rule || entry;
      return rule.action === 'replace' && normalizeText(rule.sourceTerm).toLowerCase() ===
        normalizeText(misplaced?.value).toLowerCase();
    });
    if (knownProduct && misplaced?.evidenceVerified === true && misplaced.evidenceIds?.length &&
        containsWholeValue(existingTitle, misplaced.value) && aiResult.vehicleDecision?.resolved === true &&
        !represents(aiResult.vehicleDecision.model, misplaced.value)) {
      aiResult = { ...aiResult, productDecision: { resolved: true, part: misplaced.value,
        evidenceIds: misplaced.evidenceIds, reason: 'Recovered configured product phrase from displaced Model segment.' } };
    }
  }

  let convertedFromRetain = false;
  let retentionRepairReasons = [];
  if (normalizeText(aiResult.titleAction).toUpperCase() === 'RETAIN_EXISTING') {
    const existingTitle = normalizeText(sourceResolution?.normalized?.fields?.existingTitle?.value ||
      sourceResolution?.resolved?.fields?.title?.resolvedValue);
    const returnedByKey = new Map((aiResult.titleSegments || [])
      .map(segment => [normalizeText(segment?.key), segment]));
    const requiredMissingFromExisting = configured
      .filter(segment => segment?.optional !== true && normalizeText(segment?.key) !== 'sku')
      .filter(segment => {
        const key = normalizeText(segment?.key);
        const value = segment?.kind === 'literal'
          ? normalizeText(segment?.label)
          : normalizeText(returnedByKey.get(key)?.value);
        return !value || !containsWholeValue(existingTitle, value);
      })
      .map(segment => normalizeText(segment?.key));
    let lastRequiredPosition = -1;
    let requiredOrderMismatch = false;
    for (const segment of configured.filter(item => item?.optional !== true && normalizeText(item?.key) !== 'sku')) {
      const key = normalizeText(segment?.key);
      const value = segment?.kind === 'literal'
        ? normalizeText(segment?.label)
        : normalizeText(returnedByKey.get(key)?.value);
      const position = wholeValueIndex(existingTitle, value);
      if (position < 0) continue;
      if (position < lastRequiredPosition) requiredOrderMismatch = true;
      lastRequiredPosition = Math.max(lastRequiredPosition, position);
    }
    const sku = normalizeText(sourceResolution?.resolved?.fields?.sku?.resolvedValue ||
      sourceResolution?.normalized?.fields?.sku?.value || ruleResolution?.listingContext?.sku).replace(/^#+/, '');
    const missingSku = Boolean(sku && !containsWholeValue(existingTitle, sku));
    const deterministicPart = normalizeText(ruleResolution?.deterministicTitlePart?.value);
    const missingDeterministicPart = Boolean(deterministicPart && !containsWholeValue(existingTitle, deterministicPart));
    retentionRepairReasons = [
      ...requiredMissingFromExisting.map(key => `missing required ${key}`),
      ...(missingSku ? ['missing verified sku'] : []),
      ...(missingDeterministicPart ? ['missing authoritative prefix part'] : []),
      ...(requiredOrderMismatch && !requiredMissingFromExisting.length ? ['required segment order'] : []),
      ...(aiResult?.ruleSelfAudit?.structureFollowed === false ? ['structure audit variance'] : [])
    ];
    if (existingTitle && !retentionRepairReasons.length) {
      return {
        ...aiResult,
        generatedTitle: existingTitle,
        titleStructureAssembly: {
          status: 'retained',
          structureId: selected.id || null,
          retainedExistingTitle: true,
          omittedForLength: [],
          omittedAsDuplicate: [],
          normalizedOverlaps: [],
          diagnostics: [],
          errors: []
        }
      };
    }
    convertedFromRetain = Boolean(existingTitle);
    aiResult = { ...aiResult, titleAction: 'REWRITE' };
  }

  const errors = [...scopedClaimErrors];
  const approvedMpns = normalizeText(sourceResolution.resolved?.fields?.manufacturerPartNumber?.resolvedValue)
    .split(/[,;]+/).map(normalizeText).filter(Boolean);
  const entries = (Array.isArray(aiResult.titleSegments) ? aiResult.titleSegments : []).map(entry => {
    const spec = configured.find(item => item.key === entry.key);
    if (!isManufacturerPartNumberSegment(spec) || !approvedMpns.length || !entry.contentUnits?.length) return entry;
    const tokens = normalizeText(entry.contentUnits.map(unit => unit.text).join(' ')).split(/[\s,;]+/).filter(Boolean);
    if (tokens.length < 2 || !tokens.every(token => approvedMpns.some(mpn => mpn.toLowerCase() === token.toLowerCase()))) return entry;
    return { ...entry, value: tokens[0], contentUnits: [{ ...entry.contentUnits[0], text: tokens[0], shortText: '' }] };
  });
  const expectedCounts = new Map();
  const requiredCounts = new Map();
  const valuesByKey = new Map();
  for (const segment of configured) {
    const key = normalizeText(segment?.key);
    if (!key) {
      errors.push('The selected Title Structure contains a segment without a key.');
      continue;
    }
    expectedCounts.set(key, (expectedCounts.get(key) || 0) + 1);
    if (segment.optional !== true) requiredCounts.set(key, (requiredCounts.get(key) || 0) + 1);
  }

  for (const entry of entries) {
    const key = normalizeText(entry?.key);
    if (!key) {
      errors.push('AI returned a title segment without a key.');
      continue;
    }
    if (key !== 'sku' && !expectedCounts.has(key)) {
      errors.push(`AI returned an unconfigured title segment: ${key}.`);
      continue;
    }
    const values = valuesByKey.get(key) || [];
    values.push({
      value: Array.isArray(entry?.contentUnits) && entry.contentUnits.length
        ? normalizeText(entry.contentUnits.map(unit => normalizeText(unit.text)).filter(Boolean).join(' '))
        : normalizeText(entry?.value),
      contentUnits: Array.isArray(entry?.contentUnits) ? normalizeContentUnits(entry.contentUnits) : null,
      compactValue: normalizeText(entry?.compactValue),
      selection: normalizeText(entry?.selection).toUpperCase(),
      evidenceVerified: entry?.evidenceVerified === true,
      evidenceIds: Array.isArray(entry?.evidenceIds)
        ? entry.evidenceIds.map(normalizeText).filter(Boolean)
        : (entry?.evidenceId ? [normalizeText(entry.evidenceId)] : []),
      removable: entry?.removable === true || entry?.removable == null,
      retentionPriority: Number.isInteger(entry?.retentionPriority) ? entry.retentionPriority : 0
    });
    valuesByKey.set(key, values);
  }

  // Scoped claim decisions are audit/binding metadata, never renderable title
  // prose. A claim may change the disposition of its explicitly referenced
  // content unit above, but it must not create, expand, or relocate wording.
  // Keep the legacy repair path only for responses that predate claimDecisions.
  const qualifierRepairs = [];
  const includedDecisions = (aiResult.claimDecisions || []).length
    ? []
    : [
      ...Object.entries(aiResult.explicitQualifierDecisions || {}),
      ...(aiResult.materialRestrictions || []).filter(item => item.appliesToAdvertisedTitle !== false &&
        item.buyerSelectionImpact === 'CHANGES_SELECTION')
        .map((item, index) => [`material-${index + 1}`, item])
    ];
  for (const [qualifierId, decision] of includedDecisions) {
    if (normalizeText(decision?.disposition).toUpperCase() !== 'INCLUDED') continue;
    const representation = normalizeQualifierRepresentation(decision?.titleRepresentation);
    if (!representation) continue;
    const fieldValues = [...valuesByKey.entries()].filter(([key]) =>
      configured.find(segment => segment.key === key)?.kind !== 'literal')
      .flatMap(([, entries]) => entries.map(entry => entry.value));
    const wanted = tokens(representation);
    const wholeUnits = [...valuesByKey.values()].flatMap(items => items.flatMap(item =>
      (item.contentUnits || []).map(unit => tokens(unit.text)))).filter(unit => unit.length);
    const coverageMemo = new Map();
    const covers = offset => {
      if (coverageMemo.has(offset)) return coverageMemo.get(offset);
      const result = offset === wanted.length || wholeUnits.some(unit =>
        unit.length <= wanted.length - offset && unit.every((word, index) => word === wanted[offset + index]) && covers(offset + unit.length));
      coverageMemo.set(offset, result);
      return result;
    };
    const wholeFactsCovered = wanted.length > 0 && covers(0);
    const alreadyRepresented = wholeFactsCovered || represents(fieldValues.join(' '), representation) || [...valuesByKey.entries()].some(([key, entries]) => {
      const configuredSegment = configured.find(segment => normalizeText(segment?.key) === key);
      return configuredSegment?.kind !== 'literal' && entries.some(entry =>
        represents(entry?.value, representation));
    });
    if (alreadyRepresented) continue;
    const target = (decision?.titleSegmentKeys || []).map(normalizeText).find(key => {
      const configuredSegment = configured.find(segment => normalizeText(segment?.key) === key);
      return configuredSegment && configuredSegment.kind !== 'literal' && key !== 'sku';
    }) || configured.find(segment => segment.kind !== 'literal' && segment.optional === true &&
      /fitment|size|descriptor|transmissionSpeedType/i.test(`${segment.key} ${segment.label || ''}`))?.key;
    if (!target) continue;
    const existing = valuesByKey.get(target)?.[0] || {};
    const previousValue = normalizeText(existing.value);
    // Canonical units are title content, not a place to paste independently
    // worded audit prose over facts already selected by the AI.
    if (Array.isArray(existing.contentUnits) && previousValue) {
      // Expand an already selected positive phrase in place rather than adding
      // another paragraph containing the same words (e.g. Automatic ->
      // Automatic Transmission). Never use this to reverse an exclusion.
      const words = normalizeText(representation).split(' ');
      let reconciled = false;
      const available = tokens(fieldValues.join(' '));
      const missing = words.map((word, index) => tokens(word).every(token => available.includes(token)) ? -1 : index).filter(index => index >= 0);
      if (!missing.length) {
        errors.push(`Selected material fact ${representation} is not represented by complete canonical units; its word association is ambiguous.`);
        continue;
      }
      if (missing.length && missing.every((index, offset) => index === missing[0] + offset)) {
        const start = missing[0];
        const end = missing[missing.length - 1];
        for (const anchor of [start - 1, end + 1]) {
          if (anchor < 0 || anchor >= words.length || reconciled) continue;
          const fragment = words[anchor];
          const expansion = words.slice(Math.min(start, anchor), Math.max(end, anchor) + 1).join(' ');
          if (renderingSignature(fragment).polarity.length || !sameRenderingInvariants(fragment, expansion)) continue;
          const unit = existing.contentUnits.find(item => containsWholeValue(item.text, fragment));
          if (!unit) continue;
          const index = wholeValueIndex(unit.text, fragment);
          unit.text = normalizeText(`${unit.text.slice(0, index)}${expansion}${unit.text.slice(index + fragment.length)}`);
          unit.required = true;
          unit.removalClass = 'material';
          unit.shortText = '';
          unit.evidenceIds = [...new Set([...(unit.evidenceIds || []), ...(decision.evidenceIds || [])])];
          existing.value = normalizeText(existing.contentUnits.map(item => item.text).filter(Boolean).join(' '));
          qualifierRepairs.push({ qualifierId, key: target, value: expansion, action: 'expanded-existing-fact' });
          reconciled = true;
        }
      }
      if (reconciled) continue;
    }
    const value = represents(previousValue, representation)
      ? previousValue
      : normalizeText([previousValue, representation].filter(Boolean).join(' '));
    valuesByKey.set(target, [{
      ...existing,
      value,
      ...(Array.isArray(existing.contentUnits) ? { contentUnits: [...existing.contentUnits,
        { text: representation, required: true, removalClass: 'material', shortText: '', retentionPriority: 100,
          evidenceIds: decision.evidenceIds || [] }] } : {}),
      selection: 'OPTIONAL_SELECTED',
      evidenceVerified: true,
      evidenceIds: [...new Set([...(existing.evidenceIds || []), ...(decision.evidenceIds || []).map(normalizeText)].filter(Boolean))],
      removable: false,
      retentionPriority: Math.max(Number.isInteger(existing.retentionPriority) ? existing.retentionPriority : 0, 95)
    }]);
    qualifierRepairs.push({ qualifierId, key: target, value: representation });
  }

  const requiredPhrases = value => {
    const phrases = includedDecisions.map(([, item]) => item)
      .filter(item => item.disposition === 'INCLUDED' && normalizeText(item.titleRepresentation) &&
        represents(value, normalizeQualifierRepresentation(item.titleRepresentation)))
      .map(item => normalizeQualifierRepresentation(item.titleRepresentation));
    for (const rule of ruleResolution?.restrictedTerms?.rules || []) {
      if (rule.ruleType === 'must-preserve' && containsWholeValue(value, rule.term)) phrases.push(rule.term);
    }
    return [...new Set(phrases)].filter((phrase, index, all) => !all.some((other, otherIndex) =>
      index !== otherIndex && other.length > phrase.length && represents(other, phrase)));
  };

  // The AI selects one supported application in vehicleDecision. Once selected, that
  // tuple is canonical for configured Year/Make/Model fields; separate title segment
  // wording must not contradict it or accidentally place Model text in Make.
  const vehicleDecision = aiResult?.vehicleDecision;
  const productDecision = aiResult?.productDecision;
  let productBinding = null;
  if (productDecision?.resolved === true && normalizeText(productDecision.part) &&
      productDecision.evidenceIds?.length && !ruleResolution?.deterministicTitlePart?.value) {
    const partSegment = configured.find(segment => segmentRole(segment) === 'part' && segment.kind !== 'literal');
    const modelSegment = configured.find(segment => segmentRole(segment) === 'model');
    const displacedModel = valuesByKey.get(modelSegment?.key)?.[0]?.value;
    const previous = valuesByKey.get(partSegment?.key)?.[0];
    const part = normalizeText(productDecision.part);
    if (partSegment && previous && represents(displacedModel, part) && !represents(previous.value, part)) {
      const detail = configured.find(segment => segment.optional === true && segment.kind !== 'literal' &&
        /fitment|descriptor/i.test(`${segment.key} ${segment.label || ''}`));
      if (detail && normalizeText(previous.value)) {
        const current = valuesByKey.get(detail.key)?.[0] || {};
        valuesByKey.set(detail.key, [{ ...current, value: normalizeText([previous.value, current.value].filter(Boolean).join(' ')),
          selection: 'OPTIONAL_SELECTED', removable: false, evidenceVerified: true,
          evidenceIds: [...new Set([...(previous.evidenceIds || []), ...(current.evidenceIds || [])])] }]);
      }
      valuesByKey.set(partSegment.key, [{ ...previous, value: part, selection: 'REQUIRED',
        removable: false, evidenceVerified: true, evidenceIds: productDecision.evidenceIds }]);
      productBinding = { key: partSegment.key, value: part, previousValue: previous.value };
    }
  }
  const vehicleBindings = [];
  const relocatedQualifiers = [];
  const materialDestination = buildSegmentContract(configured).materialDetailDestination;
  if (vehicleDecision?.resolved === true) {
    const bindingValues = {
      year: normalizeText(vehicleDecision.yearRange),
      make: normalizeText(vehicleDecision.make),
      model: normalizeText(vehicleDecision.model)
    };
    const bindingEvidenceIds = Array.isArray(vehicleDecision.evidenceIds)
      ? vehicleDecision.evidenceIds.map(normalizeText).filter(Boolean)
      : [];
    for (const segment of configured) {
      const key = normalizeText(segment?.key);
      const role = segmentRole(segment);
      const value = bindingValues[role];
      if (!key || !role || !value || segment?.kind === 'literal') continue;
      const previous = valuesByKey.get(key)?.[0] || {};
      for (const [qualifierId, qualifier] of includedDecisions) {
        const phrase = normalizeQualifierRepresentation(qualifier.titleRepresentation);
        if (qualifier.disposition !== 'INCLUDED' || !phrase ||
            !(qualifier.titleSegmentKeys || []).includes(key) || !represents(previous.value, phrase) ||
            represents(value, phrase) || !materialDestination || materialDestination === key) continue;
        const destination = valuesByKey.get(materialDestination)?.[0] || {};
        if (represents(destination.value, phrase)) continue;
        const units = Array.isArray(destination.contentUnits) ? destination.contentUnits :
          normalizeText(destination.value) ? [{ text: destination.value, required: destination.removable !== true,
            evidenceIds: destination.evidenceIds || [] }] : [];
        valuesByKey.set(materialDestination, [{ ...destination,
          contentUnits: [...units, { text: phrase, required: true, removalClass: 'material',
            shortText: '', retentionPriority: 100, evidenceIds: qualifier.evidenceIds || [] }],
          value: normalizeText([destination.value, phrase].filter(Boolean).join(' ')),
          selection: 'OPTIONAL_SELECTED', evidenceVerified: true, removable: false,
          evidenceIds: [...new Set([...(destination.evidenceIds || []), ...(qualifier.evidenceIds || [])])] }]);
        relocatedQualifiers.push({ qualifierId, from: key, to: materialDestination, value: phrase });
      }
      valuesByKey.set(key, [{
        ...previous,
        value,
        selection: 'REQUIRED',
        evidenceVerified: true,
        evidenceIds: bindingEvidenceIds,
        removable: false,
        retentionPriority: 100
      }]);
      vehicleBindings.push({ key, role, previousValue: normalizeText(previous.value), value });
    }
  }
  // New requests do not ask AI to repeat runtime-owned identity/literal slots.
  // Historical responses containing those slots remain supported above.
  for (const segment of configured) {
    if (segment.kind === 'literal' && !segment.optional &&
        (valuesByKey.get(segment.key)?.length || 0) < (expectedCounts.get(segment.key) || 0)) {
      const previous = valuesByKey.get(segment.key) || [];
      valuesByKey.set(segment.key, [...previous, { value: segment.label, selection: 'REQUIRED',
        evidenceVerified: true, evidenceIds: [], removable: false }]);
    }
    if (segmentRole(segment) === 'side' && !valuesByKey.has(segment.key)) {
      const included = aiResult.sideDecision?.disposition === 'INCLUDED' && aiResult.sideDecision.evidenceIds?.length;
      valuesByKey.set(segment.key, [{ value: included ? canonicalV5Side(aiResult.sideDecision, aiResult.sideDecision.side, true) : '',
        selection: included ? 'OPTIONAL_SELECTED' : 'OPTIONAL_OMITTED', evidenceVerified: Boolean(included),
        evidenceIds: aiResult.sideDecision?.evidenceIds || [], removable: false }]);
    }
  }
  const deterministicPartValue = normalizeText(ruleResolution?.deterministicTitlePart?.value);
  let deterministicPartBinding = null;
  if (deterministicPartValue) {
    const partSegment = configured.find(segment => segmentRole(segment) === 'part' && segment?.kind !== 'literal');
    const key = normalizeText(partSegment?.key);
    if (key) {
      const previous = valuesByKey.get(key)?.[0] || {};
      valuesByKey.set(key, [{
        ...previous,
        value: deterministicPartValue,
        selection: 'REQUIRED',
        evidenceVerified: true,
        evidenceIds: previous.evidenceIds || [],
        removable: false,
        retentionPriority: 100
      }]);
      deterministicPartBinding = {
        key,
        previousValue: normalizeText(previous.value),
        value: deterministicPartValue,
        source: normalizeText(ruleResolution?.deterministicTitlePart?.source) || null
      };
    }
  }

  for (const [key, count] of expectedCounts) {
    if (key === 'sku') continue;
    const actualCount = valuesByKey.get(key)?.length || 0;
    const requiredCount = requiredCounts.get(key) || 0;
    if (actualCount < requiredCount || actualCount > count) {
      errors.push(`AI returned ${actualCount} values for configured segment ${key}; expected between ${requiredCount} and ${count}.`);
    }
  }
  if ((valuesByKey.get('sku')?.length || 0) > 1) {
    errors.push('AI returned the SKU segment more than once.');
  }
  if (convertedFromRetain) {
    for (const segment of configured.filter(item => item?.optional !== true && item?.kind !== 'literal' &&
      normalizeText(item?.key) !== 'sku')) {
      const key = normalizeText(segment?.key);
      const entry = valuesByKey.get(key)?.[0];
      if (entry && entry.evidenceVerified !== true) {
        errors.push(`AI returned an unverified required configured segment ${key} for retained-title repair.`);
      }
    }
  }

  const sku = normalizeText(sourceResolution?.resolved?.fields?.sku?.resolvedValue ||
    sourceResolution?.normalized?.fields?.sku?.value || ruleResolution?.listingContext?.sku).replace(/^#+/, '');
  const prefix = normalizeText(ruleResolution?.listingContext?.ipnPrefix || ruleResolution?.prefixRule?.normalizedPrefix);
  const skuSuffix = sku ? `${prefix === '257' ? '#' : ''}${sku}` : '';
  const bodySegments = [];
  const assembledSegments = [];
  const terminologyReplacements = [];
  const omittedAsDuplicate = [];
  const normalizedOverlaps = [];
  let assembledMake = '';

  for (const segment of configured) {
    const key = normalizeText(segment?.key);
    if (!key || key === 'sku') continue;
    const suppliedEntry = valuesByKey.get(key)?.shift();
    const supplied = suppliedEntry?.value;
    if (segment.optional === true && (supplied === undefined || !normalizeText(supplied) ||
        suppliedEntry?.selection === 'OPTIONAL_OMITTED')) {
      assembledSegments.push({ ...suppliedEntry, key, value: '', optional: true });
      continue;
    }
    const aiValue = segment.kind === 'literal'
      ? normalizeText(segment.label)
      : removeSkuToken(supplied, sku);
    let value = aiValue;
    const role = segmentRole(segment);
    if (role === 'model' && assembledMake) {
      const normalizedModel = removeRepeatedMakePrefix(value, assembledMake);
      if (normalizedModel !== value) {
        value = normalizedModel;
        normalizedOverlaps.push(key);
      }
    }
    if (!['year', 'make', 'model'].includes(role)) {
      value = applyConfiguredTerminology(value, ruleResolution?.terminologyRules || [], terminologyReplacements);
      if (suppliedEntry?.contentUnits?.length && segment.kind !== 'literal' && role !== 'side') {
        // Join an exact configured source phrase spanning adjacent units before
        // replacement, keeping its evidence and preservation requirements.
        const units = suppliedEntry.contentUnits;
        const unitsMatchValue = normalizeText(units.map(unit => unit.text).join(' ')) === aiValue;
        for (const entry of ruleResolution.terminologyRules || []) {
          const rule = entry.rule || entry;
          if (rule.action !== 'replace') continue;
          for (let start = 0; start < units.length; start++) {
            for (let end = start + 1; end < units.length; end++) {
              const group = units.slice(start, end + 1);
              const phrase = normalizeText(group.map(unit => unit.text).join(' '));
              if (phrase.toLowerCase() !== normalizeText(rule.sourceTerm).toLowerCase()) continue;
              units.splice(start, group.length, { ...group[0], text: phrase, shortText: '',
                required: group.some(unit => unit.required),
                retentionPriority: Math.max(...group.map(unit => unit.retentionPriority)),
                evidenceIds: [...new Set(group.flatMap(unit => unit.evidenceIds || []))] });
              break;
            }
          }
        }
        suppliedEntry.contentUnits = suppliedEntry.contentUnits.map(unit => {
          let rendered = applyConfiguredTerminology(removeSkuToken(unit.text, sku), ruleResolution.terminologyRules || []);
          const shorter = applyConfiguredTerminology(unit.shortText, ruleResolution.terminologyRules || []);
          const aliases = (ruleResolution.terminologyRules || []).filter(rule => rule.action === 'replace' &&
            normalizeText(rule.replacementTerm).toLowerCase() === shorter.toLowerCase());
          if (shorter && rendered.toLowerCase() !== shorter.toLowerCase() && aliases.length &&
              sameRenderingInvariants(rendered, shorter) &&
              requiredPhrases(rendered).every(phrase => represents(shorter, phrase))) {
            const words = new Set(aliases.flatMap(rule => `${rule.sourceTerm} ${rule.replacementTerm}`.toLowerCase().match(/[a-z0-9]+/g) || []));
            const remainder = rendered.toLowerCase().split(shorter.toLowerCase()).join(' ');
            if ((remainder.match(/[a-z0-9]+/g) || []).every(word => words.has(word))) rendered = shorter;
          }
          return { ...unit, text: rendered };
        });
        if (unitsMatchValue) value = normalizeText(suppliedEntry.contentUnits.map(unit => unit.text).filter(Boolean).join(' '));
      }
    }
    if (role === 'side') {
      value = canonicalV5Side(aiResult.sideDecision, value, suppliedEntry?.evidenceVerified === true);
    }
    let omittedDuplicate = false;
    if (value && bodySegments.some(existing => containsWholeValue(existing, value) && sameRenderingInvariants(existing, value))) {
      value = '';
      if (suppliedEntry) suppliedEntry.selection = 'OPTIONAL_OMITTED';
      omittedAsDuplicate.push(key);
      omittedDuplicate = true;
    }
    if (segment.optional !== true && supplied !== undefined && !value && !omittedDuplicate) {
      errors.push(`AI returned an empty required configured segment ${key}.`);
    }
    if (value) bodySegments.push(value);
    if (role === 'make' && value) assembledMake = value;
    assembledSegments.push({
      ...suppliedEntry,
      key,
      value,
      optional: segment.optional === true,
      ...(segment.optional === true && isManufacturerPartNumberSegment(segment)
        ? { removable: true, retentionPriority: -100 }
        : {})
    });
  }
  // Deduplicate complete normalized units, not arbitrary repeated words. Keep
  // identity and literals intact; a required fact may move only when it remains
  // explicitly represented in another unit or the verified canonical Side field.
  const sideValue = assembledSegments.find(item => segmentRole(configured.find(s => s.key === item.key)) === 'side')?.value;
  const runtimeIdentity = assembledSegments.filter(item =>
    ['year', 'make', 'model'].includes(segmentRole(configured.find(s => s.key === item.key))))
    .map(item => item.value).filter(Boolean).join(' ');
  const seenUnits = [];
  const eligible = assembledSegments.filter(item => {
    const spec = configured.find(s => s.key === item.key);
    return spec?.kind !== 'literal' && !['year', 'make', 'model', 'side'].includes(segmentRole(spec)) &&
      item.contentUnits?.length && normalizeText(item.contentUnits.map(unit => unit.text).join(' ')) === item.value &&
      !(segmentRole(spec) === 'part' && deterministicPartValue);
  });
  const units = eligible.flatMap(segment => segment.contentUnits.map(unit => ({ segment, unit })))
    .sort((a, b) => b.unit.text.length - a.unit.text.length);
  for (const { segment, unit } of units) {
    if (unit.text && runtimeIdentity && isRuntimeIdentityOnly(unit.text, runtimeIdentity)) {
      unit.text = '';
      normalizedOverlaps.push(segment.key);
      continue;
    }
    if (unit.text && sideValue && aiResult.sideDecision?.disposition === 'INCLUDED' &&
        aiResult.sideDecision?.evidenceIds?.length) {
      const withoutSide = removeCanonicalSideAliases(unit.text, sideValue);
      if (withoutSide !== unit.text) {
        unit.text = withoutSide;
        normalizedOverlaps.push(segment.key);
        if (!unit.text) continue;
      }
    }
    const repeatedSide = sideValue && /^(driver|passenger|left|right|lh|rh)$/i.test(unit.text) &&
      containsWholeValue(sideValue, unit.text) && aiResult.sideDecision?.disposition === 'INCLUDED' &&
      aiResult.sideDecision?.evidenceIds?.length;
    if (unit.text && (repeatedSide || seenUnits.some(other => containsWholeValue(other, unit.text) &&
        sameRenderingInvariants(other, unit.text)))) {
      const remaining = segment.contentUnits.filter(other => other !== unit && other.text);
      if (remaining.length || segment.optional) {
        unit.text = '';
        normalizedOverlaps.push(segment.key);
      }
    } else if (unit.text) seenUnits.push(unit.text);
  }
  for (const segment of eligible) segment.value = normalizeText(segment.contentUnits.map(unit => unit.text).filter(Boolean).join(' '));
  bodySegments.splice(0, bodySegments.length, ...assembledSegments.map(item => item.value).filter(Boolean));
  if (skuSuffix) assembledSegments.push({ key: 'sku', value: skuSuffix, optional: false,
    selection: 'REQUIRED', evidenceVerified: true, evidenceIds: [], removable: false, retentionPriority: 100 });

  let assembledTitle = normalizeText([...bodySegments, skuSuffix].filter(Boolean).join(' '));
  const preTrimTitle = assembledTitle;
  const preTrimCharacterCount = assembledTitle.length;

  if (errors.length) {
    const existingTitle = normalizeText(sourceResolution?.normalized?.fields?.existingTitle?.value ||
      sourceResolution?.resolved?.fields?.title?.resolvedValue);
    return {
      ...aiResult,
      generatedTitle: existingTitle,
      titleStructureAssembly: {
        status: 'invalid',
        structureId: selected.id || null,
        reviewDraftSource: existingTitle ? 'existing-title' : null,
        omittedAsDuplicate,
        normalizedOverlaps,
        terminologyReplacements,
        vehicleBindings,
        deterministicPartBinding,
        qualifierRepairs,
        errors
      }
    };
  }

  const renderUnits = segment => normalizeText(segment.contentUnits.map(unit => unit.text).filter(Boolean).join(' '));
  const omittedForLength = [];
  const lengthAdjustments = [];
  const optionalBudgetDecisions = [];
  const optionalCandidates = assembledSegments.flatMap((segment, segmentIndex) => {
    const configuration = configured.find(item => item.key === segment.key);
    const role = segmentRole(configuration);
    if (!segment.contentUnits?.length || configuration?.kind === 'literal' ||
        ['year', 'make', 'model', 'side'].includes(role) || segment.key === 'sku' ||
        (role === 'part' && deterministicPartValue) || renderUnits(segment) !== segment.value ||
        segment.evidenceVerified !== true) return [];
    return segment.contentUnits.map((unit, unitIndex) => ({ segment, unit, segmentIndex, unitIndex,
      originalText: unit.text,
      classPriority: removalRank(isManufacturerPartNumberSegment(configuration) ? 'mpn' : unit.removalClass,
        ruleResolution.systemRules || []) ?? 0 })).filter(({ unit }) => unit.text && unit.required === false &&
        Array.isArray(unit.evidenceIds) && unit.evidenceIds.length &&
        !requiredPhrases(unit.text).length &&
        !(ruleResolution.restrictedTerms?.rules || []).some(rule => rule.ruleType === 'must-preserve' &&
          containsWholeValue(unit.text, rule.term)));
  }).sort((left, right) =>
    right.classPriority - left.classPriority ||
    Number(right.unit.presentInSourceTitle === true) - Number(left.unit.presentInSourceTitle === true) ||
    right.unit.retentionPriority - left.unit.retentionPriority ||
    left.segmentIndex - right.segmentIndex || left.unitIndex - right.unitIndex);

  if (optionalCandidates.length) {
    for (const { segment, unit } of optionalCandidates) {
      unit.text = '';
      segment.value = renderUnits(segment);
      if (!segment.value) segment.selection = 'OPTIONAL_OMITTED';
    }
    assembledTitle = normalizeText(assembledSegments.map(item => item.value).filter(Boolean).join(' '));
    for (const candidate of optionalCandidates) {
      const { segment, unit, originalText } = candidate;
      if (unit.independentlyVerified === false) {
        optionalBudgetDecisions.push({ key: segment.key, text: originalText, decision: 'excluded-unverified',
          presentInSourceTitle: unit.presentInSourceTitle === true, evidenceIds: unit.evidenceIds || [],
          retentionPriority: unit.retentionPriority, classPriority: candidate.classPriority,
          characterCount: assembledTitle.length });
        continue;
      }
      unit.text = originalText;
      segment.value = renderUnits(segment);
      const proposedTitle = normalizeText(assembledSegments.map(item => item.value).filter(Boolean).join(' '));
      if (proposedTitle.length <= 80) {
        assembledTitle = proposedTitle;
        segment.selection = 'OPTIONAL_SELECTED';
        optionalBudgetDecisions.push({ key: segment.key, text: originalText, decision: 'included',
          presentInSourceTitle: unit.presentInSourceTitle === true, evidenceIds: unit.evidenceIds || [],
          retentionPriority: unit.retentionPriority, classPriority: candidate.classPriority,
          proposedCharacterCount: proposedTitle.length, characterCount: assembledTitle.length });
      } else {
        unit.text = '';
        segment.value = renderUnits(segment);
        if (!segment.value) segment.selection = 'OPTIONAL_OMITTED';
        if (!omittedForLength.includes(segment.key)) omittedForLength.push(segment.key);
        lengthAdjustments.push({ key: segment.key, removedText: originalText,
          previousLength: proposedTitle.length, finalLength: assembledTitle.length });
        optionalBudgetDecisions.push({ key: segment.key, text: originalText, decision: 'omitted-for-budget',
          presentInSourceTitle: unit.presentInSourceTitle === true, evidenceIds: unit.evidenceIds || [],
          retentionPriority: unit.retentionPriority, classPriority: candidate.classPriority,
          proposedCharacterCount: proposedTitle.length,
          characterCount: assembledTitle.length });
      }
    }
  }
  const unitCandidates = assembledSegments.flatMap(segment => {
    const configuration = configured.find(item => item.key === segment.key);
    const role = segmentRole(configuration);
    if (!segment.contentUnits?.length || configuration?.kind === 'literal' ||
        ['year', 'make', 'model', 'side'].includes(role) || segment.key === 'sku' ||
        (role === 'part' && deterministicPartValue)) return [];
    // Unit removal is allowed only when the AI's units exactly render this segment.
    if (renderUnits(segment) !== segment.value) return [];
    return segment.contentUnits.filter(unit => unit.text && unit.required === false &&
      !requiredPhrases(unit.text).length &&
      !(ruleResolution.restrictedTerms?.rules || []).some(rule => rule.ruleType === 'must-preserve' &&
        containsWholeValue(unit.text, rule.term)))
      .map(unit => {
        const category = isManufacturerPartNumberSegment(configuration) ? 'mpn' : unit.removalClass;
        const rank = removalRank(category, ruleResolution.systemRules || []);
        return { segment, unit, priority: rank === null
          ? (isManufacturerPartNumberSegment(configuration) ? -100 : unit.retentionPriority)
          : rank * 1000 + unit.retentionPriority };
      });
  }).sort((left, right) => left.priority - right.priority);
  for (const { segment, unit } of unitCandidates) {
    if (assembledTitle.length <= 80) break;
    if (!segment.optional && !segment.contentUnits.some(other => other !== unit && other.text)) continue;
    const previousLength = assembledTitle.length;
    const removedText = unit.text;
    unit.text = '';
    segment.value = renderUnits(segment);
    segment.selection = segment.value ? segment.selection : 'OPTIONAL_OMITTED';
    assembledTitle = normalizeText(assembledSegments.map(item => item.value).filter(Boolean).join(' '));
    lengthAdjustments.push({ key: segment.key, removedText, previousLength, finalLength: assembledTitle.length });
  }
  const compactedSegments = [];
  for (const segment of assembledSegments) {
    if (assembledTitle.length <= 80) break;
    const configuration = configured.find(item => item.key === segment.key);
    if (configuration?.kind === 'literal' || ['year', 'make', 'model', 'side'].includes(segmentRole(configuration)) ||
        segment.key === 'sku' || (segmentRole(configuration) === 'part' && deterministicPartValue) ||
        !segment.contentUnits?.length || renderUnits(segment) !== segment.value) continue;
    for (const unit of segment.contentUnits) {
      if (assembledTitle.length <= 80) break;
      const shorter = applyConfiguredTerminology(removeSkuToken(unit.shortText, sku), ruleResolution.terminologyRules || []);
      if (!shorter || !unit.text || shorter.length >= unit.text.length || !sameRenderingInvariants(unit.text, shorter) ||
          (ruleResolution.restrictedTerms?.rules || []).some(rule => rule.ruleType === 'must-preserve' &&
            containsWholeValue(unit.text, rule.term) && !containsWholeValue(shorter, rule.term))) continue;
      const previousValue = unit.text;
      if (unit.required === true && segmentRole(configuration) === 'part' && productDecision?.resolved === true &&
          normalizeText(productDecision.part) && !represents(shorter, productDecision.part)) continue;
      unit.text = shorter;
      segment.value = renderUnits(segment);
      assembledTitle = normalizeText(assembledSegments.map(item => item.value).filter(Boolean).join(' '));
      compactedSegments.push({ key: segment.key, previousValue, value: shorter, equivalenceAuthority: 'ai', literalInvariantsPreserved: true });
    }
  }
  for (const segment of assembledSegments) {
    if (assembledTitle.length <= 80) break;
    const configuration = configured.find(item => normalizeText(item.key) === segment.key);
    const compact = applyConfiguredTerminology(normalizeText(segment.compactValue), ruleResolution.terminologyRules || []);
    if (!compact || !segment.evidenceVerified || configuration?.kind === 'literal' ||
        ['year', 'make', 'model', 'side'].includes(segmentRole(configuration)) || segment.key === 'sku' ||
        isManufacturerPartNumberSegment(configuration) ||
        (segmentRole(configuration) === 'part' && deterministicPartValue) ||
        compact.length >= segment.value.length || !sameRenderingInvariants(segment.value, compact)) continue;
    const protectedTerms = (ruleResolution?.restrictedTerms?.rules || []).filter(rule =>
      rule.ruleType === 'must-preserve' && containsWholeValue(segment.value, rule.term));
    if (protectedTerms.some(rule => !containsWholeValue(compact, rule.term))) continue;
    if (requiredPhrases(segment.value).some(phrase => !represents(compact, phrase))) continue;
    if ((segment.contentUnits || []).some(unit => unit.required && unit.text && !represents(compact, unit.text))) continue;
    compactedSegments.push({ key: segment.key, previousValue: segment.value, value: compact });
    segment.value = compact;
    assembledTitle = normalizeText(assembledSegments.map(item => item.value).filter(Boolean).join(' '));
  }
  if (assembledTitle.length > 80) {
    const removable = assembledSegments
      .filter(segment => segment.optional === true && segment.selection === 'OPTIONAL_SELECTED' &&
        segment.removable === true && segment.value && !segment.contentUnits?.length)
      .sort((left, right) => left.retentionPriority - right.retentionPriority);
    for (const segment of removable) {
      const materialValue = normalizeText(requiredPhrases(segment.value).join(' '));
      if (materialValue.length >= segment.value.length) continue;
      segment.value = materialValue;
      segment.selection = materialValue ? 'OPTIONAL_SELECTED' : 'OPTIONAL_OMITTED';
      if (materialValue) segment.removable = false;
      omittedForLength.push(segment.key);
      assembledTitle = normalizeText(assembledSegments.map(item => item.value).filter(Boolean).join(' '));
      if (assembledTitle.length <= 80) break;
    }
  }

  const selectedEvidence = assembledSegments
    .filter(segment => segment.value && segment.evidenceIds?.length)
    .map(segment => ({ key: segment.key, evidenceIds: segment.evidenceIds }));
  const omittedSegments = [
    ...omittedAsDuplicate.map(key => ({ key, reason: 'duplicate' })),
    ...omittedForLength.map(key => ({ key, reason: 'length' }))
  ];

  return {
    ...aiResult,
    generatedTitle: assembledTitle,
    titleSegments: assembledSegments,
    titleStructureAssembly: {
      status: 'assembled',
      renderingContractVersion: 3,
      selectedFacts: assembledSegments.filter(segment => segment.value).flatMap(segment => {
        const units = segment.contentUnits?.length && normalizeText(segment.contentUnits.map(unit => unit.text).filter(Boolean).join(' ')) === segment.value
          ? segment.contentUnits.filter(unit => unit.text) : [{ text: segment.value, required: !segment.optional,
            evidenceIds: segment.evidenceIds || [] }];
        return units.map((unit, index) => ({ factId: `${segment.key}:${index + 1}`, segmentKey: segment.key,
          text: unit.text, required: unit.required === true, evidenceIds: unit.evidenceIds || [] }));
      }),
      structureId: selected.id || null,
      retainedExistingTitle: false,
      convertedFromRetain,
      retentionRepairReasons,
      omittedForLength,
      lengthAdjustments,
      compactedSegments,
      safeRemovedTerms,
      omittedAsDuplicate,
      omittedSegments,
      normalizedOverlaps,
      terminologyReplacements,
      vehicleBindings,
      productBinding,
      deterministicPartBinding,
      qualifierRepairs,
      relocatedQualifiers,
      selectedEvidence,
      preTrimTitle,
      preTrimCharacterCount,
      finalCharacterCount: assembledTitle.length,
      optionalBudgetDecisions,
      errors: []
    }
  };
}

module.exports = { assembleTitleFromConfiguredSegments, applyConfiguredTerminology, resolveTerminologyRenderingRules };

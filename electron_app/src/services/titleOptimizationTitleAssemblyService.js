function normalizeText(value) {
  return value == null ? '' : String(value).replace(/\s+/g, ' ').trim();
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
  return null;
}

function removeRepeatedMakePrefix(model, make) {
  const modelText = normalizeText(model);
  const makeText = normalizeText(make);
  if (!modelText || !makeText || modelText.length <= makeText.length) return modelText;
  if (modelText.slice(0, makeText.length).toLocaleLowerCase('en-US') !== makeText.toLocaleLowerCase('en-US')) return modelText;
  if (!/^\s+/.test(modelText.slice(makeText.length))) return modelText;
  return normalizeText(modelText.slice(makeText.length));
}

function applyConfiguredTerminology(value, rules = [], replacements = []) {
  let output = normalizeText(value);
  for (const entry of rules) {
    const rule = entry?.rule || entry || {};
    if (normalizeText(rule.action).toLowerCase() !== 'replace') continue;
    const sourceTerm = normalizeText(rule.sourceTerm);
    const replacementTerm = normalizeText(rule.replacementTerm);
    if (!sourceTerm || !replacementTerm || !containsWholeValue(output, sourceTerm)) continue;
    const escaped = sourceTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    output = normalizeText(output.replace(new RegExp(`(^|[^a-z0-9])(${escaped})(?=$|[^a-z0-9])`, 'ig'),
      (match, prefix) => `${prefix}${replacementTerm}`));
    output = output.split(' ').filter((word, index, words) =>
      index === 0 || word.toLowerCase() !== words[index - 1].toLowerCase()).join(' ');
    replacements.push({ ruleId: normalizeText(rule.id) || null, sourceTerm, replacementTerm });
  }
  return output;
}

function assembleTitleFromConfiguredSegments(aiResult = {}, ruleResolution = {}, sourceResolution = {}) {
  const selected = ruleResolution?.titleStructure?.selected;
  const configured = Array.isArray(selected?.segments) ? selected.segments : [];
  if (!configured.length) return aiResult;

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

  const errors = [];
  const entries = Array.isArray(aiResult.titleSegments) ? aiResult.titleSegments : [];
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
      value: normalizeText(entry?.value),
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

  // The AI selects one supported application in vehicleDecision. Once selected, that
  // tuple is canonical for configured Year/Make/Model fields; separate title segment
  // wording must not contradict it or accidentally place Model text in Make.
  const vehicleDecision = aiResult?.vehicleDecision;
  const vehicleBindings = [];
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
    }
    if (segment.optional === true && suppliedEntry?.selection === 'OPTIONAL_SELECTED' && value &&
        bodySegments.some(existing => containsWholeValue(existing, value))) {
      value = '';
      suppliedEntry.selection = 'OPTIONAL_OMITTED';
      omittedAsDuplicate.push(key);
    }
    if (segment.optional !== true && supplied !== undefined && !value) {
      errors.push(`AI returned an empty required configured segment ${key}.`);
    }
    if (value) bodySegments.push(value);
    if (role === 'make' && value) assembledMake = value;
    assembledSegments.push({ ...suppliedEntry, key, value, optional: segment.optional === true });
  }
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
        errors
      }
    };
  }

  const omittedForLength = [];
  if (assembledTitle.length > 80) {
    const removable = assembledSegments
      .filter(segment => segment.optional === true && segment.selection === 'OPTIONAL_SELECTED' &&
        segment.removable === true && segment.value)
      .sort((left, right) => left.retentionPriority - right.retentionPriority);
    for (const segment of removable) {
      segment.value = '';
      segment.selection = 'OPTIONAL_OMITTED';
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
      structureId: selected.id || null,
      retainedExistingTitle: false,
      convertedFromRetain,
      retentionRepairReasons,
      omittedForLength,
      omittedAsDuplicate,
      omittedSegments,
      normalizedOverlaps,
      terminologyReplacements,
      vehicleBindings,
      deterministicPartBinding,
      selectedEvidence,
      preTrimTitle,
      preTrimCharacterCount,
      finalCharacterCount: assembledTitle.length,
      errors: []
    }
  };
}

module.exports = { assembleTitleFromConfiguredSegments };

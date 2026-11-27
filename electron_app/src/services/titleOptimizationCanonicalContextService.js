function text(value) {
  if (Array.isArray(value)) return text(value[0]);
  return value == null ? '' : String(value).replace(/\s+/g, ' ').trim();
}

function ids(items) {
  return (items || []).map(item => text(item?.id || item?.rule?.id)).filter(Boolean);
}

function yearScope(start, end) {
  if (!Number.isInteger(Number(start)) || !Number.isInteger(Number(end))) return '';
  return Number(start) === Number(end) ? String(start) : `${start}-${end}`;
}

function scopeCovered(scope, applications) {
  const match = text(scope).match(/^((?:19|20)\d{2})(?:-((?:19|20)\d{2}))?$/);
  if (!match) return false;
  const start = Number(match[1]);
  const end = Number(match[2] || match[1]);
  const ranges = applications.map(item => ({ start: Number(item?.startYear), end: Number(item?.endYear) }))
    .filter(item => Number.isInteger(item.start) && Number.isInteger(item.end))
    .sort((a, b) => a.start - b.start || a.end - b.end);
  let covered = start - 1;
  for (const range of ranges) {
    if (range.end < start || range.start > covered + 1) continue;
    covered = Math.max(covered, range.end);
    if (covered >= end) return true;
  }
  return false;
}

function resolvedField(listingResolution, key, conflicts) {
  const field = listingResolution?.resolved?.fields?.[key] || {};
  const value = text(field.resolvedValue);
  const conflict = conflicts.find(item => text(item?.field) === key);
  const winner = (field.candidates || []).find(item => item.source === field.resolvedSource && text(item.value).toLowerCase() === value.toLowerCase());
  const resolvedAlternatives = conflict && Number.isFinite(winner?.priority) &&
    (conflict.conflicts || []).length > 0 && (conflict.conflicts || []).every(item =>
      Number.isFinite(item.priority) && item.priority > winner.priority);
  return {
    state: conflict ? resolvedAlternatives ? 'RESOLVED_WITH_ALTERNATIVES' : 'CONFLICTING' : value ? 'VERIFIED' : 'UNAVAILABLE',
    value: value || null,
    source: text(field.resolvedSource) || null,
    conflict: conflict || null
  };
}

function advertisedMakeHint(existingTitle, advertisedModel) {
  const title = text(existingTitle);
  const model = text(advertisedModel);
  if (!title || !model) return '';
  const modelIndex = title.toLocaleLowerCase('en-US').indexOf(model.toLocaleLowerCase('en-US'));
  if (modelIndex < 0) return '';
  const prefix = title.slice(0, modelIndex).trim();
  const year = [...prefix.matchAll(/\b(?:19|20)\d{2}(?:\s*-\s*(?:19|20)\d{2})?\b/g)].at(-1);
  if (!year) return '';
  const candidate = text(prefix.slice((year.index || 0) + year[0].length))
    .replace(/^fits\s+/i, '');
  if (!candidate || candidate.split(/\s+/).length > 3 ||
      /\b(?:engine|transmission|module|switch|mirror|light|lamp|visor|motor|pump|door|seat|belt|wiper)\b/i.test(candidate)) {
    return '';
  }
  return candidate;
}

function buildCanonicalListingContext({ listingResolution = {}, ruleResolution = {},
  titleFitmentCandidates = {} } = {}) {
  const conflicts = Array.isArray(listingResolution?.resolved?.conflicts)
    ? listingResolution.resolved.conflicts : [];
  const fieldKeys = ['year', 'brandMake', 'model', 'part', 'side', 'manufacturerPartNumber', 'sku'];
  const fields = Object.fromEntries(fieldKeys.map(key => [key, resolvedField(listingResolution, key, conflicts)]));
  const advertisedYear = text(titleFitmentCandidates?.advertisedYearScope?.yearRange);
  const advertisedScopes = titleFitmentCandidates?.advertisedYearScope?.ranges || [];
  const advertisedModel = text(titleFitmentCandidates?.advertisedApplicationHint?.modelText);
  const existingTitle = text(listingResolution?.normalized?.fields?.existingTitle?.value ||
    listingResolution?.resolved?.fields?.title?.resolvedValue);
  const advertisedMake = advertisedMakeHint(existingTitle, advertisedModel);
  const eligible = titleFitmentCandidates?.eligibleCandidates || [];
  const yearRange = advertisedYear || (advertisedScopes.length ? null : fields.year.value);
  const candidateYearScopes = eligible.map(item => yearScope(item?.startYear, item?.endYear)).filter(Boolean);
  const advertisedScopeSupported = Boolean(advertisedYear && scopeCovered(advertisedYear, eligible));
  const fallbackYearScope = eligible.length === 0 && /^((?:19|20)\d{2})(?:-((?:19|20)\d{2}))?$/.test(text(yearRange))
    ? text(yearRange) : '';
  const allowedYearScopes = [...new Set([
    ...advertisedScopes,
    ...(advertisedScopeSupported ? [advertisedYear] : []),
    ...candidateYearScopes,
    ...(fallbackYearScope ? [fallbackYearScope] : [])
  ])];

  return {
    contractVersion: 1,
    policy: {
      preserveSupportedAdvertisedScope: true,
      vehicleIdentityIsAtomic: true,
      widerCompatibilityDoesNotAuthorizeWidening: true
    },
    existingTitle: existingTitle || null,
    vehicle: {
      advertisedYearScopes: advertisedScopes,
      requiresApplicationResolution: titleFitmentCandidates?.advertisedYearScope?.requiresApplicationResolution === true,
      advertisedYearScope: {
        state: advertisedScopes.length > 1 ? 'AMBIGUOUS' : advertisedScopeSupported ? 'VERIFIED' : advertisedYear ? eligible.length ? 'UNSUPPORTED' : 'ADVERTISED' : 'UNAVAILABLE',
        value: advertisedYear || null,
        supportingApplicationIds: advertisedScopeSupported ? eligible.map(item => text(item.id)).filter(Boolean) : [],
        source: text(titleFitmentCandidates?.advertisedYearScope?.source) || null
      },
      advertisedModelHint: advertisedModel || null,
      advertisedMakeHint: advertisedMake || null,
      sourceFields: {
        year: yearRange || null,
        make: fields.brandMake.value,
        model: fields.model.value || advertisedModel || null
      },
      selectionPolicy: 'RESOLVE_ONE_ATOMIC_TUPLE_FROM_ONE_ADVERTISED_APPLICATION',
      allowedYearScopes,
      preferredYearScope: advertisedScopeSupported ? advertisedYear : fallbackYearScope || null,
      eligibleApplicationIds: eligible.map(item => text(item?.id)).filter(Boolean),
      eligibleApplications: eligible.map(item => ({
        id: text(item?.id), startYear: item?.startYear ?? null, endYear: item?.endYear ?? null,
        evidence: text(item?.evidence), sourceRowIds: (item?.sourceRows || []).map(row => text(row?.id)).filter(Boolean)
      }))
    },
    product: { part: fields.part },
    fields,
    sku: fields.sku,
    conflicts,
    selectedStructure: ruleResolution?.titleStructure?.selected || null,
    applicableRuleIds: {
      titleStructure: ids(ruleResolution?.titleStructure?.selected ? [ruleResolution.titleStructure.selected] : []),
      terminology: ids(ruleResolution?.terminologyRules),
      synonyms: ids(ruleResolution?.synonyms?.rules || ruleResolution?.synonyms),
      prefix: ids(ruleResolution?.prefixRule ? [ruleResolution.prefixRule] : []),
      category: ids(ruleResolution?.categoryRules),
      restrictedTerms: ids(ruleResolution?.restrictedTerms?.rules ||
        Object.values(ruleResolution?.restrictedTerms?.groups || {}).flat()),
      systemRules: ids(ruleResolution?.systemRules),
      flagReasons: ids(ruleResolution?.flagReasons)
    }
  };
}

module.exports = { buildCanonicalListingContext };

function text(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function citationText(value) {
  let citation = text(value);
  const wrappers = { '"': '"', "'": "'", '`': '`', '\u201c': '\u201d', '\u2018': '\u2019' };
  while (citation.length > 1 && wrappers[citation[0]] === citation[citation.length - 1]) {
    citation = citation.slice(1, -1).trim();
  }
  return citation;
}

function contains(value, term) {
  const escaped = text(term).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return Boolean(escaped && new RegExp(`(^|[^a-z0-9])${escaped}(?=$|[^a-z0-9])`, 'i').test(value));
}

function containsModel(value, model) {
  const normalize = input => text(input).toLowerCase()
    .replace(/([a-z])(?=\d)|([0-9])(?=[a-z])/g, '$1$2 ')
    .replace(/[^a-z0-9]+/g, ' ').trim();
  const haystack = ` ${normalize(value)} `;
  const needle = normalize(model);
  return Boolean(needle && haystack.includes(` ${needle} `));
}

function parseApplicationRanges(value) {
  return citationText(value).split(/;|\n/).map(clause => {
    const evidence = text(clause).replace(/^Fits\s+/i, '');
    const match = evidence.match(/^((?:19|20)\d{2})(?:\s*-\s*((?:19|20)\d{2}))?\b/i);
    if (!match) return null;
    return {
      start: Number(match[1]),
      end: Number(match[2] || match[1]),
      evidence
    };
  }).filter(Boolean);
}

function applicationsCoverRange(citation, make, model, start, end) {
  const matches = parseApplicationRanges(citation)
    .filter(item => contains(item.evidence, make) && containsModel(item.evidence, model))
    .sort((a, b) => a.start - b.start || a.end - b.end);
  let coveredThrough = null;
  for (const application of matches) {
    if (application.end < start || application.start > end) continue;
    if (coveredThrough === null) {
      if (application.start > start) return false;
      coveredThrough = application.end;
    } else if (application.start <= coveredThrough + 1) {
      coveredThrough = Math.max(coveredThrough, application.end);
    }
    if (coveredThrough >= end) return true;
  }
  return false;
}

function completeApplicationRange(citation, make, model, selectedStart, selectedEnd) {
  const matches = parseApplicationRanges(citation)
    .filter(item => contains(item.evidence, make) && containsModel(item.evidence, model))
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const groups = [];
  for (const application of matches) {
    const current = groups[groups.length - 1];
    if (!current || application.start > current.end + 1) {
      groups.push({ start: application.start, end: application.end });
    } else {
      current.end = Math.max(current.end, application.end);
    }
  }
  return groups.find(group => group.start <= selectedStart && group.end >= selectedEnd) || null;
}

function sourceContainsCitation(sourceEvidence, citation) {
  const source = text(sourceEvidence).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const selected = text(citation).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return Boolean(source && selected && source.includes(selected));
}

function rangesCoverRange(applications, start, end) {
  const ranges = applications.map(item => ({
    start: Number(item?.startYear ?? text(item?.evidence).match(/^((?:19|20)\d{2})/)?.[1]),
    end: Number(item?.endYear ?? text(item?.evidence).match(/^((?:19|20)\d{2})(?:-((?:19|20)\d{2}))?/)?.[2] ??
      text(item?.evidence).match(/^((?:19|20)\d{2})/)?.[1])
  })).filter(item => Number.isInteger(item.start) && Number.isInteger(item.end))
    .sort((a, b) => a.start - b.start || a.end - b.end);
  let coveredThrough = null;
  for (const range of ranges) {
    if (range.end < start || range.start > end) continue;
    if (coveredThrough === null) {
      if (range.start > start) return false;
      coveredThrough = range.end;
    } else if (range.start <= coveredThrough + 1) {
      coveredThrough = Math.max(coveredThrough, range.end);
    }
    if (coveredThrough >= end) return true;
  }
  return false;
}

function compositeModelSupported(value, model) {
  if (containsModel(value, model)) return true;
  const tokens = text(model).toLowerCase().match(/[a-z]+\d+[a-z]*|\d+[a-z]+|[a-z]{2,}|\d+/g) || [];
  return tokens.length > 1 && tokens.every(token => containsModel(value, token));
}

function semicolonValues(value) {
  return citationText(value).split(';').map(text).filter(Boolean);
}

function sourceReferences(value) {
  return citationText(value).split(/\s*(?:;|\s+\+\s+)\s*/).map(text).filter(Boolean);
}

function resolveVehicleDecision(decision, promptArtifact, title) {
  const reject = (failureCode, failureMessage) => ({ verified: false, decision: decision || null,
    failureCode, failureMessage });
  if (decision?.resolved !== true) return reject('UNRESOLVED_DECISION', 'AI did not resolve a supported vehicle application.');
  const { make, model, yearRange, source, evidence } = decision;
  const supplied = promptArtifact?.userPayload?.resolvedListing?.categoryPriorityEvidenceSources || [];
  const fitmentSelection = promptArtifact?.userPayload?.resolvedListing?.titleFitmentCandidates;
  const titleCandidates = Array.isArray(fitmentSelection?.eligibleCandidates)
    ? fitmentSelection.eligibleCandidates
    : fitmentSelection?.candidates || [];
  const hasParsedFitmentCandidates = Array.isArray(fitmentSelection?.candidates) && fitmentSelection.candidates.length > 0;
  if (![make, model, yearRange, source, decision.reason].every(value => text(value)) ||
      (!hasParsedFitmentCandidates && !text(evidence))) {
    return reject('INCOMPLETE_DECISION', 'Vehicle decision is missing make, model, years, source, or reason.');
  }
  const candidateApplications = titleCandidates.map(item => ({ id: item.id,
    source: 'Title Fitment Candidate', evidence: item.evidence }));
  const candidateSourceRows = titleCandidates.flatMap(item => Array.isArray(item.sourceRows)
    ? item.sourceRows.map(row => ({ id: row.id, source: 'Title Fitment Source Row', evidence: row.evidence }))
    : []);
  const trustedApplications = [...candidateApplications, ...candidateSourceRows, ...supplied];
  if (trustedApplications.length === 0 || (hasParsedFitmentCandidates && candidateApplications.length === 0)) {
    return reject('NO_TRUSTED_APPLICATION', 'No eligible trusted application supports this vehicle decision.');
  }
  const years = text(yearRange).match(/^((?:19|20)\d{2})(?:-((?:19|20)\d{2}))?$/);
  if (!years || Number(years[1]) > Number(years[2] || years[1])) {
    return reject('INVALID_YEAR_RANGE', 'Vehicle yearRange must be one valid four-digit year or ascending range.');
  }
  const decisionEvidenceIds = Array.isArray(decision.evidenceIds)
    ? decision.evidenceIds.map(text).filter(Boolean) : [];
  const sourceRefs = decisionEvidenceIds.length ? decisionEvidenceIds : sourceReferences(source);
  const cited = trustedApplications.filter(item => sourceRefs.includes(item.id) || sourceRefs.includes(item.source));
  const allSourcesExist = sourceRefs.length > 0 && sourceRefs.every(ref =>
    cited.some(item => item.id === ref || item.source === ref));
  if (!allSourcesExist) return reject('UNKNOWN_SOURCE', 'Vehicle source must cite eligible trusted source IDs.');
  const selectedCandidates = hasParsedFitmentCandidates ? titleCandidates.filter(candidate =>
    sourceRefs.includes(candidate.id) || (candidate.sourceRows || []).some(row => sourceRefs.includes(row.id)) ||
    cited.some(item => item.id !== candidate.id && sourceContainsCitation(item.evidence, candidate.evidence)))
    .map(candidate => ({ id: candidate.id, source: 'Title Fitment Candidate', evidence: candidate.evidence,
      startYear: candidate.startYear, endYear: candidate.endYear })) : [];
  if (hasParsedFitmentCandidates && selectedCandidates.length === 0) {
    return reject('UNKNOWN_SOURCE', 'Vehicle evidence must identify at least one eligible fitment application.');
  }
  const citation = hasParsedFitmentCandidates
    ? selectedCandidates.map(item => text(item.evidence)).join('; ')
    : decisionEvidenceIds.length ? cited.map(item => text(item.evidence)).join('; ') : citationText(evidence);
  const citationSegments = semicolonValues(citation);
  const allCitationsExist = citationSegments.length > 0 && citationSegments.every(segment =>
    cited.some(item => sourceContainsCitation(item.evidence, segment)));
  const selectedStart = Number(years[1]);
  const selectedEnd = Number(years[2] || years[1]);
  const complete = completeApplicationRange(citation, make, model, selectedStart, selectedEnd);
  const advertisedScope = text(fitmentSelection?.advertisedYearScope?.yearRange);
  const advertisedYears = advertisedScope.match(/^((?:19|20)\d{2})(?:-((?:19|20)\d{2}))?$/);
  const citedEvidence = cited.map(item => text(item?.evidence)).filter(Boolean).join('; ');
  const canonicalAllowedScopes = promptArtifact?.userPayload?.canonicalListingContext?.vehicle?.allowedYearScopes || [];
  const trustedFallbackTuple = !hasParsedFitmentCandidates && canonicalAllowedScopes.includes(text(yearRange)) &&
    contains(citedEvidence, make) && containsModel(citedEvidence, model) && contains(citedEvidence, yearRange);
  const parsedIdentitySupported = !hasParsedFitmentCandidates ||
    ((contains(citedEvidence, make) || contains(citation, make)) && compositeModelSupported(citation, model));
  const advertisedScopeSupported = Boolean(advertisedYears && (hasParsedFitmentCandidates
    ? rangesCoverRange(selectedCandidates, Number(advertisedYears[1]), Number(advertisedYears[2] || advertisedYears[1]))
    : applicationsCoverRange(citation, make, model,
      Number(advertisedYears[1]), Number(advertisedYears[2] || advertisedYears[1]))));
  if (!allCitationsExist) return reject('UNSUPPORTED_CITATION', 'Vehicle evidence must quote exact supported source text.');
  if (!parsedIdentitySupported || (!trustedFallbackTuple && (hasParsedFitmentCandidates
    ? !rangesCoverRange(selectedCandidates, selectedStart, selectedEnd)
    : !applicationsCoverRange(citation, make, model, selectedStart, selectedEnd)))) {
    return reject('UNSUPPORTED_YEAR_RANGE', 'Cited rows do not cover exactly the selected make, model, and continuous year range.');
  }
  if (advertisedScopeSupported && text(yearRange) !== advertisedScope) {
    return reject('ADVERTISED_YEAR_SCOPE_MISMATCH',
      `Vehicle yearRange must preserve the supported existing advertised scope ${advertisedScope}.`);
  }
  if (!hasParsedFitmentCandidates && !trustedFallbackTuple && !advertisedScopeSupported &&
      (complete?.start !== selectedStart || complete?.end !== selectedEnd)) {
    return reject('UNSUPPORTED_YEAR_RANGE', 'Cited rows do not cover exactly the selected make, model, and continuous year range.');
  }
  if (!contains(title, make) || !containsModel(title, model) || !contains(title, yearRange)) {
    return reject('TITLE_IDENTITY_MISMATCH', 'Title must contain the selected year range, make, and model.');
  }
  return { verified: true, decision: { ...decision, make: text(make), model: text(model), yearRange: text(yearRange),
    source: text(source), evidenceIds: sourceRefs, evidence: citationSegments.join('; ') } };
}

function vehicleSourceResolution(sourceResolution, verification) {
  if (!verification?.verified) return sourceResolution;
  const fields = { ...sourceResolution.resolved?.fields };
  for (const [field, value] of Object.entries({ brandMake: verification.decision.make, model: verification.decision.model, year: verification.decision.yearRange })) {
    fields[field] = { ...fields[field], resolvedValue: value, resolvedSource: verification.decision.source };
  }
  return { ...sourceResolution, resolved: { ...sourceResolution.resolved, fields,
    modelAmbiguity: { ambiguous: false },
    conflicts: (sourceResolution.resolved?.conflicts || []).filter(item => !['brandMake', 'model', 'year'].includes(item.field)) } };
}

module.exports = { resolveVehicleDecision, vehicleSourceResolution, applicationsCoverRange, completeApplicationRange };

function text(value) {
  return value == null ? '' : String(value).replace(/\s+/g, ' ').trim();
}

function key(value) {
  return text(value).toLocaleLowerCase('en-US').replace(/(\d)\.(?=\d)/g, '$1_decimal_')
    .replace(/[^a-z0-9_]+/g, ' ').trim();
}

function wholePhrase(value, phrase) {
  const haystack = ` ${key(value)} `;
  const needle = key(phrase);
  return Boolean(needle && haystack.includes(` ${needle} `));
}

function looseAlphaNumericPhrase(value, phrase) {
  const compact = text(phrase).replace(/[^A-Za-z0-9]/g, '');
  if (!compact) return false;
  const pattern = [...compact].map(character => character.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('[^A-Za-z0-9]*');
  return new RegExp(`(^|[^A-Za-z0-9])${pattern}(?=$|[^A-Za-z0-9])`, 'i').test(text(value));
}

function inventoryDisplayValue(value) {
  const tokens = text(value).split(/\s+/).filter(Boolean);
  return tokens.length > 1 && key(tokens.at(-1)) === 'truck' ? tokens.slice(0, -1).join(' ') : '';
}

function identityPhrase(value, phrase) {
  return wholePhrase(value, phrase) || looseAlphaNumericPhrase(value, phrase) ||
    Boolean(inventoryDisplayValue(phrase) && wholePhrase(value, inventoryDisplayValue(phrase)));
}

function modelIdentityPhrase(value, make, model) {
  const modelValue = text(model);
  if (!/^\d{1,2}$/.test(modelValue)) return identityPhrase(value, modelValue);
  const makes = [...new Set([text(make), inventoryDisplayValue(make)].filter(Boolean))];
  return makes.some(candidate => wholePhrase(value, `${candidate} ${modelValue}`));
}

function normalizedYearGroups(value) {
  return [...text(value).matchAll(/\b((?:19|20)\d{2})(?:\s*-\s*((?:19|20)\d{2}))?\b/g)]
    .map(match => match[2] ? `${match[1]}-${match[2]}` : match[1]);
}

function sameYearGroups(left, right) {
  const a = normalizedYearGroups(Array.isArray(left) ? left.join(' ') : left);
  const b = normalizedYearGroups(Array.isArray(right) ? right.join(' ') : right);
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

function yearScopeContains(container, contained) {
  const expand = value => new Set(normalizedYearGroups(value).flatMap(group => {
    const [start, end = start] = group.split('-').map(Number);
    return Array.from({ length: end - start + 1 }, (_, index) => start + index);
  }));
  const outer = expand(container);
  const inner = expand(contained);
  return inner.size > 0 && [...inner].every(year => outer.has(year));
}

function selectedApplications(vehicle, selectedIds) {
  const wanted = new Set(selectedIds.map(text).filter(Boolean));
  return (vehicle?.eligibleApplications || []).filter(application => {
    if (wanted.has(text(application?.id))) return true;
    if ((application?.sourceRowIds || []).some(id => wanted.has(text(id)))) return true;
    return (application?.sourceRows || []).some(row => wanted.has(text(row?.id)));
  });
}

function advertisedApplications(scope, applications, currentTitle, finalTitle, retainsExisting) {
  const title = retainsExisting ? currentTitle : finalTitle;
  const represented = applications.filter(application => wholePhrase(title, applicationEvidence(application)));
  if (represented.length && coversYearScope(scope?.yearRange, represented)) {
    return { applications: represented,
      excluded: applications.filter(application => !represented.includes(application)), titleMatch: true };
  }
  const make = text(scope?.make);
  const model = text(scope?.model);
  if (!make || !model || applications.length < 2) return { applications, excluded: [], titleMatch: false };
  const matching = applications.filter(application => {
    const value = applicationEvidence(application);
    return wholePhrase(value, make) && wholePhrase(value, model);
  });
  if (!matching.length || !coversYearScope(scope?.yearRange, matching)) {
    return { applications, excluded: [], titleMatch: false };
  }
  const exactModelProduct = matching.filter(application =>
    wholePhrase(applicationEvidence(application), `${model} ${text(scope?.productIdentity)}`));
  if (exactModelProduct.length && coversYearScope(scope?.yearRange, exactModelProduct)) {
    return { applications: exactModelProduct,
      excluded: applications.filter(application => !exactModelProduct.includes(application)), titleMatch: false };
  }
  return { applications: matching, excluded: applications.filter(application => !matching.includes(application)),
    titleMatch: false };
}

function coversYearScope(scope, applications) {
  const groups = normalizedYearGroups(scope).map(value => {
    const [start, end = start] = value.split('-').map(Number);
    return { start, end };
  });
  return groups.every(group => {
    const ranges = applications.map(application => ({ start: Number(application?.startYear),
      end: Number(application?.endYear || application?.startYear) }))
      .filter(range => Number.isInteger(range.start) && Number.isInteger(range.end))
      .sort((left, right) => left.start - right.start || left.end - right.end);
    let covered = group.start - 1;
    for (const range of ranges) {
      if (range.end < group.start || range.start > covered + 1) continue;
      covered = Math.max(covered, range.end);
      if (covered >= group.end) return true;
    }
    return false;
  });
}

function applicationEvidence(application) {
  return [application?.evidence, ...(application?.sourceRows || []).map(row => row?.evidence)]
    .map(text).filter(Boolean).join(' ');
}

function coreProductPhrases(value) {
  const normalized = key(value);
  if (!normalized) return [];
  const qualifier = /\b(?:under|behind|inside|outside|with|without|for|from|thru|through|before|after|driver|passenger|left|right|front|rear)\b/;
  const core = normalized.split(qualifier)[0].trim();
  return [...new Set([normalized, core].filter(phrase => phrase.split(' ').length >= 2))];
}

function isProductIdentityCorrection(scope, vehicle, applications) {
  const phrases = coreProductPhrases(scope?.productIdentity);
  if (!phrases.length || !applications.length) return false;
  const selectedIds = new Set(applications.map(application => text(application?.id)));
  const excluded = (vehicle?.eligibleApplications || []).filter(application =>
    !selectedIds.has(text(application?.id)) &&
    (!text(scope?.make) || wholePhrase(applicationEvidence(application), scope.make)) &&
    (!text(scope?.model) || wholePhrase(applicationEvidence(application), scope.model)));
  if (!excluded.length) return false;
  const selectedSupport = applications.every(application =>
    phrases.some(phrase => wholePhrase(applicationEvidence(application), phrase)));
  const excludedSupport = excluded.some(application =>
    phrases.some(phrase => wholePhrase(applicationEvidence(application), phrase)));
  return selectedSupport && !excludedSupport;
}

function materialRestrictions(value) {
  const source = text(value);
  const matches = [
    ...source.matchAll(/\b(?:thru|through|from|after|before)\s+VIN\s+[A-Z0-9-]+\b/gi),
    ...source.matchAll(/\bVIN\s+(?:thru|through|from|after|before)\s+[A-Z0-9-]+\b/gi),
    ...source.matchAll(/\b(?:thru|through|from|after|before)\s+\d{1,2}\/\d{1,2}\/(?:\d{2}|\d{4})\b/gi)
  ];
  return [...new Set(matches.map(match => text(match[0]).toLocaleLowerCase('en-US')))];
}

const QUALIFIER_STOP_WORDS = new Set(['a', 'an', 'and', 'at', 'by', 'for', 'from', 'in', 'of', 'on',
  'or', 'the', 'to', 'with', 'without', 'fits', 'fit', 'series', 'thru', 'through', 'before', 'after', 'vin']);

function titleQualifierTokens(title, scope) {
  const identity = new Set(key([scope?.yearRange, scope?.make, scope?.model, scope?.productIdentity]
    .map(text).join(' ')).split(' ').filter(Boolean));
  return [...new Set(key(title).split(' ').filter(token => token && !identity.has(token) &&
    !QUALIFIER_STOP_WORDS.has(token) && !/^\d+$/.test(token) && token.length > 1))];
}

function partialScopeQualifiers(title, scope, applications) {
  if (applications.length < 2) return [];
  return titleQualifierTokens(title, scope).filter(token => {
    const supporting = applications.filter(application => wholePhrase(applicationEvidence(application), token));
    return supporting.length > 0 && supporting.length < applications.length &&
      !explicitlyYearScoped(title, token, supporting);
  });
}

function explicitlyYearScoped(title, restriction, supportingApplications) {
  const restrictionIndex = text(title).toLocaleLowerCase('en-US').indexOf(restriction);
  if (restrictionIndex < 0) return false;
  const prefix = text(title).slice(Math.max(0, restrictionIndex - 12), restrictionIndex);
  const scopedYear = prefix.match(/(?<![-\d])\b((?:19|20)\d{2})\s*$/)?.[1];
  if (!scopedYear) return false;
  return supportingApplications.some(application => {
    const start = Number(application?.startYear);
    const end = Number(application?.endYear || application?.startYear);
    return Number(scopedYear) >= start && Number(scopedYear) <= end;
  });
}

function equivalenceGroups(ruleResolution = {}) {
  const groups = [];
  for (const entry of ruleResolution.terminologyRules || []) {
    const rule = entry?.rule || entry;
    // Conditional branches are not interchangeable unless rule resolution explicitly
    // exposes the chosen wording as replacementTerm.
    const values = [rule?.sourceTerm, rule?.replacementTerm]
      .map(text).filter(Boolean);
    if (new Set(values.map(key)).size > 1) groups.push(values);
  }
  const synonyms = Array.isArray(ruleResolution.synonyms)
    ? ruleResolution.synonyms : ruleResolution.synonyms?.rules || [];
  for (const entry of synonyms) {
    const rule = entry?.rule || entry;
    const values = [rule?.primaryTerm, ...(rule?.synonyms || [])].map(text).filter(Boolean);
    if (new Set(values.map(key)).size > 1) groups.push(values);
  }
  return groups;
}

function hasConfiguredRepresentation(title, value, ruleResolution = {}) {
  if (wholePhrase(title, value)) return true;
  const valueKey = key(value);
  return equivalenceGroups(ruleResolution).some(group =>
    group.some(term => key(term) === valueKey) && group.some(term => wholePhrase(title, term)));
}

function evidenceById(promptArtifact = {}) {
  const resolved = promptArtifact?.userPayload?.resolvedListing || {};
  const values = value => Array.isArray(value) ? value : [];
  const items = [
    ...values(resolved.categoryPriorityEvidenceSources),
    ...values(resolved.listingNoteEvidence),
    ...values(resolved.titleFitmentCandidates)
  ];
  return new Map(items.map(item => [text(item?.id), item]).filter(([id]) => id));
}

function isExistingTitleEvidence(item = {}) {
  return /(?:current.?ebay|existing.?title|source.?title)/i.test(text(item?.source));
}

function isBuyerUsefulIdentityFact(fact = {}) {
  const value = `${text(fact?.id)} ${text(fact?.detail)} ${text(fact?.titleText)}`;
  return /\b(?:manufacturer\s+part\s+number|mpn\b|engine\s+(?:size|displacement|code)|\d(?:\.\d)?l\b|turbo(?:charged)?\b|cvt\b|transmission\s+(?:type|code)|automatic\s+transmission|manual\s+transmission|drive\s*train|drivetrain|awd\b|4wd\b|4x4\b|body\s+style|production\s+(?:date|restriction)|build\s+date|(?:thru|through|from|before|after)\s+(?:vin|\d{1,2}\/)|with(?:out)?\s+(?:sunroof|automatic\s+temperature\s+control))\b/i.test(value);
}

function isScopeSensitiveRestriction(fact = {}) {
  return /\b(?:production|build\s+date|vin|thru|through|from|before|after)\b/i
    .test(`${text(fact?.id)} ${text(fact?.detail)} ${text(fact?.titleText)}`);
}

function validateV3Preservation({ aiResult = {}, promptArtifact = {}, ruleResolution = {} } = {}) {
  const violations = [];
  const advisories = [];
  const normalizedOmissions = [];
  const addViolation = (checkId, message) => violations.push({ checkId, message });
  const vehicle = promptArtifact?.userPayload?.canonicalListingContext?.vehicle || {};
  const scope = aiResult.selectedApplicationScope || {};
  const finalTitle = text(aiResult.finalTitle);
  const currentTitle = text(promptArtifact?.userPayload?.existingTitle?.currentTitle);
  const selected = selectedApplications(vehicle, scope.applicationIds || []);
  const advertised = advertisedApplications(scope, selected, currentTitle, finalTitle,
    text(aiResult.titleAction).toUpperCase() === 'RETAIN_EXISTING' && key(finalTitle) === key(currentTitle));
  const applications = advertised.applications;
  if (advertised.excluded.length) advisories.push({
    checkId: 'unrelated-selected-application',
    message: `${advertised.excluded.length} cited compatibility row(s) are outside the advertised title scope and were ignored for title-scope validation.`
  });
  const justifiedProductCorrection = isProductIdentityCorrection(scope, vehicle, applications);
  const evidence = evidenceById(promptArtifact);
  const authoritativeMake = text(promptArtifact?.userPayload?.resolvedListing?.authoritativeValues?.brandMake?.value);
  if (authoritativeMake && !hasConfiguredRepresentation(finalTitle, authoritativeMake, ruleResolution)) {
    const selectedMakeSupported = Boolean(text(scope.make)) && applications.some(application =>
      identityPhrase(applicationEvidence(application), scope.make));
    const supportedDisplayMake = inventoryDisplayValue(authoritativeMake);
    const displayMakeSupported = supportedDisplayMake && wholePhrase(finalTitle, supportedDisplayMake) &&
      (!applications.length || applications.some(application =>
        wholePhrase(applicationEvidence(application), supportedDisplayMake)));
    if ((selectedMakeSupported && (hasConfiguredRepresentation(finalTitle, scope.make, ruleResolution) ||
        identityPhrase(finalTitle, scope.make))) || displayMakeSupported) {
      advisories.push({ checkId: 'authoritative-make-conflict',
        message: `Selected application supports ${text(scope.make)} while structured make ${authoritativeMake} conflicts.` });
    } else {
      addViolation('authoritative-make-preservation',
        `Final title does not preserve authoritative make ${authoritativeMake} or a configured equivalent.`);
    }
  }
  const donorModels = [...evidence.values()].filter(row => text(row.source).toLowerCase() === 'current ebay:donormodel');
  if (!applications.length && scope.make && scope.model && wholePhrase(currentTitle, scope.model) &&
      donorModels.some(row => key(row.evidence) && key(row.evidence) !== key(scope.model)) &&
      ![currentTitle, ...[...evidence.values()].map(row => row.evidence)].some(value =>
        wholePhrase(value, text(scope.make) + ' ' + text(scope.model)))) {
    addViolation('unconfirmed-vehicle-pair', 'Confirm the advertised make/model pairing: donor model differs and no supplied vehicle pair corroborates it.');
  }
  if (/\b(?:vin|production date|build date)\s+(?:limits?|restrictions?|cutoffs?)\b/i.test(finalTitle) &&
      applications.some(row => materialRestrictions(applicationEvidence(row)).length)) {
    addViolation('unspecified-fitment-restriction', 'Title refers to a cutoff without identifying its applicable threshold. Confirm the affected application.');
  }

  if (text(vehicle.preferredYearScope) && !sameYearGroups(scope.yearRange, vehicle.preferredYearScope) &&
      !justifiedProductCorrection) {
    addViolation('advertised-scope-preservation',
      `Selected year scope ${text(scope.yearRange) || '(blank)'} does not preserve supported advertised scope ${text(vehicle.preferredYearScope)}.`);
  }
  if (vehicle.requiresApplicationResolution === true && (vehicle.advertisedYearScopes || []).length &&
      !sameYearGroups(scope.yearRange, vehicle.advertisedYearScopes)) {
    addViolation('advertised-year-scopes',
      `Selected year scope ${text(scope.yearRange) || '(blank)'} does not preserve advertised year groups ${(vehicle.advertisedYearScopes || []).join(', ')}.`);
  }
  if (text(vehicle.preferredYearScope) && applications.length &&
      !coversYearScope(vehicle.preferredYearScope, applications) && !justifiedProductCorrection) {
    addViolation('selected-scope-application-coverage',
      'Selected application IDs do not continuously support the preferred advertised year scope.');
  }
  const advertisedMake = text(vehicle.advertisedMakeHint);
  const advertisedModel = text(vehicle.advertisedModelHint);
  if (advertisedMake && text(scope.make) &&
      !hasConfiguredRepresentation(scope.make, advertisedMake, ruleResolution)) {
    addViolation('advertised-make-preservation',
      `Selected make ${text(scope.make)} replaces advertised source make ${advertisedMake}.`);
  }
  if (advertisedModel && text(scope.model) &&
      !identityPhrase(scope.model, advertisedModel) && !identityPhrase(advertisedModel, scope.model) &&
      !hasConfiguredRepresentation(scope.model, advertisedModel, ruleResolution)) {
    addViolation('advertised-model-preservation',
      `Selected model ${text(scope.model)} replaces advertised source model ${advertisedModel}.`);
  }
  const applicationsWithEvidence = applications.filter(application => applicationEvidence(application));
  const modelMismatches = text(scope.model) ? applicationsWithEvidence.filter(application =>
    !modelIdentityPhrase(applicationEvidence(application), scope.make, scope.model)) : [];
  if (modelMismatches.length) {
    const issue = { checkId: 'selected-model-application',
      message: `Selected model ${text(scope.model)} is not supported by every cited application row.` };
    if (advertised.titleMatch) advisories.push(issue);
    else addViolation(issue.checkId, issue.message);
  }
  const makeMismatches = text(scope.make) ? applicationsWithEvidence.filter(application =>
    !identityPhrase(applicationEvidence(application), scope.make)) : [];
  if (makeMismatches.length) {
    if (advertised.titleMatch) {
      advisories.push({ checkId: 'selected-make-application',
        message: `Selected make metadata ${text(scope.make)} differs from the exact retained advertised application.` });
    } else if (makeMismatches.some(application => modelMismatches.includes(application))) {
      addViolation('selected-make-application',
        `Selected make ${text(scope.make)} is not supported by every cited application row.`);
    } else {
      advisories.push({ checkId: 'selected-make-application-ambiguity',
        message: `Selected make wording ${text(scope.make)} differs from cited application wording, while model and product remain consistent.` });
    }
  }
  const productPhrases = coreProductPhrases(scope.productIdentity);
  const productSupport = productPhrases.length ? applicationsWithEvidence.filter(application =>
    productPhrases.some(phrase => wholePhrase(applicationEvidence(application), phrase))) : [];
  if (productSupport.length > 0 && productSupport.length < applicationsWithEvidence.length) {
    addViolation('selected-product-application',
      `Selected product ${text(scope.productIdentity)} is not supported by every cited application row.`);
  }
  for (const restriction of materialRestrictions(finalTitle)) {
    const supporting = applications.filter(application =>
      applicationEvidence(application).toLocaleLowerCase('en-US').includes(restriction));
    if (applications.length > 1 && supporting.length > 0 && supporting.length < applications.length &&
        !explicitlyYearScoped(finalTitle, restriction, supporting)) {
      addViolation('partial-scope-restriction',
        `Final title presents ${restriction} across the selected scope, but supplied rows support it only for part of that scope.`);
    }
  }
  const declaredAtomicFacts = [
    ...(aiResult.requiredFacts || []),
    ...(aiResult.optionalFacts || []).filter(fact => fact?.included === true &&
      text(fact?.materiality).toUpperCase() === 'BUYER_CRITICAL')
  ];
  for (const fact of declaredAtomicFacts) {
    const representation = text(fact?.titleText);
    if (!representation || !wholePhrase(finalTitle, representation) || applicationsWithEvidence.length < 2) continue;
    const supporting = applicationsWithEvidence.filter(application =>
      wholePhrase(applicationEvidence(application), representation));
    if (supporting.length > 0 && supporting.length < applicationsWithEvidence.length &&
        !explicitlyYearScoped(finalTitle, key(representation), supporting)) {
      addViolation('partial-scope-fact',
        `Final title presents ${representation} across the selected scope, but supplied rows support it only for part of that scope.`);
    }
  }
  const atomicVariantTerms = application => (text(application?.evidence).match(/\(([^()]*)\)\s*$/)?.[1] || '')
    .split(',').map(text).filter(Boolean);
  for (const application of applicationsWithEvidence) {
    for (const qualifier of atomicVariantTerms(application)) {
      const supporting = applicationsWithEvidence.filter(row => atomicVariantTerms(row).some(term =>
        key(term) === key(qualifier)));
      if (wholePhrase(finalTitle, qualifier) && supporting.length > 0 &&
          supporting.length < applicationsWithEvidence.length &&
          !explicitlyYearScoped(finalTitle, key(qualifier), supporting)) {
        addViolation('partial-scope-restriction',
          `Final title presents ${qualifier} across the selected scope, but supplied rows support it only for part of that scope.`);
      }
    }
  }
  for (const qualifier of partialScopeQualifiers(finalTitle, scope, applicationsWithEvidence)) {
    advisories.push({ checkId: 'partial-scope-qualifier',
      message: `Only some selected applications explicitly support ${qualifier.replace(/_decimal_/g, '.')}. Confirm its scope.` });
  }

  // Independent evidence can establish a material omission even if the response
  // never inventories the fact. Require explicit support in every original clause.
  const clauses = applications.flatMap(app => app.sourceRows?.length ? app.sourceRows : [app]);
  const compactFitment = value => text(value).toLowerCase().replace(/\bw\/o\s*/g, 'without ')
    .replace(/\bautomatic\b/g, 'auto').replace(/\btemperature\b/g, 'temp')
    .replace(/\btraction\b/g, 'trac').replace(/\bcontrol\b/g, 'ctrl')
    .replace(/\bthrough\b/g, 'thru').replace(/[-–]/g, ' ');
  const exclusions = clause => fitmentFacts(clause.evidence).exclusions.map(compactFitment);
  const declaredCriticalFacts = [
    ...(aiResult.requiredFacts || []),
    ...(aiResult.optionalFacts || []).filter(fact => fact?.included === true &&
      text(fact?.materiality).toUpperCase() === 'BUYER_CRITICAL')
  ];
  for (const exclusion of new Set(clauses.length ? exclusions(clauses[0]) : [])) {
    if (clauses.every(row => exclusions(row).includes(exclusion)) &&
        !wholePhrase(compactFitment(finalTitle), exclusion)) {
      const declaredCritical = declaredCriticalFacts.some(fact =>
        wholePhrase(compactFitment(`${text(fact?.fact)} ${text(fact?.detail)} ${text(fact?.titleText)}`), exclusion));
      const issue = { checkId: 'missing-shared-exclusion',
        message: `Every selected clause specifies "${exclusion}". Preserve the exclusion when it materially controls buyer compatibility.` };
      if (declaredCritical) addViolation(issue.checkId, issue.message);
      else advisories.push(issue);
    }
  }
  // A narrower year with an explicit threshold can remain in compatibility data.
  // It is only unsafe when the title applies that threshold to the full scope;
  // partial-scope-restriction above remains blocking for that case.
  const variantTerms = app => (text(app.evidence).match(/\(([^()]*)\)\s*$/)?.[1] || '')
    .split(',').map(text).filter(Boolean);
  for (const app of applications) {
    if (!app.startYear || app.startYear !== app.endYear ||
        !applications.some(other => other.endYear < app.startYear || other.startYear > app.endYear)) continue;
    const terms = variantTerms(app);
    const extra = terms.filter(term => applications.some(other => {
      const base = variantTerms(other);
      return other !== app && base.length && base.every(v => terms.includes(v)) && !base.includes(term);
    }));
    const thresholds = [...materialRestrictions(app.evidence),
      ...(text(app.evidence).match(/\bVIN starts with [a-z0-9]+\b/ig) || [])];
    for (const claim of [...thresholds, ...extra]) {
      if (!wholePhrase(compactFitment(finalTitle), compactFitment(claim)) && !applications.every(other => wholePhrase(other.evidence, claim))) {
        advisories.push({ checkId: 'omitted-year-specific-condition',
          message: `The advertised ${app.startYear} application specifies "${claim}"; the title safely omits it rather than applying it to the full scope.` });
      }
    }
  }
  for (const qualifier of promptArtifact.userPayload?.requiredDecisionCoverage?.explicitExistingTitleQualifiers || []) {
    const value = text(qualifier.value);
    if (qualifier.type === 'build-date-cutoff' && value && clauses.length &&
        clauses.every(row => wholePhrase(row.evidence, value)) && !wholePhrase(finalTitle, value)) {
      addViolation('omitted-shared-cutoff', `Advertised production cutoff ${value} applies to every selected fitment clause and is missing from the title.`);
    }
  }
  for (const fact of aiResult.optionalFacts || []) {
    const included = fact?.included === true;
    const reason = text(fact?.omissionReason).toUpperCase();
    const representation = text(fact?.titleText);
    if (included && reason && reason !== 'INCLUDED') {
      addViolation('optional-omission-contract', `Included optional fact ${text(fact?.id)} must use omissionReason INCLUDED.`);
    }
    if (!included && reason === 'INCLUDED') {
      addViolation('optional-omission-contract', `Omitted optional fact ${text(fact?.id)} cannot use omissionReason INCLUDED.`);
    }
    if (!included && reason === 'NO_SPACE' && representation && !wholePhrase(finalTitle, representation) &&
        finalTitle.length + 1 + representation.length <= 80) {
      if (text(fact?.materiality).toUpperCase() === 'BUYER_CRITICAL') {
        addViolation('false-no-space',
          `Buyer-critical fact ${text(fact?.id)} was marked NO_SPACE, but its concise wording fits within 80 characters.`);
      } else {
        advisories.push({ checkId: 'inconsistent-no-space',
          message: `Optional fact ${text(fact?.id)} was marked NO_SPACE although its concise wording fits.` });
        if (text(fact?.materiality).toUpperCase() === 'NONMATERIAL' && (fact?.evidenceIds || []).length) {
          normalizedOmissions.push({ id: text(fact?.id), omissionReason: 'LOWER_BUYER_VALUE' });
        }
      }
    }
    const supportedByExistingTitle = (fact?.evidenceIds || []).some(id => {
      const item = evidence.get(text(id));
      return item && isExistingTitleEvidence(item) && wholePhrase(item?.evidence, representation);
    });
    const supportedAcrossSelectedScope = !isScopeSensitiveRestriction(fact) ||
      (applicationsWithEvidence.length > 0 && applicationsWithEvidence.every(application =>
        wholePhrase(applicationEvidence(application), representation)));
    if (!included && ['LOWER_BUYER_VALUE', 'NO_SPACE'].includes(reason) && representation &&
        text(fact?.materiality).toUpperCase() === 'USEFUL_OPTIONAL' && supportedByExistingTitle &&
        supportedAcrossSelectedScope && isBuyerUsefulIdentityFact(fact) &&
        !wholePhrase(finalTitle, representation) &&
        finalTitle.length + 1 + representation.length <= 80) {
      advisories.push({ checkId: 'avoidable-information-loss',
        message: `Supported buyer-useful source-title detail ${representation} was omitted although its concise wording fits.` });
    }
  }

  for (const group of equivalenceGroups(ruleResolution)) {
    const present = group.filter(term => wholePhrase(finalTitle, term));
    if (present.length > 1) advisories.push({ checkId: 'configured-redundancy',
      message: `Final title contains configured equivalent terms: ${present.join(' / ')}.` });
  }

  return { passed: violations.length === 0, violations, advisories, normalizedOmissions };
}

function fitmentFacts(value) {
  const clause = text(value);
  return {
    exclusions: [...clause.matchAll(/\bwithout\s+([^,;().]+)/gi)].map(match =>
      match[0].trim().replace(/\s+(?:left|right|lh|rh)$/i, '')),
    cutoffs: [...materialRestrictions(clause), ...(clause.match(/\bVIN starts with [a-z0-9]+\b/ig) || [])]
  };
}

module.exports = { validateV3Preservation, fitmentFacts };

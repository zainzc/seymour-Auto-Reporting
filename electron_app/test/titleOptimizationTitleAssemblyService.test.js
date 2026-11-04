const test = require('node:test');
const assert = require('node:assert/strict');
const { assembleTitleFromConfiguredSegments } = require('../src/services/titleOptimizationTitleAssemblyService');

test('configured assembly does not silently replace the AI selected evidenced make', () => {
  const result = assembleTitleFromConfiguredSegments({
    generatedTitle: 'Independent title that conflicts with the segments 12345',
    titleSegments: [
      { key: 'yearOrRange', value: '2010' },
      { key: 'make', value: 'Chevrolet' },
      { key: 'model', value: 'Malibu' },
      { key: 'part', value: 'Starter Motor' },
      { key: 'sku', value: '12345' }
    ]
  }, {
    listingContext: { ipnPrefix: '136' },
    titleStructure: { selected: { id: 'general', segments: [
      { key: 'yearOrRange', kind: 'field' }, { key: 'make', kind: 'field' },
      { key: 'model', kind: 'field' }, { key: 'part', kind: 'field' }, { key: 'sku', kind: 'field' }
    ] } }
  }, {
    resolved: { fields: {
      sku: { resolvedValue: '12345' },
      brandMake: { resolvedValue: 'CHEVROLET TRUCK' }
    } }
  });

  assert.equal(result.titleStructureAssembly.status, 'assembled');
  assert.equal(result.generatedTitle, '2010 Chevrolet Malibu Starter Motor 12345');
  assert.equal(result.titleSegments.find(segment => segment.key === 'make').value, 'Chevrolet');
  assert.equal(result.titleSegments.find(segment => segment.key === 'model').value, 'Malibu');
});

test('assembly removes an exact repeated make prefix from the model segment', () => {
  const result = assembleTitleFromConfiguredSegments({
    titleAction: 'REWRITE',
    titleSegments: [
      { key: 'yearOrRange', value: '2010-2011' },
      { key: 'make', value: 'Mazda' },
      { key: 'model', value: 'Mazda 3' },
      { key: 'part', value: 'Alternator' },
      { key: 'sku', value: '1582063' }
    ]
  }, {
    titleStructure: { selected: { id: 'general', segments: [
      { key: 'yearOrRange', kind: 'field' }, { key: 'make', kind: 'field' },
      { key: 'model', kind: 'field' }, { key: 'part', kind: 'field' },
      { key: 'sku', kind: 'field' }
    ] } }
  }, { resolved: { fields: { sku: { resolvedValue: '1582063' } } } });

  assert.equal(result.generatedTitle, '2010-2011 Mazda 3 Alternator 1582063');
  assert.equal(result.titleSegments.find(segment => segment.key === 'model').value, '3');
  assert.deepEqual(result.titleStructureAssembly.normalizedOverlaps, ['model']);
});

test('assembly applies exact configured terminology replacements to segment values', () => {
  const result = assembleTitleFromConfiguredSegments({
    titleAction: 'REWRITE',
    titleSegments: [
      { key: 'yearOrRange', value: '2015' },
      { key: 'make', value: 'Dodge' },
      { key: 'model', value: '1500 Pickup' },
      { key: 'part', value: 'Radio Receiver Navigation' }
    ]
  }, {
    terminologyRules: [{ sourceTerm: 'Radio', replacementTerm: 'Radio Stereo Receiver', action: 'replace' }],
    titleStructure: { selected: { id: 'general', segments: [
      { key: 'yearOrRange', kind: 'field' }, { key: 'make', kind: 'field' },
      { key: 'model', kind: 'field' }, { key: 'part', kind: 'field' }, { key: 'sku', kind: 'field' }
    ] } }
  }, { resolved: { fields: { sku: { resolvedValue: '1613657' } } } });

  assert.equal(result.generatedTitle,
    '2015 Dodge 1500 Pickup Radio Stereo Receiver Navigation 1613657');
  assert.deepEqual(result.titleStructureAssembly.terminologyReplacements,
    [{ ruleId: null, sourceTerm: 'Radio', replacementTerm: 'Radio Stereo Receiver' }]);
});

test('configured vehicle segments are bound to the AI vehicle decision', () => {
  const result = assembleTitleFromConfiguredSegments({
    titleAction: 'REWRITE',
    vehicleDecision: {
      resolved: true,
      yearRange: '2017-2019',
      make: 'GMC Truck',
      model: 'Acadia',
      evidenceIds: ['title-fitment-001', 'title-fitment-002']
    },
    titleSegments: [
      { key: 'yearOrRange', value: '17-19', selection: 'REQUIRED', evidenceVerified: true },
      { key: 'make', value: 'ACADIA', selection: 'REQUIRED', evidenceVerified: true },
      { key: 'model', value: '', selection: 'REQUIRED', evidenceVerified: false },
      { key: 'part', value: 'Front Roof Console Without Sunroof', selection: 'REQUIRED', evidenceVerified: true }
    ]
  }, {
    titleStructure: { selected: { id: 'general', segments: [
      { key: 'yearOrRange', kind: 'field' }, { key: 'make', kind: 'field' },
      { key: 'model', kind: 'field' }, { key: 'part', kind: 'field' },
      { key: 'sku', kind: 'field' }
    ] } }
  }, { resolved: { fields: { sku: { resolvedValue: '1611251' } } } });

  assert.equal(result.titleStructureAssembly.status, 'assembled');
  assert.equal(result.generatedTitle,
    '2017-2019 GMC Truck Acadia Front Roof Console Without Sunroof 1611251');
  assert.deepEqual(result.titleStructureAssembly.vehicleBindings.map(item => item.key),
    ['yearOrRange', 'make', 'model']);
  assert.equal(result.titleSegments.find(segment => segment.key === 'model').evidenceVerified, true);
});

test('an authoritative Prefix Rule binds the configured part segment', () => {
  const result = assembleTitleFromConfiguredSegments({ titleAction: 'REWRITE', titleSegments: [
    { key: 'year', value: '2011', selection: 'REQUIRED', evidenceVerified: true },
    { key: 'make', value: 'Subaru', selection: 'REQUIRED', evidenceVerified: true },
    { key: 'model', value: 'Legacy', selection: 'REQUIRED', evidenceVerified: true },
    { key: 'part', value: 'Column Switch', selection: 'REQUIRED', evidenceVerified: true }
  ] }, {
    deterministicTitlePart: { value: 'Wiper Turn Signal Multifunction Switch', source: 'prefixRule.approvedPartReplacement' },
    titleStructure: { selected: { id: 'general', segments: [
      { key: 'year', kind: 'field' }, { key: 'make', kind: 'field' },
      { key: 'model', kind: 'field' }, { key: 'part', kind: 'field' }, { key: 'sku', kind: 'field' }
    ] } }
  }, { resolved: { fields: { sku: { resolvedValue: '1459826' } } } });

  assert.equal(result.generatedTitle,
    '2011 Subaru Legacy Wiper Turn Signal Multifunction Switch 1459826');
  assert.equal(result.titleStructureAssembly.deterministicPartBinding.value,
    'Wiper Turn Signal Multifunction Switch');
});

test('configured segments are canonical when the AI title is missing', () => {
  const result = assembleTitleFromConfiguredSegments({
    titleSegments: [
      { key: 'part', value: 'Alternator' },
      { key: 'year', value: '2009' },
      { key: 'make', value: 'Nissan' },
      { key: 'model', value: 'Sentra' }
    ]
  }, {
    listingContext: { ipnPrefix: '135' },
    titleStructure: { selected: { id: 'general', segments: [
      { key: 'year', kind: 'field' }, { key: 'make', kind: 'field' },
      { key: 'model', kind: 'field' }, { key: 'part', kind: 'field' },
      { key: 'sku', kind: 'field' }
    ] } }
  }, {
    resolved: { fields: {
      sku: { resolvedValue: '1353240' },
      brandMake: { resolvedValue: 'Nissan' }
    } }
  });

  assert.equal(result.titleStructureAssembly.status, 'assembled');
  assert.equal(result.generatedTitle, '2009 Nissan Sentra Alternator 1353240');
});

test('assembly does not rewrite the canonical vehicle make through a terminology rule', () => {
  const result = assembleTitleFromConfiguredSegments({
    generatedTitle: '2010 Chevrolet Truck Malibu Starter 12345',
    titleSegments: [
      { key: 'yearOrRange', value: '2010' },
      { key: 'make', value: 'Chevrolet Truck' },
      { key: 'model', value: 'Malibu' },
      { key: 'part', value: 'Starter' },
      { key: 'sku', value: '12345' }
    ]
  }, {
    listingContext: { ipnPrefix: '136' },
    terminologyRules: [{ sourceTerm: 'Chevrolet Truck', action: 'replace', replacementTerm: 'Chevrolet' }],
    titleStructure: { selected: { id: 'general', segments: [
      { key: 'yearOrRange', kind: 'field' }, { key: 'make', kind: 'field' },
      { key: 'model', kind: 'field' }, { key: 'part', kind: 'field' }, { key: 'sku', kind: 'field' }
    ] } }
  }, {
    resolved: { fields: { sku: { resolvedValue: '12345' }, brandMake: { resolvedValue: 'CHEVROLET TRUCK' } } }
  });

  assert.equal(result.generatedTitle, '2010 Chevrolet Truck Malibu Starter 12345');
  assert.equal(result.titleSegments.find(segment => segment.key === 'make').value, 'Chevrolet Truck');
});

test('an unavailable optional descriptor can be omitted while the configured title is assembled', () => {
  const result = assembleTitleFromConfiguredSegments({
    generatedTitle: '2015 Toyota Camry Engine 2.5L 1234567',
    titleSegments: [
      { key: 'year', value: '2015' }, { key: 'make', value: 'Toyota' },
      { key: 'model', value: 'Camry' }, { key: 'engineLiteral', value: 'Engine' },
      { key: 'engineSize', value: '2.5L' }
    ]
  }, {
    listingContext: { ipnPrefix: '300' },
    titleStructure: { selected: { id: 'engines', segments: [
      { key: 'year', kind: 'field' }, { key: 'make', kind: 'field' },
      { key: 'model', kind: 'field' }, { key: 'engineLiteral', kind: 'literal', label: 'Engine' },
      { key: 'engineSize', kind: 'field' }, { key: 'approvedDescriptor', kind: 'field', optional: true },
      { key: 'sku', kind: 'field' }
    ] } }
  }, { resolved: { fields: { sku: { resolvedValue: '1234567' }, brandMake: { resolvedValue: 'Toyota' } } } });

  assert.equal(result.titleStructureAssembly.status, 'assembled');
  assert.equal(result.generatedTitle, '2015 Toyota Camry Engine 2.5L 1234567');
  assert.equal(result.titleSegments.some(segment => segment.key === 'approvedDescriptor'), true);
  assert.equal(result.titleSegments.find(segment => segment.key === 'approvedDescriptor').value, '');
});

test('a missing non-optional title segment remains a structure error', () => {
  const result = assembleTitleFromConfiguredSegments({
    generatedTitle: '2015 Toyota Engine 2.5L 1234567',
    titleSegments: [
      { key: 'year', value: '2015' }, { key: 'make', value: 'Toyota' },
      { key: 'engineLiteral', value: 'Engine' }, { key: 'engineSize', value: '2.5L' }
    ]
  }, {
    listingContext: { ipnPrefix: '300' },
    titleStructure: { selected: { id: 'engines', segments: [
      { key: 'year', kind: 'field' }, { key: 'make', kind: 'field' },
      { key: 'model', kind: 'field' }, { key: 'engineLiteral', kind: 'literal', label: 'Engine' },
      { key: 'engineSize', kind: 'field' }, { key: 'sku', kind: 'field' }
    ] } }
  }, { resolved: { fields: { sku: { resolvedValue: '1234567' }, brandMake: { resolvedValue: 'Toyota' } } } });

  assert.equal(result.titleStructureAssembly.status, 'invalid');
  assert.ok(result.titleStructureAssembly.errors.some(error => error.includes('configured segment model')));
});

test('an empty non-optional field value is a structure error', () => {
  const result = assembleTitleFromConfiguredSegments({
    generatedTitle: '2015 Toyota Camry Starter Motor 1353240',
    titleSegments: [
      { key: 'year', value: '2015' }, { key: 'make', value: 'Toyota' },
      { key: 'model', value: 'Camry' }, { key: 'part', value: '   ' }
    ]
  }, {
    listingContext: { ipnPrefix: '135' },
    titleStructure: { selected: { id: 'general', segments: [
      { key: 'year', kind: 'field' }, { key: 'make', kind: 'field' },
      { key: 'model', kind: 'field' }, { key: 'part', kind: 'field' },
      { key: 'sku', kind: 'field' }
    ] } }
  }, {
    resolved: { fields: {
      sku: { resolvedValue: '1353240' },
      brandMake: { resolvedValue: 'Toyota' }
    } }
  });

  assert.equal(result.titleStructureAssembly.status, 'invalid');
  assert.ok(result.titleStructureAssembly.errors.some(error => error.includes('empty required configured segment part')));
  assert.equal(result.generatedTitle, '');
});

test('an AI retain decision preserves the existing title exactly', () => {
  const existingTitle = '2018 Jeep Compass Automatic Transmission 9HP48 4WD Tested OEM 1580818';
  const result = assembleTitleFromConfiguredSegments({
    titleAction: 'RETAIN_EXISTING',
    titleSegments: [
      { key: 'year', value: '2018', selection: 'REQUIRED', evidenceVerified: true, evidenceIds: ['evidence-1'], retentionPriority: 100 },
      { key: 'make', value: 'Jeep', selection: 'REQUIRED', evidenceVerified: true, evidenceIds: ['evidence-1'], retentionPriority: 100 },
      { key: 'model', value: 'Compass', selection: 'REQUIRED', evidenceVerified: true, evidenceIds: ['evidence-1'], retentionPriority: 100 }
    ]
  }, {
    listingContext: { ipnPrefix: '400' },
    titleStructure: { selected: { id: 'transmissions', segments: [
      { key: 'year', kind: 'field' }, { key: 'make', kind: 'field' },
      { key: 'model', kind: 'field' }, { key: 'sku', kind: 'field' }
    ] } }
  }, {
    normalized: { fields: { existingTitle: { value: existingTitle } } },
    resolved: { fields: {
      title: { resolvedValue: existingTitle }, sku: { resolvedValue: '1580818' },
      brandMake: { resolvedValue: 'Jeep/Plymouth Truck' }
    } }
  });

  assert.equal(result.generatedTitle, existingTitle);
  assert.equal(result.titleStructureAssembly.retainedExistingTitle, true);
});

test('retain existing does not fail solely because duplicate segment audit metadata is incomplete', () => {
  const result = assembleTitleFromConfiguredSegments({
    titleAction: 'RETAIN_EXISTING',
    titleSegments: [{ key: 'year', value: '2018', selection: 'REQUIRED', evidenceVerified: false,
      evidenceIds: [], removable: false, retentionPriority: 100 }]
  }, { titleStructure: { selected: { id: 'general', segments: [
    { key: 'year', kind: 'field' }, { key: 'sku', kind: 'field' }
  ] } } }, { normalized: { fields: { existingTitle: { value: '2018 Starter Motor 12345' } } },
    resolved: { fields: { sku: { resolvedValue: '12345' } } } });

  assert.equal(result.titleStructureAssembly.status, 'retained');
  assert.equal(result.generatedTitle, '2018 Starter Motor 12345');
  assert.deepEqual(result.titleStructureAssembly.errors, []);
});

test('retain existing remains reviewable when required values are unavailable for repair', () => {
  const result = assembleTitleFromConfiguredSegments({
    titleAction: 'RETAIN_EXISTING',
    titleSegments: [
      { key: 'part', value: 'Strut', selection: 'REQUIRED', evidenceVerified: true, evidenceIds: ['evidence-1'], removable: false, retentionPriority: 100 }
    ]
  }, { titleStructure: { selected: { id: 'general', segments: [
    { key: 'year', kind: 'field' }, { key: 'make', kind: 'field' }, { key: 'model', kind: 'field' },
    { key: 'part', kind: 'field' }, { key: 'sku', kind: 'field' }
  ] } } }, { normalized: { fields: { existingTitle: { value: 'Fits 16-18 SORENTO Driver Left Strut Front AWD 1595452' } } },
    resolved: { fields: { sku: { resolvedValue: '1595452' } } } });

  assert.equal(result.titleStructureAssembly.status, 'invalid');
  assert.equal(result.generatedTitle, 'Fits 16-18 SORENTO Driver Left Strut Front AWD 1595452');
  assert.match(result.titleStructureAssembly.errors.join(' '), /year.*make.*model/i);
});

test('retain existing is upgraded from returned segments when a required value is absent', () => {
  const result = assembleTitleFromConfiguredSegments({
    titleAction: 'RETAIN_EXISTING',
    ruleSelfAudit: { structureFollowed: true },
    titleSegments: [
      { key: 'year', value: '2016', selection: 'REQUIRED', evidenceVerified: true, evidenceIds: ['fit-1'], removable: false, retentionPriority: 100 },
      { key: 'make', value: 'Nissan', selection: 'REQUIRED', evidenceVerified: true, evidenceIds: ['evidence-1'], removable: false, retentionPriority: 100 },
      { key: 'model', value: 'Rogue', selection: 'REQUIRED', evidenceVerified: true, evidenceIds: ['evidence-2'], removable: false, retentionPriority: 100 },
      { key: 'part', value: 'Automatic Headlight Dimmer', selection: 'REQUIRED', evidenceVerified: true, evidenceIds: ['evidence-3'], removable: false, retentionPriority: 100 },
      { key: 'sku', value: '1584236', selection: 'REQUIRED', evidenceVerified: true, evidenceIds: [], removable: false, retentionPriority: 100 }
    ]
  }, { titleStructure: { selected: { id: 'general', segments: [
    { key: 'year', kind: 'field' }, { key: 'make', kind: 'field' },
    { key: 'model', kind: 'field' }, { key: 'part', kind: 'field' },
    { key: 'sku', kind: 'field' }
  ] } } }, {
    normalized: { fields: { existingTitle: { value: 'ROGUE 2016 Automatic Headlight Dimmer 1584236' } } },
    resolved: { fields: { sku: { resolvedValue: '1584236' } } }
  });

  assert.equal(result.generatedTitle, '2016 Nissan Rogue Automatic Headlight Dimmer 1584236');
  assert.equal(result.titleAction, 'REWRITE');
  assert.equal(result.titleStructureAssembly.status, 'assembled');
  assert.equal(result.titleStructureAssembly.convertedFromRetain, true);
  assert.deepEqual(result.titleStructureAssembly.retentionRepairReasons, ['missing required make']);
});

test('retain existing is rebuilt when its own structure audit reports a variance', () => {
  const result = assembleTitleFromConfiguredSegments({
    titleAction: 'RETAIN_EXISTING',
    ruleSelfAudit: { structureFollowed: false },
    titleSegments: [
      { key: 'year', value: '2005', selection: 'REQUIRED', evidenceVerified: true, evidenceIds: ['evidence-1'] },
      { key: 'make', value: 'Honda', selection: 'REQUIRED', evidenceVerified: true, evidenceIds: ['evidence-1'] },
      { key: 'model', value: 'CR-V', selection: 'REQUIRED', evidenceVerified: true, evidenceIds: ['evidence-1'] },
      { key: 'part', value: 'Automatic Headlight Dimmer', selection: 'REQUIRED', evidenceVerified: true, evidenceIds: ['evidence-1'] }
    ]
  }, { titleStructure: { selected: { id: 'general', segments: [
    { key: 'year', kind: 'field' }, { key: 'make', kind: 'field' },
    { key: 'model', kind: 'field' }, { key: 'part', kind: 'field' }, { key: 'sku', kind: 'field' }
  ] } } }, {
    normalized: { fields: { existingTitle: { value: 'CR-V 2005 Automatic Headlight Dimmer 1578616' } } },
    resolved: { fields: { sku: { resolvedValue: '1578616' } } }
  });

  assert.equal(result.generatedTitle, '2005 Honda CR-V Automatic Headlight Dimmer 1578616');
  assert.equal(result.titleStructureAssembly.convertedFromRetain, true);
  assert.equal(result.titleStructureAssembly.retentionRepairReasons.includes('structure audit variance'), true);
});

test('retain repair does not rebuild from an unverified required segment', () => {
  const existingTitle = 'ROGUE 2016 Automatic Headlight Dimmer 1584236';
  const result = assembleTitleFromConfiguredSegments({
    titleAction: 'RETAIN_EXISTING',
    ruleSelfAudit: { structureFollowed: true },
    titleSegments: [
      { key: 'year', value: '2016', selection: 'REQUIRED', evidenceVerified: true },
      { key: 'make', value: 'Nissan', selection: 'REQUIRED', evidenceVerified: false },
      { key: 'model', value: 'Rogue', selection: 'REQUIRED', evidenceVerified: true },
      { key: 'part', value: 'Automatic Headlight Dimmer', selection: 'REQUIRED', evidenceVerified: true }
    ]
  }, { titleStructure: { selected: { id: 'general', segments: [
    { key: 'year', kind: 'field' }, { key: 'make', kind: 'field' },
    { key: 'model', kind: 'field' }, { key: 'part', kind: 'field' }, { key: 'sku', kind: 'field' }
  ] } } }, {
    normalized: { fields: { existingTitle: { value: existingTitle } } },
    resolved: { fields: { sku: { resolvedValue: '1584236' } } }
  });

  assert.equal(result.titleStructureAssembly.status, 'invalid');
  assert.equal(result.generatedTitle, existingTitle);
  assert.match(result.titleStructureAssembly.errors.join(' '), /unverified required configured segment make/i);
});

test('retain existing is rebuilt when required segments are in the wrong configured order', () => {
  const result = assembleTitleFromConfiguredSegments({
    titleAction: 'RETAIN_EXISTING',
    ruleSelfAudit: { structureFollowed: true },
    titleSegments: [
      { key: 'year', value: '2010', selection: 'REQUIRED', evidenceVerified: true },
      { key: 'make', value: 'Mazda', selection: 'REQUIRED', evidenceVerified: true },
      { key: 'model', value: '3', selection: 'REQUIRED', evidenceVerified: true },
      { key: 'part', value: 'Automatic Headlight Dimmer', selection: 'REQUIRED', evidenceVerified: true }
    ]
  }, { titleStructure: { selected: { id: 'general', segments: [
    { key: 'year', kind: 'field' }, { key: 'make', kind: 'field' },
    { key: 'model', kind: 'field' }, { key: 'part', kind: 'field' }, { key: 'sku', kind: 'field' }
  ] } } }, {
    normalized: { fields: { existingTitle: { value: 'MAZDA 3 2010 Automatic Headlight Dimmer 1582066' } } },
    resolved: { fields: { sku: { resolvedValue: '1582066' } } }
  });

  assert.equal(result.generatedTitle, '2010 Mazda 3 Automatic Headlight Dimmer 1582066');
  assert.equal(result.titleStructureAssembly.convertedFromRetain, true);
  assert.equal(result.titleStructureAssembly.retentionRepairReasons.includes('required segment order'), true);
});

test('over-limit assembly drops only AI-selected optional segments in retention order', () => {
  const result = assembleTitleFromConfiguredSegments({
    titleAction: 'REWRITE',
    titleSegments: [
      { key: 'yearOrRange', value: '2013-2016', selection: 'REQUIRED', evidenceVerified: true, retentionPriority: 100 },
      { key: 'make', value: 'Ford', selection: 'REQUIRED', evidenceVerified: true, retentionPriority: 100 },
      { key: 'model', value: 'Fusion', selection: 'REQUIRED', evidenceVerified: true, retentionPriority: 100 },
      { key: 'part', value: 'Seat Belt Retractor', selection: 'REQUIRED', evidenceVerified: true, retentionPriority: 100 },
      { key: 'side', value: 'Passenger Right', selection: 'REQUIRED', evidenceVerified: true, retentionPriority: 100 },
      { key: 'keyFitmentDetail', value: 'Bucket Seat Black', selection: 'OPTIONAL_SELECTED', evidenceVerified: true, retentionPriority: 60 },
      { key: 'manufacturerPartNumber', value: 'DG9Z54611B08AC', selection: 'OPTIONAL_SELECTED', evidenceVerified: true, retentionPriority: 20 },
      { key: 'sku', value: '1581390', selection: 'REQUIRED', evidenceVerified: true, retentionPriority: 100 }
    ]
  }, {
    listingContext: { ipnPrefix: '210' },
    titleStructure: { selected: { id: 'general', segments: [
      { key: 'yearOrRange', kind: 'field' }, { key: 'make', kind: 'field' },
      { key: 'model', kind: 'field' }, { key: 'part', kind: 'field' },
      { key: 'side', kind: 'field', optional: true },
      { key: 'keyFitmentDetail', kind: 'field', optional: true },
      { key: 'manufacturerPartNumber', kind: 'field', optional: true },
      { key: 'sku', kind: 'field' }
    ] } }
  }, {
    resolved: { fields: { sku: { resolvedValue: '1581390' }, brandMake: { resolvedValue: 'Ford' } } }
  });

  assert.equal(result.generatedTitle, '2013-2016 Ford Fusion Seat Belt Retractor Passenger Right 1581390');
  assert.ok(result.generatedTitle.length <= 80);
  assert.deepEqual(result.titleStructureAssembly.omittedForLength,
    ['manufacturerPartNumber', 'keyFitmentDetail']);
  assert.equal(result.titleStructureAssembly.finalCharacterCount, result.generatedTitle.length);
  assert.equal(result.titleStructureAssembly.preTrimCharacterCount > 80, true);
  assert.deepEqual(result.titleStructureAssembly.selectedEvidence, []);
  assert.deepEqual(result.titleStructureAssembly.omittedSegments.map(item => item.reason),
    ['length', 'length']);
});

test('over-limit assembly never removes an optional segment marked material and non-removable', () => {
  const result = assembleTitleFromConfiguredSegments({ titleAction: 'REWRITE', titleSegments: [
    { key: 'year', value: '2013-2016', selection: 'REQUIRED', evidenceVerified: true, evidenceIds: ['fit-1'], removable: false, retentionPriority: 100 },
    { key: 'make', value: 'Ford', selection: 'REQUIRED', evidenceVerified: true, evidenceIds: ['fit-1'], removable: false, retentionPriority: 100 },
    { key: 'model', value: 'Fusion', selection: 'REQUIRED', evidenceVerified: true, evidenceIds: ['fit-1'], removable: false, retentionPriority: 100 },
    { key: 'part', value: 'Seat Belt Retractor', selection: 'REQUIRED', evidenceVerified: true, evidenceIds: ['evidence-1'], removable: false, retentionPriority: 100 },
    { key: 'side', value: 'Passenger Right Front Bucket Seat', selection: 'OPTIONAL_SELECTED', evidenceVerified: true, evidenceIds: ['evidence-2'], removable: false, retentionPriority: 10 },
    { key: 'manufacturerPartNumber', value: 'DG9Z54611B08AC', selection: 'OPTIONAL_SELECTED', evidenceVerified: true, evidenceIds: ['evidence-3'], removable: true, retentionPriority: 1 }
  ] }, { titleStructure: { selected: { id: 'general', segments: [
    { key: 'year', kind: 'field' }, { key: 'make', kind: 'field' }, { key: 'model', kind: 'field' },
    { key: 'part', kind: 'field' }, { key: 'side', kind: 'field', optional: true },
    { key: 'manufacturerPartNumber', kind: 'field', optional: true }, { key: 'sku', kind: 'field' }
  ] } } }, { resolved: { fields: { sku: { resolvedValue: '1581390' } } } });

  assert.match(result.generatedTitle, /Passenger Right Front Bucket Seat/);
  assert.equal(result.titleStructureAssembly.omittedForLength.includes('side'), false);
  assert.equal(result.titleStructureAssembly.omittedForLength.includes('manufacturerPartNumber'), true);
});

test('assembly preserves segment evidence IDs in diagnostics', () => {
  const result = assembleTitleFromConfiguredSegments({ titleAction: 'REWRITE', titleSegments: [
    { key: 'year', value: '2015', selection: 'REQUIRED', evidenceVerified: true, evidenceId: 'evidence-001', retentionPriority: 100 },
    { key: 'part', value: 'Tail Light', selection: 'REQUIRED', evidenceVerified: true, evidenceId: 'evidence-002', retentionPriority: 100 }
  ] }, { titleStructure: { selected: { id: 'simple', segments: [
    { key: 'year', kind: 'field' }, { key: 'part', kind: 'field' }, { key: 'sku', kind: 'field' }
  ] } } }, { resolved: { fields: { sku: { resolvedValue: '12345' } } } });

  assert.deepEqual(result.titleStructureAssembly.selectedEvidence, [
    { key: 'year', evidenceIds: ['evidence-001'] },
    { key: 'part', evidenceIds: ['evidence-002'] }
  ]);
  assert.equal(result.titleStructureAssembly.finalCharacterCount, result.generatedTitle.length);
});

test('assembly omits an optional segment whose exact value already appears in an earlier segment', () => {
  const result = assembleTitleFromConfiguredSegments({
    titleAction: 'REWRITE',
    titleSegments: [
      { key: 'yearOrRange', value: '2015', selection: 'REQUIRED', evidenceVerified: true, retentionPriority: 100 },
      { key: 'make', value: 'Ford', selection: 'REQUIRED', evidenceVerified: true, retentionPriority: 100 },
      { key: 'model', value: 'Fusion', selection: 'REQUIRED', evidenceVerified: true, retentionPriority: 100 },
      { key: 'part', value: 'AC Compressor Clutch', selection: 'REQUIRED', evidenceVerified: true, retentionPriority: 100 },
      { key: 'keyFitmentDetail', value: 'DG9Z19703L OEM', selection: 'OPTIONAL_SELECTED', evidenceVerified: true, retentionPriority: 60 },
      { key: 'manufacturerPartNumber', value: 'DG9Z19703L', selection: 'OPTIONAL_SELECTED', evidenceVerified: true, retentionPriority: 30 },
      { key: 'sku', value: '1581458', selection: 'REQUIRED', evidenceVerified: true, retentionPriority: 100 }
    ]
  }, {
    listingContext: { ipnPrefix: '682' },
    titleStructure: { selected: { id: 'general', segments: [
      { key: 'yearOrRange', kind: 'field' }, { key: 'make', kind: 'field' },
      { key: 'model', kind: 'field' }, { key: 'part', kind: 'field' },
      { key: 'keyFitmentDetail', kind: 'field', optional: true },
      { key: 'manufacturerPartNumber', kind: 'field', optional: true },
      { key: 'sku', kind: 'field' }
    ] } }
  }, { resolved: { fields: { sku: { resolvedValue: '1581458' }, brandMake: { resolvedValue: 'Ford' } } } });

  assert.equal(result.generatedTitle, '2015 Ford Fusion AC Compressor Clutch DG9Z19703L OEM 1581458');
  assert.deepEqual(result.titleStructureAssembly.omittedAsDuplicate, ['manufacturerPartNumber']);
});

test('invalid structure keeps the existing title as a safe review draft', () => {
  const existingTitle = '2015 Kia Optima Driver Left Steering Knuckle 1582547';
  const result = assembleTitleFromConfiguredSegments({
    titleAction: 'NEEDS_REVIEW',
    titleSegments: [
      { key: 'yearOrRange', value: '', selection: 'REQUIRED', evidenceVerified: false, retentionPriority: 100 },
      { key: 'make', value: 'Kia', selection: 'REQUIRED', evidenceVerified: true, retentionPriority: 100 },
      { key: 'model', value: '', selection: 'REQUIRED', evidenceVerified: false, retentionPriority: 100 },
      { key: 'part', value: 'Steering Knuckle', selection: 'REQUIRED', evidenceVerified: true, retentionPriority: 100 }
    ]
  }, {
    listingContext: { ipnPrefix: '515' },
    titleStructure: { selected: { id: 'general', segments: [
      { key: 'yearOrRange', kind: 'field' }, { key: 'make', kind: 'field' },
      { key: 'model', kind: 'field' }, { key: 'part', kind: 'field' }, { key: 'sku', kind: 'field' }
    ] } }
  }, {
    normalized: { fields: { existingTitle: { value: existingTitle } } },
    resolved: { fields: { title: { resolvedValue: existingTitle }, sku: { resolvedValue: '1582547' } } }
  });

  assert.equal(result.titleStructureAssembly.status, 'invalid');
  assert.equal(result.generatedTitle, existingTitle);
});

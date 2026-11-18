const test = require('node:test');
const assert = require('node:assert/strict');
const { assembleTitleFromConfiguredSegments } = require('../src/services/titleOptimizationTitleAssemblyService');

test('a terminology phrase spanning units remains aligned for optional reduction', () => {
  const result = assembleTitleFromConfiguredSegments({ titleSegments: [{ key: 'part', value: 'Old Name',
    contentUnits: [{ text: 'Old', required: true }, { text: 'Name', required: true }] },
    { key: 'detail', value: 'A'.repeat(75), contentUnits: [{ text: 'A'.repeat(75), required: false }] }]
  }, { terminologyRules: [{ sourceTerm: 'Old Name', replacementTerm: 'Canonical Product', action: 'replace' }],
    titleStructure: { selected: { segments: [{ key: 'part', kind: 'field' }, { key: 'detail', kind: 'field', optional: true }] } } },
  { resolved: { fields: { sku: { resolvedValue: '123' } } } });
  assert.equal(result.generatedTitle, 'Canonical Product 123');
  assert.equal(result.titleSegments[0].contentUnits[0].text, 'Canonical Product');
});

test('normalized duplicate units are removed before sacrificing an optional MPN', () => {
  const result = assembleTitleFromConfiguredSegments({ titleSegments: [
    { key: 'part', value: 'Power Steering Rack & Pinion Steering Gear', selection: 'REQUIRED', evidenceVerified: true,
      contentUnits: [{ text: 'Power Steering Rack & Pinion', required: true },
        { text: 'Steering Gear', required: false }] },
    { key: 'mpn', value: '1234567890', selection: 'OPTIONAL_SELECTED', evidenceVerified: true,
      contentUnits: [{ text: '1234567890', required: false }] }
  ] }, { terminologyRules: [{ sourceTerm: 'Steering Gear', replacementTerm: 'Steering Rack', action: 'replace' }],
    titleStructure: { selected: { segments: [{ key: 'part', kind: 'field' }, { key: 'mpn', kind: 'field', optional: true }] } } },
  { resolved: { fields: { sku: { resolvedValue: '123' } } } });
  assert.equal(result.generatedTitle, 'Power Steering Rack & Pinion 1234567890 123');
});

test('canonical side absorbs an identical side unit in the product name', () => {
  const result = assembleTitleFromConfiguredSegments({
    sideDecision: { side: 'Right', disposition: 'INCLUDED', evidenceIds: ['side'] },
    titleSegments: [{ key: 'part', value: 'Passenger Heated Side View Mirror', selection: 'REQUIRED',
      contentUnits: [{ text: 'Passenger', required: true }, { text: 'Heated Side View Mirror', required: true }] },
    { key: 'side', value: 'Passenger Right RH', evidenceVerified: true, selection: 'OPTIONAL_SELECTED' }]
  }, { titleStructure: { selected: { segments: [{ key: 'part', kind: 'field' }, { key: 'side', kind: 'field', optional: true }] } } },
  { resolved: { fields: { sku: { resolvedValue: '123' } } } });
  assert.equal(result.generatedTitle, 'Heated Side View Mirror Passenger Right RH 123');
});

test('removing an optional parenthetical never leaves a dangling fragment', () => {
  const result = assembleTitleFromConfiguredSegments({ titleSegments: [
    { key: 'part', value: 'A'.repeat(63), selection: 'REQUIRED', evidenceVerified: true },
    { key: 'detail', value: 'VIN Z (11th digit)', selection: 'OPTIONAL_SELECTED', evidenceVerified: true,
      contentUnits: [{ text: 'VIN Z', required: true }, { text: '(11th', required: false },
        { text: 'digit)', required: false }] }
  ] }, { titleStructure: { selected: { segments: [{ key: 'part', kind: 'field' },
    { key: 'detail', kind: 'field', optional: true }] } } },
  { resolved: { fields: { sku: { resolvedValue: '123' } } } });
  assert.equal(result.generatedTitle, `${'A'.repeat(63)} VIN Z 123`);
});

test('configured terminology does not expand an already normalized product phrase twice', () => {
  const result = assembleTitleFromConfiguredSegments({ titleSegments: [
    { key: 'part', value: 'Radio Stereo Receiver', selection: 'REQUIRED', evidenceVerified: true }
  ] }, { terminologyRules: [{ sourceTerm: 'Radio', replacementTerm: 'Radio Stereo Receiver', action: 'replace' }],
    titleStructure: { selected: { segments: [{ key: 'part', kind: 'field' }] } } },
  { resolved: { fields: { sku: { resolvedValue: '123' } } } });
  assert.equal(result.generatedTitle, 'Radio Stereo Receiver 123');
});

test('atomic optional details are removed individually and stop as soon as length fits', () => {
  const result = assembleTitleFromConfiguredSegments({ titleSegments: [
    { key: 'part', value: 'A'.repeat(46), selection: 'REQUIRED', evidenceVerified: true },
    { key: 'detail', value: 'Mandatory Detail Optional One Optional Two', selection: 'OPTIONAL_SELECTED',
      evidenceVerified: true, removable: false, contentUnits: [
        { text: 'Mandatory Detail', required: true, retentionPriority: 100 },
        { text: 'Optional One', required: false, retentionPriority: 10 },
        { text: 'Optional Two', required: false, retentionPriority: 20 }
      ] }
  ] }, { titleStructure: { selected: { segments: [{ key: 'part', kind: 'field' },
    { key: 'detail', kind: 'field', optional: true }] } } },
  { resolved: { fields: { sku: { resolvedValue: '123' } } } });
  assert.equal(result.generatedTitle, `${'A'.repeat(46)} Mandatory Detail Optional Two 123`);
  assert.equal(result.titleStructureAssembly.lengthAdjustments.length, 1);
});

test('explicit AI product decision repairs a displaced product segment without losing qualifiers', () => {
  const result = assembleTitleFromConfiguredSegments({
    productDecision: { resolved: true, part: 'Air Filter Housing', evidenceIds: ['part-source'] },
    vehicleDecision: { resolved: true, yearRange: '2015-2018', make: 'Jeep', model: 'Cherokee', evidenceIds: ['row-1'] },
    titleSegments: [{ key: 'year', value: '15-18', selection: 'REQUIRED' },
      { key: 'make', value: 'Cherokee', selection: 'REQUIRED' },
      { key: 'model', value: 'Air Filter Housing', selection: 'REQUIRED' },
      { key: 'part', value: '2.4L ED6 Federal', selection: 'REQUIRED' },
      { key: 'keyFitmentDetail', value: '', selection: 'OPTIONAL_OMITTED' }]
  }, { titleStructure: { selected: { segments: [{ key: 'year', kind: 'field' },
    { key: 'make', kind: 'field' }, { key: 'model', kind: 'field' }, { key: 'part', kind: 'field' },
    { key: 'keyFitmentDetail', kind: 'field', optional: true }] } } },
  { resolved: { fields: { sku: { resolvedValue: '123' } } } });
  assert.equal(result.generatedTitle, '2015-2018 Jeep Cherokee Air Filter Housing 2.4L ED6 Federal 123');
});

test('included qualifier repairs do not append a phrase already represented with intervening words', () => {
  const result = assembleTitleFromConfiguredSegments({ titleSegments: [
    { key: 'part', value: 'Engine Control Module ECU ECM', selection: 'REQUIRED', evidenceVerified: true }
  ], explicitQualifierDecisions: { module: { disposition: 'INCLUDED',
    titleRepresentation: 'Engine Control Module ECM', titleSegmentKeys: ['part'] } } },
  { titleStructure: { selected: { segments: [{ key: 'part', kind: 'field' }] } } },
  { resolved: { fields: { sku: { resolvedValue: '123' } } } });
  assert.equal(result.generatedTitle, 'Engine Control Module ECU ECM 123');
});

test('material decision restores a missing qualifier and prevents compaction from deleting it', () => {
  const result = assembleTitleFromConfiguredSegments({ titleSegments: [
    { key: 'part', value: 'Mirror', selection: 'REQUIRED', evidenceVerified: true },
    { key: 'detail', value: 'Power Heated Turn Signal', compactValue: 'Power Heated',
      selection: 'OPTIONAL_SELECTED', evidenceVerified: true, removable: true }
  ], materialRestrictions: [{ disposition: 'INCLUDED', appliesToAdvertisedTitle: true,
    buyerSelectionImpact: 'CHANGES_SELECTION', titleRepresentation: 'without power folding',
    titleSegmentKeys: ['detail'], evidenceIds: ['row-1'] }] },
  { titleStructure: { selected: { segments: [{ key: 'part', kind: 'field' },
    { key: 'detail', kind: 'field', optional: true }] } } },
  { resolved: { fields: { sku: { resolvedValue: '123' } } } });
  assert.match(result.generatedTitle, /without power folding/);
});

test('length repair retains the included fact from a mixed removable segment', () => {
  const result = assembleTitleFromConfiguredSegments({ titleSegments: [
    { key: 'part', value: 'A'.repeat(45), selection: 'REQUIRED', evidenceVerified: true },
    { key: 'detail', value: 'Extra optional decorative wording Thru 12/31/07',
      selection: 'OPTIONAL_SELECTED', evidenceVerified: true, removable: true }
  ], explicitQualifierDecisions: { cutoff: { disposition: 'INCLUDED', titleRepresentation: 'Thru 12/31/07',
    titleSegmentKeys: ['detail'], evidenceIds: ['row-1'] } } },
  { titleStructure: { selected: { segments: [{ key: 'part', kind: 'field' },
    { key: 'detail', kind: 'field', optional: true }] } } },
  { resolved: { fields: { sku: { resolvedValue: '123' } } } });
  assert.equal(result.generatedTitle, `${'A'.repeat(45)} Thru 12/31/07 123`);
});

test('assembly uses AI supplied equivalent compact wording before dropping a material segment', () => {
  const result = assembleTitleFromConfiguredSegments({ titleAction: 'REWRITE', titleSegments: [
    { key: 'part', value: 'A'.repeat(64), evidenceVerified: true, selection: 'REQUIRED', removable: false },
    { key: 'detail', value: 'Without Automatic Parking', compactValue: 'w/o Auto Park',
      evidenceVerified: true, selection: 'OPTIONAL_SELECTED', removable: false, retentionPriority: 95 }
  ] }, { titleStructure: { selected: { segments: [
    { key: 'part', kind: 'field' }, { key: 'detail', kind: 'field', optional: true }
  ] } } }, { resolved: { fields: { sku: { resolvedValue: '1' } } } });
  assert.equal(result.generatedTitle, `${'A'.repeat(64)} w/o Auto Park 1`);
  assert.ok(result.generatedTitle.length <= 80);
});

test('assembly removes only an AI-declared safe unsupported restricted phrase from a mixed segment', () => {
  const result = assembleTitleFromConfiguredSegments({ titleAction: 'REWRITE',
    explicitQualifierDecisions: { tested: { disposition: 'SAFE_TO_OMIT', titleRepresentation: '', reason: 'Unsupported' } },
    materialRestrictions: [{ detail: 'Tested', disposition: 'SAFE_TO_OMIT', buyerSelectionImpact: 'NO_CHANGE' }],
    restrictedTermDecisions: [{ term: 'Tested', used: true, evidenceVerified: false }],
    titleSegments: [{ key: 'part', value: 'Engine', selection: 'REQUIRED' },
      { key: 'detail', value: 'Thru 11/28/10 Tested', selection: 'OPTIONAL_SELECTED', removable: false }]
  }, { restrictedTerms: { rules: [{ term: 'Tested', ruleType: 'requires-authorization' }] },
    titleStructure: { selected: { segments: [{ key: 'part', kind: 'field' },
      { key: 'detail', kind: 'field', optional: true }] } } },
  { resolved: { fields: { sku: { resolvedValue: '123' } } } });
  assert.equal(result.generatedTitle, 'Engine Thru 11/28/10 123');
});

test('compaction stops after one sufficient change and preserves a second detail', () => {
  const result = assembleTitleFromConfiguredSegments({ titleAction: 'REWRITE', titleSegments: [
    { key: 'part', value: 'A'.repeat(45), selection: 'REQUIRED', evidenceVerified: true, removable: false },
    { key: 'first', value: 'Without Automatic Parking', compactValue: 'w/o Auto Park',
      selection: 'OPTIONAL_SELECTED', evidenceVerified: true, removable: false },
    { key: 'second', value: 'Long Detail', compactValue: 'Detail',
      selection: 'OPTIONAL_SELECTED', evidenceVerified: true, removable: false }
  ] }, { titleStructure: { selected: { segments: [{ key: 'part', kind: 'field' },
    { key: 'first', kind: 'field', optional: true }, { key: 'second', kind: 'field', optional: true }] } } },
  { resolved: { fields: { sku: { resolvedValue: '123' } } } });
  assert.equal(result.titleStructureAssembly.compactedSegments.length, 1);
  assert.match(result.generatedTitle, /w\/o Auto Park Long Detail 123$/);
});

test('compact wording cannot drop a configured must-preserve acronym', () => {
  const result = assembleTitleFromConfiguredSegments({ titleAction: 'REWRITE', titleSegments: [
    { key: 'part', value: 'A'.repeat(65) + ' ECM', compactValue: 'Control Module',
      selection: 'REQUIRED', evidenceVerified: true, removable: false },
    { key: 'detail', value: 'Material Detail', selection: 'OPTIONAL_SELECTED',
      evidenceVerified: true, removable: false }
  ] }, { restrictedTerms: { rules: [{ term: 'ECM', ruleType: 'must-preserve' }] },
    titleStructure: { selected: { segments: [{ key: 'part', kind: 'field' },
      { key: 'detail', kind: 'field', optional: true }] } } },
  { resolved: { fields: { sku: { resolvedValue: '123' } } } });
  assert.match(result.generatedTitle, /ECM/);
  assert.deepEqual(result.titleStructureAssembly.compactedSegments, []);
});

test('assembly repairs included qualifiers into their configured field segments', () => {
  const result = assembleTitleFromConfiguredSegments({
    titleAction: 'REWRITE',
    vehicleDecision: { resolved: true, yearRange: '2008-2011', make: 'Ford', model: 'Taurus', evidenceIds: ['evidence-001'] },
    explicitQualifierDecisions: {
      displacement: { disposition: 'INCLUDED', evidenceIds: ['evidence-001'],
        titleSegmentKeys: ['engineSize'], titleRepresentation: '3.5L', reason: 'Supported.' },
      cutoff: { disposition: 'INCLUDED', evidenceIds: ['evidence-001'],
        titleSegmentKeys: ['approvedDescriptor'], titleRepresentation: 'Thru 11/28/10', reason: 'Supported.' }
    },
    titleSegments: [
      { key: 'year', value: '08-11', selection: 'REQUIRED', evidenceVerified: true },
      { key: 'make', value: 'TAURUS', selection: 'REQUIRED', evidenceVerified: true },
      { key: 'model', value: 'Engine', selection: 'REQUIRED', evidenceVerified: true },
      { key: 'engineLiteral', value: '3.5L Thru 11/28/10 Fits', selection: 'REQUIRED', evidenceVerified: true },
      { key: 'engineSize', value: '', selection: 'OPTIONAL_OMITTED', evidenceVerified: false },
      { key: 'approvedDescriptor', value: '', selection: 'OPTIONAL_OMITTED', evidenceVerified: false }
    ]
  }, {
    titleStructure: { selected: { id: 'engines', segments: [
      { key: 'year', kind: 'field' }, { key: 'make', kind: 'field' }, { key: 'model', kind: 'field' },
      { key: 'engineLiteral', kind: 'literal', label: 'Engine' },
      { key: 'engineSize', kind: 'field', optional: true },
      { key: 'approvedDescriptor', kind: 'field', optional: true }, { key: 'sku', kind: 'field' }
    ] } }
  }, { resolved: { fields: { sku: { resolvedValue: '1608456' } } } });

  assert.equal(result.generatedTitle,
    '2008-2011 Ford Taurus Engine 3.5L Thru 11/28/10 1608456');
  assert.equal(result.titleSegments.find(segment => segment.key === 'engineLiteral').value, 'Engine');
  assert.equal(result.titleSegments.find(segment => segment.key === 'engineSize').value, '3.5L');
  assert.equal(result.titleSegments.find(segment => segment.key === 'approvedDescriptor').value, 'Thru 11/28/10');
});

test('assembly does not duplicate an included qualifier already represented in another segment', () => {
  const result = assembleTitleFromConfiguredSegments({
    titleAction: 'REWRITE',
    explicitQualifierDecisions: {
      displacement: { disposition: 'INCLUDED', evidenceIds: ['evidence-001'],
        titleSegmentKeys: ['part'], titleRepresentation: '2.4L', reason: 'Supported.' }
    },
    titleSegments: [
      { key: 'yearOrRange', value: '2015-2018', selection: 'REQUIRED', evidenceVerified: true },
      { key: 'make', value: 'Jeep', selection: 'REQUIRED', evidenceVerified: true },
      { key: 'model', value: 'Cherokee', selection: 'REQUIRED', evidenceVerified: true },
      { key: 'part', value: 'Air Filter Housing', selection: 'REQUIRED', evidenceVerified: true },
      { key: 'keyFitmentDetail', value: '2.4L ED8 PZEV ED6 Federal', selection: 'OPTIONAL_SELECTED', evidenceVerified: true,
        removable: false, retentionPriority: 95 }
    ]
  }, { titleStructure: { selected: { id: 'general', segments: [
    { key: 'yearOrRange', kind: 'field' }, { key: 'make', kind: 'field' },
    { key: 'model', kind: 'field' }, { key: 'part', kind: 'field' },
    { key: 'keyFitmentDetail', kind: 'field', optional: true }, { key: 'sku', kind: 'field' }
  ] } } }, { resolved: { fields: { sku: { resolvedValue: '1609946' } } } });

  assert.equal(result.generatedTitle,
    '2015-2018 Jeep Cherokee Air Filter Housing 2.4L ED8 PZEV ED6 Federal 1609946');
  assert.deepEqual(result.titleStructureAssembly.qualifierRepairs, []);
});

test('assembly removes a trailing Fits token from a build-date qualifier representation', () => {
  const result = assembleTitleFromConfiguredSegments({
    titleAction: 'REWRITE',
    vehicleDecision: { resolved: true, yearRange: '2008-2011', make: 'Ford', model: 'Taurus', evidenceIds: ['evidence-001'] },
    explicitQualifierDecisions: {
      cutoff: { disposition: 'INCLUDED', evidenceIds: ['evidence-001'],
        titleSegmentKeys: ['approvedDescriptor'], titleRepresentation: 'Thru 11/28/10 Fits', reason: 'Supported.' }
    },
    titleSegments: [
      { key: 'year', value: '2008-2011', selection: 'REQUIRED', evidenceVerified: true },
      { key: 'make', value: 'Ford', selection: 'REQUIRED', evidenceVerified: true },
      { key: 'model', value: 'Taurus', selection: 'REQUIRED', evidenceVerified: true },
      { key: 'engineLiteral', value: 'Engine', selection: 'REQUIRED', evidenceVerified: true },
      { key: 'approvedDescriptor', value: '', selection: 'OPTIONAL_OMITTED', evidenceVerified: false },
      { key: 'sku', value: '1608456', selection: 'REQUIRED', evidenceVerified: true }
    ]
  }, {
    titleStructure: { selected: { id: 'engines', segments: [
      { key: 'year', kind: 'field' }, { key: 'make', kind: 'field' }, { key: 'model', kind: 'field' },
      { key: 'engineLiteral', kind: 'literal', label: 'Engine' },
      { key: 'approvedDescriptor', kind: 'field', optional: true }, { key: 'sku', kind: 'field' }
    ] } }
  }, { resolved: { fields: { sku: { resolvedValue: '1608456' } } } });

  assert.equal(result.generatedTitle, '2008-2011 Ford Taurus Engine Thru 11/28/10 1608456');
  assert.equal(result.titleStructureAssembly.qualifierRepairs[0].value, 'Thru 11/28/10');
});

test('assembly suppresses a segment whose meaning is already contained in an earlier segment', () => {
  const result = assembleTitleFromConfiguredSegments({
    titleAction: 'REWRITE',
    titleSegments: [
      { key: 'part', value: 'Radio Stereo Receiver', selection: 'REQUIRED', evidenceVerified: true },
      { key: 'detail', value: 'Stereo Receiver', selection: 'REQUIRED', evidenceVerified: true },
      { key: 'sku', value: '1611302', selection: 'REQUIRED', evidenceVerified: true }
    ]
  }, { titleStructure: { selected: { id: 'general', segments: [
    { key: 'part', kind: 'field' }, { key: 'detail', kind: 'field' }, { key: 'sku', kind: 'field' }
  ] } } }, { resolved: { fields: { sku: { resolvedValue: '1611302' } } } });

  assert.equal(result.generatedTitle, 'Radio Stereo Receiver 1611302');
  assert.deepEqual(result.titleStructureAssembly.omittedAsDuplicate, ['detail']);
});

test('over-limit assembly removes an optional MPN even when AI marks it non-removable', () => {
  const result = assembleTitleFromConfiguredSegments({
    titleAction: 'REWRITE',
    titleSegments: [
      { key: 'part', value: 'Master Power Window Switch Driver Left LH Front Door Without Memory Seat', selection: 'REQUIRED', evidenceVerified: true, removable: false },
      { key: 'manufacturerPartNumber', value: '935703S000RAS', selection: 'OPTIONAL_SELECTED', evidenceVerified: true, removable: false, retentionPriority: 99 },
      { key: 'sku', value: '1580661', selection: 'REQUIRED', evidenceVerified: true, removable: false }
    ]
  }, { titleStructure: { selected: { id: 'general', segments: [
    { key: 'part', kind: 'field' },
    { key: 'manufacturerPartNumber', label: 'Manufacturer Part Number', kind: 'field', optional: true },
    { key: 'sku', kind: 'field' }
  ] } } }, { resolved: { fields: { sku: { resolvedValue: '1580661' } } } });

  assert.equal(result.generatedTitle, 'Master Power Window Switch Driver Left LH Front Door Without Memory Seat 1580661');
  assert.deepEqual(result.titleStructureAssembly.omittedForLength, ['manufacturerPartNumber']);
});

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

test('assembly binds an evidenced side family to the exact v5 wording without losing placement', () => {
  for (const sample of [
    { side: 'Driver Left', supplied: 'Driver Left Front', expected: 'Driver Left LH Front' },
    { side: 'Passenger Right RH', supplied: 'Passenger Right Rear', expected: 'Passenger Right RH Rear' }
  ]) {
    const result = assembleTitleFromConfiguredSegments({
      titleAction: 'REWRITE',
      sideDecision: {
        side: sample.side,
        placement: sample.supplied.endsWith('Front') ? 'Front' : 'Rear',
        disposition: 'INCLUDED',
        evidenceIds: ['side-evidence-001']
      },
      titleSegments: [
        { key: 'yearOrRange', value: '2015', selection: 'REQUIRED', evidenceVerified: true },
        { key: 'make', value: 'Toyota', selection: 'REQUIRED', evidenceVerified: true },
        { key: 'model', value: 'Camry', selection: 'REQUIRED', evidenceVerified: true },
        { key: 'part', value: 'Door Handle', selection: 'REQUIRED', evidenceVerified: true },
        { key: 'side', value: sample.supplied, selection: 'OPTIONAL_SELECTED', evidenceVerified: true,
          evidenceIds: ['side-evidence-001'], removable: false, retentionPriority: 95 }
      ]
    }, {
      titleStructure: { selected: { id: 'general', segments: [
        { key: 'yearOrRange', kind: 'field' }, { key: 'make', kind: 'field' },
        { key: 'model', kind: 'field' }, { key: 'part', kind: 'field' },
        { key: 'side', label: 'Side', kind: 'field', optional: true },
        { key: 'sku', kind: 'field' }
      ] } }
    }, { resolved: { fields: { sku: { resolvedValue: '1588507' } } } });

    assert.equal(result.titleSegments.find(segment => segment.key === 'side').value, sample.expected);
    assert.match(result.generatedTitle, new RegExp(`${sample.expected} 1588507$`));
  }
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

test('assembly renders required content first then admits verified optionals one at a time within 80 characters', () => {
  const result = assembleTitleFromConfiguredSegments({
    titleAction: 'REWRITE',
    titleSegments: [
      { key: 'yearOrRange', value: '2015', selection: 'REQUIRED', evidenceVerified: true,
        contentUnits: [{ text: '2015', required: true, retentionPriority: 100, evidenceIds: ['fit-1'] }] },
      { key: 'make', value: 'Dodge', selection: 'REQUIRED', evidenceVerified: true,
        contentUnits: [{ text: 'Dodge', required: true, retentionPriority: 100, evidenceIds: ['fit-1'] }] },
      { key: 'model', value: '1500 Pickup', selection: 'REQUIRED', evidenceVerified: true,
        contentUnits: [{ text: '1500 Pickup', required: true, retentionPriority: 100, evidenceIds: ['fit-1'] }] },
      { key: 'part', value: 'Radio Stereo Receiver Head Unit', selection: 'REQUIRED', evidenceVerified: true,
        contentUnits: [{ text: 'Radio Stereo Receiver Head Unit', required: true, retentionPriority: 100, evidenceIds: ['part-1'] }] },
      { key: 'keyFitmentDetail', value: '8.4 Touchscreen RA4 Navigation Uconnect Bluetooth',
        selection: 'OPTIONAL_SELECTED', evidenceVerified: true, removable: true, retentionPriority: 80,
        contentUnits: [
          { text: '8.4 Touchscreen', required: false, retentionPriority: 80,
            presentInSourceTitle: false, removalClass: 'descriptor', evidenceIds: ['fit-1'] },
          { text: 'RA4 Navigation', required: false, retentionPriority: 80,
            presentInSourceTitle: true, removalClass: 'descriptor', evidenceIds: ['title-1', 'fit-1'] },
          { text: 'Uconnect Bluetooth', required: false, retentionPriority: 70,
            presentInSourceTitle: false, removalClass: 'descriptor', evidenceIds: ['fit-1'] }
        ] },
      { key: 'manufacturerPartNumber', value: '68238619AF', selection: 'OPTIONAL_SELECTED',
        evidenceVerified: true, removable: true, retentionPriority: 20,
        contentUnits: [{ text: '68238619AF', required: false, retentionPriority: 20,
          presentInSourceTitle: false, removalClass: 'mpn', evidenceIds: ['mpn-1'] }] },
      { key: 'sku', value: '1613657', selection: 'REQUIRED', evidenceVerified: true }
    ]
  }, {
    titleStructure: { selected: { id: 'general', segments: [
      { key: 'yearOrRange', kind: 'field' }, { key: 'make', kind: 'field' },
      { key: 'model', kind: 'field' }, { key: 'part', kind: 'field' },
      { key: 'keyFitmentDetail', kind: 'field', optional: true },
      { key: 'manufacturerPartNumber', kind: 'field', optional: true },
      { key: 'sku', kind: 'field' }
    ] } }
  }, { resolved: { fields: { sku: { resolvedValue: '1613657' } } } });

  assert.equal(result.generatedTitle,
    '2015 Dodge 1500 Pickup Radio Stereo Receiver Head Unit RA4 Navigation 1613657');
  assert.ok(result.generatedTitle.length <= 80);
  assert.deepEqual(result.titleStructureAssembly.optionalBudgetDecisions.map(item =>
    ({ text: item.text, decision: item.decision })), [
    { text: 'RA4 Navigation', decision: 'included' },
    { text: '8.4 Touchscreen', decision: 'omitted-for-budget' },
    { text: 'Uconnect Bluetooth', decision: 'omitted-for-budget' },
    { text: '68238619AF', decision: 'omitted-for-budget' }
  ]);
});

test('optional AI unit remains removable when its removal class is mislabeled material', () => {
  const result = assembleTitleFromConfiguredSegments({
    vehicleDecision: { resolved: true, yearRange: '2015', make: 'Dodge', model: '1500 Pickup', evidenceIds: ['fit'] },
    productDecision: { resolved: true, part: 'Radio Stereo Receiver With Navigation', evidenceIds: ['part'] },
    titleSegments: [
      { key: 'part', selection: 'REQUIRED', evidenceVerified: true, removable: false, contentUnits: [
        { text: 'Radio Stereo Receiver With Navigation', required: true, removalClass: 'material', evidenceIds: ['part'] }
      ] },
      { key: 'keyFitmentDetail', selection: 'OPTIONAL_SELECTED', evidenceVerified: true, removable: true,
        contentUnits: [{ text: '8.4" Touchscreen RA4 Uconnect Bluetooth', required: false,
          removalClass: 'material', retentionPriority: 5, evidenceIds: ['fit'] }] }
    ]
  }, { titleStructure: { selected: { segments: [
    { key: 'year', kind: 'field' }, { key: 'make', kind: 'field' }, { key: 'model', kind: 'field' },
    { key: 'part', kind: 'field' }, { key: 'keyFitmentDetail', kind: 'field' }, { key: 'sku', kind: 'field' }
  ] } } }, { resolved: { fields: { sku: { resolvedValue: '1613657' } } } });

  assert.equal(result.generatedTitle, '2015 Dodge 1500 Pickup Radio Stereo Receiver With Navigation 1613657');
  assert.ok(result.generatedTitle.length <= 80);
  assert.equal(result.titleStructureAssembly.optionalBudgetDecisions[0].decision, 'omitted-for-budget');
});

test('terminology replacement does not duplicate a replacement phrase already in the product', () => {
  const result = assembleTitleFromConfiguredSegments({
    vehicleDecision: { resolved: true, yearRange: '2015-2018', make: 'Jeep', model: 'Cherokee', evidenceIds: ['fit'] },
    productDecision: { resolved: true, part: 'Air Cleaner Air Filter Box Housing', evidenceIds: ['part'] },
    titleSegments: [{ key: 'part', selection: 'REQUIRED', evidenceVerified: true, contentUnits: [
      { text: 'Air Cleaner Air Filter Box Housing', required: true, removalClass: 'material', evidenceIds: ['part'] }
    ] }]
  }, {
    terminologyRules: [{ id: 'air-cleaner', sourceTerm: 'Air Cleaner', replacementTerm: 'Air Filter Box', action: 'replace' }],
    titleStructure: { selected: { segments: [
      { key: 'year', kind: 'field' }, { key: 'make', kind: 'field' }, { key: 'model', kind: 'field' },
      { key: 'part', kind: 'field' }, { key: 'sku', kind: 'field' }
    ] } }
  }, { resolved: { fields: { sku: { resolvedValue: '1609946' } } } });

  assert.equal(result.generatedTitle, '2015-2018 Jeep Cherokee Air Filter Box Housing 1609946');
});

test('source-title presence cannot authorize an optional fact without independent trusted evidence', () => {
  const result = assembleTitleFromConfiguredSegments({ titleAction: 'REWRITE', titleSegments: [
    { key: 'part', value: 'Radio Receiver', selection: 'REQUIRED', evidenceVerified: true,
      contentUnits: [{ text: 'Radio Receiver', required: true, removalClass: 'material', evidenceIds: ['fit-1'] }] },
    { key: 'detail', value: 'Navigation', selection: 'OPTIONAL_SELECTED', evidenceVerified: true, removable: true,
      contentUnits: [{ text: 'Navigation', required: false, removalClass: 'descriptor', retentionPriority: 90,
        presentInSourceTitle: true, independentlyVerified: false, evidenceIds: ['current-title-1'] }] }
  ] }, { titleStructure: { selected: { segments: [
    { key: 'part', kind: 'field' }, { key: 'detail', kind: 'field', optional: true }, { key: 'sku', kind: 'field' }
  ] } } }, { resolved: { fields: { sku: { resolvedValue: '1613657' } } } });

  assert.equal(result.generatedTitle, 'Radio Receiver 1613657');
  assert.equal(result.titleStructureAssembly.optionalBudgetDecisions[0].decision, 'excluded-unverified');
});

test('configured optional class priority outranks source-title preference', () => {
  const result = assembleTitleFromConfiguredSegments({ titleAction: 'REWRITE', titleSegments: [
    { key: 'part', value: 'A'.repeat(55), selection: 'REQUIRED', evidenceVerified: true,
      contentUnits: [{ text: 'A'.repeat(55), required: true, removalClass: 'material', evidenceIds: ['part-1'] }] },
    { key: 'detail', value: 'Source Filler Useful Detail', selection: 'OPTIONAL_SELECTED',
      evidenceVerified: true, removable: true, contentUnits: [
        { text: 'Source Filler', required: false, removalClass: 'filler', retentionPriority: 80,
          presentInSourceTitle: true, independentlyVerified: true, evidenceIds: ['title-1', 'detail-1'] },
        { text: 'Useful Detail', required: false, removalClass: 'descriptor', retentionPriority: 80,
          presentInSourceTitle: false, independentlyVerified: true, evidenceIds: ['detail-2'] }
      ] }
  ] }, { systemRules: [{ id: 'SR-08', behavior:
    'When over 80 characters remove in this order: 1. synonym 2. duplicate 3. filler 4. MPN 5. descriptor' }],
  titleStructure: { selected: { segments: [
    { key: 'part', kind: 'field' }, { key: 'detail', kind: 'field', optional: true }, { key: 'sku', kind: 'field' }
  ] } } }, { resolved: { fields: { sku: { resolvedValue: '1613657' } } } });

  assert.equal(result.generatedTitle, `${'A'.repeat(55)} Useful Detail 1613657`);
  assert.deepEqual(result.titleStructureAssembly.optionalBudgetDecisions.map(item => item.text),
    ['Useful Detail', 'Source Filler']);
});

test('verified source-title optional wins before an equally classified external optional', () => {
  const result = assembleTitleFromConfiguredSegments({ titleAction: 'REWRITE', titleSegments: [
    { key: 'part', selection: 'REQUIRED', evidenceVerified: true, contentUnits: [
      { text: 'A'.repeat(53), required: true, removalClass: 'material', evidenceIds: ['part'] }
    ] },
    { key: 'detail', selection: 'OPTIONAL_SELECTED', evidenceVerified: true, removable: true, contentUnits: [
      { text: 'Source Option', required: false, removalClass: 'descriptor', retentionPriority: 40,
        presentInSourceTitle: true, independentlyVerified: true, evidenceIds: ['title', 'fit'] },
      { text: 'External Option', required: false, removalClass: 'descriptor', retentionPriority: 90,
        presentInSourceTitle: false, independentlyVerified: true, evidenceIds: ['specifics'] }
    ] }
  ] }, { titleStructure: { selected: { segments: [
    { key: 'part', kind: 'field' }, { key: 'detail', kind: 'field', optional: true }, { key: 'sku', kind: 'field' }
  ] } } }, { resolved: { fields: { sku: { resolvedValue: '1613657' } } } });

  assert.equal(result.generatedTitle, `${'A'.repeat(53)} Source Option 1613657`);
  assert.deepEqual(result.titleStructureAssembly.optionalBudgetDecisions.map(item => item.text),
    ['Source Option', 'External Option']);
});

test('runtime identity is not repeated by an identity-only detail unit', () => {
  const result = assembleTitleFromConfiguredSegments({
    vehicleDecision: { resolved: true, yearRange: '2015-2018', make: 'Jeep', model: 'Cherokee', evidenceIds: ['fit'] },
    titleSegments: [
      { key: 'part', selection: 'REQUIRED', evidenceVerified: true, contentUnits: [
        { text: 'Air Cleaner', required: true, removalClass: 'material', evidenceIds: ['part'] }
      ] },
      { key: 'detail', selection: 'OPTIONAL_SELECTED', evidenceVerified: true, removable: true, contentUnits: [
        { text: 'Fits 2015-2018 Jeep Cherokee', required: false, removalClass: 'duplicate', evidenceIds: ['fit'] },
        { text: '2.4L', required: false, removalClass: 'descriptor', evidenceIds: ['fit'] }
      ] }
    ]
  }, { titleStructure: { selected: { segments: [
    { key: 'year', kind: 'field' }, { key: 'make', kind: 'field' }, { key: 'model', kind: 'field' },
    { key: 'part', kind: 'field' }, { key: 'detail', kind: 'field', optional: true }, { key: 'sku', kind: 'field' }
  ] } } }, { resolved: { fields: { sku: { resolvedValue: '1609946' } } } });

  assert.equal(result.generatedTitle, '2015-2018 Jeep Cherokee Air Cleaner 2.4L 1609946');
  assert.equal(result.generatedTitle.match(/2015-2018/g).length, 1);
});

test('canonical side removes side aliases from a mixed placement unit', () => {
  const result = assembleTitleFromConfiguredSegments({
    vehicleDecision: { resolved: true, yearRange: '2019-2025', make: 'Chevrolet', model: 'Blazer', evidenceIds: ['fit'] },
    sideDecision: { disposition: 'INCLUDED', side: 'Driver Left LH', evidenceIds: ['side'] },
    titleSegments: [
      { key: 'part', selection: 'REQUIRED', evidenceVerified: true, contentUnits: [
        { text: 'Power Window Motor', required: true, removalClass: 'material', evidenceIds: ['part'] }
      ] },
      { key: 'detail', selection: 'REQUIRED', evidenceVerified: true, contentUnits: [
        { text: 'Front Driver Left Door', required: true, removalClass: 'material', evidenceIds: ['fit'] }
      ] }
    ]
  }, { titleStructure: { selected: { segments: [
    { key: 'year', kind: 'field' }, { key: 'make', kind: 'field' }, { key: 'model', kind: 'field' },
    { key: 'part', kind: 'field' }, { key: 'side', kind: 'field' }, { key: 'detail', kind: 'field' },
    { key: 'sku', kind: 'field' }
  ] } } }, { resolved: { fields: { sku: { resolvedValue: '1611291' } } } });

  assert.equal(result.generatedTitle,
    '2019-2025 Chevrolet Blazer Power Window Motor Driver Left LH Front Door 1611291');
});

test('mixed material segments still budget their optional units sequentially', () => {
  const result = assembleTitleFromConfiguredSegments({ titleAction: 'REWRITE', titleSegments: [
    { key: 'part', value: 'A'.repeat(45), selection: 'REQUIRED', evidenceVerified: true,
      contentUnits: [{ text: 'A'.repeat(45), required: true, removalClass: 'material', evidenceIds: ['part-1'] }] },
    { key: 'detail', value: 'VIN Z Decorative Finish', selection: 'OPTIONAL_SELECTED',
      evidenceVerified: true, removable: false, contentUnits: [
        { text: 'VIN Z', required: true, removalClass: 'material', retentionPriority: 100, evidenceIds: ['fit-1'] },
        { text: 'Decorative Finish', required: false, removalClass: 'descriptor', retentionPriority: 20,
          presentInSourceTitle: false, independentlyVerified: true, evidenceIds: ['detail-1'] }
      ] }
  ] }, { titleStructure: { selected: { segments: [
    { key: 'part', kind: 'field' }, { key: 'detail', kind: 'field', optional: true }, { key: 'sku', kind: 'field' }
  ] } } }, { resolved: { fields: { sku: { resolvedValue: '1611302' } } } });

  assert.equal(result.generatedTitle, `${'A'.repeat(45)} VIN Z Decorative Finish 1611302`);
  assert.equal(result.titleStructureAssembly.optionalBudgetDecisions[0].text, 'Decorative Finish');
});

test('required part shortening cannot weaken the selected product identity', () => {
  const part = 'Air Bag Control Module Sensor Assembly with Mounting Bracket';
  const result = assembleTitleFromConfiguredSegments({ titleAction: 'REWRITE',
    productDecision: { resolved: true, part, evidenceIds: ['part-1'] }, titleSegments: [
      { key: 'year', value: '2015-2018', selection: 'REQUIRED', evidenceVerified: true },
      { key: 'make', value: 'Jeep', selection: 'REQUIRED', evidenceVerified: true },
      { key: 'model', value: 'Grand Cherokee', selection: 'REQUIRED', evidenceVerified: true },
      { key: 'part', value: part, selection: 'REQUIRED', evidenceVerified: true, removable: false,
        contentUnits: [{ text: part, shortText: 'Control Module', required: true,
          removalClass: 'material', retentionPriority: 100, evidenceIds: ['part-1'] }] }
    ] }, { titleStructure: { selected: { segments: [
      { key: 'year', kind: 'field' }, { key: 'make', kind: 'field' }, { key: 'model', kind: 'field' },
      { key: 'part', kind: 'field' }, { key: 'sku', kind: 'field' }
    ] } } }, { resolved: { fields: { sku: { resolvedValue: '1611302' } } } });

  assert.match(result.generatedTitle, /Air Bag Control Module Sensor Assembly/);
  assert.equal(result.titleStructureAssembly.compactedSegments.length, 0);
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

test('scoped alternative-application claims are not rendered into the selected application', () => {
  const result = assembleTitleFromConfiguredSegments({
    vehicleDecision: { resolved: true, yearRange: '2015-2018', make: 'Jeep', model: 'Cherokee',
      evidenceIds: ['application-ed8'] },
    claimDecisions: [
      { claimId: 'ed8', disposition: 'REQUIRED', text: 'ED8 PZEV', shortText: 'ED8',
        evidenceIds: ['fit-ed8'], applicationIds: ['application-ed8'], yearScopes: ['2015-2018'],
        aliases: [], segmentKey: 'detail', unitIndex: 0 },
      { claimId: 'ed6', disposition: 'NOT_APPLICABLE', text: 'ED6 Federal', shortText: 'ED6',
        evidenceIds: ['fit-ed6'], applicationIds: ['application-ed6'], yearScopes: ['2018'],
        aliases: [], segmentKey: 'detail', unitIndex: 1 }
    ],
    titleSegments: [{ key: 'part', evidenceVerified: true, contentUnits: [
      { text: 'Air Filter Box', required: true, removalClass: 'material', evidenceIds: ['part'] }
    ] }, { key: 'detail', evidenceVerified: true, contentUnits: [
      { text: 'ED8 PZEV', required: true, removalClass: 'material', evidenceIds: ['fit-ed8'] },
      { text: 'ED6 Federal', required: true, removalClass: 'material', evidenceIds: ['fit-ed6'] }
    ] }]
  }, { titleStructure: { selected: { segments: [
    { key: 'year', kind: 'field' }, { key: 'make', kind: 'field' }, { key: 'model', kind: 'field' },
    { key: 'part', kind: 'field' }, { key: 'detail', kind: 'field' }, { key: 'sku', kind: 'field' }
  ] } } }, { resolved: { fields: { sku: { resolvedValue: '1609946' } } } });

  assert.equal(result.generatedTitle, '2015-2018 Jeep Cherokee Air Filter Box ED8 PZEV 1609946');
  assert.equal(result.generatedTitle.includes('ED6'), false);
});

test('canonical side removes equivalent side aliases from other segments', () => {
  const result = assembleTitleFromConfiguredSegments({
    vehicleDecision: { resolved: true, yearRange: '2019-2025', make: 'Chevrolet', model: 'Blazer', evidenceIds: ['fit'] },
    sideDecision: { disposition: 'INCLUDED', side: 'Driver Left LH', evidenceIds: ['side'] },
    claimDecisions: [{ claimId: 'front-driver', disposition: 'REQUIRED', text: 'Front Driver', shortText: 'Front',
      evidenceIds: ['fit'], applicationIds: ['fit'], yearScopes: ['2019-2025'], aliases: ['Driver'],
      segmentKey: 'detail', unitIndex: 0 }],
    titleSegments: [{ key: 'part', evidenceVerified: true, contentUnits: [
      { text: 'Power Window Motor', required: true, removalClass: 'material', evidenceIds: ['part'] }
    ] }, { key: 'detail', evidenceVerified: true, contentUnits: [
      { text: 'Front Driver', shortText: 'Front', required: true, removalClass: 'material', evidenceIds: ['fit'] }
    ] }]
  }, { titleStructure: { selected: { segments: [
    { key: 'year', kind: 'field' }, { key: 'make', kind: 'field' }, { key: 'model', kind: 'field' },
    { key: 'part', kind: 'field' }, { key: 'side', kind: 'field' }, { key: 'detail', kind: 'field' },
    { key: 'sku', kind: 'field' }
  ] } } }, { resolved: { fields: { sku: { resolvedValue: '1611291' } } } });

  assert.equal(result.generatedTitle,
    '2019-2025 Chevrolet Blazer Power Window Motor Driver Left LH Front 1611291');
});

test('a partial-year required claim cannot render globally without its year scope', () => {
  const existingTitle = 'Carrier Rear LWB 3.3L Fits 17-19 SANTA FE 1611848';
  const result = assembleTitleFromConfiguredSegments({
    vehicleDecision: { resolved: true, yearRange: '2017-2019', make: 'Hyundai', model: 'Santa Fe',
      evidenceIds: ['application-2017-2018', 'application-2019'] },
    claimDecisions: [{ claimId: '2019-lwb', disposition: 'REQUIRED', text: 'LWB 3.3L', shortText: '',
      evidenceIds: ['fit-2019'], applicationIds: ['application-2019'], yearScopes: ['2019'], aliases: [],
      segmentKey: 'detail', unitIndex: 0, reason: 'Only the 2019 application requires LWB 3.3L.' }],
    titleSegments: [{ key: 'part', evidenceVerified: true, contentUnits: [
      { text: 'Rear Differential Carrier', required: true, removalClass: 'material', evidenceIds: ['part'] }
    ] }, { key: 'detail', evidenceVerified: true, contentUnits: [
      { text: 'LWB 3.3L', required: true, removalClass: 'material', evidenceIds: ['fit-2019'] }
    ] }]
  }, { titleStructure: { selected: { segments: [
    { key: 'year', kind: 'field' }, { key: 'make', kind: 'field' }, { key: 'model', kind: 'field' },
    { key: 'part', kind: 'field' }, { key: 'detail', kind: 'field' }, { key: 'sku', kind: 'field' }
  ] } } }, { normalized: { fields: { existingTitle: { value: existingTitle } } },
    resolved: { fields: { title: { resolvedValue: existingTitle }, sku: { resolvedValue: '1611848' } } } });

  assert.equal(result.titleStructureAssembly.status, 'invalid');
  assert.equal(result.generatedTitle, existingTitle);
  assert.match(result.titleStructureAssembly.errors.join(' '), /2019.*scope/i);
});

test('scoped claim audit text never becomes title content or repeats vehicle identity', () => {
  const result = assembleTitleFromConfiguredSegments({
    vehicleDecision: { resolved: true, yearRange: '2019-2025', make: 'Chevrolet', model: 'Blazer', evidenceIds: ['fit'] },
    sideDecision: { disposition: 'INCLUDED', side: 'Driver Left LH', evidenceIds: ['side'] },
    claimDecisions: [
      { claimId: 'vehicle', disposition: 'REQUIRED', text: 'Fits 2019-2025 Chevrolet Blazer', shortText: '',
        evidenceIds: ['fit'], applicationIds: ['fit'], yearScopes: ['2019-2025'], aliases: [], segmentKey: null, unitIndex: null },
      { claimId: 'placement', disposition: 'REQUIRED', text: 'Front door window position', shortText: 'Front',
        evidenceIds: ['fit'], applicationIds: ['fit'], yearScopes: ['2019-2025'], aliases: [], segmentKey: null, unitIndex: null }
    ],
    titleSegments: [{ key: 'part', evidenceVerified: true, contentUnits: [
      { text: 'Power Window Motor', required: true, removalClass: 'material', evidenceIds: ['part'] }
    ] }, { key: 'detail', evidenceVerified: true, contentUnits: [
      { text: 'Front', required: true, removalClass: 'material', evidenceIds: ['fit'] }
    ] }]
  }, { titleStructure: { selected: { segments: [
    { key: 'year', kind: 'field' }, { key: 'make', kind: 'field' }, { key: 'model', kind: 'field' },
    { key: 'part', kind: 'field' }, { key: 'side', kind: 'field' }, { key: 'detail', kind: 'field' },
    { key: 'sku', kind: 'field' }
  ] } } }, { resolved: { fields: { sku: { resolvedValue: '1611291' } } } });

  assert.equal(result.generatedTitle,
    '2019-2025 Chevrolet Blazer Power Window Motor Driver Left LH Front 1611291');
  assert.deepEqual(result.titleStructureAssembly.qualifierRepairs, []);
});

test('claim wording cannot expand or replace an explicitly selected title unit', () => {
  const result = assembleTitleFromConfiguredSegments({
    vehicleDecision: { resolved: true, yearRange: '2015-2018', make: 'Jeep', model: 'Cherokee', evidenceIds: ['fit'] },
    claimDecisions: [{ claimId: 'engine', disposition: 'REQUIRED', text: 'Includes 2018 engine code ED6 Federal without flex fuel',
      shortText: 'ED6 Federal', evidenceIds: ['fit'], applicationIds: ['fit'], yearScopes: ['2018'], aliases: [],
      segmentKey: 'detail', unitIndex: 0 }],
    titleSegments: [{ key: 'part', evidenceVerified: true, contentUnits: [
      { text: 'Air Cleaner', required: true, removalClass: 'material', evidenceIds: ['part'] }
    ] }, { key: 'detail', evidenceVerified: true, contentUnits: [
      { text: 'ED6 Federal', required: true, removalClass: 'material', evidenceIds: ['fit'] }
    ] }]
  }, { titleStructure: { selected: { segments: [
    { key: 'year', kind: 'field' }, { key: 'make', kind: 'field' }, { key: 'model', kind: 'field' },
    { key: 'part', kind: 'field' }, { key: 'detail', kind: 'field' }, { key: 'sku', kind: 'field' }
  ] } } }, { resolved: { fields: { sku: { resolvedValue: '1609946' } } } });

  assert.equal(result.generatedTitle, '2015-2018 Jeep Cherokee Air Cleaner ED6 Federal 1609946');
  assert.equal(result.generatedTitle.includes('Includes 2018'), false);
  assert.deepEqual(result.titleStructureAssembly.qualifierRepairs, []);
});

test('a multi-year title includes only qualifiers shared by every selected application', () => {
  const result = assembleTitleFromConfiguredSegments({
    vehicleDecision: { resolved: true, yearRange: '2015-2018', make: 'Jeep', model: 'Cherokee',
      evidenceIds: ['fit-ed8', 'fit-ed6'] },
    claimDecisions: [
      { claimId: 'displacement', disposition: 'REQUIRED', text: '2.4L', shortText: '2.4L',
        evidenceIds: ['fit-ed8', 'fit-ed6'], applicationIds: ['fit-ed8', 'fit-ed6'], yearScopes: ['2015-2018'],
        aliases: [], segmentKey: 'detail', unitIndex: 0 },
      { claimId: 'ed8', disposition: 'REQUIRED', text: 'Fits 2015-2018 with ED8 PZEV', shortText: 'ED8 PZEV',
        evidenceIds: ['fit-ed8'], applicationIds: ['fit-ed8'], yearScopes: ['2015-2018'], aliases: [],
        segmentKey: 'detail', unitIndex: 1 },
      { claimId: 'ed6', disposition: 'REQUIRED', text: 'Also fits 2018 with ED6 Federal without flex fuel',
        shortText: 'ED6 Federal', evidenceIds: ['fit-ed6'], applicationIds: ['fit-ed6'], yearScopes: ['2018'],
        aliases: [], segmentKey: 'detail', unitIndex: 2 }
    ],
    titleSegments: [
      { key: 'part', selection: 'REQUIRED', evidenceVerified: true, removable: false, contentUnits: [
        { text: 'Air Filter Housing', required: true, removalClass: 'material', evidenceIds: ['part'] }
      ] },
      { key: 'detail', selection: 'REQUIRED', evidenceVerified: true, removable: false, contentUnits: [
        { text: '2.4L', required: true, removalClass: 'material', evidenceIds: ['fit-ed8', 'fit-ed6'] },
        { text: 'ED8 PZEV', required: true, removalClass: 'material', evidenceIds: ['fit-ed8'] },
        { text: 'ED6 Federal w/o flex fuel', required: false,
          removalClass: 'descriptor', retentionPriority: 20, evidenceIds: ['fit-ed6'] }
      ] }
    ]
  }, { titleStructure: { selected: { segments: [
    { key: 'year', kind: 'field' }, { key: 'make', kind: 'field' }, { key: 'model', kind: 'field' },
    { key: 'part', kind: 'field' }, { key: 'detail', kind: 'field' }, { key: 'sku', kind: 'field' }
  ] } } }, { resolved: { fields: { sku: { resolvedValue: '1609946' } } } });

  assert.equal(result.generatedTitle, '2015-2018 Jeep Cherokee Air Filter Housing 2.4L 1609946');
  assert.equal(result.generatedTitle.includes('ED8'), false);
  assert.equal(result.generatedTitle.includes('ED6'), false);
  assert.ok(result.generatedTitle.length <= 80);
});

test('a single-year title may include a qualifier shared by every application in that year', () => {
  const result = assembleTitleFromConfiguredSegments({
    vehicleDecision: { resolved: true, yearRange: '2015', make: 'Jeep', model: 'Cherokee', evidenceIds: ['fit-2015'] },
    claimDecisions: [
      { claimId: 'ed8', disposition: 'REQUIRED', text: '2015 ED8 PZEV', shortText: 'ED8 PZEV',
        evidenceIds: ['fit-2015'], applicationIds: ['fit-2015'], yearScopes: ['2015'], aliases: [],
        segmentKey: 'detail', unitIndex: 0 },
      { claimId: 'ed6', disposition: 'NOT_APPLICABLE', text: '2018 ED6 Federal', shortText: 'ED6 Federal',
        evidenceIds: ['fit-2018'], applicationIds: ['fit-2018'], yearScopes: ['2018'], aliases: [],
        segmentKey: 'detail', unitIndex: 1 }
    ],
    titleSegments: [{ key: 'part', evidenceVerified: true, contentUnits: [
      { text: 'Air Filter Housing', required: true, removalClass: 'material', evidenceIds: ['part'] }
    ] }, { key: 'detail', evidenceVerified: true, contentUnits: [
      { text: '2.4L ED8 PZEV', required: true, removalClass: 'material', evidenceIds: ['fit-2015'] },
      { text: 'ED6 Federal', required: false, removalClass: 'descriptor', evidenceIds: ['fit-2018'] }
    ] }]
  }, { titleStructure: { selected: { segments: [
    { key: 'year', kind: 'field' }, { key: 'make', kind: 'field' }, { key: 'model', kind: 'field' },
    { key: 'part', kind: 'field' }, { key: 'detail', kind: 'field' }, { key: 'sku', kind: 'field' }
  ] } } }, { resolved: { fields: { sku: { resolvedValue: '1609946' } } } });

  assert.equal(result.generatedTitle, '2015 Jeep Cherokee Air Filter Housing 2.4L ED8 PZEV 1609946');
});

test('an application omitted from claim decisions still participates in shared-fact coverage', () => {
  const result = assembleTitleFromConfiguredSegments({
    vehicleDecision: { resolved: true, yearRange: '2015-2018', make: 'Jeep', model: 'Cherokee',
      evidenceIds: ['fit-ed8', 'fit-ed6'] },
    fitmentRowAssessments: [
      { rowId: 'fit-ed8', appliesToAdvertisedTitle: true },
      { rowId: 'fit-ed6', appliesToAdvertisedTitle: true }
    ],
    claimDecisions: [{ claimId: 'ed8', disposition: 'REQUIRED', text: 'ED8 PZEV', shortText: 'ED8 PZEV',
      evidenceIds: ['fit-ed8'], applicationIds: ['fit-ed8'], yearScopes: ['2015-2018'], aliases: [],
      segmentKey: 'detail', unitIndex: 0 }],
    titleSegments: [{ key: 'part', evidenceVerified: true, contentUnits: [
      { text: 'Air Filter Housing', required: true, removalClass: 'material', evidenceIds: ['part'] }
    ] }, { key: 'detail', evidenceVerified: true, contentUnits: [
      { text: 'ED8 PZEV', required: true, removalClass: 'material', evidenceIds: ['fit-ed8'] }
    ] }]
  }, { titleStructure: { selected: { segments: [
    { key: 'year', kind: 'field' }, { key: 'make', kind: 'field' }, { key: 'model', kind: 'field' },
    { key: 'part', kind: 'field' }, { key: 'detail', kind: 'field', optional: true }, { key: 'sku', kind: 'field' }
  ] } } }, { resolved: { fields: { sku: { resolvedValue: '1609946' } } } });

  assert.equal(result.generatedTitle, '2015-2018 Jeep Cherokee Air Filter Housing 1609946');
});

test('stronger evidence may select one fitment variant without an excluded claim causing review', () => {
  const result = assembleTitleFromConfiguredSegments({
    vehicleDecision: { resolved: true, yearRange: '2018', make: 'Jeep', model: 'Cherokee', evidenceIds: ['fit-ed6'] },
    fitmentRowAssessments: [
      { rowId: 'fit-ed8', appliesToAdvertisedTitle: false },
      { rowId: 'fit-ed6', appliesToAdvertisedTitle: true }
    ],
    claimDecisions: [
      { claimId: 'ed8', disposition: 'REQUIRED', text: 'ED8 PZEV', shortText: 'ED8', evidenceIds: ['fit-ed8'],
        applicationIds: ['fit-ed8'], yearScopes: ['2015-2018'], aliases: [], segmentKey: 'detail', unitIndex: 0 },
      { claimId: 'ed6', disposition: 'REQUIRED', text: 'ED6 Federal', shortText: 'ED6 Federal', evidenceIds: ['fit-ed6'],
        applicationIds: ['fit-ed6'], yearScopes: ['2018'], aliases: [], segmentKey: 'detail', unitIndex: 1 }
    ],
    titleSegments: [{ key: 'part', evidenceVerified: true, contentUnits: [
      { text: 'Air Filter Housing', required: true, removalClass: 'material', evidenceIds: ['part'] }
    ] }, { key: 'detail', evidenceVerified: true, contentUnits: [
      { text: 'ED8 PZEV', required: true, removalClass: 'material', evidenceIds: ['fit-ed8'] },
      { text: '2.4L ED6 Federal', required: true, removalClass: 'material', evidenceIds: ['fit-ed6'] }
    ] }]
  }, { titleStructure: { selected: { segments: [
    { key: 'year', kind: 'field' }, { key: 'make', kind: 'field' }, { key: 'model', kind: 'field' },
    { key: 'part', kind: 'field' }, { key: 'detail', kind: 'field', optional: true }, { key: 'sku', kind: 'field' }
  ] } } }, { resolved: { fields: { sku: { resolvedValue: '1609946' } } } });

  assert.equal(result.generatedTitle, '2018 Jeep Cherokee Air Filter Housing 2.4L ED6 Federal 1609946');
  assert.equal(result.titleStructureAssembly.status, 'assembled');
});

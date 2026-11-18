const text = value => String(value ?? '').replace(/\s+/g, ' ').trim();

function roleForSegment(segment = {}) {
  const value = text(segment.key).toLowerCase();
  const label = text(segment.label).toLowerCase();
  if (segment.kind === 'literal') return 'literal';
  if (['year', 'yearorrange', 'yearrange'].includes(value) || ['year', 'year / year range', 'year/year range', 'year range'].includes(label)) return 'year';
  if (['make', 'brandmake', 'brand'].includes(value) || ['make', 'brand / make', 'brand/make'].includes(label)) return 'make';
  if (['model', 'vehiclemodel'].includes(value) || label === 'model') return 'model';
  if (value === 'side' || label === 'side') return 'side';
  if (value === 'sku') return 'sku';
  if (/manufacturer.?part.?number|^mpn$/.test(value)) return 'mpn';
  return value === 'part' || label === 'part' ? 'part' : 'detail';
}

function buildSegmentContract(segments = []) {
  const canTakeDetails = segments.filter(item => ['part', 'detail'].includes(roleForSegment(item)));
  const destination = canTakeDetails.find(item => /fitment|key.*detail/i.test(`${item.key} ${item.label}`)) ||
    canTakeDetails.find(item => /speed|type/i.test(`${item.key} ${item.label}`)) ||
    canTakeDetails.find(item => /descriptor|additional/i.test(`${item.key} ${item.label}`)) ||
    canTakeDetails.find(item => roleForSegment(item) === 'part') || canTakeDetails[0];
  const meanings = {
    year: 'Only the selected year or continuous year range. No build date, VIN, or other qualifier.',
    make: 'Only the selected verified vehicle make. No model or product facts.',
    model: 'Only the selected verified vehicle model. No displacement, body-style repetition, codes, or fitment prose.',
    literal: 'Exactly the configured literal text. No extra words or qualifiers.',
    side: 'Only supported canonical side wording. Placement belongs in the material-detail destination.',
    part: 'One specific canonical product name. No stacked aliases, vehicle repetition, MPNs or promotional wording.',
    mpn: 'One verified primary MPN, preferably the one already supported for this exact item. Do not concatenate alternative MPNs or interchange numbers.',
    sku: 'Only the supplied SKU. Runtime places it once at the end.',
    detail: 'Only evidence-supported facts matching this segment label. Each independently removable fact is a separate complete unit.'
  };
  return { materialDetailDestination: destination?.key || null,
    runtimeRenderedKeys: segments.filter(segment => ['year', 'make', 'model', 'side', 'sku'].includes(roleForSegment(segment)) ||
      (segment.kind === 'literal' && !segment.optional)).map(segment => segment.key),
    segments: segments.map(segment => ({
    key: segment.key, role: roleForSegment(segment), instruction: meanings[roleForSegment(segment)],
    ...(segment.key === destination?.key ? { acceptsSupplementalMaterialFitment: true,
      supplementalInstruction: 'Use this destination for necessary application qualifiers when no dedicated configured field exists; never hide them in Year, Make, Model, Side or a literal.' } : {})
  })) };
}

module.exports = { roleForSegment, buildSegmentContract };

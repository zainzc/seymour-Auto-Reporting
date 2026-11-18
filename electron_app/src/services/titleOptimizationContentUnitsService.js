const text = value => String(value || '').replace(/\s+/g, ' ').trim();

function normalizeContentUnits(units) {
  const result = [];
  let depth = 0;
  for (const raw of units || []) {
    const unit = { ...raw, text: text(raw.text), shortText: text(raw.shortText), required: raw.required === true,
      retentionPriority: Number.isInteger(raw.retentionPriority) ? raw.retentionPriority : 100,
      presentInSourceTitle: raw.presentInSourceTitle === true,
      independentlyVerified: raw.independentlyVerified !== false };
    if (depth && result.length) {
      const previous = result[result.length - 1];
      previous.text = text(`${previous.text} ${unit.text}`);
      previous.required ||= unit.required;
      previous.shortText = '';
      previous.retentionPriority = Math.max(previous.retentionPriority, unit.retentionPriority);
      previous.presentInSourceTitle ||= unit.presentInSourceTitle;
      previous.independentlyVerified ||= unit.independentlyVerified;
      previous.evidenceIds = [...new Set([...(previous.evidenceIds || []), ...(unit.evidenceIds || [])])];
    } else result.push(unit);
    depth += (unit.text.match(/\(/g) || []).length - (unit.text.match(/\)/g) || []).length;
    depth = Math.max(0, depth);
  }
  if (depth && result.length) result[result.length - 1].required = true;
  return result;
}

function removalRank(category, systemRules = []) {
  const rule = systemRules.find(item => item.id === 'SR-08');
  const categories = ['synonym', 'duplicate', 'filler', 'mpn', 'descriptor'];
  if (Array.isArray(rule?.removalOrder) && rule.removalOrder.length === categories.length &&
      new Set(rule.removalOrder).size === categories.length && rule.removalOrder.every(item => categories.includes(item))) {
    const rank = rule.removalOrder.indexOf(category);
    return rank < 0 ? rule.removalOrder.length : rank;
  }
  const patterns = { synonym: /synonym/i, duplicate: /duplicate|redundant/i,
    filler: /filler|promotional/i, mpn: /manufacturer|\bmpn\b/i, descriptor: /descriptor/i };
  const lines = text(rule?.behavior).split(/\b\d+\.\s*/).slice(1);
  const index = patterns[category] ? lines.findIndex(line => patterns[category].test(line)) : -1;
  return index < 0 ? null : index;
}

module.exports = { normalizeContentUnits, removalRank };

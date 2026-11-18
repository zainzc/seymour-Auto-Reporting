function tokens(value) {
  return String(value || '').toLowerCase().replace(/\bw\s*\/\s*o\b/g, 'without')
    .match(/\d{1,2}\/\d{1,2}\/(?:\d{4}|\d{2})\b|[a-z0-9]+/g)?.filter(token =>
      !['for', 'the', 'a', 'an', 'and'].includes(token)) || [];
}

// AI owns meaning; this checks representation without duplicating reordered
// words or expanding conventional w/o notation. Dates remain atomic tokens.
function represents(value, phrase) {
  const wanted = tokens(phrase);
  if (!wanted.length) return false;
  const available = tokens(value);
  const includesPhrase = list => (` ${list.join(' ')} `).includes(` ${wanted.join(' ')} `);
  if (includesPhrase(available)) return true;
  // Tolerate an inserted uppercase acronym, not arbitrary intervening features
  // or negations. "without heating; power folding" must not match "without power folding".
  const extraAcronyms = (String(value || '').match(/\b[A-Z]{2,5}\b/g) || [])
    .map(word => word.toLowerCase()).filter(word => !wanted.includes(word));
  return includesPhrase(available.filter(word => !extraAcronyms.includes(word)));
}

module.exports = { represents, tokens };

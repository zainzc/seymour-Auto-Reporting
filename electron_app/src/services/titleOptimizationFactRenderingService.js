const text = value => String(value ?? '').replace(/\s+/g, ' ').trim();

// These are literal rendering invariants, not a keyword-based fitment decision.
// The AI owns semantic equivalence; code must never erase explicit polarity or
// alter a supplied numeric/alphanumeric identifier while reducing its wording.
function renderingSignature(value) {
  const normalized = text(value).toLowerCase().replace(/\bw\s*\/\s*o\b/g, 'without')
    .replace(/\bw\s*\//g, 'with ').replace(/\bnon[-\s]+/g, 'without ');
  return {
    polarity: [...normalized.matchAll(/\b(without|with|not|no|before|after|from|thru|through)\b/g)]
      .map(match => match[1] === 'through' ? 'thru' : match[1]).sort(),
    identifiers: [...normalized.matchAll(/\b[a-z]*\d[\da-z]*(?:[./-][\da-z]+)*\b/g)]
      .map(match => match[0]).sort()
  };
}

function sameRenderingInvariants(left, right) {
  return JSON.stringify(renderingSignature(left)) === JSON.stringify(renderingSignature(right));
}

module.exports = { renderingSignature, sameRenderingInvariants };

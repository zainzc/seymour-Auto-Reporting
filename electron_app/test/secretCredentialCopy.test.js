const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname,
  '../src/renderer/pages/milestone1/phase2-master-parts.html'), 'utf8');

test('every masked credential receives an accessible copy control without revealing its value', () => {
  assert.match(html, /function setupSecretCopyButtons\(\)/);
  assert.match(html, /querySelectorAll\(['"]input\[type="password"\]['"]\)/);
  assert.match(html, /className = ['"]secret-copy-button['"]/);
  assert.match(html, /aria-label.*Copy.*value/i);
  assert.match(html, /navigator\.clipboard\.writeText\(value\)/);
  assert.doesNotMatch(html, /input\.type\s*=\s*['"]text['"]/);
});

test('secret copy controls provide keyboard-visible feedback and a clipboard fallback', () => {
  assert.match(html, /className = ['"]secret-input-wrap['"]/);
  assert.match(html, /copySecretWithFallback/);
  assert.match(html, /Copied/);
  assert.match(html, /copyFailed|Unable to copy/i);
  assert.match(html, /\.secret-copy-button:focus-visible/);
});

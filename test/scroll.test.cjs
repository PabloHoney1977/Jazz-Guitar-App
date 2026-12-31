// Page-scroll guard.
//
// Regression guard for "unable to scroll at all" on Android: body had both
// overflow-x:hidden (which makes it a scroll container) and
// overscroll-behavior:none. Since Chrome/WebView 144 that pair swallows every
// swipe on the page. Safari does not do this, so an iPhone never shows it.
// The smoke suite proves it with a real touch swipe; this is the static check.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const css = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n')
  .replace(/\/\*[\s\S]*?\*\//g, '');

test('no CSS rule sets overscroll-behavior on body', () => {
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  assert.ok(rules.length > 5, 'the stylesheet was not parsed');
  const bad = rules.filter(([, sel, decl]) =>
    /(^|[\s,])body(?![\w-])/.test(sel) && /overscroll-behavior/.test(decl));
  assert.deepEqual(bad.map((r) => r[1].trim()), [],
    'this stops the whole app scrolling on Android (Chrome 144+)');
});

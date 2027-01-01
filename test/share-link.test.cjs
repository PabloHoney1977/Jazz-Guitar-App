'use strict';
// Shared-progression links: what goes in comes out, and nothing else gets in.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path'), vm = require('vm');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

function load({ search = '', native = false, store = {} } = {}) {
  const block = SRC.slice(SRC.indexOf('const rawLS='), SRC.indexOf('\n', SRC.indexOf('const safeLSSet=')));
  const ctx = {
    URLSearchParams, location: { search },
    window: native ? { Capacitor: { isNativePlatform: () => true } } : {},
    localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
  };
  vm.runInNewContext(block + '\nthis.api={buildShareUrl,parseShare,SHARED,safeLS,safeLSSet,SHARE_NAMES,SHARE_VOICINGS,SHARE_PAGE_URL};', ctx);
  return { ...ctx.api, store };
}
const plain = o => JSON.parse(JSON.stringify(o));
const { buildShareUrl, parseShare, SHARE_NAMES, SHARE_VOICINGS } = load();
const back = url => plain(parseShare(new URL(url).search));

test('every progression and voicing survives the round trip', () => {
  for (const form of Object.keys(SHARE_NAMES)) for (const vType of Object.keys(SHARE_VOICINGS)) {
    const s = { form, key: 8, vType, strSet: 1, bpm: 132, prog: form === 'custom' ? [{ root: 0, q: 'maj7' }, { root: 11, q: 'm7b5' }] : null };
    assert.deepStrictEqual(back(buildShareUrl(s)), s);
  }
});

test('links go through the forwarding page on our own domain', () => {
  const url = buildShareUrl({ form: 'autumn', key: 7, vType: 'drop2', strSet: 2, bpm: 120 });
  assert.strictEqual(url, 'https://highlandmusicapps.com/archtone/?play=autumn&k=7&v=drop2&ss=2&b=120');
});

test('every Play-tab progression has a name to share', () => {
  const defs = SRC.slice(SRC.indexOf('const FORM_DEFS={'), SRC.indexOf('const SCALE_HINTS='));
  const forms = [...defs.matchAll(/^  (\w+):\{lbl:/gm)].map(m => m[1]);
  assert.ok(forms.length >= 13);
  assert.deepStrictEqual(forms.sort(), Object.keys(SHARE_NAMES).sort());
});

test('bad or tampered links are ignored or cleaned', () => {
  for (const q of ['', '?dev=1', '?play=', '?play=nope', '?play=constructor', '?play=__proto__', '?play=custom',
    '?play=custom&c=99maj7', '?play=custom&c=0evil', '?play=custom&c=' + Array(13).fill('0maj7').join('-')])
    assert.strictEqual(parseShare(q), null, q);
  assert.deepStrictEqual(plain(parseShare('?play=major&k=99&b=9999&v=toString&ss=-1')),
    { form: 'major', key: 0, strSet: 2, bpm: 80, vType: 'shell', prog: null });
});

test('opening a link never touches the visitor\'s own progress or grants Pro', () => {
  const store = { 'jg-level': 'pro', 'jg-streak': '40', 'jg-form': 'blues', 'jg-theme-pref': 'light' };
  const before = { ...store };
  const a = load({ search: '?play=autumn&k=7', store });
  assert.strictEqual(a.safeLS('jg-level'), 'essentials');
  assert.strictEqual(a.safeLS('jg-form'), 'autumn');
  assert.strictEqual(a.safeLS('jg-streak', '0'), '0');
  assert.strictEqual(a.safeLS('jg-theme-pref'), 'light'); // their light/dark choice still applies
  a.safeLSSet('jg-streak', 1);
  assert.strictEqual(a.safeLS('jg-streak'), '1');
  assert.deepStrictEqual(store, before);
});

test('a normal visit, and the native app, use real storage', () => {
  for (const o of [{ search: '' }, { search: '?play=autumn', native: true }]) {
    const a = load(o);
    assert.strictEqual(a.SHARED, null);
    a.safeLSSet('x', 1);
    assert.strictEqual(a.store.x, '1');
  }
});

test('locked material on a shared page is capped from bar 1', () => {
  assert.ok(SRC.includes("const sharedLocked=!!shared&&(form!=='major'||vType!=='shell');"));
  assert.ok(SRC.includes("capRef.current=previewForm||(sharedLocked?form:null);"));
  assert.ok(SRC.includes('const pf=capRef.current;'));
  assert.ok(SRC.includes('const startBar=(previewCtx&&!rec)||sharedLocked?0:'), 'starting at bar 9 would skip the cap');
});

test('the link card shown in chat apps points at a file that exists', () => {
  const img = HTML.match(/og:image" content="([^"]+)"/)[1];
  const base = 'https://pablohoney1977.github.io/Jazz-Guitar-App/';
  assert.ok(img.startsWith(base));
  assert.ok(fs.existsSync(path.join(__dirname, '..', img.slice(base.length))));
});

'use strict';
// Locked-progression previews, with real playback. Five independent sessions
// run side by side, so the whole file takes about as long as one preview.
//   npm run test:preview
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require(process.env.PW_MODULE || '/opt/node22/lib/node_modules/playwright');
const ROOT = path.join(__dirname, '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg' };
let pass = 0, fail = 0;
const ok = (name, cond, detail) => { cond ? pass++ : fail++; console.log(`  ${cond ? '✓' : '✗'} ${name}${cond || !detail ? '' : ' — ' + detail}`); };

(async () => {
  const srv = http.createServer((q, r) => {
    let f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]));
    if (f.endsWith('/')) f += 'index.html';
    fs.readFile(f, (e, d) => {
      if (e) { r.writeHead(404); return r.end(); }
      r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); r.end(d);
    });
  });
  await new Promise(res => srv.listen(0, res));
  const base = `http://localhost:${srv.address().port}/`;
  const browser = await chromium.launch({
    executablePath: process.env.PW_BROWSER || '/opt/pw-browsers/chromium',
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
  });
  const errs = [];
  async function open(query = '', opts = {}) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', colorScheme: 'dark', ...opts });
    await ctx.addInitScript(() => {
      if (!sessionStorage.seeded) {
        sessionStorage.seeded = '1';
        for (const [k, v] of Object.entries({ 'jg-toured': '1', 'jg-onboard-seen': '1', 'jg-rename-seen': '1', 'jg-theme-notice': 'done', 'jg-level': 'essentials', 'jg-viewMode': 'iivi', 'jg-form': 'major', 'jg-bpm': '60' })) localStorage.setItem(k, v);
      }
      // Live contexts + musical (looped-through-decode) notes started.
      window.__ctxs = []; window.__notes = 0;
      const AC = window.AudioContext;
      window.AudioContext = class extends AC { constructor(...a) { super(...a); window.__ctxs.push(this); } };
      const st = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (...a) { if (this.buffer && this.buffer.duration > 0.3) window.__notes++; return st.apply(this, a); };
    });
    const page = await ctx.newPage();
    page.on('pageerror', e => errs.push(e.message));
    await page.goto(base + query);
    await page.waitForSelector(/play=/.test(query) ? '[data-test="shared-card"]' : '[data-preview="autumn"]');
    await page.waitForTimeout(800);
    return page;
  }
  const S = {
    banner: p => p.locator('[data-test="preview-banner"]'),
    paywall: p => p.getByText('One-time purchase · no subscription'),
    // The app keeps one idle context open for tap-to-hear chords.
    silent: p => p.evaluate(() => window.__ctxs.filter(c => c.state !== 'closed').length <= 1),
    notes: p => p.evaluate(() => window.__notes),
    form: p => p.evaluate(() => localStorage.getItem('jg-form')),
    play: p => p.locator('[data-tour="play-transport"] button').first(),
  };
  const backToNormal = async (p, tag) => {
    await p.waitForTimeout(300);
    ok(`${tag}: preview gone, shelf back`, await S.banner(p).count() === 0 && await p.locator('[data-preview]').count() === 11);
    ok(`${tag}: sound stopped`, await S.silent(p));
    ok(`${tag}: saved progression untouched`, await S.form(p) === 'major');
  };

  await Promise.all([
    (async () => { // heard to the end → paywall; then the free form still plays
      const p = await open();
      const t0 = Date.now();
      await p.click('[data-preview="autumn"]');
      await S.banner(p).waitFor({ timeout: 2000 });
      if (process.env.SHOTS) { await p.waitForTimeout(6000); await p.screenshot({ path: path.join(process.env.SHOTS, 'preview-playing.png') }); }
      await S.paywall(p).waitFor({ timeout: 40000 });
      const secs = (Date.now() - t0) / 1000;
      ok('full preview: 8 bars at 120 + count-in, not the whole tune', secs > 16 && secs < 24, secs + 's');
      ok('full preview: the band actually played', await S.notes(p) > 60, String(await S.notes(p)));
      ok('full preview: paywall names the tune', await p.getByText('Keep playing AUTUMN LEAVES').count() === 1);
      if (process.env.SHOTS) await p.screenshot({ path: path.join(process.env.SHOTS, 'preview-paywall.png') });
      await p.locator('button', { hasText: 'Maybe later' }).click();
      await backToNormal(p, 'full preview');
      const n = await S.notes(p);
      await S.play(p).click();
      await p.waitForTimeout(6500); // 60 bpm count-in
      ok('full preview: free ii–V–I still plays afterwards', await S.notes(p) > n);
      const neck = await p.evaluate(() => document.body.innerText);
      ok('full preview: and it is not the locked tune', !/Preview/.test(neck));
    })(),
    (async () => { // stop early → no paywall, nothing left unlocked
      const p = await open();
      if (process.env.SHOTS) await p.screenshot({ path: path.join(process.env.SHOTS, 'preview-shelf.png') });
      await p.click('[data-preview="stella"]');
      await p.waitForTimeout(5000);
      await S.play(p).click();
      await backToNormal(p, 'stopped early');
      ok('stopped early: no paywall', await S.paywall(p).count() === 0);
    })(),
    (async () => { // Unlock mid-preview
      const p = await open();
      await p.click('[data-preview="blues"]');
      await p.waitForTimeout(3500);
      await S.banner(p).locator('button').click();
      await p.waitForTimeout(300);
      ok('unlock mid-preview: paywall opens at once', await S.paywall(p).count() === 1);
      await p.locator('button', { hasText: 'Maybe later' }).click();
      await backToNormal(p, 'unlock mid-preview');
    })(),
    (async () => { // buying after a preview opens that tune
      const p = await open('?dev=1');
      await p.click('[data-preview="bluebossa"]');
      await p.waitForTimeout(600);
      await S.banner(p).locator('button').click();
      await p.locator('button', { hasText: /^Unlock Pro — / }).click();
      await p.waitForTimeout(500);
      ok('after unlocking: the previewed tune is open', await S.form(p) === 'bluebossa', await S.form(p));
      ok('after unlocking: no preview cap left over', await S.banner(p).count() === 0);
    })(),
    (async () => { // tapped during the free form's count-in, then the key changes
      const p = await open();
      await S.play(p).click();
      await p.waitForTimeout(1200);
      await p.click('[data-preview="turn"]');
      await p.waitForTimeout(4500);
      const n = await S.notes(p);
      ok('tapped during a count-in: preview still plays', await S.banner(p).count() === 1 && n > 3, 'notes ' + n);
      ok('tapped during a count-in: only one band at a time', await p.evaluate(() => window.__ctxs.filter(c => c.state !== 'closed').length) === 2);
      await S.play(p).click();
      await p.waitForTimeout(300);
      // Changing key during a preview's count-in must not leave the tune selected.
      await p.click('[data-preview="turn"]');
      await p.waitForTimeout(400);
      await p.locator('button', { hasText: /^KEY/ }).click();
      await p.getByRole('button', { name: 'Ab', exact: true }).click();
      await p.waitForTimeout(2500);
      await backToNormal(p, 'key changed mid-preview');
    })(),
    (async () => { // a friend opens a link to a Pro tune on an iPhone
      const p = await open('?play=autumn&k=7&v=drop2&ss=1&b=220', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' });
      const card = p.locator('[data-test="shared-card"]');
      ok('shared link: names the tune and key', /Autumn Leaves in G/.test(await card.textContent()));
      ok('shared link: one button, to the App Store', await card.locator('a').count() === 1 && /apps\.apple\.com/.test(await card.locator('a').getAttribute('href')));
      ok('shared link: no tabs, menu or Pro chip', await p.locator('nav,[data-tour="page-tour-btn"],[data-tour="upgrade-chip"]').count() === 0);
      if (process.env.SHOTS) await p.screenshot({ path: path.join(process.env.SHOTS, 'shared-page.png') });
      await S.play(p).click();
      const t0 = Date.now();
      await p.locator('[data-test="get-app"]').waitFor({ timeout: 25000 });
      const secs = (Date.now() - t0) / 1000;
      ok('shared link: plays 8 bars, then offers the app', secs > 8 && secs < 15 && await S.notes(p) > 40, `${secs}s, ${await S.notes(p)} notes`);
      if (process.env.SHOTS) await p.screenshot({ path: path.join(process.env.SHOTS, 'shared-get-app.png') });
      ok('shared link: no price or dead-end paywall', await S.paywall(p).count() === 0);
      ok('shared link: sound stopped', await S.silent(p));
      ok('shared link: visitor\'s own settings untouched', await S.form(p) === 'major' && await p.evaluate(() => localStorage.getItem('jg-bpm')) === '60');
      ok('shared link: page fits the screen', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    })(),
    (async () => { // a free progression plays on without a cap; desktop sees both stores
      const p = await open('?play=major&k=0&v=shell&b=220', { viewport: { width: 1200, height: 800 } });
      ok('free shared link on a computer: both stores', await p.locator('[data-test="store-links"] a').count() === 2);
      await S.play(p).click();
      await p.waitForTimeout(13000);
      ok('free shared link: keeps looping', await p.locator('[data-test="get-app"]').count() === 0 && !(await S.silent(p)));
    })(),
    (async () => { // a custom progression on Android
      const p = await open('?play=custom&k=0&v=shell&b=100&c=0maj7-9m7-2m7-7dom7', { userAgent: 'Mozilla/5.0 (Linux; Android 16; Pixel 9)' });
      const card = p.locator('[data-test="shared-card"]');
      ok('custom shared link: shows its chords', /C△7 – Am7 – Dm7 – G7/.test(await card.textContent()), await card.textContent());
      ok('custom shared link: Google Play button', /play\.google\.com/.test(await card.locator('a').getAttribute('href')));
    })(),
    (async () => { // sending one: the link made in the app opens the same thing
      const p = await open('?dev=1', { permissions: ['clipboard-read', 'clipboard-write'] });
      await p.evaluate(() => { localStorage.setItem('jg-level', 'pro'); localStorage.setItem('jg-form', 'stella'); localStorage.setItem('jg-key', '10'); localStorage.setItem('jg-vtype', 'drop3'); });
      await p.reload(); await p.waitForSelector('[data-test="share-progression"]');
      if (process.env.SHOTS) await p.screenshot({ path: path.join(process.env.SHOTS, 'share-pro.png') });
      await p.click('[data-test="share-progression"]');
      await p.getByText('Link copied ✓').waitFor({ timeout: 2000 }).catch(() => {});
      const text = await p.evaluate(() => navigator.clipboard.readText());
      ok('sharing: message reads naturally', text.startsWith('Stella by Starlight in Bb with Drop 3 voicings 🎸 Hear it on Archtone: https://'), text);
      const q = await open(new URL(text.slice(text.indexOf('https://'))).search);
      ok('sharing: the link opens the same tune', /Stella by Starlight in Bb.*Drop 3/.test(await q.locator('[data-test="shared-card"]').textContent()));
    })(),
  ]);
  ok('no JS errors', errs.length === 0, errs.join(' | '));
  await browser.close(); srv.close();
  console.log(`\n${pass + fail} checks: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

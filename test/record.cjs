'use strict';
// Recording yourself on the Play tab, with real playback and a fake microphone.
// Sessions run side by side.   npm run test:record   (SHOTS=dir for screenshots)
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require(process.env.PW_MODULE || '/opt/node22/lib/node_modules/playwright');
const ROOT = path.join(__dirname, '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg' };
let pass = 0, fail = 0;
const ok = (name, cond, detail) => { cond ? pass++ : fail++; console.log(`  ${cond ? '✓' : '✗'} ${name}${cond || detail === undefined ? '' : ' — ' + detail}`); };

// Runs in the page. mode: guitar | speaker | silent | denied
function fakeMic({ mode, noWorklet, airpods, full }) {
  if (noWorklet) delete window.AudioWorkletNode;
  window.__asked = []; window.__tracks = []; window.__session = [];
  Object.defineProperty(navigator, 'audioSession', { value: { set type(t) { window.__session.push(t); } } });
  const AC = window.AudioContext;
  const room = new AC();
  const connect = AudioNode.prototype.connect;
  if (mode === 'speaker') {
    // Whatever goes to the speakers reaches the mic 50 ms later. Done inside the
    // app's own context: passing it between two contexts drifts by 10 ms at random.
    const air = c => c.__air || (c.__air = new DelayNode(c, { delayTime: 0.05, maxDelayTime: 1 }));
    AC.prototype.createMediaStreamSource = function () { return air(this); };
    AudioNode.prototype.connect = function (to, ...a) {
      if (to instanceof AudioDestinationNode && !(this instanceof DelayNode) && this.context instanceof AC) connect.call(this, air(this.context));
      return connect.call(this, to, ...a);
    };
  }
  const label = id => !airpods ? 'Fake Mic' : id === 'own' ? 'iPhone Microphone' : 'AirPods Pro';
  navigator.mediaDevices.enumerateDevices = async () => airpods
    ? [{ kind: 'audioinput', label: 'AirPods Pro', deviceId: 'pods' }, { kind: 'audioinput', label: 'iPhone Microphone', deviceId: 'own' }]
    : [{ kind: 'audioinput', label: 'Fake Mic', deviceId: 'x' }];
  navigator.mediaDevices.getUserMedia = async c => {
    window.__asked.push(c.audio);
    if (mode === 'denied') throw new DOMException('no', 'NotAllowedError');
    await room.resume();
    const out = room.createMediaStreamDestination();
    if (mode === 'guitar') { const o = room.createOscillator(), g = room.createGain(); o.frequency.value = 330; g.gain.value = 0.2; o.connect(g); g.connect(out); o.start(); }
    const t = out.stream.getAudioTracks()[0];
    Object.defineProperty(t, 'label', { value: label(c.audio.deviceId && c.audio.deviceId.exact) });
    window.__tracks.push(t);
    return out.stream;
  };
  if (full) { const put = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = function (...a) { if (this.name === 'audio') throw new DOMException('full', 'QuotaExceededError'); return put.apply(this, a); }; }
  window.__notes = 0;
  const st = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...a) { if (this.buffer && this.buffer.duration > 1 && !(this.context instanceof OfflineAudioContext)) window.__notes++; return st.apply(this, a); };
  // What was really stored, measured independently of the app's own code.
  window.__takes = async () => {
    const db = await new Promise(r => { const q = indexedDB.open('archtone-takes', 1); q.onsuccess = () => r(q.result); });
    const get = (s, k) => new Promise(r => { const o = db.transaction(s).objectStore(s), q = k === undefined ? o.getAll() : o.get(k); q.onsuccess = () => r(q.result); });
    const metas = await get('meta'), out = [];
    for (const m of metas) {
      const a = await get('audio', m.id), mic = new Int16Array(a.mic), band = new Int16Array(a.band), sr = m.sr;
      const pk = (x, i, j) => { let p = 0; for (; i < j; i++) p = Math.max(p, Math.abs(x[i])); return p / 32768; };
      let first = 0; while (first < band.length && Math.abs(band[first]) < 300) first++;
      // Error left between the two tracks once the stored timing is applied.
      const lag = Math.round(m.lag * sr), from = Math.round(2.2 * sr), N = Math.round(sr * 0.5);
      let best = 0, err = null;
      for (let d = -960; d <= 960; d += 4) { let s = 0; for (let i = 0; i < N; i += 3) s += mic[from + lag + d + i] * band[(from + i) * 2]; if (Math.abs(s) > best) { best = Math.abs(s); err = d / sr * 1000; } }
      out.push({ ...m, micPeak: pk(mic, 0, mic.length), bandPeak: pk(band, 0, band.length), bandStarts: first / 2 / sr, err, frames: mic.length });
    }
    return out;
  };
}

(async () => {
  const srv = http.createServer((q, r) => {
    let f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]));
    if (f.endsWith('/')) f += 'index.html';
    fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); r.end(d); });
  });
  await new Promise(res => srv.listen(0, res));
  const base = `http://localhost:${srv.address().port}/`;
  const browser = await chromium.launch({ executablePath: process.env.PW_BROWSER || '/opt/pw-browsers/chromium', args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
  const errs = [];
  async function open(mic, ls = {}, opts = {}) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', colorScheme: 'dark', deviceScaleFactor: process.env.SHOTS ? 2 : 1, ...opts });
    await ctx.addInitScript(seed => { if (!sessionStorage.seeded) { sessionStorage.seeded = '1'; for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v); } },
      { 'jg-toured': '1', 'jg-onboard-seen': '1', 'jg-rename-seen': '1', 'jg-theme-notice': 'done', 'jg-level': 'essentials', 'jg-viewMode': 'iivi', 'jg-form': 'major', 'jg-bpm': '200', 'jg-rec-tips': 'off', 'jg-reminder': 'off', ...ls });
    await ctx.addInitScript(fakeMic, mic);
    const page = await ctx.newPage();
    page.on('pageerror', e => errs.push(e.message));
    await page.goto(base);
    await page.waitForSelector('[data-test="rec-start"]');
    await page.waitForTimeout(800);
    return page;
  }
  const $ = {
    rec: p => p.locator('[data-test="rec-start"]'), on: p => p.locator('[data-test="rec-on"]'),
    stop: p => p.locator('[data-tour="play-transport"] button').first(), take: p => p.locator('[data-test="take"]'),
    msg: p => p.locator('[data-test="rec-msg"]'), takes: p => p.evaluate(() => window.__takes()),
    shot: (p, n) => process.env.SHOTS && p.screenshot({ path: path.join(process.env.SHOTS, n + '.png') }),
    micOff: p => p.evaluate(() => window.__tracks.length > 0 && window.__tracks.every(t => t.readyState === 'ended') && window.__session.at(-1) === 'playback'),
  };
  const record = async (p, ms = 5500) => { await $.rec(p).click(); await $.on(p).waitFor({ timeout: 4000 }); await p.waitForTimeout(ms); };
  const finish = async p => { await $.stop(p).click(); await $.take(p).first().waitFor({ timeout: 8000 }); await p.waitForTimeout(200); };

  const guard = x => x.catch(ex => ok('session finished', false, String(ex.message).split('\n').slice(0, 4).join(' | ')));
  await Promise.all([
    (async () => { // phone speaker, free: aligned by ear, one take at a time
      const p = await open({ mode: 'speaker' }, {});
      await record(p); await finish(p);
      const [t] = await $.takes(p);
      ok('speaker: recognised as a room recording', t.room && t.measured, JSON.stringify(t));
      ok('speaker: the two tracks line up within 1 ms', Math.abs(t.err) < 1 && Math.abs(t.lag - 0.05) < 0.001, t.err + ' ms, lag ' + t.lag);
      await $.shot(p, 'rec-room');
      await $.rec(p).click();
      const lim = p.locator('[data-test="rec-limit"]');
      ok('free: warned before a take is replaced', await lim.count() === 1 && /ii–V–I/.test(await lim.innerText()));
      await $.shot(p, 'rec-limit');
      await lim.getByText('Keep every take with Pro').click();
      ok('free: Pro button opens the paywall', await p.getByText('Unlimited recording is a Pro feature').count() === 1);
      await p.getByText('Maybe later').click();
      await $.rec(p).click(); await lim.getByText('Record and replace').click();
      await $.on(p).waitFor(); await p.waitForTimeout(600);
      await p.locator('text=Recording').first().waitFor();
      ok('free: old take is kept while recording', (await $.takes(p))[0].id === t.id);
      await p.waitForTimeout(5000); await finish(p);
      const after = await $.takes(p);
      ok('free: replaced, still one', after.length === 1 && after[0].id !== t.id);
    })(),
    (async () => { // older web views without AudioWorklet
      const p = await open({ mode: 'speaker', noWorklet: true });
      await record(p); await finish(p);
      const [t] = await $.takes(p);
      ok('fallback recorder: lines up within 1 ms', Math.abs(t.err) < 1 && Math.abs(t.lag - 0.05) < 0.001, t.err + ' ms, lag ' + t.lag);
      ok('fallback recorder: band enters on the downbeat', Math.abs(t.bandStarts - 0.255) < 0.03, t.bandStarts);
    })(),
      (async () => { // headphones, Pro, everything you can do with a take
      const p = await open({ mode: 'guitar' }, { 'jg-level': 'pro', 'jg-form': 'autumn', 'jg-key': '7', 'jg-rec-tips': '' });
      await $.rec(p).click();
      const tips = p.locator('[data-test="rec-tips"]');
      ok('tips: shown before the first recording', await tips.count() === 1);
      ok('tips: the mic is not touched until Start', (await p.evaluate(() => window.__asked.length)) === 0);
      await $.shot(p, 'rec-tips');
      await tips.getByText('Don’t show this again').click();
      await tips.getByText('Start recording').click();
      await $.on(p).waitFor({ timeout: 4000 });
      await p.waitForTimeout(3500); await $.shot(p, 'rec-on'); await p.waitForTimeout(2500);
      await finish(p);
      const [t] = await $.takes(p);
      ok('headphones: saved as two clean tracks', t && !t.room && t.micPeak > 0.15 && t.bandPeak > 0.1, JSON.stringify(t));
      ok('headphones: named after the tune, key and tempo', t.name === 'Autumn Leaves' && t.keyName === 'G' && t.bpm === 200, [t.name, t.keyName, t.bpm] + '');
      ok('headphones: length is what was played', t.dur > 3.5 && t.dur < 6.5, t.dur);
      ok('headphones: no count-in clicks, band enters on the downbeat', Math.abs(t.bandStarts - 0.255) < 0.03, t.bandStarts);
      ok('mic is released and normal sound restored', await $.micOff(p));
      ok('guitar is captured without voice processing', await p.evaluate(() => window.__asked.every(a => a.echoCancellation === false && a.noiseSuppression === false && a.autoGainControl === false)));
      await $.take(p).first().scrollIntoViewIfNeeded(); await $.shot(p, 'rec-take');
      const n = await p.evaluate(() => window.__notes);
      await p.locator('[data-test="take-play"]').click(); await p.waitForTimeout(1500);
      ok('playback: both tracks play', await p.evaluate(() => window.__notes) === n + 2);
      const pos = () => p.getByLabel('Position').inputValue().then(Number);
      ok('playback: position moves', await pos() > 0.7, await pos());
      await p.locator('[data-test="take-play"]').click(); const a = await pos(); await p.waitForTimeout(400);
      ok('playback: pause holds the position', await pos() === a && a > 0);
      await p.locator('[data-test="take-play"]').click(); await p.waitForTimeout(6500);
      ok('playback: ends and rewinds', await pos() === 0 && await p.getByLabel('Play take').count() === 1);
      await p.locator('[data-test="take-earlier"]').click(); await p.locator('[data-test="take-earlier"]').click();
      await p.getByLabel('Band volume').focus(); await p.keyboard.press('ArrowLeft'); await p.waitForTimeout(200);
      const [u] = await $.takes(p);
      ok('timing and balance are saved', Math.abs(u.lag - t.lag - 0.02) < 0.002 && u.bandVol === 79, u.lag + ' ' + u.bandVol);
      ok('the timing fix is remembered for the next take', await p.evaluate(() => JSON.parse(localStorage.getItem('jg-rec-lag')).wired) === u.lag);
      const [dl] = await Promise.all([p.waitForEvent('download'), p.locator('[data-test="take-share"]').click()]);
      const wav = fs.readFileSync(await dl.path()); let pk = 0; for (let i = 44; i < wav.length; i += 2) pk = Math.max(pk, Math.abs(wav.readInt16LE(i)));
      ok('sharing: a full-length WAV with sound', dl.suggestedFilename() === 'Archtone - Autumn Leaves.wav' && wav.length === 44 + t.frames * 4 && pk > 5000, dl.suggestedFilename() + ' ' + wav.length + ' ' + pk);
      await p.getByText('Rename', { exact: true }).click(); await p.getByLabel('Take name').fill('Second chorus'); await p.keyboard.press('Enter'); await p.waitForTimeout(200);
      await record(p, 4500); await finish(p);
      ok('tips: stay hidden once dismissed', await tips.count() === 0);
      ok('Pro keeps every take, and names stick', (await $.takes(p)).map(x => x.name).join() === 'Second chorus,Autumn Leaves');
      await p.reload(); await p.locator('[data-test="takes-toggle"]').click();
      ok('takes survive a restart', await $.take(p).count() === 2);
      await $.take(p).first().locator('button').first().click();
      await p.locator('[data-test="take-delete"]').click();
      ok('delete asks first', (await $.takes(p)).length === 2);
      await p.locator('[data-test="take-delete"]').click(); await p.waitForTimeout(300);
      ok('delete removes it', (await $.takes(p)).length === 1);
    })(),
    (async () => { // AirPods: use the phone's own mic
      const p = await open({ mode: 'guitar', airpods: true });
      await record(p); await finish(p);
      const asked = await p.evaluate(() => window.__asked);
      ok('Bluetooth: switches to the phone’s own mic', asked.length === 2 && asked[1].deviceId.exact === 'own', JSON.stringify(asked));
      const [t] = await $.takes(p);
      ok('Bluetooth: starts from a Bluetooth-sized delay', t.bt && t.lag >= 0.2, t.lag);
      ok('Bluetooth: first mic was released', await $.micOff(p));
    })(),
    (async () => { // refused, silent, stopped early, storage full
      const d = await open({ mode: 'denied' });
      await $.rec(d).click(); await $.msg(d).waitFor({ timeout: 3000 });
      ok('refused mic: says what to do, band stays off', /Allow it/.test(await $.msg(d).innerText()) && await $.on(d).count() === 0);
      ok('refused mic: Play still works', await (async () => { await $.stop(d).click(); await d.waitForTimeout(2500); return await d.evaluate(() => window.__notes) > 5; })());
      const q = await open({ mode: 'silent' });
      await record(q, 4000); await $.stop(q).click(); await $.msg(q).waitFor({ timeout: 4000 });
      ok('silent mic: explained, nothing saved', /didn’t pick anything up/.test(await $.msg(q).innerText()) && (await $.takes(q)).length === 0);
      const f = await open({ mode: 'guitar', full: true });
      await record(f, 4000); await finish(f);
      ok('storage full: take still there, with a warning', /out of space/.test(await $.take(f).innerText()) && (await $.takes(f)).length === 0);
      const [dl] = await Promise.all([f.waitForEvent('download'), f.locator('[data-test="take-share"]').click()]);
      ok('storage full: and it can still be shared', fs.statSync(await dl.path()).size > 100000);
    })(),
    (async () => { // every other way a take can end
      const p = await open({ mode: 'guitar' }, { 'jg-level': 'pro' });
      await $.rec(p).click(); await $.on(p).waitFor(); await p.waitForTimeout(400);
      await p.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
      await p.waitForTimeout(400);
      ok('stopped in the count-in: nothing saved, mic released', (await $.takes(p)).length === 0 && await $.micOff(p) && await $.on(p).count() === 0);
      await p.evaluate(() => { delete document.visibilityState; });
      await record(p, 4500);
      await p.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
      await p.waitForTimeout(800);
      ok('leaving the app: take is saved', (await $.takes(p)).length === 1 && await $.micOff(p));
      await p.evaluate(() => { delete document.visibilityState; });
      await record(p, 4500);
      await p.evaluate(() => window.__tracks.at(-1).dispatchEvent(new Event('ended'))); await p.waitForTimeout(800);
      ok('phone takes the mic away: take is saved', (await $.takes(p)).length === 2);
      await record(p, 4500);
      await p.locator('button', { hasText: /^Guide$|Guide/ }).last().click(); await p.waitForTimeout(800);
      ok('switching tabs: take is saved, mic released', (await $.takes(p)).length === 3 && await $.micOff(p), (await $.takes(p)).length);
    })(),
  ].map(guard));
  ok('no script errors', errs.length === 0, errs.join(' | '));
  await browser.close(); srv.close();
  console.log(`\n${pass + fail} checks: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();

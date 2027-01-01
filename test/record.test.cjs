// Recording over the band: the arithmetic that lines a take up, on signals
// where the right answer is known. The real thing runs in test/record.cjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { findLag, takePeak, buildTake, wavBytes } = require('./load-app.cjs').loadApp();
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

const SR = 48000;
let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 * 2 - 1; };
// A count-in plus `secs` of "music", and a mic that hears it `lag` late at `leak`.
function scene({ bpm = 120, secs = 6, lag = 0.08, leak = 0, guitar = 0.3, noise = 0.002, flip = 1, sr = SR, strayTone = 0 }) {
  const beat = 60 / bpm, t0 = Math.round((0.1 + 4 * beat) * sr), n = t0 + secs * sr;
  const clicks = [0, 1, 2, 3].map(i => Math.round((0.05 + i * beat) * sr));
  const band = new Float32Array(n);
  clicks.forEach((c, i) => { for (let k = 0; k < 0.04 * sr; k++) band[c + k] += (i ? 0.65 : 1) * Math.exp(-k / sr * 200) * Math.sin(2 * Math.PI * (i ? 900 : 1400) * k / sr); });
  for (let i = t0; i < n; i++) band[i] += 0.3 * Math.sin(2 * Math.PI * 110 * (i - t0) / sr);
  const mic = new Float32Array(n), d = Math.round(lag * sr);
  for (let i = 0; i < n; i++) {
    mic[i] = (i >= d ? band[i - d] * leak * flip : 0) + rnd() * noise + strayTone * Math.sin(2 * Math.PI * 905 * i / sr);
    if (i >= t0) mic[i] += guitar * Math.sin(2 * Math.PI * 330 * i / sr);
  }
  const q = a => Int16Array.from(a, x => Math.max(-32768, Math.min(32767, x * 32767)));
  return { mic: q(mic), left: q(band), right: q(band), sr, clicks, t0, beat, guess: 0.06 };
}

test('speaker: the exact delay is found, at any tempo, loudness and sample rate', () => {
  for (const o of [{ lag: 0.03 }, { lag: 0.187, bpm: 60 }, { lag: 0.2, bpm: 220 }, { leak: 0.05 }, { flip: -1 }, { sr: 44100, lag: 0.11 }, { noise: 0.02 }, { noise: 0, leak: 1 }, { noise: 0, leak: 1, lag: 0.099, bpm: 200, sr: 44100 }]) {
    const s = scene({ leak: 0.4, ...o }), r = findLag(s.mic, s.left, s.sr, s.clicks, Math.min(0.45, s.beat * 0.9));
    assert.ok(r, 'heard ' + JSON.stringify(o));
    assert.ok(Math.abs(r.lag - (o.lag || 0.08)) < 0.0005, JSON.stringify(o) + ' → ' + r.lag);
  }
});

test('speaker: still found when the delay shifts after the first click', () => {
  const s = scene({ leak: 0.4, lag: 0.08 }), early = scene({ leak: 0.4, lag: 0.07 });
  s.mic.set(early.mic.subarray(0, s.clicks[1] - 2000));
  const r = findLag(s.mic, s.left, SR, s.clicks, 0.45);
  assert.ok(r && Math.abs(r.lag - 0.08) < 0.0005, JSON.stringify(r));
});

test('headphones: nothing is mistaken for the band', () => {
  for (const o of [{}, { noise: 0 }, { noise: 0.05 }, { strayTone: 0.2 }]) {
    const s = scene(o);
    assert.equal(findLag(s.mic, s.left, s.sr, s.clicks, 0.45), null, JSON.stringify(o));
  }
});

test('a faint leak from headphones sets the timing but keeps the clean mix', () => {
  const faint = buildTake(scene({ leak: 0.01, noise: 0.0005, lag: 0.07 }));
  assert.equal(faint.measured, true); assert.equal(faint.room, false);
  assert.ok(Math.abs(faint.lag - 0.07) < 0.0005);
  const loud = buildTake(scene({ leak: 0.4 }));
  assert.equal(loud.room, true);
  assert.ok(loud.bandVol < faint.bandVol, 'the room already has the band in it');
});

test('a take starts just before the downbeat, without the count-in, and ends softly', () => {
  const s = scene({ leak: 0.4, lag: 0.08 }), r = buildTake(s);
  const lead = Math.round(s.beat * 0.85 * SR);
  assert.ok(Math.abs(r.mic.length - (s.mic.length - s.t0 + lead)) <= 5);
  assert.equal(r.band.length, r.mic.length * 2);
  assert.ok(r.band.subarray(0, (lead - 300) * 2).every(x => x === 0), 'no click in the band track');
  assert.ok(takePeak(r.band.subarray(lead * 2)) > 0.2, 'band is there');
  const d = Math.round(r.lag * SR);
  assert.ok(takePeak(r.mic.subarray(d, lead - 400)) < 0.02, 'last click is not in the room track either');
  assert.ok(Math.abs(r.mic[r.mic.length - 1]) < 200);
});

test('a recorder that misreports its times by a few ms is corrected', () => {
  const s = scene({ leak: 0.4, lag: 0.08 }), good = buildTake(s);
  for (const e of [-1900, 700, 2600]) {
    const r = buildTake({ ...s, clicks: s.clicks.map(c => c + e), t0: s.t0 + e });
    assert.ok(Math.abs(r.lag - good.lag) < 0.0005 && Math.abs(r.mic.length - good.mic.length) < 5, e + ' → ' + r.lag);
  }
});

test('quiet guitars are lifted, silent and very short takes are not kept', () => {
  const quiet = buildTake(scene({ guitar: 0.03, noise: 0.0003 })), loud = buildTake(scene({ guitar: 0.9 }));
  assert.ok(quiet.micGain > 5 && quiet.micGain <= 10); assert.ok(loud.micGain < 1);
  assert.equal(loud.hot, false);
  assert.equal(buildTake(scene({ guitar: 1.5 })).hot, true);
  assert.equal(buildTake(scene({ guitar: 0, noise: 0 })).why, 'silent');
  assert.equal(buildTake(scene({ secs: 1 })).why, 'short');
});

test('shared files are valid WAVs and never clip', () => {
  const w = wavBytes([Float32Array.from([0, 2, -1]), Float32Array.from([0.5, 0, 0])], 44100);
  const v = new DataView(w.buffer), str = (o, n) => String.fromCharCode(...w.subarray(o, o + n));
  assert.equal(str(0, 4) + str(8, 4) + str(36, 4), 'RIFFWAVEdata');
  assert.equal(v.getUint32(24, true), 44100); assert.equal(v.getUint16(22, true), 2);
  assert.equal(v.getUint32(40, true), 12); assert.equal(w.length, 56);
  assert.equal(v.getInt16(48, true), Math.trunc(0.98 * 32767));
});

test('both stores let the app ask for the microphone', () => {
  // iOS kills an app that opens the mic without this text.
  assert.match(read('ios/App/App/Info.plist'), /<key>NSMicrophoneUsageDescription<\/key>\s*<string>[^<]{20,}<\/string>/);
  const m = read('android/app/src/main/AndroidManifest.xml');
  assert.match(m, /permission\.RECORD_AUDIO"/); assert.match(m, /permission\.MODIFY_AUDIO_SETTINGS"/);
  assert.match(m, /hardware\.microphone" android:required="false"/);
});

test('phone voice processing is off, and the audio session is always handed back', () => {
  const src = read('app.js');
  assert.match(src, /echoCancellation:false,noiseSuppression:false,autoGainControl:false/);
  const rec = src.slice(src.indexOf('const Rec=('), src.indexOf('const TakeStore=('));
  assert.ok((rec.match(/session\('playback'\)/g) || []).length >= 3);
});

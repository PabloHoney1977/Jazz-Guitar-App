// Render the captioned App Store screenshots from the live app.
//
// Run:  node store/render-screenshots.cjs            all sizes, in parallel
//       node store/render-screenshots.cjs iPhone-6.9  just one
//
// Output goes to store/screenshots/ios/en-US/, which `fastlane ios metadata`
// uploads. Files upload in name order, so 01- is the first one shoppers see.
// PW_MODULE / PW_BROWSER override the Playwright module and browser paths.
//
// SHOT_FONTS=<dir> (optional): serif.woff2, serif-bold.woff2 and brand-bold.woff(2)
// stand in for Georgia and Palatino on machines that don't have them (Linux).
// iPhones have both, so without this a Linux render shows the wrong letterforms.
//
// Shrink before committing (25 MB -> 5 MB, no visible change):
//   pngquant --quality=88-100 --speed 3 --ext .png --force store/screenshots/ios/en-US/*.png
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'screenshots', 'ios', 'en-US');
const MIME = { '.html': 'text/html', '.js': 'application/javascript', '.json': 'application/json',
               '.svg': 'image/svg+xml', '.png': 'image/png', '.mp3': 'audio/mpeg' };

// w×h = the exact pixel size Apple wants; app = the CSS viewport the app renders in.
const SIZES = {
  'iPhone-6.9': { w: 1320, h: 2868, app: [402, 786] },
  'iPhone-6.5': { w: 1242, h: 2688, app: [402, 786] },
  'iPhone-6.3': { w: 1206, h: 2622, app: [402, 786] },
  'iPhone-Duo': { w: 2007, h: 2853, app: [669, 885], pad: true, scale: 3 },   // the unfolded screen
  'iPad-13':    { w: 2064, h: 2752, app: [744, 905], pad: true },
};

// `pro` marks screens that show paid features: App Review (2.3.2) wants
// screenshots to say so.
const SHOTS = [
  { name: '01-play',   nav: 'nav-iivi',     title: 'Play along with a jazz band', sub: 'Walking bass, guitar and drums at your tempo', pro: true,
    ls: { 'jg-form': 'blues', 'jg-vtype': 'drop2', 'jg-key': '5' }, act: 'play' },
  { name: '02-chords', nav: 'nav-custom',   title: 'See any chord on the neck',   sub: 'Tap a shape to hear it', pro: true,
    ls: { 'jg-key': '7' }, act: 'drop2' },
  { name: '03-guide',  nav: 'nav-guide',    title: 'Learn jazz step by step',     sub: '16 stages, from first voicings to real tunes', act: 'guide' },
  { name: '04-keys',   nav: 'nav-diatonic', title: 'Every chord in every key',    sub: 'Know what fits, and where to play it', pro: true,
    ls: { 'jg-key': '10' }, act: 'drop2' },
  { name: '05-ear',    nav: 'nav-quiz',     title: 'Train your ear',              sub: 'Intervals, chords and cadences', pro: true, act: 'answer' },
];

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://localhost');
      const fp = path.join(ROOT, u.pathname === '/' ? 'index.html' : u.pathname);
      if (!fp.startsWith(ROOT) || !fs.existsSync(fp)) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream' });
      fs.createReadStream(fp).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function fontCss() {
  const dir = process.env.SHOT_FONTS;
  if (!dir) return '';
  const face = (family, weight, base) => {
    const f = ['.woff2', '.woff'].map((x) => path.join(dir, base + x)).find((x) => fs.existsSync(x));
    if (!f) throw new Error('SHOT_FONTS: missing ' + base);
    return `@font-face{font-family:'${family}';font-weight:${weight};src:url(data:font/${path.extname(f).slice(1)};base64,${fs.readFileSync(f).toString('base64')})}`;
  };
  return face('Georgia', 400, 'serif') + face('Georgia', 700, 'serif-bold') + face('Palatino', 700, 'brand-bold');
}

const localDate = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

async function captureApp(browser, base, size, shot, fonts) {
  const [width, height] = size.app;
  const ctx = await browser.newContext({
    viewport: { width, height }, deviceScaleFactor: size.pad ? 2.5 : 3,
    isMobile: true, hasTouch: true, serviceWorkers: 'block',
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (er) => errors.push(er.message));
  await page.addInitScript(([today, extra]) => {
    const set = {
      'jg-level': 'pro', 'jg-toured': '1', 'jg-onboard-seen': '1', 'jg-rename-seen': '1',
      'jg-theme-pref': 'dark', 'jg-theme-notice': 'done', 'jg-ear-intro': '1',
      'jg-streak': '12', 'jg-last-practice': today, 'jg-guide-intro': '0',
      'jg-play-goal-nudge': '1', 'jg-ear-goal-nudge': '1', 'jg-guide-goal-nudge': '1',
      'jg-bpm': '120', ...extra,
    };
    for (const k in set) localStorage.setItem(k, set[k]);
  }, [localDate(), shot.ls || {}]);
  await page.goto(base, { waitUntil: 'load' });
  if (fonts) await page.addStyleTag({ content: fonts });
  await page.waitForSelector(`[data-tour="${shot.nav}"]`, { timeout: 15000 });
  await page.click(`[data-tour="${shot.nav}"]`);
  await page.waitForTimeout(700);
  if (shot.nav === 'nav-custom') {
    // G7, not the default C7, which the app spells with an A#.
    await page.click('[data-tour="chord-picker"] button, button[data-tour="chord-picker"]');
    await page.click('button:text-is("G")');
    await page.click('[data-tour="chord-picker"] button, button[data-tour="chord-picker"]');
  }
  if (shot.act === 'drop2') { await page.click('button:text-is("Drop 2")'); await page.waitForTimeout(400); }
  if (shot.act === 'guide') {
    // Someone five stages in, so the shot shows progress rather than a blank list.
    await page.evaluate(() => {
      const ids = ['qualities', 'shells', 'iivi', 'ear', 'drop2a'];
      localStorage.setItem('jg-path', JSON.stringify(Object.fromEntries(ids.map((id) => [id, true]))));
    });
    await page.reload({ waitUntil: 'load' });
    if (fonts) await page.addStyleTag({ content: fonts });
    await page.waitForTimeout(1200);
  }
  if (shot.act === 'answer') {
    // The question is random: start over until the first guess is right, so the score reads 1/1.
    let right = false;
    for (let i = 0; i < 30 && !right; i++) {
      if (i) {
        await page.evaluate(() => ['jg-ear-scores', 'jg-ear-detail'].forEach((k) => localStorage.removeItem(k)));
        await page.reload({ waitUntil: 'load' });
        if (fonts) await page.addStyleTag({ content: fonts });
        await page.click(`[data-tour="${shot.nav}"]`);
      }
      await page.click('button:text-is("Perfect 5th")');
      await page.waitForTimeout(150);
      right = await page.evaluate(() => document.body.innerText.includes('Correct!'));
    }
    if (!right) throw new Error('05-ear: never got a right answer');
    await page.waitForTimeout(400);
  }
  if (shot.act === 'play') {
    await page.click('[data-tour="play-transport"] button');
    await page.waitForFunction(() => /Loop|■/.test(document.body.innerText), null, { timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(5200);   // through the count-in, into the tune
  }
  await page.evaluate(() => document.fonts.ready.then(() => window.scrollTo(0, 0)));
  if (shot.act === 'guide' && !size.pad) {
    // On a phone the intro fills the screen, so start at the stage list.
    await page.evaluate(() => {
      const el = [...document.querySelectorAll('div')].find((d) => !d.children.length && /^PHASE 1/i.test(d.textContent));
      window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 24);
    });
  }
  await page.waitForTimeout(250);
  const png = await page.screenshot();
  await ctx.close();
  if (errors.length) throw new Error(shot.name + ': ' + errors.join(' | '));
  return png;
}

async function compose(browser, size, shot, png, fonts, file) {
  const scale = size.scale || (size.pad ? 2 : 3);
  const W = size.w / scale, H = size.h / scale;
  const page = await browser.newPage({ viewport: { width: Math.round(W), height: Math.round(H) }, deviceScaleFactor: scale });
  const appW = W * (size.pad ? 0.84 : 0.88);
  const u = size.pad ? W / 700 : W / 440;   // type scales with the canvas
  await page.setContent(`<html><head><style>${fonts}
    *{box-sizing:border-box} body{margin:0;width:${W}px;height:${H}px;overflow:hidden;text-align:center;
      background:radial-gradient(120% 60% at 50% 0%,#2a2350 0%,#12122a 45%,#07070f 100%);
      font-family:-apple-system,'SF Pro Text','Segoe UI',Inter,Roboto,sans-serif;color:#f4f2fa}
    header{height:${172 * u}px;display:flex;flex-direction:column;justify-content:center;padding:${10 * u}px ${20 * u}px 0}
    h1{margin:0;font:700 ${36 * u}px/1.12 Georgia,serif;letter-spacing:-.01em;text-wrap:balance;color:#f3e3b4}
    p{margin:${9 * u}px 0 0;font-size:${16.5 * u}px;line-height:1.3;color:#cfcbe4}
    small{margin-top:${5 * u}px;font-size:${12 * u}px;color:#a9a4c6}
    img{display:block;margin:0 auto;width:${appW}px;border-radius:${30 * u}px;border:${3 * u}px solid #3a3660;
      box-shadow:0 ${14 * u}px ${50 * u}px rgba(0,0,0,.6)}
  </style></head><body><header><h1>${shot.title}</h1><p>${shot.sub}</p>${shot.pro ? '<small>Shown with Pro, a one-time purchase</small>' : ''}</header>
  <img src="data:image/png;base64,${png.toString('base64')}"></body></html>`, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: file });
  await page.close();
  const b = fs.readFileSync(file);
  const got = [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (got[0] !== size.w || got[1] !== size.h) throw new Error(`${path.basename(file)} is ${got.join('x')}, want ${size.w}x${size.h}`);
}

(async () => {
  const want = process.argv.slice(2);
  const sizes = Object.entries(SIZES).filter(([n]) => !want.length || want.includes(n));
  if (!sizes.length) throw new Error('Unknown size. Pick from: ' + Object.keys(SIZES).join(', '));
  fs.mkdirSync(OUT, { recursive: true });
  const fonts = fontCss();
  const server = await serve();
  const base = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({
    headless: true, args: ['--autoplay-policy=no-user-gesture-required'],
    ...(process.env.PW_BROWSER ? { executablePath: process.env.PW_BROWSER } : {}),
  });
  try {
    // The three iPhone sizes share one app viewport, so each screen is captured once per device family.
    const cache = {};
    const app = (size, shot) => (cache[size.app + shot.name] ||= captureApp(browser, base, size, shot, fonts));
    await Promise.all(SHOTS.map(async (shot) => {
      for (const [name, size] of sizes) {
        await compose(browser, size, shot, await app(size, shot), fonts, path.join(OUT, `${shot.name}-${name}.png`));
        console.log(`${shot.name}-${name}.png  ${size.w}x${size.h}`);
      }
    }));
  } finally {
    await browser.close();
    server.close();
  }
})().catch((er) => { console.error(er); process.exit(1); });

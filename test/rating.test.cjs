'use strict';
// The rating ask must go straight to the store's own prompt. Asking "Enjoying
// the app?" first and sending unhappy people elsewhere breaks Google Play's
// in-app review rules and App Review Guideline 5.6.1.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

test('no question of ours comes before the store rating prompt', () => {
  assert.ok(!/RatePromptSheet|onRateNo|onRateYes/.test(SRC), 'the custom pre-question sheet is back');
  const code = SRC.replace(/^\s*\/\/.*$/gm, '');
  assert.ok(!/Enjoying (Archtone|Jazz Guitar Lab|the app)/i.test(code), 'opinion question before a rating ask');
});

test('the rating ask waits for a quiet moment and has a cooldown', () => {
  const m = SRC.match(/const screenBusy=([^;]*);/);
  assert.ok(m, 'screenBusy missing');
  assert.ok(SRC.includes('const rateBlocked=screenBusy||reminderPending||!!reminderSheet'), 'must not stack with the reminder offer');
  for (const k of ['iiviPlaying', 'streakMilestone', 'upgradeSheet', 'showOnboard', 'overviewStep'])
    assert.ok(m[1].includes(k), `rating prompt could cover: ${k}`);
  assert.ok(SRC.includes('if(daysSinceAsk<60) return;'), '60-day cooldown missing');
});

test('App never calls onUpgrade, which only exists as a prop of its children', () => {
  // That mistake made the streak card's "Unlock Pro" button throw and do nothing.
  const app = SRC.slice(SRC.indexOf('function App(){'));
  assert.ok(app.length > 1000);
  assert.ok(!/\bonUpgrade\(/.test(app), 'use showUpgrade() inside App');
});

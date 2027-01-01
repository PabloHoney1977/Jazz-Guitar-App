// Practice reminders. Runs the real Notif module out of app.js against a fake
// phone, so these check what would actually be scheduled.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

function load(store = {}) {
  const grab = re => { const m = SRC.match(re); assert.ok(m, 'not found in app.js: ' + re); return m[0]; };
  const calls = [];
  let pending = new Map();
  const ctx = {
    Date, Promise, console,
    safeLS: (k, fb = '') => (k in store ? store[k] : fb),
    window: { Capacitor: { Plugins: { LocalNotifications: {
      createChannel: async () => { throw new Error('not implemented on iOS'); },
      cancel: async ({ notifications }) => { notifications.forEach(n => pending.delete(n.id)); },
      schedule: async ({ notifications }) => { calls.push(notifications); notifications.forEach(n => pending.set(n.id, n)); },
    } } } },
  };
  vm.runInNewContext([
    grab(/function localDateStr\([^\n]*\n/),
    grab(/const REMINDER_KEY=[^\n]*\n/), grab(/const isReminderTime=[^\n]*\n/),
    grab(/const Notif=\(\(\)=>\{[\s\S]*?\n\}\)\(\);/),
    'this.Notif=Notif;',
  ].join('\n'), ctx);
  return { Notif: ctx.Notif, calls, pending: () => [...pending.values()] };
}
const { Notif } = load();
const at = (d, h, min = 0) => new Date(2026, 10, d, h, min, 0, 0); // November 2026, local
const day = d => '2026-11-' + String(d).padStart(2, '0');
const plan = (o) => Notif.plan({ time: '19:00', ...o });

test('practised today → the daily reminder is tomorrow, whatever the hour', () => {
  for (const now of [at(21, 10), at(21, 23, 30)]) {
    const [d] = plan({ streak: 4, lastPractice: day(21), now });
    assert.equal(d.at.getDate(), 22);
    assert.equal(d.at.getHours(), 19);
  }
});

test('not practised yet → today if the time is still ahead, else tomorrow', () => {
  assert.equal(plan({ streak: 4, lastPractice: day(20), now: at(21, 10) })[0].at.getDate(), 21);
  assert.equal(plan({ streak: 4, lastPractice: day(20), now: at(21, 20) })[0].at.getDate(), 22);
});

test('the chosen time is used, and month ends roll over', () => {
  const p = Notif.plan({ streak: 1, lastPractice: day(30), time: '08:05', now: at(30, 9) });
  assert.deepEqual([...p].map(n => [n.at.getMonth(), n.at.getDate(), n.at.getHours(), n.at.getMinutes()]),
    [[11, 1, 8, 5], [11, 3, 8, 5], [11, 7, 8, 5]]);
});

test('comeback nudges land 3 and 7 days after the last open, then silence', () => {
  const p = plan({ streak: 2, lastPractice: day(10), now: at(10, 12) });
  assert.deepEqual([...p].map(n => n.at.getDate()), [11, 13, 17]);
  assert.equal(new Set(p.map(n => n.id)).size, 3);
});

test('a streak is only mentioned if it will still be alive when it fires', () => {
  const body = o => plan(o)[0].body;
  assert.match(body({ streak: 5, lastPractice: day(21), now: at(21, 10) }), /^5 days in a row/);
  assert.match(body({ streak: 1, lastPractice: day(21), now: at(21, 10) }), /^Yesterday was day 1/);
  // Missed today, and it's already past 7 pm: tomorrow is two days on.
  assert.match(body({ streak: 2, lastPractice: day(20), now: at(21, 20) }), /^Five minutes/);
  assert.match(body({ streak: 3, lastPractice: day(20), now: at(21, 20) }), /^3 days in a row/); // grace day
  assert.match(body({ streak: 0, lastPractice: day(2), now: at(21, 10) }), /^Five minutes/);
});

test('nothing is scheduled until a time is chosen, and "off" clears it all', async () => {
  const store = {};
  const t = load(store);
  await t.Notif.sync(3, day(21));
  assert.equal(t.calls.length, 0);
  store['jg-reminder'] = '07:30';
  await t.Notif.sync(3, day(21));
  assert.equal(t.pending().length, 3);
  store['jg-reminder'] = 'off';
  await t.Notif.sync(3, day(21));
  assert.equal(t.pending().length, 0);
});

test('syncing again replaces the plan instead of piling up', async () => {
  const t = load({ 'jg-reminder': '19:00' });
  await Promise.all([t.Notif.sync(1, day(1)), t.Notif.sync(2, day(2)), t.Notif.sync(2, day(2))]);
  assert.equal(t.pending().length, 3);
});

test('reminders never ask Android for an exact alarm', async () => {
  // From plugin 8.3 on, the default would open a system settings page on
  // Android 14+ every single time a reminder is scheduled.
  const t = load({ 'jg-reminder': '19:00' });
  await t.Notif.sync(1, day(1));
  assert.ok(t.pending().every(n => n.isExactNotification === false));
});

test('opening the app on a day already practised keeps tomorrow\'s reminder', () => {
  assert.ok(!/Notif\.cancel\(/.test(SRC), 'launch used to cancel the next day\'s reminder');
  assert.ok(SRC.includes('Notif.sync(s,last);'));
});

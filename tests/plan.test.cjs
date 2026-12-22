// Milestone 1: plan checker and plan storage. Synthetic prices only; nothing here is real market or personal data.
const test = require('node:test'), assert = require('node:assert/strict'), { join } = require('node:path');
const E = require(join(__dirname, '../frontend/plan-eval.js'));
const S = require(join(__dirname, '../frontend/plan-store.js'));

const mem = () => { const m = new Map(); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), _m: m }; };
const hm = s => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
// One-minute bars from `from` (inclusive) to `to` (exclusive), each described by f(minute) -> [o,h,l,c]
const bars = (from, to, f) => { const out = []; for (let m = hm(from); m < hm(to); m++) { const [o, h, l, c] = f(m); out.push({ d: '2026-01-27', m, o, h, l, c }); } return out; };
const flat = p => () => [p, p + 1, p - 1, p];

// The shape of the handoff's example: a short idea that needs a completed 5-minute close below 25,154.23, cancelled by a close above 25,186.63.
const shortPlan = { side: 'Short', decision: 'Wait', asOfMin: hm('10:20'), trigger: { kind: 'closeBelow', level: 25154.23, timeframeMinutes: 5 }, cancel: { kind: 'closeAbove', level: 25186.63, timeframeMinutes: 5 }, nearestObstacle: 25140.63 };
const morning = (extra = []) => [...bars('09:15', '10:20', flat(25170)), ...bars('10:20', '10:25', flat(25165)), ...bars('10:25', '10:30', m => m === hm('10:27') ? [25165, 25170, 25158.4, 25165] : [25165, 25166, 25160, 25165]), ...extra];

test('a rule that has not happened yet is pending, and a wick alone cannot complete a close rule', () => {
  const b = [...morning(), ...bars('10:30', '10:32', flat(25165)), { d: '2026-01-27', m: hm('10:32'), o: 25165, h: 25166, l: 25140, c: 25165 }, ...bars('10:33', '10:35', flat(25165))];   // a wick far below the trigger, close back above
  const r = E.evaluate({ plan: shortPlan, bars: b, at: hm('10:35') });
  assert.equal(r.state, 'WAIT');
  assert.match(r.next, /Does a completed 5-minute candle close below 25,154.23\?/);
  assert.ok(r.conflict.includes('A wick is not a close'));
});

test('at 10:30 the lowest completed low is still above the trigger and no future bar changes that', () => {
  const future = bars('10:30', '10:35', flat(25150));                         // closes below the trigger, but later than the cutoff
  const asOfTen30 = E.evaluate({ plan: shortPlan, bars: morning(future), at: hm('10:30') });
  assert.equal(asOfTen30.state, 'WAIT');
  const later = E.evaluate({ plan: shortPlan, bars: morning(future), at: hm('10:35') });
  assert.equal(later.state, 'SETUP MATCHED');
  assert.match(later.headline, /only means your recorded conditions are present/);
});

test('a 15-minute bar that is still forming is not used', () => {
  const plan = { ...shortPlan, trigger: { kind: 'closeBelow', level: 25154.23, timeframeMinutes: 15 }, asOfMin: hm('10:00') };
  const b = [...bars('09:15', '10:00', flat(25170)), ...bars('10:00', '10:10', flat(25140))];        // ten minutes into the 10:00 bar, already below
  assert.equal(E.evaluate({ plan, bars: b, at: hm('10:10') }).state, 'WAIT');
  const full = [...b, ...bars('10:10', '10:15', flat(25140))];
  assert.equal(E.evaluate({ plan, bars: full, at: hm('10:15') }).state, 'SETUP MATCHED');
});

test('a missing minute, a stale quote or a disconnected feed gives NEED DATA', () => {
  const holes = morning().filter(b => b.m !== hm('10:22'));
  assert.equal(E.evaluate({ plan: shortPlan, bars: holes, at: hm('10:30') }).state, 'NEED DATA');
  assert.equal(E.evaluate({ plan: shortPlan, bars: morning(), at: hm('10:30'), feed: { stale: true } }).state, 'NEED DATA');
  const dc = E.evaluate({ plan: shortPlan, bars: morning(), at: hm('10:30'), feed: { connected: false } });
  assert.equal(dc.state, 'NEED DATA');
  assert.match(dc.headline, /disconnected/);
});

test('cancelling happens on a completed close and never turns into the opposite plan', () => {
  const b = [...morning(), ...bars('10:30', '10:35', flat(25190))];
  const r = E.evaluate({ plan: shortPlan, bars: b, at: hm('10:35') });
  assert.equal(r.state, 'INVALIDATED');
  assert.match(r.next, /Write a new plan/);
  assert.ok(!/long|buy/i.test(r.headline + r.next));
});

test('manual and incomplete rules never pretend to be checked', () => {
  const manual = E.evaluate({ plan: { side: 'Long', asOfMin: hm('10:00'), trigger: { kind: 'manual' } }, bars: [], at: hm('10:30') });
  assert.equal(manual.state, 'WATCH');
  const half = E.evaluate({ plan: { side: 'Long', asOfMin: hm('10:00'), trigger: { kind: 'closeAbove', level: '' } }, bars: [], at: hm('10:30') });
  assert.equal(half.state, 'WATCH');
  assert.ok(half.missing.some(m => /trigger level or timeframe/.test(m)));
});

test('risk: wrong-side stop or target, zero risk and negative quantity are refused, and nothing is adjusted', () => {
  const r = p => E.riskCheck(p);
  assert.ok(r({ side: 'Long', plannedEntry: 100, stop: 100, target: 110 }).errors[0].includes('risk is zero'));
  assert.ok(r({ side: 'Long', plannedEntry: 100, stop: 101, target: 110 }).errors[0].includes('stop must be below'));
  assert.ok(r({ side: 'Short', plannedEntry: 100, stop: 99, target: 90 }).errors[0].includes('stop must be above'));
  assert.ok(r({ side: 'Long', plannedEntry: 100, stop: 95, target: 99 }).errors.some(e => e.includes('target must be above')));
  assert.ok(r({ side: 'Short', plannedEntry: 100, stop: 105, target: 101 }).errors.some(e => e.includes('target must be below')));
  assert.ok(r({ side: 'Long', plannedEntry: 100, stop: 95, target: 110, quantity: -1 }).errors[0].includes('quantity'));
  const p = { side: 'Long', plannedEntry: 100, stop: 95, target: 110 };
  const ok = r(p);
  assert.equal(ok.valid, true); assert.equal(ok.rewardR, 2); assert.equal(p.stop, 95);
});

test('risk: an obstacle before the target is flagged and room is in R', () => {
  const r = E.riskCheck({ side: 'Short', plannedEntry: 100, stop: 104, target: 88, nearestObstacle: 96 });
  assert.equal(r.obstacleR, 1); assert.equal(r.rewardR, 3);
  assert.match(r.flags[0], /obstacle at 96.00 sits before your target/);
  assert.equal(E.riskCheck({ side: 'Long', plannedEntry: 100, stop: 95 }).valid, false);   // no target: unknown, not zero
});

test('a planned entry needs a real side, valid explicit prices and the risk acknowledged', () => {
  const good = { side: 'Long', plannedEntry: 100, stop: 95, target: 110 };
  assert.equal(E.canEnter(good, false).ok, false);
  assert.match(E.canEnter(good, false).reasons[0], /Acknowledge your planned risk of 5.00 points/);
  assert.equal(E.canEnter(good, true).ok, true);
  assert.equal(E.canEnter({ ...good, side: 'Observe' }, true).ok, false);
  assert.equal(E.canEnter({ side: 'Long', plannedEntry: 100 }, true).ok, false);
});

test('an intrabar stop touch stays visible even if the close recovers, and survives bad data', () => {
  const plan = { side: 'Long', stop: 25100, asOfMin: hm('10:00'), trigger: { kind: 'closeAbove', level: 25200, timeframeMinutes: 5 } };
  const b = [...bars('10:00', '10:05', flat(25150)), ...bars('10:05', '10:06', () => [25150, 25151, 25095, 25149]), ...bars('10:06', '10:10', flat(25150))];
  const r = E.evaluate({ plan, bars: b, at: hm('10:10') });
  assert.equal(r.stop.touched, true);
  assert.ok(r.evidence.some(e => /stop 25,100.00 was touched at 10:05/.test(e)));
  const broken = E.evaluate({ plan, bars: b, at: hm('10:10'), feed: { connected: false } });
  assert.equal(broken.state, 'NEED DATA'); assert.equal(broken.stop.touched, true);
});

test('storage: the same plan saved twice is one entry; an edit is a new revision and the first stays', () => {
  const s = S.createStore(mem());
  const meta = { mode: 'replay' };
  assert.equal(s.savePlan('0-2026-01-27', { side: 'Short', reason: 'A' }, meta).added, true);
  assert.equal(s.savePlan('0-2026-01-27', { side: 'Short', reason: 'A' }, meta).added, false);
  const v2 = s.savePlan('0-2026-01-27', { side: 'Short', reason: 'B' }, meta);
  assert.equal(v2.plan.revision, 2);
  assert.deepEqual(s.revisions('0-2026-01-27').map(p => p.reason), ['A', 'B']);
  assert.equal(s.latest('0-2026-01-27').reason, 'B');
});

test('storage: decisions and reviews are separate events and a repeat submit adds nothing', () => {
  const s = S.createStore(mem());
  const a = s.record('decision', 'p1', 1, { decision: 'Wait', reason: 'No room' }, '2026-01-27T10:20');
  const b = s.record('decision', 'p1', 1, { decision: 'Wait', reason: 'No room' }, '2026-01-27T10:20');
  assert.equal(a.added, true); assert.equal(b.added, false);
  assert.equal(s.record('decision', 'p1', 1, { decision: 'Reject', reason: 'Changed my mind' }, '2026-01-27T10:31').added, true);
  assert.equal(s.eventsFor('p1').length, 2);
});

test('storage: reloads from the browser, recovers from damage and skips bad records without deleting them', () => {
  const m = mem(); const s = S.createStore(m);
  s.savePlan('p1', { reason: 'kept' }, {});
  assert.equal(S.createStore(m).latest('p1').reason, 'kept');
  m._m.set(S.EVENTS, '{not json');
  const damaged = S.createStore(m);
  assert.equal(damaged.all().length, 0); assert.match(damaged.warning, /damaged/);
  assert.ok([...m._m.keys()].some(k => k.startsWith(S.EVENTS + '-damaged-')));
  const m2 = mem(); m2._m.set(S.EVENTS, JSON.stringify([{ nonsense: true }, { schemaVersion: 1, eventId: 'x#1:plan', planId: 'x', revision: 1, type: 'plan', reason: 'ok' }]));
  const partial = S.createStore(m2);
  assert.equal(partial.all().length, 1); assert.match(partial.warning, /skipped/);
});

test('storage: a browser that refuses to save still works in memory and warns', () => {
  const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  const s = S.createStore(blocked);
  assert.equal(s.ok, false); assert.match(s.warning, /unavailable|would not save/);
  s.savePlan('p1', { reason: 'still here' }, {});
  assert.equal(s.latest('p1').reason, 'still here');
  assert.match(s.exportJSON(), /still here/);
});

test('storage: each side keeps its own draft', () => {
  const s = S.createStore(mem());
  s.saveDraft('0-2026-01-27', 'Long', { reason: 'scalp' });
  s.saveDraft('0-2026-01-27', 'Short', { reason: 'with trend' });
  assert.equal(s.draft('0-2026-01-27', 'Long').reason, 'scalp');
  assert.equal(s.draft('0-2026-01-27', 'Short').reason, 'with trend');
  assert.equal(s.draft('0-2026-01-27', 'Observe'), null);
});

test('notes are plain text: the store keeps markup as typed and never interprets it', () => {
  const s = S.createStore(mem());
  s.savePlan('p1', { reason: '<img src=x onerror=alert(1)>' }, {});
  assert.equal(s.latest('p1').reason, '<img src=x onerror=alert(1)>');   // escaping happens when it is drawn (safe() in the page)
});

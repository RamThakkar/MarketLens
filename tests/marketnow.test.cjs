// Synthetic prices only. Market now must describe, never advise, and never see past `at`.
const test = require('node:test'), assert = require('node:assert/strict');
const MN = require('../frontend/market-now.js');
const mins = (from, closes, spread = 1) => closes.map((c, i) => ({ m: from + i, o: i ? closes[i - 1] : c, h: Math.max(c, i ? closes[i - 1] : c) + spread, l: Math.min(c, i ? closes[i - 1] : c) - spread, c }));
const lines = [{ id: 'PDH', name: 'Previous high', value: 25600 }, { id: 'PDC', name: 'Previous close', value: 25550 }, { id: 'PDL', name: 'Previous low', value: 25500 },
  { id: 'TC', name: 'Top pivot (TC)', value: 25560 }, { id: 'CPR', name: 'Central pivot (P)', value: 25545 }, { id: 'BC', name: 'Bottom pivot (BC)', value: 25530 }];
const base = (extra) => Object.assign({ name: 'NIFTY 50', minutes: mins(555, Array.from({ length: 20 }, (_, i) => 25540 - i)), at: 575, lines, ltp: 25520, prevClose: 25550, live: true }, extra);

test('states facts about price, range and the nearest levels', () => {
  const r = MN.build(base());
  assert.equal(r.state, 'OK');
  const t = r.now.join(' ');
  assert.match(t, /NIFTY 50 is at 25,520\.00/);
  assert.match(t, /30\.00 points below the previous close/);
  assert.match(t, /Nearest level above: Bottom pivot \(BC\) 25,530\.00, 10\.00 points away/);
  assert.match(t, /Nearest level below: Previous low 25,500\.00, 20\.00 points away/);
});
test('never uses advice words', () => {
  const r = MN.build(base());
  const all = r.now.concat(r.events.map(e => e.text)).join(' ');
  assert.doesNotMatch(all, /\b(buy|sell|enter|should|recommend|go long|go short|target)\b/i);
});
test('a stale feed states nothing as current', () => {
  const r = MN.build(base({ stale: true }));
  assert.equal(r.state, 'NEED DATA'); assert.equal(r.now.length, 0); assert.match(r.notes[0], /feed/);
});
test('no completed candles', () => {
  assert.equal(MN.build(base({ minutes: [], at: 560 })).state, 'NEED DATA');
});
test('does not see bars at or after the check time', () => {
  const m = mins(555, Array.from({ length: 30 }, (_, i) => 25540 + (i >= 20 ? 100 : 0)));
  const r = MN.build(base({ minutes: m, at: 575, live: false, ltp: undefined }));
  assert.ok(!r.now.join(' ').includes('25,640'));
});
test('a close through a level is a crossing; a wick that fails is a rejection', () => {
  // five-minute candles: close above 25,550 then back below it; and a wick to 25,600 that closes below
  const c = [25540, 25541, 25542, 25543, 25544, 25560, 25561, 25562, 25561, 25560, 25545, 25544, 25543, 25542, 25541];
  const r = MN.build(base({ minutes: mins(555, c, 0.5), at: 570, live: false }));
  const t = r.events.map(e => e.text).join('\n');
  assert.match(t, /closed at or above Previous close 25,550\.00/);
  assert.match(t, /closed below Previous close 25,550\.00/);
  const w = mins(555, [25590, 25592, 25594, 25596, 25598]); w[4].h = 25601;
  const r2 = MN.build(base({ minutes: w.concat(mins(560, [25590, 25589, 25588, 25587, 25586])), at: 565, live: false }));
  assert.match(r2.events.map(e => e.text).join('\n'), /wick reached Previous high 25,600\.00 from below.*closed back below/);
});
test('a missing minute skips that candle and says so', () => {
  const m = mins(555, Array.from({ length: 10 }, (_, i) => 25540 - i)).filter(b => b.m !== 557);
  const r = MN.build(base({ minutes: m, at: 565, live: false }));
  assert.match(r.notes.join(' '), /missing/);
});
test('replay: the last completed minute is used, not a live price', () => {
  const r = MN.build(base({ live: false, ltp: 99999 }));
  assert.ok(!r.now.join(' ').includes('99,999'));
  assert.match(r.now[0], /last completed minute closed at/);
});
test('live: the live price is used when present', () => {
  const r = MN.build(base({ live: true, ltp: 25521.5 }));
  assert.match(r.now[0], /NIFTY 50 is at 25,521\.50/);
});

test('short read: one headline, where price sits, no advice words', () => {
  const r = MN.build(base({ trend: [{ label: 'Hourly', structure: 'Lower highs & lows', ema: 'Below' }] }));
  assert.equal(r.summary.tone, 'down');
  assert.match(r.summary.headline, /^Leaning weak: below the open and below the previous close\.$/);
  assert.match(r.summary.where, /20 pts above PDL 25,500\.00 {2}· {2}10 pts below BC 25,530\.00/);
  assert.ok(r.summary.headline.length < 90);
  assert.doesNotMatch(JSON.stringify(r.summary), /\b(buy|sell|enter|should|recommend|go long|go short)\b/i);
});
test('inside the central pivot band reads undecided', () => {
  const r = MN.build(base({ ltp: 25540, live: true }));
  assert.equal(r.summary.label, 'Undecided');
});

// Synthetic numbers only. The brief must state conditions, never invent a price, never see past `at`, and keep instruments apart.
const test = require('node:test'), assert = require('node:assert/strict');
const PB = require('../frontend/plan-brief.js');
const T = (h, m, s = 0) => Date.UTC(2026, 11, 22, h, m, s) - 19800000;          // 22 Dec 2026, IST wall time -> epoch ms
const lines = [{ id: 'PDH', name: 'Previous high', value: 25761 }, { id: 'R1', value: 25704 }, { id: 'TC', value: 25647 }, { id: 'CPR', value: 25618 }, { id: 'BC', value: 25590 },
  { id: 'PDC', value: 25562 }, { id: 'PDL', value: 25532 }, { id: 'S1', value: 25476 }, { id: 'PWL', value: 25455 }];
const trend = [{ label: 'Weekly', structure: 'Lower highs & lows', ema: 'Below' }, { label: 'Daily', structure: 'Lower highs & lows', ema: 'Below' }, { label: 'Hourly', structure: 'Lower highs & lows', ema: 'Below' }];
const minutes = (n, base = 25570) => Array.from({ length: n }, (_, i) => ({ m: 555 + i, o: base + i, h: base + i + 3, l: base + i - 3, c: base + i + 1 }));
const obsAt = (h, m, s, p, st = true) => ({ t: T(h, m, s), p, st });
const base = o => Object.assign({ code: 'NIFTY50', name: 'NIFTY 50', date: '2026-12-22', todayIst: '2026-12-22', nowMs: T(9, 12, 30), at: 552, obs: [obsAt(9, 12, 0, 25570), obsAt(9, 12, 20, 25571)], minutes: [], evidence: true,
  feedStale: false, prevClose: 25562, lines, extra: [], trend, bars15: [], sessions: [] }, o);

test('locked before 09:10, closed after 15:30, no button', () => {
  assert.equal(PB.build(base({ at: 549 })).visible, false);
  assert.equal(PB.build(base({ at: 549 })).state, 'LOCKED');
  assert.equal(PB.build(base({ at: 931, minutes: minutes(375) })).visible, false);
});
test('weekend and listed holiday: no button; live data overrides; a silent weekday is treated as closed', () => {
  assert.equal(PB.build(base({ date: '2026-12-26', todayIst: '2026-12-26', evidence: false })).visible, false);        // Saturday
  assert.equal(PB.build(base({ date: '2026-12-25', todayIst: '2026-12-25', evidence: false })).state, 'CLOSED');       // listed holiday
  assert.equal(PB.build(base({ date: '2026-12-25', todayIst: '2026-12-25', evidence: true })).visible, true);          // stamped data from today wins
  const quiet = PB.build(base({ at: 566, evidence: false, obs: [] }));
  assert.equal(quiet.visible, false); assert.match(quiet.note, /may be closed/);
});
test('09:10 with nothing reliable: waits, never invents a price', () => {
  for (const obs of [[], [obsAt(9, 12, 20, 25571)], [obsAt(9, 12, 0, 25570), obsAt(9, 12, 20, 25600)], [obsAt(9, 12, 0, 25570, false), obsAt(9, 12, 20, 25571, false)]]) {
    const p = PB.build(base({ obs, at: 550, nowMs: T(9, 12, 30) }));
    assert.equal(p.state, 'WAITING'); assert.equal(p.enabled, false); assert.equal(p.open, undefined); assert.equal(PB.whatsapp(p), '');
  }
});
test('settled proxy: two distinct stamped readings 15 s apart, inside 60 s, within 0.02%', () => {
  assert.equal(PB.settled([obsAt(9, 12, 0, 25570), obsAt(9, 12, 20, 25571)], T(9, 12, 30)).ok, true);
  assert.equal(PB.settled([obsAt(9, 12, 0, 25570), obsAt(9, 12, 10, 25571)], T(9, 12, 30)).ok, false);       // only 10 s apart
  assert.equal(PB.settled([obsAt(9, 10, 0, 25570), obsAt(9, 10, 20, 25571)], T(9, 12, 30)).ok, false);       // older than 60 s
  assert.equal(PB.settled([obsAt(9, 12, 0, 25570), obsAt(9, 12, 20, 25580)], T(9, 12, 30)).ok, false);       // moved more than 0.02%
  assert.equal(PB.settled([obsAt(9, 12, 20, 25570), obsAt(9, 12, 20, 25570)], T(9, 12, 30)).ok, false);       // the same stamp repeated
  assert.equal(PB.settled([obsAt(9, 12, 0, 25570, false), obsAt(9, 12, 20, 25571, false)], T(9, 12, 30)).ok, false);   // server-clock stamps prove nothing
  assert.equal(PB.settled([{ t: T(9, 12, 20), p: 0, st: true }, obsAt(9, 12, 0, 25570)], T(9, 12, 30)).ok, false);
});
test('a settled indication gives a PROVISIONAL plan labelled as such', () => {
  const p = PB.build(base({ at: 552 }));
  assert.equal(p.state, 'PROVISIONAL'); assert.equal(p.open.kind, 'Indicative price'); assert.equal(p.open.price, 25571);
  assert.match(PB.whatsapp(p), /PROVISIONAL/);
});
test('at 09:15 the plan keeps the indication until the 09:15 candle closes, then uses that candle open, not a later tick', () => {
  const during = PB.build(base({ at: 555.5, nowMs: T(9, 15, 30), obs: [obsAt(9, 15, 0, 25570), obsAt(9, 15, 20, 25571)] }));
  assert.equal(during.state, 'PROVISIONAL');
  const after = PB.build(base({ at: 556, minutes: minutes(1, 25574) }));
  assert.equal(after.state, 'CONFIRMED'); assert.equal(after.open.price, 25574); assert.equal(after.open.source, '09:15 one-minute candle');
  const later = PB.build(base({ at: 600, minutes: minutes(45, 25574) }));
  assert.equal(later.open.price, 25574);                                                                     // not the latest tick
});
test('a missing 09:15 candle cannot confirm the open', () => {
  const m = minutes(20).slice(1);
  const p = PB.build(base({ at: 575, minutes: m, obs: [] }));
  assert.notEqual(p.state, 'CONFIRMED');
});
test('first 5m only after 09:20 and first 15m only after 09:30; no look-ahead; unfinished or gapped bars are not used', () => {
  assert.equal(PB.build(base({ at: 559, minutes: minutes(4, 25574) })).stage, 'open');
  const a = PB.build(base({ at: 560, minutes: minutes(5, 25574) }));
  assert.equal(a.stage, 'first5m'); assert.equal(a.checkpoints.length, 1);
  const b = PB.build(base({ at: 570, minutes: minutes(15, 25574) }));
  assert.equal(b.stage, 'first15m'); assert.equal(b.checkpoints.length, 2);
  const gapped = minutes(5, 25574).filter(x => x.m !== 557);
  assert.equal(PB.build(base({ at: 560, minutes: gapped })).checkpoints.length, 0);
  // later candles must not change the 09:20 plan
  const future = minutes(60, 25574).map(x => x.m >= 560 ? { ...x, o: 99999, h: 99999, l: 1, c: 99999 } : x);
  assert.deepEqual(PB.build(base({ at: 560, minutes: future })), PB.build(base({ at: 560, minutes: minutes(5, 25574) })));
});
test('stale feed disables sharing', () => {
  const p = PB.build(base({ at: 600, minutes: minutes(25), feedStale: true }));
  assert.equal(p.state, 'NEED DATA'); assert.equal(p.canShare, false); assert.equal(PB.whatsapp(p), '');
  assert.equal(PB.build(base({ at: 620, minutes: minutes(20) })).state, 'NEED DATA');                         // no minute for a long time
});
test('gap, CPR width and trend come from the inputs; mixed trend is stated', () => {
  const p = PB.build(base({ at: 556, minutes: minutes(1, 25570.55), prevClose: 25562.55 }));
  assert.equal(p.gap.pts.toFixed(2), '8.00'); assert.equal(p.gap.flat, true);
  assert.equal(p.cpr.wide, (Math.abs(25647 - 25590) / 25562.55 * 100) >= 0.2);
  assert.match(p.trendText, /Weekly, Daily and Hourly weak/);
  const mixed = PB.build(base({ at: 556, minutes: minutes(1), trend: [trend[0], { label: 'Daily', structure: 'Higher highs & lows', ema: 'Above' }, trend[2]] }));
  assert.match(mixed.trendText, /^Trend is mixed/);
});
test('scenarios: Short, Long and Wait follow the stated rules; risk stays unknown; no invented numbers', () => {
  const p = PB.build(base({ at: 556, minutes: minutes(1, 25570) }));
  assert.match(p.scenarios.short, /completed 5-minute close below 25,562.*1-minute retest that holds below it.*break of the retest low/);
  assert.match(p.scenarios.long, /completed 5-minute close above .*1-minute retest that holds above it.*break of the retest high/);
  assert.match(p.scenarios.risk, /unknown/);
  assert.match(p.scenarios.wait, /Between/);
  const late = PB.build(base({ at: 640, minutes: minutes(85, 25570) }));
  assert.match(late.scenarios.short, /15-minute close below .*5-minute retest/);
  const all = JSON.stringify(p.scenarios) + PB.whatsapp(p);
  assert.doesNotMatch(all, /confidence|win rate|profit|premium|\d+%\s*(chance|probability)/i);
  assert.equal(p.order.length, 2);
});
test('zones: at most eight main, near references merged with the exact sources kept', () => {
  const p = PB.build(base({ at: 556, minutes: minutes(1, 25570) }));
  assert.ok(p.zones.length <= 8);
  const z = PB.zones([{ id: 'S1', value: 25476.55 }, { id: 'PWL', value: 25455.9 }], 25570, []).find(z => z.members.some(m => m.id === 'S1'));
  assert.equal(z.lo, 25455.9); assert.equal(z.hi, 25476.55); assert.match(z.source, /25,455.90/); assert.match(z.source, /25,476.55/);
  assert.ok(PB.mainZones(PB.zones(lines, 25570, Array.from({ length: 30 }, (_, i) => ({ value: 25000 + i * 40 }))), 25570).main.length <= 8);
});
test('visits: rule, approach by first touching bar open, new visit after two clear bars or a new session', () => {
  const z = [{ lo: 100, hi: 102, members: [], label: 'z' }];
  const day = (d, spec) => spec.map((s, i) => ({ date: d, start: 555 + i * 15, o: s[0], h: s[1], l: s[2], c: s[0] })).concat(Array.from({ length: 25 - spec.length }, (_, i) => ({ date: d, start: 555 + (spec.length + i) * 15, o: 200, h: 201, l: 199, c: 200 })));
  const sessions = ['d1', 'd2', 'd3', 'd4', 'd5'];
  const bars = [
    ...day('d1', [[105, 106, 101, 105], [103, 104, 100, 101], [110, 111, 108, 110], [110, 111, 108, 110], [95, 101, 94, 99]]),   // visit from above (stays touching 2 bars), then two clear bars, then a visit from below
    ...day('d2', [[100.5, 101, 99, 100]]),                                                                                    // inside
    ...day('d3', [[110, 111, 108, 110], [110, 111, 108, 110]]), ...day('d4', [[110, 111, 108, 110]]), ...day('d5', [[110, 111, 108, 110]])];
  const [v] = PB.visits(z, bars, sessions);
  assert.deepEqual([v.above, v.below, v.inside, v.total], [1, 1, 1, 3]);
  // one clear bar between touches is the same visit
  const [w] = PB.visits(z, [...day('d1', [[105, 106, 101, 105], [110, 111, 108, 110], [103, 104, 100, 101]]), ...bars.filter(b => b.date !== 'd1')], sessions);
  assert.equal(w.above, 1);
  assert.equal(PB.visits(z, bars.filter(b => b.date !== 'd3'), sessions)[0].known, false);                       // missing session: unknown
  assert.equal(PB.visits(z, bars, sessions.slice(1))[0].known, false);
});
test('history: ranked from pre-open features only; no match says so; no invented moves', () => {
  const rows = []; let d = new Date('2026-01-05T00:00Z'), px = 24000;
  for (let i = 0; i < 80; i++) { while ([0, 6].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1); const o = px; px += (i % 7 < 4 ? -30 : 20); rows.push([d.toISOString().slice(0, 10), o, Math.max(o, px) + 10, Math.min(o, px) - 10, px, 0]); d.setUTCDate(d.getUTCDate() + 1); }
  const date = '2026-04-30', r = PB.findMatches(rows, date);
  assert.ok(r.now); assert.ok(r.list.every(x => x.date < date));
  const sorted = [...r.list].sort((a, b) => b.score - a.score);
  assert.deepEqual(r.list.map(x => x.date), sorted.map(x => x.date));
  assert.equal(PB.findMatches(rows.slice(0, 5), date).now, null);
  assert.equal(PB.historyFrom(r.now, null, 0, null, 'NIFTY 50').text, 'No close historical match');
  const m = Array.from({ length: 106 }, (_, i) => ({ m: 555 + i, o: 100 + i, h: 100 + i + (i === 30 ? 9 : 1), l: 100 + i - 1, c: 100 + i }));
  const oc = PB.outcome(m, 'NIFTY 50'); assert.ok(oc); assert.match(oc.text, /11:00/);
  assert.equal(PB.outcome(m.filter(x => x.m !== 600), 'NIFTY 50'), null);                                     // a missing minute: not usable
});
test('WhatsApp text comes from the same strings as the panel', () => {
  const hist = { state: 'match', date: '2026-01-27', line: '27 Jan 2026: NIFTY fell 50.00 points.', text: '' };
  const p = PB.build(base({ at: 575, minutes: minutes(20, 25574), history: hist, nowMs: T(9, 35) }));
  const w = PB.whatsapp(p), f = PB.fields(p);
  for (const s of [f.price, f.gap, f.trend, f.history, f.next, ...f.rows.map(r => r.text)]) assert.ok(w.includes(s), s);
  assert.match(w.split('\n')[0], /NIFTY 50 \| 22 Dec 2026 \| 09:35 IST \| CONFIRMED/);
  assert.match(w, /not advice/);
});
test('instruments never share data: each build uses only its own inputs', () => {
  const sensex = PB.build(base({ code: 'SENSEX', name: 'Sensex', prevClose: 84000, lines: lines.map(l => ({ ...l, value: l.value * 3.3 })), minutes: minutes(1, 85000), at: 556 }));
  const nifty = PB.build(base({ at: 556, minutes: minutes(1, 25570) }));
  const again = PB.build(base({ at: 556, minutes: minutes(1, 25570) }));
  assert.deepEqual(nifty, again);
  assert.equal(sensex.open.price, 85000); assert.ok(!PB.whatsapp(sensex).includes('25,5'));
  assert.equal(PB.tradingDay('SENSEX', '2026-12-22').ok, true);
  assert.equal(PB.tradingDay('GOLD', '2026-12-22').ok, false);
});
test('replay is labelled and obeys its as-of time', () => {
  const p = PB.build(base({ date: '2026-12-21', at: 575, minutes: minutes(30, 25574), obs: [], evidence: false }));
  assert.equal(p.state, 'REPLAY'); assert.match(p.status, /Replay/); assert.equal(p.checkpoints.length, 2);
  const early = PB.build(base({ date: '2026-12-21', at: 560, minutes: minutes(30, 25574), obs: [], evidence: false }));
  assert.equal(early.checkpoints.length, 1);
  assert.equal(PB.build(base({ date: '2026-12-21', at: 553, minutes: minutes(30), obs: [] })).enabled, false);
});

test('a future date and a past date with no saved candles show no button', () => {
  assert.equal(PB.build(base({ date: '2026-12-28', todayIst: '2026-12-26', at: 552 })).visible, false);
  assert.equal(PB.build(base({ date: '2026-12-21', at: 600, minutes: [], obs: [], evidence: false })).visible, false);
});

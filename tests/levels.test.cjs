'use strict';

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');
const vm = require('node:vm');
const { calculateLevels, findVisits } = require('../frontend/levels.js');

const day = { high: 25819.6, low: 25543.3, close: 25728.55 };
const week = { high: 26050.2, low: 25455.9, close: 25728.55 };
const round = x => Number(x.toFixed(2));

test('seven daily and weekly references for the December 21 replay', () => {
  const a = calculateLevels(day, week);
  assert.equal(Object.keys(a).length, 7);
  assert.deepEqual([a.PDH, a.PDL, a.PDC], [day.high, day.low, day.close]);
  assert.deepEqual([a.R1, a.S1, a.WP].map(round), [25851, 25574.7, 25744.88]);
  assert.deepEqual([a.CPR.low, a.CPR.pivot, a.CPR.high].map(round), [25681.45, 25697.15, 25712.85]);
});

test('CPR boundaries stay ordered on either side of the midpoint and on a flat day', () => {
  for (const close of [10, 15, 20]) {
    const { CPR } = calculateLevels({low: 10, high: 20, close}, week);
    assert.ok(CPR.low <= CPR.pivot && CPR.high >= CPR.pivot);
    assert.equal(CPR.low + CPR.high, 2 * CPR.pivot);
  }
  assert.deepEqual(calculateLevels({low: 8, high: 8, close: 8}, week).CPR, {low:8, pivot:8, high:8});
});

test('missing, nonfinite and inconsistent prices are rejected', () => {
  for (const bad of [null, {}, {...day, close: NaN}, {...day, high: Infinity},
    {...day, close: 29000}, {...day, close: 0}, {...day, high: 100}]) {
    assert.throws(() => calculateLevels(bad, week), RangeError);
    assert.throws(() => calculateLevels(day, bad), RangeError);
  }
});

test('visit count resets after two away bars or on the next session', () => {
  const bars = [9,9,15,10,14,14,13,11].map((low,i) => ({
    date: i === 7 ? '2026-12-18' : '2026-12-17', ohlc: [low,low+1,low,low]
  }));
  const visits = findVisits(bars,{low:10,high:13});
  assert.deepEqual(visits.map(({approach, ...bar}) => bar), [bars[0],bars[6],bars[7]]);
});

test('each visit records whether price came from above or from below', () => {
  // Opens at 20 (above the 10-13 band), falls into it; later comes up from 5 into it.
  const mk = (date, o, h, l, c) => ({date, ohlc: [o, h, l, c]});
  const bars = [mk('d1',20,21,18,19), mk('d1',19,19,12,12), mk('d1',12,12,5,5), mk('d1',5,6,4,5), mk('d1',5,6,4,5), mk('d1',5,11,5,11)];
  const visits = findVisits(bars,{low:10,high:13});
  assert.deepEqual(visits.map(v => v.approach), ['above','below']);
});

test('CLI returns seven rows or fails with no partial CSV', () => {
  const cmd = join(__dirname,'../tools/levels.cjs');
  const run = args => spawnSync(process.execPath,[cmd,...args],{encoding:'utf8'});
  const r = run([...Object.values(day),...Object.values(week)]);
  assert.equal(r.status,0);
  assert.equal(r.stdout.trim().split('\n').length,8);
  assert.match(r.stdout,/CPR,25697.15,25681.45,25712.85/);
  for (const bad of [[], ['1','0','0','3','2',''], ['0','2','3','4','5','6']]) {
    const failure = run(bad);
    assert.equal(failure.status,1);
    assert.equal(failure.stdout,'');
  }
});

// Run the demo scripts as a browser would, without a live data feed or dependencies.
const frontend = join(__dirname, '../frontend');
const scripts = [...readFileSync(join(frontend,'index.html'),'utf8').matchAll(/<script src="([^"]+)"/g)].map(m=>m[1]);
// Test data is generated here, deterministically, so the tests need no market data files (the real archive stays out of git).
// A few days carry the real official values that the assertions below depend on; everything else is synthetic.
function weekdays(from, to) {
  const out = []; const d = new Date(from + 'T00:00Z');
  for (; d <= new Date(to + 'T00:00Z'); d.setUTCDate(d.getUTCDate() + 1)) if (![0, 6].includes(d.getUTCDay())) out.push(d.toISOString().slice(0, 10));
  return out;
}
function makeInstrument(code, base, specials, lastClose) {
  let seed = base % 997 + 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const dates = weekdays('2026-11-02', '2026-12-21');
  const day = dates.map((dt, i) => {
    if (specials[dt]) return [dt, ...specials[dt]];
    const o = base + 40 * Math.sin(i / 3) * base / 25000;
    return [dt, o, o + base * 0.003, o - base * 0.003, o + base * 0.0004, 1];
  });
  const min = {};
  for (const dt of dates.slice(-25)) {
    const cells = []; let p = base;
    for (let j = 0; j < 375; j++) {
      const c = p + (rnd() - .5) * base * 0.0006;
      cells.push([j, p, Math.max(p, c) + 1, Math.min(p, c) - 1, c]); p = c;
    }
    if (lastClose && lastClose[dt]) { const l = cells[374]; l[4] = lastClose[dt]; l[2] = Math.max(l[2], lastClose[dt]); l[3] = Math.min(l[3], lastClose[dt]); }
    min[dt] = cells;
  }
  return JSON.stringify({ instrument: code, name: code, day, min });
}
const official = (o, h, l, c) => [o, h, l, c, 0];
const niftySpecial = {
  // 7 to 11 Dec: week high 26142.05, low 25549.90, close 25921.80
  '2026-12-07': official(26000, 26142.05, 25950, 26050), '2026-12-08': official(26050, 26100, 25549.90, 25600),
  '2026-12-09': official(25600, 25900, 25580, 25850), '2026-12-10': official(25850, 25950, 25800, 25900),
  '2026-12-11': official(25900, 25980, 25850, 25921.80),
  // 14 to 18 Dec: week high 26050.20, low 25455.90, close 25728.55
  '2026-12-14': official(25900, 26050.20, 25800, 25900), '2026-12-15': official(25900, 25950, 25455.90, 25600),
  '2026-12-16': official(25600, 25900, 25600, 25700), '2026-12-17': official(25700, 25850, 25500, 25650),
  '2026-12-18': official(25709.60, 25819.60, 25543.30, 25728.55), '2026-12-21': official(25600, 25761.15, 25532.85, 25562.55),
};
const sensexSpecial = {
  '2026-12-14': [84000, 84984.44, 83500, 84000, 1], '2026-12-15': [84000, 84500, 82946.72, 83000, 1],
  '2026-12-16': [83000, 83500, 82990, 83200, 1], '2026-12-17': [83200, 83700, 83100, 83300, 1],
  '2026-12-18': [83300, 83900, 83100, 83654.40, 2],            // the close is the typed-in one
  '2026-12-21': [83613.89, 83802.17, 83109.14, 83277.82, 0],   // official
};
const datasets = {
  'data/NIFTY50.json': makeInstrument('NIFTY50', 25700, niftySpecial, { '2026-12-18': 25808.10 }),
  'data/BANKNIFTY.json': makeInstrument('BANKNIFTY', 63000, {}),
  'data/SENSEX.json': makeInstrument('SENSEX', 83500, sensexSpecial),
};
// fetch() is replaced by a reader of the generated data, as the browser would load the files.
const ctx = vm.createContext({fetch: async url => {
  if (url.startsWith('api/') || !datasets[url]) return {ok: false, status: 404}; // no API in the test; the page falls back to the files
  return {ok: true, status: 200, headers: {get: () => 'application/json'}, json: async () => JSON.parse(datasets[url])};
}});
for (const file of scripts) {
  const script = new vm.Script(readFileSync(join(frontend,file),'utf8'), {filename:file});
  if (file !== 'app.js' && file !== 'plan-ui.js' && file !== 'market-now-ui.js' && file !== 'plan-brief-ui.js') script.runInContext(ctx);   // these two need a real page
}
let engine;
before(async () => {
  await vm.runInContext('loadData()', ctx);
  engine = vm.runInContext('({dates, markets, calc, monday})', ctx);
});

test('every preparation view use only prior candles and completed weeks', () => {
  assert.equal(engine.markets.length, 6);
  assert.equal(engine.dates.length, 6);
  assert.equal(engine.dates[0], '2026-12-22');
  for (const when of engine.dates) {
    for (let asset=0; asset<6; asset++) {
      const result = engine.calc(asset,when);
      assert.equal(result.lines.length, 11);   // the 9 pivot levels plus previous week high and low
      assert.equal(Object.keys(result.frames).length, 6);
      assert.ok(result.date < when);
      assert.ok(result.frames['1W'].at(-1).date < engine.monday(when));
      for (const bars of Object.values(result.frames)) {
        assert.ok(bars.length > 0);
        // The prep day's own candles may be drawn, but nothing after it, and the levels only use earlier days.
        assert.ok(bars.every(b => b.date <= when && Number.isFinite(b.ema)));
      }
      assert.ok(result.lines.every(l => Number.isFinite(l.value)));
    }
  }
});

test('the daily close stays separate from the last intraday print', () => {
  const result = engine.calc(0,'2026-12-21');
  assert.equal(result.date,'2026-12-18');
  // Last prior-session candle (18 Dec) still closes at the minute print, not the official close.
  const prior = result.frames['15m'].filter(b => b.date < '2026-12-21').at(-1);
  assert.equal(prior.ohlc[3],25808.10);
  assert.equal(result.C,25728.55);
  assert.equal(round(result.P),25697.15);
  assert.equal(round(result.wp),25744.88);
  assert.ok(Array.isArray(result.lines.find(l=>l.id==='CPR').visits));
});

test('the weekly pivot excludes all sessions of the in-progress week', () => {
  const expected=(26142.05+25549.9+25921.8)/3;
  for (const when of ['2026-12-14','2026-12-16','2026-12-18']) {
    assert.equal(round(engine.calc(0,when).wp),round(expected));
  }
});

test('22 December levels come from the 21 December official closes, and Sensex is marked provisional', () => {
  const nifty = engine.calc(0, '2026-12-22');
  assert.equal(nifty.date, '2026-12-21');
  assert.equal(nifty.C, 25562.55);
  assert.deepEqual(['PDH','R1','S1','PDL'].map(id => round(nifty.lines.find(l => l.id === id).value)), [25761.15, 25704.85, 25476.55, 25532.85]);
  assert.equal(round(nifty.wp), 25744.88);
  assert.deepEqual(['TC','CPR','BC'].map(id => round(nifty.lines.find(l => l.id === id).value)), [25647, 25618.85, 25590.7]);
  assert.equal(nifty.provisional, 0);
  const sensex = engine.calc(2, '2026-12-22');
  assert.equal(sensex.C, 83277.82);
  assert.equal(round(sensex.wp), 83861.85);
  assert.equal(sensex.provisional, 2);
});

test('previous week high and low come from the last completed week', () => {
  const r = engine.calc(0, engine.dates[0]);
  const wk = r.frames['1W'].at(-1).ohlc;
  assert.equal(r.lines.find(l => l.id === 'PWH').value, wk[1]);
  assert.equal(r.lines.find(l => l.id === 'PWL').value, wk[2]);
});

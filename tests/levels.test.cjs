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
  assert.deepEqual(findVisits(bars,{low:10,high:13}), [bars[0],bars[6],bars[7]]);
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
// fetch() is replaced by a reader of the exported data files, exactly as the browser would load them.
const ctx = vm.createContext({fetch: async url => {
  if (url.startsWith('api/')) return {ok: false, status: 404}; // no API in the test; the page then falls back to the files
  const text = readFileSync(join(frontend, url), 'utf8');
  return {ok: true, status: 200, headers: {get: () => 'application/json'}, json: async () => JSON.parse(text)};
}});
for (const file of scripts) {
  const script = new vm.Script(readFileSync(join(frontend,file),'utf8'), {filename:file});
  if (file !== 'app.js') script.runInContext(ctx);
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
      assert.equal(result.lines.length, 9);
      assert.equal(Object.keys(result.frames).length, 6);
      assert.ok(result.date < when);
      assert.ok(result.frames['1W'].at(-1).date < engine.monday(when));
      for (const bars of Object.values(result.frames)) {
        assert.ok(bars.length > 0);
        assert.ok(bars.every(b => b.date < when && Number.isFinite(b.ema)));
      }
      assert.ok(result.lines.every(l => Number.isFinite(l.value)));
    }
  }
});

test('the daily close stays separate from the last intraday print', () => {
  const result = engine.calc(0,'2026-12-21');
  assert.equal(result.date,'2026-12-18');
  assert.equal(result.frames['15m'].at(-1).ohlc[3],25808.10);
  assert.equal(result.C,25728.55);
  assert.equal(round(result.P),25697.15);
  assert.equal(round(result.wp),25744.88);
  assert.equal(result.lines.find(l=>l.id==='CPR').visits.length,6);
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

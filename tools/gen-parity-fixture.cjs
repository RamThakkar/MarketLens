'use strict';
// Writes the daily records and the levels that frontend/levels.js produces for each preparation date.
// The C# tests load this file and must reproduce the same levels, so the two implementations cannot drift apart.
const fs = require('node:fs');
const path = require('node:path');
const { calculateLevels } = require('../frontend/levels.js');

const HIST = new Function(fs.readFileSync(path.join(__dirname, '../frontend/prices.js'), 'utf8') + ';return HIST;')();
const monday = d => { const x = new Date(d + 'T00:00Z'); x.setUTCDate(x.getUTCDate() - (x.getUTCDay() + 6) % 7); return x.toISOString().slice(0, 10); };
const agg = a => [a[0][0], Math.max(...a.map(b => b[1])), Math.min(...a.map(b => b[2])), a[a.length - 1][3]];

const prepDates = ['2026-12-21', '2026-12-18', '2026-12-17', '2026-12-16', '2026-12-15', '2026-12-14'];
const cases = prepDates.map(when => {
  const days = HIST.day.filter(d => d[0] < when);
  const [, , H, L, C] = days[days.length - 1];
  const byWeek = {};
  for (const d of days) (byWeek[monday(d[0])] ??= []).push(d.slice(1));
  const weeks = Object.entries(byWeek).filter(([k]) => k < monday(when)).map(([, v]) => agg(v));
  const [, wh, wl, wc] = weeks[weeks.length - 1];
  const lv = calculateLevels({ high: H, low: L, close: C }, { high: wh, low: wl, close: wc });
  const r = x => Number(x.toFixed(2));
  return { date: when, PDH: r(lv.PDH), PDL: r(lv.PDL), PDC: r(lv.PDC), R1: r(lv.R1), S1: r(lv.S1), WP: r(lv.WP),
    CprLow: r(lv.CPR.low), CprPivot: r(lv.CPR.pivot), CprHigh: r(lv.CPR.high) };
});

const out = { records: HIST.day.map(d => ({ date: d[0], open: d[1], high: d[2], low: d[3], close: d[4] })), cases };
fs.writeFileSync(path.join(__dirname, '../backend/tests/MarketLens.Tests/Fixtures/levels_parity.json'), JSON.stringify(out));
console.log('wrote', out.records.length, 'records and', cases.length, 'cases');

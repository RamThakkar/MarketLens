// Market now. Pure: no DOM, no network, no model. It turns completed candles, the day's levels and the last price into plain
// statements of fact. It never says buy, sell, long or short and never looks past `at` (so a replay cannot see the future).
// Times are minutes since midnight in IST; the session runs 09:15 (555) to 15:30 (930).
(function (root) {
  'use strict';
  const OPEN = 555, CLOSE = 930, TOUCH = 0.0002;     // a wick counts as touching a level when it comes within 0.02%
  const clock = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  const f2 = n => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const pts = n => Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' points';

  /** Completed bars of `tf` minutes up to `at`. A window with a missing minute is skipped and counted as a gap. */
  function bars(minutes, tf, at) {
    const by = new Map();
    for (const b of minutes) if (b.m >= OPEN && b.m < CLOSE && b.m < at) by.set(b.m, b);
    const done = []; let gaps = 0;
    for (let s = OPEN; s < CLOSE; s += tf) {
      const e = Math.min(s + tf, CLOSE); if (e > at) break;
      const rows = []; for (let m = s; m < e; m++) { const r = by.get(m); if (r) rows.push(r); }
      if (rows.length < e - s) { gaps++; continue; }
      done.push({ start: s, end: e, o: rows[0].o, h: Math.max(...rows.map(r => r.h)), l: Math.min(...rows.map(r => r.l)), c: rows[rows.length - 1].c });
    }
    return { done, gaps };
  }

  /** The timeline: what completed 5-minute candles did around each level today, oldest first. */
  function timeline(done, lines, name) {
    const ev = [], lv = lines.filter(l => Number.isFinite(l.value));
    if (done.length) {
      const f = done[0], near = lv.slice().sort((a, b) => Math.abs(a.value - f.o) - Math.abs(b.value - f.o))[0];
      ev.push({ at: f.start, kind: 'open', text: 'Opened at ' + f2(f.o) + (near ? ', ' + pts(f.o - near.value) + (f.o >= near.value ? ' above ' : ' below ') + near.name + ' ' + f2(near.value) : '') + '.' });
    }
    for (let i = 0; i < done.length; i++) {
      const b = done[i], prev = done[i - 1];
      for (const l of lv) {
        const tol = l.value * TOUCH;
        if (prev && ((prev.c >= l.value) !== (b.c >= l.value))) {
          ev.push({ at: b.end, kind: 'cross', level: l.id, short: '5m closed ' + (b.c >= l.value ? 'above ' : 'below ') + l.id + ' ' + f2(l.value), text: 'A 5-minute candle closed ' + (b.c >= l.value ? 'at or above ' : 'below ') + l.name + ' ' + f2(l.value) + ' (close ' + f2(b.c) + ', ' + clock(b.start) + '–' + clock(b.end) + ').' });
        } else if (b.o < l.value && b.c < l.value && b.h >= l.value - tol) {
          ev.push({ at: b.end, kind: 'reject', level: l.id, short: 'Rejected at ' + l.id + ' ' + f2(l.value) + ' from below', text: 'A wick ' + (b.h >= l.value ? 'reached ' : 'came within ' + pts(l.value - b.h) + ' of ') + l.name + ' ' + f2(l.value) + ' from below (high ' + f2(b.h) + ') and the candle closed back below at ' + f2(b.c) + ' (' + clock(b.start) + '–' + clock(b.end) + ').' });
        } else if (b.o > l.value && b.c > l.value && b.l <= l.value + tol) {
          ev.push({ at: b.end, kind: 'hold', level: l.id, short: 'Held ' + l.id + ' ' + f2(l.value) + ' from above', text: 'A wick ' + (b.l <= l.value ? 'reached ' : 'came within ' + pts(b.l - l.value) + ' of ') + l.name + ' ' + f2(l.value) + ' from above (low ' + f2(b.l) + ') and the candle closed back above at ' + f2(b.c) + ' (' + clock(b.start) + '–' + clock(b.end) + ').' });
        }
      }
    }
    return ev;
  }

  /**
   * input: { name, minutes:[{m,o,h,l,c}], at, lines:[{id,name,value,low,high}], ltp, prevClose, trend:[{label,structure,ema}], live:boolean, stale:boolean }
   * returns { state, asOf, now:[string], events:[{at,text}], notes:[string] }
   */
  function build(input) {
    const { minutes = [], at, lines = [], ltp, prevClose, trend = [], stale = false, name = 'The index' } = input;
    const live = !!input.live;
    const one = bars(minutes, 1, at).done, five = bars(minutes, 5, at), fifteen = bars(minutes, 15, at).done;
    const out = { state: 'OK', asOf: at, now: [], events: [], notes: [] };
    if (stale) { out.state = 'NEED DATA'; out.notes.push('The live feed has not delivered a new minute for a while, so nothing is stated as current. Check the feed before relying on this.'); return out; }
    if (!one.length) { out.state = 'NEED DATA'; out.notes.push(at <= OPEN ? 'The session has not opened yet.' : 'No completed candles are available for this time.'); return out; }
    if (five.gaps) out.notes.push(five.gaps + ' five-minute window' + (five.gaps > 1 ? 's' : '') + ' skipped because a minute is missing; those candles are not described.');
    const last = one[one.length - 1], price = (live && Number.isFinite(ltp) && ltp > 0) ? ltp : last.c;
    const open = one[0].o, hi = Math.max(...one.map(b => b.h)), lo = Math.min(...one.map(b => b.l));
    // 1. where price is
    let l1 = name + ' ' + (live && price === ltp ? 'is at ' : 'last completed minute closed at ') + f2(price) + '.';
    if (Number.isFinite(prevClose)) l1 += ' ' + pts(price - prevClose) + (price >= prevClose ? ' above' : ' below') + ' the previous close.';
    out.now.push(l1);
    out.now.push('Today so far: open ' + f2(open) + ', high ' + f2(hi) + ', low ' + f2(lo) + '. Price is ' + pts(price - open) + (price >= open ? ' above' : ' below') + ' the open and ' + Math.round((price - lo) / Math.max(hi - lo, 0.0001) * 100) + '% of the way up today’s range.');
    // 2. nearest levels; the central pivot band is described as a band
    const lv = lines.filter(l => Number.isFinite(l.value) && l.id !== 'CPR');
    const cpr = lines.find(l => l.id === 'CPR'), bcL = lines.find(l => l.id === 'BC'), tcL = lines.find(l => l.id === 'TC');
    if (bcL && tcL && price >= Math.min(bcL.value, tcL.value) && price <= Math.max(bcL.value, tcL.value)) out.now.push('Price is inside the central pivot band (' + f2(Math.min(bcL.value, tcL.value)) + ' to ' + f2(Math.max(bcL.value, tcL.value)) + ').');
    const above = lv.filter(l => l.value > price).sort((a, b) => a.value - b.value)[0], below = lv.filter(l => l.value <= price).sort((a, b) => b.value - a.value)[0];
    out.now.push('Nearest level above: ' + (above ? above.name + ' ' + f2(above.value) + ', ' + pts(above.value - price) + ' away.' : 'none on the chart.') + ' Nearest level below: ' + (below ? below.name + ' ' + f2(below.value) + ', ' + pts(price - below.value) + ' away.' : 'none on the chart.'));
    // 3. last completed candles against those levels
    const f = five.done[five.done.length - 1];
    if (f) {
      const sides = [above, below].filter(Boolean).map(l => l.name + ' ' + f2(l.value) + ' (' + (f.c >= l.value ? 'above' : 'below') + ')');
      out.now.push('Last completed 5-minute candle (' + clock(f.start) + '–' + clock(f.end) + ') closed at ' + f2(f.c) + (f.c >= f.o ? ', ' + pts(f.c - f.o) + ' above' : ', ' + pts(f.c - f.o) + ' below') + ' its open' + (sides.length ? '; against the nearest levels: ' + sides.join(', ') + '.' : '.'));
    }
    const g = fifteen[fifteen.length - 1];
    if (g) out.now.push('Last completed 15-minute candle (' + clock(g.start) + '–' + clock(g.end) + ') closed at ' + f2(g.c) + '.');
    for (const t of trend) if (t && t.structure) out.now.push(t.label + ': ' + t.structure.toLowerCase() + ', ' + (t.ema ? t.ema.toLowerCase() + ' the 20 EMA.' : 'no EMA reading.'));
    out.events = timeline(five.done, lv, name).sort((a, b) => b.at - a.at);
    // The short read: one inference, where price sits, and the latest thing that happened. Everything above is the detail behind it.
    const aboveClose = Number.isFinite(prevClose) ? price >= prevClose : null, aboveOpen = price >= open;
    const hourly = trend.find(t => t.label === 'Hourly'), inBand = bcL && tcL && price >= Math.min(bcL.value, tcL.value) && price <= Math.max(bcL.value, tcL.value);
    const score = (aboveOpen ? 1 : -1) + (aboveClose === null ? 0 : aboveClose ? 1 : -1) + (hourly && hourly.ema ? (/^above/i.test(hourly.ema) ? 1 : -1) : 0);
    const label = inBand ? 'Undecided' : score >= 2 ? 'Leaning strong' : score <= -2 ? 'Leaning weak' : 'Mixed';
    const reasons = [aboveOpen ? 'above the open' : 'below the open']; if (aboveClose !== null) reasons.push(aboveClose ? 'above the previous close' : 'below the previous close');
    const num = n => Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
    out.summary = {
      label, tone: inBand ? 'mid' : score >= 2 ? 'up' : score <= -2 ? 'down' : 'mid',
      headline: label + ': ' + (inBand ? 'inside the central pivot band, ' : '') + reasons.join(' and ') + '.',
      price, where: (below ? num(price - below.value) + ' pts above ' + below.id + ' ' + f2(below.value) : 'no level below') + '  ·  ' + (above ? num(above.value - price) + ' pts below ' + above.id + ' ' + f2(above.value) : 'no level above'),
      last: out.events[0] ? clock(out.events[0].at) + '  ' + (out.events[0].short || out.events[0].text) : null,
      trend: trend.map(t => ({ label: t.label, structure: t.structure, ema: t.ema }))
    };
    return out;
  }

  const api = { build, bars, timeline, clock, OPEN, CLOSE };
  if (typeof module !== 'undefined') module.exports = api; else root.MarketNow = api;
})(typeof self !== 'undefined' ? self : this);

// Plan checker. Pure: no DOM, no network, no model. Everything it knows arrives in its arguments.
// It describes whether the conditions the trader SAVED are present. It never recommends a trade and never looks at a future bar.
//
// Times are minutes since midnight in IST. The NSE session is 09:15 (555) to 15:30 (930); a bar is "completed" only when its
// whole window has passed, so a wick inside a bar that is still forming can never satisfy a close rule.
(function (root) {
  'use strict';
  const OPEN = 555, CLOSE = 930;
  const num = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v))) ? null : Number(v);
  const clock = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  const f2 = n => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const TIMEFRAMES = [1, 5, 15, 60];
  const KINDS = ['manual', 'closeAbove', 'closeBelow'];

  /** Completed timeframe bars that start at or after fromMin and end at or before `at`. A window with a missing minute is a gap. */
  function completedBars(minutes, tf, fromMin, at) {
    const byMinute = new Map();
    for (const b of minutes) if (b.m >= OPEN && b.m < CLOSE && b.m < at) byMinute.set(b.m, b);
    const done = [], gaps = [];
    for (let start = OPEN; start < CLOSE; start += tf) {
      const end = Math.min(start + tf, CLOSE);
      if (end > at) break;                 // still forming (or in the future): not usable
      if (start < fromMin) continue;       // began before the plan was written
      const rows = [];
      for (let m = start; m < end; m++) { const r = byMinute.get(m); if (r) rows.push(r); }
      if (rows.length < end - start) { gaps.push(start); continue; }
      done.push({ start, end, o: rows[0].o, h: Math.max(...rows.map(r => r.h)), l: Math.min(...rows.map(r => r.l)), c: rows[rows.length - 1].c });
    }
    return { done, gaps };
  }

  /** Has the stop been touched in the completed minutes since fromMin? An intrabar touch counts even if the close recovered. */
  function stopTouched(plan, minutes, fromMin, at) {
    const stop = num(plan.stop);
    if (stop === null || (plan.side !== 'Long' && plan.side !== 'Short')) return null;
    for (const b of minutes.slice().sort((x, y) => x.m - y.m)) {
      if (b.m < fromMin || (at !== undefined && b.m >= at)) continue;
      if (plan.side === 'Long' ? b.l <= stop : b.h >= stop) return { touched: true, atMin: b.m, price: plan.side === 'Long' ? b.l : b.h, stop };
    }
    return { touched: false, stop };
  }

  /** Planned risk and room. Never edits a price: a bad input is reported, not repaired. */
  function riskCheck(p) {
    const side = p.side;
    const out = { applies: side === 'Long' || side === 'Short', errors: [], flags: [], missing: [], valid: false };
    if (!out.applies) return out;
    const entry = num(p.plannedEntry), stop = num(p.stop), target = num(p.target), obstacle = num(p.nearestObstacle), qty = num(p.quantity);
    if (entry === null) out.missing.push('planned entry');
    if (stop === null) out.missing.push('stop');
    if (target === null) out.missing.push('target');
    const dir = side === 'Long' ? 1 : -1;
    for (const [name, v] of [['entry', entry], ['stop', stop], ['target', target], ['obstacle', obstacle]]) if (v !== null && v <= 0) out.errors.push('The ' + name + ' must be a positive price.');
    if (qty !== null && qty < 0) out.errors.push('The quantity cannot be negative.');
    if (entry !== null && stop !== null) {
      if (entry === stop) out.errors.push('Entry and stop are the same price, so risk is zero and R cannot be calculated.');
      else if (dir * (entry - stop) <= 0) out.errors.push(side === 'Long' ? 'For a long the stop must be below the entry.' : 'For a short the stop must be above the entry.');
    }
    if (entry !== null && target !== null && dir * (target - entry) <= 0) out.errors.push(side === 'Long' ? 'For a long the target must be above the entry.' : 'For a short the target must be below the entry.');
    if (out.errors.length) return out;
    if (entry !== null && stop !== null) {
      const risk = Math.abs(entry - stop);
      out.risk = risk;
      if (qty !== null) out.riskAmount = risk * qty;
      if (target !== null) out.rewardR = Math.abs(target - entry) / risk;
      if (obstacle !== null && dir * (obstacle - entry) > 0) {
        out.obstacleR = Math.abs(obstacle - entry) / risk;
        if (target !== null && dir * (obstacle - target) < 0) out.flags.push('An obstacle at ' + f2(obstacle) + ' sits before your target (' + out.obstacleR.toFixed(2) + 'R of room to it).');
      }
      out.valid = out.missing.length === 0;
    }
    return out;
  }

  /** May a planned paper entry be recorded? Needs a real side, valid explicit prices and the trader's acknowledgement of the risk. */
  function canEnter(plan, acknowledged) {
    const reasons = [];
    if (plan.side !== 'Long' && plan.side !== 'Short') reasons.push('Observe is for notes. Choose Long or Short to plan an entry.');
    const r = riskCheck(plan);
    reasons.push(...r.errors);
    if (r.applies && !r.errors.length) for (const m of r.missing) reasons.push('Add your ' + m + '.');
    if (r.applies && !r.errors.length && !r.missing.length && !acknowledged) reasons.push('Acknowledge your planned risk of ' + f2(r.risk) + ' points.');
    return { ok: reasons.length === 0, reasons, risk: r };
  }

  function nextBoundary(tf, at) { for (let e = OPEN + tf; e <= CLOSE; e += tf) if (e > at) return e; return null; }

  /**
   * input: { plan, bars: [{d,m,o,h,l,c}] one-minute bars, at: minutes (only minutes before it are used), feed: {stale, connected} }
   * output: state, headline, evidence[], conflict, next, missing[], risk, stop, rules
   */
  function evaluate(input) {
    const p = input.plan || {}, at = input.at, feed = input.feed || {};
    const fromMin = num(p.asOfMin) ?? 0;
    const known = (input.bars || []).filter(b => b.m < at);               // a bar that is still forming is not known
    const out = { state: 'WATCH', headline: '', evidence: [], conflict: null, next: null, missing: [], risk: riskCheck(p), rules: {}, stop: null };
    out.stop = stopTouched(p, known, Math.max(fromMin, num(p.fillMin) ?? fromMin), at);   // last known stop event survives bad data
    const needs = [];
    if (feed.connected === false) needs.push('The live feed is disconnected, so the latest candles are unknown.');
    else if (feed.stale) needs.push('The live feed is stale, so the latest candles are unknown.');

    for (const name of ['trigger', 'cancel']) {
      const r = p[name];
      if (!r || !r.kind || r.kind === 'manual') { out.rules[name] = { kind: 'manual' }; continue; }
      const level = num(r.level), tf = num(r.timeframeMinutes);
      if (!KINDS.includes(r.kind) || level === null || !TIMEFRAMES.includes(tf)) { out.missing.push('the ' + name + ' level or timeframe'); out.rules[name] = { kind: 'incomplete' }; continue; }
      const { done, gaps } = completedBars(known, tf, fromMin, at);
      const hit = done.find(b => r.kind === 'closeAbove' ? b.c > level : b.c < level) || null;
      out.rules[name] = { kind: r.kind, level, tf, hit, gaps, last: done[done.length - 1] || null };
      if (gaps.length && !hit) needs.push(tf + '-minute bar' + (gaps.length > 1 ? 's' : '') + ' missing from ' + gaps.slice(0, 3).map(clock).join(', ') + '.');
    }
    const t = out.rules.trigger || { kind: 'manual' }, c = out.rules.cancel || { kind: 'manual' };
    const side = w => w === 'closeAbove' ? 'above' : 'below';
    const barText = b => b.tf + '-minute bar ' + clock(b.start) + '–' + clock(b.end);

    if (c.hit) {
      out.state = 'INVALIDATED';
      out.headline = 'Your cancellation condition happened: the ' + c.tf + '-minute bar ' + clock(c.hit.start) + '–' + clock(c.hit.end) + ' closed ' + f2(c.hit.c) + ', ' + side(c.kind) + ' ' + f2(c.level) + '.';
      out.next = 'Your idea is cancelled. Write a new plan if you see a different setup.';
    } else if (needs.length) {
      out.state = 'NEED DATA'; out.headline = needs[0]; out.missing.push(...needs);
      out.next = 'Wait for complete data, or tick your conditions yourself on the chart.';
    } else if (t.hit) {
      out.state = 'SETUP MATCHED';
      out.headline = 'Your saved trigger is present: the ' + t.tf + '-minute bar ' + clock(t.hit.start) + '–' + clock(t.hit.end) + ' closed ' + f2(t.hit.c) + ', ' + side(t.kind) + ' ' + f2(t.level) + '. This only means your recorded conditions are present.';
      out.next = 'Check your stop, the nearest obstacle and the room before deciding. The decision is yours.';
    } else if (t.level !== undefined) {
      out.state = 'WAIT';
      out.headline = 'Waiting for a completed ' + t.tf + '-minute close ' + side(t.kind) + ' ' + f2(t.level) + '.';
      const e = nextBoundary(t.tf, at);
      out.next = 'Does a completed ' + t.tf + '-minute candle close ' + side(t.kind) + ' ' + f2(t.level) + '?' + (e ? ' The next one completes at ' + clock(e) + '.' : ' No more bars today.');
    } else {
      out.state = 'WATCH';
      out.headline = p.side === 'Observe' ? 'Observe only. This plan is notes, not an entry.' : 'Manual checklist. Tick each condition yourself.';
      out.next = 'Which completed candle would settle your question?';
    }
    if (t.last) {
      const d = t.last.c - t.level, w = d === 0 ? 'on' : (d > 0 ? 'above' : 'below');
      out.evidence.push('Last completed ' + t.tf + '-minute close (' + clock(t.last.start) + '–' + clock(t.last.end) + '): ' + f2(t.last.c) + (d === 0 ? ', exactly at' : ', ' + f2(Math.abs(d)) + ' points ' + w) + ' your trigger.');
    } else if (t.level !== undefined && !t.hit) out.evidence.push('No ' + t.tf + '-minute candle has completed since your note.');
    // One conflicting fact: how far price has already gone against the idea (includes the forming minute, and says so).
    if (p.side === 'Long' || p.side === 'Short') {
      const since = known.filter(b => b.m >= fromMin);
      if (since.length) {
        const worst = p.side === 'Short' ? Math.max(...since.map(b => b.h)) : Math.min(...since.map(b => b.l));
        const against = p.side === 'Short' ? 'as high as' : 'as low as';
        const lv = c.level !== undefined ? c.level : num(p.stop);
        out.conflict = 'Price has traded ' + against + ' ' + f2(worst) + ' since your note' + (lv !== null && lv !== undefined ? ', ' + f2(Math.abs(worst - lv)) + ' points ' + (p.side === 'Short' ? (worst > lv ? 'above' : 'below') : (worst < lv ? 'below' : 'above')) + ' your ' + (c.level !== undefined ? 'cancel level' : 'stop') + ' ' + f2(lv) : '') + '. A wick is not a close.';
      }
    }
    if (out.stop && out.stop.touched) out.evidence.push('Your stop ' + f2(out.stop.stop) + ' was touched at ' + clock(out.stop.atMin) + ' (' + f2(out.stop.price) + '), even if later candles closed back.');
    return out;
  }

  const api = { OPEN, CLOSE, TIMEFRAMES, KINDS, clock, f2, num, completedBars, stopTouched, riskCheck, canEnter, evaluate, nextBoundary };
  if (typeof module !== 'undefined') module.exports = api; else root.PlanEval = api;
})(typeof window !== 'undefined' ? window : globalThis);

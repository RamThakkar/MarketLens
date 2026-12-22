// Today's Market Plan. Pure: no DOM, no network, no model. Everything is computed from the arguments, so the same inputs always give the
// same plan and the same WhatsApp text. It states conditions and facts; it never recommends a trade, invents a price, or looks past `at`.
// Times are minutes since midnight in IST (session 09:15 = 555 to 15:30 = 930). Prices are never taken from NIFTY for another instrument:
// every call receives one instrument's own observations, candles, levels and history.
(function (root) {
  'use strict';
  const OPEN = 555, CLOSE = 930, T0910 = 550, T1030 = 630;
  // Display assumptions and the settled-price proxy. Configurable; none of them is a market fact.
  const PARAMS = { settleSeparationSec: 15, settleWindowSec: 60, settleMaxMovePct: 0.02, flatGapPct: 0.10, wideCprPct: 0.20, mergePct: 0.09,
    maxMainZones: 8, matchWidthTolerancePp: 0.05, staleMinutes: 4, noDataAfter: 565 };
  // Exchange trading holidays (weekdays on which NSE and BSE are closed). Used only to hide the button early: live exchange-stamped
  // data from today overrides it, and a weekday with no such data by 09:25 is treated as closed anyway. VERIFY AGAINST THE EXCHANGE CIRCULAR EACH YEAR.
  const HOLIDAYS = { NSE: ['2026-01-26', '2026-03-03', '2026-03-26', '2026-03-31', '2026-04-03', '2026-04-14', '2026-05-01', '2026-05-28', '2026-06-26', '2026-09-14', '2026-10-02', '2026-10-20', '2026-11-10', '2026-11-24', '2026-12-25'] };
  HOLIDAYS.BSE = HOLIDAYS.NSE;
  const EXCHANGE = { NIFTY50: 'NSE', BANKNIFTY: 'NSE', SENSEX: 'BSE' };

  const clock = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(Math.floor(m) % 60).padStart(2, '0');
  const f2 = n => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const px = n => Number.isInteger(Math.round(n * 100) / 100) ? Math.round(n).toLocaleString('en-US') : f2(n);
  const pts = n => f2(Math.abs(n));
  const sgn = n => (n < 0 ? '−' : '+') + f2(Math.abs(n));
  const dow = d => new Date(d + 'T00:00Z').getUTCDay();
  const dateLong = d => new Date(d + 'T00:00Z').toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });

  /** Is `date` a normal trading day for this instrument's exchange? (weekday and not a listed holiday) */
  function tradingDay(code, date) {
    const ex = EXCHANGE[code]; if (!ex) return { ok: false, why: 'Unknown instrument.' };
    if ([0, 6].includes(dow(date))) return { ok: false, why: 'Weekend.' };
    if ((HOLIDAYS[ex] || []).includes(date)) return { ok: false, why: 'Exchange holiday.' };
    return { ok: true };
  }

  /** The settled-price check. Returns {ok, price, t, why}. Never uses prev close, server time or an unstamped tick. */
  function settled(obs, nowMs, explicit) {
    const p = PARAMS;
    if (explicit && explicit.st && explicit.p > 0 && nowMs - explicit.t <= p.settleWindowSec * 1000 && explicit.t - nowMs < 5000) return { ok: true, price: explicit.p, t: explicit.t, source: 'matched' };
    const fresh = (obs || []).filter(o => o && o.st && o.p > 0 && Number.isFinite(o.t) && nowMs - o.t <= p.settleWindowSec * 1000 && o.t - nowMs < 5000).sort((a, b) => a.t - b.t);
    if (!fresh.length) return { ok: false, why: (obs || []).some(o => o && o.st) ? 'stale' : 'none' };
    const last = fresh[fresh.length - 1];
    const prior = fresh.filter(o => last.t - o.t >= p.settleSeparationSec * 1000).pop();
    if (!prior) return { ok: false, why: 'one-observation', price: last.p, t: last.t };
    if (Math.abs(last.p - prior.p) / prior.p * 100 > p.settleMaxMovePct) return { ok: false, why: 'moving', price: last.p, t: last.t };
    return { ok: true, price: last.p, t: last.t, source: 'proxy' };
  }

  /** Completed bars of `tf` minutes before `at` from one-minute bars; a window with a missing minute is not a bar. */
  function bars(minutes, tf, at) {
    const by = new Map(); for (const b of minutes || []) if (b.m >= OPEN && b.m < CLOSE && b.m < at) by.set(b.m, b);
    const out = [];
    for (let s = OPEN; s < CLOSE; s += tf) {
      const e = Math.min(s + tf, CLOSE); if (e > at) break;
      const rows = []; for (let m = s; m < e; m++) { const r = by.get(m); if (r) rows.push(r); }
      if (rows.length < e - s) continue;
      out.push({ start: s, end: e, o: rows[0].o, h: Math.max(...rows.map(r => r.h)), l: Math.min(...rows.map(r => r.l)), c: rows[rows.length - 1].c });
    }
    return out;
  }

  /* ---------- zones ---------- */
  const SHORT = { PDH: 'Prior high', PDL: 'Prior low', PDC: 'Prior close', R1: 'R1', S1: 'S1', WP: 'Weekly pivot', TC: 'Upper CPR', BC: 'Lower CPR', CPR: 'Pivot', PWH: 'Weekly high', PWL: 'Weekly low' };
  function zones(lines, ref, extra) {
    const src = [];
    for (const l of lines || []) if (Number.isFinite(l.value) && l.id !== undefined) src.push({ id: l.id, name: SHORT[l.id] || l.name || l.id, value: l.value });
    for (const l of extra || []) if (Number.isFinite(l.value)) src.push({ id: 'SR', name: 'Swing', value: l.value });
    for (let v = Math.ceil(ref * 0.988 / 100) * 100; v <= ref * 1.012; v += 100) src.push({ id: 'ROUND', name: 'Round', value: v });
    src.sort((a, b) => a.value - b.value);
    const out = [];
    for (const s of src) {
      const z = out[out.length - 1];
      if (z && (s.value - z.hi) / z.hi * 100 <= PARAMS.mergePct) { z.hi = s.value; z.members.push(s); } else out.push({ lo: s.value, hi: s.value, members: [s] });
    }
    for (const z of out) { const n = [...new Set(z.members.map(m => m.name))]; z.label = n.filter(x => x !== 'Round').concat(n.includes('Round') && n.length > 1 ? [] : n.filter(x => x === 'Round')).join(' · ') || 'Round'; z.source = z.members.map(m => m.name + ' ' + f2(m.value)).join(', '); }
    return out;
  }
  const zoneText = z => z.lo === z.hi ? px(z.lo) : px(z.lo) + '–' + px(z.hi);
  function mainZones(all, ref) {
    const dist = z => ref < z.lo ? z.lo - ref : ref > z.hi ? ref - z.hi : 0;
    const below = all.filter(z => z.hi < ref).sort((a, b) => dist(a) - dist(b)), above = all.filter(z => z.lo > ref).sort((a, b) => dist(a) - dist(b)), inside = all.filter(z => z.lo <= ref && z.hi >= ref);
    const main = inside.concat(below.slice(0, 4), above.slice(0, 4)).slice(0, PARAMS.maxMainZones);
    const rest = all.filter(z => !main.includes(z) && dist(z) / ref <= 0.015);
    return { main: main.sort((a, b) => b.lo - a.lo), rest: rest.sort((a, b) => b.lo - a.lo) };
  }

  /* ---------- visits ---------- */
  /** Distinct visits of each zone over the given sessions with 15-minute bars. Rule: a bar touches a zone when its range overlaps it; a new
   *  visit starts after two bars in a row that do not touch, or in a new session. Approach = the first touching bar's open (above, below, inside).
   *  A visit says price came to the zone, not that it held. Unknown if any of the five sessions lacks a full set of bars. */
  function visits(zs, bars15, sessions) {
    const need = Math.ceil((CLOSE - OPEN) / 15), per = {};
    for (const b of bars15 || []) (per[b.date] = per[b.date] || []).push(b);
    const complete = sessions && sessions.length === 5 && sessions.every(d => (per[d] || []).length >= need);
    return zs.map(z => {
      if (!complete) return { zone: z, known: false };
      let above = 0, below = 0, inside = 0;
      for (const d of sessions) {
        const list = per[d].slice().sort((a, b) => a.start - b.start); let gap = 2, inVisit = false;
        for (const b of list) {
          const touch = b.l <= z.hi && b.h >= z.lo;
          if (touch) { if (!inVisit || gap >= 2) { if (b.o > z.hi) above++; else if (b.o < z.lo) below++; else inside++; } inVisit = true; gap = 0; }
          else { gap++; if (gap >= 2) inVisit = false; }
        }
      }
      return { zone: z, known: true, above, below, inside, total: above + below + inside };
    });
  }

  /* ---------- history ---------- */
  const structOf = (p, q) => { const hi = q.h > p.h, lo = q.l < p.l; return hi && q.l > p.l ? 'up' : lo && q.h < p.h ? 'down' : hi && lo ? 'outside' : 'mixed'; };
  const monday = d => { const x = new Date(d + 'T00:00Z'); x.setUTCDate(x.getUTCDate() - (x.getUTCDay() + 6) % 7); return x.toISOString().slice(0, 10); };
  /** Features known before the session of `date`, from daily rows [date,o,h,l,c,flag]. */
  function features(rows, date) {
    const days = rows.filter(r => r[0] < date).map(r => ({ d: r[0], o: r[1], h: r[2], l: r[3], c: r[4] })); if (days.length < 8) return null;
    const P = days[days.length - 1], O = days[days.length - 2], mon = monday(date), weeks = {};
    for (const b of days) if (monday(b.d) < mon) (weeks[monday(b.d)] = weeks[monday(b.d)] || []).push(b);
    const w = Object.keys(weeks).sort().map(k => ({ h: Math.max(...weeks[k].map(b => b.h)), l: Math.min(...weeks[k].map(b => b.l)) })); if (w.length < 2) return null;
    const pv = (P.h + P.l + P.c) / 3, bc = (P.h + P.l) / 2, tc = 2 * pv - bc;
    return { weekly: structOf(w[w.length - 2], w[w.length - 1]), daily: structOf({ h: O.h, l: O.l }, { h: P.h, l: P.l }), width: Math.abs(tc - bc) / P.c * 100, closePos: P.c < O.l ? 'below the older low' : P.c > O.h ? 'above the older high' : 'inside the older range' };
  }
  /** Ranked look-alike sessions from the archive. Ranking uses only features known before the open; outcomes are never looked at here. */
  function findMatches(rows, date) {
    const now = features(rows, date); if (!now) return { now: null, list: [] };
    const list = [];
    for (const r of rows) {
      if (r[5]) continue; if (r[0] >= date) break;
      const f = features(rows, r[0]); if (!f) continue;
      if (f.weekly !== now.weekly || f.daily !== now.daily || Math.abs(f.width - now.width) > PARAMS.matchWidthTolerancePp) continue;
      list.push({ date: r[0], f, score: (f.closePos === now.closePos ? 1 : 0) + (1 - Math.abs(f.width - now.width) / PARAMS.matchWidthTolerancePp) });
    }
    list.sort((a, b) => b.score - a.score || (a.date < b.date ? 1 : -1));
    return { now, list };
  }
  /** What the verified one-minute candles did from 09:15 to 11:00, in order. Point moves between candles, not trade returns. */
  function outcome(minutes, name) {
    const by = new Map(minutes.map(b => [b.m, b])); const win = []; for (let m = OPEN; m <= 660; m++) { const b = by.get(m); if (!b) return null; win.push(b); }
    let hi = win[0], lo = win[0]; for (const b of win) { if (b.h > hi.h) hi = b; if (b.l < lo.l) lo = b; }
    const last = win[win.length - 1], t = b => clock(b.m);
    return lo.m < hi.m
      ? { first: 'down', text: name + ' fell ' + pts(win[0].o - lo.l) + ' points to ' + f2(lo.l) + ' (' + t(lo) + '), rose ' + pts(hi.h - lo.l) + ' to ' + f2(hi.h) + ' (' + t(hi) + '), and stood at ' + f2(last.c) + ' at 11:00.', hi: hi.h, lo: lo.l, at11: last.c }
      : { first: 'up', text: name + ' rose ' + pts(hi.h - win[0].o) + ' points to ' + f2(hi.h) + ' (' + t(hi) + '), fell ' + pts(hi.h - lo.l) + ' to ' + f2(lo.l) + ' (' + t(lo) + '), and stood at ' + f2(last.c) + ' at 11:00.', hi: hi.h, lo: lo.l, at11: last.c };
  }
  const WORD = { up: 'strong', down: 'weak', mixed: 'mixed', outside: 'mixed' };
  function historyFrom(now, match, count, oc, name, replay) {
    if (!match || !oc) return { state: 'none', text: 'No close historical match' };
    const f = match.f, diff = f.closePos !== now.closePos ? 'The prior close was ' + f.closePos + ' then and ' + now.closePos + ' now.' : Math.abs(f.width - now.width) >= 0.02 ? 'CPR width was ' + f.width.toFixed(2) + '% then and ' + now.width.toFixed(2) + '% now.' : 'Opening gap and expiry context are not compared.';
    return { state: 'match', date: match.date, count, similarity: (now.weekly === now.daily || WORD[now.weekly] === WORD[now.daily] ? 'Weekly and daily structure both ' + WORD[now.weekly] : 'Weekly ' + WORD[now.weekly] + ' and daily ' + WORD[now.daily]) + ', CPR width ' + f.width.toFixed(2) + '% (' + now.width.toFixed(2) + '% now).',
      difference: diff, outcome: oc.text, method: 'Same instrument; same weekly and daily structure; CPR width within ' + PARAMS.matchWidthTolerancePp + ' points; ranked by prior-close position and width closeness before any outcome was read; ties go to the most recent. Expiry context is not available, so it is not matched. Only information known before the open is compared.',
      line: dateLong(match.date) + ': ' + oc.text };
  }

  /* ---------- the plan ---------- */
  /**
   * input: { code, name, date, todayIst, nowMs, at, obs, explicit, minutes, evidence, feedStale, prevClose, lines, extra, trend, bars15, sessions, history }
   */
  function build(I) {
    const replay = I.date < I.todayIst, at = I.at, name = I.name, P = { code: I.code, name, date: I.date, replay, at, clock: clock(at), params: PARAMS };
    const td = tradingDay(I.code, I.date);
    P.source = replay ? 'Saved MarketLens candles' : 'Angel One feed';
    const hide = (state, note) => Object.assign(P, { state, visible: false, enabled: false, canShare: false, note });
    if (I.date > I.todayIst) return hide('CLOSED', 'This date has not started.');
    if (!replay) {
      if (at < T0910) return hide('LOCKED', 'Available from 09:10 IST on a trading day.');
      if (at >= CLOSE) return hide('CLOSED', 'The market is closed.');
      if (!td.ok && !I.evidence) return hide('CLOSED', td.why);
      if (td.ok && !I.evidence && at >= PARAMS.noDataAfter) return hide('CLOSED', 'No exchange data today: the market may be closed.');
    } else if (!(I.minutes && I.minutes.length)) return hide('CLOSED', td.ok ? 'No candles are saved for this date.' : td.why);
    P.visible = true;
    const mins = (I.minutes || []).filter(b => b.m < at), one = bars(mins, 1, at), b0 = one.find(b => b.start === OPEN);
    const live = I.feedStale === true || (!replay && at >= OPEN + 1 && one.length && at - one[one.length - 1].start > PARAMS.staleMinutes);
    let open = null, indic = null;
    if (b0) open = { price: b0.o, kind: 'Session open', atMin: OPEN, source: '09:15 one-minute candle' };
    else if (!replay) { const s = settled(I.obs, I.nowMs, I.explicit); if (s.ok) indic = { price: s.price, kind: 'Indicative price', t: s.t, source: s.source === 'matched' ? 'Matched pre-open value' : 'Two settled exchange-stamped readings', provisional: true }; else P.settle = s; }
    if (I.feedStale === true && !replay) { Object.assign(P, { state: 'NEED DATA', enabled: false, canShare: false, note: 'The live feed is stale. Wait for fresh data before using the plan.' }); return P; }
    if (!replay && at >= OPEN + 1 && live) { Object.assign(P, { state: 'NEED DATA', enabled: false, canShare: false, note: 'No new candle for a while. Wait for fresh data before using the plan.' }); return P; }
    const ref = open || indic;
    if (!ref) {
      const why = P.settle && P.settle.why;
      Object.assign(P, { state: replay ? 'REPLAY' : 'WAITING', enabled: false, canShare: false, status: replay ? 'Replay' : 'Waiting for stable price',
        note: replay ? 'No opening candle is known at this time.' : at >= OPEN ? 'No verified open yet. Waiting for the 09:15 candle to close.' : why === 'none' ? 'Waiting for stable price. No usable pre-open reading has arrived yet; the plan will wait for a verified open if the feed has none.' : 'Waiting for stable price. The pre-open value is still moving or too old; checking again.' });
      return P;
    }
    P.enabled = true; P.canShare = true; P.open = ref;
    P.stage = !open ? 'provisional' : at >= 570 && bars(mins, 15, at).length ? 'first15m' : at >= 560 && bars(mins, 5, at).length ? 'first5m' : 'open';
    P.state = replay ? 'REPLAY' : open ? 'CONFIRMED' : 'PROVISIONAL';
    P.status = replay ? 'Replay · as of ' + clock(at) : open ? (P.stage === 'first15m' ? 'First 15m' : P.stage === 'first5m' ? 'First 5m' : 'Open confirmed') : 'Provisional';
    P.prevClose = I.prevClose;
    P.gap = { pts: ref.price - I.prevClose, pct: (ref.price - I.prevClose) / I.prevClose * 100 }; P.gap.flat = Math.abs(P.gap.pct) <= PARAMS.flatGapPct;
    const find = id => (I.lines || []).find(l => l.id === id), tc = find('TC'), bc = find('BC');
    if (tc && bc) P.cpr = { low: Math.min(tc.value, bc.value), high: Math.max(tc.value, bc.value), width: Math.abs(tc.value - bc.value) / I.prevClose * 100, pivot: (find('CPR') || {}).value }, P.cpr.wide = P.cpr.width >= PARAMS.wideCprPct;
    const dir = t => /^Higher/.test(t.structure) ? 'up' : /^Lower/.test(t.structure) ? 'down' : 'mixed';
    P.trend = (I.trend || []).map(t => ({ label: t.label, dir: dir(t), ema: t.ema }));
    const ds = new Set(P.trend.map(t => t.dir));
    P.trendText = P.trend.length && ds.size === 1 && !ds.has('mixed') ? P.trend.map(t => t.label).join(', ').replace(/, ([^,]*)$/, ' and $1') + ' ' + (P.trend[0].dir === 'up' ? 'strong' : 'weak') + '.' : 'Trend is mixed: ' + P.trend.map(t => t.label.toLowerCase() + ' ' + (t.dir === 'up' ? 'strong' : t.dir === 'down' ? 'weak' : 'mixed')).join(', ') + '.';
    // zones, scenarios
    const all = zones(I.lines, ref.price, I.extra), mz = mainZones(all, ref.price); P.zones = mz.main; P.moreZones = mz.rest;
    P.visits = visits(mz.main.concat(mz.rest), I.bars15, I.sessions);
    const p = ref.price, inside = all.find(z => z.lo <= p && z.hi >= p), below = all.filter(z => z.hi < p).sort((a, b) => b.hi - a.hi), above = all.filter(z => z.lo > p).sort((a, b) => a.lo - b.lo);
    const early = at < T1030, tfB = early ? '5-minute' : '15-minute', tfR = early ? '1-minute' : '5-minute';
    const sTrig = inside ? inside : below[0], sNext = inside ? below : below.slice(1), lTrig = inside ? inside : above[0], lNext = inside ? above : above.slice(1);
    const list = zs => zs.slice(0, 2).map(zoneText).join(', then ');
    P.scenarios = {
      short: sTrig ? 'A completed ' + tfB + ' close below ' + px(sTrig.lo) + ', a ' + tfR + ' retest that holds below it, then a break of the retest low.' + (sNext.length ? ' Next levels: ' + list(sNext) + '.' : '') : 'No mapped level below. Nothing to confirm.',
      long: lTrig ? 'A completed ' + tfB + ' close above ' + px(lTrig.hi) + ', a ' + tfR + ' retest that holds above it, then a break of the retest high.' + (lNext.length ? ' Next levels: ' + list(lNext) + '.' : '') : 'No mapped level above. Nothing to confirm.',
      wait: inside ? 'Price is inside ' + zoneText(inside) + '. Wait for a completed ' + tfB + ' close outside it, or if no retest forms.' : below[0] && above[0] ? 'Between ' + px(below[0].hi) + ' and ' + px(above[0].lo) + ', or when no retest forms.' : 'When no retest forms.',
      risk: 'Stop and R stay unknown until a retest forms.',
      rules: ['A countertrend scalp is a short move against the higher-timeframe trend. It is not a reversal until a completed 15-minute structure change.', 'Closing a short leaves me flat. A long needs its own confirmation.', 'Do not chase an opening impulse; use completed candles only.']
    };
    P.order = (sTrig && lTrig) ? (p - sTrig.lo <= lTrig.hi - p ? ['short', 'long'] : ['long', 'short']) : ['short', 'long'];   // nearest opposing level first
    // next check and checkpoints, from completed bars only
    const b5 = bars(mins, 5, at)[0], b15 = bars(mins, 15, at)[0], where = c => { const z = all.find(z => c >= z.lo && c <= z.hi); return z ? 'inside ' + zoneText(z) : (above[0] && c >= above[0].lo ? 'above ' + zoneText(above[0]) : below[0] && c <= below[0].hi ? 'below ' + zoneText(below[0]) : 'between the mapped zones'); };
    P.checkpoints = []; if (b5) P.checkpoints.push({ at: '09:20', text: 'First 5-minute candle closed at ' + f2(b5.c) + ', ' + where(b5.c) + '.' }); if (b15) P.checkpoints.push({ at: '09:30', text: 'First 15-minute candle closed at ' + f2(b15.c) + ', ' + where(b15.c) + '.' });
    P.next = replay ? (P.checkpoints.length ? P.checkpoints[P.checkpoints.length - 1].text : 'Replay: nothing more is known at this time.')
      : !open ? 'Wait for the regular-session open; the first 5-minute candle closes at 09:20.'
      : b15 ? P.checkpoints[1].text + (early ? ' New plans switch to 15-minute bias and a 5-minute retest from 10:30.' : '')
      : b5 ? P.checkpoints[0].text + ' The first 15-minute candle closes at 09:30.'
      : 'The first 5-minute candle closes at 09:20.';
    P.history = I.history || { state: 'pending', text: 'Looking for a similar session…' };
    return P;
  }

  /** One formatter for the panel and the message: both read these same strings. */
  function fields(P) {
    const f = {}; f.title = P.name + ' · ' + dateLong(P.date) + ' · ' + P.clock + ' IST';
    f.status = P.status; f.label = P.open.kind + ' · ' + (P.open.t ? clock(Math.floor(((P.open.t + 19800000) % 86400000) / 60000)) : clock(P.open.atMin)) + ' IST';
    f.price = f2(P.open.price); f.gap = sgn(P.gap.pts) + ' (' + sgn(P.gap.pct) + '%) · ' + (P.gap.flat ? 'flat' : P.gap.pts > 0 ? 'gap up' : 'gap down');
    f.prev = 'Previous close ' + f2(P.prevClose); f.trend = P.trendText + (P.cpr ? ' ' + (P.cpr.wide ? 'Wide' : 'Narrow') + ' CPR ' + P.cpr.width.toFixed(2) + '%.' : '');
    f.ema = P.trend.map(t => t.label + ' ' + (t.ema ? t.ema.toLowerCase() : '—') + ' 20 EMA').join(' · ');
    f.rows = P.order.map(k => ({ k, name: k === 'short' ? 'Short' : 'Long', text: P.scenarios[k] })).concat([{ k: 'wait', name: 'Wait', text: P.scenarios.wait }]);
    f.history = P.history.state === 'match' ? P.history.line : P.history.text; f.next = P.next;
    return f;
  }
  function whatsapp(P) {
    if (!P.canShare || !P.open) return '';
    const f = fields(P), tag = P.state === 'PROVISIONAL' ? 'PROVISIONAL' : P.state === 'REPLAY' ? 'REPLAY' : 'CONFIRMED';
    return ['*' + P.name + ' | ' + dateLong(P.date) + ' | ' + P.clock + ' IST | ' + tag + '*', f.label.split(' · ')[0] + ' ' + f.price + ', ' + f.gap + '. ' + f.trend,
      ...f.rows.map(r => '*' + r.name + '* ' + r.text), '*History* ' + f.history, '*Next* ' + f.next, 'Conditions only, not advice. No order is placed.'].join('\n');
  }

  const api = { build, fields, whatsapp, settled, zones, mainZones, visits, features, findMatches, outcome, historyFrom, bars, tradingDay, PARAMS, HOLIDAYS, clock, zoneText };
  if (typeof module !== 'undefined') module.exports = api; else root.PlanBrief = api;
})(typeof self !== 'undefined' ? self : this);

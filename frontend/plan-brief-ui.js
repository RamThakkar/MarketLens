// Today's Market Plan: the button, the collapsible panel, the WhatsApp text and the saved versions. All numbers and wording come from
// plan-brief.js; this file collects the inputs (this instrument's own data only) and draws what it returns. It never touches My plan storage.
const BF_LOG_KEY = 'ml-brief-log';                 // saved versions per instrument and date: separate from ml-plan-events and ml-plans
let bfOpen = true, bfPreview = false, bfObs = { key: '', list: [], at: 0 }, bfHist = {}, bfView = null;
const bfStore = (() => { try { return localStorage; } catch { return null; } })();
const bfLoad = () => { try { return JSON.parse(bfStore.getItem(BF_LOG_KEY) || '{}'); } catch { return {}; } };
function bfSave(key, P, text) {
  if (!bfStore || !P.canShare || !text) return;
  const log = bfLoad(), list = log[key] = log[key] || [], tag = P.state + '|' + P.stage;
  if (list.length && list[list.length - 1].tag === tag) return;                       // one saved version per stage; earlier ones are never rewritten
  list.push({ tag, state: P.state, stage: P.stage, status: P.status, clock: P.clock, text });
  try { bfStore.setItem(BF_LOG_KEY, JSON.stringify(log)); } catch { /* storage full or blocked: the plan still shows */ }
}
function bfCompleted1H(frame, at) {          // an hourly bar that has not finished yet is not used
  return frame.filter(b => { if (b.date !== when) return true; const [h, m] = b.time.split(':').map(Number), s = h * 60 + m; return Math.min(s + 60, 930) <= at; });
}
async function bfPollObs(code) {
  const n = plNow(), key = code + '|' + n.d;
  if (bfObs.key !== key) bfObs = { key, list: [], at: 0 };
  if (Date.now() - bfObs.at < 2500) return; bfObs.at = Date.now();
  try { const r = await fetch('api/preopen/' + code + '?date=' + n.d, { cache: 'no-store' }); if (r.ok) { const j = await r.json(); if (j.code === code && j.date === n.d) bfObs.list = j.observations.map(o => ({ t: o.t, p: o.p, st: !!o.st })); } } catch { /* offline: the check simply stays unsettled */ }
}
async function bfHistory(code, c) {
  const key = code + '|' + when; if (bfHist[key]) return; bfHist[key] = { state: 'pending', text: 'Looking for a similar session…' };
  try {
    const m = PlanBrief.findMatches(db[asset].day, when); let h = { state: 'none', text: 'No close historical match' };
    for (const cand of m.list.slice(0, 8)) {                 // already ranked; only now is the outcome read, for the first candidate with complete candles
      const r = await fetch('api/live/' + code + '?date=' + cand.date, { cache: 'no-store' }); if (!r.ok) continue;
      const j = await r.json(), oc = PlanBrief.outcome(j.min.map(x => ({ m: 555 + x[0], o: x[1], h: x[2], l: x[3], c: x[4] })), markets[asset]); if (!oc) continue;
      h = PlanBrief.historyFrom(m.now, cand, m.list.length, oc, markets[asset]); h.dates = m.list.slice(0, 8).map(x => x.date); break;
    }
    if (!m.now) h = { state: 'none', text: 'No close historical match' };
    bfHist[key] = h;
  } catch { bfHist[key] = { state: 'none', text: 'No close historical match' }; }
  bfRefresh(true);
}
function bfInput() {
  const code = FILES[asset], c = plContext(), n = plNow(), replay = when !== n.d;
  const sec = new Date(Date.now() + 19800000), at = replay ? c.at : sec.getUTCHours() * 60 + sec.getUTCMinutes() + sec.getUTCSeconds() / 60;
  const f = cur.frames, five = [...new Set(f['15m'].map(b => b.date).filter(d => d < when))].slice(-5);
  const trend = [['1W', 'Weekly', f['1W']], ['1D', 'Daily', f['1D']], ['1H', '1h', bfCompleted1H(f['1H'], at)]].map(([k, l, fr]) => { try { const x = context(fr); return { label: l, structure: x[0], ema: x[1] }; } catch { return null; } }).filter(Boolean);
  const hasToday = !replay && (db[asset].min[when] || []).length > 0, obs = replay ? [] : (bfObs.key === code + '|' + n.d ? bfObs.list : []);
  return { code, name: markets[asset], date: when, todayIst: n.d, nowMs: Date.now(), at, obs, minutes: c.bars, evidence: replay || hasToday || obs.some(o => o.st), feedStale: !!(c.feed && c.feed.stale),
    prevClose: cur.C, lines: cur.lines, extra: cur.sr || [], trend, bars15: f['15m'].filter(b => five.includes(b.date)).map(b => ({ date: b.date, start: Number(b.time.slice(0, 2)) * 60 + Number(b.time.slice(3)), o: b.ohlc[0], h: b.ohlc[1], l: b.ohlc[2], c: b.ohlc[3] })), sessions: five,
    history: bfHist[code + '|' + when] };
}
function bfPlan() { if (!real(asset) || !cur || !cur.lines || page !== 'prep') return null; try { return PlanBrief.build(bfInput()); } catch { return null; } }
function briefButton() {
  const P = bfPlan(); if (!P || !P.visible) return '<span id="briefslot"></span>';
  const wait = !P.enabled;
  return `<span id="briefslot"><button type="button" class="outline brief-btn" data-bf="toggle" aria-controls="brief" aria-expanded="${bfOpen && !wait}" ${wait ? 'disabled title="' + safe(P.note || P.status || '') + '"' : ''}>${I('levels', 17)}Today’s Market Plan</button></span>`;
}
function briefPanel() {
  const P = bfPlan(); if (!P || !P.visible) return '<div id="brief"></div>';
  const code = FILES[asset];
  if (!P.replay && P.at >= 550 && P.at < 1000) bfPollObs(code);
  bfHistory(code, P);
  if (!P.enabled) return `<div id="brief" class="brief brief-wait" role="status"><b>${safe(P.status || P.state)}</b> <span>${safe(P.name)} · ${P.clock} IST</span><p class="sm">${safe(P.note || '')}</p></div>`;
  const f = PlanBrief.fields(P), text = PlanBrief.whatsapp(P), key = code + '|' + P.date;
  bfSave(key, P, text);
  const saved = (bfLoad()[key] || []);
  const hist = P.history && P.history.state === 'match' ? `<p class="bf-hist">${safe(P.history.line)}</p><p class="sm">${safe(P.history.similarity)} <b>Difference:</b> ${safe(P.history.difference)}</p>` : `<p class="bf-hist">${safe(f.history)}</p>`;
  const zrows = P.visits.slice(0, PlanBrief.PARAMS.maxMainZones + 20).map(v => `<div class="bf-cell"><b>${safe(PlanBrief.zoneText(v.zone))}</b>${safe(v.zone.label)} · ${v.known ? v.total + ' visit' + (v.total === 1 ? '' : 's') + ' (' + v.above + ' from above, ' + v.below + ' from below, ' + v.inside + ' inside)' : 'unknown: history incomplete'}</div>`);
  const mainN = P.zones.length;
  const body = `<section id="brief" class="brief" aria-label="Today’s Market Plan" ${bfOpen ? '' : 'hidden'}>
 <div class="bf-sec" aria-live="polite"><div class="btw"><span class="bf-label">${safe(f.label)}</span><span class="bf-status ${P.state === 'PROVISIONAL' ? 'prov' : ''}">${safe(P.status)}</span></div>
  <div class="bf-row"><span class="bf-price">${f.price}</span><span class="bf-gap ${P.gap.pts >= 0 ? 'pos' : 'neg'}">${safe(f.gap)}</span><span class="sm">${safe(f.prev)}</span></div>
  <p class="sm bf-trend">${safe(f.trend)}</p><p class="sm">${safe(f.ema)}</p><div class="bf-key">${safe(f.next)}</div>
  ${P.checkpoints.length > 1 || P.checkpoints.length === 1 ? '<ul class="bf-cp">' + P.checkpoints.map(c => '<li><time>' + c.at + '</time>' + safe(c.text) + '</li>').join('') + '</ul>' : ''}</div>
 <div class="bf-sec">${f.rows.map(r => `<div class="bf-route"><b class="bf-${r.k}">${r.name}</b><span>${safe(r.text)}</span></div>`).join('')}<p class="sm">${safe(P.scenarios.risk)}</p></div>
 <div class="bf-sec"><div class="btw"><b>Historical example</b>${P.history.state === 'match' ? '<span class="sm">' + P.history.count + ' similar session' + (P.history.count === 1 ? '' : 's') + '</span>' : ''}</div>${hist}</div>
 <div class="bf-sec"><details><summary>Levels and prior tests · 5 sessions${P.moreZones.length ? ' · ' + (mainN + P.moreZones.length) + ' zones' : ''}</summary><div class="bf-levels">${zrows.join('')}</div>
  <p class="sm">Pivot ${P.cpr && P.cpr.pivot ? f2n(P.cpr.pivot) : '—'}. Zones merge references within ${PlanBrief.PARAMS.mergePct}% of each other; exact sources are kept: ${safe(P.zones.map(z => PlanBrief.zoneText(z) + ' = ' + z.source).join('; '))}.</p>
  <p class="sm">Visits use 15-minute bars over the previous five completed sessions. A bar touches a zone when its range overlaps it; a new visit needs two non-touching bars in a row or a new session; the approach is the first touching bar’s open against the zone. Visits do not mean price held.</p>
  ${P.history.state === 'match' ? `<p class="sm"><b>Match:</b> ${P.history.count} similar session${P.history.count === 1 ? '' : 's'}. ${safe(P.history.method)}${P.history.dates ? ' Closest: ' + P.history.dates.map(d => dateStr(d, 1)).join(', ') + '.' : ''}</p>` : ''}
  <p class="sm">${P.scenarios.rules.map(safe).join(' ')}</p>
  ${saved.length ? '<p class="sm"><b>Saved versions</b> (the first one is never overwritten): ' + saved.map((s, i) => '<button type="button" class="linky" data-bf="ver" data-i="' + i + '">' + s.clock + ' ' + safe(s.status) + '</button>').join(' · ') + '</p>' : ''}</details>
  <div class="btw bf-cta"><button type="button" class="outline" data-bf="preview" aria-expanded="${bfPreview}" aria-controls="bf-wa">${bfPreview ? 'Hide message' : 'WhatsApp preview'}</button>
  <button type="button" class="primary" data-bf="copy" ${P.canShare ? '' : 'disabled'}>${I('copy', 16)}Copy for WhatsApp</button></div>
  <div id="bf-wa" ${bfPreview || bfView !== null ? '' : 'hidden'}><textarea id="bf-text" readonly rows="10" aria-label="WhatsApp market plan">${safe(bfView !== null && saved[bfView] ? saved[bfView].text : text)}</textarea></div>
  <p class="sm" id="bf-feedback" role="status"></p><p class="sm foot">Conditions and facts from completed candles, not advice. Nothing is sent or ordered automatically.</p></div></section>`;
  return body;
}
const f2n = n => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function bfRefresh(force) {
  if (page !== 'prep' || !$('briefslot')) return;
  if (!force && ($('brief') && $('brief').contains(document.activeElement) && document.activeElement.tagName === 'TEXTAREA')) return;
  const b = briefButton(), p = briefPanel();
  if ($('briefslot').outerHTML !== b) $('briefslot').outerHTML = b;
  const el = $('brief'); if (el) { const tmp = document.createElement('div'); tmp.innerHTML = p; const nx = tmp.firstElementChild; if (nx && el.outerHTML !== nx.outerHTML) el.replaceWith(nx); }
}
setInterval(() => bfRefresh(false), 2000);
document.addEventListener('click', async e => {
  const b = e.target.closest && e.target.closest('[data-bf]'); if (!b) return;
  const a = b.dataset.bf;
  if (a === 'toggle') { bfOpen = !bfOpen; bfRefresh(true); return; }
  if (a === 'preview') { bfPreview = !bfPreview; bfView = null; bfRefresh(true); return; }
  if (a === 'ver') { bfView = Number(b.dataset.i); bfPreview = true; bfRefresh(true); return; }
  if (a === 'copy') {
    const P = bfPlan(), t = P && P.canShare ? PlanBrief.whatsapp(P) : ''; if (!t) return;
    try { await navigator.clipboard.writeText(t); $('bf-feedback').textContent = 'Copied. Paste into WhatsApp when ready.'; }
    catch { bfPreview = true; bfRefresh(true); const ta = $('bf-text'); if (ta) { ta.focus(); ta.select(); } $('bf-feedback').textContent = 'Text selected. Press Ctrl+C or use Copy on your device.'; }
  }
});

// My plan, Pause & check and the decision journal (Milestone 1). Plain JavaScript, no model, no network calls.
// The screen only draws what plan-eval.js reports and what plan-store.js holds. Every price shown comes from the saved plan or the candles.
const plStore = PlanStore.createStore((() => { try { return localStorage; } catch { return { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } }; } })());
const PL = PlanEval;
let plReplayAt = null;                         // minutes; only used when the prep date is in the past
let plPrevSide = null;
const PL_SIDES = ['Long', 'Short', 'Observe'];
const PL_TF_LABEL = { 1: '1-minute', 5: '5-minute', 15: '15-minute', 60: '1-hour' };
const plNow = () => { const n = new Date(Date.now() + 19800000); return { d: n.toISOString().slice(0, 10), m: n.getUTCHours() * 60 + n.getUTCMinutes() }; };
const plAtIso = m => when + 'T' + PL.clock(m) + ':00+05:30';
const plPolicyTf = m => (m < 630 ? 5 : 15);   // before 10:30 completed 5-minute candles confirm; after, 15-minute for bias and 5-minute for execution

function plBars() { return ((db[asset] && db[asset].min && db[asset].min[when]) || []).map(r => ({ d: when, m: PL.OPEN + r[0], o: r[1], h: r[2], l: r[3], c: r[4] })); }
function plContext() {
  const n = plNow(), bars = plBars(), replay = when !== n.d;
  if (replay) return { bars, replay, at: plReplayAt !== null ? plReplayAt : Math.min(PL.CLOSE, bars.length ? bars[bars.length - 1].m + 1 : PL.CLOSE), feed: {} };
  const at = Math.min(n.m, PL.CLOSE), open = n.m >= PL.OPEN && n.m <= PL.CLOSE + 5, last = bars.length ? bars[bars.length - 1].m : null;
  const stale = real(asset) && open && (last === null ? n.m > PL.OPEN + 3 : at - last > 4);   // no new minute for a while: do not call it live
  return { bars, replay: false, at, feed: { stale } };
}
function plPlan(ev) {
  const fill = plStore.eventsFor(ev.planId).filter(e => e.type === 'fill' && e.kind === 'entry').sort((a, b) => a.atMin - b.atMin)[0];
  return { side: ev.intent, asOfMin: ev.asOfMin, trigger: ev.trigger, cancel: ev.cancel, stop: ev.hardStop, plannedEntry: ev.plannedEntry, target: ev.target, nearestObstacle: ev.nearestObstacle, quantity: ev.quantity, fillMin: fill ? fill.atMin : null };
}
function plCtx(ev) { const c = plContext(); if (c.replay && plReplayAt === null && ev) c.at = ev.asOfMin; return c; }   // a replay starts at the moment of the decision
const plEval = (ev, c) => PL.evaluate({ plan: plPlan(ev), bars: c.bars, at: c.at, feed: c.feed });
const plRuleText = (r, who) => !r || r.kind === 'manual' || !r.kind ? 'my own checklist' : 'a completed ' + PL_TF_LABEL[r.timeframeMinutes] + ' close ' + (r.kind === 'closeAbove' ? 'above ' : 'below ') + fmt(r.level);
const plFlat = ev => !ev ? null : { side: ev.intent, bias: ev.bias, level: ev.level, reason: ev.reason, invalid: ev.invalidText, feel: ev.feel, purpose: ev.purpose, setup: ev.setup,
  trig_kind: ev.trigger && ev.trigger.kind, trig_level: ev.trigger && ev.trigger.level, trig_tf: ev.trigger && ev.trigger.timeframeMinutes,
  cancel_kind: ev.cancel && ev.cancel.kind, cancel_level: ev.cancel && ev.cancel.level, cancel_tf: ev.cancel && ev.cancel.timeframeMinutes,
  plannedEntry: ev.plannedEntry, hardStop: ev.hardStop, target: ev.target, nearestObstacle: ev.nearestObstacle, quantity: ev.quantity,
  management: ev.management, skipReason: ev.skipReason, notes: ev.notes };

/* ---------- the plan form ---------- */
const plOpt = (list, v) => list.map(([k, t]) => '<option value="' + k + '"' + (String(v) === String(k) ? ' selected' : '') + '>' + t + '</option>').join('');
const plKinds = [['manual', 'Manual (I tick it)'], ['closeAbove', 'Close above'], ['closeBelow', 'Close below']];
const plDefaults = m => ({ trig_kind: 'manual', trig_tf: plPolicyTf(m), cancel_kind: 'manual', cancel_tf: 5 });
const plTfs = [[1, '1-minute'], [5, '5-minute'], [15, '15-minute'], [60, '1-hour']];
function plFormHtml(v) {
  const n = plNow(), replay = when !== n.d, num = (k, label, ph) => '<label class="field half">' + label + '<input type="number" step="any" min="0" inputmode="decimal" name="' + k + '" value="' + safe(v[k] ?? '') + '" placeholder="' + (ph || 'unknown') + '"></label>';
  return `<form id="plform" novalidate>
 <fieldset><legend>What am I considering?</legend><div class="choice">${PL_SIDES.map(s => '<label><input type="radio" name="side" value="' + s + '" ' + (s === v.side ? 'checked' : '') + ' required><span>' + s + '</span></label>').join('')}</div></fieldset>
 ${choices('What is the market doing?', 'bias', ['Bullish', 'Bearish', 'Range', 'Unclear'], v.bias)}
 <label class="field">Which level matters most?<select name="level">${cur.lines.map(l => '<option value="' + l.id + '" ' + (l.id === (v.level || 'WP') ? 'selected' : '') + '>' + safe(l.name) + ' · ' + fmt(l.value) + '</option>').join('')}</select></label>
 <label class="field">What do I need to see?<textarea rows="2" name="reason" maxlength="800" placeholder="The candle or retest I am waiting for.">${safe(v.reason)}</textarea></label>
 <div class="field"><span>My trigger</span><div class="trio"><select name="trig_kind" aria-label="Trigger kind">${plOpt(plKinds, v.trig_kind || 'manual')}</select>
 <input type="number" step="any" min="0" name="trig_level" aria-label="Trigger level" value="${safe(v.trig_level ?? '')}" placeholder="level"><select name="trig_tf" aria-label="Trigger timeframe">${plOpt(plTfs, v.trig_tf || plPolicyTf(replay ? (plReplayAt ?? 570) : n.m))}</select></div>
 <small class="hint2">A close rule uses completed candles only. A wick does not count. Right now the usual confirmation is the completed ${PL_TF_LABEL[plPolicyTf(replay ? (plReplayAt ?? 570) : n.m)]} candle.</small></div>
 <label class="field">What would change my view?<textarea rows="2" name="invalid" maxlength="800" placeholder="A price level or a change in structure.">${safe(v.invalid)}</textarea></label>
 ${choices('How do I feel?', 'feel', ['Calm', 'Anxious', 'Rushed', 'Unsure'], v.feel)}
 <details class="more"><summary>Risk and rules <small>(optional, open when you are ready)</small></summary>
  <label class="field">Purpose<select name="purpose">${plOpt([['', 'Not set'], ['WithTrend', 'With the trend'], ['CounterScalp', 'Countertrend scalp'], ['Reversal', 'Larger reversal'], ['Other', 'Other']], v.purpose || '')}</select></label>
  <label class="field">Setup<input type="text" name="setup" maxlength="120" value="${safe(v.setup)}" placeholder="For example: lower CPR reversal"></label>
  <div class="field"><span>My cancellation rule</span><div class="trio"><select name="cancel_kind" aria-label="Cancel kind">${plOpt(plKinds, v.cancel_kind || 'manual')}</select>
  <input type="number" step="any" min="0" name="cancel_level" aria-label="Cancel level" value="${safe(v.cancel_level ?? '')}" placeholder="level"><select name="cancel_tf" aria-label="Cancel timeframe">${plOpt(plTfs, v.cancel_tf || 5)}</select></div></div>
  <div class="two">${num('plannedEntry', 'Planned entry')}${num('hardStop', 'Structural stop')}${num('target', 'Target')}${num('nearestObstacle', 'Nearest obstacle')}${num('quantity', 'Quantity (units)', 'optional')}</div>
  <p id="plrisk" class="box sm" aria-live="polite"></p>
  <label class="field">How I will manage it<textarea rows="2" name="management" maxlength="600" placeholder="For example: book half at the first obstacle.">${safe(v.management)}</textarea></label>
  <label class="field">If I skip it, why<textarea rows="2" name="skipReason" maxlength="600">${safe(v.skipReason)}</textarea></label>
 </details>
 <label class="field">Notes<textarea rows="2" name="notes" maxlength="1200">${safe(v.notes)}</textarea></label>
 ${replay ? '<label class="field">Decision time (IST). This date is in the past, so it is a replay<input type="time" name="at" value="' + PL.clock(plReplayAt ?? 570) + '" min="08:00" max="15:30"></label>' : '<p class="sm">Decision time: ' + PL.clock(n.m) + ' IST (now). Writing it before the next candle is the point.</p>'}
 <p id="plerr" class="err" role="alert" hidden></p>
 <button type="submit" class="primary">${I('check')}Save plan</button></form>`;
}
function plRead(form) {
  const d = Object.fromEntries(new FormData(form)), n = PL.num;
  const rule = (k, l, tf) => (d[k] && d[k] !== 'manual') ? { kind: d[k], level: n(d[l]), timeframeMinutes: n(d[tf]) } : { kind: 'manual' };
  return { raw: d, fields: {
    bias: d.bias || '', intent: d.side || '', purpose: d.purpose || '', setup: (d.setup || '').trim(), level: d.level || '', reason: (d.reason || '').trim(), invalidText: (d.invalid || '').trim(), feel: d.feel || '', notes: (d.notes || '').trim(),
    trigger: rule('trig_kind', 'trig_level', 'trig_tf'), cancel: rule('cancel_kind', 'cancel_level', 'cancel_tf'),
    hardStop: n(d.hardStop), plannedEntry: n(d.plannedEntry), target: n(d.target), nearestObstacle: n(d.nearestObstacle), quantity: n(d.quantity),
    management: (d.management || '').trim(), skipReason: (d.skipReason || '').trim() } };
}
function plRiskText(fields) {
  const r = PL.riskCheck({ side: fields.intent, plannedEntry: fields.plannedEntry, stop: fields.hardStop, target: fields.target, nearestObstacle: fields.nearestObstacle, quantity: fields.quantity });
  if (!r.applies) return { html: 'Observe is for notes. No risk is calculated.', errors: [] };
  const bits = r.errors.map(e => '<span class="neg">' + safe(e) + '</span>');
  if (!r.errors.length) {
    if (r.risk !== undefined) bits.push('Risk ' + fmt(r.risk) + ' points per unit' + (r.riskAmount !== undefined ? ' · planned loss ' + fmt(r.riskAmount) + ' before costs' : '') + (r.rewardR !== undefined ? ' · reward ' + r.rewardR.toFixed(2) + 'R' : '') + (r.obstacleR !== undefined ? ' · room to obstacle ' + r.obstacleR.toFixed(2) + 'R' : ''));
    else bits.push('Add an entry and a stop to see the risk. Unknown is shown as unknown, never as zero.');
    r.flags.forEach(f => bits.push('<b>' + safe(f) + '</b>'));
  }
  return { html: bits.join('<br>'), errors: r.errors };
}
function plFill(form, values, defaults) {
  for (const el of form.elements) {
    if (!el.name) continue;
    const v = values[el.name] !== undefined && values[el.name] !== null ? values[el.name] : (defaults || {})[el.name];
    if (el.type === 'radio') el.checked = v !== undefined && String(el.value) === String(v);
    else if (el.type !== 'submit') el.value = v === undefined || v === null ? (el.tagName === 'SELECT' ? el.querySelector('option').value : '') : v;
  }
}
function planForm() {
  const planId = id(), saved = plStore.latest(planId), legacy = getPlan() || {};
  const start = saved ? plFlat(saved) : { side: '', bias: legacy.bias, level: legacy.level, reason: legacy.reason, invalid: legacy.invalid, feel: legacy.feel };
  const first = (plStore.draft(planId, start.side) || start);
  modal(saved ? 'Review my plan' : 'Write my plan', '<p class="sm">' + markets[asset] + ' · ' + dateStr(when) + ' · ' + (real(asset) ? 'Market data' : 'Simulated') + '</p><div class="box sm">Write what you intend <b>before</b> you see the next candle. Waiting is a valid decision.</div>' +
    (saved ? '<p class="sm">Saving a change creates version ' + (saved.revision + 1) + '. Version ' + saved.revision + ' and every journal note stay as they were.</p>' : '') + plFormHtml(first));
  const form = $('plform');
  plPrevSide = first.side || null;
  const refresh = () => { const { fields } = plRead(form); $('plrisk').innerHTML = plRiskText(fields).html; };
  refresh();
  form.oninput = form.onchange = e => {
    const { fields, raw } = plRead(form);
    if (e.target.name === 'side') {
      if (plPrevSide && plPrevSide !== raw.side) {                                          // switching sides: park this draft, bring the other back
        plStore.saveDraft(planId, plPrevSide, { ...raw, side: plPrevSide });
        const keep = { bias: raw.bias, feel: raw.feel, level: raw.level };
        const next = plStore.draft(planId, raw.side) || (saved && saved.intent === raw.side ? plFlat(saved) : keep);
        plFill(form, { ...next, bias: raw.bias || next.bias, side: raw.side }, plDefaults(plNow().m));   // the market bias is shared by both sides
      }
      plPrevSide = raw.side;
    } else if (raw.side) plStore.saveDraft(planId, raw.side, { ...raw });
    refresh();
  };
  form.onsubmit = e => {
    e.preventDefault();
    const { fields, raw } = plRead(form), err = $('plerr'), problems = [];
    if (!fields.intent) problems.push('Choose Long, Short or Observe.');
    if (!fields.bias) problems.push('Say what the market is doing.');
    if (!fields.reason) problems.push('Write what you need to see.');
    if (!fields.invalidText) problems.push('Write what would change your view.');
    if (!fields.feel) problems.push('Say how you feel.');
    for (const [name, r] of [['trigger', fields.trigger], ['cancel', fields.cancel]]) if (r.kind !== 'manual' && (r.level === null || r.level <= 0)) problems.push('Add the ' + name + ' level, or choose a manual checklist.');
    problems.push(...plRiskText(fields).errors);
    if (problems.length) { err.hidden = false; err.innerHTML = problems.map(safe).join('<br>'); return; }
    const n = plNow(), replay = when !== n.d, [hh, mm] = String(raw.at || '09:15').split(':').map(Number), m = replay ? (hh * 60 + mm) : n.m;
    if (replay) plReplayAt = m;
    const bars = plBars().filter(b => b.m < m), last = bars[bars.length - 1];
    const levelLine = cur.lines.find(l => l.id === (fields.level || 'WP')) || cur.lines[0];
    const meta = { mode: replay ? 'replay' : 'live', instrument: FILES[asset] || markets[asset], date: when, asOf: plAtIso(m), asOfMin: m,
      source: real(asset) ? 'MarketLens data' : 'Simulated sample', dataAt: last ? plAtIso(last.m + 1) : null, timeframe: plPolicyTf(m),
      refCandles: last ? [(FILES[asset] || 'SIM') + '|' + when + '|1m|' + PL.clock(last.m)] : [], levelValue: levelLine ? levelLine.value : null };
    fields.level = levelLine ? levelLine.id : fields.level;
    const out = plStore.savePlan(planId, fields, meta);
    const old = plans.find(a => a.key === planId) || {};
    plans = [{ ...old, bias: fields.bias, level: fields.level, reason: fields.reason, invalid: fields.invalidText, feel: fields.feel, key: planId, asset, when, ref: fmt(meta.levelValue) }, ...plans.filter(a => a.key !== planId)];
    persist(); plStore.clearDrafts(planId); closeDlg(); render();
    toast(!plStore.ok ? 'Saved for this tab only. Export before you close it.' : out.added ? 'Plan saved as version ' + out.plan.revision : 'Nothing changed, so no new version was made');
  };
}

/* ---------- the plan panel on the prep page ---------- */
const plSide = s => '<b class="sd sd-' + safe(s) + '">' + safe(String(s).toUpperCase()) + '</b>';
function planLine() {
  const ev = plStore.latest(id()); if (!ev) return '';
  const t = ev.reason.length > 110 ? ev.reason.slice(0, 107) + '…' : ev.reason;
  return '<p class="planline">' + plSide(ev.intent) + ' <span>' + safe(t) + '</span></p>';
}
function planPanel() {
  const ev = plStore.latest(id()); if (!ev) return '';
  const c = plCtx(ev), r = plEval(ev, c), n = plRevs(ev), decisions = plStore.eventsFor(ev.planId).filter(e => e.type === 'decision').sort((a, b) => a.at < b.at ? 1 : -1);
  const cancel = r.rules.cancel && r.rules.cancel.level !== undefined ? 'My idea cancels on a completed ' + PL_TF_LABEL[r.rules.cancel.tf] + ' close ' + (r.rules.cancel.kind === 'closeAbove' ? 'above ' : 'below ') + fmt(r.rules.cancel.level) + '.' : 'What changes my view: “' + safe(ev.invalidText) + '”';
  const stopTxt = ev.hardStop !== null && ev.hardStop !== undefined ? 'Stop ' + fmt(ev.hardStop) + '.' : 'Stop and R are still unknown.';
  const k = r.risk, cell = (t, v) => '<div><small>' + t + '</small><b>' + (v === null || v === undefined || v === '' ? '—' : v) + '</b></div>';
  const trig = ev.trigger && ev.trigger.level !== undefined && ev.trigger.level !== null ? fmt(ev.trigger.level) : null;
  const grid = k.applies ? '<div class="riskgrid">' + cell('Trigger', trig) + cell('Stop', ev.hardStop != null ? fmt(ev.hardStop) : null) + cell('Obstacle', ev.nearestObstacle != null ? fmt(ev.nearestObstacle) : null) + cell('Target', ev.target != null ? fmt(ev.target) : null) +
    cell('Room', k.rewardR !== undefined ? k.rewardR.toFixed(2) + 'R' : null) + '</div>' + k.errors.map(e => '<p class="sm neg">' + safe(e) + '</p>').join('') + k.flags.map(f => '<p class="sm"><b>' + safe(f) + '</b></p>').join('') : '';
  const replayCtl = c.replay ? '<label class="sm asof">Check as of <input type="time" id="plat" value="' + PL.clock(c.at) + '" min="09:15" max="15:30"> IST (replay)</label>' : '';
  return `<section class="panel pad planpanel" id="planpanel" aria-live="polite"><div class="btw"><h2>${I('pen', 19)}My plan ${plSide(ev.intent)}</h2><span class="sm">Version ${ev.revision}${n > 1 ? ' of ' + n : ''} · saved ${PL.clock(ev.asOfMin)} IST${c.replay ? ' · replay' : ''}</span></div>
 <div class="planstate st-${r.state.replace(' ', '-')}"><b>${r.state}</b><span>${PL.clock(c.at)} IST · ${safe(markets[asset])}${c.replay ? ' replay' : ''}</span></div>
 <p class="l1">${safe(r.headline)}</p>
 <p class="sm"><b>My idea.</b> “${safe(ev.reason)}”</p>
 <p class="sm">${cancel} ${stopTxt}</p>
 <p class="sm"><b>Next check —</b> ${safe(r.next || '')}</p>
 ${r.conflict ? '<p class="sm conf"><b>One conflicting fact —</b> ' + safe(r.conflict) + '</p>' : ''}
 ${r.evidence.map(e => '<p class="sm ev">' + safe(e) + '</p>').join('')}
 ${r.missing.length ? '<p class="sm"><b>Missing —</b> ' + r.missing.map(safe).join(' ') + '</p>' : ''}
 ${grid}
 ${decisions[0] ? '<p class="sm"><b>My latest decision —</b> ' + safe(decisions[0].decision) + ': ' + safe(decisions[0].reason) + '</p>' : ''}
 ${replayCtl}
 <div class="row planbtns"><button class="outline" data-pl="edit">${I('pen', 16)}Edit plan</button><button class="outline" data-pl="decide">${I('check', 16)}Record decision</button><button class="outline" data-pl="pause">${I('pause', 16)}Pause &amp; check</button><button class="outline" data-pl="fill">${I('file', 16)}Paper fill or exit</button></div>
 <p class="sm foot">Your saved conditions, described. This is not advice and nothing here places an order.</p></section>`;
}
const plRevs = ev => plStore.revisions(ev.planId).length;
setInterval(() => { if (page === 'prep' && $('planpanel') && !$('dlg').open && !document.activeElement.closest?.('#planpanel')) { const html = planPanel(); if (html) $('planpanel').outerHTML = html; } }, 5000);
document.addEventListener('change', e => { if (e.target.id === 'plat' && e.target.value) { const [h, m] = e.target.value.split(':').map(Number); plReplayAt = h * 60 + m; const html = planPanel(); if (html) $('planpanel').outerHTML = html; } });

/* ---------- decision ---------- */
function decideForm() {
  const ev = plStore.latest(id()); if (!ev) { planForm(); return; }
  const observe = ev.intent === 'Observe', pl = plPlan(ev), r = PL.riskCheck(pl), c = plCtx(ev), res = plEval(ev, c);
  modal('Record my decision', `<p class="sm">${plSide(ev.intent)} · ${safe(markets[asset])} · ${dateStr(when)} · version ${ev.revision}</p>
 <div class="box sm"><b>Checklist state</b> · ${res.state}<br>${safe(res.headline)}</div>
 <form id="decform" novalidate><fieldset><legend>What did I decide?</legend><div class="choice">${['Enter', 'Wait', 'Reject'].map(s => '<label><input type="radio" name="decision" value="' + s + '" ' + (s === 'Enter' && observe ? 'disabled' : '') + ' required><span>' + s + (s === 'Enter' && observe ? ' (not for Observe)' : '') + '</span></label>').join('')}</div></fieldset>
 <p class="sm">Enter records that I decided to take the planned paper entry. It is <b>not</b> a fill. Log a fill separately.</p>
 <label class="field">My reason, in my own words<textarea rows="2" name="reason" maxlength="800"></textarea></label>
 ${choices('How do I feel?', 'feel', ['Calm', 'Anxious', 'Rushed', 'Unsure'], ev.feel)}
 ${choices('Do I agree with the checklist?', 'agree', ['Agree', 'Disagree', 'Not checked'], '')}
 <div id="decrisk" hidden class="box sm">${r.applies && !r.errors.length && r.risk !== undefined ? 'Planned risk ' + fmt(r.risk) + ' points per unit.' : 'Risk is not fully set.'}
  <label class="tick"><input type="checkbox" name="ack"> <span>I acknowledge my planned risk before recording an entry.</span></label></div>
 <p id="decerr" class="err" role="alert" hidden></p><button type="submit" class="primary">Save decision</button></form>`);
  const form = $('decform');
  form.onchange = () => { $('decrisk').hidden = form.elements.decision.value !== 'Enter'; };
  form.onsubmit = e => {
    e.preventDefault(); const d = Object.fromEntries(new FormData(form)), errs = [];
    if (!d.decision) errs.push('Choose Enter, Wait or Reject.');
    if (!(d.reason || '').trim()) errs.push('Write your reason.');
    if (!d.feel) errs.push('Say how you feel.');
    if (!d.agree) errs.push('Say whether you agree with the checklist.');
    if (d.decision === 'Enter') errs.push(...PL.canEnter(pl, !!d.ack).reasons);
    if (errs.length) { $('decerr').hidden = false; $('decerr').innerHTML = errs.map(safe).join('<br>'); return; }
    const at = plAtIso(c.at), out = plStore.record('decision', ev.planId, ev.revision, { decision: d.decision, reason: d.reason.trim(), feel: d.feel, agreeChecklist: d.agree, checklistState: res.state, riskAcknowledged: d.decision === 'Enter' }, at);
    closeDlg(); render(); toast(out.added ? 'Decision saved. It is not a fill.' : 'That decision was already saved');
  };
}
function fillForm(kind) {
  const ev = plStore.latest(id()); if (!ev) { planForm(); return; }
  const c = plCtx(ev), kinds = [['entry', 'Paper entry filled'], ['exit', 'Paper exit'], ['none', 'No fill or missed']];
  modal('Paper fill or exit', `<p class="sm">${plSide(ev.intent)} · ${safe(markets[asset])} · ${dateStr(when)}. This is your own record of what happened. A bias, a matched rule or an Enter decision never creates a fill by itself.</p>
 <form id="fillform" novalidate><fieldset><legend>What happened?</legend><div class="choice">${kinds.map(([k, t]) => '<label><input type="radio" name="kind" value="' + k + '" ' + (k === (kind || 'entry') ? 'checked' : '') + '><span>' + t + '</span></label>').join('')}</div></fieldset>
 <label class="field">Price<input type="number" step="any" min="0" name="price" placeholder="Needed for an entry or an exit"></label>
 <label class="field">Quantity (units, optional)<input type="number" step="any" min="0" name="qty"></label>
 <label class="field">Time (IST)<input type="time" name="time" value="${PL.clock(c.at)}"></label>
 <label class="field">Note<textarea rows="2" name="note" maxlength="600" placeholder="For example: closed early, planned exit was the target."></textarea></label>
 <label class="field">Was this exit planned?<select name="planned"><option value="">Not an exit</option><option value="planned">Planned (my stop or target)</option><option value="early">Early (before my rule)</option></select></label>
 <p id="fillerr" class="err" role="alert" hidden></p><button class="primary" type="submit">Save</button></form>`);
  $('fillform').onsubmit = e => {
    e.preventDefault(); const d = Object.fromEntries(new FormData(e.currentTarget)), price = PL.num(d.price), qty = PL.num(d.qty), errs = [];
    if (d.kind !== 'none' && (price === null || price <= 0)) errs.push('Enter the price you actually got.');
    if (qty !== null && qty < 0) errs.push('The quantity cannot be negative.');
    if (errs.length) { $('fillerr').hidden = false; $('fillerr').innerHTML = errs.map(safe).join('<br>'); return; }
    const [h, m] = (d.time || '09:15').split(':').map(Number), at = plAtIso(h * 60 + m);
    const out = plStore.record('fill', ev.planId, ev.revision, { kind: d.kind, price, quantity: qty, atMin: h * 60 + m, note: (d.note || '').trim(), exitKind: d.planned || null }, at);
    closeDlg(); render(); toast(out.added ? 'Saved in your paper record' : 'That was already saved');
  };
}

/* ---------- Pause & check ---------- */
const PL_WHY = [
  ['Structure changed', ev => 'Which completed candle changed it? Compare its close with the condition you wrote: “' + ev.invalidText + '”.'],
  ['Risk limit', ev => 'Your stop is ' + (ev.hardStop != null ? fmt(ev.hardStop) : 'not recorded') + '. Is the limit you are reaching the one you wrote down before you were in the trade?'],
  ['Fear of losing', () => 'Name the feeling. What has changed on the chart since you wrote the plan? The P&L is not a chart fact.'],
  ['Protecting profit', ev => 'Which rule did you write for managing a winner? ' + (ev.management ? '“' + ev.management + '”' : 'You did not record one.')],
];
function pause() {
  const ev = plStore.latest(id());
  if (!ev) { modal('Pause & check', '<p>Take a moment to separate what the chart shows from what you are feeling.</p><p class="sm">You have not written a plan for this day yet, so there is no original plan to show.</p><button class="primary" data-pl="edit">Write my plan</button>'); return; }
  const c = plCtx(ev), r = plEval(ev, c), stop = ev.hardStop;
  modal('Pause & check', `<p class="sm">${plSide(ev.intent)} · ${safe(markets[asset])} · ${dateStr(when)} · ${PL.clock(c.at)} IST</p>
 <div class="box"><strong>My original plan (version ${ev.revision})</strong><p>${safe(ev.reason)}</p><strong style="margin-top:12px">Trigger</strong><p>${safe(plRuleText(ev.trigger))}</p><strong style="margin-top:12px">What would change my view</strong><p>${safe(ev.invalidText)}</p>
 <strong style="margin-top:12px">My stop</strong><p>${stop != null ? fmt(stop) + (r.stop && r.stop.touched ? ' · touched at ' + PL.clock(r.stop.atMin) + ' (' + fmt(r.stop.price) + '). A later close back inside does not undo it.' : ' · not touched in the completed minutes') : 'not recorded'}</p></div>
 <h3 class="sep">Latest completed evidence</h3><p>${safe(r.state)} · ${safe(r.headline)}</p>${r.evidence.map(e => '<p class="sm">' + safe(e) + '</p>').join('')}
 <p class="sm"><b>Next review condition —</b> ${safe(r.next || '')}</p>
 <p class="sm">Pausing never moves, widens or delays a stop. ${stop != null ? 'Your stop stays at ' + fmt(stop) + '.' : ''} The open P&amp;L is hidden here on purpose.</p>
 <h3 class="sep">What is going on?</h3>${PL_WHY.map(([t], i) => '<button class="tick" style="width:100%" data-plwhy="' + i + '">' + t + '</button>').join('')}
 <label class="field">In my own words<textarea id="plfree" rows="2" maxlength="600"></textarea></label>
 <p id="plreflect" class="box" hidden></p>
 <div class="row"><button class="outline" data-plwhy="free">Save my note</button><button class="primary" data-pl="exit" style="margin-top:0">Log my exit now</button></div>`);
}
document.addEventListener('click', e => {
  const w = e.target.closest('[data-plwhy]'); if (!w) return;
  const ev = plStore.latest(id()); if (!ev) return;
  const c = plCtx(ev), i = w.dataset.plwhy, free = $('plfree').value.trim();
  const why = i === 'free' ? 'In my own words' : PL_WHY[+i][0];
  if (i === 'free' && !free) return;
  plStore.record('pause', ev.planId, ev.revision, { why, text: free, stopTouchedKnown: !!(plEval(ev, c).stop || {}).touched }, plAtIso(c.at));
  const box = $('plreflect'); box.hidden = false; box.textContent = i === 'free' ? 'Saved to your journal.' : PL_WHY[+i][1](ev);
});
document.addEventListener('click', e => {
  const b = e.target.closest('[data-pl]'); if (!b) return;
  const act = { edit: planForm, decide: decideForm, pause, fill: () => fillForm('entry'), exit: () => fillForm('exit'), export: plExport }[b.dataset.pl];
  if (act) { e.preventDefault(); if (b.closest('dialog') && $('dlg').open) $('dlg').close(); act(); }
});

/* ---------- journal ---------- */
function plExport() { exportFile('MarketLens-notes.json', plStore.exportJSON({ legacyPlans: plans, playbookNote: memo }), 'application/json'); }
function plParse(planId) { const [a, ...rest] = String(planId).split('-'); return { asset: +a, date: rest.join('-') }; }
function plWhen(at) { return at ? String(at).slice(11, 16) + ' IST' : ''; }
function journal() {
  const ids = [...new Set([...plStore.planIds(), ...plans.map(p => p.key)])].filter(Boolean).sort((a, b) => plParse(b).date.localeCompare(plParse(a).date));
  const warn = plStore.warning || (storage ? '' : 'Browser storage is unavailable. Export your notes before you close this tab.');
  return `<div class="narrow"><div class="btw"><h1>Journal</h1><button class="outline" data-pl="export" ${ids.length ? '' : 'disabled'}>${I('file', 16)}Export notes</button></div>
 <p class="sm" style="margin-top:8px">Saved in this browser only. Export your notes to keep a copy.</p>${warn ? '<div class="notice warn" role="alert">' + safe(warn) + '</div>' : ''}
 ${ids.length ? ids.map(plJournalEntry).join('') : '<div class="panel"><div class="blank">' + I('book', 36) + '<h2>Your first market note</h2><p>Write down your view before the next candle. Waiting is a valid decision.</p></div></div>'}</div>`;
}
function plJournalEntry(planId) {
  const { asset: a, date } = plParse(planId), legacy = plans.find(p => p.key === planId), revs = plStore.revisions(planId), latest = revs.at(-1), first = revs[0], evs = plStore.eventsFor(planId);
  const byType = t => evs.filter(e => e.type === t).sort((x, y) => String(x.at).localeCompare(String(y.at)));
  const line = (ev, html) => '<li>' + safe(plWhen(ev.at)) + ' · ' + html + '</li>';
  const decisions = byType('decision'), pauses = byType('pause'), fills = byType('fill'), reviews = byType('review');
  const side = latest ? latest.intent : '', bias = latest ? latest.bias : legacy && legacy.bias, feel = latest ? latest.feel : legacy && legacy.feel;
  const reason = latest ? latest.reason : legacy && legacy.reason, invalid = latest ? latest.invalidText : legacy && legacy.invalid;
  return `<section class="panel"><div class="btw"><h2>${safe(markets[a] || '')} · ${dateStr(date)}</h2><span class="tag">${side ? safe(side) + ' · ' : ''}${safe(bias || '')} · ${safe(feel || '')}</span></div>
 <p>${real(a) ? 'Market data' : 'Simulated'}${latest ? ' · ' + safe(latest.mode) + ' · decision time ' + PL.clock(latest.asOfMin) + ' IST · ' + safe(latest.source || '') : ''}</p>
 <h3 class="sep">What I’m watching</h3><p>${safe(reason)}</p>
 ${latest ? '<p class="sm">Trigger: ' + safe(plRuleText(latest.trigger)) + ' · Cancel: ' + safe(plRuleText(latest.cancel)) + ' · Stop ' + (latest.hardStop != null ? fmt(latest.hardStop) : 'unknown') + ' · Target ' + (latest.target != null ? fmt(latest.target) : 'unknown') + '</p>' : ''}
 <h3 style="margin-top:16px">What would change my view</h3><p>${safe(invalid)}</p>
 ${revs.length > 1 ? '<details class="more"><summary>Earlier versions (' + (revs.length - 1) + ' kept)</summary>' + revs.slice(0, -1).map(v => '<p class="sm"><b>Version ' + v.revision + ' · ' + PL.clock(v.asOfMin) + ' IST · ' + safe(v.intent) + '</b><br>' + safe(v.reason) + '<br><i>Changes view:</i> ' + safe(v.invalidText) + '</p>').join('') + '</details>' : ''}
 ${decisions.length ? '<h3 class="sep">My decisions</h3><ul class="plist">' + decisions.map(d => line(d, safe(d.decision) + ' — ' + safe(d.reason) + ' · felt ' + safe(d.feel) + ' · checklist: ' + safe(d.agreeChecklist) + ' · version ' + d.revision)).join('') + '</ul>' : ''}
 ${pauses.length ? '<h3 class="sep">Pauses</h3><ul class="plist">' + pauses.map(d => line(d, safe(d.why) + (d.text ? ' — ' + safe(d.text) : ''))).join('') + '</ul>' : ''}
 ${fills.length ? '<h3 class="sep">Paper record <small>(separate from my decisions)</small></h3><ul class="plist">' + fills.map(f => line(f, ({ entry: 'Entry filled', exit: 'Exit', none: 'No fill' })[f.kind] + (f.price != null ? ' at ' + fmt(f.price) : '') + (f.exitKind ? ' · ' + safe(f.exitKind) + ' exit' : '') + (f.note ? ' — ' + safe(f.note) : ''))).join('') + '</ul>' : ''}
 ${(reviews.length || (legacy && legacy.note)) ? '<h3 class="sep">My review <small>(written after, kept apart from the plan)</small></h3>' + (legacy && legacy.note ? '<p class="sm"><b>' + safe(legacy.process || '') + '</b> — ' + safe(legacy.note) + '</p>' : '') + reviews.map(v => '<p class="sm"><b>' + safe(v.process) + '</b> — ' + safe(v.note) + (v.outcome ? '<br><i>What price did:</i> ' + safe(v.outcome) : '') + '</p>').join('') : ''}
 <div class="btw sep"><button class="linky" data-open="${safe(planId)}">${I('map')}View map</button><button class="outline" data-review="${safe(planId)}">${I('pen', 16)}Add review</button></div></section>`;
}
function reflect(key) {
  const { asset: a, date } = plParse(key), ev = plStore.latest(key), legacy = plans.find(v => v.key === key) || {};
  modal('Review my process', `<p class="sm">${safe(markets[a] || '')} · ${dateStr(date)}</p><div class="box"><strong>Original condition</strong>${safe(ev ? ev.reason : legacy.reason)}</div>
 <form id="review" novalidate>${choices('How did the session go?', 'process', ['Followed plan', 'Changed plan', 'Sat out'], '')}
 <label class="field">My review<textarea name="note" rows="3" maxlength="1500" placeholder="What did I do, and why?"></textarea></label>
 <label class="field">What price actually did<textarea name="outcome" rows="2" maxlength="800" placeholder="Kept apart from my plan and my review."></textarea></label>
 <label class="tick"><input type="checkbox" name="promote"> <span>Add this review to my playbook. Only if I tick this.</span></label>
 <p id="reverr" class="err" role="alert" hidden></p><button type="submit" class="primary">Save review</button></form>`);
  $('review').onsubmit = e => {
    e.preventDefault(); const d = Object.fromEntries(new FormData(e.currentTarget));
    if (!d.process || !(d.note || '').trim()) { $('reverr').hidden = false; $('reverr').textContent = 'Choose how it went and write a short review.'; return; }
    const stamp = new Date().toISOString().slice(0, 16), promote = !!d.promote;
    const out = plStore.record('review', key, ev ? ev.revision : 1, { process: d.process, note: d.note.trim(), outcome: (d.outcome || '').trim(), promotedToPlaybook: promote }, stamp);
    if (promote && out.added) { memo = (memo ? memo + '\n\n' : '') + '[' + date + ' ' + (markets[a] || '') + '] ' + d.note.trim(); persist(); }
    closeDlg(); page = 'journal'; render();
  };
}

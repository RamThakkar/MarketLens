// Market now panel: plain facts from today's completed candles, the day's levels and the live price. No model, no advice.
// All wording comes from market-now.js; this file only collects the inputs and draws the result.
let mnShowAll = false;   // the long version is hidden until asked for
function marketNowPanel() {
  if (!real(asset) || !cur || !cur.lines) return '';
  const c = plContext(), n = plNow(), lv = !c.replay && live[FILES[asset]];
  const trend = [['1W', 'Weekly'], ['1D', 'Daily'], ['1H', 'Hourly']].map(([k, v]) => { try { const x = context(cur.frames[k]); return { label: v, structure: x[0], ema: x[1] }; } catch { return null; } }).filter(Boolean);
  const r = MarketNow.build({ name: markets[asset], minutes: c.bars, at: c.at, lines: cur.lines, ltp: lv ? lv.ltp : undefined, prevClose: cur.C, trend, live: !c.replay && !!lv, stale: !!(c.feed && c.feed.stale) });
  const st = r.state === 'OK' ? (c.replay ? 'Replay' : 'Live') : 'Need data';
  const head = `<div class="btw"><h2>${I('wave', 19)}Market now</h2><span class="sm"><b class="mnst ${r.state === 'OK' ? 'ok' : 'nd'}">${st}</b> ${MarketNow.clock(c.at)} IST</span></div>`;
  if (r.state !== 'OK') return `<section class="panel pad mnow" id="mnow" aria-live="polite">${head}${r.notes.map(t => '<p class="sm conf">' + safe(t) + '</p>').join('')}</section>`;
  const S = r.summary, arrow = t => /^Higher/.test(t.structure) ? ['▲', 'up'] : /^Lower/.test(t.structure) ? ['▼', 'down'] : ['●', 'mid'];
  const chips = S.trend.map(t => { const [g, k] = arrow(t); return '<span class="mnchip ' + k + '" title="' + safe(t.structure + ', ' + t.ema.toLowerCase() + ' the 20 EMA') + '">' + t.label + ' ' + g + '</span>'; }).join('');
  const ev = r.events.slice(0, 8);
  const more = mnShowAll ? '<div class="mndetail">' + r.now.map(t => '<p>' + safe(t) + '</p>').join('') + r.notes.map(t => '<p class="sm conf">' + safe(t) + '</p>').join('') +
    (ev.length ? '<h3>Today so far</h3><ul class="mnlist">' + ev.map(e => '<li><time>' + MarketNow.clock(e.at) + '</time><span>' + safe(e.text) + '</span></li>').join('') + '</ul>' : '') + '</div>' : '';
  return `<section class="panel pad mnow" id="mnow" aria-live="polite">${head}
 <p class="mnhead ${S.tone}">${safe(S.headline)}</p>
 <p class="mnwhere">${safe(S.where)}</p>
 <div class="mnrow">${chips}${S.last ? '<span class="mnlast">Latest: ' + safe(S.last) + '</span>' : ''}</div>
 ${more}
 <div class="btw mnfoot"><button class="linky" data-mn="more">${mnShowAll ? 'Hide detail' : 'More detail'}</button><span class="sm">A read of the facts, not advice. Nothing here places an order.</span></div></section>`;
}
function mnRefresh() { if (page !== 'prep' || !$('mnow') || $('dlg').open) return; const h = marketNowPanel(); if (h) $('mnow').outerHTML = h; }
setInterval(mnRefresh, 3000);
document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-mn=more]'); if (b) { mnShowAll = !mnShowAll; mnRefresh(); } });

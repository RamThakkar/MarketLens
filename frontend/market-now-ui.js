// Market now panel: plain facts from today's completed candles, the day's levels and the live price. No model, no advice.
// All wording comes from market-now.js; this file only collects the inputs and draws the result.
let mnShowAll = false;
function marketNowPanel() {
  if (!real(asset) || !cur || !cur.lines) return '';
  const c = plContext(), n = plNow(), lv = !c.replay && live[FILES[asset]];
  const trend = [['1W', 'Weekly'], ['1D', 'Daily'], ['1H', 'Hourly']].map(([k, v]) => { try { const x = context(cur.frames[k]); return { label: v, structure: x[0], ema: x[1] }; } catch { return null; } }).filter(Boolean);
  const r = MarketNow.build({ name: markets[asset], minutes: c.bars, at: c.at, lines: cur.lines, ltp: lv ? lv.ltp : undefined, prevClose: cur.C, trend, live: !c.replay && !!lv, stale: !!(c.feed && c.feed.stale) });
  const ev = mnShowAll ? r.events : r.events.slice(0, 6);
  const st = r.state === 'OK' ? (c.replay ? 'Replay' : 'Live') : 'Need data';
  return `<section class="panel pad mnow" id="mnow" aria-live="polite"><div class="btw"><h2>${I('wave', 19)}Market now</h2><span class="sm"><b class="mnst ${r.state === 'OK' ? 'ok' : 'nd'}">${st}</b> ${MarketNow.clock(c.at)} IST${c.replay ? ' · as of the time chosen in My plan, or the close' : ''}</span></div>
 ${r.now.map(t => '<p>' + safe(t) + '</p>').join('')}
 ${r.notes.map(t => '<p class="sm conf">' + safe(t) + '</p>').join('')}
 ${ev.length ? '<h3>Today so far</h3><ul class="mnlist">' + ev.map(e => '<li><time>' + MarketNow.clock(e.at) + '</time><span>' + safe(e.text) + '</span></li>').join('') + '</ul>' + (r.events.length > 6 ? '<button class="linky" data-mn="more">' + (mnShowAll ? 'Show fewer' : 'Show all ' + r.events.length) + '</button>' : '') : ''}
 <p class="sm foot">Facts from completed candles and the live price. It does not say what to do, and nothing here places an order.</p></section>`;
}
function mnRefresh() { if (page !== 'prep' || !$('mnow') || $('dlg').open) return; const h = marketNowPanel(); if (h) $('mnow').outerHTML = h; }
setInterval(mnRefresh, 3000);
document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-mn=more]'); if (b) { mnShowAll = !mnShowAll; mnRefresh(); } });

'use strict';
const paths={
 map:'M4 3v18h17M8 14l4-5 4 3 5-7',book:'M6 3h14v18H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3ZM3 17q1-2 3-2h14M8 7h8m-8 4h5',rules:'M12 6Q6 3 2 5v14q4-2 10 1 6-3 10-1V5q-4-2-10 1v14',calendar:'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7q0-2 2-2M7 3v4m10-4v4M3 10h18',down:'m6 9 6 6 6-6',pen:'M13 6l5 5M4 20l5-1L21 7q1-1-1-3t-3-1L5 15z',edit:'M12 5H5q-2 0-2 2v12q0 2 2 2h12q2 0 2-2v-7M9 15l4-1 8-8q1-1-1-3t-3-1l-8 9z',
 bank:'M2 9l10-6 10 6H2zm3 3v6m5-6v6m4-6v6m5-6v6M2 21h20',oil:'M12 2C10 7 5 10 5 15a7 7 0 0 0 14 0C19 10 14 7 12 2ZM9 15q0 2 2 3',gold:'M9 4h6l3 6H6zM5 13h5l2 6H2zm9 0h5l3 6H12z',nse:'M5 18V6l14 12V6',coin:'M6 5h9a3.5 3.5 0 0 1 0 7H8m7 0a3.5 3.5 0 0 1 0 7H6M8 5v14M10 2v3m4-3v3m-4 14v3m4-3v3',
 sliders:'M3 6h6m4 0h8M3 18h11m4 0h3M3 12h2m4 0h12M9 4h4v4H9zm-4 6h4v4H5zm9 6h4v4h-4z',expand:'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6',collapse:'M9 3v6H3m12-6v6h6M9 21v-6H3m12 6v-6h6',minus:'M5 12h14',plus:'M5 12h14M12 5v14',close:'M5 5l14 14M5 19 19 5',reset:'M4 11a8 8 0 1 1 2 7M4 5v6h6',copy:'M9 9h12v12H9zM5 15H3V3h12v2',file:'M5 3h10l4 4v14H5zM9 11h6m-6 4h6',check:'M5 12l4 4L20 5',idea:'M9 18h6m-6 3h6M8 15a7 7 0 1 1 8 0',info:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 11v5m0-9v.3',levels:'M3 6h18M3 12h18M3 18h18',wave:'M1 15h5l4-9 4 13 4-9h5',pause:'M9 7v10m6-10v10M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',eye:'M2 12q10-16 20 0-10 16-20 0Zm7 0a3 3 0 1 0 6 0 3 3 0 0 0-6 0'
};
const I=(n,s=18)=>'<svg aria-hidden="true" width="'+s+'" height="'+s+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[n]+'"/></svg>';
const $=id=>document.getElementById(id),safe=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const icon=(name,action,label)=>'<button type="button" class="icon" aria-label="'+label+'" title="'+label+'" data-do="'+action+'">'+I(name)+'</button>';
const COMS=['GOLD','CRUDEOIL'],comPrev={},comInfo={};   // MCX Gold and Crude Oil live prices (cards 3 and 4); their charts stay simulated
let live={},liveAt='',asset=0,when='',page='prep',tf='15m',count=44,ema=true,candles=true,show=true,hidden=new Set,focus='',zoom=false,cross=null,drag=null,yScale=1,yShift=0;
let yAuto={min:0,max:1},loadToken=0;
let all=[],cur=null,plans=[],memo='',storage=true,observer=null,noticeId;
try{plans=JSON.parse(localStorage.getItem('ml-plans')||'[]');memo=localStorage.getItem('ml-memo')||''}catch{storage=false}
const id=()=>asset+'-'+when, getPlan=()=>plans.find(p=>p.key===id());
function persist(){try{localStorage.setItem('ml-plans',JSON.stringify(plans));localStorage.setItem('ml-memo',memo)}catch{storage=false}}
function toast(v){clearTimeout(noticeId);$('toast').textContent=v;$('toast').className='toast show';noticeId=setTimeout(()=>$('toast').className='toast',3500)}
function modal(title,b){$('dlg').innerHTML='<div class="cap btw"><h2 id="modalTitle">'+title+'</h2>'+icon('close','close','Close')+'</div><div class="body">'+b+'</div>';if(!$('dlg').open)$('dlg').showModal();$('dlg').scrollTop=0}
function closeDlg(){$('dlg').close()}
function spark(a,i,up){
 let prices=a.frames['15m'].slice(-30).map(b=>b.ohlc[3]);let min=Math.min(...prices),range=Math.max(...prices)-min||1;
 let ln=prices.map((v,j)=>((100*j/(prices.length-1)).toFixed(1))+','+(32-(v-min)/range*28).toFixed(1)).join(' ');
 let c=up?'#008c74':'#d55460';
 return '<svg class="spark" viewBox="-1 0 102 42" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient x1="0" y1="0" x2="0" y2="1" id="sg'+i+'"><stop stop-color="'+c+'" stop-opacity=".17"/><stop offset="1" stop-color="'+c+'" stop-opacity="0"/></linearGradient></defs><polygon fill="url(#sg'+i+')" points="0,42 '+ln+' 100,42"/><polyline fill="none" points="'+ln+'" stroke="'+c+'" stroke-width="1.7" vector-effect="non-scaling-stroke" stroke-linejoin="round"/></svg>'
}
function card(a,i){
 let code=real(i)?FILES[i]:COMS[i-3],lq=code?live[code]:null,com=!real(i)&&!!lq,lrise=lq?lq.changePercent>=0:a.C>=a.prev,rise=lrise,cl=['#2559ab','#7854bc','#1a7f8e','#a76c00','#344760','#e6790a'][i],bg=['#e1edff','#f0ebff','#dcf3f6','#fff1ca','#e9eef4','#ffeddc'][i];
 return '<button class="asset '+(i===asset?'sel':'')+'" data-asset="'+i+'" aria-pressed="'+(i===asset)+'" aria-label="'+markets[i]+(real(i)?' market data':' sample data')+'"><div class="flex"><div class="symbol" style="--t:'+cl+';--fill:'+bg+'">'+I(['nse','bank','nse','gold','oil','coin'][i],18)+'</div><div class="name">'+markets[i]+'</div><span class="source">'+(real(i)?(a.provisional?'Provisional':'Official'):com?'MCX live':'Sample')+'</span></div><div class="price">'+fmt(lq?lq.ltp:a.C)+'</div><span class="chg '+(lrise?'pos':'neg')+'">'+(lq?signed(lq.ltp-lq.ltp/(1+lq.changePercent/100))+' ('+signed(lq.changePercent)+'%)':signed(a.C-a.prev)+' ('+signed((a.C/a.prev-1)*100)+'%)')+'</span>'+(com?'':spark(a,i,rise))+'</button>'
}
// Update the cards in place. Replacing the button itself (outerHTML) while the mouse is going down on it loses the click,
// which is why a card needed two clicks while live prices were arriving.
function refreshCards(){
 const t=document.createElement('div');
 document.querySelectorAll('.asset').forEach((el,i)=>{
  const c=real(i)?FILES[i]:COMS[i-3];if(!c||!live[c])return;
  t.innerHTML=card(all[i],i);const n=t.firstElementChild;
  for(const sel of ['.source','.price','.chg']){const a=el.querySelector(sel),b=n.querySelector(sel);if(!a||!b)continue;   // edit text and class in place: no element is ever swapped out from under the pointer
   if(a.innerHTML!==b.innerHTML)a.innerHTML=b.innerHTML;if(a.className!==b.className)a.className=b.className}
  const sa=el.querySelector('.spark'),sb=n.querySelector('.spark');if(sa&&sb){if(sa.outerHTML!==sb.outerHTML)sa.replaceWith(sb)}else if(sa&&!sb)sa.remove();else if(sb&&!sa)el.append(sb)
 })
}
function levels(){
 return '<div class="leveltop"><div class="btw"><h2>Key levels</h2>'+icon('sliders','custom','Choose visible levels')+'</div><p class="sm">Visits by approach over the last five sessions</p></div><div class="levelhead"><span>Reference</span><span>Level</span><span title="Price came down to the level from above">Above</span><span title="Price came up to the level from below">Below</span></div>'+
 cur.lines.map(l=>'<button class="levelrow '+(hidden.has(l.id)?'dim':'')+'" data-line="'+l.id+'"><span class="flex"><i class="lmark" style="--t:'+l.color+'"></i>'+l.name+'</span><span class="num">'+fmt(l.value)+''+'</span><span class="count">'+l.visits.filter(v=>v.approach==='above').length+'</span><span class="count">'+l.visits.filter(v=>v.approach==='below').length+'</span></button>').join('')+
 (cur.sr&&cur.sr.length?'<div class="levelhead srh"><span>Historical price action</span><span>Level</span><span>Swings</span><span></span></div>'+cur.sr.map(l=>'<div class="levelrow" title="'+l.formula+'"><span class="flex"><i class="lmark" style="--t:'+l.color+'"></i>'+l.name.split(' (')[0]+'</span><span class="num">'+fmt(l.value)+'</span><span class="count">'+l.touches+'</span><span></span></div>').join(''):'')+
 '<div class="levelactions row"><button class="outline" data-do="copy">'+I('copy',16)+'Copy levels</button><button class="soft" data-do="csv">'+I('file',16)+'Export CSV</button></div>'
}
function frameBtns(){
 return Object.keys(cur.frames).map(k=>'<button data-tf="'+k+'" class="'+(k===tf?'sel':'')+'" aria-pressed="'+(k===tf)+'">'+k+'</button>').join('')
}
function levelsPage(){
 const cols=[0,1,2].map(i=>{const a=all[i];return `<section class="panel pad lv"><div class="btw"><h2>${markets[i]}</h2><span class="badge">${a.provisional?'Provisional':'Official'}</span></div>
 <p class="sm">Previous session ${dateStr(a.date,1)} · close ${fmt(a.C)}</p>
 <table class="lvt"><thead><tr><th>Level</th><th>Price</th></tr></thead><tbody>${a.lines.map(l=>'<tr><td><i class="lmark" style="--t:'+l.color+'"></i>'+l.name+'</td><td class="num">'+fmt(l.value)+'</td></tr>').join('')}</tbody></table></section>`}).join('');
 return `<div class="btw heading"><h1>Levels only</h1><div class="actions">${dateControls()}<button class="outline" data-do="copyall">${I('copy',16)}Copy all</button></div></div>
 <p class="sm" style="margin:6px 0 16px">Highest price first, as you would draw them. No chart. Sensex stays provisional until its daily records come from an official source.</p><div class="lvgrid">${cols}</div>`
}
function dateControls(){
 const min=range?range.first:(db[0]?db[0].day[0][0]:''),max=dates[0]||'';
 return '<label class="date flex">'+I('calendar',17)+'<input type="date" id="pick" aria-label="Prep date" min="'+min+'" max="'+max+'" value="'+when+'"></label><button type="button" class="goBtn" id="go" data-do="go">Go</button>'
}
// A prep date after the last stored session has no candles of its own: show the levels alone on an empty chart
function autoCandles(){candles=true}
// The date whose levels a market shows. After the NSE/BSE close the page moves on to the next trading day, but Gold and Crude
// are still trading until 23:30, so for them "tomorrow" stays today until their own session is over.
function mcxOpen(){const n=new Date(Date.now()+19800000),m=n.getUTCHours()*60+n.getUTCMinutes();return ![0,6].includes(n.getUTCDay())&&m>=540&&m<1415}
function ew(i){return real(i)||!db[i]||!db[i].mcx?when:(when>istToday()&&mcxOpen()?istToday():when)}
function istToday(){return new Date(Date.now()+19800000).toISOString().slice(0,10)}
function nextDay(v){const d=new Date(v+'T00:00Z');d.setUTCDate(d.getUTCDate()+1);return d.toISOString().slice(0,10)}
function busy(on){const l=$('loader');if(l)l.hidden=!on;const g=$('go');if(g){g.disabled=on;g.textContent=on?'Loading…':'Go'}document.body.classList.toggle('loading',on)}
// Any prep date: recent days come from the data already loaded; older ones are fetched from the API and rebuilt as they were that morning.
async function setWhen(v){
 loadToken++;
 if(!v||!/^\d{4}-\d{2}-\d{2}$/.test(v)){toast('Choose a date first');return}
 if(v===when){toast('Already showing '+dateStr(v));return}
 if(dates[0]&&v>dates[0]){toast('The latest prep date is '+dateStr(dates[0]));return}
 busy(true);
 try{
  if(v>=(dates[dates.length-1]||'9')&&dates.includes(v)){if(loadedBefore)await loadData()}
  else await loadData(nextDay(v))
  when=v;autoCandles();all=db.map((_,i)=>calc(i,ew(i)));cur=all[asset];vp=null
 }catch{toast('No data for that date')}
 render();busy(false)
}
function wireDates(){
 const g=$('go'),p=$('pick');
 if(p)p.onkeydown=e=>{if(e.key==='Enter')setWhen(p.value)};
 if(g)g.onclick=()=>setWhen(p.value)
}
// Say why a date shows no candles, instead of leaving an empty chart.
function noDataNote(){
 if(!hasData(asset)||!db[asset])return '';
 const wh=ew(asset);
 if(((db[asset].min||{})[wh]||[]).length)return '';
 if(wh>istToday()&&wh===when&&(real(asset)||!mcxOpen()))return dateStr(wh)+': these levels are worked out from the last completed session. Candles will appear when the market opens.';
 if(!real(asset)){const dw=new Date(wh+'T00:00Z').getUTCDay();return dw===0||dw===6?'Weekend: MCX is closed on '+dateStr(wh)+'. The chart shows the latest sessions; the levels are those that would apply to the next one.':'No minute candles for '+markets[asset]+' on '+dateStr(wh)+'. Angel One keeps only about the last ten days of one-minute candles for a contract, so older dates show the daily record and levels only.'}
 const dow=new Date(when+'T00:00Z').getUTCDay(),name=markets[asset],ex=asset===2?'BSE':'NSE';
 if(dow===0||dow===6)return 'Weekend: the '+ex+' is closed on '+dateStr(when)+'. The chart is empty; the levels are those that would apply to the next session.';
 if(typeof PlanBrief!=='undefined'&&!PlanBrief.tradingDay(FILES[asset],when).ok)return dateStr(when)+' is listed as an exchange holiday, so there are no candles. The levels shown would apply to the next session.';
 if(range&&when<range.first)return 'There is no data for '+name+' before '+dateStr(range.first)+'.';
 if(when===dates[0]&&when>=istToday())return when===istToday()?'The session has not started: no candles yet. Today’s levels are shown ahead of the open.':'';
 return 'No minute candles are saved for '+name+' on '+dateStr(when)+'. Only the daily record and the levels are available for this date.';
}
function showPrep(){
 const plan=getPlan();
 return `<div class="btw heading"><h1>Morning prep</h1><div class="actions">${dateControls()}${typeof briefButton==='function'?briefButton():''}<button class="primary" data-do="plan">${I('pen',17)}${plan?'Review my plan':'Write my plan'}</button></div></div>
 ${noDataNote()?'<div class="notice">'+noDataNote()+'</div>':''}
 ${typeof briefPanel==='function'?briefPanel():''}
 <div class="cards">${all.map(card).join('')}</div>
 ${real(asset)&&cur.provisional?'<div class="notice warn"><b>Provisional levels.</b> Some daily values behind these levels come from minute candles or a typed-in close, not from official records. The last minute is not the official close and the archive can miss a spike, so they can differ from your broker chart. Do not draw them until this says Official.</div>':''}
 ${hasData(asset)&&!real(asset)?'<div class="notice">MCX futures ('+safe(db[asset].contract||'')+'). Candles and levels come from Angel One for this contract; the MCX day runs 09:00 to 23:30, so levels use the whole day. A contract expires, so older days belong to whatever contract Angel One serves as current.</div>':''}
 ${!hasData(asset)?(COMS[asset-3]&&live[COMS[asset-3]]?'<div class="notice">The price on the card is the live MCX futures price ('+safe(comInfo[COMS[asset-3]]||COMS[asset-3])+'). The chart and levels below are still simulated samples: history for this market is not connected yet.</div>':'<div class="notice">Sample only. These are simulated prices on a common example schedule. No market feed is connected.</div>'):''}
 <div class="grid"><section class="panel chartcard" id="chartcard"><div class="charttop btw"><div><h2>${markets[asset]} <span class="badge">${real(asset)?(cur.provisional?'Provisional':'Official')+' daily':hasData(asset)?'MCX futures':'Simulated'} · ${units[asset]}</span></h2><p class="sm">Prev. close <b>${fmt(cur.C)}</b> &nbsp;<span class="${cur.C>=cur.prev?'pos':'neg'}">${signed(cur.C-cur.prev)} (${signed((cur.C/cur.prev-1)*100)}%)</span></p>${planLine()}</div><div class="tools"><div class="seg" id="seg">${frameBtns()}</div>${icon('expand','expand','Expand chart')}</div></div>
 <div class="ind"><button class="flag" data-do="ema" style="color:#3469d4">${I('wave',16)}20 EMA</button><button class="flag" data-do="candles">${I('levels',16)}Candles</button><button class="flag" data-do="levels">${I('levels',16)}Levels</button><span class="spacer"></span>${icon('minus','minus','Zoom out')}${icon('plus','plus','Zoom in')}${icon('reset','reset','Reset view')}</div>
 <div id="view" class="view"><canvas id="plot" aria-label="Price candles. Use the left and right arrow keys to examine values." tabindex="0"></canvas><div id="hint" class="hint" hidden></div></div>
 <div class="lkey" aria-label="Colour code for the level lines">${KEY.map(k=>'<span title="'+k[2]+'"><i style="--t:'+k[0]+';border-top-style:'+k[3]+'"></i><b>'+k[1]+'</b></span>').join('')}</div>
 <div class="btw chartfoot"><span id="range"></span><button data-do="source" class="linky">${I('info',15)}Data notes</button></div></section>
 <section class="panel levels" id="levels">${levels()}</section></div>
 ${typeof marketNowPanel==='function'?marketNowPanel():''}
 ${planPanel()}
 <div class="grid lower"><section class="panel pad"><div class="btw"><h2>Trend context</h2><button class="linky" data-do="trend">${I('info',15)}Method</button></div>
 <div class="contexts">${[['1W','Weekly'],['1D','Daily'],['1H','Hourly']].map(([k,v])=>{let c=context(cur.frames[k]);return '<button data-tf="'+k+'"><small>'+v+'</small><span>'+c[0]+'</span><small>'+c[1]+' 20 EMA</small></button>'}).join('')}</div></section>
 <section class="panel pad coach"><h2>${I('idea',19)}Review prompt</h2><p>${plan?promptFor(plan):'If price bounces, what would convince you the trend has changed?'}</p><button class="linky" data-do="pause">${I('pause',17)}Pause &amp; check</button></section></div>`
}
function render(){
 if(observer)observer.disconnect();document.body.style.overflow='';
 $('nav').innerHTML=[['prep','map','Level map'],['levels','sliders','Levels only'],['journal','book','Journal'],['rules','rules','Playbook']].map(([v,k,title])=>'<button class="'+(v===page?'sel':'')+'" data-page="'+v+'">'+I(k,18)+title+'</button>').join('');
 $('app').innerHTML=page==='prep'?showPrep():page==='levels'?levelsPage():page==='journal'?journal():playbook();
 if(page==='levels')wireDates();
 if(page==='prep'){
  observer=new ResizeObserver(()=>paint());observer.observe($('view'));setChart();
  $('levels').onpointerover=e=>{let b=e.target.closest('[data-line]');if(b&&b.dataset.line!==focus){focus=b.dataset.line;paint()}};
  $('levels').onpointerleave=()=>{focus='';paint()};
  wireDates();
 }
}
function setChart(){
 document.body.style.overflow=zoom?'hidden':'';
 $('seg').innerHTML=frameBtns();
 let b=$('chartcard');b.classList.toggle('zoom',zoom);
 let exp=b.querySelector('[data-do="expand"]');exp.innerHTML=I(zoom?'collapse':'expand');exp.setAttribute('aria-label',zoom?'Restore chart':'Expand chart');
 for(let [name,yes] of [['ema',ema],['candles',candles],['levels',show]]){let t=b.querySelector('[data-do="'+name+'"]');t.classList.toggle('off',!yes);t.setAttribute('aria-pressed',yes)}
 paint()
}
// Viewport state. vp is null until the user pans or zooms (then the default view is computed on every paint); afterwards it holds
// bw (pixels per bar) and ro (empty bars right of the newest bar), n (bar count when it was last drawn).
let hoverId='',vp=null,vpLim={roMin:0,roMax:0,bwMin:.3,bwMax:60},vpNow=null,ptrs=new Map,pinch=null,inertia=0;
function autoVp(full,Wr,timed,wh){
 const N=full.length,n=Math.min(count,N);let extra=1;
 if(timed){
  const per=Math.ceil((real(asset)?375:870)/({'1m':1,'5m':5,'15m':15,'1H':60}[tf]||15)),ed=full[N-1].date;let tail=0;
  for(let k=N-1;k>=Math.max(0,N-n)&&full[k].date===ed;k--)tail++;
  if(ed<wh)extra=Math.max(8,Math.min(n,tail));
  else if(ed===wh&&wh===istToday()){extra=Math.max(0,per-tail);if(!real(asset))extra=Math.min(extra,3)}   // the rest of today's session stays empty, like TradingView
  else extra=0
 }
 return {bw:Wr/(n+extra),ro:extra}
}
// Older intraday candles on demand. The server sends 25 sessions per request; the chart keeps at most MAX_SESSIONS (about six months)
// so memory and redraw time stay small. Daily and weekly bars are loaded in full at the start.
const MAX_SESSIONS=130;let olderBusy=false;
async function loadOlder(){
 const i=asset,d=db[i];
 if(olderBusy||!d||d.noMore||tf==='1D'||tf==='1W')return;
 const keys=Object.keys(d.min).sort();if(!keys.length)return;
 if(!real(i)){d.noMore=true;return}                        // Angel One serves only about ten days of one-minute candles for a contract
 if(keys.length>=MAX_SESSIONS){d.noMore=d.capped=true;return}
 if(range&&keys[0]<=range.first){d.noMore=true;return}
 olderBusy=true;paint();
 try{
  const j=await fetchData(FILES[i],keys[0]);let added=0;
  for(const k of Object.keys(j.min).sort().reverse()){if(d.min[k]||Object.keys(d.min).length>=MAX_SESSIONS)continue;d.min[k]=j.min[k];added++}
  const have=new Set(d.day.map(r=>r[0]));for(const r of j.day)if(!have.has(r[0]))d.day.push(r);d.day.sort((p,q)=>p[0]<q[0]?-1:1);
  if(!added)d.noMore=true;else if(Object.keys(d.min).length>=MAX_SESSIONS)d.capped=true;
  for(const k in levelCache)if(k.startsWith(i+'|'))delete levelCache[k];
  if(added&&db[i]===d){all[i]=calc(i,ew(i));if(i===asset){cur=all[i];if(vp)vp.n=cur.frames[tf].length}}   // the same bars stay on screen: only older ones were added
 }catch{d.noMore=true}
 olderBusy=false;if(i===asset)paint()
}
function stopInertia(){if(inertia){cancelAnimationFrame(inertia);inertia=0}}
function startInertia(v){
 if(!vp||Math.abs(v)<.25)return;let last=performance.now();
 const step=t=>{if(!vp){inertia=0;return}const dt=Math.min(40,t-last);last=t;vp.ro-=v*dt/vp.bw;v*=Math.pow(.93,dt/16);paint();
  inertia=Math.abs(v)>.03&&vp.ro>vpLim.roMin+1e-3&&vp.ro<vpLim.roMax-1e-3?requestAnimationFrame(step):0};
 inertia=requestAnimationFrame(step)
}
// Zoom from the +/- buttons and the keyboard: the newest candle stays put while the live edge is visible, otherwise the centre stays.
function zoomBy(f){
 if(!vpNow)return;stopInertia();vp=vp||{bw:vpNow.bw,ro:vpNow.ro,n:vpNow.N};
 const {bw,ro,N,R,left}=vpNow,bw2=Math.max(vpLim.bwMin,Math.min(vpLim.bwMax,bw*f));
 if(ro>=0){vp.bw=bw2;vp.ro=(ro+.5)*bw/bw2-.5}
 else{const px=(left+R)/2,g=N-1+ro+.5-(R-px)/bw;vp.bw=bw2;vp.ro=(R-px)/bw2-(N-1-g)-.5}
 paint()
}
// The colour code of the level lines. Colour = what the line is, so it can be learned once: red above (resistance, previous high),
// green below (support, previous low), blue = the central pivot range, purple = weekly, grey = previous close, olive = past turning zones.
const dashOf=v=>['PDH','PDL','PDC','R1','S1'].includes(v.id)?[]:v.id.startsWith('SR')?[2,3]:[8,3];   // previous-day lines solid, pivots dense dashes, swing zones dotted
const KEY=[['#c25346','Red · R1, PDH','Resistance 1 and previous high (R1, PDH)','solid'],['#048774','Green · S1, PDL','Support 1 and previous low (S1, PDL)','solid'],['#2f70ce','Blue · TC, CPR, BC','Pivot range: top, central and bottom pivot (TC, CPR, BC)','dashed'],['#7750c9','Purple · WP, PWH, PWL','Weekly: weekly pivot, previous week high and low (WP, PWH, PWL)','dashed'],['#47566c','Grey · PDC','Previous close (PDC)','solid'],['#6f8a3d','Olive · S/R','Historical price-action zones (S/R)','dotted']];
function paint(){
 if(page!=='prep')return;
 let box=$('view'),cv=$('plot'),ctx=cv.getContext('2d'),W=box.clientWidth,H=box.clientHeight,r=Math.min(window.devicePixelRatio||1,2.5),mobile=W<550;
 if(!W||!H)return;
 cv.width=W*r;cv.height=H*r;ctx.scale(r,r);
 const wh=ew(asset),fo=focus||hoverId;
 let full=cur.frames[tf],N=full.length,top=16,base=H-35,right=W-(mobile?94:118),left=10,R=right-12,Wr=R-left;
 if(!N){ctx.fillStyle='#697a91';ctx.font='14px Inter, Arial, sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText('No candles to show for this timeframe and date',W/2,H/2);cv.onpointerdown=cv.onwheel=cv.onpointermove=null;return}
 const timedAll=candles&&show&&!!full[N-1].time&&hasData(asset);
 // Viewport, as in TradingView: bw = pixels per bar, ro = empty bars to the right of the newest bar (negative once scrolled back).
 // Both are continuous, so panning and zooming move smoothly and the chart can be dragged into the empty future area.
 let v=vp?{bw:vp.bw,ro:vp.ro}:autoVp(full,Wr,timedAll,wh);
 if(vp&&vp.n!==N){if(vp.ro<0)v.ro=vp.ro-(N-vp.n);vp.n=N}   // a new candle while scrolled back: the same bars stay on screen
 const bwMax=Math.min(60,Wr/4),bwMin=Math.max(.3,Wr/(N*1.25+30));
 v.bw=Math.max(bwMin,Math.min(bwMax,v.bw));
 const roMin=3-N,roMax=Math.max(0,Wr/v.bw-3);
 v.ro=Math.max(roMin,Math.min(roMax,v.ro));
 if(vp){vp.bw=v.bw;vp.ro=v.ro}
 vpLim={roMin,roMax,bwMin,bwMax};vpNow={bw:v.bw,ro:v.ro,N,R,left};
 const bw=v.bw,ro=v.ro,X=k=>R-(N-1-k+ro+.5)*bw;
 const i0=Math.max(0,Math.min(N-1,Math.ceil(N-1+ro-.5-Wr/bw))),i1=Math.max(i0,Math.min(N-1,Math.floor(N-1+ro+1.5))),n=i1-i0+1,a=full.slice(i0,i1+1),x=k=>X(i0+k);
 // Like a TradingView session-levels study: each session carries its own lines, and the session after the newest candle is drawn empty with its levels.
 // Panning back to the oldest loaded candle fetches the next older chunk (intraday only; daily and weekly already hold everything).
 if(i0<=4&&timedAll&&!olderBusy)loadOlder();
 let timed=timedAll&&!!a[n-1]?.time,sessions=[];
 if(timed){for(let k=0;k<n;k++){const s=sessions.at(-1);if(s&&s.date===a[k].date)s.j1=k;else sessions.push({date:a[k].date,j0:k,j1:k})}}
 let blank=false;
 if(timed&&i1===N-1){const ls=sessions.at(-1);if(end(a).date<wh){blank=true;sessions.push({date:wh,j0:n,j1:n,blank:true,fut:true})}else if(end(a).date===wh)ls.fut=true}
 let vis=cur.lines.filter(v=>!hidden.has(v.id));
 let l=candles?Math.min(...a.map(x=>x.ohlc[2])):Math.min(...vis.map(v=>v.low)),h=candles?Math.max(...a.map(x=>x.ohlc[1])):Math.max(...vis.map(v=>v.high)),extent=h-l||1;
 let min=l-extent*.075,max=h+extent*.08;
 if(show)for(let line of cur.lines){
  if(hidden.has(line.id))continue;
  if(line.high<=h+extent*.14)max=Math.max(max,line.high+extent*.036);
  if(line.low>=l-extent*.14)min=Math.min(min,line.low-extent*.036);
 }
 // Vertical zoom and shift of the price scale (wheel over the price axis, or drag the chart up and down).
 yAuto={min,max};
if(yScale!==1||yShift){const mid=(min+max)/2+yShift,half=(max-min)/2*yScale;min=mid-half;max=mid+half}
 if(drag&&!drag.axis&&drag.fz){const d=yShift-drag.ys;min=drag.fz.min+d;max=drag.fz.max+d}   // while dragging, the price range holds still
 let y=v=>base-(v-min)/(max-min)*(base-top);
 function line(x1,y1,x2,y2,c='#e6ebf1',w=1,d=[]){ctx.beginPath();ctx.setLineDash(d);ctx.strokeStyle=c;ctx.lineWidth=w;ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke();ctx.setLineDash([])}
 function text(v,x0,y0,c='#5c6e84',al='left',size=13,b=false){ctx.textAlign=al;ctx.textBaseline='middle';ctx.fillStyle=c;ctx.font=(b?'bold ':'')+size+'px Inter, Arial, sans-serif';ctx.fillText(v,x0,y0)}
 let srOn=hasData(asset)&&show&&cur.sr?cur.sr:[],lines=[...cur.lines,...srOn].sort((p,q)=>q.value-p.value).filter(v=>show&&!hidden.has(v.id)&&v.high>=min&&v.low<=max),tags=[];
 for(let v of lines){let yp=y(Math.max(min,Math.min(max,v.value)));let ty=Math.max(yp,(end(tags)?.ty??-10)+24);tags.push({v,yp,ty})}
 for(let i=tags.length-1;i>=0;i--)tags[i].ty=Math.min(tags[i].ty,i===tags.length-1?base:tags[i+1].ty-24);
 let rounded=Math.pow(10,Math.floor(Math.log10((max-min)/6))),step=[1,2,2.5,4,5,10].map(m=>m*rounded).find(k=>k>=(max-min)/8);
 for(let p=Math.ceil(min/step)*step;p<=max;p+=step){
  line(left,y(p),right,y(p),'#ecf0f4');if(!tags.some(t=>Math.abs(t.ty-y(p))<22))text(Math.round(p).toLocaleString('en-US'),W-7,y(p),'#697a91','right',mobile?11:13)
 }
 let last=-80,prior='';
 for(let j=0;candles&&j<n;j++){
  let b=a[j],sep=b.time&&prior!==b.date&&(j>0||i0>0);
  if(sep)line(x(j)-bw/2,top,x(j)-bw/2,base,'#c8d1dd',1,[4,4]);
  let tx=sep?x(j)-bw/2:Math.max(x(j),mobile?26:35);
  let nextSep=b.time&&a.slice(j+1,j+1+Math.ceil(61/bw)).find(b1=>b1.date!==b.date);
  if((!nextSep||sep||j===0)&&(sep||tx-last>(mobile?76:94)||j===0)&&tx-last>55&&tx<right-8){
   text((sep||!b.time||j===0)?dateStr(b.date,1):b.time,tx,H-15,sep?'#1c354a':'#62738a','center',mobile?11:13,sep);
   if(!sep)line(tx,top,tx,base,'#f1f3f7');last=tx;
  }prior=b.date
 }
 if(i0===0&&timedAll){   // the left edge of the data: say what is there instead of leaving an unexplained blank
  const ex=X(0)-bw/2;
  if(ex>left+90){const d=db[asset],msg=olderBusy?'Loading older candles…':d&&d.capped?'Six-month intraday limit. Use 1D or 1W for more.':d&&d.noMore?(real(asset)?'No older candles are stored.':'Angel One keeps ~10 days of 1m candles. Use 1D or 1W.'):'';
   if(msg){ctx.fillStyle='#8a99ad';ctx.font='12.5px Inter, Arial, sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';const mw=Math.min(ex-left-20,360);ctx.fillText(msg.length*6.4>mw?msg.slice(0,Math.max(10,Math.floor(mw/6.4)))+'…':msg,(left+ex)/2,top+28)}}
 }
 ctx.save();ctx.beginPath();ctx.rect(left,top-5,right-left,base-top+10);ctx.clip();
 if(sessions.length&&show){
  for(const s of sessions){
   const ls=levelsAt(asset,s.date);if(!ls)continue;
   const x0=X(i0+s.j0)-bw/2,x1=s.fut?right:X(i0+s.j1)+bw/2;
   if(x0>left){line(x0,top,x0,base,'#c8d1dd',1,[4,4]);}
   for(const v of (s===sessions.at(-1)?[...ls,...srOn]:ls)){
    if(hidden.has(v.id))continue;
    if(v.id==='CPR'){ctx.fillStyle='#4182ea17';ctx.fillRect(x0,y(v.high),x1-x0,y(v.low)-y(v.high))}
    ctx.globalAlpha=(fo&&fo!==v.id)?.2:.95;line(x0,y(v.value),x1,y(v.value),v.color,fo===v.id?2.8:1.7,dashOf(v));ctx.globalAlpha=1
   }
  }
  if(blank){const s=sessions.at(-1),sx=Math.max(left,X(i0+s.j0)-bw/2);if(R-sx>70){ctx.restore();ctx.save();text(dateStr(wh,1),(sx+R)/2,H-15,'#1c354a','center',mobile?11:13,true);ctx.restore();ctx.save();ctx.beginPath();ctx.rect(left,top-5,right-left,base-top+10);ctx.clip()}}
 }else for(let {v,yp} of tags){
  if(v.id==='CPR'){ctx.fillStyle='#4182ea17';ctx.fillRect(left,y(v.high),right-left,y(v.low)-y(v.high))}
  ctx.globalAlpha=(fo&&fo!==v.id) ? .2 : .95;line(left,yp,right,yp,v.color,fo===v.id?2.8:1.7,dashOf(v));ctx.globalAlpha=1
 }
 if(ema&&candles){
  ctx.beginPath();ctx.strokeStyle='#4275dd';ctx.lineWidth=1.8;ctx.lineJoin='round';
  a.forEach((b,j)=>ctx.lineTo(x(j),y(b.ema)));ctx.stroke()
 }
 if(candles)a.forEach(({ohlc:[o,hi,lo,c]},j)=>{
  let color=c>=o?'#009883':'#df4657',w=Math.max(1,Math.min(40,bw*.68));
  line(x(j),y(hi),x(j),y(lo),color,bw>7?1.55:1);
  ctx.fillStyle=color;ctx.fillRect(x(j)-w/2,y(Math.max(c,o)),w,Math.max(.9,Math.abs(y(c)-y(o))))
 });
 let lastP=null,lastUp=true;
 if(candles&&full.length){const fb=end(full),lv=live[real(asset)?FILES[asset]:COMS[asset-3]];lastP=(hasData(asset)&&wh===istToday()&&lv&&lv.ltp>0)?lv.ltp:fb.ohlc[3];lastUp=lastP>=fb.ohlc[0]}
 if(lastP!==null&&lastP>=min&&lastP<=max)line(left,y(lastP),right,y(lastP),lastUp?'#009883':'#df4657',1,[1.5,3]);   // thin dotted line at the last price
 ctx.restore();
 for(let {v,ty,yp} of tags){
  line(right,yp,right+6,ty,v.color,1);
  ctx.fillStyle=v.color+(fo===v.id?'29':'13');ctx.beginPath();ctx.roundRect(right+6,ty-10,W-right-9,20,4);ctx.fill();
  text(v.id.startsWith('SR')?'S/R':v.id,right+10,ty,v.color,'left',mobile?10:12,true);text(fmt(v.value),W-7,ty,v.color,'right',mobile?10:12,true)
 }
 if(lastP!==null&&lastP>=min&&lastP<=max){const ly=y(lastP);ctx.fillStyle=lastUp?'#009883':'#df4657';ctx.beginPath();ctx.roundRect(right+1,ly-10,W-right-3,20,3);ctx.fill();text(fmt(lastP),W-7,ly,'#ffffff','right',mobile?11:12,true)}
 if(cross&&cross.x>=left&&cross.x<=right&&cross.y>=top&&cross.y<=base){
  line(left,cross.y,right,cross.y,'#7d8ba0',1,[5,4]);line(cross.x,top,cross.x,base,'#7d8ba0',1,[5,4]);
  const price=min+(base-cross.y)/(base-top)*(max-min);
  ctx.fillStyle='#16202f';ctx.fillRect(right+1,cross.y-11,W-right-3,22);text(fmt(price),W-7,cross.y,'#ffffff','right',mobile?11:12,true);
  const j=Math.round((cross.x-x(0))/bw),lab=j>=0&&j<n?dateStr(a[j].date,1)+(a[j].time?' '+a[j].time:''):(blank&&j>=n?dateStr(wh,1):'');
  if(lab){ctx.font='bold '+(mobile?11:12)+'px Inter, Arial, sans-serif';const w=ctx.measureText(lab).width+16,bx=Math.max(left,Math.min(right-w,cross.x-w/2));ctx.fillStyle='#16202f';ctx.fillRect(bx,base+4,w,22);text(lab,bx+w/2,base+15,'#ffffff','center',mobile?11:12,true)}
 }
 if(hoverId&&cross&&!drag){const t=tags.find(q=>q.v.id===hoverId);if(t){
  const lab=t.v.name+'  '+fmt(t.v.value)+(t.v.id==='CPR'?'  ('+fmt(t.v.low)+' to '+fmt(t.v.high)+')':'');
  ctx.font='bold 12.5px Inter, Arial, sans-serif';const w=ctx.measureText(lab).width+18,bx=Math.max(left,Math.min(right-w,cross.x+14)),by=Math.max(top+4,Math.min(base-26,cross.y-32));
  ctx.fillStyle=t.v.color;ctx.beginPath();ctx.roundRect(bx,by,w,24,5);ctx.fill();text(lab,bx+9,by+12.5,'#ffffff','left',12.5,true)}}
 $('range').textContent=!candles?'Levels for '+dateStr(wh)+' · no price data drawn':dateStr(a[0].date,1)+(end(a).date===a[0].date?'':' – '+dateStr(end(a).date,1))+(blank?' · '+dateStr(wh,1)+' levels ahead':'')+' · '+(end(a).time?'Last bar ':'Last period ')+fmt(end(a).ohlc[3])+(end(a).time?' · IST':'');
 const hint=$('hint');if(hint)hint.hidden=true;
 if(candles&&n){
  const inside=cross&&cross.x>=left&&cross.x<=right&&cross.y>=top&&cross.y<=base;
  const hj=inside?Math.max(0,Math.min(n-1,Math.round((cross.x-x(0))/bw))):n-1,bar=a[hj],[o,hi,lo,c]=bar.ohlc;
  const pc=hj>0?a[hj-1].ohlc[3]:(full[i0-1]?full[i0-1].ohlc[3]:o),chg=c-pc,col=c>=o?'#009883':'#df4657',fs=mobile?11:12.5;
  const parts=[[dateStr(bar.date,1)+(bar.time?' '+bar.time:''),'#4a5d73',true],['O '+fmt(o),col],['H '+fmt(hi),col],['L '+fmt(lo),col],['C '+fmt(c),col],[signed(chg)+' ('+signed(chg/(pc||1)*100)+'%)',col]];
  if(ema&&bar.ema!==undefined)parts.push(['EMA '+fmt(bar.ema),'#3469d4']);
  cv.setAttribute('aria-description',parts.map(p=>p[0]).join(', '));
  const gap=mobile?8:13,rowH=19,maxW=right-left-16;let rows=[[]],rw=0;
  for(const p of parts){ctx.font=(p[2]?'bold ':'')+fs+'px Inter, Arial, sans-serif';const w=ctx.measureText(p[0]).width;if(rw+w>maxW&&rows.at(-1).length){rows.push([]);rw=0}rows.at(-1).push({p,w});rw+=w+gap}
  const lw=Math.max(...rows.map(r=>r.reduce((t,q)=>t+q.w+gap,0)))+4;
  ctx.fillStyle='rgba(255,255,255,.86)';ctx.fillRect(left+2,top-2,Math.min(maxW+12,lw+10),rows.length*rowH+6);
  rows.forEach((r,ri)=>{let lx=left+8;for(const q of r){ctx.font=(q.p[2]?'bold ':'')+fs+'px Inter, Arial, sans-serif';ctx.textAlign='left';ctx.textBaseline='middle';ctx.fillStyle=q.p[1];ctx.fillText(q.p[0],lx,top+8+ri*rowH);lx+=q.w+gap}})
 }
 let pointer=n-1;
 function display(j){pointer=Math.min(n-1,Math.max(0,j));const bar=a[pointer];cross={x:x(pointer),y:cross?cross.y:y(bar.ohlc[3])};paint()}
 cv.style.cursor=drag?'grabbing':'crosshair';
 cv.style.cursor=drag?(drag.axis==='y'?'ns-resize':drag.axis==='x'?'ew-resize':'grabbing'):'crosshair';
 const axisAt=e=>e.offsetX>right?'y':e.offsetY>base?'x':null;
 const anchor=(g,px,bw2)=>{vp.bw=bw2;vp.ro=(R-px)/bw2-(N-1-g)-.5};   // put bar g (a fractional index) at pixel px
 const ensure=()=>{vp=vp||{bw,ro,n:N}};
 cv.onpointerdown=e=>{
  stopInertia();ptrs.set(e.pointerId,{x:e.offsetX,y:e.offsetY});cv.setPointerCapture(e.pointerId);
  if(ptrs.size===2){const [p,q]=[...ptrs.values()];ensure();pinch={d:Math.hypot(p.x-q.x,p.y-q.y)||1,bw,ro,g:N-1+ro+.5-(R-(p.x+q.x)/2)/bw};drag=null;return}
  ensure();
  drag={x:e.offsetX,y:e.offsetY,ro,bw,ys:yShift,sc:yScale,axis:axisAt(e),rng:max-min,fz:{min,max},s:[[performance.now(),e.offsetX]]};
  cv.style.cursor=drag.axis==='y'?'ns-resize':drag.axis==='x'?'ew-resize':'grabbing'
 };
 cv.onpointerup=cv.onpointercancel=e=>{
  ptrs.delete(e.pointerId);if(ptrs.size<2)pinch=null;
  if(drag&&!drag.axis&&drag.s.length>1){const f=drag.s[0],l=drag.s.at(-1),dt=l[0]-f[0];if(dt>0&&dt<160&&performance.now()-l[0]<80)startInertia((l[1]-f[1])/dt)}
  drag=null;cv.style.cursor='crosshair'
 };
 cv.onpointermove=e=>{
  cross={x:e.offsetX,y:e.offsetY};
  {let best=null;if(!drag&&e.offsetX<=right&&e.offsetY<=base)for(const t of tags)if(Math.abs(t.yp-e.offsetY)<=6&&(!best||Math.abs(t.yp-e.offsetY)<Math.abs(best.yp-e.offsetY)))best=t;hoverId=best?best.v.id:''}
  if(ptrs.has(e.pointerId))ptrs.set(e.pointerId,{x:e.offsetX,y:e.offsetY});
  if(pinch&&ptrs.size===2){const [p,q]=[...ptrs.values()],bw2=Math.max(bwMin,Math.min(bwMax,pinch.bw*(Math.hypot(p.x-q.x,p.y-q.y)||1)/pinch.d));anchor(pinch.g,(p.x+q.x)/2,bw2);paint();return}
  cv.style.cursor=drag?(drag.axis==='y'?'ns-resize':drag.axis==='x'?'ew-resize':'grabbing'):(e.offsetX>right?'ns-resize':e.offsetY>base?'ew-resize':'crosshair');
  if(drag){
   if(drag.axis==='y')yScale=Math.max(.15,Math.min(8,drag.sc*Math.exp((e.offsetY-drag.y)*.005)));   // drag the price axis: stretch or squeeze the price scale
   else if(drag.axis==='x'){const bw2=Math.max(bwMin,Math.min(bwMax,drag.bw*Math.exp((e.offsetX-drag.x)*.005)));vp.bw=bw2;vp.ro=(drag.ro+.5)*drag.bw/bw2-.5}   // drag the time axis: stretch or squeeze the bars
   else if(vp){vp.ro=drag.ro-(e.offsetX-drag.x)/drag.bw;yShift=drag.ys+(e.offsetY-drag.y)*drag.rng/(base-top);drag.s.push([performance.now(),e.offsetX]);if(drag.s.length>6)drag.s.shift()}
  }
  paint()
 };
 cv.onpointerleave=cv.onblur=()=>{if(drag||ptrs.size)return;cross=null;hoverId='';paint()};
 cv.ondblclick=e=>{if(e.offsetX>right){yScale=1;yShift=0}else resetCount();paint()};
 // The wheel works like TradingView: over the chart it zooms time (the newest candle stays put while the live edge is on screen,
 // otherwise the candle under the pointer stays under the pointer); shift or sideways scroll pans; over the price axis it zooms the
 // price scale around the price under the pointer. The page does not scroll over the chart.
 cv.onwheel=e=>{e.preventDefault();stopInertia();
  const k=e.deltaMode===1?16:e.deltaMode===2?400:1,dy=Math.max(-300,Math.min(300,e.deltaY*k)),dx=e.deltaX*k;
  if(e.offsetX>right){
   const f=Math.exp(dy*.0016),pr=min+(base-e.offsetY)/(base-top)*(max-min),ns=Math.max(.15,Math.min(8,yScale*f)),kk=ns/yScale;
   const nmin=pr-(pr-min)*kk,nmax=pr+(max-pr)*kk;yShift=(nmin+nmax)/2-(yAuto.min+yAuto.max)/2;yScale=ns;paint();return
  }
  ensure();
  if(e.shiftKey||Math.abs(dx)>Math.abs(dy)){vp.ro=ro+(dx||dy)/bw;paint();return}
  const bw2=Math.max(bwMin,Math.min(bwMax,bw*Math.exp(-dy*(e.ctrlKey?.01:.0016))));
  if(ro>=0){vp.bw=bw2;vp.ro=(ro+.5)*bw/bw2-.5}else anchor(N-1+ro+.5-(R-e.offsetX)/bw,e.offsetX,bw2);
  paint()};
 cv.onkeydown=e=>{if(e.key==='+'||e.key==='='){e.preventDefault();zoomBy(1.25);return}if(e.key==='-'){e.preventDefault();zoomBy(.8);return}if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();display((cross&&cross.x>=left&&cross.x<=right?Math.floor((cross.x-left)/spacing):pointer)+(e.key==='ArrowLeft'?-1:1))}}
}
function promptFor(p){
 if(p.feel==='Anxious'||p.feel==='Rushed')return 'What changed on the chart since you wrote your plan?'
 if(p.bias==='Bearish')return 'What would distinguish a bounce from a change in the downtrend?'
 if(p.bias==='Bullish')return 'Which support would have to fail for you to reconsider your view?'
 return 'Which completed candle would help you resolve the uncertainty?'
}
function choices(title,name,items,v){
 return '<fieldset><legend>'+title+'</legend><div class="choice">'+items.map(t=>'<label><input type="radio" name="'+name+'" value="'+t+'" '+(t===v?'checked':'')+' required><span>'+t+'</span></label>').join('')+'</div></fieldset>'
}
function playbook(){
 return `<div class="narrow"><div class="btw"><h1>My playbook</h1><button data-do="pause" class="outline">${I('pause')}Pause & check</button></div>
 <p style="margin-top:10px">Personal review rules for practice. No setup here has a guaranteed outcome.</p>
 <section class="panel"><h2>Trend first</h2><p>When I see a downtrend, I check the next pullback for rejection. A bounce alone does not change my bias. I treat a countertrend move as a separate scalp idea and can skip it.</p>
 <h3 class="sep">What would confirm a reversal?</h3><p>I look for major support with at most two distinct prior tests and two confirmations. My exact confirmations are still open. A prior visit in the level map only records a touch.</p>
 <h3 class="sep">My chart sequence</h3><p>I start with weekly, daily and hourly structure. Before 10:30 IST I check completed five-minute candles, then one-minute detail. Later I use the 15-minute chart for direction and the five-minute chart for detail.</p>
 <h3 class="sep">When fear shows up</h3><p>I compare the last completed candle with my written invalidation condition. A change in P&amp;L on its own does not change the chart. My risk limit still applies. Sitting out is a valid decision.</p></section>
 <section class="panel"><h2>What I’m learning</h2><form id="memo"><label class="field">Add a rule or an observation to test<textarea name="text" rows="4" maxlength="4000" placeholder="Keep a personal note for later review.">${safe(memo)}</textarea></label><div class="btw" style="margin-top:14px"><small>Stored in this browser</small><button class="primary">Save note</button></div></form></section></div>`
}
function details(code){
 let l=cur.lines.find(v=>v.id===code);
 modal(l.name,`<p class="big" style="color:${l.color}">${fmt(l.value)}</p>${code==='CPR'?'<p>Band '+fmt(l.low)+' – '+fmt(l.high)+' · width '+fmt(l.high-l.low)+'</p>':''}
 <p>${l.formula}</p><div class="box"><strong>Inputs · ${dateStr(cur.date)}</strong><p class="sm">High ${fmt(cur.H)} · Low ${fmt(cur.L)} · Close ${fmt(cur.C)}</p><p class="sm">Daily pivot ${fmt(cur.P)} · Weekly pivot ${fmt(cur.wp)}</p></div>
 <h3 class="sep">${l.visits.length} previous visits in five sessions (${l.visits.filter(v=>v.approach==='above').length} from above, ${l.visits.filter(v=>v.approach==='below').length} from below)</h3><p class="sm">One visit starts when a 15-minute candle touches this price or band. Two whole candles away or a new session reset the count. This compares past prices with the current reference. It does not establish rejection, support strength or probability.</p>
 <p class="sm">${l.visits.map(b=>dateStr(b.date,1)+' '+b.time).join(' · ')}</p><button class="primary" data-toggle="${code}">${hidden.has(code)?'Show level':'Hide level'}</button>`)
}
function source(){
 const d=db[asset],src={NIFTY50:'NSE official daily index files',BANKNIFTY:'NSE official daily index files',SENSEX:'BSE, entered by hand for 21 Dec; earlier days derived from minute candles'}[FILES[asset]]||'';
 modal('About this data',`<p><b>Archive replay, not a live feed.</b> The latest session included is ${dateStr(cur.date)}. The prep date is the next session. Chart times use IST and mark the start of the candle.</p>
 ${real(asset)?`<div class="box"><strong>${markets[asset]}</strong><p>Daily and weekly levels use: ${src}. Intraday candles come from the public Technovus 1-minute archive in your own database. A last minute candle can differ from the official close, so levels never use it.</p>
 ${cur.provisional?'<p><b>Provisional.</b> Some daily values for this instrument come from minute candles and a typed-in close, not an official file. Check them against your Angel One chart.</p>':'<p class="sm">All daily values behind these levels are official records.</p>'}</div>`
 :'<div class="box"><strong>Sample market</strong><p>Gold, crude oil and Bitcoin use synthetic candles. These numbers have no market meaning.</p></div>'}
 <p class="sm" style="margin-top:16px">Live prices need the Angel One connection, which is not connected yet. No AI service, trade signals or orders are used.</p>
 <p class="sm">Intraday bars from <a target="_blank" href="https://github.com/technovusin/nifty50-historical-data" rel="noreferrer">Technovus</a> · <a target="_blank" href="market-data-license.txt">licence</a>.</p>`)
}
function exportFile(name,content,type){
 let link=document.createElement('a');link.download=name;let u=URL.createObjectURL(new Blob([content],{type}));link.href=u;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(u),2000)
}
// Changing the timeframe keeps the view, as TradingView and Angel One do: the same zoom (pixels per bar) and, when the chart was
// scrolled back, the same moment in time at the right edge. Only a view the user has changed is carried over; the price scale fits again.
let anchor=null;
const barKey=(b,end)=>b.date+' '+(b.time||(end?'99:99':'00:00'));
function carryView(next){
 if(!vp||!vpNow||!cur)return null;const old=cur.frames[tf],nf=cur.frames[next];if(!old||!old.length||!nf||!nf.length)return null;
 const {bw,ro,N,R,left}=vpNow;if(N!==old.length)return null;
 if(ro>=0)return {bw,live:true,Wr:R-left};
 // the exact moment is remembered while the view is untouched, so 15m > 1D > 15m returns to the same time of day
 const k=Math.max(0,Math.min(N-1,Math.round(N-1+ro))),key=anchor&&anchor.tf===tf&&anchor.bw===vp.bw&&anchor.ro===vp.ro?anchor.key:barKey(old[k],true);
 return {bw,live:false,key,Wr:R-left}
}
function applyCarry(c){
 const full=cur.frames[tf],N=full.length;if(!N)return;
 if(c.live){const timed=candles&&show&&!!full[N-1].time&&hasData(asset);vp={bw:c.bw,ro:autoVp(full,c.Wr,timed,ew(asset)).ro,n:N};return}
 let k=0;for(let i=0;i<N;i++){if(barKey(full[i],false)<=c.key)k=i;else break}
 vp={bw:c.bw,ro:k-(N-1),n:N};anchor={tf,bw:vp.bw,ro:vp.ro,key:c.key}
}
function resetCount(){yScale=1;yShift=0;count=window.innerWidth<700?(tf==='15m'?25:22):({'1m':28,'5m':36,'15m':44,'1H':32,'1D':42,'1W':32}[tf]);vp=null;stopInertia()}
document.addEventListener('click',async e=>{
 const b=e.target.closest('button');if(!b)return;
 const p=b.dataset,act=p.do;
 if(p.page){page=p.page;zoom=false;focus='';render();window.scrollTo(0,0);return}
 if(p.asset!==undefined){asset=+p.asset;cur=all[asset];focus='';resetCount();let scroll=document.querySelector('.cards').scrollLeft;render();document.querySelector('.cards').scrollLeft=scroll;return}
 if(p.tf){const keep=carryView(p.tf);tf=p.tf;resetCount();if(keep)applyCarry(keep);setChart();if(b.closest('.contexts'))$('chartcard').scrollIntoView({block:'nearest'});return}
 if(p.line){details(p.line);return}
 if(p.toggle){if(hidden.has(p.toggle)){hidden.delete(p.toggle);show=true}else hidden.add(p.toggle);focus='';closeDlg();render();return}
 if(p.review){reflect(p.review);return}
 if(p.open){let note=plans.find(t=>t.key===p.open);when=note.when;asset=note.asset;autoCandles();all=db.map((_,i)=>calc(i,ew(i)));cur=all[asset];page='prep';render();window.scrollTo(0,0);return}
 if(p.change!==undefined){$('reflection').hidden=false;$('reflection').textContent=['Which candle changed your view? Compare its close with the condition you wrote down.','Name the feeling. What evidence has changed since you wrote the plan? Keep your original risk limits in view.','It is fine to leave the decision open. Write one observation you are waiting for.'][+p.change];return}
 if(!act)return;
 switch(act){
 case 'go':break;
 case 'close':closeDlg();break;
 case 'source':source();break;
 case 'pause':pause();break;
 case 'plan':planForm();break;
 case 'trend':modal('Reading trend context','<p>Each row compares the latest two completed bars of that timeframe. Both extremes must rise or both must fall for a directional label. An outside bar breaks both extremes. Other combinations are mixed.</p><p>The closing price is compared with a 20-period exponential moving average. It starts at the first available close and carries across sessions. The hourly view includes the shorter final session bar. Weekly bars exclude the current week.</p><p>Choose a row to inspect that chart. The labels describe the past and do not predict direction.</p>');break;
 case 'expand':zoom=!zoom;setChart();break;
 case 'ema':ema=!ema;setChart();break;
 case 'candles':candles=!candles;setChart();break;
 case 'levels':show=!show;if(show&&hidden.size===cur.lines.length){hidden.clear();render()}else setChart();break;
 case 'plus':zoomBy(1.3);break;
 case 'minus':zoomBy(1/1.3);break;
 case 'reset':resetCount();paint();break;
 case 'custom':modal('Visible levels','<p>Choose which references to draw. Zoom out to see levels beyond the visible prices.</p><form id="choose">'+cur.lines.map(l=>'<label class="tick"><span>'+l.name+'</span><input type="checkbox" name="'+l.id+'" '+(!hidden.has(l.id)&&show?'checked':'')+'></label>').join('')+'<button type="submit" class="primary">Apply to chart</button></form>');$('choose').onsubmit=ev=>{ev.preventDefault();let form=new FormData(ev.currentTarget);hidden=new Set(cur.lines.filter(l=>!form.has(l.id)).map(l=>l.id));show=hidden.size<7;closeDlg();render()};break;
 case 'csv':exportFile(markets[asset]+'-'+when+'-levels.csv','market,date,mode,reference,level,lower,upper,visits_5_sessions\n'+cur.lines.map(l=>[markets[asset],when,hasData(asset)?'market':'simulated',l.name,l.value.toFixed(2),l.low.toFixed(2),l.high.toFixed(2),l.visits.length].join(',')).join('\n'),'text/csv');break;
 case 'copyall':{
  let msg=[0,1,2].map(i=>markets[i]+' · '+when+(all[i].provisional?' (provisional)':'')+'\n'+all[i].lines.map(l=>l.name+'  '+fmt(l.value)).join('\n')).join('\n\n');
  try{await navigator.clipboard.writeText(msg);toast('All levels copied')}catch{modal('Copy levels','<label class="field">Select and copy<textarea id="clip" rows="14" readonly>'+safe(msg)+'</textarea></label>');$('clip').select()}break}
 case 'copy':{
  let msg=[markets[asset]+' · '+when+' · '+(hasData(asset)?'Market data':'Simulated'),...cur.lines.map(l=>l.name+'  '+fmt(l.value)+(l.id==='CPR'?' ('+fmt(l.low)+' to '+fmt(l.high)+')':''))].join('\n');
  try{await navigator.clipboard.writeText(msg);toast('Levels copied')}catch{modal('Copy levels','<label class="field">Select and copy<textarea id="clip" rows="10" readonly>'+safe(msg)+'</textarea></label>');$('clip').select()}break}
 case 'journal':plExport();break;
 }
});
document.addEventListener('submit',e=>{if(e.target.id==='memo'){e.preventDefault();memo=new FormData(e.target).get('text');persist();toast(storage?'Note saved in this browser':'Saved in memory for this tab')}});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&zoom&&!$('dlg').open){zoom=false;setChart()}});
busy(true);loadData().then(()=>{busy(false);when=dates[0];autoCandles();all=db.map((_,i)=>calc(i,ew(i)));cur=all[0];$('feed').textContent='Archive · to '+dateStr(end(db[0].day)[0],1);resetCount();render()})
 .catch(err=>{busy(false);$('app').innerHTML='<div class="panel pad"><h2>Data files not found</h2><p>'+safe(err.message)+'</p><p class="sm">Generate them with <code>export-frontend frontend/data</code> and serve this folder over HTTP.</p></div>'});

// Live prices exist only when the server has Angel One set up. Any failure just leaves the archive values in place.
async function pollLive(){
 try{
  const r=await fetch('api/quotes',{cache:'no-store'});if(!r.ok)throw 0;
  const list=await r.json();let any=false;
  for(const q of list)if(q.ltp!=null&&q.changePercent!=null){live[q.instrument]={ltp:q.ltp,changePercent:q.changePercent};if(q.previousClose!=null)comPrev[q.instrument]=q.previousClose;if(q.contract)comInfo[q.instrument]=q.contract;any=true}
  if(any){liveAt=new Date().toLocaleTimeString('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',second:'2-digit'});const n=new Date(Date.now()+19800000),m=n.getUTCHours()*60+n.getUTCMinutes(),open=![0,6].includes(n.getUTCDay())&&m>=555&&m<=930;$('feed').textContent=(open?'Live · ':'Last price · ')+liveAt+' IST';if(page==='prep'&&all.length){refreshCards();}}
 }catch{live={}}
}
// Gold and Crude Oil: completed minutes from Angel One every 30 seconds while the page shows today (the stream draws the forming minute).
async function pollMcx(){
 if(page!=='prep'||dragging()||!$('loader').hidden)return;
 const day=istToday(),tok=loadToken;if(when<day)return;
 try{let changed=false;for(const ci of [3,4]){if(!db[ci]||!db[ci].mcx)continue;const r=await fetch('api/mcx/'+COMS[ci-3],{cache:'no-store'});if(!r.ok)continue;const j=await r.json();if(loadToken!==tok)return;const rows=j.min[day];if(!rows||!rows.length)continue;const f=db[ci].min[day]||[],keep=f.length&&f.at(-1)[0]>rows.at(-1)[0]?[f.at(-1)]:[];if(f.length!==rows.length+keep.length){db[ci].min[day]=rows.concat(keep);changed=true}}
  if(changed){all=db.map((_,i)=>calc(i,ew(i)));cur=all[asset];if(!real(asset))paint()}}catch{}
}
// A page left open overnight moves on by itself when the date changes: the new morning shows the new day's empty chart with its levels.
// Nothing changes at the close; until midnight the page keeps today's candles and today's levels.
let followDay=istToday();
async function rollover(){
 const t=istToday();if(t===followDay||page!=='prep'||dragging()||!$('loader').hidden)return;
 const was=followDay;followDay=t;
 if(when!==was)return;   // the user is looking at another date: leave it alone
 try{
  await loadData();
  when=dates[0];autoCandles();all=db.map((_,i)=>calc(i,ew(i)));cur=all[asset];vp=null;render();toast('New day. Showing '+dateStr(when)+'.')
 }catch{followDay=was}
}
setInterval(rollover,60000);
setInterval(pollMcx,30000);setTimeout(pollMcx,5000);
setInterval(pollLive,15000);setTimeout(pollLive,2500);

// Today's completed minutes, stored by the server from Angel One. Only while the prep date is today and the market is open.
let liveBars=0;
async function pollCandles(){
 const n=new Date(Date.now()+19800000),m=n.getUTCHours()*60+n.getUTCMinutes();
 if(page!=='prep'||when!==istToday()||[0,6].includes(n.getUTCDay())||m<555||m>945||dragging()||!$('loader').hidden)return;
 const day=when,tok=loadToken;
 try{
  let changed=false;
  for(let i=0;i<3;i++){
   const r=await fetch('api/live/'+FILES[i]+'?date='+day,{cache:'no-store'});if(!r.ok)continue;
   const j=await r.json();if(!j.min.length)continue;
   if(when!==day||loadToken!==tok)return;   // the date changed while this was loading: drop it
   const f=forming[i];if(f&&f[0]>(j.min.at(-1)?.[0]??-1))j.min.push(f);   // keep the minute that is still forming
   if((db[i].min[day]||[]).length!==j.min.length){db[i].min[day]=j.min;changed=true}
  }
  if(changed){all=db.map((_,i)=>calc(i,ew(i)));cur=all[asset];$('feed').textContent='Live · '+new Date().toLocaleTimeString('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit'})+' IST';paint()}
 }catch{}
}
function dragging(){return !!drag}
setInterval(pollCandles,10000);setTimeout(pollCandles,4000);

// Real-time prices and the minute that is still forming, pushed by the server from Angel One's WebSocket (server-sent events).
const forming={};let tickDirty=false,tickAt=0;
function onTick(t){
 if(COMS.includes(t.i)){const pv=comPrev[t.i],ci=3+COMS.indexOf(t.i);if(pv>0)live[t.i]={ltp:t.ltp,changePercent:(t.ltp-pv)/pv*100};
  if(t.m&&db[ci]&&db[ci].mcx&&t.date){const rows=db[ci].min[t.date]||(db[ci].min[t.date]=[]),k=rows.findIndex(r=>r[0]===t.m[0]);if(k>=0)rows[k]=t.m;else{rows.push(t.m);rows.sort((p,q)=>p[0]-q[0])}}
  tickDirty=true;return}
 const i=FILES.indexOf(t.i);if(i<0||!all[i])return;
 const prev=all[i].C;
 live[t.i]={ltp:t.ltp,changePercent:prev?(t.ltp-prev)/prev*100:0};liveAt=new Date().toLocaleTimeString('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',second:'2-digit'});
 if(t.m&&t.date===when&&when===istToday()){
  forming[i]=t.m;
  const rows=db[i].min[when]||(db[i].min[when]=[]),k=rows.findIndex(r=>r[0]===t.m[0]);
  if(k>=0)rows[k]=t.m;else{rows.push(t.m);rows.sort((p,q)=>p[0]-q[0])}
 }
 tickDirty=true;
}
function flushTicks(){
 if(!tickDirty||dragging()||page!=='prep'||!all.length)return;
 tickDirty=false;
 if(when===istToday()||(!real(asset)&&hasData(asset)))all[asset]=calc(asset,ew(asset)),cur=all[asset];
 refreshCards();
 $('feed').textContent='Live · '+liveAt+' IST';
 paint()
}
function startStream(){
 if(!window.EventSource)return;
 const es=new EventSource('api/stream');
 es.onmessage=e=>{try{for(const t of JSON.parse(e.data))onTick(t)}catch{}};   // the browser reconnects by itself after a drop
}
setInterval(flushTicks,500);startStream();

// Browser tab: "MarketLens: 🟢 ▲ 25,439.80". The logo stays. A tab title cannot hold colour, so a green or red dot carries it:
// green when NIFTY 50 is up on the previous close, red when it is down.
let tabLast='';
function tabUpdate(){
 const code=asset<3?FILES[asset]:COMS[asset-3],q=code&&live[code],nm=['NIFTY','Bank NIFTY','Sensex','Gold','Crude'][asset]||'';   // the market selected on screen
 if(!q||!(q.ltp>0)){if(tabLast){document.title='MarketLens · Morning prep';tabLast=''}return}
 const up=q.changePercent>0,down=q.changePercent<0,mark=up?'🟢 ▲':down?'🔴 ▼':'⚪ ●';
 const key=nm+mark+q.ltp.toFixed(2);if(key===tabLast)return;tabLast=key;
 document.title='MarketLens: '+nm+' '+mark+' '+q.ltp.toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
}
setInterval(tabUpdate,1000);

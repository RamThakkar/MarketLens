const markets=['NIFTY 50','Bank NIFTY','Sensex','Gold','Crude Oil','Bitcoin'],units=['NSE index','NSE index','BSE index','INR / 10 g','INR / barrel','USD / BTC'];
const FILES=['NIFTY50','BANKNIFTY','SENSEX'],REAL=FILES.length,real=i=>i<REAL;
const MCX=['GOLD','CRUDEOIL'];   // cards 3 and 4: real Angel One history when the server could read it, otherwise the labelled sample
const hasData=i=>i<REAL||!!(db[i]&&db[i].mcx);
let dates=[],db=[];
const nf=new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const fmt=x=>nf.format(x), end=a=>a[a.length-1], signed=x=>(x<0?'−':'+')+fmt(Math.abs(x));
function dateStr(v,style=0){return new Date(v+'T00:00Z').toLocaleDateString('en-GB',{timeZone:'UTC',day:'numeric',month:'short',...(style===1?{}:{year:'numeric',weekday:'short'})})}
function clock(n){return String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0')}
function monday(day){let x=new Date(day+'T00:00Z');x.setUTCDate(x.getUTCDate()-(x.getUTCDay()+6)%7);return x.toISOString().slice(0,10)}
const aggregate=a=>[a[0][0],Math.max(...a.map(b=>b[1])),Math.min(...a.map(b=>b[2])),end(a)[3]];
// Gold, crude oil and Bitcoin are still seeded demo paths on the NIFTY calendar. They are labelled as samples.
function mock(i,base){
 let seed=[0,0,0,183,2101,240][i],rnd=()=>((seed=(seed*16807)%2147483647)/2147483647),val=[0,0,0,115730,5470,96670][i],min={},day=[];
 for(let [dt] of base.day){
  let o=val*(1+(rnd()-.5)*.006),step=(rnd()-.49)*.019,lo=o,hi=o,arr=[],start=o;
  for(let j=0;j<375;j++){
   let close=start*(1+step/375+(rnd()-.5)*.0013),l=Math.min(start,close)*(1-rnd()*.00022),h=Math.max(start,close)*(1+rnd()*.00022);
   hi=Math.max(hi,h);lo=Math.min(lo,l);if(base.min[dt])arr.push([j,start,h,l,close]);start=close
  }
  val=start;if(arr.length)min[dt]=arr;day.push([dt,o,hi,lo,val,0])
 }return {day,min,flags:{}}
}
// Served by the API when it is running; falls back to the exported files so the page also works from any static host.
async function fetchData(f,before){
 for(const url of before?['api/data/'+f+'?before='+before]:['api/data/'+f,'data/'+f+'.json']){
  try{const r=await fetch(url,{cache:'no-store'});if(r.ok&&(r.headers.get('content-type')||'').includes('json'))return r.json()}catch{}
 }
 throw new Error(f+': no data from the API or from data/'+f+'.json')
}
let range=null,loadedBefore='';
// 15:35 IST on a weekday: the NSE and BSE sessions are over and their last minutes are stored.
function afterClose(){const n=new Date(Date.now()+19800000),m=n.getUTCHours()*60+n.getUTCMinutes();return ![0,6].includes(n.getUTCDay())&&m>=935}
function nextTradingDay(d){
 const x=new Date(d+'T00:00Z');
 for(let k=0;k<12;k++){x.setUTCDate(x.getUTCDate()+1);const s=x.toISOString().slice(0,10);
  if([0,6].includes(x.getUTCDay()))continue;
  if(typeof PlanBrief!=='undefined'&&PlanBrief.tradingDay&&!PlanBrief.tradingDay('NIFTY50',s).ok)continue;
  return s}
 return x.toISOString().slice(0,10)
}
async function loadData(before){
 const real_=await Promise.all(FILES.map(f=>fetchData(f,before)));
 loadedBefore=before||'';for(const k in levelCache)delete levelCache[k];
 const com=await Promise.all(MCX.map(async c=>{try{const r=await fetch('api/mcx/'+c,{cache:'no-store'});if(!r.ok)return null;const j=await r.json();return j.day&&j.day.length>10?j:null}catch{return null}}));
 db=[...real_,...[3,4].map(i=>{const j=com[i-3];if(!j)return mock(i,real_[0]);const b=before||'9999',min={};for(const k in j.min)if(k<b)min[k]=j.min[k];return {day:j.day.filter(d=>d[0]<b),min,flags:{},mcx:true,contract:j.contract}}),mock(5,real_[0])];
 if(!before){
  // The prep date is the next weekday after the last day with an OFFICIAL record. While today's session runs (or before
  // NSE publishes its close) that is still today, so today's candles can build live under today's levels.
  const official=real_[0].day.filter(d=>!d[5]),last=end(official)[0];let nx=new Date(last+'T00:00Z');do nx.setUTCDate(nx.getUTCDate()+1);while([0,6].includes(nx.getUTCDay()));
  // NSE holidays are not modelled yet.
  let next=nx.toISOString().slice(0,10);const any=end(real_[0].day)[0],extraDay=[];
  // After the close the day's own record exists (built from its minutes) even before the official file: the page then moves on to the
  // next trading day, so tomorrow's levels sit to the right of today's candles. Before the close nothing changes.
  if(any===new Date(Date.now()+19800000).toISOString().slice(0,10)&&afterClose()){extraDay.push(any);next=nextTradingDay(any)}
  dates=[next,...extraDay,...official.slice(-5).map(d=>d[0]).reverse()].filter((d,i,a)=>a.indexOf(d)===i);
 }
 if(!range)try{const r=await fetch('api/range',{cache:'no-store'});if(r.ok){const j=await r.json();if(j.first)range=j}}catch{}
}
function buildLevels(day,week){
 const [,H,L,C]=end(day).ohlc;
 const [,high,low,close]=end(week).ohlc;
 const levels=calculateLevels({high:H, low:L, close:C}, {high,low,close});
 const {WP:wp, CPR:{low:bc, pivot:P, high:tc}}=levels;
 const lines=[
 ['R1','Resistance 1',levels.R1,'#c25346','2 × daily pivot − previous low'],
 ['PDH','Previous high',H,'#c25346','Highest price of the previous session'],
 ['WP','Weekly pivot',wp,'#7750c9','Average of the last completed week’s high, low and close'],
 ['PDC','Previous close',C,'#47566c','The close from the daily record'],
 ['TC','Top pivot (TC)',tc,'#2f70ce','Upper edge of the central pivot range: 2 × daily pivot − bottom pivot'],
 ['CPR','Central pivot (P)',P,'#2f70ce','Average of the previous high, low and close. The shaded band runs from the bottom pivot to the top pivot.'],
 ['BC','Bottom pivot (BC)',bc,'#2f70ce','Lower edge of the central pivot range: the midpoint of the previous high and low'],
 ['S1','Support 1',levels.S1,'#048774','2 × daily pivot − previous high'],
 ['PDL','Previous low',L,'#048774','Lowest price of the previous session'],
 ['PWH','Previous week high',high,'#7750c9','Highest price of the last completed week (Monday to Friday)'],
 ['PWL','Previous week low',low,'#7750c9','Lowest price of the last completed week (Monday to Friday)']
 ].map(([id,name,value,color,formula])=>({id,name,value,color,formula,low:id==='CPR'?bc:value,high:id==='CPR'?tc:value})).sort((a,b)=>b.value-a.value);
 return {H,L,C,wp,bc,tc,P,lines}
}
// Levels for any prep date (the previous session and the last completed week before it), used to draw each session's own lines.
const levelCache={};
function levelsAt(asset,when){
 const key=asset+'|'+when;if(levelCache[key]!==undefined)return levelCache[key];
 const days=db[asset].day.filter(d=>d[0]<when).map(d=>({date:d[0],ohlc:d.slice(1,5)}));
 const byWeek={};for(const b of days)(byWeek[monday(b.date)]??=[]).push(b);
 const week=Object.entries(byWeek).filter(([k])=>k<monday(when)).map(([k,v])=>({date:k,ohlc:aggregate(v.map(b=>b.ohlc))}));
 return levelCache[key]=days.length&&week.length?buildLevels(days,week).lines:null
}
// Historical price-action support/resistance: daily swing highs and lows (a bar that is the highest/lowest of the 2 bars on each side)
// from the last 120 sessions before the prep date, merged when within 0.25% of each other. A level needs at least 2 swings.
// This is a description of where price turned before. It says nothing about whether it will turn there again.
function structure(days,close){
 const d=days.slice(-120),K=2,pts=[];
 for(let i=K;i<d.length-K;i++){
  const hi=d[i][2],lo=d[i][3];
  if(d.slice(i-K,i).concat(d.slice(i+1,i+K+1)).every(x=>x[2]<hi))pts.push({p:hi,date:d[i][0],kind:'high'});
  if(d.slice(i-K,i).concat(d.slice(i+1,i+K+1)).every(x=>x[3]>lo))pts.push({p:lo,date:d[i][0],kind:'low'});
 }
 pts.sort((a,b)=>a.p-b.p);const groups=[];
 for(const q of pts){const g=groups.at(-1);if(g&&q.p<=g.sum/g.n*1.0025){g.n++;g.sum+=q.p;g.items.push(q)}else groups.push({n:1,sum:q.p,items:[q]})}
 const zones=groups.filter(g=>g.n>=2).map(g=>({value:Math.round(g.sum/g.n*100)/100,touches:g.n,dates:g.items.map(x=>x.date+' '+x.kind)}));
 const above=zones.filter(z=>z.value>close).sort((a,b)=>a.value-b.value).slice(0,3),below=zones.filter(z=>z.value<=close).sort((a,b)=>b.value-a.value).slice(0,3);
 return [...above,...below].sort((a,b)=>b.value-a.value).map(z=>({id:'SR'+z.value.toFixed(0),name:(z.value>close?'Resistance zone':'Support zone')+' ('+z.touches+' swings)',value:z.value,color:'#6f8a3d',low:z.value,high:z.value,touches:z.touches,dates:z.dates,formula:'Daily swing highs/lows that clustered within 0.25%: '+z.dates.join(', '),visits:[]}))
}
function calc(asset,when){
 let data=db[asset],days=data.day.filter(d=>d[0]<when),date=end(days)[0],day=days.map(d=>({date:d[0],ohlc:d.slice(1,5),time:'',flag:d[5]||0}));
 const intraday=interval=>Object.keys(data.min).filter(k=>k<=when).sort().flatMap(k=>{
  let out=[],buckets=new Map,off=data.mcx?15:0;for(let r of data.min[k]){let g=Math.floor((r[0]+off)/interval);(buckets.get(g)||buckets.set(g,[]).get(g)).push(r)}
  for(let [g,rows] of [...buckets].sort((x,y)=>x[0]-y[0]))out.push({date:k,time:clock(555-off+g*interval),ohlc:[rows[0][1],Math.max(...rows.map(r=>r[2])),Math.min(...rows.map(r=>r[3])),end(rows)[4]]});
  return out
 });
 const byWeek={};for(let b of day)(byWeek[monday(b.date)]??=[]).push(b)
 let week=Object.entries(byWeek).filter(([key])=>key<monday(when)).map(([key,val])=>({date:key,time:'',ohlc:aggregate(val.map(b=>b.ohlc))}));
 let frames={'1m':intraday(1),'5m':intraday(5),'15m':intraday(15),'1H':intraday(60),'1D':day,'1W':week};
 for(let a of Object.values(frames)){
  if(!a.length)continue;let ema=a[0].ohlc[3];for(let b of a){ema+=(b.ohlc[3]-ema)*2/21;b.ema=ema}
 }
 const prev=day.at(-2).ohlc[3];
 const {H,L,C,wp,bc,tc,P,lines}=buildLevels(day,week);
 // Count distinct sessions even if a session has fewer than 25 candles.
 // Levels and visit counts use only sessions before the prep date; the prep date's own candles (if stored) are only drawn.
 const sessions=new Set([...new Set(frames['15m'].map(b=>b.date).filter(d=>d<when))].slice(-5));
 const recent=frames['15m'].filter(b=>sessions.has(b.date));
 for(const line of lines) line.visits=findVisits(recent,line);
 const used=day.filter(b=>b.date===date||(b.date>=week.at(-1).date&&b.date<monday(when))).map(b=>b.flag);
 return {date,frames,H,L,C,prev,wp,bc,tc,P,lines,sr:structure(days,C),asset,when,provisional:Math.max(0,...used)}
}
function context(a){
 let p=a.at(-2).ohlc,q=end(a).ohlc,hi=q[1]>p[1],lo=q[2]<p[2];
 return [hi&&q[2]>p[2]?'Higher highs & lows':lo&&q[1]<p[1]?'Lower highs & lows':hi&&lo?'Outside bar':'Mixed structure',q[3]>end(a).ema?'Above':'Below']
}

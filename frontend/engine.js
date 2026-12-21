const markets=['NIFTY 50','Bank NIFTY','Gold','Crude Oil','Bitcoin'],units=['NSE index','NSE index','INR / 10 g','INR / barrel','USD / BTC'];
const dates=['2026-12-21','2026-12-18','2026-12-17','2026-12-16','2026-12-15','2026-12-14'];
const nf=new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const fmt=x=>nf.format(x), end=a=>a[a.length-1], signed=x=>(x<0?'−':'+')+fmt(Math.abs(x));
function dateStr(v,style=0){return new Date(v+'T00:00Z').toLocaleDateString('en-GB',{timeZone:'UTC',day:'numeric',month:'short',...(style===1?{}:{year:'numeric',weekday:'short'})})}
function clock(n){return String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0')}
function monday(day){let x=new Date(day+'T00:00Z');x.setUTCDate(x.getUTCDate()-(x.getUTCDay()+6)%7);return x.toISOString().slice(0,10)}
const aggregate=a=>[a[0][0],Math.max(...a.map(b=>b[1])),Math.min(...a.map(b=>b[2])),end(a)[3]];
// The non-NIFTY panels use seeded, artificial price paths to demonstrate the interface.
function mock(i){
 let seed=[0,183,2101,240,411][i],rnd=()=>((seed=(seed*16807)%2147483647)/2147483647),val=[0,57309,115730,5470,96670][i],min={},day=[];
 for(let [dt] of HIST.day){
  let o=val*(1+(rnd()-.5)*.006),step=(rnd()-.49)*.019,lo=o,hi=o,arr=[],start=o;
  for(let j=0;j<375;j++){
   let close=start*(1+step/375+(rnd()-.5)*.0013),l=Math.min(start,close)*(1-rnd()*.00022),h=Math.max(start,close)*(1+rnd()*.00022);
   hi=Math.max(hi,h);lo=Math.min(lo,l);if(HIST.min[dt])arr.push([start,h,l,close]);start=close
  }
  val=start;if(arr.length)min[dt]=arr;day.push([dt,o,hi,lo,val])
 }return {day,min}
}
const db=[HIST,...[1,2,3,4].map(mock)];
function calc(asset,when){
 let data=db[asset],days=data.day.filter(d=>d[0]<when),date=end(days)[0],day=days.map(d=>({date:d[0],ohlc:d.slice(1),time:''}));
 const intraday=interval=>Object.keys(data.min).filter(k=>k<when).sort().flatMap(k=>{
  let out=[],a=data.min[k];for(let j=0;j<a.length;j+=interval)out.push({date:k,time:clock(555+j),ohlc:aggregate(a.slice(j,j+interval))});return out
 });
 const byWeek={};for(let b of day)(byWeek[monday(b.date)]??=[]).push(b)
 let week=Object.entries(byWeek).filter(([key])=>key<monday(when)).map(([key,val])=>({date:key,time:'',ohlc:aggregate(val.map(b=>b.ohlc))}));
 let frames={'1m':intraday(1),'5m':intraday(5),'15m':intraday(15),'1H':intraday(60),'1D':day,'1W':week};
 for(let a of Object.values(frames)){
  let ema=a[0].ohlc[3];for(let b of a){ema+=(b.ohlc[3]-ema)*2/21;b.ema=ema}
 }
 const [,H,L,C]=end(day).ohlc,prev=day.at(-2).ohlc[3];
 const [,high,low,close]=end(week).ohlc;
 const levels=calculateLevels({high:H, low:L, close:C}, {high,low,close});
 const {WP:wp, CPR:{low:bc, pivot:P, high:tc}}=levels;
 let lines=[
 ['R1','Resistance 1',levels.R1,'#c25346','2 × daily pivot − previous low'],
 ['PDH','Previous high',H,'#c25346','Highest price of the previous session'],
 ['WP','Weekly pivot',wp,'#7750c9','Average of the last completed week’s high, low and close'],
 ['PDC','Previous close',C,'#47566c','The close from the daily record'],
 ['CPR','Central pivot range',P,'#2f70ce','Prior high, low and close average to the daily pivot. The band runs between the high–low midpoint and its reflection across that pivot.'],
 ['S1','Support 1',levels.S1,'#048774','2 × daily pivot − previous high'],
 ['PDL','Previous low',L,'#048774','Lowest price of the previous session']
 ].map(([id,name,value,color,formula])=>({id,name,value,color,formula,low:id==='CPR'?bc:value,high:id==='CPR'?tc:value})).sort((a,b)=>b.value-a.value);
 // Count distinct sessions even if a session has fewer than 25 candles.
 const sessions=new Set([...new Set(frames['15m'].map(b=>b.date))].slice(-5));
 const recent=frames['15m'].filter(b=>sessions.has(b.date));
 for(const line of lines) line.visits=findVisits(recent,line);
 return {date,frames,H,L,C,prev,wp,bc,tc,P,lines,asset,when}
}
function context(a){
 let p=a.at(-2).ohlc,q=end(a).ohlc,hi=q[1]>p[1],lo=q[2]<p[2];
 return [hi&&q[2]>p[2]?'Higher highs & lows':lo&&q[1]<p[1]?'Lower highs & lows':hi&&lo?'Outside bar':'Mixed structure',q[3]>end(a).ema?'Above':'Below']
}

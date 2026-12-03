export type Valuation = { date: string; total_value: number };
export type ExternalFlow = { date: Date; amount: number };
export type ReturnPoint = { date: string; value: number };
const DAY = 86400000;
function localDay(date: Date) {
  return Date.UTC(date.getFullYear(),date.getMonth(),date.getDate());
}
/**
 * Chain subperiod returns, neutralizing external contributions.
 * Daily closing valuations use end-of-day cash-flow convention. When a
 * valuation is missing on a flow day, use Modified Dietz for that interval;
 * the result is explicitly an estimate, never an exact intraday TWR.
 */
export function buildTimeWeightedReturn(valuations: Valuation[], flows: ExternalFlow[]) {
  const values = new Map<number,number>();
  for (const v of valuations) {
    const time=Date.parse(v.date.slice(0,10));
    if(Number.isFinite(time)&&Number.isFinite(v.total_value)) values.set(time,v.total_value);
  }
  const sorted=[...values.entries()].sort((a,b)=>a[0]-b[0]);
  const events=new Map<number,number>();
  for(const f of flows) {
    const time=localDay(f.date);
    if(Number.isFinite(time)&&Number.isFinite(f.amount)) events.set(time,(events.get(time)??0)-f.amount);
  }
  let factor=1, estimated=false, unavailable=false, gaps=0, measuredIntervals=0;
  let previous: [number,number] | null=null;
  const series:ReturnPoint[]=[];
  for(const [date,value] of sorted) {
    if(!previous) {
      if(value>0) { previous=[date,value]; series.push({date:new Date(date).toISOString().slice(0,10),value:0}); }
      continue;
    }
    const [start,begin]=previous;
    const days=(date-start)/DAY;
    let net=0,weighted=0;
    for(const [time,amount] of events) {
      if(time<=start||time>date) continue;
      net+=amount;
      weighted+=amount*(date-time)/(date-start);
      if(time<date) estimated=true;
    }
    if(days>7) gaps++;
    const denominator=begin+weighted;
    if(denominator<=1e-8||value<0) { unavailable=true; break; }
    const multiplier=1+(value-begin-net)/denominator;
    if(!Number.isFinite(multiplier)||multiplier<0) { unavailable=true; break; }
    factor*=multiplier; measuredIntervals++;
    series.push({date:new Date(date).toISOString().slice(0,10),value:(factor-1)*100});
    previous=[date,value];
    if(value<=1e-8 && date!==sorted[sorted.length-1][0]) { unavailable=true; break; }
  }
  return {series,percent:unavailable||measuredIntervals===0?null:(factor-1)*100,estimated,gaps,unavailable,measuredIntervals};
}

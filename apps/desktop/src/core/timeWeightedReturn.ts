export type Valuation = { date: string; total_value: number };
export type ExternalFlow = { date: Date; amount: number };
export type ReturnPoint = { date: string; value: number };
const DAY = 86400000;
function localDay(date: Date) {
  return Date.UTC(date.getFullYear(),date.getMonth(),date.getDate());
}
/**
 * Chain subperiod returns, neutralizing external contributions.
 * Daily closing valuations assume contributions at the start of the day and
 * withdrawals at the end of the day. When a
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
  const events=new Map<number,{inflow:number;outflow:number}>();
  for(const f of flows) {
    const time=localDay(f.date);
    if(Number.isFinite(time)&&Number.isFinite(f.amount)) {
      const event=events.get(time)??{inflow:0,outflow:0};
      if(f.amount<0)event.inflow-=f.amount;else event.outflow+=f.amount;
      events.set(time,event);
    }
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
    for(const [time,event] of events) {
      if(time<=start||time>date) continue;
      net+=event.inflow-event.outflow;
      // A contribution is available for trading on its booking day.
      // Keep inflows and outflows separate, even when they share a date.
      weighted+=event.inflow*Math.min(1,(date-time+DAY)/(date-start));
      weighted-=event.outflow*(date-time)/(date-start);
      if(days>1) estimated=true;
    }
    if(days>7) {gaps++;estimated=true;}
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

/** Recompute the historical gain ratio from the same external flows as TWR,
 * rather than trusting cached snapshot capital from older versions. */
export function buildGainOnContributions(valuations: Valuation[], flows: ExternalFlow[]): ReturnPoint[] {
  const values=new Map<string,number>();
  for(const v of valuations)if(Number.isFinite(v.total_value)&&Number.isFinite(Date.parse(v.date.slice(0,10))))values.set(v.date.slice(0,10),v.total_value);
  const events=flows.filter(f=>Number.isFinite(f.amount)&&Number.isFinite(localDay(f.date))).map(f=>({day:localDay(f.date),amount:-f.amount})).sort((a,b)=>a.day-b.day);
  let capital=0,index=0;
  const result:ReturnPoint[]=[];
  for(const [date,value] of [...values.entries()].sort((a,b)=>a[0].localeCompare(b[0]))) {
    const day=Date.parse(date);
    while(index<events.length&&events[index].day<=day)capital+=events[index++].amount;
    if(capital>1e-8)result.push({date,value:(value-capital)/capital*100});
  }
  return result;
}

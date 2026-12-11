import { useEffect, useRef } from "react";
import ChartJS, { type ChartDataset, type Plugin } from "chart.js/auto";
import type { Frozen, Projection, Scenario } from "./core/simulatorTypes";
import { precise } from "./ForecastControls";

const hues = { safe:"#109678", bourse:"#3869cb", retirement:"#8862bf", home:"#c37a27", static:"#68829e", debt:"#c45063", net:"#3559b3", effort:"#64748b", a:"#139779", b:"#ca7c32" };
type Props={projection:Projection; frozen:Frozen; scenario:Scenario; dark:boolean; onYear:(year:number)=>void};

export function ForecastChart({projection:p,frozen,scenario:s,dark,onYear}:Props) {
  const canvas=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{
    if(!canvas.current)return;
    const comparison=s.chartMode==="comparison";
    const horizon=comparison ? Math.max(p.totalYears,frozen.A?.totalYears??0,frozen.B?.totalYears??0) : p.totalYears;
    const labels=Array.from({length:horizon+1},(_,i)=>"An "+i);
    const line=(label:string,data:number[],color:string,stack:string,fill=false,dash?:number[]):ChartDataset<"line">=>({
      label,data,borderColor:color,backgroundColor:color+(fill?"33":"18"),stack,fill,
      tension:.22,borderWidth:fill?1.4:2.2,borderDash:dash,pointRadius:0,pointHoverRadius:4,
    });
    let datasets:ChartDataset<"line">[];
    if(comparison) {
      datasets=[line("Scénario actuel",p.series.totalNet,hues.net,"net")];
      if(frozen.A)datasets.push(line("Scénario A",frozen.A.series.totalNet,hues.a,"a",false,[7,4]));
      if(frozen.B)datasets.push(line("Scénario B",frozen.B.series.totalNet,hues.b,"b",false,[4,4]));
    } else {
      datasets=[
        line("Patrimoine net",p.series.totalNet,dark?"#adcbff":hues.net,"net"),
        line("Capital versé",p.series.capitalVerses,hues.effort,"effort",false,[6,4]),
        line("Livrets & fonds euros",p.series.safeNet,hues.safe,"assets",true),
        line("Bourse",p.series.bourseNet,hues.bourse,"assets",true),
        line("PEE & PER",p.series.salRetNet,hues.retirement,"assets",true),
        line("Immobilier simulé",p.series.immoNet,hues.home,"assets",true),
      ];
      if(s.baseline.other+s.baseline.personal+s.baseline.property>0) datasets.push(line("Actifs hors rendement",p.series.staticAssets,hues.static,"assets",true));
      if(s.baseline.debt>0) datasets.push(line("Dettes existantes",p.series.staticLiabilities,hues.debt,"assets",true));
      if(s.showCone) datasets.push(line("Fourchette haute",p.series.totalOpt,hues.a,"high",false,[4,4]),line("Fourchette basse",p.series.totalPess,hues.debt,"low",false,[4,4]));
    }
    const marks:Plugin<"line">={
      id:"atlasForecastMarkers",
      afterDatasetsDraw(chart) {
        const {chartArea,ctx,scales:{x,y}}=chart;
        if(!chartArea||!x||!y)return;
        ctx.save();
        const dashed=(x0:number,y0:number,x1:number,y1:number,color:string) => {
          ctx.beginPath();ctx.setLineDash([4,4]);ctx.strokeStyle=color;ctx.lineWidth=1;ctx.moveTo(x0,y0);ctx.lineTo(x1,y1);ctx.stroke();ctx.setLineDash([]);
        };
        if(s.fire.showLine && p.fire.capitalTarget>0) {
          const yy=y.getPixelForValue(p.fire.capitalTarget);
          if(yy>chartArea.top&&yy<chartArea.bottom) {
            dashed(chartArea.left,yy,chartArea.right,yy,hues.safe);
            ctx.fillStyle=hues.safe;ctx.textAlign="right";ctx.font="600 11px Segoe UI";
            ctx.fillText("Objectif de capital",chartArea.right-6,yy-5);
          }
        }
        if(!comparison) {
          ctx.textAlign="center";ctx.font="600 10px Segoe UI";
          for(const sb of p.stageBoundaries.slice(1).filter(x=>x.startYear<=p.totalYears)){
            const xx=x.getPixelForValue(sb.startYear);
            dashed(xx,chartArea.top,xx,chartArea.bottom,dark?"#4d6583":"#a6b8d2");
            ctx.fillStyle=dark?"#adcbff":"#3559b3";ctx.fillText(String(sb.index+1),xx,chartArea.top+12);
          }
          for(const ev of s.events.filter(e=>e.year>=1 && e.year<=p.totalYears)){
            ctx.beginPath();ctx.fillStyle=ev.type==="immo"?hues.home:ev.type==="inflow"?hues.safe:ev.type==="expense"?hues.debt:hues.bourse;
            ctx.arc(x.getPixelForValue(ev.year),y.getPixelForValue(p.series.totalNet[ev.year]),4.5,0,Math.PI*2);ctx.fill();
          }
        }
        ctx.restore();
      }
    };
    const muted=dark?"#a4b2c5":"#586980";
    const chart=new ChartJS(canvas.current,{
      type:"line",data:{labels,datasets},plugins:[marks],
      options:{
        animation:false,responsive:true,maintainAspectRatio:false,
        interaction:{mode:"index",intersect:false},
        onHover:(_,elements)=>{if(elements.length)onYear(elements[0].index);},
        scales:{x:{ticks:{color:muted,maxTicksLimit:9},grid:{display:false}},y:{
          stacked:!comparison,ticks:{color:muted,maxTicksLimit:6,
            callback(value){return new Intl.NumberFormat("fr-FR",{notation:"compact",maximumFractionDigits:1}).format(Number(value))+" €";}},
          grid:{color:dark?"#2c3b50":"#e7edf4"}}},
        plugins:{
          legend:{position:"bottom",labels:{color:muted,usePointStyle:true,boxWidth:7,padding:12}},
          tooltip:{callbacks:{
            label:c=>c.dataset.label+" : "+precise.format(c.parsed.y??0),
            afterBody(items){return s.events.filter(e=>e.year===items[0]?.dataIndex).map(e=>"• "+e.label);}
          }}
        }
      }
    });
    return ()=>chart.destroy();
  },[p,frozen,s,dark,onYear]);

  return <div className="fc-chart-canvas"><canvas ref={canvas} role="img" aria-label="Courbe de projection du patrimoine; les valeurs exactes sont disponibles dans le curseur d’année."/></div>;
}

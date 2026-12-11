import type { SimulatorFundKey as Fund } from "./simulatorSeed";

export type { Fund };
export type Amounts = Record<Fund, number>;
export type ExtraKey = "other" | "personal" | "property" | "debt";
export type Stage = { name: string; duration: number; allocMode: "eur"|"pct"; monthlyTotal:number; amounts: Amounts; pcts: Amounts };
type EventCore = { id: string; year: number; label: string };
export type EventKind = "immo" | "transfer" | "inflow" | "expense";
export type ForecastEvent = EventCore & (
  | { type:"immo"; immoType:"RP"|"NU"|"LMNP"|"SCPI"; price:number; notaryPct:number; apport:number; apportMode:"auto"|"manual"; apportSources:Amounts; duration:number; rate:number; rent:number; chargesMonthly:number; revalPct:number }
  | { type:"transfer"; source:Fund; target:Fund; amountMode:"eur"|"pct"; amount:number; pct:number }
  | { type:"inflow"; target:Fund; amount:number }
  | { type:"expense"; source:Fund|"cascade"|"allLivrets"; amount:number }
);
export type Example = "achatRp" | "fire4" | "complet";
export type Scenario = {
  initMode:"eur"|"pct"; initTotal:number; initAmounts:Amounts; initPcts:Amounts; baseline:Record<ExtraKey,number>;
  tmi:number; inflationActive:boolean; inflationRate:number; expert:Record<Fund,{rate:number;fee:number}>;
  peeConfig:{abondementPct:number;abondementCapAnnual:number};
  perConfig:{deductEnabled:boolean;deductCapAnnual:number;taxSavingMode:"reinvest"|"reduceEffort";exitTmi:number};
  showCone:boolean; chartMode:"detailed"|"comparison";
  fire:{targetMonthly:number;swr:number;includeImmoRent:boolean;showLine:boolean};
  selectedStageIdx:number; stages:Stage[]; events:ForecastEvent[];
};
export type Projection = {
  totalYears:number; labels:string[];
  series:Record<"capitalVerses"|"safeNet"|"bourseNet"|"salRetNet"|"immoNet"|"staticAssets"|"staticLiabilities"|"totalNet"|"totalPess"|"totalOpt"|"productiveNet"|"fireRenteMonthly",number[]>;
  stageBoundaries:{index:number;name:string;startYear:number;endYear:number;startMonth:number;endMonth:number}[];
  stageSummaries:{name:string;period:string;monthly:number;safe:number;bourse:number;salRet:number;immo:number;total:number}[];
  alertsFlags:{capOverflow:boolean;apportShortfall:string[];expenseShortfall:string[];effortOverflow:boolean;rpUnlockUsed:boolean;transferWarnings:string[]};
  executionLog:{year:number;type:string;label:string;requested?:number;tax:number;net:number;shortfall?:number;details:{id:Fund;gross:number;net:number;tax:number}[]}[];
  finalByFund:Record<Fund|"immo",number>; baseline:Record<ExtraKey,number>;
  liquidity:{avail:number;semi:number;locked:number};
  fire:{capitalTarget:number;productiveFinal:number;renteFinal:number;renteFinFinal:number;renteImmoFinal:number;progressPct:number;crossoverYear:number|null};
  kpis:{finalNet:number;gains:number;effort:number;cagr:number;peeAbondement:number;perTaxSaving:number;fireRenteFinal:number};
};
export type Frozen = Record<"A"|"B", Projection | null>;

import type { Amounts, EventKind, Example, ForecastEvent, Fund, Projection, Scenario, Stage } from "./simulatorTypes";
export const funds: readonly {id:Fund;label:string;cat:"safe"|"bourse"|"salariale"|"retraite";cap:number;color:string;defRate:number;defFee:number}[];
export function createDefaultScenario(): Scenario;
export function createExample(key:Example, base?:Scenario): Scenario;
export function createStage(overrides?:Partial<Omit<Stage,"amounts">> & {amounts?:Partial<Amounts>}): Stage;
export function createEvent(kind:EventKind, overrides?:Partial<ForecastEvent>):ForecastEvent;
export function simulate(config:Scenario):Projection;

import type { OnlineAssetHistoryPoint } from "../lib/tauriApi";

export type Candle = { timestamp: number; open: number; high: number; low: number; close: number };

export function completeCandles(points: readonly OnlineAssetHistoryPoint[]): Candle[] {
  const clean = new Map<number, Candle>();
  for (const { timestamp, open, high, low, close } of points) {
    if (typeof open !== "number" || typeof high !== "number" || typeof low !== "number") continue;
    if (![timestamp, open, high, low, close].every((n) => Number.isFinite(n) && n > 0)) continue;
    if (low > Math.min(open, close) || high < Math.max(open, close) || low > high) continue;
    clean.set(timestamp, { timestamp, open, high, low, close });
  }
  return [...clean.values()].sort((a, b) => a.timestamp - b.timestamp);
}

export function exchangeDay(timestamp: number, timeZone?: string | null): string {
  const date = new Date(timestamp * 1000);
  if (!Number.isFinite(date.getTime())) return "";
  try {
    return new Intl.DateTimeFormat("sv-SE", { timeZone: timeZone || "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

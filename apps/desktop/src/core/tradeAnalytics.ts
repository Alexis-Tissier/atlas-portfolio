import type { DbTransaction, PositionPageRow } from "../lib/tauriApi";

const EPS = 1e-8;

export type Trade = {
  id: string;
  accountId: string;
  account: string;
  securityId: string;
  asset: string;
  ticker: string;
  opened: string;
  closed: string | null;
  invested: number;
  proceeds: number;
  quantity: number;
  remainingCost: number;
  realized: number;
  fees: number;
  buyFees: number;
  currentValue: number | null;
  estimatedOpening: boolean;
  incomplete: boolean;
};

export const tradeKey = (accountId: string, securityId: string) => accountId + "|||" + securityId;

// The API returns descending date/creation order. Reverse first to preserve
// the execution order within a day rather than sorting random transaction IDs.
export function chronologicalTransactions(transactions: DbTransaction[]) {
  return [...transactions].reverse().sort((a, b) => a.date.localeCompare(b.date));
}

export function tradeResult(trade: Trade): number | null {
  if (trade.incomplete || (!trade.closed && trade.currentValue === null)) return null;
  return trade.realized + (trade.closed ? 0 : (trade.currentValue ?? 0) - trade.remainingCost);
}

export function tradeReturn(trade: Trade): number | null {
  const result = tradeResult(trade);
  return result === null || trade.invested <= EPS ? null : result / trade.invested * 100;
}

export function buildTrades(transactions: DbTransaction[], positions: PositionPageRow[], accountIds: Set<string>) {
  const active = new Map<string, Trade>();
  const trades: Trade[] = [];
  let issues = 0;
  function start(t: DbTransaction, key: string): Trade {
    const trade: Trade = {
      id: t.id, accountId: t.account_id!, account: t.account_name ?? "Compte inconnu",
      securityId: t.security_id!, asset: t.security_name ?? "Actif inconnu",
      ticker: t.security_ticker ?? "", opened: t.date, closed: null,
      invested: 0, proceeds: 0, quantity: 0, remainingCost: 0, realized: 0,
      fees: 0, buyFees: 0, currentValue: null, estimatedOpening: false, incomplete: false,
    };
    trades.push(trade);
    active.set(key, trade);
    return trade;
  }
  for (const t of chronologicalTransactions(transactions)) {
    if (!t.account_id || !accountIds.has(t.account_id) || !["buy", "sell", "opening_position"].includes(t.transaction_type)) continue;
    if (!t.security_id) { issues++; continue; }
    const key = tradeKey(t.account_id, t.security_id);
    const q = Number(t.quantity ?? 0), price = Number(t.price ?? 0), fee = Number(t.fees ?? 0);
    if (!Number.isFinite(q) || !Number.isFinite(price) || !Number.isFinite(fee) || price <= 0 || Math.abs(q) <= EPS || fee < 0 || (q < 0 && t.transaction_type !== "opening_position")) { issues++; continue; }
    const trade = active.get(key) ?? start(t, key);
    if (t.transaction_type === "opening_position") trade.estimatedOpening = true;
    if (t.transaction_type === "buy" || (t.transaction_type === "opening_position" && q > 0)) {
      const cost = q * price + (t.transaction_type === "buy" ? fee : 0);
      trade.invested += cost;
      trade.remainingCost += cost;
      trade.quantity += q;
      if (t.transaction_type === "buy") { trade.fees += fee; trade.buyFees += fee; }
      continue;
    }
    if (t.transaction_type === "opening_position") {
      // A quantity correction is not a sale. Its effect on the lifetime
      // return is ambiguous, so never present this cycle as a verified trade.
      const removed = Math.min(-q, trade.quantity);
      if (trade.quantity > EPS) trade.remainingCost *= 1 - removed / trade.quantity;
      trade.quantity -= removed;
      trade.incomplete = true;
      issues++;
    } else {
      const sold = Math.min(q, trade.quantity);
      trade.proceeds += q * price - fee;
      trade.fees += fee;
      if (q > trade.quantity + EPS || trade.incomplete) {
        trade.incomplete = true;
        issues++;
        // Missing purchase history: do not treat unknown cost as zero.
        if (trade.quantity > EPS) trade.remainingCost *= 1 - sold / trade.quantity;
      } else {
        const cost = trade.remainingCost * sold / trade.quantity;
        trade.remainingCost -= cost;
        trade.realized += q * price - fee - cost;
      }
      trade.quantity -= sold;
    }
    if (trade.quantity <= EPS) {
      trade.quantity = 0;
      trade.remainingCost = 0;
      trade.closed = t.date;
      active.delete(key);
    }
  }
  for (const p of positions) {
    if (!accountIds.has(p.account_id) || p.quantity <= EPS) continue;
    const key = tradeKey(p.account_id, p.security_id);
    const trade = active.get(key);
    if (trade) {
      if (Math.abs(trade.quantity - p.quantity) > EPS * Math.max(1, p.quantity) || Math.abs(trade.remainingCost - p.cost) > 0.02) {
        trade.incomplete = true;
        issues++;
      }
      trade.currentValue = p.current_price > 0 && Number.isFinite(p.value) ? p.value : null;
      active.delete(key);
    } else {
      issues++;
      trades.push({
        id: "position-" + p.position_id, accountId: p.account_id, account: p.account_name,
        securityId: p.security_id, asset: p.security_name, ticker: p.ticker,
        opened: "", closed: null, invested: p.cost, proceeds: 0, quantity: p.quantity,
        remainingCost: p.cost, realized: 0, fees: 0, buyFees: 0, currentValue: p.value,
        estimatedOpening: true, incomplete: true,
      });
    }
  }
  for (const trade of active.values()) { trade.incomplete = true; issues++; }
  return { trades, issues };
}

export function summarizeTrades(trades: Trade[]) {
  const closed = trades.filter(t => t.closed !== null);
  const verified = closed.filter(t => tradeReturn(t) !== null);
  const gains = verified.map(t => tradeResult(t)!);
  const winners = gains.filter(g => g > EPS);
  const losers = gains.filter(g => g < -EPS);
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
  const mean = (values: number[]) => values.length ? sum(values) / values.length : null;
  const grossWins = sum(winners), grossLosses = -sum(losers);
  const capital = sum(verified.map(t => t.invested));
  const duration = verified.map(t => (Date.parse(t.closed!) - Date.parse(t.opened)) / 86400000).filter(Number.isFinite);
  return {
    closed: closed.length, open: trades.length - closed.length, verified: verified.length,
    incomplete: trades.filter(t => t.incomplete).length,
    winRate: verified.length ? winners.length / verified.length * 100 : null,
    winners: winners.length, losers: losers.length, flat: verified.length - winners.length - losers.length,
    avgReturn: mean(verified.map(t => tradeReturn(t)!)), avgInvested: mean(verified.map(t => t.invested)),
    avgGain: mean(gains), avgWin: mean(winners), avgLoss: mean(losers), avgDays: mean(duration),
    profitFactor: grossLosses > EPS ? grossWins / grossLosses : null,
    weightedReturn: capital > EPS ? sum(gains) / capital * 100 : null,
    totalGain: sum(gains),
    weightedReturnBeforeFees: capital - sum(verified.map(t => t.buyFees)) > EPS ? (sum(gains) + sum(verified.map(t => t.fees))) / (capital - sum(verified.map(t => t.buyFees))) * 100 : null,
    totalInvested: capital, closedFees: sum(verified.map(t => t.fees)),
    best: verified.length ? Math.max(...verified.map(t => tradeReturn(t)!)) : null,
    worst: verified.length ? Math.min(...verified.map(t => tradeReturn(t)!)) : null,
  };
}

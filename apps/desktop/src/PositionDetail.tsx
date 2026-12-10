import { useEffect, useMemo, useRef, useState } from "react";
import { completeCandles, exchangeDay } from "./core/assetCandles";
import { lookupOnlineAssetHistory, type DbSecurity, type DbTransaction, type OnlineAssetHistory, type PositionPageRow } from "./lib/tauriApi";
import "./PositionDetail.css";

const periods = ["1M", "6M", "1A"] as const;
type Period = typeof periods[number];
const quantityFormat = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 8 });
const percentFormat = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2, signDisplay: "exceptZero" });
const tradeLabel = (t: DbTransaction) => t.transaction_type === "buy" ? "Achat" : "Vente";
const europeanDate = (date: string) => date ? date.slice(0, 10).split("-").reverse().join("/") : "—";

function money(value: number | null, currency: string, privateMode = false): string {
  if (value === null || !Number.isFinite(value)) return "—";
  if (privateMode) return "••••";
  try { return new Intl.NumberFormat("fr-FR", { style: "currency", currency, maximumFractionDigits: 4 }).format(value); }
  catch { return `${quantityFormat.format(value)} ${currency}`.trim(); }
}

function CandleChart({ history, trades, privateMode, costBasis }: { history: OnlineAssetHistory; trades: DbTransaction[]; privateMode: boolean; costBasis: number }) {
  const candles = useMemo(() => completeCandles(history.points), [history.points]);
  const days = useMemo(() => candles.map((candle) => exchangeDay(candle.timestamp, history.exchange_timezone)), [candles, history.exchange_timezone]);
  const byDay = useMemo(() => {
    const grouped = new Map<string, DbTransaction[]>();
    for (const trade of trades) {
      const day = trade.date.slice(0, 10);
      grouped.set(day, [...(grouped.get(day) ?? []), trade]);
    }
    return grouped;
  }, [trades]);
  const [picked, setPicked] = useState<number | null>(null);
  if (!candles.length) return <p className="muted" role="status">Les données disponibles pour ce titre ne permettent pas d’afficher de bougies.</p>;
  const w = 860, h = 256, left = 20, right = 95, top = 23, bottom = 36;
  const min = Math.min(...candles.map((candle) => candle.low));
  const max = Math.max(...candles.map((candle) => candle.high));
  const range = max - min || max * 0.02;
  const low = Math.max(0, min - range * 0.1);
  const high = max + range * 0.1;
  const step = (w - left - right) / candles.length;
  const x = (n: number) => left + (n + 0.5) * step;
  const y = (value: number) => h - bottom - (value - low) / (high - low) * (h - bottom - top);
  const bodyWidth = Math.max(0.7, Math.min(20, step * 0.7));
  const index = Math.max(0, Math.min(candles.length - 1, picked ?? candles.length - 1));
  const selected = candles[index];
  const selectedTrades = byDay.get(days[index]) ?? [];
  const currency = history.currency;
  const showCostBasis = !privateMode && currency === "EUR" && costBasis > 0 && costBasis >= low && costBasis <= high;
  const ticks = [...new Set([0, ...[1, 2, 3].map((n) => Math.round(n * (candles.length - 1) / 4)), candles.length - 1])];
  return <div className="asset-candles" data-candle-count={candles.length}>
    <div className="asset-candle-readout" aria-label="Données de la séance">
      <strong>{europeanDate(days[index])}</strong>
      <span>Ouverture {money(selected.open, currency, privateMode)}</span>
      <span>Plus haut {money(selected.high, currency, privateMode)}</span>
      <span>Plus bas {money(selected.low, currency, privateMode)}</span>
      <span>Clôture {money(selected.close, currency, privateMode)}</span>
    </div>
    <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Cours en bougies journalières, utiliser les flèches pour changer de séance" tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === "Home" || event.key === "End") {
          event.preventDefault();
          setPicked(event.key === "Home" ? 0 : event.key === "End" ? candles.length - 1 : Math.max(0, Math.min(candles.length - 1, index + (event.key === "ArrowLeft" ? -1 : 1))));
        }
      }}
      onPointerMove={(event) => {
        const svg = event.currentTarget;
        const matrix = svg.getScreenCTM();
        if (!matrix) return;
        const point = svg.createSVGPoint();
        point.x = event.clientX; point.y = event.clientY;
        const offset = point.matrixTransform(matrix.inverse()).x;
        setPicked(Math.max(0, Math.min(candles.length - 1, Math.floor((offset - left) / step))));
      }}>
      {[0, 1, 2, 3, 4].map((n) => {
        const value = low + (high - low) * n / 4;
        return <g key={n}><line className="asset-candle-grid" x1={left} x2={w-right} y1={y(value)} y2={y(value)} />
          <text x={w-right+10} y={y(value)+4}>{privateMode ? "•••" : quantityFormat.format(Math.round(value * 100) / 100)}</text></g>;
      })}
      {showCostBasis ? <g><line className="asset-candle-cost" x1={left} x2={w-right} y1={y(costBasis)} y2={y(costBasis)} />
        <text className="asset-candle-cost-label" x={left + 3} y={y(costBasis) - 4}>PRU actuel</text></g> : null}
      <line className="asset-candle-crosshair" x1={x(index)} x2={x(index)} y1={top} y2={h-bottom}/>
      {candles.map((candle, n) => {
        const tradesOnDay = byDay.get(days[n]) ?? [];
        return <g key={candle.timestamp} className={candle.close >= candle.open ? "asset-candle-up" : "asset-candle-down"}>
          <line x1={x(n)} x2={x(n)} y1={y(candle.high)} y2={y(candle.low)} />
          <rect x={x(n)-bodyWidth/2} y={y(Math.max(candle.open,candle.close))} width={bodyWidth} height={Math.max(1,Math.abs(y(candle.open)-y(candle.close)))}/>
          {!privateMode && tradesOnDay.some((trade) => trade.transaction_type === "buy") ? <circle className="asset-marker-buy" cx={x(n)} cy={y(candle.low)+7} r={3.5}><title>Achat</title></circle> : null}
          {!privateMode && tradesOnDay.some((trade) => trade.transaction_type === "sell") ? <circle className="asset-marker-sell" cx={x(n)} cy={y(candle.high)-7} r={3.5}><title>Vente</title></circle> : null}
        </g>;
      })}
      {ticks.map((n) => <text key={n} x={x(n)} y={h-13} textAnchor={n === 0 ? "start" : n === candles.length-1 ? "end" : "middle"}>{europeanDate(days[n])}</text>)}
    </svg>
    {selectedTrades.length > 0 && !privateMode ? <div className="asset-candle-readout">{selectedTrades.map((trade) => <span key={trade.id}>{tradeLabel(trade)} · {trade.quantity === null ? "—" : quantityFormat.format(trade.quantity)} à {money(trade.price, "EUR")} · frais {money(trade.fees, "EUR")}</span>)}</div> : null}
    <p className="muted asset-chart-details">{history.source === "demo" ? "Données de démonstration" : "Yahoo Finance"} · Bougies journalières{currency ? ` · ${currency}` : ""}{!privateMode && trades.length > 0 ? <> · <span className="asset-buy-label">● Achats</span> <span className="asset-sell-label">● Ventes</span> (repères à la date)</> : null}</p>
  </div>;
}

export default function PositionDetail({ position, security, transactions, privateMode, onClose }: {
  position: PositionPageRow;
  security?: DbSecurity;
  transactions: DbTransaction[];
  privateMode: boolean;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [period, setPeriod] = useState<Period>("6M");
  const [retry, setRetry] = useState(0);
  const [history, setHistory] = useState<OnlineAssetHistory | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const trades = useMemo(() => transactions
    .filter((trade) => trade.security_id === position.security_id && trade.account_id === position.account_id && (trade.transaction_type === "buy" || trade.transaction_type === "sell"))
    .sort((a, b) => b.date.localeCompare(a.date)), [position.security_id, position.account_id, transactions]);

  useEffect(() => {
    const element = dialog.current;
    const previouslyFocused = document.activeElement;
    if (element && !element.open) element.showModal();
    return () => {
      if (element?.open) element.close();
      if (previouslyFocused instanceof HTMLElement && previouslyFocused.isConnected) previouslyFocused.focus();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setStatus("loading");
    setHistory(null);
    void lookupOnlineAssetHistory(position.ticker, period).then(
      (data) => { if (!cancelled) { setHistory(data); setStatus("ready"); } },
      () => { if (!cancelled) setStatus("error"); },
    );
    return () => { cancelled = true; };
  }, [period, position.ticker, retry]);

  return <dialog ref={dialog} className="asset-detail" aria-labelledby="asset-detail-title"
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    onClick={(event) => { if (event.target === event.currentTarget) {
      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onClose();
    } }}>
    <header className="asset-detail-header">
      <div><h2 id="asset-detail-title">{position.security_name}</h2>
      <p className="muted">{[position.ticker, security?.isin, position.asset_class, position.account_name].filter(Boolean).join(" · ")}</p></div>
      <button type="button" className="secondary-action" onClick={onClose}>Fermer</button>
    </header>
    <section className="asset-detail-market" aria-labelledby="asset-market-title">
      <div className="asset-detail-toolbar"><h3 id="asset-market-title">Cours du titre</h3>
        <div className="atlas-period-switch" role="group" aria-label="Période du cours">
          {periods.map((option) => <button key={option} type="button" className={period === option ? "active" : ""} aria-pressed={period === option} onClick={() => { if (option !== period) { setStatus("loading"); setPeriod(option); } }}>{option}</button>)}
        </div>
      </div>
      {status === "loading" ? <p className="muted" role="status">Chargement des bougies…</p> : null}
      {status === "error" ? <div role="status"><p className="muted">Graphique indisponible pour le moment. Les données de ta position restent disponibles.</p><button className="secondary-action" type="button" onClick={() => setRetry((value) => value + 1)}>Réessayer</button></div> : null}
      {status === "ready" && history ? <CandleChart key={period} history={history} trades={trades} privateMode={privateMode} costBasis={position.average_price} /> : null}
    </section>
    <section aria-labelledby="asset-position-title">
      <h3 id="asset-position-title">Ta position · {position.account_name}</h3>
      <dl className="asset-detail-stats">
        <div><dt>Quantité</dt><dd>{privateMode ? "••••" : quantityFormat.format(position.quantity)}</dd></div>
        <div><dt>PRU</dt><dd>{money(position.average_price, "EUR", privateMode)}</dd></div>
        <div><dt>Cours Atlas</dt><dd>{money(position.current_price, "EUR", privateMode)}</dd></div>
        <div><dt>Valeur</dt><dd>{money(position.value, "EUR", privateMode)}</dd></div>
        <div><dt>Prix de revient total</dt><dd>{money(position.cost, "EUR", privateMode)}</dd></div>
        <div><dt>Performance latente</dt><dd className={position.performance_amount >= 0 ? "positive" : "negative"}>{money(position.performance_amount, "EUR", privateMode)}{!privateMode ? ` (${percentFormat.format(position.performance_percent)} %)` : ""}</dd></div>
      </dl>
      {position.price_date || position.price_warning ? <p className="muted">{position.price_date ? `Cours Atlas du ${europeanDate(position.price_date)}. ` : ""}{position.price_warning ?? ""}</p> : null}
    </section>
    <section aria-labelledby="asset-trades-title">
      <h3 id="asset-trades-title">Achats et ventes · {trades.length}</h3>
      {trades.length ? <div className="asset-trades-scroll"><table className="transactions-table">
        <thead><tr><th>Date</th><th>Type</th><th>Quantité</th><th>Cours d’exécution</th><th>Frais</th></tr></thead>
        <tbody>{trades.map((trade) => <tr key={trade.id}><td>{europeanDate(trade.date)}</td><td>{tradeLabel(trade)}</td>
          <td>{privateMode ? "••••" : trade.quantity === null ? "—" : quantityFormat.format(trade.quantity)}</td><td>{money(trade.price, "EUR", privateMode)}</td><td>{money(trade.fees, "EUR", privateMode)}</td></tr>)}</tbody>
      </table></div> : <p className="muted">Aucun achat ou vente enregistré pour ce titre sur ce compte.</p>}
    </section>
  </dialog>;
}

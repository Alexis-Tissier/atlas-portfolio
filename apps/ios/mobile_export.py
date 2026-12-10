"""Read-only mobile projection of the Atlas SQLite ledger."""
from collections import defaultdict
from datetime import date
import math
from functools import lru_cache
import re
import unicodedata


def norm(value):
    stripped = unicodedata.normalize("NFD", value or "")
    return " ".join("".join(c for c in stripped if not unicodedata.combining(c)).upper().split())


def classify(operation, budget):
    merchant = norm(operation.get("merchant"))
    m = next((m for m in budget.get("merchants", []) if norm(m.get("key")) == merchant), {})
    combined = norm((operation.get("merchant") or "") + " " + (operation.get("detail") or ""))
    r = next((r for r in budget.get("rules", []) if norm(r.get("keyword")) and norm(r.get("keyword")) in combined), {})
    init_category = operation.get("initialCategory") or ""
    init_nature = operation.get("initialNature") or ""
    override = operation.get("categoryOverride")
    explicit = operation.get("natureOverride")
    amount = operation["amountCents"]
    livret = norm(operation.get("counterparty")) == "LIVRET A" or re.search(r"\bLIVRET A\b", norm(" ".join((operation.get(k) or "") for k in ("merchant", "detail", "bankSubcategory", "initialCategory", "categoryOverride"))))
    if livret:
        return "Virements internes", "Transfert", False
    category = override or m.get("category") or (init_category if init_category != "À vérifier" else "") or r.get("category") or "À vérifier"
    nature = explicit or m.get("nature") or (init_nature if init_nature != "À vérifier" else "") or r.get("nature") or "À vérifier"
    if override and not explicit and category not in ("Épargne", "Virements internes", "À vérifier") and nature in ("Épargne", "Transfert"):
        nature = "Variable" if amount < 0 else "Remboursement"
    if not explicit:
        if category == "Épargne":
            nature = "Épargne"
        elif category == "Virements internes":
            nature = "Transfert"
        elif amount > 0 and category in ("Salaire", "Aides", "Autres revenus"):
            nature = "Revenu"
        elif amount > 0 and category != "À vérifier" and nature not in ("Hors budget", "Revenu"):
            nature = "Remboursement"
    review = category == "À vérifier" or nature == "À vérifier" or (not override and not explicit and bool(m) and m.get("confidence") != "Fiable")
    return category, nature, review


def day(value):
    try:
        return date.fromisoformat(value[:10])
    except (ValueError, TypeError):
        return None


def xirr(flows):
    flows = [(d, amount) for d, amount in flows if d and abs(amount) > 1e-8]
    if len(flows) < 2 or not (any(a > 0 for _, a in flows) and any(a < 0 for _, a in flows)):
        return None
    start, end = min(d for d, _ in flows), max(d for d, _ in flows)
    if start == end:
        return None
    values = [((d - start).days / 365, amount) for d, amount in flows]
    def npv(rate):
        return sum(amount * math.exp(-t * rate) for t, amount in values)
    brackets = [(-6, -2), (-2, -1), (-1, -.4), (-.4, 0), (0, .4), (.4, 1), (1, 2), (2, 6)]
    roots = []
    for lo, hi in brackets:
        a, b = npv(lo), npv(hi)
        if abs(a) < 1e-8: roots.append(lo)
        if a * b >= 0: continue
        for _ in range(75):
            m = (lo + hi) / 2
            c = npv(m)
            if a * c <= 0: hi = m
            else: lo, a = m, c
        roots.append((lo + hi) / 2)
    if abs(npv(6)) < 1e-8: roots.append(6)
    return 100 * math.expm1(roots[0]) if len(roots) == 1 else None


def twr(valuations, flows):
    snapshots = sorted({d: p["value"] for p in valuations if (d := day(p["date"])) is not None}.items())
    grouped = defaultdict(lambda: [0., 0.])
    for d, amount in flows:
        if d:
            grouped[d][amount < 0] += abs(amount)
    events = sorted(grouped.items())
    points, factor, index, prev = [], 1., 0, None
    for d, value in snapshots:
        if prev is None:
            if value > 0:
                prev = (d, value)
                points.append({"date": d.isoformat(), "value": 0.})
            continue
        start, beginning = prev
        elapsed = (d - start).days
        net = weighted = 0.
        while index < len(events) and events[index][0] <= d:
            e, (entered, exited) = events[index]
            if e > start:
                net += entered - exited
                after = (d - e).days
                weighted += entered * min(1., (after + 1) / elapsed) - exited * after / elapsed
            index += 1
        den = beginning + weighted
        if den <= 1e-8 or value < 0: return None, points
        multiplier = 1 + (value - beginning - net) / den
        if multiplier < 0 or not math.isfinite(factor * multiplier): return None, points
        factor *= multiplier
        points.append({"date": d.isoformat(), "value": (factor - 1) * 100})
        prev = (d, value)
        if value <= 1e-8 and d != snapshots[-1][0]: return None, points
    return ((factor - 1) * 100 if len(points) > 1 else None), points


def ledger(scope, positions, accounts, trades, history, as_of, realized_by_account):
    deposits = withdrawals = opening = dividends = fees = standalone = 0.
    flows = []
    for t in trades:
        d, n, kind, a = day(t["date"]), t["amount"], t["type"], t["account"]
        f, to = t["from"], t["to"]
        signed = 0.
        if kind == "deposit" and (to or a) in scope:
            signed = n
        elif kind == "withdrawal" and (f or a) in scope:
            signed = -n
        elif kind == "transfer" and ((f in scope) != (to in scope)):
            signed = n if to in scope else -n
        elif kind == "opening_cash" and a in scope:
            opening += n
            flows.append((d, n))
        elif kind == "opening_position" and a in scope:
            cost = (t["quantity"] or 0.) * (t["price"] or 0.)
            opening += cost
            flows.append((d, cost))
        elif kind == "dividend" and (a or to) in scope:
            dividends += n
        elif kind == "fee" and (a or f) in scope:
            standalone += abs(n)
        elif kind in ("buy", "sell") and a in scope:
            fees += abs(t["fees"])
        if signed:
            deposits += max(0., signed)
            withdrawals -= min(0., signed)
            flows.append((d, signed))
    value = sum(a["cash"] for a in accounts if a["id"] in scope) + sum(p["quantity"] * p["price"] for p in positions if p["account"] in scope)
    unrealized = sum(p["quantity"] * (p["price"] - p["average"]) for p in positions if p["account"] in scope)
    capital = opening + deposits - withdrawals
    # The desktop includes today's actual closing portfolio value in its TWR.
    today = as_of[:10]
    valuations = [*history, {"date": today, "value": value}]
    timeweighted, points = twr(valuations, flows)
    estimated_dates = {p["date"] for p in valuations if p.get("reconstructed")}
    for p in points:
        if p["date"] in estimated_dates:
            p["reconstructed"] = True
    daily, by_day = 0., defaultdict(float)
    for d, v in flows:
        if d:
            by_day[d] += v
    combined = sorted(by_day.items())
    flow_history, gain_history = [], []
    for d, v in combined:
        daily += v
        flow_history.append(dict(date=d.isoformat(), value=daily))
    daily, j = 0., 0
    for d, v in sorted({p["date"]: p["value"] for p in valuations}.items()):
        current = day(d)
        if current is None: continue
        while j < len(combined) and combined[j][0] <= current:
            daily += combined[j][1]
            j += 1
        if daily > 1e-8:
            gain_history.append(dict(date=d, value=100 * (v - daily) / daily, reconstructed=d in estimated_dates))
    return dict(deposits=deposits, withdrawals=withdrawals, opening=opening,
                realized=sum(realized_by_account[a] for a in scope), unrealized=unrealized, dividends=dividends,
                fees=fees+standalone, standaloneFees=standalone, totalGain=value-capital, capital=capital, value=value,
                twr=timeweighted, xirr=xirr([(d, -v) for d, v in flows] + ([(day(as_of), value)] if value > 0 else [])),
                flowAdjustedHistory=points, contributionsHistory=flow_history, gainsHistory=gain_history)


def cycles(trades):
    positions, results = {}, []
    realized = defaultdict(float)
    for t in trades:
        k, q, p, a, sec = t["type"], t["quantity"] or 0., t["price"] or 0., t["account"], t["security"]
        if not a or not sec or q <= 0 or k not in ("opening_position", "buy", "sell"):
            continue
        key = (a, sec)
        pos = positions.setdefault(key, dict(quantity=0., average=0., matched=0., proceeds=0., invalid=False))
        if k != "sell":
            old_q = pos["quantity"]
            pos["quantity"] += q
            pos["average"] = (pos["average"]*old_q + p*q + (abs(t["fees"]) if k == "buy" else 0.)) / pos["quantity"]
        elif q <= pos["quantity"] + 1e-7:
            cost = pos["average"] * q
            proceeds = p*q - abs(t["fees"])
            pos["matched"] += cost
            pos["proceeds"] += proceeds
            pos["quantity"] -= q
            realized[a] += proceeds - cost
            if pos["quantity"] < 1e-7:
                if not pos["invalid"]:
                    results.append(dict(id=t["id"], date=t["date"], account=a, security=sec,
                                        name=t["name"] or "Actif", ticker=t["ticker"] or "",
                                        cost=pos["matched"], proceeds=pos["proceeds"]))
                del positions[key]
        else:
            pos["invalid"] = True
    return list(reversed(results)), realized


# Mirrors the v0.1.19 desktop recovery in reconstructed_history / fill_missing_history.
# Work on the read-only SQLite copy; only recorded EUR quotes can fill absent dates.
HISTORY_SQL = """
    WITH RECURSIVE
    cash_events AS (
      SELECT date, COALESCE(to_account_id, account_id) AS account_id, amount AS delta FROM transactions WHERE type='deposit'
      UNION ALL SELECT date, COALESCE(from_account_id, account_id), -amount FROM transactions WHERE type='withdrawal'
      UNION ALL SELECT date, from_account_id, -amount FROM transactions WHERE type='transfer'
      UNION ALL SELECT date, to_account_id, amount FROM transactions WHERE type='transfer'
      UNION ALL SELECT date, account_id, amount FROM transactions WHERE type='opening_cash'
      UNION ALL SELECT date, COALESCE(account_id,to_account_id), amount FROM transactions WHERE type='dividend'
      UNION ALL SELECT date, COALESCE(account_id,from_account_id), -amount FROM transactions WHERE type='fee'
      UNION ALL SELECT date, account_id, -(quantity*price+fees) FROM transactions WHERE type='buy'
      UNION ALL SELECT date, account_id, quantity*price-fees FROM transactions WHERE type='sell'
    ),
    capital_events AS (
      SELECT date, COALESCE(to_account_id,account_id) AS account_id, amount AS delta FROM transactions WHERE type='deposit'
      UNION ALL SELECT date, COALESCE(from_account_id,account_id), -amount FROM transactions WHERE type='withdrawal'
      UNION ALL SELECT date, from_account_id, -amount FROM transactions WHERE type='transfer'
      UNION ALL SELECT date, to_account_id, amount FROM transactions WHERE type='transfer'
      UNION ALL SELECT date, account_id, amount FROM transactions WHERE type='opening_cash'
      UNION ALL SELECT date, account_id, quantity*price FROM transactions WHERE type='opening_position'
    ),
    quantity_events AS (
      SELECT date, account_id, security_id, CASE WHEN type='sell' THEN -quantity ELSE quantity END AS delta
      FROM transactions WHERE type IN ('buy','sell','opening_position')
    ),
    keys AS (
      SELECT account_id,security_id FROM positions
      UNION SELECT account_id,security_id FROM quantity_events WHERE account_id IS NOT NULL AND security_id IS NOT NULL
    ),
    valid_accounts AS (
      SELECT a.id FROM accounts a
      WHERE ABS(a.cash_balance-COALESCE((SELECT SUM(c.delta) FROM cash_events c WHERE c.account_id=a.id),0))<=0.02
      AND NOT EXISTS (
        SELECT 1 FROM keys k WHERE k.account_id=a.id AND
        ABS(COALESCE((SELECT SUM(q.delta) FROM quantity_events q WHERE q.account_id=k.account_id AND q.security_id=k.security_id),0)
        -COALESCE((SELECT SUM(p.quantity) FROM positions p WHERE p.account_id=k.account_id AND p.security_id=k.security_id),0))>0.000001
      )
      AND NOT EXISTS (
        SELECT 1 FROM transactions t WHERE t.account_id=a.id AND t.type IN ('buy','sell','opening_position')
        AND (t.security_id IS NULL OR t.quantity IS NULL OR t.price IS NULL)
      )
    ),
    dates(date) AS (
      SELECT MIN(date) FROM transactions WHERE date<date(?1)
      UNION ALL SELECT date(date,'+1 day') FROM dates
      WHERE date IS NOT NULL AND date<date(?1,'-1 day')
    ),
    holdings AS (
      SELECT d.date,k.account_id,k.security_id,
        COALESCE((SELECT SUM(q.delta) FROM quantity_events q WHERE q.account_id=k.account_id AND q.security_id=k.security_id AND q.date<=d.date),0) AS qty
      FROM dates d CROSS JOIN keys k JOIN valid_accounts a ON a.id=k.account_id
    ),
    valued AS (
      SELECT h.date,h.account_id,h.qty,
        (SELECT p.close_price FROM prices p WHERE p.security_id=h.security_id AND p.date<=h.date
          AND p.date>=date(h.date,'-4 days') AND p.close_price>0 AND p.currency='EUR'
          ORDER BY p.date DESC,p.created_at DESC,p.id DESC LIMIT 1) AS quote
      FROM holdings h WHERE ABS(h.qty)>0.000001
    ),
    asset_totals AS (
      SELECT date,account_id,SUM(qty*quote) AS value,
        SUM(CASE WHEN quote IS NULL OR qty<0 THEN 1 ELSE 0 END) AS missing
      FROM valued GROUP BY date,account_id
    )
    SELECT d.date,a.id,
      COALESCE((SELECT SUM(c.delta) FROM cash_events c WHERE c.account_id=a.id AND c.date<=d.date),0)+COALESCE(v.value,0),
      COALESCE((SELECT SUM(c.delta) FROM capital_events c WHERE c.account_id=a.id AND c.date<=d.date),0)
    FROM dates d CROSS JOIN valid_accounts a LEFT JOIN asset_totals v ON v.date=d.date AND v.account_id=a.id
    WHERE COALESCE(v.missing,0)=0
    ORDER BY d.date,a.id
    """
LEGACY_FX_SQL = """SELECT DISTINCT t.account_id
      FROM transactions t JOIN securities s ON s.id=t.security_id
      WHERE t.account_id IS NOT NULL AND t.date<=?1
        AND EXISTS(SELECT 1 FROM prices p WHERE p.security_id=s.id AND p.currency<>'EUR' AND p.date<=?1)
        AND NOT EXISTS(SELECT 1 FROM prices p WHERE p.security_id=s.id AND p.source IN ('yahoo_fx','yahoo') AND p.currency='EUR' AND p.date<=?1)
      GROUP BY t.account_id,t.security_id
      HAVING SUM(CASE WHEN t.type='sell' THEN -COALESCE(t.quantity,0) WHEN t.type IN ('buy','opening_position') THEN COALESCE(t.quantity,0) ELSE 0 END)>0.000001"""

def recovered_histories(db, accounts, recorded_home, recorded_accounts, today):
    account_ids = {a["id"] for a in accounts}
    included = {a["id"] for a in accounts if a["included"]}
    rows_by_day = defaultdict(dict)
    for d, account, value, capital in db.execute(HISTORY_SQL, (today,)):
        if d and value is not None and capital is not None and math.isfinite(value) and math.isfinite(capital):
            rows_by_day[d][account] = (value, capital)

    @lru_cache(maxsize=None)
    def unsafe(d):
        return {r[0] for r in db.execute(LEGACY_FX_SQL, (d,))}

    def aggregate_snapshots(scope):
        if not scope:
            return []
        per_day = defaultdict(dict)
        for a in scope:
            for p in recorded_accounts.get(a, []):
                per_day[p["date"]][a] = p["value"]
        return [dict(date=d, value=sum(entries.values())) for d, entries in per_day.items()
                if len(entries) == len(scope) and all(math.isfinite(v) for v in entries.values())]

    def fill(scope, observed):
        if not scope:
            return []
        latest = {p["date"]: p for p in observed if not (unsafe(p["date"]) & scope)}
        for d, items in rows_by_day.items():
            if d in latest or not scope.issubset(items):
                continue
            value = sum(items[a][0] for a in scope)
            capital = sum(items[a][1] for a in scope)
            if not (math.isfinite(value) and math.isfinite(capital)) or (abs(value) < 1e-6 and abs(capital) < 1e-6):
                continue
            latest[d] = dict(date=d, value=value, reconstructed=True)
        return [latest[d] for d in sorted(latest)]

    home = fill(included, recorded_home)
    scopes = {a: fill({a}, recorded_accounts.get(a, [])) for a in account_ids}
    scopes[""] = fill(account_ids, aggregate_snapshots(account_ids))
    return home, scopes

def extras(db, accounts, positions, history, as_of):
    tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    assets = []
    if "personal_vehicles" in tables:
        has_exclusions = "personal_vehicle_exclusions" in tables
        join, inc = (" LEFT JOIN personal_vehicle_exclusions e ON e.vehicle_id=v.id", "e.vehicle_id IS NULL") if has_exclusions else ("", "1")
        for i, n, v, d, include in db.execute("SELECT v.id,v.name,v.estimated_cents,v.valued_on,"+inc+" FROM personal_vehicles v"+join+" ORDER BY v.name"):
            assets.append(dict(id=f"v{i}", name=n, kind="Véhicule", date=d, estimate=v/100, debt=0, included=bool(include)))
    if "personal_properties" in tables:
        for i, n, v, m, d, include in db.execute("SELECT id,name,estimated_cents,mortgage_cents,valued_on,include_in_net_worth FROM personal_properties ORDER BY name"):
            assets.append(dict(id=f"p{i}", name=n, kind="Immobilier", date=d, estimate=v/100, debt=m/100, included=bool(include)))
    keys = ("id","date","type","account","from","to","security","name","ticker","quantity","price","amount","fees")
    trades = [dict(zip(keys, row)) for row in db.execute("""
        SELECT t.id,t.date,t.type,t.account_id,t.from_account_id,t.to_account_id,t.security_id,
        s.name,s.ticker,t.quantity,t.price,t.amount,t.fees
        FROM transactions t LEFT JOIN securities s ON s.id=t.security_id ORDER BY t.date,t.created_at,t.id
    """)]
    closed, realized = cycles(trades)
    backs = defaultdict(list)
    if "account_snapshots" in tables:
        for a, d, value in db.execute("SELECT account_id,date,total_value FROM account_snapshots ORDER BY date"):
            backs[a].append(dict(date=d, value=value))
    scopes = {a["id"] for a in accounts}
    home, per_scope = recovered_histories(db, accounts, history, backs, as_of[:10])
    history[:] = home
    performance = {"": ledger(scopes, positions, accounts, trades, per_scope[""], as_of, realized)}
    performance.update({a["id"]: ledger({a["id"]}, positions, accounts, trades, per_scope[a["id"]], as_of, realized) for a in accounts})
    quote_symbols = {}
    if "price_update_status" in tables:
        for sec, symbol in db.execute("SELECT security_id,used_symbol FROM price_update_status WHERE provider LIKE 'yahoo%' AND length(used_symbol)>0"):
            quote_symbols[sec] = symbol
    for sec, ticker in db.execute("SELECT id,ticker FROM securities"):
        if re.fullmatch(r"[A-Za-z0-9^_-]+\.[A-Za-z]{1,6}|\^?[A-Z0-9]{1,12}-EUR", ticker):
            quote_symbols.setdefault(sec, ticker)
    return dict(assets=assets, trades=list(reversed(trades)), closed=closed,
                accountHistory=per_scope, performance=performance, quoteSymbols=quote_symbols)

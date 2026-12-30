import PortfolioSimulatorPage from "./PortfolioSimulatorPage";
import MobileSyncCard from "./MobileSyncCard";
import { Fragment, FormEvent, memo, useCallback, useEffect, useMemo, useState, useRef } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import "./App.css";
import "./Signature.css";
import "./AtlasDesign.css";
import {favoritesKey,collapsedKey,sanitizeFavorites,moveFavorite,toggleFavorite} from "./core/navigationPreferences";
import BudgetPage from "./BudgetPage";
import PersonalAssetsCard from "./PersonalAssetsCard";
import PositionDetail from "./PositionDetail";
import InfoHelp from "./InfoHelp";
import { readPurchaseAccountPreference, resolvePurchaseAccount, savePurchaseAccountPreference } from "./core/purchaseAccountPreference";
import { personalAssetsTotal, type PersonalProperty, type Vehicle } from "./core/personalAssets";
import { buildTimeWeightedReturn, buildGainOnContributions } from "./core/timeWeightedReturn";
import { buildTrades, chronologicalTransactions, summarizeTrades, tradeKey, tradeResult, tradeReturn, type Trade } from "./core/tradeAnalytics";
import SectorAllocationCard from "./SectorAllocationCard";
import { monthlyContribution } from "./mocks/mockPortfolio";
import { formatEuro, getAllocationRows, getPositionRows, getPortfolioSummary } from "./core/portfolioCalculations";
import {
  backfillPortfolioHistory,
  getUsdEurRate,
  type FxRate,
  type HistoryBackfillSummary,
  createAccount,
  createCashTransaction,
  createSecurity,
  createSecurityFromOnlineResult,
  createTradeTransaction,
  createOpeningPositionAdjustments,
  createOpeningCashAdjustments,
  deleteTransaction,
  getAccounts,
  getDashboardData,
  getScopedDashboardData,
  getPositionsPage,
  getSecurities,
  getTransactions,
  importTransactionsBatch,
  searchOnlineAssets,
  lookupOnlineAssetHistory,
  lookupOnlineAssetQuote,
  updateAccount,
  updateTransaction,
  updateOpenPositionPrices,
  type DashboardData,
  type DbAccount,
  type DbSecurity,
  type DbTransaction,
  type NewAccountInput,
  type NewCashTransaction,
  type NewSecurityInput,
  type NewTradeTransaction,
  type UpdateAccountInput,
  type UpdateTransactionInput,
  type PriceUpdateSummary,
  type PositionPageRow,
  type OnlineAssetSearchResult,
  type OnlineAssetHistory,
} from "./lib/tauriApi";

const nav = [
  "Portefeuille",
  "Positions",
  "Transactions",
  "Répartition",
  "Performance",
  "Budget",
  "Recommandations",
  "Prévisionnel",
  "Journal",
  "Importer / Exporter",
  "Paramètres",
];

type TransactionFormType = "deposit" | "withdrawal" | "transfer" | "buy" | "sell" | "dividend" | "fee";
type CashTransactionType = "deposit" | "withdrawal" | "transfer" | "dividend" | "fee";
type MarketChartPeriod = "1M" | "6M" | "1A" | "5A" | "MAX";


const supportedAssetClasses: NewSecurityInput["asset_class"][] = [
  "ETF",
  "Actions",
  "Fonds",
  "Obligations",
  "Monétaire",
  "Immobilier",
  "Matières premières",
  "Crypto",
  "Cash",
  "Autre",
];

type MissingAssetReference = {
  key: string;
  name: string;
  ticker: string;
  isin: string;
  assetClass: NewSecurityInput["asset_class"];
  currency: string;
  currentPrice: number;
};

const marketChartPeriods: MarketChartPeriod[] = ["1M", "6M", "1A", "5A", "MAX"];

type PortfolioSettings = {
  targetEtfPercent: number;
  targetActionsPercent: number;
  targetCryptoPercent: number;
  targetCashPercent: number;
  maxLineWeightPercent: number;
  defaultMonthlyContribution: number;
  defaultAnnualReturnPercent: number;
};

const defaultPortfolioSettings: PortfolioSettings = {
  targetEtfPercent: 40,
  targetActionsPercent: 45,
  targetCryptoPercent: 10,
  targetCashPercent: 5,
  maxLineWeightPercent: 20,
  defaultMonthlyContribution: monthlyContribution.amount,
  defaultAnnualReturnPercent: 6,
};

const portfolioScopeStorageKey = "portfolio.scopeAccountIds";

function readPortfolioScope(): string[] | null {
  try {
    const rawValue = window.localStorage.getItem(portfolioScopeStorageKey);

    if (!rawValue) return null;

    const parsedValue = JSON.parse(rawValue);

    if (!Array.isArray(parsedValue)) {
      window.localStorage.removeItem(portfolioScopeStorageKey);
      return null;
    }

    const accountIds = parsedValue.filter(
      (value): value is string => typeof value === "string" && value.length > 0,
    );

    return accountIds.length > 0 ? accountIds : null;
  } catch {
    window.localStorage.removeItem(portfolioScopeStorageKey);
    return null;
  }
}

function storePortfolioScope(accountIds: string[] | null) {
  if (!accountIds) {
    window.localStorage.removeItem(portfolioScopeStorageKey);
    return;
  }

  window.localStorage.setItem(portfolioScopeStorageKey, JSON.stringify(accountIds));
}

type AllocationDisplayRow = {
  bucket: string;
  targetPercent: number;
  actualPercent?: number;
  differencePercent?: number;
  value?: number;
};

type CsvImportCandidate = {
  row: Record<string, string>;
  status: "valid" | "error" | "duplicate" | "asset_missing";
  message: string;
  payload?: NewCashTransaction | NewTradeTransaction;
};

type PortfolioAuditItem = {
  kind: "position" | "cash" | "warning";
  label: string;
  journalValue: string;
  currentValue: string;
  difference: string;
  status: "ok" | "warning" | "info";
  message: string;
};

type RebuiltPosition = {
  accountName: string;
  securityName: string;
  quantity: number;
  cost: number;
};

type DistributionRow = {
  label: string;
  value: number;
  percent: number;
  color: string;
  targetPercent?: number;
  differencePercent?: number;
  detail?: string;
};

type AccountClassDistribution = {
  accountName: string;
  totalValue: number;
  rows: DistributionRow[];
};

type ForecastPoint = {
  year: number;
  value: number;
  contributions: number;
  performance: number;
};

type ForecastProjection = {
  finalValue: number;
  totalContributions: number;
  totalPerformance: number;
  points: ForecastPoint[];
};


type RecommendationAction = {
  assetClass: string;
  amount: number;
  percent: number;
  title: string;
  instrumentHint: string;
  reason: string;
  priority: "high" | "medium" | "low";
};

type RecommendationAvoidance = {
  label: string;
  reason: string;
  severity: "warning" | "info";
};

type PortfolioGuidanceRule = {
  title: string;
  subtitle: string;
  rules: string[];
};

type RecommendationPlan = {
  actions: RecommendationAction[];
  avoidances: RecommendationAvoidance[];
  guidance: PortfolioGuidanceRule;
  mainMessage: string;
  targetGapMessage: string;
  concentrationMessage: string;
};

const designGlyphs: Record<string, string> = {
  brand: "m3 8 9-5 9 5-9 5-9-5Zm0 4 9 5 9-5M3 16l9 5 9-5",
  Portefeuille: "M3 11 12 3l9 8M5 10v10h14V10M10 20v-6h4v6",
  Positions: "M11 3a9 9 0 1 0 10 10h-10V3Zm3 0v7h7a8 8 0 0 0-7-7Z",
  Transactions: "M3 8h17m-4-4 4 4-4 4M21 16H4m4-4-4 4 4 4",
  Performance: "M3 4v16h18M6 15l4-4 4 3 6-7m-5 0h5v5",
  Budget: "M3 7a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2v12H5a2 2 0 0 1-2-2V7Zm17 4h-5a2 2 0 0 0 0 4h5",
  accounts: "M4 5h16v14H4zM4 10h16m-12 5h3",
  savings: "m6 18 12-12M6 8a2 2 0 1 0 4 0 2 2 0 0 0-4 0Zm8 8a2 2 0 1 0 4 0 2 2 0 0 0-4 0Z",
  Prévisionnel: "M3 19h18M5 15l5-5 4 3 6-8M16 5h4v4",
};
function DesignIcon({ name }: { name: string }) {
  const resolved = ["pea", "cto", "assurance_vie", "crypto", "pee"].includes(name) ? "Performance"
    : ["livret_a", "livret", "ldds", "savings"].includes(name) ? "savings" : name;
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={designGlyphs[resolved] ?? designGlyphs.accounts} /></svg>;
}

function App() {
  const [classicPreview, setClassicPreview] = useState(false);
  const designPreview = import.meta.env.MODE === "design-preview";
  const [currentPage, setCurrentPage] = useState("Portefeuille");
  const [favorites,setFavorites]=useState<string[]>(()=>{
    try{return sanitizeFavorites(JSON.parse(window.localStorage.getItem(favoritesKey)??"null"),nav);}
    catch{return sanitizeFavorites(null,nav);}
  });
  const [othersCollapsed,setOthersCollapsed]=useState(()=>{
    try{return window.localStorage.getItem(collapsedKey)!=="false";}catch{return true;}
  });
  const [editingNavigation,setEditingNavigation]=useState(false);
  useEffect(()=>{try{window.localStorage.setItem(favoritesKey,JSON.stringify(favorites));window.localStorage.setItem(collapsedKey,String(othersCollapsed));}catch{/* Navigation remains usable if local storage is unavailable. */}},[favorites,othersCollapsed]);
  const secondaryPages=nav.filter(item=>!favorites.includes(item));
  const othersOpen=editingNavigation||!othersCollapsed;
  function navigationRow(item:string,favorite:boolean){
    const active=item===currentPage,index=favorites.indexOf(item);
    return <div key={item} className={"signature-nav-row"+(active?" is-active":"")}>
      <button type="button" className={active?"nav-link active":"nav-link"} aria-current={active?"page":undefined} onClick={()=>setCurrentPage(item)}>{!classicPreview && <DesignIcon name={item} />}<span>{item}</span></button>
      {editingNavigation&&<div className="signature-nav-controls">
        {favorite&&<><button type="button" title="Monter" aria-label={"Monter "+item} disabled={index===0} onClick={()=>setFavorites(prev=>moveFavorite(prev,item,-1))}>↑</button><button type="button" title="Descendre" aria-label={"Descendre "+item} disabled={index===favorites.length-1} onClick={()=>setFavorites(prev=>moveFavorite(prev,item,1))}>↓</button></>}
        <button type="button" className={favorite?"is-favorite":""} aria-pressed={favorite} title={favorite?"Retirer des favoris":"Ajouter aux favoris"} aria-label={(favorite?"Retirer des favoris : ":"Ajouter aux favoris : ")+item} onClick={()=>setFavorites(prev=>toggleFavorite(prev,item))}>{favorite?"★":"☆"}</button>
      </div>}
    </div>;
  }
  const [visitedPages, setVisitedPages] = useState<Set<string>>(
    () => new Set(["Portefeuille"]),
  );
  const [dashboardData, setDashboardData] = useState<DashboardData | null>(null);
  const [managedAccounts, setManagedAccounts] = useState<DbAccount[]>([]);
  const [transactions, setTransactions] = useState<DbTransaction[]>([]);
  const [securities, setSecurities] = useState<DbSecurity[]>([]);
  const [positionsPageRows, setPositionsPageRows] = useState<PositionPageRow[]>([]);
  const [databaseError, setDatabaseError] = useState<string | null>(null);
  const [transactionsError, setTransactionsError] = useState<string | null>(null);
  const [positionsError, setPositionsError] = useState<string | null>(null);
  const [priceUpdateSummary, setPriceUpdateSummary] = useState<PriceUpdateSummary | null>(null);
  const [priceUpdateError, setPriceUpdateError] = useState<string | null>(null);
  const [isUpdatingPrices, setIsUpdatingPrices] = useState(false);
  const [isPrivacyMode, setIsPrivacyMode] = useState(false);
  const [isDarkMode, setIsDarkMode] = useState(() => readStoredBoolean("appearance.darkMode", false));
  const [topbarSearchQuery, setTopbarSearchQuery] = useState("");
  const [topbarSearchResults, setTopbarSearchResults] = useState<OnlineAssetSearchResult[]>([]);
  const [topbarSelectedAsset, setTopbarSelectedAsset] = useState<OnlineAssetSearchResult | null>(null);
  const [topbarMarketHistory, setTopbarMarketHistory] = useState<OnlineAssetHistory | null>(null);
  const [topbarMarketPeriod, setTopbarMarketPeriod] = useState<MarketChartPeriod>("6M");
  const [topbarSearchError, setTopbarSearchError] = useState<string | null>(null);
  const [isTopbarSearching, setIsTopbarSearching] = useState(false);
  const [portfolioSettings, setPortfolioSettings] = useState(() => readPortfolioSettings());
  const selectedScopeAccountIdsRef = useRef<string[] | null>(readPortfolioScope());
  const [selectedScopeAccountIds, setSelectedScopeAccountIds] = useState<string[] | null>(
    selectedScopeAccountIdsRef.current,
  );
  const [draftScopeAccountIds, setDraftScopeAccountIds] = useState<string[]>([]);
  const [isScopeMenuOpen, setIsScopeMenuOpen] = useState(false);
  const [isApplyingScope, setIsApplyingScope] = useState(false);
  const [scopeError, setScopeError] = useState<string | null>(null);
  const topbarSearchRef = useRef<HTMLFormElement | null>(null);
  const scopeMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setVisitedPages((current) => {
      if (current.has(currentPage)) {
        return current;
      }

      const next = new Set(current);
      next.add(currentPage);
      return next;
    });
  }, [currentPage]);

  useEffect(() => {
    function closeTopbarMarketPanel() {
      setTopbarSearchResults([]);
      setTopbarSelectedAsset(null);
      setTopbarMarketHistory(null);
      setTopbarSearchError(null);
    }

    function handleTopbarOutsideInteraction(event: MouseEvent) {
      const target = event.target;

      if (!(target instanceof Node)) return;
      if (!topbarSearchRef.current) return;

      if (!topbarSearchRef.current.contains(target)) {
        closeTopbarMarketPanel();
      }
    }

    function handleTopbarEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        closeTopbarMarketPanel();
      }
    }

    document.addEventListener("mousedown", handleTopbarOutsideInteraction);
    document.addEventListener("keydown", handleTopbarEscape);

    return () => {
      document.removeEventListener("mousedown", handleTopbarOutsideInteraction);
      document.removeEventListener("keydown", handleTopbarEscape);
    };
  }, []);

  useEffect(() => {
    if (!isScopeMenuOpen) return;

    function closeScopeMenu(event: MouseEvent) {
      const target = event.target;

      if (target instanceof Node && !scopeMenuRef.current?.contains(target)) {
        setIsScopeMenuOpen(false);
      }
    }

    function closeScopeMenuWithEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setIsScopeMenuOpen(false);
      }
    }

    document.addEventListener("mousedown", closeScopeMenu);
    document.addEventListener("keydown", closeScopeMenuWithEscape);

    return () => {
      document.removeEventListener("mousedown", closeScopeMenu);
      document.removeEventListener("keydown", closeScopeMenuWithEscape);
    };
  }, [isScopeMenuOpen]);

  async function openTopbarMarketChart(asset: OnlineAssetSearchResult, period = topbarMarketPeriod) {
    setTopbarSelectedAsset(asset);
    setTopbarMarketHistory(null);
    setTopbarSearchError(null);
    setIsTopbarSearching(true);

    try {
      const history = await lookupOnlineAssetHistory(asset.symbol, period);
      setTopbarMarketHistory(history);
    } catch (error) {
      setTopbarSearchError(String(error));
    } finally {
      setIsTopbarSearching(false);
    }
  }

  async function handleTopbarSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const query = topbarSearchQuery.trim();

    if (query.length < 2) {
      setTopbarSearchResults([]);
      setTopbarSelectedAsset(null);
      setTopbarMarketHistory(null);
      setTopbarSearchError("Tape au moins 2 caractères.");
      return;
    }

    setIsTopbarSearching(true);
    setTopbarSearchError(null);

    try {
      const results = await searchOnlineAssets(query);
      const visibleResults = results.slice(0, 6);
      const primaryResult =
        visibleResults.find((result) => result.symbol.toUpperCase() === query.toUpperCase()) ?? visibleResults[0] ?? null;

      setTopbarSearchResults(visibleResults);

      if (primaryResult) {
        await openTopbarMarketChart(primaryResult, topbarMarketPeriod);
      } else {
        setTopbarSelectedAsset(null);
        setTopbarMarketHistory(null);
      }
    } catch (error) {
      setTopbarSearchResults([]);
      setTopbarSelectedAsset(null);
      setTopbarMarketHistory(null);
      setTopbarSearchError(String(error));
    } finally {
      setIsTopbarSearching(false);
    }
  }

  const refreshData = useCallback(async () => {
    const [
      dashboardResult,
      accountsResult,
      transactionsResult,
      securitiesResult,
      positionsResult,
    ] = await Promise.allSettled([
      selectedScopeAccountIdsRef.current
        ? getScopedDashboardData(selectedScopeAccountIdsRef.current)
        : getDashboardData(),
      getAccounts(),
      getTransactions(),
      getSecurities(),
      getPositionsPage(),
    ]);

    if (dashboardResult.status === "fulfilled") {
      setDashboardData(dashboardResult.value);
      setDatabaseError(null);
    } else {
      console.error(dashboardResult.reason);
      setDatabaseError(String(dashboardResult.reason));
    }

    if (accountsResult.status === "fulfilled") {
      setManagedAccounts(accountsResult.value);
    } else {
      console.error(accountsResult.reason);
    }

    if (transactionsResult.status === "fulfilled") {
      setTransactions(transactionsResult.value);
      setTransactionsError(null);
    } else {
      console.error(transactionsResult.reason);
      setTransactionsError(String(transactionsResult.reason));
    }

    if (securitiesResult.status === "fulfilled") {
      setSecurities(securitiesResult.value);
    } else {
      console.error(securitiesResult.reason);
    }

    if (positionsResult.status === "fulfilled") {
      setPositionsPageRows(positionsResult.value);
      setPositionsError(null);
    } else {
      console.error(positionsResult.reason);
      setPositionsError(String(positionsResult.reason));
    }
  
  }, []);

  const applyPortfolioScope = useCallback(async () => {
    if (draftScopeAccountIds.length === 0) {
      setScopeError("Sélectionne au moins un compte.");
      return;
    }

    const allAccountIds = managedAccounts.map((account) => account.id);
    const allAccountsSelected =
      allAccountIds.length === draftScopeAccountIds.length &&
      allAccountIds.every((accountId) => draftScopeAccountIds.includes(accountId));

    const previousScope = selectedScopeAccountIdsRef.current;
    const nextScope = allAccountsSelected ? null : [...draftScopeAccountIds];

    selectedScopeAccountIdsRef.current = nextScope;
    setSelectedScopeAccountIds(nextScope);
    storePortfolioScope(nextScope);
    setIsApplyingScope(true);
    setScopeError(null);

    try {
      const nextDashboardData = nextScope
        ? await getScopedDashboardData(nextScope)
        : await getDashboardData();

      setDashboardData(nextDashboardData);
      setDatabaseError(null);
      setIsScopeMenuOpen(false);
    } catch (error) {
      selectedScopeAccountIdsRef.current = previousScope;
      setSelectedScopeAccountIds(previousScope);
      storePortfolioScope(previousScope);
      setScopeError(String(error));
    } finally {
      setIsApplyingScope(false);
    }
  }, [draftScopeAccountIds, managedAccounts]);

  const [historyBackfillBusy,setHistoryBackfillBusy]=useState(false);
  const [historyBackfillResult,setHistoryBackfillResult]=useState<HistoryBackfillSummary|null>(null);
  const [historyBackfillError,setHistoryBackfillError]=useState<string|null>(null);
  const recoverHistory=useCallback(async()=>{
    setHistoryBackfillBusy(true);setHistoryBackfillError(null);setHistoryBackfillResult(null);
    try {const result=await backfillPortfolioHistory();setHistoryBackfillResult(result);await refreshData();}
    catch(e){setHistoryBackfillError(String(e));}
    finally{setHistoryBackfillBusy(false);}
  },[refreshData]);

  const refreshOpenPositionPrices = useCallback(async (silent = false) => {
    setIsUpdatingPrices(true);

    try {
      const summary = await updateOpenPositionPrices();
      setPriceUpdateSummary(summary);
      setPriceUpdateError(null);
      await refreshData();
    } catch (error) {
      if (!silent) {
        console.error(error);
      }
      setPriceUpdateError(String(error));
    } finally {
      setIsUpdatingPrices(false);
    }
  
  }, [refreshData]);

  const handleManualPriceRefresh = useCallback(() => {
    void refreshOpenPositionPrices(false);
  }, [refreshOpenPositionPrices]);

  useEffect(() => {
    let cancelled = false;

    void refreshData();

    const startupPriceTimer = window.setTimeout(() => {
      if (!cancelled) {
        void refreshOpenPositionPrices(true);
      }
    }, 10_000);

    const intervalId = window.setInterval(() => {
      if (!cancelled) {
        void refreshOpenPositionPrices(true);
      }
    }, 30 * 60 * 1000);

    return () => {
      cancelled = true;
      window.clearTimeout(startupPriceTimer);
      window.clearInterval(intervalId);
    };
  }, []);

  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    let dispose: (() => void) | undefined;
    void listen("atlas-mobile-synced", () => {
      if (!cancelled) void refreshData();
    }).then(unlisten => {
      if (cancelled) unlisten();
      else dispose = unlisten;
    }).catch(console.error);
    return () => { cancelled = true; dispose?.(); };
  }, [refreshData]);

  useEffect(() => {
    saveStoredValue("appearance.darkMode", isDarkMode);
  }, [isDarkMode]);

  useEffect(() => {
    savePortfolioSettings(portfolioSettings);
  }, [portfolioSettings]);

  useEffect(() => {
    if (managedAccounts.length === 0) return;

    const allAccountIds = managedAccounts.map((account) => account.id);
    const selectedIds = selectedScopeAccountIdsRef.current;

    if (!selectedIds) {
      setDraftScopeAccountIds(allAccountIds);
      return;
    }

    const validIds = new Set(allAccountIds);
    const sanitizedIds = selectedIds.filter((accountId) => validIds.has(accountId));

    if (sanitizedIds.length === 0) {
      selectedScopeAccountIdsRef.current = null;
      setSelectedScopeAccountIds(null);
      setDraftScopeAccountIds(allAccountIds);
      storePortfolioScope(null);
      void refreshData();
      return;
    }

    if (sanitizedIds.length !== selectedIds.length) {
      selectedScopeAccountIdsRef.current = sanitizedIds;
      setSelectedScopeAccountIds(sanitizedIds);
      storePortfolioScope(sanitizedIds);
      void refreshData();
    }

    setDraftScopeAccountIds(sanitizedIds);
  }, [managedAccounts, refreshData]);

  const mockSummary = useMemo(() => getPortfolioSummary(), []);
  const mockPositionRows = useMemo(() => getPositionRows(), []);
  const mockAllocationRows = useMemo(() => getAllocationRows(), []);

  const summary = useMemo(
    () =>
      dashboardData?.summary ?? {
        total: mockSummary.total,
        performance_amount: mockSummary.performanceAmount,
        performance_percent: mockSummary.performancePercent,
        start_date: mockSummary.startDate,
      },
    [dashboardData, mockSummary],
  );

  const positionRows = useMemo(
    () =>
      dashboardData
        ? dashboardData.positions.map((position) => ({
            asset: position.asset,
            category: position.category,
            account: position.account,
            quantity: formatQuantity(position.quantity),
            value: displayEuro(position.value, isPrivacyMode),
            weight: formatUnsignedPercent(position.weight),
            performance: formatSignedPercent(position.performance_percent),
          }))
        : mockPositionRows,
    [dashboardData, isPrivacyMode, mockPositionRows],
  );

  const allocationRows = useMemo(
    () =>
      dashboardData
        ? dashboardData.allocation.map((row) => ({
            bucket: row.bucket,
            targetPercent: row.target_percent,
            actualPercent: row.actual_percent,
            differencePercent: row.difference_percent,
            value: row.value,
          }))
        : mockAllocationRows,
    [dashboardData, mockAllocationRows],
  );

  const allocationRowsWithSettings = useMemo(
    () =>
      applyPortfolioSettingsToAllocationRows(
        allocationRows,
        portfolioSettings,
      ),
    [allocationRows, portfolioSettings],
  );

  const accounts = useMemo(
    () => dashboardData?.accounts ?? [],
    [dashboardData],
  );
  const chartSnapshots = useMemo(
    () => dashboardData?.snapshots ?? [],
    [dashboardData],
  );
  const selectedScopeSet = useMemo(
    () => (selectedScopeAccountIds ? new Set(selectedScopeAccountIds) : null),
    [selectedScopeAccountIds],
  );

  const visiblePositionsPageRows = useMemo(
    () =>
      selectedScopeSet
        ? positionsPageRows.filter((position) => selectedScopeSet.has(position.account_id))
        : positionsPageRows,
    [positionsPageRows, selectedScopeSet],
  );

  const visibleTransactions = useMemo(
    () =>
      selectedScopeSet
        ? transactions.filter((transaction) =>
            [
              transaction.account_id,
              transaction.from_account_id,
              transaction.to_account_id,
            ].some((accountId) => accountId && selectedScopeSet.has(accountId)),
          )
        : transactions,
    [transactions, selectedScopeSet],
  );

  const scopeLabel = useMemo(() => {
    if (!selectedScopeAccountIds) return "Tous les comptes";

    if (selectedScopeAccountIds.length === 1) {
      return (
        managedAccounts.find((account) => account.id === selectedScopeAccountIds[0])?.name ??
        "1 compte"
      );
    }

    return `${selectedScopeAccountIds.length} comptes`;
  }, [managedAccounts, selectedScopeAccountIds]);

  const topbarPrimaryResult =
    topbarSelectedAsset ?? topbarSearchResults[0] ?? null;
  return (
    <div className={`app-shell${isDarkMode ? " dark" : ""}${classicPreview ? "" : " atlas-design"}`}>
      <aside className="sidebar">
        <div className="signature-brand">{!classicPreview && <span className="design-logo"><DesignIcon name="brand" /></span>}<div><strong>{classicPreview ? "Atlas." : "Atlas"}</strong><small>PORTFOLIO</small></div></div>
        <div className="signature-nav-heading">
          <span className="signature-nav-label">FAVORIS</span>
          <button type="button" className="signature-nav-edit" aria-pressed={editingNavigation} onClick={()=>setEditingNavigation(v=>!v)}>{editingNavigation?"Terminer":"Modifier"}</button>
        </div>
        <nav className="nav signature-navigation" aria-label="Favoris">
          {favorites.map(item=>navigationRow(item,true))}
          {favorites.length===0&&<p className="signature-nav-empty">Aucun favori. Utilise Modifier pour en ajouter.</p>}
        </nav>
        <div className="sidebar-divider" />
        <button type="button" className="signature-nav-disclosure" aria-expanded={othersOpen} aria-controls="atlas-secondary-nav" disabled={editingNavigation} onClick={()=>setOthersCollapsed(v=>!v)}>
          <span>Autres onglets</span><span className="signature-nav-chevron" aria-hidden="true">{othersOpen?"▾":"▸"}</span>
        </button>
        <nav id="atlas-secondary-nav" className="nav signature-navigation" aria-label="Autres onglets" hidden={!othersOpen}>
          {secondaryPages.map(item=>navigationRow(item,false))}
          {secondaryPages.length===0&&<p className="signature-nav-empty">Tous les onglets sont en favoris.</p>}
        </nav>

        <div className="local-data">
          <span className={dashboardData ? "green-dot" : "warning-dot"} />
          <div>
            <strong>{designPreview ? "Aperçu de design" : "Portefeuille local"}</strong>
            <p>{designPreview ? "Données fictives · hors ligne" : dashboardData ? "Données locales" : "Données de démonstration"}</p>
          </div>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div className="top-left">
            <span>Atlas Portfolio</span><span>/</span><strong>{currentPage}</strong>
          </div>

          <div className="top-right">
            {designPreview && <button className="design-compare" type="button" aria-pressed={classicPreview} onClick={() => setClassicPreview(v => !v)}>{classicPreview ? "Nouveau design" : "Comparer : actuel"}</button>}
                        <form className="topbar-search market-search" onSubmit={handleTopbarSearch} ref={topbarSearchRef}>
              <input
                onChange={(event) => {
                  const value = event.target.value;
                  setTopbarSearchQuery(value);

                  if (!value.trim()) {
                    setTopbarSearchResults([]);
                    setTopbarSelectedAsset(null);
                    setTopbarMarketHistory(null);
                    setTopbarSearchError(null);
                  }
                }}
                placeholder="AI.PA, MC.PA..."
                value={topbarSearchQuery}
              />

              <button disabled={isTopbarSearching} type="submit">
                {isTopbarSearching ? "..." : "Voir"}
              </button>

              {(topbarPrimaryResult || topbarSearchResults.length > 0 || topbarSearchError || isTopbarSearching) && topbarSearchQuery.trim() ? (
                <div className="market-search-panel">
                  <TopbarMarketChart
                    asset={topbarPrimaryResult}
                    error={topbarSearchError}
                    history={topbarMarketHistory}
                    isLoading={isTopbarSearching}
                    isPrivacyMode={isPrivacyMode}
                    onPeriodChange={(nextPeriod) => {
                      setTopbarMarketPeriod(nextPeriod);

                      if (topbarPrimaryResult) {
                        void openTopbarMarketChart(topbarPrimaryResult, nextPeriod);
                      }
                    }}
                    onSelectAsset={(asset) => {
                      setTopbarSearchQuery(asset.symbol);
                      void openTopbarMarketChart(asset, topbarMarketPeriod);
                    }}
                    period={topbarMarketPeriod}
                    results={topbarSearchResults}
                  />
                </div>
              ) : null}
            </form>

            {currentPage !== "Performance" ? (
            <div className="portfolio-scope" ref={scopeMenuRef}>
              <button
                className={
                  selectedScopeAccountIds
                    ? "portfolio-scope-button active"
                    : "portfolio-scope-button"
                }
                onClick={() => {
                  setDraftScopeAccountIds(
                    selectedScopeAccountIds ??
                      managedAccounts.map((account) => account.id),
                  );
                  setScopeError(null);
                  setIsScopeMenuOpen((value) => !value);
                }}
                title="Choisir les comptes inclus dans les données affichées"
                type="button"
              >
                <span>Périmètre :</span>
                <strong>{scopeLabel}</strong>
                <span className="portfolio-scope-chevron">▼</span>
              </button>

              {isScopeMenuOpen ? (
                <div className="portfolio-scope-panel">
                  <div className="portfolio-scope-heading">
                    <strong>Périmètre du portefeuille</strong>
                    <p>
                      Les totaux, positions, transactions et graphiques seront
                      limités aux comptes cochés.
                    </p>
                  </div>

                  <div className="portfolio-scope-list">
                    {managedAccounts.length > 0 ? (
                      managedAccounts.map((account) => (
                        <label className="portfolio-scope-row" key={account.id}>
                          <input
                            checked={draftScopeAccountIds.includes(account.id)}
                            onChange={() =>
                              setDraftScopeAccountIds((current) =>
                                current.includes(account.id)
                                  ? current.filter(
                                      (accountId) => accountId !== account.id,
                                    )
                                  : [...current, account.id],
                              )
                            }
                            type="checkbox"
                          />
                          <span>
                            <strong>{account.name}</strong>
                            <small>
                              {account.account_type}
                              {!account.include_in_net_worth
                                ? " · hors patrimoine global"
                                : ""}
                            </small>
                          </span>
                        </label>
                      ))
                    ) : (
                      <p className="portfolio-scope-empty">
                        Aucun compte disponible.
                      </p>
                    )}
                  </div>

                  {scopeError ? (
                    <p className="portfolio-scope-error">{scopeError}</p>
                  ) : null}

                  <div className="portfolio-scope-actions">
                    <button
                      className="portfolio-scope-select-all"
                      onClick={() =>
                        setDraftScopeAccountIds(
                          managedAccounts.map((account) => account.id),
                        )
                      }
                      type="button"
                    >
                      Tout sélectionner
                    </button>
                    <button
                      className="portfolio-scope-apply"
                      disabled={
                        isApplyingScope ||
                        managedAccounts.length === 0 ||
                        draftScopeAccountIds.length === 0
                      }
                      onClick={() => void applyPortfolioScope()}
                      type="button"
                    >
                      {isApplyingScope ? "Application..." : "Appliquer"}
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
            ) : null}

<button
              className="theme-toggle topbar-text-toggle"
              onClick={() => setIsDarkMode((value) => !value)}
              title={isDarkMode ? "Passer en mode clair" : "Passer en mode sombre"}
              type="button"
            >
              {isDarkMode ? "Mode clair" : "Mode sombre"}
            </button>

            <button
              className={isPrivacyMode ? "privacy-toggle active topbar-text-toggle" : "privacy-toggle topbar-text-toggle"}
              onClick={() => setIsPrivacyMode((value) => !value)}
              title={isPrivacyMode ? "Afficher les prix" : "Masquer les prix"}
              type="button"
            >
              {isPrivacyMode ? "Afficher prix" : "Masquer prix"}
            </button>

          </div>
        </header>

        <div className="page-cache">
          {(visitedPages.has("Portefeuille") || currentPage === "Portefeuille") ? (
            <div className="cached-page" hidden={currentPage !== "Portefeuille"}>
              <MemoDashboardPage
                accounts={accounts}
                allocationRows={allocationRowsWithSettings}
                databaseError={databaseError}
                dashboardData={dashboardData}
                isPrivacyMode={isPrivacyMode}
                managedAccounts={managedAccounts}
                onAccountsChanged={refreshData}
                positionRows={positionRows}
                summary={summary}
                snapshots={chartSnapshots}
                isUpdatingPrices={isUpdatingPrices}
                onPriceRefresh={handleManualPriceRefresh}
                historyRecovery={<HistoryRecovery busy={historyBackfillBusy} result={historyBackfillResult} error={historyBackfillError} onRecover={()=>void recoverHistory()} />}
                onNavigate={setCurrentPage}
                priceUpdateError={priceUpdateError}
                priceUpdateSummary={priceUpdateSummary}
              />
            </div>
          ) : null}

          {(visitedPages.has("Aperçu") || currentPage === "Aperçu") ? (
            <div className="cached-page" hidden={currentPage !== "Aperçu"}>
              <MemoOverviewPage
                accounts={accounts}
                allocationRows={allocationRowsWithSettings}
                isPrivacyMode={isPrivacyMode}
                onNavigate={setCurrentPage}
                positions={visiblePositionsPageRows}
                snapshots={chartSnapshots}
                summary={summary}
                transactions={visibleTransactions}
              />
            </div>
          ) : null}

          {(visitedPages.has("Positions") || currentPage === "Positions") ? (
            <div className="cached-page" hidden={currentPage !== "Positions"}>
              <MemoPositionsPage
                accounts={accounts}
                transactions={visibleTransactions}
                positions={visiblePositionsPageRows}
                securities={securities}
                positionsError={positionsError}
                priceUpdateSummary={priceUpdateSummary}
                isPrivacyMode={isPrivacyMode}
              />
            </div>
          ) : null}

          {(visitedPages.has("Transactions") || currentPage === "Transactions") ? (
            <div className="cached-page" hidden={currentPage !== "Transactions"}>
              <MemoTransactionsPage
                accounts={accounts}
                isPrivacyMode={isPrivacyMode}
                onTransactionCreated={refreshData}
                positions={visiblePositionsPageRows}
                securities={securities}
                transactions={visibleTransactions}
                transactionsError={transactionsError}
              />
            </div>
          ) : null}

          {(visitedPages.has("Répartition") || currentPage === "Répartition") ? (
            <div className="cached-page" hidden={currentPage !== "Répartition"}>
              <MemoAllocationPage
                accounts={accounts}
                allocationRows={allocationRowsWithSettings}
                isPrivacyMode={isPrivacyMode}
                positions={visiblePositionsPageRows}
                securities={securities}
                summary={summary}
              />
            </div>
          ) : null}

          {(visitedPages.has("Performance") || currentPage === "Performance") ? (
            <div className="cached-page" hidden={currentPage !== "Performance"}>
              <PerformanceScopePanel
                active={currentPage === "Performance"}
                historyRecovery={<HistoryRecovery busy={historyBackfillBusy} result={historyBackfillResult} error={historyBackfillError} onRecover={()=>void recoverHistory()} />}
                accounts={managedAccounts}
                isPrivacyMode={isPrivacyMode}
                positions={positionsPageRows}
                transactions={transactions}
                loadError={transactionsError ?? positionsError}
                onRefresh={refreshData}
              />
            </div>
          ) : null}

          {(visitedPages.has("Budget") || currentPage === "Budget") ? (
            <div className="cached-page" hidden={currentPage !== "Budget"}>
              <BudgetPage isPrivacyMode={isPrivacyMode} atlasAccounts={managedAccounts} onAccountsChanged={refreshData}/>
            </div>
          ) : null}

          {(visitedPages.has("Recommandations") || currentPage === "Recommandations") ? (
            <div className="cached-page" hidden={currentPage !== "Recommandations"}>
              <MemoRecommendationsPage
                accounts={accounts}
                allocationRows={allocationRowsWithSettings}
                isPrivacyMode={isPrivacyMode}
                positions={visiblePositionsPageRows}
                summary={summary}
              />
            </div>
          ) : null}

          {(visitedPages.has("Prévisionnel") || currentPage === "Prévisionnel") ? (
            <div className="cached-page" hidden={currentPage !== "Prévisionnel"}>
              <PortfolioSimulatorPage isPrivacyMode={isPrivacyMode} isDarkMode={isDarkMode} active={currentPage === "Prévisionnel"} />
            </div>
          ) : null}

          {(visitedPages.has("Journal") || currentPage === "Journal") ? (
            <div className="cached-page" hidden={currentPage !== "Journal"}>
              <MemoPortfolioAuditPage
                accounts={accounts}
                isPrivacyMode={isPrivacyMode}
                onRefresh={refreshData}
                positions={visiblePositionsPageRows}
                transactions={visibleTransactions}
              />
            </div>
          ) : null}

          {(visitedPages.has("Importer / Exporter") || currentPage === "Importer / Exporter") ? (
            <div className="cached-page" hidden={currentPage !== "Importer / Exporter"}>
              <MemoImportExportPage
                accounts={accounts}
                onImported={refreshData}
                positions={visiblePositionsPageRows}
                securities={securities}
                transactions={visibleTransactions}
              />
            </div>
          ) : null}

          {(visitedPages.has("Paramètres") || currentPage === "Paramètres") ? (
            <div className="cached-page" hidden={currentPage !== "Paramètres"}>
              <MemoSettingsPage
                settings={portfolioSettings}
                onSettingsChange={setPortfolioSettings}
              />
            </div>
          ) : null}
        </div>
      </main>
    </div>
  );
}








const MemoDashboardPage = memo(DashboardPage);
const MemoOverviewPage = memo(OverviewPage);
const MemoPositionsPage = memo(PositionsPage);
const MemoTransactionsPage = memo(TransactionsPage);
const MemoAllocationPage = memo(AllocationPage);
const MemoPerformancePage = memo(PerformancePage);
const MemoRecommendationsPage = memo(RecommendationsPage);
const MemoPortfolioAuditPage = memo(PortfolioAuditPage);
const MemoImportExportPage = memo(ImportExportPage);
const MemoSettingsPage = memo(SettingsPage);


function TopbarMarketChart({
  asset,
  error,
  history,
  isLoading,
  isPrivacyMode,
  onPeriodChange,
  onSelectAsset,
  period,
  results,
}: {
  asset: OnlineAssetSearchResult | null;
  error: string | null;
  history: OnlineAssetHistory | null;
  isLoading: boolean;
  isPrivacyMode: boolean;
  onPeriodChange: (period: MarketChartPeriod) => void;
  onSelectAsset: (asset: OnlineAssetSearchResult) => void;
  period: MarketChartPeriod;
  results: OnlineAssetSearchResult[];
}) {
  const points = history?.points ?? [];
  const firstPoint = points[0] ?? null;
  const lastPoint = points[points.length - 1] ?? null;
  const firstClose = firstPoint?.close ?? 0;
  const lastClose = lastPoint?.close ?? history?.current_price ?? 0;
  const periodPerformance = firstClose > 0 ? ((lastClose - firstClose) / firstClose) * 100 : 0;

  const width = 560;
  const height = 220;
  const padding = { top: 18, right: 16, bottom: 34, left: 46 };
  const innerWidth = width - padding.left - padding.right;
  const innerHeight = height - padding.top - padding.bottom;
  const values = points.map((point) => point.close);
  const minValue = values.length > 0 ? Math.min(...values) : 0;
  const maxValue = values.length > 0 ? Math.max(...values) : 1;
  const range = Math.max(maxValue - minValue, Math.abs(maxValue) * 0.03, 1);
  const yMin = minValue - range * 0.08;
  const yMax = maxValue + range * 0.08;
  const yRange = Math.max(yMax - yMin, 1);

  const chartPoints = points.map((point, index) => {
    const x = padding.left + (index / Math.max(points.length - 1, 1)) * innerWidth;
    const y = padding.top + ((yMax - point.close) / yRange) * innerHeight;

    return { x, y, point };
  });

  const linePath = chartPoints
    .map((item, index) => `${index === 0 ? "M" : "L"} ${item.x.toFixed(2)} ${item.y.toFixed(2)}`)
    .join(" ");

  const areaPath =
    chartPoints.length > 0
      ? `${linePath} L ${chartPoints[chartPoints.length - 1].x.toFixed(2)} ${(padding.top + innerHeight).toFixed(2)} L ${chartPoints[0].x.toFixed(2)} ${(padding.top + innerHeight).toFixed(2)} Z`
      : "";

  const labelIndexes =
    points.length >= 3
      ? [0, Math.floor((points.length - 1) / 2), points.length - 1]
      : points.map((_, index) => index);

  function formatMarketPrice(value: number) {
    if (isPrivacyMode) return "••••••";

    return `${value.toLocaleString("fr-FR", {
      maximumFractionDigits: value >= 100 ? 2 : 4,
    })} ${history?.currency || asset?.currency || ""}`.trim();
  }

  function formatMarketDate(timestamp: number) {
    const date = new Date(timestamp * 1000);

    if (period === "1M" || period === "6M") {
      return date.toLocaleDateString("fr-FR", { day: "2-digit", month: "short" });
    }

    if (period === "1A") {
      return date.toLocaleDateString("fr-FR", { month: "short", year: "2-digit" });
    }

    return date.toLocaleDateString("fr-FR", { year: "numeric" });
  }

  return (
    <div className="market-chart-card">
      <div className="market-chart-head">
        <div>
          <span>Recherche Yahoo Finance</span>
          <strong>{asset ? asset.name : "Cherche un ticker"}</strong>
          <p>{asset ? `${asset.symbol} · ${asset.asset_class} · ${asset.region}` : "Exemple : AI.PA, MC.PA, CW8.PA"}</p>
        </div>

        <div className="market-chart-price">
          <strong>{history ? formatMarketPrice(history.current_price) : isLoading ? "Chargement..." : "—"}</strong>
          {history ? <span className={periodPerformance >= 0 ? "positive" : "negative"}>{formatSignedPercent(periodPerformance)}</span> : null}
        </div>
      </div>

      <div className="market-chart-tabs">
        {marketChartPeriods.map((item) => (
          <button
            className={item === period ? "active" : ""}
            key={item}
            onClick={() => onPeriodChange(item)}
            type="button"
          >
            {item === "MAX" ? "Max" : item}
          </button>
        ))}
      </div>

      <div className="market-chart-graph">
        {points.length > 1 ? (
          <svg viewBox={`0 0 ${width} ${height}`} role="img">
            <defs>
              <linearGradient id="marketChartFill" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="currentColor" stopOpacity="0.2" />
                <stop offset="100%" stopColor="currentColor" stopOpacity="0.02" />
              </linearGradient>
            </defs>

            {[0, 1, 2, 3].map((line) => {
              const y = padding.top + (line / 3) * innerHeight;
              return <line className="market-grid-line" key={line} x1={padding.left} x2={width - padding.right} y1={y} y2={y} />;
            })}

            <text className="market-axis-label" x="6" y={padding.top + 4}>{formatMarketPrice(yMax)}</text>
            <text className="market-axis-label" x="6" y={padding.top + innerHeight}>{formatMarketPrice(yMin)}</text>

            <path className="market-area-path" d={areaPath} />
            <path className="market-line-path" d={linePath} />

            {chartPoints.length > 0 ? (
              <circle className="market-end-dot" cx={chartPoints[chartPoints.length - 1].x} cy={chartPoints[chartPoints.length - 1].y} r="4" />
            ) : null}

            {labelIndexes.map((index) => {
              const item = chartPoints[index];

              if (!item) return null;

              return (
                <text className="market-x-label" key={index} x={item.x} y={height - 8} textAnchor={index === 0 ? "start" : index === points.length - 1 ? "end" : "middle"}>
                  {formatMarketDate(item.point.timestamp)}
                </text>
              );
            })}
          </svg>
        ) : (
          <div className="market-chart-empty">
            {isLoading ? "Chargement du graphique..." : error ?? "Tape un ticker puis valide pour ouvrir le graphique."}
          </div>
        )}
      </div>

      {results.length > 1 ? (
        <div className="market-search-results">
          {results.slice(0, 5).map((result) => (
            <button
              className={asset?.symbol === result.symbol ? "active" : ""}
              key={result.symbol}
              onClick={() => onSelectAsset(result)}
              type="button"
            >
              <strong>{result.symbol}</strong>
              <span>{result.name}</span>
            </button>
          ))}
        </div>
      ) : null}

      {error ? <p className="market-chart-error">{error}</p> : null}
    </div>
  );
}



function OverviewPage({
  accounts,
  allocationRows,
  isPrivacyMode,
  onNavigate,
  positions,
  snapshots: _snapshots,
  summary,
  transactions,
}: {
  accounts: DashboardData["accounts"];
  allocationRows: AllocationDisplayRow[];
  isPrivacyMode: boolean;
  onNavigate: (page: string) => void;
  positions: PositionPageRow[];
  snapshots: DashboardData["snapshots"];
  summary: { total: number; performance_amount: number; performance_percent: number; start_date: string };
  transactions: DbTransaction[];
}) {
  const allocationRowsClean = allocationRows.map((row) => ({
    ...row,
    actualPercent: row.actualPercent ?? 0,
    value: row.value ?? 0,
  }));

  const cashValue = accounts.reduce((sum, account) => sum + account.cash_balance, 0);
  const cashWeight = summary.total > 0 ? (cashValue / summary.total) * 100 : 0;

  const topPositions = [...positions].sort((left, right) => right.value - left.value).slice(0, 4);
  const topPosition = topPositions[0] ?? null;
  const topPositionWeight = topPosition && summary.total > 0 ? (topPosition.value / summary.total) * 100 : 0;

  const largestAllocation = [...allocationRowsClean].sort((left, right) => right.actualPercent - left.actualPercent)[0] ?? null;

  const largestGap = [...allocationRowsClean]
    .map((row) => ({
      ...row,
      gap: (row.targetPercent ?? 0) - (row.actualPercent ?? 0),
    }))
    .sort((left, right) => right.gap - left.gap)[0] ?? null;

  const latestTransactions = transactions
    .filter((transaction) => !["opening_position", "opening_cash"].includes(transaction.transaction_type))
    .sort((left, right) => parsePerformanceDate(right.date) - parsePerformanceDate(left.date))
    .slice(0, 4);

  function overviewTransactionLabel(type: string) {
    if (type === "deposit") return "Dépôt";
    if (type === "withdrawal") return "Retrait";
    if (type === "transfer") return "Transfert";
    if (type === "buy") return "Achat";
    if (type === "sell") return "Vente";
    if (type === "dividend") return "Dividende";
    if (type === "fee") return "Frais";

    return type;
  }

  return (
    <section className="page overview-clean-page">
      <div className="title-block">
        <h1>Aperçu</h1>
        <p>Résumé utile du portefeuille, sans répéter toutes les pages.</p>
      </div>

      <article className="card overview-clean-hero">
        <div>
          <span>Aperçu rapide</span>
          <h2>{displayEuro(summary.total, isPrivacyMode)}</h2>
          <p>
            <strong className={summary.performance_amount >= 0 ? "positive" : "negative"}>
              {displayEuro(summary.performance_amount, isPrivacyMode)} · {formatSignedPercent(summary.performance_percent)}
            </strong>
            <small> depuis le {formatDate(summary.start_date)}</small>
          </p>
        </div>

        <div className="overview-clean-actions">
          <button className="secondary-action" type="button" onClick={() => onNavigate("Portefeuille")}>
            Portefeuille
          </button>
          <button className="primary-action" type="button" onClick={() => onNavigate("Recommandations")}>
            Recommandations
          </button>
        </div>
      </article>

      <div className="overview-clean-metrics">
        <article className="card">
          <span>Cash</span>
          <strong>{displayEuro(cashValue, isPrivacyMode)}</strong>
          <p>{formatUnsignedPercent(cashWeight)} du portefeuille</p>
        </article>

        <article className="card">
          <span>Classe dominante</span>
          <strong>{largestAllocation ? largestAllocation.bucket : "—"}</strong>
          <p>{largestAllocation ? formatUnsignedPercent(largestAllocation.actualPercent) : "aucune"}</p>
        </article>

        <article className="card">
          <span>À renforcer</span>
          <strong>{largestGap && largestGap.gap > 0 ? largestGap.bucket : "RAS"}</strong>
          <p>{largestGap && largestGap.gap > 0 ? `${formatUnsignedPercent(largestGap.gap)} sous cible` : "allocation proche"}</p>
        </article>

        <article className="card">
          <span>Ligne principale</span>
          <strong>{topPosition ? formatUnsignedPercent(topPositionWeight) : "—"}</strong>
          <p>{topPosition?.security_name ?? "aucune"}</p>
        </article>
      </div>

      <div className="overview-clean-columns">
        <div className="overview-clean-column">
          <article className="card overview-clean-card">
            <div className="card-header">
              <h2>Allocation</h2>
              <button className="secondary-action" type="button" onClick={() => onNavigate("Répartition")}>
                Détail
              </button>
            </div>

            <div className="overview-clean-bars">
              {allocationRowsClean.map((row) => (
                <div className="overview-clean-bar-row" key={row.bucket}>
                  <div>
                    <strong>{row.bucket}</strong>
                    <span>{displayEuro(row.value, isPrivacyMode)}</span>
                  </div>

                  <div className="overview-clean-bar-track">
                    <span style={{ width: `${Math.min(Math.max(row.actualPercent, 0), 100)}%`, background: colorForBucket(row.bucket) }} />
                  </div>

                  <p>{formatUnsignedPercent(row.actualPercent)}</p>
                </div>
              ))}
            </div>
          </article>

          <article className="card overview-clean-card">
            <div className="card-header">
              <h2>Principales lignes</h2>
              <button className="secondary-action" type="button" onClick={() => onNavigate("Positions")}>
                Positions
              </button>
            </div>

            <div className="overview-clean-list">
              {topPositions.map((position) => {
                const weight = summary.total > 0 ? (position.value / summary.total) * 100 : 0;

                return (
                  <div className="overview-clean-line" key={position.position_id}>
                    <div>
                      <strong>{position.security_name}</strong>
                      <span>{position.account_name} · {position.asset_class}</span>
                    </div>
                    <p>
                      {displayEuro(position.value, isPrivacyMode)}
                      <small>{formatUnsignedPercent(weight)}</small>
                    </p>
                  </div>
                );
              })}
            </div>
          </article>
        </div>

        <div className="overview-clean-column">
          <article className="card overview-clean-card">
            <div className="card-header">
              <h2>À surveiller</h2>
              <button className="secondary-action" type="button" onClick={() => onNavigate("Recommandations")}>
                Voir
              </button>
            </div>

            <div className="overview-clean-list">
              <div className="overview-clean-info">
                <span>Classe à renforcer</span>
                <strong>{largestGap && largestGap.gap > 0 ? largestGap.bucket : "RAS"}</strong>
                <p>
                  {largestGap && largestGap.gap > 0
                    ? `${largestGap.bucket} est sous la cible de ${formatUnsignedPercent(largestGap.gap)}.`
                    : "Pas d’écart prioritaire."}
                </p>
              </div>

              <div className="overview-clean-info">
                <span>Concentration</span>
                <strong>{topPosition ? topPosition.security_name : "Aucune ligne"}</strong>
                <p>{topPosition ? `${formatUnsignedPercent(topPositionWeight)} du portefeuille.` : "Aucune position à analyser."}</p>
              </div>

              <div className="overview-clean-info">
                <span>Cash disponible</span>
                <strong>{displayEuro(cashValue, isPrivacyMode)}</strong>
                <p>{formatUnsignedPercent(cashWeight)} du portefeuille.</p>
              </div>
            </div>
          </article>

          <article className="card overview-clean-card">
            <div className="card-header">
              <h2>Dernières opérations</h2>
              <button className="secondary-action" type="button" onClick={() => onNavigate("Transactions")}>
                Transactions
              </button>
            </div>

            <div className="overview-clean-list">
              {latestTransactions.length > 0 ? (
                latestTransactions.map((transaction) => (
                  <div className="overview-clean-line" key={transaction.id}>
                    <div>
                      <strong>{overviewTransactionLabel(transaction.transaction_type)}</strong>
                      <span>
                        {formatDate(transaction.date)} · {transaction.account_name ?? transaction.from_account_name ?? transaction.to_account_name ?? "Compte non renseigné"}
                      </span>
                    </div>
                    <p>{displayEuro(transaction.amount, isPrivacyMode)}</p>
                  </div>
                ))
              ) : (
                <p className="muted">Aucune opération visible.</p>
              )}
            </div>
          </article>
        </div>
      </div>
    </section>
  );
}

function DashboardPage({
  historyRecovery,
  accounts,
  allocationRows,
  databaseError,
  dashboardData,
  isPrivacyMode,
  isUpdatingPrices,
  managedAccounts,
  onAccountsChanged,
  onPriceRefresh,
  onNavigate,
  positionRows,
  priceUpdateError,
  priceUpdateSummary,
  summary,
  snapshots,
}: {
  historyRecovery: React.ReactNode;
  accounts: DashboardData["accounts"];
  allocationRows: AllocationDisplayRow[];
  databaseError: string | null;
  dashboardData: DashboardData | null;
  isPrivacyMode: boolean;
  isUpdatingPrices: boolean;
  managedAccounts: DbAccount[];
  onAccountsChanged: () => Promise<void>;
  onPriceRefresh: () => void;
  onNavigate: (page: string) => void;
  positionRows: { asset: string; category: string; account: string; quantity: string; value: string; weight: string; performance: string }[];
  priceUpdateError: string | null;
  priceUpdateSummary: PriceUpdateSummary | null;
  summary: { total: number; performance_amount: number; performance_percent: number; start_date: string };
  snapshots: DashboardData["snapshots"];
}) {
  const actualAllocationRows = allocationRows.map((row) => ({
    ...row,
    actualPercent: row.actualPercent ?? 0,
    value: row.value ?? 0,
  }));

  const allocationDonutBackground = buildAllocationDonut(actualAllocationRows);
  const [chartPeriod, setChartPeriod] = useState<ChartPeriod>("all");
  const [isAccountManagerOpen, setIsAccountManagerOpen] = useState(false);

  const [vehicles, setVehicles] = useState<Vehicle[] | null>(null);
  const [properties, setProperties] = useState<PersonalProperty[] | null>(null);
  const [vehicleError, setVehicleError] = useState<string | null>(null);
  const reloadVehicles = useCallback(async () => {
    setVehicleError(null);
    try {
      const [nextVehicles, nextProperties] = await Promise.all([
        invoke<Vehicle[]>("get_personal_vehicles"),
        invoke<PersonalProperty[]>("get_personal_properties"),
      ]);
      setVehicles(nextVehicles);
      setProperties(nextProperties);
    } catch (error) {
      setVehicleError("Impossible de charger les biens personnels : " + String(error));
    }
  }, []);
  useEffect(() => { void reloadVehicles(); }, [reloadVehicles]);

  return (
    <section className="page design-home">
      <div className="title-block">
        <h1>Patrimoine</h1>
        <p>Vue d’ensemble de votre situation patrimoniale et de vos objectifs.</p>
      </div>

      <div className="dashboard">
        <section className="left-col">
          <article className="card total-card">
            <div>
              <p className="label">Patrimoine total</p>
              <p className="big-number">{vehicles === null || properties === null || databaseError ? "—" : displayEuro(summary.total + personalAssetsTotal(vehicles, properties), isPrivacyMode)}</p>
              <p className="muted">Patrimoine financier : {displayEuro(summary.total, isPrivacyMode)}</p>
              <p className="positive">
                {displayEuro(summary.performance_amount, isPrivacyMode)} ({formatSignedPercent(summary.performance_percent)}) <span>depuis le début</span>
              </p>
              <p className="muted">Depuis le {formatDate(summary.start_date)}</p>
            </div>

            <div className="price-refresh-panel">
              <button className="select-button" type="button" onClick={onPriceRefresh} disabled={isUpdatingPrices}>
                {isUpdatingPrices ? "Mise à jour..." : "Mettre à jour les cours"}
              </button>

              {priceUpdateSummary ? (
                <p className="muted price-refresh-note">
                  Dernière mise à jour : {priceUpdateSummary.updated_at} · {priceUpdateSummary.updated_count} mis à jour{priceUpdateSummary.error_count ? ` · ${priceUpdateSummary.error_count} conservé(s)` : ""}
                </p>
              ) : null}

              {priceUpdateError ? (
                <p className="error-text price-refresh-note">Cours conservés : {priceUpdateError}</p>
              ) : null}
            </div>
          </article>

          <article className="card chart-card">
            <div className="card-header">
              <h2>Évolution du patrimoine financier <span>ⓘ</span></h2>
              <div className="tabs chart-period-tabs" role="tablist" aria-label="Période du graphique">
                {chartPeriodOptions.map((option) => (
                  <button
                    className={chartPeriod === option.value ? "active" : ""}
                    key={option.value}
                    onClick={() => setChartPeriod(option.value)}
                    type="button"
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>

            {snapshots.length >= 2 ? (
              <PortfolioChart
                currentTotal={summary.total}
                isPrivacyMode={isPrivacyMode}
                period={chartPeriod}
                snapshots={snapshots}
              />
            ) : (
              <div className="portfolio-chart-empty-state">
                <strong>Historique insuffisant pour ce périmètre</strong>
                <p>
                  Atlas ne possède pas encore assez de snapshots par compte pour
                  tracer une évolution fiable après avoir retiré certains comptes.
                </p>
                <span>Valeur actuelle : {displayEuro(summary.total, isPrivacyMode)}</span>
                <small>
                  Le graphique apparaîtra dès qu’au moins deux dates auront été
                  enregistrées pour les comptes sélectionnés.
                </small>
              </div>
            )}
            {historyRecovery}
          </article>

          

          <article className="card positions-card">
            <h2>Principales positions</h2>

            <table>
              <thead>
                <tr>
                  <th>Actif</th>
                  <th>Catégorie</th>
                  <th>Compte</th>
                  <th>Quantité</th>
                  <th>Valeur</th>
                  <th>Poids</th>
                  <th>Perf. latente</th>
                </tr>
              </thead>

              <tbody>
                {positionRows.map((position) => (
                  <tr key={position.asset}>
                    <td><span className="asset-dot" /> {position.asset}</td>
                    <td>{position.category}</td>
                    <td>{position.account}</td>
                    <td>{position.quantity}</td>
                    <td>{position.value}</td>
                    <td>{position.weight}</td>
                    <td className={position.performance.trim().startsWith("-") ? "" : "positive"}>
                      {position.performance}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="table-action">
              <button type="button" onClick={() => onNavigate("Positions")}>Voir toutes les positions →</button>
            </div>
          </article>
        </section>

        <aside className="right-col">
          <article className="card allocation-card">
            <h2>Répartition actuelle</h2>
            <p>Allocation réelle de votre portefeuille aujourd’hui.</p>

            <div className="allocation-row">
              <div className="donut" style={{ background: allocationDonutBackground }} />
              <div className="legend">
                {actualAllocationRows.map((row) => (
                  <AllocationLegend
                    key={row.bucket}
                    amount={row.value}
                    color={colorForBucket(row.bucket)}
                    isPrivacyMode={isPrivacyMode}
                    label={row.bucket}
                    percent={row.actualPercent}
                  />
                ))}
              </div>
            </div>

            <div className="allocation-target-note">
              <span>Objectif cible</span>
              <strong>{formatAllocationTargetNote(actualAllocationRows)}</strong>
            </div>

          </article>

          <article className="card sqlite-status-card account-summary-card">
            <div className="status-header">
              <div>
                <h2>Mes comptes</h2>
                <p className="muted">Les comptes utilisés dans Atlas.</p>
              </div>

              <div className="account-card-actions">
                <span className={dashboardData ? "status-pill connected" : "status-pill warning"}>
                  {dashboardData ? "À jour" : "Démo"}
                </span>

                <button className="secondary-action" onClick={() => setIsAccountManagerOpen(true)} type="button">
                  Gérer
                </button>
              </div>
            </div>

            {databaseError ? <p className="error-text">{databaseError}</p> : null}

            <div className="accounts-list">
              {accounts.map((account) => (
                <div className="account-line account-summary-line" key={account.id}>
                  <div>
                    <span className={`design-account-icon design-account-${account.account_type}`} aria-hidden="true"><DesignIcon name={account.account_type} /></span>
                    <strong>{account.name}</strong>
                    <span>
                      {labelForAccountType(account.account_type)}
                      {" · "}
                      {account.currency}
                      {!account.include_in_net_worth ? " · hors patrimoine" : ""}
                    </span>
                  </div>
                  <p>{displayEuro(account.total_value, isPrivacyMode)}</p>
                </div>
              ))}

              {accounts.length === 0 ? (
                <p className="muted">Aucun compte. Utilise « Gérer » pour commencer.</p>
              ) : null}
            </div>
          </article>

          <PersonalAssetsCard
            vehicles={vehicles}
            properties={properties}
            error={vehicleError}
            onReload={reloadVehicles}
            onChange={setVehicles}
            onPropertiesChange={setProperties}
            money={(value) => displayEuro(value, isPrivacyMode)}
            isPrivacyMode={isPrivacyMode}
          />

          {isAccountManagerOpen ? (
            <AccountManagerModal
              accounts={managedAccounts}
              activeAccounts={accounts}
              isPrivacyMode={isPrivacyMode}
              onClose={() => setIsAccountManagerOpen(false)}
              onSaved={onAccountsChanged}
            />
          ) : null}

          

          

          
        </aside>
      </div>
    </section>
  );
}






type AccountFormState = {
  name: string;
  accountType: NewAccountInput["account_type"];
  currency: string;
  initialCash: string;
  openingDate: string;
  includeInNetWorth: boolean;
};

function AccountManagerModal({
  accounts,
  activeAccounts,
  isPrivacyMode,
  onClose,
  onSaved,
}: {
  accounts: DbAccount[];
  activeAccounts: DashboardData["accounts"];
  isPrivacyMode: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const today = new Date().toISOString().slice(0, 10);
  const [mode, setMode] = useState<"list" | "create" | "edit">("list");
  const [editingAccount, setEditingAccount] = useState<DbAccount | null>(null);
  const [form, setForm] = useState<AccountFormState>({
    name: "",
    accountType: "pea",
    currency: "EUR",
    initialCash: "0",
    openingDate: today,
    includeInNetWorth: true,
  });
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape" && !isSaving) {
        onClose();
      }
    }

    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [isSaving, onClose]);

  function openCreateForm() {
    setEditingAccount(null);
    setForm({
      name: "",
      accountType: "pea",
      currency: "EUR",
      initialCash: "0",
      openingDate: today,
      includeInNetWorth: true,
    });
    setFormError(null);
    setFormSuccess(null);
    setMode("create");
  }

  function openEditForm(account: DbAccount) {
    setEditingAccount(account);
    setForm({
      name: account.name,
      accountType: account.account_type as NewAccountInput["account_type"],
      currency: account.currency,
      initialCash: "0",
      openingDate: today,
      includeInNetWorth: account.include_in_net_worth,
    });
    setFormError(null);
    setFormSuccess(null);
    setMode("edit");
  }

  async function saveAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setFormSuccess(null);

    const name = form.name.trim();
    const currency = form.currency.trim().toUpperCase();
    const initialCash = parseDecimal(form.initialCash || "0");

    if (!name) {
      setFormError("Donne un nom au compte.");
      return;
    }

    if (currency.length !== 3) {
      setFormError("La devise doit contenir trois lettres.");
      return;
    }

    if (mode === "create" && (!Number.isFinite(initialCash) || initialCash < 0)) {
      setFormError("Le cash initial doit être positif ou nul.");
      return;
    }

    setIsSaving(true);

    try {
      if (mode === "create") {
        await createAccount({
          name,
          account_type: form.accountType,
          currency,
          initial_cash: initialCash,
          opening_date: form.openingDate,
          include_in_net_worth: form.includeInNetWorth,
        });
        setFormSuccess("Compte créé.");
      } else if (editingAccount) {
        const payload: UpdateAccountInput = {
          id: editingAccount.id,
          name,
          account_type: form.accountType,
          currency,
          include_in_net_worth: form.includeInNetWorth,
        };
        await updateAccount(payload);
        setFormSuccess("Compte modifié.");
      }

      await onSaved();
      setMode("list");
      setEditingAccount(null);
    } catch (error) {
      setFormError(String(error));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div
      className="atlas-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !isSaving) onClose();
      }}
      role="presentation"
    >
      <article aria-labelledby="account-manager-title" aria-modal="true" className="account-manager-modal" role="dialog">
        <div className="account-manager-header">
          <div>
            <span>Portefeuille</span>
            <h2 id="account-manager-title">
              {mode === "list" ? "Mes comptes" : mode === "create" ? "Ajouter un compte" : "Modifier le compte"}
            </h2>
            <p>
              {mode === "list"
                ? "Ajoute ou configure les comptes utilisés par les transactions."
                : "Le solde se modifiera ensuite uniquement depuis les transactions."}
            </p>
          </div>
          <button className="secondary-action" disabled={isSaving} onClick={onClose} type="button">Fermer</button>
        </div>

        {mode === "list" ? (
          <>
            <div className="account-manager-toolbar">
              <p>{accounts.length} compte(s)</p>
              <button className="primary-action" onClick={openCreateForm} type="button">+ Ajouter un compte</button>
            </div>

            {formSuccess ? <p className="form-success">{formSuccess}</p> : null}

            <div className="account-manager-list">
              {accounts.map((account) => {
                const dashboardAccount = activeAccounts.find((item) => item.id === account.id);
                const displayedValue = dashboardAccount?.total_value ?? account.cash_balance;

                return (
                  <button className="account-manager-row" key={account.id} onClick={() => openEditForm(account)} type="button">
                    <div>
                      <strong>{account.name}</strong>
                      <span>{labelForAccountType(account.account_type)} · {account.currency}</span>
                    </div>
                    <div className="account-manager-row-value">
                      <strong>{displayEuro(displayedValue, isPrivacyMode)}</strong>
                      <span>{account.include_in_net_worth ? "Inclus dans le patrimoine" : "Hors patrimoine"}</span>
                    </div>
                  </button>
                );
              })}

              {accounts.length === 0 ? (
                <div className="account-manager-empty">
                  <strong>Aucun compte</strong>
                  <p>Commence par ajouter ton PEA, ton CTO ou ton compte courant.</p>
                </div>
              ) : null}
            </div>
          </>
        ) : (
          <form className="account-manager-form" onSubmit={saveAccount}>
            <div className="account-manager-form-grid">
              <label>
                Nom du compte
                <input autoFocus onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} placeholder="Ex. PEA BoursoBank" value={form.name} />
              </label>

              <label>
                Type
                <select onChange={(event) => setForm((current) => ({ ...current, accountType: event.target.value as NewAccountInput["account_type"] }))} value={form.accountType}>
                  <option value="pea">PEA</option>
                  <option value="pea_pme">PEA-PME</option>
                  <option value="cto">Compte-titres</option>
                  <option value="pee">PEE</option>
                  <option value="per">PER</option>
                  <option value="assurance_vie">Assurance-vie</option>
                  <option value="current_account">Compte courant</option>
                  <option value="livret_a">Livret A</option>
                  <option value="ldds">LDDS</option>
                  <option value="pel">PEL</option>
                  <option value="savings_account">Compte épargne</option>
                  <option value="crypto_wallet">Compte crypto</option>
                  <option value="other">Autre compte</option>
                </select>
              </label>

              <label>
                Devise
                <select onChange={(event) => setForm((current) => ({ ...current, currency: event.target.value }))} value={form.currency}>
                  <option value="EUR">EUR</option>
                  <option value="USD">USD</option>
                  <option value="GBP">GBP</option>
                  <option value="CHF">CHF</option>
                </select>
              </label>

              {mode === "create" ? (
                <>
                  <label>
                    Cash initial
                    <input inputMode="decimal" onChange={(event) => setForm((current) => ({ ...current, initialCash: event.target.value }))} placeholder="0" value={form.initialCash} />
                  </label>
                  <label>
                    Date du cash initial
                    <input onChange={(event) => setForm((current) => ({ ...current, openingDate: event.target.value }))} type="date" value={form.openingDate} />
                  </label>
                </>
              ) : (
                <div className="account-current-balance">
                  <span>Cash actuel</span>
                  <strong>{displayEuro(editingAccount?.cash_balance ?? 0, isPrivacyMode)}</strong>
                  <small>À modifier depuis Transactions.</small>
                </div>
              )}
            </div>

            <label className="account-manager-checkbox">
              <input checked={form.includeInNetWorth} onChange={(event) => setForm((current) => ({ ...current, includeInNetWorth: event.target.checked }))} type="checkbox" />
              <span>
                <strong>Inclure dans le patrimoine total</strong>
                <small>Désactive cette option pour conserver le compte dans Atlas sans l’intégrer aux totaux.</small>
              </span>
            </label>

            {formError ? <p className="form-error">{formError}</p> : null}

            <div className="account-manager-form-actions">
              <button className="secondary-action" disabled={isSaving} onClick={() => { setMode("list"); setEditingAccount(null); setFormError(null); }} type="button">Retour</button>
              <button className="primary-action" disabled={isSaving} type="submit">
                {isSaving ? "Enregistrement..." : mode === "create" ? "Créer le compte" : "Enregistrer"}
              </button>
            </div>
          </form>
        )}
      </article>
    </div>
  );
}

type PerformanceSeriesPoint = {
  date: string;
  value: number;
};

type PerformanceAnalytics = {
  returnPercent: number;
  returnSeries: PerformanceSeriesPoint[];
  externalFlowSeries: PerformanceSeriesPoint[];
};

type PerformanceBreakdownRow = {
  label: string;
  value: number;
  cost: number;
  performanceAmount: number;
  performancePercent: number;
  weight: number;
  count: number;
};

function parsePerformanceDate(value: string) {
  const timestamp = new Date(value).getTime();

  return Number.isFinite(timestamp) ? timestamp : 0;
}

function buildPerformanceAnalytics(
  summary: {
    total: number;
    performance_amount: number;
    performance_percent: number;
    start_date: string;
  },
  snapshots: DashboardData["snapshots"],
  flows: DatedCashFlow[],
): PerformanceAnalytics {
  const today = new Date().toLocaleDateString("sv-SE");
  const returnSeries = buildGainOnContributions([...snapshots, {date:today,total_value:summary.total}], flows);

  const monthlyFlows = new Map<string, number>();
  for (const flow of flows) {
    const month = flow.date.getFullYear() + "-" + String(flow.date.getMonth() + 1).padStart(2, "0");
    monthlyFlows.set(month, (monthlyFlows.get(month) ?? 0) - flow.amount);
  }
  const externalFlowSeries: PerformanceSeriesPoint[] = [];
  if (monthlyFlows.size) {
    const months = [...monthlyFlows.keys()].sort();
    const cursor = new Date(months[0] + "-01T12:00:00");
    const last = new Date(today + "T12:00:00");
    let cumulative = 0;
    while (cursor <= last) {
      const month = cursor.getFullYear() + "-" + String(cursor.getMonth() + 1).padStart(2, "0");
      cumulative += monthlyFlows.get(month) ?? 0;
      externalFlowSeries.push({ date: month + "-01", value: cumulative });
      cursor.setMonth(cursor.getMonth() + 1);
    }
  }

  return {
    returnPercent: Number.isFinite(summary.performance_percent)
      ? summary.performance_percent
      : 0,
    returnSeries,
    externalFlowSeries,
  };
}


function buildPerformanceBreakdown(
  positions: PositionPageRow[],
  totalPortfolioValue: number,
  groupBy: "asset_class" | "account_name",
): PerformanceBreakdownRow[] {
  const rows = new Map<string, PerformanceBreakdownRow>();

  for (const position of positions) {
    const label = groupBy === "asset_class" ? position.asset_class : position.account_name;
    const existing = rows.get(label) ?? {
      label,
      value: 0,
      cost: 0,
      performanceAmount: 0,
      performancePercent: 0,
      weight: 0,
      count: 0,
    };

    existing.value += position.value;
    existing.cost += position.cost;
    existing.performanceAmount += position.performance_amount;
    existing.count += 1;
    rows.set(label, existing);
  }

  return [...rows.values()]
    .map((row) => ({
      ...row,
      performancePercent: row.cost > 0 ? (row.performanceAmount / row.cost) * 100 : 0,
      weight: totalPortfolioValue > 0 ? (row.value / totalPortfolioValue) * 100 : 0,
    }))
    .sort((left, right) => right.value - left.value);
}

type PerformanceMiniChartKind = "line" | "contributions";

type NiceChartScale = {
  min: number;
  max: number;
  step: number;
  ticks: number[];
};

function formatChartAxisEuro(
  value: number,
  isPrivacyMode: boolean,
) {
  if (isPrivacyMode) {
    return "••••••";
  }

  const absoluteValue = Math.abs(value);

  if (absoluteValue >= 1_000_000) {
    return `${(value / 1_000_000).toLocaleString("fr-FR", {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    })} M€`;
  }

  if (absoluteValue >= 1_000) {
    return `${(value / 1_000).toLocaleString("fr-FR", {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    })} k€`;
  }

  return `${Math.round(value).toLocaleString("fr-FR")} €`;
}

function roundChartNumber(value: number) {
  return Number(value.toPrecision(12));
}

function niceChartStep(range: number, targetIntervals: number) {
  const safeRange = Math.max(Math.abs(range), 0.000001);
  const roughStep = safeRange / Math.max(targetIntervals, 1);
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const fraction = roughStep / magnitude;

  const niceFraction =
    fraction <= 1
      ? 1
      : fraction <= 2
        ? 2
        : fraction <= 2.5
          ? 2.5
          : fraction <= 5
            ? 5
            : 10;

  return niceFraction * magnitude;
}

function buildNiceChartScale(
  values: number[],
  options: {
    includeZero?: boolean;
    paddingRatio?: number;
    targetIntervals?: number;
  } = {},
): NiceChartScale {
  const finiteValues = values.filter(Number.isFinite);
  const includeZero = options.includeZero ?? false;
  const paddingRatio = options.paddingRatio ?? 0.06;
  const targetIntervals = options.targetIntervals ?? 5;

  let rawMin = finiteValues.length ? Math.min(...finiteValues) : 0;
  let rawMax = finiteValues.length ? Math.max(...finiteValues) : 1;

  if (includeZero) {
    rawMin = Math.min(rawMin, 0);
    rawMax = Math.max(rawMax, 0);
  }

  if (Math.abs(rawMax - rawMin) < 0.000001) {
    const fallbackPadding = Math.max(Math.abs(rawMax) * 0.08, 1);
    rawMin -= fallbackPadding;
    rawMax += fallbackPadding;
  }

  const rawRange = Math.max(rawMax - rawMin, 1);
  let paddedMin = rawMin - rawRange * paddingRatio;
  let paddedMax = rawMax + rawRange * paddingRatio;

  if (includeZero) {
    paddedMin = Math.min(paddedMin, 0);
    paddedMax = Math.max(paddedMax, 0);
  }

  let step = niceChartStep(
    paddedMax - paddedMin,
    targetIntervals,
  );
  let min = Math.floor(paddedMin / step) * step;
  let max = Math.ceil(paddedMax / step) * step;

  if (!includeZero && rawMin >= 0) {
    min = Math.max(0, min);
  }

  let intervalCount = Math.round((max - min) / step);

  while (intervalCount > 7) {
    step *= 2;
    min = Math.floor(paddedMin / step) * step;
    max = Math.ceil(paddedMax / step) * step;

    if (!includeZero && rawMin >= 0) {
      min = Math.max(0, min);
    }

    intervalCount = Math.round((max - min) / step);
  }

  const ticks = Array.from(
    { length: intervalCount + 1 },
    (_, index) => roundChartNumber(max - index * step),
  );

  return {
    min: roundChartNumber(min),
    max: roundChartNumber(max),
    step: roundChartNumber(step),
    ticks,
  };
}

function buildMonthlyContributionSeries(
  data: PerformanceSeriesPoint[],
) {
  const sortedData = [...data].sort(
    (left, right) =>
      parsePerformanceDate(left.date)
      - parsePerformanceDate(right.date),
  );

  const lastPointByMonth = new Map<string, PerformanceSeriesPoint>();

  for (const point of sortedData) {
    const date = new Date(`${point.date}T12:00:00`);
    const monthKey = Number.isNaN(date.getTime())
      ? point.date
      : `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;

    lastPointByMonth.set(monthKey, point);
  }

  const monthlyData = [...lastPointByMonth.values()];

  return monthlyData.length >= 2 ? monthlyData : sortedData;
}

function PerformanceMiniChart({
  data,
  emptyMessage,
  formatter,
  kind = "line",
}: {
  data: PerformanceSeriesPoint[];
  emptyMessage: string;
  formatter: (value: number) => string;
  kind?: PerformanceMiniChartKind;
}) {
  const chartData =
    kind === "contributions"
      ? buildMonthlyContributionSeries(data)
      : data;

  if (chartData.length < 2) {
    return <p className="muted mini-chart-empty">{emptyMessage}</p>;
  }

  const chartWidth = 720;
  const chartHeight = 210;
  const topPadding = 12;
  const bottomPadding = 28;
  const usableHeight = chartHeight - topPadding - bottomPadding;
  const plotBottom = topPadding + usableHeight;

  const cumulativeValues = chartData.map((point) => point.value);
  const periodChanges = chartData.map((point, index) =>
    index === 0
      ? point.value
      : point.value - chartData[index - 1].value,
  );

  const scaleValues =
    kind === "contributions"
      ? [...cumulativeValues, ...periodChanges, 0]
      : [...cumulativeValues, 0];

  const scale = buildNiceChartScale(scaleValues, {
    includeZero: true,
    paddingRatio: 0.04,
    targetIntervals: 5,
  });

  const range = Math.max(scale.max - scale.min, 1);
  const yForValue = (value: number) =>
    topPadding + ((scale.max - value) / range) * usableHeight;

  const horizontalInset =
    kind === "contributions"
      ? Math.min(
          20,
          chartWidth / Math.max(chartData.length, 1) / 2,
        )
      : 0;
  const drawableWidth = chartWidth - horizontalInset * 2;

  const firstTime = parsePerformanceDate(chartData[0].date);
  const lastTime = parsePerformanceDate(chartData[chartData.length - 1].date);
  const points = chartData.map((point, index) => {
    const ratio = kind === "line" && lastTime > firstTime
      ? (parsePerformanceDate(point.date) - firstTime) / (lastTime - firstTime)
      : index / Math.max(chartData.length - 1, 1);
    const x = horizontalInset + ratio * drawableWidth;

    return {
      x,
      y: yForValue(point.value),
    };
  });

  const linePath = points
    .map((point, index) => {
      const gap = index > 0 && kind === "line" && parsePerformanceDate(chartData[index].date) - parsePerformanceDate(chartData[index-1].date) > 45 * 86400000;
      return `${index === 0 || gap ? "M" : "L"}${point.x.toFixed(2)} ${point.y.toFixed(2)}`;
    })
    .join(" ");

  const zeroY = Math.min(
    Math.max(yForValue(0), topPadding),
    plotBottom,
  );
  const barWidth = Math.max(
    5,
    Math.min(
      28,
      drawableWidth / Math.max(chartData.length, 1) * 0.54,
    ),
  );

  const labelIndexes = chartData
    .map((_, index) => index)
    .filter((index) => {
      if (chartData.length <= 5) return true;

      return (
        index === 0
        || index === chartData.length - 1
        || index % Math.ceil(chartData.length / 4) === 0
      );
    });

  return (
    <div
      className={
        kind === "contributions"
          ? "performance-mini-chart contributions-chart"
          : "performance-mini-chart"
      }
    >
      <div className="mini-y-axis" aria-hidden="true">
        {scale.ticks.map((value, index) => (
          <span
            key={`${value}-${index}`}
            style={{ top: `${yForValue(value)}px` }}
          >
            {formatter(value)}
          </span>
        ))}
      </div>

      <svg
        aria-label={
          kind === "contributions"
            ? "Apports mensuels et cumulés"
            : "Évolution de la performance"
        }
        preserveAspectRatio="none"
        viewBox={`0 0 ${chartWidth} ${chartHeight}`}
      >
        {scale.ticks.map((value, index) => {
          const y = yForValue(value);

          return (
            <line
              className="mini-chart-grid-line"
              key={`mini-grid-${value}-${index}`}
              x1="0"
              x2={chartWidth}
              y1={y}
              y2={y}
            />
          );
        })}

        <line
          className="mini-chart-zero-line"
          x1="0"
          x2={chartWidth}
          y1={zeroY}
          y2={zeroY}
        />

        {kind === "contributions"
          ? periodChanges.map((change, index) => {
              const valueY = yForValue(change);
              const y = change >= 0 ? valueY : zeroY;
              const height = Math.max(
                Math.abs(valueY - zeroY),
                Math.abs(change) > 0.000001 ? 2 : 0,
              );

              return (
                <rect
                  className={
                    change >= 0
                      ? "mini-chart-bar positive-flow"
                      : "mini-chart-bar negative-flow"
                  }
                  height={height}
                  key={`${chartData[index].date}-${index}`}
                  rx="3"
                  width={barWidth}
                  x={points[index].x - barWidth / 2}
                  y={y}
                >
                  <title>
                    {formatChartDate(chartData[index].date)} · flux{" "}
                    {formatter(change)}
                  </title>
                </rect>
              );
            })
          : null}

        <path
          d={linePath}
          className={
            kind === "contributions"
              ? "mini-chart-cumulative-line"
              : "mini-chart-line"
          }
        />

        {points.length > 0 ? (
          <circle
            className="mini-chart-end-dot"
            cx={points[points.length - 1].x}
            cy={points[points.length - 1].y}
            r="4.5"
          >
            <title>
              {formatChartDate(chartData[chartData.length - 1].date)}
              {" · "}
              {formatter(chartData[chartData.length - 1].value)}
            </title>
          </circle>
        ) : null}
      </svg>

      <div className="mini-months">
        {labelIndexes.map((index) => (
          <span key={`${chartData[index].date}-${index}`}>
            {formatChartDate(chartData[index].date)}
          </span>
        ))}
      </div>

      {kind === "contributions" ? (
        <div className="performance-mini-chart-legend">
          <span>
            <i className="legend-bar" />
            Flux net du mois
          </span>
          <span>
            <i className="legend-line" />
            Cumul des apports
          </span>
        </div>
      ) : null}
    </div>
  );
}


function readStoredValue(key: string, fallback: string) {
  if (typeof window === "undefined") {
    return fallback;
  }

  return window.localStorage.getItem(key) ?? fallback;
}

function readStoredBoolean(key: string, fallback: boolean) {
  if (typeof window === "undefined") {
    return fallback;
  }

  const value = window.localStorage.getItem(key);

  if (value === null) {
    return fallback;
  }

  return value === "true";
}

function saveStoredValue(key: string, value: string | number | boolean) {
  if (typeof window === "undefined") {
    return;
  }

  window.localStorage.setItem(key, String(value));
}



function safeNumber(value: unknown, fallback: number) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === "string") {
    const parsed = parseDecimal(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  return fallback;
}

function clampPercent(value: number, min = 0, max = 100) {
  return Math.min(Math.max(value, min), max);
}

function readPortfolioSettings(): PortfolioSettings {
  if (typeof window === "undefined") {
    return defaultPortfolioSettings;
  }

  const raw = window.localStorage.getItem("portfolio.settings");

  if (!raw) {
    return defaultPortfolioSettings;
  }

  try {
    const parsed = JSON.parse(raw) as Partial<PortfolioSettings>;

    return {
      targetEtfPercent: clampPercent(safeNumber(parsed.targetEtfPercent, defaultPortfolioSettings.targetEtfPercent)),
      targetActionsPercent: clampPercent(safeNumber(parsed.targetActionsPercent, defaultPortfolioSettings.targetActionsPercent)),
      targetCryptoPercent: clampPercent(safeNumber(parsed.targetCryptoPercent, defaultPortfolioSettings.targetCryptoPercent)),
      targetCashPercent: clampPercent(safeNumber(parsed.targetCashPercent, defaultPortfolioSettings.targetCashPercent)),
      maxLineWeightPercent: clampPercent(safeNumber(parsed.maxLineWeightPercent, defaultPortfolioSettings.maxLineWeightPercent), 1, 100),
      defaultMonthlyContribution: Math.max(safeNumber(parsed.defaultMonthlyContribution, defaultPortfolioSettings.defaultMonthlyContribution), 0),
      defaultAnnualReturnPercent: Math.min(Math.max(safeNumber(parsed.defaultAnnualReturnPercent, defaultPortfolioSettings.defaultAnnualReturnPercent), -20), 30),
    };
  } catch {
    return defaultPortfolioSettings;
  }
}

function savePortfolioSettings(settings: PortfolioSettings) {
  if (typeof window === "undefined") {
    return;
  }

  window.localStorage.setItem("portfolio.settings", JSON.stringify(settings));
}

function targetForBucket(bucket: string, settings: PortfolioSettings) {
  if (bucket === "ETF") return settings.targetEtfPercent;
  if (bucket === "Actions") return settings.targetActionsPercent;
  if (bucket === "Crypto") return settings.targetCryptoPercent;
  if (bucket === "Cash") return settings.targetCashPercent;

  return null;
}

function applyPortfolioSettingsToAllocationRows(rows: AllocationDisplayRow[], settings: PortfolioSettings) {
  return rows.map((row) => {
    const targetPercent = targetForBucket(row.bucket, settings) ?? row.targetPercent;
    const actualPercent = row.actualPercent ?? 0;

    return {
      ...row,
      targetPercent,
      differencePercent: actualPercent - targetPercent,
    };
  });
}

function portfolioTargetTotal(settings: PortfolioSettings) {
  return (
    settings.targetEtfPercent +
    settings.targetActionsPercent +
    settings.targetCryptoPercent +
    settings.targetCashPercent
  );
}

function formatPortfolioTargetNote(settings: PortfolioSettings) {
  return `ETF ${formatUnsignedPercent(settings.targetEtfPercent)} · Actions ${formatUnsignedPercent(settings.targetActionsPercent)} · Crypto ${formatUnsignedPercent(settings.targetCryptoPercent)} · Cash ${formatUnsignedPercent(settings.targetCashPercent)}`;
}

function formatAllocationTargetNote(rows: AllocationDisplayRow[]) {
  return rows
    .map((row) => `${row.bucket} ${formatUnsignedPercent(row.targetPercent)}`)
    .join(" · ");
}


export function ForecastPage({
  isPrivacyMode,
  settings,
  summary,
}: {
  isPrivacyMode: boolean;
  settings: PortfolioSettings;
  summary: { total: number; performance_amount: number; performance_percent: number; start_date: string };
}) {
  const [monthlyInput, setMonthlyInput] = useState(() => readStoredValue("forecast.monthlyContribution", String(settings.defaultMonthlyContribution)));
  const [yearsInput, setYearsInput] = useState(() => readStoredValue("forecast.years", "10"));
  const [annualReturnInput, setAnnualReturnInput] = useState(() => readStoredValue("forecast.annualReturn", String(settings.defaultAnnualReturnPercent)));
  const [annualIncreaseInput, setAnnualIncreaseInput] = useState(() => readStoredValue("forecast.annualContributionIncrease", "0"));
  const [inflationEnabled, setInflationEnabled] = useState(() => readStoredBoolean("forecast.inflationEnabled", false));
  const [inflationInput, setInflationInput] = useState(() => readStoredValue("forecast.inflation", "2"));

  const initialValue = Math.max(summary.total, 0);
  const monthlyAmount = Math.max(parseDecimal(monthlyInput) || 0, 0);
  const years = Math.min(Math.max(Math.round(parseDecimal(yearsInput) || 10), 1), 40);
  const annualReturnPercent = Math.min(Math.max(parseDecimal(annualReturnInput) || 0, -20), 30);
  const annualIncreasePercent = Math.min(Math.max(parseDecimal(annualIncreaseInput) || 0, 0), 20);
  const inflationPercent = Math.min(Math.max(parseDecimal(inflationInput) || 0, 0), 20);

  const projection = buildForecastProjection(
    initialValue,
    monthlyAmount,
    years,
    annualReturnPercent,
    annualIncreasePercent,
  );
  const inflationAdjustedFinalValue = inflationEnabled
    ? projection.finalValue / Math.pow(1 + inflationPercent / 100, years)
    : projection.finalValue;

  useEffect(() => {
    saveStoredValue("forecast.monthlyContribution", monthlyInput);
    saveStoredValue("forecast.years", yearsInput);
    saveStoredValue("forecast.annualReturn", annualReturnInput);
    saveStoredValue("forecast.annualContributionIncrease", annualIncreaseInput);
    saveStoredValue("forecast.inflationEnabled", inflationEnabled);
    saveStoredValue("forecast.inflation", inflationInput);
  }, [monthlyInput, yearsInput, annualReturnInput, annualIncreaseInput, inflationEnabled, inflationInput]);

  const scenarios = [
    {
      label: "Prudent",
      returnPercent: 3,
      projection: buildForecastProjection(initialValue, monthlyAmount, years, 3, annualIncreasePercent),
    },
    {
      label: "Central",
      returnPercent: 6,
      projection: buildForecastProjection(initialValue, monthlyAmount, years, 6, annualIncreasePercent),
    },
    {
      label: "Dynamique",
      returnPercent: 8,
      projection: buildForecastProjection(initialValue, monthlyAmount, years, 8, annualIncreasePercent),
    },
  ];

  return (
    <section className="page">
      <div className="title-block">
        <h1>Prévisionnel</h1>
        <p>Simulation du patrimoine futur avec apports mensuels, rendement annuel estimé et intérêts composés.</p>
      </div>

      <div className="forecast-layout">
        <article className="card forecast-settings-card">
          <h2>Hypothèses</h2>

          <div className="forecast-input-grid">
            <label>
              Patrimoine de départ
              <input disabled value={displayEuro(initialValue, isPrivacyMode)} />
            </label>

            <label>
              Apport mensuel
              <input inputMode="decimal" onChange={(event) => setMonthlyInput(event.target.value)} value={monthlyInput} />
            </label>

            <label>
              Durée en années
              <input inputMode="numeric" onChange={(event) => setYearsInput(event.target.value)} value={yearsInput} />
            </label>

            <label>
              Rendement annuel estimé
              <input inputMode="decimal" onChange={(event) => setAnnualReturnInput(event.target.value)} value={annualReturnInput} />
            </label>

            <label>
              Hausse annuelle des apports
              <input inputMode="decimal" onChange={(event) => setAnnualIncreaseInput(event.target.value)} value={annualIncreaseInput} />
            </label>

            <label className="forecast-toggle-label">
              Inflation
              <div className="forecast-toggle-control">
                <input
                  checked={inflationEnabled}
                  onChange={(event) => setInflationEnabled(event.target.checked)}
                  type="checkbox"
                />
                <span>Pouvoir d’achat actuel</span>
              </div>
            </label>

            {inflationEnabled ? (
              <label>
                Inflation annuelle
                <input inputMode="decimal" onChange={(event) => setInflationInput(event.target.value)} value={inflationInput} />
              </label>
            ) : null}
          </div>

          <p className="forecast-note">
            Hypothèse simplifiée : les apports sont ajoutés chaque mois, le rendement est composé mensuellement.
            Ce n’est pas une garantie, seulement une simulation.
          </p>
        </article>

        <article className="card forecast-result-card">
          <div className="card-header">
            <h2>Résultat estimé</h2>
            <span className="status-pill connected">{years} ans</span>
          </div>

          <div className="forecast-main-result">
            <p>Patrimoine estimé</p>
            <strong>{displayEuro(projection.finalValue, isPrivacyMode)}</strong>
          </div>

          <div className="forecast-result-grid">
            <div>
              <span>Capital versé</span>
              <strong>{displayEuro(projection.totalContributions, isPrivacyMode)}</strong>
            </div>

            <div>
              <span>Intérêts / performance</span>
              <strong>{displayEuro(projection.totalPerformance, isPrivacyMode)}</strong>
            </div>

            {inflationEnabled ? (
              <div>
                <span>Pouvoir d’achat estimé</span>
                <strong>{displayEuro(inflationAdjustedFinalValue, isPrivacyMode)}</strong>
              </div>
            ) : null}

            <div>
              <span>Multiplicateur</span>
              <strong>{projection.totalContributions > 0 ? `${(projection.finalValue / projection.totalContributions).toFixed(2).replace(".", ",")}×` : "—"}</strong>
            </div>
          </div>
        </article>

        <article className="card forecast-chart-card">
          <div className="card-header">
            <h2>Projection dans le temps</h2>
            <span className="status-pill connected">{formatSignedPercent(annualReturnPercent)} / an</span>
          </div>

          <ForecastChart projection={projection} isPrivacyMode={isPrivacyMode} />
        </article>

        <article className="card forecast-scenarios-card">
          <h2>Scénarios rapides</h2>
          <p className="muted">Comparaison à apports identiques, selon plusieurs rendements annuels.</p>

          <div className="forecast-scenario-list">
            {scenarios.map((scenario) => (
              <div className="forecast-scenario" key={scenario.label}>
                <div>
                  <strong>{scenario.label}</strong>
                  <span>{formatUnsignedPercent(scenario.returnPercent)} / an</span>
                </div>

                <p>{displayEuro(scenario.projection.finalValue, isPrivacyMode)}</p>
                <small>{displayEuro(scenario.projection.totalPerformance, isPrivacyMode)} d’intérêts/performance</small>
              </div>
            ))}
          </div>
        </article>

        <article className="card forecast-table-card">
          <h2>Détail par année</h2>

          <table className="forecast-table">
            <thead>
              <tr>
                <th>Année</th>
                <th>Capital versé</th>
                <th>Intérêts / performance</th>
                <th>Patrimoine estimé</th>
              </tr>
            </thead>

            <tbody>
              {projection.points.filter((point) => point.year > 0).map((point) => (
                <tr key={point.year}>
                  <td>Année {point.year}</td>
                  <td>{displayEuro(point.contributions, isPrivacyMode)}</td>
                  <td>{displayEuro(point.performance, isPrivacyMode)}</td>
                  <td className="amount-cell">{displayEuro(point.value, isPrivacyMode)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </article>
      </div>
    </section>
  );
}

function buildForecastProjection(
  initialValue: number,
  monthlyContributionAmount: number,
  years: number,
  annualReturnPercent: number,
  annualContributionIncreasePercent: number,
): ForecastProjection {
  const points: ForecastPoint[] = [];
  const totalMonths = years * 12;
  const monthlyReturn = Math.pow(1 + annualReturnPercent / 100, 1 / 12) - 1;
  const annualContributionIncrease = 1 + annualContributionIncreasePercent / 100;

  let value = initialValue;
  let totalContributions = initialValue;
  let currentMonthlyContribution = monthlyContributionAmount;

  points.push({
    year: 0,
    value,
    contributions: totalContributions,
    performance: 0,
  });

  for (let month = 1; month <= totalMonths; month += 1) {
    value *= 1 + monthlyReturn;
    value += currentMonthlyContribution;
    totalContributions += currentMonthlyContribution;

    if (month % 12 === 0) {
      points.push({
        year: month / 12,
        value,
        contributions: totalContributions,
        performance: value - totalContributions,
      });

      currentMonthlyContribution *= annualContributionIncrease;
    }
  }

  const finalValue = points[points.length - 1]?.value ?? initialValue;
  const finalContributions = points[points.length - 1]?.contributions ?? initialValue;

  return {
    finalValue,
    totalContributions: finalContributions,
    totalPerformance: finalValue - finalContributions,
    points,
  };
}

function ForecastChart({
  isPrivacyMode,
  projection,
}: {
  isPrivacyMode: boolean;
  projection: ForecastProjection;
}) {
  const data = projection.points;
  const chartWidth = 780;
  const chartHeight = 250;
  const topPadding = 18;
  const bottomPadding = 30;
  const values = data.flatMap((point) => [point.value, point.contributions]);
  const maxValue = Math.max(...values, 1);
  const range = Math.max(maxValue, 1);

  function pointToCoordinates(value: number, index: number) {
    const x = data.length === 1 ? chartWidth / 2 : (index / (data.length - 1)) * chartWidth;
    const y = topPadding + ((maxValue - value) / range) * (chartHeight - topPadding - bottomPadding);

    return { x, y };
  }

  function buildPath(selector: (point: ForecastPoint) => number) {
    return data
      .map((point, index) => {
        const coordinates = pointToCoordinates(selector(point), index);
        return `${index === 0 ? "M" : "L"}${coordinates.x.toFixed(2)} ${coordinates.y.toFixed(2)}`;
      })
      .join(" ");
  }

  const valuePath = buildPath((point) => point.value);
  const contributionPath = buildPath((point) => point.contributions);
  const yLabels = [maxValue, maxValue * 0.75, maxValue * 0.5, maxValue * 0.25, 0];

  return (
    <div className="forecast-chart">
      <div className="y-axis">
        {yLabels.map((value) => (
          <span key={value}>{displayCompactEuro(value, isPrivacyMode)}</span>
        ))}
      </div>

      <svg viewBox={`0 0 ${chartWidth} ${chartHeight}`} preserveAspectRatio="none" aria-label="Projection du patrimoine">
        {yLabels.map((value) => {
          const y = pointToCoordinates(value, 0).y;

          return (
            <line
              className="forecast-chart-grid-line"
              key={`grid-${value}`}
              x1="0"
              x2={chartWidth}
              y1={y}
              y2={y}
            />
          );
        })}

        <path d={contributionPath} className="forecast-chart-contribution-line" />
        <path d={valuePath} className="forecast-chart-value-line" />
      </svg>

      <div className="forecast-chart-footer">
        {data.map((point) => (
          <span key={point.year}>{point.year === 0 ? "Départ" : `A${point.year}`}</span>
        ))}
      </div>

      <div className="forecast-legend">
        <span><i className="forecast-dot value" /> Patrimoine estimé</span>
        <span><i className="forecast-dot contribution" /> Capital versé</span>
      </div>
    </div>
  );
}

function RecommendationsPage({
  accounts,
  allocationRows,
  isPrivacyMode,
  positions,
  summary,
}: {
  accounts: DashboardData["accounts"];
  allocationRows: AllocationDisplayRow[];
  isPrivacyMode: boolean;
  positions: PositionPageRow[];
  summary: { total: number; performance_amount: number; performance_percent: number; start_date: string };
}) {
  const [contributionInput, setContributionInput] = useState(() => readStoredValue("recommendations.contribution", String(monthlyContribution.amount)));
  const contributionAmount = Math.max(parseDecimal(contributionInput) || 0, 0);

  useEffect(() => {
    saveStoredValue("recommendations.contribution", contributionInput);
  }, [contributionInput]);
  const plan = buildRecommendationPlan(allocationRows, positions, accounts, summary.total, contributionAmount);
  const guidance = plan.guidance ?? buildPortfolioGuidance(summary.total);
  const topAction = plan.actions[0] ?? null;
  const totalRecommended = plan.actions.reduce((sum, action) => sum + action.amount, 0);

  return (
    <section className="page">
      <div className="title-block page-title-row">
        <div>
          <h1>Recommandations</h1>
          <p>Plan d’action concret basé sur les écarts d’allocation, la concentration et le prochain apport.</p>
        </div>

        <label className="recommendation-input">
          Prochain apport
          <input inputMode="decimal" onChange={(event) => setContributionInput(event.target.value)} value={contributionInput} />
        </label>
      </div>

      <div className="transaction-summary-grid recommendations-summary-grid">
        <MetricCard label="À investir" value={displayEuro(contributionAmount, isPrivacyMode)} note="montant simulé" />
        <MetricCard label="Priorité" value={topAction?.assetClass ?? "—"} note={topAction?.title ?? "aucune action"} />
        <MetricCard label="Montant conseillé" value={displayEuro(totalRecommended, isPrivacyMode)} note="selon écarts cible" />
        <MetricCard label="À éviter" value={String(plan.avoidances.length)} note="renforcements déconseillés" />
      </div>

      <div className="recommendations-layout">
        <article className="card recommendation-main-card">
          <div className="card-header">
            <h2>Plan d’action du mois</h2>
            <span className="status-pill connected">Rééquilibrage</span>
          </div>

          <p className="recommendation-main-message">{plan.mainMessage}</p>

          <div className="recommendation-action-list">
            {plan.actions.length > 0 ? (
              plan.actions.map((action, index) => (
                <div className={`recommendation-action ${action.priority}`} key={`${action.assetClass}-${index}`}>
                  <div className="recommendation-action-rank">{index + 1}</div>

                  <div>
                    <div className="recommendation-action-title">
                      <strong>{action.title}</strong>
                      <span>{action.assetClass}</span>
                    </div>
                    <p>{action.instrumentHint}</p>
                    <small>{action.reason}</small>
                  </div>

                  <div className="recommendation-action-amount">
                    <strong>{displayEuro(action.amount, isPrivacyMode)}</strong>
                    <span>{formatUnsignedPercent(action.percent)}</span>
                  </div>
                </div>
              ))
            ) : (
              <p className="muted">Aucune action d’achat proposée avec ce montant.</p>
            )}
          </div>
        </article>

        <article className="card recommendation-diagnostic-card">
          <h2>Diagnostic</h2>

          <div className="recommendation-guidance-box">
            <span>Cadre de gestion actuel</span>
            <strong>{guidance.title}</strong>
            <p>{guidance.subtitle}</p>

            <ul>
              {guidance.rules.map((rule) => (
                <li key={rule}>{rule}</li>
              ))}
            </ul>
          </div>

          <div className="recommendation-diagnostic-list">
            <div>
              <strong>Écart cible</strong>
              <p>{plan.targetGapMessage}</p>
            </div>

            <div>
              <strong>Concentration</strong>
              <p>{plan.concentrationMessage}</p>
            </div>

            <div>
              <strong>Principe</strong>
              <p>Les recommandations privilégient les nouveaux apports. L’objectif est de corriger sans vendre dans l’urgence.</p>
            </div>
          </div>
        </article>

        <article className="card recommendation-avoid-card">
          <h2>À ne pas renforcer maintenant</h2>
          <p className="muted">Ces lignes ou classes sont déjà trop lourdes ou moins prioritaires.</p>

          <div className="recommendation-avoid-list">
            {plan.avoidances.length > 0 ? (
              plan.avoidances.map((item) => (
                <div className={`recommendation-avoid ${item.severity}`} key={item.label}>
                  <strong>{item.label}</strong>
                  <p>{item.reason}</p>
                </div>
              ))
            ) : (
              <p className="muted">Aucune interdiction forte détectée. Le portefeuille semble proche de sa cible.</p>
            )}
          </div>
        </article>
      </div>
    </section>
  );
}

function buildRecommendationPlan(
  allocationRows: AllocationDisplayRow[],
  positions: PositionPageRow[],
  accounts: DashboardData["accounts"],
  totalValue: number,
  contributionAmount: number,
): RecommendationPlan {
  const guidance = buildPortfolioGuidance(totalValue);
  const normalizedRows = allocationRows.map((row) => ({
    bucket: row.bucket,
    targetPercent: row.targetPercent,
    actualPercent: row.actualPercent ?? 0,
    differencePercent: row.differencePercent ?? 0,
    value: row.value ?? 0,
  }));

  const postContributionTotal = Math.max(totalValue + contributionAmount, 0);

  const underweighted = normalizedRows
    .map((row) => {
      const missingPercent = row.targetPercent - row.actualPercent;
      const targetValueAfterContribution =
        postContributionTotal * (row.targetPercent / 100);
      const missingAmount = Math.max(targetValueAfterContribution - row.value, 0);

      return {
        ...row,
        missingPercent,
        missingAmount,
        targetValueAfterContribution,
      };
    })
    .filter((row) => row.missingAmount > 0.01)
    .sort((left, right) => right.missingAmount - left.missingAmount);

  const overweighted = normalizedRows
    .filter((row) => row.actualPercent - row.targetPercent > 1.5)
    .sort(
      (left, right) =>
        right.actualPercent -
        right.targetPercent -
        (left.actualPercent - left.targetPercent),
    );

  const hasPea = accounts.some((account) => account.account_type === "pea");
  const actions: RecommendationAction[] = [];
  let remainingContribution = contributionAmount;

  for (const row of underweighted) {
    if (remainingContribution <= 0.01) break;

    const amount = Math.round(
      Math.min(remainingContribution, row.missingAmount) * 100,
    ) / 100;

    if (amount <= 0.01) continue;

    actions.push({
      assetClass: row.bucket,
      amount,
      percent:
        contributionAmount > 0 ? (amount / contributionAmount) * 100 : 0,
      title: titleForRecommendation(row.bucket),
      instrumentHint: instrumentHintForRecommendation(row.bucket, hasPea),
      reason:
        `${row.bucket} manque d’environ ${formatEuro(row.missingAmount)} ` +
        `pour atteindre sa cible après cet apport : actuel ` +
        `${formatUnsignedPercent(row.actualPercent)}, cible ` +
        `${formatUnsignedPercent(row.targetPercent)}.`,
      priority:
        actions.length === 0
          ? "high"
          : actions.length === 1
            ? "medium"
            : "low",
    });

    remainingContribution =
      Math.round((remainingContribution - amount) * 100) / 100;
  }

  const avoidances: RecommendationAvoidance[] = [];

  for (const row of overweighted) {
    avoidances.push({
      label: `Classe ${row.bucket}`,
      reason: `${row.bucket} est déjà au-dessus de la cible : actuel ${formatUnsignedPercent(row.actualPercent)}, cible ${formatUnsignedPercent(row.targetPercent)}. Priorité aux autres classes.`,
      severity: "warning",
    });
  }

  const concentratedPositions = [...positions]
    .map((position) => ({ ...position, weight: totalValue > 0 ? (position.value / totalValue) * 100 : 0 }))
    .filter((position) => position.weight >= 12)
    .sort((left, right) => right.weight - left.weight)
    .slice(0, 4);

  for (const position of concentratedPositions) {
    avoidances.push({
      label: position.security_name,
      reason: `Cette ligne pèse ${formatUnsignedPercent(position.weight)} du portefeuille. Évite de la renforcer tant qu’elle reste aussi dominante.`,
      severity: "warning",
    });
  }

  if (actions.some((action) => action.assetClass === "ETF")) {
    avoidances.push({
      label: "Actions individuelles non prioritaires",
      reason: "Les ETF sont sous la cible : les nouveaux apports doivent d’abord améliorer la diversification globale.",
      severity: "info",
    });
  }

  return {
    actions,
    avoidances,
    guidance,
    mainMessage: actions.length > 0
      ? `Avec ${formatEuro(contributionAmount)}, Atlas affecte d’abord l’apport à la poche la plus en retard. Il passe à la suivante uniquement si la première atteint sa cible.`
      : "Le portefeuille est proche de son allocation cible ou le montant d’apport est nul. Aucun achat prioritaire n’est proposé.",
    targetGapMessage: underweighted.length > 0
      ? `Classe la plus en retard : ${underweighted[0].bucket}, avec ${formatUnsignedPercent(underweighted[0].missingPercent)} sous la cible.`
      : "Aucune poche n’est fortement sous-pondérée par rapport à la cible.",
    concentrationMessage: concentratedPositions.length > 0
      ? `Ligne la plus concentrée : ${concentratedPositions[0].security_name}, à ${formatUnsignedPercent(concentratedPositions[0].weight)} du portefeuille.`
      : "Aucune ligne ne dépasse le seuil de concentration de 12 %.",
  };
}

function buildPortfolioGuidance(totalValue: number): PortfolioGuidanceRule {
  if (totalValue < 1_000) {
    return {
      title: "Démarrage propre",
      subtitle: "Éviter la dispersion et construire une base simple.",
      rules: ["Limiter le nombre de lignes.", "Prioriser un ETF large plutôt que plusieurs petites positions.", "Garder une réserve de cash lisible."],
    };
  }

  if (totalValue < 5_000) {
    return {
      title: "Construction du socle",
      subtitle: "Le portefeuille doit rester simple et facile à renforcer.",
      rules: ["Renforcer les lignes centrales avant d’ajouter de nouveaux actifs.", "Éviter les achats trop petits et trop nombreux.", "Utiliser les nouveaux apports pour corriger l’allocation."],
    };
  }

  if (totalValue < 10_000) {
    return {
      title: "Allocation cible",
      subtitle: "Le portefeuille commence à devoir suivre une vraie structure.",
      rules: ["Comparer l’allocation réelle à l’allocation cible.", "Renforcer en priorité les classes sous-pondérées.", "Éviter de renforcer les lignes déjà dominantes."],
    };
  }

  if (totalValue < 25_000) {
    return {
      title: "Pilotage régulier",
      subtitle: "La performance et la concentration deviennent importantes.",
      rules: ["Suivre la performance hors apports.", "Limiter la concentration par ligne.", "Rééquilibrer principalement avec les nouveaux versements."],
    };
  }

  if (totalValue < 50_000) {
    return {
      title: "Diversification avancée",
      subtitle: "Éviter de dépendre d’une seule zone ou d’un seul secteur.",
      rules: ["Surveiller l’exposition France, luxe, tech et US.", "Diversifier les enveloppes et les classes d’actifs.", "Corriger progressivement plutôt que vendre dans l’urgence."],
    };
  }

  if (totalValue < 100_000) {
    return {
      title: "Maîtrise du risque",
      subtitle: "La priorité devient la robustesse globale du patrimoine.",
      rules: ["Contrôler la volatilité globale.", "Garder une liquidité de sécurité suffisante.", "Formaliser des règles d’arbitrage."],
    };
  }

  return {
    title: "Optimisation patrimoniale",
    subtitle: "Le portefeuille doit rester lisible malgré sa taille.",
    rules: ["Optimiser les enveloppes fiscales.", "Comparer rendement, risque et liquidité.", "Éviter d’ajouter de la complexité inutile."],
  };
}

function titleForRecommendation(assetClass: string) {
  const titles: Record<string, string> = {
    ETF: "Acheter en priorité",
    Actions: "Renforcer sélectivement",
    Crypto: "Renforcer prudemment",
    Cash: "Garder en liquidité",
  };

  return titles[assetClass] ?? "Renforcer";
}

function instrumentHintForRecommendation(assetClass: string, hasPea: boolean) {
  const peaText = hasPea ? " via le PEA" : "";

  const hints: Record<string, string> = {
    ETF: `ETF Monde ou ETF S&P 500${peaText}. L’objectif est d’augmenter la diversification internationale.`,
    Actions: "Actions de qualité, mais seulement hors lignes déjà trop lourdes. Évite de renforcer une concentration existante.",
    Crypto: "BTC / ETH uniquement si la classe crypto reste sous la cible et si tu acceptes la volatilité.",
    Cash: "Cash disponible, Livret A ou réserve de sécurité. À privilégier si la liquidité est trop basse.",
  };

  return hints[assetClass] ?? "Renforcement selon la classe sous-pondérée.";
}


function AllocationPage({
  accounts,
  allocationRows,
  isPrivacyMode,
  positions,
  securities,
  summary,
}: {
  accounts: DashboardData["accounts"];
  allocationRows: AllocationDisplayRow[];
  isPrivacyMode: boolean;
  positions: PositionPageRow[];
  securities: DbSecurity[];
  summary: { total: number; performance_amount: number; performance_percent: number; start_date: string };
}) {
  const totalValue = Math.max(summary.total, 0);
  const normalizedClassRows = allocationRows.map((row) => ({
    label: row.bucket,
    value: row.value ?? 0,
    percent: row.actualPercent ?? 0,
    targetPercent: row.targetPercent,
    differencePercent: row.differencePercent ?? 0,
    color: colorForBucket(row.bucket),
  }));

  const accountRows = buildAccountDistributionRows(accounts, totalValue);
  const accountClassRows = buildAccountClassDistribution(accounts, positions);
  const positionRows = buildPositionDistributionRows(positions, totalValue);
  const classDonut = buildDistributionDonut(normalizedClassRows);
  const accountDonut = buildDistributionDonut(accountRows);
  const largestClass = [...normalizedClassRows].sort((left, right) => right.value - left.value)[0];
  const largestAccount = [...accountRows].sort((left, right) => right.value - left.value)[0];
  const cashRow = normalizedClassRows.find((row) => row.label === "Cash");

  return (
    <section className="page">
      <div className="title-block">
        <h1>Répartition</h1>
        <p>Analyse de la composition du portefeuille par classe d’actifs, compte, enveloppe et ligne.</p>
      </div>

      <div className="transaction-summary-grid allocation-summary-grid">
        <MetricCard label="Patrimoine financier" value={displayEuro(totalValue, isPrivacyMode)} note="base de calcul" />
        <MetricCard label="Classe principale" value={largestClass ? formatUnsignedPercent(largestClass.percent) : "—"} note={largestClass?.label ?? "aucune"} />
        <MetricCard label="Compte principal" value={largestAccount ? formatUnsignedPercent(largestAccount.percent) : "—"} note={largestAccount?.label ?? "aucun"} />
        <MetricCard label="Cash" value={cashRow ? formatUnsignedPercent(cashRow.percent) : "—"} note={displayEuro(cashRow?.value ?? 0, isPrivacyMode)} />
      </div>

      <div className="allocation-dashboard-grid">
        <article className="card allocation-analysis-card">
          <h2>Répartition par classe</h2>

          <div className="allocation-analysis-row">
            <div className="allocation-large-donut" style={{ background: classDonut }} />

            <div className="allocation-detail-list">
              <div className="distribution-line distribution-line-header">
                <span />
                <strong>Classe</strong>
                <p>Actuel</p>
                <em>Idéal</em>
              </div>

              {normalizedClassRows.map((row) => (
                <DistributionLine
                  key={row.label}
                  isPrivacyMode={isPrivacyMode}
                  row={row}
                  showTarget
                />
              ))}
            </div>
          </div>
        </article>

        <article className="card allocation-analysis-card">
          <h2>Répartition par compte</h2>

          <div className="allocation-analysis-row">
            <div className="allocation-large-donut" style={{ background: accountDonut }} />

            <div className="allocation-detail-list">
              {accountRows.map((row) => (
                <DistributionLine
                  key={row.label}
                  isPrivacyMode={isPrivacyMode}
                  row={row}
                />
              ))}
            </div>
          </div>
        </article>

        <SectorAllocationCard
          isPrivacyMode={isPrivacyMode}
          positions={positions}
          securities={securities}
          accounts={accounts}
        />

        <article className="card allocation-wide-card">
          <h2>Classes par compte</h2>
          <p className="muted">Lecture par enveloppe : PEA, CTO, Livret A, compte crypto, compte courant.</p>

          <div className="account-class-list">
            {accountClassRows.map((account) => (
              <div className="account-class-row" key={account.accountName}>
                <div className="account-class-label">
                  <strong>{account.accountName}</strong>
                  <span>{displayEuro(account.totalValue, isPrivacyMode)}</span>
                </div>

                <div className="stacked-bar">
                  {account.rows.map((row) => (
                    <span
                      key={row.label}
                      style={{
                        width: `${Math.max(row.percent, 0.5)}%`,
                        background: row.color,
                      }}
                      title={`${row.label} · ${formatUnsignedPercent(row.percent)}`}
                    />
                  ))}
                </div>

                <div className="account-class-breakdown">
                  {account.rows.map((row) => (
                    <small key={row.label}>
                      {row.label} · {formatUnsignedPercent(row.percent)}
                    </small>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </article>

        <article className="card allocation-wide-card">
          <h2>Actions / ETF / Crypto / Cash par compte</h2>
          <p className="muted">Vue détaillée pour comprendre où sont logées les classes d’actifs.</p>

          <table className="allocation-table">
            <thead>
              <tr>
                <th>Compte</th>
                <th>ETF</th>
                <th>Actions</th>
                <th>Crypto</th>
                <th>Cash</th>
                <th>Total</th>
              </tr>
            </thead>

            <tbody>
              {accountClassRows.map((account) => {
                const byLabel = new Map(account.rows.map((row) => [row.label, row]));

                return (
                  <tr key={account.accountName}>
                    <td>{account.accountName}</td>
                    <td>{displayEuro(byLabel.get("ETF")?.value ?? 0, isPrivacyMode)}</td>
                    <td>{displayEuro(byLabel.get("Actions")?.value ?? 0, isPrivacyMode)}</td>
                    <td>{displayEuro(byLabel.get("Crypto")?.value ?? 0, isPrivacyMode)}</td>
                    <td>{displayEuro(byLabel.get("Cash")?.value ?? 0, isPrivacyMode)}</td>
                    <td className="amount-cell">{displayEuro(account.totalValue, isPrivacyMode)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </article>

        <article className="card allocation-wide-card">
          <h2>Poids par ligne</h2>
          <p className="muted">Les plus grosses positions expliquent la concentration réelle du portefeuille.</p>

          <div className="position-weight-list">
            {positionRows.map((row) => (
              <div className="position-weight-row" key={row.label}>
                <div>
                  <strong>{row.label}</strong>
                  <span>{row.detail}</span>
                </div>

                <div className="target-bar">
                  <span style={{ width: `${Math.min(Math.max(row.percent, 0), 100)}%` }} />
                </div>

                <p>{formatUnsignedPercent(row.percent)}</p>
                <small>{displayEuro(row.value, isPrivacyMode)}</small>
              </div>
            ))}
          </div>
        </article>
      </div>
    </section>
  );
}

function DistributionLine({
  isPrivacyMode,
  row,
  showTarget = false,
}: {
  isPrivacyMode: boolean;
  row: DistributionRow;
  showTarget?: boolean;
}) {
  return (
    <div className="distribution-line">
      <span style={{ background: row.color }} />

      <div>
        <strong>{row.label}</strong>
        <small>{displayEuro(row.value, isPrivacyMode)}</small>
      </div>

      <p>{formatUnsignedPercent(row.percent)}</p>

      {showTarget ? (
        <em className="distribution-target">
          {formatUnsignedPercent(row.targetPercent ?? 0)}
        </em>
      ) : null}
    </div>
  );
}



type PerformanceLedgerPositionState = {
  accountId: string;
  accountName: string;
  securityId: string;
  securityName: string;
  quantity: number;
  averageCost: number;
  realizedGain: number;
  dividends: number;
  tradingFees: number;
};

type PerformanceAccountRow = {
  accountId: string;
  accountName: string;
  currentValue: number;
  deposits: number;
  withdrawals: number;
  openingCapital: number;
  transferBalance: number;
  netContributions: number;
  totalGain: number;
  unrealizedGain: number;
  realizedGain: number;
  dividends: number;
  standaloneFees: number;
  tradingFees: number;
};

type PerformancePositionRow = PositionPageRow & {
  realizedGain: number;
  dividends: number;
  totalResult: number;
};

type DatedCashFlow = {
  date: Date;
  amount: number;
};

function performanceLedgerKey(accountId: string, securityId: string) {
  return `${accountId}|||${securityId}`;
}

function performanceDate(value: string) {
  const date = new Date(`${value}T12:00:00`);

  return Number.isNaN(date.getTime()) ? null : date;
}

function calculateXirrPercent(flows: DatedCashFlow[]) {
  const validFlows = flows
    .filter((flow) => Number.isFinite(flow.amount) && !Number.isNaN(flow.date.getTime()))
    .sort((left, right) => left.date.getTime() - right.date.getTime());

  if (
    validFlows.length < 2
    || !validFlows.some((flow) => flow.amount < 0)
    || !validFlows.some((flow) => flow.amount > 0)
  ) {
    return null;
  }

  const firstDate = validFlows[0].date.getTime();

  function npv(rate: number) {
    if (rate <= -1) {
      return Number.POSITIVE_INFINITY;
    }

    return validFlows.reduce((sum, flow) => {
      const years =
        (flow.date.getTime() - firstDate) / (365.25 * 24 * 60 * 60 * 1000);

      return sum + flow.amount / Math.pow(1 + rate, years);
    }, 0);
  }

  const candidates = [
    -0.9999, -0.99, -0.95, -0.9, -0.75, -0.5, -0.25,
    0, 0.03, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 25, 100, 1_000,
  ];

  let lower = candidates[0];
  let lowerValue = npv(lower);
  let upper: number | null = null;

  for (const candidate of candidates.slice(1)) {
    const candidateValue = npv(candidate);

    if (Math.abs(candidateValue) < 0.000001) {
      return candidate * 100;
    }

    if (
      Number.isFinite(lowerValue)
      && Number.isFinite(candidateValue)
      && Math.sign(lowerValue) !== Math.sign(candidateValue)
    ) {
      upper = candidate;
      break;
    }

    lower = candidate;
    lowerValue = candidateValue;
  }

  if (upper === null) {
    return null;
  }

  let upperBound: number = upper;

  for (let iteration = 0; iteration < 120; iteration += 1) {
    const middle: number = (lower + upperBound) / 2;
    const middleValue = npv(middle);

    if (!Number.isFinite(middleValue)) {
      lower = middle;
      continue;
    }

    if (Math.abs(middleValue) < 0.000001) {
      return middle * 100;
    }

    if (Math.sign(middleValue) === Math.sign(lowerValue)) {
      lower = middle;
      lowerValue = middleValue;
    } else {
      upperBound = middle;
    }
  }

  return ((lower + upperBound) / 2) * 100;
}

function buildDetailedPerformanceLedger(
  accounts: DashboardData["accounts"],
  positions: PositionPageRow[],
  transactions: DbTransaction[],
  currentTotal: number,
) {
  const includedAccounts = accounts.filter(
    (account) => account.include_in_net_worth,
  );
  const includedAccountIds = new Set(
    includedAccounts.map((account) => account.id),
  );
  const includedPositions = positions.filter((position) =>
    includedAccountIds.has(position.account_id)
  );

  const positionStates = new Map<string, PerformanceLedgerPositionState>();
  const accountRows = new Map<string, PerformanceAccountRow>();

  for (const account of includedAccounts) {
    accountRows.set(account.id, {
      accountId: account.id,
      accountName: account.name,
      currentValue: account.total_value,
      deposits: 0,
      withdrawals: 0,
      openingCapital: 0,
      transferBalance: 0,
      netContributions: 0,
      totalGain: 0,
      unrealizedGain: 0,
      realizedGain: 0,
      dividends: 0,
      standaloneFees: 0,
      tradingFees: 0,
    });
  }

  let deposits = 0;
  let withdrawals = 0;
  let openingCapital = 0;
  let dividends = 0;
  let standaloneFees = 0;
  let tradingFees = 0;
  let issueCount = 0;
  let openingAdjustmentCount = 0;
  let firstTransactionDate = "";
  const investorCashFlows: DatedCashFlow[] = [];

  function accountRow(accountId: string | null | undefined) {
    return accountId ? accountRows.get(accountId) ?? null : null;
  }

  function stateFor(transaction: DbTransaction) {
    const accountId = transaction.account_id ?? "";
    const securityId = transaction.security_id ?? "";

    if (!accountId || !securityId) {
      return null;
    }

    const key = performanceLedgerKey(accountId, securityId);
    const existing = positionStates.get(key);

    if (existing) {
      return existing;
    }

    const position = includedPositions.find(
      (item) =>
        item.account_id === accountId
        && item.security_id === securityId
    );

    const state: PerformanceLedgerPositionState = {
      accountId,
      accountName:
        transaction.account_name
        ?? position?.account_name
        ?? accountRow(accountId)?.accountName
        ?? "Compte inconnu",
      securityId,
      securityName:
        transaction.security_name
        ?? position?.security_name
        ?? "Actif inconnu",
      quantity: 0,
      averageCost: 0,
      realizedGain: 0,
      dividends: 0,
      tradingFees: 0,
    };

    positionStates.set(key, state);
    return state;
  }

  function pushInvestorFlow(dateValue: string, amount: number) {
    const date = performanceDate(dateValue);

    if (date && Math.abs(amount) > 0.000001) {
      investorCashFlows.push({ date, amount });
    }
  }

  function addContribution(
    accountId: string,
    date: string,
    amount: number,
    kind: "deposit" | "opening",
  ) {
    if (!Number.isFinite(amount) || Math.abs(amount) <= 0.000001) {
      return;
    }

    const row = accountRow(accountId);

    if (amount >= 0) {
      if (kind === "deposit") row && (row.deposits += amount);
      if (kind === "opening") row && (row.openingCapital += amount);

      if (kind === "deposit") deposits += amount;
      if (kind === "opening") openingCapital += amount;

      pushInvestorFlow(date, -amount);
    } else {
      const absoluteAmount = Math.abs(amount);

      if (kind === "deposit") row && (row.withdrawals += absoluteAmount);
      if (kind === "opening") row && (row.openingCapital -= absoluteAmount);

      if (kind === "deposit") withdrawals += absoluteAmount;
      if (kind === "opening") openingCapital -= absoluteAmount;

      pushInvestorFlow(date, absoluteAmount);
    }
  }

  const sortedTransactions = chronologicalTransactions(transactions);

  for (const transaction of sortedTransactions) {
    if (!firstTransactionDate || transaction.date < firstTransactionDate) {
      firstTransactionDate = transaction.date;
    }

    const amount = Number(transaction.amount ?? 0);
    const quantity = Number(transaction.quantity ?? 0);
    const price = Number(transaction.price ?? 0);
    const fees = Number(transaction.fees ?? 0);
    const accountId = transaction.account_id;
    const fromAccountId = transaction.from_account_id;
    const toAccountId = transaction.to_account_id;
    const accountIncluded = Boolean(
      accountId && includedAccountIds.has(accountId)
    );
    const fromIncluded = Boolean(
      fromAccountId && includedAccountIds.has(fromAccountId)
    );
    const toIncluded = Boolean(
      toAccountId && includedAccountIds.has(toAccountId)
    );

    if (transaction.transaction_type === "deposit") {
      const target = toAccountId ?? accountId;
      if (target && includedAccountIds.has(target)) {
        addContribution(target, transaction.date, amount, "deposit");
      }
      continue;
    }

    if (transaction.transaction_type === "withdrawal") {
      const source = fromAccountId ?? accountId;
      if (source && includedAccountIds.has(source)) {
        addContribution(source, transaction.date, -amount, "deposit");
      }
      continue;
    }

    if (transaction.transaction_type === "transfer") {
      if (fromIncluded && fromAccountId) {
        const row = accountRow(fromAccountId);
        row && (row.transferBalance -= amount);
      }

      if (toIncluded && toAccountId) {
        const row = accountRow(toAccountId);
        row && (row.transferBalance += amount);
      }

      if (fromIncluded && !toIncluded && fromAccountId) {
        withdrawals += amount;
        pushInvestorFlow(transaction.date, amount);
      } else if (!fromIncluded && toIncluded && toAccountId) {
        deposits += amount;
        pushInvestorFlow(transaction.date, -amount);
      }

      continue;
    }

    if (transaction.transaction_type === "opening_cash") {
      if (accountIncluded && accountId) {
        openingAdjustmentCount += 1;
        addContribution(accountId, transaction.date, amount, "opening");
      }
      continue;
    }

    if (transaction.transaction_type === "opening_position") {
      if (!accountIncluded || !accountId) {
        continue;
      }

      openingAdjustmentCount += 1;
      const state = stateFor(transaction);
      const openingCost = quantity * price;

      if (!state || !Number.isFinite(quantity) || !Number.isFinite(price)) {
        issueCount += 1;
        continue;
      }

      if (quantity > 0) {
        const previousCost = state.quantity * state.averageCost;
        const nextQuantity = state.quantity + quantity;
        state.quantity = nextQuantity;
        state.averageCost =
          nextQuantity > 0
            ? (previousCost + openingCost) / nextQuantity
            : 0;
      } else {
        state.quantity += quantity;
      }

      addContribution(accountId, transaction.date, openingCost, "opening");
      continue;
    }

    if (transaction.transaction_type === "buy") {
      if (!accountIncluded || !accountId) {
        continue;
      }

      const state = stateFor(transaction);

      if (!state || quantity <= 0 || price <= 0) {
        issueCount += 1;
        continue;
      }

      const totalCost = quantity * price + fees;
      const previousCost = state.quantity * state.averageCost;
      const nextQuantity = state.quantity + quantity;

      state.quantity = nextQuantity;
      state.averageCost =
        nextQuantity > 0 ? (previousCost + totalCost) / nextQuantity : 0;
      state.tradingFees += fees;
      tradingFees += fees;

      const row = accountRow(accountId);
      if (row) row.tradingFees += fees;
      continue;
    }

    if (transaction.transaction_type === "sell") {
      if (!accountIncluded || !accountId) {
        continue;
      }

      const state = stateFor(transaction);

      if (!state || quantity <= 0 || price <= 0) {
        issueCount += 1;
        continue;
      }

      if (quantity > state.quantity + 0.000001) {
        issueCount += 1;
      }

      const soldQuantity = Math.min(quantity, Math.max(state.quantity, 0));
      const soldCost = soldQuantity * state.averageCost;
      const proceeds = quantity * price - fees;
      const realizedGain = proceeds - soldCost;

      state.quantity = Math.max(state.quantity - quantity, 0);
      state.realizedGain += realizedGain;
      state.tradingFees += fees;
      tradingFees += fees;

      const row = accountRow(accountId);
      if (row) {
        row.realizedGain += realizedGain;
        row.tradingFees += fees;
      }
      continue;
    }

    if (transaction.transaction_type === "dividend") {
      const dividendAccountId =
        accountId ?? toAccountId ?? null;

      if (
        !dividendAccountId
        || !includedAccountIds.has(dividendAccountId)
      ) {
        continue;
      }

      dividends += amount;
      const row = accountRow(dividendAccountId);
      if (row) row.dividends += amount;

      const state = stateFor({
        ...transaction,
        account_id: dividendAccountId,
      });

      if (state) state.dividends += amount;
      continue;
    }

    if (transaction.transaction_type === "fee") {
      const feeAccountId = accountId ?? fromAccountId ?? null;

      if (!feeAccountId || !includedAccountIds.has(feeAccountId)) {
        continue;
      }

      standaloneFees += amount;
      const row = accountRow(feeAccountId);
      if (row) row.standaloneFees += amount;
    }
  }

  const currentCostBasis = includedPositions.reduce(
    (sum, position) => sum + position.cost,
    0,
  );
  const unrealizedGain = includedPositions.reduce(
    (sum, position) => sum + position.performance_amount,
    0,
  );
  const tradeHistory = buildTrades(transactions, includedPositions, includedAccountIds);
  // One source of truth for realized P&L in the dashboard and trade history.
  for (const state of positionStates.values()) state.realizedGain = 0;
  for (const row of accountRows.values()) row.realizedGain = 0;
  for (const trade of tradeHistory.trades) {
    const state = positionStates.get(tradeKey(trade.accountId, trade.securityId));
    if (state) state.realizedGain += trade.realized;
    const row = accountRows.get(trade.accountId);
    if (row) row.realizedGain += trade.realized;
  }
  const realizedGain = tradeHistory.trades.reduce((sum, trade) => sum + trade.realized, 0);
  const netContributions = openingCapital + deposits - withdrawals;
  const totalGain = currentTotal - netContributions;
  const totalGainPercent =
    netContributions > 0 ? (totalGain / netContributions) * 100 : 0;
  const explainedGain =
    realizedGain + unrealizedGain + dividends - standaloneFees;
  const unexplainedDifference = totalGain - explainedGain;

  const externalFlows = [...investorCashFlows];
  if (currentTotal > 0) {
    investorCashFlows.push({ date: new Date(), amount: currentTotal });
  }

  const xirrPercent = calculateXirrPercent(investorCashFlows);

  for (const position of includedPositions) {
    const row = accountRow(position.account_id);
    if (row) row.unrealizedGain += position.performance_amount;
  }

  const detailedPositionRows: PerformancePositionRow[] = includedPositions
    .map((position) => {
      const state = positionStates.get(
        performanceLedgerKey(position.account_id, position.security_id),
      );
      const positionRealizedGain = state?.realizedGain ?? 0;
      const positionDividends = state?.dividends ?? 0;

      return {
        ...position,
        realizedGain: positionRealizedGain,
        dividends: positionDividends,
        totalResult:
          position.performance_amount
          + positionRealizedGain
          + positionDividends,
      };
    })
    .sort((left, right) => right.totalResult - left.totalResult);

  const detailedAccountRows = [...accountRows.values()]
    .map((row) => {
      const netAccountContributions =
        row.openingCapital
        + row.deposits
        - row.withdrawals
        + row.transferBalance;

      return {
        ...row,
        netContributions: netAccountContributions,
        totalGain: row.currentValue - netAccountContributions,
      };
    })
    .sort((left, right) => right.currentValue - left.currentValue);

  return {
    tradeHistory,
    externalFlows,
    currentCostBasis,
    deposits,
    withdrawals,
    openingCapital,
    netContributions,
    totalGain,
    totalGainPercent,
    unrealizedGain,
    realizedGain,
    dividends,
    standaloneFees,
    tradingFees,
    totalFees: standaloneFees + tradingFees,
    explainedGain,
    unexplainedDifference,
    xirrPercent,
    issueCount,
    openingAdjustmentCount,
    firstTransactionDate,
    positionRows: detailedPositionRows,
    accountRows: detailedAccountRows,
  };
}

const ALL_PERFORMANCE_ACCOUNTS = "";

function PerformanceScopePanel({
  active, accounts, historyRecovery, isPrivacyMode, positions, transactions, loadError, onRefresh,
}: {
  active: boolean;
  accounts: DbAccount[];
  historyRecovery: React.ReactNode;
  isPrivacyMode: boolean;
  positions: PositionPageRow[];
  transactions: DbTransaction[];
  loadError: string | null;
  onRefresh: () => Promise<void>;
}) {
  const [pickedAccount, setPickedAccount] = useState(ALL_PERFORMANCE_ACCOUNTS);
  const [retry, setRetry] = useState(0);
  const [view, setView] = useState<
    { key: string; data: DashboardData; error?: never } |
    { key: string; error: string; data?: never } | null
  >(null);
  const selectedAccount = accounts.some((account) => account.id === pickedAccount)
    ? pickedAccount : ALL_PERFORMANCE_ACCOUNTS;
  const accountIds = useMemo(
    () => selectedAccount ? [selectedAccount] : accounts.map((account) => account.id),
    [accounts, selectedAccount],
  );
  const scopeKey = JSON.stringify(accountIds);
  useEffect(() => {
    if (!active || !accountIds.length) return;
    let cancelled = false;
    setView(null);
    void getScopedDashboardData(accountIds).then(
      (data) => { if (!cancelled) setView({ key: scopeKey, data }); },
      (error: unknown) => { if (!cancelled) setView({ key: scopeKey, error: String(error) }); },
    );
    return () => { cancelled = true; };
  }, [active, accountIds, scopeKey, transactions, positions, retry]);

  const result = view?.key === scopeKey ? view : null;
  const error = result?.error ?? loadError;
  const controls = (
    <label className="performance-account-filter">
      <span>Compte</span>
      <select value={selectedAccount} onChange={(event) => {
        setView(null);
        setPickedAccount(event.target.value);
      }}>
        <option value={ALL_PERFORMANCE_ACCOUNTS}>Tous les comptes</option>
        {accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
      </select>
    </label>
  );

  return <section className="page performance-engine-page">
    <div className="title-block page-title-row"><h1>Performance</h1>{controls}</div>
    {result?.data && !error ? <MemoPerformancePage
      historyRecovery={historyRecovery}
      accounts={result.data.accounts}
      isPrivacyMode={isPrivacyMode}
      positions={positions}
      snapshots={result.data.snapshots}
      summary={result.data.summary}
      transactions={transactions}
    /> : error ? <div role="alert">
      <p className="error-text">Impossible de charger la performance : {error}</p>
      <button className="secondary-action" type="button" onClick={() => {
        if (loadError) void onRefresh();
        else setRetry((value) => value + 1);
      }}>Réessayer</button>
    </div> : <p className="muted" role="status">{accountIds.length ? "Chargement de la performance…" : "Aucun compte disponible."}</p>}
  </section>;
}

function PerformancePage({
  historyRecovery,
  accounts,
  isPrivacyMode,
  positions,
  snapshots,
  summary,
  transactions,
}: {
  historyRecovery: React.ReactNode;
  accounts: DashboardData["accounts"];
  isPrivacyMode: boolean;
  positions: PositionPageRow[];
  snapshots: DashboardData["snapshots"];
  summary: {
    total: number;
    performance_amount: number;
    performance_percent: number;
    start_date: string;
  };
  transactions: DbTransaction[];
}) {
  const ledger = buildDetailedPerformanceLedger(
    accounts,
    positions,
    transactions,
    summary.total,
  );
  const [historyPeriod, setHistoryPeriod] = useState<ChartPeriod>("all");
  const tradeStats = summarizeTrades(ledger.tradeHistory.trades);
  const performanceAnalytics = buildPerformanceAnalytics(
    { ...summary, performance_percent: ledger.totalGainPercent },
    snapshots,
    ledger.externalFlows,
  );
  const twr = buildTimeWeightedReturn([...snapshots, {date: new Date().toLocaleDateString("sv-SE"), total_value:summary.total}], ledger.externalFlows);
  const classPerformanceRows = buildPerformanceBreakdown(
    ledger.positionRows,
    summary.total,
    "asset_class",
  );
  const xirrText =
    ledger.xirrPercent === null
      ? "—"
      : formatSignedPercent(ledger.xirrPercent);
  const discrepancyIsMaterial =
    Math.abs(ledger.unexplainedDifference) > 0.02;

  return (
    <>
      <div className="performance-engine-grid">
        <div className="signature-performance-hero">
        <article className="signature-performance-main">
          <div className="card-header">
            <div>
              <h2>Valeur du portefeuille</h2>
              <p className="muted">
                Historique des valorisations
              </p>
            </div>
            <div className="atlas-period-switch" aria-label="Période">
              {chartPeriodOptions.map(option => <button key={option.value} type="button" aria-pressed={historyPeriod === option.value} onClick={() => setHistoryPeriod(option.value)}>{option.label}</button>)}
            </div>
          </div>

          <PortfolioChart
            period={historyPeriod}
            snapshots={snapshots}
            currentTotal={summary.total}
            netContributions={ledger.netContributions}
            flows={ledger.externalFlows}
            isPrivacyMode={isPrivacyMode}
            signatureMetrics={[
              {label:"Gain total",value:displayEuro(ledger.totalGain,isPrivacyMode),note:formatSignedPercent(ledger.totalGainPercent)+" depuis l’ouverture",tone:ledger.totalGain>=0?"positive":"negative"},
              {label:"Rendement annualisé",value:xirrText,note:"XIRR · flux pris en compte"},
              {label:"Rendement TWR",value:twr.percent===null?"—":formatSignedPercent(twr.percent),note:twr.estimated||snapshots.some(p=>p.reconstructed)?"Rendement lié estimé":"Rendement lié non annualisé",tone:twr.percent===null?"":twr.percent>=0?"positive":"negative"},
              {label:"Plus-value réalisée",value:displayEuro(ledger.realizedGain,isPrivacyMode),note:"Net des frais d’ordres",tone:ledger.realizedGain>=0?"positive":"negative"},
            ]}
          />
          {historyRecovery}
        </article>

        <article className="signature-performance-origin performance-composition-card">
          <div className="card-header performance-section-header">
            <div>
              <h2>Origine des gains</h2>
              <p className="muted">
                Décomposition du résultat
              </p>
            </div>
          </div>

          <div className="signature-result-total"><span>Résultat net</span><strong className={ledger.totalGain>=0?"positive":"negative"}>{displayEuro(ledger.totalGain,isPrivacyMode)}</strong></div>
          <div className="signature-origin-bar" aria-hidden="true">{[ledger.realizedGain,ledger.unrealizedGain,ledger.dividends,-ledger.standaloneFees].map((value,index)=>Math.abs(value)>0?<span key={index} style={{flexGrow:Math.abs(value)}} className={value<0?"signature-origin-loss":""}/>:null)}</div>
          <div className="performance-composition-list">
            <div>
              <span>Plus-value latente</span>
              <strong className={ledger.unrealizedGain >= 0 ? "positive" : "negative"}>
                {displayEuro(ledger.unrealizedGain, isPrivacyMode)}
              </strong>
            </div>
            <div>
              <span>Plus-value réalisée</span>
              <strong className={ledger.realizedGain >= 0 ? "positive" : "negative"}>
                {displayEuro(ledger.realizedGain, isPrivacyMode)}
              </strong>
            </div>
            <div>
              <span>Dividendes</span>
              <strong className="positive">
                {displayEuro(ledger.dividends, isPrivacyMode)}
              </strong>
            </div>
            <div>
              <span>Frais autonomes</span>
              <strong className="negative">
                − {displayEuro(ledger.standaloneFees, isPrivacyMode)}
              </strong>
            </div>
            <div><span>Frais enregistrés (dont frais d’ordres)</span><strong>{displayEuro(ledger.totalFees,isPrivacyMode)}</strong></div>
            <div className="performance-composition-total">
              <span>Performance expliquée</span>
              <strong className={ledger.explainedGain >= 0 ? "positive" : "negative"}>
                {displayEuro(ledger.explainedGain, isPrivacyMode)}
              </strong>
            </div>
          </div>

          {discrepancyIsMaterial ? (
            <p className="performance-engine-warning">
              Écart non expliqué :{" "}
              {displayEuro(ledger.unexplainedDifference, isPrivacyMode)}.
              Il provient généralement d’un historique incomplet, d’un cash
              initial manquant ou d’un ajustement d’ouverture.
            </p>
          ) : (
            <p className="performance-engine-ok">
              Le gain total est cohérent avec les opérations enregistrées.
            </p>
          )}
          <p className="signature-origin-foot">Les frais d’ordres sont déjà déduits des plus-values. Les frais autonomes ne sont déduits qu’une fois.</p>
        </article>
        </div>

        <div className="signature-trade-analysis">
        <article className="atlas-trade-stats signature-quality">
          <div className="card-header"><div><h2>Qualité des trades</h2><p className="muted">Statistiques sur les cycles clôturés avec coût connu, hors dividendes.</p></div><strong>{tradeStats.verified} / {tradeStats.closed} analysables</strong></div>
          <TradeStatistics stats={tradeStats} isPrivacyMode={isPrivacyMode} />
          {ledger.tradeHistory.issues > 0 ? <p className="performance-engine-warning">{ledger.tradeHistory.issues} anomalie(s) dans l’historique. Les résultats incertains sont exclus des statistiques ; une vente sans coût connu n’est pas assimilée à un bénéfice.</p> : null}
        </article>
          <article className="signature-best-assets">
            <div className="card-header"><div><h2>Meilleurs actifs</h2><p className="muted">Classement par gain net connu · trades ouverts et clôturés.</p></div></div>
            <SignatureBestAssets trades={ledger.tradeHistory.trades} isPrivacyMode={isPrivacyMode} />
          </article>
        </div>

        <article className="card performance-card performance-twr-card">
          <div className="card-header">
            <div><h2>Rendement temps-pondéré (TWR)</h2><p className="muted">Performance liée, neutralisant les apports et retraits.</p></div>
            <strong className={twr.percent===null?"":twr.percent>=0?"positive":"negative"}>{twr.percent===null?"—":formatSignedPercent(twr.percent)}</strong>
          </div>
          <SignatureReturnChart data={twr.series} />
          {twr.unavailable ? <p className="signature-history-note" role="status">Calcul interrompu : capital nul ou flux incompatibles.</p> : null}
          <InfoHelp label="Méthode de calcul du rendement TWR">{twr.unavailable?"Calcul interrompu : capital nul ou flux incompatibles.":twr.estimated?"Estimation Modified Dietz sur les intervalles incomplets : apports en début de journée, retraits en fin de journée.":"Apports en début de journée, retraits en fin de journée ; rendement non annualisé."} {twr.gaps>0?` ${twr.gaps} intervalle(s) de plus de 7 jours sans mesure.`:""} Base 0 % à la première valorisation positive ; le calcul dépend de la qualité des valorisations. {snapshots.some(p=>p.reconstructed)?"Certaines valorisations sont reconstituées à partir des cours locaux.":""}</InfoHelp>
        </article>
        <article className="card performance-card">
          <div className="card-header"><div><h2>Gain sur apports nets</h2><p className="muted">Gain / apports nets recalculés depuis les transactions à chaque date.</p></div><strong>{formatSignedPercent(performanceAnalytics.returnPercent)}</strong></div>
          <SignatureReturnChart data={performanceAnalytics.returnSeries} />
        </article>
        <article className="card performance-card performance-flow-card">
          <div className="card-header performance-section-header">
            <div>
              <h2>Apports nets : flux et cumul</h2>
              <p className="muted">
                Les barres montrent le flux net de chaque mois. La courbe
                montre le cumul des apports du périmètre.
              </p>
            </div>
          </div>

          <PerformanceMiniChart
            data={performanceAnalytics.externalFlowSeries}
            emptyMessage="Aucun apport ou retrait détecté."
            formatter={(value) => formatChartAxisEuro(value, isPrivacyMode)}
            kind="contributions"
          />
        </article>



      </div>

      <article className="card performance-wide-card performance-engine-table-card">
        <div className="card-header">
          <div>
            <h2>Positions ouvertes : PRU contre cours actuel</h2>
            <p className="muted">
              Le PRU reflète les achats historiques. Le cours actuel valorise
              la position aujourd’hui.
            </p>
          </div>
          <span className="status-pill connected">
            {ledger.positionRows.length} position(s)
          </span>
        </div>

        <div className="performance-engine-table-scroll">
          <table className="performance-breakdown-table performance-engine-table">
            <thead>
              <tr>
                <th>Actif</th>
                <th>Compte</th>
                <th>Quantité</th>
                <th>PRU</th>
                <th>Cours actuel</th>
                <th>Valeur</th>
                <th>Latent</th>
                <th>Réalisé</th>
                <th>Dividendes</th>
                <th>Résultat total</th>
              </tr>
            </thead>

            <tbody>
              {ledger.positionRows.map((position) => (
                <tr key={position.position_id}>
                  <td>
                    <strong>{position.security_name}</strong>
                    <small>{position.ticker} · {position.asset_class}</small>
                  </td>
                  <td>{position.account_name}</td>
                  <td>{formatQuantity(position.quantity)}</td>
                  <td>{displayEuro(position.average_price, isPrivacyMode)}</td>
                  <td>{displayEuro(position.current_price, isPrivacyMode)}</td>
                  <td>{displayEuro(position.value, isPrivacyMode)}</td>
                  <td className={position.performance_amount >= 0 ? "positive" : "negative"}>
                    {displayEuro(position.performance_amount, isPrivacyMode)}
                    <small>{formatSignedPercent(position.performance_percent)}</small>
                  </td>
                  <td className={position.realizedGain >= 0 ? "positive" : "negative"}>
                    {displayEuro(position.realizedGain, isPrivacyMode)}
                  </td>
                  <td>{displayEuro(position.dividends, isPrivacyMode)}</td>
                  <td className={position.totalResult >= 0 ? "positive" : "negative"}>
                    {displayEuro(position.totalResult, isPrivacyMode)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </article>

      <article className="card performance-wide-card performance-engine-table-card">
        <div className="card-header">
          <div>
            <h2>Résultat par compte</h2>
            <p className="muted">
              Les transferts entre comptes sont intégrés au compte concerné,
              mais restent neutres pour le portefeuille global.
            </p>
          </div>
        </div>

        <div className="performance-engine-table-scroll">
          <table className="performance-breakdown-table performance-engine-table">
            <thead>
              <tr>
                <th>Compte</th>
                <th>Valeur actuelle</th>
                <th>Apports nets</th>
                <th>Gain total</th>
                <th>Latent</th>
                <th>Réalisé</th>
                <th>Dividendes</th>
                <th>Frais</th>
              </tr>
            </thead>

            <tbody>
              {ledger.accountRows.map((account) => (
                <tr key={account.accountId}>
                  <td>{account.accountName}</td>
                  <td>{displayEuro(account.currentValue, isPrivacyMode)}</td>
                  <td>{displayEuro(account.netContributions, isPrivacyMode)}</td>
                  <td className={account.totalGain >= 0 ? "positive" : "negative"}>
                    {displayEuro(account.totalGain, isPrivacyMode)}
                  </td>
                  <td className={account.unrealizedGain >= 0 ? "positive" : "negative"}>
                    {displayEuro(account.unrealizedGain, isPrivacyMode)}
                  </td>
                  <td className={account.realizedGain >= 0 ? "positive" : "negative"}>
                    {displayEuro(account.realizedGain, isPrivacyMode)}
                  </td>
                  <td>{displayEuro(account.dividends, isPrivacyMode)}</td>
                  <td>{displayEuro(account.standaloneFees + account.tradingFees, isPrivacyMode)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </article>

      <article className="card performance-wide-card performance-engine-table-card">
        <div className="card-header">
          <div>
            <h2>Plus-value latente par classe</h2>
            <p className="muted">
              Cette table porte uniquement sur les positions encore ouvertes.
            </p>
          </div>
          <span className="status-pill connected">Cours actuels</span>
        </div>

        <table className="performance-breakdown-table">
          <thead>
            <tr>
              <th>Classe</th>
              <th>Lignes</th>
              <th>Valeur</th>
              <th>Prix de revient</th>
              <th>Perf.</th>
              <th>Perf. %</th>
              <th>Poids</th>
            </tr>
          </thead>

          <tbody>
            {classPerformanceRows.map((row) => (
              <tr key={row.label}>
                <td>{row.label}</td>
                <td>{row.count}</td>
                <td>{displayEuro(row.value, isPrivacyMode)}</td>
                <td>{displayEuro(row.cost, isPrivacyMode)}</td>
                <td className={row.performanceAmount >= 0 ? "positive" : "negative"}>
                  {displayEuro(row.performanceAmount, isPrivacyMode)}
                </td>
                <td className={row.performanceAmount >= 0 ? "positive" : "negative"}>
                  {formatSignedPercent(row.performancePercent)}
                </td>
                <td>{formatUnsignedPercent(row.weight)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </article>
    </>
  );
}

type ChartPeriod = "1m" | "6m" | "1y" | "all";

const chartPeriodOptions: { value: ChartPeriod; label: string }[] = [
  { value: "1m", label: "1M" },
  { value: "6m", label: "6M" },
  { value: "1y", label: "1A" },
  { value: "all", label: "Tous" },
];

function chartPeriodDays(period: ChartPeriod) {
  if (period === "1m") return 31;
  if (period === "6m") return 183;
  if (period === "1y") return 365;
  return null;
}

function parseChartTimestamp(value: string) {
  const timestamp = new Date(value).getTime();

  return Number.isFinite(timestamp) ? timestamp : null;
}

function HistoryRecovery({busy,result,error,onRecover}:{busy:boolean;result:HistoryBackfillSummary|null;error:string|null;onRecover:()=>void}) {
  return <div className="signature-history-recovery">
    <button className="secondary-action" type="button" disabled={busy} onClick={onRecover}>{busy?"Récupération des cours historiques…":"Compléter l’historique"}</button>
    <InfoHelp label="À propos de la récupération de l’historique">Récupère jusqu’à 5 ans de cours journaliers Yahoo Finance, convertit les cotations USD en EUR à la date du cours et conserve les cotations EUR existantes.</InfoHelp>
    {error?<p role="alert" className="error-text">{error}</p>:null}
    {result?<div role="status"><p>{result.imported} cours ajoutés · {result.assets} actif(s) traité(s). Le graphique est recalculé à partir du journal local.</p>{result.errors.length?<details><summary>{result.errors.length} actif(s) non récupéré(s)</summary><ul>{result.errors.map((e,i)=><li key={i}>{e}</li>)}</ul></details>:null}</div>:null}
  </div>;
}

function PortfolioChart({
  currentTotal,
  isPrivacyMode,
  period,
  snapshots,
  netContributions,
  flows,
  signatureMetrics,
}: {
  currentTotal: number;
  isPrivacyMode: boolean;
  period: ChartPeriod;
  snapshots: DashboardData["snapshots"];
  netContributions?: number;
  flows?: DatedCashFlow[];
  signatureMetrics?: {label:string;value:string;note:string;tone?:string}[];
}) {
  const [hoverDate, setHoverDate] = useState<number | null>(null);
  const [showCapital, setShowCapital] = useState(false);
  const now = new Date();
  const today = now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-" + String(now.getDate()).padStart(2, "0");
  const todayMs = Date.parse(today);
  const day = 86400000;
  const byDate = new Map<number, {value:number; reconstructed:boolean}>();
  for (const snapshot of snapshots) {
    const time = parseChartTimestamp(snapshot.date);
    if (time !== null && time <= todayMs && Number.isFinite(snapshot.total_value)) byDate.set(time, {value:snapshot.total_value,reconstructed:!!snapshot.reconstructed});
  }
  byDate.set(todayMs, {value:currentTotal,reconstructed:false});
  const all = [...byDate.entries()].sort((a,b) => a[0]-b[0]).map(([time,point]) => ({ date: new Date(time).toISOString().slice(0,10), ...point, time }));
  const days = chartPeriodDays(period);
  const start = days ? todayMs - days * day : Math.min(all[0].time, todayMs - day, ...(flows ?? []).map(f => Date.parse(f.date.toISOString().slice(0,10))));
  const data = all.filter(p => p.time >= start);
  const cash = new Map<number, number>();
  for (const flow of flows ?? []) {
    const d = flow.date;
    const time = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
    if (time <= todayMs) cash.set(time, (cash.get(time) ?? 0) - flow.amount);
  }
  let capital = 0;
  const capitalPoints: {time: number; value: number}[] = [];
  for (const [time, delta] of [...cash.entries()].sort((a,b) => a[0]-b[0])) {
    if (time < start) { capital += delta; continue; }
    if (!capitalPoints.length) capitalPoints.push({time:start,value:capital});
    capitalPoints.push({time,value:capital});
    capital += delta;
    capitalPoints.push({time,value:capital});
  }
  if (flows && netContributions !== undefined) {
    if (!capitalPoints.length) capitalPoints.push({time:start,value:capital});
    capitalPoints.push({time:todayMs,value:netContributions});
  }
  const scale = buildNiceChartScale([...data.map(p=>p.value), ...(showCapital ? capitalPoints.map(p=>p.value) : [])], { includeZero: false, targetIntervals: 5 });
  const w = 1000, h = 300, left = 78, right = 970, top = 18, bottom = 258;
  const x = (time:number) => left + (time-start)/Math.max(todayMs-start,day)*(right-left);
  const y = (value:number) => top + (scale.max-value)/Math.max(scale.max-scale.min, 0.000001)*(bottom-top);
  const path = (points: {time:number;value:number}[]) => points.map((p,i)=>(i?"L":"M")+x(p.time)+" "+y(p.value)).join(" ");
  const gaps = data.slice(1).filter((p,i) => p.time-data[i].time>7*day).length;
  const reconstructedCount=data.filter(p=>p.reconstructed).length;
  const monthTicks:number[] = [];
  const cursor = new Date(start);
  cursor.setUTCDate(1);
  if (cursor.getTime()<start) cursor.setUTCMonth(cursor.getUTCMonth()+1);
  while (cursor.getTime() <= todayMs) {
    monthTicks.push(cursor.getTime());
    cursor.setUTCMonth(cursor.getUTCMonth()+1);
  }
  const ticks = monthTicks.length ? monthTicks.filter((_,i)=>i%Math.max(1,Math.ceil(monthTicks.length/12))===0) : [start,todayMs];
  const selected = hoverDate === null ? data[data.length-1] : data.reduce((best,p)=>Math.abs(p.time-hoverDate)<Math.abs(best.time-hoverDate)?p:best,data[0]);
  const selectedCapital = flows ? [...cash.entries()].filter(([time]) => time<=selected.time).reduce((sum,[,amount])=>sum+amount,0) : null;
  return <div className={signatureMetrics?"atlas-wealth-chart signature-wealth-chart":"atlas-wealth-chart"}>
    <div className="atlas-chart-readout">
      <div><small>{selected.time === todayMs ? "Aujourd’hui" : formatDate(selected.date)}{selected.reconstructed?" · reconstitué":""}</small><strong>{displayEuro(selected.value,isPrivacyMode)}</strong></div>
      {selectedCapital !== null ? <div><small>Apports nets</small><strong>{displayEuro(selectedCapital,isPrivacyMode)}</strong></div> : null}
      {selectedCapital !== null ? <div><small>Gain</small><strong className={selected.value-selectedCapital>=0?"positive":"negative"}>{displayEuro(selected.value-selectedCapital,isPrivacyMode)}</strong></div> : null}
    </div>
    {signatureMetrics?<div className="signature-hero-metrics">{signatureMetrics.map(m=><div key={m.label}><small>{m.label}</small><strong className={m.tone}>{m.value}</strong><span>{m.note}</span></div>)}</div>:null}
    <div className="atlas-chart-legend"><span><i className="atlas-wealth-key"/> Patrimoine</span>{flows ? <label className="atlas-capital-toggle"><input type="checkbox" checked={showCapital} onChange={event=>setShowCapital(event.target.checked)}/><i className="atlas-capital-key"/> Apports nets</label>:null}{reconstructedCount>0?<span><i className="signature-reconstructed-key"/> Reconstitué</span>:null}{gaps>0?<span><i className="atlas-gap-key"/> Historique manquant</span>:null}</div>
    <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Évolution du patrimoine selon les dates réelles" onMouseLeave={()=>setHoverDate(null)} onMouseMove={event=>{
      const svg=event.currentTarget;
      const point=svg.createSVGPoint(); point.x=event.clientX; point.y=event.clientY;
      const matrix=svg.getScreenCTM(); if(!matrix)return;
      const local=point.matrixTransform(matrix.inverse());
      setHoverDate(start+Math.max(0,Math.min(1,(local.x-left)/(right-left)))*(todayMs-start));
    }}>
      {scale.ticks.map(value=><g key={value}><line className="atlas-chart-grid" x1={left} x2={right} y1={y(value)} y2={y(value)}/><text x={left-12} y={y(value)+4} textAnchor="end">{formatChartAxisEuro(value,isPrivacyMode)}</text></g>)}
      {ticks.map(time=><text key={time} x={x(time)} y={bottom+24} textAnchor="middle">{new Date(time).toLocaleDateString("fr-FR",{month:"short",year:"2-digit",timeZone:"UTC",day:monthTicks.length?undefined:"numeric"})}</text>)}
      {data.slice(1).map((p,i)=>p.time-data[i].time<=7*day?<path key={`fill-${p.time}`} d={`${path([data[i],p])} L${x(p.time)} ${bottom} L${x(data[i].time)} ${bottom} Z`} className="signature-wealth-fill"/>:null)}
      {showCapital && capitalPoints.length>1 ? <path d={path(capitalPoints)} className="atlas-capital-line"/>:null}
      {data.slice(1).map((p,i)=><path key={p.time} d={path([data[i],p])} className={p.time-data[i].time>7*day?"atlas-wealth-line atlas-missing-line":p.reconstructed||data[i].reconstructed?"atlas-wealth-line signature-reconstructed-line":"atlas-wealth-line"}/>)}
      {data.map(p=><circle key={p.time} cx={x(p.time)} cy={y(p.value)} r={p.time===todayMs?4:data.length>100?0:1.6} className="atlas-wealth-dot"><title>{p.date} · {displayEuro(p.value,isPrivacyMode)}</title></circle>)}
      {hoverDate!==null?<g><line x1={x(selected.time)} x2={x(selected.time)} y1={top} y2={bottom} className="atlas-chart-cursor"/><circle cx={x(selected.time)} cy={y(selected.value)} r={5} className="atlas-wealth-dot"/></g>:null}
    </svg>
    <div className="atlas-chart-foot"><InfoHelp label="À propos des valorisations du graphique">{data.length} valorisation(s), dont {reconstructedCount} reconstituée(s) depuis les transactions et les cours locaux (dernier cours connu, 4 jours maximum). {gaps || data[0].time-start>7*day ? "Pointillés : absence de mesure sur plus de 7 jours." : ""}{data.length===1?" Pas d’autre mesure disponible sur cette période.":""}</InfoHelp></div>
  </div>;
}

function SignatureReturnChart({data}:{data:PerformanceSeriesPoint[]}) {
  const [hover,setHover]=useState<number|null>(null);
  const rows=[...data].filter(p=>Number.isFinite(p.value)&&parsePerformanceDate(p.date)>0).sort((a,b)=>a.date.localeCompare(b.date));
  if(rows.length<2)return <p className="muted">Historique insuffisant pour calculer ce rendement.</p>;
  const w=720,h=240,left=65,right=700,top=16,bottom=202;
  const first=parsePerformanceDate(rows[0].date),last=parsePerformanceDate(rows[rows.length-1].date);
  const hasGaps=rows.slice(1).some((p,i)=>parsePerformanceDate(p.date)-parsePerformanceDate(rows[i].date)>7*86400000);
  const scale=buildNiceChartScale(rows.map(p=>p.value),{includeZero:true,targetIntervals:4});
  const x=(date:string)=>left+(parsePerformanceDate(date)-first)/Math.max(last-first,86400000)*(right-left);
  const y=(value:number)=>top+(scale.max-value)/Math.max(scale.max-scale.min,0.000001)*(bottom-top);
  const selected=hover===null?rows[rows.length-1]:rows.reduce((best,p)=>Math.abs(parsePerformanceDate(p.date)-hover)<Math.abs(parsePerformanceDate(best.date)-hover)?p:best,rows[0]);
  return <div><svg className="signature-return-chart" viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Historique du rendement en pourcentage" onMouseLeave={()=>setHover(null)} onMouseMove={e=>{const svg=e.currentTarget;const matrix=svg.getScreenCTM();if(!matrix)return;const p=svg.createSVGPoint();p.x=e.clientX;p.y=e.clientY;const px=p.matrixTransform(matrix.inverse()).x;setHover(first+Math.max(0,Math.min(1,(px-left)/(right-left)))*(last-first));}}>
  {scale.ticks.map(v=><g key={v}><line className="sig-grid" x1={left} x2={right} y1={y(v)} y2={y(v)}/><text x={left-8} y={y(v)+4} textAnchor="end">{formatSignedPercent(v)}</text></g>)}
  {Array.from({length:5},(_,i)=>{const t=first+(last-first)*i/4;return <text key={i} x={left+(right-left)*i/4} y={bottom+24} textAnchor={i===0?"start":i===4?"end":"middle"}>{new Date(t).toLocaleDateString("fr-FR",{month:"short",year:"2-digit"})}</text>})}
  {rows.slice(1).map((p,i)=><path key={p.date} className={parsePerformanceDate(p.date)-parsePerformanceDate(rows[i].date)>7*86400000?"sig-line sig-dashed":"sig-line"} d={`M${x(rows[i].date)} ${y(rows[i].value)}L${x(p.date)} ${y(p.value)}`}/>)}
  <circle className="sig-dot" cx={x(rows[rows.length-1].date)} cy={y(rows[rows.length-1].value)} r="4"/>
  {hover!==null?<g><line className="sig-grid" x1={x(selected.date)} x2={x(selected.date)} y1={top} y2={bottom}/><circle className="sig-dot" cx={x(selected.date)} cy={y(selected.value)} r="4"/></g>:null}
  </svg><p className="signature-history-note">{formatDate(selected.date)} · <strong>{formatSignedPercent(selected.value)}</strong> {hasGaps?" · pointillés : intervalle sans mesure":""}</p></div>;
}

function SignatureBestAssets({trades,isPrivacyMode}:{trades:Trade[];isPrivacyMode:boolean}) {
  const groups=new Map<string,{name:string;gain:number;count:number}>();
  for(const trade of trades) {
    const gain=tradeResult(trade);
    if(gain===null)continue;
    const previous=groups.get(trade.securityId)??{name:trade.asset,gain:0,count:0};
    previous.gain+=gain;previous.count++;groups.set(trade.securityId,previous);
  }
  const rows=[...groups.entries()].sort((a,b)=>b[1].gain-a[1].gain).slice(0,5);
  const max=Math.max(1,...rows.map(([,r])=>Math.abs(r.gain)));
  return rows.length?<div className="signature-ranking">{rows.map(([key,r])=><div key={key}><div><strong>{r.name}</strong><small>{r.count} trade(s)</small></div><strong className={r.gain>=0?"positive":"negative"}>{displayEuro(r.gain,isPrivacyMode)}</strong><span className="signature-ranking-track"><span className={r.gain<0?"signature-ranking-loss":""} style={{width:`${Math.abs(r.gain)/max*100}%`}}/></span></div>)}</div>:<p className="muted">Aucun trade avec résultat exploitable.</p>;
}

function TradeStatistics({stats,isPrivacyMode}:{stats:ReturnType<typeof summarizeTrades>;isPrivacyMode:boolean}) {
  const money=(v:number|null)=>v===null?"—":displayEuro(v,isPrivacyMode);
  const pct=(v:number|null)=>v===null?"—":formatSignedPercent(v);
  const entries = [
    ["Trades clôturés", String(stats.closed), stats.open+" en cours"],
    ["Taux de réussite", stats.winRate===null?"—":formatUnsignedPercent(stats.winRate), stats.winners+" gagnants · "+stats.losers+" perdants · "+stats.flat+" neutres"],
    ["Rendement moyen", pct(stats.avgReturn), "moyenne simple par trade"],
    ["Capital moyen engagé", money(stats.avgInvested), "achats et renforcements"],
    ["Gain moyen", money(stats.avgGain), "net des frais d’ordres"],
    ["Rendement pondéré net", pct(stats.weightedReturn), "gain / total des achats, réinvestissements inclus"],
    ["Rendement pondéré avant frais", pct(stats.weightedReturnBeforeFees), "hors frais d’ordres"],
    ["Gain net des trades clôturés", money(stats.totalGain), "hors positions ouvertes et dividendes"],
    ["Gain moyen gagnant", money(stats.avgWin), "trades gagnants"],
    ["Perte moyenne", money(stats.avgLoss), "trades perdants"],
    ["Profit factor", stats.profitFactor===null?(stats.winners>0?"∞":"—"):stats.profitFactor.toLocaleString("fr-FR",{minimumFractionDigits:2,maximumFractionDigits:2}), "gains / pertes absolues"],
    ["Durée moyenne", stats.avgDays===null?"—":stats.avgDays.toLocaleString("fr-FR",{maximumFractionDigits:1})+" j", "achat initial à clôture"],
    ["Meilleur trade",pct(stats.best),"rendement net"],
    ["Pire trade",pct(stats.worst),"rendement net"],
    ["Capital total engagé", money(stats.totalInvested), "inclut les capitaux réinvestis"],
    ["Frais des trades clôturés", money(stats.closedFees), "déjà déduits des gains"],
  ];
  return <div className="atlas-trade-stat-grid">{entries.map(([label,value,note])=><div key={label}><small>{label}</small><strong>{value}</strong><span>{note}</span></div>)}</div>;
}

function TradeHistory({trades,issues,isPrivacyMode}:{trades:Trade[];issues:number;isPrivacyMode:boolean}) {
  const [filter,setFilter]=useState<"all"|"open"|"closed">("all");
  const [search,setSearch]=useState("");
  const [sort,setSort]=useState<"sum"|"gain"|"return"|"name">("sum");
  const [expanded,setExpanded]=useState<Set<string>>(new Set());
  const money=(v:number|null)=>v===null?"—":displayEuro(v,isPrivacyMode);
  const pct=(v:number|null)=>v===null?"—":formatSignedPercent(v);
  const grouped=new Map<string,Trade[]>();
  for (const trade of trades) {
    if (filter==="open" && trade.closed || filter==="closed" && !trade.closed) continue;
    if (!(trade.asset+" "+trade.ticker+" "+trade.account).toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())) continue;
    const key=tradeKey(trade.accountId,trade.securityId);
    grouped.set(key,[...(grouped.get(key)??[]),trade]);
  }
  const groups=[...grouped.entries()].map(([key,rows])=>{
    const valid=rows.filter(t=>tradeReturn(t)!==null);
    const gain=valid.reduce((sum,t)=>sum+tradeResult(t)!,0);
    const capital=valid.reduce((sum,t)=>sum+t.invested,0);
    const points=valid.reduce((sum,t)=>sum+tradeReturn(t)!,0);
    return {key,rows:rows.sort((a,b)=>a.opened.localeCompare(b.opened)),gain,points,weighted:capital>0?gain/capital*100:null,valid:valid.length};
  }).sort((a,b)=>sort==="name"?a.rows[0].asset.localeCompare(b.rows[0].asset):sort==="return"?(b.weighted??-Infinity)-(a.weighted??-Infinity):sort==="sum"?(b.valid?b.points:-Infinity)-(a.valid?a.points:-Infinity):b.gain-a.gain);
  return <article className="card atlas-trade-history">
    <div className="card-header"><div><h2>Historique des trades</h2><p className="muted">Un trade commence au premier achat et se termine à la vente complète. Les renforcements et ventes partielles restent dans le même cycle.</p></div><strong>{trades.length} trades</strong></div>
    <div className="atlas-trade-controls">
      <div className="atlas-period-switch">{(["all","open","closed"] as const).map(f=><button type="button" key={f} aria-pressed={filter===f} onClick={()=>setFilter(f)}>{f==="all"?"Tous":f==="open"?"En cours":"Clôturés"}</button>)}</div>
      <input aria-label="Rechercher un actif" placeholder="Rechercher un actif…" value={search} onChange={e=>setSearch(e.target.value)}/>
      <select aria-label="Classer les actifs" value={sort} onChange={e=>setSort(e.target.value as typeof sort)}><option value="sum">Somme des rendements ↓</option><option value="gain">Gain en €</option><option value="return">Rendement pondéré</option><option value="name">Nom de l’actif</option></select>
      <button type="button" onClick={()=>setExpanded(expanded.size?new Set():new Set(groups.map(g=>g.key)))}>{expanded.size?"Tout replier":"Tout déplier"}</button>
    </div>
    <div className="performance-engine-table-scroll"><table className="performance-breakdown-table atlas-trade-table"><thead><tr><th>Actif / compte</th><th>Trades</th><th>Gain net connu</th><th>Somme des rendements</th><th>Rendement pondéré</th></tr></thead><tbody>
    {groups.map(g=><Fragment key={g.key}>
      <tr className="atlas-trade-group"><td><button type="button" aria-expanded={expanded.has(g.key)} onClick={()=>setExpanded(old=>{const next=new Set(old); if(next.has(g.key))next.delete(g.key);else next.add(g.key);return next;})}>{expanded.has(g.key)?"▾":"▸"} {g.rows[0].asset}<small>{g.rows[0].ticker} · {g.rows[0].account}</small></button></td><td>{g.rows.length} <small>{g.rows.filter(t=>!t.closed).length} en cours</small></td><td className={g.gain>=0?"positive":"negative"}>{money(g.valid?g.gain:null)}{g.valid<g.rows.length?<small>Partiel</small>:null}</td><td className={g.valid?(g.points>=0?"positive":"negative"):""}>{g.valid?pct(g.points):"—"}</td><td>{pct(g.weighted)}</td></tr>
      {expanded.has(g.key)?<tr><td colSpan={5}><div className="atlas-trade-detail"><table><thead><tr><th>Cycle</th><th>Entrée / sortie</th><th>Capital engagé</th><th>Ventes nettes</th><th>Réalisé connu</th><th>Valeur restante</th><th>Frais</th><th>Gain / rendement</th></tr></thead><tbody>
      {g.rows.map((t,i)=>{const gain=tradeResult(t);return <tr key={t.id}><td>#{i+1}<small>{t.closed?"Clôturé":"En cours"}{t.estimatedOpening?" · ouverture reconstituée":""}{t.incomplete?" · historique incomplet":""}</small></td><td>{t.opened||"Inconnue"}<small>{t.closed??"—"}</small></td><td>{money(t.invested)}</td><td>{money(t.proceeds)}</td><td>{money(t.realized)}</td><td>{money(t.closed?0:t.currentValue)}</td><td>{money(t.fees)}</td><td className={gain===null?"":gain>=0?"positive":"negative"}>{money(gain)}<small>{pct(tradeReturn(t))}</small></td></tr>})}
      </tbody></table></div></td></tr>:null}
    </Fragment>)}
    </tbody></table></div>
    {!groups.length?<p className="muted">Aucun trade pour ce filtre.</p>:null}
    <p className="muted atlas-chart-foot">Les rendements s’additionnent en points (10 % + 10 % = 20 points), sans être un rendement composé. Le rendement pondéré divise le gain net par le capital engagé, y compris les capitaux réinvestis ; ce n’est ni le TWR ni le rendement global du portefeuille. Dividendes non inclus.{issues?" Des données manquantes empêchent de chiffrer certains cycles.":""}</p>
  </article>;
}

function PositionsPage({
  accounts,
  transactions,
  isPrivacyMode,
  positions,
  securities,
  positionsError,
  priceUpdateSummary,
}: {
  accounts: DashboardData["accounts"];
  transactions: DbTransaction[];
  isPrivacyMode: boolean;
  positions: PositionPageRow[];
  securities: DbSecurity[];
  positionsError: string | null;
  priceUpdateSummary: PriceUpdateSummary | null;
}) {
  const [positionTab,setPositionTab] = useState<"open"|"history">("open");
  const [priceDetails,setPriceDetails] = useState(false);
  const [detailPositionId, setDetailPositionId] = useState<string | null>(null);
  const detailPosition = positions.find((position) => position.position_id === detailPositionId);
  const history = useMemo(() => buildTrades(transactions, positions, new Set(accounts.map(account => account.id))), [accounts, transactions, positions]);
  const totalValue = positions.reduce((sum, position) => sum + position.value, 0);
  const totalCost = positions.reduce((sum, position) => sum + position.cost, 0);
  const totalPerformance = totalValue - totalCost;
  const suspiciousPositions = positions.filter((position) => position.price_warning);
  const updatedBySecurityId = new Map((priceUpdateSummary?.updated ?? []).map((line) => [line.security_id, line]));
  const errorBySecurityId = new Map((priceUpdateSummary?.errors ?? []).map((line) => [line.security_id, line]));

  return (
    <section className="page">
      <div className="title-block page-title-row">
        <div>
          <h1>Positions</h1>
          <p>Positions ouvertes, historique complet des trades et classement par actif.</p>
        </div>
      </div>

      <div className="signature-position-tabs" role="tablist" aria-label="Positions"><button type="button" role="tab" aria-selected={positionTab==="open"} onClick={()=>setPositionTab("open")}>Positions ouvertes</button><button type="button" role="tab" aria-selected={positionTab==="history"} onClick={()=>setPositionTab("history")}>Historique des trades</button></div>
      <div hidden={positionTab!=="open"}>
      <div className="transaction-summary-grid positions-summary-grid signature-summary">
        <MetricCard label="Valeur positions" value={displayEuro(totalValue, isPrivacyMode)} note="hors cash" />
        <MetricCard label="Prix de revient" value={displayEuro(totalCost, isPrivacyMode)} note="coût estimé" />
        <MetricCard label="Perf. latente" value={displayEuro(totalPerformance, isPrivacyMode)} note={formatSignedPercent(totalCost > 0 ? (totalPerformance / totalCost) * 100 : 0)} />
        <MetricCard label="À vérifier" value={String(suspiciousPositions.length)} note="cours suspects" />
      </div>

      <article className="card transactions-card positions-table-card">
        <div className="transactions-header">
          <div>
            <h2>Positions ouvertes</h2>
            <p>Cette page sert à repérer immédiatement un cours aberrant après une mise à jour.</p>
          </div>
          <button className="signature-price-toggle" type="button" aria-expanded={priceDetails} onClick={()=>setPriceDetails(v=>!v)}>{priceDetails?"Masquer les détails des cours":"Détails des cours"}</button>
        </div>

        {positionsError ? <p className="error-text">{positionsError}</p> : null}

        <div className="signature-table-scroll"><table className="transactions-table positions-table">
          <thead>
            <tr>
              <th>Actif</th>
              <th>Ticker</th>
              <th>Compte</th>
              <th>Classe</th>
              <th>Quantité</th>
              <th>PRU</th>
              <th>Cours</th>
              {priceDetails?<th>Source</th>:null}
              {priceDetails?<th>Date prix</th>:null}
              {priceDetails?<th>Symbole testé</th>:null}
              {priceDetails?<th>Erreur prix</th>:null}
              <th>Valeur</th>
              <th>Perf.</th>
              <th>Alerte</th>
            </tr>
          </thead>
          <tbody>
            {positions.map((position) => (
              <tr key={position.position_id} className={position.price_warning ? "position-row-warning" : undefined}>
                <td><button className="position-detail-trigger" type="button" aria-haspopup="dialog" title="Voir la fiche et le graphique" onClick={() => setDetailPositionId(position.position_id)}>{position.security_name}</button></td>
                <td>{position.ticker}</td>
                <td>{position.account_name}</td>
                <td>{position.asset_class}</td>
                <td>{formatQuantity(position.quantity)}</td>
                <td>{displayEuro(position.average_price, isPrivacyMode)}</td>
                <td>{displayEuro(position.current_price, isPrivacyMode)}</td>
                {priceDetails?<td>{updatedBySecurityId.get(position.security_id)?.source ?? position.price_source ?? "manual"}</td>:null}
                {priceDetails?<td>{position.price_date ?? "—"}</td>:null}
                {priceDetails?<td>{updatedBySecurityId.get(position.security_id)?.used_symbol ?? errorBySecurityId.get(position.security_id)?.used_symbol ?? position.ticker}</td>:null}
                {priceDetails?<td className="price-error-cell">{errorBySecurityId.get(position.security_id)?.message ?? "—"}</td>:null}
                <td className="amount-cell">{displayEuro(position.value, isPrivacyMode)}</td>
                <td className={position.performance_amount >= 0 ? "positive" : "negative"}>
                  {displayEuro(position.performance_amount, isPrivacyMode)} ({formatSignedPercent(position.performance_percent)})
                </td>
                <td>{position.price_warning ? <span className="warning-badge">À vérifier</span> : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </article></div>
      <div hidden={positionTab!=="history"}><TradeHistory trades={history.trades} issues={history.issues} isPrivacyMode={isPrivacyMode} /></div>
      {detailPosition ? <PositionDetail
        key={detailPosition.position_id}
        position={detailPosition}
        security={securities.find((security) => security.id === detailPosition.security_id)}
        transactions={transactions}
        privateMode={isPrivacyMode}
        onClose={() => setDetailPositionId(null)}
      /> : null}
    </section>
  );
}


function TransactionsPage({
  accounts,
  isPrivacyMode,
  onTransactionCreated,
  positions,
  securities,
  transactions,
  transactionsError,
}: {
  accounts: DashboardData["accounts"];
  isPrivacyMode: boolean;
  onTransactionCreated: () => Promise<void>;
  positions: PositionPageRow[];
  securities: DbSecurity[];
  transactions: DbTransaction[];
  transactionsError: string | null;
}) {
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingTransaction, setEditingTransaction] = useState<DbTransaction | null>(null);
  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>([]);
  const [transactionSearch, setTransactionSearch] = useState("");
  const [transactionTypeFilter, setTransactionTypeFilter] = useState("all");
  const [transactionPeriodFilter, setTransactionPeriodFilter] = useState<"all" | "30d" | "90d" | "365d">("all");
  const [visibleTransactionLimit, setVisibleTransactionLimit] = useState(50);
  const [transactionPendingDeletion, setTransactionPendingDeletion] = useState<DbTransaction | null>(null);
  const [isDeletingTransaction, setIsDeletingTransaction] = useState(false);
  const [deleteTransactionError, setDeleteTransactionError] = useState<string | null>(null);

  const visibleTransactions = transactions.filter(
    (transaction) => !["opening_position", "opening_cash"].includes(transaction.transaction_type)
  );
  const technicalTransactionCount = transactions.length - visibleTransactions.length;

  function toggleAccountFilter(accountId: string) {
    setSelectedAccountIds((current) => (
      current.includes(accountId)
        ? current.filter((selectedId) => selectedId !== accountId)
        : [...current, accountId]
    ));
  }

  function transactionMatchesPeriod(transaction: DbTransaction) {
    if (transactionPeriodFilter === "all") {
      return true;
    }

    const numberOfDays = {
      "30d": 30,
      "90d": 90,
      "365d": 365,
    }[transactionPeriodFilter];

    const transactionDate = new Date(`${transaction.date}T00:00:00`);
    const minimumDate = new Date();
    minimumDate.setHours(0, 0, 0, 0);
    minimumDate.setDate(minimumDate.getDate() - numberOfDays);

    return !Number.isNaN(transactionDate.getTime()) && transactionDate >= minimumDate;
  }

  const normalizedSearch = transactionSearch.trim().toLowerCase();

  const filteredTransactions = visibleTransactions.filter((transaction) => {
    const relatedAccountIds = [
      transaction.account_id,
      transaction.from_account_id,
      transaction.to_account_id,
    ].filter((accountId): accountId is string => Boolean(accountId));

    const matchesAccount = selectedAccountIds.length === 0
      || selectedAccountIds.some((accountId) => relatedAccountIds.includes(accountId));

    const matchesType = transactionTypeFilter === "all"
      || transaction.transaction_type === transactionTypeFilter;

    const searchableText = [
      transaction.date,
      labelForTransactionType(transaction.transaction_type),
      transaction.account_name,
      transaction.from_account_name,
      transaction.to_account_name,
      transaction.security_name,
      transaction.note,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    const matchesSearch = normalizedSearch.length === 0 || searchableText.includes(normalizedSearch);

    return matchesAccount && matchesType && matchesSearch && transactionMatchesPeriod(transaction);
  });

  useEffect(() => {
    setVisibleTransactionLimit(50);
  }, [selectedAccountIds, transactionSearch, transactionTypeFilter, transactionPeriodFilter]);

  useEffect(() => {
    if (!transactionPendingDeletion) {
      return;
    }

    function handleDeleteModalKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !isDeletingTransaction) {
        setTransactionPendingDeletion(null);
        setDeleteTransactionError(null);
      }
    }

    window.addEventListener("keydown", handleDeleteModalKeyDown);

    return () => {
      window.removeEventListener("keydown", handleDeleteModalKeyDown);
    };
  }, [isDeletingTransaction, transactionPendingDeletion]);

  const displayedTransactions = filteredTransactions.slice(0, visibleTransactionLimit);
  const hasMoreTransactions = displayedTransactions.length < filteredTransactions.length;
  const hasActiveFilters = selectedAccountIds.length > 0
    || transactionSearch.trim().length > 0
    || transactionTypeFilter !== "all"
    || transactionPeriodFilter !== "all";

  const selectedAccountNames = accounts
    .filter((account) => selectedAccountIds.includes(account.id))
    .map((account) => account.name);

  const accountFilterSummary = selectedAccountNames.length === 0
    ? "Tous les comptes"
    : selectedAccountNames.join(" + ");

  function resetTransactionFilters() {
    setSelectedAccountIds([]);
    setTransactionSearch("");
    setTransactionTypeFilter("all");
    setTransactionPeriodFilter("all");
    setVisibleTransactionLimit(50);
  }

  function requestDeleteTransaction(transaction: DbTransaction) {
    setDeleteTransactionError(null);
    setTransactionPendingDeletion(transaction);
  }

  async function confirmDeleteTransaction() {
    if (!transactionPendingDeletion) {
      return;
    }

    setIsDeletingTransaction(true);
    setDeleteTransactionError(null);

    try {
      await deleteTransaction(transactionPendingDeletion.id);
      await onTransactionCreated();
      setTransactionPendingDeletion(null);
    } catch (error) {
      setDeleteTransactionError(String(error));
    } finally {
      setIsDeletingTransaction(false);
    }
  }

  function openCreateForm() {
    setEditingTransaction(null);
    setIsFormOpen(true);
  }

  function openEditForm(transaction: DbTransaction) {
    setEditingTransaction(transaction);
    setIsFormOpen(true);
  }

  const totalDeposits = filteredTransactions
    .filter((transaction) => transaction.transaction_type === "deposit")
    .reduce((sum, transaction) => sum + transaction.amount, 0);

  const totalWithdrawals = filteredTransactions
    .filter((transaction) => transaction.transaction_type === "withdrawal")
    .reduce((sum, transaction) => sum + transaction.amount, 0);

  const totalTransfers = filteredTransactions
    .filter((transaction) => transaction.transaction_type === "transfer")
    .reduce((sum, transaction) => sum + transaction.amount, 0);

  const totalBuys = filteredTransactions
    .filter((transaction) => transaction.transaction_type === "buy")
    .reduce((sum, transaction) => sum + transaction.amount, 0);

  const totalSells = filteredTransactions
    .filter((transaction) => transaction.transaction_type === "sell")
    .reduce((sum, transaction) => sum + transaction.amount, 0);

  const totalDividends = filteredTransactions
    .filter((transaction) => transaction.transaction_type === "dividend")
    .reduce((sum, transaction) => sum + transaction.amount, 0);

  const totalFees = filteredTransactions
    .filter((transaction) => transaction.transaction_type === "fee")
    .reduce((sum, transaction) => sum + transaction.amount, 0);

  return (
    <section className="page signature-transactions-page">
      <div className="title-block page-title-row">
        <div>
          <h1>Transactions</h1>
          <p>Ajoutez une opération, puis retrouvez-la rapidement par compte, type, date ou mot-clé.</p>
        </div>

        <button className="primary-action" onClick={() => (isFormOpen ? setIsFormOpen(false) : openCreateForm())}>
          {isFormOpen ? "Fermer" : "+ Ajouter une transaction"}
        </button>
      </div>

      {isFormOpen ? (
        <TransactionForm
          accounts={accounts}
          isPrivacyMode={isPrivacyMode}
          onCancel={() => {
            setIsFormOpen(false);
            setEditingTransaction(null);
          }}
          onCreated={async () => {
            await onTransactionCreated();
            setIsFormOpen(false);
            setEditingTransaction(null);
          }}
          positions={positions}
          securities={securities}
          transactionToEdit={editingTransaction}
        />
      ) : null}

      <article className="card transaction-filter-card">
        <div className="transaction-filter-header">
          <div>
            <h2>Filtres</h2>
            <p>
              {filteredTransactions.length} résultat(s) · {accountFilterSummary}.
              Sélection multiple possible.
            </p>
          </div>

          {hasActiveFilters ? (
            <button className="secondary-action" onClick={resetTransactionFilters} type="button">
              Tout réinitialiser
            </button>
          ) : null}
        </div>

        <div className="transaction-filter-section">
          <span className="transaction-filter-label">Comptes</span>

          <div className="transaction-account-chips">
            <button
              aria-pressed={selectedAccountIds.length === 0}
              className={selectedAccountIds.length === 0 ? "transaction-filter-chip active" : "transaction-filter-chip"}
              onClick={() => setSelectedAccountIds([])}
              type="button"
            >
              Tous
            </button>

            {accounts.map((account) => (
              <button
                aria-pressed={selectedAccountIds.includes(account.id)}
                className={selectedAccountIds.includes(account.id) ? "transaction-filter-chip active" : "transaction-filter-chip"}
                key={account.id}
                onClick={() => toggleAccountFilter(account.id)}
                type="button"
              >
                <strong>{account.name}</strong>
                
              </button>
            ))}
          </div>
        </div>

        <div className="transaction-filter-fields">
          <label className="transaction-search-field">
            Rechercher
            <input
              onChange={(event) => setTransactionSearch(event.target.value)}
              placeholder="Actif, compte, note..."
              value={transactionSearch}
            />
          </label>

          <label>
            Type
            <select
              onChange={(event) => setTransactionTypeFilter(event.target.value)}
              value={transactionTypeFilter}
            >
              <option value="all">Tous les types</option>
              <option value="buy">Achats</option>
              <option value="sell">Ventes</option>
              <option value="deposit">Dépôts</option>
              <option value="withdrawal">Retraits</option>
              <option value="transfer">Transferts</option>
              <option value="dividend">Dividendes</option>
              <option value="fee">Frais</option>
            </select>
          </label>

          <label>
            Période
            <select
              onChange={(event) => setTransactionPeriodFilter(event.target.value as "all" | "30d" | "90d" | "365d")}
              value={transactionPeriodFilter}
            >
              <option value="all">Toutes les dates</option>
              <option value="30d">30 derniers jours</option>
              <option value="90d">3 derniers mois</option>
              <option value="365d">12 derniers mois</option>
            </select>
          </label>
        </div>
      </article>

      <div className="transaction-summary-grid signature-transaction-metrics">
        <MetricCard label="Transactions" value={String(filteredTransactions.length)} note={accountFilterSummary} />
        <MetricCard label="Dépôts" value={displayEuro(totalDeposits, isPrivacyMode)} note="apports entrants" />
        <MetricCard label="Retraits" value={displayEuro(totalWithdrawals, isPrivacyMode)} note="sorties enregistrées" />
        <MetricCard label="Achats" value={displayEuro(totalBuys, isPrivacyMode)} note="ordres exécutés" />
        <MetricCard label="Ventes" value={displayEuro(totalSells, isPrivacyMode)} note="cessions" />
        <MetricCard label="Dividendes" value={displayEuro(totalDividends, isPrivacyMode)} note="revenus encaissés" />
        <MetricCard label="Frais" value={displayEuro(totalFees, isPrivacyMode)} note="coûts enregistrés" />
        <MetricCard label="Transferts" value={displayEuro(totalTransfers, isPrivacyMode)} note="entre comptes" />
      </div>

      <article className="card transactions-card">
        <div className="transactions-header">
          <div>
            <h2>Journal des transactions</h2>
            <p>
              {displayedTransactions.length} ligne(s) affichée(s) sur {filteredTransactions.length}.
            </p>
            {technicalTransactionCount > 0 ? (
              <p className="technical-note">
                {technicalTransactionCount} ajustement(s) technique(s) masqué(s) par défaut.
              </p>
            ) : null}
          </div>
          
        </div>

        {transactionsError ? <p className="error-text">{transactionsError}</p> : null}

        <div className="signature-table-scroll"><table className="transactions-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Type</th>
              <th>Flux</th>
              <th>Actif</th>
              <th>Quantité</th>
              <th>Prix</th>
              <th>Frais</th>
              <th>Montant</th>
              <th>Note</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {displayedTransactions.map((transaction) => (
              <tr key={transaction.id}>
                <td>{formatDate(transaction.date)}</td>
                <td><span className={`type-pill ${transaction.transaction_type}`}>{labelForTransactionType(transaction.transaction_type)}</span></td>
                <td>{formatTransactionFlow(transaction)}</td>
                <td>{transaction.security_name ?? "—"}</td>
                <td>{transaction.quantity ? formatQuantity(transaction.quantity) : "—"}</td>
                <td>{transaction.price ? displayEuro(transaction.price, isPrivacyMode) : "—"}</td>
                <td>{transaction.fees ? displayEuro(transaction.fees, isPrivacyMode) : "—"}</td>
                <td className="amount-cell">{displayEuro(transaction.amount, isPrivacyMode)}</td>
                <td>{transaction.note ?? "—"}</td>
                <td>
                  <div className="row-actions">
                    <button type="button" onClick={() => openEditForm(transaction)}>Modifier</button>
                    <button type="button" onClick={() => requestDeleteTransaction(transaction)}>Supprimer</button>
                  </div>
                </td>
              </tr>
            ))}

            {displayedTransactions.length === 0 ? (
              <tr>
                <td className="transaction-empty-state" colSpan={10}>
                  Aucune transaction ne correspond à ces filtres.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table></div>

        {hasMoreTransactions ? (
          <div className="transaction-load-more">
            <button
              className="secondary-action"
              onClick={() => setVisibleTransactionLimit((current) => current + 50)}
              type="button"
            >
              Afficher 50 lignes de plus
            </button>
          </div>
        ) : null}
      </article>

      {transactionPendingDeletion ? (
        <div
          className="atlas-modal-backdrop"
          onMouseDown={(event) => {
            if (
              event.target === event.currentTarget
              && !isDeletingTransaction
            ) {
              setTransactionPendingDeletion(null);
              setDeleteTransactionError(null);
            }
          }}
          role="presentation"
        >
          <article
            aria-labelledby="delete-transaction-title"
            aria-modal="true"
            className="atlas-confirm-modal"
            role="dialog"
          >
            <div className="atlas-confirm-heading">
              <div className="atlas-confirm-icon" aria-hidden="true">!</div>

              <div>
                <span className="atlas-confirm-eyebrow">
                  Suppression définitive
                </span>

                <h2 id="delete-transaction-title">
                  Supprimer cette transaction ?
                </h2>

                <p>
                  Le cash et les positions associés seront automatiquement
                  recalculés.
                </p>
              </div>
            </div>

            <div className="atlas-confirm-summary">
              <div>
                <span>Type</span>
                <strong>
                  {labelForTransactionType(
                    transactionPendingDeletion.transaction_type
                  )}
                </strong>
              </div>

              <div>
                <span>Date</span>
                <strong>
                  {formatDate(transactionPendingDeletion.date)}
                </strong>
              </div>

              <div>
                <span>Compte</span>
                <strong>
                  {formatTransactionFlow(transactionPendingDeletion)}
                </strong>
              </div>

              {transactionPendingDeletion.security_name ? (
                <div>
                  <span>Actif</span>
                  <strong>
                    {transactionPendingDeletion.security_name}
                  </strong>
                </div>
              ) : null}

              <div>
                <span>Montant</span>
                <strong>
                  {displayEuro(
                    transactionPendingDeletion.amount,
                    isPrivacyMode
                  )}
                </strong>
              </div>
            </div>

            {deleteTransactionError ? (
              <p className="form-error">{deleteTransactionError}</p>
            ) : null}

            <div className="atlas-confirm-actions">
              <button
                className="secondary-action"
                disabled={isDeletingTransaction}
                onClick={() => {
                  setTransactionPendingDeletion(null);
                  setDeleteTransactionError(null);
                }}
                type="button"
              >
                Conserver
              </button>

              <button
                className="danger-action"
                disabled={isDeletingTransaction}
                onClick={confirmDeleteTransaction}
                type="button"
              >
                {isDeletingTransaction
                  ? "Suppression..."
                  : "Supprimer définitivement"}
              </button>
            </div>
          </article>
        </div>
      ) : null}

    </section>
  );
}

function UsdEurConverter({date,isPrivacyMode,onApply,trade=true}:{date:string;isPrivacyMode:boolean;trade?:boolean;onApply:(field:"price"|"amount"|"fees",value:string)=>void}) {
  const [usd,setUsd]=useState("");
  const [rate,setRate]=useState("");
  const [reference,setReference]=useState<FxRate|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState<string|null>(null);
  const requestId=useRef(0);
  useEffect(()=>{requestId.current++;setRate("");setReference(null);setBusy(false);setError(null);},[date]);
  const amount=parseDecimal(usd), fx=parseDecimal(rate);
  const valid=Number.isFinite(amount)&&amount>0&&Number.isFinite(fx)&&fx>0;
  const eur=valid?amount*fx:0;
  async function fetchRate(){
    const id=++requestId.current;
    setBusy(true);setError(null);
    try {const value=await getUsdEurRate(date);if(id!==requestId.current)return;setRate(formatInputDecimal(value.rate));setReference(value);}
    catch(e){if(id===requestId.current)setError(String(e));}
    finally{if(id===requestId.current)setBusy(false);}
  }
  return <details className="signature-fx-converter">
    <summary>Convertisseur USD → EUR</summary>
    <p className="muted">Conversion pour la date de l’opération. Utilise le taux réellement appliqué par ton courtier si tu le connais. Tous les montants enregistrés restent en euros.</p>
    <div className="signature-fx-grid">
      <label>Montant USD<input inputMode="decimal" value={usd} onChange={e=>setUsd(e.target.value)} placeholder="100" /></label>
      <label>1 USD = … EUR<input inputMode="decimal" value={rate} onChange={e=>{requestId.current++;setRate(e.target.value);setReference(null);setBusy(false);}} placeholder="Taux de change" /></label>
      <button className="secondary-action" type="button" disabled={busy||!date} onClick={()=>void fetchRate()}>{busy?"Recherche…":"Taux de la date"}</button>
      <div className="signature-fx-total"><small>Équivalent en EUR</small><strong>{valid?displayEuro(eur,isPrivacyMode):"—"}</strong></div>
    </div>
    {reference?<p className="muted">{reference.source} · taux du {formatDate(reference.date)} · indicatif, hors frais du courtier.</p>:rate?<p className="muted">Taux saisi manuellement.</p>:null}
    {error?<p role="alert" className="form-error">{error}</p>:null}
    <div className="signature-fx-actions">
      {trade?<button type="button" className="secondary-action" disabled={!valid||busy} onClick={()=>onApply("price",formatInputDecimal(eur))}>Utiliser comme cours unitaire</button>:null}
      <button type="button" className="secondary-action" disabled={!valid||busy} onClick={()=>onApply("amount",formatInputDecimal(eur))}>Utiliser comme montant</button>
      {trade?<button type="button" className="secondary-action" disabled={!valid||busy} onClick={()=>onApply("fees",formatInputDecimal(eur))}>Utiliser comme frais</button>:null}
    </div>
  </details>;
}

function TransactionForm({
  accounts,
  isPrivacyMode,
  onCancel,
  onCreated,
  positions,
  securities,
  transactionToEdit,
}: {
  accounts: DashboardData["accounts"];
  isPrivacyMode: boolean;
  onCancel: () => void;
  onCreated: () => Promise<void>;
  positions: PositionPageRow[];
  securities: DbSecurity[];
  transactionToEdit: DbTransaction | null;
}) {
  const today = new Date().toISOString().slice(0, 10);
  const firstAccountId = accounts[0]?.id ?? "";
  const secondAccountId = accounts[1]?.id ?? firstAccountId;

  const [availableSecurities, setAvailableSecurities] = useState<DbSecurity[]>(securities);
  const [transactionType, setTransactionType] = useState<TransactionFormType>("deposit");
  const [date, setDate] = useState(today);
  const [fromAccountId, setFromAccountId] = useState(firstAccountId);
  const [toAccountId, setToAccountId] = useState(secondAccountId);
  const [otherAccountId, setOtherAccountId] = useState(secondAccountId);
  const [pickedPurchaseAccountId, setPickedPurchaseAccountId] = useState<string | null>(null);
  const [lastPurchaseAccountId] = useState(readPurchaseAccountPreference);
  const [securityId, setSecurityId] = useState("");
  const [assetQuery, setAssetQuery] = useState("");
  const [onlineAssetResults, setOnlineAssetResults] = useState<OnlineAssetSearchResult[]>([]);
  const [onlineSearchError, setOnlineSearchError] = useState<string | null>(null);
  const [isSearchingOnline, setIsSearchingOnline] = useState(false);
  const [isCreatingAsset, setIsCreatingAsset] = useState(false);
  const [amount, setAmount] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [price, setPrice] = useState("");
  const [fees, setFees] = useState("0");
  const [note, setNote] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const isEditing = transactionToEdit !== null;
  const isNewPurchase = transactionType === "buy" && !isEditing;
  const accountId = isNewPurchase
    ? resolvePurchaseAccount(accounts, pickedPurchaseAccountId, lastPurchaseAccountId)
    : otherAccountId;
  const isTrade = transactionType === "buy" || transactionType === "sell";
  const isDividend = transactionType === "dividend";
  const isFee = transactionType === "fee";
  const isIncomeOrFee = isDividend || isFee;
  const selectedSecurity = availableSecurities.find((security) => security.id === securityId);
  const selectedAccount = accounts.find((account) => account.id === accountId);
  const normalizedAssetSearch = assetQuery.trim().toLowerCase();

  const filteredSecurities = normalizedAssetSearch
    ? availableSecurities
        .filter((security) => (
          security.name.toLowerCase().includes(normalizedAssetSearch) ||
          security.ticker.toLowerCase().includes(normalizedAssetSearch) ||
          security.asset_class.toLowerCase().includes(normalizedAssetSearch)
        ))
        .slice(0, 8)
    : [];

  const parsedAmount = parseDecimal(amount || "0");
  const parsedQuantity = parseDecimal(quantity || "0");
  const parsedPrice = parseDecimal(price || "0");
  const parsedFees = parseDecimal(fees || "0");

  const safeAmount = Number.isFinite(parsedAmount) ? parsedAmount : 0;
  const safeQuantity = Number.isFinite(parsedQuantity) ? parsedQuantity : 0;
  const safePrice = Number.isFinite(parsedPrice) ? parsedPrice : 0;
  const safeFees = Number.isFinite(parsedFees) ? parsedFees : 0;

  function cashDeltaForTransactionOnAccount(transaction: DbTransaction, targetAccountId: string) {
    const transactionQuantity = transaction.quantity ?? 0;
    const transactionPrice = transaction.price ?? 0;
    const transactionFees = transaction.fees ?? 0;

    switch (transaction.transaction_type) {
      case "deposit":
        return (transaction.to_account_id ?? transaction.account_id) === targetAccountId
          ? transaction.amount
          : 0;
      case "withdrawal":
        return (transaction.from_account_id ?? transaction.account_id) === targetAccountId
          ? -transaction.amount
          : 0;
      case "transfer": {
        let delta = 0;

        if (transaction.from_account_id === targetAccountId) {
          delta -= transaction.amount;
        }

        if (transaction.to_account_id === targetAccountId) {
          delta += transaction.amount;
        }

        return delta;
      }
      case "dividend":
        return (transaction.account_id ?? transaction.to_account_id) === targetAccountId
          ? transaction.amount
          : 0;
      case "fee":
        return (transaction.account_id ?? transaction.from_account_id) === targetAccountId
          ? -transaction.amount
          : 0;
      case "buy":
        return transaction.account_id === targetAccountId
          ? -(transactionQuantity * transactionPrice + transactionFees)
          : 0;
      case "sell":
        return transaction.account_id === targetAccountId
          ? transactionQuantity * transactionPrice - transactionFees
          : 0;
      default:
        return 0;
    }
  }

  function positionDeltaForTransaction(
    transaction: DbTransaction,
    targetAccountId: string,
    targetSecurityId: string,
  ) {
    if (
      transaction.account_id !== targetAccountId ||
      transaction.security_id !== targetSecurityId
    ) {
      return 0;
    }

    if (transaction.transaction_type === "buy") {
      return transaction.quantity ?? 0;
    }

    if (transaction.transaction_type === "sell") {
      return -(transaction.quantity ?? 0);
    }

    return 0;
  }

  function newCashDeltaForAccount(targetAccountId: string) {
    switch (transactionType) {
      case "deposit":
        return toAccountId === targetAccountId ? safeAmount : 0;
      case "withdrawal":
        return fromAccountId === targetAccountId ? -safeAmount : 0;
      case "transfer": {
        let delta = 0;

        if (fromAccountId === targetAccountId) {
          delta -= safeAmount;
        }

        if (toAccountId === targetAccountId) {
          delta += safeAmount;
        }

        return delta;
      }
      case "dividend":
        return toAccountId === targetAccountId ? safeAmount : 0;
      case "fee":
        return fromAccountId === targetAccountId ? -safeAmount : 0;
      default:
        return 0;
    }
  }

  const grossTradeAmount = isPositiveNumber(safeQuantity) && isPositiveNumber(safePrice)
    ? safeQuantity * safePrice
    : 0;

  const tradeCashImpact = transactionType === "buy"
    ? grossTradeAmount + safeFees
    : Math.max(grossTradeAmount - safeFees, 0);

  const currentPosition = positions.find((position) => (
    position.account_id === accountId &&
    position.security_id === securityId
  ));

  const currentOwnedQuantity = currentPosition?.quantity ?? 0;
  const oldPositionDelta = isEditing && transactionToEdit
    ? positionDeltaForTransaction(transactionToEdit, accountId, securityId)
    : 0;

  const availableQuantityBeforeOperation = Math.max(currentOwnedQuantity - oldPositionDelta, 0);
  const newPositionDelta = transactionType === "buy"
    ? safeQuantity
    : transactionType === "sell"
      ? -safeQuantity
      : 0;
  const projectedQuantity = availableQuantityBeforeOperation + newPositionDelta;

  const oldTradeCashDelta = isEditing && transactionToEdit && accountId
    ? cashDeltaForTransactionOnAccount(transactionToEdit, accountId)
    : 0;
  const tradeCashBeforeOperation = (selectedAccount?.cash_balance ?? 0) - oldTradeCashDelta;
  const newTradeCashDelta = transactionType === "buy" ? -tradeCashImpact : tradeCashImpact;
  const projectedTradeCash = tradeCashBeforeOperation + newTradeCashDelta;

  const newCashAccountIds = transactionType === "transfer"
    ? [fromAccountId, toAccountId]
    : transactionType === "deposit" || transactionType === "dividend"
      ? [toAccountId]
      : transactionType === "withdrawal" || transactionType === "fee"
        ? [fromAccountId]
        : [];

  const oldCashAccountIds = isEditing && transactionToEdit
    ? [
        transactionToEdit.account_id,
        transactionToEdit.from_account_id,
        transactionToEdit.to_account_id,
      ].filter((value): value is string => Boolean(value))
    : [];

  const cashImpactAccountIds = [...new Set(
    [...newCashAccountIds, ...oldCashAccountIds].filter(Boolean)
  )];

  const cashImpactRows = cashImpactAccountIds
    .map((cashAccountId) => {
      const cashAccount = accounts.find((account) => account.id === cashAccountId);

      if (!cashAccount) {
        return null;
      }

      const oldDelta = isEditing && transactionToEdit
        ? cashDeltaForTransactionOnAccount(transactionToEdit, cashAccountId)
        : 0;
      const balanceBefore = cashAccount.cash_balance - oldDelta;
      const newDelta = newCashDeltaForAccount(cashAccountId);

      return {
        account: cashAccount,
        balanceBefore,
        balanceAfter: balanceBefore + newDelta,
        delta: newDelta,
      };
    })
    .filter((row): row is NonNullable<typeof row> => row !== null);

  const saleExceedsAvailableQuantity = transactionType === "sell"
    && safeQuantity > availableQuantityBeforeOperation + 0.0000001;

  useEffect(() => {
    setAvailableSecurities(securities);
  }, [securities]);

  useEffect(() => {
    if (!transactionToEdit) {
      return;
    }

    setTransactionType(transactionToEdit.transaction_type as TransactionFormType);
    setDate(transactionToEdit.date);
    setFromAccountId(transactionToEdit.from_account_id ?? firstAccountId);
    setToAccountId(transactionToEdit.to_account_id ?? secondAccountId);
    setOtherAccountId(transactionToEdit.account_id ?? secondAccountId);
    setSecurityId(transactionToEdit.security_id ?? "");
    setAmount(formatInputDecimal(transactionToEdit.amount));
    setQuantity(transactionToEdit.quantity ? formatInputDecimal(transactionToEdit.quantity) : "1");
    setPrice(transactionToEdit.price ? formatInputDecimal(transactionToEdit.price) : "");
    setFees(formatInputDecimal(transactionToEdit.fees ?? 0));
    setNote(transactionToEdit.note ?? "");

    const matchingSecurity = securities.find((security) => security.id === transactionToEdit.security_id);
    setAssetQuery(matchingSecurity ? `${matchingSecurity.name} · ${matchingSecurity.ticker}` : transactionToEdit.security_name ?? "");
    setOnlineAssetResults([]);
    setOnlineSearchError(null);
  }, [firstAccountId, secondAccountId, securities, transactionToEdit]);

  useEffect(() => {
    if (!fromAccountId && firstAccountId) {
      setFromAccountId(firstAccountId);
    }

    if (!toAccountId && secondAccountId) {
      setToAccountId(secondAccountId);
    }

    if (!otherAccountId && secondAccountId) {
      setOtherAccountId(secondAccountId);
    }
  }, [otherAccountId, firstAccountId, fromAccountId, secondAccountId, toAccountId]);

  function selectSecurity(security: DbSecurity) {
    setSecurityId(security.id);
    setAssetQuery(`${security.name} · ${security.ticker}`);
    setOnlineAssetResults([]);
    setOnlineSearchError(null);

    const currentPrice = formatInputDecimal(security.current_price);
    setPrice(currentPrice);

    if (isTrade) {
      setQuantity("1");
      setAmount(currentPrice);
    }
  }

  function handleTradeFieldChange(field: "amount" | "quantity" | "price", value: string) {
    const currentAmount = field === "amount" ? value : amount;
    const currentQuantity = field === "quantity" ? value : quantity;
    const currentPrice = field === "price" ? value : price;

    if (field === "amount") {
      setAmount(value);
      const parsedAmount = parseDecimal(value);
      const parsedPrice = parseDecimal(currentPrice);
      const parsedQuantity = parseDecimal(currentQuantity);

      if (isPositiveNumber(parsedAmount) && isPositiveNumber(parsedPrice)) {
        setQuantity(formatInputDecimal(parsedAmount / parsedPrice));
      } else if (isPositiveNumber(parsedAmount) && isPositiveNumber(parsedQuantity)) {
        setPrice(formatInputDecimal(parsedAmount / parsedQuantity));
      }
    }

    if (field === "quantity") {
      setQuantity(value);
      const parsedQuantity = parseDecimal(value);
      const parsedPrice = parseDecimal(currentPrice);
      const parsedAmount = parseDecimal(currentAmount);

      if (isPositiveNumber(parsedQuantity) && isPositiveNumber(parsedPrice)) {
        setAmount(formatInputDecimal(parsedQuantity * parsedPrice));
      } else if (isPositiveNumber(parsedQuantity) && isPositiveNumber(parsedAmount)) {
        setPrice(formatInputDecimal(parsedAmount / parsedQuantity));
      }
    }

    if (field === "price") {
      setPrice(value);
      const parsedPrice = parseDecimal(value);
      const parsedQuantity = parseDecimal(currentQuantity);
      const parsedAmount = parseDecimal(currentAmount);

      if (isPositiveNumber(parsedPrice) && isPositiveNumber(parsedQuantity)) {
        setAmount(formatInputDecimal(parsedPrice * parsedQuantity));
      } else if (isPositiveNumber(parsedPrice) && isPositiveNumber(parsedAmount)) {
        setQuantity(formatInputDecimal(parsedAmount / parsedPrice));
      }
    }
  }

  async function handleSearchOnlineAssets() {
    const query = assetQuery.trim();

    if (query.length < 2) {
      setOnlineSearchError("Tape au moins 2 caractères pour chercher un actif sur Yahoo.");
      return;
    }

    setIsSearchingOnline(true);
    setOnlineSearchError(null);

    try {
      const results = await searchOnlineAssets(query);
      setOnlineAssetResults(results);

      if (results.length === 0) {
        setOnlineSearchError("Aucun résultat trouvé sur Yahoo Finance.");
      }
    } catch (error) {
      setOnlineAssetResults([]);
      setOnlineSearchError(String(error));
    } finally {
      setIsSearchingOnline(false);
    }
  }

  async function handleCreateAssetFromOnlineResult(result: OnlineAssetSearchResult) {
    setIsCreatingAsset(true);
    setOnlineSearchError(null);

    try {
      const created = await createSecurityFromOnlineResult({
        symbol: result.symbol,
        name: result.name,
        asset_class: result.asset_class,
        currency: result.currency || "EUR",
        region: result.region || null,
      });

      setAvailableSecurities((current) => {
        const withoutDuplicate = current.filter((security) => security.id !== created.id);
        return [...withoutDuplicate, created].sort((a, b) => a.name.localeCompare(b.name));
      });
      selectSecurity(created);
    } catch (error) {
      setOnlineSearchError(String(error));
    } finally {
      setIsCreatingAsset(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);

    if (isTrade) {
      const tradeTransactionType = transactionType as "buy" | "sell";
      const parsedAmount = parseDecimal(amount);
      const parsedQuantity = parseDecimal(quantity);
      const parsedPrice = parseDecimal(price);
      const parsedFees = parseDecimal(fees || "0");

      if (!accountId) {
        setFormError("Choisis un compte.");
        return;
      }

      if (!securityId || !selectedSecurity) {
        setFormError("Choisis un actif ou cherche-le en ligne.");
        return;
      }

      let finalQuantity = parsedQuantity;
      let finalPrice = parsedPrice;

      if (!isPositiveNumber(finalQuantity) && isPositiveNumber(parsedAmount) && isPositiveNumber(parsedPrice)) {
        finalQuantity = parsedAmount / parsedPrice;
      }

      if (!isPositiveNumber(finalPrice) && isPositiveNumber(parsedAmount) && isPositiveNumber(parsedQuantity)) {
        finalPrice = parsedAmount / parsedQuantity;
      }

      if (!isPositiveNumber(finalQuantity) || !isPositiveNumber(finalPrice)) {
        setFormError("Renseigne au moins deux valeurs cohérentes entre montant, quantité et cours.");
        return;
      }

      if (!Number.isFinite(parsedFees) || parsedFees < 0) {
        setFormError("Les frais doivent être un nombre positif ou égal à 0.");
        return;
      }

      if (tradeTransactionType === "sell" && finalQuantity > availableQuantityBeforeOperation + 0.0000001) {
        setFormError(
          `Vente impossible : ${formatQuantity(availableQuantityBeforeOperation)} unité(s) disponible(s) avant l’opération, ${formatQuantity(finalQuantity)} demandée(s).`
        );
        return;
      }

      const payload: NewTradeTransaction = {
        transaction_type: tradeTransactionType,
        date,
        account_id: accountId,
        security_id: securityId,
        quantity: finalQuantity,
        price: finalPrice,
        fees: parsedFees,
        note: note.trim() ? note.trim() : null,
      };

      setIsSubmitting(true);

      try {
        if (isEditing && transactionToEdit) {
          const updatePayload: UpdateTransactionInput = {
            id: transactionToEdit.id,
            transaction_type: tradeTransactionType,
            date,
            account_id: accountId,
            security_id: securityId,
            quantity: finalQuantity,
            price: finalPrice,
            fees: parsedFees,
            note: note.trim() ? note.trim() : null,
          };

          await updateTransaction(updatePayload);
        } else {
          await createTradeTransaction(payload);
          if (tradeTransactionType === "buy") savePurchaseAccountPreference(accountId);
        }
        await onCreated();
        setAmount("");
        setQuantity("1");
        setPrice(selectedSecurity ? formatInputDecimal(selectedSecurity.current_price) : "");
        setFees("0");
        setNote("");
      } catch (error) {
        setFormError(String(error));
      } finally {
        setIsSubmitting(false);
      }

      return;
    }

    const cashTransactionType = transactionType as CashTransactionType;
    const parsedAmount = parseDecimal(amount);

    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setFormError("Le montant doit être un nombre supérieur à 0.");
      return;
    }

    if ((cashTransactionType === "deposit" || cashTransactionType === "dividend") && !toAccountId) {
      setFormError("Choisis un compte de destination.");
      return;
    }

    if ((cashTransactionType === "withdrawal" || cashTransactionType === "fee") && !fromAccountId) {
      setFormError("Choisis un compte source.");
      return;
    }

    if (cashTransactionType === "transfer" && (!fromAccountId || !toAccountId)) {
      setFormError("Choisis un compte source et un compte de destination.");
      return;
    }

    if (cashTransactionType === "transfer" && fromAccountId === toAccountId) {
      setFormError("Le compte source et le compte de destination doivent être différents.");
      return;
    }

    const payload: NewCashTransaction = {
      transaction_type: cashTransactionType,
      date,
      amount: parsedAmount,
      note: note.trim() ? note.trim() : null,
      from_account_id:
        cashTransactionType === "withdrawal" || cashTransactionType === "transfer" || cashTransactionType === "fee"
          ? fromAccountId
          : null,
      to_account_id:
        cashTransactionType === "deposit" || cashTransactionType === "transfer" || cashTransactionType === "dividend"
          ? toAccountId
          : null,
      security_id: isIncomeOrFee && securityId ? securityId : null,
    };

    setIsSubmitting(true);

    try {
      if (isEditing && transactionToEdit) {
        const updatePayload: UpdateTransactionInput = {
          id: transactionToEdit.id,
          transaction_type: cashTransactionType,
          date,
          amount: parsedAmount,
          note: note.trim() ? note.trim() : null,
          account_id: cashTransactionType === "dividend" ? toAccountId : cashTransactionType === "fee" ? fromAccountId : null,
          from_account_id:
            cashTransactionType === "withdrawal" || cashTransactionType === "transfer" || cashTransactionType === "fee"
              ? fromAccountId
              : null,
          to_account_id:
            cashTransactionType === "deposit" || cashTransactionType === "transfer" || cashTransactionType === "dividend"
              ? toAccountId
              : null,
          security_id: isIncomeOrFee && securityId ? securityId : null,
        };

        await updateTransaction(updatePayload);
      } else {
        await createCashTransaction(payload);
      }
      await onCreated();
      setAmount("");
      setNote("");
    } catch (error) {
      setFormError(String(error));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <article className="card transaction-form-card">
      <div className="transactions-header">
        <div>
          <h2>{isEditing ? "Modifier la transaction" : "Ajouter une transaction"}</h2>
          <p>Dépôt, retrait, transfert, achat, vente, dividende ou frais. Le résumé vérifie l’effet avant validation.</p>
        </div>
        <span className="status-pill connected">{isEditing ? "Édition" : "Ajout"}</span>
      </div>

      <form className="transaction-form" onSubmit={handleSubmit}>
        <label>
          Type
          <select
            value={transactionType}
            onChange={(event) => {
              setTransactionType(event.target.value as TransactionFormType);
              setFormError(null);
            }}
          >
            <option value="deposit">Dépôt</option>
            <option value="withdrawal">Retrait</option>
            <option value="transfer">Transfert</option>
            <option value="buy">Achat</option>
            <option value="sell">Vente</option>
            <option value="dividend">Dividende</option>
            <option value="fee">Frais</option>
          </select>
        </label>

        <label>
          Date
          <input type="date" value={date} onChange={(event) => setDate(event.target.value)} />
        </label>

        {isTrade ? (
          <>
            <label>
              Compte
              <select value={accountId} onChange={(event) => {
                if (isNewPurchase) setPickedPurchaseAccountId(event.target.value);
                else setOtherAccountId(event.target.value);
              }}>
                {isNewPurchase ? <option value="">Choisir un compte</option> : null}
                {accounts.map((account) => (
                  <option key={account.id} value={account.id}>{account.name}</option>
                ))}
              </select>
            </label>

            <AssetPicker
              assetQuery={assetQuery}
              filteredSecurities={filteredSecurities}
              isPrivacyMode={isPrivacyMode}
              isCreatingAsset={isCreatingAsset}
              isSearchingOnline={isSearchingOnline}
              onAssetQueryChange={(value) => {
                setAssetQuery(value);
                setOnlineSearchError(null);
                setOnlineAssetResults([]);
              }}
              onCreateAssetFromOnlineResult={handleCreateAssetFromOnlineResult}
              onSearchOnlineAssets={handleSearchOnlineAssets}
              onSelectSecurity={selectSecurity}
              onlineAssetResults={onlineAssetResults}
              onlineSearchError={onlineSearchError}
              selectedSecurityId={securityId}
            />

            <label>
              Cours unitaire (€)
              <input inputMode="decimal" value={price} onChange={(event) => handleTradeFieldChange("price", event.target.value)} placeholder="Cours" />
            </label>

            <label>
              Quantité
              <input inputMode="decimal" value={quantity} onChange={(event) => handleTradeFieldChange("quantity", event.target.value)} placeholder="1" />
            </label>

            <label>
              Montant de l’ordre (€)
              <input inputMode="decimal" value={amount} onChange={(event) => handleTradeFieldChange("amount", event.target.value)} placeholder="Montant" />
            </label>

            <label>
              Frais (€)
              <input inputMode="decimal" value={fees} onChange={(event) => setFees(event.target.value)} placeholder="0" />
            </label>
            <UsdEurConverter date={date} isPrivacyMode={isPrivacyMode} onApply={(field,value)=>field==="fees"?setFees(value):handleTradeFieldChange(field,value)} />
          </>
        ) : (
          <>
            {transactionType === "withdrawal" || transactionType === "transfer" || transactionType === "fee" ? (
              <label>
                {transactionType === "fee" ? "Compte débité" : "Compte source"}
                <select value={fromAccountId} onChange={(event) => setFromAccountId(event.target.value)}>
                  {accounts.map((account) => (
                    <option key={account.id} value={account.id}>{account.name}</option>
                  ))}
                </select>
              </label>
            ) : null}

            {transactionType === "deposit" || transactionType === "transfer" || transactionType === "dividend" ? (
              <label>
                {transactionType === "dividend" ? "Compte crédité" : "Compte destination"}
                <select value={toAccountId} onChange={(event) => setToAccountId(event.target.value)}>
                  {accounts.map((account) => (
                    <option key={account.id} value={account.id}>{account.name}</option>
                  ))}
                </select>
              </label>
            ) : null}

            {isIncomeOrFee ? (
              <AssetPicker
                assetQuery={assetQuery}
                filteredSecurities={filteredSecurities}
                isPrivacyMode={isPrivacyMode}
                isCreatingAsset={isCreatingAsset}
                isSearchingOnline={isSearchingOnline}
                onAssetQueryChange={(value) => {
                  setAssetQuery(value);
                  setOnlineSearchError(null);
                  setOnlineAssetResults([]);
                }}
                onCreateAssetFromOnlineResult={handleCreateAssetFromOnlineResult}
                onSearchOnlineAssets={handleSearchOnlineAssets}
                onSelectSecurity={selectSecurity}
                onlineAssetResults={onlineAssetResults}
                onlineSearchError={onlineSearchError}
                selectedSecurityId={securityId}
              />
            ) : null}

            <label>
              Montant
              <input inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="1000" />
            </label>
            <UsdEurConverter key="cash-converter" trade={false} date={date} isPrivacyMode={isPrivacyMode} onApply={(_,value)=>setAmount(value)} />
          </>
        )}

        <label className="form-note-field">
          Note
          <input value={note} onChange={(event) => setNote(event.target.value)} placeholder="Ex : achat LVMH, dividende, frais courtier ou virement mensuel" />
        </label>

        <div className="transaction-form-recap">
          <div className="transaction-recap-header">
            <strong>Résumé avant validation</strong>
            {isEditing ? <span>Modification</span> : null}
          </div>

          {isEditing ? (
            <p className="transaction-recap-edit-note">
              L’ancienne opération sera d’abord annulée, puis remplacée par les nouvelles valeurs ci-dessous.
            </p>
          ) : null}

          {isTrade ? (
            <>
              <div className="transaction-recap-grid">
                <span>Compte</span>
                <p>{selectedAccount?.name ?? "—"}</p>

                <span>Actif</span>
                <p>{selectedSecurity ? `${selectedSecurity.name} · ${selectedSecurity.ticker}` : "—"}</p>

                <span>Quantité disponible avant</span>
                <p>{formatQuantity(availableQuantityBeforeOperation)}</p>

                <span>{transactionType === "buy" ? "Quantité achetée" : "Quantité vendue"}</span>
                <p>{formatQuantity(safeQuantity)}</p>

                <span>Quantité après</span>
                <p className={saleExceedsAvailableQuantity ? "negative" : undefined}>
                  {formatQuantity(projectedQuantity)}
                </p>

                <span>Montant de l’ordre</span>
                <p>{displayEuro(grossTradeAmount, isPrivacyMode)}</p>

                <span>Frais</span>
                <p>{displayEuro(safeFees, isPrivacyMode)}</p>

                <span>{transactionType === "buy" ? "Total débité" : "Total encaissé"}</span>
                <p>{displayEuro(tradeCashImpact, isPrivacyMode)}</p>

                <span>Cash avant</span>
                <p>{displayEuro(tradeCashBeforeOperation, isPrivacyMode)}</p>

                <span>Cash estimé après</span>
                <p className={projectedTradeCash < -0.000001 ? "negative" : undefined}>
                  {displayEuro(projectedTradeCash, isPrivacyMode)}
                </p>
              </div>

              {saleExceedsAvailableQuantity ? (
                <p className="transaction-recap-warning">
                  La quantité vendue dépasse la position disponible. La validation sera bloquée.
                </p>
              ) : null}

              {transactionType === "buy" && projectedTradeCash < -0.000001 ? (
                <p className="transaction-recap-warning">
                  Cet achat ferait passer le cash du compte en négatif.
                </p>
              ) : null}
            </>
          ) : (
            <>
              <div className="transaction-recap-grid">
                <span>Opération</span>
                <p>{labelForTransactionType(transactionType)}</p>

                <span>Montant</span>
                <p>{displayEuro(safeAmount, isPrivacyMode)}</p>

                {isIncomeOrFee ? (
                  <>
                    <span>Actif lié</span>
                    <p>{selectedSecurity ? `${selectedSecurity.name} · ${selectedSecurity.ticker}` : "Optionnel"}</p>
                  </>
                ) : null}

                {cashImpactRows.map((row) => (
                  <Fragment key={row.account.id}>
                    <span>{row.account.name}</span>
                    <p>
                      {displayEuro(row.balanceBefore, isPrivacyMode)}
                      {" → "}
                      <strong>{displayEuro(row.balanceAfter, isPrivacyMode)}</strong>
                      {" "}
                      <small className={row.delta >= 0 ? "positive" : "negative"}>
                        ({row.delta >= 0 ? "+" : "−"}{displayEuro(Math.abs(row.delta), isPrivacyMode)})
                      </small>
                    </p>
                  </Fragment>
                ))}
              </div>

              {cashImpactRows.some((row) => row.balanceAfter < -0.000001) ? (
                <p className="transaction-recap-warning">
                  Cette opération ferait passer au moins un compte en négatif.
                </p>
              ) : null}
            </>
          )}
        </div>

        {formError ? <p className="form-error">{formError}</p> : null}

        <div className="form-actions">
          <button className="secondary-action" type="button" onClick={onCancel}>Annuler</button>
          <button className="primary-action" type="submit" disabled={isSubmitting || accounts.length === 0 || (isTrade && !securityId)}>
            {isSubmitting ? (isEditing ? "Modification..." : "Ajout...") : isEditing ? "Modifier" : "Ajouter"}
          </button>
        </div>
      </form>
    </article>
  );
}

function AssetPicker({
  assetQuery,
  filteredSecurities,
  isCreatingAsset,
  isPrivacyMode,
  isSearchingOnline,
  onAssetQueryChange,
  onCreateAssetFromOnlineResult,
  onSearchOnlineAssets,
  onSelectSecurity,
  onlineAssetResults,
  onlineSearchError,
  selectedSecurityId,
}: {
  assetQuery: string;
  filteredSecurities: DbSecurity[];
  isCreatingAsset: boolean;
  isPrivacyMode: boolean;
  isSearchingOnline: boolean;
  onAssetQueryChange: (value: string) => void;
  onCreateAssetFromOnlineResult: (result: OnlineAssetSearchResult) => Promise<void>;
  onSearchOnlineAssets: () => Promise<void>;
  onSelectSecurity: (security: DbSecurity) => void;
  onlineAssetResults: OnlineAssetSearchResult[];
  onlineSearchError: string | null;
  selectedSecurityId: string;
}) {
  return (
    <div className="asset-picker-field">
      <label>
        Actif
        <input
          value={assetQuery}
          onChange={(event) => onAssetQueryChange(event.target.value)}
          placeholder="Ex : Air Liquide, LVMH, CW8, Bitcoin..."
        />
      </label>

      <div className="asset-picker-actions">
        <button className="secondary-action" type="button" onClick={onSearchOnlineAssets} disabled={isSearchingOnline || isCreatingAsset}>
          {isSearchingOnline ? "Recherche..." : "Chercher sur Yahoo"}
        </button>
      </div>

      {onlineSearchError ? <p className="form-error">{onlineSearchError}</p> : null}

      {filteredSecurities.length > 0 ? (
        <div className="asset-results-block">
          <p>Actifs déjà connus</p>
          <div className="asset-result-list">
            {filteredSecurities.map((security) => (
              <button
                className={security.id === selectedSecurityId ? "asset-result selected" : "asset-result"}
                key={security.id}
                onClick={() => onSelectSecurity(security)}
                type="button"
              >
                <span>
                  <strong>{security.name}</strong>
                  <small>
                    {security.ticker}
                    {security.isin ? ` · ${security.isin}` : ""}
                    {` · ${security.asset_class}`}
                  </small>
                </span>
                <em>{displayEuro(security.current_price, isPrivacyMode)}</em>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {onlineAssetResults.length > 0 ? (
        <div className="asset-results-block online">
          <p>Résultats en ligne</p>
          <div className="asset-result-list">
            {onlineAssetResults.map((result) => (
              <button
                className="asset-result"
                disabled={isCreatingAsset}
                key={`${result.symbol}-${result.region}`}
                onClick={() => onCreateAssetFromOnlineResult(result)}
                type="button"
              >
                <span>
                  <strong>{result.name}</strong>
                  <small>{result.symbol} · {result.region} · {result.currency} · {result.asset_class}</small>
                </span>
                <em>{Math.round(result.match_score * 100)} %</em>
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}



function PortfolioAuditPage({
  accounts,
  isPrivacyMode,
  onRefresh,
  positions,
  transactions,
}: {
  accounts: DashboardData["accounts"];
  isPrivacyMode: boolean;
  onRefresh: () => Promise<void>;
  positions: PositionPageRow[];
  transactions: DbTransaction[];
}) {
  const [openingAdjustmentMessage, setOpeningAdjustmentMessage] = useState<string | null>(null);
  const [openingCashAdjustmentMessage, setOpeningCashAdjustmentMessage] = useState<string | null>(null);
  const [isCreatingOpeningAdjustments, setIsCreatingOpeningAdjustments] = useState(false);
  const [isCreatingOpeningCashAdjustments, setIsCreatingOpeningCashAdjustments] = useState(false);
  const auditItems = buildPortfolioAuditItems(accounts, positions, transactions, isPrivacyMode);
  const warningCount = auditItems.filter((item) => item.status === "warning").length;
  const positionWarningCount = auditItems.filter((item) => item.kind === "position" && item.status === "warning").length;
  const cashWarningCount = auditItems.filter((item) => item.kind === "cash" && item.status === "warning").length;
  const okCount = auditItems.filter((item) => item.status === "ok").length;
  const reconstructedPositionCount = auditItems.filter((item) => item.kind === "position").length;
  const cashFlowCount = auditItems.filter((item) => item.kind === "cash").length;

  async function handleCreateOpeningAdjustments() {
    setIsCreatingOpeningAdjustments(true);
    setOpeningAdjustmentMessage(null);

    try {
      const createdCount = await createOpeningPositionAdjustments();
      await onRefresh();
      setOpeningAdjustmentMessage(
        createdCount > 0
          ? `${createdCount} ajustement(s) d’ouverture créé(s).`
          : "Aucun ajustement nécessaire."
      );
    } catch (error) {
      setOpeningAdjustmentMessage(String(error));
    } finally {
      setIsCreatingOpeningAdjustments(false);
    }
  }

  async function handleCreateOpeningCashAdjustments() {
    setIsCreatingOpeningCashAdjustments(true);
    setOpeningCashAdjustmentMessage(null);

    try {
      const createdCount = await createOpeningCashAdjustments();
      await onRefresh();
      setOpeningCashAdjustmentMessage(
        createdCount > 0
          ? `${createdCount} ajustement(s) de cash d’ouverture créé(s).`
          : "Aucun ajustement cash nécessaire."
      );
    } catch (error) {
      setOpeningCashAdjustmentMessage(String(error));
    } finally {
      setIsCreatingOpeningCashAdjustments(false);
    }
  }

  return (
    <section className="page">
      <div className="title-block">
        <h1>Journal</h1>
        <p>Contrôle de cohérence entre vos transactions et l’état actuel du portefeuille.</p>
      </div>

      <div className="audit-summary-grid">
        <MetricCard label="Transactions" value={String(transactions.length)} note="lignes analysées" />
        <MetricCard label="Positions vérifiées" value={String(reconstructedPositionCount)} note="depuis le journal" />
        <MetricCard label="Éléments OK" value={String(okCount)} note="cohérents" />
        <MetricCard label="Cash vérifié" value={String(cashFlowCount)} note="comptes analysés" />
        <MetricCard label="Alertes" value={String(warningCount)} note={warningCount === 0 ? "aucun écart bloquant" : "écarts à vérifier"} />
      </div>

      <article className="card audit-card">
        <div className="audit-header">
          <div>
            <h2>Diagnostic de cohérence</h2>
            <p>
              Cette page ne modifie pas la base. Elle recalcule les positions et le cash depuis le journal
              pour repérer les écarts avec l’état actuel du portefeuille.
            </p>
          </div>

          <div className="audit-header-actions">
            {positionWarningCount > 0 ? (
              <button
                className="secondary-action"
                disabled={isCreatingOpeningAdjustments}
                onClick={handleCreateOpeningAdjustments}
                type="button"
              >
                {isCreatingOpeningAdjustments ? "Création..." : "Créer les ajustements d’ouverture"}
              </button>
            ) : (
              <span className="status-pill connected">Positions cohérentes</span>
            )}

            {cashWarningCount > 0 ? (
              <button
                className="secondary-action"
                disabled={isCreatingOpeningCashAdjustments}
                onClick={handleCreateOpeningCashAdjustments}
                type="button"
              >
                {isCreatingOpeningCashAdjustments ? "Création..." : "Créer les ajustements cash"}
              </button>
            ) : null}

            <span className={warningCount === 0 ? "status-pill connected" : "status-pill warning"}>
              {warningCount === 0 ? "Cohérent" : `${warningCount} alerte(s)`}
            </span>
          </div>
        </div>

        {openingAdjustmentMessage ? <p className="form-success">{openingAdjustmentMessage}</p> : null}
        {openingCashAdjustmentMessage ? <p className="form-success">{openingCashAdjustmentMessage}</p> : null}

        <table>
          <thead>
            <tr>
              <th>Élément</th>
              <th>Journal</th>
              <th>Actuel</th>
              <th>Écart</th>
              <th>Statut</th>
              <th>Détail</th>
            </tr>
          </thead>

          <tbody>
            {auditItems.map((item, index) => (
              <tr className={item.status === "warning" ? "audit-row-warning" : ""} key={`${item.kind}-${item.label}-${index}`}>
                <td>{item.label}</td>
                <td>{item.journalValue}</td>
                <td>{item.currentValue}</td>
                <td>{item.difference}</td>
                <td className="audit-status-cell">
                  <span className={`audit-status ${item.status}`}>
                    {item.status === "ok" ? "OK" : item.status === "warning" ? "À vérifier" : "Info"}
                  </span>
                </td>
                <td>{item.message}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {auditItems.length === 0 ? (
          <p className="muted">Aucune transaction exploitable pour le moment.</p>
        ) : null}

        <div className="audit-explanation">
          <strong>Lecture rapide</strong>
          <p>
            Si une position est indiquée “absente du journal”, cela veut dire qu’elle existe dans la table Positions,
            mais que les transactions actuelles ne suffisent pas à la reconstruire. C’est normal avec les données fictives
            du début du projet. Quand le journal sera complet, ces écarts devront disparaître.
          </p>
        </div>
      </article>
    </section>
  );
}



function positionAuditKey(accountName: string | null | undefined, securityName: string | null | undefined) {
  return `${accountName ?? "Compte inconnu"}|||${securityName ?? "Actif inconnu"}`;
}

function splitPositionAuditKey(key: string) {
  const [accountName, securityName] = key.split("|||");

  return {
    accountName: accountName || "Compte inconnu",
    securityName: securityName || "Actif inconnu",
  };
}

function formatAuditQuantity(value: number) {
  return formatQuantity(Number(value.toFixed(8)));
}

function buildPortfolioAuditItems(
  accounts: DashboardData["accounts"],
  positions: PositionPageRow[],
  transactions: DbTransaction[],
  isPrivacyMode: boolean,
): PortfolioAuditItem[] {
  const items: PortfolioAuditItem[] = [];
  const rebuiltPositions = new Map<string, RebuiltPosition>();
  const cashFlows = new Map<string, number>();
  const warnings: PortfolioAuditItem[] = [];

  function addCash(accountName: string | null | undefined, amount: number) {
    const name = accountName ?? "Compte inconnu";
    cashFlows.set(name, (cashFlows.get(name) ?? 0) + amount);
  }

  function addPosition(
    accountName: string | null | undefined,
    securityName: string | null | undefined,
    quantityDelta: number,
    costDelta: number,
  ) {
    const key = positionAuditKey(accountName, securityName);
    const current = rebuiltPositions.get(key) ?? {
      accountName: accountName ?? "Compte inconnu",
      securityName: securityName ?? "Actif inconnu",
      quantity: 0,
      cost: 0,
    };

    current.quantity += quantityDelta;
    current.cost += costDelta;
    rebuiltPositions.set(key, current);

  }

  for (const transaction of transactions) {
    const amount = transaction.amount ?? 0;
    const quantity = transaction.quantity ?? 0;
    const price = transaction.price ?? 0;
    const fees = transaction.fees ?? 0;

    if (transaction.transaction_type === "opening_cash") {
      if (!transaction.account_name) {
        warnings.push({
          kind: "warning",
          label: transaction.id,
          journalValue: "—",
          currentValue: "—",
          difference: "—",
          status: "warning",
          message: "Ajustement cash incomplet : compte manquant.",
        });
        continue;
      }

      addCash(transaction.account_name, amount);
      continue;
    }

    if (transaction.transaction_type === "opening_position") {
      if (!transaction.account_name || !transaction.security_name || quantity === 0) {
        warnings.push({
          kind: "warning",
          label: transaction.security_name ?? transaction.id,
          journalValue: "—",
          currentValue: "—",
          difference: "—",
          status: "warning",
          message: "Ajustement d’ouverture incomplet : compte, actif ou quantité manquant.",
        });
        continue;
      }

      addPosition(transaction.account_name, transaction.security_name, quantity, quantity * price);
      continue;
    }

    if (transaction.transaction_type === "deposit") {
      addCash(transaction.to_account_name, amount);
      continue;
    }

    if (transaction.transaction_type === "withdrawal") {
      addCash(transaction.from_account_name, -amount);
      continue;
    }

    if (transaction.transaction_type === "transfer") {
      addCash(transaction.from_account_name, -amount);
      addCash(transaction.to_account_name, amount);
      continue;
    }

    if (transaction.transaction_type === "dividend") {
      addCash(transaction.account_name ?? transaction.to_account_name, amount);
      continue;
    }

    if (transaction.transaction_type === "fee") {
      addCash(transaction.account_name ?? transaction.from_account_name, -amount);
      continue;
    }

    if (transaction.transaction_type === "buy") {
      if (!transaction.account_name || !transaction.security_name || quantity <= 0 || price <= 0) {
        warnings.push({
          kind: "warning",
          label: transaction.security_name ?? transaction.id,
          journalValue: "—",
          currentValue: "—",
          difference: "—",
          status: "warning",
          message: "Achat incomplet : compte, actif, quantité ou prix manquant.",
        });
        continue;
      }

      const totalCost = quantity * price + fees;
      addCash(transaction.account_name, -totalCost);
      addPosition(transaction.account_name, transaction.security_name, quantity, totalCost);
      continue;
    }

    if (transaction.transaction_type === "sell") {
      if (!transaction.account_name || !transaction.security_name || quantity <= 0 || price <= 0) {
        warnings.push({
          kind: "warning",
          label: transaction.security_name ?? transaction.id,
          journalValue: "—",
          currentValue: "—",
          difference: "—",
          status: "warning",
          message: "Vente incomplète : compte, actif, quantité ou prix manquant.",
        });
        continue;
      }

      const cashReceived = quantity * price - fees;
      addCash(transaction.account_name, cashReceived);
      addPosition(transaction.account_name, transaction.security_name, -quantity, 0);
    }
  }

  const currentPositions = new Map<string, PositionPageRow>();

  for (const position of positions) {
    currentPositions.set(positionAuditKey(position.account_name, position.security_name), position);
  }

  const allPositionKeys = new Set([...rebuiltPositions.keys(), ...currentPositions.keys()]);

  for (const key of allPositionKeys) {
    const rebuilt = rebuiltPositions.get(key);
    const current = currentPositions.get(key);
    const labels = splitPositionAuditKey(key);
    const rebuiltQuantity = rebuilt?.quantity ?? 0;
    const currentQuantity = current?.quantity ?? 0;
    const difference = rebuiltQuantity - currentQuantity;
    const isOk = Math.abs(difference) <= 0.000001;

    if (isOk && Math.abs(rebuiltQuantity) <= 0.000001 && !current) {
      continue;
    }

    items.push({
      kind: "position",
      label: `${labels.securityName} · ${labels.accountName}`,
      journalValue: rebuilt ? formatAuditQuantity(rebuiltQuantity) : "0",
      currentValue: current ? formatAuditQuantity(currentQuantity) : "0",
      difference: formatAuditQuantity(difference),
      status: isOk ? "ok" : "warning",
      message: isOk
        ? "Quantité cohérente entre le journal et les positions."
        : rebuiltQuantity < -0.000001
          ? "Le journal reconstruit une quantité négative finale : vente ou ajustement à vérifier."
          : rebuilt
            ? "Écart entre la quantité recalculée depuis le journal et la position affichée."
            : "Position actuelle absente du journal de transactions.",
    });
  }

  for (const account of accounts) {
    const reconstructedCash = cashFlows.get(account.name) ?? 0;
    const currentCash = account.cash_balance;
    const difference = reconstructedCash - currentCash;
    const isOk = Math.abs(difference) <= 0.01;

    if (Math.abs(reconstructedCash) <= 0.000001 && Math.abs(currentCash) <= 0.000001) {
      continue;
    }

    items.push({
      kind: "cash",
      label: `Cash · ${account.name}`,
      journalValue: displayEuro(reconstructedCash, isPrivacyMode),
      currentValue: displayEuro(currentCash, isPrivacyMode),
      difference: displayEuro(difference, isPrivacyMode),
      status: isOk ? "ok" : "warning",
      message: isOk
        ? "Cash cohérent entre le journal de transactions et le solde actuel du compte."
        : "Écart entre le cash reconstruit depuis le journal et le solde actuel. Il faudra ajouter un cash d’ouverture ou compléter les transactions historiques.",
    });
  }

  return [...warnings, ...items].sort((left, right) => {
    const score = { warning: 0, info: 1, ok: 2 };
    return score[left.status] - score[right.status];
  });
}



function buildMissingAssetReferences(candidates: CsvImportCandidate[]): MissingAssetReference[] {
  const references = new Map<string, MissingAssetReference>();

  for (const candidate of candidates) {
    if (candidate.status !== "asset_missing") {
      continue;
    }

    const row = candidate.row;
    const isin = normalizeCsvValue(row.isin).replace(/\s/g, "").toUpperCase();
    const ticker = normalizeCsvValue(row.ticker).toUpperCase();
    const name = normalizeCsvValue(row.actif) || ticker || isin || "Actif sans nom";
    const key = isin || ticker || normalizeCsvLookup(name);
    const price = parseCsvNumber(row.prix) ?? 0;
    const existing = references.get(key);

    if (existing) {
      if (existing.currentPrice <= 0 && price > 0) {
        existing.currentPrice = price;
      }
      continue;
    }

    references.set(key, {
      key,
      name,
      ticker,
      isin,
      assetClass: normalizeAssetClassInput(row.classe),
      currency: normalizeCsvValue(row.devise).toUpperCase() || "EUR",
      currentPrice: Math.max(price, 0),
    });
  }

  return [...references.values()];
}

function MissingAssetCard({
  reference,
  onCreated,
}: {
  reference: MissingAssetReference;
  onCreated: () => Promise<void>;
}) {
  const [name, setName] = useState(reference.name);
  const [ticker, setTicker] = useState(reference.ticker || reference.isin);
  const [isin, setIsin] = useState(reference.isin);
  const [assetClass, setAssetClass] = useState<NewSecurityInput["asset_class"]>(reference.assetClass);
  const [currency, setCurrency] = useState(reference.currency);
  const [currentPrice, setCurrentPrice] = useState("0");
  const [isCreating, setIsCreating] = useState(false);
  const [isLoadingQuote, setIsLoadingQuote] = useState(false);
  const [quoteMessage, setQuoteMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleLookupCurrentPrice() {
    const symbol = ticker.trim();

    if (!symbol || symbol.toUpperCase() === isin.trim().toUpperCase()) {
      setError(
        "Indique un ticker de marché pour récupérer le cours, ou saisis le cours actuel manuellement.",
      );
      return;
    }

    setIsLoadingQuote(true);
    setError(null);
    setQuoteMessage(null);

    try {
      const quote = await lookupOnlineAssetQuote(symbol);
      setCurrentPrice(formatInputDecimal(quote.price));
      setQuoteMessage(
        `Cours récupéré : ${formatEuro(quote.price)} via ${quote.source} (${quote.used_symbol}).`,
      );
    } catch (quoteError) {
      setError(
        `Cours en ligne introuvable. Saisis le cours actuel manuellement. ${String(quoteError)}`,
      );
    } finally {
      setIsLoadingQuote(false);
    }
  }

  async function handleCreate() {
    const parsedPrice = parseDecimal(currentPrice || "0");

    if (!name.trim()) {
      setError("Le nom de l'actif est obligatoire.");
      return;
    }

    if (!ticker.trim() && !isin.trim()) {
      setError("Indique au moins un ticker, un code interne ou un ISIN.");
      return;
    }

    if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
      setError("Le cours doit être positif ou nul.");
      return;
    }

    setIsCreating(true);
    setError(null);

    try {
      await createSecurity({
        name: name.trim(),
        ticker: ticker.trim(),
        isin: isin.trim() || null,
        asset_class: assetClass,
        currency: currency.trim().toUpperCase() || "EUR",
        current_price: parsedPrice,
      });
      await onCreated();
    } catch (creationError) {
      setError(String(creationError));
    } finally {
      setIsCreating(false);
    }
  }

  return (
    <article className="csv-missing-asset-card">
      <div className="csv-missing-asset-heading">
        <div>
          <strong>{reference.name}</strong>
          <span>{reference.isin || reference.ticker || "Référence absente"}</span>
        </div>
        <span className="csv-status asset_missing">À créer</span>
      </div>

      <div className="csv-missing-asset-grid">
        <label>
          Nom
          <input value={name} onChange={(event) => setName(event.target.value)} />
        </label>

        <label>
          Ticker ou code interne
          <input value={ticker} onChange={(event) => setTicker(event.target.value)} />
        </label>

        <label>
          ISIN
          <input value={isin} onChange={(event) => setIsin(event.target.value.toUpperCase())} />
        </label>

        <label>
          Classe
          <select
            value={assetClass}
            onChange={(event) => setAssetClass(event.target.value as NewSecurityInput["asset_class"])}
          >
            {supportedAssetClasses.map((value) => (
              <option key={value} value={value}>{value}</option>
            ))}
          </select>
        </label>

        <label>
          Devise de cotation
          <input value={currency} onChange={(event) => setCurrency(event.target.value.toUpperCase())} />
        </label>

        <label>
          Cours actuel (EUR, déjà converti)
          <input
            inputMode="decimal"
            value={currentPrice}
            onChange={(event) => setCurrentPrice(event.target.value)}
          />
        </label>
      </div>

      {quoteMessage ? <p className="form-success">{quoteMessage}</p> : null}
      {error ? <p className="form-error">{error}</p> : null}

      <div className="csv-missing-asset-price-note">
        <strong>Prix de l’opération : {formatEuro(reference.currentPrice)}</strong>
        <span>
          Ce prix historique servira à la transaction et au PRU. Il ne remplace jamais
          le cours actuel de l’actif.
        </span>
      </div>

      <div className="csv-missing-asset-actions">
        <small>
          Récupère le cours actuel en ligne ou saisis-le manuellement. Le prix de
          l’opération ne sera jamais utilisé comme cours actuel.
        </small>

        <div>
          <button
            className="secondary-action"
            disabled={isCreating || isLoadingQuote}
            onClick={handleLookupCurrentPrice}
            type="button"
          >
            {isLoadingQuote ? "Recherche du cours..." : "Récupérer le cours actuel"}
          </button>

          <button
            className="secondary-action"
            disabled={isCreating || isLoadingQuote}
            onClick={handleCreate}
            type="button"
          >
            {isCreating ? "Création..." : "Créer cet actif"}
          </button>
        </div>
      </div>
    </article>
  );
}

function MissingAssetResolver({
  candidates,
  onCreated,
}: {
  candidates: CsvImportCandidate[];
  onCreated: () => Promise<void>;
}) {
  const references = buildMissingAssetReferences(candidates);

  if (references.length === 0) {
    return null;
  }

  return (
    <section className="csv-missing-assets">
      <div className="csv-missing-assets-title">
        <div>
          <strong>{references.length} actif(s) à créer</strong>
          <p>
            Atlas les a reconnus dans le fichier mais ne les connaît pas encore. Vérifie les informations,
            crée-les, puis les lignes deviendront automatiquement prêtes à importer.
          </p>
        </div>
      </div>

      <div className="csv-missing-assets-list">
        {references.map((reference) => (
          <MissingAssetCard key={reference.key} reference={reference} onCreated={onCreated} />
        ))}
      </div>
    </section>
  );
}


type ExternalCsvField =
  | "date"
  | "type"
  | "compte"
  | "compte_source"
  | "compte_destination"
  | "isin"
  | "ticker"
  | "actif"
  | "classe"
  | "devise"
  | "quantite"
  | "prix"
  | "frais"
  | "montant"
  | "note";

type ExternalCsvColumnMapping = Record<ExternalCsvField, string>;

const EXTERNAL_CSV_FIELDS: Array<{
  key: ExternalCsvField;
  label: string;
  required: boolean;
}> = [
  { key: "date", label: "Date", required: true },
  { key: "type", label: "Type d’opération", required: true },
  { key: "compte", label: "Compte", required: false },
  { key: "compte_source", label: "Compte source", required: false },
  { key: "compte_destination", label: "Compte destination", required: false },
  { key: "isin", label: "ISIN", required: false },
  { key: "ticker", label: "Ticker / symbole", required: false },
  { key: "actif", label: "Nom de l’actif", required: false },
  { key: "classe", label: "Classe d’actif", required: false },
  { key: "devise", label: "Devise", required: false },
  { key: "quantite", label: "Quantité", required: false },
  { key: "prix", label: "Prix / cours", required: false },
  { key: "frais", label: "Frais", required: false },
  { key: "montant", label: "Montant", required: false },
  { key: "note", label: "Note / libellé", required: false },
];

const EXTERNAL_CSV_HEADER_ALIASES: Record<ExternalCsvField, string[]> = {
  date: [
    "date", "date operation", "date de l operation", "date d operation",
    "date execution", "date de valeur", "date comptable",
  ],
  type: [
    "type", "type operation", "nature", "operation",
    "nature operation", "sens", "mouvement",
  ],
  compte: [
    "compte", "nom compte", "account", "portefeuille", "enveloppe",
  ],
  compte_source: [
    "compte source", "source", "from account", "compte debite",
  ],
  compte_destination: [
    "compte destination", "destination", "to account", "compte credite",
  ],
  isin: [
    "isin", "code isin", "code valeur", "identifiant isin",
  ],
  ticker: [
    "ticker", "symbole", "symbol", "code mnémonique", "code mnemonique",
  ],
  actif: [
    "actif", "valeur", "nom valeur", "instrument", "titre",
    "produit", "designation", "libelle valeur",
  ],
  classe: [
    "classe", "classe actif", "classe d actif", "categorie actif",
    "type actif", "categorie",
  ],
  devise: [
    "devise", "currency", "monnaie",
  ],
  quantite: [
    "quantite", "quantité", "qte", "nombre", "units",
  ],
  prix: [
    "prix", "cours", "prix execution", "prix d execution",
    "valeur unitaire", "price",
  ],
  frais: [
    "frais", "commission", "commissions", "courtage", "fees",
  ],
  montant: [
    "montant", "montant net", "montant brut", "net", "total", "amount",
  ],
  note: [
    "note", "commentaire", "description", "libelle",
    "libelle operation", "memo",
  ],
};

function normalizeExternalCsvHeader(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[_/\\.-]+/g, " ")
    .replace(/[’']/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function externalCsvHeaders(text: string) {
  const firstLine = text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .find((line) => line.trim());

  if (!firstLine) {
    return [];
  }

  const delimiter = detectCsvDelimiter(firstLine);
  return splitCsvLine(firstLine, delimiter).map((header) => header.trim());
}

function emptyExternalCsvMapping(): ExternalCsvColumnMapping {
  return EXTERNAL_CSV_FIELDS.reduce((mapping, field) => {
    mapping[field.key] = "";
    return mapping;
  }, {} as ExternalCsvColumnMapping);
}

function guessExternalCsvMapping(headers: string[]): ExternalCsvColumnMapping {
  const mapping = emptyExternalCsvMapping();
  const normalizedHeaders = headers.map((header) => ({
    original: header,
    normalized: normalizeExternalCsvHeader(header),
  }));

  for (const field of EXTERNAL_CSV_FIELDS) {
    const aliases = [field.key, ...EXTERNAL_CSV_HEADER_ALIASES[field.key]]
      .map(normalizeExternalCsvHeader);

    const exactMatch = normalizedHeaders.find((header) =>
      aliases.includes(header.normalized)
    );

    if (exactMatch) {
      mapping[field.key] = exactMatch.original;
      continue;
    }

    const partialMatch = normalizedHeaders.find((header) =>
      aliases.some(
        (alias) =>
          alias.length >= 5
          && (
            header.normalized.includes(alias)
            || alias.includes(header.normalized)
          )
      )
    );

    if (partialMatch) {
      mapping[field.key] = partialMatch.original;
    }
  }

  return mapping;
}

function externalCsvMappingKey(headers: string[]) {
  return `atlas.csv.mapping.${headers
    .map(normalizeExternalCsvHeader)
    .sort()
    .join("|")}`;
}

function readSavedExternalCsvMapping(
  headers: string[],
): ExternalCsvColumnMapping | null {
  if (headers.length === 0) {
    return null;
  }

  try {
    const raw = window.localStorage.getItem(externalCsvMappingKey(headers));

    if (!raw) {
      return null;
    }

    const parsed = JSON.parse(raw) as Partial<ExternalCsvColumnMapping>;
    const mapping = emptyExternalCsvMapping();

    for (const field of EXTERNAL_CSV_FIELDS) {
      const sourceHeader = parsed[field.key];

      if (sourceHeader && headers.includes(sourceHeader)) {
        mapping[field.key] = sourceHeader;
      }
    }

    return mapping;
  } catch {
    return null;
  }
}

function saveExternalCsvMapping(
  headers: string[],
  mapping: ExternalCsvColumnMapping,
) {
  if (headers.length === 0) {
    return;
  }

  try {
    window.localStorage.setItem(
      externalCsvMappingKey(headers),
      JSON.stringify(mapping),
    );
  } catch {
    // Le mapping reste utilisable pendant la session.
  }
}

function normalizeExternalTransactionType(value: string) {
  const normalized = normalizeExternalCsvHeader(value);

  const aliases: Record<string, string> = {
    achat: "buy",
    acheter: "buy",
    buy: "buy",
    acquisition: "buy",
    souscription: "buy",
    vente: "sell",
    vendre: "sell",
    sell: "sell",
    cession: "sell",
    depot: "deposit",
    versement: "deposit",
    apport: "deposit",
    deposit: "deposit",
    retrait: "withdrawal",
    withdrawal: "withdrawal",
    transfert: "transfer",
    virement: "transfer",
    transfer: "transfer",
    dividende: "dividend",
    dividendes: "dividend",
    coupon: "dividend",
    distribution: "dividend",
    dividend: "dividend",
    frais: "fee",
    commission: "fee",
    commissions: "fee",
    fee: "fee",
  };

  return aliases[normalized] ?? value.trim().toLowerCase();
}

function normalizeExternalAssetClass(value: string) {
  const normalized = normalizeExternalCsvHeader(value);

  const aliases: Record<string, string> = {
    etf: "ETF",
    tracker: "ETF",
    action: "Actions",
    actions: "Actions",
    equity: "Actions",
    fonds: "Fonds",
    fund: "Fonds",
    opcvm: "Fonds",
    sicav: "Fonds",
    fcpe: "Fonds",
    obligation: "Obligations",
    obligations: "Obligations",
    bond: "Obligations",
    monetaire: "Monétaire",
    monetary: "Monétaire",
    immobilier: "Immobilier",
    "immobilier papier": "Immobilier",
    scpi: "Immobilier",
    "matieres premieres": "Matières premières",
    commodity: "Matières premières",
    crypto: "Crypto",
    cryptomonnaie: "Crypto",
    cash: "Cash",
    liquidites: "Cash",
    autre: "Autre",
    other: "Autre",
  };

  return aliases[normalized] ?? value.trim();
}

function normalizeExternalCsvNumber(value: string) {
  const trimmed = value.trim();

  if (!trimmed) {
    return "";
  }

  const isNegativeParenthesis =
    trimmed.startsWith("(") && trimmed.endsWith(")");

  let normalized = trimmed
    .replace(/\u00a0/g, " ")
    .replace(/\s/g, "")
    .replace(/[€$£]/g, "")
    .replace(/\b(EUR|USD|GBP|CHF)\b/gi, "")
    .replace(/%/g, "")
    .replace(/[()]/g, "");

  if (normalized.includes(",") && normalized.includes(".")) {
    if (normalized.lastIndexOf(",") > normalized.lastIndexOf(".")) {
      normalized = normalized.replace(/\./g, "").replace(",", ".");
    } else {
      normalized = normalized.replace(/,/g, "");
    }
  } else {
    normalized = normalized.replace(",", ".");
  }

  return isNegativeParenthesis ? `-${normalized}` : normalized;
}

function buildMappedAtlasCsv(
  sourceText: string,
  mapping: ExternalCsvColumnMapping,
  defaultAccountName: string,
) {
  const lines = sourceText
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    return "";
  }

  const delimiter = detectCsvDelimiter(lines[0]);
  const sourceHeaders = splitCsvLine(lines[0], delimiter).map((header) =>
    header.trim()
  );
  const canonicalHeaders = EXTERNAL_CSV_FIELDS.map((field) => field.key);

  const rows = lines.slice(1).map((line) => {
    const values = splitCsvLine(line, delimiter);
    const sourceRow = sourceHeaders.reduce<Record<string, string>>(
      (row, header, index) => {
        row[header] = values[index] ?? "";
        return row;
      },
      {},
    );

    const mapped = canonicalHeaders.reduce<Record<string, string>>(
      (row, field) => {
        const sourceHeader = mapping[field];
        row[field] = sourceHeader ? sourceRow[sourceHeader] ?? "" : "";
        return row;
      },
      {},
    );

    mapped.date = mapped.date.trim();
    mapped.type = normalizeExternalTransactionType(mapped.type);
    mapped.classe = normalizeExternalAssetClass(mapped.classe);
    mapped.devise = mapped.devise.trim().toUpperCase();

    for (const numericField of [
      "quantite",
      "prix",
      "frais",
      "montant",
    ] as const) {
      mapped[numericField] = normalizeExternalCsvNumber(mapped[numericField]);
    }

    if (!mapped.compte && defaultAccountName) {
      mapped.compte = defaultAccountName;
    }

    return mapped;
  });

  return [
    canonicalHeaders.join(","),
    ...rows.map((row) =>
      canonicalHeaders.map((header) => csvEscape(row[header])).join(",")
    ),
  ].join("\n");
}

function ImportExportPage({
  accounts,
  onImported,
  positions,
  securities,
  transactions,
}: {
  accounts: DashboardData["accounts"];
  onImported: () => Promise<void>;
  positions: PositionPageRow[];
  securities: DbSecurity[];
  transactions: DbTransaction[];
}) {
  const [csvText, setCsvText] = useState("");
  const [importError, setImportError] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<string | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [includePossibleDuplicates, setIncludePossibleDuplicates] = useState(false);
  const [exportResult, setExportResult] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const [csvColumnMapping, setCsvColumnMapping] = useState<ExternalCsvColumnMapping>(() => emptyExternalCsvMapping());

  const [csvMappingSignature, setCsvMappingSignature] = useState("");

  const [isCsvMappingOpen, setIsCsvMappingOpen] = useState(false);

  const [defaultImportAccountId, setDefaultImportAccountId] = useState("");

  const sourceCsvHeaders = externalCsvHeaders(csvText);
  const defaultImportAccountName =
    accounts.find((account) => account.id === defaultImportAccountId)?.name ?? "";

  useEffect(() => {
    if (sourceCsvHeaders.length === 0) {
      setCsvColumnMapping(emptyExternalCsvMapping());
      setCsvMappingSignature("");
      return;
    }

    const signature = sourceCsvHeaders
      .map(normalizeExternalCsvHeader)
      .join("|");

    if (signature === csvMappingSignature) {
      return;
    }

    const savedMapping = readSavedExternalCsvMapping(sourceCsvHeaders);
    setCsvColumnMapping(
      savedMapping ?? guessExternalCsvMapping(sourceCsvHeaders)
    );
    setCsvMappingSignature(signature);
  }, [csvText, csvMappingSignature]);

  useEffect(() => {
    if (sourceCsvHeaders.length === 0) {
      return;
    }

    saveExternalCsvMapping(sourceCsvHeaders, csvColumnMapping);
  }, [csvColumnMapping, csvMappingSignature]);

  const mappedCsvText = csvText
    ? buildMappedAtlasCsv(
        csvText,
        csvColumnMapping,
        defaultImportAccountName,
      )
    : "";

  const missingCsvHeaders = getMissingCsvHeaders(mappedCsvText);
  const importCandidates = missingCsvHeaders.length === 0
    ? validateCsvTransactions(
        mappedCsvText,
        accounts,
        securities,
        transactions,
      )
    : [];
  const previewRows = importCandidates.slice(0, 12);
  const validRows = importCandidates.filter((row) => row.status === "valid");
  const duplicateRows = importCandidates.filter((row) => row.status === "duplicate");
  const missingAssetRows = importCandidates.filter((row) => row.status === "asset_missing");
  const missingAssetReferences = buildMissingAssetReferences(importCandidates);
  const errorRows = importCandidates.filter((row) => row.status === "error");
  const importableRows = includePossibleDuplicates
    ? [...validRows, ...duplicateRows]
    : validRows;

  async function runCsvExport(
    filename: string,
    rows: Record<string, unknown>[],
  ) {
    setExportResult(null);
    setExportError(null);

    try {
      const savedPath = await downloadCsv(filename, rows);
      setExportResult(`Fichier enregistré : ${savedPath}`);
    } catch (error) {
      setExportError(String(error));
    }
  }

  async function handleCsvFile(event: FormEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];

    if (!file) {
      return;
    }

    const content = await file.text();

    setCsvText(content);
    setImportError(null);
    setImportResult(null);
    setIncludePossibleDuplicates(false);
    event.currentTarget.value = "";
  }

  async function importCsvTransactions() {
    if (importableRows.length === 0) {
      setImportError("Aucune ligne prête à importer.");
      return;
    }

    const payloads = importableRows.flatMap((candidate) => (
      candidate.payload ? [candidate.payload] : []
    ));

    if (payloads.length === 0) {
      setImportError("Aucune transaction exploitable dans la sélection.");
      return;
    }

    setIsImporting(true);
    setImportError(null);
    setImportResult(null);

    try {
      const result = await importTransactionsBatch(payloads);

      await onImported();

      setImportResult(
        `${result.imported_count} transaction(s) importée(s) en une seule opération.`
        + ` Sauvegarde créée : ${result.backup_path}.`
        + (
          duplicateRows.length > 0 && !includePossibleDuplicates
            ? ` ${duplicateRows.length} doublon(s) probable(s) ignoré(s).`
            : ""
        )
      );

      setCsvText("");
      setIncludePossibleDuplicates(false);
      setCsvColumnMapping(emptyExternalCsvMapping());
      setCsvMappingSignature("");
      setIsCsvMappingOpen(false);
    } catch (error) {
      setImportError(
        `Import annulé : aucune ligne n'a été enregistrée. ${String(error)}`
      );
    } finally {
      setIsImporting(false);
    }
  }

  function exportTransactions() {
    const rows = transactions
      .filter(
        (transaction) =>
          !["opening_position", "opening_cash"].includes(
            transaction.transaction_type,
          )
      )
      .map((transaction) => {
        const security = securities.find((item) => item.id === transaction.security_id);

        return {
          date: transaction.date,
          type: transaction.transaction_type,
          compte: transaction.account_name ?? "",
          compte_source: transaction.from_account_name ?? "",
          compte_destination: transaction.to_account_name ?? "",
          ticker: transaction.security_ticker ?? security?.ticker ?? "",
          isin: security?.isin ?? "",
          actif: transaction.security_name ?? security?.name ?? "",
          classe: security?.asset_class ?? "",
          devise: security?.currency ?? "",
          quantite: transaction.quantity ?? "",
          prix: transaction.price ?? "",
          frais: transaction.fees,
          montant: transaction.amount,
          note: transaction.note ?? "",
        };
      });

    void runCsvExport("atlas-transactions.csv", rows);
  }

  function exportPositions() {
    const rows = positions.map((position) => {
      const security = securities.find((item) => item.id === position.security_id);

      return {
      actif: position.security_name,
      ticker: position.ticker,
      isin: security?.isin ?? "",
      compte: position.account_name,
      classe: position.asset_class,
      devise: security?.currency ?? "",
      quantite: position.quantity,
      pru: position.average_price,
      cours: position.current_price,
      source_prix: position.price_source,
      date_prix: position.price_date ?? "",
      valeur: position.value,
      performance: position.performance_amount,
      performance_pourcent: position.performance_percent,
      };
    });

    void runCsvExport("atlas-positions.csv", rows);
  }

  function exportTransactionTemplate() {
    void runCsvExport("atlas-modele-transactions.csv", [
      {
        date: "2026-07-08",
        type: "buy",
        compte: "PEA",
        compte_source: "",
        compte_destination: "",
        ticker: "MC.PA",
        isin: "FR0000121014",
        actif: "LVMH",
        classe: "Actions",
        devise: "EUR",
        quantite: "1",
        prix: "488.85",
        frais: "0.99",
        montant: "",
        note: "Exemple achat",
      },
      {
        date: "2026-07-09",
        type: "dividend",
        compte: "PEA",
        compte_source: "",
        compte_destination: "PEA",
        ticker: "MC.PA",
        isin: "FR0000121014",
        actif: "LVMH",
        classe: "Actions",
        devise: "EUR",
        quantite: "",
        prix: "",
        frais: "",
        montant: "12.50",
        note: "Exemple dividende",
      },
      {
        date: "2026-07-10",
        type: "fee",
        compte: "CTO",
        compte_source: "CTO",
        compte_destination: "",
        ticker: "",
        isin: "",
        actif: "",
        classe: "",
        devise: "EUR",
        quantite: "",
        prix: "",
        frais: "",
        montant: "2.00",
        note: "Exemple frais de courtage",
      },
    ]);
  }

  return (
    <section className="page">
      <div className="title-block">
        <h1>Importer / Exporter</h1>
        <p>Importez ou exportez vos transactions et positions au format CSV.</p>
      </div>

      <div className="import-export-grid">
        <article className="card import-export-card">
          <h2>Exporter</h2>
          <p>Récupérez vos données locales en CSV pour contrôle ou sauvegarde manuelle.</p>

          <div className="import-export-actions">
            <button className="primary-action" type="button" onClick={exportTransactions}>
              Exporter les transactions
            </button>
            <button className="secondary-action" type="button" onClick={exportPositions}>
              Exporter les positions
            </button>
            <button className="secondary-action" type="button" onClick={exportTransactionTemplate}>
              Télécharger un modèle
            </button>
          </div>

          {exportResult ? <p className="form-success">{exportResult}</p> : null}
          {exportError ? <p className="form-error">{exportError}</p> : null}
        </article>

        <article className="card import-export-card">
          <h2>Importer</h2>
          <p>Ouvrez un CSV, contrôlez les erreurs et les doublons, puis importez les lignes prêtes.</p>

          <textarea
            className="csv-preview-input"
            onChange={(event) => {
              setCsvText(event.target.value);
              setImportError(null);
              setImportResult(null);
            }}
            placeholder="date,type,compte,compte_source,compte_destination,ticker,isin,actif,classe,devise,quantite,prix,frais,montant,note"
            value={csvText}
          />

          <div className="csv-file-actions">
            <label className="secondary-action csv-file-button">
              Ouvrir un CSV
              <input accept=".csv,text/csv" onChange={handleCsvFile} type="file" />
            </label>

            <button
              className="secondary-action"
              disabled={!csvText}
              onClick={() => {
                setCsvText("");
                setImportError(null);
                setImportResult(null);
                setCsvColumnMapping(emptyExternalCsvMapping());
                setCsvMappingSignature("");
                setIsCsvMappingOpen(false);
              }}
              type="button"
            >
              Effacer
            </button>
          </div>

          {csvText && sourceCsvHeaders.length > 0 ? (
            <div className="csv-mapping-summary">
              <div>
                <strong>Format du fichier détecté</strong>
                <span>
                  {sourceCsvHeaders.length} colonne(s) source ·{" "}
                  {
                    EXTERNAL_CSV_FIELDS.filter(
                      (field) => csvColumnMapping[field.key]
                    ).length
                  } correspondance(s)
                </span>
              </div>

              <div className="csv-mapping-summary-actions">
                <label>
                  Compte par défaut
                  <select
                    onChange={(event) =>
                      setDefaultImportAccountId(event.target.value)
                    }
                    value={defaultImportAccountId}
                  >
                    <option value="">Aucun</option>
                    {accounts.map((account) => (
                      <option key={account.id} value={account.id}>
                        {account.name}
                      </option>
                    ))}
                  </select>
                </label>

                <button
                  className="secondary-action"
                  onClick={() =>
                    setIsCsvMappingOpen((current) => !current)
                  }
                  type="button"
                >
                  {isCsvMappingOpen
                    ? "Masquer les correspondances"
                    : "Vérifier les colonnes"}
                </button>
              </div>
            </div>
          ) : null}

          {isCsvMappingOpen && sourceCsvHeaders.length > 0 ? (
            <div className="csv-column-mapping-card">
              <div className="csv-column-mapping-header">
                <div>
                  <h3>Correspondance des colonnes</h3>
                  <p>
                    À gauche, le champ attendu par Atlas. À droite,
                    la colonne de ton fichier. Cette correspondance sera
                    mémorisée pour les prochains fichiers ayant les mêmes
                    en-têtes.
                  </p>
                </div>

                <div className="csv-column-mapping-actions">
                  <button
                    className="secondary-action"
                    onClick={() =>
                      setCsvColumnMapping(
                        guessExternalCsvMapping(sourceCsvHeaders)
                      )
                    }
                    type="button"
                  >
                    Détection automatique
                  </button>

                  <button
                    className="secondary-action"
                    disabled={!mappedCsvText}
                    onClick={() =>
                      void runCsvExport(
                        "atlas-csv-converti.csv",
                        parseCsvPreview(mappedCsvText),
                      )
                    }
                    type="button"
                  >
                    Exporter le CSV converti
                  </button>
                </div>
              </div>

              <div className="csv-column-mapping-grid">
                {EXTERNAL_CSV_FIELDS.map((field) => (
                  <label key={field.key}>
                    <span>
                      {field.label}
                      {field.required ? <em>obligatoire</em> : null}
                    </span>

                    <select
                      onChange={(event) =>
                        setCsvColumnMapping((current) => ({
                          ...current,
                          [field.key]: event.target.value,
                        }))
                      }
                      value={csvColumnMapping[field.key]}
                    >
                      <option value="">Non utilisé</option>
                      {sourceCsvHeaders.map((header) => (
                        <option key={header} value={header}>
                          {header}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>

              <div className="csv-column-preview">
                <strong>Aperçu après conversion</strong>
                <div>
                  {parseCsvPreview(mappedCsvText)
                    .slice(0, 3)
                    .map((row, index) => (
                      <span key={index}>
                        {row.date || "Date ?"}
                        {" · "}
                        {row.type || "Type ?"}
                        {" · "}
                        {row.compte || defaultImportAccountName || "Compte ?"}
                        {" · "}
                        {row.actif || row.isin || row.ticker || "Sans actif"}
                        {" · "}
                        {row.montant || (
                          row.quantite && row.prix
                            ? `${row.quantite} × ${row.prix}`
                            : "Montant ?"
                        )}
                      </span>
                    ))}
                </div>
              </div>
            </div>
          ) : null}

          {missingCsvHeaders.length > 0 ? (
            <p className="form-error">
              Champs obligatoires non associés : {missingCsvHeaders.join(", ")}.
              Ouvre « Vérifier les colonnes » pour choisir les bonnes colonnes source.
            </p>
          ) : null}

          <MissingAssetResolver
            candidates={importCandidates}
            onCreated={onImported}
          />

          {duplicateRows.length > 0 ? (
            <label className="csv-duplicate-option">
              <input
                checked={includePossibleDuplicates}
                onChange={(event) => setIncludePossibleDuplicates(event.target.checked)}
                type="checkbox"
              />
              <span>
                Importer aussi les {duplicateRows.length} doublon(s) possible(s)
                <small>
                  À activer uniquement si plusieurs opérations identiques ont réellement eu lieu.
                </small>
              </span>
            </label>
          ) : null}

          <div className="csv-secure-import-note">
            <strong>Import sécurisé</strong>
            <span>
              Les lignes prêtes sont envoyées en une fois. Atlas crée une sauvegarde
              automatique, puis importe tout ou annule tout si une opération échoue.
              {missingAssetRows.length > 0
                ? ` ${missingAssetRows.length} ligne(s) attendent encore la création d'un actif.`
                : ""}
            </span>
          </div>

          <div className="csv-preview-toolbar">
            <div className="csv-preview-status">
              {importCandidates.length > 0
                ? `${validRows.length} prête(s) · ${missingAssetReferences.length} actif(s) à créer · ${duplicateRows.length} doublon(s) · ${errorRows.length} erreur(s)`
                : "Aucune ligne détectée"}
            </div>

            <button
              className="primary-action"
              disabled={isImporting || importableRows.length === 0 || missingCsvHeaders.length > 0}
              onClick={importCsvTransactions}
              type="button"
            >
              {isImporting
                ? "Import sécurisé..."
                : `Importer ${importableRows.length} ligne(s)`}
            </button>
          </div>

          {importError ? <p className="form-error">{importError}</p> : null}
          {importResult ? <p className="form-success">{importResult}</p> : null}

          {previewRows.length > 0 ? (
            <div className="csv-preview-table">
              <table>
                <thead>
                  <tr>
                    <th>Statut</th>
                    <th>Date</th>
                    <th>Type</th>
                    <th>Compte</th>
                    <th>Source</th>
                    <th>Destination</th>
                    <th>Ticker</th>
                    <th>ISIN</th>
                    <th>Quantité</th>
                    <th>Prix</th>
                    <th>Montant</th>
                    <th>Message</th>
                  </tr>
                </thead>
                <tbody>
                  {previewRows.map((candidate, index) => (
                    <tr key={index}>
                      <td>
                        <span className={`csv-status ${candidate.status}`}>
                          {candidate.status === "valid"
                            ? "Prêt"
                            : candidate.status === "duplicate"
                              ? "Doublon"
                              : candidate.status === "asset_missing"
                                ? "Actif à créer"
                                : "Erreur"}
                        </span>
                      </td>
                      <td>{candidate.row.date || "—"}</td>
                      <td>{candidate.row.type || "—"}</td>
                      <td>{candidate.row.compte || "—"}</td>
                      <td>{candidate.row.compte_source || "—"}</td>
                      <td>{candidate.row.compte_destination || "—"}</td>
                      <td>{candidate.row.ticker || "—"}</td>
                      <td>{candidate.row.isin || "—"}</td>
                      <td>{candidate.row.quantite || "—"}</td>
                      <td>{candidate.row.prix || "—"}</td>
                      <td>{candidate.row.montant || "—"}</td>
                      <td>{candidate.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </article>
      </div>
    </section>
  );
}



function SettingsPage({
  onSettingsChange,
  settings,
}: {
  onSettingsChange: (settings: PortfolioSettings) => void;
  settings: PortfolioSettings;
}) {
  const [form, setForm] = useState(() => ({
    targetEtfPercent: String(settings.targetEtfPercent),
    targetActionsPercent: String(settings.targetActionsPercent),
    targetCryptoPercent: String(settings.targetCryptoPercent),
    targetCashPercent: String(settings.targetCashPercent),
    maxLineWeightPercent: String(settings.maxLineWeightPercent),
    defaultMonthlyContribution: String(settings.defaultMonthlyContribution),
    defaultAnnualReturnPercent: String(settings.defaultAnnualReturnPercent),
  }));

  const parsedSettings: PortfolioSettings = {
    targetEtfPercent: clampPercent(parseDecimal(form.targetEtfPercent) || 0),
    targetActionsPercent: clampPercent(parseDecimal(form.targetActionsPercent) || 0),
    targetCryptoPercent: clampPercent(parseDecimal(form.targetCryptoPercent) || 0),
    targetCashPercent: clampPercent(parseDecimal(form.targetCashPercent) || 0),
    maxLineWeightPercent: clampPercent(parseDecimal(form.maxLineWeightPercent) || defaultPortfolioSettings.maxLineWeightPercent, 1, 100),
    defaultMonthlyContribution: Math.max(parseDecimal(form.defaultMonthlyContribution) || 0, 0),
    defaultAnnualReturnPercent: Math.min(Math.max(parseDecimal(form.defaultAnnualReturnPercent) || 0, -20), 30),
  };

  const targetTotal = portfolioTargetTotal(parsedSettings);
  const isTargetValid = Math.abs(targetTotal - 100) < 0.01;

  function updateField(field: keyof PortfolioSettings, value: string) {
    setForm((current) => ({
      ...current,
      [field]: value,
    }));
  }

  function applyDefaults() {
    setForm({
      targetEtfPercent: String(defaultPortfolioSettings.targetEtfPercent),
      targetActionsPercent: String(defaultPortfolioSettings.targetActionsPercent),
      targetCryptoPercent: String(defaultPortfolioSettings.targetCryptoPercent),
      targetCashPercent: String(defaultPortfolioSettings.targetCashPercent),
      maxLineWeightPercent: String(defaultPortfolioSettings.maxLineWeightPercent),
      defaultMonthlyContribution: String(defaultPortfolioSettings.defaultMonthlyContribution),
      defaultAnnualReturnPercent: String(defaultPortfolioSettings.defaultAnnualReturnPercent),
    });
  }

  function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!isTargetValid) {
      return;
    }

    onSettingsChange(parsedSettings);
  }

  return (
    <section className="page settings-v2-page">
      <div className="title-block page-title-row">
        <div>
          <h1>Paramètres</h1>
          <p>Personnalisez les cibles, les règles de risque et les hypothèses du prévisionnel.</p>
        </div>

        <span className={isTargetValid ? "status-pill connected" : "status-pill warning"}>
          Total : {formatUnsignedPercent(targetTotal)}
        </span>
      </div>

      <form className="settings-v2-grid" onSubmit={saveSettings}>
        <article className="card settings-v2-card settings-v2-targets">
          <div className="card-header">
            <div>
              <h2>Cibles d’allocation</h2>
              <p className="muted">Utilisées dans Répartition et Recommandations.</p>
            </div>

            <span className={isTargetValid ? "status-pill connected" : "status-pill warning"}>
              {isTargetValid ? "Équilibré" : "Total ≠ 100 %"}
            </span>
          </div>

          <div className="settings-v2-target-grid">
            <label>
              <span>ETF</span>
              <input inputMode="decimal" value={form.targetEtfPercent} onChange={(event) => updateField("targetEtfPercent", event.target.value)} />
              <small>% du portefeuille</small>
            </label>

            <label>
              <span>Actions</span>
              <input inputMode="decimal" value={form.targetActionsPercent} onChange={(event) => updateField("targetActionsPercent", event.target.value)} />
              <small>% du portefeuille</small>
            </label>

            <label>
              <span>Crypto</span>
              <input inputMode="decimal" value={form.targetCryptoPercent} onChange={(event) => updateField("targetCryptoPercent", event.target.value)} />
              <small>% du portefeuille</small>
            </label>

            <label>
              <span>Cash</span>
              <input inputMode="decimal" value={form.targetCashPercent} onChange={(event) => updateField("targetCashPercent", event.target.value)} />
              <small>% du portefeuille</small>
            </label>
          </div>

          {!isTargetValid ? (
            <p className="settings-v2-warning">Le total doit faire 100 % pour garder des recommandations cohérentes.</p>
          ) : null}
        </article>

        <article className="card settings-v2-card">
          <h2>Risque</h2>
          <p className="muted">Limite utilisée pour repérer les lignes trop concentrées.</p>

          <div className="settings-v2-input-row">
            <label>
              <span>Concentration max par ligne</span>
              <input inputMode="decimal" value={form.maxLineWeightPercent} onChange={(event) => updateField("maxLineWeightPercent", event.target.value)} />
              <small>% maximum conseillé</small>
            </label>
          </div>

          <div className="settings-v2-note">
            <span>Lecture</span>
            <strong>Éviter de renforcer une ligne au-dessus de {formatUnsignedPercent(parsedSettings.maxLineWeightPercent)}.</strong>
          </div>
        </article>

        <article className="card settings-v2-card">
          <h2>Prévisionnel</h2>
          <p className="muted">Valeurs par défaut utilisées dans la page Prévisionnel.</p>

          <div className="settings-v2-two-cols">
            <label>
              <span>Apport mensuel</span>
              <input inputMode="decimal" value={form.defaultMonthlyContribution} onChange={(event) => updateField("defaultMonthlyContribution", event.target.value)} />
              <small>€/mois</small>
            </label>

            <label>
              <span>Rendement annuel</span>
              <input inputMode="decimal" value={form.defaultAnnualReturnPercent} onChange={(event) => updateField("defaultAnnualReturnPercent", event.target.value)} />
              <small>% / an</small>
            </label>
          </div>
        </article>

        <article className="card settings-v2-card settings-v2-summary">
          <h2>Résumé</h2>

          <div className="settings-v2-summary-grid">
            <div>
              <span>Allocation cible</span>
              <strong>{formatPortfolioTargetNote(parsedSettings)}</strong>
            </div>

            <div>
              <span>Risque</span>
              <strong>{formatUnsignedPercent(parsedSettings.maxLineWeightPercent)} max par ligne</strong>
            </div>

            <div>
              <span>Prévisionnel</span>
              <strong>{displayEuro(parsedSettings.defaultMonthlyContribution, false)} / mois · {formatSignedPercent(parsedSettings.defaultAnnualReturnPercent)} / an</strong>
            </div>
          </div>

          <div className="settings-v2-actions">
            <button className="secondary-action" type="button" onClick={applyDefaults}>
              Réinitialiser
            </button>

            <button className="primary-action" type="submit" disabled={!isTargetValid}>
              Enregistrer
            </button>
          </div>
        </article>
      </form>
      <MobileSyncCard />
    </section>
  );
}

function MetricCard({ label, note, value }: { label: string; note: string; value: string }) {
  return (
    <article className="card metric-card">
      <p>{label}</p>
      <strong>{value}</strong>
      <span>{note}</span>
    </article>
  );
}

function AllocationLegend({
  amount,
  color,
  label,
  isPrivacyMode,
  percent,
}: {
  amount: number;
  color: string;
  isPrivacyMode: boolean;
  label: string;
  percent: number;
}) {
  return (
    <div className="allocation-legend-line">
      <span style={{ background: color }} />
      <div>
        <strong>{label}</strong>
        <small>{displayCompactEuro(amount, isPrivacyMode)}</small>
      </div>
      <p>{formatUnsignedPercent(percent)}</p>
    </div>
  );
}




const MASKED_AMOUNT = "••••••";

function displayEuro(value: number, isPrivacyMode: boolean) {
  return isPrivacyMode ? MASKED_AMOUNT : formatEuro(value);
}

function displayCompactEuro(value: number, isPrivacyMode: boolean) {
  return isPrivacyMode ? MASKED_AMOUNT : formatCompactEuro(value);
}

function percentOfTotal(value: number, total: number) {
  return total > 0 ? (value / total) * 100 : 0;
}

function colorForDistributionIndex(index: number) {
  const colors = ["#7da7f5", "#8bcf91", "#b997f5", "#f5cf73", "#f2a0a0", "#9fd8cb", "#c7b8a0"];
  return colors[index % colors.length];
}

function buildDistributionDonut(rows: DistributionRow[]) {
  const visibleRows = rows.filter((row) => row.value > 0);

  if (visibleRows.length === 0) {
    return "#eef0f2";
  }

  let cursor = 0;
  const segments = visibleRows.map((row) => {
    const start = cursor;
    const end = cursor + row.percent;
    cursor = end;

    return `${row.color} ${start}% ${end}%`;
  });

  return `conic-gradient(${segments.join(", ")})`;
}

function buildAccountDistributionRows(accounts: DashboardData["accounts"], totalValue: number): DistributionRow[] {
  return accounts
    .filter((account) => account.include_in_net_worth)
    .map((account, index) => ({
      label: account.name,
      value: account.total_value,
      percent: percentOfTotal(account.total_value, totalValue),
      color: colorForDistributionIndex(index),
      detail: labelForAccountType(account.account_type),
    }))
    .filter((row) => row.value > 0)
    .sort((left, right) => right.value - left.value);
}

function buildAccountClassDistribution(
  accounts: DashboardData["accounts"],
  positions: PositionPageRow[],
): AccountClassDistribution[] {
  return accounts
    .filter((account) => account.include_in_net_worth)
    .map((account) => {
      const accountPositions = positions.filter((position) => position.account_name === account.name);
      const values = new Map<string, number>();

      for (const position of accountPositions) {
        values.set(position.asset_class, (values.get(position.asset_class) ?? 0) + position.value);
      }

      const investedValue = accountPositions.reduce((sum, position) => sum + position.value, 0);
      const cashValue = Math.max(account.total_value - investedValue, 0);

      if (cashValue > 0.000001) {
        values.set("Cash", (values.get("Cash") ?? 0) + cashValue);
      }

      const rows = ["ETF", "Actions", "Crypto", "Cash"]
        .map((label) => ({
          label,
          value: values.get(label) ?? 0,
          percent: percentOfTotal(values.get(label) ?? 0, account.total_value),
          color: colorForBucket(label),
        }))
        .filter((row) => row.value > 0.000001);

      return {
        accountName: account.name,
        totalValue: account.total_value,
        rows,
      };
    })
    .filter((account) => account.totalValue > 0)
    .sort((left, right) => right.totalValue - left.totalValue);
}

function buildPositionDistributionRows(positions: PositionPageRow[], totalValue: number): DistributionRow[] {
  return [...positions]
    .sort((left, right) => right.value - left.value)
    .map((position) => ({
      label: position.security_name,
      value: position.value,
      percent: percentOfTotal(position.value, totalValue),
      color: colorForBucket(position.asset_class),
      detail: `${position.asset_class} · ${position.account_name}`,
    }));
}


function buildAllocationDonut(rows: AllocationDisplayRow[]) {
  let start = 0;
  const segments = rows
    .filter((row) => (row.actualPercent ?? 0) > 0)
    .map((row) => {
      const percent = row.actualPercent ?? 0;
      const end = start + percent * 3.6;
      const segment = `${colorForBucket(row.bucket)} ${start.toFixed(2)}deg ${end.toFixed(2)}deg`;
      start = end;
      return segment;
    });

  return segments.length > 0 ? `conic-gradient(${segments.join(", ")})` : "#eef0f2";
}

function csvEscape(value: unknown) {
  const text = String(value ?? "");
  return `"${text.replace(/"/g, '""')}"`;
}

async function downloadCsv(filename: string, rows: Record<string, unknown>[]) {
  if (rows.length === 0) {
    throw new Error("Aucune donnée à exporter.");
  }

  const headers = Object.keys(rows[0]);
  const csv = [
    headers.join(","),
    ...rows.map((row) => headers.map((header) => csvEscape(row[header])).join(",")),
  ].join("\n");

  return invoke<string>("save_csv_file", {
    filename,
    content: csv,
  });
}


function normalizeCsvValue(value: string | undefined) {
  return (value ?? "").trim();
}

function parseCsvNumber(value: string | undefined) {
  const normalized = normalizeCsvValue(value).replace(/\s/g, "").replace(",", ".");

  if (!normalized) {
    return null;
  }

  const number = Number(normalized);

  return Number.isFinite(number) ? number : null;
}


function findAccountIdByCsvName(accounts: DashboardData["accounts"], value: string | undefined) {
  const normalized = normalizeCsvLookup(value);

  if (!normalized) {
    return null;
  }

  return (
    accounts.find((account) => normalizeCsvLookup(account.id) === normalized)?.id ??
    accounts.find((account) => normalizeCsvLookup(account.name) === normalized)?.id ??
    accounts.find(
      (account) => normalizeCsvLookup(labelForAccountType(account.account_type)) === normalized,
    )?.id ??
    null
  );
}


function normalizeCsvLookup(value: string | undefined) {
  return normalizeCsvValue(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function findSecurityIdByCsvValue(
  securities: DbSecurity[],
  isin: string | undefined,
  ticker: string | undefined,
  name: string | undefined,
) {
  const normalizedIsin = normalizeCsvValue(isin)
    .replace(/\s/g, "")
    .toUpperCase();
  const normalizedTicker = normalizeCsvLookup(ticker);
  const normalizedName = normalizeCsvLookup(name);

  if (normalizedIsin) {
    const byIsin = securities.find(
      (security) => (security.isin ?? "").replace(/\s/g, "").toUpperCase() === normalizedIsin,
    );

    if (byIsin) {
      return byIsin.id;
    }
  }

  if (normalizedTicker) {
    const byTicker = securities.find(
      (security) => normalizeCsvLookup(security.ticker) === normalizedTicker,
    );

    if (byTicker) {
      return byTicker.id;
    }
  }

  if (normalizedName) {
    const byName = securities.find(
      (security) => normalizeCsvLookup(security.name) === normalizedName,
    );

    if (byName) {
      return byName.id;
    }
  }

  return null;
}

function normalizeCsvDate(value: string | undefined) {
  const normalized = normalizeCsvValue(value);

  if (!normalized) {
    return "";
  }

  if (/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
    return normalized;
  }

  const frenchDate = normalized.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/);

  if (frenchDate) {
    const [, day, month, year] = frenchDate;
    return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  }

  return normalized;
}

function csvFingerprintNumber(value: number | null | undefined) {
  return Number(value ?? 0).toFixed(8);
}

function transactionPrimaryAccount(
  type: string,
  accountId: string | null | undefined,
  fromAccountId: string | null | undefined,
  toAccountId: string | null | undefined,
) {
  if (type === "deposit" || type === "dividend") {
    return toAccountId ?? accountId ?? "";
  }

  if (type === "withdrawal" || type === "fee") {
    return fromAccountId ?? accountId ?? "";
  }

  if (type === "buy" || type === "sell") {
    return accountId ?? "";
  }

  return "";
}

function transactionFingerprintFromPayload(
  payload: NewCashTransaction | NewTradeTransaction,
) {
  const isTradePayload = "account_id" in payload;
  const accountId = isTradePayload ? payload.account_id : null;
  const fromAccountId = "from_account_id" in payload ? payload.from_account_id : null;
  const toAccountId = "to_account_id" in payload ? payload.to_account_id : null;
  const securityId = payload.security_id ?? "";
  const quantity = "quantity" in payload ? payload.quantity : 0;
  const price = "price" in payload ? payload.price : 0;
  const fees = "fees" in payload ? payload.fees : 0;
  const amount = "amount" in payload ? payload.amount : 0;

  return [
    normalizeCsvDate(payload.date),
    payload.transaction_type,
    transactionPrimaryAccount(
      payload.transaction_type,
      accountId,
      fromAccountId,
      toAccountId,
    ),
    fromAccountId ?? "",
    toAccountId ?? "",
    securityId,
    csvFingerprintNumber(quantity),
    csvFingerprintNumber(price),
    csvFingerprintNumber(fees),
    csvFingerprintNumber(
      payload.transaction_type === "buy" || payload.transaction_type === "sell"
        ? 0
        : amount,
    ),
  ].join("|");
}

function transactionFingerprintFromExisting(transaction: DbTransaction) {
  return [
    normalizeCsvDate(transaction.date),
    transaction.transaction_type,
    transactionPrimaryAccount(
      transaction.transaction_type,
      transaction.account_id,
      transaction.from_account_id,
      transaction.to_account_id,
    ),
    transaction.from_account_id ?? "",
    transaction.to_account_id ?? "",
    transaction.security_id ?? "",
    csvFingerprintNumber(transaction.quantity),
    csvFingerprintNumber(transaction.price),
    csvFingerprintNumber(transaction.fees),
    csvFingerprintNumber(
      transaction.transaction_type === "buy" || transaction.transaction_type === "sell"
        ? 0
        : transaction.amount,
    ),
  ].join("|");
}


function normalizeCsvTransactionType(value: string | undefined): TransactionFormType | "" {
  const normalized = normalizeCsvLookup(value);
  const aliases: Record<string, TransactionFormType> = {
    achat: "buy",
    achats: "buy",
    buy: "buy",
    vente: "sell",
    ventes: "sell",
    sell: "sell",
    depot: "deposit",
    versement: "deposit",
    apport: "deposit",
    deposit: "deposit",
    retrait: "withdrawal",
    withdrawal: "withdrawal",
    transfert: "transfer",
    transfer: "transfer",
    dividende: "dividend",
    dividendes: "dividend",
    coupon: "dividend",
    dividend: "dividend",
    frais: "fee",
    commission: "fee",
    commissions: "fee",
    fee: "fee",
  };

  return aliases[normalized] ?? "";
}

function normalizeAssetClassInput(value: string | undefined): NewSecurityInput["asset_class"] {
  const normalized = normalizeCsvLookup(value);
  const aliases: Record<string, NewSecurityInput["asset_class"]> = {
    etf: "ETF",
    action: "Actions",
    actions: "Actions",
    equity: "Actions",
    equities: "Actions",
    fond: "Fonds",
    fonds: "Fonds",
    fund: "Fonds",
    funds: "Fonds",
    obligation: "Obligations",
    obligations: "Obligations",
    bond: "Obligations",
    bonds: "Obligations",
    monetaire: "Monétaire",
    "money market": "Monétaire",
    immobilier: "Immobilier",
    "real estate": "Immobilier",
    "matieres premieres": "Matières premières",
    commodities: "Matières premières",
    crypto: "Crypto",
    cryptomonnaie: "Crypto",
    cash: "Cash",
    autre: "Autre",
    other: "Autre",
  };

  return aliases[normalized] ?? "Fonds";
}

function validateCsvTransactions(
  csvText: string,
  accounts: DashboardData["accounts"],
  securities: DbSecurity[],
  existingTransactions: DbTransaction[],
): CsvImportCandidate[] {
  const rows = parseCsvPreview(csvText);

  const existingFingerprints = new Set(
    existingTransactions
      .filter((transaction) =>
        ["deposit", "withdrawal", "transfer", "buy", "sell", "dividend", "fee"]
          .includes(transaction.transaction_type)
      )
      .map(transactionFingerprintFromExisting)
  );

  const fingerprintsInsideFile = new Set<string>();

  function finishCandidate(
    row: Record<string, string>,
    payload: NewCashTransaction | NewTradeTransaction,
  ): CsvImportCandidate {
    const fingerprint = transactionFingerprintFromPayload(payload);

    if (existingFingerprints.has(fingerprint)) {
      return {
        row,
        status: "duplicate",
        message: "Opération probablement déjà présente dans Atlas.",
        payload,
      };
    }

    if (fingerprintsInsideFile.has(fingerprint)) {
      return {
        row,
        status: "duplicate",
        message: "Doublon probable dans ce fichier.",
        payload,
      };
    }

    fingerprintsInsideFile.add(fingerprint);

    return {
      row,
      status: "valid",
      message: "Prêt à importer.",
      payload,
    };
  }

  function missingAssetCandidate(row: Record<string, string>): CsvImportCandidate {
    const reference = row.isin || row.ticker || row.actif || "sans référence";

    return {
      row,
      status: "asset_missing",
      message: `Actif à créer ou associer : ${reference}.`,
    };
  }

  return rows.map((row) => {
    const type = normalizeCsvTransactionType(row.type);
    const date = normalizeCsvDate(row.date);
    const amount = parseCsvNumber(row.montant);
    const quantity = parseCsvNumber(row.quantite);
    const price = parseCsvNumber(row.prix);
    const fees = parseCsvNumber(row.frais) ?? 0;
    const note = normalizeCsvValue(row.note) || null;

    if (!date) {
      return { row, status: "error", message: "Date manquante." };
    }

    if (!type) {
      return { row, status: "error", message: "Type d'opération inconnu." };
    }

    if (fees < 0) {
      return { row, status: "error", message: "Frais négatifs." };
    }

    if (type === "buy" || type === "sell") {
      const accountId = findAccountIdByCsvName(accounts, row.compte);
      const securityId = findSecurityIdByCsvValue(
        securities,
        row.isin,
        row.ticker,
        row.actif,
      );

      if (!accountId) {
        return { row, status: "error", message: "Compte introuvable." };
      }

      if (!securityId) {
        return missingAssetCandidate(row);
      }

      if (!quantity || quantity <= 0) {
        return { row, status: "error", message: "Quantité invalide." };
      }

      if (!price || price <= 0) {
        return { row, status: "error", message: "Prix invalide." };
      }

      return finishCandidate(row, {
        transaction_type: type,
        date,
        account_id: accountId,
        security_id: securityId,
        quantity,
        price,
        fees,
        note,
      });
    }

    if (!amount || amount <= 0) {
      return { row, status: "error", message: "Montant invalide." };
    }

    const fromAccountId = findAccountIdByCsvName(
      accounts,
      row.compte_source || row.compte,
    );

    const toAccountId = findAccountIdByCsvName(
      accounts,
      row.compte_destination || row.compte,
    );

    const optionalSecurityId = findSecurityIdByCsvValue(
      securities,
      row.isin,
      row.ticker,
      row.actif,
    );

    const hasSecurityReference = Boolean(
      normalizeCsvValue(row.isin)
      || normalizeCsvValue(row.ticker)
      || normalizeCsvValue(row.actif)
    );

    if ((type === "dividend" || type === "fee") && hasSecurityReference && !optionalSecurityId) {
      return missingAssetCandidate(row);
    }

    if (type === "deposit") {
      if (!toAccountId) {
        return { row, status: "error", message: "Compte destination introuvable." };
      }

      return finishCandidate(row, {
        transaction_type: "deposit",
        date,
        from_account_id: null,
        to_account_id: toAccountId,
        amount,
        note,
      });
    }

    if (type === "withdrawal") {
      if (!fromAccountId) {
        return { row, status: "error", message: "Compte source introuvable." };
      }

      return finishCandidate(row, {
        transaction_type: "withdrawal",
        date,
        from_account_id: fromAccountId,
        to_account_id: null,
        amount,
        note,
      });
    }

    if (type === "dividend") {
      if (!toAccountId) {
        return { row, status: "error", message: "Compte crédité introuvable." };
      }

      return finishCandidate(row, {
        transaction_type: "dividend",
        date,
        from_account_id: null,
        to_account_id: toAccountId,
        security_id: optionalSecurityId,
        amount,
        note,
      });
    }

    if (type === "fee") {
      if (!fromAccountId) {
        return { row, status: "error", message: "Compte débité introuvable." };
      }

      return finishCandidate(row, {
        transaction_type: "fee",
        date,
        from_account_id: fromAccountId,
        to_account_id: null,
        security_id: optionalSecurityId,
        amount,
        note,
      });
    }

    if (!fromAccountId || !toAccountId) {
      return { row, status: "error", message: "Compte source ou destination introuvable." };
    }

    if (fromAccountId === toAccountId) {
      return { row, status: "error", message: "Source et destination identiques." };
    }

    return finishCandidate(row, {
      transaction_type: "transfer",
      date,
      from_account_id: fromAccountId,
      to_account_id: toAccountId,
      amount,
      note,
    });
  });
}


const REQUIRED_TRANSACTION_CSV_HEADERS = ["date", "type"];

function normalizeCsvHeader(value: string) {
  const normalized = value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

  const aliases: Record<string, string> = {
    date: "date",
    "date operation": "date",
    "date d operation": "date",
    "date ordre": "date",
    type: "type",
    "type operation": "type",
    "type d operation": "type",
    "nature de l operation": "type",
    nature: "type",
    operation: "type",
    compte: "compte",
    account: "compte",
    portefeuille: "compte",
    enveloppe: "compte",
    "compte source": "compte_source",
    source: "compte_source",
    "compte destination": "compte_destination",
    destination: "compte_destination",
    ticker: "ticker",
    symbole: "ticker",
    symbol: "ticker",
    "code valeur": "ticker",
    isin: "isin",
    "code isin": "isin",
    actif: "actif",
    valeur: "actif",
    instrument: "actif",
    titre: "actif",
    designation: "actif",
    "nom actif": "actif",
    classe: "classe",
    "classe actif": "classe",
    "type actif": "classe",
    "asset class": "classe",
    quantite: "quantite",
    qte: "quantite",
    quantity: "quantite",
    prix: "prix",
    cours: "prix",
    "prix unitaire": "prix",
    price: "prix",
    frais: "frais",
    commission: "frais",
    commissions: "frais",
    fees: "frais",
    montant: "montant",
    "montant net": "montant",
    amount: "montant",
    note: "note",
    commentaire: "note",
    libelle: "note",
    devise: "devise",
    currency: "devise",
  };

  return aliases[normalized] ?? normalized.replace(/\s+/g, "_");
}

function getMissingCsvHeaders(text: string) {
  const firstLine = text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .find((line) => line.trim());

  if (!firstLine) {
    return [];
  }

  const delimiter = detectCsvDelimiter(firstLine);
  const headers = splitCsvLine(firstLine, delimiter).map(normalizeCsvHeader);

  return REQUIRED_TRANSACTION_CSV_HEADERS.filter((header) => !headers.includes(header));
}

function detectCsvDelimiter(line: string) {
  const commaCount = countCsvDelimiter(line, ",");
  const semicolonCount = countCsvDelimiter(line, ";");

  return semicolonCount > commaCount ? ";" : ",";
}

function countCsvDelimiter(line: string, delimiter: "," | ";") {
  let count = 0;
  let inQuotes = false;

  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];

    if (character === '"') {
      inQuotes = !inQuotes;
    } else if (character === delimiter && !inQuotes) {
      count += 1;
    }
  }

  return count;
}

function splitCsvLine(line: string, delimiter: "," | ";") {
  const values: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    const nextCharacter = line[index + 1];

    if (character === '"' && inQuotes && nextCharacter === '"') {
      current += '"';
      index += 1;
      continue;
    }

    if (character === '"') {
      inQuotes = !inQuotes;
      continue;
    }

    if (character === delimiter && !inQuotes) {
      values.push(current.trim());
      current = "";
      continue;
    }

    current += character;
  }

  values.push(current.trim());

  return values;
}


function parseCsvPreview(text: string) {
  const lines = text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    return [];
  }

  const delimiter = detectCsvDelimiter(lines[0]);
  const headers = splitCsvLine(lines[0], delimiter).map(normalizeCsvHeader);

  return lines.slice(1).map((line) => {
    const values = splitCsvLine(line, delimiter);

    return headers.reduce<Record<string, string>>((row, header, index) => {
      row[header] = values[index] ?? "";
      return row;
    }, {});
  });
}


function colorForBucket(bucket: string) {
  const colors: Record<string, string> = {
    ETF: "#7ca7f7",
    Actions: "#9bd29c",
    Fonds: "#5fb7a8",
    Obligations: "#e2aa63",
    Monétaire: "#8fc7d6",
    Immobilier: "#d98f8f",
    "Matières premières": "#c7a86b",
    Crypto: "#b79bf2",
    Cash: "#f4d47c",
    Autre: "#aeb7c4",
  };

  return colors[bucket] ?? "#d1d5db";
}

function parseDecimal(value: string) {
  return Number(value.replace(",", "."));
}

function isPositiveNumber(value: number) {
  return Number.isFinite(value) && value > 0;
}

function formatInputDecimal(value: number) {
  if (!Number.isFinite(value)) {
    return "";
  }

  return Number(value.toFixed(8)).toString();
}

function formatSignedPercent(value: number) {
  return `${value >= 0 ? "+" : ""}${value.toFixed(2).replace(".", ",")} %`;
}

function formatUnsignedPercent(value: number) {
  return `${value.toFixed(1).replace(".", ",")} %`;
}


function labelForAccountType(accountType: string) {
  const labels: Record<string, string> = {
    current_account: "Compte courant",
    pea: "PEA",
    pea_pme: "PEA-PME",
    cto: "Compte-titres",
    pee: "PEE",
    per: "PER",
    assurance_vie: "Assurance-vie",
    livret_a: "Livret A",
    ldds: "LDDS",
    pel: "PEL",
    savings_account: "Compte épargne",
    crypto_wallet: "Compte crypto",
    other: "Autre compte",
  };

  return labels[accountType] ?? accountType;
}

function formatCompactEuro(value: number) {
  if (value >= 1000) {
    return `${Math.round(value / 1000)} k €`;
  }

  return formatEuro(value);
}

function formatChartDate(value: string) {
  if (value === "Aujourd’hui") return value;

  const date = new Date(`${value}T00:00:00`);

  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return date.toLocaleDateString("fr-FR", {
    month: "short",
    year: "numeric",
  });
}


function formatQuantity(value: number) {
  return new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 4 }).format(value);
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("fr-FR", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date(value));
}

function labelForTransactionType(type: string) {
  const labels: Record<string, string> = {
    deposit: "Dépôt",
    withdrawal: "Retrait",
    transfer: "Transfert",
    buy: "Achat",
    sell: "Vente",
    opening_position: "Position initiale",
    opening_cash: "Cash initial",
    dividend: "Dividende",
    fee: "Frais",
  };

  return labels[type] ?? type;
}

function formatTransactionFlow(transaction: DbTransaction) {
  if (transaction.transaction_type === "transfer") {
    return `${transaction.from_account_name ?? "—"} → ${transaction.to_account_name ?? "—"}`;
  }

  if (transaction.transaction_type === "deposit") {
    return `→ ${transaction.to_account_name ?? transaction.account_name ?? "—"}`;
  }

  if (transaction.transaction_type === "withdrawal") {
    return `${transaction.from_account_name ?? transaction.account_name ?? "—"} →`;
  }

  return transaction.account_name ?? "—";
}

export default App;

import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getAccounts, getPositionsPage } from "./lib/tauriApi";
import { buildSimulatorSeed } from "./core/simulatorSeed";
import type { PersonalProperty, Vehicle } from "./core/personalAssets";
import simulatorDocument from "./simulator/generated.html?raw";
import "./PortfolioSimulatorPage.css";

type Seed = ReturnType<typeof buildSimulatorSeed>;

export default function PortfolioSimulatorPage({ isPrivacyMode, active }: { isPrivacyMode: boolean; active: boolean }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const allowMoney = useRef(!isPrivacyMode);
  allowMoney.current = !isPrivacyMode;
  const latest = useRef<Seed | null>(null);
  const ready = useRef(false);
  const inFlight = useRef(false);
  const mounted = useRef(false);
  const [hasFrame, setHasFrame] = useState(false);
  const [seed, setSeed] = useState<Seed | null>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const pushSeed = useCallback((value: Seed) => {
    if (allowMoney.current && ready.current && frame.current?.contentWindow) {
      // A sandboxed srcdoc frame has an opaque origin, so "*" is necessary.
      // Send only to this exact frame and only the anonymous numeric payload.
      frame.current.contentWindow.postMessage(value.payload, "*");
    }
  }, []);

  const loadCapital = useCallback(async (reset: boolean) => {
    if (!allowMoney.current || inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    setMessage("");
    try {
      const [accounts, positions, vehicles, properties] = await Promise.all([
        getAccounts(), getPositionsPage(), invoke<Vehicle[]>("get_personal_vehicles"),
        invoke<PersonalProperty[]>("get_personal_properties"),
      ]);
      if (!mounted.current || !allowMoney.current) return;
      const capital = buildSimulatorSeed(accounts, positions, vehicles, properties);
      latest.current = capital;
      setSeed(capital);
      setHasFrame(true);
      pushSeed(capital);
      setMessage(reset ? "Le capital de départ a été rechargé. Tes paliers et tes scénarios A/B sont conservés." : "");
    } catch (error) {
      if (mounted.current && allowMoney.current) {
        setMessage("Impossible de charger le patrimoine Atlas. Tu peux réessayer sans perdre ton scénario.");
      }
    } finally {
      inFlight.current = false;
      if (mounted.current) setLoading(false);
    }
  }, [pushSeed]);

  useEffect(() => {
    if (active && !isPrivacyMode && !latest.current) void loadCapital(false);
  }, [active, isPrivacyMode, loadCapital]);

  return (
    <section className="page atlas-simulator-page">
      <div className="title-block atlas-simulator-header">
        <div>
          <h1>Prévisionnel</h1>
          <p>Simulateur patrimonial · paliers, événements, immobilier et objectif de rente</p>
        </div>
        {!isPrivacyMode && <button className="secondary-button" type="button" disabled={loading} onClick={() => void loadCapital(true)}>
          {loading ? "Chargement du patrimoine…" : "Reprendre mon patrimoine actuel"}
        </button>}
      </div>
      {isPrivacyMode
        ? <p className="card atlas-simulator-status">Montants masqués. Le scénario en cours reste en mémoire, sans recharger ton patrimoine.</p>
        : <>
            <p className="atlas-simulator-note">Les montants des comptes et des biens inclus dans Atlas servent de point de départ. Le simulateur reste hors ligne et ne modifie rien dans Atlas.</p>
            {seed && seed.excluded > 0 && <p className="atlas-simulator-note">Les comptes et biens marqués hors patrimoine ne sont pas repris.</p>}
            {seed && seed.foreignBalances > 0 && <p className="atlas-simulator-note">{seed.foreignBalances} solde(s) en devise non convertis : ajoute leur contre-valeur en euros dans « Autres comptes et placements » si tu veux les inclure.</p>}
            {message && <p className="atlas-simulator-status" role="status">{message}</p>}
          </>}
      {hasFrame && (
        <iframe
          ref={frame}
          className="atlas-simulator-frame"
          title="Simulateur patrimonial multi-actifs"
          srcDoc={simulatorDocument}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          hidden={isPrivacyMode}
          inert={isPrivacyMode}
          aria-hidden={isPrivacyMode || undefined}
          tabIndex={isPrivacyMode ? -1 : undefined}
          onLoad={() => {
            ready.current = true;
            if (latest.current) pushSeed(latest.current);
          }}
        />
      )}
    </section>
  );
}

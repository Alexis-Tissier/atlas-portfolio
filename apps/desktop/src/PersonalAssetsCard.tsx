import { useState, type FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  parseEuroCents, personalAssetsTotal, propertyEquityCents,
  type PersonalProperty, type Vehicle,
} from "./core/personalAssets";

type Props = {
  vehicles: Vehicle[] | null;
  properties: PersonalProperty[] | null;
  error: string | null;
  onReload: () => Promise<void>;
  onChange: (vehicles: Vehicle[]) => void;
  onPropertiesChange: (properties: PersonalProperty[]) => void;
  money: (value: number) => string;
  isPrivacyMode: boolean;
};

type Asset = { kind: "vehicle"; data: Vehicle } | { kind: "property"; data: PersonalProperty };
type Form = { kind: Asset["kind"]; id: number | null; name: string; estimate: string; secondary: string };

export default function PersonalAssetsCard({
  vehicles, properties, error, onReload, onChange, onPropertiesChange, money, isPrivacyMode,
}: Props) {
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [removeKey, setRemoveKey] = useState<string | null>(null);
  const loaded = vehicles !== null && properties !== null;
  const assets: Asset[] = [
    ...(vehicles ?? []).map((data) => ({ kind: "vehicle" as const, data })),
    ...(properties ?? []).map((data) => ({ kind: "property" as const, data })),
  ];

  function edit(kind: Asset["kind"], asset?: Asset) {
    setFeedback(null);
    setRemoveKey(null);
    const secondary = asset?.kind === "vehicle" ? asset.data.purchase_cents : asset?.data.mortgage_cents;
    setForm({
      kind,
      id: asset?.data.id ?? null,
      name: asset?.data.name ?? "",
      estimate: asset ? (asset.data.estimated_cents / 100).toFixed(2) : "",
      secondary: secondary == null || (kind === "property" && secondary === 0) ? "" : (secondary / 100).toFixed(2),
    });
  }

  async function run(kind: Asset["kind"], command: "save" | "delete" | "set_inclusion", args: Record<string, unknown>, after?: () => void) {
    if (busy) return;
    setBusy(true);
    setFeedback(null);
    const target = "personal_" + kind;
    const name = command === "set_inclusion" ? `set_${target}_inclusion` : `${command}_${target}`;
    try {
      if (kind === "vehicle") onChange(await invoke<Vehicle[]>(name, args));
      else onPropertiesChange(await invoke<PersonalProperty[]>(name, args));
      after?.();
    } catch (reason) {
      setFeedback(String(reason));
    } finally {
      setBusy(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !form) return;
    const secondary = parseEuroCents(form.secondary);
    const estimate = parseEuroCents(form.estimate);
    if (!form.name.trim() || estimate === null || (form.secondary.trim() !== "" && secondary === null)) {
      setFeedback("Indiquez un nom et des montants valides en euros (deux décimales au maximum).");
      return;
    }
    const input = {
      name: form.name.trim(),
      estimated_cents: estimate,
      ...(form.kind === "vehicle" ? { purchase_cents: secondary } : { mortgage_cents: secondary ?? 0 }),
    };
    await run(form.kind, "save", { id: form.id, input }, () => setForm(null));
  }

  return (
    <article className="card sqlite-status-card account-summary-card personal-assets-card">
      <div className="status-header">
        <h2>Biens personnels</h2>
        {loaded ? <div className="personal-assets-total">
          <strong>{money(personalAssetsTotal(vehicles, properties))}</strong>
          <span className="muted">Inclus dans le total</span>
        </div> : null}
      </div>
      {error ? <p role="alert" className="error-text">{error} <button type="button" className="select-button" onClick={() => void onReload()}>Réessayer</button></p> : null}
      {!loaded && !error ? <p className="muted">Chargement…</p> : null}
      {loaded && !assets.length ? <p className="muted">Aucun bien enregistré.</p> : null}
      {assets.length ? <ul className="accounts-list personal-vehicles" aria-label="Biens personnels">
        {assets.map((asset) => {
          const { kind, data } = asset;
          const key = `${kind}-${data.id}`;
          return <li className="account-line account-summary-line personal-vehicle" key={key}>
            <div className="personal-vehicle-summary">
              <div>
                <strong>{data.name}</strong>
                {asset.kind === "vehicle"
                  ? <span>Véhicule{asset.data.purchase_cents !== null ? <> · {money(asset.data.purchase_cents / 100)} à l’achat</> : null}</span>
                  : <span>Immobilier{asset.data.mortgage_cents > 0 ? <> · {money(asset.data.estimated_cents / 100)} estimés · prêt restant : {money(asset.data.mortgage_cents / 100)}</> : null}</span>}
                <span>Estimation du {data.valued_on.split("-").reverse().join("/")}</span>
              </div>
              <p>{money((asset.kind === "property" ? propertyEquityCents(asset.data) : data.estimated_cents) / 100)}{asset.kind === "property" ? " net" : ""}</p>
            </div>
            <div className="personal-vehicle-controls">
              <button type="button" role="switch" aria-checked={data.include_in_net_worth}
                aria-label={`Inclure ${data.name} dans le patrimoine`}
                className="select-button personal-vehicle-toggle" disabled={busy || isPrivacyMode}
                onClick={() => void run(kind, "set_inclusion", { id: data.id, included: !data.include_in_net_worth })}>
                {data.include_in_net_worth ? "Inclus dans le patrimoine" : "Hors patrimoine"}
              </button>
              {removeKey === key ? <div className="personal-vehicle-actions">
                <button type="button" className="select-button" disabled={busy || isPrivacyMode} onClick={() => void run(kind, "delete", { id: data.id }, () => setRemoveKey(null))}>Confirmer le retrait</button>
                <button type="button" className="select-button" disabled={busy} onClick={() => setRemoveKey(null)}>Annuler</button>
              </div> : <div className="personal-vehicle-actions">
                <button type="button" className="select-button" disabled={busy || isPrivacyMode} onClick={() => edit(kind, asset)}>Modifier</button>
                <button type="button" className="select-button" disabled={busy || isPrivacyMode} onClick={() => { setForm(null); setFeedback(null); setRemoveKey(key); }}>Retirer</button>
              </div>}
            </div>
          </li>;
        })}
      </ul> : null}
      {isPrivacyMode && form ? <p className="muted">Affichez les montants pour poursuivre la saisie.</p> : null}
      {form && !isPrivacyMode ? (
        <form className="account-manager-form" onSubmit={(event) => void save(event)}>
          <div className="account-manager-form-grid">
            <label>{form.kind === "vehicle" ? "Nom du véhicule" : "Nom du bien immobilier"}<input required maxLength={100} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            <label>Valeur estimée (€)<input required inputMode="decimal" value={form.estimate} onChange={(e) => setForm({ ...form, estimate: e.target.value })} /></label>
            <label>{form.kind === "vehicle" ? "Prix d’achat (€), facultatif" : "Capital restant dû (€), facultatif"}<input inputMode="decimal" value={form.secondary} onChange={(e) => setForm({ ...form, secondary: e.target.value })} /></label>
          </div>
          <div className="personal-vehicle-actions">
            <button type="submit" className="select-button" disabled={busy}>{busy ? "Enregistrement…" : "Enregistrer"}</button>
            <button type="button" className="select-button" disabled={busy} onClick={() => { setForm(null); setFeedback(null); }}>Annuler</button>
          </div>
        </form>
      ) : !form && loaded ? <div className="personal-vehicle-footer personal-vehicle-actions">
        <button type="button" className="secondary-action" disabled={busy || isPrivacyMode} onClick={() => edit("vehicle")}>Ajouter un véhicule</button>
        <button type="button" className="secondary-action" disabled={busy || isPrivacyMode} onClick={() => edit("property")}>Ajouter un bien immobilier</button>
      </div> : null}
      {feedback ? <p role="alert" className="error-text">{feedback}</p> : null}
    </article>
  );
}

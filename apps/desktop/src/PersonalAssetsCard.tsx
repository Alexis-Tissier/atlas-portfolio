import { useState, type FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { parseEuroCents, vehicleTotal, type Vehicle, type VehicleInput } from "./core/personalAssets";

type Props = {
  vehicles: Vehicle[] | null;
  error: string | null;
  onReload: () => Promise<void>;
  onChange: (vehicles: Vehicle[]) => void;
  money: (value: number) => string;
  isPrivacyMode: boolean;
};

export default function PersonalAssetsCard({ vehicles, error, onReload, onChange, money, isPrivacyMode }: Props) {
  const [form, setForm] = useState<{ id: number | null; name: string; purchase: string; estimate: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [removeId, setRemoveId] = useState<number | null>(null);

  function edit(vehicle?: Vehicle) {
    setFeedback(null);
    setRemoveId(null);
    setForm(vehicle ? {
      id: vehicle.id, name: vehicle.name,
      purchase: vehicle.purchase_cents === null ? "" : (vehicle.purchase_cents / 100).toFixed(2),
      estimate: (vehicle.estimated_cents / 100).toFixed(2),
    } : { id: null, name: "", purchase: "", estimate: "" });
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !form) return;
    const purchase = parseEuroCents(form.purchase);
    const estimate = parseEuroCents(form.estimate);
    if (!form.name.trim() || estimate === null || (form.purchase.trim() !== "" && purchase === null)) {
      setFeedback("Indiquez un nom et des montants valides en euros (deux décimales au maximum).");
      return;
    }
    const input: VehicleInput = { name: form.name.trim(), purchase_cents: purchase, estimated_cents: estimate };
    setBusy(true);
    setFeedback(null);
    try {
      onChange(await invoke<Vehicle[]>("save_personal_vehicle", { id: form.id, input }));
      setForm(null);
    } catch (reason) {
      setFeedback(String(reason));
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: number) {
    if (busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      onChange(await invoke<Vehicle[]>("delete_personal_vehicle", { id }));
      setRemoveId(null);
    } catch (reason) {
      setFeedback(String(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="card personal-assets-card">
      <div className="card-header">
        <h2>Biens personnels</h2>
        {vehicles !== null ? <strong>{money(vehicleTotal(vehicles))}</strong> : null}
      </div>
      <h3>Véhicules</h3>
      <p className="muted">La valeur estimée entre dans le patrimoine total, sans modifier l’épargne, le rendement ni le budget.</p>
      {error ? <p role="alert" className="error-text">{error} <button type="button" className="select-button" onClick={() => void onReload()}>Réessayer</button></p> : null}
      {vehicles === null && !error ? <p className="muted">Chargement…</p> : null}
      {vehicles?.length === 0 ? <p className="muted">Aucun véhicule enregistré.</p> : null}
      {vehicles?.length ? <ul className="personal-vehicles">
        {vehicles.map((vehicle) => (
          <li key={vehicle.id}>
            <div>
              <strong>{vehicle.name}</strong>
              <p>{money(vehicle.estimated_cents / 100)} estimés
                {vehicle.purchase_cents !== null ? <> · {money(vehicle.purchase_cents / 100)} à l’achat</> : null}
              </p>
              <small className="muted">Valeur saisie le {vehicle.valued_on.split("-").reverse().join("/")}</small>
            </div>
            {removeId === vehicle.id ? <div className="personal-vehicle-actions">
              <button type="button" className="select-button" disabled={busy || isPrivacyMode} onClick={() => void remove(vehicle.id)}>Confirmer le retrait</button>
              <button type="button" className="select-button" disabled={busy} onClick={() => setRemoveId(null)}>Annuler</button>
            </div> : <div className="personal-vehicle-actions">
              <button type="button" className="select-button" disabled={busy || isPrivacyMode} onClick={() => edit(vehicle)}>Modifier</button>
              <button type="button" className="select-button" disabled={busy || isPrivacyMode} onClick={() => { setForm(null); setFeedback(null); setRemoveId(vehicle.id); }}>Retirer</button>
            </div>}
          </li>
        ))}
      </ul> : null}
      {isPrivacyMode && form ? <p className="muted">Affichez les montants pour poursuivre la saisie.</p> : null}
      {form && !isPrivacyMode ? (
        <form className="account-manager-form" onSubmit={(event) => void save(event)}>
          <div className="account-manager-form-grid">
            <label>Nom du véhicule<input required maxLength={100} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            <label>Valeur estimée (€)<input required inputMode="decimal" value={form.estimate} onChange={(e) => setForm({ ...form, estimate: e.target.value })} /></label>
            <label>Prix d’achat (€), facultatif<input inputMode="decimal" value={form.purchase} onChange={(e) => setForm({ ...form, purchase: e.target.value })} /></label>
          </div>
          <div className="personal-vehicle-actions">
            <button type="submit" className="select-button" disabled={busy}>{busy ? "Enregistrement…" : "Enregistrer"}</button>
            <button type="button" className="select-button" disabled={busy} onClick={() => { setForm(null); setFeedback(null); }}>Annuler</button>
          </div>
        </form>
      ) : !form && vehicles !== null ? <button type="button" className="select-button" disabled={busy || isPrivacyMode} onClick={() => edit()}>Ajouter un véhicule</button> : null}
      {feedback ? <p role="alert" className="error-text">{feedback}</p> : null}
    </article>
  );
}

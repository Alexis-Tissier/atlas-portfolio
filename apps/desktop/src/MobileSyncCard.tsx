import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";

interface SyncStatus {
  supported: boolean;
  enabled: boolean;
  pairingSupported: boolean;
  paired: boolean;
  folder: string;
  lastPublished: string | null;
  error: string | null;
}

export default function MobileSyncCard() {
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [folder, setFolder] = useState("");
  const [phrase, setPhrase] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const refresh = () => invoke<SyncStatus>("atlas_mobile_sync_status")
      .then((s) => { if (alive) setStatus(s); }).catch(() => undefined);
    void refresh();
    const timer = window.setInterval(refresh, 3000);
    return () => { alive = false; window.clearInterval(timer); };
  }, []);

  if (!status?.supported) return null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!status || busy) return;
    setBusy(true);
    setError(null);
    const chosen = phrase;
    setPhrase("");
    try {
      const updated = await invoke<SyncStatus>("atlas_mobile_sync_configure", {
        folder: folder || status.folder, phrase: chosen,
      });
      setStatus(updated);
      setError(updated.error);
      if (!updated.error) setEditing(false);
    } catch { setError("Impossible d’enregistrer la configuration."); }
    finally { setBusy(false); }
  }

  async function run(disable: boolean) {
    setBusy(true);
    setError(null);
    try {
      const updated = await invoke<SyncStatus>("atlas_mobile_sync_run", { disable });
      setStatus(updated);
      setError(updated.error);
      if (!updated.error) setEditing(false);
    } catch { setError("Impossible de mettre à jour la synchronisation."); }
    finally { setBusy(false); }
  }

  async function setPairing(enabled: boolean) {
    setBusy(true);
    setError(null);
    try {
      const updated=await invoke<SyncStatus>("atlas_mobile_pairing",{enabled});
      setStatus(updated);
      setError(updated.error);
    } catch { setError("Impossible de modifier l’autorisation d’écriture."); }
    finally { setBusy(false); }
  }

  return (
    <article className="card settings-v2-card" style={{ marginTop: 16 }}>
      <div className="card-header">
        <div>
          <h2>Synchronisation iPhone</h2>
          <p className="muted">Copie chiffrée enregistrée après les modifications et toutes les 10 minutes tant qu’Atlas est ouvert sur ce PC.</p>
        </div>
        <span className={status.enabled ? "status-pill connected" : "status-pill"}>{status.enabled ? "Active" : "Inactive"}</span>
      </div>
      {(error || status.error) && <p role="status" className="settings-v2-warning">{error || status.error}</p>}
      {(!status.enabled || editing) ? (
        <form className="settings-v2-two-cols" onSubmit={submit} autoComplete="off">
          <label>
            <span>Dossier iCloud Drive existant</span>
            <input value={folder || status.folder} onChange={(event) => setFolder(event.target.value)} required disabled={busy}/>
            <small>Nom de la copie : Atlas-Perso.atlasenc</small>
          </label>
          <label>
            <span>Phrase secrète de ton export iPhone</span>
            <input type="password" autoComplete="off" minLength={16} maxLength={1024} value={phrase} onChange={(event) => setPhrase(event.target.value)} required disabled={busy}/>
            <small>À saisir une fois. Protégée par ta session Windows, jamais envoyée à iCloud.</small>
          </label>
          <div className="settings-v2-actions">
            {editing && <button className="secondary-action" type="button" disabled={busy} onClick={() => {setEditing(false); setPhrase("");}}>Annuler</button>}
            <button className="primary-action" type="submit" disabled={busy}>Activer et publier</button>
          </div>
        </form>
      ) : (
        <>
          <p className="muted" style={{ overflowWrap: "anywhere" }}>{status.folder}\Atlas-Perso.atlasenc</p>
          <p className="muted">Dernier export local : {status.lastPublished ? new Date(status.lastPublished).toLocaleString("fr-FR") : "en attente"}</p>
          {status.pairingSupported && (
            <div className="settings-v2-note">
              <strong>Écriture depuis l’iPhone · essai</strong>
              <small>Autorise seulement les nouvelles saisies authentifiées de ton iPhone. La base du PC reste la référence.</small>
              <button className="secondary-action" type="button" disabled={busy} onClick={() => void setPairing(!status.paired)}>
                {status.paired ? "Mettre l’écriture en pause" : "Autoriser l’écriture depuis l’iPhone"}
              </button>
            </div>
          )}
          <div className="settings-v2-actions">
            <button className="secondary-action" type="button" disabled={busy} onClick={() => void run(true)}>Désactiver</button>
            <button className="secondary-action" type="button" disabled={busy} onClick={() => {setFolder(status.folder); setEditing(true);}}>Modifier</button>
            <button className="primary-action" type="button" disabled={busy} onClick={() => void run(false)}>Publier maintenant</button>
          </div>
        </>
      )}
    </article>
  );
}

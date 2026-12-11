use serde::Serialize;

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatus {
    supported: bool,
    enabled: bool,
    folder: String,
    last_published: Option<String>,
    error: Option<String>,
}

#[cfg(windows)]
mod platform {
    use super::*;
    use rusqlite::{Connection, OpenFlags};
    use serde_json::{json, Value};
    use std::{io::Write, os::windows::process::CommandExt, path::{Path, PathBuf},
        process::{Command, Stdio}, sync::Mutex, thread, time::{Duration, Instant}};
    use tauri::{path::BaseDirectory, Manager};

    const PERIOD: Duration = Duration::from_secs(600);
    const RETRY: Duration = Duration::from_secs(15);
    const QUIET: Duration = Duration::from_secs(1);
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    static ACTION: Mutex<()> = Mutex::new(());
    static STATE: Mutex<Option<SyncStatus>> = Mutex::new(None);

    fn config() -> Result<PathBuf, String> {
        Ok(crate::application_data_directory()?.join("mobile-sync.json"))
    }

    pub fn status() -> Result<SyncStatus, String> {
        let config = config()?;
        let initial = || {
            // Only folder is read out to the UI; the DPAPI blob stays local.
            let folder = std::fs::read_to_string(&config).ok()
                .and_then(|s| serde_json::from_str::<Value>(&s).ok())
                .and_then(|v| v["folder"].as_str().map(str::to_string))
                .unwrap_or_else(|| std::env::var_os("USERPROFILE").map(PathBuf::from)
                    .map(|p| p.join("iCloudDrive").join("Perso").to_string_lossy().into_owned())
                    .unwrap_or_default());
            SyncStatus { supported: true, enabled: config.is_file(), folder,
                last_published: None, error: None }
        };
        Ok(STATE.lock().map_err(|_| "Synchronisation indisponible.")?
            .get_or_insert_with(initial).clone())
    }

    pub fn call(app: &tauri::AppHandle, action: &str, body: Option<Value>) -> Result<SyncStatus, String> {
        let _guard = ACTION.lock().map_err(|_| "Synchronisation indisponible.")?;
        let config = config()?;
        if action == "publish" && !config.is_file() { return status(); }

        let exe = app.path().resolve("resources/atlas-sync.exe", BaseDirectory::Resource)
            .map_err(|_| "L’outil d’export n’a pas été trouvé.")?;
        let db = crate::database_path()?;
        let result = launch(&exe, &db, &config, action, body);
        let mut next = status()?;
        match result {
            Ok(reply) => {
                if let Some(message) = reply["error"].as_str() {
                    next.error = Some(message.into());
                } else {
                    next.error = None;
                    next.enabled = reply["enabled"].as_bool().unwrap_or(false);
                    if let Some(folder) = reply["folder"].as_str() { next.folder = folder.into(); }
                    if let Some(date) = reply["lastPublished"].as_str() {
                        next.last_published = Some(date.into());
                    }
                    if !next.enabled { next.last_published = None; }
                }
            }
            Err(error) => next.error = Some(error),
        }
        *STATE.lock().map_err(|_| "Synchronisation indisponible.")? = Some(next.clone());
        Ok(next)
    }

    fn launch(exe: &Path, db: &Path, config: &Path, action: &str, body: Option<Value>) -> Result<Value, String> {
        let fallback = "L’outil d’export ne répond pas. Dernière copie conservée.";
        let mut child = Command::new(exe).arg(action).arg("--db").arg(db).arg("--config").arg(config)
            .creation_flags(CREATE_NO_WINDOW)
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
            .spawn().map_err(|_| fallback.to_string())?;
        if let Some(mut stdin) = child.stdin.take() {
            if let Some(body) = body {
                if serde_json::to_writer(&mut stdin, &body).is_err() || stdin.write_all(b"\n").is_err() {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(fallback.into());
                }
            }
        }
        let deadline = Instant::now() + Duration::from_secs(60);
        let success = loop {
            match child.try_wait() {
                Ok(Some(exit)) => break exit.success(),
                Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(100)),
                _ => { let _ = child.kill(); let _ = child.wait(); return Err(fallback.into()); }
            }
        };
        if !success { return Err(fallback.into()); }
        let output = child.wait_with_output().map_err(|_| fallback.to_string())?;
        serde_json::from_slice(&output.stdout).map_err(|_| fallback.into())
    }

    pub fn configure(app: &tauri::AppHandle, folder: String, phrase: String) -> Result<SyncStatus, String> {
        call(app, "configure", Some(json!({ "folder": folder.trim(), "phrase": phrase })))
    }

    pub fn start(app: tauri::AppHandle) {
        thread::spawn(move || {
            let mut observer: Option<Connection> = None;
            let mut last_version = None;
            let mut due_change = None;
            let mut due_periodic = Instant::now();
            let mut retry_at = Instant::now();
            let mut was_enabled = false;
            loop {
                thread::sleep(Duration::from_secs(1));
                let Ok(current) = status() else { continue; };
                if !current.enabled {
                    observer = None;
                    last_version = None;
                    was_enabled = false;
                    continue;
                }
                let now = Instant::now();
                if !was_enabled {
                    was_enabled = true;
                    // Configuration already exports; a freshly launched Atlas with a saved
                    // configuration has no in-memory timestamp and publishes immediately.
                    due_periodic = if current.last_published.is_some() { now + PERIOD } else { now };
                    due_change = None;
                    retry_at = now;
                }
                if observer.is_none() {
                    observer = crate::database_path().ok().and_then(|p|
                        Connection::open_with_flags(p, OpenFlags::SQLITE_OPEN_READ_ONLY).ok());
                }
                if let Some(connection) = observer.as_ref() {
                    let version = connection.query_row("PRAGMA data_version", [], |row| row.get::<_, i64>(0));
                    if let Ok(v) = version {
                        if due_change.is_none() && last_version.is_some_and(|last| last != v) { due_change = Some(now + QUIET); }
                        last_version = Some(v);
                    }
                }
                if now >= retry_at && (now >= due_periodic || due_change.is_some_and(|when| now >= when)) {
                    match call(&app, "publish", None) {
                        Ok(new) if new.error.is_none() => {
                            due_periodic = now + PERIOD;
                            due_change = None;
                        }
                        _ => retry_at = now + RETRY,
                    }
                }
            }
        });
    }
}

pub fn start(app: tauri::AppHandle) {
    #[cfg(windows)]
    platform::start(app);
    #[cfg(not(windows))]
    let _ = app;
}

#[tauri::command]
pub fn atlas_mobile_sync_status() -> Result<SyncStatus, String> {
    #[cfg(windows)]
    return platform::status();
    #[cfg(not(windows))]
    Ok(SyncStatus::default())
}

#[tauri::command]
pub async fn atlas_mobile_sync_configure(app: tauri::AppHandle, folder: String, phrase: String)
    -> Result<SyncStatus, String> {
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(move || platform::configure(&app, folder, phrase))
        .await.map_err(|_| "Synchronisation indisponible.".to_string())?;
    #[cfg(not(windows))]
    { let _ = (app, folder, phrase); Err("Synchronisation iCloud disponible sous Windows.".into()) }
}

#[tauri::command]
pub async fn atlas_mobile_sync_run(app: tauri::AppHandle, disable: bool) -> Result<SyncStatus, String> {
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(move || platform::call(&app,
        if disable { "disable" } else { "publish" }, None))
        .await.map_err(|_| "Synchronisation indisponible.".to_string())?;
    #[cfg(not(windows))]
    { let _ = (app, disable); Err("Synchronisation iCloud disponible sous Windows.".into()) }
}

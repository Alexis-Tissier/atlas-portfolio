use serde::Serialize;

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatus {
    supported: bool,
    enabled: bool,
    pairing_supported: bool,
    paired: bool,
    folder: String,
    last_published: Option<String>,
    error: Option<String>,
}

#[cfg(windows)]
mod platform {
    use super::*;
    use rusqlite::{Connection, OpenFlags, OptionalExtension};
    use crate::{mobile_inbox::{ingest, register_dataset, Envelope, Ingest, Receipt}, mobile_inbox_bridge,
        mobile_desktop_guards::{ReadSchedule, MOBILE_SYNC_PERIOD_SECS}};
    use serde_json::{json, Value};
    use std::{io::{Read, Write}, os::windows::process::CommandExt, path::{Path, PathBuf},
        process::{Command, Stdio}, sync::Mutex, thread, time::{Duration, Instant}};
    use tauri::{path::BaseDirectory, Emitter, Manager};

    const PERIOD: Duration = Duration::from_secs(MOBILE_SYNC_PERIOD_SECS);
    const RETRY: Duration = Duration::from_secs(15);
    const QUIET: Duration = Duration::from_secs(1);
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    static ACTION: Mutex<()> = Mutex::new(());
    static STATE: Mutex<Option<SyncStatus>> = Mutex::new(None);
    static INBOX_CURSOR: Mutex<Option<String>> = Mutex::new(None);
    const MAX_HELPER_RESPONSE: u64 = 3_200_000;
    fn pairing_supported() -> bool { matches!(option_env!("ATLAS_DRAFT_SYNC_UPLOADS"), Some("1")) }
    fn marker() -> Result<PathBuf, String> {
        Ok(crate::application_data_directory()?.join("mobile-sync-writing-enabled"))
    }
    fn main_exe(app:&tauri::AppHandle) -> Result<PathBuf,String> {
        app.path().resolve("resources/atlas-sync.exe",BaseDirectory::Resource)
            .map_err(|_| "L’outil d’export n’a pas été trouvé.".into())
    }
    fn forget_pairing() -> Result<(), String> {
        let path=marker()?;
        match std::fs::remove_file(path) {
            Ok(())=>{},
            Err(e) if e.kind()==std::io::ErrorKind::NotFound=>{},
            Err(_)=>return Err("Impossible de désactiver les écritures.".into()),
        }
        *INBOX_CURSOR.lock().map_err(|_|"Synchronisation indisponible.")?=None;
        Ok(())
    }
    pub fn pairing(app:&tauri::AppHandle, enabled:bool) -> Result<SyncStatus,String> {
        if !pairing_supported(){return Err("La saisie iPhone n’est pas incluse dans cette version.".into());}
        let mut current=status()?;
        if enabled && !current.enabled {return Err("Active d’abord la copie chiffrée.".into());}
        {
            let _guard=ACTION.lock().map_err(|_|"Synchronisation indisponible.")?;
            if !enabled {
                forget_pairing()?;
            } else {
                let db=crate::open_database()?;
                let known=db.query_row(
                    "SELECT dataset_id FROM mobile_sync_identity WHERE singleton=1",[],|row|row.get::<_,String>(0))
                    .optional().ok().flatten();
                let dataset=if let Some(d)=known {d} else {
                    db.query_row("SELECT lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' ||
                      substr(hex(randomblob(2)),2) || '-8' || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))",[],|r|r.get(0))
                        .map_err(|_|"Impossible de créer l’identifiant de synchronisation.")?
                };
                register_dataset(&db,&dataset)?;
                std::fs::write(marker()?,b"1").map_err(|_|"Impossible d’activer l’écriture.")?;
            }
            current.paired=enabled;
            current.error=None;
            *STATE.lock().map_err(|_|"Synchronisation indisponible.")?=Some(current);
        }
        call(app,"publish",None)
    }

    fn pull(app:&tauri::AppHandle) -> Result<(),String> {
        let _guard=ACTION.lock().map_err(|_|"Synchronisation indisponible.")?;
        let current=status()?;
        if !current.enabled || !current.paired {return Ok(());}
        let db_path=crate::database_path()?;
        let config=config()?;
        let exe=main_exe(app)?;
        let mut db=crate::open_database()?;
        let mut cursor=INBOX_CURSOR.lock().map_err(|_|"Synchronisation indisponible.")?;
        // Bound each pass even if iCloud contains many files. Next pass resumes at cursor.
        for _ in 0..4 {
            let response=launch(&exe,&db_path,&config,"pull",Some(json!({"cursor":cursor.as_deref()})))?;
            if response["paired"].as_bool()!=Some(true) {break;}
            let packets=response["packets"].as_array().filter(|x|x.len()<=8).ok_or("Lot iPhone invalide.")?;
            let mut applied = false;
            for packet in packets {
                let Ok(envelope)=serde_json::from_value::<Envelope>(packet.clone()) else {continue;};
                // Domain conflicts and rejections are persisted atomically as receipts.
                if matches!(ingest(&mut db,&envelope,mobile_inbox_bridge::apply),
                    Ok(Ingest::Complete { receipt: Receipt::Applied { .. }, duplicate: false, .. })) {
                    applied = true;
                }
            }
            if applied { let _ = app.emit("atlas-mobile-synced", ()); }
            *cursor=response["cursor"].as_str().map(str::to_string);
            if cursor.is_none(){break;}
        }
        Ok(())
    }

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
            let supported=pairing_supported();
            SyncStatus { supported: true, enabled: config.is_file(), folder, pairing_supported: supported,
                paired: supported && marker().is_ok_and(|p|p.is_file()), last_published: None, error: None }
        };
        Ok(STATE.lock().map_err(|_| "Synchronisation indisponible.")?
            .get_or_insert_with(initial).clone())
    }

    pub fn call(app: &tauri::AppHandle, action: &str, body: Option<Value>) -> Result<SyncStatus, String> {
        let _guard = ACTION.lock().map_err(|_| "Synchronisation indisponible.")?;
        let config = config()?;
        if action == "publish" && !config.is_file() { return status(); }

        let exe = main_exe(app)?;
        let db = crate::database_path()?;
        let mut next = status()?;
        let kind=if action=="publish" && next.paired { "publish_v2" } else { action };
        let body=if kind=="publish_v2" {
            crate::open_database().ok().and_then(|db| {
                let snapshot=db.unchecked_transaction().ok()?;
                let link=mobile_inbox_bridge::mobile_budget_link::snapshot(&snapshot).ok();
                let market=mobile_inbox_bridge::mobile_market::projection(&snapshot).ok();
                Some(json!({"budgetLink":link,"marketTasks":market}))
            })
        }else{body};
        let result = launch(&exe, &db, &config, kind, body);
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
                    if !next.enabled || action=="configure" {
                        // A new folder/key must be authorised for writes again.
                        forget_pairing()?;
                        next.paired=false;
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
        let stdout=child.stdout.take().ok_or_else(||fallback.to_string())?;
        let reader=thread::spawn(move || {
            let mut raw=Vec::new();
            stdout.take(MAX_HELPER_RESPONSE+1).read_to_end(&mut raw)?;
            Ok::<_,std::io::Error>(raw)
        });
        let deadline = Instant::now() + Duration::from_secs(60);
        let success = loop {
            match child.try_wait() {
                Ok(Some(exit)) => break exit.success(),
                Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(100)),
                _ => { let _ = child.kill(); let _ = child.wait(); return Err(fallback.into()); }
            }
        };
        if !success { return Err(fallback.into()); }
        let output=reader.join().map_err(|_|fallback.to_string())?.map_err(|_|fallback.to_string())?;
        if output.len() as u64>MAX_HELPER_RESPONSE{return Err(fallback.into());}
        serde_json::from_slice(&output).map_err(|_| fallback.into())
    }

    pub fn configure(app: &tauri::AppHandle, folder: String, phrase: String) -> Result<SyncStatus, String> {
        call(app, "configure", Some(json!({ "folder": folder.trim(), "phrase": phrase })))
    }

    pub fn start(app: tauri::AppHandle) {
        // Market maintenance is explicitly requested and may take a long time.
        // Do not block routine iCloud ingestion or publishing on a provider.
        thread::spawn(move || loop {
            thread::sleep(Duration::from_secs(8));
            if !status().is_ok_and(|s|s.enabled&&s.paired) {continue;}
            let Ok(path)=crate::database_path() else {continue;};
            let Ok(view)=Connection::open_with_flags(&path,OpenFlags::SQLITE_OPEN_READ_ONLY) else {continue;};
            let due=view.query_row("SELECT EXISTS(SELECT 1 FROM mobile_market_task
                WHERE state='waiting' OR (state='running' AND changed_at<CAST(strftime('%s','now') AS INTEGER)-1800))",
                [],|r|r.get::<_,bool>(0)).unwrap_or(false);
            if !due {continue;}
            drop(view);
            let Ok(mut db)=crate::open_database() else {continue;};
            if !status().is_ok_and(|s|s.enabled&&s.paired) {continue;}
            let _=mobile_inbox_bridge::mobile_market::run_next(&mut db,|kind|match kind {
                "quotes"=>crate::update_open_position_prices().map(|s|(s.updated_count,s.error_count)),
                "history"=>crate::backfill_history().map(|s|(s.imported,s.errors.len())),
                _=>Err("unsupported_market_task".into()),
            });
        });
        thread::spawn(move || {
            let mut observer: Option<Connection> = None;
            let mut last_version = None;
            let mut due_change = None;
            let mut due_periodic = Instant::now();
            let mut retry_at = Instant::now();
            let mut was_enabled = false;
            let tick_origin=Instant::now();
            let mut reads=None::<ReadSchedule>;
            let mut first_tick = true;
            loop {
                if !first_tick { thread::sleep(QUIET); }
                first_tick = false;
                let Ok(current) = status() else { continue; };
                if !current.enabled {
                    reads=None;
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
                let seconds=tick_origin.elapsed().as_secs();
                if current.paired {
                    let schedule=reads.get_or_insert_with(||ReadSchedule::starting(seconds));
                    if schedule.take_due(seconds) {
                        let _=pull(&app);
                    }
                } else { reads=None; }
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

    #[cfg(test)]
    #[test]
    fn paired_cross_runtime_fixture() {
        let (Some(root),Some(exe))=(std::env::var_os("ATLAS_SYNC_TEST_ROOT"),std::env::var_os("ATLAS_SYNC_EXE")) else {return;};
        let root=PathBuf::from(root);
        let exe=PathBuf::from(exe);
        let folder=root.join("iCloudDrive").join("Perso");
        let prefs=root.join("mobile-sync.json");
        let path=root.join("atlas.sqlite");
        let mut db=Connection::open(&path).unwrap();
        register_dataset(&db,"11111111-1111-4111-8111-111111111111").unwrap();
        let reply=launch(&exe,&path,&prefs,"configure",Some(json!({
            "folder":folder,"phrase":"atlas synthetic round-trip passphrase"
        }))).unwrap();
        assert_eq!(reply["enabled"],true, "{reply:?}");
        let inputs=launch(&exe,&path,&prefs,"pull",Some(json!({"cursor":null}))).unwrap();
        assert_eq!(inputs["paired"],true,"{inputs:?}");
        let packet:Envelope=serde_json::from_value(inputs["packets"][0].clone()).unwrap();
        assert!(matches!(ingest(&mut db,&packet,mobile_inbox_bridge::apply).unwrap(),
            crate::mobile_inbox::Ingest::Complete{receipt:crate::mobile_inbox::Receipt::Applied{..},duplicate:false,..}));
        // Recreate the connection to exercise repeated file delivery after restart.
        drop(db);
        let mut db=Connection::open(&path).unwrap();
        assert!(matches!(ingest(&mut db,&packet,mobile_inbox_bridge::apply).unwrap(),
            crate::mobile_inbox::Ingest::Complete{duplicate:true,..}));
        drop(db);
        let after=launch(&exe,&path,&prefs,"pull",Some(json!({"cursor":null}))).unwrap();
        assert_eq!(after["packets"],json!([]),"{after:?}");
        let exported=launch(&exe,&path,&prefs,"publish_v2",None).unwrap();
        assert_eq!(exported["enabled"],true,"{exported:?}");
        std::fs::copy(folder.join("Atlas-Perso.atlasenc"),root.join("atlas-before-edits.atlasenc")).unwrap();
        let incoming=folder.join("Atlas-Entrantes");
        for entry in std::fs::read_dir(root.join("later")).unwrap() {
            let entry=entry.unwrap();
            std::fs::copy(entry.path(),incoming.join(entry.file_name())).unwrap();
        }
        let inputs=launch(&exe,&path,&prefs,"pull",Some(json!({"cursor":null}))).unwrap();
        let rows=inputs["packets"].as_array().unwrap();
        assert_eq!(rows.len(),7);
        let mut db=Connection::open(&path).unwrap();
        for (i,p) in rows.iter().enumerate() {
            let packet:Envelope=serde_json::from_value(p.clone()).unwrap();
            let outcome=ingest(&mut db,&packet,mobile_inbox_bridge::apply).unwrap();
            use crate::mobile_inbox::{Ingest,Receipt};
            match (i,outcome) {
                (0|2|3|5,Ingest::Complete{receipt:Receipt::Applied{..},duplicate:false,..})=>{},
                (4,Ingest::Complete{receipt:Receipt::Rejected{code},duplicate:false,..}) if code=="transaction_import_already_present"=>{},
                (6,Ingest::Complete{receipt:Receipt::Rejected{code},duplicate:false,..}) if code=="budget_import_already_present"=>{},
                (1,Ingest::Complete{receipt:Receipt::Conflict{fields},duplicate:false,..})=>{
                    assert_eq!(fields.iter().map(|f| f.field.as_str()).collect::<Vec<_>>(),["note"]);
                },
                (_,other)=>panic!("unexpected budget receipt: {other:?}")
            }
        }
        drop(db);
        let revised=launch(&exe,&path,&prefs,"publish_v2",None).unwrap();
        assert_eq!(revised["enabled"],true,"{revised:?}");
        std::fs::copy(folder.join("Atlas-Perso.atlasenc"),root.join("atlas-after-edits.atlasenc")).unwrap();
        for entry in std::fs::read_dir(root.join("large")).unwrap() {
            let entry=entry.unwrap();
            std::fs::copy(entry.path(),incoming.join(entry.file_name())).unwrap();
        }
        let settled=launch(&exe,&path,&prefs,"pull",Some(json!({"cursor":null}))).unwrap();
        assert_eq!(settled["packets"],json!([]));
        assert!(settled["cursor"].is_string());
        let next=settled["cursor"].clone();
        let large=launch(&exe,&path,&prefs,"pull",Some(json!({"cursor":next}))).unwrap();
        let mut packets=large["packets"].as_array().unwrap().iter().cloned()
            .map(|r|serde_json::from_value::<Envelope>(r).unwrap()).collect::<Vec<_>>();
        assert!(packets.len()>2);
        let mut db=Connection::open(&path).unwrap();
        let commit=packets.remove(0);
        assert!(matches!(&commit.mutation,crate::mobile_inbox::Mutation::CommitImport(_)));
        assert!(ingest(&mut db,&commit,mobile_inbox_bridge::apply).is_err());
        for packet in packets {
            assert!(matches!(ingest(&mut db,&packet,mobile_inbox_bridge::apply).unwrap(),
                crate::mobile_inbox::Ingest::Complete{receipt:crate::mobile_inbox::Receipt::Applied{..},..}));
        }
        let payload:String=db.query_row("SELECT payload FROM budget_state WHERE id=1",[],|row|row.get(0)).unwrap();
        assert!(!payload.contains("Import volumineux fictif"));
        drop(db);
        let retried=launch(&exe,&path,&prefs,"pull",Some(json!({"cursor":next}))).unwrap();
        assert_eq!(retried["packets"].as_array().unwrap().len(),1);
        let commit:Envelope=serde_json::from_value(retried["packets"][0].clone()).unwrap();
        let mut db=Connection::open(&path).unwrap();
        assert!(matches!(ingest(&mut db,&commit,mobile_inbox_bridge::apply).unwrap(),
            crate::mobile_inbox::Ingest::Complete{receipt:crate::mobile_inbox::Receipt::Applied{..},..}));
        drop(db);
        let final_state=launch(&exe,&path,&prefs,"publish_v2",None).unwrap();
        assert_eq!(final_state["enabled"],true,"{final_state:?}");
        std::fs::copy(folder.join("Atlas-Perso.atlasenc"),root.join("atlas-after-large-import.atlasenc")).unwrap();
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

#[tauri::command]
pub async fn atlas_mobile_pairing(app: tauri::AppHandle, enabled: bool) -> Result<SyncStatus,String> {
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(move ||platform::pairing(&app,enabled))
        .await.map_err(|_|"Synchronisation indisponible.".to_string())?;
    #[cfg(not(windows))]
    { let _=(app,enabled); Err("Synchronisation iCloud disponible sous Windows.".into()) }
}

mod mobile_sync;
#[path = "../../../../packages/mobile-inbox-draft/mobile_inbox.rs"]
mod mobile_inbox;
#[path = "../../../../packages/mobile-inbox-draft/mobile_inbox_bridge.rs"]
mod mobile_inbox_bridge;
use mobile_inbox::desktop_guards as mobile_desktop_guards;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const INITIAL_SCHEMA: &str =
    include_str!("../../../../packages/db/migrations/001_initial_schema.sql");

#[derive(Debug, Serialize, Clone)]
struct DbAccount {
    id: String,
    name: String,
    account_type: String,
    currency: String,
    cash_balance: f64,
    include_in_net_worth: bool,
}

#[derive(Debug, Serialize)]
struct PortfolioOverviewRow {
    source: String,
    label: String,
    value: f64,
}

#[derive(Debug, Serialize)]
struct DashboardSummary {
    total: f64,
    performance_amount: f64,
    performance_percent: f64,
    start_date: String,
}

#[derive(Debug, Serialize)]
struct DashboardPosition {
    asset: String,
    category: String,
    account: String,
    quantity: f64,
    value: f64,
    weight: f64,
    performance_percent: f64,
}

#[derive(Debug, Serialize)]
struct DashboardAllocation {
    bucket: String,
    target_percent: f64,
    value: f64,
    actual_percent: f64,
    difference_percent: f64,
}

#[derive(Debug, Serialize)]
struct DashboardSnapshot {
    reconstructed: bool,
    date: String,
    total_value: f64,
    invested_capital: Option<f64>,
    performance_amount: Option<f64>,
    performance_percent: Option<f64>,
}

#[derive(Debug, Serialize)]
struct DashboardAccount {
    id: String,
    name: String,
    account_type: String,
    currency: String,
    cash_balance: f64,
    positions_value: f64,
    total_value: f64,
    weight: f64,
    include_in_net_worth: bool,
}

#[derive(Debug, Serialize)]
struct DashboardData {
    summary: DashboardSummary,
    positions: Vec<DashboardPosition>,
    allocation: Vec<DashboardAllocation>,
    accounts: Vec<DashboardAccount>,
    snapshots: Vec<DashboardSnapshot>,
}

#[derive(Debug, Serialize)]
struct DbTransaction {
    id: String,
    date: String,
    transaction_type: String,
    account_id: Option<String>,
    from_account_id: Option<String>,
    to_account_id: Option<String>,
    security_id: Option<String>,
    account_name: Option<String>,
    from_account_name: Option<String>,
    to_account_name: Option<String>,
    security_name: Option<String>,
    security_ticker: Option<String>,
    amount: f64,
    quantity: Option<f64>,
    price: Option<f64>,
    fees: f64,
    note: Option<String>,
}

#[derive(Debug, Serialize)]
struct DbSecurity {
    id: String,
    name: String,
    ticker: String,
    isin: Option<String>,
    asset_class: String,
    currency: String,
    current_price: f64,
}

#[derive(Debug, Serialize)]
struct OnlineAssetSearchResult {
    symbol: String,
    name: String,
    asset_class: String,
    region: String,
    currency: String,
    source: String,
    match_score: f64,
}

#[derive(Debug, Serialize)]
struct OnlineAssetHistoryPoint {
    timestamp: i64,
    close: f64,
    open: Option<f64>,
    high: Option<f64>,
    low: Option<f64>,
}

#[derive(Debug, Serialize)]
struct OnlineAssetHistory {
    symbol: String,
    currency: String,
    source: String,
    used_symbol: String,
    current_price: f64,
    exchange_timezone: Option<String>,
    points: Vec<OnlineAssetHistoryPoint>,
    #[serde(skip)]
    splits: Vec<(i64,f64)>,
    #[serde(skip)]
    invalid_splits: bool,
}

#[derive(Debug, Serialize)]
struct OnlineAssetQuote {
    symbol: String,
    price: f64,
    source: String,
    used_symbol: String,
}

#[derive(Debug, Deserialize)]
struct NewOnlineSecurity {
    symbol: String,
    name: String,
    asset_class: String,
    currency: String,
    region: Option<String>,
}

#[derive(Debug, Serialize)]
struct PriceUpdateLine {
    security_id: String,
    name: String,
    ticker: String,
    used_symbol: String,
    old_price: f64,
    new_price: f64,
    source: String,
}
#[derive(Debug, Serialize)]
struct PriceUpdateError {
    security_id: String,
    name: String,
    ticker: String,
    used_symbol: String,
    message: String,
}
#[derive(Debug, Serialize)]
struct PriceUpdateSummary {
    updated_at: String,
    updated_count: usize,
    skipped_count: usize,
    error_count: usize,
    updated: Vec<PriceUpdateLine>,
    errors: Vec<PriceUpdateError>,
}

#[derive(Debug, Serialize)]
struct PositionPageRow {
    position_id: String,
    account_id: String,
    security_id: String,
    account_name: String,
    security_name: String,
    ticker: String,
    asset_class: String,
    quantity: f64,
    average_price: f64,
    current_price: f64,
    price_source: String,
    price_date: Option<String>,
    last_price_symbol: String,
    price_error: Option<String>,
    value: f64,
    cost: f64,
    performance_amount: f64,
    performance_percent: f64,
    price_warning: Option<String>,
}
#[derive(Debug)]

struct PriceQuote {
    price: f64,
    source: String,
    used_symbol: String,
}
struct OpenSecurityForPriceUpdate {
    id: String,
    name: String,
    ticker: String,
    asset_class: String,
    old_price: f64,
}
#[derive(Debug, Deserialize)]
struct NewCashTransaction {
    transaction_type: String,
    date: String,
    from_account_id: Option<String>,
    to_account_id: Option<String>,
    security_id: Option<String>,
    amount: f64,
    note: Option<String>,
}

#[derive(Debug, Deserialize)]
struct NewTradeTransaction {
    transaction_type: String,
    date: String,
    account_id: String,
    security_id: String,
    quantity: f64,
    price: f64,
    fees: f64,
    note: Option<String>,
}

#[derive(Debug, Deserialize)]
struct UpdateTransactionInput {
    id: String,
    transaction_type: String,
    date: String,
    account_id: Option<String>,
    from_account_id: Option<String>,
    to_account_id: Option<String>,
    security_id: Option<String>,
    amount: Option<f64>,
    quantity: Option<f64>,
    price: Option<f64>,
    fees: Option<f64>,
    note: Option<String>,
}

#[derive(Debug, Deserialize)]
struct BatchTransactionInput {
    transaction_type: String,
    date: String,
    account_id: Option<String>,
    from_account_id: Option<String>,
    to_account_id: Option<String>,
    security_id: Option<String>,
    amount: Option<f64>,
    quantity: Option<f64>,
    price: Option<f64>,
    fees: Option<f64>,
    note: Option<String>,
}

#[derive(Debug, Serialize)]
struct BatchImportResult {
    imported_count: usize,
    backup_path: String,
}

#[derive(Debug, Clone)]
struct StoredTransaction {
    id: String,
    date: String,
    transaction_type: String,
    from_account_id: Option<String>,
    to_account_id: Option<String>,
    account_id: Option<String>,
    security_id: Option<String>,
    quantity: Option<f64>,
    price: Option<f64>,
    fees: f64,
    amount: f64,
    note: Option<String>,
}

#[derive(Debug, Deserialize)]
struct NewSecurityInput {
    name: String,
    ticker: String,
    isin: Option<String>,
    asset_class: String,
    currency: String,
    current_price: f64,
}

#[derive(Debug, Deserialize)]
struct NewAccountInput {
    name: String,
    account_type: String,
    currency: String,
    initial_cash: f64,
    opening_date: String,
    include_in_net_worth: bool,
}

#[derive(Debug, Deserialize)]
struct UpdateAccountInput {
    id: String,
    name: String,
    account_type: String,
    currency: String,
    include_in_net_worth: bool,
}

#[derive(Debug)]
struct RawPosition {
    asset: String,
    category: String,
    account_id: String,
    account_name: String,
    quantity: f64,
    value: f64,
    cost: f64,
    include_in_net_worth: bool,
}

fn legacy_repo_root() -> Option<PathBuf> {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../..")
        .canonicalize()
        .ok()
}

fn application_data_directory() -> Result<PathBuf, String> {
    #[cfg(target_os = "windows")]
    {
        if let Some(base) = env::var_os("APPDATA") {
            return Ok(PathBuf::from(base).join("Atlas Portfolio"));
        }
    }

    #[cfg(target_os = "macos")]
    {
        if let Some(home) = env::var_os("HOME") {
            return Ok(PathBuf::from(home)
                .join("Library")
                .join("Application Support")
                .join("Atlas Portfolio"));
        }
    }

    if let Some(base) = env::var_os("XDG_DATA_HOME") {
        let base = PathBuf::from(base);

        if !base.as_os_str().is_empty() {
            return Ok(base.join("atlas-portfolio"));
        }
    }

    if let Some(home) = env::var_os("HOME") {
        return Ok(PathBuf::from(home)
            .join(".local")
            .join("share")
            .join("atlas-portfolio"));
    }

    Err(
        "Impossible de déterminer le dossier de données utilisateur pour Atlas Portfolio."
            .to_string(),
    )
}

fn legacy_database_path() -> Option<PathBuf> {
    legacy_repo_root()
        .map(|root| root.join(".local").join("atlas-dev.sqlite"))
        .filter(|path| path.exists())
}

fn validate_sqlite_database(path: &Path) -> Result<(), String> {
    let connection = Connection::open(path).map_err(|error| {
        format!(
            "Impossible d'ouvrir la base copiée {} : {error}",
            path.display()
        )
    })?;

    let integrity = connection
        .query_row("PRAGMA integrity_check;", [], |row| row.get::<_, String>(0))
        .map_err(|error| {
            format!(
                "Impossible de vérifier l'intégrité de {} : {error}",
                path.display()
            )
        })?;

    if integrity.trim().eq_ignore_ascii_case("ok") {
        Ok(())
    } else {
        Err(format!(
            "La vérification SQLite de {} a échoué : {integrity}",
            path.display()
        ))
    }
}

fn initialize_database(path: &Path) -> Result<(), String> {
    let connection = Connection::open(path).map_err(|error| {
        format!(
            "Impossible de créer la base SQLite {} : {error}",
            path.display()
        )
    })?;

    connection
        .execute_batch(INITIAL_SCHEMA)
        .map_err(|error| format!("Impossible d'initialiser la base Atlas : {error}"))?;

    connection
        .execute_batch("PRAGMA user_version = 1;")
        .map_err(|error| format!("Impossible de versionner la base Atlas : {error}"))?;

    Ok(())
}

fn migrate_legacy_database(legacy: &Path, target: &Path) -> Result<(), String> {
    if let Ok(connection) = Connection::open(legacy) {
        let _ = connection.execute_batch("PRAGMA wal_checkpoint(FULL);");
    }

    let temporary = target.with_extension("sqlite.migrating");

    if temporary.exists() {
        fs::remove_file(&temporary).map_err(|error| {
            format!(
                "Impossible de nettoyer la migration précédente {} : {error}",
                temporary.display()
            )
        })?;
    }

    fs::copy(legacy, &temporary).map_err(|error| {
        format!(
            "Impossible de copier l'ancienne base {} vers {} : {error}",
            legacy.display(),
            temporary.display()
        )
    })?;

    validate_sqlite_database(&temporary)?;

    fs::rename(&temporary, target).map_err(|error| {
        format!(
            "Impossible de finaliser la migration vers {} : {error}",
            target.display()
        )
    })?;

    Ok(())
}

fn database_path() -> Result<PathBuf, String> {
    let data_directory = application_data_directory()?;

    fs::create_dir_all(&data_directory).map_err(|error| {
        format!(
            "Impossible de créer le dossier de données {} : {error}",
            data_directory.display()
        )
    })?;

    let database = data_directory.join("atlas.sqlite");

    if database.exists() {
        return Ok(database);
    }

    if let Some(legacy) = legacy_database_path() {
        migrate_legacy_database(&legacy, &database)?;
    } else {
        initialize_database(&database)?;
    }

    Ok(database)
}

fn ensure_flexible_account_types(connection: &Connection) -> Result<(), String> {
    let table_sql = connection
        .query_row(
            "
            SELECT sql
            FROM sqlite_master
            WHERE type = 'table' AND name = 'accounts'
            ",
            [],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|error| format!("Erreur lecture schéma accounts : {error}"))?;

    let Some(table_sql) = table_sql else {
        return Ok(());
    };

    if !table_sql.to_lowercase().contains("check") {
        return Ok(());
    }

    connection
        .execute_batch(
            "
            PRAGMA foreign_keys = OFF;

            BEGIN IMMEDIATE;

            CREATE TABLE accounts_atlas_migrated (
              id TEXT PRIMARY KEY,
              name TEXT NOT NULL,
              type TEXT NOT NULL,
              currency TEXT NOT NULL DEFAULT 'EUR',
              cash_balance REAL NOT NULL DEFAULT 0,
              include_in_net_worth INTEGER NOT NULL DEFAULT 1,
              created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
              updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );

            INSERT INTO accounts_atlas_migrated (
              id,
              name,
              type,
              currency,
              cash_balance,
              include_in_net_worth,
              created_at,
              updated_at
            )
            SELECT
              id,
              name,
              type,
              currency,
              cash_balance,
              include_in_net_worth,
              created_at,
              updated_at
            FROM accounts;

            DROP TABLE accounts;

            ALTER TABLE accounts_atlas_migrated
            RENAME TO accounts;

            COMMIT;

            PRAGMA foreign_keys = ON;
            ",
        )
        .map_err(|error| {
            let _ = connection.execute_batch(
                "
                ROLLBACK;
                PRAGMA foreign_keys = ON;
                ",
            );

            format!("Erreur migration des types de comptes : {error}")
        })?;

    Ok(())
}

fn ensure_flexible_security_types(connection: &Connection) -> Result<(), String> {
    let table_sql = connection
        .query_row(
            "
            SELECT sql
            FROM sqlite_master
            WHERE type = 'table' AND name = 'securities'
            ",
            [],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|error| format!("Erreur lecture schéma securities : {error}"))?;

    let Some(table_sql) = table_sql else {
        return Ok(());
    };

    let normalized_sql = table_sql.to_lowercase();

    if !(normalized_sql.contains("asset_class") && normalized_sql.contains("check")) {
        connection
            .execute_batch("CREATE INDEX IF NOT EXISTS idx_securities_isin ON securities(isin);")
            .map_err(|error| format!("Erreur création index ISIN : {error}"))?;
        return Ok(());
    }

    let database = database_path()?;
    let backup_directory = database
        .parent()
        .ok_or_else(|| "Dossier local de la base introuvable.".to_string())?
        .join("backups");

    fs::create_dir_all(&backup_directory)
        .map_err(|error| format!("Impossible de créer le dossier de sauvegarde : {error}"))?;

    connection
        .execute_batch("PRAGMA wal_checkpoint(FULL);")
        .map_err(|error| format!("Impossible de préparer la sauvegarde de migration : {error}"))?;

    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| format!("Erreur horloge système : {error}"))?
        .as_millis();
    let backup_path = backup_directory.join(format!(
        "atlas-before-security-migration-{timestamp}.sqlite"
    ));

    fs::copy(&database, &backup_path)
        .map_err(|error| format!("Impossible de sauvegarder la base avant migration : {error}"))?;

    connection
        .execute_batch(
            "
            PRAGMA foreign_keys = OFF;

            BEGIN IMMEDIATE;

            DROP TABLE IF EXISTS securities_atlas_migrated;

            CREATE TABLE securities_atlas_migrated (
              id TEXT PRIMARY KEY,
              name TEXT NOT NULL,
              ticker TEXT NOT NULL,
              isin TEXT,
              asset_class TEXT NOT NULL,
              sector TEXT,
              country TEXT,
              currency TEXT NOT NULL DEFAULT 'EUR',
              created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
              updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );

            INSERT INTO securities_atlas_migrated (
              id,
              name,
              ticker,
              isin,
              asset_class,
              sector,
              country,
              currency,
              created_at,
              updated_at
            )
            SELECT
              id,
              name,
              ticker,
              isin,
              asset_class,
              sector,
              country,
              currency,
              created_at,
              updated_at
            FROM securities;

            DROP TABLE securities;

            ALTER TABLE securities_atlas_migrated
            RENAME TO securities;

            CREATE INDEX IF NOT EXISTS idx_securities_isin ON securities(isin);

            COMMIT;

            PRAGMA foreign_keys = ON;
            ",
        )
        .map_err(|error| {
            let _ = connection.execute_batch(
                "
                ROLLBACK;
                PRAGMA foreign_keys = ON;
                ",
            );

            format!("Erreur migration des classes d'actifs : {error}")
        })?;

    Ok(())
}

fn open_database() -> Result<Connection, String> {
    let path = database_path()?;
    let connection = Connection::open(&path)
        .map_err(|error| format!("Impossible d'ouvrir SQLite {} : {error}", path.display()))?;

    connection
        .execute_batch(INITIAL_SCHEMA)
        .map_err(|error| format!("Impossible de mettre à jour le schéma Atlas : {error}"))?;

    ensure_flexible_account_types(&connection)?;
    ensure_flexible_security_types(&connection)?;

    connection
        .execute_batch(
            "
            PRAGMA foreign_keys = ON;
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;
            PRAGMA busy_timeout = 5000;
            ",
        )
        .map_err(|error| format!("Impossible de configurer SQLite : {error}"))?;

    Ok(connection)
}

fn alpha_vantage_api_key() -> Result<String, String> {
    if let Ok(value) = env::var("ATLAS_ALPHA_VANTAGE_API_KEY") {
        let trimmed = value.trim().to_string();
        if !trimmed.is_empty() {
            return Ok(trimmed);
        }
    }

    let config_directory = application_data_directory()?;

    fs::create_dir_all(&config_directory).map_err(|error| {
        format!(
            "Impossible de créer le dossier de configuration {} : {error}",
            config_directory.display()
        )
    })?;

    let config_path = config_directory.join("atlas-config.json");

    if !config_path.exists() {
        if let Some(repo_root) = legacy_repo_root() {
            let legacy_config = repo_root.join(".local").join("atlas-config.json");

            if legacy_config.exists() {
                fs::copy(&legacy_config, &config_path).map_err(|error| {
                    format!(
                        "Impossible de migrer la configuration {} : {error}",
                        legacy_config.display()
                    )
                })?;
            }
        }
    }

    if config_path.exists() {
        let content = std::fs::read_to_string(&config_path)
            .map_err(|error| format!("Impossible de lire {} : {error}", config_path.display()))?;
        let json: Value = serde_json::from_str(&content)
            .map_err(|error| format!("Configuration Alpha Vantage invalide : {error}"))?;

        let key = json
            .get("alpha_vantage_api_key")
            .or_else(|| json.get("alphaVantageApiKey"))
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();

        if !key.is_empty() {
            return Ok(key);
        }
    }

    Err(format!(
        "Clé Alpha Vantage manquante. Mets-la dans {} avec {{ \"alpha_vantage_api_key\": \"ta_cle\" }} ou définis ATLAS_ALPHA_VANTAGE_API_KEY.",
        config_path.display()
    ))
}

fn alpha_vantage_request(parameters: &[(&str, String)]) -> Result<Value, String> {
    let api_key = alpha_vantage_api_key()?;
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(12))
        .build()
        .map_err(|error| format!("Impossible de créer le client HTTP : {error}"))?;

    let mut request = client
        .get("https://www.alphavantage.co/query")
        .query(&[("apikey", api_key.as_str())]);

    for (name, value) in parameters {
        request = request.query(&[(*name, value.as_str())]);
    }

    let response = request
        .send()
        .map_err(|error| format!("Erreur réseau Alpha Vantage : {error}"))?
        .error_for_status()
        .map_err(|error| format!("Erreur HTTP Alpha Vantage : {error}"))?;

    let json = response
        .json::<Value>()
        .map_err(|error| format!("Réponse Alpha Vantage illisible : {error}"))?;

    if let Some(note) = json.get("Note").and_then(Value::as_str) {
        return Err(format!("Limite Alpha Vantage atteinte : {note}"));
    }

    if let Some(info) = json.get("Information").and_then(Value::as_str) {
        return Err(format!("Alpha Vantage : {info}"));
    }

    if let Some(error_message) = json.get("Error Message").and_then(Value::as_str) {
        return Err(format!("Alpha Vantage : {error_message}"));
    }

    Ok(json)
}

fn sanitize_security_id(symbol: &str, now: u128) -> String {
    let cleaned = symbol
        .chars()
        .map(|character| {
            if character.is_ascii_alphanumeric() {
                character.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect::<String>()
        .trim_matches('-')
        .to_string();

    format!("sec-online-{cleaned}-{now}")
}

fn fetch_latest_price_from_alpha_vantage(symbol: &str) -> Result<f64, String> {
    let json = alpha_vantage_request(&[
        ("function", "GLOBAL_QUOTE".to_string()),
        ("symbol", symbol.trim().to_string()),
    ])?;

    let quote = json
        .get("Global Quote")
        .and_then(Value::as_object)
        .ok_or_else(|| "Alpha Vantage n'a pas renvoyé de cotation pour ce symbole.".to_string())?;

    let price_text = quote
        .get("05. price")
        .and_then(Value::as_str)
        .ok_or_else(|| "Prix absent de la réponse Alpha Vantage.".to_string())?;

    price_text
        .parse::<f64>()
        .map_err(|error| format!("Prix Alpha Vantage invalide ({price_text}) : {error}"))
}

fn yahoo_history_range(period: &str) -> (&'static str, &'static str) {
    match period.trim().to_uppercase().as_str() {
        "BACKFILL" => ("5y", "1d"),
        "1M" => ("1mo", "1d"),
        "6M" => ("6mo", "1d"),
        "1A" | "1Y" => ("1y", "1d"),
        "5A" | "5Y" => ("5y", "1wk"),
        "MAX" | "TOUS" => ("max", "1mo"),
        _ => ("6mo", "1d"),
    }
}

fn read_yahoo_history_points(timestamps: &[Value], quote: &Value) -> Vec<OnlineAssetHistoryPoint> {
    timestamps.iter().enumerate().filter_map(|(index, timestamp)| {
        let read = |key| quote.get(key)
            .and_then(Value::as_array)
            .and_then(|values| values.get(index))
            .and_then(Value::as_f64)
            .filter(|price| price.is_finite() && *price > 0.0);
        Some(OnlineAssetHistoryPoint {
            timestamp: timestamp.as_i64()?,
            open: read("open"),
            high: read("high"),
            low: read("low"),
            close: read("close")?,
        })
    }).collect()
}

fn fetch_history_from_yahoo_symbol(
    symbol: &str,
    period: &str,
) -> Result<OnlineAssetHistory, String> {
    let symbol = symbol.trim();

    if symbol.is_empty() {
        return Err("Symbole Yahoo vide.".to_string());
    }

    let (range, interval) = yahoo_history_range(period);

    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(12))
        .build()
        .map_err(|error| format!("Impossible de créer le client HTTP Yahoo : {error}"))?;

    let json = client
        .get(format!(
            "https://query1.finance.yahoo.com/v8/finance/chart/{symbol}"
        ))
        .header(
            "User-Agent",
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126 Safari/537.36",
        )
        .header("Accept", "application/json,text/plain,*/*")
        .query(&[("range", range), ("interval", interval), ("events", "splits")])
        .send()
        .map_err(|error| format!("Erreur réseau Yahoo Finance : {error}"))?
        .error_for_status()
        .map_err(|error| format!("Erreur HTTP Yahoo Finance : {error}"))?
        .json::<Value>()
        .map_err(|error| format!("Réponse Yahoo Finance illisible : {error}"))?;

    let chart = json
        .get("chart")
        .and_then(Value::as_object)
        .ok_or_else(|| "Yahoo Finance n'a pas renvoyé de bloc chart.".to_string())?;

    if let Some(error_value) = chart.get("error") {
        if !error_value.is_null() {
            return Err(format!("Yahoo Finance : {error_value}"));
        }
    }

    let result = chart
        .get("result")
        .and_then(Value::as_array)
        .and_then(|items| items.first())
        .ok_or_else(|| "Yahoo Finance n'a pas renvoyé de résultat exploitable.".to_string())?;

    let currency = result
        .get("meta")
        .and_then(|meta| meta.get("currency"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();

    let timestamps = result
        .get("timestamp")
        .and_then(Value::as_array)
        .ok_or_else(|| "Yahoo Finance n'a pas renvoyé de dates historiques.".to_string())?;

    let quote = result
        .get("indicators")
        .and_then(|indicators| indicators.get("quote"))
        .and_then(Value::as_array)
        .and_then(|quotes| quotes.first())
        .ok_or_else(|| "Yahoo Finance n'a pas renvoyé de cours historiques.".to_string())?;
    let points = read_yahoo_history_points(timestamps, quote);

    if points.is_empty() {
        return Err("Yahoo Finance n'a renvoyé aucun point historique exploitable.".to_string());
    }

    let fallback_price = points.last().map(|point| point.close).unwrap_or(0.0);
    let current_price = result
        .get("meta")
        .and_then(|meta| meta.get("regularMarketPrice"))
        .and_then(Value::as_f64)
        .filter(|value| *value > 0.0)
        .unwrap_or(fallback_price);

    Ok(OnlineAssetHistory {
        symbol: symbol.to_string(),
        currency,
        source: "yahoo".to_string(),
        used_symbol: symbol.to_string(),
        current_price,
        exchange_timezone: result.get("meta")
            .and_then(|meta| meta.get("exchangeTimezoneName"))
            .and_then(Value::as_str)
            .map(str::to_owned),
        points,
        splits: result.get("events").and_then(|v|v.get("splits")).and_then(Value::as_object).map(|events|events.values().filter_map(|v| {
            let time=v.get("date")?.as_i64()?;
            let numerator=v.get("numerator")?.as_f64()?;
            let denominator=v.get("denominator")?.as_f64()?;
            if numerator<=0.0 || denominator<=0.0 {return None;}
            Some((time,numerator/denominator))
        }).collect()).unwrap_or_default(),
        invalid_splits: result.get("events").and_then(|v|v.get("splits")).and_then(Value::as_object).map(|events|events.values().any(|v|v.get("date").and_then(Value::as_i64).is_none() || v.get("numerator").and_then(Value::as_f64).unwrap_or(0.0)<=0.0 || v.get("denominator").and_then(Value::as_f64).unwrap_or(0.0)<=0.0)).unwrap_or(false),
    })
}

fn fetch_latest_price_from_yahoo(symbol: &str) -> Result<(f64,String), String> {
    let symbol = symbol.trim();

    if symbol.is_empty() {
        return Err("Symbole Yahoo vide.".to_string());
    }

    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(12))
        .build()
        .map_err(|error| format!("Impossible de créer le client HTTP Yahoo : {error}"))?;

    let json = client
        .get(format!(
            "https://query1.finance.yahoo.com/v8/finance/chart/{symbol}"
        ))
        .header(
            "User-Agent",
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126 Safari/537.36",
        )
        .header("Accept", "application/json,text/plain,*/*")
        .query(&[("range", "1d"), ("interval", "1d")])
        .send()
        .map_err(|error| format!("Erreur réseau Yahoo Finance : {error}"))?
        .error_for_status()
        .map_err(|error| format!("Erreur HTTP Yahoo Finance : {error}"))?
        .json::<Value>()
        .map_err(|error| format!("Réponse Yahoo Finance illisible : {error}"))?;

    let chart = json
        .get("chart")
        .and_then(Value::as_object)
        .ok_or_else(|| "Yahoo Finance n'a pas renvoyé de bloc chart.".to_string())?;

    if let Some(error_value) = chart.get("error") {
        if !error_value.is_null() {
            return Err(format!("Yahoo Finance : {error_value}"));
        }
    }

    let result = chart
        .get("result")
        .and_then(Value::as_array)
        .and_then(|items| items.first())
        .ok_or_else(|| "Yahoo Finance n'a pas renvoyé de résultat exploitable.".to_string())?;

    let currency=result.get("meta").and_then(|v|v.get("currency")).and_then(Value::as_str).ok_or("Devise du cours inconnue")?.to_string();
    if let Some(price) = result
        .get("meta")
        .and_then(|meta| meta.get("regularMarketPrice"))
        .and_then(Value::as_f64)
        .filter(|value| *value > 0.0)
    {
        return Ok((price,currency));
    }

    let close_values = result
        .get("indicators")
        .and_then(|indicators| indicators.get("quote"))
        .and_then(Value::as_array)
        .and_then(|quotes| quotes.first())
        .and_then(|quote| quote.get("close"))
        .and_then(Value::as_array)
        .ok_or_else(|| "Yahoo Finance n'a pas renvoyé de dernier cours.".to_string())?;

    close_values
        .iter()
        .rev()
        .filter_map(Value::as_f64)
        .find(|value| *value > 0.0)
        .map(|price|(price,currency))
        .ok_or_else(|| "Yahoo Finance n'a pas renvoyé de cours positif.".to_string())
}

fn yahoo_symbol_candidates(symbol: &str) -> Vec<String> {
    let trimmed = symbol.trim();
    let upper = trimmed.to_uppercase();
    let mut candidates = Vec::new();

    if !trimmed.is_empty() {
        candidates.push(trimmed.to_string());
    }

    if upper.ends_with(".PAR") {
        candidates.push(format!("{}{}", &trimmed[..trimmed.len() - 4], ".PA"));
    }

    if upper.ends_with(".AMS") {
        candidates.push(format!("{}{}", &trimmed[..trimmed.len() - 4], ".AS"));
    }

    candidates.dedup();
    candidates
}

fn preferred_quote_symbol(symbol: &str) -> String {
    yahoo_symbol_candidates(symbol)
        .first()
        .cloned()
        .unwrap_or_else(|| symbol.trim().to_string())
}

fn preferred_storage_symbol(symbol: &str) -> String {
    let trimmed = symbol.trim();
    let upper = trimmed.to_uppercase();

    if upper.ends_with(".PAR") {
        return format!("{}{}", &trimmed[..trimmed.len() - 4], ".PA");
    }

    if upper.ends_with(".AMS") {
        return format!("{}{}", &trimmed[..trimmed.len() - 4], ".AS");
    }

    trimmed.to_string()
}

#[derive(Debug,Clone,Serialize)]
struct FxRate { date:String, rate:f64, source:String }

fn historical_fx_rate(rates:&std::collections::BTreeMap<String,f64>,date:&str) -> Option<FxRate> {
    let (day,rate)=rates.range(..=date.to_string()).next_back()?;
    let conn=Connection::open_in_memory().ok()?;
    let age:f64=conn.query_row("SELECT julianday(?1)-julianday(?2)",params![date,day],|r|r.get(0)).ok()?;
    if !(0.0..=4.0).contains(&age) || !rate.is_finite() || *rate<=0.0 {return None;}
    Some(FxRate{date:day.clone(),rate:*rate,source:"Yahoo Finance · USD/EUR".into()})
}

fn fetch_usd_eur_history() -> Result<std::collections::BTreeMap<String,f64>,String> {
    let (history,inverse)=match fetch_history_from_yahoo_symbol("USDEUR=X","BACKFILL") {
        Ok(h) if h.currency=="EUR"=>(h,false),
        _=>{let h=fetch_history_from_yahoo_symbol("EURUSD=X","BACKFILL")?;
            if h.currency!="USD" {return Err("Devise du taux USD/EUR inattendue".into());}
            (h,true)}
    };
    let conn=Connection::open_in_memory().map_err(|e|e.to_string())?;
    let mut rates=std::collections::BTreeMap::new();
    for p in history.points {
        if p.close.is_finite() && p.close>0.0 {
            let date:String=conn.query_row("SELECT date(?1,'unixepoch')",[p.timestamp],|r|r.get(0)).map_err(|e|e.to_string())?;
            rates.insert(date,if inverse {1.0/p.close} else {p.close});
        }
    }
    Ok(rates)
}

fn current_usd_eur_rate() -> Result<f64,String> {
    if let Ok((rate,currency))=fetch_latest_price_from_yahoo("USDEUR=X") {
        if currency=="EUR" && rate.is_finite() && rate>0.0 {return Ok(rate);}
    }
    if let Ok((rate,currency))=fetch_latest_price_from_yahoo("EURUSD=X") {
        if currency=="USD" && rate.is_finite() && rate>0.0 {return Ok(1.0/rate);}
    }
    let rates=fetch_usd_eur_history()?;
    let c=Connection::open_in_memory().map_err(|e|e.to_string())?;
    let today:String=c.query_row("SELECT date('now','localtime')",[],|r|r.get(0)).map_err(|e|e.to_string())?;
    historical_fx_rate(&rates,&today).map(|fx|fx.rate).ok_or_else(||"Taux USD/EUR récent indisponible".into())
}

// Personal assets stay separate from the financial ledger and the budget.
#[derive(Debug, Serialize, Deserialize)]
struct PersonalVehicleInput {
    name: String,
    purchase_cents: Option<i64>,
    estimated_cents: i64,
}

#[derive(Debug, Serialize)]
struct PersonalVehicle {
    id: i64,
    name: String,
    purchase_cents: Option<i64>,
    estimated_cents: i64,
    valued_on: String,
    include_in_net_worth: bool,
}

fn ensure_personal_vehicles(c: &Connection) -> Result<(), String> {
    c.execute_batch(
        "CREATE TABLE IF NOT EXISTS personal_vehicles (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 100),
            purchase_cents INTEGER CHECK(purchase_cents BETWEEN 0 AND 100000000000),
            estimated_cents INTEGER NOT NULL CHECK(estimated_cents BETWEEN 0 AND 100000000000),
            valued_on TEXT NOT NULL DEFAULT (date('now','localtime'))
        );
        CREATE TABLE IF NOT EXISTS personal_vehicle_exclusions (
            vehicle_id INTEGER PRIMARY KEY REFERENCES personal_vehicles(id) ON DELETE CASCADE
        );",
    ).map_err(|e| e.to_string())
}

fn read_personal_vehicles(c: &Connection) -> Result<Vec<PersonalVehicle>, String> {
    let mut statement = c.prepare(
        "SELECT v.id, v.name, v.purchase_cents, v.estimated_cents, v.valued_on, e.vehicle_id IS NULL
         FROM personal_vehicles v LEFT JOIN personal_vehicle_exclusions e ON e.vehicle_id=v.id
         ORDER BY v.name COLLATE NOCASE, v.id",
    ).map_err(|e| e.to_string())?;
    let rows = statement.query_map([], |r| Ok(PersonalVehicle {
        id: r.get(0)?, name: r.get(1)?, purchase_cents: r.get(2)?,
        estimated_cents: r.get(3)?, valued_on: r.get(4)?, include_in_net_worth: r.get(5)?,
    })).map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

fn write_personal_vehicle(c: &Connection, id: Option<i64>, input: PersonalVehicleInput) -> Result<(), String> {
    let name = input.name.trim();
    let valid_amount = |cents| (0..=100_000_000_000).contains(&cents);
    if name.is_empty() || name.chars().count() > 100 ||
       !valid_amount(input.estimated_cents) ||
       input.purchase_cents.is_some_and(|cents| !valid_amount(cents)) {
        return Err("Nom ou montant du véhicule invalide.".into());
    }
    let affected = match id {
        Some(id) => c.execute(
            "UPDATE personal_vehicles SET name=?1, purchase_cents=?2, estimated_cents=?3,
             valued_on=date('now','localtime') WHERE id=?4",
            params![name, input.purchase_cents, input.estimated_cents, id],
        ),
        None => c.execute(
            "INSERT INTO personal_vehicles(name, purchase_cents, estimated_cents) VALUES (?1, ?2, ?3)",
            params![name, input.purchase_cents, input.estimated_cents],
        ),
    }.map_err(|e| e.to_string())?;
    if affected != 1 { return Err("Véhicule introuvable.".into()); }
    Ok(())
}

#[tauri::command]
fn get_personal_vehicles() -> Result<Vec<PersonalVehicle>, String> {
    let c = open_database()?;
    ensure_personal_vehicles(&c)?;
    read_personal_vehicles(&c)
}

#[tauri::command]
fn save_personal_vehicle(id: Option<i64>, input: PersonalVehicleInput) -> Result<Vec<PersonalVehicle>, String> {
    let mut c = open_database()?;
    ensure_personal_vehicles(&c)?;
    let tx = c.transaction().map_err(|e| e.to_string())?;
    write_personal_vehicle(&tx, id, input)?;
    let vehicles = read_personal_vehicles(&tx)?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(vehicles)
}

fn write_personal_vehicle_inclusion(c: &Connection, id: i64, included: bool) -> Result<(), String> {
    let exists: bool = c.query_row("SELECT EXISTS(SELECT 1 FROM personal_vehicles WHERE id=?1)", [id], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    if !exists { return Err("Véhicule introuvable.".into()); }
    if included {
        c.execute("DELETE FROM personal_vehicle_exclusions WHERE vehicle_id=?1", [id])
    } else {
        c.execute("INSERT OR IGNORE INTO personal_vehicle_exclusions(vehicle_id) VALUES (?1)", [id])
    }.map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn set_personal_vehicle_inclusion(id: i64, included: bool) -> Result<Vec<PersonalVehicle>, String> {
    let mut c = open_database()?;
    ensure_personal_vehicles(&c)?;
    let tx = c.transaction().map_err(|e| e.to_string())?;
    write_personal_vehicle_inclusion(&tx, id, included)?;
    let vehicles = read_personal_vehicles(&tx)?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(vehicles)
}

fn remove_personal_vehicle(c: &Connection, id: i64) -> Result<(), String> {
    let affected = c.execute("DELETE FROM personal_vehicles WHERE id=?1", [id])
        .map_err(|e| e.to_string())?;
    if affected != 1 { return Err("Véhicule introuvable.".into()); }
    Ok(())
}

#[tauri::command]
fn delete_personal_vehicle(id: i64) -> Result<Vec<PersonalVehicle>, String> {
    let mut c = open_database()?;
    ensure_personal_vehicles(&c)?;
    let tx = c.transaction().map_err(|e| e.to_string())?;
    remove_personal_vehicle(&tx, id)?;
    let vehicles = read_personal_vehicles(&tx)?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(vehicles)
}

#[derive(Debug, Serialize, Deserialize)]
struct PersonalPropertyInput {
    name: String,
    estimated_cents: i64,
    mortgage_cents: i64,
}

#[derive(Debug, Serialize)]
struct PersonalProperty {
    id: i64,
    #[serde(flatten)]
    input: PersonalPropertyInput,
    valued_on: String,
    include_in_net_worth: bool,
}

fn ensure_personal_properties(c: &Connection) -> Result<(), String> {
    c.execute_batch(
        "CREATE TABLE IF NOT EXISTS personal_properties (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 100),
            estimated_cents INTEGER NOT NULL CHECK(estimated_cents BETWEEN 0 AND 100000000000),
            mortgage_cents INTEGER NOT NULL CHECK(mortgage_cents BETWEEN 0 AND 100000000000),
            valued_on TEXT NOT NULL DEFAULT (date('now','localtime')),
            include_in_net_worth INTEGER NOT NULL DEFAULT 1 CHECK(include_in_net_worth IN (0, 1))
        );",
    ).map_err(|error| error.to_string())
}

fn read_personal_properties(c: &Connection) -> Result<Vec<PersonalProperty>, String> {
    let mut statement = c.prepare(
        "SELECT id, name, estimated_cents, mortgage_cents, valued_on, include_in_net_worth
         FROM personal_properties ORDER BY name COLLATE NOCASE, id",
    ).map_err(|error| error.to_string())?;
    let rows = statement.query_map([], |row| Ok(PersonalProperty {
        id: row.get(0)?,
        input: PersonalPropertyInput {
            name: row.get(1)?,
            estimated_cents: row.get(2)?,
            mortgage_cents: row.get(3)?,
        },
        valued_on: row.get(4)?,
        include_in_net_worth: row.get(5)?,
    })).map_err(|error| error.to_string())?;
    rows.collect::<Result<_, _>>().map_err(|error| error.to_string())
}

fn check_property_change(affected: rusqlite::Result<usize>) -> Result<(), String> {
    if affected.map_err(|error| error.to_string())? != 1 {
        return Err("Bien immobilier introuvable.".into());
    }
    Ok(())
}

fn write_personal_property(c: &Connection, id: Option<i64>, input: PersonalPropertyInput) -> Result<(), String> {
    let name = input.name.trim();
    let valid_amount = |cents| (0..=100_000_000_000).contains(&cents);
    if name.is_empty() || name.chars().count() > 100 ||
        !valid_amount(input.estimated_cents) || !valid_amount(input.mortgage_cents) {
        return Err("Nom ou montant du bien immobilier invalide.".into());
    }
    check_property_change(match id {
        Some(id) => c.execute(
            "UPDATE personal_properties SET name=?1, estimated_cents=?2, mortgage_cents=?3,
             valued_on=date('now','localtime') WHERE id=?4",
            params![name, input.estimated_cents, input.mortgage_cents, id],
        ),
        None => c.execute(
            "INSERT INTO personal_properties(name, estimated_cents, mortgage_cents) VALUES (?1, ?2, ?3)",
            params![name, input.estimated_cents, input.mortgage_cents],
        ),
    })
}

fn change_personal_properties(change: impl FnOnce(&Connection) -> Result<(), String>) -> Result<Vec<PersonalProperty>, String> {
    let mut c = open_database()?;
    ensure_personal_properties(&c)?;
    let tx = c.transaction().map_err(|error| error.to_string())?;
    change(&tx)?;
    let properties = read_personal_properties(&tx)?;
    tx.commit().map_err(|error| error.to_string())?;
    Ok(properties)
}

#[tauri::command]
fn get_personal_properties() -> Result<Vec<PersonalProperty>, String> {
    let c = open_database()?;
    ensure_personal_properties(&c)?;
    read_personal_properties(&c)
}

#[tauri::command]
fn save_personal_property(id: Option<i64>, input: PersonalPropertyInput) -> Result<Vec<PersonalProperty>, String> {
    change_personal_properties(|c| write_personal_property(c, id, input))
}

#[tauri::command]
fn set_personal_property_inclusion(id: i64, included: bool) -> Result<Vec<PersonalProperty>, String> {
    change_personal_properties(|c| check_property_change(c.execute(
        "UPDATE personal_properties SET include_in_net_worth=?1 WHERE id=?2",
        params![included, id],
    )))
}

#[tauri::command]
fn delete_personal_property(id: i64) -> Result<Vec<PersonalProperty>, String> {
    change_personal_properties(|c| check_property_change(c.execute(
        "DELETE FROM personal_properties WHERE id=?1", [id],
    )))
}

// Budget is an independent local ledger. No investment transaction is generated.
fn ensure_budget_table(c:&Connection)->Result<(),String>{
    c.execute_batch("CREATE TABLE IF NOT EXISTS budget_state (
      id INTEGER PRIMARY KEY CHECK(id=1), payload TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );").map_err(|e|e.to_string())
}

fn load_budget_from(c:&Connection)->Result<Option<Value>,String>{
    ensure_budget_table(c)?;
    let saved:Option<String>=c.query_row("SELECT payload FROM budget_state WHERE id=1",[],|r|r.get(0)).optional().map_err(|e|e.to_string())?;
    saved.map(|s|serde_json::from_str(&s).map_err(|e|e.to_string())).transpose()
}

#[tauri::command]
fn get_budget_state()->Result<Option<Value>,String>{
    load_budget_from(&open_database()?)
}

fn save_budget_to(c:&Connection,state:Value)->Result<(),String>{
    if state.get("version").and_then(Value::as_i64)!=Some(1) ||
       ["operations","rules","merchants","categories","imports"].iter().any(|k|!state.get(*k).is_some_and(Value::is_array)) {
        return Err("Structure du budget invalide".into());
    }
    let payload=serde_json::to_string(&state).map_err(|e|e.to_string())?;
    if payload.len()>50*1024*1024{return Err("Budget trop volumineux".into());}
    ensure_budget_table(c)?;
    c.execute("INSERT INTO budget_state(id,payload) VALUES(1,?1)
      ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,updated_at=CURRENT_TIMESTAMP",[payload]).map_err(|e|e.to_string())?;
    Ok(())
}

#[tauri::command]
fn save_budget_state(base:Value,state:Value)->Result<Value,String>{
    let mut connection=open_database()?;
    let tx=connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e|e.to_string())?;
    let current=load_budget_from(&tx)?.unwrap_or_else(||base.clone());
    let merged=mobile_desktop_guards::merge_budget(&current,&base,&state)?
        .map_err(|_|"Le budget a changé sur un autre appareil. Cette saisie n’a rien remplacé. Recharge le budget avant de réessayer.".to_string())?;
    save_budget_to(&tx,merged.clone())?;
    tx.commit().map_err(|e|e.to_string())?;
    Ok(merged)
}

// Explicit opt-in synchronization of NEW budget movements only. Historic imports never touch balances.
#[derive(Clone,Serialize,Deserialize)]
struct BudgetLink {
    source:String,current_id:String,savings_id:String,cutoff:String,
    current_cents:i64,savings_cents:i64,ledger_stamp:String,applied:Vec<String>,
}
#[derive(Serialize,Clone,PartialEq,Debug)]
struct BudgetSyncPreview { count:usize,current_delta:i64,savings_delta:i64,ids:Vec<String>, blocked:Option<String> }
fn budget_link_table(c:&Connection)->Result<(),String>{
    c.execute_batch("CREATE TABLE IF NOT EXISTS budget_balance_link(id INTEGER PRIMARY KEY CHECK(id=1), payload TEXT NOT NULL);").map_err(|e|e.to_string())
}
fn read_budget_link(c:&Connection)->Result<Option<BudgetLink>,String>{
    budget_link_table(c)?;
    let v:Option<String>=c.query_row("SELECT payload FROM budget_balance_link WHERE id=1",[],|r|r.get(0)).optional().map_err(|e|e.to_string())?;
    v.map(|s|serde_json::from_str(&s).map_err(|e|e.to_string())).transpose()
}
fn write_budget_link(c:&Connection,l:&BudgetLink)->Result<(),String>{
    budget_link_table(c)?;
    c.execute("INSERT INTO budget_balance_link(id,payload) VALUES(1,?1) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload",[serde_json::to_string(l).map_err(|e|e.to_string())?]).map_err(|e|e.to_string())?;Ok(())
}
fn bank_balance(c:&Connection,id:&str,kind:&str)->Result<i64,String>{
    let value:f64=c.query_row("SELECT cash_balance FROM accounts WHERE id=?1 AND type=?2 AND currency='EUR'",params![id,kind],|r|r.get(0)).map_err(|_|"Compte lié introuvable ou de type/devise incompatible".to_string())?;
    if !value.is_finite()||value.abs()>1e12{return Err("Solde invalide".into());}Ok((value*100.0).round() as i64)
}
fn bank_ledger_stamp(c:&Connection,a:&str,b:&str)->Result<String,String>{
    use std::hash::{Hash,Hasher};
    let mut h=std::collections::hash_map::DefaultHasher::new();
    let mut st=c.prepare("SELECT id,date,type,COALESCE(from_account_id,''),COALESCE(to_account_id,''),COALESCE(account_id,''),amount,fees,COALESCE(note,''),updated_at FROM transactions WHERE from_account_id IN (?1,?2) OR to_account_id IN (?1,?2) OR account_id IN (?1,?2) ORDER BY id").map_err(|e|e.to_string())?;
    let mut rows=st.query(params![a,b]).map_err(|e|e.to_string())?;
    while let Some(r)=rows.next().map_err(|e|e.to_string())? {
        for i in [0,1,2,3,4,5,8,9] {r.get::<_,String>(i).map_err(|e|e.to_string())?.hash(&mut h);}
        for i in [6,7] {r.get::<_,f64>(i).map_err(|e|e.to_string())?.to_bits().hash(&mut h);}
    }
    Ok(format!("{:016x}",h.finish()))
}
fn budget_ops(c:&Connection)->Result<Vec<Value>,String>{
    Ok(load_budget_from(c)?.and_then(|v|v.get("operations").and_then(Value::as_array).cloned()).unwrap_or_default())
}
fn str_field<'a>(v:&'a Value,k:&str)->&'a str{v.get(k).and_then(Value::as_str).unwrap_or("")}
fn budget_is_livret_a(o:&Value)->bool{
    let normalized=|s:&str|s.split_whitespace().collect::<Vec<_>>().join(" ").to_uppercase();
    if normalized(str_field(o,"counterparty"))=="LIVRET A"{return true;}
    ["merchant","detail","bankSubcategory","initialCategory","categoryOverride"].iter().any(|k|{
        let text=normalized(str_field(o,k));
        let words:Vec<&str>=text.split(|ch:char|!ch.is_ascii_alphanumeric()&&ch!='_').filter(|w|!w.is_empty()).collect();
        words.windows(2).any(|w|w==["LIVRET","A"])
    })
}
fn check_budget_date(c:&Connection,d:&str)->Result<(),String>{
    let valid:bool=c.query_row("SELECT COALESCE(length(?1)=10 AND date(?1)=?1 AND date(?1)<=date('now','localtime'),0)",[d],|r|r.get(0)).map_err(|e|e.to_string())?;
    if !valid{return Err("Date bancaire invalide ou future".into());}Ok(())
}
fn configure_budget_link(c:&Connection,source:String,current_id:String,savings_id:String,cutoff:String)->Result<BudgetLink,String>{
    if source.trim().is_empty()||current_id==savings_id{return Err("Comptes distincts obligatoires".into());}
    check_budget_date(c,&cutoff)?;
    if budget_ops(c)?.iter().any(|o|str_field(o,"account")==source && str_field(o,"date")>cutoff.as_str()){
        return Err("La date de référence doit couvrir tout l’historique déjà importé pour ce compte".into());
    }
    let link=BudgetLink{source,current_cents:bank_balance(c,&current_id,"current_account")?,savings_cents:bank_balance(c,&savings_id,"livret_a")?,ledger_stamp:bank_ledger_stamp(c,&current_id,&savings_id)?,current_id,savings_id,cutoff,applied:vec![]};
    write_budget_link(c,&link)?;Ok(link)
}
fn budget_pending(c:&Connection,l:&BudgetLink)->Result<(BudgetSyncPreview,Vec<Value>),String>{
    let mut p=BudgetSyncPreview{count:0,current_delta:0,savings_delta:0,ids:vec![],blocked:None};
    if bank_balance(c,&l.current_id,"current_account")?!=l.current_cents||bank_balance(c,&l.savings_id,"livret_a")?!=l.savings_cents||bank_ledger_stamp(c,&l.current_id,&l.savings_id)?!=l.ledger_stamp{
        p.blocked=Some("Les soldes ou transactions liés ont été modifiés hors Budget. Vérifiez vos soldes bancaires puis définissez une nouvelle date de référence; aucun mouvement n’a été appliqué.".into());return Ok((p,vec![]));
    }
    let applied:std::collections::HashSet<&str>=l.applied.iter().map(String::as_str).collect();
    let mut seen=std::collections::HashSet::new();let mut ops=vec![];
    for o in budget_ops(c)?{
        if str_field(&o,"account")!=l.source || str_field(&o,"date")<=l.cutoff.as_str() || applied.contains(str_field(&o,"id")) {continue;}
        check_budget_date(c,str_field(&o,"date"))?;
        let id=str_field(&o,"id");
        if id.is_empty()||id.len()>100||!id.bytes().all(|x|x.is_ascii_alphanumeric()||x==b'-')||!seen.insert(id.to_string()){return Err("Identifiant bancaire invalide ou répété".into());}
        let amount=o.get("amountCents").and_then(Value::as_i64).filter(|a|*a!=0&&a.unsigned_abs()<=100_000_000_000).ok_or("Montant bancaire invalide")?;
        let txid=format!("tx-budget-{id}");
        let exists:bool=c.query_row("SELECT EXISTS(SELECT 1 FROM transactions WHERE id=?1)",[&txid],|r|r.get(0)).map_err(|e|e.to_string())?;
        if exists{return Err("Une opération bancaire est déjà dans le journal; rapprochement interrompu".into());}
        p.current_delta=p.current_delta.checked_add(amount).ok_or("Montant total hors limite")?;
        if budget_is_livret_a(&o){p.savings_delta=p.savings_delta.checked_sub(amount).ok_or("Montant total hors limite")?;}
        p.ids.push(id.to_string());ops.push(o);
    }
    p.ids.sort();ops.sort_by(|a,b|str_field(a,"date").cmp(str_field(b,"date")).then(str_field(a,"id").cmp(str_field(b,"id"))));p.count=ops.len();Ok((p,ops))
}
fn apply_budget_sync(c:&rusqlite::Transaction,expected_ids:Vec<String>,expected_current:i64,expected_savings:i64)->Result<usize,String>{
    let mut l=read_budget_link(c)?.ok_or("Aucune liaison configurée")?;
    let (p,ops)=budget_pending(c,&l)?;
    if let Some(reason)=p.blocked{return Err(reason);}
    if p.ids!=expected_ids||p.current_delta!=expected_current||p.savings_delta!=expected_savings{return Err("L’aperçu a changé : actualisez avant de confirmer".into());}
    for o in ops{
        let id=str_field(&o,"id");let amount=o["amountCents"].as_i64().ok_or("Montant invalide")?;
        let eur=amount as f64/100.0;let linked=budget_is_livret_a(&o);
        update_account_cash(c,&l.current_id,eur)?;
        if linked{update_account_cash(c,&l.savings_id,-eur)?;}
        let (kind,from,to,account)=if linked{
            if amount<0{("transfer",Some(l.current_id.as_str()),Some(l.savings_id.as_str()),None)}else{("transfer",Some(l.savings_id.as_str()),Some(l.current_id.as_str()),None)}
        }else if amount<0{("withdrawal",Some(l.current_id.as_str()),None,Some(l.current_id.as_str()))}else{("deposit",None,Some(l.current_id.as_str()),Some(l.current_id.as_str()))};
        c.execute("INSERT INTO transactions(id,date,type,from_account_id,to_account_id,account_id,amount,fees,note) VALUES(?1,?2,?3,?4,?5,?6,?7,0,?8)",params![format!("tx-budget-{id}"),str_field(&o,"date"),kind,from,to,account,eur.abs(),format!("Budget : {}",str_field(&o,"merchant"))]).map_err(|e|e.to_string())?;
        l.applied.push(id.into());
    }
    l.current_cents=bank_balance(c,&l.current_id,"current_account")?;l.savings_cents=bank_balance(c,&l.savings_id,"livret_a")?;l.ledger_stamp=bank_ledger_stamp(c,&l.current_id,&l.savings_id)?;
    write_budget_link(c,&l)?;Ok(p.count)
}
#[tauri::command]
fn get_budget_link()->Result<Value,String>{
    let c=open_database()?;let l=read_budget_link(&c)?;
    let preview=if let Some(ref l)=l{Some(budget_pending(&c,l)?.0)}else{None};
    Ok(serde_json::json!({"link":l,"preview":preview}))
}
#[tauri::command]
fn set_budget_link(source:String,current_id:String,savings_id:String,cutoff:String)->Result<(),String>{
    let mut c=open_database()?;let tx=c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(|e|e.to_string())?;
    configure_budget_link(&tx,source,current_id,savings_id,cutoff)?;tx.commit().map_err(|e|e.to_string())
}
#[tauri::command]
fn sync_budget_link(expected_ids:Vec<String>,expected_current:i64,expected_savings:i64)->Result<usize,String>{
    let checkpoint=open_database()?;checkpoint.execute_batch("PRAGMA wal_checkpoint(FULL);").map_err(|e|e.to_string())?;drop(checkpoint);
    let _backup=create_import_backup()?;
    let mut c=open_database()?;let tx=c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(|e|e.to_string())?;
    let n=apply_budget_sync(&tx,expected_ids,expected_current,expected_savings)?;tx.commit().map_err(|e|e.to_string())?;Ok(n)
}

#[tauri::command]
async fn get_usd_eur_rate(date:String) -> Result<FxRate,String> {
    tauri::async_runtime::spawn_blocking(move || {
        let c=Connection::open_in_memory().map_err(|e|e.to_string())?;
        let today:String=c.query_row("SELECT date('now','localtime')",[],|r|r.get(0)).map_err(|e|e.to_string())?;
        let valid:bool=c.query_row("SELECT COALESCE(date(?1)=?1 AND date(?1)<=?2,0)",params![&date,&today],|r|r.get(0)).map_err(|e|e.to_string())?;
        if !valid {return Err("Date de conversion invalide ou future".into());}
        let rates=fetch_usd_eur_history()?;
        historical_fx_rate(&rates,&date).ok_or_else(||"Taux historique USD/EUR indisponible pour cette date".into())
    }).await.map_err(|e|e.to_string())?
}

fn fetch_latest_price_with_source(symbol: &str, fx:&mut Option<f64>) -> Result<PriceQuote, String> {
    let mut errors=Vec::new();
    for yahoo_symbol in yahoo_symbol_candidates(symbol) {
        match fetch_latest_price_from_yahoo(&yahoo_symbol) {
            Ok((price,currency)) => {
                let (price,source)=match currency.as_str() {
                    "EUR"=>(price,"yahoo"),
                    "USD"=>{
                        let rate=match *fx {Some(r)=>r,None=>{let r=current_usd_eur_rate()?;*fx=Some(r);r}};
                        (price*rate,"yahoo_fx")
                    },
                    _=>return Err(format!("Devise de cotation non prise en charge : {currency}")),
                };
                if price.is_finite() && price>0.0 {return Ok(PriceQuote{price,source:source.into(),used_symbol:yahoo_symbol});}
            }
            Err(error)=>errors.push(format!("{yahoo_symbol}: {error}")),
        }
    }
    // A provider without confirmed quote currency cannot safely value an EUR ledger.
    Err(format!("Cours et devise Yahoo indisponibles : {}",errors.join(" | ")))
}

fn is_suspicious_price_jump(old_price: f64, new_price: f64) -> bool {
    old_price > 0.0 && (new_price > old_price * 3.0 || new_price < old_price / 3.0)
}

fn is_suspicious_price_jump_for_asset(asset_class: &str, old_price: f64, new_price: f64) -> bool {
    if asset_class.eq_ignore_ascii_case("Crypto") {
        return old_price > 0.0 && (new_price > old_price * 10.0 || new_price < old_price / 10.0);
    }

    is_suspicious_price_jump(old_price, new_price)
}

fn ensure_price_update_status_table(connection: &Connection) -> Result<(), String> {
    connection
        .execute_batch(
            "
            CREATE TABLE IF NOT EXISTS price_update_status (
              security_id TEXT PRIMARY KEY,
              attempted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
              provider TEXT NOT NULL DEFAULT '',
              used_symbol TEXT NOT NULL DEFAULT '',
              status TEXT NOT NULL,
              old_price REAL NOT NULL DEFAULT 0,
              new_price REAL,
              message TEXT,
              FOREIGN KEY (security_id) REFERENCES securities(id) ON DELETE CASCADE
            );
            ",
        )
        .map_err(|error| format!("Erreur création table price_update_status : {error}"))
}

fn upsert_price_update_status(
    connection: &Connection,
    security_id: &str,
    provider: &str,
    used_symbol: &str,
    status: &str,
    old_price: f64,
    new_price: Option<f64>,
    message: Option<&str>,
) -> Result<(), String> {
    ensure_price_update_status_table(connection)?;

    connection
        .execute(
            "
            INSERT INTO price_update_status (
              security_id,
              attempted_at,
              provider,
              used_symbol,
              status,
              old_price,
              new_price,
              message
            )
            VALUES (?1, datetime('now', 'localtime'), ?2, ?3, ?4, ?5, ?6, ?7)
            ON CONFLICT(security_id) DO UPDATE SET
              attempted_at = excluded.attempted_at,
              provider = excluded.provider,
              used_symbol = excluded.used_symbol,
              status = excluded.status,
              old_price = excluded.old_price,
              new_price = excluded.new_price,
              message = excluded.message
            ",
            params![
                security_id,
                provider,
                used_symbol,
                status,
                old_price,
                new_price,
                message
            ],
        )
        .map_err(|error| format!("Erreur enregistrement statut prix {security_id} : {error}"))?;

    Ok(())
}

fn read_security_by_id(connection: &Connection, security_id: &str) -> Result<DbSecurity, String> {
    connection
        .query_row(
            "
            SELECT
              s.id,
              s.name,
              s.ticker,
              s.isin,
              s.asset_class,
              s.currency,
              COALESCE(
                (
                  SELECT p.close_price
                  FROM prices p
                  WHERE p.security_id = s.id AND p.currency = 'EUR'
                  ORDER BY p.date DESC, p.created_at DESC
                  LIMIT 1
                ),
                (
                  SELECT pos.current_price
                  FROM positions pos
                  WHERE pos.security_id = s.id AND s.currency = 'EUR'
                  ORDER BY pos.updated_at DESC
                  LIMIT 1
                ),
                0
              ) AS current_price
            FROM securities s
            WHERE s.id = ?1
            ",
            params![security_id],
            |row| {
                Ok(DbSecurity {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    ticker: row.get(2)?,
                    isin: row.get(3)?,
                    asset_class: row.get(4)?,
                    currency: row.get(5)?,
                    current_price: row.get(6)?,
                })
            },
        )
        .map_err(|error| format!("Erreur lecture actif {security_id} : {error}"))
}

fn read_account_by_id(connection: &Connection, account_id: &str) -> Result<DbAccount, String> {
    connection
        .query_row(
            "
            SELECT
              id,
              name,
              type AS account_type,
              currency,
              cash_balance,
              include_in_net_worth
            FROM accounts
            WHERE id = ?1
            ",
            params![account_id],
            |row| {
                Ok(DbAccount {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    account_type: row.get(2)?,
                    currency: row.get(3)?,
                    cash_balance: row.get(4)?,
                    include_in_net_worth: row.get::<_, i64>(5)? == 1,
                })
            },
        )
        .map_err(|error| format!("Erreur lecture compte {account_id} : {error}"))
}

fn read_accounts(connection: &Connection) -> Result<Vec<DbAccount>, String> {
    let mut statement = connection
        .prepare(
            "
            SELECT
              id,
              name,
              type AS account_type,
              currency,
              cash_balance,
              include_in_net_worth
            FROM accounts
            ORDER BY
              CASE type
                WHEN 'current_account' THEN 1
                WHEN 'livret_a' THEN 2
                WHEN 'ldds' THEN 3
                WHEN 'pel' THEN 4
                WHEN 'savings_account' THEN 5
                WHEN 'pea' THEN 10
                WHEN 'pea_pme' THEN 11
                WHEN 'cto' THEN 12
                WHEN 'pee' THEN 13
                WHEN 'per' THEN 14
                WHEN 'assurance_vie' THEN 15
                WHEN 'crypto_wallet' THEN 20
                WHEN 'other' THEN 30
                ELSE 99
              END,
              lower(name)
            ",
        )
        .map_err(|error| format!("Erreur SQL accounts : {error}"))?;

    let rows = statement
        .query_map([], |row| {
            Ok(DbAccount {
                id: row.get(0)?,
                name: row.get(1)?,
                account_type: row.get(2)?,
                currency: row.get(3)?,
                cash_balance: row.get(4)?,
                include_in_net_worth: row.get::<_, i64>(5)? == 1,
            })
        })
        .map_err(|error| format!("Erreur lecture accounts : {error}"))?;

    let mut accounts = Vec::new();

    for row in rows {
        accounts.push(row.map_err(|error| format!("Erreur conversion account : {error}"))?);
    }

    Ok(accounts)
}

fn read_raw_positions(connection: &Connection) -> Result<Vec<RawPosition>, String> {
    let mut statement = connection
        .prepare(
            "
            SELECT
              s.name,
              s.asset_class,
              a.id,
              a.name,
              p.quantity,
              p.quantity * p.current_price AS value,
              p.quantity * p.average_price AS cost,
              a.include_in_net_worth,
              (
                SELECT ph.source
                FROM prices ph
                WHERE ph.security_id = s.id AND ph.currency = 'EUR'
                ORDER BY ph.date DESC, ph.created_at DESC
                LIMIT 1
              ) AS price_source,
              (
                SELECT ph.date
                FROM prices ph
                WHERE ph.security_id = s.id AND ph.currency = 'EUR'
                ORDER BY ph.date DESC, ph.created_at DESC
                LIMIT 1
              ) AS price_date
            FROM positions p
            JOIN securities s ON s.id = p.security_id
            JOIN accounts a ON a.id = p.account_id
            ORDER BY value DESC
            ",
        )
        .map_err(|error| format!("Erreur SQL positions : {error}"))?;

    let rows = statement
        .query_map([], |row| {
            Ok(RawPosition {
                asset: row.get(0)?,
                category: row.get(1)?,
                account_id: row.get(2)?,
                account_name: row.get(3)?,
                quantity: row.get(4)?,
                value: row.get(5)?,
                cost: row.get(6)?,
                include_in_net_worth: row.get::<_, i64>(7)? == 1,
            })
        })
        .map_err(|error| format!("Erreur lecture positions : {error}"))?;

    let mut positions = Vec::new();

    for row in rows {
        positions.push(row.map_err(|error| format!("Erreur conversion position : {error}"))?);
    }

    Ok(positions)
}

fn update_account_cash(
    transaction: &rusqlite::Transaction,
    account_id: &str,
    amount_delta: f64,
) -> Result<(), String> {
    let changed = transaction
        .execute(
            "
            UPDATE accounts
            SET cash_balance = cash_balance + ?1,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?2
            ",
            params![amount_delta, account_id],
        )
        .map_err(|error| format!("Erreur mise à jour cash account {account_id} : {error}"))?;

    if changed != 1 {
        return Err(format!("Compte introuvable : {account_id}"));
    }

    Ok(())
}

fn normalized_account_fields(
    name: &str,
    account_type: &str,
    currency: &str,
) -> Result<(String, String, String), String> {
    let name = name.trim().to_string();
    let account_type = account_type.trim().to_string();
    let currency = currency.trim().to_uppercase();

    if name.is_empty() {
        return Err("Le nom du compte est obligatoire.".to_string());
    }

    if name.chars().count() > 80 {
        return Err("Le nom du compte ne peut pas dépasser 80 caractères.".to_string());
    }

    if !matches!(
        account_type.as_str(),
        "current_account"
            | "pea"
            | "pea_pme"
            | "cto"
            | "pee"
            | "per"
            | "assurance_vie"
            | "livret_a"
            | "ldds"
            | "pel"
            | "savings_account"
            | "crypto_wallet"
            | "other"
    ) {
        return Err("Type de compte invalide.".to_string());
    }

    if currency.len() != 3
        || !currency
            .chars()
            .all(|character| character.is_ascii_alphabetic())
    {
        return Err("La devise doit contenir trois lettres, par exemple EUR.".to_string());
    }

    Ok((name, account_type, currency))
}

fn ensure_unique_account_name(
    connection: &Connection,
    name: &str,
    excluded_account_id: Option<&str>,
) -> Result<(), String> {
    let duplicate = connection
        .query_row(
            "
            SELECT id
            FROM accounts
            WHERE lower(name) = lower(?1)
              AND (?2 IS NULL OR id <> ?2)
            LIMIT 1
            ",
            params![name, excluded_account_id],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|error| format!("Erreur recherche doublon compte : {error}"))?;

    if duplicate.is_some() {
        return Err("Un compte avec ce nom existe déjà.".to_string());
    }

    Ok(())
}

#[tauri::command]
fn create_account(input: NewAccountInput) -> Result<DbAccount, String> {
    let (name, account_type, currency) =
        normalized_account_fields(&input.name, &input.account_type, &input.currency)?;

    if !input.initial_cash.is_finite() || input.initial_cash < 0.0 {
        return Err("Le cash initial doit être un montant positif ou nul.".to_string());
    }

    let opening_date = input.opening_date.trim().to_string();
    if opening_date.is_empty() {
        return Err("La date d'ouverture est obligatoire.".to_string());
    }

    let mut connection = open_database()?;
    ensure_unique_account_name(&connection, &name, None)?;

    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| format!("Erreur horloge système : {error}"))?
        .as_millis();

    let safe_name = name
        .chars()
        .map(|character| {
            if character.is_ascii_alphanumeric() {
                character.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect::<String>()
        .trim_matches('-')
        .to_string();

    let account_id = format!(
        "account-{}-{now}",
        if safe_name.is_empty() {
            "nouveau"
        } else {
            &safe_name
        }
    );

    let sqlite_transaction = connection
        .transaction()
        .map_err(|error| format!("Impossible de démarrer la création du compte : {error}"))?;

    sqlite_transaction
        .execute(
            "
            INSERT INTO accounts (
              id,
              name,
              type,
              currency,
              cash_balance,
              include_in_net_worth
            )
            VALUES (?1, ?2, ?3, ?4, ?5, ?6)
            ",
            params![
                &account_id,
                &name,
                &account_type,
                &currency,
                input.initial_cash,
                if input.include_in_net_worth { 1 } else { 0 }
            ],
        )
        .map_err(|error| format!("Erreur création compte : {error}"))?;

    if input.initial_cash > 0.000001 {
        let transaction_id = format!("tx-opening-cash-{now}");
        let note = format!("Cash initial du compte {name}.");

        sqlite_transaction
            .execute(
                "
                INSERT INTO transactions (
                  id,
                  date,
                  type,
                  account_id,
                  fees,
                  amount,
                  note
                )
                VALUES (?1, ?2, 'opening_cash', ?3, 0, ?4, ?5)
                ",
                params![
                    transaction_id,
                    opening_date,
                    &account_id,
                    input.initial_cash,
                    note
                ],
            )
            .map_err(|error| format!("Erreur création cash initial : {error}"))?;
    }

    sqlite_transaction
        .commit()
        .map_err(|error| format!("Erreur validation du nouveau compte : {error}"))?;

    read_account_by_id(&connection, &account_id)
}

#[tauri::command]
fn update_account(input: UpdateAccountInput) -> Result<DbAccount, String> {
    let account_id = input.id.trim().to_string();
    if account_id.is_empty() {
        return Err("Identifiant de compte obligatoire.".to_string());
    }

    let (name, account_type, currency) =
        normalized_account_fields(&input.name, &input.account_type, &input.currency)?;

    let connection = open_database()?;
    read_account_by_id(&connection, &account_id)?;
    ensure_unique_account_name(&connection, &name, Some(&account_id))?;

    let changed = connection
        .execute(
            "
            UPDATE accounts
            SET name = ?1,
                type = ?2,
                currency = ?3,
                include_in_net_worth = ?4,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?5
            ",
            params![
                name,
                account_type,
                currency,
                if input.include_in_net_worth { 1 } else { 0 },
                account_id
            ],
        )
        .map_err(|error| format!("Erreur modification compte : {error}"))?;

    if changed != 1 {
        return Err("Compte introuvable.".to_string());
    }

    read_account_by_id(&connection, &input.id)
}

#[tauri::command]
fn get_accounts() -> Result<Vec<DbAccount>, String> {
    let connection = open_database()?;
    read_accounts(&connection)
}

#[tauri::command]
fn get_portfolio_overview() -> Result<Vec<PortfolioOverviewRow>, String> {
    let connection = open_database()?;

    let query = "
        SELECT source, label, value
        FROM (
          SELECT
            s.asset_class AS source,
            s.name AS label,
            p.quantity * p.current_price AS value
          FROM positions p
          JOIN securities s ON s.id = p.security_id
          JOIN accounts a ON a.id = p.account_id
          WHERE a.include_in_net_worth = 1

          UNION ALL

          SELECT
            'cash' AS source,
            name AS label,
            cash_balance AS value
          FROM accounts
          WHERE include_in_net_worth = 1
        )
        ORDER BY value DESC
    ";

    let mut statement = connection
        .prepare(query)
        .map_err(|error| format!("Erreur SQL portfolio overview : {error}"))?;

    let rows = statement
        .query_map([], |row| {
            Ok(PortfolioOverviewRow {
                source: row.get(0)?,
                label: row.get(1)?,
                value: row.get(2)?,
            })
        })
        .map_err(|error| format!("Erreur lecture portfolio overview : {error}"))?;

    let mut overview = Vec::new();

    for row in rows {
        overview.push(row.map_err(|error| format!("Erreur conversion overview : {error}"))?);
    }

    Ok(overview)
}

// Persist one actual valuation per local calendar day. Never fabricate past
// market prices or overwrite earlier dates when the application is reopened.
// Reconstruct only from locally recorded quotes and a reconciled transaction
// ledger. Existing snapshots are authoritative; this never writes past data.
fn reconstructed_history(
    connection: &Connection,
    selected: &std::collections::HashSet<String>,
) -> Result<Vec<DashboardSnapshot>, String> {
    if selected.is_empty() { return Ok(Vec::new()); }
    let sql = r#"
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
      SELECT MIN(date) FROM transactions WHERE date<date('now','localtime')
      UNION ALL SELECT date(date,'+1 day') FROM dates
      WHERE date IS NOT NULL AND date<date('now','localtime','-1 day')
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
    "#;
    let mut statement = connection.prepare(sql).map_err(|e|format!("Historique local : {e}"))?;
    let rows = statement.query_map([], |row| Ok((
        row.get::<_,String>(0)?,row.get::<_,String>(1)?,row.get::<_,f64>(2)?,row.get::<_,f64>(3)?
    ))).map_err(|e|format!("Lecture historique local : {e}"))?;
    let mut by_date = std::collections::BTreeMap::<String,(f64,f64,usize)>::new();
    for row in rows {
        let (date,id,value,capital)=row.map_err(|e|format!("Conversion historique local : {e}"))?;
        if !selected.contains(&id) { continue; }
        let entry=by_date.entry(date).or_insert((0.0,0.0,0));
        entry.0+=value; entry.1+=capital; entry.2+=1;
    }
    Ok(by_date.into_iter().filter_map(|(date,(value,capital,count))|{
        if count!=selected.len() || !value.is_finite() || !capital.is_finite() || (value.abs()<0.000001 && capital.abs()<0.000001) { return None; }
        let gain=value-capital;
        Some(DashboardSnapshot { date,total_value:value,invested_capital:Some(capital),performance_amount:Some(gain),
            performance_percent:if capital>0.000001 {Some(gain/capital*100.0)}else{None}, reconstructed:true })
    }).collect())
}

fn legacy_fx_snapshot_dates(connection:&Connection, selected:&std::collections::HashSet<String>, snapshots:&[DashboardSnapshot]) -> Result<std::collections::HashSet<String>,String> {
    let mut affected=std::collections::HashSet::new();
    let mut stmt=connection.prepare("SELECT DISTINCT t.account_id
      FROM transactions t JOIN securities s ON s.id=t.security_id
      WHERE t.account_id IS NOT NULL AND t.date<=?1
        AND EXISTS(SELECT 1 FROM prices p WHERE p.security_id=s.id AND p.currency<>'EUR' AND p.date<=?1)
        AND NOT EXISTS(SELECT 1 FROM prices p WHERE p.security_id=s.id AND p.source IN ('yahoo_fx','yahoo') AND p.currency='EUR' AND p.date<=?1)
      GROUP BY t.account_id,t.security_id
      HAVING SUM(CASE WHEN t.type='sell' THEN -COALESCE(t.quantity,0) WHEN t.type IN ('buy','opening_position') THEN COALESCE(t.quantity,0) ELSE 0 END)>0.000001").map_err(|e|e.to_string())?;
    for snapshot in snapshots {
        let ids=stmt.query_map([&snapshot.date],|r|r.get::<_,String>(0)).map_err(|e|e.to_string())?;
        for id in ids {if selected.contains(&id.map_err(|e|e.to_string())?) {affected.insert(snapshot.date.clone());break;}}
    }
    Ok(affected)
}

fn fill_missing_history(connection:&Connection, selected:&std::collections::HashSet<String>, snapshots:&mut Vec<DashboardSnapshot>) {
    // Old snapshots may contain dollar quotes added as euros. Do not retain them
    // when an affected security was held; reconstruct from EUR quotes instead.
    let suspicious_dates=legacy_fx_snapshot_dates(connection,selected,snapshots).unwrap_or_default();
    snapshots.retain(|p|!suspicious_dates.contains(&p.date));
    match reconstructed_history(connection,selected) {
        Ok(history) => {
            let existing=snapshots.iter().map(|p|p.date.clone()).collect::<std::collections::HashSet<_>>();
            snapshots.extend(history.into_iter().filter(|p|!existing.contains(&p.date)));
            snapshots.sort_by(|a,b|a.date.cmp(&b.date));
        }
        Err(error)=>eprintln!("Historique non reconstitué : {error}"),
    }
}

fn record_current_snapshots(
    connection: &Connection,
    accounts: &[DbAccount],
    positions: &[RawPosition],
) -> Result<(), String> {
    let unconverted:bool=connection.query_row("SELECT EXISTS(SELECT 1 FROM positions p JOIN securities s ON s.id=p.security_id
      WHERE p.quantity>0 AND (s.currency='USD' OR EXISTS(SELECT 1 FROM prices q WHERE q.security_id=s.id AND q.currency='USD'))
      AND NOT EXISTS(SELECT 1 FROM prices q WHERE q.security_id=s.id AND q.currency='EUR' AND q.source IN ('yahoo_fx','yahoo','manual')
      AND ABS(q.close_price-p.current_price)<0.000001 AND q.date>=date('now','localtime','-4 days')))",[],|r|r.get(0)).map_err(|e|e.to_string())?;
    if unconverted {return Err("Valorisation non enregistrée : actualisez les cotations USD en EUR".into());}
    let tx = connection.unchecked_transaction()
        .map_err(|error| format!("Erreur ouverture snapshot : {error}"))?;
    let date: String = tx.query_row("SELECT date('now', 'localtime')", [], |row| row.get(0))
        .map_err(|error| format!("Erreur date snapshot : {error}"))?;
    let mut total = 0.0;
    let mut capital = 0.0;
    for account in accounts {
        let value = account.cash_balance + positions.iter()
            .filter(|position| position.account_id == account.id)
            .map(|position| position.value)
            .sum::<f64>();
        let invested: f64 = tx.query_row(
            "SELECT COALESCE(SUM(CASE
                WHEN type = 'opening_cash' AND account_id = ?1 THEN amount
                WHEN type = 'opening_position' AND account_id = ?1 THEN COALESCE(quantity, 0) * COALESCE(price, 0)
                WHEN type = 'deposit' AND COALESCE(to_account_id, account_id) = ?1 THEN amount
                WHEN type = 'withdrawal' AND COALESCE(from_account_id, account_id) = ?1 THEN -amount
                WHEN type = 'transfer' THEN
                    CASE WHEN to_account_id = ?1 THEN amount ELSE 0 END
                    - CASE WHEN from_account_id = ?1 THEN amount ELSE 0 END
                ELSE 0 END), 0.0) FROM transactions WHERE date <= ?2",
            params![&account.id, &date],
            |row| row.get(0),
        ).map_err(|error| format!("Erreur calcul apports snapshot : {error}"))?;
        let gain = value - invested;
        let percent = if invested > 0.000001 { gain / invested * 100.0 } else { 0.0 };
        tx.execute(
            "INSERT INTO account_snapshots (account_id, date, total_value, invested_capital, performance_amount, performance_percent)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(account_id, date) DO UPDATE SET total_value = excluded.total_value,
               invested_capital = excluded.invested_capital, performance_amount = excluded.performance_amount,
               performance_percent = excluded.performance_percent",
            params![&account.id, &date, value, invested, gain, percent],
        ).map_err(|error| format!("Erreur sauvegarde snapshot compte : {error}"))?;
        if account.include_in_net_worth {
            total += value;
            capital += invested;
        }
    }
    let gain = total - capital;
    let percent = if capital > 0.000001 { gain / capital * 100.0 } else { 0.0 };
    tx.execute(
        "INSERT INTO portfolio_snapshots (date, total_value, invested_capital, performance_amount, performance_percent)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(date) DO UPDATE SET total_value = excluded.total_value,
           invested_capital = excluded.invested_capital, performance_amount = excluded.performance_amount,
           performance_percent = excluded.performance_percent",
        params![&date, total, capital, gain, percent],
    ).map_err(|error| format!("Erreur sauvegarde snapshot global : {error}"))?;
    tx.commit().map_err(|error| format!("Erreur validation snapshot : {error}"))?;
    Ok(())
}

#[tauri::command]
fn get_dashboard_data() -> Result<DashboardData, String> {
    let connection = open_database()?;
    let accounts = read_accounts(&connection)?;
    let raw_positions = read_raw_positions(&connection)?;
    if let Err(error) = record_current_snapshots(&connection, &accounts, &raw_positions) {
        eprintln!("Snapshot non enregistré : {error}");
    }


    let cash_total = accounts
        .iter()
        .filter(|account| account.include_in_net_worth)
        .map(|account| account.cash_balance)
        .sum::<f64>();

    let positions_total = raw_positions
        .iter()
        .filter(|position| position.include_in_net_worth)
        .map(|position| position.value)
        .sum::<f64>();

    let (net_contributions, start_date) = connection
        .query_row(
            "
            SELECT
              COALESCE(
                SUM(
                  CASE
                    WHEN t.type = 'opening_cash'
                         AND COALESCE(account_owner.include_in_net_worth, 0) = 1
                      THEN t.amount

                    WHEN t.type = 'opening_position'
                         AND COALESCE(account_owner.include_in_net_worth, 0) = 1
                      THEN COALESCE(t.quantity, 0) * COALESCE(t.price, 0)

                    WHEN t.type = 'deposit'
                         AND COALESCE(
                           to_account.include_in_net_worth,
                           account_owner.include_in_net_worth,
                           0
                         ) = 1
                      THEN t.amount

                    WHEN t.type = 'withdrawal'
                         AND COALESCE(
                           from_account.include_in_net_worth,
                           account_owner.include_in_net_worth,
                           0
                         ) = 1
                      THEN -t.amount

                    WHEN t.type = 'transfer'
                         AND COALESCE(from_account.include_in_net_worth, 0) = 1
                         AND COALESCE(to_account.include_in_net_worth, 0) = 0
                      THEN -t.amount

                    WHEN t.type = 'transfer'
                         AND COALESCE(from_account.include_in_net_worth, 0) = 0
                         AND COALESCE(to_account.include_in_net_worth, 0) = 1
                      THEN t.amount

                    ELSE 0
                  END
                ),
                0.0
              ) AS net_contributions,
              COALESCE(MIN(t.date), date('now')) AS start_date
            FROM transactions t
            LEFT JOIN accounts account_owner
              ON account_owner.id = t.account_id
            LEFT JOIN accounts from_account
              ON from_account.id = t.from_account_id
            LEFT JOIN accounts to_account
              ON to_account.id = t.to_account_id
            ",
            [],
            |row| {
                Ok((
                    row.get::<_, f64>(0)?,
                    row.get::<_, String>(1)?,
                ))
            },
        )
        .map_err(|error| {
            format!("Erreur calcul des apports nets du portefeuille : {error}")
        })?;

    let total = cash_total + positions_total;
    let performance_amount = total - net_contributions;
    let performance_percent = if net_contributions.abs() > 0.000001 {
        (performance_amount / net_contributions) * 100.0
    } else {
        0.0
    };

    let positions = raw_positions
        .iter()
        .filter(|position| position.include_in_net_worth)
        .map(|position| DashboardPosition {
            asset: position.asset.clone(),
            category: position.category.clone(),
            account: position.account_name.clone(),
            quantity: position.quantity,
            value: position.value,
            weight: if total > 0.0 {
                (position.value / total) * 100.0
            } else {
                0.0
            },
            performance_percent: if position.cost > 0.0 {
                ((position.value - position.cost) / position.cost) * 100.0
            } else {
                0.0
            },
        })
        .collect::<Vec<_>>();

    let mut allocation_values = HashMap::from([
        ("ETF".to_string(), 0.0),
        ("Actions".to_string(), 0.0),
        ("Crypto".to_string(), 0.0),
        ("Cash".to_string(), cash_total),
    ]);

    for position in &raw_positions {
        if position.include_in_net_worth {
            *allocation_values
                .entry(position.category.clone())
                .or_insert(0.0) += position.value;
        }
    }

    let mut statement = connection
        .prepare(
            "
            SELECT bucket, target_percent
            FROM allocation_targets
            ORDER BY
              CASE bucket
                WHEN 'ETF' THEN 1
                WHEN 'Actions' THEN 2
                WHEN 'Crypto' THEN 3
                WHEN 'Cash' THEN 4
                ELSE 99
              END
            ",
        )
        .map_err(|error| format!("Erreur SQL allocation_targets : {error}"))?;

    let allocation_rows = statement
        .query_map([], |row| {
            let bucket: String = row.get(0)?;
            let target_percent: f64 = row.get(1)?;
            let value = *allocation_values.get(&bucket).unwrap_or(&0.0);
            let actual_percent = if total > 0.0 {
                (value / total) * 100.0
            } else {
                0.0
            };

            Ok(DashboardAllocation {
                bucket,
                target_percent,
                value,
                actual_percent,
                difference_percent: actual_percent - target_percent,
            })
        })
        .map_err(|error| format!("Erreur lecture allocation_targets : {error}"))?;

    let mut allocation = Vec::new();

    for row in allocation_rows {
        allocation.push(row.map_err(|error| format!("Erreur conversion allocation : {error}"))?);
    }

    for bucket in [
        "Fonds",
        "Obligations",
        "Monétaire",
        "Immobilier",
        "Matières premières",
        "Autre",
    ] {
        let value = *allocation_values.get(bucket).unwrap_or(&0.0);

        if value > 0.000001 && !allocation.iter().any(|row| row.bucket == bucket) {
            let actual_percent = if total > 0.0 {
                (value / total) * 100.0
            } else {
                0.0
            };

            allocation.push(DashboardAllocation {
                bucket: bucket.to_string(),
                target_percent: 0.0,
                value,
                actual_percent,
                difference_percent: actual_percent,
            });
        }
    }

    let mut positions_by_account = HashMap::<String, f64>::new();

    for position in &raw_positions {
        *positions_by_account
            .entry(position.account_id.clone())
            .or_insert(0.0) += position.value;
    }

    let dashboard_accounts = accounts
        .iter()
        .map(|account| {
            let positions_value = *positions_by_account.get(&account.id).unwrap_or(&0.0);
            let total_value = account.cash_balance + positions_value;

            DashboardAccount {
                id: account.id.clone(),
                name: account.name.clone(),
                account_type: account.account_type.clone(),
                currency: account.currency.clone(),
                cash_balance: account.cash_balance,
                positions_value,
                total_value,
                weight: if account.include_in_net_worth && total > 0.0 {
                    (total_value / total) * 100.0
                } else {
                    0.0
                },
                include_in_net_worth: account.include_in_net_worth,
            }
        })
        .collect::<Vec<_>>();

    let mut snapshot_statement = connection
        .prepare(
            "
            SELECT
              date,
              total_value,
              invested_capital,
              performance_amount,
              performance_percent
            FROM portfolio_snapshots
            ORDER BY date ASC
            ",
        )
        .map_err(|error| format!("Erreur SQL portfolio_snapshots : {error}"))?;

    let snapshot_rows = snapshot_statement
        .query_map([], |row| {
            Ok(DashboardSnapshot {
                reconstructed: false,
                date: row.get(0)?,
                total_value: row.get(1)?,
                invested_capital: row.get(2)?,
                performance_amount: row.get(3)?,
                performance_percent: row.get(4)?,
            })
        })
        .map_err(|error| format!("Erreur lecture portfolio_snapshots : {error}"))?;

    let mut snapshots = Vec::new();

    for row in snapshot_rows {
        snapshots.push(row.map_err(|error| format!("Erreur conversion snapshot : {error}"))?);
    }

    let selected_ids = accounts.iter().filter(|a|a.include_in_net_worth).map(|a|a.id.clone()).collect::<std::collections::HashSet<_>>();
    fill_missing_history(&connection,&selected_ids,&mut snapshots);

    Ok(DashboardData {
        summary: DashboardSummary {
            total,
            performance_amount,
            performance_percent,
            start_date,
        },
        positions,
        allocation,
        accounts: dashboard_accounts,
        snapshots,
    })
}

fn scope_contains(selected: &std::collections::HashSet<String>, account_id: Option<&String>) -> bool {
    account_id
        .map(|value| selected.contains(value))
        .unwrap_or(false)
}

#[tauri::command]
fn get_scoped_dashboard_data(account_ids: Vec<String>) -> Result<DashboardData, String> {
    let connection = open_database()?;
    let all_accounts = read_accounts(&connection)?;
    let raw_positions = read_raw_positions(&connection)?;
    if let Err(error) = record_current_snapshots(&connection, &all_accounts, &raw_positions) {
        eprintln!("Snapshot non enregistré : {error}");
    }


    let known_account_ids = all_accounts
        .iter()
        .map(|account| account.id.clone())
        .collect::<std::collections::HashSet<_>>();

    let selected_account_ids = account_ids
        .into_iter()
        .filter(|account_id| known_account_ids.contains(account_id))
        .collect::<std::collections::HashSet<_>>();

    let cash_total = all_accounts
        .iter()
        .filter(|account| selected_account_ids.contains(&account.id))
        .map(|account| account.cash_balance)
        .sum::<f64>();

    let positions_total = raw_positions
        .iter()
        .filter(|position| selected_account_ids.contains(&position.account_id))
        .map(|position| position.value)
        .sum::<f64>();

    let total = cash_total + positions_total;

    let mut net_contributions = 0.0f64;
    let mut first_transaction_date: Option<String> = None;

    {
        let mut statement = connection
            .prepare(
                "
                SELECT
                  date,
                  type,
                  account_id,
                  from_account_id,
                  to_account_id,
                  amount,
                  quantity,
                  price
                FROM transactions
                ORDER BY date ASC, created_at ASC, id ASC
                ",
            )
            .map_err(|error| format!("Erreur SQL périmètre transactions : {error}"))?;

        let rows = statement
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, Option<String>>(2)?,
                    row.get::<_, Option<String>>(3)?,
                    row.get::<_, Option<String>>(4)?,
                    row.get::<_, f64>(5)?,
                    row.get::<_, Option<f64>>(6)?,
                    row.get::<_, Option<f64>>(7)?,
                ))
            })
            .map_err(|error| format!("Erreur lecture périmètre transactions : {error}"))?;

        for row in rows {
            let (
                date,
                transaction_type,
                account_id,
                from_account_id,
                to_account_id,
                amount,
                quantity,
                price,
            ) = row.map_err(|error| format!("Erreur conversion périmètre : {error}"))?;

            let account_selected = scope_contains(&selected_account_ids, account_id.as_ref());
            let from_selected = scope_contains(&selected_account_ids, from_account_id.as_ref());
            let to_selected = scope_contains(&selected_account_ids, to_account_id.as_ref());

            if account_selected || from_selected || to_selected {
                if first_transaction_date.is_none() {
                    first_transaction_date = Some(date.clone());
                }
            }

            match transaction_type.as_str() {
                "opening_cash" if account_selected => {
                    net_contributions += amount;
                }
                "opening_position" if account_selected => {
                    net_contributions += quantity.unwrap_or(0.0) * price.unwrap_or(0.0);
                }
                "deposit" => {
                    let target_selected = to_selected || (to_account_id.is_none() && account_selected);
                    if target_selected {
                        net_contributions += amount;
                    }
                }
                "withdrawal" => {
                    let source_selected = from_selected || (from_account_id.is_none() && account_selected);
                    if source_selected {
                        net_contributions -= amount;
                    }
                }
                "transfer" => {
                    if from_selected && !to_selected {
                        net_contributions -= amount;
                    } else if !from_selected && to_selected {
                        net_contributions += amount;
                    }
                }
                _ => {}
            }
        }
    }

    let today = connection
        .query_row("SELECT date('now')", [], |row| row.get::<_, String>(0))
        .map_err(|error| format!("Erreur date SQLite : {error}"))?;

    let start_date = first_transaction_date.unwrap_or(today);
    let performance_amount = total - net_contributions;
    let performance_percent = if net_contributions.abs() > 0.000001 {
        (performance_amount / net_contributions) * 100.0
    } else {
        0.0
    };

    let positions = raw_positions
        .iter()
        .filter(|position| selected_account_ids.contains(&position.account_id))
        .map(|position| DashboardPosition {
            asset: position.asset.clone(),
            category: position.category.clone(),
            account: position.account_name.clone(),
            quantity: position.quantity,
            value: position.value,
            weight: if total > 0.0 {
                (position.value / total) * 100.0
            } else {
                0.0
            },
            performance_percent: if position.cost > 0.0 {
                ((position.value - position.cost) / position.cost) * 100.0
            } else {
                0.0
            },
        })
        .collect::<Vec<_>>();

    let mut allocation_values = HashMap::from([
        ("ETF".to_string(), 0.0),
        ("Actions".to_string(), 0.0),
        ("Crypto".to_string(), 0.0),
        ("Cash".to_string(), cash_total),
    ]);

    for position in &raw_positions {
        if selected_account_ids.contains(&position.account_id) {
            *allocation_values
                .entry(position.category.clone())
                .or_insert(0.0) += position.value;
        }
    }

    let mut allocation = Vec::new();

    {
        let mut statement = connection
            .prepare(
                "
                SELECT bucket, target_percent
                FROM allocation_targets
                ORDER BY
                  CASE bucket
                    WHEN 'ETF' THEN 1
                    WHEN 'Actions' THEN 2
                    WHEN 'Crypto' THEN 3
                    WHEN 'Cash' THEN 4
                    ELSE 99
                  END
                ",
            )
            .map_err(|error| format!("Erreur SQL objectifs du périmètre : {error}"))?;

        let rows = statement
            .query_map([], |row| {
                let bucket: String = row.get(0)?;
                let target_percent: f64 = row.get(1)?;
                let value = *allocation_values.get(&bucket).unwrap_or(&0.0);
                let actual_percent = if total > 0.0 {
                    (value / total) * 100.0
                } else {
                    0.0
                };

                Ok(DashboardAllocation {
                    bucket,
                    target_percent,
                    value,
                    actual_percent,
                    difference_percent: actual_percent - target_percent,
                })
            })
            .map_err(|error| format!("Erreur lecture objectifs du périmètre : {error}"))?;

        for row in rows {
            allocation.push(
                row.map_err(|error| format!("Erreur conversion allocation du périmètre : {error}"))?,
            );
        }
    }

    for bucket in [
        "Fonds",
        "Obligations",
        "Monétaire",
        "Immobilier",
        "Matières premières",
        "Autre",
    ] {
        let value = *allocation_values.get(bucket).unwrap_or(&0.0);

        if value > 0.000001 && !allocation.iter().any(|row| row.bucket == bucket) {
            let actual_percent = if total > 0.0 {
                (value / total) * 100.0
            } else {
                0.0
            };

            allocation.push(DashboardAllocation {
                bucket: bucket.to_string(),
                target_percent: 0.0,
                value,
                actual_percent,
                difference_percent: actual_percent,
            });
        }
    }

    let mut positions_by_account = HashMap::<String, f64>::new();

    for position in &raw_positions {
        if selected_account_ids.contains(&position.account_id) {
            *positions_by_account
                .entry(position.account_id.clone())
                .or_insert(0.0) += position.value;
        }
    }

    let accounts = all_accounts
        .iter()
        .filter(|account| selected_account_ids.contains(&account.id))
        .map(|account| {
            let positions_value = *positions_by_account.get(&account.id).unwrap_or(&0.0);
            let total_value = account.cash_balance + positions_value;

            DashboardAccount {
                id: account.id.clone(),
                name: account.name.clone(),
                account_type: account.account_type.clone(),
                currency: account.currency.clone(),
                cash_balance: account.cash_balance,
                positions_value,
                total_value,
                weight: if total > 0.0 {
                    (total_value / total) * 100.0
                } else {
                    0.0
                },
                include_in_net_worth: true,
            }
        })
        .collect::<Vec<_>>();

    let mut snapshots_by_date = std::collections::BTreeMap::<String, (f64, f64, usize)>::new();

    {
        let mut statement = connection
            .prepare(
                "
                SELECT account_id, date, total_value, invested_capital
                FROM account_snapshots
                ORDER BY date ASC, account_id ASC
                ",
            )
            .map_err(|error| format!("Erreur SQL snapshots par compte : {error}"))?;

        let rows = statement
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, f64>(2)?,
                    row.get::<_, f64>(3)?,
                ))
            })
            .map_err(|error| format!("Erreur lecture snapshots par compte : {error}"))?;

        for row in rows {
            let (account_id, date, total_value, invested_capital) =
                row.map_err(|error| format!("Erreur conversion snapshot par compte : {error}"))?;

            if !selected_account_ids.contains(&account_id) {
                continue;
            }

            let entry = snapshots_by_date.entry(date).or_insert((0.0, 0.0, 0));
            entry.0 += total_value;
            entry.1 += invested_capital;
            entry.2 += 1;
        }
    }

    let mut snapshots = snapshots_by_date
        .into_iter()
        .filter(|(_, (_, _, count))| *count == selected_account_ids.len())
        .map(|(date, (total_value, invested_capital, _))| {
            let performance_amount = total_value - invested_capital;
            let performance_percent = if invested_capital.abs() > 0.000001 {
                (performance_amount / invested_capital) * 100.0
            } else {
                0.0
            };

            DashboardSnapshot {
                reconstructed: false,
                date,
                total_value,
                invested_capital: Some(invested_capital),
                performance_amount: Some(performance_amount),
                performance_percent: Some(performance_percent),
            }
        })
        .collect::<Vec<_>>();

    fill_missing_history(&connection,&selected_account_ids,&mut snapshots);

    Ok(DashboardData {
        summary: DashboardSummary {
            total,
            performance_amount,
            performance_percent,
            start_date,
        },
        positions,
        allocation,
        accounts,
        snapshots,
    })
}


#[tauri::command]
fn get_transactions() -> Result<Vec<DbTransaction>, String> {
    let connection = open_database()?;

    let mut statement = connection
        .prepare(
            "
            SELECT
              t.id,
              t.date,
              t.type,
              t.account_id,
              t.from_account_id,
              t.to_account_id,
              t.security_id,
              a.name AS account_name,
              from_account.name AS from_account_name,
              to_account.name AS to_account_name,
              s.name AS security_name,
              s.ticker AS security_ticker,
              t.amount,
              t.quantity,
              t.price,
              t.fees,
              t.note
            FROM transactions t
            LEFT JOIN accounts a ON a.id = t.account_id
            LEFT JOIN accounts from_account ON from_account.id = t.from_account_id
            LEFT JOIN accounts to_account ON to_account.id = t.to_account_id
            LEFT JOIN securities s ON s.id = t.security_id
            ORDER BY t.date DESC, t.created_at DESC, t.id DESC
            ",
        )
        .map_err(|error| format!("Erreur SQL transactions : {error}"))?;

    let rows = statement
        .query_map([], |row| {
            Ok(DbTransaction {
                id: row.get(0)?,
                date: row.get(1)?,
                transaction_type: row.get(2)?,
                account_id: row.get(3)?,
                from_account_id: row.get(4)?,
                to_account_id: row.get(5)?,
                security_id: row.get(6)?,
                account_name: row.get(7)?,
                from_account_name: row.get(8)?,
                to_account_name: row.get(9)?,
                security_name: row.get(10)?,
                security_ticker: row.get(11)?,
                amount: row.get(12)?,
                quantity: row.get(13)?,
                price: row.get(14)?,
                fees: row.get(15)?,
                note: row.get(16)?,
            })
        })
        .map_err(|error| format!("Erreur lecture transactions : {error}"))?;

    let mut transactions = Vec::new();

    for row in rows {
        transactions.push(row.map_err(|error| format!("Erreur conversion transaction : {error}"))?);
    }

    Ok(transactions)
}

#[tauri::command]
fn get_securities() -> Result<Vec<DbSecurity>, String> {
    let connection = open_database()?;

    let mut statement = connection
        .prepare(
            "
            SELECT
              s.id,
              s.name,
              s.ticker,
              s.isin,
              s.asset_class,
              s.currency,
              COALESCE(
                (
                  SELECT p.close_price
                  FROM prices p
                  WHERE p.security_id = s.id AND p.currency = 'EUR'
                  ORDER BY p.date DESC, p.created_at DESC
                  LIMIT 1
                ),
                (
                  SELECT pos.current_price
                  FROM positions pos
                  WHERE pos.security_id = s.id AND s.currency = 'EUR'
                  ORDER BY pos.updated_at DESC
                  LIMIT 1
                ),
                0
              ) AS current_price
            FROM securities s
            ORDER BY
              CASE s.asset_class
                WHEN 'ETF' THEN 1
                WHEN 'Actions' THEN 2
                WHEN 'Fonds' THEN 3
                WHEN 'Obligations' THEN 4
                WHEN 'Monétaire' THEN 5
                WHEN 'Immobilier' THEN 6
                WHEN 'Matières premières' THEN 7
                WHEN 'Crypto' THEN 8
                WHEN 'Cash' THEN 9
                WHEN 'Autre' THEN 10
                ELSE 99
              END,
              s.name
            ",
        )
        .map_err(|error| format!("Erreur SQL securities : {error}"))?;

    let rows = statement
        .query_map([], |row| {
            Ok(DbSecurity {
                id: row.get(0)?,
                name: row.get(1)?,
                ticker: row.get(2)?,
                isin: row.get(3)?,
                asset_class: row.get(4)?,
                currency: row.get(5)?,
                current_price: row.get(6)?,
            })
        })
        .map_err(|error| format!("Erreur lecture securities : {error}"))?;

    let mut securities = Vec::new();

    for row in rows {
        securities.push(row.map_err(|error| format!("Erreur conversion security : {error}"))?);
    }

    Ok(securities)
}

#[tauri::command]
fn create_security(input: NewSecurityInput) -> Result<DbSecurity, String> {
    let name = input.name.trim().to_string();
    let normalized_isin = input
        .isin
        .as_deref()
        .map(|value| {
            value
                .chars()
                .filter(|character| !character.is_whitespace())
                .collect::<String>()
        })
        .map(|value| value.to_uppercase())
        .filter(|value| !value.is_empty());
    let ticker_input = input.ticker.trim().to_uppercase();
    let ticker = if ticker_input.is_empty() {
        normalized_isin.clone().unwrap_or_default()
    } else {
        ticker_input
    };
    let asset_class = input.asset_class.trim().to_string();
    let currency = input.currency.trim().to_uppercase();

    if name.is_empty() {
        return Err("Le nom de l'actif est obligatoire.".to_string());
    }

    if ticker.is_empty() {
        return Err("Indique un ticker, un code interne ou un ISIN.".to_string());
    }

    if let Some(isin) = normalized_isin.as_deref() {
        if isin.len() != 12
            || !isin
                .chars()
                .all(|character| character.is_ascii_alphanumeric())
        {
            return Err("L'ISIN doit contenir 12 lettres ou chiffres.".to_string());
        }
    }

    if !matches!(
        asset_class.as_str(),
        "ETF"
            | "Actions"
            | "Fonds"
            | "Obligations"
            | "Monétaire"
            | "Immobilier"
            | "Matières premières"
            | "Crypto"
            | "Cash"
            | "Autre"
    ) {
        return Err("Classe d'actif invalide.".to_string());
    }

    if currency.len() != 3
        || !currency
            .chars()
            .all(|character| character.is_ascii_alphabetic())
    {
        return Err("La devise doit contenir trois lettres, par exemple EUR.".to_string());
    }

    if !input.current_price.is_finite() || input.current_price < 0.0 {
        return Err("Le cours doit être positif ou nul.".to_string());
    }

    let mut connection = open_database()?;

    let duplicate = connection
        .query_row(
            "
            SELECT id
            FROM securities
            WHERE lower(ticker) = lower(?1)
               OR lower(name) = lower(?2)
               OR (?3 IS NOT NULL AND lower(isin) = lower(?3))
            LIMIT 1
            ",
            params![ticker, name, normalized_isin.as_deref()],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|error| format!("Erreur recherche doublon actif : {error}"))?;

    if duplicate.is_some() {
        return Err("Un actif avec ce nom, ce ticker ou cet ISIN existe déjà.".to_string());
    }

    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| format!("Erreur horloge système : {error}"))?
        .as_millis();

    let safe_ticker = ticker
        .chars()
        .map(|character| {
            if character.is_ascii_alphanumeric() {
                character.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect::<String>();

    let id = format!("sec-manual-{safe_ticker}-{now}");

    let sqlite_transaction = connection
        .transaction()
        .map_err(|error| format!("Impossible de démarrer la transaction SQLite : {error}"))?;

    sqlite_transaction
        .execute(
            "
            INSERT INTO securities (
              id,
              name,
              ticker,
              isin,
              asset_class,
              sector,
              country,
              currency
            )
            VALUES (?1, ?2, ?3, ?4, ?5, NULL, NULL, ?6)
            ",
            params![
                id,
                name,
                ticker,
                normalized_isin.as_deref(),
                asset_class,
                currency
            ],
        )
        .map_err(|error| format!("Erreur création actif : {error}"))?;

    if input.current_price > 0.0 {
        sqlite_transaction
            .execute(
                "
                INSERT INTO prices (
                  security_id,
                  date,
                  close_price,
                  currency,
                  source
                )
                VALUES (?1, date('now'), ?2, ?3, 'manual')
                ",
                params![id, input.current_price, "EUR"],
            )
            .map_err(|error| format!("Erreur création cours initial : {error}"))?;
    }

    sqlite_transaction
        .commit()
        .map_err(|error| format!("Erreur validation SQLite : {error}"))?;

    Ok(DbSecurity {
        id,
        name,
        ticker,
        isin: normalized_isin,
        asset_class,
        currency,
        current_price: input.current_price,
    })
}

#[tauri::command]
fn get_positions_page() -> Result<Vec<PositionPageRow>, String> {
    let connection = open_database()?;
    ensure_price_update_status_table(&connection)?;

    let mut statement = connection
        .prepare(
            "
            SELECT
              p.id,
              a.name AS account_name,
              s.name AS security_name,
              s.ticker,
              s.asset_class,
              p.quantity,
              p.average_price,
              p.current_price,
              p.quantity * p.current_price AS value,
              p.quantity * p.average_price AS cost,
              COALESCE(lp.source, 'manual') AS price_source,
              lp.date AS price_date,
              COALESCE(NULLIF(pus.used_symbol, ''), s.ticker) AS last_price_symbol,
              CASE
                WHEN pus.status IN ('kept', 'error') THEN pus.message
                ELSE NULL
              END AS price_error,
              p.account_id,
              p.security_id
            FROM positions p
            JOIN securities s ON s.id = p.security_id
            JOIN accounts a ON a.id = p.account_id
            LEFT JOIN prices lp ON lp.id = (
              SELECT p2.id
              FROM prices p2
              WHERE p2.security_id = s.id AND p2.currency = 'EUR'
              ORDER BY p2.date DESC, p2.created_at DESC
              LIMIT 1
            )
            LEFT JOIN price_update_status pus ON pus.security_id = s.id
            WHERE p.quantity > 0
            ORDER BY value DESC
            ",
        )
        .map_err(|error| format!("Erreur SQL page positions : {error}"))?;

    let rows = statement
        .query_map([], |row| {
            let quantity: f64 = row.get(5)?;
            let average_price: f64 = row.get(6)?;
            let current_price: f64 = row.get(7)?;
            let value: f64 = row.get(8)?;
            let cost: f64 = row.get(9)?;
            let price_error: Option<String> = row.get(13)?;
            let performance_amount = value - cost;
            let performance_percent = if cost > 0.0 {
                (performance_amount / cost) * 100.0
            } else {
                0.0
            };

            let price_warning = if let Some(message) = price_error.clone() {
                Some(message)
            } else if current_price <= 0.0 {
                Some("Cours absent ou nul : à vérifier.".to_string())
            } else {
                None
            };

            Ok(PositionPageRow {
                position_id: row.get(0)?,
                account_id: row.get(14)?,
                security_id: row.get(15)?,
                account_name: row.get(1)?,
                security_name: row.get(2)?,
                ticker: row.get(3)?,
                asset_class: row.get(4)?,
                quantity,
                average_price,
                current_price,
                price_source: row.get(10)?,
                price_date: row.get(11)?,
                last_price_symbol: row.get(12)?,
                price_error,
                value,
                cost,
                performance_amount,
                performance_percent,
                price_warning,
            })
        })
        .map_err(|error| format!("Erreur lecture page positions : {error}"))?;

    let mut positions = Vec::new();

    for row in rows {
        positions.push(row.map_err(|error| format!("Erreur conversion page position : {error}"))?);
    }

    Ok(positions)
}

#[tauri::command]
fn search_online_assets(query: String) -> Result<Vec<OnlineAssetSearchResult>, String> {
    let query = query.trim();

    if query.len() < 2 {
        return Err("Tape au moins 2 caractères pour lancer la recherche.".to_string());
    }

    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(12))
        .build()
        .map_err(|error| format!("Impossible de créer le client HTTP Yahoo : {error}"))?;

    let json = client
        .get("https://query1.finance.yahoo.com/v1/finance/search")
        .header(
            "User-Agent",
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126 Safari/537.36",
        )
        .header("Accept", "application/json,text/plain,*/*")
        .query(&[
            ("q", query),
            ("quotesCount", "12"),
            ("newsCount", "0"),
            ("enableFuzzyQuery", "true"),
        ])
        .send()
        .map_err(|error| format!("Erreur réseau Yahoo Finance : {error}"))?
        .error_for_status()
        .map_err(|error| format!("Erreur HTTP Yahoo Finance : {error}"))?
        .json::<Value>()
        .map_err(|error| format!("Réponse Yahoo Finance illisible : {error}"))?;

    let quotes = json
        .get("quotes")
        .and_then(Value::as_array)
        .ok_or_else(|| "Yahoo Finance n'a renvoyé aucun résultat exploitable.".to_string())?;

    let results = quotes
        .iter()
        .take(12)
        .filter_map(|item| {
            let symbol = item.get("symbol")?.as_str()?.trim().to_string();

            if symbol.is_empty() {
                return None;
            }

            let name = item
                .get("shortname")
                .or_else(|| item.get("longname"))
                .or_else(|| item.get("name"))
                .and_then(Value::as_str)
                .unwrap_or(symbol.as_str())
                .trim()
                .to_string();

            let quote_type = item
                .get("quoteType")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim();

            let asset_class = match quote_type {
                "ETF" => "ETF",
                "EQUITY" => "Actions",
                "CRYPTOCURRENCY" => "Crypto",
                _ if symbol.ends_with("-EUR") || symbol.ends_with("-USD") => "Crypto",
                _ => "Actions",
            }
            .to_string();

            let region = item
                .get("exchDisp")
                .or_else(|| item.get("exchange"))
                .and_then(Value::as_str)
                .unwrap_or("Yahoo Finance")
                .trim()
                .to_string();

            let currency = item
                .get("currency")
                .and_then(Value::as_str)
                .unwrap_or_else(|| {
                    if symbol.ends_with(".PA")
                        || symbol.ends_with(".AS")
                        || symbol.ends_with("-EUR")
                    {
                        "EUR"
                    } else {
                        "USD"
                    }
                })
                .trim()
                .to_string();

            let match_score = item
                .get("score")
                .or_else(|| item.get("matchScore"))
                .and_then(Value::as_f64)
                .unwrap_or(0.0);

            Some(OnlineAssetSearchResult {
                symbol,
                name,
                asset_class,
                region,
                currency,
                source: "yahoo".to_string(),
                match_score,
            })
        })
        .collect::<Vec<_>>();

    if results.is_empty() {
        return Err("Aucun actif trouvé sur Yahoo Finance.".to_string());
    }

    Ok(results)
}

#[tauri::command]
fn lookup_online_asset_quote(symbol: String) -> Result<OnlineAssetQuote, String> {
    let symbol = preferred_storage_symbol(symbol.trim());

    if symbol.len() < 2 {
        return Err("Tape au moins 2 caractères pour chercher un cours.".to_string());
    }

    let quote = fetch_latest_price_with_source(&symbol,&mut None)?;

    Ok(OnlineAssetQuote {
        symbol,
        price: quote.price,
        source: quote.source,
        used_symbol: quote.used_symbol,
    })
}

#[tauri::command]
async fn lookup_online_asset_history(
    symbol: String,
    period: String,
) -> Result<OnlineAssetHistory, String> {
    tauri::async_runtime::spawn_blocking(move || lookup_online_asset_history_sync(symbol, period))
        .await
        .map_err(|error| error.to_string())?
}

fn lookup_online_asset_history_sync(
    symbol: String,
    period: String,
) -> Result<OnlineAssetHistory, String> {
    let storage_symbol = preferred_storage_symbol(symbol.trim());

    if storage_symbol.len() < 2 {
        return Err("Tape au moins 2 caractères pour ouvrir un graphique.".to_string());
    }

    let mut errors = Vec::new();

    for candidate in yahoo_symbol_candidates(&storage_symbol) {
        match fetch_history_from_yahoo_symbol(&candidate, &period) {
            Ok(mut history) => {
                history.symbol = storage_symbol.clone();
                return Ok(history);
            }
            Err(error) => errors.push(format!("{candidate}: {error}")),
        }
    }

    Err(format!(
        "Impossible de récupérer l'historique Yahoo Finance : {}",
        errors.join(" | ")
    ))
}

#[derive(Serialize)]
struct HistoryBackfillSummary {
    assets: usize,
    imported: usize,
    errors: Vec<String>,
}

// Only add past quotes, never replace local observations or current prices.
// Yahoo historical closes are split-adjusted. Restore pre-event nominal prices
// only when the ledger can safely value the original number of shares.
fn backfill_history() -> Result<HistoryBackfillSummary,String> {
    let connection=open_database()?;
    let securities = {
        let mut stmt=connection.prepare("SELECT s.id,s.name,s.ticker,s.currency,MIN(t.date)
            FROM securities s JOIN transactions t ON t.security_id=s.id
            WHERE t.type IN ('buy','sell','opening_position') AND t.date<date('now','localtime')
            GROUP BY s.id ORDER BY s.name").map_err(|e|e.to_string())?;
        let rows=stmt.query_map([],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?,r.get::<_,String>(3)?,r.get::<_,String>(4)?))).map_err(|e|e.to_string())?;
        rows.collect::<Result<Vec<_>,_>>().map_err(|e|e.to_string())?
    };
    let today:String=connection.query_row("SELECT date('now','localtime')",[],|r|r.get(0)).map_err(|e|e.to_string())?;
    let mut summary=HistoryBackfillSummary{assets:0,imported:0,errors:Vec::new()};
    let mut fx_history=None;
    for (id,name,ticker,_currency,start) in securities {
        let result=lookup_online_asset_history_sync(ticker.clone(),"BACKFILL".into());
        let history=match result {Ok(h)=>h,Err(e)=>{summary.errors.push(format!("{name} : {e}"));continue;}};
        let usd=history.currency=="USD";
        if !usd && history.currency!="EUR" {
            summary.errors.push(format!("{name} : devise non prise en charge ({})",history.currency));
            continue;
        }
        if usd && fx_history.is_none() {
            match fetch_usd_eur_history() {
                Ok(rates)=>fx_history=Some(rates),
                Err(e)=>{summary.errors.push(format!("{name} : taux USD/EUR indisponibles : {e}"));continue;}
            }
        }
        let mut missing_fx=0usize;
        let start_timestamp:i64=connection.query_row("SELECT COALESCE(CAST(strftime('%s', ?1) AS INTEGER),0)",[&start],|r|r.get(0)).map_err(|e|e.to_string())?;
        if history.invalid_splits {
            summary.errors.push(format!("{name} : données de division d’action incomplètes"));
            continue;
        }
        let mut safe_splits=Vec::<(i64,f64)>::new();
        let mut unsafe_before:Option<i64>=None;
        for &(timestamp,ratio) in &history.splits {
            if timestamp<start_timestamp {continue;}
            let split_date:String=connection.query_row("SELECT date(?1,'unixepoch')",[timestamp],|r|r.get(0)).map_err(|e|e.to_string())?;
            // A small bonus allocation cannot change the whole-share balance
            // when entitlement is less than one share. Ordinary splits and
            // material entitlements require explicit quantity reconciliation.
            let quantities={
                let mut stmt=connection.prepare("SELECT COALESCE(SUM(CASE WHEN type='sell' THEN -quantity ELSE quantity END),0)
                    FROM transactions WHERE security_id=?1 AND date<?2 AND type IN ('buy','sell','opening_position')
                    GROUP BY account_id").map_err(|e|e.to_string())?;
                let rows=stmt.query_map(params![&id,&split_date],|r|r.get::<_,f64>(0)).map_err(|e|e.to_string())?;
                rows.collect::<Result<Vec<_>,_>>().map_err(|e|e.to_string())?
            };
            let safe=quantities.iter().all(|q|q.abs()<1e-8 || (ratio>1.0 && ratio<2.0 && *q>=0.0 && (*q-q.round()).abs()<1e-8 && *q*(ratio-1.0)<1.0-1e-8));
            if safe {safe_splits.push((timestamp,ratio));}
            else {unsafe_before=Some(unsafe_before.map_or(timestamp,|old|old.max(timestamp)));}
        }
        if unsafe_before.is_some() {
            summary.errors.push(format!("{name} : historique antérieur à une division non réconciliée ignoré ; cours ultérieurs récupérés"));
        }
        let tx=connection.unchecked_transaction().map_err(|e|e.to_string())?;
        let mut count=0usize;
        for point in history.points {
            if !point.close.is_finite() || point.close<=0.0 { continue; }
            let date:Option<String>=tx.query_row("SELECT date(?1,'unixepoch')",[point.timestamp],|r|r.get(0)).map_err(|e|e.to_string())?;
            let Some(date)=date else {continue;};
            if date<start || date>=today || unsafe_before.is_some_and(|event|point.timestamp<event) {continue;}
            let rate=if usd {match fx_history.as_ref().and_then(|r|historical_fx_rate(r,&date)) {Some(fx)=>fx.rate,None=>{missing_fx+=1;continue;}}} else {1.0};
            let nominal_close=point.close*rate*safe_splits.iter().filter(|(event,_)|point.timestamp<*event).map(|(_,ratio)|*ratio).product::<f64>();
            if !nominal_close.is_finite() || nominal_close<=0.0 {continue;}
            count+=tx.execute("INSERT INTO prices(security_id,date,close_price,currency,source)
                SELECT ?1,?2,?3,'EUR',?4
                WHERE NOT EXISTS(SELECT 1 FROM prices WHERE security_id=?1 AND date=?2 AND close_price>0 AND currency='EUR')
                ON CONFLICT(security_id,date,source) DO NOTHING",params![&id,&date,nominal_close,if usd {"yahoo_history_fx"} else {"yahoo_history"}]).map_err(|e|e.to_string())?;
        }
        tx.commit().map_err(|e|e.to_string())?;
        if missing_fx>0 {summary.errors.push(format!("{name} : {missing_fx} dates sans taux USD/EUR suffisamment récent"));}
        summary.assets+=1;
        summary.imported+=count;
    }
    Ok(summary)
}

#[tauri::command]
async fn backfill_portfolio_history() -> Result<HistoryBackfillSummary,String> {
    tauri::async_runtime::spawn_blocking(backfill_history).await.map_err(|e|e.to_string())?
}

#[tauri::command]
fn create_security_from_online_result(input: NewOnlineSecurity) -> Result<DbSecurity, String> {
    let symbol = preferred_storage_symbol(input.symbol.trim());
    let name = input.name.trim().to_string();
    let asset_class = input.asset_class.trim().to_string();
    let currency = input.currency.trim().to_string();

    if symbol.is_empty() {
        return Err("Le symbole est obligatoire.".to_string());
    }

    if name.is_empty() {
        return Err("Le nom de l'actif est obligatoire.".to_string());
    }

    if !matches!(asset_class.as_str(), "ETF" | "Actions" | "Crypto" | "Cash") {
        return Err("Classe d'actif invalide.".to_string());
    }

    let latest_quote = fetch_latest_price_with_source(&symbol,&mut None)?;
    let latest_price = latest_quote.price;

    let mut connection = open_database()?;
    let existing_security_id = connection
        .query_row(
            "SELECT id FROM securities WHERE UPPER(ticker) = UPPER(?1) LIMIT 1",
            params![symbol],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|error| format!("Erreur recherche actif existant : {error}"))?;

    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| format!("Erreur horloge système : {error}"))?
        .as_millis();

    let security_id = existing_security_id.unwrap_or_else(|| sanitize_security_id(&symbol, now));
    let region = input.region.filter(|value| !value.trim().is_empty());

    let sqlite_transaction = connection
        .transaction()
        .map_err(|error| format!("Impossible de démarrer la transaction SQLite : {error}"))?;

    sqlite_transaction
        .execute(
            "
            INSERT INTO securities (id, name, ticker, asset_class, country, currency)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6)
            ON CONFLICT(id) DO UPDATE SET
              name = excluded.name,
              ticker = excluded.ticker,
              asset_class = excluded.asset_class,
              country = excluded.country,
              currency = excluded.currency,
              updated_at = CURRENT_TIMESTAMP
            ",
            params![security_id, name, symbol, asset_class, region, currency],
        )
        .map_err(|error| format!("Erreur création actif : {error}"))?;

    sqlite_transaction
        .execute(
            "
            INSERT INTO prices (security_id, date, close_price, currency, source)
            VALUES (?1, date('now'), ?2, ?3, ?4)
            ON CONFLICT(security_id, date, source) DO UPDATE SET
              close_price = excluded.close_price,
              currency = excluded.currency
            ",
            params![security_id, latest_price, "EUR", latest_quote.source],
        )
        .map_err(|error| format!("Erreur enregistrement du cours : {error}"))?;

    sqlite_transaction
        .execute(
            "
            UPDATE positions
            SET current_price = ?1,
                updated_at = CURRENT_TIMESTAMP
            WHERE security_id = ?2
            ",
            params![latest_price, security_id],
        )
        .map_err(|error| format!("Erreur mise à jour positions existantes : {error}"))?;

    sqlite_transaction
        .commit()
        .map_err(|error| format!("Erreur validation SQLite : {error}"))?;

    read_security_by_id(&connection, &security_id)
}

#[tauri::command]
fn update_open_position_prices() -> Result<PriceUpdateSummary, String> {
    let connection = open_database()?;
    ensure_price_update_status_table(&connection)?;

    let securities = {
        let mut statement = connection
            .prepare(
                "
                SELECT
                  s.id,
                  s.name,
                  s.ticker,
                  s.asset_class,
                  COALESCE(
                    (
                      SELECT p.close_price
                      FROM prices p
                      WHERE p.security_id = s.id AND p.currency = 'EUR'
                      ORDER BY p.date DESC, p.created_at DESC
                      LIMIT 1
                    ),
                    (
                      SELECT pos.current_price
                      FROM positions pos
                      WHERE pos.security_id = s.id AND s.currency = 'EUR'
                      ORDER BY pos.updated_at DESC
                      LIMIT 1
                    ),
                    0
                  ) AS old_price
                FROM securities s
                WHERE EXISTS (
                  SELECT 1
                  FROM positions p
                  WHERE p.security_id = s.id
                    AND p.quantity > 0
                )
                ORDER BY s.name
                ",
            )
            .map_err(|error| format!("Erreur SQL actifs à mettre à jour : {error}"))?;

        let rows = statement
            .query_map([], |row| {
                Ok(OpenSecurityForPriceUpdate {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    ticker: row.get(2)?,
                    asset_class: row.get(3)?,
                    old_price: row.get(4)?,
                })
            })
            .map_err(|error| format!("Erreur lecture actifs à mettre à jour : {error}"))?;

        let mut securities = Vec::new();

        for row in rows {
            securities.push(
                row.map_err(|error| format!("Erreur conversion actif à mettre à jour : {error}"))?,
            );
        }

        securities
    };

    let mut updated = Vec::new();
    let mut errors = Vec::new();
    let mut skipped_count = 0usize;
    let mut fx_rate=None;

    for security in securities {
        if security.ticker.trim().is_empty() {
            let message = "Ticker absent, ancien cours conservé.".to_string();

            upsert_price_update_status(
                &connection,
                &security.id,
                "",
                "",
                "error",
                security.old_price,
                None,
                Some(&message),
            )?;

            skipped_count += 1;
            errors.push(PriceUpdateError {
                security_id: security.id,
                name: security.name,
                ticker: security.ticker,
                used_symbol: "".to_string(),
                message,
            });
            continue;
        }

        match fetch_latest_price_with_source(&security.ticker,&mut fx_rate) {
            Ok(PriceQuote {
                price: new_price,
                source,
                used_symbol,
            }) if new_price > 0.0 => {
                if is_suspicious_price_jump_for_asset(
                    &security.asset_class,
                    security.old_price,
                    new_price,
                ) {
                    let message = format!(
                        "Variation suspecte ignorée : ancien cours {old:.4}, nouveau cours {new:.4} via {source} ({used_symbol}). Ancien cours conservé.",
                        old = security.old_price,
                        new = new_price
                    );

                    upsert_price_update_status(
                        &connection,
                        &security.id,
                        &source,
                        &used_symbol,
                        "kept",
                        security.old_price,
                        Some(new_price),
                        Some(&message),
                    )?;

                    skipped_count += 1;
                    errors.push(PriceUpdateError {
                        security_id: security.id,
                        name: security.name,
                        ticker: security.ticker,
                        used_symbol,
                        message,
                    });
                    continue;
                }

                connection
                    .execute(
                        "
                        INSERT INTO prices (security_id, date, close_price, currency, source)
                        SELECT ?1, date('now','localtime'), ?2, 'EUR', ?3
                        FROM securities
                        WHERE id = ?1
                        ON CONFLICT(security_id, date, source) DO UPDATE SET
                          close_price = excluded.close_price,
                          currency = excluded.currency
                        ",
                        params![security.id, new_price, source.as_str()],
                    )
                    .map_err(|error| {
                        format!("Erreur enregistrement cours {} : {error}", security.ticker)
                    })?;

                connection
                    .execute(
                        "
                        UPDATE positions
                        SET current_price = ?1,
                            updated_at = CURRENT_TIMESTAMP
                        WHERE security_id = ?2
                        ",
                        params![new_price, security.id],
                    )
                    .map_err(|error| {
                        format!("Erreur mise à jour positions {} : {error}", security.ticker)
                    })?;

                upsert_price_update_status(
                    &connection,
                    &security.id,
                    &source,
                    &used_symbol,
                    "updated",
                    security.old_price,
                    Some(new_price),
                    None,
                )?;

                updated.push(PriceUpdateLine {
                    security_id: security.id,
                    name: security.name,
                    ticker: security.ticker,
                    used_symbol,
                    old_price: security.old_price,
                    new_price,
                    source,
                });
            }
            Ok(PriceQuote {
                price: new_price,
                source,
                used_symbol,
            }) => {
                let message = format!("Cours invalide reçu ({new_price}) via {source} ({used_symbol}), ancien cours conservé.");

                upsert_price_update_status(
                    &connection,
                    &security.id,
                    &source,
                    &used_symbol,
                    "error",
                    security.old_price,
                    Some(new_price),
                    Some(&message),
                )?;

                skipped_count += 1;
                errors.push(PriceUpdateError {
                    security_id: security.id,
                    name: security.name,
                    ticker: security.ticker,
                    used_symbol,
                    message,
                });
            }
            Err(error) => {
                let used_symbol = preferred_quote_symbol(&security.ticker);
                let message = format!("{error}. Ancien cours conservé.");

                upsert_price_update_status(
                    &connection,
                    &security.id,
                    "",
                    &used_symbol,
                    "error",
                    security.old_price,
                    None,
                    Some(&message),
                )?;

                skipped_count += 1;
                errors.push(PriceUpdateError {
                    security_id: security.id,
                    name: security.name,
                    ticker: security.ticker,
                    used_symbol,
                    message,
                });
            }
        }
    }

    if let (Ok(accounts), Ok(positions)) = (read_accounts(&connection), read_raw_positions(&connection)) {
        if let Err(error)=record_current_snapshots(&connection,&accounts,&positions) { eprintln!("Snapshot après cours : {error}"); }
    }

    let updated_at = connection
        .query_row("SELECT datetime('now', 'localtime')", [], |row| {
            row.get::<_, String>(0)
        })
        .unwrap_or_else(|_| "maintenant".to_string());

    Ok(PriceUpdateSummary {
        updated_at,
        updated_count: updated.len(),
        skipped_count,
        error_count: errors.len(),
        updated,
        errors,
    })
}

fn read_stored_transaction(
    transaction: &rusqlite::Transaction,
    transaction_id: &str,
) -> Result<StoredTransaction, String> {
    transaction
        .query_row(
            "
            SELECT
              id,
              date,
              type,
              from_account_id,
              to_account_id,
              account_id,
              security_id,
              quantity,
              price,
              fees,
              amount,
              note
            FROM transactions
            WHERE id = ?1
            ",
            params![transaction_id],
            |row| {
                Ok(StoredTransaction {
                    id: row.get(0)?,
                    date: row.get(1)?,
                    transaction_type: row.get(2)?,
                    from_account_id: row.get(3)?,
                    to_account_id: row.get(4)?,
                    account_id: row.get(5)?,
                    security_id: row.get(6)?,
                    quantity: row.get(7)?,
                    price: row.get(8)?,
                    fees: row.get(9)?,
                    amount: row.get(10)?,
                    note: row.get(11)?,
                })
            },
        )
        .optional()
        .map_err(|error| format!("Erreur lecture transaction {transaction_id} : {error}"))?
        .ok_or_else(|| format!("Transaction introuvable : {transaction_id}"))
}

fn latest_price_for_security(
    transaction: &rusqlite::Transaction,
    security_id: &str,
    fallback_price: f64,
) -> Result<f64, String> {
    let latest_price = transaction
        .query_row(
            "
            SELECT close_price
            FROM prices
            WHERE security_id = ?1 AND currency = 'EUR'
            ORDER BY date DESC, created_at DESC
            LIMIT 1
            ",
            params![security_id],
            |row| row.get::<_, f64>(0),
        )
        .optional()
        .map_err(|error| format!("Erreur lecture dernier cours {security_id} : {error}"))?;

    Ok(latest_price.unwrap_or(fallback_price).max(0.0))
}

fn adjust_position_quantity_and_cost(
    transaction: &rusqlite::Transaction,
    account_id: &str,
    security_id: &str,
    quantity_delta: f64,
    cost_delta: f64,
    fallback_price: f64,
) -> Result<(), String> {
    let existing_position = transaction
        .query_row(
            "
            SELECT id, quantity, average_price, current_price
            FROM positions
            WHERE account_id = ?1 AND security_id = ?2
            ",
            params![account_id, security_id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, f64>(1)?,
                    row.get::<_, f64>(2)?,
                    row.get::<_, f64>(3)?,
                ))
            },
        )
        .optional()
        .map_err(|error| format!("Erreur lecture position {security_id} : {error}"))?;

    if let Some((position_id, old_quantity, old_average_price, old_current_price)) =
        existing_position
    {
        let new_quantity = old_quantity + quantity_delta;

        if new_quantity <= 0.00000001 {
            transaction
                .execute("DELETE FROM positions WHERE id = ?1", params![position_id])
                .map_err(|error| format!("Erreur suppression position {security_id} : {error}"))?;
            return Ok(());
        }

        let old_cost = old_quantity * old_average_price;
        let new_cost = old_cost + cost_delta;
        let new_average_price = if cost_delta.abs() > 0.00000001 && new_cost > 0.0 {
            new_cost / new_quantity
        } else {
            old_average_price
        };

        let new_current_price = if old_current_price > 0.0 {
            old_current_price
        } else {
            latest_price_for_security(transaction, security_id, 0.0)?
        };

        transaction
            .execute(
                "
                UPDATE positions
                SET quantity = ?1,
                    average_price = ?2,
                    current_price = ?3,
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = ?4
                ",
                params![
                    new_quantity,
                    new_average_price,
                    new_current_price,
                    position_id
                ],
            )
            .map_err(|error| format!("Erreur mise à jour position {security_id} : {error}"))?;

        return Ok(());
    }

    if quantity_delta <= 0.0 {
        return Ok(());
    }

    let current_price = latest_price_for_security(transaction, security_id, 0.0)?;
    let average_price = if cost_delta > 0.0 {
        cost_delta / quantity_delta
    } else {
        fallback_price
    };
    let position_id = format!("pos-{account_id}-{security_id}");

    transaction
        .execute(
            "
            INSERT INTO positions (
              id,
              account_id,
              security_id,
              quantity,
              average_price,
              current_price
            )
            VALUES (?1, ?2, ?3, ?4, ?5, ?6)
            ON CONFLICT(id) DO UPDATE SET
              quantity = excluded.quantity,
              average_price = excluded.average_price,
              current_price = excluded.current_price,
              updated_at = CURRENT_TIMESTAMP
            ",
            params![
                position_id,
                account_id,
                security_id,
                quantity_delta,
                average_price,
                current_price
            ],
        )
        .map_err(|error| format!("Erreur création position {security_id} : {error}"))?;

    Ok(())
}

fn position_quantity_for_trade(
    transaction: &rusqlite::Transaction,
    account_id: &str,
    security_id: &str,
) -> Result<f64, String> {
    transaction
        .query_row(
            "
            SELECT quantity
            FROM positions
            WHERE account_id = ?1 AND security_id = ?2
            ",
            params![account_id, security_id],
            |row| row.get::<_, f64>(0),
        )
        .optional()
        .map(|quantity| quantity.unwrap_or(0.0))
        .map_err(|error| format!("Erreur lecture quantité disponible {security_id} : {error}"))
}

fn apply_stored_transaction_effect(
    transaction: &rusqlite::Transaction,
    stored: &StoredTransaction,
    sign: f64,
) -> Result<(), String> {
    match stored.transaction_type.as_str() {
        "deposit" => {
            let to_account_id = stored
                .to_account_id
                .as_deref()
                .ok_or_else(|| "Compte destination manquant pour le dépôt.".to_string())?;
            update_account_cash(transaction, to_account_id, sign * stored.amount)?;
        }
        "withdrawal" => {
            let from_account_id = stored
                .from_account_id
                .as_deref()
                .ok_or_else(|| "Compte source manquant pour le retrait.".to_string())?;
            update_account_cash(transaction, from_account_id, -sign * stored.amount)?;
        }
        "transfer" => {
            let from_account_id = stored
                .from_account_id
                .as_deref()
                .ok_or_else(|| "Compte source manquant pour le transfert.".to_string())?;
            let to_account_id = stored
                .to_account_id
                .as_deref()
                .ok_or_else(|| "Compte destination manquant pour le transfert.".to_string())?;
            update_account_cash(transaction, from_account_id, -sign * stored.amount)?;
            update_account_cash(transaction, to_account_id, sign * stored.amount)?;
        }
        "dividend" => {
            let account_id = stored
                .account_id
                .as_deref()
                .or(stored.to_account_id.as_deref())
                .ok_or_else(|| "Compte manquant pour le dividende.".to_string())?;
            update_account_cash(transaction, account_id, sign * stored.amount)?;
        }
        "fee" => {
            let account_id = stored
                .account_id
                .as_deref()
                .or(stored.from_account_id.as_deref())
                .ok_or_else(|| "Compte manquant pour les frais.".to_string())?;
            update_account_cash(transaction, account_id, -sign * stored.amount)?;
        }
        "buy" => {
            let account_id = stored
                .account_id
                .as_deref()
                .ok_or_else(|| "Compte manquant pour l'achat.".to_string())?;
            let security_id = stored
                .security_id
                .as_deref()
                .ok_or_else(|| "Actif manquant pour l'achat.".to_string())?;
            let quantity = stored
                .quantity
                .ok_or_else(|| "Quantité manquante pour l'achat.".to_string())?;
            let price = stored
                .price
                .ok_or_else(|| "Prix manquant pour l'achat.".to_string())?;
            let gross_amount = quantity * price;
            let cash_amount = gross_amount + stored.fees;

            update_account_cash(transaction, account_id, -sign * cash_amount)?;
            adjust_position_quantity_and_cost(
                transaction,
                account_id,
                security_id,
                sign * quantity,
                sign * cash_amount,
                price,
            )?;
        }
        "sell" => {
            let account_id = stored
                .account_id
                .as_deref()
                .ok_or_else(|| "Compte manquant pour la vente.".to_string())?;
            let security_id = stored
                .security_id
                .as_deref()
                .ok_or_else(|| "Actif manquant pour la vente.".to_string())?;
            let quantity = stored
                .quantity
                .ok_or_else(|| "Quantité manquante pour la vente.".to_string())?;
            let price = stored
                .price
                .ok_or_else(|| "Prix manquant pour la vente.".to_string())?;

            if sign > 0.0 {
                let available_quantity =
                    position_quantity_for_trade(transaction, account_id, security_id)?;

                if quantity > available_quantity + 0.0000001 {
                    return Err(format!(
                        "Vente impossible : quantité disponible {available_quantity:.4}, quantité demandée {quantity:.4}."
                    ));
                }
            }

            let gross_amount = quantity * price;
            let cash_amount = gross_amount - stored.fees;

            update_account_cash(transaction, account_id, sign * cash_amount)?;
            adjust_position_quantity_and_cost(
                transaction,
                account_id,
                security_id,
                -sign * quantity,
                0.0,
                price,
            )?;
        }
        "opening_position" | "opening_cash" => {
            // Lignes techniques pour expliquer l'état initial.
            // Elles ne modifient pas l'état actuel : elles servent uniquement au diagnostic/recalcul.
        }
        _ => {
            return Err(format!(
                "Type de transaction non pris en charge : {}",
                stored.transaction_type
            ))
        }
    }

    Ok(())
}

fn stored_transaction_from_update_input(
    input: UpdateTransactionInput,
) -> Result<StoredTransaction, String> {
    let transaction_type = input.transaction_type.trim().to_string();

    if input.id.trim().is_empty() {
        return Err("Identifiant de transaction obligatoire.".to_string());
    }

    if input.date.trim().is_empty() {
        return Err("La date est obligatoire.".to_string());
    }

    if !matches!(
        transaction_type.as_str(),
        "deposit" | "withdrawal" | "transfer" | "buy" | "sell" | "dividend" | "fee"
    ) {
        return Err("Type de transaction invalide.".to_string());
    }

    let fees = input.fees.unwrap_or(0.0);

    if fees < 0.0 {
        return Err("Les frais ne peuvent pas être négatifs.".to_string());
    }

    let amount = match transaction_type.as_str() {
        "deposit" | "withdrawal" | "transfer" | "dividend" | "fee" => {
            let amount = input
                .amount
                .ok_or_else(|| "Montant obligatoire.".to_string())?;
            if amount <= 0.0 {
                return Err("Le montant doit être supérieur à 0.".to_string());
            }
            amount
        }
        "buy" => {
            let quantity = input
                .quantity
                .ok_or_else(|| "Quantité obligatoire.".to_string())?;
            let price = input.price.ok_or_else(|| "Prix obligatoire.".to_string())?;
            if quantity <= 0.0 || price <= 0.0 {
                return Err("Quantité et prix doivent être supérieurs à 0.".to_string());
            }
            quantity * price + fees
        }
        "sell" => {
            let quantity = input
                .quantity
                .ok_or_else(|| "Quantité obligatoire.".to_string())?;
            let price = input.price.ok_or_else(|| "Prix obligatoire.".to_string())?;
            if quantity <= 0.0 || price <= 0.0 {
                return Err("Quantité et prix doivent être supérieurs à 0.".to_string());
            }

            let net_amount = quantity * price - fees;
            if net_amount <= 0.0 {
                return Err("Les frais ne peuvent pas dépasser le montant de la vente.".to_string());
            }

            net_amount
        }
        _ => unreachable!(),
    };

    let mut from_account_id = input
        .from_account_id
        .filter(|value| !value.trim().is_empty());
    let mut to_account_id = input.to_account_id.filter(|value| !value.trim().is_empty());
    let mut account_id = input.account_id.filter(|value| !value.trim().is_empty());
    let security_id = input.security_id.filter(|value| !value.trim().is_empty());

    match transaction_type.as_str() {
        "deposit" => {
            let destination = to_account_id
                .clone()
                .ok_or_else(|| "Compte destination obligatoire pour un dépôt.".to_string())?;
            account_id = Some(destination);
            from_account_id = None;
        }
        "withdrawal" => {
            let source = from_account_id
                .clone()
                .ok_or_else(|| "Compte source obligatoire pour un retrait.".to_string())?;
            account_id = Some(source);
            to_account_id = None;
        }
        "transfer" => {
            if from_account_id.is_none() || to_account_id.is_none() {
                return Err(
                    "Compte source et destination obligatoires pour un transfert.".to_string(),
                );
            }

            if from_account_id == to_account_id {
                return Err(
                    "Le compte source et le compte de destination doivent être différents."
                        .to_string(),
                );
            }

            account_id = None;
        }
        "dividend" => {
            let destination = account_id
                .clone()
                .or_else(|| to_account_id.clone())
                .ok_or_else(|| "Compte obligatoire pour un dividende.".to_string())?;
            account_id = Some(destination.clone());
            to_account_id = Some(destination);
            from_account_id = None;
        }
        "fee" => {
            let source = account_id
                .clone()
                .or_else(|| from_account_id.clone())
                .ok_or_else(|| "Compte obligatoire pour les frais.".to_string())?;
            account_id = Some(source.clone());
            from_account_id = Some(source);
            to_account_id = None;
        }
        "buy" | "sell" => {
            if account_id.is_none() {
                return Err("Compte obligatoire pour un achat ou une vente.".to_string());
            }

            if security_id.is_none() {
                return Err("Actif obligatoire pour un achat ou une vente.".to_string());
            }

            from_account_id = None;
            to_account_id = None;
        }
        _ => unreachable!(),
    }

    Ok(StoredTransaction {
        id: input.id.trim().to_string(),
        date: input.date,
        transaction_type,
        from_account_id,
        to_account_id,
        account_id,
        security_id,
        quantity: input.quantity,
        price: input.price,
        fees,
        amount,
        note: input.note.filter(|value| !value.trim().is_empty()),
    })
}

fn prune_import_backups(directory: &PathBuf, keep_count: usize) {
    let Ok(entries) = fs::read_dir(directory) else {
        return;
    };

    let mut backups = entries
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .filter(|path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .map(|name| name.starts_with("atlas-before-import-") && name.ends_with(".sqlite"))
                .unwrap_or(false)
        })
        .collect::<Vec<_>>();

    backups.sort_by_key(|path| {
        fs::metadata(path)
            .and_then(|metadata| metadata.modified())
            .unwrap_or(UNIX_EPOCH)
    });

    while backups.len() > keep_count {
        let oldest = backups.remove(0);
        let _ = fs::remove_file(oldest);
    }
}

fn create_import_backup() -> Result<PathBuf, String> {
    let database = database_path()?;
    let local_directory = database
        .parent()
        .ok_or_else(|| "Dossier local de la base introuvable.".to_string())?;
    let backup_directory = local_directory.join("backups");

    fs::create_dir_all(&backup_directory)
        .map_err(|error| format!("Impossible de créer le dossier de sauvegarde : {error}"))?;

    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| format!("Erreur horloge système : {error}"))?
        .as_millis();

    let backup_path = backup_directory.join(format!("atlas-before-import-{timestamp}.sqlite"));

    fs::copy(&database, &backup_path)
        .map_err(|error| format!("Impossible de sauvegarder la base avant import : {error}"))?;

    let backup_connection = Connection::open(&backup_path)
        .map_err(|error| format!("Impossible de vérifier la sauvegarde : {error}"))?;

    let integrity_result = backup_connection
        .query_row("PRAGMA quick_check;", [], |row| row.get::<_, String>(0))
        .map_err(|error| format!("Impossible de contrôler la sauvegarde : {error}"))?;

    if integrity_result.to_lowercase() != "ok" {
        let _ = fs::remove_file(&backup_path);
        return Err(format!(
            "La sauvegarde de sécurité est invalide : {integrity_result}"
        ));
    }

    drop(backup_connection);
    prune_import_backups(&backup_directory, 10);

    Ok(backup_path)
}

fn stored_transaction_from_batch_input(
    input: BatchTransactionInput,
    transaction_id: String,
) -> Result<StoredTransaction, String> {
    stored_transaction_from_update_input(UpdateTransactionInput {
        id: transaction_id,
        transaction_type: input.transaction_type,
        date: input.date,
        account_id: input.account_id,
        from_account_id: input.from_account_id,
        to_account_id: input.to_account_id,
        security_id: input.security_id,
        amount: input.amount,
        quantity: input.quantity,
        price: input.price,
        fees: input.fees,
        note: input.note,
    })
}

fn insert_stored_transaction(
    transaction: &rusqlite::Transaction,
    stored: &StoredTransaction,
) -> Result<(), String> {
    transaction
        .execute(
            "
            INSERT INTO transactions (
              id,
              date,
              type,
              from_account_id,
              to_account_id,
              account_id,
              security_id,
              quantity,
              price,
              fees,
              amount,
              note
            )
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
            ",
            params![
                &stored.id,
                &stored.date,
                &stored.transaction_type,
                stored.from_account_id.as_deref(),
                stored.to_account_id.as_deref(),
                stored.account_id.as_deref(),
                stored.security_id.as_deref(),
                stored.quantity,
                stored.price,
                stored.fees,
                stored.amount,
                stored.note.as_deref(),
            ],
        )
        .map_err(|error| format!("Erreur insertion de la transaction {} : {error}", stored.id))?;

    Ok(())
}

#[tauri::command]
fn import_transactions_batch(
    inputs: Vec<BatchTransactionInput>,
) -> Result<BatchImportResult, String> {
    if inputs.is_empty() {
        return Err("Aucune transaction à importer.".to_string());
    }

    if inputs.len() > 100_000 {
        return Err(
            "Import trop volumineux : limite fixée à 100 000 transactions par fichier.".to_string(),
        );
    }

    let import_timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| format!("Erreur horloge système : {error}"))?
        .as_nanos();

    let mut indexed_inputs = inputs.into_iter().enumerate().collect::<Vec<_>>();

    indexed_inputs.sort_by(|left, right| {
        left.1
            .date
            .cmp(&right.1.date)
            .then_with(|| left.0.cmp(&right.0))
    });

    let mut stored_transactions = Vec::with_capacity(indexed_inputs.len());

    for (sorted_index, (original_index, input)) in indexed_inputs.into_iter().enumerate() {
        let transaction_id = format!("tx-import-{import_timestamp}-{sorted_index}");

        let stored = stored_transaction_from_batch_input(input, transaction_id)
            .map_err(|error| format!("Opération {} invalide : {error}", original_index + 1))?;

        stored_transactions.push((original_index, stored));
    }

    let checkpoint_connection = open_database()?;
    let _ = checkpoint_connection.execute_batch("PRAGMA wal_checkpoint(FULL);");
    drop(checkpoint_connection);

    let backup_path = create_import_backup()?;

    let mut connection = open_database()?;
    let sqlite_transaction = connection
        .transaction()
        .map_err(|error| format!("Impossible de démarrer l'import SQLite : {error}"))?;

    for (import_position, (original_index, stored)) in stored_transactions.iter().enumerate() {
        apply_stored_transaction_effect(&sqlite_transaction, stored, 1.0).map_err(|error| {
            format!(
                "échec à l'opération {} (ordre d'import {}) : {error}",
                original_index + 1,
                import_position + 1
            )
        })?;

        insert_stored_transaction(&sqlite_transaction, stored).map_err(|error| {
            format!(
                "échec à l'opération {} (ordre d'import {}) : {error}",
                original_index + 1,
                import_position + 1
            )
        })?;
    }

    sqlite_transaction
        .commit()
        .map_err(|error| format!("Erreur validation de l'import SQLite : {error}"))?;

    Ok(BatchImportResult {
        imported_count: stored_transactions.len(),
        backup_path: backup_path.display().to_string(),
    })
}

#[tauri::command]
fn create_opening_position_adjustments() -> Result<usize, String> {
    let mut connection = open_database()?;
    let sqlite_transaction = connection
        .transaction()
        .map_err(|error| format!("Impossible de démarrer la transaction SQLite : {error}"))?;

    let rows = {
        let mut statement = sqlite_transaction
            .prepare(
                "
                SELECT
                  p.account_id,
                  p.security_id,
                  p.quantity AS current_quantity,
                  p.average_price,
                  COALESCE(j.journal_quantity, 0) AS journal_quantity,
                  a.name AS account_name,
                  s.name AS security_name
                FROM positions p
                JOIN accounts a ON a.id = p.account_id
                JOIN securities s ON s.id = p.security_id
                LEFT JOIN (
                  SELECT
                    account_id,
                    security_id,
                    SUM(
                      CASE
                        WHEN type = 'buy' THEN COALESCE(quantity, 0)
                        WHEN type = 'sell' THEN -COALESCE(quantity, 0)
                        WHEN type = 'opening_position' THEN COALESCE(quantity, 0)
                        ELSE 0
                      END
                    ) AS journal_quantity
                  FROM transactions
                  WHERE account_id IS NOT NULL
                    AND security_id IS NOT NULL
                    AND type IN ('buy', 'sell', 'opening_position')
                  GROUP BY account_id, security_id
                ) j ON j.account_id = p.account_id AND j.security_id = p.security_id
                WHERE p.quantity > 0
                ORDER BY a.name, s.name
                ",
            )
            .map_err(|error| format!("Erreur SQL ajustements d'ouverture : {error}"))?;

        let mapped_rows = statement
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, f64>(2)?,
                    row.get::<_, f64>(3)?,
                    row.get::<_, f64>(4)?,
                    row.get::<_, String>(5)?,
                    row.get::<_, String>(6)?,
                ))
            })
            .map_err(|error| format!("Erreur lecture ajustements d'ouverture : {error}"))?;

        let mut rows = Vec::new();

        for row in mapped_rows {
            rows.push(
                row.map_err(|error| format!("Erreur conversion ajustement d'ouverture : {error}"))?,
            );
        }

        rows
    };

    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|error| format!("Erreur horloge système : {error}"))?
        .as_millis();

    let mut created_count = 0usize;

    for (
        index,
        (
            account_id,
            security_id,
            current_quantity,
            average_price,
            journal_quantity,
            account_name,
            security_name,
        ),
    ) in rows.into_iter().enumerate()
    {
        let difference = current_quantity - journal_quantity;

        if difference.abs() <= 0.000001 {
            continue;
        }

        let transaction_id = format!("tx-opening-{now_ms}-{index}");
        let note = format!(
            "Ajustement d'ouverture généré depuis le diagnostic : {security_name} / {account_name}."
        );

        sqlite_transaction
            .execute(
                "
                INSERT INTO transactions (
                  id,
                  date,
                  type,
                  account_id,
                  security_id,
                  quantity,
                  price,
                  fees,
                  amount,
                  note
                )
                VALUES (?1, date('now'), 'opening_position', ?2, ?3, ?4, ?5, 0, 0, ?6)
                ",
                params![
                    transaction_id,
                    account_id,
                    security_id,
                    difference,
                    average_price,
                    note
                ],
            )
            .map_err(|error| format!("Erreur création ajustement d'ouverture : {error}"))?;

        created_count += 1;
    }

    sqlite_transaction
        .commit()
        .map_err(|error| format!("Erreur validation ajustements d'ouverture : {error}"))?;

    Ok(created_count)
}

#[tauri::command]
fn create_opening_cash_adjustments() -> Result<usize, String> {
    let mut connection = open_database()?;
    let accounts = read_accounts(&connection)?;
    let sqlite_transaction = connection
        .transaction()
        .map_err(|error| format!("Impossible de démarrer la transaction SQLite : {error}"))?;

    let mut cash_by_account = HashMap::<String, f64>::new();

    {
        let mut statement = sqlite_transaction
            .prepare(
                "
                SELECT
                  type,
                  account_id,
                  from_account_id,
                  to_account_id,
                  amount,
                  quantity,
                  price,
                  fees
                FROM transactions
                ORDER BY date, created_at
                ",
            )
            .map_err(|error| format!("Erreur SQL reconstruction cash : {error}"))?;

        let rows = statement
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, Option<String>>(1)?,
                    row.get::<_, Option<String>>(2)?,
                    row.get::<_, Option<String>>(3)?,
                    row.get::<_, f64>(4)?,
                    row.get::<_, Option<f64>>(5)?,
                    row.get::<_, Option<f64>>(6)?,
                    row.get::<_, f64>(7)?,
                ))
            })
            .map_err(|error| format!("Erreur lecture cash journal : {error}"))?;

        for row in rows {
            let (
                transaction_type,
                account_id,
                from_account_id,
                to_account_id,
                amount,
                quantity,
                price,
                fees,
            ) = row.map_err(|error| format!("Erreur conversion cash journal : {error}"))?;

            match transaction_type.as_str() {
                "deposit" => {
                    if let Some(to_account_id) = to_account_id {
                        *cash_by_account.entry(to_account_id).or_insert(0.0) += amount;
                    }
                }
                "withdrawal" => {
                    if let Some(from_account_id) = from_account_id {
                        *cash_by_account.entry(from_account_id).or_insert(0.0) -= amount;
                    }
                }
                "transfer" => {
                    if let Some(from_account_id) = from_account_id {
                        *cash_by_account.entry(from_account_id).or_insert(0.0) -= amount;
                    }

                    if let Some(to_account_id) = to_account_id {
                        *cash_by_account.entry(to_account_id).or_insert(0.0) += amount;
                    }
                }
                "buy" => {
                    if let (Some(account_id), Some(quantity), Some(price)) =
                        (account_id, quantity, price)
                    {
                        *cash_by_account.entry(account_id).or_insert(0.0) -=
                            quantity * price + fees;
                    }
                }
                "sell" => {
                    if let (Some(account_id), Some(quantity), Some(price)) =
                        (account_id, quantity, price)
                    {
                        *cash_by_account.entry(account_id).or_insert(0.0) +=
                            quantity * price - fees;
                    }
                }
                "opening_cash" => {
                    if let Some(account_id) = account_id {
                        *cash_by_account.entry(account_id).or_insert(0.0) += amount;
                    }
                }
                _ => {}
            }
        }
    }

    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| format!("Erreur horloge système : {error}"))?
        .as_millis();

    let mut created_count = 0usize;

    for (index, account) in accounts.iter().enumerate() {
        let reconstructed_cash = cash_by_account.get(&account.id).copied().unwrap_or(0.0);
        let adjustment = account.cash_balance - reconstructed_cash;

        if adjustment.abs() <= 0.01 {
            continue;
        }

        let transaction_id = format!("tx-opening-cash-{now_ms}-{index}");
        let note = format!(
            "Ajustement cash d'ouverture généré depuis le diagnostic : {}.",
            account.name
        );

        sqlite_transaction
            .execute(
                "
                INSERT INTO transactions (
                  id,
                  date,
                  type,
                  account_id,
                  fees,
                  amount,
                  note
                )
                VALUES (?1, date('now'), 'opening_cash', ?2, 0, ?3, ?4)
                ",
                params![transaction_id, account.id, adjustment, note],
            )
            .map_err(|error| format!("Erreur création ajustement cash : {error}"))?;

        created_count += 1;
    }

    sqlite_transaction
        .commit()
        .map_err(|error| format!("Erreur validation ajustements cash : {error}"))?;

    Ok(created_count)
}

#[tauri::command]
fn update_transaction(input: UpdateTransactionInput) -> Result<String, String> {
    let new_transaction = stored_transaction_from_update_input(input)?;
    let mut connection = open_database()?;
    let sqlite_transaction = connection
        .transaction()
        .map_err(|error| format!("Impossible de démarrer la transaction SQLite : {error}"))?;

    let old_transaction = read_stored_transaction(&sqlite_transaction, &new_transaction.id)?;

    apply_stored_transaction_effect(&sqlite_transaction, &old_transaction, -1.0)?;
    apply_stored_transaction_effect(&sqlite_transaction, &new_transaction, 1.0)?;

    sqlite_transaction
        .execute(
            "
            UPDATE transactions
            SET date = ?1,
                type = ?2,
                from_account_id = ?3,
                to_account_id = ?4,
                account_id = ?5,
                security_id = ?6,
                quantity = ?7,
                price = ?8,
                fees = ?9,
                amount = ?10,
                note = ?11,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?12
            ",
            params![
                new_transaction.date,
                new_transaction.transaction_type,
                new_transaction.from_account_id,
                new_transaction.to_account_id,
                new_transaction.account_id,
                new_transaction.security_id,
                new_transaction.quantity,
                new_transaction.price,
                new_transaction.fees,
                new_transaction.amount,
                new_transaction.note,
                new_transaction.id
            ],
        )
        .map_err(|error| format!("Erreur mise à jour transaction : {error}"))?;

    sqlite_transaction
        .commit()
        .map_err(|error| format!("Erreur validation SQLite : {error}"))?;

    Ok("Transaction modifiée.".to_string())
}

#[tauri::command]
fn delete_transaction(transaction_id: String) -> Result<String, String> {
    if transaction_id.trim().is_empty() {
        return Err("Identifiant de transaction obligatoire.".to_string());
    }

    let mut connection = open_database()?;
    let sqlite_transaction = connection
        .transaction()
        .map_err(|error| format!("Impossible de démarrer la transaction SQLite : {error}"))?;

    let old_transaction = read_stored_transaction(&sqlite_transaction, transaction_id.trim())?;
    apply_stored_transaction_effect(&sqlite_transaction, &old_transaction, -1.0)?;

    sqlite_transaction
        .execute(
            "DELETE FROM transactions WHERE id = ?1",
            params![transaction_id.trim()],
        )
        .map_err(|error| format!("Erreur suppression transaction : {error}"))?;

    sqlite_transaction
        .commit()
        .map_err(|error| format!("Erreur validation SQLite : {error}"))?;

    Ok("Transaction supprimée.".to_string())
}

#[tauri::command]
fn create_trade_transaction(input: NewTradeTransaction) -> Result<String, String> {
    if input.date.trim().is_empty() {
        return Err("La date est obligatoire.".to_string());
    }

    if !matches!(input.transaction_type.as_str(), "buy" | "sell") {
        return Err("Cette commande accepte uniquement achat et vente.".to_string());
    }

    if input.account_id.trim().is_empty() {
        return Err("Le compte est obligatoire.".to_string());
    }

    if input.security_id.trim().is_empty() {
        return Err("L'actif est obligatoire.".to_string());
    }

    if input.quantity <= 0.0 {
        return Err("La quantité doit être supérieure à 0.".to_string());
    }

    if input.price <= 0.0 {
        return Err("Le prix unitaire doit être supérieur à 0.".to_string());
    }

    if input.fees < 0.0 {
        return Err("Les frais ne peuvent pas être négatifs.".to_string());
    }

    let gross_amount = input.quantity * input.price;
    let mut connection = open_database()?;
    let sqlite_transaction = connection
        .transaction()
        .map_err(|error| format!("Impossible de démarrer la transaction SQLite : {error}"))?;

    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| format!("Erreur horloge système : {error}"))?
        .as_millis();

    let id = format!("tx-trade-{now}");
    let note = input.note.filter(|value| !value.trim().is_empty());

    match input.transaction_type.as_str() {
        "buy" => {
            update_account_cash(
                &sqlite_transaction,
                &input.account_id,
                -(gross_amount + input.fees),
            )?;

            let existing_position = sqlite_transaction
                .query_row(
                    "
                    SELECT id, quantity, average_price, current_price
                    FROM positions
                    WHERE account_id = ?1 AND security_id = ?2
                    ",
                    params![input.account_id, input.security_id],
                    |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, f64>(1)?,
                            row.get::<_, f64>(2)?,
                            row.get::<_, f64>(3)?,
                        ))
                    },
                )
                .optional()
                .map_err(|error| format!("Erreur recherche position : {error}"))?;

            if let Some((position_id, old_quantity, old_average_price, old_current_price)) =
                existing_position
            {
                let old_cost = old_quantity * old_average_price;
                let new_quantity = old_quantity + input.quantity;
                let new_average_price = (old_cost + gross_amount + input.fees) / new_quantity;

                // Important : le prix saisi dans une transaction d'achat est le prix d'exécution.
                // Il ne doit pas remplacer le dernier cours connu, sinon tout l'historique de la position
                // est revalorisé au prix de l'ordre et le patrimoine part en vrille.
                sqlite_transaction
                    .execute(
                        "
                        UPDATE positions
                        SET quantity = ?1,
                            average_price = ?2,
                            current_price = ?3,
                            updated_at = CURRENT_TIMESTAMP
                        WHERE id = ?4
                        ",
                        params![
                            new_quantity,
                            new_average_price,
                            old_current_price,
                            position_id
                        ],
                    )
                    .map_err(|error| format!("Erreur mise à jour position : {error}"))?;
            } else {
                let position_id = format!("pos-{now}");
                let average_price = (gross_amount + input.fees) / input.quantity;

                sqlite_transaction
                    .execute(
                        "
                        INSERT INTO positions (
                          id,
                          account_id,
                          security_id,
                          quantity,
                          average_price,
                          current_price
                        )
                        VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                        ",
                        params![
                            position_id,
                            input.account_id,
                            input.security_id,
                            input.quantity,
                            average_price,
                            input.price
                        ],
                    )
                    .map_err(|error| format!("Erreur création position : {error}"))?;
            }
        }
        "sell" => {
            let existing_position = sqlite_transaction
                .query_row(
                    "
                    SELECT id, quantity, average_price, current_price
                    FROM positions
                    WHERE account_id = ?1 AND security_id = ?2
                    ",
                    params![input.account_id, input.security_id],
                    |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, f64>(1)?,
                            row.get::<_, f64>(2)?,
                            row.get::<_, f64>(3)?,
                        ))
                    },
                )
                .optional()
                .map_err(|error| format!("Erreur recherche position : {error}"))?;

            let Some((position_id, old_quantity, old_average_price, old_current_price)) =
                existing_position
            else {
                return Err("Impossible de vendre : aucune position existante pour cet actif dans ce compte.".to_string());
            };

            if input.quantity > old_quantity + 0.0000001 {
                return Err(format!(
                    "Quantité insuffisante : position actuelle {old_quantity:.4}, vente demandée {requested:.4}.",
                    requested = input.quantity
                ));
            }

            let new_quantity = old_quantity - input.quantity;

            if new_quantity <= 0.0000001 {
                sqlite_transaction
                    .execute("DELETE FROM positions WHERE id = ?1", params![position_id])
                    .map_err(|error| format!("Erreur suppression position : {error}"))?;
            } else {
                sqlite_transaction
                    .execute(
                        "
                        UPDATE positions
                        SET quantity = ?1,
                            average_price = ?2,
                            current_price = ?3,
                            updated_at = CURRENT_TIMESTAMP
                        WHERE id = ?4
                        ",
                        params![
                            new_quantity,
                            old_average_price,
                            old_current_price,
                            position_id
                        ],
                    )
                    .map_err(|error| format!("Erreur réduction position : {error}"))?;
            }

            update_account_cash(
                &sqlite_transaction,
                &input.account_id,
                gross_amount - input.fees,
            )?;
        }
        _ => unreachable!(),
    }

    sqlite_transaction
        .execute(
            "
            INSERT INTO transactions (
              id,
              date,
              type,
              from_account_id,
              to_account_id,
              account_id,
              security_id,
              quantity,
              price,
              fees,
              amount,
              note
            )
            VALUES (?1, ?2, ?3, NULL, NULL, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
            ",
            params![
                id,
                input.date,
                input.transaction_type,
                input.account_id,
                input.security_id,
                input.quantity,
                input.price,
                input.fees,
                gross_amount,
                note
            ],
        )
        .map_err(|error| format!("Erreur insertion transaction achat/vente : {error}"))?;

    sqlite_transaction
        .commit()
        .map_err(|error| format!("Erreur validation SQLite : {error}"))?;

    Ok(id)
}

#[tauri::command]
fn create_cash_transaction(input: NewCashTransaction) -> Result<String, String> {
    if input.date.trim().is_empty() {
        return Err("La date est obligatoire.".to_string());
    }

    if input.amount <= 0.0 {
        return Err("Le montant doit être supérieur à 0.".to_string());
    }

    let transaction_type = input.transaction_type.as_str();

    if !matches!(
        transaction_type,
        "deposit" | "withdrawal" | "transfer" | "dividend" | "fee"
    ) {
        return Err(
            "Cette commande accepte dépôt, retrait, transfert, dividende et frais.".to_string(),
        );
    }

    let mut connection = open_database()?;
    let sqlite_transaction = connection
        .transaction()
        .map_err(|error| format!("Impossible de démarrer la transaction SQLite : {error}"))?;

    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| format!("Erreur horloge système : {error}"))?
        .as_millis();

    let id = format!("tx-cash-{now}");
    let note = input.note.filter(|value| !value.trim().is_empty());

    let (from_account_id, to_account_id, account_id) = match transaction_type {
        "deposit" => {
            let to_account_id = input
                .to_account_id
                .clone()
                .ok_or_else(|| "Compte de destination obligatoire pour un dépôt.".to_string())?;

            update_account_cash(&sqlite_transaction, &to_account_id, input.amount)?;

            (None, Some(to_account_id.clone()), Some(to_account_id))
        }
        "withdrawal" => {
            let from_account_id = input
                .from_account_id
                .clone()
                .ok_or_else(|| "Compte source obligatoire pour un retrait.".to_string())?;

            update_account_cash(&sqlite_transaction, &from_account_id, -input.amount)?;

            (Some(from_account_id.clone()), None, Some(from_account_id))
        }
        "transfer" => {
            let from_account_id = input
                .from_account_id
                .clone()
                .ok_or_else(|| "Compte source obligatoire pour un transfert.".to_string())?;
            let to_account_id = input.to_account_id.clone().ok_or_else(|| {
                "Compte de destination obligatoire pour un transfert.".to_string()
            })?;

            if from_account_id == to_account_id {
                return Err(
                    "Le compte source et le compte de destination doivent être différents."
                        .to_string(),
                );
            }

            update_account_cash(&sqlite_transaction, &from_account_id, -input.amount)?;
            update_account_cash(&sqlite_transaction, &to_account_id, input.amount)?;

            (Some(from_account_id), Some(to_account_id), None)
        }
        "dividend" => {
            let account_id = input
                .to_account_id
                .clone()
                .or_else(|| input.from_account_id.clone())
                .ok_or_else(|| "Compte obligatoire pour un dividende.".to_string())?;

            update_account_cash(&sqlite_transaction, &account_id, input.amount)?;

            (None, Some(account_id.clone()), Some(account_id))
        }
        "fee" => {
            let account_id = input
                .from_account_id
                .clone()
                .or_else(|| input.to_account_id.clone())
                .ok_or_else(|| "Compte obligatoire pour les frais.".to_string())?;

            update_account_cash(&sqlite_transaction, &account_id, -input.amount)?;

            (Some(account_id.clone()), None, Some(account_id))
        }
        _ => unreachable!(),
    };

    let security_id = match transaction_type {
        "dividend" | "fee" => input.security_id.filter(|value| !value.trim().is_empty()),
        _ => None,
    };

    sqlite_transaction
        .execute(
            "
            INSERT INTO transactions (
              id,
              date,
              type,
              from_account_id,
              to_account_id,
              account_id,
              security_id,
              quantity,
              price,
              fees,
              amount,
              note
            )
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, NULL, NULL, 0, ?8, ?9)
            ",
            params![
                id,
                input.date,
                transaction_type,
                from_account_id,
                to_account_id,
                account_id,
                security_id,
                input.amount,
                note
            ],
        )
        .map_err(|error| format!("Erreur insertion transaction : {error}"))?;

    sqlite_transaction
        .commit()
        .map_err(|error| format!("Erreur validation SQLite : {error}"))?;

    Ok(id)
}

fn atlas_download_directory() -> Result<PathBuf, String> {
    #[cfg(target_os = "linux")]
    {
        if let Ok(output) = Command::new("xdg-user-dir").arg("DOWNLOAD").output() {
            if output.status.success() {
                let directory = String::from_utf8_lossy(&output.stdout).trim().to_string();

                if !directory.is_empty() {
                    let path = PathBuf::from(directory);

                    fs::create_dir_all(&path).map_err(|error| {
                        format!("Impossible de créer le dossier de téléchargement : {error}")
                    })?;

                    return Ok(path);
                }
            }
        }
    }

    let home = env::var("HOME")
        .or_else(|_| env::var("USERPROFILE"))
        .map(PathBuf::from)
        .map_err(|_| "Impossible de trouver le dossier personnel.".to_string())?;

    let candidates = [home.join("Downloads"), home.join("Téléchargements")];

    for candidate in candidates {
        if candidate.exists() {
            return Ok(candidate);
        }
    }

    let fallback = home.join("Downloads");

    fs::create_dir_all(&fallback)
        .map_err(|error| format!("Impossible de créer le dossier Downloads : {error}"))?;

    Ok(fallback)
}

fn sanitize_csv_filename(filename: &str) -> String {
    let raw_name = PathBuf::from(filename.trim())
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("atlas-export.csv")
        .to_string();

    let mut sanitized = raw_name
        .chars()
        .map(|character| {
            if character.is_ascii_alphanumeric() || matches!(character, '-' | '_' | '.') {
                character
            } else {
                '_'
            }
        })
        .collect::<String>();

    if sanitized.is_empty() {
        sanitized = "atlas-export.csv".to_string();
    }

    if !sanitized.to_ascii_lowercase().ends_with(".csv") {
        sanitized.push_str(".csv");
    }

    sanitized
}

fn unique_csv_export_path(directory: &PathBuf, filename: &str) -> PathBuf {
    let first_path = directory.join(filename);

    if !first_path.exists() {
        return first_path;
    }

    let stem = filename
        .strip_suffix(".csv")
        .or_else(|| filename.strip_suffix(".CSV"))
        .unwrap_or(filename);

    for index in 2..=9999 {
        let candidate = directory.join(format!("{stem}-{index}.csv"));

        if !candidate.exists() {
            return candidate;
        }
    }

    directory.join(format!(
        "{stem}-{}.csv",
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|duration| duration.as_millis())
            .unwrap_or(0)
    ))
}

#[tauri::command]
fn save_csv_file(filename: String, content: String) -> Result<String, String> {
    let directory = atlas_download_directory()?;
    let safe_filename = sanitize_csv_filename(&filename);
    let path = unique_csv_export_path(&directory, &safe_filename);

    let csv_content = if content.starts_with('\u{feff}') {
        content
    } else {
        format!("\u{feff}{content}")
    };

    fs::write(&path, csv_content.as_bytes())
        .map_err(|error| format!("Impossible d’enregistrer le CSV : {error}"))?;

    Ok(path.display().to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            mobile_sync::start(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            mobile_sync::atlas_mobile_sync_status,
            mobile_sync::atlas_mobile_sync_configure,
            mobile_sync::atlas_mobile_sync_run,
            mobile_sync::atlas_mobile_pairing,
            get_accounts,
            create_account,
            update_account,
            get_portfolio_overview,
            get_dashboard_data,
            get_scoped_dashboard_data,
            get_transactions,
            get_securities,
            get_positions_page,
            update_open_position_prices,
            backfill_portfolio_history,
            get_usd_eur_rate,
            get_personal_vehicles,
            save_personal_vehicle,
            delete_personal_vehicle,
            set_personal_vehicle_inclusion,
            get_personal_properties,
            save_personal_property,
            set_personal_property_inclusion,
            delete_personal_property,
            get_budget_state,
            save_budget_state,
            get_budget_link,
            set_budget_link,
            sync_budget_link,
            create_security,
            search_online_assets,
            lookup_online_asset_history,
            lookup_online_asset_quote,
            create_security_from_online_result,
            create_cash_transaction,
            create_trade_transaction,
            import_transactions_batch,
            update_transaction,
            delete_transaction,
            create_opening_position_adjustments,
            create_opening_cash_adjustments,
            save_csv_file,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod signature_history_tests {
    use super::*;
    #[test]
    fn yahoo_history_keeps_true_ohlc_and_missing_values_separate() {
        let quote = serde_json::json!({
            "open":[10.0, null, 12.0], "high":[12.0, 13.0, 14.0],
            "low":[9.0, 10.0, 11.0], "close":[11.0, 12.0, null]
        });
        let dates = vec![Value::from(1i64), Value::from(2i64), Value::from(3i64)];
        let points = read_yahoo_history_points(&dates, &quote);
        assert_eq!(points.len(), 2);
        let first = &points[0];
        assert_eq!((first.timestamp, first.open, first.high, first.low, first.close),
            (1, Some(10.0), Some(12.0), Some(9.0), 11.0));
        assert_eq!(points[1].open, None);
    }

    #[test]
    fn personal_property_roundtrip_is_independent_from_vehicles() {
        let c = Connection::open_in_memory().unwrap();
        ensure_personal_vehicles(&c).unwrap();
        ensure_personal_properties(&c).unwrap();
        assert!(read_personal_properties(&c).unwrap().is_empty());
        write_personal_vehicle(&c, None, PersonalVehicleInput {
            name: "Véhicule test".into(), purchase_cents: None, estimated_cents: 340_000,
        }).unwrap();
        let input = |mortgage_cents| PersonalPropertyInput {
            name: "  Maison test  ".into(), estimated_cents: 21_500_001, mortgage_cents,
        };
        write_personal_property(&c, None, input(14_000_000)).unwrap();
        let entry = read_personal_properties(&c).unwrap().pop().unwrap();
        assert_eq!(entry.input.name, "Maison test");
        assert!(entry.include_in_net_worth);
        let id = entry.id;
        check_property_change(c.execute("UPDATE personal_properties SET include_in_net_worth=0 WHERE id=?1", [id])).unwrap();
        write_personal_property(&c, Some(id), input(22_000_000)).unwrap();
        let updated = read_personal_properties(&c).unwrap().pop().unwrap();
        assert_eq!(updated.input.mortgage_cents, 22_000_000);
        assert!(!updated.include_in_net_worth);
        assert!(write_personal_property(&c, Some(id), input(-1)).is_err());
        assert!(write_personal_property(&c, Some(id + 1), input(0)).is_err());
        check_property_change(c.execute("DELETE FROM personal_properties WHERE id=?1", [id])).unwrap();
        assert!(read_personal_properties(&c).unwrap().is_empty());
        assert_eq!(read_personal_vehicles(&c).unwrap()[0].estimated_cents, 340_000);
    }

    #[test]
    fn personal_vehicles_create_revalue_remove_without_ledger_entries() {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(INITIAL_SCHEMA).unwrap();
        c.execute("INSERT INTO accounts(id,name,type,cash_balance) VALUES('a','Livret','livret_a',1500)", []).unwrap();
        let db_changes = |sql: &str| c.query_row(sql, [], |r| r.get::<_, i64>(0)).unwrap();
        let cash = || c.query_row("SELECT cash_balance FROM accounts WHERE id='a'", [], |r| r.get::<_, f64>(0)).unwrap();
        let account_before = cash();
        let tx_before = db_changes("SELECT COUNT(*) FROM transactions");
        ensure_personal_vehicles(&c).unwrap();
        assert!(read_personal_vehicles(&c).unwrap().is_empty());
        let input = |estimated_cents| PersonalVehicleInput {
            name: "  Voiture de test  ".into(), purchase_cents: Some(525_000), estimated_cents,
        };
        write_personal_vehicle(&c, None, input(351_259)).unwrap();
        let entries = read_personal_vehicles(&c).unwrap();
        let id = entries[0].id;
        assert_eq!(entries[0].name, "Voiture de test");
        assert_eq!(entries[0].purchase_cents, Some(525_000));
        assert_eq!(entries[0].estimated_cents, 351_259);
        assert_eq!(entries[0].valued_on.len(), 10);
        assert!(entries[0].include_in_net_worth);
        write_personal_vehicle_inclusion(&c, id, false).unwrap();
        let excluded = read_personal_vehicles(&c).unwrap();
        assert!(!excluded[0].include_in_net_worth);
        assert_eq!(excluded[0].estimated_cents, 351_259);
        assert_eq!(excluded[0].valued_on, entries[0].valued_on);
        assert!(write_personal_vehicle(&c, Some(id), input(-2)).is_err());
        write_personal_vehicle(&c, Some(id), input(275_000)).unwrap();
        let updated = read_personal_vehicles(&c).unwrap();
        assert_eq!(updated[0].estimated_cents, 275_000);
        assert!(!updated[0].include_in_net_worth);
        write_personal_vehicle_inclusion(&c, id, true).unwrap();
        assert!(read_personal_vehicles(&c).unwrap()[0].include_in_net_worth);
        assert!(write_personal_vehicle_inclusion(&c, id + 1, false).is_err());
        assert_eq!(cash(), account_before);
        assert_eq!(db_changes("SELECT COUNT(*) FROM transactions"), tx_before);
        remove_personal_vehicle(&c, id).unwrap();
        assert!(read_personal_vehicles(&c).unwrap().is_empty());
        assert!(write_personal_vehicle(&c, Some(id), input(1000)).is_err());
    }

    #[test]
    fn budget_link_only_new_rows_and_idempotent_transfer() {
        let mut c=Connection::open_in_memory().unwrap();
        c.execute_batch(INITIAL_SCHEMA).unwrap();
        c.execute_batch("INSERT INTO accounts(id,name,type,cash_balance) VALUES('c','Current','current_account',1000),('l','Savings','livret_a',500),('p','PEA','pea',100);").unwrap();
        let mk=|ops:Vec<Value>|serde_json::json!({"version":1,"operations":ops,"rules":[],"merchants":[],"categories":[],"imports":[]});
        let old=serde_json::json!({"id":"old","account":"Bank","date":"2025-01-01","amountCents":-10000,"counterparty":"Livret A"});
        save_budget_to(&c,mk(vec![old.clone()])).unwrap();
        let l=configure_budget_link(&c,"Bank".into(),"c".into(),"l".into(),"2025-01-01".into()).unwrap();
        assert_eq!(budget_pending(&c,&l).unwrap().0.count,0);
        let outgoing=serde_json::json!({"id":"out","account":"Bank","date":"2025-01-02","amountCents":-20000,"counterparty":"Livret A"});
        let incoming=serde_json::json!({"id":"in","account":"Bank","date":"2025-01-03","amountCents":5000,"detail":"VIREMENT LIVRET A"});
        let external=serde_json::json!({"id":"ext","account":"Bank","date":"2025-01-03","amountCents":-1000});
        save_budget_to(&c,mk(vec![old,outgoing,incoming,external])).unwrap();
        let p=budget_pending(&c,&l).unwrap().0;
        assert_eq!((p.count,p.current_delta,p.savings_delta),(3,-16000,15000));
        {let tx=c.transaction().unwrap();assert_eq!(apply_budget_sync(&tx,p.ids,p.current_delta,p.savings_delta).unwrap(),3);tx.commit().unwrap();}
        assert_eq!(bank_balance(&c,"c","current_account").unwrap(),84000);
        assert_eq!(bank_balance(&c,"l","livret_a").unwrap(),65000);
        let l=read_budget_link(&c).unwrap().unwrap();
        assert_eq!(budget_pending(&c,&l).unwrap().0.count,0);
        assert_eq!(c.query_row("SELECT cash_balance FROM accounts WHERE id='p'",[],|r|r.get::<_,f64>(0)).unwrap(),100.0);
        c.execute("UPDATE accounts SET cash_balance=cash_balance+1 WHERE id='c'",[]).unwrap();
        assert!(budget_pending(&c,&l).unwrap().0.blocked.is_some());
    }


    #[test]
    fn budget_storage_round_trip_and_invalid_update_preserve_investment_ledger() {
        let c=Connection::open_in_memory().unwrap();
        c.execute_batch(INITIAL_SCHEMA).unwrap();
        c.execute_batch("INSERT INTO accounts(id,name,type,cash_balance) VALUES('test','Test','pea',123);").unwrap();
        assert!(load_budget_from(&c).unwrap().is_none());
        let state=serde_json::json!({"version":1,"operations":[{"id":"test","amountCents":-1250}],"rules":[],"merchants":[],"categories":[],"imports":[]});
        save_budget_to(&c,state.clone()).unwrap();
        assert_eq!(load_budget_from(&c).unwrap(),Some(state.clone()));
        assert!(save_budget_to(&c,serde_json::json!({"version":2})).is_err());
        assert_eq!(load_budget_from(&c).unwrap(),Some(state));
        let balance:f64=c.query_row("SELECT cash_balance FROM accounts WHERE id='test'",[],|r|r.get(0)).unwrap();
        assert_eq!(balance,123.0);
        let count:i64=c.query_row("SELECT COUNT(*) FROM transactions",[],|r|r.get(0)).unwrap();
        assert_eq!(count,0);
    }

    #[test]
    fn history_recovers_quotes_without_overwriting_saved_snapshots() {
        let c=Connection::open_in_memory().unwrap();
        c.execute_batch(INITIAL_SCHEMA).unwrap();
        c.execute_batch("
          INSERT INTO accounts(id,name,type,cash_balance) VALUES('pea','PEA','pea',0);
          INSERT INTO securities(id,name,ticker,asset_class) VALUES('s','Test','T','Actions');
          INSERT INTO positions(id,account_id,security_id,quantity,average_price,current_price) VALUES('p','pea','s',1,100,120);
          INSERT INTO transactions(id,date,type,to_account_id,amount) VALUES('d','2025-01-01','deposit','pea',100);
          INSERT INTO transactions(id,date,type,account_id,security_id,quantity,price,amount) VALUES('b','2025-01-01','buy','pea','s',1,100,100);
          INSERT INTO prices(security_id,date,close_price) VALUES('s','2025-01-01',100),('s','2025-02-01',110),('s','2025-03-01',120);
        ").unwrap();
        let ids=std::collections::HashSet::from(["pea".to_string()]);
        let mut saved=vec![DashboardSnapshot{date:"2025-01-01".into(),total_value:101.0,invested_capital:Some(100.0),performance_amount:Some(1.0),performance_percent:Some(1.0),reconstructed:false}];
        fill_missing_history(&c,&ids,&mut saved);
        assert_eq!(saved[0].total_value,101.0);
        let recovered=saved.iter().find(|p|p.date=="2025-02-01").unwrap();
        assert_eq!(recovered.total_value,110.0);
        assert!(recovered.reconstructed);
        assert!(saved.iter().any(|p|p.date=="2025-02-02"));
        assert!(!saved.iter().any(|p|p.date=="2025-02-10"));
        c.execute("UPDATE accounts SET cash_balance=50",[]).unwrap();
        assert!(reconstructed_history(&c,&ids).unwrap().is_empty());
    }

    #[test]
    fn fx_uses_previous_fixing_only_and_excludes_legacy_raw_quotes() {
        let rates=std::collections::BTreeMap::from([("2025-01-03".to_string(),0.9),("2025-01-06".to_string(),0.8)]);
        assert!((historical_fx_rate(&rates,"2025-01-05").unwrap().rate-0.9).abs()<1e-8);
        assert!(historical_fx_rate(&rates,"2025-01-02").is_none());
        assert!(historical_fx_rate(&rates,"2025-01-11").is_none());
        let c=Connection::open_in_memory().unwrap();
        c.execute_batch(INITIAL_SCHEMA).unwrap();
        c.execute_batch("
          INSERT INTO accounts(id,name,type,cash_balance) VALUES('a','Test','cto',0);
          INSERT INTO securities(id,name,ticker,asset_class,currency) VALUES('s','Test','TEST','Actions','USD');
          INSERT INTO positions(id,account_id,security_id,quantity,average_price,current_price) VALUES('p','a','s',1,90,90);
          INSERT INTO transactions(id,date,type,to_account_id,amount) VALUES('d','2025-01-03','deposit','a',90);
          INSERT INTO transactions(id,date,type,account_id,security_id,quantity,price,amount) VALUES('b','2025-01-03','buy','a','s',1,90,90);
          INSERT INTO prices(security_id,date,close_price,currency,source) VALUES('s','2025-01-03',100,'USD','yahoo'),('s','2025-01-03',90,'EUR','yahoo_history_fx');
        ").unwrap();
        let ids=std::collections::HashSet::from(["a".to_string()]);
        let mut saved=vec![DashboardSnapshot{date:"2025-01-03".into(),total_value:100.0,invested_capital:Some(90.0),performance_amount:Some(10.0),performance_percent:Some(11.1),reconstructed:false}];
        fill_missing_history(&c,&ids,&mut saved);
        assert_eq!(saved[0].total_value,90.0);
        assert!(saved[0].reconstructed);
        let price:f64=c.query_row("SELECT price FROM transactions WHERE id='b'",[],|r|r.get(0)).unwrap();
        assert_eq!(price,90.0);
        let raw:f64=c.query_row("SELECT close_price FROM prices WHERE currency='USD'",[],|r|r.get(0)).unwrap();
        assert_eq!(raw,100.0);
    }
}

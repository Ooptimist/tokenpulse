use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformConfig {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    pub path: String,
    pub default_path: String,
    pub include_sqlite_history: bool,
    pub accent_color: String,
    pub description: String,
}

fn default_theme() -> String {
    "system".to_string()
}

fn default_close_behavior() -> String {
    "ask".to_string()
}

fn default_floating_opacity() -> f64 {
    0.25
}

fn default_floating_auto_dock() -> bool {
    true
}

fn default_appearance_style() -> String {
    "minimal".to_string()
}

fn default_frost_intensity() -> u32 {
    60
}

fn default_workbuddy_monthly_credit_limit() -> f64 {
    0.0
}

fn default_floating_card_max_height() -> u32 {
    520
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    pub platforms: Vec<PlatformConfig>,
    pub auto_refresh_secs: u64,
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default = "default_close_behavior")]
    pub close_behavior: String,
    #[serde(default = "default_floating_opacity")]
    pub floating_opacity: f64,
    #[serde(default = "default_floating_auto_dock")]
    pub floating_auto_dock: bool,
    #[serde(default = "default_appearance_style")]
    pub appearance_style: String,
    #[serde(default = "default_frost_intensity")]
    pub frost_intensity: u32,
    #[serde(default = "default_workbuddy_monthly_credit_limit")]
    pub workbuddy_monthly_credit_limit: f64,
    #[serde(default)]
    pub floating_quota_platforms: Option<Vec<String>>,
    #[serde(default = "default_floating_card_max_height")]
    pub floating_card_max_height: u32,
    #[serde(default)]
    pub window_width: Option<f64>,
    #[serde(default)]
    pub window_height: Option<f64>,
    #[serde(default)]
    pub window_maximized: bool,
}

impl AppConfig {
    pub fn default_with_home() -> Self {
        let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
        let codex_path = home.join(".codex").to_string_lossy().to_string();
        let ag_path = home
            .join(".gemini")
            .join("antigravity")
            .join("brain")
            .to_string_lossy()
            .to_string();
        let wb_path = home.join(".workbuddy").to_string_lossy().to_string();
        let dsh_path = home.join(".dsh").to_string_lossy().to_string();

        Self {
            auto_refresh_secs: 60,
            theme: default_theme(),
            close_behavior: default_close_behavior(),
            floating_opacity: default_floating_opacity(),
            floating_auto_dock: default_floating_auto_dock(),
            appearance_style: default_appearance_style(),
            frost_intensity: default_frost_intensity(),
            workbuddy_monthly_credit_limit: default_workbuddy_monthly_credit_limit(),
            floating_quota_platforms: None,
            floating_card_max_height: default_floating_card_max_height(),
            window_width: None,
            window_height: None,
            window_maximized: false,
            platforms: vec![
                PlatformConfig {
                    id: "codex".to_string(),
                    name: "Codex".to_string(),
                    enabled: true,
                    path: codex_path.clone(),
                    default_path: codex_path,
                    include_sqlite_history: true,
                    accent_color: "#3b82f6".to_string(),
                    description: "OpenAI Codex 本地会话日志 (sessions/*.jsonl / .jsonl.zst) 与历史库 (state_5.sqlite)"
                        .to_string(),
                },
                PlatformConfig {
                    id: "antigravity".to_string(),
                    name: "Antigravity".to_string(),
                    enabled: true,
                    path: ag_path.clone(),
                    default_path: ag_path,
                    include_sqlite_history: false,
                    accent_color: "#8b5cf6".to_string(),
                    description: "Google Antigravity 对话转录日志 (brain/**/transcript.jsonl)"
                        .to_string(),
                },
                PlatformConfig {
                    id: "workbuddy".to_string(),
                    name: "WorkBuddy".to_string(),
                    enabled: true,
                    path: wb_path.clone(),
                    default_path: wb_path,
                    include_sqlite_history: false,
                    accent_color: "#10b981".to_string(),
                    description: "腾讯 WorkBuddy 项目会话及子代理日志 (projects/**/*.jsonl)"
                        .to_string(),
                },
                PlatformConfig {
                    id: "deepseek_harness".to_string(),
                    name: "DeepSeek Harness".to_string(),
                    enabled: true,
                    path: dsh_path.clone(),
                    default_path: dsh_path,
                    include_sqlite_history: false,
                    accent_color: "#f59e0b".to_string(),
                    description: "DeepSeek Harness 计费账本 (storages/cost-meter/ledger.json) 与实时调用日志"
                        .to_string(),
                },
            ],
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TokenCounts {
    pub input_tokens: u64,
    pub cache_read_tokens: u64,
    pub output_tokens: u64,
    pub total_tokens: u64,
    pub turns: u64,
}

impl TokenCounts {
    pub fn add_record(&mut self, input: u64, cache_read: u64, output: u64, turns: u64) {
        self.input_tokens = self.input_tokens.saturating_add(input);
        self.cache_read_tokens = self.cache_read_tokens.saturating_add(cache_read);
        self.output_tokens = self.output_tokens.saturating_add(output);
        self.total_tokens = self
            .total_tokens
            .saturating_add(input.saturating_add(cache_read).saturating_add(output));
        self.turns = self.turns.saturating_add(turns);
    }

    pub fn merge(&mut self, other: &TokenCounts) {
        self.input_tokens = self.input_tokens.saturating_add(other.input_tokens);
        self.cache_read_tokens = self.cache_read_tokens.saturating_add(other.cache_read_tokens);
        self.output_tokens = self.output_tokens.saturating_add(other.output_tokens);
        self.total_tokens = self.total_tokens.saturating_add(other.total_tokens);
        self.turns = self.turns.saturating_add(other.turns);
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct FileAggregate {
    /// YYYY-MM-DD -> TokenCounts
    pub by_date: HashMap<String, TokenCounts>,
    /// model name -> TokenCounts
    pub by_model: HashMap<String, TokenCounts>,
    /// Optional session IDs discovered inside the file (for SQLite dedup)
    #[serde(default)]
    pub session_ids: Vec<String>,
}

impl FileAggregate {
    pub fn record(&mut self, date: &str, model: &str, input: u64, cache_read: u64, output: u64) {
        let total = input.saturating_add(cache_read).saturating_add(output);
        if total == 0 {
            return;
        }
        self.by_date
            .entry(date.to_string())
            .or_default()
            .add_record(input, cache_read, output, 1);
        self.by_model
            .entry(model.to_string())
            .or_default()
            .add_record(input, cache_read, output, 1);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DailyPlatformRow {
    pub date: String,
    pub platform: String,
    pub input_tokens: u64,
    pub cache_read_tokens: u64,
    pub output_tokens: u64,
    pub total_tokens: u64,
    pub turns: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelUsageRow {
    pub platform: String,
    pub model: String,
    pub input_tokens: u64,
    pub cache_read_tokens: u64,
    pub output_tokens: u64,
    pub total_tokens: u64,
    pub turns: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformSummary {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    pub path: String,
    pub path_exists: bool,
    pub accent_color: String,
    pub files_scanned: usize,
    pub total: TokenCounts,
    pub today_tokens: u64,
    pub last_7d_tokens: u64,
    pub this_month_tokens: u64,
    pub last_active_date: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardPayload {
    pub generated_at: String,
    pub scan_duration_ms: u64,
    pub available_years: Vec<i32>,
    pub platforms: Vec<PlatformSummary>,
    pub daily: Vec<DailyPlatformRow>,
    pub models: Vec<ModelUsageRow>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuotaSparkPoint {
    pub label: String,
    pub value: f64,
    pub display_value: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuotaWindowItem {
    pub id: String,
    pub group: Option<String>,
    pub label: String,
    /// Remaining percentage (0.0..=100.0), None if metric is an absolute counter without a cap
    pub remaining_percent: Option<f64>,
    /// Visual gauge percentage (0.0..=100.0) for graphical ring/bar display
    pub visual_percent: Option<f64>,
    /// "ring" | "bar" | "none"
    pub visual_style: String,
    /// Human-readable primary value (e.g. "剩余 58%", "¥14.11", "4,185 积分")
    pub display_value: String,
    /// Secondary detail (e.g. "5天 14小时 后重置", "已重置", "近 5 小时消耗")
    pub sub_label: String,
    /// Unix timestamp in seconds when this quota window resets
    pub resets_at: Option<i64>,
    /// "ok" | "warn" | "critical" | "neutral"
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuotaExtraMetric {
    pub label: String,
    pub value: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformQuotaCard {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    pub accent_color: String,
    pub plan_badge: String,
    /// "live_cli" | "local_snapshot" | "local_ledger" | "local_estimate" | "unavailable"
    pub source_kind: String,
    pub source_label: String,
    pub updated_at: Option<String>,
    pub windows: Vec<QuotaWindowItem>,
    pub extras: Vec<QuotaExtraMetric>,
    pub sparkline_title: Option<String>,
    pub sparkline: Vec<QuotaSparkPoint>,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuotasPayload {
    pub generated_at: String,
    pub fetch_duration_ms: u64,
    pub platforms: Vec<PlatformQuotaCard>,
}

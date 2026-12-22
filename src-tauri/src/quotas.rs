use crate::models::{
    AppConfig, PlatformConfig, PlatformQuotaCard, QuotaExtraMetric, QuotaSparkPoint,
    QuotaWindowItem, QuotasPayload,
};
use chrono::{DateTime, Duration, Local, TimeZone, Utc};
use rusqlite::{Connection, OpenFlags};
use serde_json::Value;
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use walkdir::WalkDir;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

pub fn fetch_all_quotas(cfg: &AppConfig) -> QuotasPayload {
    let started = Instant::now();
    let mut cards: Vec<PlatformQuotaCard> = Vec::new();

    for pcfg in &cfg.platforms {
        if !pcfg.enabled {
            continue;
        }
        let card = match pcfg.id.as_str() {
            "codex" => fetch_codex_quota(pcfg),
            "antigravity" => fetch_antigravity_quota(pcfg),
            "deepseek_harness" => fetch_deepseek_harness_quota(pcfg),
            "workbuddy" => fetch_workbuddy_quota(pcfg, cfg.workbuddy_monthly_credit_limit),
            _ => PlatformQuotaCard {
                id: pcfg.id.clone(),
                name: pcfg.name.clone(),
                enabled: pcfg.enabled,
                accent_color: pcfg.accent_color.clone(),
                plan_badge: "未知".to_string(),
                source_kind: "unavailable".to_string(),
                source_label: "暂不支持".to_string(),
                updated_at: None,
                windows: vec![],
                extras: vec![],
                sparkline_title: None,
                sparkline: vec![],
                note: None,
            },
        };
        cards.push(card);
    }

    QuotasPayload {
        generated_at: Local::now().format("%Y-%m-%d %H:%M:%S").to_string(),
        fetch_duration_ms: started.elapsed().as_millis() as u64,
        platforms: cards,
    }
}

fn status_for_remaining(rem: f64) -> String {
    if rem <= 15.0 {
        "critical".to_string()
    } else if rem <= 35.0 {
        "warn".to_string()
    } else {
        "ok".to_string()
    }
}

fn format_reset_countdown(resets_at: Option<i64>, now_secs: i64) -> String {
    let Some(ts) = resets_at else {
        return "重置时间未知".to_string();
    };
    if ts <= now_secs {
        return "已重置".to_string();
    }
    let diff = ts - now_secs;
    let days = diff / 86_400;
    let hours = (diff % 86_400) / 3_600;
    let mins = (diff % 3_600) / 60;
    if days > 0 {
        format!("{days}天 {hours}小时 后重置")
    } else if hours > 0 {
        format!("{hours}小时 {mins}分钟 后重置")
    } else {
        format!("{}分钟 后重置", mins.max(1))
    }
}

fn format_compact_num(v: u64) -> String {
    if v >= 1_000_000_000 {
        format!("{:.2}B", v as f64 / 1_000_000_000.0)
    } else if v >= 1_000_000 {
        format!("{:.2}M", v as f64 / 1_000_000.0)
    } else if v >= 1_000 {
        format!("{:.1}K", v as f64 / 1_000.0)
    } else {
        v.to_string()
    }
}

// ============================================================================
// 1. Codex Quota (from latest ~/.codex/sessions/**/*.jsonl `rate_limits`)
// ============================================================================
fn fetch_codex_quota(cfg: &PlatformConfig) -> PlatformQuotaCard {
    let root = PathBuf::from(&cfg.path);
    let sessions_dir = root.join("sessions");
    let search_dir = if sessions_dir.exists() {
        sessions_dir
    } else {
        root
    };

    let mut jsonl_files: Vec<(PathBuf, u64)> = Vec::new();
    if search_dir.exists() {
        for entry in WalkDir::new(&search_dir).into_iter().filter_map(Result::ok) {
            if entry.file_type().is_file() {
                let p = entry.path();
                if p.extension()
                    .and_then(|e| e.to_str())
                    .map(|e| e.eq_ignore_ascii_case("jsonl"))
                    .unwrap_or(false)
                {
                    let mtime = entry
                        .metadata()
                        .ok()
                        .and_then(|m| m.modified().ok())
                        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                        .map(|d| d.as_secs())
                        .unwrap_or(0);
                    jsonl_files.push((p.to_path_buf(), mtime));
                }
            }
        }
    }

    jsonl_files.sort_by(|a, b| b.1.cmp(&a.1));

    let mut latest_rl: Option<(Option<String>, Value)> = None;
    for (fp, _) in jsonl_files.iter().take(6) {
        if let Some(found) = extract_latest_codex_rate_limits(fp) {
            latest_rl = Some(found);
            break;
        }
    }

    let Some((ts_str, rl)) = latest_rl else {
        return PlatformQuotaCard {
            id: cfg.id.clone(),
            name: cfg.name.clone(),
            enabled: cfg.enabled,
            accent_color: cfg.accent_color.clone(),
            plan_badge: "未检测到限额快照".to_string(),
            source_kind: "unavailable".to_string(),
            source_label: "本地会话日志".to_string(),
            updated_at: None,
            windows: vec![],
            extras: vec![],
            sparkline_title: None,
            sparkline: vec![],
            note: Some("在 Codex 发起一次对话后，本地会话日志会自动记录最新的 5 小时与每周限额。".to_string()),
        };
    };

    let now_secs = Utc::now().timestamp();
    let plan_raw = rl
        .get("plan_type")
        .and_then(|v| v.as_str())
        .unwrap_or("unknown");
    let plan_badge = match plan_raw.to_ascii_lowercase().as_str() {
        "plus" => "Plus 套餐".to_string(),
        "pro" => "Pro 套餐".to_string(),
        "team" => "Team 套餐".to_string(),
        "enterprise" => "Enterprise 套餐".to_string(),
        "free" => "Free 套餐".to_string(),
        other => format!("{} 套餐", other),
    };

    let mut windows: Vec<QuotaWindowItem> = Vec::new();
    for (key, default_label) in [("primary", "5 小时用量上限"), ("secondary", "每周限额")] {
        if let Some(win) = rl.get(key).filter(|v| v.is_object()) {
            let used_pct = win
                .get("used_percent")
                .and_then(|v| v.as_f64())
                .unwrap_or(0.0);
            let window_mins = win
                .get("window_minutes")
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            let resets_at = win.get("resets_at").and_then(|v| v.as_i64());

            let label = if window_mins == 300 {
                "5 小时用量上限".to_string()
            } else if window_mins == 10080 {
                "每周限额".to_string()
            } else if window_mins >= 1440 {
                format!("{} 天限额", window_mins / 1440)
            } else if window_mins >= 60 {
                format!("{} 小时用量上限", window_mins / 60)
            } else {
                default_label.to_string()
            };

            let is_reset = resets_at.map(|ts| ts <= now_secs).unwrap_or(false);
            let remaining = if is_reset {
                100.0
            } else {
                (100.0 - used_pct).clamp(0.0, 100.0)
            };

            let sub_label = if is_reset {
                "周期已刷新 · 满额可用".to_string()
            } else {
                format_reset_countdown(resets_at, now_secs)
            };

            windows.push(QuotaWindowItem {
                id: format!("codex-{key}"),
                group: None,
                label,
                remaining_percent: Some(remaining),
                visual_percent: Some(remaining),
                visual_style: "ring".to_string(),
                display_value: format!("剩余 {:.0}%", remaining.round()),
                sub_label,
                resets_at: if is_reset { None } else { resets_at },
                status: status_for_remaining(remaining),
            });
        }
    }

    let mut extras: Vec<QuotaExtraMetric> = Vec::new();
    if let Some(credits) = rl.get("credits").filter(|v| v.is_object()) {
        let unlimited = credits
            .get("unlimited")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let balance = credits
            .get("balance")
            .and_then(|v| v.as_str())
            .unwrap_or("0");
        extras.push(QuotaExtraMetric {
            label: "额外额度".to_string(),
            value: if unlimited {
                "无限制".to_string()
            } else {
                balance.to_string()
            },
        });
    }
    extras.push(QuotaExtraMetric {
        label: "额度来源".to_string(),
        value: format!("你的 {plan_badge}"),
    });

    let updated_at = ts_str.and_then(|s| {
        DateTime::parse_from_rfc3339(&s)
            .ok()
            .map(|dt| dt.with_timezone(&Local).format("%m-%d %H:%M").to_string())
    });

    PlatformQuotaCard {
        id: cfg.id.clone(),
        name: cfg.name.clone(),
        enabled: cfg.enabled,
        accent_color: cfg.accent_color.clone(),
        plan_badge,
        source_kind: "local_snapshot".to_string(),
        source_label: "本地会话快照".to_string(),
        updated_at,
        windows,
        extras,
        sparkline_title: None,
        sparkline: vec![],
        note: None,
    }
}

fn extract_latest_codex_rate_limits(path: &Path) -> Option<(Option<String>, Value)> {
    let mut file = File::open(path).ok()?;
    let size = file.metadata().ok()?.len();
    if size == 0 {
        return None;
    }

    let chunk_size = size.min(1024 * 1024);
    file.seek(SeekFrom::Start(size - chunk_size)).ok()?;
    let mut buf = Vec::with_capacity(chunk_size as usize);
    file.read_to_end(&mut buf).ok()?;
    let text = String::from_utf8_lossy(&buf);

    for line in text.lines().rev() {
        if !line.contains("\"rate_limits\"") || !line.contains("\"token_count\"") {
            continue;
        }
        let Ok(val) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        if let Some(rl) = val
            .get("payload")
            .and_then(|p| p.get("rate_limits"))
            .filter(|v| v.is_object())
        {
            let ts = val
                .get("timestamp")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            return Some((ts, rl.clone()));
        }
    }
    None
}

// ============================================================================
// 2. Antigravity Quota (Official `agy usage --json` CLI + local 5h/7d fallback)
// ============================================================================
fn resolve_agy_binary() -> Vec<PathBuf> {
    let mut candidates: Vec<PathBuf> = vec![PathBuf::from("agy")];
    if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
        let p = PathBuf::from(&local_app).join("agy").join("bin").join("agy.exe");
        if p.is_file() {
            candidates.push(p);
        }
    }
    if let Some(home) = dirs::home_dir() {
        let p = home.join(".local").join("bin").join("agy.exe");
        if p.is_file() {
            candidates.push(p);
        }
    }
    candidates
}

fn fetch_antigravity_quota(cfg: &PlatformConfig) -> PlatformQuotaCard {
    if let Some(card) = try_fetch_antigravity_via_cli(cfg) {
        return card;
    }

    let root = PathBuf::from(&cfg.path);
    let now_secs = Utc::now().timestamp();
    let cutoff_5h = now_secs - 5 * 3600;
    let cutoff_7d = now_secs - 7 * 86_400;

    let mut gemini_5h: u64 = 0;
    let mut gemini_7d: u64 = 0;
    let mut third_5h: u64 = 0;
    let mut third_7d: u64 = 0;
    let mut latest_ts: i64 = 0;
    let mut daily_map: HashMap<String, u64> = HashMap::new();

    if root.exists() {
        for entry in WalkDir::new(&root).into_iter().filter_map(Result::ok) {
            if !entry.file_type().is_file() {
                continue;
            }
            if !entry
                .file_name()
                .to_str()
                .map(|n| n.eq_ignore_ascii_case("transcript.jsonl"))
                .unwrap_or(false)
            {
                continue;
            }
            let mtime = entry
                .metadata()
                .ok()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_secs() as i64)
                .unwrap_or(0);
            if mtime > 0 && mtime < cutoff_7d - 86_400 {
                continue;
            }

            let Ok(file) = File::open(entry.path()) else {
                continue;
            };
            let mut reader = BufReader::with_capacity(64 * 1024, file);
            let mut line = String::new();
            loop {
                line.clear();
                let Ok(n) = reader.read_line(&mut line) else {
                    break;
                };
                if n == 0 {
                    break;
                }
                if !line.contains("\"input_tokens\"") && !line.contains("\"output_tokens\"") {
                    continue;
                }
                let Ok(val) = serde_json::from_str::<Value>(&line) else {
                    continue;
                };
                let Some(dt_utc) = val
                    .get("created_at")
                    .or_else(|| val.get("timestamp"))
                    .and_then(|v| v.as_str())
                    .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
                else {
                    continue;
                };
                let ts = dt_utc.timestamp();
                if ts < cutoff_7d {
                    continue;
                }
                if ts > latest_ts {
                    latest_ts = ts;
                }

                let input = val.get("input_tokens").and_then(|v| v.as_u64()).unwrap_or(0);
                let cache = val
                    .get("cache_read_tokens")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(0);
                let output = val
                    .get("output_tokens")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(0);
                let total = input.saturating_add(cache).saturating_add(output);
                if total == 0 {
                    continue;
                }

                let day_key = dt_utc.with_timezone(&Local).format("%Y-%m-%d").to_string();
                *daily_map.entry(day_key).or_insert(0) += total;

                let model = val
                    .get("model")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                let is_third_party = model.contains("claude")
                    || model.contains("gpt")
                    || model.contains("sonnet")
                    || model.contains("opus");

                if is_third_party {
                    third_7d = third_7d.saturating_add(total);
                    if ts >= cutoff_5h {
                        third_5h = third_5h.saturating_add(total);
                    }
                } else {
                    gemini_7d = gemini_7d.saturating_add(total);
                    if ts >= cutoff_5h {
                        gemini_5h = gemini_5h.saturating_add(total);
                    }
                }
            }
        }
    }

    let total_7d = gemini_7d.saturating_add(third_7d);
    let gemini_7d_share = if total_7d > 0 {
        (gemini_7d as f64 / total_7d as f64 * 100.0).clamp(0.0, 100.0)
    } else {
        0.0
    };
    let third_7d_share = if total_7d > 0 {
        (third_7d as f64 / total_7d as f64 * 100.0).clamp(0.0, 100.0)
    } else {
        0.0
    };
    let gemini_5h_pct = if gemini_7d > 0 {
        (gemini_5h as f64 / (gemini_7d as f64 / 7.0).max(1.0) * 100.0).clamp(0.0, 100.0)
    } else {
        0.0
    };
    let third_5h_pct = if third_7d > 0 {
        (third_5h as f64 / (third_7d as f64 / 7.0).max(1.0) * 100.0).clamp(0.0, 100.0)
    } else {
        0.0
    };

    let today = Local::now().date_naive();
    let sparkline: Vec<QuotaSparkPoint> = (0..7)
        .rev()
        .map(|offset| {
            let d = today - Duration::days(offset);
            let k = d.format("%Y-%m-%d").to_string();
            let v = *daily_map.get(&k).unwrap_or(&0);
            QuotaSparkPoint {
                label: d.format("%m-%d").to_string(),
                value: v as f64,
                display_value: format_compact_num(v),
            }
        })
        .collect();

    let windows = vec![
        QuotaWindowItem {
            id: "ag-gemini-weekly".to_string(),
            group: Some("Gemini Models".to_string()),
            label: "近 7 天窗口消耗".to_string(),
            remaining_percent: None,
            visual_percent: Some(gemini_7d_share),
            visual_style: "ring".to_string(),
            display_value: format_compact_num(gemini_7d),
            sub_label: format!("占 7 日总量 {:.0}% · 本地滚动统计", gemini_7d_share.round()),
            resets_at: None,
            status: "neutral".to_string(),
        },
        QuotaWindowItem {
            id: "ag-gemini-5h".to_string(),
            group: Some("Gemini Models".to_string()),
            label: "近 5 小时窗口消耗".to_string(),
            remaining_percent: None,
            visual_percent: Some(gemini_5h_pct),
            visual_style: "bar".to_string(),
            display_value: format_compact_num(gemini_5h),
            sub_label: "相对 7 日日均强度".to_string(),
            resets_at: None,
            status: "neutral".to_string(),
        },
        QuotaWindowItem {
            id: "ag-third-weekly".to_string(),
            group: Some("Claude & GPT Models".to_string()),
            label: "近 7 天窗口消耗".to_string(),
            remaining_percent: None,
            visual_percent: Some(third_7d_share),
            visual_style: "ring".to_string(),
            display_value: format_compact_num(third_7d),
            sub_label: format!("占 7 日总量 {:.0}% · 本地滚动统计", third_7d_share.round()),
            resets_at: None,
            status: "neutral".to_string(),
        },
        QuotaWindowItem {
            id: "ag-third-5h".to_string(),
            group: Some("Claude & GPT Models".to_string()),
            label: "近 5 小时窗口消耗".to_string(),
            remaining_percent: None,
            visual_percent: Some(third_5h_pct),
            visual_style: "bar".to_string(),
            display_value: format_compact_num(third_5h),
            sub_label: "相对 7 日日均强度".to_string(),
            resets_at: None,
            status: "neutral".to_string(),
        },
    ];

    let updated_at = if latest_ts > 0 {
        Local
            .timestamp_opt(latest_ts, 0)
            .single()
            .map(|dt| dt.format("%m-%d %H:%M").to_string())
    } else {
        None
    };

    PlatformQuotaCard {
        id: cfg.id.clone(),
        name: cfg.name.clone(),
        enabled: cfg.enabled,
        accent_color: cfg.accent_color.clone(),
        plan_badge: "需 agy CLI 登录同步".to_string(),
        source_kind: "local_estimate".to_string(),
        source_label: "本地窗口统计".to_string(),
        updated_at,
        windows,
        extras: vec![],
        sparkline_title: Some("近 7 天每日 Token 趋势".to_string()),
        sparkline,
        note: Some(
            "完成 `agy` CLI 安装并登录 Google 账号后，本卡片会自动调用 `agy usage --json` 切换为精确的云端剩余百分比与重置倒计时。"
                .to_string(),
        ),
    }
}

fn try_fetch_antigravity_via_cli(cfg: &PlatformConfig) -> Option<PlatformQuotaCard> {
    let mut output_stdout: Option<String> = None;
    for bin in resolve_agy_binary() {
        let mut cmd = Command::new(&bin);
        // Use --no-server so `agy` runs embedded and NEVER spawns a detached shared server console window
        cmd.args(["--no-server", "usage", "--json"])
            .stdin(Stdio::null());
        #[cfg(target_os = "windows")]
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW

        if let Ok(output) = cmd.output() {
            if output.status.success() {
                output_stdout = Some(String::from_utf8_lossy(&output.stdout).to_string());
                break;
            }
        }
    }

    let stdout = output_stdout?;
    let val: Value = serde_json::from_str(stdout.trim()).ok()?;
    let data = val
        .get("command")
        .and_then(|c| c.get("data"))
        .or_else(|| val.get("data"))
        .unwrap_or(&val);

    let groups = data.get("groups").and_then(|v| v.as_array())?;
    if groups.is_empty() {
        return None;
    }

    let now_secs = Utc::now().timestamp();
    let mut windows: Vec<QuotaWindowItem> = Vec::new();

    for group in groups {
        let group_name = group
            .get("name")
            .or_else(|| group.get("description"))
            .and_then(|v| v.as_str())
            .unwrap_or("Models")
            .to_string();

        let Some(buckets) = group.get("buckets").and_then(|v| v.as_array()) else {
            continue;
        };

        for bucket in buckets {
            let bid = bucket
                .get("id")
                .and_then(|v| v.as_str())
                .unwrap_or("bucket");
            let window_kind = bucket
                .get("window")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let is_disabled = bucket
                .get("disabled")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let frac = bucket
                .get("remaining_fraction")
                .or_else(|| bucket.get("remainingFraction"))
                .and_then(|v| v.as_f64())?;
            let rem_pct = (frac * 100.0).clamp(0.0, 100.0);

            let resets_at = bucket
                .get("reset_time")
                .or_else(|| bucket.get("resetTime"))
                .and_then(|v| v.as_str())
                .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
                .map(|dt| dt.timestamp());

            let lower = format!("{window_kind} {bid}").to_ascii_lowercase();
            let label = if lower.contains("week") {
                "每周限额 (Weekly)".to_string()
            } else if lower.contains("5h") || lower.contains("hour") {
                "5 小时限额 (5h)".to_string()
            } else {
                bid.to_string()
            };

            let is_reset = resets_at.map(|ts| ts <= now_secs).unwrap_or(false);
            let effective_rem = if is_reset { 100.0 } else { rem_pct };
            let sub_label = if is_disabled {
                "受每周限额耗尽暂停计数".to_string()
            } else if is_reset || effective_rem >= 99.9 {
                "满额可用".to_string()
            } else {
                format_reset_countdown(resets_at, now_secs)
            };

            let status = if is_disabled {
                "neutral".to_string()
            } else {
                status_for_remaining(effective_rem)
            };

            windows.push(QuotaWindowItem {
                id: format!("ag-{bid}"),
                group: Some(group_name.clone()),
                label,
                remaining_percent: Some(effective_rem),
                visual_percent: Some(effective_rem),
                visual_style: "ring".to_string(),
                display_value: format!("剩余 {:.0}%", effective_rem.round()),
                sub_label,
                resets_at: if is_reset || is_disabled { None } else { resets_at },
                status,
            });
        }
    }

    if windows.is_empty() {
        return None;
    }

    let plan_badge = data
        .get("plan")
        .or_else(|| data.get("tier"))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .unwrap_or_else(|| "Google AI Plan".to_string());

    Some(PlatformQuotaCard {
        id: cfg.id.clone(),
        name: cfg.name.clone(),
        enabled: cfg.enabled,
        accent_color: cfg.accent_color.clone(),
        plan_badge,
        source_kind: "live_cli".to_string(),
        source_label: "agy CLI 实时同步".to_string(),
        updated_at: Some(Local::now().format("%m-%d %H:%M").to_string()),
        windows,
        extras: vec![],
        sparkline_title: None,
        sparkline: vec![],
        note: None,
    })
}

// ============================================================================
// 3. DeepSeek Harness Quota / Balance (`~/.dsh/storages/cost-meter/ledger.json`)
// ============================================================================
fn fetch_deepseek_harness_quota(cfg: &PlatformConfig) -> PlatformQuotaCard {
    let root = PathBuf::from(&cfg.path);
    let ledger_path = [
        root.join("storages").join("cost-meter").join("ledger.json"),
        root.join("cost-meter").join("ledger.json"),
        root.join("ledger.json"),
    ]
    .into_iter()
    .find(|p| p.is_file());

    let Some(ledger_path) = ledger_path else {
        return PlatformQuotaCard {
            id: cfg.id.clone(),
            name: cfg.name.clone(),
            enabled: cfg.enabled,
            accent_color: cfg.accent_color.clone(),
            plan_badge: "未找到账本".to_string(),
            source_kind: "unavailable".to_string(),
            source_label: "本地账本".to_string(),
            updated_at: None,
            windows: vec![],
            extras: vec![],
            sparkline_title: None,
            sparkline: vec![],
            note: Some("未在配置的目录中找到 storages/cost-meter/ledger.json。".to_string()),
        };
    };

    let Ok(raw) = fs::read_to_string(&ledger_path) else {
        return PlatformQuotaCard {
            id: cfg.id.clone(),
            name: cfg.name.clone(),
            enabled: cfg.enabled,
            accent_color: cfg.accent_color.clone(),
            plan_badge: "读取失败".to_string(),
            source_kind: "unavailable".to_string(),
            source_label: "本地账本".to_string(),
            updated_at: None,
            windows: vec![],
            extras: vec![],
            sparkline_title: None,
            sparkline: vec![],
            note: None,
        };
    };

    let Ok(val) = serde_json::from_str::<Value>(&raw) else {
        return PlatformQuotaCard {
            id: cfg.id.clone(),
            name: cfg.name.clone(),
            enabled: cfg.enabled,
            accent_color: cfg.accent_color.clone(),
            plan_badge: "解析失败".to_string(),
            source_kind: "unavailable".to_string(),
            source_label: "本地账本".to_string(),
            updated_at: None,
            windows: vec![],
            extras: vec![],
            sparkline_title: None,
            sparkline: vec![],
            note: None,
        };
    };

    let today = Local::now().date_naive();
    let today_str = today.format("%Y-%m-%d").to_string();
    let month_prefix = today.format("%Y-%m-").to_string();
    let seven_days_ago = (today - Duration::days(6))
        .format("%Y-%m-%d")
        .to_string();

    let mut today_cny = 0.0f64;
    let mut week_cny = 0.0f64;
    let mut month_cny = 0.0f64;
    let mut total_cny = 0.0f64;
    let mut daily_cny_map: HashMap<String, f64> = HashMap::new();

    if let Some(days) = val.get("days").and_then(|v| v.as_object()) {
        for (dk, dv) in days {
            let date = dv.get("date").and_then(|v| v.as_str()).unwrap_or(dk);
            let mut day_cny = 0.0f64;
            if let Some(pm) = dv.get("byProviderModel").and_then(|v| v.as_object()) {
                for pmv in pm.values() {
                    if let Some(c) = pmv.get("costCny").and_then(|x| x.as_f64()) {
                        day_cny += c;
                    } else if let Some(u) = pmv.get("cost").and_then(|x| x.as_f64()) {
                        day_cny += u * 7.2;
                    }
                }
            } else if let Some(u) = dv.get("cost").and_then(|x| x.as_f64()) {
                day_cny = u * 7.2;
            }

            *daily_cny_map.entry(date.to_string()).or_insert(0.0) += day_cny;
            total_cny += day_cny;
            if date == today_str {
                today_cny += day_cny;
            }
            if date >= seven_days_ago.as_str() && date <= today_str.as_str() {
                week_cny += day_cny;
            }
            if date.starts_with(&month_prefix) {
                month_cny += day_cny;
            }
        }
    }

    let mut windows: Vec<QuotaWindowItem> = Vec::new();
    let mut extras: Vec<QuotaExtraMetric> = Vec::new();
    let mut updated_at: Option<String> = None;
    let mut currency = "CNY".to_string();

    if let Some(br) = val.get("balanceRef").filter(|v| v.is_object()) {
        let total = br.get("total").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let topped = br.get("topped").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let granted = br.get("granted").and_then(|v| v.as_f64()).unwrap_or(0.0);
        currency = br
            .get("currency")
            .and_then(|v| v.as_str())
            .unwrap_or("CNY")
            .to_string();
        let sym = if currency == "CNY" { "¥" } else { "$" };

        if let Some(at_ms) = br.get("at").and_then(|v| v.as_i64()) {
            updated_at = Local
                .timestamp_millis_opt(at_ms)
                .single()
                .map(|dt| dt.format("%m-%d %H:%M").to_string());
        } else if let Some(d) = br.get("date").and_then(|v| v.as_str()) {
            updated_at = Some(d.to_string());
        }

        let bal_status = if total <= 2.0 {
            "critical"
        } else if total <= 10.0 {
            "warn"
        } else {
            "ok"
        };

        let month_pool_pct = if total + month_cny > 0.0 {
            (total / (total + month_cny) * 100.0).clamp(0.0, 100.0)
        } else {
            0.0
        };

        windows.push(QuotaWindowItem {
            id: "dsh-balance".to_string(),
            group: None,
            label: "账户可用余额".to_string(),
            remaining_percent: None,
            visual_percent: Some(month_pool_pct),
            visual_style: "ring".to_string(),
            display_value: format!("{sym}{total:.2}"),
            sub_label: format!(
                "充值 {sym}{topped:.2} · 赠送 {sym}{granted:.2} · 本月资金余量 {:.0}%",
                month_pool_pct.round()
            ),
            resets_at: None,
            status: bal_status.to_string(),
        });
    }

    let month_share_pct = if total_cny > 0.0 {
        (month_cny / total_cny * 100.0).clamp(0.0, 100.0)
    } else {
        0.0
    };

    windows.push(QuotaWindowItem {
        id: "dsh-month-spend".to_string(),
        group: None,
        label: "本月 API 费用消耗".to_string(),
        remaining_percent: None,
        visual_percent: Some(month_share_pct),
        visual_style: "bar".to_string(),
        display_value: format!("¥{month_cny:.2}"),
        sub_label: format!("今日 ¥{today_cny:.2} · 近 7 日 ¥{week_cny:.2}"),
        resets_at: None,
        status: "neutral".to_string(),
    });

    // Build 14-day daily spend sparkline
    let sparkline: Vec<QuotaSparkPoint> = (0..14)
        .rev()
        .map(|offset| {
            let d = today - Duration::days(offset);
            let k = d.format("%Y-%m-%d").to_string();
            let v = *daily_cny_map.get(&k).unwrap_or(&0.0);
            QuotaSparkPoint {
                label: d.format("%m-%d").to_string(),
                value: v,
                display_value: format!("¥{v:.2}"),
            }
        })
        .collect();

    extras.push(QuotaExtraMetric {
        label: "历史累计花费".to_string(),
        value: format!("¥{total_cny:.2}"),
    });
    extras.push(QuotaExtraMetric {
        label: "计费币种".to_string(),
        value: currency.clone(),
    });

    PlatformQuotaCard {
        id: cfg.id.clone(),
        name: cfg.name.clone(),
        enabled: cfg.enabled,
        accent_color: cfg.accent_color.clone(),
        plan_badge: format!("按量余额 · {currency}"),
        source_kind: "local_ledger".to_string(),
        source_label: "Cost-Meter 账本".to_string(),
        updated_at,
        windows,
        extras,
        sparkline_title: Some("近 14 天每日 API 费用".to_string()),
        sparkline,
        note: None,
    }
}

// ============================================================================
// 4. WorkBuddy Quota / Credits (`~/.workbuddy/workbuddy.db` session_usage)
// ============================================================================
fn fetch_workbuddy_quota(cfg: &PlatformConfig, monthly_limit: f64) -> PlatformQuotaCard {
    let root = PathBuf::from(&cfg.path);
    let db_path = root.join("workbuddy.db");

    if !db_path.is_file() {
        return PlatformQuotaCard {
            id: cfg.id.clone(),
            name: cfg.name.clone(),
            enabled: cfg.enabled,
            accent_color: cfg.accent_color.clone(),
            plan_badge: "未找到数据库".to_string(),
            source_kind: "unavailable".to_string(),
            source_label: "本地积分库".to_string(),
            updated_at: None,
            windows: vec![],
            extras: vec![],
            sparkline_title: None,
            sparkline: vec![],
            note: Some("未找到 workbuddy.db。".to_string()),
        };
    }

    let Ok(conn) = Connection::open_with_flags(
        &db_path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    ) else {
        return PlatformQuotaCard {
            id: cfg.id.clone(),
            name: cfg.name.clone(),
            enabled: cfg.enabled,
            accent_color: cfg.accent_color.clone(),
            plan_badge: "读取失败".to_string(),
            source_kind: "unavailable".to_string(),
            source_label: "本地积分库".to_string(),
            updated_at: None,
            windows: vec![],
            extras: vec![],
            sparkline_title: None,
            sparkline: vec![],
            note: None,
        };
    };

    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    let cutoff_24h = now_ms - 86_400_000;
    let cutoff_7d = now_ms - 7 * 86_400_000;
    let cutoff_30d = now_ms - 30 * 86_400_000;

    let mut credits_24h = 0.0f64;
    let mut credits_7d = 0.0f64;
    let mut credits_30d = 0.0f64;
    let mut credits_total = 0.0f64;
    let mut latest_ms: i64 = 0;
    let mut daily_credits_map: HashMap<String, f64> = HashMap::new();

    if let Ok(mut stmt) = conn.prepare(
        "SELECT updated_at, credit_json FROM session_usage WHERE credit_json IS NOT NULL",
    ) {
        if let Ok(rows) = stmt.query_map([], |row| {
            Ok((
                row.get::<_, i64>(0).unwrap_or(0),
                row.get::<_, String>(1).unwrap_or_default(),
            ))
        }) {
            for (updated_at_ms, credit_json) in rows.flatten() {
                if updated_at_ms > latest_ms {
                    latest_ms = updated_at_ms;
                }
                if let Ok(Value::Object(map)) = serde_json::from_str::<Value>(&credit_json) {
                    let sum: f64 = map.values().filter_map(|v| v.as_f64()).sum();
                    if sum <= 0.0 {
                        continue;
                    }
                    credits_total += sum;
                    if let Some(dt) = Local.timestamp_millis_opt(updated_at_ms).single() {
                        let dk = dt.format("%Y-%m-%d").to_string();
                        *daily_credits_map.entry(dk).or_insert(0.0) += sum;
                    }
                    if updated_at_ms >= cutoff_30d {
                        credits_30d += sum;
                    }
                    if updated_at_ms >= cutoff_7d {
                        credits_7d += sum;
                    }
                    if updated_at_ms >= cutoff_24h {
                        credits_24h += sum;
                    }
                }
            }
        }
    }

    let mut windows: Vec<QuotaWindowItem> = Vec::new();
    if monthly_limit > 0.0 {
        let remaining_credits = (monthly_limit - credits_30d).max(0.0);
        let rem_pct = ((remaining_credits / monthly_limit) * 100.0).clamp(0.0, 100.0);
        windows.push(QuotaWindowItem {
            id: "wb-monthly-budget".to_string(),
            group: None,
            label: "近 30 天积分余量".to_string(),
            remaining_percent: Some(rem_pct),
            visual_percent: Some(rem_pct),
            visual_style: "ring".to_string(),
            display_value: format!("剩余 {:.0}%", rem_pct.round()),
            sub_label: format!("已用 {:.0} / {:.0} 积分", credits_30d, monthly_limit),
            resets_at: None,
            status: status_for_remaining(rem_pct),
        });
    } else {
        let share_30d = if credits_total > 0.0 {
            (credits_30d / credits_total * 100.0).clamp(0.0, 100.0)
        } else {
            0.0
        };
        windows.push(QuotaWindowItem {
            id: "wb-30d-credits".to_string(),
            group: None,
            label: "近 30 天积分消耗".to_string(),
            remaining_percent: None,
            visual_percent: Some(share_30d),
            visual_style: "ring".to_string(),
            display_value: format!("{:.1} 积分", credits_30d),
            sub_label: format!(
                "占历史总积分 {:.0}% · 可在下方设置月度上限",
                share_30d.round()
            ),
            resets_at: None,
            status: "neutral".to_string(),
        });
    }

    let weekly_avg_30d = (credits_30d / 4.285).max(1.0);
    let pace_7d_pct = if credits_30d > 0.0 {
        (credits_7d / weekly_avg_30d * 100.0).clamp(0.0, 100.0)
    } else {
        0.0
    };

    windows.push(QuotaWindowItem {
        id: "wb-7d-credits".to_string(),
        group: None,
        label: "近 7 天积分消耗".to_string(),
        remaining_percent: None,
        visual_percent: Some(pace_7d_pct),
        visual_style: "bar".to_string(),
        display_value: format!("{:.1} 积分", credits_7d),
        sub_label: format!("近 24 小时消耗 {:.1} 积分", credits_24h),
        resets_at: None,
        status: "neutral".to_string(),
    });

    let today = Local::now().date_naive();
    let sparkline: Vec<QuotaSparkPoint> = (0..14)
        .rev()
        .map(|offset| {
            let d = today - Duration::days(offset);
            let k = d.format("%Y-%m-%d").to_string();
            let v = *daily_credits_map.get(&k).unwrap_or(&0.0);
            QuotaSparkPoint {
                label: d.format("%m-%d").to_string(),
                value: v,
                display_value: format!("{v:.1} 积分"),
            }
        })
        .collect();

    let updated_at = if latest_ms > 0 {
        Local
            .timestamp_millis_opt(latest_ms)
            .single()
            .map(|dt| dt.format("%m-%d %H:%M").to_string())
    } else {
        None
    };

    PlatformQuotaCard {
        id: cfg.id.clone(),
        name: cfg.name.clone(),
        enabled: cfg.enabled,
        accent_color: cfg.accent_color.clone(),
        plan_badge: if monthly_limit > 0.0 {
            format!("月度 {:.0} 积分", monthly_limit)
        } else {
            "积分计量".to_string()
        },
        source_kind: "local_ledger".to_string(),
        source_label: "本地积分数据库".to_string(),
        updated_at,
        windows,
        extras: vec![QuotaExtraMetric {
            label: "历史累计积分".to_string(),
            value: format!("{:.1} 积分", credits_total),
        }],
        sparkline_title: Some("近 14 天每日积分消耗".to_string()),
        sparkline,
        note: None,
    }
}

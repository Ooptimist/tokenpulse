use crate::models::{FileAggregate, PlatformConfig};
use crate::parsers::unix_ms_to_local_date;
use serde_json::Value;
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};

pub struct DeepSeekHarnessScanResult {
    pub files_scanned: usize,
    pub aggregate: FileAggregate,
    pub error: Option<String>,
}

pub fn scan_deepseek_harness(cfg: &PlatformConfig) -> DeepSeekHarnessScanResult {
    let root = PathBuf::from(&cfg.path);
    if !root.exists() {
        return DeepSeekHarnessScanResult {
            files_scanned: 0,
            aggregate: FileAggregate::default(),
            error: Some("未找到目录".to_string()),
        };
    }

    let ledger_path = resolve_ledger_path(&root);
    let Some(ledger_path) = ledger_path else {
        return DeepSeekHarnessScanResult {
            files_scanned: 0,
            aggregate: FileAggregate::default(),
            error: Some("未找到 storages/cost-meter/ledger.json".to_string()),
        };
    };

    let Ok(raw) = fs::read_to_string(&ledger_path) else {
        return DeepSeekHarnessScanResult {
            files_scanned: 0,
            aggregate: FileAggregate::default(),
            error: Some("无法读取 ledger.json".to_string()),
        };
    };

    let Ok(root_val) = serde_json::from_str::<Value>(&raw) else {
        return DeepSeekHarnessScanResult {
            files_scanned: 0,
            aggregate: FileAggregate::default(),
            error: Some("ledger.json 解析失败".to_string()),
        };
    };

    let mut agg = FileAggregate::default();
    let mut files_scanned = 1usize;

    // 1. Parse aggregated daily ledger
    if let Some(days) = root_val.get("days").and_then(|v| v.as_object()) {
        for (date_key, day_val) in days {
            let date = day_val
                .get("date")
                .and_then(|v| v.as_str())
                .unwrap_or(date_key.as_str());

            let day_in = day_val.get("input").and_then(|v| v.as_u64()).unwrap_or(0);
            let day_cache_write = day_val
                .get("cacheWrite")
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            let day_cache_read = day_val
                .get("cacheRead")
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            let day_out = day_val.get("output").and_then(|v| v.as_u64()).unwrap_or(0);
            let day_calls = day_val.get("calls").and_then(|v| v.as_u64()).unwrap_or(0);

            let fresh_in = day_in.saturating_add(day_cache_write);
            let day_total = fresh_in
                .saturating_add(day_cache_read)
                .saturating_add(day_out);

            if day_total > 0 {
                agg.by_date.entry(date.to_string()).or_default().add_record(
                    fresh_in,
                    day_cache_read,
                    day_out,
                    day_calls.max(1),
                );
            }

            if let Some(by_pm) = day_val.get("byProviderModel").and_then(|v| v.as_object()) {
                for (pm_key, pm_val) in by_pm {
                    let m_in = pm_val.get("input").and_then(|v| v.as_u64()).unwrap_or(0);
                    let m_cw = pm_val
                        .get("cacheWrite")
                        .and_then(|v| v.as_u64())
                        .unwrap_or(0);
                    let m_cr = pm_val
                        .get("cacheRead")
                        .and_then(|v| v.as_u64())
                        .unwrap_or(0);
                    let m_out = pm_val.get("output").and_then(|v| v.as_u64()).unwrap_or(0);
                    let m_calls = pm_val.get("calls").and_then(|v| v.as_u64()).unwrap_or(0);

                    let m_fresh = m_in.saturating_add(m_cw);
                    if m_fresh.saturating_add(m_cr).saturating_add(m_out) == 0 {
                        continue;
                    }
                    let model_name = clean_provider_model(pm_key);
                    agg.by_model.entry(model_name).or_default().add_record(
                        m_fresh,
                        m_cr,
                        m_out,
                        m_calls.max(1),
                    );
                }
            } else if day_total > 0 {
                agg.by_model
                    .entry("deepseek-harness".to_string())
                    .or_default()
                    .add_record(fresh_in, day_cache_read, day_out, day_calls.max(1));
            }
        }
    }

    // 2. Supplement any live un-indexed calls beyond usageCursors from billion-context/calls
    let mut cursors: HashMap<String, u64> = HashMap::new();
    if let Some(uc) = root_val.get("usageCursors").and_then(|v| v.as_object()) {
        for (k, v) in uc {
            if let Some(n) = v.as_u64() {
                cursors.insert(k.clone(), n);
            }
        }
    }

    if let Some(ledger_dir) = ledger_path.parent() {
        let calls_root = ledger_dir
            .join("ledger.json.billion-context")
            .join("calls");
        if calls_root.exists() {
            files_scanned += merge_unindexed_calls(&calls_root, &cursors, &mut agg);
        }
    }

    DeepSeekHarnessScanResult {
        files_scanned,
        aggregate: agg,
        error: None,
    }
}

fn resolve_ledger_path(root: &Path) -> Option<PathBuf> {
    let candidates = [
        root.join("storages").join("cost-meter").join("ledger.json"),
        root.join("cost-meter").join("ledger.json"),
        root.join("ledger.json"),
    ];
    candidates.into_iter().find(|p| p.is_file())
}

fn clean_provider_model(key: &str) -> String {
    if let Some((prefix, rest)) = key.split_once(':') {
        // Strip provider prefix like "deepseek-official:deepseek-v4-pro" -> "deepseek-v4-pro"
        if !prefix.contains('/') && !rest.is_empty() {
            return rest.to_string();
        }
    }
    key.to_string()
}

fn merge_unindexed_calls(
    calls_root: &Path,
    cursors: &HashMap<String, u64>,
    agg: &mut FileAggregate,
) -> usize {
    let mut count = 0usize;
    let Ok(entries) = fs::read_dir(calls_root) else {
        return 0;
    };

    for hash_entry in entries.flatten() {
        let hash_path = hash_entry.path();
        if !hash_path.is_dir() {
            continue;
        }
        let hash_name = hash_entry.file_name().to_string_lossy().to_string();
        let Ok(files) = fs::read_dir(&hash_path) else {
            continue;
        };

        for file_entry in files.flatten() {
            let fp = file_entry.path();
            if !fp.is_file() {
                continue;
            }
            let Some(fname) = fp.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            let Some(source) = fname.strip_suffix(".jsonl") else {
                continue;
            };

            let cursor_key = format!("{source}:{hash_name}");
            let cursor = cursors.get(&cursor_key).copied().unwrap_or(0);

            let Ok(file) = File::open(&fp) else {
                continue;
            };
            let mut reader = BufReader::with_capacity(64 * 1024, file);
            let mut line = String::new();
            let mut added_any = false;

            loop {
                line.clear();
                let Ok(bytes) = reader.read_line(&mut line) else {
                    break;
                };
                if bytes == 0 {
                    break;
                }
                let Ok(val) = serde_json::from_str::<Value>(&line) else {
                    continue;
                };
                let seq = val.get("seq").and_then(|v| v.as_u64()).unwrap_or(0);
                if seq <= cursor {
                    continue;
                }
                if val.get("complete").and_then(|v| v.as_bool()) == Some(false) {
                    continue;
                }
                let Some(usage) = val.get("usage").and_then(|v| v.as_object()) else {
                    continue;
                };
                let input = usage
                    .get("inputTokens")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(0);
                let cache_write = usage
                    .get("cacheWriteTokens")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(0);
                let cache_read = usage
                    .get("cacheReadTokens")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(0);
                let output = usage
                    .get("outputTokens")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(0);

                let fresh = input.saturating_add(cache_write);
                if fresh.saturating_add(cache_read).saturating_add(output) == 0 {
                    continue;
                }

                let Some(date) = val
                    .get("startedAtMs")
                    .and_then(|v| v.as_i64())
                    .and_then(unix_ms_to_local_date)
                else {
                    continue;
                };
                let model = val
                    .get("model")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.is_empty())
                    .map(clean_provider_model)
                    .unwrap_or_else(|| "deepseek-harness".to_string());

                agg.record(&date, &model, fresh, cache_read, output);
                added_any = true;
            }

            if added_any {
                count += 1;
            }
        }
    }

    count
}

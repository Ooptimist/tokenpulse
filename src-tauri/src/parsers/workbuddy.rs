use crate::cache::FileCache;
use crate::models::{FileAggregate, PlatformConfig};
use crate::parsers::{iso_to_local_date, parse_files_cached, unix_ms_to_local_date};
use serde_json::Value;
use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use walkdir::WalkDir;

pub struct WorkBuddyScanResult {
    pub files_scanned: usize,
    pub aggregate: FileAggregate,
    pub error: Option<String>,
}

pub fn scan_workbuddy(
    cfg: &PlatformConfig,
    cache: &mut FileCache,
    force_rebuild: bool,
) -> WorkBuddyScanResult {
    let root = PathBuf::from(&cfg.path);
    if !root.exists() {
        return WorkBuddyScanResult {
            files_scanned: 0,
            aggregate: FileAggregate::default(),
            error: Some("未找到目录".to_string()),
        };
    }

    let scan_root = {
        let projects = root.join("projects");
        if projects.exists() {
            projects
        } else {
            root
        }
    };

    let mut jsonl_files: Vec<PathBuf> = Vec::new();
    for entry in WalkDir::new(&scan_root).into_iter().filter_map(Result::ok) {
        if entry.file_type().is_file() {
            if entry
                .path()
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.eq_ignore_ascii_case("jsonl"))
                .unwrap_or(false)
            {
                jsonl_files.push(entry.into_path());
            }
        }
    }

    let parsed = parse_files_cached(&jsonl_files, cache, force_rebuild, parse_workbuddy_jsonl);
    let mut merged = FileAggregate::default();

    for (_, agg) in parsed {
        for (date, counts) in agg.by_date {
            merged.by_date.entry(date).or_default().merge(&counts);
        }
        for (model, counts) in agg.by_model {
            merged.by_model.entry(model).or_default().merge(&counts);
        }
    }

    WorkBuddyScanResult {
        files_scanned: jsonl_files.len(),
        aggregate: merged,
        error: None,
    }
}

struct TurnRecord {
    date: String,
    model: String,
    fresh_input: u64,
    cache_read: u64,
    output: u64,
    total: u64,
}

fn parse_workbuddy_jsonl(path: &Path) -> FileAggregate {
    let mut agg = FileAggregate::default();
    let Ok(file) = File::open(path) else {
        return agg;
    };
    let mut reader = BufReader::with_capacity(128 * 1024, file);
    let mut line = String::with_capacity(8192);

    // Deduplicate turns sharing the same messageId inside one file
    let mut by_msg_id: HashMap<String, TurnRecord> = HashMap::new();
    let mut anonymous_records: Vec<TurnRecord> = Vec::new();

    loop {
        line.clear();
        let Ok(bytes) = reader.read_line(&mut line) else {
            break;
        };
        if bytes == 0 {
            break;
        }

        if !line.contains("\"rawUsage\"") && !line.contains("\"usage\"") {
            continue;
        }

        let Ok(val) = serde_json::from_str::<Value>(&line) else {
            continue;
        };

        let Some(pd) = val.get("providerData") else {
            continue;
        };

        let raw_usage = pd.get("rawUsage").filter(|v| v.is_object());
        let usage = pd.get("usage").filter(|v| v.is_object());

        if raw_usage.is_none() && usage.is_none() {
            continue;
        }

        let prompt_tokens = raw_usage
            .and_then(|u| u.get("prompt_tokens").and_then(|x| x.as_u64()))
            .or_else(|| usage.and_then(|u| u.get("inputTokens").and_then(|x| x.as_u64())))
            .unwrap_or(0);

        let completion_tokens = raw_usage
            .and_then(|u| u.get("completion_tokens").and_then(|x| x.as_u64()))
            .or_else(|| usage.and_then(|u| u.get("outputTokens").and_then(|x| x.as_u64())))
            .unwrap_or(0);

        let total_tokens = raw_usage
            .and_then(|u| u.get("total_tokens").and_then(|x| x.as_u64()))
            .or_else(|| usage.and_then(|u| u.get("totalTokens").and_then(|x| x.as_u64())))
            .unwrap_or_else(|| prompt_tokens.saturating_add(completion_tokens));

        if total_tokens == 0 && prompt_tokens == 0 && completion_tokens == 0 {
            continue;
        }

        let cached_a = raw_usage
            .and_then(|u| u.get("prompt_cache_hit_tokens").and_then(|x| x.as_u64()))
            .unwrap_or(0);
        let cached_b = raw_usage
            .and_then(|u| u.get("prompt_tokens_details"))
            .and_then(|d| d.get("cached_tokens").and_then(|x| x.as_u64()))
            .unwrap_or(0);
        let cached_c = raw_usage
            .and_then(|u| u.get("cache_read_input_tokens").and_then(|x| x.as_u64()))
            .unwrap_or(0);
        let cached_d = raw_usage
            .and_then(|u| u.get("cached_tokens").and_then(|x| x.as_u64()))
            .unwrap_or(0);
        let cached = cached_a.max(cached_b).max(cached_c).max(cached_d);

        let cache_read = cached.min(prompt_tokens);
        let fresh_input = prompt_tokens.saturating_sub(cache_read);
        let output = completion_tokens;
        let normalized_total = fresh_input.saturating_add(cache_read).saturating_add(output);

        let date = match val.get("timestamp") {
            Some(Value::Number(n)) => n.as_i64().and_then(unix_ms_to_local_date),
            Some(Value::String(s)) => iso_to_local_date(s),
            _ => None,
        };
        let Some(date) = date else {
            continue;
        };

        let model = pd
            .get("model")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .unwrap_or("workbuddy")
            .to_string();

        let rec = TurnRecord {
            date,
            model,
            fresh_input,
            cache_read,
            output,
            total: normalized_total.max(total_tokens),
        };

        if let Some(msg_id) = pd
            .get("messageId")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
        {
            match by_msg_id.get(msg_id) {
                Some(existing) if existing.total >= rec.total => {}
                _ => {
                    by_msg_id.insert(msg_id.to_string(), rec);
                }
            }
        } else {
            anonymous_records.push(rec);
        }
    }

    for rec in by_msg_id.into_values().chain(anonymous_records) {
        agg.record(&rec.date, &rec.model, rec.fresh_input, rec.cache_read, rec.output);
    }

    agg
}

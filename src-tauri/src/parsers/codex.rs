use crate::cache::FileCache;
use crate::models::{FileAggregate, PlatformConfig};
use crate::parsers::{iso_to_local_date, parse_files_cached, unix_secs_to_local_date};
use rusqlite::{Connection, OpenFlags};
use serde_json::Value;
use std::collections::HashSet;
use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use walkdir::WalkDir;

pub struct CodexScanResult {
    pub files_scanned: usize,
    pub aggregate: FileAggregate,
    pub error: Option<String>,
}

pub fn scan_codex(
    cfg: &PlatformConfig,
    cache: &mut FileCache,
    force_rebuild: bool,
) -> CodexScanResult {
    let root = PathBuf::from(&cfg.path);
    if !root.exists() {
        return CodexScanResult {
            files_scanned: 0,
            aggregate: FileAggregate::default(),
            error: Some("未找到目录".to_string()),
        };
    }

    let mut session_files: Vec<PathBuf> = Vec::new();
    let sessions_dir = root.join("sessions");
    let archived_dir = root.join("archived_sessions");

    if sessions_dir.exists() || archived_dir.exists() {
        for sub in [&sessions_dir, &archived_dir] {
            if sub.exists() {
                collect_codex_logs(sub, &mut session_files);
            }
        }
    } else {
        collect_codex_logs(&root, &mut session_files);
    }

    let parsed = parse_files_cached(&session_files, cache, force_rebuild, parse_codex_file);
    let mut merged = FileAggregate::default();
    let mut seen_paths: HashSet<String> = HashSet::new();
    let mut seen_sessions: HashSet<String> = HashSet::new();

    for (path, agg) in parsed {
        let norm = path.to_string_lossy().to_lowercase();
        seen_paths.insert(norm.clone());
        if let Some(stripped) = norm.strip_suffix(".zst") {
            seen_paths.insert(stripped.to_string());
        }
        for sid in &agg.session_ids {
            seen_sessions.insert(sid.clone());
        }
        for (date, counts) in agg.by_date {
            merged.by_date.entry(date).or_default().merge(&counts);
        }
        for (model, counts) in agg.by_model {
            merged.by_model.entry(model).or_default().merge(&counts);
        }
    }

    let mut files_scanned = session_files.len();

    // Supplement any threads whose rollout files were deleted on disk from state_5.sqlite
    if cfg.include_sqlite_history {
        let candidates = [
            root.join("state_5.sqlite"),
            root.join("sqlite").join("state_5.sqlite"),
        ];
        let mut added_total = 0usize;
        for sqlite_path in candidates {
            if sqlite_path.exists() {
                if let Some(added) = merge_codex_sqlite(
                    &sqlite_path,
                    &seen_paths,
                    &mut seen_sessions,
                    &mut merged,
                ) {
                    added_total += added;
                }
            }
        }
        if added_total > 0 {
            files_scanned += 1;
        }
    }

    CodexScanResult {
        files_scanned,
        aggregate: merged,
        error: None,
    }
}

fn is_codex_log_file(path: &Path) -> bool {
    let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
        return false;
    };
    let lower = name.to_ascii_lowercase();
    lower.ends_with(".jsonl") || lower.ends_with(".jsonl.zst")
}

fn collect_codex_logs(dir: &Path, out: &mut Vec<PathBuf>) {
    for entry in WalkDir::new(dir).into_iter().filter_map(Result::ok) {
        if entry.file_type().is_file() && is_codex_log_file(entry.path()) {
            out.push(entry.into_path());
        }
    }
}

#[derive(Default, Clone, Copy)]
struct UsageSnapshot {
    input: u64,
    cached: u64,
    output: u64,
    total: u64,
}

fn extract_usage(v: &Value) -> Option<UsageSnapshot> {
    let obj = v.as_object()?;
    let input = obj
        .get("input_tokens")
        .and_then(|x| x.as_u64())
        .unwrap_or(0);
    let cached = obj
        .get("cached_input_tokens")
        .and_then(|x| x.as_u64())
        .unwrap_or(0);
    let output = obj
        .get("output_tokens")
        .and_then(|x| x.as_u64())
        .unwrap_or(0);
    let total = obj
        .get("total_tokens")
        .and_then(|x| x.as_u64())
        .unwrap_or_else(|| input.saturating_add(output));
    Some(UsageSnapshot {
        input,
        cached,
        output,
        total,
    })
}

fn parse_codex_file(path: &Path) -> FileAggregate {
    let Ok(file) = File::open(path) else {
        return FileAggregate::default();
    };
    let is_zst = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("zst"))
        .unwrap_or(false);

    let mut agg = if is_zst {
        match zstd::stream::read::Decoder::new(file) {
            Ok(decoder) => {
                let mut reader = BufReader::with_capacity(256 * 1024, decoder);
                parse_codex_reader(&mut reader)
            }
            Err(_) => FileAggregate::default(),
        }
    } else {
        let mut reader = BufReader::with_capacity(256 * 1024, file);
        parse_codex_reader(&mut reader)
    };

    // Also record UUID from filename (rollout-YYYY-MM-DDTHH-MM-SS-<uuid>.jsonl[.zst]) for dedup
    if let Some(stem) = path.file_name().and_then(|n| n.to_str()) {
        let trimmed = stem
            .trim_end_matches(".zst")
            .trim_end_matches(".jsonl");
        if trimmed.len() >= 36 {
            let candidate = &trimmed[trimmed.len() - 36..];
            if candidate.chars().filter(|&c| c == '-').count() == 4
                && !agg.session_ids.iter().any(|x| x == candidate)
            {
                agg.session_ids.push(candidate.to_string());
            }
        }
    }

    agg
}

fn parse_codex_reader<R: BufRead>(reader: &mut R) -> FileAggregate {
    let mut agg = FileAggregate::default();
    let mut line = String::with_capacity(8192);
    let mut current_model = String::from("codex");
    let mut prev_total: Option<UsageSnapshot> = None;

    loop {
        line.clear();
        let Ok(bytes) = reader.read_line(&mut line) else {
            break;
        };
        if bytes == 0 {
            break;
        }

        // Fast byte-level pre-filter to skip massive tool output/diff lines without JSON parsing
        let is_token = line.contains("\"token_count\"");
        let is_meta = !is_token
            && (line.contains("\"session_meta\"")
                || line.contains("\"thread_settings_applied\"")
                || line.contains("\"turn_context\""));

        if !is_token && !is_meta {
            continue;
        }

        let Ok(val) = serde_json::from_str::<Value>(&line) else {
            continue;
        };

        if is_meta {
            if let Some(payload) = val.get("payload") {
                if let Some(sid) = payload
                    .get("session_id")
                    .or_else(|| payload.get("id"))
                    .and_then(|s| s.as_str())
                {
                    if !agg.session_ids.iter().any(|x| x == sid) {
                        agg.session_ids.push(sid.to_string());
                    }
                }
                if let Some(m) = payload
                    .get("thread_settings")
                    .and_then(|ts| ts.get("model"))
                    .or_else(|| payload.get("model"))
                    .and_then(|s| s.as_str())
                {
                    if !m.is_empty() {
                        current_model = m.to_string();
                    }
                }
            }
            continue;
        }

        let Some(payload) = val.get("payload") else {
            continue;
        };
        if payload.get("type").and_then(|t| t.as_str()) != Some("token_count") {
            continue;
        }
        let Some(info) = payload.get("info") else {
            continue;
        };
        if info.is_null() {
            continue;
        }

        let total_snap = info.get("total_token_usage").and_then(extract_usage);
        let last_snap = info.get("last_token_usage").and_then(extract_usage);

        let delta = match (total_snap, prev_total) {
            (Some(cur), Some(prev)) => {
                if cur.total == prev.total && cur.input == prev.input && cur.output == prev.output {
                    continue;
                }
                if cur.total >= prev.total && cur.input >= prev.input && cur.output >= prev.output {
                    prev_total = Some(cur);
                    UsageSnapshot {
                        input: cur.input.saturating_sub(prev.input),
                        cached: cur.cached.saturating_sub(prev.cached),
                        output: cur.output.saturating_sub(prev.output),
                        total: cur.total.saturating_sub(prev.total),
                    }
                } else {
                    prev_total = Some(cur);
                    last_snap.unwrap_or(cur)
                }
            }
            (Some(cur), None) => {
                prev_total = Some(cur);
                last_snap.unwrap_or(cur)
            }
            (None, _) => match last_snap {
                Some(last) => last,
                None => continue,
            },
        };

        let Some(date) = val
            .get("timestamp")
            .and_then(|t| t.as_str())
            .and_then(iso_to_local_date)
        else {
            continue;
        };

        let fresh_input = delta.input.saturating_sub(delta.cached);
        agg.record(&date, &current_model, fresh_input, delta.cached, delta.output);
    }

    agg
}

fn merge_codex_sqlite(
    db_path: &Path,
    seen_paths: &HashSet<String>,
    seen_sessions: &mut HashSet<String>,
    merged: &mut FileAggregate,
) -> Option<usize> {
    let conn = Connection::open_with_flags(
        db_path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .ok()?;

    let mut stmt = conn
        .prepare(
            "SELECT id, created_at, updated_at, tokens_used, model, rollout_path FROM threads WHERE tokens_used > 0",
        )
        .ok()?;

    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0).unwrap_or_default(),
                row.get::<_, i64>(1).unwrap_or(0),
                row.get::<_, i64>(2).unwrap_or(0),
                row.get::<_, i64>(3).unwrap_or(0),
                row.get::<_, Option<String>>(4).ok().flatten(),
                row.get::<_, Option<String>>(5).ok().flatten(),
            ))
        })
        .ok()?;

    let mut added = 0usize;
    for row in rows.flatten() {
        let (id, created_at, updated_at, tokens_used, model, rollout_path) = row;
        if tokens_used <= 0 {
            continue;
        }
        if !id.is_empty() && seen_sessions.contains(&id) {
            continue;
        }
        if let Some(ref rp) = rollout_path {
            let norm = rp.trim_start_matches("\\\\?\\").to_lowercase();
            let norm_zst = format!("{norm}.zst");
            if seen_paths.contains(&norm)
                || seen_paths.contains(&norm_zst)
                || Path::new(rp).exists()
                || Path::new(&format!("{rp}.zst")).exists()
            {
                if !id.is_empty() {
                    seen_sessions.insert(id);
                }
                continue;
            }
        }

        let ts = if updated_at > 0 { updated_at } else { created_at };
        let Some(date) = unix_secs_to_local_date(ts) else {
            continue;
        };
        let model_name = model
            .filter(|m| !m.trim().is_empty())
            .unwrap_or_else(|| "codex-archived".to_string());

        merged.record(&date, &model_name, tokens_used as u64, 0, 0);
        if !id.is_empty() {
            seen_sessions.insert(id);
        }
        added += 1;
    }

    Some(added)
}

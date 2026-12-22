use crate::cache::FileCache;
use crate::models::{FileAggregate, PlatformConfig};
use crate::parsers::{iso_to_local_date, parse_files_cached};
use serde_json::Value;
use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use walkdir::WalkDir;

pub struct AntigravityScanResult {
    pub files_scanned: usize,
    pub aggregate: FileAggregate,
    pub error: Option<String>,
}

pub fn scan_antigravity(
    cfg: &PlatformConfig,
    cache: &mut FileCache,
    force_rebuild: bool,
) -> AntigravityScanResult {
    let root = PathBuf::from(&cfg.path);
    if !root.exists() {
        return AntigravityScanResult {
            files_scanned: 0,
            aggregate: FileAggregate::default(),
            error: Some("未找到目录".to_string()),
        };
    }

    let mut transcript_files: Vec<PathBuf> = Vec::new();
    for entry in WalkDir::new(&root).into_iter().filter_map(Result::ok) {
        if entry.file_type().is_file() {
            if entry
                .file_name()
                .to_str()
                .map(|n| n.eq_ignore_ascii_case("transcript.jsonl"))
                .unwrap_or(false)
            {
                transcript_files.push(entry.into_path());
            }
        }
    }

    let parsed = parse_files_cached(
        &transcript_files,
        cache,
        force_rebuild,
        parse_antigravity_jsonl,
    );
    let mut merged = FileAggregate::default();

    for (_, agg) in parsed {
        for (date, counts) in agg.by_date {
            merged.by_date.entry(date).or_default().merge(&counts);
        }
        for (model, counts) in agg.by_model {
            merged.by_model.entry(model).or_default().merge(&counts);
        }
    }

    AntigravityScanResult {
        files_scanned: transcript_files.len(),
        aggregate: merged,
        error: None,
    }
}

fn parse_antigravity_jsonl(path: &Path) -> FileAggregate {
    let mut agg = FileAggregate::default();
    let Ok(file) = File::open(path) else {
        return agg;
    };
    let mut reader = BufReader::with_capacity(128 * 1024, file);
    let mut line = String::with_capacity(8192);

    loop {
        line.clear();
        let Ok(bytes) = reader.read_line(&mut line) else {
            break;
        };
        if bytes == 0 {
            break;
        }

        if !line.contains("\"input_tokens\"") && !line.contains("\"output_tokens\"") {
            continue;
        }

        let Ok(val) = serde_json::from_str::<Value>(&line) else {
            continue;
        };

        let input = val.get("input_tokens").and_then(|v| v.as_u64()).unwrap_or(0);
        let cache_read = val
            .get("cache_read_tokens")
            .and_then(|v| v.as_u64())
            .unwrap_or(0);
        let output = val
            .get("output_tokens")
            .and_then(|v| v.as_u64())
            .unwrap_or(0);

        if input == 0 && cache_read == 0 && output == 0 {
            continue;
        }

        let Some(date) = val
            .get("created_at")
            .or_else(|| val.get("timestamp"))
            .and_then(|v| v.as_str())
            .and_then(iso_to_local_date)
        else {
            continue;
        };

        let model = val
            .get("model")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .unwrap_or("antigravity");

        // In Antigravity transcript.jsonl, input_tokens is fresh input and cache_read_tokens is cached input
        agg.record(&date, model, input, cache_read, output);
    }

    agg
}

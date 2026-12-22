pub mod antigravity;
pub mod codex;
pub mod deepseek_harness;
pub mod workbuddy;

use crate::cache::FileCache;
use crate::models::FileAggregate;
use chrono::{DateTime, Local, TimeZone};
use rayon::prelude::*;
use std::path::{Path, PathBuf};

/// Convert an ISO-8601 RFC3339 timestamp string to local YYYY-MM-DD.
pub fn iso_to_local_date(ts: &str) -> Option<String> {
    let dt = DateTime::parse_from_rfc3339(ts).ok()?;
    Some(dt.with_timezone(&Local).format("%Y-%m-%d").to_string())
}

/// Convert Unix seconds to local YYYY-MM-DD.
pub fn unix_secs_to_local_date(secs: i64) -> Option<String> {
    if secs <= 0 {
        return None;
    }
    let dt = Local.timestamp_opt(secs, 0).single()?;
    Some(dt.format("%Y-%m-%d").to_string())
}

/// Convert Unix milliseconds to local YYYY-MM-DD.
pub fn unix_ms_to_local_date(ms: i64) -> Option<String> {
    if ms <= 0 {
        return None;
    }
    let dt = Local.timestamp_millis_opt(ms).single()?;
    Some(dt.format("%Y-%m-%d").to_string())
}

/// Parse a list of files in parallel using cache for unchanged files.
pub fn parse_files_cached<F>(
    files: &[PathBuf],
    cache: &mut FileCache,
    force_rebuild: bool,
    parser: F,
) -> Vec<(PathBuf, FileAggregate)>
where
    F: Fn(&Path) -> FileAggregate + Sync,
{
    let mut results: Vec<(PathBuf, FileAggregate)> = Vec::with_capacity(files.len());
    let mut to_parse: Vec<PathBuf> = Vec::new();

    for path in files {
        if !force_rebuild {
            if let Some(cached) = cache.get_if_fresh(path) {
                results.push((path.clone(), cached));
                continue;
            }
        }
        to_parse.push(path.clone());
    }

    let freshly_parsed: Vec<(PathBuf, FileAggregate)> = to_parse
        .par_iter()
        .map(|path| (path.clone(), parser(path)))
        .collect();

    for (path, agg) in freshly_parsed {
        cache.insert(&path, agg.clone());
        results.push((path, agg));
    }

    results
}

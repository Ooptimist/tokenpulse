use crate::models::FileAggregate;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

const CACHE_VERSION: u32 = 2;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CachedFileEntry {
    pub size: u64,
    pub modified_secs: u64,
    pub aggregate: FileAggregate,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileCache {
    pub version: u32,
    pub entries: HashMap<String, CachedFileEntry>,
}

impl Default for FileCache {
    fn default() -> Self {
        Self {
            version: CACHE_VERSION,
            entries: HashMap::new(),
        }
    }
}

impl FileCache {
    pub fn load(path: &Path) -> Self {
        let Ok(raw) = fs::read_to_string(path) else {
            return Self::default();
        };
        match serde_json::from_str::<FileCache>(&raw) {
            Ok(cache) if cache.version == CACHE_VERSION => cache,
            _ => Self::default(),
        }
    }

    pub fn save(&self, path: &Path) {
        if let Some(parent) = path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if let Ok(json) = serde_json::to_string(self) {
            let _ = fs::write(path, json);
        }
    }

    pub fn get_if_fresh(&self, file_path: &Path) -> Option<FileAggregate> {
        let (size, modified_secs) = file_signature(file_path)?;
        let key = normalize_key(file_path);
        let entry = self.entries.get(&key)?;
        if entry.size == size && entry.modified_secs == modified_secs {
            Some(entry.aggregate.clone())
        } else {
            None
        }
    }

    pub fn insert(&mut self, file_path: &Path, aggregate: FileAggregate) {
        if let Some((size, modified_secs)) = file_signature(file_path) {
            self.entries.insert(
                normalize_key(file_path),
                CachedFileEntry {
                    size,
                    modified_secs,
                    aggregate,
                },
            );
        }
    }
}

pub fn file_signature(path: &Path) -> Option<(u64, u64)> {
    let meta = fs::metadata(path).ok()?;
    let size = meta.len();
    let modified_secs = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    Some((size, modified_secs))
}

pub fn normalize_key(path: &Path) -> String {
    let p: PathBuf = path.to_path_buf();
    p.to_string_lossy().to_lowercase()
}

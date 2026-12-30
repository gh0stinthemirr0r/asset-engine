use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::error::{AppError, AppResult};

/// Resolved filesystem layout for the application.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppPaths {
    /// Per-machine data root (database, runtime, install records).
    pub data_dir: PathBuf,
    /// User configuration (settings.json, catalog overrides).
    pub config_dir: PathBuf,
    pub logs_dir: PathBuf,
    pub db_path: PathBuf,
    /// Managed Python virtual environment lives under here.
    pub runtime_dir: PathBuf,
    /// Records of installed models (one JSON per model).
    pub installs_dir: PathBuf,
    /// Default output folder when the user has not chosen one.
    pub default_outputs_dir: PathBuf,
    /// Python worker package source (`asset_worker`).
    pub worker_dir: PathBuf,
    /// Imported reference images and extracted frames.
    pub inputs_dir: PathBuf,
}

impl AppPaths {
    pub fn resolve(app: &AppHandle) -> AppResult<Self> {
        let resolver = app.path();
        let data_dir = resolver.app_local_data_dir()?;
        let config_dir = resolver.app_config_dir()?;
        let logs_dir = data_dir.join("logs");
        let runtime_dir = data_dir.join("runtime");
        let installs_dir = data_dir.join("installs");
        let inputs_dir = data_dir.join("inputs");
        let default_outputs_dir = resolver
            .picture_dir()
            .map(|p| p.join("Asset Engine"))
            .unwrap_or_else(|_| data_dir.join("outputs"));

        let worker_dir = resolve_worker_dir(app)?;

        for dir in [&data_dir, &config_dir, &logs_dir, &runtime_dir, &installs_dir, &inputs_dir] {
            std::fs::create_dir_all(dir)?;
        }

        Ok(Self {
            db_path: data_dir.join("asset-engine.sqlite3"),
            data_dir,
            config_dir,
            logs_dir,
            runtime_dir,
            installs_dir,
            default_outputs_dir,
            worker_dir,
            inputs_dir,
        })
    }

    pub fn venv_dir(&self) -> PathBuf {
        self.runtime_dir.join("venv")
    }

    pub fn venv_python(&self) -> PathBuf {
        venv_python(&self.venv_dir())
    }

    pub fn settings_file(&self) -> PathBuf {
        self.config_dir.join("settings.json")
    }

    pub fn catalog_override_file(&self) -> PathBuf {
        self.config_dir.join("models.override.json")
    }
}

pub fn venv_python(venv: &Path) -> PathBuf {
    if cfg!(windows) {
        venv.join("Scripts").join("python.exe")
    } else {
        venv.join("bin").join("python")
    }
}

/// The worker package ships as a bundled resource in release builds and is
/// read straight from the repository during development. An explicit
/// `ASSET_ENGINE_WORKER_DIR` always wins.
fn resolve_worker_dir(app: &AppHandle) -> AppResult<PathBuf> {
    if let Ok(dir) = std::env::var("ASSET_ENGINE_WORKER_DIR") {
        let dir = PathBuf::from(dir);
        if dir.join("asset_worker").is_dir() {
            return Ok(dir);
        }
    }

    let dev_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("worker");
    if cfg!(debug_assertions) && dev_dir.join("asset_worker").is_dir() {
        return Ok(dunce::canonicalize(&dev_dir).unwrap_or(dev_dir));
    }

    let resource = app.path().resource_dir()?.join("worker");
    if resource.join("asset_worker").is_dir() {
        return Ok(dunce::simplified(&resource).to_path_buf());
    }

    if dev_dir.join("asset_worker").is_dir() {
        return Ok(dunce::canonicalize(&dev_dir).unwrap_or(dev_dir));
    }

    Err(AppError::NotFound(
        "the bundled Python worker package (asset_worker) could not be located".into(),
    ))
}

/// Create a filesystem-safe slug from free text.
pub fn slugify(text: &str, max_len: usize) -> String {
    let mut out = String::with_capacity(max_len);
    let mut last_dash = false;
    for ch in text.chars() {
        if out.len() >= max_len {
            break;
        }
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
            last_dash = false;
        } else if !last_dash && !out.is_empty() {
            out.push('-');
            last_dash = true;
        }
    }
    while out.ends_with('-') {
        out.pop();
    }
    if out.is_empty() {
        "untitled".into()
    } else {
        out
    }
}

/// Total size in bytes of every file under `dir` (following symlinks).
pub fn dir_size(dir: &Path) -> u64 {
    walkdir::WalkDir::new(dir)
        .follow_links(true)
        .into_iter()
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_file())
        .filter_map(|e| e.metadata().ok())
        .map(|m| m.len())
        .sum()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slugify_basic() {
        assert_eq!(slugify("A cat, holding a sign!", 40), "a-cat-holding-a-sign");
        assert_eq!(slugify("   ", 10), "untitled");
        assert_eq!(slugify("日本語 only", 20), "only");
        assert!(slugify(&"x".repeat(100), 24).len() <= 24);
    }
}

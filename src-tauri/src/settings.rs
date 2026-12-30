use std::{
    path::{Path, PathBuf},
    sync::Arc,
};

use parking_lot::RwLock;
use serde::{Deserialize, Serialize};

use crate::{
    error::{AppError, AppResult},
    paths::AppPaths,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum MemoryPolicy {
    /// Fastest strategy that fits; FP8 only when it avoids weight streaming.
    #[default]
    Auto,
    /// Prefer FP8 weight storage over any form of offloading.
    Speed,
    /// Never trade precision for memory.
    Quality,
    /// Always stream weights; leaves VRAM for other applications.
    LowVram,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum Toggle {
    #[default]
    Auto,
    On,
    Off,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// Where generated assets are written. `None` = Pictures/Asset Engine.
    pub outputs_dir: Option<PathBuf>,
    /// Hugging Face cache root (HF_HOME). `None` = the standard HF cache.
    pub models_dir: Option<PathBuf>,
    /// Use an existing Python interpreter instead of the managed runtime.
    pub python_path: Option<PathBuf>,
    pub torch_index_url: String,
    /// `git` installs diffusers from main (needed for the newest models), `pypi` uses the release.
    pub diffusers_source: String,
    pub gpu_index: u32,
    pub vram_reserve_gb: f32,
    /// Profile capacity before reserve. None uses detected VRAM. The planner
    /// never increases a detected capacity to meet a larger requested profile.
    pub vram_budget_override_gb: Option<f32>,
    pub memory_policy: MemoryPolicy,
    pub allow_fp8: bool,
    pub vae_tiling: Toggle,
    pub smart_batching: bool,
    pub idle_unload_minutes: u32,
    pub keep_worker_warm: bool,
    pub auto_retry_oom: bool,
    pub simulation_mode: bool,
    pub color_match_segments: bool,
    pub video_crf: u8,
    pub theme: String,
    pub reduce_motion: bool,
    pub telemetry_interval_ms: u64,
    pub notify_on_complete: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            outputs_dir: None,
            models_dir: None,
            python_path: None,
            torch_index_url: "https://download.pytorch.org/whl/cu128".into(),
            diffusers_source: "git".into(),
            gpu_index: 0,
            vram_reserve_gb: 1.25,
            vram_budget_override_gb: None,
            memory_policy: MemoryPolicy::Auto,
            allow_fp8: true,
            vae_tiling: Toggle::Auto,
            smart_batching: true,
            idle_unload_minutes: 10,
            keep_worker_warm: true,
            auto_retry_oom: true,
            simulation_mode: false,
            color_match_segments: true,
            video_crf: 17,
            theme: "dark".into(),
            reduce_motion: false,
            telemetry_interval_ms: 1000,
            notify_on_complete: true,
        }
    }
}

impl Settings {
    /// Clamp values into safe ranges so a hand-edited file cannot wedge the app.
    pub fn sanitized(mut self) -> Self {
        self.vram_reserve_gb = self.vram_reserve_gb.clamp(0.0, 8.0);
        if let Some(b) = self.vram_budget_override_gb {
            self.vram_budget_override_gb = (b > 1.0).then_some(b.min(256.0));
        }
        self.video_crf = self.video_crf.clamp(10, 35);
        self.telemetry_interval_ms = self.telemetry_interval_ms.clamp(250, 10_000);
        self.idle_unload_minutes = self.idle_unload_minutes.min(24 * 60);
        if !matches!(self.diffusers_source.as_str(), "git" | "pypi") {
            self.diffusers_source = "git".into();
        }
        if !matches!(self.theme.as_str(), "dark" | "light" | "system") {
            self.theme = "dark".into();
        }
        if self.torch_index_url.trim().is_empty() {
            self.torch_index_url = Settings::default().torch_index_url;
        }
        for p in [&mut self.outputs_dir, &mut self.models_dir, &mut self.python_path] {
            if p.as_ref().is_some_and(|v| v.as_os_str().is_empty()) {
                *p = None;
            }
        }
        self
    }
}

/// Thread-safe, persisted settings with atomic writes.
#[derive(Clone)]
pub struct SettingsStore {
    path: PathBuf,
    default_outputs: PathBuf,
    inner: Arc<RwLock<Settings>>,
}

impl SettingsStore {
    pub fn load(paths: &AppPaths) -> Self {
        let path = paths.settings_file();
        let settings = std::fs::read_to_string(&path)
            .ok()
            .and_then(|raw| match serde_json::from_str::<Settings>(&raw) {
                Ok(s) => Some(s),
                Err(e) => {
                    tracing::warn!("settings.json is invalid ({e}); falling back to defaults");
                    let _ = std::fs::copy(&path, path.with_extension("json.bak"));
                    None
                }
            })
            .unwrap_or_default()
            .sanitized();
        Self {
            path,
            default_outputs: paths.default_outputs_dir.clone(),
            inner: Arc::new(RwLock::new(settings)),
        }
    }

    pub fn get(&self) -> Settings {
        self.inner.read().clone()
    }

    /// Merge a JSON patch (partial settings object) and persist.
    pub fn update(&self, patch: serde_json::Value) -> AppResult<Settings> {
        // Keep the read, merge and atomic replacement together so concurrent
        // profile and inspector updates cannot overwrite one another.
        let mut settings = self.inner.write();
        let mut current = serde_json::to_value(&*settings)?;
        let (Some(obj), Some(patch_obj)) = (current.as_object_mut(), patch.as_object()) else {
            return Err(AppError::invalid("settings patch must be an object"));
        };
        for (k, v) in patch_obj {
            if !obj.contains_key(k) {
                return Err(AppError::invalid(format!("unknown setting `{k}`")));
            }
            obj.insert(k.clone(), v.clone());
        }
        let next: Settings = serde_json::from_value(current)
            .map_err(|e| AppError::invalid(format!("invalid setting value: {e}")))?;
        let next = next.sanitized();
        write_atomic(&self.path, &serde_json::to_vec_pretty(&next)?)?;
        *settings = next.clone();
        Ok(next)
    }

    pub fn outputs_dir(&self) -> PathBuf {
        self.get().outputs_dir.unwrap_or_else(|| self.default_outputs.clone())
    }
}

pub fn write_atomic(path: &Path, bytes: &[u8]) -> AppResult<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, bytes)?;
    std::fs::rename(&tmp, path)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_clamps() {
        let s = Settings {
            vram_reserve_gb: 99.0,
            video_crf: 2,
            diffusers_source: "weird".into(),
            vram_budget_override_gb: Some(0.5),
            ..Default::default()
        }
        .sanitized();
        assert_eq!(s.vram_reserve_gb, 8.0);
        assert_eq!(s.video_crf, 10);
        assert_eq!(s.diffusers_source, "git");
        assert_eq!(s.vram_budget_override_gb, None);
    }

    #[test]
    fn partial_json_uses_defaults() {
        let s: Settings = serde_json::from_str(r#"{"allowFp8": false}"#).unwrap();
        assert!(!s.allow_fp8);
        assert_eq!(s.video_crf, Settings::default().video_crf);
    }
}

//! Installed-model records and the download manager. Downloads run in a
//! dedicated `python -m asset_worker download` process (resumable, cancellable
//! by killing it) so they never contend with the GPU worker.

use std::{
    collections::{BTreeMap, HashMap},
    path::{Path, PathBuf},
    process::Stdio,
    sync::Arc,
    time::Instant,
};

use chrono::{DateTime, Utc};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::Command,
    sync::oneshot,
};

use crate::{
    catalog::{Catalog, ModelSpec},
    error::{AppError, AppResult},
    logs::{redact, LogBuffer},
    paths::{dir_size, AppPaths},
    runtime::RuntimeManager,
    settings::write_atomic,
    worker::{contain, hide_window},
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallRecord {
    pub model_id: String,
    /// Source role → local snapshot directory.
    pub paths: BTreeMap<String, String>,
    pub size_bytes: u64,
    pub installed_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DownloadState {
    pub model_id: String,
    pub phase: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub files_done: u64,
    pub files_total: u64,
    pub bytes_per_sec: f64,
    pub eta_seconds: Option<f64>,
    pub message: Option<String>,
    pub error_code: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelView {
    #[serde(flatten)]
    pub spec: ModelSpec,
    pub download_gb: f32,
    pub installed: bool,
    pub install: Option<InstallRecord>,
    pub download: Option<DownloadState>,
    pub loaded: bool,
    pub resolutions: Vec<ResolutionOption>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolutionOption {
    pub tier: String,
    pub aspect: String,
    pub width: u32,
    pub height: u32,
}

struct ActiveDownload {
    state: DownloadState,
    kill: Option<oneshot::Sender<()>>,
}

#[derive(Clone)]
pub struct ModelManager {
    app: AppHandle,
    paths: AppPaths,
    runtime: RuntimeManager,
    logs: LogBuffer,
    downloads: Arc<Mutex<HashMap<String, ActiveDownload>>>,
    slots: Arc<tokio::sync::Semaphore>,
}

impl ModelManager {
    pub fn new(app: AppHandle, paths: AppPaths, runtime: RuntimeManager, logs: LogBuffer) -> Self {
        Self { app, paths, runtime, logs, downloads: Arc::new(Mutex::new(HashMap::new())), slots: Arc::new(tokio::sync::Semaphore::new(1)) }
    }

    fn record_path(&self, model_id: &str) -> PathBuf {
        self.paths.installs_dir.join(format!("{model_id}.json"))
    }

    /// The install record, only if every recorded path still exists.
    pub fn install(&self, model_id: &str) -> Option<InstallRecord> {
        let raw = std::fs::read_to_string(self.record_path(model_id)).ok()?;
        let rec: InstallRecord = serde_json::from_str(&raw).ok()?;
        rec.paths.values().all(|p| Path::new(p).is_dir()).then_some(rec)
    }

    pub fn require_install(&self, spec: &ModelSpec) -> AppResult<InstallRecord> {
        self.install(&spec.id).ok_or_else(|| AppError::ModelNotInstalled(spec.name.clone()))
    }

    pub fn views(&self, catalog: &Catalog, loaded: Option<&str>) -> Vec<ModelView> {
        let downloads = self.downloads.lock();
        catalog
            .models
            .iter()
            .map(|spec| {
                let install = self.install(&spec.id);
                let resolutions = spec
                    .tiers
                    .iter()
                    .flat_map(|t| {
                        catalog.aspects.iter().map(move |a| {
                            let (w, h) = crate::catalog::resolution_for(a.w, a.h, t.pixels, &spec.constraints);
                            ResolutionOption { tier: t.id.clone(), aspect: a.id.clone(), width: w, height: h }
                        })
                    })
                    .collect();
                ModelView {
                    download_gb: spec.download_gb(),
                    installed: install.is_some(),
                    install,
                    download: downloads.get(&spec.id).map(|d| d.state.clone()),
                    loaded: loaded == Some(spec.id.as_str()),
                    resolutions,
                    spec: spec.clone(),
                }
            })
            .collect()
    }

    fn emit_state(&self, state: &DownloadState) {
        let _ = self.app.emit("model://download", state);
    }

    pub fn cancel_download(&self, model_id: &str) {
        if let Some(d) = self.downloads.lock().get_mut(model_id) {
            if let Some(kill) = d.kill.take() {
                let _ = kill.send(());
            }
        }
    }

    pub fn start_download(&self, spec: &ModelSpec) -> AppResult<()> {
        if !self.runtime.is_ready() {
            return Err(AppError::RuntimeNotReady("install the Python runtime before downloading models".into()));
        }
        {
            let downloads = self.downloads.lock();
            if downloads.get(&spec.id).is_some_and(|d| d.kill.is_some()) {
                return Err(AppError::msg(format!("{} is already downloading", spec.name)));
            }
        }
        if spec.gated && crate::secrets::get_hf_token().is_none() {
            return Err(AppError::invalid(format!(
                "{} is gated. Accept its license on Hugging Face, then add an access token in Settings › Access.",
                spec.name
            )));
        }

        let (kill_tx, mut kill_rx) = oneshot::channel();
        let waiting = self.slots.available_permits() == 0;
        let initial = DownloadState {
            model_id: spec.id.clone(),
            phase: if waiting { "queued".into() } else { "starting".into() },
            total_bytes: (spec.download_gb() as f64 * 1e9) as u64,
            message: waiting.then(|| "Waiting for the current download to finish".to_string()),
            ..Default::default()
        };
        self.downloads.lock().insert(spec.id.clone(), ActiveDownload { state: initial.clone(), kill: Some(kill_tx) });
        self.emit_state(&initial);

        let this = self.clone();
        let spec = spec.clone();
        tauri::async_runtime::spawn(async move {
            // One model download at a time: parallel snapshot downloads make
            // Xet's congestion control collapse and everything crawls.
            let permit = tokio::select! {
                p = this.slots.clone().acquire_owned() => p.ok(),
                _ = &mut kill_rx => None,
            };
            let result = match permit {
                Some(_permit) => {
                    if let Some(d) = this.downloads.lock().get_mut(&spec.id) {
                        d.state.phase = "starting".into();
                        d.state.message = None;
                    }
                    this.run_download(&spec, kill_rx).await
                }
                None => Err(AppError::msg("Download cancelled before it started.")),
            };
            let mut final_state = this
                .downloads
                .lock()
                .get(&spec.id)
                .map(|d| d.state.clone())
                .unwrap_or_default();
            final_state.model_id = spec.id.clone();
            final_state.bytes_per_sec = 0.0;
            final_state.eta_seconds = None;
            match result {
                Ok(()) => {
                    final_state.phase = "done".into();
                    this.downloads.lock().remove(&spec.id);
                    this.logs.push("info", "models", format!("{} installed", spec.name));
                }
                Err(e) => {
                    let cancelled = e.to_string().contains("cancelled");
                    final_state.phase = if cancelled { "cancelled".into() } else { "failed".into() };
                    final_state.message = Some(e.to_string());
                    final_state.error_code = (!cancelled).then(|| e.code().to_string());
                    this.logs.push(if cancelled { "info" } else { "error" }, "models", format!("{}: {e}", spec.name));
                    if let Some(d) = this.downloads.lock().get_mut(&spec.id) {
                        d.state = final_state.clone();
                        d.kill = None;
                    }
                }
            }
            this.emit_state(&final_state);
            let _ = this.app.emit("model://changed", &spec.id);
        });
        Ok(())
    }

    async fn run_download(&self, spec: &ModelSpec, kill_rx: oneshot::Receiver<()>) -> AppResult<()> {
        let python = self.runtime.python();
        let mut cmd = Command::new(&python);
        cmd.args(["-m", "asset_worker", "download"])
            .current_dir(&self.paths.worker_dir)
            .envs(self.runtime.python_env(false))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        hide_window(&mut cmd);
        let mut child = cmd.spawn().map_err(|e| AppError::msg(format!("could not start downloader: {e}")))?;
        contain(&child);

        let job = json!({
            "modelId": spec.id,
            "sources": spec.sources.iter().map(|s| json!({
                "role": s.role,
                "repo": s.repo,
                "allow": s.allow,
                "ignore": s.ignore,
                "revision": s.revision,
            })).collect::<Vec<_>>(),
        });
        if let Some(mut stdin) = child.stdin.take() {
            stdin.write_all(job.to_string().as_bytes()).await?;
            stdin.write_all(b"\n").await?;
            drop(stdin);
        }

        let stderr = child.stderr.take();
        let logs = self.logs.clone();
        let app = self.app.clone();
        let err_task = tokio::spawn(async move {
            let mut last = Vec::new();
            if let Some(stderr) = stderr {
                let mut lines = BufReader::new(stderr).lines();
                while let Ok(Some(l)) = lines.next_line().await {
                    let l = redact(&l);
                    let entry = logs.push("info", "download", l.clone());
                    let _ = app.emit("worker://log", &entry);
                    last.push(l);
                    if last.len() > 8 {
                        last.remove(0);
                    }
                }
            }
            last
        });

        let stdout = child.stdout.take().ok_or_else(|| AppError::msg("downloader stdout unavailable"))?;
        let mut lines = BufReader::new(stdout).lines();
        let mut done: Option<Value> = None;
        let mut failure: Option<(String, String)> = None;
        let mut last_tick = Instant::now();
        let mut last_bytes = 0u64;
        let mut speed = 0.0f64;
        let mut kill_rx = kill_rx;

        loop {
            tokio::select! {
                line = lines.next_line() => {
                    let Ok(Some(line)) = line else { break };
                    let Ok(msg) = serde_json::from_str::<Value>(&line) else { continue };
                    let event = msg.get("event").and_then(Value::as_str).unwrap_or("");
                    let data = msg.get("data").cloned().unwrap_or(Value::Null);
                    match event {
                        "progress" | "plan" => {
                            let get = |k: &str| data.get(k).and_then(Value::as_u64);
                            let mut guard = self.downloads.lock();
                            if let Some(d) = guard.get_mut(&spec.id) {
                                let s = &mut d.state;
                                s.phase = "downloading".into();
                                if let Some(t) = get("totalBytes").filter(|t| *t > 0) { s.total_bytes = t; }
                                if let Some(b) = get("downloadedBytes") { s.downloaded_bytes = b; }
                                if let Some(f) = get("filesDone") { s.files_done = f; }
                                if let Some(f) = get("filesTotal") { s.files_total = f; }
                                s.message = data.get("message").and_then(Value::as_str).map(str::to_string);
                                let dt = last_tick.elapsed().as_secs_f64();
                                if dt >= 0.5 {
                                    let delta = s.downloaded_bytes.saturating_sub(last_bytes) as f64;
                                    let inst = delta / dt;
                                    speed = if speed == 0.0 { inst } else { speed * 0.7 + inst * 0.3 };
                                    last_tick = Instant::now();
                                    last_bytes = s.downloaded_bytes;
                                    s.bytes_per_sec = speed;
                                    // Only quote an ETA once there is a meaningful rate to extrapolate from.
                                    s.eta_seconds = (speed > 256_000.0).then(|| s.total_bytes.saturating_sub(s.downloaded_bytes) as f64 / speed);
                                }
                                let snapshot = s.clone();
                                drop(guard);
                                self.emit_state(&snapshot);
                            }
                        }
                        "done" => done = Some(data),
                        "error" => {
                            failure = Some((
                                data.get("code").and_then(Value::as_str).unwrap_or("DOWNLOAD_FAILED").to_string(),
                                data.get("message").and_then(Value::as_str).unwrap_or("download failed").to_string(),
                            ));
                        }
                        _ => {}
                    }
                }
                _ = &mut kill_rx => {
                    let _ = child.start_kill();
                    let _ = child.wait().await;
                    return Err(AppError::msg("Download cancelled. Already-downloaded files are kept for resuming."));
                }
            }
        }

        let status = child.wait().await?;
        let tail = err_task.await.unwrap_or_default();
        if let Some((code, message)) = failure {
            return Err(AppError::Worker { code, message, detail: Some(tail.join("\n")) });
        }
        let Some(done) = done.filter(|_| status.success()) else {
            return Err(AppError::msg(format!(
                "Downloader exited unexpectedly{}",
                tail.last().map(|l| format!(": {l}")).unwrap_or_default()
            )));
        };

        {
            let mut guard = self.downloads.lock();
            if let Some(d) = guard.get_mut(&spec.id) {
                d.state.phase = "verifying".into();
                let s = d.state.clone();
                drop(guard);
                self.emit_state(&s);
            }
        }

        let paths: BTreeMap<String, String> = done
            .get("paths")
            .and_then(Value::as_object)
            .map(|m| m.iter().filter_map(|(k, v)| v.as_str().map(|s| (k.clone(), s.to_string()))).collect())
            .unwrap_or_default();
        if paths.is_empty() || spec.sources.iter().any(|s| !paths.contains_key(&s.role)) {
            return Err(AppError::msg("Downloader did not report every source path"));
        }
        let size_bytes = tokio::task::spawn_blocking({
            let p = paths.clone();
            move || p.values().map(|v| dir_size(Path::new(v))).sum::<u64>()
        })
        .await
        .unwrap_or(0);
        let record = InstallRecord { model_id: spec.id.clone(), paths, size_bytes, installed_at: Utc::now() };
        write_atomic(&self.record_path(&spec.id), &serde_json::to_vec_pretty(&record)?)?;
        Ok(())
    }

    /// Remove a model's files from the Hugging Face cache. Repositories shared
    /// with another installed model are kept.
    pub fn delete(&self, catalog: &Catalog, spec: &ModelSpec) -> AppResult<u64> {
        if self.downloads.lock().get(&spec.id).is_some_and(|d| d.kill.is_some()) {
            return Err(AppError::msg("Cancel the running download first"));
        }
        let rec = self.install(&spec.id);
        let mut freed = 0u64;
        if let Some(rec) = &rec {
            let others: Vec<InstallRecord> = catalog
                .models
                .iter()
                .filter(|m| m.id != spec.id)
                .filter_map(|m| self.install(&m.id))
                .collect();
            for snapshot in rec.paths.values() {
                let Some(repo_dir) = hf_repo_dir(Path::new(snapshot)) else {
                    tracing::warn!("refusing to delete non-HF-cache path {snapshot}");
                    continue;
                };
                let shared = others.iter().any(|o| {
                    o.paths.values().any(|p| hf_repo_dir(Path::new(p)).as_deref() == Some(repo_dir.as_path()))
                });
                if shared {
                    continue;
                }
                freed += dir_size(&repo_dir);
                std::fs::remove_dir_all(&repo_dir)?;
                tracing::info!("deleted {}", repo_dir.display());
            }
        }
        let _ = std::fs::remove_file(self.record_path(&spec.id));
        self.downloads.lock().remove(&spec.id);
        let _ = self.app.emit("model://changed", &spec.id);
        Ok(freed)
    }
}

/// `…/models--org--name/snapshots/<rev>` → `…/models--org--name`, only for
/// genuine Hugging Face cache layouts (a guard against deleting anything else).
fn hf_repo_dir(snapshot: &Path) -> Option<PathBuf> {
    let snapshots = snapshot.parent()?;
    if snapshots.file_name()? != "snapshots" {
        return None;
    }
    let repo = snapshots.parent()?;
    repo.file_name()?.to_str()?.starts_with("models--").then(|| repo.to_path_buf())
}

#[cfg(test)]
mod tests {
    use super::hf_repo_dir;
    use std::path::Path;

    #[test]
    fn only_hf_cache_layouts_are_deletable() {
        let p = Path::new("/c/hub/models--Wan-AI--Wan2.2/snapshots/abc123");
        assert_eq!(hf_repo_dir(p).unwrap(), Path::new("/c/hub/models--Wan-AI--Wan2.2"));
        assert!(hf_repo_dir(Path::new("/c/Users/me/Documents/snapshots/x")).is_none());
        assert!(hf_repo_dir(Path::new("/")).is_none());
    }
}

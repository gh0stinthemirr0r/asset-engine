//! Tauri IPC surface. Every command returns `AppResult`, which serializes
//! errors as `{ code, message }` for the frontend.

use std::{path::Path, sync::Arc, time::Duration};

use serde::Serialize;
use serde_json::{json, Value};
use tauri::State;

use crate::{
    catalog::Task,
    db::{AssetQuery, AssetRecord, JobRecord},
    files::ExportReport,
    songplan::{self, SongPlan, SongRequest},
    engine::{Engine, EstimateView, JobProgress, QueueState},
    error::{AppError, AppResult},
    gpu::GpuSnapshot,
    jobs::GenerationRequest,
    logs::LogLine,
    models::ModelView,
    paths::AppPaths,
    runtime::RuntimeStatus,
    secrets,
    settings::Settings,
    worker::WorkerStatus,
};

type E<'a> = State<'a, Arc<Engine>>;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    version: &'static str,
    platform: &'static str,
    arch: &'static str,
    paths: AppPaths,
    outputs_dir: String,
    models_dir: Option<String>,
    debug: bool,
}

#[tauri::command]
pub fn app_info(e: E) -> AppInfo {
    let s = e.settings.get();
    AppInfo {
        version: env!("CARGO_PKG_VERSION"),
        platform: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        paths: e.paths.clone(),
        outputs_dir: e.settings.outputs_dir().display().to_string(),
        models_dir: s.models_dir.map(|p| p.display().to_string()),
        debug: cfg!(debug_assertions),
    }
}

#[tauri::command]
pub fn gpu_snapshot(e: E) -> GpuSnapshot {
    e.gpu.snapshot()
}

// ── Worker ──────────────────────────────────────────────────────────────

#[tauri::command]
pub fn worker_status(e: E) -> WorkerStatus {
    e.worker.status()
}

#[tauri::command]
pub async fn worker_restart(e: E<'_>) -> AppResult<()> {
    e.worker.restart().await?;
    e.wake();
    Ok(())
}

#[tauri::command]
pub async fn worker_stop(e: E<'_>) -> AppResult<()> {
    if e.queue_state().running_job.is_some() {
        return Err(AppError::invalid("A job is running. Cancel it before stopping the worker."));
    }
    e.worker.stop().await;
    Ok(())
}

#[tauri::command]
pub async fn worker_unload(e: E<'_>) -> AppResult<()> {
    if e.queue_state().running_job.is_some() {
        return Err(AppError::invalid("A job is running"));
    }
    if e.worker.is_running().await {
        e.worker.call("unload", json!({}), Some(Duration::from_secs(60))).await?;
    }
    Ok(())
}

// ── Runtime ─────────────────────────────────────────────────────────────

#[tauri::command]
pub fn runtime_status(e: E) -> RuntimeStatus {
    e.runtime.status()
}

#[tauri::command]
pub async fn runtime_check(e: E<'_>) -> AppResult<RuntimeStatus> {
    let s = e.runtime.check().await;
    e.wake();
    Ok(s)
}

#[tauri::command]
pub fn runtime_setup(e: E) -> AppResult<()> {
    e.runtime.start_setup()
}

#[tauri::command]
pub fn runtime_cancel_setup(e: E) {
    e.runtime.cancel_setup();
}

// ── Models ──────────────────────────────────────────────────────────────

#[tauri::command]
pub fn list_models(e: E) -> Vec<ModelView> {
    let loaded = e.worker.loaded_model();
    e.models.views(&e.catalog(), loaded.as_deref())
}

#[tauri::command]
pub fn download_model(e: E, id: String) -> AppResult<()> {
    let catalog = e.catalog();
    let spec = catalog.get(&id)?;
    e.models.start_download(spec)
}

#[tauri::command]
pub fn cancel_download(e: E, id: String) {
    e.models.cancel_download(&id);
}

#[tauri::command]
pub async fn delete_model(e: E<'_>, id: String) -> AppResult<u64> {
    let catalog = e.catalog();
    let spec = catalog.get(&id)?;
    if e.worker.loaded_model().as_deref() == Some(id.as_str()) {
        if e.queue_state().running_job.is_some() {
            return Err(AppError::invalid("This model is busy rendering. Try again when the queue is idle."));
        }
        let _ = e.worker.call("unload", json!({}), Some(Duration::from_secs(60))).await;
    }
    let freed = e.models.delete(&catalog, spec)?;
    Ok(freed)
}

#[tauri::command]
pub fn reload_catalog(e: E) -> AppResult<()> {
    e.reload_catalog()
}

// ── Jobs ────────────────────────────────────────────────────────────────

#[tauri::command]
pub fn estimate_job(e: E, request: GenerationRequest) -> AppResult<EstimateView> {
    e.estimate(&request)
}

/// Plan a song structure for the editor: timing, sections, passes and every
/// diagnostic, without failing on errors (they're part of the result).
#[tauri::command]
pub fn plan_song(e: E, model_id: String, song: SongRequest) -> AppResult<SongPlan> {
    let catalog = e.catalog();
    let model = catalog.get(&model_id)?;
    if !model.supports(Task::T2m) {
        return Err(AppError::invalid("Choose a music model to plan a song."));
    }
    let caps = songplan::ModelCaps { repaint: model.supports(Task::Repaint), lyrics: model.features.lyrics };
    Ok(songplan::plan(&song, caps))
}

#[tauri::command]
pub fn submit_job(e: E, request: GenerationRequest) -> AppResult<Vec<JobRecord>> {
    e.submit(&request)
}

#[tauri::command]
pub async fn cancel_job(e: E<'_>, id: String) -> AppResult<()> {
    e.inner().cancel(&id).await
}

#[tauri::command]
pub fn retry_job(e: E, id: String) -> AppResult<()> {
    e.retry(&id)
}

#[tauri::command]
pub fn delete_job(e: E, id: String) -> AppResult<()> {
    e.db.delete_job(&id)
}

#[tauri::command]
pub fn clear_finished_jobs(e: E) -> AppResult<usize> {
    e.db.clear_finished()
}

#[tauri::command]
pub fn set_job_priority(e: E, id: String, priority: i64) -> AppResult<()> {
    e.db.set_priority(&id, priority.clamp(-100, 100))?;
    e.wake();
    Ok(())
}

#[tauri::command]
pub fn list_jobs(e: E, limit: Option<i64>) -> AppResult<Vec<JobRecord>> {
    e.db.list_jobs(limit.unwrap_or(300).clamp(1, 5000))
}

#[tauri::command]
pub fn job_progress(e: E) -> Option<JobProgress> {
    e.live_progress()
}

#[tauri::command]
pub fn queue_state(e: E) -> QueueState {
    e.queue_state()
}

#[tauri::command]
pub fn set_queue_paused(e: E, paused: bool) {
    e.set_paused(paused);
}

// ── Library ─────────────────────────────────────────────────────────────

#[tauri::command]
pub fn list_assets(e: E, query: Option<AssetQuery>) -> AppResult<Vec<AssetRecord>> {
    let assets = e.db.list_assets(&query.unwrap_or_default())?;
    for a in &assets {
        e.allow_asset_path(Path::new(&a.path));
    }
    Ok(assets)
}

#[tauri::command]
pub fn set_favorite(e: E, id: String, favorite: bool) -> AppResult<()> {
    e.db.set_favorite(&id, favorite)
}

#[tauri::command]
pub fn delete_asset(e: E, id: String, delete_file: bool) -> AppResult<()> {
    let Some(asset) = e.db.delete_asset(&id)? else { return Ok(()) };
    if delete_file {
        for p in [Some(asset.path.as_str()), asset.thumb_path.as_deref()].into_iter().flatten() {
            let path = Path::new(p);
            let safe = path
                .extension()
                .and_then(|x| x.to_str())
                .is_some_and(|x| matches!(x.to_ascii_lowercase().as_str(), "png" | "jpg" | "jpeg" | "webp" | "mp4" | "webm" | "wav" | "flac" | "mp3"));
            if safe && path.is_file() {
                if let Err(err) = std::fs::remove_file(path) {
                    tracing::warn!("could not delete {}: {err}", path.display());
                }
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub fn rename_asset(e: E, id: String, name: String) -> AppResult<AssetRecord> {
    e.rename_asset(&id, &name)
}

#[tauri::command]
pub fn move_asset(e: E, id: String, dir: String) -> AppResult<AssetRecord> {
    e.move_asset(&id, &dir)
}

#[tauri::command]
pub async fn save_asset_as(e: E<'_>, id: String, dest: String) -> AppResult<String> {
    e.save_asset_as(&id, &dest).await
}

#[tauri::command]
pub async fn export_assets(e: E<'_>, ids: Vec<String>, dir: String, image_format: Option<String>, audio_format: Option<String>) -> AppResult<ExportReport> {
    e.export_assets(&ids, &dir, image_format.as_deref(), audio_format.as_deref()).await
}

#[tauri::command]
pub fn library_stats(e: E) -> AppResult<Value> {
    let (total, images, videos) = e.db.asset_stats()?;
    Ok(json!({ "total": total, "images": images, "videos": videos }))
}

#[tauri::command]
pub async fn extract_frame(e: E<'_>, asset_id: String, at: String) -> AppResult<String> {
    e.extract_frame(&asset_id, &at).await
}

#[tauri::command]
pub fn import_image(e: E, path: String) -> AppResult<String> {
    e.import_image(&path)
}

#[tauri::command]
pub fn import_audio(e: E, path: String) -> AppResult<String> {
    e.import_audio(&path)
}

#[tauri::command]
pub async fn add_soundtrack(e: E<'_>, video_id: String, audio_id: String, volume: Option<f32>, fade_seconds: Option<f32>) -> AppResult<AssetRecord> {
    e.add_soundtrack(&video_id, &audio_id, volume.unwrap_or(1.0), fade_seconds.unwrap_or(2.0)).await
}

#[tauri::command]
pub fn prompt_history(e: E, kind: Option<String>) -> AppResult<Vec<String>> {
    e.db.prompt_history(kind.as_deref(), 40)
}

// ── Settings & access ───────────────────────────────────────────────────

#[tauri::command]
pub fn get_settings(e: E) -> Settings {
    e.settings.get()
}

#[tauri::command]
pub async fn update_settings(e: E<'_>, patch: Value) -> AppResult<Settings> {
    let before = e.settings.get();
    let after = e.settings.update(patch)?;
    if before.outputs_dir != after.outputs_dir {
        let dir = e.settings.outputs_dir();
        std::fs::create_dir_all(&dir)?;
        e.allow_asset_path(&dir);
    }
    let restart_worker = before.python_path != after.python_path
        || before.simulation_mode != after.simulation_mode
        || before.models_dir != after.models_dir
        || before.gpu_index != after.gpu_index;
    if before.python_path != after.python_path {
        e.runtime.check().await;
    }
    if restart_worker && e.worker.is_running().await && e.queue_state().running_job.is_none() {
        e.worker.stop().await;
        if after.keep_worker_warm && (e.runtime.is_ready() || after.simulation_mode) {
            let engine = e.inner().clone();
            tauri::async_runtime::spawn(async move {
                let _ = engine.worker.ensure_started().await;
                engine.wake();
            });
        }
    }
    e.wake();
    Ok(after)
}

#[tauri::command]
pub fn hf_token_status() -> Value {
    match secrets::get_hf_token() {
        Some(t) => json!({ "present": true, "hint": secrets::token_hint(&t) }),
        None => json!({ "present": false, "hint": null }),
    }
}

#[tauri::command]
pub fn set_hf_token(token: String) -> AppResult<Value> {
    let t = token.trim();
    if !t.starts_with("hf_") || t.len() < 20 {
        return Err(AppError::invalid("That doesn't look like a Hugging Face token (it should start with hf_)."));
    }
    secrets::set_hf_token(t)?;
    Ok(hf_token_status())
}

#[tauri::command]
pub fn clear_hf_token() -> AppResult<Value> {
    secrets::clear_hf_token()?;
    Ok(hf_token_status())
}

#[tauri::command]
pub async fn verify_hf_token(e: E<'_>) -> AppResult<Value> {
    if secrets::get_hf_token().is_none() {
        return Err(AppError::invalid("No token stored"));
    }
    e.run_util(&["whoami".into()]).await
}

#[tauri::command]
pub fn get_logs(e: E, limit: Option<usize>, source: Option<String>) -> Vec<LogLine> {
    e.logs.tail(limit.unwrap_or(500).min(4000), source.as_deref())
}

//! The engine ties everything together: a single-GPU job scheduler with
//! model-affinity batching, OOM-aware strategy fallback, crash recovery,
//! cancellation (cooperative, then hard), idle unloading and calibration.

use std::{
    path::{Path, PathBuf},
    process::Stdio,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};

use chrono::{Local, Utc};
use parking_lot::{Mutex, RwLock};
use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};
use tokio::{process::Command, sync::Notify};

use crate::{
    catalog::{Catalog, ModelSpec},
    db::{AssetRecord, Db, JobRecord, JobStatus},
    error::{AppError, AppResult},
    files::{self, ExportFailure, ExportReport, ExportedFile},
    gpu::GpuMonitor,
    jobs::{self, ExtendSource, GenerationRequest, NormalizedRequest},
    logs::LogBuffer,
    models::ModelManager,
    paths::{slugify, AppPaths},
    planner::{self, MemoryPlan, OffloadLevel, PlanInput},
    runtime::RuntimeManager,
    settings::SettingsStore,
    worker::{hide_window, WorkerEvent, WorkerManager},
};

const HARD_CANCEL_AFTER: Duration = Duration::from_secs(20);
const PROGRESS_DB_INTERVAL: Duration = Duration::from_millis(1500);

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct JobProgress {
    pub job_id: String,
    pub stage: String,
    pub fraction: f64,
    pub step: Option<u64>,
    pub steps: Option<u64>,
    pub segment: Option<u64>,
    pub segments: Option<u64>,
    pub item: Option<u64>,
    pub items: Option<u64>,
    pub message: Option<String>,
    pub eta_seconds: Option<f64>,
    pub it_per_sec: Option<f64>,
    pub elapsed_seconds: f64,
    pub preview: Option<String>,
}

struct Running {
    job_id: String,
    started: Instant,
    cancel_requested: bool,
    progress: JobProgress,
    last_db_write: Instant,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EstimateView {
    pub request: NormalizedRequest,
    pub plan: MemoryPlan,
    pub warnings: Vec<String>,
    pub eta_seconds: Option<f64>,
    pub installed: bool,
    pub loaded: bool,
    pub jobs: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueState {
    pub paused: bool,
    pub queued: i64,
    pub running_job: Option<String>,
}

pub struct Engine {
    pub app: AppHandle,
    pub db: Db,
    pub catalog: RwLock<Arc<Catalog>>,
    pub settings: SettingsStore,
    pub worker: WorkerManager,
    pub runtime: RuntimeManager,
    pub models: ModelManager,
    pub gpu: GpuMonitor,
    pub paths: AppPaths,
    pub logs: LogBuffer,
    notify: Notify,
    paused: AtomicBool,
    running: Mutex<Option<Running>>,
    last_active: Mutex<Instant>,
}

impl Engine {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        app: AppHandle,
        db: Db,
        catalog: Catalog,
        settings: SettingsStore,
        worker: WorkerManager,
        runtime: RuntimeManager,
        models: ModelManager,
        gpu: GpuMonitor,
        paths: AppPaths,
        logs: LogBuffer,
    ) -> Arc<Self> {
        Arc::new(Self {
            app,
            db,
            catalog: RwLock::new(Arc::new(catalog)),
            settings,
            worker,
            runtime,
            models,
            gpu,
            paths,
            logs,
            notify: Notify::new(),
            paused: AtomicBool::new(false),
            running: Mutex::new(None),
            last_active: Mutex::new(Instant::now()),
        })
    }

    pub fn catalog(&self) -> Arc<Catalog> {
        self.catalog.read().clone()
    }

    pub fn reload_catalog(&self) -> AppResult<()> {
        let c = Catalog::load(&self.paths.catalog_override_file())?;
        *self.catalog.write() = Arc::new(c);
        let _ = self.app.emit("model://changed", "*");
        Ok(())
    }

    /// Spawn the scheduler, the worker-event pump and the idle reaper.
    pub fn start(self: &Arc<Self>) {
        match self.db.recover_interrupted() {
            Ok(n) if n > 0 => {
                tracing::warn!("re-queued {n} job(s) interrupted by the last shutdown");
                self.logs.push("warning", "app", format!("Recovered {n} interrupted job(s)"));
            }
            Err(e) => tracing::error!("could not recover interrupted jobs: {e}"),
            _ => {}
        }
        let this = self.clone();
        tauri::async_runtime::spawn(async move { this.scheduler_loop().await });
        let this = self.clone();
        tauri::async_runtime::spawn(async move { this.event_pump().await });
        let this = self.clone();
        tauri::async_runtime::spawn(async move { this.idle_reaper().await });
        let this = self.clone();
        tauri::async_runtime::spawn(async move {
            this.runtime.check().await;
            let s = this.settings.get();
            if s.keep_worker_warm && (this.runtime.is_ready() || s.simulation_mode) {
                if let Err(e) = this.worker.ensure_started().await {
                    tracing::warn!("warm start failed: {e}");
                }
            }
            this.notify.notify_one();
        });
    }

    pub fn wake(&self) {
        self.notify.notify_one();
    }

    pub fn queue_state(&self) -> QueueState {
        QueueState {
            paused: self.paused.load(Ordering::SeqCst),
            queued: self.db.queued_count().unwrap_or(0),
            running_job: self.running.lock().as_ref().map(|r| r.job_id.clone()),
        }
    }

    pub fn set_paused(&self, paused: bool) {
        self.paused.store(paused, Ordering::SeqCst);
        let _ = self.app.emit("queue://state", &self.queue_state());
        self.wake();
    }

    pub fn live_progress(&self) -> Option<JobProgress> {
        self.running.lock().as_ref().map(|r| {
            let mut p = r.progress.clone();
            p.elapsed_seconds = r.started.elapsed().as_secs_f64();
            p
        })
    }

    fn emit_job(&self, id: &str) {
        if let Ok(Some(job)) = self.db.get_job(id) {
            let _ = self.app.emit("job://updated", &job);
        }
        let _ = self.app.emit("queue://state", &self.queue_state());
    }

    // ── Requests ────────────────────────────────────────────────────────

    fn resolve_extend(&self, req: &GenerationRequest) -> AppResult<Option<ExtendSource>> {
        let Some(asset_id) = &req.extend_from_asset else { return Ok(None) };
        let asset = self.db.get_asset(asset_id)?.ok_or_else(|| AppError::NotFound("the clip to extend".into()))?;
        if asset.kind != "video" {
            return Err(AppError::invalid("Only video assets can be extended"));
        }
        Ok(Some(ExtendSource { asset_id: asset.id, path: asset.path }))
    }

    fn plan_for(&self, model: &ModelSpec, req: &NormalizedRequest, min_level: Option<OffloadLevel>) -> MemoryPlan {
        let settings = self.settings.get();
        let mut input = PlanInput {
            model,
            workload: req.workload(),
            gpu_total_gb: self.gpu.total_vram_gb(),
            system_ram_gb: self.gpu.system_ram_gb(),
            settings: &settings,
            min_level,
            overrides: req.strategy,
            calibration: 1.0,
        };
        let first = planner::plan(&input);
        let ratio = self
            .db
            .calibration(&model.id, first.level.index() as i64)
            .ok()
            .flatten()
            .filter(|c| c.samples >= 1 && c.vram_ratio > 0.0)
            .map(|c| c.vram_ratio as f32);
        match ratio {
            Some(r) if (r - 1.0).abs() > 0.03 => {
                input.calibration = r;
                planner::plan(&input)
            }
            _ => first,
        }
    }

    pub fn estimate(&self, req: &GenerationRequest) -> AppResult<EstimateView> {
        let catalog = self.catalog();
        let extend = self.resolve_extend(req)?;
        let n = jobs::normalize(&catalog, req, extend, self.settings.get().color_match_segments)?;
        let model = catalog.get(&n.request.model_id)?;
        let plan = self.plan_for(model, &n.request, None);
        let loaded = self.worker.loaded_model().as_deref() == Some(model.id.as_str());
        let jobs = jobs::split_takes(n.request.clone()).len() as u32;
        let eta = self
            .db
            .calibration(&model.id, plan.level.index() as i64)
            .ok()
            .flatten()
            .filter(|c| c.sec_per_unit > 0.0)
            .map(|c| {
                let load = if loaded { 0.0 } else { model.components.iter().map(|c| c.gb as f64).sum::<f64>() / 1.6 };
                n.request.work_units(model) * c.sec_per_unit + load
            });
        Ok(EstimateView {
            installed: self.settings.get().simulation_mode || self.models.install(&model.id).is_some(),
            loaded,
            plan,
            warnings: n.warnings,
            eta_seconds: eta,
            request: n.request,
            jobs,
        })
    }

    pub fn submit(&self, req: &GenerationRequest) -> AppResult<Vec<JobRecord>> {
        let catalog = self.catalog();
        let extend = self.resolve_extend(req)?;
        let n = jobs::normalize(&catalog, req, extend, self.settings.get().color_match_segments)?;
        let model = catalog.get(&n.request.model_id)?;
        let plan = self.plan_for(model, &n.request, None);
        if !self.settings.get().simulation_mode {
            if self.models.install(&model.id).is_none() {
                return Err(AppError::ModelNotInstalled(format!("{}. Download it from the Models page", model.name)));
            }
            plan.require_fit()?;
        }
        let mut out = Vec::new();
        for take in jobs::split_takes(n.request) {
            let id = uuid::Uuid::new_v4().to_string();
            self.db.insert_job(&id, &take, Some(&plan))?;
            if let Some(job) = self.db.get_job(&id)? {
                let _ = self.app.emit("job://updated", &job);
                out.push(job);
            }
        }
        tracing::info!(count = out.len(), model = %model.id, "jobs submitted");
        let _ = self.app.emit("queue://state", &self.queue_state());
        self.wake();
        Ok(out)
    }

    pub async fn cancel(self: &Arc<Self>, id: &str) -> AppResult<()> {
        if self.db.cancel_queued(id)? {
            self.emit_job(id);
            return Ok(());
        }
        let is_running = {
            let mut g = self.running.lock();
            match g.as_mut() {
                Some(r) if r.job_id == id => {
                    r.cancel_requested = true;
                    r.progress.stage = "cancelling".into();
                    true
                }
                _ => false,
            }
        };
        if !is_running {
            return Ok(());
        }
        if let Some(p) = self.live_progress() {
            let _ = self.app.emit("job://progress", &p);
        }
        let _ = self.worker.notify("cancel", json!({ "jobId": id })).await;
        let this = self.clone();
        let id = id.to_string();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(HARD_CANCEL_AFTER).await;
            let still = this.running.lock().as_ref().is_some_and(|r| r.job_id == id);
            if still {
                tracing::warn!("job {id} ignored cooperative cancel; terminating worker");
                this.logs.push("warning", "app", "Cancellation timed out, so the worker was terminated");
                this.worker.kill().await;
            }
        });
        Ok(())
    }

    pub fn retry(&self, id: &str) -> AppResult<()> {
        let job = self.db.get_job(id)?.ok_or_else(|| AppError::NotFound(format!("job {id}")))?;
        if !job.status.is_terminal() || job.status == JobStatus::Completed {
            return Err(AppError::invalid("Only failed or cancelled jobs can be retried"));
        }
        self.db.reset_for_retry(id)?;
        self.emit_job(id);
        self.wake();
        Ok(())
    }

    // ── Scheduler ───────────────────────────────────────────────────────

    async fn scheduler_loop(self: Arc<Self>) {
        loop {
            tokio::select! {
                _ = self.notify.notified() => {}
                _ = tokio::time::sleep(Duration::from_secs(3)) => {}
            }
            if self.paused.load(Ordering::SeqCst) || self.running.lock().is_some() {
                continue;
            }
            let settings = self.settings.get();
            if !settings.simulation_mode && !self.runtime.is_ready() {
                continue;
            }
            let prefer = if settings.smart_batching { self.worker.loaded_model() } else { None };
            let job = match self.db.next_queued(prefer.as_deref()) {
                Ok(Some(j)) => j,
                Ok(None) => continue,
                Err(e) => {
                    tracing::error!("queue read failed: {e}");
                    continue;
                }
            };
            *self.last_active.lock() = Instant::now();
            self.run_job(job).await;
            *self.last_active.lock() = Instant::now();
            self.notify.notify_one();
        }
    }

    async fn run_job(self: &Arc<Self>, job: JobRecord) {
        let id = job.id.clone();
        {
            *self.running.lock() = Some(Running {
                job_id: id.clone(),
                started: Instant::now(),
                cancel_requested: false,
                progress: JobProgress { job_id: id.clone(), stage: "preparing".into(), ..Default::default() },
                last_db_write: Instant::now(),
            });
        }
        let outcome = self.execute(&job).await;
        let cancel_requested = self.running.lock().as_ref().is_some_and(|r| r.cancel_requested);
        let elapsed = self.running.lock().as_ref().map(|r| r.started.elapsed().as_secs_f64()).unwrap_or(0.0);
        *self.running.lock() = None;

        match outcome {
            Ok(()) => {}
            Err(e) => self.handle_failure(&job, e, cancel_requested, elapsed),
        }
        self.emit_job(&id);
    }

    fn handle_failure(&self, job: &JobRecord, e: AppError, cancel_requested: bool, elapsed: f64) {
        let settings = self.settings.get();
        let code = e.code().to_string();
        let current_level = job.plan.as_ref().map(|p| p.level);
        let cancelled = cancel_requested || code == "CANCELLED";
        tracing::warn!(job = %job.id, %code, "job ended: {e}");

        if cancelled {
            let _ = self.db.fail_job(&job.id, JobStatus::Cancelled, "CANCELLED", "Cancelled", None);
            self.logs.push("info", "app", format!("Job {} cancelled after {:.0}s", short(&job.id), elapsed));
            return;
        }
        if code == "OOM" && settings.auto_retry_oom {
            let catalog = self.catalog();
            let next = self.db.get_job(&job.id).ok().flatten()
                .and_then(|j| j.plan).map(|p| p.level).or(current_level)
                .and_then(|level| level.next_for(catalog.get(&job.model_id).ok()?));
            if let Some(next) = next {
                let msg = format!("Out of GPU memory. Retrying with {}", next.label());
                self.logs.push("warning", "app", format!("Job {}: {msg}", short(&job.id)));
                let _ = self.db.requeue(&job.id, Some(next.index() as i64), &msg, true);
                let _ = self.app.emit("job://notice", json!({ "jobId": job.id, "kind": "oom-retry", "message": msg }));
                return;
            }
        }
        if code == "WORKER_CRASHED" && job.attempt < 1 {
            let msg = "The worker crashed, so the job will retry once";
            let _ = self.db.requeue(&job.id, None, msg, true);
            self.logs.push("warning", "app", format!("Job {}: {msg}", short(&job.id)));
            return;
        }
        let _ = self.db.fail_job(&job.id, JobStatus::Failed, &code, &e.to_string(), e.detail());
        self.logs.push("error", "app", format!("Job {} failed: {e}", short(&job.id)));
    }

    async fn execute(self: &Arc<Self>, job: &JobRecord) -> AppResult<()> {
        let started = Instant::now();
        let catalog = self.catalog();
        let model = catalog.get(&job.model_id)?.clone();
        let settings = self.settings.get();
        let simulation = settings.simulation_mode;
        let install = if simulation { None } else { Some(self.models.require_install(&model)?) };

        let min_level = job.min_level.and_then(OffloadLevel::from_index);
        let plan = self.plan_for(&model, &job.request, min_level);
        self.db.mark_running(&job.id, &plan)?;
        if !simulation {
            plan.require_fit()?;
        }
        self.emit_job(&job.id);
        self.set_stage(&job.id, "starting worker", None);

        self.worker.ensure_started().await?;

        if self.running.lock().as_ref().is_some_and(|r| r.cancel_requested) {
            return Err(AppError::Worker { code: "CANCELLED".into(), message: "Cancelled".into(), detail: None });
        }

        let day = Local::now().format("%Y-%m-%d").to_string();
        let out_dir = self.settings.outputs_dir().join(&day);
        std::fs::create_dir_all(&out_dir)?;
        let stem = format!(
            "{}_{}_{}",
            Local::now().format("%H%M%S"),
            slugify(&job.request.title(), 40),
            short(&job.id)
        );

        let r = &job.request;
        let params = json!({
            "jobId": job.id,
            "model": {
                "id": model.id,
                "name": model.name,
                "adapter": model.adapter,
                "kind": model.kind,
                "tasks": model.tasks,
                "paths": install.as_ref().map(|i| json!(i.paths)).unwrap_or(json!({})),
                "options": model.options,
                "components": model.components,
                "features": model.features,
                "audio": model.audio,
            },
            "plan": {
                "level": plan.level.as_str(),
                "fp8": plan.fp8,
                "vaeTiling": plan.vae_tiling,
                // Enforced inside the worker so an overrun raises a real OOM
                // (and triggers fallback) instead of spilling into shared memory.
                "budgetGb": plan.estimate.budget_gb,
                "pinMemory": plan.pin_memory,
            },
            "task": r.task,
            "prompt": r.prompt,
            "negativePrompt": r.negative_prompt,
            "width": r.width,
            "height": r.height,
            "frames": r.frames.map(|f| f.frames_per_segment),
            "segments": r.frames.map(|f| f.segments).unwrap_or(1).max(r.song_passes()),
            "fps": r.frames.map(|f| f.fps),
            "steps": r.steps,
            "guidance": r.guidance,
            "guidance2": r.guidance2,
            "seed": r.seed,
            "count": r.count,
            "images": r.images,
            "extendFrom": r.extend_from.as_ref().map(|e| e.path.clone()),
            "colorMatch": r.color_match,
            "audio": r.audio,
            "audioSeconds": r.audio_seconds,
            "music": r.music,
            "voice": r.voice,
            "title": r.title(),
            "output": { "dir": out_dir, "stem": stem, "crf": settings.video_crf },
            "metadata": {
                "app": "Asset Engine",
                "version": env!("CARGO_PKG_VERSION"),
                "model": model.name,
                "modelId": model.id,
                "prompt": r.prompt,
                "seed": r.seed,
                "steps": r.steps,
                "guidance": r.guidance,
                "task": r.task,
                "voice": r.voice,
            },
        });

        let result = self.worker.call("generate", params, None).await?;
        self.ingest(job, &model, &plan, &result, started.elapsed().as_secs_f64())?;
        Ok(())
    }

    fn ingest(&self, job: &JobRecord, model: &ModelSpec, plan: &MemoryPlan, result: &Value, wall: f64) -> AppResult<()> {
        let outputs = result.get("outputs").and_then(Value::as_array).cloned().unwrap_or_default();
        if outputs.is_empty() {
            return Err(AppError::msg("the worker returned no outputs"));
        }
        let mut ids = Vec::new();
        for o in outputs {
            let path = o.get("path").and_then(Value::as_str).ok_or_else(|| AppError::msg("output without a path"))?;
            let id = uuid::Uuid::new_v4().to_string();
            let file_size = std::fs::metadata(path).map(|m| m.len() as i64).ok();
            let asset = AssetRecord {
                id: id.clone(),
                job_id: Some(job.id.clone()),
                created_at: Utc::now(),
                kind: o.get("kind").and_then(Value::as_str).unwrap_or(job.request.kind_str()).to_string(),
                path: path.to_string(),
                thumb_path: o.get("thumbnail").and_then(Value::as_str).map(str::to_string),
                width: o.get("width").and_then(Value::as_i64),
                height: o.get("height").and_then(Value::as_i64),
                frames: o.get("frames").and_then(Value::as_i64),
                fps: o.get("fps").and_then(Value::as_f64),
                duration_s: o.get("durationS").and_then(Value::as_f64),
                model_id: Some(model.id.clone()),
                task: Some(job.request.task.as_str().to_string()),
                prompt: Some(job.request.title()),
                seed: o.get("seed").and_then(Value::as_i64).or(Some(job.request.seed as i64)),
                request: Some(json!({ "request": job.request, "plan": plan.summary })),
                favorite: false,
                file_size,
            };
            self.allow_asset_path(Path::new(path));
            self.db.insert_asset(&asset)?;
            let _ = self.app.emit("asset://created", &asset);
            ids.push(id);
        }

        let metrics = result.get("metrics").cloned().unwrap_or(Value::Null);
        let peak = metrics.get("peakVramGb").and_then(Value::as_f64);
        self.db.complete_job(&job.id, &ids, peak, wall)?;

        // Calibrate against the uncalibrated estimate for the same strategy.
        let settings = self.settings.get();
        let raw = planner::estimate(
            &PlanInput {
                model,
                workload: job.request.workload(),
                gpu_total_gb: self.gpu.total_vram_gb(),
                system_ram_gb: self.gpu.system_ram_gb(),
                settings: &settings,
                min_level: None,
                overrides: Default::default(),
                calibration: 1.0,
            },
            plan.level,
            plan.fp8,
            plan.vae_tiling,
        );
        // The worker reports PyTorch's reserved peak; the estimate also counts the CUDA context.
        let ratio = peak.filter(|p| *p > 0.5 && raw.peak_gb > 0.5).map(|p| (p + 0.45) / raw.peak_gb as f64);
        let denoise = metrics.get("denoiseSeconds").and_then(Value::as_f64);
        let units = job.request.work_units(model);
        let spu = denoise.filter(|_| units > 0.0).map(|d| d / units);
        if !settings.simulation_mode {
            let _ = self.db.record_calibration(&model.id, plan.level.index() as i64, ratio, spu);
        }
        self.logs.push(
            "info",
            "app",
            format!(
                "Job {} completed in {:.1}s{}",
                short(&job.id),
                wall,
                peak.map(|p| format!(" · peak {p:.2} GB")).unwrap_or_default()
            ),
        );
        Ok(())
    }

    fn set_stage(&self, job_id: &str, stage: &str, message: Option<&str>) {
        let snapshot = {
            let mut g = self.running.lock();
            let Some(r) = g.as_mut().filter(|r| r.job_id == job_id) else { return };
            r.progress.stage = stage.into();
            r.progress.message = message.map(str::to_string);
            let mut p = r.progress.clone();
            p.elapsed_seconds = r.started.elapsed().as_secs_f64();
            p
        };
        let _ = self.db.update_progress(job_id, snapshot.fraction, stage, message);
        let _ = self.app.emit("job://progress", &snapshot);
    }

    // ── Worker events ───────────────────────────────────────────────────

    async fn event_pump(self: Arc<Self>) {
        let mut rx = self.worker.subscribe();
        loop {
            match rx.recv().await {
                Ok(WorkerEvent::Event { name, data }) => match name.as_str() {
                    "progress" => self.on_progress(&data),
                    "model" => {
                        let _ = self.app.emit("model://changed", data.get("modelId").cloned().unwrap_or(Value::Null));
                    }
                    "notice" => {
                        let _ = self.app.emit("job://notice", &data);
                    }
                    _ => {}
                },
                Ok(WorkerEvent::Exited { expected, message }) => {
                    let _ = self.app.emit("model://changed", "*");
                    if !expected {
                        let _ = self.app.emit(
                            "job://notice",
                            json!({ "kind": "worker-crash", "message": format!("Inference worker stopped unexpectedly: {message}") }),
                        );
                    }
                }
                Err(tokio::sync::broadcast::error::RecvError::Lagged(n)) => {
                    tracing::debug!("event pump lagged by {n}");
                }
                Err(_) => break,
            }
        }
    }

    fn on_progress(&self, data: &Value) {
        let Some(job_id) = data.get("jobId").and_then(Value::as_str) else { return };
        let (snapshot, write) = {
            let mut g = self.running.lock();
            let Some(r) = g.as_mut().filter(|r| r.job_id == job_id) else { return };
            let p = &mut r.progress;
            let u = |k: &str| data.get(k).and_then(Value::as_u64);
            let f = |k: &str| data.get(k).and_then(Value::as_f64);
            if !r.cancel_requested {
                if let Some(s) = data.get("stage").and_then(Value::as_str) {
                    p.stage = s.to_string();
                }
            }
            if let Some(v) = f("fraction") {
                p.fraction = v.clamp(0.0, 1.0);
            }
            p.step = u("step").or(p.step);
            p.steps = u("steps").or(p.steps);
            p.segment = u("segment").or(p.segment);
            p.segments = u("segments").or(p.segments);
            p.item = u("item").or(p.item);
            p.items = u("items").or(p.items);
            p.it_per_sec = f("itPerSec").or(p.it_per_sec);
            p.eta_seconds = f("etaSeconds");
            p.message = data.get("message").and_then(Value::as_str).map(str::to_string);
            if let Some(prev) = data.get("preview").and_then(Value::as_str) {
                p.preview = Some(prev.to_string());
            }
            let mut snap = p.clone();
            snap.elapsed_seconds = r.started.elapsed().as_secs_f64();
            let write = r.last_db_write.elapsed() >= PROGRESS_DB_INTERVAL;
            if write {
                r.last_db_write = Instant::now();
            }
            (snap, write)
        };
        if write {
            let _ = self.db.update_progress(job_id, snapshot.fraction, &snapshot.stage, snapshot.message.as_deref());
        }
        let _ = self.app.emit("job://progress", &snapshot);
    }

    async fn idle_reaper(self: Arc<Self>) {
        let mut unloaded_at: Option<Instant> = None;
        loop {
            tokio::time::sleep(Duration::from_secs(20)).await;
            let s = self.settings.get();
            if self.running.lock().is_some() || s.idle_unload_minutes == 0 {
                unloaded_at = None;
                continue;
            }
            let idle = self.last_active.lock().elapsed();
            let limit = Duration::from_secs(s.idle_unload_minutes as u64 * 60);
            if idle < limit {
                unloaded_at = None;
                continue;
            }
            if self.worker.loaded_model().is_some() {
                tracing::info!("idle for {}s, releasing VRAM", idle.as_secs());
                let _ = self.worker.call("unload", json!({}), Some(Duration::from_secs(60))).await;
                self.logs.push("info", "app", "Model unloaded after idle timeout");
                unloaded_at = Some(Instant::now());
            } else if !s.keep_worker_warm && self.worker.is_running().await && unloaded_at.is_some_and(|t| t.elapsed() > limit) {
                tracing::info!("stopping idle worker");
                self.worker.stop().await;
            }
        }
    }

    // ── Utilities ───────────────────────────────────────────────────────

    pub fn allow_asset_path(&self, path: &Path) {
        let dir = if path.is_dir() { path } else { path.parent().unwrap_or(path) };
        let _ = self.app.asset_protocol_scope().allow_directory(dir, true);
    }

    /// Run a short-lived utility (`python -m asset_worker util …`) that does
    /// not need the GPU, e.g. frame extraction. Returns its final JSON line.
    pub async fn run_util(&self, args: &[String]) -> AppResult<Value> {
        let python = self.runtime.python();
        if !python.is_file() {
            return Err(AppError::RuntimeNotReady("install the Python runtime first".into()));
        }
        let mut cmd = Command::new(&python);
        cmd.args(["-m", "asset_worker", "util"])
            .args(args)
            .current_dir(&self.paths.worker_dir)
            .envs(self.runtime.python_env(true))
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        hide_window(&mut cmd);
        let out = tokio::time::timeout(Duration::from_secs(120), cmd.output())
            .await
            .map_err(|_| AppError::Timeout("utility process".into()))??;
        let stdout = String::from_utf8_lossy(&out.stdout);
        let v = stdout
            .lines()
            .rev()
            .find_map(|l| serde_json::from_str::<Value>(l.trim()).ok())
            .ok_or_else(|| AppError::msg(String::from_utf8_lossy(&out.stderr).lines().last().unwrap_or("utility failed").to_string()))?;
        if let Some(err) = v.get("error").and_then(Value::as_str) {
            return Err(AppError::msg(err.to_string()));
        }
        Ok(v)
    }

    pub async fn extract_frame(&self, asset_id: &str, at: &str) -> AppResult<String> {
        let asset = self.db.get_asset(asset_id)?.ok_or_else(|| AppError::NotFound("asset".into()))?;
        if asset.kind != "video" {
            return Ok(asset.path);
        }
        let out = self.paths.inputs_dir.join(format!("frame_{}_{}.png", short(&asset.id), slugify(at, 12)));
        let v = self
            .run_util(&[
                "extract-frame".into(),
                "--video".into(),
                asset.path.clone(),
                "--at".into(),
                at.into(),
                "--out".into(),
                out.display().to_string(),
            ])
            .await?;
        let path = v.get("path").and_then(Value::as_str).map(str::to_string).unwrap_or_else(|| out.display().to_string());
        self.allow_asset_path(Path::new(&path));
        Ok(path)
    }

    /// Copy an external audio file into app storage (cover / repaint sources).
    pub fn import_audio(&self, src: &str) -> AppResult<String> {
        let src = PathBuf::from(src);
        let ext = src
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .filter(|e| matches!(e.as_str(), "wav" | "mp3" | "flac" | "ogg" | "m4a" | "aac" | "opus"))
            .ok_or_else(|| AppError::invalid("Use a WAV, MP3, FLAC, OGG, M4A, AAC or Opus file"))?;
        if !src.is_file() {
            return Err(AppError::invalid(format!("{} is not a file", src.display())));
        }
        let outputs = self.settings.outputs_dir();
        if src.starts_with(&self.paths.inputs_dir) || src.starts_with(&outputs) {
            self.allow_asset_path(&src);
            return Ok(src.display().to_string());
        }
        let dst = self.paths.inputs_dir.join(format!("{}.{ext}", uuid::Uuid::new_v4()));
        std::fs::copy(&src, &dst)?;
        self.allow_asset_path(&dst);
        Ok(dst.display().to_string())
    }

    /// Score a video with a music track: mux the track (trimmed or padded to
    /// the clip, with a fade-out) into a new video asset.
    pub async fn add_soundtrack(&self, video_id: &str, audio_id: &str, volume: f32, fade_seconds: f32) -> AppResult<AssetRecord> {
        let video = self.db.get_asset(video_id)?.ok_or_else(|| AppError::NotFound("video asset".into()))?;
        let track = self.db.get_asset(audio_id)?.ok_or_else(|| AppError::NotFound("music asset".into()))?;
        if video.kind != "video" || track.kind != "audio" {
            return Err(AppError::invalid("Choose a video and a music track"));
        }
        let src = PathBuf::from(&video.path);
        let stem = src.file_stem().and_then(|s| s.to_str()).unwrap_or("video");
        let out = src.with_file_name(format!("{stem}_scored_{}.mp4", short(&track.id)));
        self.run_util(&[
            "mux-audio".into(),
            "--video".into(),
            video.path.clone(),
            "--audio".into(),
            track.path.clone(),
            "--out".into(),
            out.display().to_string(),
            "--volume".into(),
            format!("{:.3}", volume.clamp(0.0, 2.0)),
            "--fade".into(),
            format!("{:.3}", fade_seconds.clamp(0.0, 10.0)),
        ])
        .await?;
        let asset = AssetRecord {
            id: uuid::Uuid::new_v4().to_string(),
            job_id: video.job_id.clone(),
            created_at: Utc::now(),
            path: out.display().to_string(),
            file_size: std::fs::metadata(&out).map(|m| m.len() as i64).ok(),
            prompt: Some(format!("{} ♪ {}", video.prompt.clone().unwrap_or_default(), track.prompt.clone().unwrap_or_default())),
            favorite: false,
            ..video
        };
        self.allow_asset_path(&out);
        self.db.insert_asset(&asset)?;
        let _ = self.app.emit("asset://created", &asset);
        Ok(asset)
    }

    // ── File management ─────────────────────────────────────────────────

    fn asset_file(&self, id: &str) -> AppResult<(AssetRecord, PathBuf)> {
        let asset = self.db.get_asset(id)?.ok_or_else(|| AppError::NotFound("asset".into()))?;
        let path = PathBuf::from(&asset.path);
        if !path.is_file() {
            return Err(AppError::invalid(format!("{} no longer exists. Was it moved or deleted outside the app?", path.display())));
        }
        Ok((asset, path))
    }

    fn ensure_not_in_use(&self, path: &Path) -> AppResult<()> {
        if self.db.file_in_use(&path.display().to_string())? {
            return Err(AppError::invalid("A queued or running job uses this file. Wait for it to finish, then try again."));
        }
        Ok(())
    }

    fn file_changed(&self, asset: &AssetRecord, previous_path: &str) {
        self.allow_asset_path(Path::new(&asset.path));
        let _ = self.app.emit("asset://updated", json!({ "asset": asset, "previousPath": previous_path }));
    }

    /// Rename an asset's file in place (its thumbnail follows).
    pub fn rename_asset(&self, id: &str, name: &str) -> AppResult<AssetRecord> {
        let (asset, src) = self.asset_file(id)?;
        let ext = files::ext_of(&src);
        let stem = files::clean_stem(name, &ext)?;
        let old_stem = src.file_stem().and_then(|s| s.to_str()).unwrap_or_default().to_string();
        let dst = src.with_file_name(if ext.is_empty() { stem.clone() } else { format!("{stem}.{ext}") });
        if dst == src {
            return Ok(asset);
        }
        if dst.exists() && !files::same_path_ignoring_case(&dst, &src) {
            return Err(AppError::invalid(format!("A file named “{}” already exists in this folder.", dst.file_name().unwrap_or_default().to_string_lossy())));
        }
        self.ensure_not_in_use(&src)?;
        std::fs::rename(&src, &dst).map_err(|e| files::io_error("rename", &src, e))?;

        let mut thumb = asset.thumb_path.clone();
        if let Some(t) = asset.thumb_path.as_deref().map(PathBuf::from) {
            if let Some(nt) = files::renamed_sidecar(&t, &old_stem, &stem).filter(|nt| t.is_file() && !nt.exists()) {
                match std::fs::rename(&t, &nt) {
                    Ok(()) => thumb = Some(nt.display().to_string()),
                    Err(e) => tracing::warn!("thumbnail kept its old name: {e}"),
                }
            }
        }
        let updated = AssetRecord { path: dst.display().to_string(), thumb_path: thumb, ..asset.clone() };
        self.db.update_asset_file(id, &updated.path, updated.thumb_path.as_deref())?;
        self.file_changed(&updated, &asset.path);
        tracing::info!(from = %src.display(), to = %dst.display(), "asset renamed");
        Ok(updated)
    }

    /// Move an asset's file to another folder; the library follows it.
    pub fn move_asset(&self, id: &str, dir: &str) -> AppResult<AssetRecord> {
        let (asset, src) = self.asset_file(id)?;
        let dir = PathBuf::from(dir);
        if !dir.is_dir() {
            return Err(AppError::invalid(format!("{} is not a folder.", dir.display())));
        }
        if src.parent().is_some_and(|p| files::same_path_ignoring_case(p, &dir)) {
            return Ok(asset);
        }
        self.ensure_not_in_use(&src)?;
        let stem = src.file_stem().and_then(|s| s.to_str()).unwrap_or("asset");
        let dst = files::unique_path(&dir, stem, &files::ext_of(&src));
        files::move_file(&src, &dst).map_err(|e| files::io_error("move", &src, e))?;
        let updated = AssetRecord { path: dst.display().to_string(), ..asset.clone() };
        self.db.update_asset_file(id, &updated.path, updated.thumb_path.as_deref())?;
        self.file_changed(&updated, &asset.path);
        tracing::info!(from = %src.display(), to = %dst.display(), "asset moved");
        Ok(updated)
    }

    /// Write a copy to `dest`, re-encoding when its extension differs
    /// (PNG/JPG/WebP for images, WAV/FLAC/MP3 for music). The library entry
    /// keeps pointing at the original.
    pub async fn save_asset_as(&self, id: &str, dest: &str) -> AppResult<String> {
        let (asset, src) = self.asset_file(id)?;
        let src_ext = files::ext_of(&src);
        let mut dest = PathBuf::from(dest);
        if files::ext_of(&dest).is_empty() {
            dest.set_extension(&src_ext);
        }
        let ext = files::ext_of(&dest);
        if !files::save_formats(&asset.kind, &src_ext).contains(&ext) {
            let allowed = files::save_formats(&asset.kind, &src_ext).join(", ");
            return Err(AppError::invalid(format!("This {} can be saved as: {allowed}.", if asset.kind == "audio" { "track" } else { asset.kind.as_str() })));
        }
        if files::same_path_ignoring_case(&dest, &src) {
            return Err(AppError::invalid("That's the original file. Pick another name or folder."));
        }
        self.write_copy(&src, &src_ext, &dest).await?;
        tracing::info!(from = %src.display(), to = %dest.display(), "asset saved as");
        Ok(dest.display().to_string())
    }

    /// Copy (or convert) many assets into one folder, never overwriting.
    pub async fn export_assets(&self, ids: &[String], dir: &str, image_format: Option<&str>, audio_format: Option<&str>) -> AppResult<ExportReport> {
        let dir = PathBuf::from(dir);
        if !dir.is_dir() {
            return Err(AppError::invalid(format!("{} is not a folder.", dir.display())));
        }
        let mut report = ExportReport::default();
        for id in ids {
            let result = async {
                let (asset, src) = self.asset_file(id)?;
                let src_ext = files::ext_of(&src);
                let wanted = match asset.kind.as_str() {
                    "image" => image_format,
                    "audio" => audio_format,
                    _ => None,
                };
                let ext = wanted.map(str::to_ascii_lowercase).filter(|e| files::save_formats(&asset.kind, &src_ext).contains(e)).unwrap_or_else(|| src_ext.clone());
                let stem = src.file_stem().and_then(|s| s.to_str()).unwrap_or("asset");
                let dest = files::unique_path(&dir, stem, &ext);
                self.write_copy(&src, &src_ext, &dest).await?;
                Ok::<_, AppError>(dest.display().to_string())
            }
            .await;
            match result {
                Ok(path) => report.exported.push(ExportedFile { id: id.clone(), path }),
                Err(e) => report.failed.push(ExportFailure { id: id.clone(), error: e.to_string() }),
            }
        }
        tracing::info!(exported = report.exported.len(), failed = report.failed.len(), dir = %dir.display(), "assets exported");
        Ok(report)
    }

    async fn write_copy(&self, src: &Path, src_ext: &str, dest: &Path) -> AppResult<()> {
        if files::needs_conversion(src_ext, &files::ext_of(dest)) {
            self.run_util(&["convert".into(), "--src".into(), src.display().to_string(), "--dst".into(), dest.display().to_string()]).await?;
        } else {
            std::fs::copy(src, dest).map_err(|e| files::io_error("copy", src, e))?;
        }
        Ok(())
    }

    /// Copy an external image into app storage so jobs never depend on files
    /// the user might move or delete.
    pub fn import_image(&self, src: &str) -> AppResult<String> {
        let src = PathBuf::from(src);
        if !src.is_file() {
            return Err(AppError::invalid(format!("{} is not a file", src.display())));
        }
        let ext = src
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .filter(|e| matches!(e.as_str(), "png" | "jpg" | "jpeg" | "webp" | "bmp"))
            .ok_or_else(|| AppError::invalid("Use a PNG, JPEG, WebP or BMP image"))?;
        if imagesize::size(&src).is_err() {
            return Err(AppError::invalid("That file is not a readable image"));
        }
        // Inputs already in app storage or the outputs folder can be used in place.
        let outputs = self.settings.outputs_dir();
        if src.starts_with(&self.paths.inputs_dir) || src.starts_with(&outputs) {
            self.allow_asset_path(&src);
            return Ok(src.display().to_string());
        }
        let dst = self.paths.inputs_dir.join(format!("{}.{ext}", uuid::Uuid::new_v4()));
        std::fs::copy(&src, &dst)?;
        self.allow_asset_path(&dst);
        Ok(dst.display().to_string())
    }
}

fn short(id: &str) -> &str {
    &id[..id.len().min(8)]
}

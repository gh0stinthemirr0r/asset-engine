//! Managed Python runtime: discovery, health checks ("doctor") and a
//! one-click installer built on `uv` with a plain `venv` + `pip` fallback.

use std::{
    path::{Path, PathBuf},
    process::Stdio,
    sync::Arc,
    time::Duration,
};

use chrono::{DateTime, Utc};
use parking_lot::{Mutex, RwLock};
use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter};
use tokio::{
    io::{AsyncBufReadExt, BufReader},
    process::Command,
    sync::oneshot,
};

use crate::{
    error::{AppError, AppResult},
    logs::{redact, LogBuffer},
    paths::{venv_python, AppPaths},
    secrets,
    settings::{Settings, SettingsStore},
    worker::{contain, hide_window},
};

/// Routine health checks (app start, Re-check). Warm imports take seconds; a
/// cold start after a reboot can take a few minutes.
const CHECK_TIMEOUT: Duration = Duration::from_secs(300);
/// The verification right after an install, when every file is new to the OS.
const FIRST_CHECK_TIMEOUT: Duration = Duration::from_secs(900);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum RuntimeState {
    Unknown,
    Missing,
    Ready,
    Broken,
    Installing,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SetupProgress {
    pub running: bool,
    pub step: usize,
    pub total: usize,
    pub label: String,
    pub error: Option<String>,
    pub finished_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeStatus {
    pub state: RuntimeState,
    pub python_path: String,
    pub managed: bool,
    pub doctor: Option<Value>,
    pub message: Option<String>,
    pub checked_at: Option<DateTime<Utc>>,
    pub setup: SetupProgress,
    pub uv_available: bool,
}

#[derive(Clone)]
pub struct RuntimeManager {
    app: AppHandle,
    paths: AppPaths,
    settings: SettingsStore,
    logs: LogBuffer,
    status: Arc<RwLock<RuntimeStatus>>,
    cancel: Arc<Mutex<Option<oneshot::Sender<()>>>>,
}

impl RuntimeManager {
    pub fn new(app: AppHandle, paths: AppPaths, settings: SettingsStore, logs: LogBuffer) -> Self {
        let python = python_for(&settings.get(), &paths);
        let status = RuntimeStatus {
            state: RuntimeState::Unknown,
            python_path: python.display().to_string(),
            managed: settings.get().python_path.is_none(),
            doctor: None,
            message: None,
            checked_at: None,
            setup: SetupProgress::default(),
            uv_available: find_uv().is_some(),
        };
        Self { app, paths, settings, logs, status: Arc::new(RwLock::new(status)), cancel: Arc::new(Mutex::new(None)) }
    }

    pub fn status(&self) -> RuntimeStatus {
        self.status.read().clone()
    }

    pub fn is_ready(&self) -> bool {
        self.status.read().state == RuntimeState::Ready
    }

    pub fn python(&self) -> PathBuf {
        python_for(&self.settings.get(), &self.paths)
    }

    fn publish(&self) {
        let _ = self.app.emit("runtime://status", &self.status());
    }

    fn update(&self, f: impl FnOnce(&mut RuntimeStatus)) {
        f(&mut self.status.write());
        self.publish();
    }

    /// Environment shared by every Python process we launch.
    pub fn python_env(&self, offline: bool) -> Vec<(String, String)> {
        let s = self.settings.get();
        let mut env = vec![
            ("PYTHONUNBUFFERED".into(), "1".into()),
            ("PYTHONIOENCODING".into(), "utf-8".into()),
            ("PYTHONUTF8".into(), "1".into()),
            ("PYTHONPATH".into(), self.paths.worker_dir.display().to_string()),
            ("PYTHONDONTWRITEBYTECODE".into(), "1".into()),
            ("HF_HUB_DISABLE_TELEMETRY".into(), "1".into()),
            ("HF_HUB_DISABLE_PROGRESS_BARS".into(), "1".into()),
            ("TQDM_DISABLE".into(), "1".into()),
            ("TOKENIZERS_PARALLELISM".into(), "false".into()),
            ("TRANSFORMERS_NO_ADVISORY_WARNINGS".into(), "1".into()),
            ("ASSET_ENGINE_GPU_INDEX".into(), s.gpu_index.to_string()),
        ];
        if offline {
            env.push(("HF_HUB_OFFLINE".into(), "1".into()));
        }
        if let Some(dir) = &s.models_dir {
            env.push(("HF_HOME".into(), dir.display().to_string()));
        }
        if let Some(token) = secrets::get_hf_token() {
            env.push(("HF_TOKEN".into(), token));
        }
        if !cfg!(windows) {
            env.push(("PYTORCH_CUDA_ALLOC_CONF".into(), "expandable_segments:True".into()));
        }
        if s.simulation_mode {
            env.push(("ASSET_ENGINE_SIMULATION".into(), "1".into()));
        }
        env
    }

    /// Run `python -m asset_worker doctor` and classify the runtime.
    pub async fn check(&self) -> RuntimeStatus {
        // While the installer runs, its own verification step owns the status.
        if self.status.read().setup.running {
            return self.status();
        }
        self.run_check(CHECK_TIMEOUT).await
    }

    async fn run_check(&self, timeout: Duration) -> RuntimeStatus {
        let python = self.python();
        let managed = self.settings.get().python_path.is_none();
        if !python.is_file() {
            self.update(|s| {
                s.state = RuntimeState::Missing;
                s.python_path = python.display().to_string();
                s.managed = managed;
                s.doctor = None;
                s.message = Some("Python runtime not installed".into());
                s.checked_at = Some(Utc::now());
                s.uv_available = find_uv().is_some();
            });
            return self.status();
        }

        let mut cmd = Command::new(&python);
        cmd.args(["-m", "asset_worker", "doctor"])
            .current_dir(&self.paths.worker_dir)
            .envs(self.python_env(true))
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        hide_window(&mut cmd);

        let outcome = tokio::time::timeout(timeout, cmd.output()).await;
        let (state, doctor, message) = match outcome {
            Err(_) => (
                RuntimeState::Broken,
                None,
                Some(format!(
                    "The runtime health check didn't finish within {} minutes. The first start after an install, update or reboot can be slow while Windows scans the runtime's files; click Re-check.",
                    timeout.as_secs() / 60
                )),
            ),
            Ok(Err(e)) => (RuntimeState::Broken, None, Some(format!("Could not run Python: {e}"))),
            Ok(Ok(out)) => {
                let stdout = String::from_utf8_lossy(&out.stdout);
                let parsed = stdout.lines().rev().find_map(|l| serde_json::from_str::<Value>(l.trim()).ok());
                match parsed {
                    Some(doc) => {
                        let ok = doc.get("ok").and_then(Value::as_bool).unwrap_or(false);
                        let msg = doc.get("message").and_then(Value::as_str).map(str::to_string);
                        (if ok { RuntimeState::Ready } else { RuntimeState::Broken }, Some(doc), msg)
                    }
                    None => {
                        let stderr = String::from_utf8_lossy(&out.stderr);
                        let tail: Vec<&str> = stderr.lines().rev().take(6).collect();
                        let tail: Vec<&str> = tail.into_iter().rev().collect();
                        (RuntimeState::Broken, None, Some(redact(&tail.join("\n"))))
                    }
                }
            }
        };
        tracing::info!(?state, "runtime check complete");
        self.update(|s| {
            s.state = state;
            s.python_path = python.display().to_string();
            s.managed = managed;
            s.doctor = doctor;
            s.message = message;
            s.checked_at = Some(Utc::now());
            s.uv_available = find_uv().is_some();
        });
        self.status()
    }

    pub fn cancel_setup(&self) {
        if let Some(tx) = self.cancel.lock().take() {
            let _ = tx.send(());
        }
    }

    /// Install or repair the managed runtime. Streams `runtime://log`.
    pub fn start_setup(&self) -> AppResult<()> {
        if self.status.read().setup.running {
            return Err(AppError::msg("Runtime setup is already running"));
        }
        if self.settings.get().python_path.is_some() {
            return Err(AppError::invalid(
                "A custom Python interpreter is configured. Clear it in Settings to use the managed runtime.",
            ));
        }
        let (tx, rx) = oneshot::channel();
        *self.cancel.lock() = Some(tx);
        let this = self.clone();
        self.update(|s| {
            s.state = RuntimeState::Installing;
            s.setup = SetupProgress { running: true, step: 0, total: 5, label: "Preparing".into(), ..Default::default() };
        });
        tauri::async_runtime::spawn(async move {
            let result = tokio::select! {
                r = this.run_setup() => r,
                _ = rx => Err(AppError::msg("Setup cancelled")),
            };
            match result {
                Ok(()) => {
                    this.log("info", "Runtime setup finished");
                    this.update(|s| {
                        s.setup.running = false;
                        s.setup.label = "Complete".into();
                        s.setup.step = s.setup.total;
                        s.setup.finished_at = Some(Utc::now());
                    });
                }
                Err(e) => {
                    this.log("error", format!("Runtime setup failed: {e}"));
                    this.update(|s| {
                        s.setup.running = false;
                        s.setup.error = Some(e.to_string());
                        s.setup.finished_at = Some(Utc::now());
                    });
                }
            }
            this.check().await;
        });
        Ok(())
    }

    fn log(&self, level: &str, msg: impl Into<String>) {
        let line = self.logs.push(level, "setup", redact(&msg.into()));
        let _ = self.app.emit("runtime://log", &line);
    }

    fn step(&self, step: usize, label: &str) {
        self.log("info", format!("── {label}"));
        self.update(|s| {
            s.setup.step = step;
            s.setup.label = label.into();
        });
    }

    async fn run_setup(&self) -> AppResult<()> {
        let settings = self.settings.get();
        let venv = self.paths.venv_dir();
        let python = venv_python(&venv);
        let requirements = self.paths.worker_dir.join("requirements.txt");
        let uv = find_uv();

        self.step(1, "Creating Python 3.11 runtime");
        if python.is_file() {
            self.log("info", format!("Reusing existing runtime at {}", venv.display()));
        } else if let Some(uv) = &uv {
            self.run(uv, &["venv", "--python", "3.11", "--seed", "--no-progress", &venv.display().to_string()]).await?;
        } else {
            let base = find_system_python().ok_or_else(|| {
                AppError::RuntimeNotReady("Neither `uv` nor a Python 3.10–3.12 interpreter was found. Install uv from https://docs.astral.sh/uv/ and retry.".into())
            })?;
            self.log("info", format!("uv not found; using {}", base.display()));
            self.run(&base, &["-m", "venv", &venv.display().to_string()]).await?;
            self.run(&python, &["-m", "pip", "install", "--upgrade", "pip", "wheel"]).await?;
        }

        let py = python.display().to_string();
        let pip = |args: &[&str]| -> (PathBuf, Vec<String>) {
            match &uv {
                Some(uv) => {
                    // Precompile .pyc now; otherwise the first import compiles
                    // thousands of modules and the verification can time out.
                    let mut a = vec!["pip".to_string(), "install".into(), "--python".into(), py.clone(), "--no-progress".into(), "--compile-bytecode".into()];
                    a.extend(args.iter().map(|s| s.to_string()));
                    (uv.clone(), a)
                }
                None => {
                    let mut a = vec!["-m".to_string(), "pip".into(), "install".into(), "--disable-pip-version-check".into()];
                    a.extend(args.iter().map(|s| s.to_string()));
                    (python.clone(), a)
                }
            }
        };

        self.step(2, "Installing PyTorch with CUDA");
        let (prog, args) = pip(&["torch", "torchvision", "--index-url", settings.torch_index_url.as_str()]);
        self.run_owned(&prog, &args).await?;

        self.step(3, "Installing the diffusion stack");
        let req = requirements.display().to_string();
        let (prog, args) = pip(&["-r", req.as_str()]);
        self.run_owned(&prog, &args).await?;

        self.step(4, "Installing diffusers");
        let spec = if settings.diffusers_source == "git" {
            "diffusers @ git+https://github.com/huggingface/diffusers.git"
        } else {
            "diffusers>=0.37.0"
        };
        let (prog, args) = pip(&["--upgrade", spec]);
        if let Err(e) = self.run_owned(&prog, &args).await {
            if settings.diffusers_source == "git" {
                self.log("warning", format!("Installing diffusers from git failed ({e}); falling back to PyPI"));
                let (prog, args) = pip(&["--upgrade", "diffusers>=0.37.0"]);
                self.run_owned(&prog, &args).await?;
            } else {
                return Err(e);
            }
        }

        // The very first start of a fresh runtime is the slowest: Windows scans
        // every new DLL on first load. Give it far longer than routine checks.
        self.step(5, "Verifying GPU and pipelines (the first start can take a few minutes)");
        let status = self.run_check(FIRST_CHECK_TIMEOUT).await;
        if status.state != RuntimeState::Ready {
            return Err(AppError::RuntimeNotReady(status.message.unwrap_or_else(|| "verification failed".into())));
        }
        Ok(())
    }

    async fn run(&self, program: &Path, args: &[&str]) -> AppResult<()> {
        let owned: Vec<String> = args.iter().map(|s| s.to_string()).collect();
        self.run_owned(program, &owned).await
    }

    async fn run_owned(&self, program: &Path, args: &[String]) -> AppResult<()> {
        self.log("info", format!("$ {} {}", program.file_name().map(|f| f.to_string_lossy()).unwrap_or_default(), args.join(" ")));
        let mut cmd = Command::new(program);
        cmd.args(args)
            .current_dir(&self.paths.runtime_dir)
            .env("NO_COLOR", "1")
            .env("PYTHONUTF8", "1")
            .env("PIP_NO_INPUT", "1")
            .env("UV_NO_PROGRESS", "1")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        hide_window(&mut cmd);
        let mut child = cmd.spawn().map_err(|e| AppError::msg(format!("failed to start {}: {e}", program.display())))?;
        contain(&child);

        let out = child.stdout.take();
        let err = child.stderr.take();
        let a = {
            let this = self.clone();
            tokio::spawn(async move {
                if let Some(out) = out {
                    let mut lines = BufReader::new(out).lines();
                    while let Ok(Some(l)) = lines.next_line().await {
                        this.log("info", l);
                    }
                }
            })
        };
        let b = {
            let this = self.clone();
            tokio::spawn(async move {
                let mut tail = Vec::new();
                if let Some(err) = err {
                    let mut lines = BufReader::new(err).lines();
                    while let Ok(Some(l)) = lines.next_line().await {
                        let lower = l.to_ascii_lowercase();
                        let level = if lower.starts_with("error") || lower.contains("× ") { "error" } else if lower.starts_with("warning") { "warning" } else { "info" };
                        this.log(level, l.clone());
                        tail.push(l);
                        if tail.len() > 12 {
                            tail.remove(0);
                        }
                    }
                }
                tail
            })
        };
        let status = child.wait().await?;
        let _ = a.await;
        let tail = b.await.unwrap_or_default();
        if !status.success() {
            let hint = tail.iter().rev().find(|l| !l.trim().is_empty()).cloned().unwrap_or_default();
            return Err(AppError::msg(format!(
                "`{}` exited with {}{}",
                program.file_name().map(|f| f.to_string_lossy()).unwrap_or_default(),
                status.code().map(|c| format!("code {c}")).unwrap_or_else(|| "a signal".into()),
                if hint.is_empty() { String::new() } else { format!(": {}", redact(&hint)) }
            )));
        }
        Ok(())
    }
}

pub fn python_for(settings: &Settings, paths: &AppPaths) -> PathBuf {
    settings.python_path.clone().unwrap_or_else(|| paths.venv_python())
}

fn which(name: &str) -> Option<PathBuf> {
    let exts: Vec<String> = if cfg!(windows) {
        std::env::var("PATHEXT")
            .unwrap_or_else(|_| ".EXE;.CMD;.BAT".into())
            .split(';')
            .map(|s| s.to_ascii_lowercase())
            .collect()
    } else {
        vec![String::new()]
    };
    let path = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path) {
        for ext in &exts {
            let candidate = dir.join(format!("{name}{ext}"));
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

pub fn find_uv() -> Option<PathBuf> {
    if let Some(p) = which("uv") {
        return Some(p);
    }
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from)?;
    let exe = if cfg!(windows) { "uv.exe" } else { "uv" };
    [home.join(".local").join("bin").join(exe), home.join(".cargo").join("bin").join(exe)]
        .into_iter()
        .find(|p| p.is_file())
}

fn find_system_python() -> Option<PathBuf> {
    if cfg!(windows) {
        if let Some(py) = which("py") {
            for v in ["-3.11", "-3.12", "-3.10"] {
                let out = std::process::Command::new(&py)
                    .args([v, "-c", "import sys;print(sys.executable)"])
                    .output()
                    .ok()?;
                if out.status.success() {
                    let p = PathBuf::from(String::from_utf8_lossy(&out.stdout).trim());
                    if p.is_file() {
                        return Some(p);
                    }
                }
            }
        }
    }
    for name in ["python3.11", "python3.12", "python3", "python"] {
        if let Some(p) = which(name) {
            let ok = std::process::Command::new(&p)
                .args(["-c", "import sys;assert (3,10)<=sys.version_info[:2]<=(3,12)"])
                .status()
                .is_ok_and(|s| s.success());
            if ok {
                return Some(p);
            }
        }
    }
    None
}

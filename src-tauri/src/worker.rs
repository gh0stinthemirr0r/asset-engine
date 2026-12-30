//! Supervisor for the Python inference worker.
//!
//! The worker speaks newline-delimited JSON over stdio:
//!   → `{"id": "r1", "method": "generate", "params": {...}}`
//!   ← `{"id": "r1", "result": {...}}` or `{"id": "r1", "error": {"code", "message", "detail"}}`
//!   ← `{"event": "progress", "data": {...}}` (unsolicited)
//!
//! stderr carries human-readable logs. The process runs inside a Windows Job
//! Object (kill-on-close), so VRAM is always released if the app dies.

use std::{
    collections::{HashMap, VecDeque},
    path::PathBuf,
    process::Stdio,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};

use chrono::{DateTime, Utc};
use parking_lot::Mutex;
use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::{Child, Command},
    sync::{broadcast, mpsc, oneshot, watch, Mutex as AsyncMutex},
};

use crate::{
    error::{AppError, AppResult},
    logs::{redact, LogBuffer},
};

const READY_TIMEOUT: Duration = Duration::from_secs(300);
const CRASH_WINDOW: Duration = Duration::from_secs(300);
const MAX_CRASHES_IN_WINDOW: usize = 4;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", tag = "state")]
pub enum WorkerPhase {
    Stopped,
    Starting,
    Ready,
    Crashed { message: String },
    /// Too many crashes in a short window; manual restart required.
    Halted { message: String },
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct WorkerInfo {
    pub pid: Option<u32>,
    pub python: Option<String>,
    pub torch: Option<String>,
    pub cuda: Option<String>,
    pub device: Option<String>,
    pub vram_total_gb: Option<f64>,
    pub loaded_model: Option<String>,
    pub loaded_level: Option<String>,
    pub started_at: Option<DateTime<Utc>>,
    pub restarts: u32,
    pub simulation: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkerStatus {
    #[serde(flatten)]
    pub phase: WorkerPhase,
    pub info: WorkerInfo,
}

#[derive(Debug, Clone)]
pub enum WorkerEvent {
    Event { name: String, data: Value },
    Exited { expected: bool, message: String },
}

pub struct LaunchConfig {
    pub program: PathBuf,
    pub args: Vec<String>,
    pub cwd: PathBuf,
    pub env: Vec<(String, String)>,
    pub simulation: bool,
}

type Pending = Arc<Mutex<HashMap<String, oneshot::Sender<AppResult<Value>>>>>;
pub type LaunchFn = Arc<dyn Fn() -> AppResult<LaunchConfig> + Send + Sync>;

struct Process {
    generation: u64,
    stdin_tx: mpsc::UnboundedSender<String>,
    pending: Pending,
    kill_tx: Option<oneshot::Sender<()>>,
    stopping: Arc<AtomicBool>,
}

struct Inner {
    app: AppHandle,
    launch: LaunchFn,
    proc: AsyncMutex<Option<Process>>,
    status: watch::Sender<WorkerStatus>,
    events: broadcast::Sender<WorkerEvent>,
    logs: LogBuffer,
    crashes: Mutex<VecDeque<Instant>>,
    counter: AtomicU64,
    generation: AtomicU64,
}

#[derive(Clone)]
pub struct WorkerManager(Arc<Inner>);

impl WorkerManager {
    pub fn new(app: AppHandle, launch: LaunchFn, logs: LogBuffer) -> Self {
        let (status, _) = watch::channel(WorkerStatus { phase: WorkerPhase::Stopped, info: WorkerInfo::default() });
        let (events, _) = broadcast::channel(512);
        Self(Arc::new(Inner {
            app,
            launch,
            proc: AsyncMutex::new(None),
            status,
            events,
            logs,
            crashes: Mutex::new(VecDeque::new()),
            counter: AtomicU64::new(1),
            generation: AtomicU64::new(1),
        }))
    }

    pub fn status(&self) -> WorkerStatus {
        self.0.status.borrow().clone()
    }

    pub fn subscribe(&self) -> broadcast::Receiver<WorkerEvent> {
        self.0.events.subscribe()
    }

    pub fn loaded_model(&self) -> Option<String> {
        self.0.status.borrow().info.loaded_model.clone()
    }

    fn set_status(&self, f: impl FnOnce(&mut WorkerStatus)) {
        self.0.status.send_modify(f);
        let s = self.status();
        let _ = self.0.app.emit("worker://status", &s);
    }

    pub async fn is_running(&self) -> bool {
        self.0.proc.lock().await.is_some()
    }

    /// Start the worker if necessary and wait until it reports `ready`.
    pub async fn ensure_started(&self) -> AppResult<()> {
        {
            let mut guard = self.0.proc.lock().await;
            if guard.is_none() {
                if let WorkerPhase::Halted { message } = &self.status().phase {
                    return Err(AppError::WorkerCrashed(format!(
                        "{message}. Restart the worker from Settings › Diagnostics once the cause is fixed."
                    )));
                }
                *guard = Some(self.spawn()?);
            }
        }
        self.wait_ready(READY_TIMEOUT).await
    }

    async fn wait_ready(&self, timeout: Duration) -> AppResult<()> {
        let mut rx = self.0.status.subscribe();
        let deadline = tokio::time::Instant::now() + timeout;
        loop {
            match &rx.borrow_and_update().phase {
                WorkerPhase::Ready => return Ok(()),
                WorkerPhase::Crashed { message } | WorkerPhase::Halted { message } => {
                    return Err(AppError::WorkerCrashed(message.clone()))
                }
                WorkerPhase::Stopped => return Err(AppError::WorkerCrashed("the worker stopped during startup".into())),
                WorkerPhase::Starting => {}
            }
            match tokio::time::timeout_at(deadline, rx.changed()).await {
                Ok(Ok(())) => continue,
                Ok(Err(_)) => return Err(AppError::WorkerCrashed("status channel closed".into())),
                Err(_) => {
                    self.kill().await;
                    return Err(AppError::Timeout("the inference worker did not become ready in time".into()));
                }
            }
        }
    }

    fn spawn(&self) -> AppResult<Process> {
        let cfg = (self.0.launch)()?;
        let generation = self.0.generation.fetch_add(1, Ordering::SeqCst);
        let mut cmd = Command::new(&cfg.program);
        cmd.args(&cfg.args)
            .current_dir(&cfg.cwd)
            .envs(cfg.env.iter().map(|(k, v)| (k.as_str(), v.as_str())))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        hide_window(&mut cmd);

        let mut child = cmd.spawn().map_err(|e| {
            AppError::RuntimeNotReady(format!("could not launch {}: {e}", cfg.program.display()))
        })?;
        contain(&child);
        let pid = child.id();
        tracing::info!(pid, program = %cfg.program.display(), "inference worker spawned");
        self.0.logs.push("info", "app", format!("Worker started (pid {})", pid.unwrap_or(0)));

        let stdin = child.stdin.take().ok_or_else(|| AppError::msg("worker stdin unavailable"))?;
        let stdout = child.stdout.take().ok_or_else(|| AppError::msg("worker stdout unavailable"))?;
        let stderr = child.stderr.take().ok_or_else(|| AppError::msg("worker stderr unavailable"))?;

        let pending: Pending = Arc::new(Mutex::new(HashMap::new()));
        let (stdin_tx, mut stdin_rx) = mpsc::unbounded_channel::<String>();
        let (kill_tx, kill_rx) = oneshot::channel::<()>();
        let stopping = Arc::new(AtomicBool::new(false));

        // stdin writer
        tokio::spawn(async move {
            let mut stdin = stdin;
            while let Some(line) = stdin_rx.recv().await {
                if stdin.write_all(line.as_bytes()).await.is_err()
                    || stdin.write_all(b"\n").await.is_err()
                    || stdin.flush().await.is_err()
                {
                    break;
                }
            }
        });

        // stdout protocol reader
        {
            let this = self.clone();
            let pending = pending.clone();
            tokio::spawn(async move {
                let mut lines = BufReader::new(stdout).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    this.dispatch(&line, &pending);
                }
            });
        }

        // stderr log reader
        {
            let this = self.clone();
            tokio::spawn(async move {
                let mut lines = BufReader::new(stderr).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    this.handle_stderr(&line);
                }
            });
        }

        // exit watcher
        {
            let this = self.clone();
            let pending = pending.clone();
            let stopping = stopping.clone();
            tokio::spawn(async move { this.watch_exit(child, kill_rx, pending, stopping, generation).await });
        }

        self.set_status(|s| {
            s.phase = WorkerPhase::Starting;
            s.info = WorkerInfo {
                pid,
                started_at: Some(Utc::now()),
                restarts: s.info.restarts,
                simulation: cfg.simulation,
                ..Default::default()
            };
        });

        Ok(Process { generation, stdin_tx, pending, kill_tx: Some(kill_tx), stopping })
    }

    async fn watch_exit(&self, mut child: Child, kill_rx: oneshot::Receiver<()>, pending: Pending, stopping: Arc<AtomicBool>, generation: u64) {
        let status = tokio::select! {
            s = child.wait() => s.ok(),
            _ = kill_rx => {
                let _ = child.start_kill();
                child.wait().await.ok()
            }
        };
        let expected = stopping.load(Ordering::SeqCst);
        let code = status.and_then(|s| s.code());
        let message = match (expected, code) {
            (true, _) => "worker stopped".to_string(),
            (false, Some(c)) => format!("the worker exited with code {c}"),
            (false, None) => "the worker was terminated".to_string(),
        };
        tracing::info!(expected, ?code, "inference worker exited");
        self.0.logs.push(if expected { "info" } else { "error" }, "app", format!("Worker exited: {message}"));

        {
            let mut guard = self.0.proc.lock().await;
            if guard.as_ref().is_some_and(|p| p.generation == generation) {
                *guard = None;
            }
        }
        let waiting: Vec<_> = pending.lock().drain().collect();
        for (_, tx) in waiting {
            let _ = tx.send(Err(AppError::WorkerCrashed(message.clone())));
        }

        let halted = if expected {
            false
        } else {
            let mut crashes = self.0.crashes.lock();
            let now = Instant::now();
            crashes.push_back(now);
            while crashes.front().is_some_and(|t| now.duration_since(*t) > CRASH_WINDOW) {
                crashes.pop_front();
            }
            crashes.len() >= MAX_CRASHES_IN_WINDOW
        };

        self.set_status(|s| {
            s.phase = if expected {
                WorkerPhase::Stopped
            } else if halted {
                WorkerPhase::Halted { message: format!("The worker crashed {MAX_CRASHES_IN_WINDOW} times in 5 minutes ({message})") }
            } else {
                WorkerPhase::Crashed { message: message.clone() }
            };
            s.info.pid = None;
            s.info.loaded_model = None;
            s.info.loaded_level = None;
            if !expected {
                s.info.restarts += 1;
            }
        });
        let _ = self.0.events.send(WorkerEvent::Exited { expected, message });
    }

    fn handle_stderr(&self, line: &str) {
        let line = redact(line.trim_end());
        if line.is_empty() {
            return;
        }
        let (level, message) = parse_log_line(&line);
        match level {
            "error" | "critical" => tracing::error!(target: "worker", "{message}"),
            "warning" => tracing::warn!(target: "worker", "{message}"),
            "debug" => tracing::debug!(target: "worker", "{message}"),
            _ => tracing::info!(target: "worker", "{message}"),
        }
        let entry = self.0.logs.push(level, "worker", message);
        let _ = self.0.app.emit("worker://log", &entry);
    }

    /// Send a request and wait for its response.
    pub async fn call(&self, method: &str, params: Value, timeout: Option<Duration>) -> AppResult<Value> {
        let id = format!("r{}", self.0.counter.fetch_add(1, Ordering::SeqCst));
        let (tx, rx) = oneshot::channel();
        let pending = {
            let guard = self.0.proc.lock().await;
            let p = guard.as_ref().ok_or_else(|| AppError::WorkerCrashed("the worker is not running".into()))?;
            p.pending.lock().insert(id.clone(), tx);
            let line = serde_json::to_string(&json!({ "id": id, "method": method, "params": params }))?;
            if p.stdin_tx.send(line).is_err() {
                p.pending.lock().remove(&id);
                return Err(AppError::WorkerCrashed("the worker pipe is closed".into()));
            }
            p.pending.clone()
        };
        let result = match timeout {
            Some(t) => match tokio::time::timeout(t, rx).await {
                Ok(r) => r,
                Err(_) => {
                    pending.lock().remove(&id);
                    return Err(AppError::Timeout(format!("worker call `{method}`")));
                }
            },
            None => rx.await,
        };
        result.unwrap_or_else(|_| Err(AppError::WorkerCrashed("the worker connection closed".into())))
    }

    /// Fire-and-forget message (e.g. `cancel`), answered out of band.
    pub async fn notify(&self, method: &str, params: Value) -> AppResult<()> {
        let guard = self.0.proc.lock().await;
        let p = guard.as_ref().ok_or_else(|| AppError::WorkerCrashed("the worker is not running".into()))?;
        let line = serde_json::to_string(&json!({ "id": null, "method": method, "params": params }))?;
        p.stdin_tx.send(line).map_err(|_| AppError::WorkerCrashed("the worker pipe is closed".into()))
    }

    /// Graceful shutdown with a hard-kill fallback.
    pub async fn stop(&self) {
        let running = {
            let guard = self.0.proc.lock().await;
            guard.as_ref().map(|p| p.stopping.store(true, Ordering::SeqCst)).is_some()
        };
        if !running {
            return;
        }
        let _ = self.call("shutdown", json!({}), Some(Duration::from_secs(8))).await;
        let deadline = Instant::now() + Duration::from_secs(6);
        while Instant::now() < deadline {
            if !self.is_running().await {
                return;
            }
            tokio::time::sleep(Duration::from_millis(150)).await;
        }
        self.kill().await;
    }

    /// Immediately terminate the process (hard cancel, startup timeout). The
    /// exit counts as expected, so it never trips the crash breaker; in-flight
    /// calls still fail with `WorkerCrashed` and their owners decide what it means.
    pub async fn kill(&self) {
        let mut guard = self.0.proc.lock().await;
        if let Some(p) = guard.as_mut() {
            p.stopping.store(true, Ordering::SeqCst);
            if let Some(tx) = p.kill_tx.take() {
                let _ = tx.send(());
            }
        }
    }

    pub async fn restart(&self) -> AppResult<()> {
        self.stop().await;
        self.0.crashes.lock().clear();
        self.set_status(|s| s.phase = WorkerPhase::Stopped);
        self.ensure_started().await
    }
}

impl WorkerManager {
    fn dispatch(&self, line: &str, pending: &Pending) {
        let Ok(msg) = serde_json::from_str::<Value>(line) else {
            let entry = self.0.logs.push("info", "worker", redact(line));
            let _ = self.0.app.emit("worker://log", &entry);
            return;
        };
        if let Some(id) = msg.get("id").and_then(Value::as_str) {
            let Some(tx) = pending.lock().remove(id) else {
                return;
            };
            let outcome = if let Some(err) = msg.get("error").filter(|e| !e.is_null()) {
                Err(AppError::Worker {
                    code: err.get("code").and_then(Value::as_str).unwrap_or("WORKER_ERROR").to_string(),
                    message: err.get("message").and_then(Value::as_str).unwrap_or("unknown worker error").to_string(),
                    detail: err.get("detail").and_then(Value::as_str).map(str::to_string),
                })
            } else {
                Ok(msg.get("result").cloned().unwrap_or(Value::Null))
            };
            let _ = tx.send(outcome);
            return;
        }
        if let Some(name) = msg.get("event").and_then(Value::as_str) {
            let data = msg.get("data").cloned().unwrap_or(Value::Null);
            match name {
                "ready" => self.set_status(|s| {
                    s.phase = WorkerPhase::Ready;
                    let str_of = |k: &str| data.get(k).and_then(Value::as_str).map(str::to_string);
                    s.info.python = str_of("python");
                    s.info.torch = str_of("torch");
                    s.info.cuda = str_of("cuda");
                    s.info.device = str_of("device");
                    s.info.vram_total_gb = data.get("vramTotalGb").and_then(Value::as_f64);
                    s.info.simulation = data.get("simulation").and_then(Value::as_bool).unwrap_or(s.info.simulation);
                }),
                "model" => self.set_status(|s| {
                    let state = data.get("state").and_then(Value::as_str).unwrap_or("");
                    if state == "loaded" {
                        s.info.loaded_model = data.get("modelId").and_then(Value::as_str).map(str::to_string);
                        s.info.loaded_level = data.get("level").and_then(Value::as_str).map(str::to_string);
                    } else if state == "unloaded" {
                        s.info.loaded_model = None;
                        s.info.loaded_level = None;
                    }
                }),
                _ => {}
            }
            let _ = self.0.events.send(WorkerEvent::Event { name: name.to_string(), data });
        }
    }
}

/// Split a worker log line of the form `LEVEL | message`.
fn parse_log_line(line: &str) -> (&'static str, &str) {
    if let Some((lvl, rest)) = line.split_once(" | ") {
        let level = match lvl.trim().to_ascii_lowercase().as_str() {
            "debug" => "debug",
            "warning" | "warn" => "warning",
            "error" => "error",
            "critical" => "critical",
            _ => "info",
        };
        return (level, rest);
    }
    let lower = line.to_ascii_lowercase();
    if lower.starts_with("traceback") || lower.contains("error") && !lower.contains("warning") {
        ("error", line)
    } else if lower.contains("warning") || lower.contains("deprecat") {
        ("warning", line)
    } else {
        ("info", line)
    }
}

/// Hide the console window that Windows would otherwise flash for child processes.
pub fn hide_window(cmd: &mut Command) {
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    let _ = cmd;
}

/// Tie a child process's lifetime to ours (Windows Job Object, kill-on-close).
pub fn contain(child: &Child) {
    #[cfg(windows)]
    {
        if let (Some(job), Some(handle)) = (job::get(), child.raw_handle()) {
            if !job.assign(handle as _) {
                tracing::warn!("could not assign child process to job object");
            }
        }
    }
    #[cfg(not(windows))]
    let _ = child;
}

#[cfg(windows)]
mod job {
    use std::sync::OnceLock;
    use windows_sys::Win32::{
        Foundation::{CloseHandle, HANDLE},
        System::JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject,
            JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        },
    };

    pub struct Job(HANDLE);
    // SAFETY: a job object handle may be used from any thread.
    unsafe impl Send for Job {}
    unsafe impl Sync for Job {}

    impl Job {
        fn create() -> Option<Self> {
            // SAFETY: plain Win32 calls with valid, zero-initialised structures.
            unsafe {
                let h = CreateJobObjectW(std::ptr::null(), std::ptr::null());
                if h.is_null() {
                    return None;
                }
                let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
                info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                let ok = SetInformationJobObject(
                    h,
                    JobObjectExtendedLimitInformation,
                    &info as *const _ as *const core::ffi::c_void,
                    std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                );
                if ok == 0 {
                    CloseHandle(h);
                    return None;
                }
                Some(Job(h))
            }
        }

        pub fn assign(&self, process: HANDLE) -> bool {
            // SAFETY: both handles are valid for the duration of the call.
            unsafe { AssignProcessToJobObject(self.0, process) != 0 }
        }
    }

    static JOB: OnceLock<Option<Job>> = OnceLock::new();

    pub fn get() -> Option<&'static Job> {
        JOB.get_or_init(Job::create).as_ref()
    }
}

#[cfg(test)]
mod tests {
    use super::parse_log_line;

    #[test]
    fn parses_structured_and_free_form_lines() {
        assert_eq!(parse_log_line("WARNING | low memory"), ("warning", "low memory"));
        assert_eq!(parse_log_line("INFO | loading"), ("info", "loading"));
        assert_eq!(parse_log_line("Traceback (most recent call last):").0, "error");
        assert_eq!(parse_log_line("FutureWarning: deprecated").0, "warning");
        assert_eq!(parse_log_line("plain text").0, "info");
    }
}

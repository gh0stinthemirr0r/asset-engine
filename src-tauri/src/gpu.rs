//! GPU and host telemetry via NVML (loaded dynamically, so the app still runs
//! on machines without an NVIDIA driver) and sysinfo.

use std::{sync::Arc, time::Duration};

use nvml_wrapper::{enum_wrappers::device::TemperatureSensor, Nvml};
use parking_lot::RwLock;
use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::settings::SettingsStore;

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct GpuSnapshot {
    pub available: bool,
    pub index: u32,
    pub name: Option<String>,
    pub driver: Option<String>,
    pub cuda_driver: Option<String>,
    pub total_gb: f64,
    pub used_gb: f64,
    pub free_gb: f64,
    pub util_pct: Option<u32>,
    pub mem_util_pct: Option<u32>,
    pub temp_c: Option<u32>,
    pub power_w: Option<f64>,
    pub power_limit_w: Option<f64>,
    pub ram_total_gb: f64,
    pub ram_used_gb: f64,
    pub error: Option<String>,
}

#[derive(Clone)]
pub struct GpuMonitor {
    nvml: Option<Arc<Nvml>>,
    init_error: Option<String>,
    last: Arc<RwLock<GpuSnapshot>>,
    system: Arc<parking_lot::Mutex<sysinfo::System>>,
}

const GIB: f64 = 1024.0 * 1024.0 * 1024.0;

impl GpuMonitor {
    pub fn new() -> Self {
        let (nvml, init_error) = match Nvml::init() {
            Ok(n) => (Some(Arc::new(n)), None),
            Err(e) => {
                tracing::warn!("NVML unavailable: {e}");
                (None, Some(format!("NVIDIA telemetry unavailable: {e}")))
            }
        };
        let monitor = Self {
            nvml,
            init_error,
            last: Arc::new(RwLock::new(GpuSnapshot::default())),
            system: Arc::new(parking_lot::Mutex::new(sysinfo::System::new())),
        };
        let snap = monitor.sample(0);
        *monitor.last.write() = snap;
        monitor
    }

    pub fn snapshot(&self) -> GpuSnapshot {
        self.last.read().clone()
    }

    pub fn total_vram_gb(&self) -> Option<f32> {
        let s = self.snapshot();
        (s.available && s.total_gb > 0.0).then_some(s.total_gb as f32)
    }

    pub fn system_ram_gb(&self) -> Option<f32> {
        let s = self.snapshot();
        (s.ram_total_gb > 0.0).then_some(s.ram_total_gb as f32)
    }

    pub fn sample(&self, index: u32) -> GpuSnapshot {
        let mut snap = GpuSnapshot { index, ..Default::default() };
        {
            let mut sys = self.system.lock();
            sys.refresh_memory();
            snap.ram_total_gb = sys.total_memory() as f64 / GIB;
            snap.ram_used_gb = sys.used_memory() as f64 / GIB;
        }
        let Some(nvml) = &self.nvml else {
            snap.error = self.init_error.clone();
            return snap;
        };
        match nvml.device_by_index(index) {
            Ok(dev) => {
                snap.available = true;
                snap.name = dev.name().ok();
                snap.driver = nvml.sys_driver_version().ok();
                snap.cuda_driver = nvml.sys_cuda_driver_version().ok().map(|v| {
                    format!("{}.{}", nvml_wrapper::cuda_driver_version_major(v), nvml_wrapper::cuda_driver_version_minor(v))
                });
                if let Ok(m) = dev.memory_info() {
                    snap.total_gb = m.total as f64 / GIB;
                    snap.used_gb = m.used as f64 / GIB;
                    snap.free_gb = m.free as f64 / GIB;
                }
                if let Ok(u) = dev.utilization_rates() {
                    snap.util_pct = Some(u.gpu);
                    snap.mem_util_pct = Some(u.memory);
                }
                snap.temp_c = dev.temperature(TemperatureSensor::Gpu).ok();
                snap.power_w = dev.power_usage().ok().map(|mw| mw as f64 / 1000.0);
                snap.power_limit_w = dev.enforced_power_limit().ok().map(|mw| mw as f64 / 1000.0);
            }
            Err(e) => snap.error = Some(format!("GPU {index} unavailable: {e}")),
        }
        snap
    }

    /// Periodically sample and broadcast `gpu://telemetry`.
    pub fn start(&self, app: AppHandle, settings: SettingsStore) {
        let this = self.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                let s = settings.get();
                let me = this.clone();
                let snap = tokio::task::spawn_blocking(move || me.sample(s.gpu_index)).await.unwrap_or_default();
                *this.last.write() = snap.clone();
                let _ = app.emit("gpu://telemetry", &snap);
                tokio::time::sleep(Duration::from_millis(s.telemetry_interval_ms)).await;
            }
        });
    }
}

impl Default for GpuMonitor {
    fn default() -> Self {
        Self::new()
    }
}

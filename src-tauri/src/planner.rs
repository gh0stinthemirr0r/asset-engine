//! VRAM planner. It estimates peak GPU memory per pipeline phase (prompt
//! encoding, denoising, VAE decode) for each offload strategy, then picks the
//! fastest strategy that fits the budget. Estimates are multiplied by a
//! per-model calibration factor learned from the peaks the worker reports.

use serde::{Deserialize, Serialize};

use crate::{
    catalog::{Component, ComponentRole, MediaKind, ModelSpec},
    error::{AppError, AppResult},
    settings::{MemoryPolicy, Settings, Toggle},
};

/// Auto mode's planning assumption when telemetry is unavailable.
pub const FALLBACK_VRAM_GB: f32 = 16.0;

/// Share of physical RAM that offloaded/streamed weights may occupy.
pub const HOST_RAM_SHARE: f32 = 0.75;
/// Pre-pinning streamed weights is fastest, but pinned pages can't be swapped,
/// so only pin when the weights are a modest share of RAM.
const PIN_RAM_SHARE: f32 = 0.4;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum OffloadLevel {
    /// Every component stays on the GPU.
    Resident,
    /// Denoiser and VAE stay resident; only the text encoder streams in when a
    /// prompt is encoded. Weights never reload between jobs.
    Hybrid,
    /// Whole components swap between CPU and GPU as the pipeline advances.
    ModelOffload,
    /// Transformer/encoder weights stream layer-by-layer with CUDA-stream prefetch.
    GroupOffload,
    /// Every submodule is paged in on demand. Slowest, smallest footprint.
    Sequential,
}

impl OffloadLevel {
    pub const ALL: [OffloadLevel; 5] = [
        OffloadLevel::Resident,
        OffloadLevel::Hybrid,
        OffloadLevel::ModelOffload,
        OffloadLevel::GroupOffload,
        OffloadLevel::Sequential,
    ];

    pub fn index(self) -> u8 {
        self as u8
    }

    pub fn from_index(i: i64) -> Option<Self> {
        Self::ALL.get(usize::try_from(i).ok()?).copied()
    }

    fn supported(self, model: &ModelSpec) -> bool {
        if model.cpu_only() {
            return self == Self::Resident;
        }
        // A hybrid video pipeline would retain the transformer through VAE decode.
        !(model.kind == MediaKind::Video && self == Self::Hybrid)
            && model.allowed_levels.as_ref().is_none_or(|levels| levels.contains(&self))
    }

    pub fn next_for(self, model: &ModelSpec) -> Option<Self> {
        Self::ALL.into_iter().find(|&l| l > self && l.supported(model))
    }

    pub fn label(self) -> &'static str {
        match self {
            OffloadLevel::Resident => "Fully resident",
            OffloadLevel::Hybrid => "Resident denoiser",
            OffloadLevel::ModelOffload => "Model offload",
            OffloadLevel::GroupOffload => "Streamed weights",
            OffloadLevel::Sequential => "Sequential offload",
        }
    }

    /// Rough wall-clock multiplier relative to fully resident inference.
    pub fn speed_factor(self) -> f32 {
        match self {
            OffloadLevel::Resident => 1.0,
            OffloadLevel::Hybrid => 1.04,
            // Reloads every component on every job, so short jobs pay heavily.
            OffloadLevel::ModelOffload => 1.3,
            OffloadLevel::GroupOffload => 1.45,
            OffloadLevel::Sequential => 4.0,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            OffloadLevel::Resident => "resident",
            OffloadLevel::Hybrid => "hybrid",
            OffloadLevel::ModelOffload => "model_offload",
            OffloadLevel::GroupOffload => "group_offload",
            OffloadLevel::Sequential => "sequential",
        }
    }
}

/// The shape of one denoising pass.
#[derive(Debug, Clone, Copy)]
pub struct Workload {
    pub width: u32,
    pub height: u32,
    /// Frames per generated segment (video only).
    pub frames: Option<u32>,
    pub ref_images: u32,
    /// Track length (audio only).
    pub audio_seconds: Option<f32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Phase {
    pub name: String,
    pub gb: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Estimate {
    pub tokens: u32,
    pub weights_gb: f32,
    pub activations_gb: f32,
    pub decode_gb: f32,
    pub peak_gb: f32,
    pub budget_gb: f32,
    pub total_gb: f32,
    pub phases: Vec<Phase>,
    /// System RAM the strategy keeps weights in (offloaded or streamed copies).
    pub host_gb: f32,
    /// RAM the planner allows weights to occupy (75% of physical), if known.
    pub host_budget_gb: Option<f32>,
}

impl Estimate {
    pub fn host_fits(&self) -> bool {
        self.host_budget_gb.is_none_or(|b| self.host_gb <= b)
    }

    pub fn fits(&self) -> bool {
        self.peak_gb <= self.budget_gb && self.host_fits()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryPlan {
    pub level: OffloadLevel,
    pub fp8: bool,
    pub vae_tiling: bool,
    pub fits: bool,
    /// Pre-pin streamed weights (fast); off when they would crowd system RAM.
    pub pin_memory: bool,
    pub speed_factor: f32,
    pub estimate: Estimate,
    pub notes: Vec<String>,
    pub summary: String,
    /// Every strategy considered, for the UI's breakdown.
    pub alternatives: Vec<Alternative>,
}

impl MemoryPlan {
    /// Recheck before execution too. The GPU or the selected profile may have
    /// changed since the job was queued.
    pub fn require_fit(&self) -> AppResult<()> {
        if self.fits {
            return Ok(());
        }
        let e = &self.estimate;
        if !e.host_fits() {
            return Err(AppError::invalid(format!(
                "This strategy needs {:.1} GB of system RAM for weights. The limit is {:.1} GB. Try a smaller model or another strategy.",
                e.host_gb, e.host_budget_gb.unwrap_or_default()
            )));
        }
        if e.peak_gb > e.budget_gb {
            return Err(AppError::invalid(format!(
                "Estimated peak VRAM is {:.1} GB and the budget is {:.1} GB. Reduce the resolution or duration, or choose another model or memory profile.",
                e.peak_gb, e.budget_gb
            )));
        }
        Err(AppError::invalid("No compatible memory strategy remains for this job."))
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Alternative {
    pub level: OffloadLevel,
    pub fp8: bool,
    pub peak_gb: f32,
    pub fits: bool,
    pub speed_factor: f32,
}

#[derive(Debug, Clone, Copy, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StrategyOverride {
    pub level: Option<OffloadLevel>,
    pub fp8: Option<bool>,
}

pub struct PlanInput<'a> {
    pub model: &'a ModelSpec,
    pub workload: Workload,
    pub gpu_total_gb: Option<f32>,
    pub system_ram_gb: Option<f32>,
    pub settings: &'a Settings,
    /// Floor imposed by OOM recovery.
    pub min_level: Option<OffloadLevel>,
    pub overrides: StrategyOverride,
    /// Learned ratio of observed / estimated peak (1.0 = uncalibrated).
    pub calibration: f32,
}

pub fn latent_tokens(model: &ModelSpec, w: &Workload) -> u32 {
    let p = model.activation.patch.max(1);
    let grid = w.width.div_ceil(p) * w.height.div_ceil(p);
    if let (MediaKind::Audio, Some(a)) = (model.kind, &model.audio) {
        return (w.audio_seconds.unwrap_or(a.default_seconds) * a.latent_rate).ceil() as u32;
    }
    match (model.kind, w.frames, &model.video) {
        (MediaKind::Video, Some(frames), Some(v)) => {
            let t = v.temporal_compression.max(1);
            grid * ((frames.saturating_sub(1)) / t + 1)
        }
        _ => {
            // Reference images are encoded at up to ~1 MP and appended as extra tokens.
            let per_ref = grid.min(4096);
            grid + per_ref * w.ref_images
        }
    }
}

fn component_gb(c: &Component, fp8: bool) -> f32 {
    if fp8 && c.role == ComponentRole::Denoiser && !c.quantized {
        c.gb * 0.5 + 0.15
    } else {
        c.gb
    }
}

fn fp8_applicable(model: &ModelSpec) -> bool {
    model
        .components
        .iter()
        .any(|c| c.role == ComponentRole::Denoiser && !c.quantized)
}

pub fn estimate(input: &PlanInput, level: OffloadLevel, fp8: bool, vae_tiling: bool) -> Estimate {
    let m = input.model;
    let w = &input.workload;
    let tokens = latent_tokens(m, w);
    let act = m.activation.base_gb + m.activation.gb_per_kilo_token * tokens as f32 / 1000.0;

    let pixels = (w.width * w.height) as f32;
    let ref_px = m.reference_pixels() as f32;
    let decode = match (m.kind, &m.video) {
        (MediaKind::Audio, _) => {
            let minutes = w.audio_seconds.unwrap_or(60.0) / 60.0;
            if vae_tiling {
                m.activation.vae_decode_tiled_gb
            } else {
                m.activation.vae_decode_gb * minutes.max(0.25)
            }
        }
        (MediaKind::Video, Some(v)) => {
            let frames = w.frames.unwrap_or(v.max_frames_per_segment) as f32;
            if vae_tiling {
                // Tiles are fixed-size, so small frames save less than their area suggests.
                m.activation.vae_decode_tiled_gb * (pixels / ref_px).clamp(0.85, 1.6)
            } else {
                m.activation.vae_decode_gb * (pixels / ref_px) * (frames / v.max_frames_per_segment as f32).max(0.25)
            }
        }
        _ => {
            if vae_tiling {
                m.activation.vae_decode_tiled_gb
            } else {
                m.activation.vae_decode_gb * (pixels / 1_048_576.0).max(0.25)
            }
        }
    };

    let by_role = |role: ComponentRole| -> Vec<&Component> {
        m.components.iter().filter(|c| c.role == role).collect()
    };
    let encoders = by_role(ComponentRole::Encoder);
    let denoisers = by_role(ComponentRole::Denoiser);
    let vae: f32 = by_role(ComponentRole::Vae).iter().map(|c| c.gb).sum();
    let enc_max = encoders.iter().map(|c| c.gb).fold(0.0f32, f32::max);
    let den_max = denoisers.iter().map(|c| component_gb(c, fp8)).fold(0.0f32, f32::max);
    let all: f32 = m.components.iter().map(|c| component_gb(c, fp8)).sum();
    const CUDA_CONTEXT: f32 = 0.45;

    let (weights, phases) = match level {
        OffloadLevel::Resident => (
            all,
            vec![
                Phase { name: "encode".into(), gb: all + 0.4 },
                Phase { name: "denoise".into(), gb: all + act },
                Phase { name: "decode".into(), gb: all + decode },
            ],
        ),
        OffloadLevel::Hybrid => {
            let den_all: f32 = denoisers.iter().map(|c| component_gb(c, fp8)).sum();
            let enc_res = (enc_max * 0.1).max(0.3);
            let resident = den_all + vae + enc_res;
            (
                resident,
                vec![
                    Phase { name: "encode".into(), gb: resident + 0.4 },
                    Phase { name: "denoise".into(), gb: resident + act },
                    Phase { name: "decode".into(), gb: resident + decode },
                ],
            )
        }
        // Accelerate hooks evict the previous component when the next one runs
        // and the pipeline frees every hook after decode, so phases don't stack.
        OffloadLevel::ModelOffload => (
            den_max.max(enc_max),
            vec![
                Phase { name: "encode".into(), gb: enc_max + 0.4 },
                Phase { name: "denoise".into(), gb: den_max + act },
                Phase { name: "decode".into(), gb: vae + decode },
            ],
        ),
        OffloadLevel::GroupOffload => {
            let den_res = (den_max * 0.12).max(0.35);
            let enc_res = (enc_max * 0.1).max(0.3);
            (
                den_res + enc_res + vae,
                vec![
                    Phase { name: "encode".into(), gb: enc_res + vae + 0.4 },
                    Phase { name: "denoise".into(), gb: den_res + vae + act },
                    Phase { name: "decode".into(), gb: vae + decode },
                ],
            )
        }
        OffloadLevel::Sequential => (
            0.6,
            vec![
                Phase { name: "encode".into(), gb: 0.7 },
                Phase { name: "denoise".into(), gb: 0.5 + act },
                Phase { name: "decode".into(), gb: 0.4 + decode },
            ],
        ),
    };

    let cal = input.calibration.clamp(0.75, 1.75);
    let phases: Vec<Phase> = phases
        .into_iter()
        .map(|p| Phase { name: p.name, gb: round2((p.gb + CUDA_CONTEXT) * cal) })
        .collect();
    let peak = phases.iter().map(|p| p.gb).fold(0.0, f32::max);

    // Weights that live in system RAM under this strategy. Streaming a 19B
    // transformer is only viable if its (FP8) copy fits next to the OS and apps.
    let enc_sum: f32 = encoders.iter().map(|c| c.gb).sum();
    let den_sum: f32 = denoisers.iter().map(|c| component_gb(c, fp8)).sum();
    let host = match level {
        OffloadLevel::Resident => 0.0,
        OffloadLevel::Hybrid => enc_sum,
        OffloadLevel::GroupOffload => den_sum + enc_sum,
        OffloadLevel::ModelOffload | OffloadLevel::Sequential => all,
    };
    // A profile is a cap on physical capacity, before the display reserve.
    // On hosts without NVML use the explicit profile as a planning assumption.
    let profile = input.settings.vram_budget_override_gb;
    let total = input.gpu_total_gb.or(profile).unwrap_or(FALLBACK_VRAM_GB);
    let capacity = profile.unwrap_or(total).min(total);
    let budget = (capacity - input.settings.vram_reserve_gb).max(0.0);

    if m.cpu_only() {
        return Estimate {
            tokens,
            weights_gb: 0.0,
            activations_gb: 0.0,
            decode_gb: 0.0,
            peak_gb: 0.0,
            budget_gb: round2(budget),
            total_gb: round2(total),
            phases: Vec::new(),
            host_gb: round2(all + act.max(decode)),
            host_budget_gb: input.system_ram_gb.map(|r| round2(r * HOST_RAM_SHARE)),
        };
    }

    Estimate {
        tokens,
        weights_gb: round2(weights),
        activations_gb: round2(act),
        decode_gb: round2(decode),
        peak_gb: peak,
        budget_gb: round2(budget),
        total_gb: round2(total),
        phases,
        host_gb: round2(host),
        host_budget_gb: input.system_ram_gb.map(|r| round2(r * HOST_RAM_SHARE)),
    }
}

fn round2(v: f32) -> f32 {
    (v * 100.0).round() / 100.0
}

fn candidates(policy: MemoryPolicy, fp8_ok: bool) -> Vec<(OffloadLevel, bool)> {
    use OffloadLevel::*;
    let mut c = match policy {
        MemoryPolicy::Auto => vec![
            (Resident, false),
            (Hybrid, false),
            (ModelOffload, false),
            (ModelOffload, true),
            (GroupOffload, false),
            // Only chosen when bf16 weights would not fit in system RAM.
            (GroupOffload, true),
            (Sequential, false),
        ],
        MemoryPolicy::Speed => vec![
            (Resident, false),
            (Resident, true),
            (Hybrid, false),
            (Hybrid, true),
            (ModelOffload, false),
            (ModelOffload, true),
            (GroupOffload, true),
            (GroupOffload, false),
            (Sequential, false),
        ],
        MemoryPolicy::Quality => vec![(Resident, false), (Hybrid, false), (ModelOffload, false), (GroupOffload, false), (Sequential, false)],
        MemoryPolicy::LowVram => vec![(GroupOffload, false), (Sequential, false)],
    };
    if !fp8_ok {
        c.retain(|(_, fp8)| !fp8);
    }
    c
}

pub fn plan(input: &PlanInput) -> MemoryPlan {
    let m = input.model;
    let s = input.settings;
    let pixels = input.workload.width * input.workload.height;
    let mut notes = Vec::new();

    let vae_tiling = !m.cpu_only() && m.components.iter().any(|c| c.role == ComponentRole::Vae) && match s.vae_tiling {
        Toggle::On => true,
        Toggle::Off => false,
        Toggle::Auto => match m.kind {
            MediaKind::Video => true,
            MediaKind::Audio => input.workload.audio_seconds.unwrap_or(0.0) > 90.0,
            MediaKind::Image => pixels > 2_200_000,
        },
    };

    let fp8_ok = !m.cpu_only() && s.allow_fp8 && s.memory_policy != MemoryPolicy::Quality && !m.no_fp8 && fp8_applicable(m);
    let compatible = |l: OffloadLevel| l.supported(m) && input.min_level.is_none_or(|min| l >= min);
    let mut list = candidates(s.memory_policy, fp8_ok);
    list.retain(|(l, _)| compatible(*l));
    if list.is_empty() {
        // A resident-only model still works under a low-memory preference.
        list.extend(OffloadLevel::ALL.into_iter().filter(|l| compatible(*l)).map(|l| (l, false)));
    }
    if let Some(forced) = input.overrides.level {
        if compatible(forced) {
            list = vec![(forced, false)];
            if fp8_ok {
                list.push((forced, true));
            }
        } else {
            notes.push(format!("{} is unavailable for this model or retry. Automatic selection is active.", forced.label()));
        }
    }
    if let Some(f) = input.overrides.fp8 {
        if f && !fp8_ok {
            notes.push("FP8 is unavailable for this model or memory policy.".into());
        }
        for (_, fp8) in &mut list {
            *fp8 = f && fp8_ok;
        }
        list.dedup();
    }

    let alternatives: Vec<Alternative> = list
        .iter()
        .map(|(level, fp8)| {
            let e = estimate(input, *level, *fp8, vae_tiling);
            Alternative {
                level: *level,
                fp8: *fp8,
                peak_gb: e.peak_gb,
                fits: e.fits(),
                speed_factor: level.speed_factor() * if *fp8 { 1.04 } else { 1.0 },
            }
        })
        .collect();

    let chosen = alternatives
        .iter()
        .find(|a| a.fits)
        .or_else(|| alternatives.last())
        .cloned()
        .unwrap_or(Alternative {
            level: OffloadLevel::Sequential,
            fp8: false,
            peak_gb: 0.0,
            fits: false,
            speed_factor: OffloadLevel::Sequential.speed_factor(),
        });

    let est = estimate(input, chosen.level, chosen.fp8, vae_tiling);
    if alternatives.is_empty() {
        notes.push("No compatible strategy remains for this model and retry level.".into());
    }
    match chosen.level {
        OffloadLevel::Resident if m.cpu_only() => notes.push("This model runs entirely on the CPU and uses system RAM.".into()),
        OffloadLevel::Resident => notes.push("All weights stay on the GPU. This is the fastest path.".to_string()),
        OffloadLevel::Hybrid => notes.push(
            "The transformer and VAE stay in VRAM between jobs. Only the text encoder streams in, and only when the prompt changes.".to_string(),
        ),
        OffloadLevel::ModelOffload => notes.push(
            "Text encoder, transformer and VAE take turns in VRAM. Weights reload for every job, which adds seconds per run.".to_string(),
        ),
        OffloadLevel::GroupOffload => notes.push(
            "Transformer weights stream from system RAM with CUDA-stream prefetch, so VRAM stays low but steps run slower."
                .to_string(),
        ),
        OffloadLevel::Sequential => notes.push(
            "Sequential offload pages every layer in on demand. It is very slow, but it is the most memory-frugal option."
                .to_string(),
        ),
    }
    if chosen.fp8 {
        notes.push("Transformer weights are stored in FP8 and computed in BF16, which halves their footprint.".into());
    }
    if vae_tiling {
        notes.push("Tiled VAE decoding keeps the final decode within budget.".into());
    }
    if m.components.iter().any(|c| c.exclusive_with.is_some()) {
        notes.push("High-noise and low-noise experts swap at the MoE boundary.".into());
    }
    if input.gpu_total_gb.is_none() {
        notes.push(format!("GPU telemetry is unavailable, so the planner assumes a {:.0} GB card.", est.total_gb));
    } else if let Some(profile) = s.vram_budget_override_gb {
        if profile > est.total_gb + 0.05 {
            notes.push(format!("The {profile:.0} GB profile is capped at the detected {:.1} GB before the display reserve.", est.total_gb));
        }
    }
    if let (Some(min), Some(ram)) = (m.min_system_ram_gb, input.system_ram_gb) {
        if ram + 0.5 < min {
            notes.push(format!(
                "This model needs about {min:.0} GB of system RAM for offloading. This machine has {ram:.0} GB."
            ));
        }
    }
    if let Some(min) = input.min_level {
        if min > OffloadLevel::Resident {
            notes.push(format!("Recovering from out-of-memory: {} or lower is enforced.", min.label()));
        }
    }
    let fits = !alternatives.is_empty() && est.fits();
    if est.peak_gb > est.budget_gb {
        notes.push(format!(
            "The estimated peak of {:.1} GB exceeds the {:.1} GB budget. Lower the resolution or duration to stay safe.",
            est.peak_gb, est.budget_gb
        ));
    }
    if !est.host_fits() {
        notes.push(format!(
            "This plan keeps {:.0} GB of weights in system RAM, more than the {:.0} GB available for them. Close other apps or add RAM.",
            est.host_gb,
            est.host_budget_gb.unwrap_or_default()
        ));
    }
    let pin_memory = input.system_ram_gb.is_none_or(|r| est.host_gb <= r * PIN_RAM_SHARE);
    if matches!(chosen.level, OffloadLevel::GroupOffload | OffloadLevel::Hybrid) && !pin_memory {
        notes.push(format!("{:.0} GB of streamed weights are paged from regular RAM, not pinned, to leave headroom for the OS.", est.host_gb));
    }

    let summary = if m.cpu_only() {
        format!("CPU · {:.1} GB RAM", est.host_gb)
    } else {
        format!(
            "{}{} · {:.1} / {:.1} GB",
            chosen.level.label(),
            if chosen.fp8 { " + FP8" } else { "" },
            est.peak_gb,
            est.budget_gb
        )
    };

    MemoryPlan {
        level: chosen.level,
        fp8: chosen.fp8,
        vae_tiling,
        fits,
        pin_memory,
        speed_factor: chosen.speed_factor,
        estimate: est,
        notes,
        summary,
        alternatives,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::catalog::Catalog;
    use std::path::Path;

    fn input<'a>(m: &'a ModelSpec, s: &'a Settings, w: u32, h: u32, frames: Option<u32>) -> PlanInput<'a> {
        PlanInput {
            model: m,
            workload: Workload { width: w, height: h, frames, ref_images: 0, audio_seconds: None },
            gpu_total_gb: Some(16.0),
            system_ram_gb: Some(64.0),
            settings: s,
            min_level: None,
            overrides: StrategyOverride::default(),
            calibration: 1.0,
        }
    }

    #[test]
    fn catalog_audio_models_roundtrip_and_plan_across_profiles() {
        use crate::jobs::{normalize, GenerationRequest, NormalizedRequest};
        let c = Catalog::load(Path::new("x")).unwrap();
        for m in c.models.iter().filter(|m| m.kind == MediaKind::Audio) {
            let req = GenerationRequest {
                model_id: m.id.clone(),
                prompt: "Clouds in the distance".into(),
                ..Default::default()
            };
            let n = normalize(&c, &req, None, true).unwrap().request;
            assert_eq!(n.task, m.tasks[0], "{}", m.id);
            let stored = serde_json::to_value(&n).unwrap();
            let restored: NormalizedRequest = serde_json::from_value(stored).unwrap();
            assert_eq!(n.voice, restored.voice);
            assert_eq!(n.music, restored.music);
            for gb in [8.0, 16.0, 20.0, 24.0, 32.0, 48.0, 64.0, 80.0] {
                let s = Settings { vram_budget_override_gb: Some(gb), ..Default::default() };
                let mut i = song_input(m, &s, n.audio_seconds.unwrap());
                i.gpu_total_gb = Some(80.0);
                let p = plan(&i);
                assert!(p.level.supported(m), "{}", m.id);
                assert!(!m.no_fp8 || !p.fp8, "{}", m.id);
                assert!(p.fits || gb < 16.0, "{} {gb} {:?}", m.id, p);
                if m.cpu_only() {
                    assert_eq!(p.estimate.peak_gb, 0.0);
                    assert!(p.estimate.host_gb > 0.0);
                }
            }
        }
    }

    #[test]
    fn profiles_scale_strategy_and_never_exceed_the_card() {
        let c = Catalog::load(Path::new("x")).unwrap();
        let model = c.get("flux2-klein-4b").unwrap();
        let mut last = OffloadLevel::Sequential;
        for profile in [8.0, 16.0, 20.0, 24.0, 32.0, 48.0, 64.0, 80.0, 96.0] {
            let s = Settings { vram_budget_override_gb: Some(profile), ..Default::default() };
            let mut i = input(model, &s, 1024, 1024, None);
            i.gpu_total_gb = Some(96.0);
            let p = plan(&i);
            assert_eq!(p.estimate.budget_gb, profile - s.vram_reserve_gb);
            p.require_fit().unwrap();
            assert!(p.level <= last);
            if profile == 8.0 {
                assert!(p.level >= OffloadLevel::GroupOffload);
            }
            last = p.level;
            i.gpu_total_gb = Some(8.0);
            let limited = plan(&i);
            assert_eq!(limited.estimate.budget_gb, 8.0 - s.vram_reserve_gb);
            assert!(limited.fits);
            if profile > 8.0 {
                assert!(limited.notes.iter().any(|s| s.contains("capped")));
            }
        }
        assert_eq!(last, OffloadLevel::Resident);
    }

    #[test]
    fn missing_telemetry_uses_selected_profile_or_auto_assumption() {
        let c = Catalog::load(Path::new("x")).unwrap();
        let model = c.get("flux2-klein-4b").unwrap();
        for profile in [None, Some(8.0), Some(48.0)] {
            let s = Settings { vram_budget_override_gb: profile, ..Default::default() };
            let mut i = input(model, &s, 1024, 1024, None);
            i.gpu_total_gb = None;
            let p = plan(&i);
            let assumed = profile.unwrap_or(FALLBACK_VRAM_GB);
            assert_eq!(p.estimate.total_gb, assumed);
            assert_eq!(p.estimate.budget_gb, assumed - s.vram_reserve_gb);
            assert!(p.notes.iter().any(|s| s.contains("assumes")));
        }
    }

    #[test]
    fn safety_checks_block_over_budget_and_exhausted_plans() {
        let c = Catalog::load(Path::new("x")).unwrap();
        let m = c.get("flux2-klein-4b").unwrap();
        let s = Settings { vram_budget_override_gb: Some(8.0), ..Default::default() };
        let mut i = input(m, &s, 1024, 1024, None);
        i.overrides.level = Some(OffloadLevel::Resident);
        assert!(plan(&i).require_fit().unwrap_err().to_string().contains("VRAM"));
        let m = c.get("minimax-music3").unwrap();
        let mut i = song_input(m, &s, 10.0);
        i.min_level = Some(OffloadLevel::Sequential);
        let p = plan(&i);
        assert!(p.alternatives.is_empty());
        assert!(p.require_fit().is_err());
    }

    #[test]
    fn forced_strategies_and_oom_retries_respect_adapter_support() {
        let c = Catalog::load(Path::new("x")).unwrap();
        let m = c.get("minimax-music3").unwrap();
        let s = Settings::default();
        let mut i = song_input(m, &s, 120.0);
        i.overrides = StrategyOverride { level: Some(OffloadLevel::Resident), fp8: Some(true) };
        let p = plan(&i);
        assert_eq!(p.level, OffloadLevel::GroupOffload);
        assert!(!p.fp8);
        assert_eq!(OffloadLevel::Resident.next_for(m), Some(OffloadLevel::GroupOffload));
        assert_eq!(p.level.next_for(m), None);
        let v = c.get("wan22-ti2v-5b").unwrap();
        assert_eq!(OffloadLevel::Resident.next_for(v), Some(OffloadLevel::ModelOffload));
        let q = Settings { memory_policy: MemoryPolicy::Quality, ..Default::default() };
        let mut quality = input(v, &q, 832, 480, Some(49));
        quality.overrides.fp8 = Some(true);
        assert!(plan(&quality).alternatives.iter().all(|a| !a.fp8));
    }

    #[test]
    fn wan5b_720p_fits_16gb_with_model_offload() {
        let c = Catalog::load(Path::new("x")).unwrap();
        let m = c.get("wan22-ti2v-5b").unwrap();
        let s = Settings::default();
        let p = plan(&input(m, &s, 1280, 704, Some(121)));
        assert_eq!(p.level, OffloadLevel::ModelOffload, "{:#?}", p);
        assert!(p.fits);
        assert!(p.vae_tiling);
        assert!(!p.fp8);
    }

    #[test]
    fn flux_klein_4b_keeps_transformer_resident_on_16gb() {
        let c = Catalog::load(Path::new("x")).unwrap();
        let m = c.get("flux2-klein-4b").unwrap();
        let s = Settings::default();
        let p = plan(&input(m, &s, 1024, 1024, None));
        assert_eq!(p.level, OffloadLevel::Hybrid, "{:#?}", p);
        assert!(p.fits);
        // A 24 GB card can keep everything resident.
        let mut i = input(m, &s, 1024, 1024, None);
        i.gpu_total_gb = Some(24.0);
        assert_eq!(plan(&i).level, OffloadLevel::Resident);
    }

    #[test]
    fn flux_klein_9b_needs_fp8_or_streaming() {
        let c = Catalog::load(Path::new("x")).unwrap();
        let m = c.get("flux2-klein-9b").unwrap();
        let s = Settings::default();
        let p = plan(&input(m, &s, 1024, 1024, None));
        assert!(p.fp8 || p.level >= OffloadLevel::GroupOffload, "{:#?}", p);
        assert!(p.fits);

        let q = Settings { memory_policy: MemoryPolicy::Quality, ..Default::default() };
        let p = plan(&input(m, &q, 1024, 1024, None));
        assert!(!p.fp8);
        assert!(p.level >= OffloadLevel::GroupOffload);
    }

    #[test]
    fn ltx25_1080p_streams_fp8_weights_within_vram_and_ram() {
        let c = Catalog::load(Path::new("x")).unwrap();
        let m = c.get("ltx25").unwrap();
        let s = Settings::default();
        let p = plan(&input(m, &s, 1920, 1088, Some(121)));
        assert_eq!(p.level, OffloadLevel::GroupOffload, "{:#?}", p);
        // bf16 streaming would need ~62 GB of host RAM on a 64 GB box; FP8 halves the transformer.
        assert!(p.fp8, "{:#?}", p);
        assert!(p.fits, "{:#?}", p);
        assert!(p.estimate.host_gb <= p.estimate.host_budget_gb.unwrap());
        assert!(!p.pin_memory, "43 GB of streamed weights must not be pinned on 64 GB");
        assert!(p.alternatives.iter().any(|a| a.level == OffloadLevel::GroupOffload && !a.fp8 && !a.fits));
    }

    fn song_input<'a>(m: &'a ModelSpec, s: &'a Settings, seconds: f32) -> PlanInput<'a> {
        let mut i = input(m, s, 0, 0, None);
        i.workload.audio_seconds = Some(seconds);
        i
    }

    #[test]
    fn acestep_fits_and_scales_with_length() {
        let c = Catalog::load(Path::new("x")).unwrap();
        let m = c.get("acestep15-xl-turbo").unwrap();
        let s = Settings::default();
        let short = plan(&song_input(m, &s, 30.0));
        assert!(short.fits, "{:#?}", short);
        assert_eq!(short.estimate.tokens, 750);
        let long = plan(&song_input(m, &s, 600.0));
        assert!(long.fits, "{:#?}", long);
        assert!(long.vae_tiling, "long tracks decode tiled");
        assert!(long.estimate.activations_gb > short.estimate.activations_gb);
    }

    #[test]
    fn minimax_is_restricted_to_streaming_without_fp8() {
        let c = Catalog::load(Path::new("x")).unwrap();
        let m = c.get("minimax-music3").unwrap();
        let s = Settings { memory_policy: MemoryPolicy::Speed, ..Default::default() };
        let p = plan(&song_input(m, &s, 120.0));
        assert_eq!(p.level, OffloadLevel::GroupOffload);
        assert!(!p.fp8);
        assert!(p.alternatives.iter().all(|a| a.level == OffloadLevel::GroupOffload && !a.fp8));
        assert!(p.fits, "{:#?}", p);
    }

    #[test]
    fn host_ram_shortfall_is_reported() {
        let c = Catalog::load(Path::new("x")).unwrap();
        let m = c.get("ltx25").unwrap();
        let s = Settings::default();
        let mut i = input(m, &s, 1920, 1088, Some(121));
        i.system_ram_gb = Some(32.0);
        let p = plan(&i);
        assert!(!p.fits);
        assert!(p.require_fit().unwrap_err().to_string().contains("system RAM"));
        assert!(p.notes.iter().any(|n| n.contains("system RAM")), "{:#?}", p.notes);
    }

    #[test]
    fn small_streams_are_pinned() {
        let c = Catalog::load(Path::new("x")).unwrap();
        let m = c.get("flux2-klein-4b").unwrap();
        let s = Settings::default();
        let p = plan(&input(m, &s, 1024, 1024, None));
        assert_eq!(p.level, OffloadLevel::Hybrid);
        assert!(p.pin_memory);
    }

    #[test]
    fn video_never_keeps_transformer_resident_through_decode() {
        let c = Catalog::load(Path::new("x")).unwrap();
        let m = c.get("wan22-ti2v-5b").unwrap();
        let s = Settings::default();
        // 480p draft would "fit" a resident denoiser on paper; it must still offload.
        let p = plan(&input(m, &s, 832, 480, Some(49)));
        assert_ne!(p.level, OffloadLevel::Hybrid);
        assert!(p.alternatives.iter().all(|a| a.level != OffloadLevel::Hybrid));
    }

    #[test]
    fn oom_floor_is_respected() {
        let c = Catalog::load(Path::new("x")).unwrap();
        let m = c.get("flux2-klein-4b").unwrap();
        let s = Settings::default();
        let mut i = input(m, &s, 1024, 1024, None);
        i.min_level = Some(OffloadLevel::GroupOffload);
        let p = plan(&i);
        assert!(p.level >= OffloadLevel::GroupOffload);
    }

    #[test]
    fn calibration_scales_peak() {
        let c = Catalog::load(Path::new("x")).unwrap();
        let m = c.get("flux2-klein-4b").unwrap();
        let s = Settings::default();
        let base = estimate(&input(m, &s, 1024, 1024, None), OffloadLevel::ModelOffload, false, false);
        let mut i = input(m, &s, 1024, 1024, None);
        i.calibration = 1.5;
        let scaled = estimate(&i, OffloadLevel::ModelOffload, false, false);
        assert!(scaled.peak_gb > base.peak_gb * 1.4);
    }

    #[test]
    fn video_tokens_follow_latent_grid() {
        let c = Catalog::load(Path::new("x")).unwrap();
        let m = c.get("wan22-ti2v-5b").unwrap();
        let t = latent_tokens(m, &Workload { width: 1280, height: 704, frames: Some(121), ref_images: 0, audio_seconds: None });
        assert_eq!(t, 31 * 22 * 40);
    }

    #[test]
    fn forced_level_is_honoured() {
        let c = Catalog::load(Path::new("x")).unwrap();
        let m = c.get("flux2-klein-4b").unwrap();
        let s = Settings::default();
        let mut i = input(m, &s, 1024, 1024, None);
        i.overrides = StrategyOverride { level: Some(OffloadLevel::Sequential), fp8: None };
        assert_eq!(plan(&i).level, OffloadLevel::Sequential);
    }
}

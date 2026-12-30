//! Model catalog: a data-driven description of every supported model, its
//! download sources, memory profile and generation constraints. The built-in
//! catalog is embedded at compile time; `models.override.json` in the config
//! directory can replace or add entries without rebuilding.

use std::{collections::BTreeMap, path::Path};

use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

const BUILTIN: &str = include_str!("../catalog/models.json");

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MediaKind {
    Image,
    Video,
    /// Music and other generated audio.
    Audio,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Task {
    /// Text to image.
    T2i,
    /// Reference-guided image editing / composition.
    Edit,
    /// Text to video.
    T2v,
    /// Image to video.
    I2v,
    /// Text (style + lyrics) to music.
    T2m,
    /// Text to speech, using one of the model's supported speakers.
    Tts,
    /// Text to sound effects or ambience.
    Sfx,
    /// Re-imagine an existing track with a new style or lyrics.
    Cover,
    /// Regenerate a time range of an existing track.
    Repaint,
}

impl Task {
    pub fn kind(self) -> MediaKind {
        match self {
            Task::T2i | Task::Edit => MediaKind::Image,
            Task::T2v | Task::I2v => MediaKind::Video,
            Task::T2m | Task::Tts | Task::Sfx | Task::Cover | Task::Repaint => MediaKind::Audio,
        }
    }

    pub fn needs_image(self) -> bool {
        matches!(self, Task::Edit | Task::I2v)
    }

    pub fn needs_audio(self) -> bool {
        matches!(self, Task::Cover | Task::Repaint)
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Task::T2i => "t2i",
            Task::Edit => "edit",
            Task::T2v => "t2v",
            Task::I2v => "i2v",
            Task::T2m => "t2m",
            Task::Tts => "tts",
            Task::Sfx => "sfx",
            Task::Cover => "cover",
            Task::Repaint => "repaint",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct License {
    pub name: String,
    pub commercial: bool,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    pub role: String,
    pub repo: String,
    #[serde(default)]
    pub allow: Vec<String>,
    #[serde(default)]
    pub ignore: Vec<String>,
    #[serde(default)]
    pub revision: Option<String>,
    pub size_gb: f32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ComponentRole {
    Encoder,
    Denoiser,
    Vae,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Component {
    pub name: String,
    /// Resident size in GB at the model's compute precision.
    pub gb: f32,
    pub role: ComponentRole,
    #[serde(default)]
    pub quantized: bool,
    /// Never resident at the same time as the named component (MoE experts).
    #[serde(default)]
    pub exclusive_with: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivationProfile {
    pub base_gb: f32,
    pub gb_per_kilo_token: f32,
    /// Spatial pixels per latent token edge (VAE stride × patch size).
    pub patch: u32,
    pub vae_decode_gb: f32,
    pub vae_decode_tiled_gb: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoProfile {
    pub fps: f32,
    pub temporal_compression: u32,
    pub max_frames_per_segment: u32,
    pub max_seconds: f32,
    /// Supports continuing a clip from its last frame (segment chaining).
    pub chainable: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioProfile {
    pub sample_rate: u32,
    pub channels: u32,
    pub min_seconds: f32,
    pub max_seconds: f32,
    pub default_seconds: f32,
    /// Latent frames per second of audio (sizes the planner's token count).
    pub latent_rate: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Constraints {
    pub multiple: u32,
    pub min_side: u32,
    pub max_side: u32,
    pub min_steps: u32,
    pub max_steps: u32,
    pub min_guidance: f32,
    pub max_guidance: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tier {
    pub id: String,
    pub label: String,
    pub pixels: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Defaults {
    pub tier: String,
    pub aspect: String,
    pub steps: u32,
    pub guidance: f32,
    #[serde(default)]
    pub guidance2: Option<f32>,
    #[serde(default)]
    pub seconds: Option<f32>,
    #[serde(default)]
    pub negative_prompt: Option<String>,
    #[serde(default)]
    pub count: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Preset {
    pub id: String,
    pub label: String,
    pub tier: String,
    pub steps: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Features {
    pub negative_prompt: bool,
    pub guidance2: bool,
    pub max_ref_images: u32,
    pub seed: bool,
    /// Generates a synchronized soundtrack alongside the video.
    #[serde(default)]
    pub audio: bool,
    /// Distilled model with a baked-in sigma schedule (steps/guidance are fixed).
    #[serde(default)]
    pub fixed_schedule: bool,
    /// Music controls. Native ones map to pipeline arguments; the worker folds
    /// the rest into a structured caption for models that only read prompts.
    #[serde(default)]
    pub lyrics: bool,
    #[serde(default)]
    pub native_music_controls: bool,
    #[serde(default)]
    pub shift: bool,
    #[serde(default)]
    pub cfg_interval: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelSpec {
    pub id: String,
    pub name: String,
    pub family: String,
    pub vendor: String,
    pub kind: MediaKind,
    pub tasks: Vec<Task>,
    pub adapter: String,
    pub tier: String,
    pub summary: String,
    pub license: License,
    pub gated: bool,
    pub homepage: String,
    #[serde(default)]
    pub min_system_ram_gb: Option<f32>,
    pub sources: Vec<Source>,
    pub components: Vec<Component>,
    pub activation: ActivationProfile,
    #[serde(default)]
    pub video: Option<VideoProfile>,
    #[serde(default)]
    pub audio: Option<AudioProfile>,
    /// Restrict the planner to these strategies (e.g. a pipeline with its own offload recipe).
    #[serde(default)]
    pub allowed_levels: Option<Vec<crate::planner::OffloadLevel>>,
    /// Disable FP8 weight storage for models whose components don't support it.
    #[serde(default)]
    pub no_fp8: bool,
    pub constraints: Constraints,
    pub tiers: Vec<Tier>,
    pub defaults: Defaults,
    #[serde(default)]
    pub presets: Vec<Preset>,
    pub features: Features,
    #[serde(default)]
    pub options: serde_json::Map<String, serde_json::Value>,
}

impl ModelSpec {
    pub fn cpu_only(&self) -> bool {
        self.options.get("cpuOnly").and_then(serde_json::Value::as_bool) == Some(true)
    }

    pub fn download_gb(&self) -> f32 {
        self.sources.iter().map(|s| s.size_gb).sum()
    }

    pub fn supports(&self, task: Task) -> bool {
        self.tasks.contains(&task)
    }

    pub fn tier(&self, id: &str) -> Option<&Tier> {
        self.tiers.iter().find(|t| t.id == id)
    }

    pub fn reference_pixels(&self) -> u32 {
        self.tiers.iter().map(|t| t.pixels).max().unwrap_or(1_048_576)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Aspect {
    pub id: String,
    pub w: u32,
    pub h: u32,
}

#[derive(Debug, Clone, Deserialize)]
struct CatalogFile {
    #[allow(dead_code)]
    version: u32,
    #[serde(default)]
    aspects: Vec<Aspect>,
    #[serde(default)]
    models: Vec<ModelSpec>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Catalog {
    pub aspects: Vec<Aspect>,
    pub models: Vec<ModelSpec>,
}

impl Catalog {
    pub fn load(override_file: &Path) -> AppResult<Self> {
        let base: CatalogFile = serde_json::from_str(BUILTIN)?;
        let mut models: BTreeMap<String, (usize, ModelSpec)> = base
            .models
            .into_iter()
            .enumerate()
            .map(|(i, m)| (m.id.clone(), (i, m)))
            .collect();
        let mut aspects = base.aspects;

        if override_file.is_file() {
            match std::fs::read_to_string(override_file)
                .map_err(AppError::from)
                .and_then(|raw| serde_json::from_str::<CatalogFile>(&raw).map_err(AppError::from))
            {
                Ok(extra) => {
                    let mut next = models.len();
                    for m in extra.models {
                        let order = models.get(&m.id).map(|(i, _)| *i).unwrap_or_else(|| {
                            next += 1;
                            next
                        });
                        tracing::info!("catalog override applied for `{}`", m.id);
                        models.insert(m.id.clone(), (order, m));
                    }
                    if !extra.aspects.is_empty() {
                        aspects = extra.aspects;
                    }
                }
                Err(e) => tracing::error!("ignoring invalid catalog override: {e}"),
            }
        }

        let mut ordered: Vec<(usize, ModelSpec)> = models.into_values().collect();
        ordered.sort_by_key(|(i, _)| *i);
        let catalog = Self {
            aspects,
            models: ordered.into_iter().map(|(_, m)| m).collect(),
        };
        catalog.validate()?;
        Ok(catalog)
    }

    fn validate(&self) -> AppResult<()> {
        for m in &self.models {
            if m.tasks.is_empty() || m.sources.is_empty() || m.tiers.is_empty() {
                return Err(AppError::msg(format!("catalog entry `{}` is incomplete", m.id)));
            }
            if m.kind == MediaKind::Video && m.video.is_none() {
                return Err(AppError::msg(format!("video model `{}` lacks a video profile", m.id)));
            }
            if m.kind == MediaKind::Audio && m.audio.is_none() {
                return Err(AppError::msg(format!("audio model `{}` lacks an audio profile", m.id)));
            }
            if m.tasks.iter().any(|t| t.kind() != m.kind) {
                return Err(AppError::msg(format!("model `{}` mixes media kinds", m.id)));
            }
            let c = &m.constraints;
            if c.multiple == 0 || m.activation.patch == 0 {
                return Err(AppError::msg(format!("model `{}` has zero alignment", m.id)));
            }
            if c.min_side > c.max_side || c.min_steps > c.max_steps || c.min_guidance > c.max_guidance
                || m.allowed_levels.as_ref().is_some_and(Vec::is_empty)
            {
                return Err(AppError::msg(format!("model `{}` has invalid generation limits", m.id)));
            }
            if let Some(a) = &m.audio {
                if a.min_seconds <= 0.0 || a.default_seconds < a.min_seconds || a.default_seconds > a.max_seconds
                    || a.latent_rate <= 0.0 || a.channels == 0 || a.sample_rate == 0
                {
                    return Err(AppError::msg(format!("model `{}` has invalid audio limits", m.id)));
                }
            }
        }
        Ok(())
    }

    pub fn get(&self, id: &str) -> AppResult<&ModelSpec> {
        self.models
            .iter()
            .find(|m| m.id == id)
            .ok_or_else(|| AppError::NotFound(format!("model `{id}`")))
    }

    pub fn aspect(&self, id: &str) -> Option<&Aspect> {
        self.aspects.iter().find(|a| a.id == id)
    }
}

/// Round to the nearest multiple (never below one multiple).
pub fn round_to(value: f64, multiple: u32) -> u32 {
    let m = multiple.max(1) as f64;
    ((value / m).round().max(1.0) * m) as u32
}

/// Width/height for an aspect ratio at a target pixel budget, aligned to the
/// model's latent grid and clamped to its supported side lengths.
pub fn resolution_for(aspect_w: u32, aspect_h: u32, pixels: u32, c: &Constraints) -> (u32, u32) {
    let ratio = aspect_w as f64 / aspect_h.max(1) as f64;
    let px = pixels as f64;
    let mut w = round_to((px * ratio).sqrt(), c.multiple);
    let mut h = round_to((px / ratio).sqrt(), c.multiple);
    let clamp = |v: u32| v.clamp(c.min_side, c.max_side) / c.multiple * c.multiple;
    w = clamp(w);
    h = clamp(h);
    (w.max(c.multiple), h.max(c.multiple))
}

/// Snap user-provided dimensions to the model grid.
pub fn align_dims(w: u32, h: u32, c: &Constraints) -> (u32, u32) {
    let a = |v: u32| round_to(v as f64, c.multiple).clamp(c.min_side, c.max_side) / c.multiple * c.multiple;
    (a(w), a(h))
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FramePlan {
    /// Frames in the final, stitched clip.
    pub total_frames: u32,
    /// Frames generated per segment (each obeys the `4k+1` rule).
    pub frames_per_segment: u32,
    pub segments: u32,
    pub fps: f32,
    /// Real duration of the delivered clip.
    pub seconds: f32,
    /// Whether the requested length was clamped by the model limit.
    pub clamped: bool,
}

/// Snap to the nearest `4k+1` frame count (Wan's temporal VAE grid).
pub fn snap_frames(frames: u32, temporal: u32) -> u32 {
    let t = temporal.max(1);
    let k = ((frames.saturating_sub(1) as f64) / t as f64).round().max(2.0) as u32;
    k * t + 1
}

/// Turn a requested duration into a concrete segment schedule. Clips longer
/// than one segment are split into equal segments; each continuation segment
/// starts from the previous segment's last frame, so stitching drops one
/// duplicate frame per boundary: `total = 1 + n·(F − 1)`.
pub fn plan_frames(seconds: f32, v: &VideoProfile, allow_chain: bool) -> FramePlan {
    let t = v.temporal_compression.max(1);
    // Largest `4k+1` count the model accepts in one pass.
    let max_seg = (v.max_frames_per_segment.max(2 * t + 1) - 1) / t * t + 1;
    let chain = allow_chain && v.chainable;
    let max_seconds = if chain { v.max_seconds } else { v.max_seconds.min((max_seg - 1) as f32 / v.fps) };
    let requested = seconds.max(0.25);
    let clamped = requested > max_seconds + 1e-3;
    let seconds = requested.min(max_seconds);

    let mut desired = (seconds * v.fps).round() as u32 + 1;
    if !chain {
        desired = desired.min(max_seg);
    }
    let (per_seg, segments) = if desired <= max_seg {
        (snap_frames(desired, t).min(max_seg), 1)
    } else {
        let n = (desired - 1).div_ceil(max_seg - 1);
        let per = ((desired - 1).div_ceil(n)) + 1;
        let mut per = snap_frames(per, t);
        if per > max_seg {
            per = max_seg;
        }
        (per, n)
    };
    let total = 1 + segments * (per_seg - 1);
    FramePlan {
        total_frames: total,
        frames_per_segment: per_seg,
        segments,
        fps: v.fps,
        seconds: (total as f32 / v.fps * 100.0).round() / 100.0,
        clamped,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wan5b_video() -> VideoProfile {
        VideoProfile { fps: 24.0, temporal_compression: 4, max_frames_per_segment: 121, max_seconds: 30.0, chainable: true }
    }

    #[test]
    fn builtin_catalog_parses_and_validates() {
        let c = Catalog::load(Path::new("does-not-exist.json")).unwrap();
        assert!(c.models.len() >= 4);
        assert!(c.get("wan22-ti2v-5b").is_ok());
        assert!(c.get("flux2-klein-4b").is_ok());
        assert_eq!(c.models[0].id, "wan22-ti2v-5b", "built-in order is preserved");
    }

    #[test]
    fn wan_720p_resolutions_match_official_sizes() {
        let c = Catalog::load(Path::new("x")).unwrap();
        let m = c.get("wan22-ti2v-5b").unwrap();
        let hd = m.tier("hd").unwrap();
        assert_eq!(resolution_for(16, 9, hd.pixels, &m.constraints), (1280, 704));
        assert_eq!(resolution_for(9, 16, hd.pixels, &m.constraints), (704, 1280));
        let draft = m.tier("draft").unwrap();
        assert_eq!(resolution_for(16, 9, draft.pixels, &m.constraints), (832, 480));
    }

    #[test]
    fn flux_resolutions_align_to_16() {
        let c = Catalog::load(Path::new("x")).unwrap();
        let m = c.get("flux2-klein-4b").unwrap();
        let (w, h) = resolution_for(1, 1, 1_048_576, &m.constraints);
        assert_eq!((w, h), (1024, 1024));
        let (w, h) = resolution_for(3, 2, 1_048_576, &m.constraints);
        assert_eq!(w % 16, 0);
        assert_eq!(h % 16, 0);
        assert_eq!(align_dims(1000, 1001, &m.constraints), (1008, 1008));
    }

    #[test]
    fn five_seconds_is_one_121_frame_segment() {
        let p = plan_frames(5.0, &wan5b_video(), true);
        assert_eq!(p.frames_per_segment, 121);
        assert_eq!(p.segments, 1);
        assert_eq!(p.total_frames, 121);
        assert!(!p.clamped);
    }

    #[test]
    fn frames_obey_4k_plus_1() {
        for s in [0.5f32, 1.0, 2.3, 3.7, 4.9, 7.5, 12.0, 29.0] {
            let p = plan_frames(s, &wan5b_video(), true);
            assert_eq!((p.frames_per_segment - 1) % 4, 0, "seconds={s}");
            assert!(p.frames_per_segment <= 121);
            assert_eq!(p.total_frames, 1 + p.segments * (p.frames_per_segment - 1));
        }
    }

    #[test]
    fn long_clips_chain_into_equal_segments() {
        let p = plan_frames(12.0, &wan5b_video(), true);
        assert_eq!(p.segments, 3);
        assert!((p.seconds - 12.0).abs() < 0.35, "{p:?}");
        let p = plan_frames(10.0, &wan5b_video(), true);
        assert_eq!(p.segments, 2);
        assert_eq!(p.frames_per_segment, 121);
    }

    #[test]
    fn sixty_seconds_chains_twelve_full_segments() {
        let v = VideoProfile { fps: 24.0, temporal_compression: 4, max_frames_per_segment: 121, max_seconds: 60.0, chainable: true };
        let p = plan_frames(60.0, &v, true);
        assert_eq!(p.segments, 12);
        assert_eq!(p.frames_per_segment, 121);
        assert_eq!(p.total_frames, 1441);
        assert!(!p.clamped);
    }

    #[test]
    fn ltx_frames_follow_8k_plus_1_and_1080p_grid() {
        let c = Catalog::load(Path::new("x")).unwrap();
        let m = c.get("ltx25").unwrap();
        let v = m.video.as_ref().unwrap();
        for s in [1.0f32, 3.3, 5.0, 9.0, 60.0] {
            let p = plan_frames(s, v, true);
            assert_eq!((p.frames_per_segment - 1) % 8, 0, "seconds={s}");
            assert!(p.frames_per_segment <= 121);
        }
        let fhd = m.tier("fhd").unwrap();
        assert_eq!(resolution_for(16, 9, fhd.pixels, &m.constraints), (1920, 1088));
        assert_eq!(resolution_for(16, 9, m.tier("hd").unwrap().pixels, &m.constraints), (1280, 704));
        // Two-stage: the half-resolution draft must stay on the 32 px latent grid.
        assert_eq!((1920 / 2) % 32, 0);
        assert_eq!((1088 / 2) % 32, 0);
    }

    #[test]
    fn non_chainable_models_clamp() {
        let v = VideoProfile { fps: 16.0, temporal_compression: 4, max_frames_per_segment: 81, max_seconds: 30.0, chainable: false };
        let p = plan_frames(12.0, &v, true);
        assert_eq!(p.segments, 1);
        assert_eq!(p.frames_per_segment, 81);
        assert!(p.clamped);
    }
}

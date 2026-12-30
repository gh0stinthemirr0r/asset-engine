//! Generation requests: validation and normalization of what the UI sends
//! into a fully-specified request the worker can execute verbatim.

use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::{
    catalog::{align_dims, plan_frames, resolution_for, Catalog, FramePlan, MediaKind, ModelSpec, Task},
    error::{AppError, AppResult},
    planner::{latent_tokens, StrategyOverride, Workload},
    songplan::{self, SongPlan, SongRequest},
    style::{self, MusicStyle},
};

pub const MAX_PROMPT_CHARS: usize = 6000;

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct GenerationRequest {
    pub model_id: String,
    pub task: Option<Task>,
    pub prompt: String,
    pub negative_prompt: Option<String>,
    /// Aspect id from the catalog, or `auto` to follow the first input image.
    pub aspect: Option<String>,
    pub tier: Option<String>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub seconds: Option<f32>,
    pub steps: Option<u32>,
    pub guidance: Option<f32>,
    pub guidance2: Option<f32>,
    pub seed: Option<u64>,
    pub count: Option<u32>,
    #[serde(default)]
    pub images: Vec<String>,
    pub extend_from_asset: Option<String>,
    pub color_match: Option<bool>,
    /// Keep the model's generated soundtrack (audio-capable models only).
    pub audio: Option<bool>,
    pub priority: Option<i64>,
    #[serde(default)]
    pub strategy: StrategyOverride,
    /// Music controls (audio models only).
    #[serde(default)]
    pub music: Option<MusicRequest>,
    pub voice: Option<VoiceRequest>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct VoiceRequest {
    pub speaker: Option<String>,
    pub language: Option<String>,
    pub speed: Option<f32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct VoiceParams {
    pub speaker: String,
    pub language: String,
    pub speed: f32,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct MusicRequest {
    pub lyrics: Option<String>,
    pub instrumental: bool,
    pub bpm: Option<u32>,
    pub keyscale: Option<String>,
    pub time_signature: Option<u32>,
    pub vocal_language: Option<String>,
    pub shift: Option<f32>,
    pub cfg_interval_start: Option<f32>,
    pub cfg_interval_end: Option<f32>,
    /// Existing track for cover / repaint.
    pub source_audio: Option<String>,
    pub repaint_start: Option<f32>,
    pub repaint_end: Option<f32>,
    pub cover_strength: Option<f32>,
    pub output_format: Option<String>,
    /// Genre blend and descriptor tags.
    pub style: Option<MusicStyle>,
    /// Advanced mode: SIGNATURE song scaffolding.
    pub song: Option<SongRequest>,
    /// With `song` and `source_audio`: regenerate only this section.
    pub song_section: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MusicParams {
    pub lyrics: String,
    pub instrumental: bool,
    pub bpm: Option<u32>,
    pub keyscale: Option<String>,
    pub time_signature: Option<u32>,
    pub vocal_language: String,
    pub shift: Option<f32>,
    pub cfg_interval: Option<(f32, f32)>,
    pub source_audio: Option<String>,
    pub repaint_start: Option<f32>,
    pub repaint_end: Option<f32>,
    pub cover_strength: Option<f32>,
    pub output_format: String,
    #[serde(default)]
    pub style: Option<MusicStyle>,
    /// Exactly what the model reads: blend, description and tags.
    #[serde(default)]
    pub caption: String,
    /// Advanced mode: sections, timing and per-section passes.
    #[serde(default)]
    pub song: Option<SongPlan>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtendSource {
    pub asset_id: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NormalizedRequest {
    pub model_id: String,
    pub task: Task,
    pub prompt: String,
    pub negative_prompt: Option<String>,
    pub aspect: Option<String>,
    pub tier: Option<String>,
    pub width: u32,
    pub height: u32,
    pub frames: Option<FramePlan>,
    pub steps: u32,
    pub guidance: f32,
    pub guidance2: Option<f32>,
    pub seed: u64,
    pub count: u32,
    pub images: Vec<String>,
    pub extend_from: Option<ExtendSource>,
    pub color_match: bool,
    #[serde(default)]
    pub audio: bool,
    pub priority: i64,
    #[serde(default)]
    pub strategy: StrategyOverride,
    /// Audio length in seconds. For speech this is only a planning estimate.
    #[serde(default)]
    pub audio_seconds: Option<f32>,
    #[serde(default)]
    pub music: Option<MusicParams>,
    #[serde(default)]
    pub voice: Option<VoiceParams>,
}

impl NormalizedRequest {
    fn audio_request(
        model: &ModelSpec,
        req: &GenerationRequest,
        task: Task,
        prompt: String,
        seconds: f32,
        music: MusicParams,
    ) -> Self {
        let c = &model.constraints;
        let negative_prompt = if model.features.negative_prompt && music.song.is_none() {
            req.negative_prompt.clone().or_else(|| model.defaults.negative_prompt.clone())
                .filter(|s| !s.trim().is_empty())
        } else {
            None
        };
        Self {
            model_id: model.id.clone(),
            task,
            prompt,
            negative_prompt,
            aspect: None,
            tier: Some(model.defaults.tier.clone()),
            width: 0,
            height: 0,
            frames: None,
            steps: req.steps.unwrap_or(model.defaults.steps).clamp(c.min_steps, c.max_steps),
            guidance: req.guidance.unwrap_or(model.defaults.guidance).clamp(c.min_guidance, c.max_guidance),
            guidance2: None,
            seed: req.seed.unwrap_or_else(|| rand::random::<u32>() as u64),
            count: req.count.or(model.defaults.count).unwrap_or(1).clamp(1, 4),
            images: vec![],
            extend_from: None,
            color_match: false,
            audio: true,
            priority: req.priority.unwrap_or(0).clamp(-100, 100),
            strategy: req.strategy,
            audio_seconds: Some(seconds),
            music: Some(music),
            voice: None,
        }
    }

    pub fn kind(&self) -> MediaKind {
        self.task.kind()
    }

    /// Display title for jobs, assets and file names. Music made purely from a
    /// style has no free-text prompt, so it is named after its blend.
    pub fn title(&self) -> String {
        if !self.prompt.is_empty() {
            return self.prompt.clone();
        }
        match &self.music {
            Some(m) if m.song.as_ref().is_some_and(|p| !p.title.is_empty()) => m.song.as_ref().map(|p| p.title.clone()).unwrap_or_default(),
            Some(m) if m.song.is_some() => "Untitled song".into(),
            Some(m) => m.style.as_ref().map(|s| s.title(m.instrumental)).unwrap_or_else(|| "Untitled track".into()),
            None => "Untitled".into(),
        }
    }

    /// Full-song pass plus one repaint pass per directed section.
    pub fn song_passes(&self) -> u32 {
        match self.music.as_ref() {
            Some(m) if m.song.is_some() && m.source_audio.is_some() => m.song.as_ref().map(|p| p.passes.len().max(1) as u32).unwrap_or(1),
            Some(m) => m.song.as_ref().map(|p| 1 + p.passes.len() as u32).unwrap_or(1),
            None => 1,
        }
    }

    pub fn kind_str(&self) -> &'static str {
        match self.kind() {
            MediaKind::Image => "image",
            MediaKind::Video => "video",
            MediaKind::Audio => "audio",
        }
    }

    pub fn workload(&self) -> Workload {
        Workload {
            width: self.width,
            height: self.height,
            frames: self.frames.map(|f| f.frames_per_segment),
            ref_images: if self.kind() == MediaKind::Image { self.images.len() as u32 } else { 0 },
            audio_seconds: self.audio_seconds,
        }
    }

    /// Abstract compute units used for ETA calibration: steps × kilo-tokens × passes.
    pub fn work_units(&self, model: &ModelSpec) -> f64 {
        let tokens = latent_tokens(model, &self.workload()) as f64 / 1000.0;
        let passes = self.frames.map(|f| f.segments).unwrap_or(1).max(1) as f64 * self.count.max(1) as f64 * self.song_passes() as f64;
        let cfg = if (model.features.negative_prompt || model.kind == MediaKind::Audio) && self.guidance > 1.0 { 2.0 } else { 1.0 };
        self.steps as f64 * tokens * passes * cfg
    }

    #[cfg(test)]
    pub fn test_default() -> Self {
        Self {
            model_id: "flux2-klein-4b".into(),
            task: Task::T2i,
            prompt: "test".into(),
            negative_prompt: None,
            aspect: Some("1:1".into()),
            tier: Some("standard".into()),
            width: 1024,
            height: 1024,
            frames: None,
            steps: 4,
            guidance: 1.0,
            guidance2: None,
            seed: 1,
            count: 1,
            images: vec![],
            extend_from: None,
            color_match: true,
            audio: false,
            priority: 0,
            strategy: StrategyOverride::default(),
            audio_seconds: None,
            music: None,
            voice: None,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Normalized {
    pub request: NormalizedRequest,
    pub warnings: Vec<String>,
}

fn image_dims(path: &str) -> Option<(u32, u32)> {
    imagesize::size(path).ok().map(|s| (s.width as u32, s.height as u32))
}

/// Normalize a request against the catalog. `extend_path` is the resolved
/// on-disk path of `extend_from_asset` (looked up by the caller).
pub fn normalize(
    catalog: &Catalog,
    req: &GenerationRequest,
    extend: Option<ExtendSource>,
    default_color_match: bool,
) -> AppResult<Normalized> {
    let model = catalog.get(&req.model_id)?;
    let mut warnings = Vec::new();

    let prompt = req.prompt.trim().to_string();
    if prompt.chars().count() > MAX_PROMPT_CHARS {
        return Err(AppError::invalid(format!("Prompts are limited to {MAX_PROMPT_CHARS} characters.")));
    }
    if req.negative_prompt.as_ref().is_some_and(|s| s.chars().count() > MAX_PROMPT_CHARS) {
        return Err(AppError::invalid(format!("Negative prompts are limited to {MAX_PROMPT_CHARS} characters.")));
    }
    if model.kind == MediaKind::Audio {
        let task = req.task.unwrap_or_else(|| {
            if model.supports(Task::T2m) { Task::T2m } else { model.tasks[0] }
        });
        if !model.supports(task) {
            return Err(AppError::invalid(format!("{} does not support {}.", model.name, task_label(task))));
        }
        if matches!(task, Task::Tts | Task::Sfx) {
            return normalize_clip(model, req, task, prompt);
        }
        return normalize_music(model, req, prompt, warnings);
    }
    if prompt.is_empty() {
        return Err(AppError::invalid("Write a prompt first."));
    }

    // Inputs: explicit images, or the last frame of a clip being extended.
    let mut images: Vec<String> = req.images.iter().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect();
    for img in &images {
        if !Path::new(img).is_file() {
            return Err(AppError::invalid(format!("Input image not found: {img}")));
        }
    }

    let task = match (req.task, &extend) {
        (_, Some(_)) => Task::I2v,
        (Some(t), _) => t,
        (None, _) => match (model.kind, images.is_empty()) {
            (MediaKind::Image, true) => Task::T2i,
            (MediaKind::Image, false) => Task::Edit,
            (MediaKind::Video, true) => Task::T2v,
            (MediaKind::Video, false) => Task::I2v,
            (MediaKind::Audio, _) => Task::T2m, // handled by normalize_music
        },
    };
    if !model.supports(task) {
        return Err(AppError::invalid(format!("{} does not support {}.", model.name, task_label(task))));
    }
    if let Some(ext) = &extend {
        if !model.video.as_ref().is_some_and(|v| v.chainable) {
            return Err(AppError::invalid(format!("{} cannot extend existing clips.", model.name)));
        }
        if !Path::new(&ext.path).is_file() {
            return Err(AppError::invalid("The clip to extend no longer exists on disk."));
        }
        images.clear();
    }
    if task.needs_image() && images.is_empty() && extend.is_none() {
        return Err(AppError::invalid(match task {
            Task::I2v => "Add a start frame to animate.",
            _ => "Add at least one reference image to edit.",
        }));
    }
    let max_refs = model.features.max_ref_images as usize;
    if images.len() > max_refs {
        if max_refs == 0 {
            images.clear();
            warnings.push(format!("{} ignores reference images.", model.name));
        } else {
            images.truncate(max_refs);
            warnings.push(format!("{} uses up to {max_refs} reference image(s); extras were dropped.", model.name));
        }
    }
    if task == Task::T2i || task == Task::T2v {
        if !images.is_empty() {
            warnings.push("Reference images are ignored for pure text-to-media tasks.".into());
        }
        images.clear();
    }

    // Resolution.
    let c = &model.constraints;
    let tier_id = req.tier.clone().unwrap_or_else(|| model.defaults.tier.clone());
    let tier = model.tier(&tier_id).or_else(|| model.tier(&model.defaults.tier)).ok_or_else(|| AppError::invalid("unknown quality tier"))?;
    let mut aspect = req.aspect.clone().unwrap_or_else(|| model.defaults.aspect.clone());
    let (width, height) = match (req.width, req.height) {
        (Some(w), Some(h)) if w > 0 && h > 0 => {
            let (aw, ah) = align_dims(w, h, c);
            if (aw, ah) != (w, h) {
                warnings.push(format!("Resolution aligned to {aw}×{ah} (multiples of {}).", c.multiple));
            }
            aspect = "custom".into();
            (aw, ah)
        }
        _ => {
            let source_dims = if aspect == "auto" {
                images.first().map(String::as_str).or(extend.as_ref().map(|e| e.path.as_str())).and_then(|p| {
                    if extend.is_some() && images.is_empty() {
                        None // Extended clips keep the requested aspect; the worker resizes the frame.
                    } else {
                        image_dims(p)
                    }
                })
            } else {
                None
            };
            match source_dims {
                Some((iw, ih)) => resolution_for(iw, ih, tier.pixels, c),
                None => {
                    let a = catalog.aspect(&aspect).or_else(|| catalog.aspect(&model.defaults.aspect)).ok_or_else(|| AppError::invalid("unknown aspect ratio"))?;
                    if aspect == "auto" {
                        aspect = a.id.clone();
                    }
                    resolution_for(a.w, a.h, tier.pixels, c)
                }
            }
        }
    };

    // Duration.
    let frames = match (model.kind, &model.video) {
        (MediaKind::Video, Some(v)) => {
            let seconds = req.seconds.or(model.defaults.seconds).unwrap_or(5.0);
            let plan = plan_frames(seconds, v, true);
            if plan.clamped {
                warnings.push(format!("{} is limited to {:.1} s per clip; the duration was clamped.", model.name, plan.seconds));
            }
            if plan.segments > 1 {
                warnings.push(format!(
                    "{:.1} s will render as {} chained segments of {} frames.",
                    plan.seconds, plan.segments, plan.frames_per_segment
                ));
            }
            Some(plan)
        }
        _ => None,
    };

    let steps = req.steps.unwrap_or(model.defaults.steps).clamp(c.min_steps, c.max_steps);
    let guidance = req.guidance.unwrap_or(model.defaults.guidance).clamp(c.min_guidance, c.max_guidance);
    let guidance2 = if model.features.guidance2 {
        Some(req.guidance2.or(model.defaults.guidance2).unwrap_or(guidance).clamp(c.min_guidance, c.max_guidance))
    } else {
        None
    };
    let negative_prompt = if model.features.negative_prompt {
        req.negative_prompt.clone().or_else(|| model.defaults.negative_prompt.clone()).filter(|s| !s.trim().is_empty())
    } else {
        None
    };
    let max_count = if model.kind == MediaKind::Image { 8 } else { 4 };
    let count = req.count.or(model.defaults.count).unwrap_or(1).clamp(1, max_count);
    let seed = req.seed.unwrap_or_else(|| rand::random::<u32>() as u64);

    Ok(Normalized {
        request: NormalizedRequest {
            model_id: model.id.clone(),
            task,
            prompt,
            negative_prompt,
            aspect: Some(aspect),
            tier: Some(tier.id.clone()),
            width,
            height,
            frames,
            steps,
            guidance,
            guidance2,
            seed,
            count,
            images,
            extend_from: extend,
            color_match: req.color_match.unwrap_or(default_color_match),
            audio: model.features.audio && req.audio.unwrap_or(true),
            priority: req.priority.unwrap_or(0).clamp(-100, 100),
            strategy: req.strategy,
            audio_seconds: None,
            music: None,
            voice: None,
        },
        warnings,
    })
}

pub const MAX_LYRICS_CHARS: usize = 6000;
const AUDIO_EXTS: [&str; 7] = ["wav", "mp3", "flac", "ogg", "m4a", "aac", "opus"];
const TIME_SIGNATURES: [u32; 4] = [2, 3, 4, 6];

/// Normalize a key such as `f# minor` / `Bb Major` to `F# minor` / `Bb major`.
pub fn normalize_key(raw: &str) -> Option<String> {
    let mut parts = raw.split_whitespace();
    let tonic = parts.next()?;
    let mode = parts.next().unwrap_or("major").to_ascii_lowercase();
    if parts.next().is_some() || !matches!(mode.as_str(), "major" | "minor") {
        return None;
    }
    let mut chars = tonic.chars();
    let letter = chars.next()?.to_ascii_uppercase();
    if !('A'..='G').contains(&letter) {
        return None;
    }
    let accidental: String = chars.collect();
    if !matches!(accidental.as_str(), "" | "#" | "b") {
        return None;
    }
    Some(format!("{letter}{accidental} {mode}"))
}

fn audio_format(req: &GenerationRequest) -> String {
    req.music.as_ref().and_then(|m| m.output_format.as_deref())
        .map(|f| f.trim().to_ascii_lowercase())
        .filter(|f| matches!(f.as_str(), "wav" | "flac" | "mp3"))
        .unwrap_or_else(|| "wav".into())
}

fn voice_choice(model: &ModelSpec, options: &str, value: Option<&str>) -> AppResult<String> {
    let mut choices = model.options.get(options)
        .and_then(serde_json::Value::as_array)
        .into_iter().flatten()
        .filter_map(serde_json::Value::as_str)
        .filter(|s| !s.is_empty());
    let selected = match value.map(str::trim).filter(|s| !s.is_empty()) {
        Some(v) => choices.find(|s| s.eq_ignore_ascii_case(v)),
        None => choices.next(),
    };
    selected.map(str::to_owned).ok_or_else(|| {
        AppError::invalid(format!("Choose one of the {options} supported by {}.", model.name))
    })
}

/// Speech and effects share the audio writer and its format selection. Keep
/// lyrics, song structures, source paths and style tags out of these requests.
fn normalize_clip(model: &ModelSpec, req: &GenerationRequest, task: Task, prompt: String) -> AppResult<Normalized> {
    let a = model.audio.as_ref().ok_or_else(|| AppError::msg("audio model without an audio profile"))?;
    let mut warnings = vec![];
    let mut voice = None;
    if prompt.is_empty() {
        return Err(AppError::invalid(match task {
            Task::Tts => "Write the script to speak.",
            _ => "Describe the sound effect.",
        }));
    }
    let seconds = if task == Task::Tts {
        let limit = model.options.get("maxTextChars").and_then(serde_json::Value::as_u64).unwrap_or(2000);
        let length = prompt.chars().count();
        if length as u64 > limit {
            return Err(AppError::invalid(format!("{} supports up to {limit} characters per script.", model.name)));
        }
        let v = req.voice.as_ref();
        let requested = v.and_then(|v| v.speed).unwrap_or(1.0);
        let speed = requested.clamp(0.5, 2.0);
        if requested != speed {
            warnings.push(format!("Speech speed was clamped to {speed}×."));
        }
        voice = Some(VoiceParams {
            speaker: voice_choice(model, "speakers", v.and_then(|v| v.speaker.as_deref()))?,
            language: voice_choice(model, "languages", v.and_then(|v| v.language.as_deref()))?,
            speed,
        });
        // The worker synthesizes the entire script. Estimate for the planner
        // and simulation only, with slower character rates for CJK text.
        let estimated = prompt.chars().map(|ch| match ch {
            '\u{3040}'..='\u{30ff}' | '\u{3400}'..='\u{9fff}' | '\u{ac00}'..='\u{d7a3}' => 0.22,
            _ => 1.0 / 14.0,
        }).sum::<f32>() / speed;
        estimated.clamp(a.min_seconds, a.max_seconds)
    } else {
        let requested = req.seconds.unwrap_or(a.default_seconds);
        let seconds = requested.clamp(a.min_seconds, a.max_seconds);
        if requested != seconds {
            warnings.push(format!("{} renders {}–{} s. Duration was clamped to {seconds} s.", model.name, a.min_seconds, a.max_seconds));
        }
        seconds
    };
    let music = MusicParams {
        output_format: audio_format(req),
        caption: prompt.clone(),
        instrumental: task == Task::Sfx,
        vocal_language: voice.as_ref().map(|v| v.language.clone()).unwrap_or_default(),
        ..Default::default()
    };
    let mut request = NormalizedRequest::audio_request(model, req, task, prompt, seconds, music);
    request.voice = voice;
    Ok(Normalized { request, warnings })
}

fn normalize_music(model: &ModelSpec, req: &GenerationRequest, prompt: String, mut warnings: Vec<String>) -> AppResult<Normalized> {
    let a = model.audio.as_ref().ok_or_else(|| AppError::msg("audio model without an audio profile"))?;
    let m = req.music.clone().unwrap_or_default();
    if let Some(song) = m.song.clone().filter(|s| !s.structure.trim().is_empty()) {
        return normalize_song(model, req, &m, song, prompt, warnings);
    }
    let MusicCommon { vocal_language, shift, cfg_interval, output_format } = music_common(model, req, &m);

    let source = m.source_audio.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
    let task = req.task.unwrap_or(Task::T2m);
    if !model.supports(task) {
        return Err(AppError::invalid(format!("{} does not support {}.", model.name, task_label(task))));
    }
    let source = if task.needs_audio() {
        let path = source.ok_or_else(|| AppError::invalid("Choose a source track to cover or repaint."))?;
        let ext_ok = Path::new(&path)
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| AUDIO_EXTS.contains(&e.to_ascii_lowercase().as_str()));
        if !Path::new(&path).is_file() || !ext_ok {
            return Err(AppError::invalid(format!("Source track not found or not audio: {path}")));
        }
        Some(path)
    } else {
        if source.is_some() {
            warnings.push("The source track is only used for cover and repaint.".into());
        }
        None
    };

    let requested = req.seconds.unwrap_or(a.default_seconds);
    let seconds = requested.clamp(a.min_seconds, a.max_seconds);
    if (seconds - requested).abs() > 0.01 {
        warnings.push(format!("{} renders {:.0}–{:.0} s; the length was clamped to {:.0} s.", model.name, a.min_seconds, a.max_seconds, seconds));
    }

    let lyrics = m.lyrics.unwrap_or_default().trim().to_string();
    if lyrics.chars().count() > MAX_LYRICS_CHARS {
        return Err(AppError::invalid(format!("Lyrics are limited to {MAX_LYRICS_CHARS} characters.")));
    }
    let instrumental = !model.features.lyrics || m.instrumental || lyrics.is_empty();
    if !model.features.lyrics && !lyrics.is_empty() {
        warnings.push(format!("{} doesn't sing lyrics; they were ignored.", model.name));
    }
    let style = m.style.map(|s| s.normalized(instrumental, &mut warnings)).filter(|s| !s.is_empty());
    if prompt.is_empty() && style.is_none() {
        return Err(AppError::invalid("Describe the track or pick a genre first."));
    }
    let caption = style::caption(&prompt, style.as_ref(), instrumental);
    if caption.chars().count() > MAX_PROMPT_CHARS {
        return Err(AppError::invalid(format!("The style and description are limited to {MAX_PROMPT_CHARS} characters together.")));
    }

    let keyscale = match m.keyscale.as_deref().map(str::trim).filter(|k| !k.is_empty() && !k.eq_ignore_ascii_case("auto")) {
        Some(k) => Some(normalize_key(k).ok_or_else(|| AppError::invalid(format!("Unrecognized key `{k}` (use e.g. `F# minor`).")))?),
        None => None,
    };
    let time_signature = match m.time_signature {
        Some(t) if TIME_SIGNATURES.contains(&t) => Some(t),
        Some(t) => return Err(AppError::invalid(format!("Unsupported time signature {t}/4."))),
        None => None,
    };
    let (repaint_start, repaint_end) = if task == Task::Repaint {
        let s = m.repaint_start.unwrap_or(0.0).max(0.0);
        let e = m.repaint_end.unwrap_or(s + 10.0);
        if e <= s {
            return Err(AppError::invalid("The repaint range must end after it starts."));
        }
        (Some(s), Some(e))
    } else {
        (None, None)
    };
    let cover_strength = (task == Task::Cover).then(|| m.cover_strength.unwrap_or(1.0).clamp(0.0, 1.0));
    let music = MusicParams {
        lyrics: if instrumental { String::new() } else { lyrics },
        instrumental,
        bpm: m.bpm.map(|b| b.clamp(30, 300)),
        keyscale,
        time_signature,
        vocal_language,
        shift,
        cfg_interval,
        source_audio: source,
        repaint_start,
        repaint_end,
        cover_strength,
        output_format,
        style,
        caption,
        song: None,
    };
    let request = NormalizedRequest::audio_request(model, req, task, prompt, (seconds * 10.0).round() / 10.0, music);
    Ok(Normalized { request, warnings })
}

struct MusicCommon {
    vocal_language: String,
    shift: Option<f32>,
    cfg_interval: Option<(f32, f32)>,
    output_format: String,
}

/// Settings shared by simple and song (advanced) music requests.
fn music_common(model: &ModelSpec, req: &GenerationRequest, m: &MusicRequest) -> MusicCommon {
    let default_shift = model.options.get("shift").and_then(|v| v.as_f64()).unwrap_or(3.0) as f32;
    MusicCommon {
        vocal_language: m
            .vocal_language
            .as_deref()
            .map(|l| l.trim().to_ascii_lowercase())
            .filter(|l| !l.is_empty() && l.len() <= 8 && l.chars().all(|c| c.is_ascii_alphabetic() || c == '-'))
            .unwrap_or_else(|| "en".into()),
        shift: model.features.shift.then(|| m.shift.unwrap_or(default_shift).clamp(1.0, 6.0)),
        cfg_interval: model.features.cfg_interval.then(|| {
            let s = m.cfg_interval_start.unwrap_or(0.0).clamp(0.0, 1.0);
            let e = m.cfg_interval_end.unwrap_or(1.0).clamp(0.0, 1.0);
            (s.min(e), s.max(e))
        }),
        output_format: audio_format(req),
    }
}

const MAX_STRUCTURE_CHARS: usize = 20_000;
const MAX_SONG_LYRICS_CHARS: usize = 8_000;

fn clean_list(xs: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for x in xs.iter().map(|x| x.split_whitespace().collect::<Vec<_>>().join(" ")).filter(|x| !x.is_empty()) {
        if !out.iter().any(|o| o.eq_ignore_ascii_case(&x)) && out.len() < 24 {
            out.push(x.chars().take(60).collect());
        }
    }
    out
}

/// Advanced music: plan SIGNATURE's scaffolding into sections and passes.
fn normalize_song(model: &ModelSpec, req: &GenerationRequest, m: &MusicRequest, mut song: SongRequest, prompt: String, mut warnings: Vec<String>) -> AppResult<Normalized> {
    let a = model.audio.as_ref().ok_or_else(|| AppError::msg("audio model without an audio profile"))?;
    if song.structure.chars().count() > MAX_STRUCTURE_CHARS {
        return Err(AppError::invalid(format!("Structure is limited to {MAX_STRUCTURE_CHARS} characters.")));
    }
    song.title = song.title.trim().chars().take(120).collect();
    song.include = clean_list(&song.include);
    song.exclude = clean_list(&song.exclude);
    if !prompt.is_empty() && !song.style.contains(prompt.as_str()) {
        song.style = format!("{} {}", song.style.trim(), prompt).trim().to_string();
    }
    let caps = songplan::ModelCaps { repaint: model.supports(Task::Repaint), lyrics: model.features.lyrics };
    let mut plan = songplan::plan(&song, caps);
    if let Some(e) = plan.errors().next() {
        return Err(AppError::invalid(match e.line {
            Some(l) => format!("Structure line {l}: {}", e.message),
            None => e.message.clone(),
        }));
    }
    for d in plan.diagnostics.iter().filter(|d| d.level == "warning").take(4) {
        warnings.push(match d.line {
            Some(l) => format!("Line {l}: {}", d.message),
            None => d.message.clone(),
        });
    }
    let secs = plan.total_seconds;
    if secs < f64::from(a.min_seconds) - 0.01 || secs > f64::from(a.max_seconds) + 0.01 {
        return Err(AppError::invalid(format!(
            "This structure runs {:.1} s; {} renders {:.0}–{:.0} s. Change the bars or tempo.",
            secs, model.name, a.min_seconds, a.max_seconds
        )));
    }
    if plan.lyrics.chars().count() > MAX_SONG_LYRICS_CHARS {
        return Err(AppError::invalid(format!("Song lyrics are limited to {MAX_SONG_LYRICS_CHARS} characters in total.")));
    }
    let MusicCommon { vocal_language, shift, cfg_interval, output_format } = music_common(model, req, m);
    let time_signature = match &plan.meter {
        Some(mt) => songplan::simple_signature(mt),
        None => plan.sections.first().and_then(|s| s.meters.first()).and_then(songplan::simple_signature),
    };
    // Regenerate one section of an existing render: a single repaint pass.
    let (task, source) = match m.song_section {
        Some(i) => {
            if !caps.repaint {
                return Err(AppError::invalid(format!("{} can't regenerate sections; use ACE-Step.", model.name)));
            }
            let path = m.source_audio.as_deref().map(str::trim).filter(|p| Path::new(p).is_file()).ok_or_else(|| AppError::invalid("The song file to regenerate was not found."))?;
            let pass = songplan::section_pass(&song, &plan, i).ok_or_else(|| AppError::invalid("That section isn't in this song."))?;
            let name = plan.sections[i].name.clone();
            plan.title = format!("{} · {name} (new take)", if plan.title.is_empty() { "Untitled song" } else { plan.title.as_str() });
            plan.passes = vec![pass];
            (Task::Repaint, Some(path.to_string()))
        }
        None => (Task::T2m, None),
    };
    let caption = plan.caption.clone();
    let music = MusicParams {
        lyrics: plan.lyrics.clone(),
        instrumental: plan.instrumental,
        bpm: Some((plan.bpm.round() as u32).clamp(30, 300)),
        keyscale: plan.key.as_ref().map(songplan::keyscale),
        time_signature,
        vocal_language,
        shift,
        cfg_interval,
        source_audio: source,
        repaint_start: None,
        repaint_end: None,
        cover_strength: None,
        output_format,
        style: None,
        caption,
        song: Some(plan),
    };
    let request = NormalizedRequest::audio_request(model, req, task, prompt, ((secs * 100.0).round() / 100.0) as f32, music);
    Ok(Normalized { request, warnings })
}

pub fn task_label(task: Task) -> &'static str {
    match task {
        Task::T2i => "text-to-image",
        Task::Edit => "image editing",
        Task::T2v => "text-to-video",
        Task::I2v => "image-to-video",
        Task::T2m => "text-to-music",
        Task::Tts => "text-to-speech",
        Task::Sfx => "sound effects",
        Task::Cover => "cover",
        Task::Repaint => "repaint",
    }
}

/// Split a multi-take video request into one job per take so each can be
/// queued, cancelled and retried independently.
pub fn split_takes(req: NormalizedRequest) -> Vec<NormalizedRequest> {
    if req.kind() != MediaKind::Video || req.count <= 1 {
        return vec![req];
    }
    (0..req.count)
        .map(|i| NormalizedRequest { seed: req.seed.wrapping_add(i as u64), count: 1, ..req.clone() })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::songplan::SongRequest;

    fn catalog() -> Catalog {
        Catalog::load(Path::new("x")).unwrap()
    }

    #[test]
    fn video_defaults_fill_in() {
        let c = catalog();
        let n = normalize(
            &c,
            &GenerationRequest { model_id: "wan22-ti2v-5b".into(), prompt: "waves".into(), ..Default::default() },
            None,
            true,
        )
        .unwrap();
        let r = n.request;
        assert_eq!(r.task, Task::T2v);
        assert_eq!((r.width, r.height), (1280, 704));
        assert_eq!(r.frames.unwrap().frames_per_segment, 121);
        assert!(r.negative_prompt.is_some());
    }

    #[test]
    fn empty_prompt_is_rejected() {
        let c = catalog();
        let e = normalize(&c, &GenerationRequest { model_id: "flux2-klein-4b".into(), prompt: "  ".into(), ..Default::default() }, None, true);
        assert!(matches!(e, Err(AppError::Invalid(_))));
    }

    #[test]
    fn unsupported_task_is_rejected() {
        let c = catalog();
        let e = normalize(
            &c,
            &GenerationRequest { model_id: "wan22-t2v-a14b-q4".into(), prompt: "x".into(), task: Some(Task::I2v), ..Default::default() },
            None,
            true,
        );
        assert!(e.is_err());
    }

    #[test]
    fn flux_has_no_negative_prompt_and_clamps_steps() {
        let c = catalog();
        let n = normalize(
            &c,
            &GenerationRequest {
                model_id: "flux2-klein-4b".into(),
                prompt: "x".into(),
                negative_prompt: Some("blurry".into()),
                steps: Some(500),
                ..Default::default()
            },
            None,
            true,
        )
        .unwrap();
        assert!(n.request.negative_prompt.is_none());
        assert_eq!(n.request.steps, 50);
    }

    #[test]
    fn video_takes_split_with_sequential_seeds() {
        let c = catalog();
        let n = normalize(
            &c,
            &GenerationRequest { model_id: "wan22-ti2v-5b".into(), prompt: "x".into(), count: Some(3), seed: Some(10), ..Default::default() },
            None,
            true,
        )
        .unwrap();
        let takes = split_takes(n.request);
        assert_eq!(takes.len(), 3);
        assert_eq!(takes.iter().map(|t| t.seed).collect::<Vec<_>>(), vec![10, 11, 12]);
        assert!(takes.iter().all(|t| t.count == 1));
    }

    fn song(model: &str) -> GenerationRequest {
        GenerationRequest { model_id: model.into(), prompt: "synthwave, driving drums".into(), ..Default::default() }
    }

    fn clip_catalog(task: Task) -> Catalog {
        let mut c = catalog();
        let mut m = c.get("acestep15-xl-sft").unwrap().clone();
        m.id = "test-clip".into();
        m.tasks = vec![task];
        m.features.lyrics = false;
        m.features.negative_prompt = task == Task::Sfx;
        m.options.insert("speakers".into(), serde_json::json!(["Speaker A", "Speaker B"]));
        m.options.insert("languages".into(), serde_json::json!(["en", "es"]));
        m.options.insert("maxTextChars".into(), serde_json::json!(120));
        let a = m.audio.as_mut().unwrap();
        a.min_seconds = 0.5;
        a.max_seconds = 15.0;
        a.default_seconds = 3.0;
        c.models.push(m);
        c
    }

    #[test]
    fn speech_controls_roundtrip_and_drive_estimated_time() {
        let c = clip_catalog(Task::Tts);
        let mut req: GenerationRequest = serde_json::from_value(serde_json::json!({
            "modelId": "test-clip", "prompt": "The bridge opens at midnight.",
            "voice": { "speaker": "speaker b", "language": "ES", "speed": 1.0 },
            "music": { "outputFormat": "FLAC", "lyrics": "stale", "bpm": 220 },
            "seconds": 600
        })).unwrap();
        let n = normalize(&c, &req, None, true).unwrap().request;
        assert_eq!(n.task, Task::Tts);
        assert_eq!(n.kind(), MediaKind::Audio);
        assert_eq!(n.task.as_str(), "tts");
        let json = serde_json::to_value(&n).unwrap();
        assert_eq!(json["voice"]["speaker"], "Speaker B");
        assert_eq!(json["voice"]["language"], "es");
        assert_eq!(json["music"]["outputFormat"], "flac");
        assert_eq!(json["music"]["lyrics"], "");
        assert!(json["music"]["bpm"].is_null());
        assert_eq!(serde_json::from_value::<NormalizedRequest>(json).unwrap().voice, n.voice);
        req.voice.as_mut().unwrap().speed = Some(10.0);
        let faster = normalize(&c, &req, None, true).unwrap();
        assert_eq!(faster.request.voice.unwrap().speed, 2.0);
        assert!(faster.request.audio_seconds.unwrap() < n.audio_seconds.unwrap());
        assert!(!faster.warnings.is_empty());
    }

    #[test]
    fn speech_defaults_and_bounds_follow_model() {
        let c = clip_catalog(Task::Tts);
        let mut req = song("test-clip");
        let voice = normalize(&c, &req, None, true).unwrap().request.voice.unwrap();
        assert_eq!((voice.speaker.as_str(), voice.language.as_str(), voice.speed), ("Speaker A", "en", 1.0));
        req.voice = Some(VoiceRequest { speaker: Some("unknown".into()), ..Default::default() });
        assert!(normalize(&c, &req, None, true).is_err());
        req.voice = Some(VoiceRequest { language: Some("xx".into()), ..Default::default() });
        assert!(normalize(&c, &req, None, true).is_err());
        req.voice = None;
        req.prompt = "é".repeat(120);
        assert!(normalize(&c, &req, None, true).is_ok());
        req.prompt.push('!');
        assert!(normalize(&c, &req, None, true).is_err());
        req.prompt.clear();
        assert!(normalize(&c, &req, None, true).is_err());
    }

    #[test]
    fn effects_preserve_duration_prompt_and_diffusion_controls() {
        let c = clip_catalog(Task::Sfx);
        let mut req = GenerationRequest {
            task: Some(Task::Sfx),
            prompt: "Waves against rocks".into(),
            negative_prompt: Some("music".into()),
            seconds: Some(1.75),
            guidance: Some(4.0),
            steps: Some(32),
            seed: Some(3),
            voice: Some(VoiceRequest::default()),
            ..song("test-clip")
        };
        let n = normalize(&c, &req, None, true).unwrap().request;
        assert_eq!(n.kind(), MediaKind::Audio);
        assert_eq!(n.task.as_str(), "sfx");
        assert_eq!((n.steps, n.guidance, n.seed), (32, 4.0, 3));
        assert_eq!(n.audio_seconds, Some(1.75));
        assert_eq!(n.negative_prompt.as_deref(), Some("music"));
        assert_eq!(n.music.unwrap().caption, req.prompt);
        assert!(n.voice.is_none());
        req.seconds = Some(90.0);
        let n = normalize(&c, &req, None, true).unwrap();
        assert_eq!(n.request.audio_seconds, Some(15.0));
        assert!(!n.warnings.is_empty());
        req.task = Some(Task::Tts);
        assert!(normalize(&c, &req, None, true).is_err());
        req.task = None;
        req.prompt.clear();
        assert!(normalize(&c, &req, None, true).is_err());
    }

    #[test]
    fn instrumental_only_models_strip_unsupported_lyrics() {
        let c = clip_catalog(Task::T2m);
        let mut req = song("test-clip");
        req.music = Some(MusicRequest { lyrics: Some("words".into()), ..Default::default() });
        let n = normalize(&c, &req, None, true).unwrap();
        let m = n.request.music.unwrap();
        assert!(m.instrumental && m.lyrics.is_empty());
        assert!(n.warnings.iter().any(|s| s.contains("lyrics")));
    }

    #[test]
    fn existing_jobs_deserialize_without_voice() {
        let mut raw = serde_json::to_value(NormalizedRequest::test_default()).unwrap();
        raw.as_object_mut().unwrap().remove("voice");
        let job: NormalizedRequest = serde_json::from_value(raw).unwrap();
        assert!(job.voice.is_none());
    }

    #[test]
    fn keys_normalize_and_reject_garbage() {
        assert_eq!(normalize_key("f# minor").as_deref(), Some("F# minor"));
        assert_eq!(normalize_key("Bb Major").as_deref(), Some("Bb major"));
        assert_eq!(normalize_key("C").as_deref(), Some("C major"));
        assert!(normalize_key("H minor").is_none());
        assert!(normalize_key("C dorian").is_none());
    }

    #[test]
    fn music_defaults_and_clamping() {
        let c = catalog();
        let mut r = song("acestep15-xl-turbo");
        r.seconds = Some(5000.0);
        r.music = Some(MusicRequest { bpm: Some(999), keyscale: Some("a minor".into()), time_signature: Some(3), lyrics: Some("[Verse]\nhello".into()), ..Default::default() });
        let n = normalize(&c, &r, None, true).unwrap();
        let req = n.request;
        assert_eq!(req.task, Task::T2m);
        assert_eq!(req.audio_seconds, Some(600.0));
        assert!(n.warnings.iter().any(|w| w.contains("clamped")));
        let m = req.music.unwrap();
        assert_eq!(m.bpm, Some(300));
        assert_eq!(m.keyscale.as_deref(), Some("A minor"));
        assert_eq!(m.time_signature, Some(3));
        assert_eq!(m.shift, Some(3.0));
        assert!(m.cfg_interval.is_none(), "turbo has no CFG interval");
        assert!(!m.instrumental);
        assert_eq!(m.output_format, "wav");
        assert_eq!((req.steps, req.guidance), (8, 1.0));
    }

    #[test]
    fn empty_lyrics_mean_instrumental() {
        let c = catalog();
        let n = normalize(&c, &song("acestep15-xl-turbo"), None, true).unwrap();
        assert!(n.request.music.unwrap().instrumental);
    }

    #[test]
    fn cover_needs_a_supported_model_and_a_source() {
        let c = catalog();
        let mut r = song("acestep15-xl-turbo");
        r.task = Some(Task::Cover);
        assert!(normalize(&c, &r, None, true).is_err(), "turbo can't cover");
        let mut r = song("acestep15-xl-sft");
        r.task = Some(Task::Cover);
        assert!(normalize(&c, &r, None, true).is_err(), "cover without a source");
    }

    #[test]
    fn bad_time_signature_is_rejected() {
        let c = catalog();
        let mut r = song("acestep15-xl-sft");
        r.music = Some(MusicRequest { time_signature: Some(7), ..Default::default() });
        assert!(normalize(&c, &r, None, true).is_err());
    }

    #[test]
    fn style_only_songs_get_a_caption_and_title() {
        use crate::style::GenreWeight;
        let c = catalog();
        let mut r = song("acestep15-xl-turbo");
        r.prompt = "  ".into();
        assert!(normalize(&c, &r, None, true).is_err(), "no prompt and no style");
        r.music = Some(MusicRequest {
            instrumental: true,
            style: Some(MusicStyle {
                genres: vec![GenreWeight { name: "synthwave".into(), weight: 2 }, GenreWeight { name: "jazz fusion".into(), weight: 1 }],
                instruments: vec!["saxophone".into()],
                vocals: vec!["breathy".into()],
                ..Default::default()
            }),
            ..Default::default()
        });
        let req = normalize(&c, &r, None, true).unwrap().request;
        assert_eq!(req.prompt, "");
        assert_eq!(req.title(), "Synthwave × jazz fusion · instrumental");
        let m = req.music.unwrap();
        assert_eq!(m.style.as_ref().unwrap().genres.iter().map(|g| g.weight).collect::<Vec<_>>(), vec![67, 33]);
        assert!(m.style.unwrap().vocals.is_empty());
        assert_eq!(m.caption, "Genre: primarily synthwave with jazz fusion influences. Instruments: saxophone. Instrumental, no vocals.");

        let img = GenerationRequest { model_id: "flux2-klein-4b".into(), prompt: " ".into(), ..Default::default() };
        assert!(normalize(&c, &img, None, true).is_err(), "images still need a prompt");
    }

    #[test]
    fn songs_plan_duration_metadata_and_passes() {
        let c = catalog();
        let structure = "[Global]
[Tempo: 112 BPM; beat=quarter]
[Tonal center: D Dorian]
[Intro — 4 bars — 7/8 grouped 2+2+3]
[Pad only]
[Verse — 8 bars — 4/4]
[Chorus — 8 bars — 4/4]
[Bridge — 4 bars — 5/4]
[Tempo: 96 BPM; beat=quarter]";
        let song = SongRequest { title: "Glass Harbor".into(), structure: structure.into(), style: "Dark electronic pop".into(), section_passes: true, ..Default::default() };
        let mut r = GenerationRequest { model_id: "acestep15-xl-turbo".into(), prompt: "".into(), ..Default::default() };
        r.music = Some(MusicRequest { song: Some(song.clone()), ..Default::default() });
        let req = normalize(&c, &r, None, true).unwrap().request;
        let m = req.music.as_ref().unwrap();
        let plan = m.song.as_ref().unwrap();
        assert_eq!(req.title(), "Glass Harbor");
        assert_eq!(req.task, Task::T2m);
        assert_eq!((m.bpm, m.keyscale.as_deref(), m.time_signature), (Some(112), Some("D minor"), None));
        assert!((f64::from(req.audio_seconds.unwrap()) - (20.0 + 240.0 / 7.0)).abs() < 0.01, "{:?}", req.audio_seconds);
        assert_eq!(plan.passes.len(), 2, "intro (directed) and bridge (tempo change)");
        assert_eq!(req.song_passes(), 3);
        assert!(m.instrumental && m.lyrics.starts_with("[Intro]"));

        r.model_id = "minimax-music3".into();
        let req = normalize(&c, &r, None, true).unwrap().request;
        assert_eq!(req.song_passes(), 1, "no repaint: single pass");

        let src = std::env::temp_dir().join(format!("ae-song-{}.wav", uuid::Uuid::new_v4()));
        std::fs::write(&src, b"RIFF").unwrap();
        r.model_id = "acestep15-xl-turbo".into();
        r.music = Some(MusicRequest { song: Some(song.clone()), song_section: Some(1), source_audio: Some(src.display().to_string()), ..Default::default() });
        let req = normalize(&c, &r, None, true).unwrap().request;
        let m = req.music.as_ref().unwrap();
        assert_eq!(req.task, Task::Repaint);
        assert_eq!(req.title(), "Glass Harbor · Verse (new take)");
        let p = &m.song.as_ref().unwrap().passes;
        assert_eq!((p.len(), p[0].section), (1, 1), "undirected Verse still gets its own pass");
        assert_eq!(req.song_passes(), 1);
        assert!(m.song.as_ref().unwrap().request.is_some(), "scaffolding travels with the result");
        let _ = std::fs::remove_file(&src);

        r.music = Some(MusicRequest { song: Some(SongRequest { structure: "[Verse — 400 bars]".into(), ..song }), ..Default::default() });
        let err = normalize(&c, &r, None, true).unwrap_err().to_string();
        assert!(err.contains("line 1") || err.contains("Structure line 1"), "{err}");
    }

    #[test]
    fn custom_dims_are_aligned() {
        let c = catalog();
        let n = normalize(
            &c,
            &GenerationRequest { model_id: "flux2-klein-4b".into(), prompt: "x".into(), width: Some(1000), height: Some(750), ..Default::default() },
            None,
            true,
        )
        .unwrap();
        assert_eq!((n.request.width, n.request.height), (1008, 752));
        assert!(!n.warnings.is_empty());
    }
}

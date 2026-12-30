//! Advanced music: SIGNATURE's song scaffolding planned for audio models.
//!
//! The scaffolding is SIGNATURE's three-field prompt model (Structure, Style,
//! Exclude) plus its Include roster, Key/mode and Creative Studio controls.
//! Structure accepts SIGNATURE's canonical directives (`[Section: Verse;
//! bars=8]`, `[Tempo: 112 BPM; beat=quarter]`, `[Meter: 7/8; groups=2+2+3]`,
//! `[Meter sequence: 7/8, 11/16; repeat=4]`) and its friendly headers
//! (`[Verse 1 — 8 bars — 7/8 grouped 2+2+3]`). Timing is exact rational
//! arithmetic. Audio models can't take notes or a tempo map, so the plan
//! becomes: one full-song pass (caption + section-tagged lyrics + duration),
//! then one repaint pass per section that carries its own directions, tempo
//! or meter, over that section's exact time window.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::style::{GenreWeight, MusicStyle};

/// The model's prompt encoder reads 256 tokens; keep headroom for metadata.
pub const CAPTION_TOKENS: usize = 230;
const MAX_SECTIONS: usize = 40;
const MAX_PASSES: usize = 12;

// ── Request ─────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct SongRequest {
    pub title: String,
    pub structure: String,
    pub style: String,
    pub include: Vec<String>,
    pub exclude: Vec<String>,
    pub key: Option<KeySpec>,
    /// Lyrics per section name (as written in Structure). Empty = instrumental.
    pub lyrics: BTreeMap<String, String>,
    pub studio: Studio,
    /// Refine directed sections with repaint passes (models that can repaint).
    pub section_passes: bool,
    /// Weighted genre blend for the whole song (as in Simple mode).
    pub genres: Vec<GenreWeight>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct KeySpec {
    pub tonic: String,
    pub mode: String,
}

/// SIGNATURE's Creative Studio areas, as descriptive conditioning.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Studio {
    /// Roman-numeral cycle, e.g. "i VI III VII" (1–16 chords).
    pub progression: Option<String>,
    /// triads | sevenths | ninths | evolving
    pub chords: Option<String>,
    /// spacious | balanced | fast
    pub melody_density: Option<String>,
    /// motif | rising | falling | arch
    pub melody_contour: Option<String>,
    /// sustained | pulsed | syncopated | meter-group | 808
    pub bass: Option<String>,
    /// low | normal | high
    pub bass_register: Option<String>,
    /// four-on-the-floor | broken-beat | half-time | meter-group
    pub drums: Option<String>,
    /// none | subtle | busy
    pub fills: Option<String>,
    /// warm | bright | soft | varied
    pub synth: Option<String>,
    /// dry | stereo-echo | saturation | lo-fi
    pub effects: Option<String>,
    /// 0..1
    pub effect_amount: Option<f32>,
}

// ── Plan ────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Meter {
    pub num: u32,
    pub den: u32,
    pub groups: Vec<u32>,
}

impl Meter {
    fn common() -> Self {
        Self { num: 4, den: 4, groups: vec![] }
    }
    fn quarters(&self) -> R {
        R::new(self.num as i128 * 4, self.den as i128)
    }
    fn label(&self) -> String {
        if self.groups.len() > 1 {
            format!("{}/{} ({})", self.num, self.den, self.groups.iter().map(u32::to_string).collect::<Vec<_>>().join("+"))
        } else {
            format!("{}/{}", self.num, self.den)
        }
    }
    fn same_signature(&self, o: &Meter) -> bool {
        self.num == o.num && self.den == o.den
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlanSection {
    pub name: String,
    pub kind: String,
    pub line: usize,
    pub bars: u32,
    pub meters: Vec<Meter>,
    pub bpm: f64,
    pub start: f64,
    pub end: f64,
    /// Exact length in quarter notes, as "n" or "n/d".
    pub quarters: String,
    pub directions: Vec<String>,
    pub lyrics: String,
    /// This section's own genre blend (a `[Blend: …]` shift); empty = the song's.
    #[serde(default)]
    pub blend: Vec<GenreWeight>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SectionPass {
    pub section: usize,
    pub start: f64,
    pub end: f64,
    pub caption: String,
    pub bpm: Option<u32>,
    pub time_signature: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Diagnostic {
    pub line: Option<usize>,
    pub level: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct SongPlan {
    pub title: String,
    pub sections: Vec<PlanSection>,
    pub total_bars: u32,
    pub total_quarters: String,
    pub total_seconds: f64,
    pub bpm: f64,
    pub meter: Option<Meter>,
    pub key: Option<KeySpec>,
    pub caption: String,
    pub caption_tokens: usize,
    pub lyrics: String,
    pub instrumental: bool,
    pub passes: Vec<SectionPass>,
    pub diagnostics: Vec<Diagnostic>,
    /// The scaffolding this plan came from, so a result can be remixed or a
    /// single section regenerated later.
    #[serde(default)]
    pub request: Option<SongRequest>,
    /// The song's genre blend, rebalanced to 100%.
    #[serde(default)]
    pub genres: Vec<GenreWeight>,
}

impl SongPlan {
    pub fn errors(&self) -> impl Iterator<Item = &Diagnostic> {
        self.diagnostics.iter().filter(|d| d.level == "error")
    }
}

/// What the target model can do.
#[derive(Debug, Clone, Copy)]
pub struct ModelCaps {
    pub repaint: bool,
    pub lyrics: bool,
}

// ── Exact arithmetic ────────────────────────────────────────────────────

#[derive(Debug, Clone, Copy, PartialEq)]
struct R {
    n: i128,
    d: i128,
}

fn gcd(a: i128, b: i128) -> i128 {
    if b == 0 {
        a.abs().max(1)
    } else {
        gcd(b, a % b)
    }
}

impl R {
    fn new(n: i128, d: i128) -> Self {
        let g = gcd(n, d);
        let s = if d < 0 { -1 } else { 1 };
        Self { n: s * n / g, d: s * d / g }
    }
    fn zero() -> Self {
        Self { n: 0, d: 1 }
    }
    fn add(self, o: R) -> R {
        R::new(self.n * o.d + o.n * self.d, self.d * o.d)
    }
    fn mul(self, o: R) -> R {
        R::new(self.n * o.n, self.d * o.d)
    }
    fn div(self, o: R) -> R {
        R::new(self.n * o.d, self.d * o.n)
    }
    fn f(self) -> f64 {
        self.n as f64 / self.d as f64
    }
    fn text(self) -> String {
        if self.d == 1 {
            self.n.to_string()
        } else {
            format!("{}/{}", self.n, self.d)
        }
    }
    /// "112", "96.5" → exact rational.
    fn decimal(s: &str) -> Option<R> {
        let s = s.trim();
        let (int, frac) = s.split_once('.').unwrap_or((s, ""));
        if int.is_empty() && frac.is_empty() || !int.chars().all(|c| c.is_ascii_digit()) || !frac.chars().all(|c| c.is_ascii_digit()) || frac.len() > 6 {
            return None;
        }
        let digits: i128 = format!("{int}{frac}").parse().ok()?;
        Some(R::new(digits, 10i128.pow(frac.len() as u32)))
    }
}

// ── Parsing ─────────────────────────────────────────────────────────────

const SECTION_WORDS: [(&str, &str); 24] = [
    ("pre-chorus", "pre-chorus"),
    ("prechorus", "pre-chorus"),
    ("post-chorus", "post-chorus"),
    ("chorus", "chorus"),
    ("refrain", "chorus"),
    ("hook", "hook"),
    ("verse", "verse"),
    ("intro", "intro"),
    ("outro", "outro"),
    ("coda", "outro"),
    ("bridge", "bridge"),
    ("middle 8", "bridge"),
    ("breakdown", "breakdown"),
    ("build-up", "build"),
    ("buildup", "build"),
    ("build", "build"),
    ("drop", "drop"),
    ("interlude", "interlude"),
    ("instrumental", "interlude"),
    ("solo", "solo"),
    ("rap", "verse"),
    ("ending", "outro"),
    ("vamp", "interlude"),
    ("tag", "outro"),
];
const SECTION_PREFIXES: [&str; 8] = ["final", "last", "first", "second", "third", "big", "half", "double"];

fn section_kind(name: &str) -> Option<&'static str> {
    let l = name.to_lowercase();
    SECTION_WORDS.iter().find(|(w, _)| l.split(|c: char| !c.is_alphanumeric() && c != '-').any(|t| t == *w) || l.contains(*w) && w.contains(' ')).map(|(_, k)| *k)
}

/// "Verse 2", "Final Chorus", "Hook A", "Chorus" — a bare section name.
fn is_bare_section(text: &str) -> bool {
    let words: Vec<&str> = text.split_whitespace().collect();
    if words.is_empty() || words.len() > 4 {
        return false;
    }
    let mut i = 0;
    if SECTION_PREFIXES.contains(&words[0].to_lowercase().as_str()) {
        i = 1;
    }
    let rest = words[i..].join(" ").to_lowercase();
    SECTION_WORDS.iter().any(|(w, _)| {
        rest == *w || rest.strip_prefix(w).is_some_and(|tail| {
            let t = tail.trim();
            t.chars().all(|c| c.is_ascii_digit()) || (t.len() == 1 && t.chars().all(|c| c.is_ascii_alphabetic()))
        })
    })
}

fn parse_meter(text: &str) -> Option<Meter> {
    // "7/8", "7/8 grouped 2+2+3", "7/8; groups=2+2+3", "7/8 (2+2+3)"
    let t = text.trim().to_lowercase();
    let (sig, rest) = match t.find(|c: char| !c.is_ascii_digit() && c != '/') {
        Some(i) => (&t[..i], &t[i..]),
        None => (t.as_str(), ""),
    };
    let (n, d) = sig.split_once('/')?;
    let num: u32 = n.parse().ok()?;
    let den: u32 = d.parse().ok()?;
    let groups: Vec<u32> = rest
        .split(|c: char| !c.is_ascii_digit() && c != '+')
        .find(|s| s.contains('+'))
        .map(|g| g.split('+').filter_map(|x| x.parse().ok()).collect())
        .unwrap_or_default();
    let rest_ok = rest.trim().is_empty() || rest.contains("group") || rest.trim_start().starts_with('(') || rest.trim_start().starts_with(';');
    rest_ok.then_some(Meter { num, den, groups })
}

fn check_meter(m: &Meter) -> Result<(), String> {
    if !(1..=32).contains(&m.num) || ![1, 2, 4, 8, 16, 32].contains(&m.den) {
        return Err(format!("{}/{} isn't a supported meter (numerator 1–32; denominator 1, 2, 4, 8, 16 or 32).", m.num, m.den));
    }
    if !m.groups.is_empty() && m.groups.iter().sum::<u32>() != m.num {
        return Err(format!("Groups {} don't add up to {}.", m.groups.iter().map(u32::to_string).collect::<Vec<_>>().join("+"), m.num));
    }
    Ok(())
}

/// "112 BPM; beat=quarter" / "96" → quarter-note BPM.
fn parse_tempo(text: &str) -> Result<R, String> {
    let l = text.to_lowercase();
    let number: String = l.trim_start().chars().take_while(|c| c.is_ascii_digit() || *c == '.').collect();
    let bpm = R::decimal(&number).ok_or_else(|| format!("Can't read a tempo from “{}”.", text.trim()))?;
    let beat = l.split("beat=").nth(1).map(|b| b.trim().trim_end_matches(']').trim().to_string());
    let factor = match beat.as_deref() {
        None | Some("quarter") => R::new(1, 1),
        Some("eighth") => R::new(1, 2),
        Some("half") => R::new(2, 1),
        Some("dotted-quarter") => R::new(3, 2),
        Some(other) => return Err(format!("Unknown beat unit “{other}” (use quarter, eighth, half or dotted-quarter).")),
    };
    let q = bpm.mul(factor);
    if q.f() < 20.0 || q.f() > 400.0 {
        return Err(format!("{} BPM is outside 20–400.", number));
    }
    Ok(q)
}

fn parse_key(text: &str) -> Option<KeySpec> {
    let mut parts = text.split_whitespace();
    let tonic_raw = parts.next()?;
    let mut chars = tonic_raw.chars();
    let letter = chars.next()?.to_ascii_uppercase();
    if !('A'..='G').contains(&letter) {
        return None;
    }
    let acc: String = chars.collect::<String>().replace('♯', "#").replace('♭', "b");
    if !matches!(acc.as_str(), "" | "#" | "b") {
        return None;
    }
    let mode = parts.next().unwrap_or("major").to_lowercase();
    let mode = match mode.as_str() {
        "maj" | "major" | "ionian" => "major",
        "min" | "minor" | "aeolian" => "minor",
        "dorian" | "mixolydian" | "phrygian" | "lydian" | "locrian" => return Some(KeySpec { tonic: format!("{letter}{acc}"), mode }),
        _ => return None,
    };
    Some(KeySpec { tonic: format!("{letter}{acc}"), mode: mode.into() })
}

struct Draft {
    name: String,
    kind: String,
    line: usize,
    bars: Option<u32>,
    meters: Vec<Meter>,
    tempo: Option<R>,
    directions: Vec<String>,
    blend: Vec<GenreWeight>,
}

/// "synthwave 60, jazz fusion 30%, ambient" → weighted genres. Items without
/// a weight share whatever the others leave of 100.
fn parse_blend(text: &str) -> Result<Vec<GenreWeight>, String> {
    let mut out: Vec<GenreWeight> = Vec::new();
    let mut missing = 0;
    for item in text.split([',', ';']).map(str::trim).filter(|x| !x.is_empty()) {
        let t = item.trim_end_matches('%').trim();
        let parsed = t
            .rsplit_once(|c: char| c.is_whitespace() || c == ':' || c == '=')
            .filter(|(n, w)| !w.is_empty() && w.chars().all(|c| c.is_ascii_digit()) && !n.trim().is_empty());
        match parsed {
            Some((name, w)) => {
                let weight: u32 = w.parse().map_err(|_| format!("Can't read the weight in “{item}”."))?;
                out.push(GenreWeight { name: name.trim().trim_end_matches(':').trim().to_string(), weight });
            }
            None => {
                missing += 1;
                out.push(GenreWeight { name: item.to_string(), weight: 0 });
            }
        }
    }
    if out.is_empty() {
        return Err("Write a blend like [Blend: synthwave 60, jazz fusion 40].".into());
    }
    let given: u32 = out.iter().map(|g| g.weight).sum();
    if let Some(share) = 100u32.saturating_sub(given).checked_div(missing) {
        for g in out.iter_mut().filter(|g| g.weight == 0) {
            g.weight = share.max(5);
        }
    }
    Ok(out)
}

/// Rebalance a blend to whole percentages (strongest first), reporting caps.
fn normalize_blend(genres: Vec<GenreWeight>, line: Option<usize>, d: &mut Vec<Diagnostic>) -> Vec<GenreWeight> {
    if genres.is_empty() {
        return genres;
    }
    let mut notes = Vec::new();
    let out = MusicStyle { genres, ..Default::default() }.normalized(false, &mut notes).genres;
    for message in notes {
        d.push(Diagnostic { line, level: "warning".into(), message });
    }
    out
}

fn blend_words(genres: &[GenreWeight]) -> Option<String> {
    MusicStyle { genres: genres.to_vec(), ..Default::default() }.blend_phrase()
}

fn diag(out: &mut Vec<Diagnostic>, line: usize, level: &str, message: impl Into<String>) {
    out.push(Diagnostic { line: Some(line), level: level.into(), message: message.into() });
}

/// Split a friendly header on its separators: em/en dashes, " - ", "|", ";".
fn header_parts(inner: &str) -> Vec<String> {
    inner
        .replace(['—', '–', '|'], ";")
        .replace(" - ", ";")
        .split(';')
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect()
}

fn bars_of(part: &str) -> Option<u32> {
    let l = part.trim().to_lowercase();
    let n = l.strip_suffix("bars").or_else(|| l.strip_suffix("bar")).map(str::trim).or_else(|| l.strip_prefix("bars=").map(str::trim))?;
    n.parse().ok()
}

pub fn plan(song: &SongRequest, caps: ModelCaps) -> SongPlan {
    let mut d: Vec<Diagnostic> = Vec::new();
    let mut global_tempo: Option<R> = None;
    let mut global_meter: Option<Meter> = None;
    let mut structure_key: Option<(KeySpec, usize)> = None;
    let mut structure_blend: Option<(Vec<GenreWeight>, usize)> = None;
    let mut global_notes: Vec<String> = Vec::new();
    let mut sections: Vec<Draft> = Vec::new();

    for (i, raw) in song.structure.lines().enumerate() {
        let line = i + 1;
        let text = raw.trim();
        if text.is_empty() {
            continue;
        }
        let bracketed = text.starts_with('[') && text.ends_with(']');
        let inner = if bracketed { text[1..text.len() - 1].trim() } else { text };
        let lower = inner.to_lowercase();
        let current = sections.last_mut();

        if !bracketed {
            match current {
                Some(s) => s.directions.push(inner.to_string()),
                None => global_notes.push(inner.to_string()),
            }
            continue;
        }
        if lower == "global" {
            if !sections.is_empty() {
                diag(&mut d, line, "warning", "[Global] belongs before the first section; ignored here.");
            }
            continue;
        }
        if let Some(rest) = lower.strip_prefix("tempo:") {
            match parse_tempo(rest) {
                Ok(q) => match sections.last_mut() {
                    Some(s) => s.tempo = Some(q),
                    None => global_tempo = Some(q),
                },
                Err(e) => diag(&mut d, line, "error", e),
            }
            continue;
        }
        if let Some(rest) = lower.strip_prefix("meter sequence:") {
            let (sigs, repeat) = rest.split_once(';').unwrap_or((rest, ""));
            let meters: Vec<Meter> = sigs.split(',').filter_map(parse_meter).collect();
            if meters.is_empty() || meters.iter().any(|m| check_meter(m).is_err()) {
                diag(&mut d, line, "error", "Write a meter sequence like [Meter sequence: 7/8, 11/16; repeat=4].");
                continue;
            }
            let repeat: Option<u32> = repeat.trim().strip_prefix("repeat=").and_then(|r| r.trim().parse().ok());
            match sections.last_mut() {
                Some(s) => {
                    if s.bars.is_none() {
                        s.bars = repeat.map(|r| r * meters.len() as u32);
                    }
                    s.meters = meters;
                }
                None => diag(&mut d, line, "warning", "A meter sequence applies to a section; put it after a section header."),
            }
            continue;
        }
        if let Some(rest) = lower.strip_prefix("meter:") {
            match parse_meter(&rest.replace("groups=", "grouped ")) {
                Some(m) => match check_meter(&m) {
                    Ok(()) => match sections.last_mut() {
                        Some(s) => s.meters = vec![m],
                        None => global_meter = Some(m),
                    },
                    Err(e) => diag(&mut d, line, "error", e),
                },
                None => diag(&mut d, line, "error", "Write a meter like [Meter: 7/8; groups=2+2+3]."),
            }
            continue;
        }
        if let Some(rest) = lower.strip_prefix("tonal center:").or_else(|| lower.strip_prefix("key:")).or_else(|| lower.strip_prefix("tonal centre:")) {
            match parse_key(rest.trim()) {
                Some(k) => structure_key = Some((k, line)),
                None => diag(&mut d, line, "error", format!("Can't read a key from “{}” (e.g. D dorian, F# minor).", rest.trim())),
            }
            continue;
        }
        if let Some(rest) = lower.strip_prefix("blend:").or_else(|| lower.strip_prefix("genres:")).or_else(|| lower.strip_prefix("genre:")) {
            // Keep the original casing of genre names (e.g. "K-pop", "R&B").
            let original = inner[inner.len() - rest.len()..].trim();
            match parse_blend(original) {
                Ok(b) => {
                    let b = normalize_blend(b, Some(line), &mut d);
                    match sections.last_mut() {
                        Some(s) => s.blend = b,
                        None => structure_blend = Some((b, line)),
                    }
                }
                Err(e) => diag(&mut d, line, "error", e),
            }
            continue;
        }
        if lower.starts_with("lock:") {
            diag(&mut d, line, "info", "Locks protect MIDI parts in SIGNATURE; audio generation doesn't use them.");
            continue;
        }
        if let Some(rest) = inner.strip_prefix("Section:").or_else(|| inner.strip_prefix("section:")) {
            let (name, args) = rest.split_once(';').unwrap_or((rest, ""));
            let name = name.trim().to_string();
            if name.is_empty() {
                diag(&mut d, line, "error", "A section needs a name, e.g. [Section: Verse; bars=8].");
                continue;
            }
            let bars = args.split(';').find_map(bars_of);
            if !args.trim().is_empty() && bars.is_none() {
                diag(&mut d, line, "error", format!("Can't read bars from “{}” (use bars=8).", args.trim()));
            }
            sections.push(Draft { kind: section_kind(&name).unwrap_or("section").into(), name, line, bars, meters: vec![], tempo: None, directions: vec![], blend: vec![] });
            continue;
        }
        // Friendly section header: [Verse 1 — 8 bars — 7/8 grouped 2+2+3]
        let parts = header_parts(inner);
        let has_bars = parts.iter().skip(1).any(|p| bars_of(p).is_some());
        if !parts.is_empty() && (has_bars || (parts.len() == 1 && is_bare_section(&parts[0])) || (is_bare_section(&parts[0]) && parts.len() > 1)) {
            let name = parts[0].clone();
            let mut draft = Draft { kind: section_kind(&name).unwrap_or("section").into(), name, line, bars: None, meters: vec![], tempo: None, directions: vec![], blend: vec![] };
            for p in &parts[1..] {
                if let Some(b) = bars_of(p) {
                    draft.bars = Some(b);
                } else if let Some(m) = parse_meter(p) {
                    match check_meter(&m) {
                        Ok(()) => draft.meters = vec![m],
                        Err(e) => diag(&mut d, line, "error", e),
                    }
                } else if p.to_lowercase().contains("bpm") {
                    match parse_tempo(p) {
                        Ok(q) => draft.tempo = Some(q),
                        Err(e) => diag(&mut d, line, "error", e),
                    }
                } else {
                    draft.directions.push(p.clone());
                }
            }
            sections.push(draft);
            continue;
        }
        // Friendly meter directions inside a section.
        if let Some(rest) = lower.strip_prefix("alternate ") {
            let meters: Vec<Meter> = rest.split(" and ").filter_map(|p| parse_meter(p.trim())).collect();
            if meters.len() >= 2 && meters.iter().all(|m| check_meter(m).is_ok()) {
                if let Some(s) = sections.last_mut() {
                    s.meters = meters;
                    continue;
                }
            }
        }
        if let Some(rest) = lower.strip_prefix("use the same meter sequence as ") {
            let target = rest.trim().trim_end_matches('.');
            let found = sections.iter().find(|s| s.name.to_lowercase() == target).map(|s| s.meters.clone());
            match (found, sections.last_mut()) {
                (Some(m), Some(s)) if !m.is_empty() => {
                    s.meters = m;
                    continue;
                }
                _ => diag(&mut d, line, "warning", format!("No earlier section named “{}” with a meter sequence.", rest.trim())),
            }
        }
        if lower.starts_with("repeat that") && lower.contains("sequence") {
            continue; // Restates the bar count already given by the header.
        }
        match sections.last_mut() {
            Some(s) => s.directions.push(inner.to_string()),
            None => global_notes.push(inner.to_string()),
        }
    }

    if sections.is_empty() {
        d.push(Diagnostic { line: None, level: "error".into(), message: "Add at least one section, e.g. [Verse 1 — 8 bars].".into() });
    }
    if sections.len() > MAX_SECTIONS {
        d.push(Diagnostic { line: None, level: "error".into(), message: format!("Keep it to {MAX_SECTIONS} sections or fewer.") });
    }

    // Key: the Key control wins; the Structure's tonal center fills in.
    let key = match (&song.key, structure_key) {
        (Some(k), Some((sk, line))) if k != &sk => {
            diag(&mut d, line, "warning", format!("Key control ({} {}) overrides the tonal center here.", k.tonic, k.mode));
            Some(k.clone())
        }
        (Some(k), _) => Some(k.clone()),
        (None, Some((sk, _))) => Some(sk),
        (None, None) => None,
    };

    // Blend: the Genre blend control wins; a song-level [Blend: …] fills in.
    let genres = match (song.genres.is_empty(), structure_blend) {
        (false, Some((_, line))) => {
            diag(&mut d, line, "info", "The Genre blend control overrides this song-level [Blend]; use [Blend] under a section to shift just that section.");
            normalize_blend(song.genres.clone(), None, &mut d)
        }
        (false, None) => normalize_blend(song.genres.clone(), None, &mut d),
        (true, Some((b, _))) => b,
        (true, None) => Vec::new(),
    };

    let tempo = global_tempo.unwrap_or_else(|| {
        if !sections.is_empty() {
            d.push(Diagnostic { line: None, level: "info".into(), message: "No [Tempo: …] given; planning at 120 BPM.".into() });
        }
        R::new(120, 1)
    });
    let base_meter = global_meter.clone().unwrap_or_else(Meter::common);

    // Lyrics per section, matched by name (case-insensitive).
    let lyrics_for = |name: &str| -> String {
        song.lyrics.iter().find(|(k, _)| k.trim().eq_ignore_ascii_case(name.trim())).map(|(_, v)| v.trim().to_string()).unwrap_or_default()
    };
    let known: Vec<String> = sections.iter().map(|s| s.name.to_lowercase()).collect();
    for (name, text) in &song.lyrics {
        if !text.trim().is_empty() && !known.contains(&name.trim().to_lowercase()) {
            d.push(Diagnostic { line: None, level: "warning".into(), message: format!("Lyrics for “{name}” don't match any section; they're not used.") });
        }
    }

    let mut out_sections = Vec::new();
    let mut clock = R::zero();
    let mut total_q = R::zero();
    let mut total_bars = 0;
    for s in &sections {
        let bars = match s.bars {
            Some(b) if (1..=256).contains(&b) => b,
            Some(b) => {
                diag(&mut d, s.line, "error", format!("{} has {b} bars; use 1–256.", s.name));
                continue;
            }
            None => {
                let b = if matches!(s.kind.as_str(), "intro" | "outro") { 4 } else { 8 };
                diag(&mut d, s.line, "warning", format!("{} has no bar count; planned as {b} bars.", s.name));
                b
            }
        };
        let meters = if s.meters.is_empty() { vec![base_meter.clone()] } else { s.meters.clone() };
        let q = (0..bars as usize).fold(R::zero(), |acc, i| acc.add(meters[i % meters.len()].quarters()));
        let bpm = s.tempo.unwrap_or(tempo);
        let secs = q.mul(R::new(60, 1)).div(bpm);
        let start = clock;
        clock = clock.add(secs);
        total_q = total_q.add(q);
        total_bars += bars;
        out_sections.push(PlanSection {
            name: s.name.clone(),
            kind: s.kind.clone(),
            line: s.line,
            bars,
            meters,
            bpm: bpm.f(),
            start: start.f(),
            end: clock.f(),
            quarters: q.text(),
            directions: s.directions.clone(),
            lyrics: lyrics_for(&s.name),
            blend: s.blend.clone(),
        });
    }

    let instrumental = !caps.lyrics || out_sections.iter().all(|s| s.lyrics.is_empty());
    let mut plan = SongPlan {
        title: song.title.trim().to_string(),
        total_bars,
        total_quarters: total_q.text(),
        total_seconds: clock.f(),
        bpm: tempo.f(),
        meter: global_meter.clone(),
        key,
        instrumental,
        genres,
        ..Default::default()
    };
    plan.lyrics = assemble_lyrics(&out_sections, instrumental);
    let (caption, trimmed) = global_caption(song, &plan, &out_sections, &global_notes);
    if trimmed {
        d.push(Diagnostic { line: None, level: "warning".into(), message: format!("The caption was shortened to fit the model's ~{CAPTION_TOKENS}-token prompt; lower-priority details were dropped.") });
    }
    plan.caption_tokens = tokens(&caption);
    plan.caption = caption;

    if song.section_passes {
        if !caps.repaint {
            d.push(Diagnostic { line: None, level: "info".into(), message: "This model can't repaint, so the song renders in a single pass.".into() });
        } else {
            let base = &base_meter;
            for (i, s) in out_sections.iter().enumerate() {
                let tempo_change = (s.bpm - tempo.f()).abs() > 0.01;
                let meter_change = s.meters.len() > 1 || !s.meters[0].same_signature(base);
                if s.directions.is_empty() && !tempo_change && !meter_change && s.blend.is_empty() {
                    continue;
                }
                if plan.passes.len() == MAX_PASSES {
                    d.push(Diagnostic { line: Some(s.line), level: "warning".into(), message: format!("Only the first {MAX_PASSES} directed sections get their own pass.") });
                    break;
                }
                let first = &s.meters[0];
                plan.passes.push(SectionPass {
                    section: i,
                    start: s.start,
                    end: s.end,
                    caption: section_caption(song, &plan, s),
                    bpm: Some(s.bpm.round() as u32),
                    time_signature: simple_signature(first),
                });
            }
        }
    }
    plan.sections = out_sections;
    plan.diagnostics = d;
    plan.request = Some(song.clone());
    plan
}

/// The repaint pass for one section (for "Regenerate section"): its own pass
/// if it has one, otherwise a pass built from the section's caption.
pub fn section_pass(song: &SongRequest, plan: &SongPlan, index: usize) -> Option<SectionPass> {
    let s = plan.sections.get(index)?;
    if let Some(p) = plan.passes.iter().find(|p| p.section == index) {
        return Some(p.clone());
    }
    Some(SectionPass {
        section: index,
        start: s.start,
        end: s.end,
        caption: section_caption(song, plan, s),
        bpm: Some(s.bpm.round() as u32),
        time_signature: s.meters.first().and_then(simple_signature),
    })
}

/// Time signatures the model's metadata understands (2, 3, 4, 6 beats).
pub fn simple_signature(m: &Meter) -> Option<u32> {
    match (m.num, m.den) {
        (2, 4) => Some(2),
        (3, 4) => Some(3),
        (4, 4) => Some(4),
        (6, 8) => Some(6),
        _ => None,
    }
}

/// Model keyscales are major/minor: modes map to their quality.
pub fn keyscale(k: &KeySpec) -> String {
    let quality = match k.mode.as_str() {
        "minor" | "dorian" | "phrygian" | "locrian" => "minor",
        _ => "major",
    };
    format!("{} {quality}", k.tonic)
}

/// Rough token count for the prompt encoder (~4 characters per token).
pub fn tokens(s: &str) -> usize {
    s.chars().count().div_ceil(4)
}

fn tag_name(s: &PlanSection) -> String {
    s.name.trim().to_string()
}

fn assemble_lyrics(sections: &[PlanSection], instrumental: bool) -> String {
    let mut out = String::new();
    for s in sections {
        if !out.is_empty() {
            out.push('\n');
        }
        out.push_str(&format!("[{}]\n", tag_name(s)));
        if !instrumental && !s.lyrics.is_empty() {
            out.push_str(&s.lyrics);
            out.push('\n');
        }
    }
    if instrumental && sections.is_empty() {
        out.push_str("[Instrumental]\n");
    }
    out.trim_end().to_string()
}

fn sentence(s: &str) -> String {
    let t = s.trim().trim_end_matches(['.', ',', ';']);
    if t.is_empty() {
        String::new()
    } else {
        format!("{t}.")
    }
}

fn list(xs: &[String]) -> String {
    let xs: Vec<&str> = xs.iter().map(|s| s.trim()).filter(|s| !s.is_empty()).collect();
    match xs.as_slice() {
        [] => String::new(),
        [a] => a.to_string(),
        [init @ .., last] => format!("{} and {last}", init.join(", ")),
    }
}

fn capitalize(s: &str) -> String {
    let mut c = s.chars();
    c.next().map(|f| f.to_uppercase().chain(c).collect()).unwrap_or_default()
}

/// "No guitar, no vocals." — one explicit "no" per item reads unambiguously.
fn exclude_phrase(xs: &[String]) -> String {
    let items: Vec<String> = xs.iter().map(|x| x.trim()).filter(|x| !x.is_empty()).map(|x| format!("no {x}")).collect();
    if items.is_empty() {
        String::new()
    } else {
        sentence(&capitalize(&items.join(", ")))
    }
}

/// The song's meter for the full-pass caption: the global meter, the one
/// meter every section shares, or "mixed meters: 7/8, 11/16 and 4/4".
fn song_meter_phrase(global: Option<&Meter>, sections: &[PlanSection]) -> String {
    if let Some(m) = global {
        if sections.iter().all(|s| s.meters.iter().all(|x| x.same_signature(m))) {
            return meter_phrase(m);
        }
    }
    let mut seen: Vec<String> = Vec::new();
    for m in sections.iter().flat_map(|s| s.meters.iter()) {
        let sig = format!("{}/{}", m.num, m.den);
        if !seen.contains(&sig) {
            seen.push(sig);
        }
    }
    match seen.len() {
        0 => meter_phrase(global.unwrap_or(&Meter::common())),
        1 => sections.iter().flat_map(|s| s.meters.first()).next().map(meter_phrase).unwrap_or_default(),
        _ => format!("mixed meters: {}", list(&seen)),
    }
}

fn key_phrase(k: &KeySpec) -> String {
    format!("In {} {}", k.tonic, k.mode)
}

fn meter_phrase(m: &Meter) -> String {
    if m.groups.len() > 1 {
        format!("{}/{} time grouped {}", m.num, m.den, m.groups.iter().map(u32::to_string).collect::<Vec<_>>().join("+"))
    } else {
        format!("{}/{} time", m.num, m.den)
    }
}

/// Validate a Roman-numeral cycle ("i VI III VII", "I–V–vi–IV").
pub fn roman_cycle(raw: &str) -> Option<Vec<String>> {
    let chords: Vec<String> = raw
        .split(|c: char| c.is_whitespace() || matches!(c, ',' | '-' | '–' | '—' | '|'))
        .filter(|t| !t.is_empty())
        .map(str::to_string)
        .collect();
    let ok = (1..=16).contains(&chords.len())
        && chords.iter().all(|c| {
            let core = c.trim_start_matches(['b', '#', '♭']).trim_end_matches(['7', '9', '°', 'o', '+']).trim_end_matches("maj").trim_end_matches("sus4").trim_end_matches("sus2");
            matches!(core.to_ascii_uppercase().as_str(), "I" | "II" | "III" | "IV" | "V" | "VI" | "VII")
        });
    ok.then_some(chords)
}

fn studio_phrases(st: &Studio, for_kind: Option<&str>) -> Vec<String> {
    let mut v = Vec::new();
    if let Some(cycle) = st.progression.as_deref().and_then(roman_cycle) {
        v.push(format!("chord progression {}", cycle.join("–")));
    }
    let chords = match (st.chords.as_deref(), for_kind) {
        (Some("triads"), _) => Some("simple triad harmony"),
        (Some("sevenths"), _) => Some("rich seventh chords"),
        (Some("ninths"), _) => Some("lush ninth-chord voicings"),
        // SIGNATURE's evolving density: triads at the edges, sevenths in
        // verses and bridges, ninths in choruses.
        (Some("evolving"), Some("intro" | "outro")) => Some("simple triad harmony"),
        (Some("evolving"), Some("chorus" | "post-chorus" | "hook" | "drop")) => Some("lush ninth-chord voicings"),
        (Some("evolving"), Some(_)) => Some("seventh-chord harmony"),
        (Some("evolving"), None) => Some("harmony that grows from triads to lush ninth chords in the choruses"),
        _ => None,
    };
    v.extend(chords.map(str::to_string));
    let density = match st.melody_density.as_deref() {
        Some("spacious") => Some("spacious, sparse melodic phrases"),
        Some("balanced") => Some("balanced melodic phrasing"),
        Some("fast") => Some("fast, busy melodic runs and arpeggios"),
        _ => None,
    };
    let contour = match st.melody_contour.as_deref() {
        Some("motif") => Some("a recurring melodic motif"),
        Some("rising") => Some("rising melodic lines"),
        Some("falling") => Some("falling melodic lines"),
        Some("arch") => Some("arching melodies"),
        _ => None,
    };
    v.extend(density.into_iter().chain(contour).map(str::to_string));
    let register = match st.bass_register.as_deref() {
        Some("low") => "sub-heavy ",
        Some("high") => "high-register melodic ",
        _ => "",
    };
    let bass = match st.bass.as_deref() {
        Some("sustained") => Some("sustained bass"),
        Some("pulsed") => Some("pulsing eighth-note bass"),
        Some("syncopated") => Some("syncopated bass line"),
        Some("meter-group") => Some("bass accents on the meter groupings"),
        Some("808") => Some("deep 808 bass"),
        _ => None,
    };
    if let Some(b) = bass {
        v.push(format!("{register}{b}"));
    }
    let drums = match st.drums.as_deref() {
        Some("four-on-the-floor") => Some("four-on-the-floor kick"),
        Some("broken-beat") => Some("broken-beat drums"),
        Some("half-time") => Some("half-time drums"),
        Some("meter-group") => Some("drum accents on the meter groupings"),
        _ => None,
    };
    v.extend(drums.map(str::to_string));
    match st.fills.as_deref() {
        Some("subtle") => v.push("subtle drum fills at section ends".into()),
        Some("busy") => v.push("busy drum fills and transitions".into()),
        _ => {}
    }
    let synth = match st.synth.as_deref() {
        Some("warm") => Some("warm analog synths"),
        Some("bright") => Some("bright, crisp synths"),
        Some("soft") => Some("soft, mellow synth tones"),
        Some("varied") => Some("varied synth textures"),
        _ => None,
    };
    v.extend(synth.map(str::to_string));
    let amount = st.effect_amount.unwrap_or(0.5);
    let degree = if amount < 0.34 { "subtle " } else if amount > 0.7 { "heavy " } else { "" };
    let fx = match st.effects.as_deref() {
        Some("dry") => Some("a dry, upfront mix".to_string()),
        Some("stereo-echo") => Some(format!("{degree}wide stereo echo")),
        Some("saturation") => Some(format!("{degree}warm saturation")),
        Some("lo-fi") => Some(format!("{degree}lo-fi filtered texture")),
        _ => None,
    };
    v.extend(fx);
    v
}

/// Assemble prioritized caption pieces, dropping from the end to fit.
fn fit(pieces: Vec<String>) -> (String, bool) {
    let mut kept: Vec<String> = Vec::new();
    let mut trimmed = false;
    for p in pieces.into_iter().filter(|p| !p.trim().is_empty()) {
        let candidate = if kept.is_empty() { p.clone() } else { format!("{} {}", kept.join(" "), p) };
        if tokens(&candidate) <= CAPTION_TOKENS {
            kept.push(p);
        } else if kept.is_empty() {
            // Even the first piece is too long: cut it at a word boundary.
            let mut cut = String::new();
            for w in p.split_whitespace() {
                if tokens(&format!("{cut} {w}")) > CAPTION_TOKENS {
                    break;
                }
                cut = if cut.is_empty() { w.to_string() } else { format!("{cut} {w}") };
            }
            kept.push(sentence(&cut));
            trimmed = true;
        } else {
            trimmed = true;
        }
    }
    (kept.join(" "), trimmed)
}

fn global_caption(song: &SongRequest, plan: &SongPlan, sections: &[PlanSection], notes: &[String]) -> (String, bool) {
    let mut pieces = Vec::new();
    if let Some(b) = blend_words(&plan.genres) {
        pieces.push(sentence(&format!("Genre: {b}")));
    }
    pieces.push(sentence(&song.style));
    if !song.include.is_empty() {
        pieces.push(sentence(&format!("Featuring {}", list(&song.include))));
    }
    if let Some(k) = &plan.key {
        pieces.push(sentence(&key_phrase(k)));
    }
    pieces.push(sentence(&format!("{} BPM, {}", plan.bpm.round(), song_meter_phrase(plan.meter.as_ref(), sections))));
    pieces.push(if plan.instrumental { "Instrumental, no vocals.".to_string() } else { String::new() });
    if !song.exclude.is_empty() {
        pieces.push(exclude_phrase(&song.exclude));
    }
    let studio = studio_phrases(&song.studio, None);
    if !studio.is_empty() {
        pieces.push(sentence(&capitalize(&studio.join(", "))));
    }
    for n in notes {
        pieces.push(sentence(n));
    }
    if !sections.is_empty() {
        let form: Vec<String> = sections.iter().map(|s| s.name.to_lowercase()).collect();
        pieces.push(sentence(&format!("Song form: {}", form.join(", "))));
    }
    fit(pieces)
}

fn section_caption(song: &SongRequest, plan: &SongPlan, s: &PlanSection) -> String {
    let mut head = format!("{} section", s.name);
    if !s.directions.is_empty() {
        head = format!("{head}: {}", s.directions.iter().map(|d| d.trim().trim_end_matches('.')).collect::<Vec<_>>().join("; "));
    }
    let mut pieces = vec![sentence(&head)];
    // A section's own blend shift leads; otherwise it keeps the song's blend.
    let blend = if s.blend.is_empty() { &plan.genres } else { &s.blend };
    if let Some(b) = blend_words(blend) {
        pieces.push(sentence(&format!("Genre: {b}")));
    }
    let meter = if s.meters.len() > 1 {
        format!("alternating {}", s.meters.iter().map(Meter::label).collect::<Vec<_>>().join(" and "))
    } else {
        meter_phrase(&s.meters[0])
    };
    pieces.push(sentence(&format!("{} BPM, {meter}", s.bpm.round())));
    pieces.push(sentence(&song.style));
    if !song.include.is_empty() {
        pieces.push(sentence(&format!("Featuring {}", list(&song.include))));
    }
    if let Some(k) = &plan.key {
        pieces.push(sentence(&key_phrase(k)));
    }
    if plan.instrumental || s.lyrics.is_empty() {
        pieces.push("Instrumental passage.".into());
    }
    if !song.exclude.is_empty() {
        pieces.push(exclude_phrase(&song.exclude));
    }
    let studio = studio_phrases(&song.studio, Some(&s.kind));
    if !studio.is_empty() {
        pieces.push(sentence(&capitalize(&studio.join(", "))));
    }
    fit(pieces).0
}

#[cfg(test)]
mod tests {
    use super::*;

    const CAPS: ModelCaps = ModelCaps { repaint: true, lyrics: true };

    /// SIGNATURE's reference full-song structure (docs/examples/01-FULL-SONG-PROMPTS.md).
    const REFERENCE: &str = "[Global]
[Tempo: 112 BPM; beat=quarter]
[Tonal center: D Dorian]

[Intro — 4 bars — 7/8 grouped 2+2+3]
[Melodic synth bass and pad only]
[Introduce a bass motif that returns throughout the song]

[Verse 1 — 8 bars]
[Alternate 7/8 grouped 2+2+3 and 11/16 grouped 3+3+3+2]
[Repeat that two-bar sequence four times]
[Kick, snare, closed hats, percussion, sub-bass and arpeggiator enter]
[Keep melodic bass active beneath sustained harmony]

[Chorus 1 — 8 bars — 4/4]
[Lead synth introduces Hook A]
[Open voicings; make Hook A the foreground]

[Verse 2 — 8 bars]
[Use the same meter sequence as Verse 1]
[Develop accompaniment without replacing the bass motif]

[Chorus 2 — 8 bars — 4/4]
[Repeat Hook A with identical pitches and local rhythmic placement]
[Vary the percussion around it]

[Bridge — 4 bars — 5/4 grouped 3+2]
[Tempo: 96 BPM; beat=quarter]
[Lead synth rests; bass and arpeggiator move forward]

[Final Chorus — 8 bars — 4/4]
[Tempo: 112 BPM; beat=quarter]
[Preserve Hook A; develop only existing accompaniment]

[Outro — 4 bars — 7/8 grouped 2+2+3]
[Return to melodic synth bass and pad only]
[End all notes at the final bar boundary]";

    fn song(structure: &str) -> SongRequest {
        SongRequest { structure: structure.into(), style: "Dark electronic pop".into(), section_passes: true, ..Default::default() }
    }

    #[test]
    fn reference_song_matches_signature_arithmetic() {
        let p = plan(&song(REFERENCE), CAPS);
        assert!(p.errors().next().is_none(), "{:?}", p.diagnostics);
        assert_eq!(p.sections.len(), 8);
        assert_eq!(p.total_bars, 52);
        assert_eq!(p.total_quarters, "194");
        assert!((p.total_seconds - 740.0 / 7.0).abs() < 1e-9, "{}", p.total_seconds);
        let bridge = &p.sections[5];
        assert_eq!((bridge.name.as_str(), bridge.quarters.as_str(), bridge.bpm), ("Bridge", "20", 96.0));
        assert_eq!(p.sections[1].quarters, "25");
        assert_eq!(p.sections[3].meters.len(), 2, "Verse 2 copies Verse 1's meter sequence");
        assert_eq!(p.key, Some(KeySpec { tonic: "D".into(), mode: "dorian".into() }));
        assert_eq!(p.sections[0].directions.len(), 2);
        assert!(p.sections[1].directions.iter().all(|d| !d.starts_with("Repeat that")));
        assert_eq!(p.passes.len(), 8, "every reference section is directed");
        assert!(p.caption_tokens <= CAPTION_TOKENS);
        assert!(p.caption.contains("112 BPM, mixed meters: 7/8, 11/16, 4/4 and 5/4"), "{}", p.caption);
        assert!(p.passes[5].caption.starts_with("Bridge section: Lead synth rests"), "{}", p.passes[5].caption);
        assert_eq!(p.passes[5].bpm, Some(96));
        assert_eq!(p.passes[5].time_signature, None, "5/4 isn't in the model's metadata");
    }

    #[test]
    fn canonical_directives_and_scoped_overrides() {
        let p = plan(
            &song("[Global]\n[Tempo: 120 BPM; beat=quarter]\n[Meter: 4/4]\n[Section: Intro; bars=4]\n[Section: Verse; bars=8]\n[Meter sequence: 7/8, 11/16; repeat=4]\n[Section: Chorus; bars=8]\n[Tempo: 60 BPM; beat=eighth]"),
            CAPS,
        );
        assert!(p.errors().next().is_none(), "{:?}", p.diagnostics);
        let s = &p.sections;
        assert_eq!((s[0].quarters.as_str(), s[1].quarters.as_str(), s[2].quarters.as_str()), ("16", "25", "32"));
        assert_eq!(s[2].bpm, 30.0, "60 eighth-note BPM = 30 quarter BPM");
        assert!((s[0].end - 8.0).abs() < 1e-9 && (s[1].end - 20.5).abs() < 1e-9 && (s[2].end - 84.5).abs() < 1e-9);
        assert_eq!(p.passes.iter().map(|x| x.section).collect::<Vec<_>>(), vec![1, 2], "only sections that differ get passes");
    }

    #[test]
    fn suno_style_tags_and_lyrics() {
        let mut r = song("[Intro]\n[Verse]\n[Chorus]\n[Outro]");
        r.lyrics.insert("Verse".into(), "Neon rivers in the rain".into());
        r.lyrics.insert("chorus".into(), "We run on light".into());
        r.lyrics.insert("Bridge".into(), "unused".into());
        let p = plan(&r, CAPS);
        assert_eq!(p.sections.iter().map(|s| s.bars).collect::<Vec<_>>(), vec![4, 8, 8, 4]);
        assert!(p.diagnostics.iter().any(|d| d.message.contains("no bar count")));
        assert!(p.diagnostics.iter().any(|d| d.message.contains("“Bridge”")));
        assert!(!p.instrumental);
        assert_eq!(p.lyrics, "[Intro]\n\n[Verse]\nNeon rivers in the rain\n\n[Chorus]\nWe run on light\n\n[Outro]");
        assert!(p.passes.is_empty(), "undirected sections render in the full pass");
        assert!((p.total_seconds - 48.0).abs() < 1e-9);
    }

    #[test]
    fn errors_are_line_numbered() {
        let p = plan(&song("[Tempo: fast]\n[Verse — 8 bars — 7/9]\n[Meter: 7/8; groups=2+2+2]"), CAPS);
        let errs: Vec<_> = p.errors().map(|d| (d.line, d.message.clone())).collect();
        assert_eq!(errs.len(), 3, "{errs:?}");
        assert_eq!(errs[0].0, Some(1));
        assert!(errs[2].1.contains("don't add up"));
        assert!(plan(&song("just prose"), CAPS).errors().any(|d| d.message.contains("at least one section")));
    }

    #[test]
    fn captions_fit_and_studio_reads_as_words() {
        let mut r = song("[Tempo: 124 BPM]\n[Intro — 4 bars]\n[Chorus — 8 bars]\n[Big lift]");
        r.include = vec!["kick".into(), "sub bass".into(), "Rhodes".into()];
        r.exclude = vec!["guitar".into()];
        r.key = Some(KeySpec { tonic: "F#".into(), mode: "minor".into() });
        r.studio = Studio { progression: Some("i VI III VII".into()), chords: Some("evolving".into()), drums: Some("four-on-the-floor".into()), fills: Some("subtle".into()), ..Default::default() };
        r.style = "word ".repeat(400);
        let p = plan(&r, CAPS);
        assert!(p.caption_tokens <= CAPTION_TOKENS);
        assert!(p.diagnostics.iter().any(|d| d.message.contains("shortened")));
        let pass = &p.passes[0];
        assert!(pass.caption.contains("Chorus section: Big lift"));
        let short = plan(&SongRequest { style: "Deep house".into(), ..r.clone() }, CAPS);
        assert!(short.caption.contains("Chord progression i–VI–III–VII"), "{}", short.caption);
        assert!(short.caption.contains("Featuring kick, sub bass and Rhodes"));
        assert!(short.caption.contains("No guitar."), "{}", short.caption);
        assert!(short.passes[0].caption.contains("lush ninth-chord voicings"), "evolving harmony per section kind");
        assert_eq!(keyscale(short.key.as_ref().unwrap()), "F# minor");
        assert!(roman_cycle("I–V–vi–IV").is_some() && roman_cycle("I X").is_none());
    }

    #[test]
    fn genre_blends_lead_captions_and_shift_sections() {
        let mut r = song("[Tempo: 120 BPM]\n[Blend: house]\n[Intro — 4 bars]\n[Verse — 8 bars]\n[Bridge — 8 bars]\n[Blend: jazz fusion 70, house 30]");
        r.genres = vec![GenreWeight { name: "synthwave".into(), weight: 3 }, GenreWeight { name: "jazz fusion".into(), weight: 1 }];
        let p = plan(&r, CAPS);
        assert!(p.errors().next().is_none(), "{:?}", p.diagnostics);
        assert_eq!(p.genres.iter().map(|g| (g.name.as_str(), g.weight)).collect::<Vec<_>>(), vec![("synthwave", 75), ("jazz fusion", 25)]);
        assert!(p.caption.starts_with("Genre: primarily synthwave with jazz fusion influences."), "{}", p.caption);
        assert!(p.diagnostics.iter().any(|d| d.level == "info" && d.message.contains("overrides this song-level")));
        let bridge = &p.sections[2];
        assert_eq!(bridge.blend.iter().map(|g| g.weight).collect::<Vec<_>>(), vec![70, 30]);
        assert_eq!(p.passes.len(), 1, "only the shifted section gets a pass");
        assert!(p.passes[0].caption.starts_with("Bridge section. Genre: primarily jazz fusion with house influences."), "{}", p.passes[0].caption);

        // Without the control, a song-level [Blend] sets the song's blend.
        r.genres.clear();
        let p = plan(&r, CAPS);
        assert_eq!(p.genres.iter().map(|g| g.name.as_str()).collect::<Vec<_>>(), vec!["house"]);
        assert!(p.caption.starts_with("Genre: house."));

        // Weights: missing ones share the rest; bad input is a line-numbered error.
        assert_eq!(parse_blend("trap 50, drill, phonk").unwrap().iter().map(|g| g.weight).collect::<Vec<_>>(), vec![50, 25, 25]);
        assert_eq!(parse_blend("2-step 40, UK garage 60").unwrap()[0].name, "2-step");
        let bad = plan(&song("[Verse — 8 bars]\n[Blend: ,]"), CAPS);
        assert_eq!(bad.errors().next().map(|e| e.line), Some(Some(2)));
    }

    #[test]
    fn no_repaint_means_single_pass() {
        let p = plan(&song(REFERENCE), ModelCaps { repaint: false, lyrics: true });
        assert!(p.passes.is_empty());
        assert!(p.diagnostics.iter().any(|d| d.message.contains("single pass")));
    }
}

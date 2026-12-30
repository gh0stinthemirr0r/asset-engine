//! Music style: a weighted genre blend plus descriptor tags (instruments, mood,
//! production, vocal character), folded into the caption the music models read.
//!
//! The models only take style as text, so blend weights become ordering and
//! emphasis words ("primarily synthwave with strong jazz fusion elements and a
//! touch of ambient") rather than numbers the text encoder would mostly ignore.

use serde::{Deserialize, Serialize};

pub const MAX_GENRES: usize = 5;
pub const MAX_TAGS: usize = 8;
const MAX_TAG_CHARS: usize = 40;
/// Genres within this many points of the leader count as an even fusion.
const EVEN_SPREAD: u32 = 7;

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct MusicStyle {
    pub genres: Vec<GenreWeight>,
    pub instruments: Vec<String>,
    pub moods: Vec<String>,
    pub production: Vec<String>,
    pub vocals: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GenreWeight {
    pub name: String,
    /// Share of the blend in percent. Normalized blends sum to 100.
    pub weight: u32,
}

impl MusicStyle {
    pub fn is_empty(&self) -> bool {
        self.genres.is_empty() && self.instruments.is_empty() && self.moods.is_empty() && self.production.is_empty() && self.vocals.is_empty()
    }

    /// Clean tags, cap counts, drop vocal tags for instrumentals, and rebalance
    /// the blend to whole percentages summing to 100 (strongest first).
    pub fn normalized(self, instrumental: bool, warnings: &mut Vec<String>) -> Self {
        let mut genres: Vec<GenreWeight> = Vec::new();
        for g in self.genres {
            let Some(name) = clean_tag(&g.name) else { continue };
            match genres.iter_mut().find(|x| x.name.eq_ignore_ascii_case(&name)) {
                Some(x) => x.weight += g.weight,
                None => genres.push(GenreWeight { name, weight: g.weight }),
            }
        }
        if genres.len() > MAX_GENRES {
            warnings.push(format!("A blend can mix up to {MAX_GENRES} genres; the extra ones were dropped."));
            genres.sort_by_key(|g| std::cmp::Reverse(g.weight));
            genres.truncate(MAX_GENRES);
        }
        rebalance(&mut genres);

        let mut tags = |list: Vec<String>, what: &str| {
            let out = clean_tags(list);
            if out.len() > MAX_TAGS {
                warnings.push(format!("Only the first {MAX_TAGS} {what} are used."));
            }
            out.into_iter().take(MAX_TAGS).collect::<Vec<_>>()
        };
        let instruments = tags(self.instruments, "instruments");
        let moods = tags(self.moods, "moods");
        let production = tags(self.production, "production tags");
        let vocals = if instrumental { Vec::new() } else { tags(self.vocals, "vocal tags") };
        Self { genres, instruments, moods, production, vocals }
    }

    /// Natural-language reading of the blend, e.g. "primarily synthwave with
    /// strong jazz fusion elements and a touch of ambient".
    pub fn blend_phrase(&self) -> Option<String> {
        let g = &self.genres;
        let top = g.first()?;
        if g.len() == 1 {
            return Some(top.name.clone());
        }
        let lead = g.iter().take_while(|x| top.weight - x.weight <= EVEN_SPREAD && x.weight >= 20).count().max(1);
        let names = |xs: &[GenreWeight]| join_and(&xs.iter().map(|x| x.name.as_str()).collect::<Vec<_>>());
        let head = match lead {
            1 if top.weight >= 60 => format!("primarily {}", top.name),
            1 => top.name.clone(),
            _ => format!("an even fusion of {}", names(&g[..lead])),
        };
        let rest = &g[lead..];
        let tier = |lo: u32, hi: u32| rest.iter().filter(|x| x.weight >= lo && x.weight < hi).cloned().collect::<Vec<_>>();
        let (strong, mid, touch) = (tier(35, 101), tier(15, 35), tier(0, 15));
        let mut tail = Vec::new();
        if !strong.is_empty() {
            tail.push(format!("strong {} elements", names(&strong)));
        }
        if !mid.is_empty() {
            tail.push(format!("{} influences", names(&mid)));
        }
        if !touch.is_empty() {
            tail.push(format!("a touch of {}", names(&touch)));
        }
        Some(if tail.is_empty() { head } else { format!("{head} with {}", join_and(&tail.iter().map(String::as_str).collect::<Vec<_>>())) })
    }

    /// Short human title for jobs and assets that have no free-text prompt.
    pub fn title(&self, instrumental: bool) -> String {
        let body = if self.genres.is_empty() {
            self.moods.iter().chain(&self.instruments).chain(&self.production).take(3).cloned().collect::<Vec<_>>().join(", ")
        } else {
            self.genres.iter().map(|g| g.name.as_str()).collect::<Vec<_>>().join(" × ")
        };
        let body = if instrumental { format!("{body} · instrumental") } else { body };
        capitalize(&body)
    }
}

/// The full caption a music model reads: genre blend, the free-text
/// description, then descriptor tags. `prompt` may be empty when a style is set.
pub fn caption(prompt: &str, style: Option<&MusicStyle>, instrumental: bool) -> String {
    let mut parts: Vec<String> = Vec::new();
    let empty = MusicStyle::default();
    let s = style.unwrap_or(&empty);
    if let Some(blend) = s.blend_phrase() {
        parts.push(format!("Genre: {blend}."));
    }
    let prompt = prompt.trim();
    if !prompt.is_empty() {
        parts.push(sentence(prompt));
    }
    for (label, list) in [("Instruments", &s.instruments), ("Mood", &s.moods), ("Production", &s.production), ("Vocals", &s.vocals)] {
        if !list.is_empty() {
            parts.push(format!("{label}: {}.", list.join(", ")));
        }
    }
    if instrumental {
        parts.push("Instrumental, no vocals.".into());
    }
    parts.join(" ")
}

/// Largest-remainder rounding so whole percentages always sum to exactly 100.
fn rebalance(genres: &mut Vec<GenreWeight>) {
    if genres.is_empty() {
        return;
    }
    let total: u64 = genres.iter().map(|g| g.weight as u64).sum();
    let raw: Vec<f64> = if total == 0 {
        vec![100.0 / genres.len() as f64; genres.len()]
    } else {
        genres.iter().map(|g| g.weight as f64 * 100.0 / total as f64).collect()
    };
    let mut floors: Vec<u32> = raw.iter().map(|r| r.floor() as u32).collect();
    let mut short = 100 - floors.iter().sum::<u32>();
    let mut order: Vec<usize> = (0..raw.len()).collect();
    order.sort_by(|&a, &b| (raw[b] - raw[b].floor()).total_cmp(&(raw[a] - raw[a].floor())).then(a.cmp(&b)));
    for i in order {
        if short == 0 {
            break;
        }
        floors[i] += 1;
        short -= 1;
    }
    for (g, w) in genres.iter_mut().zip(floors) {
        g.weight = w;
    }
    // Stable: ties keep the order the user picked them in.
    genres.sort_by_key(|g| std::cmp::Reverse(g.weight));
    genres.retain(|g| g.weight > 0);
}

fn clean_tag(raw: &str) -> Option<String> {
    // Brackets are lyric structure markers; keep them out of the caption.
    let s: String = raw.chars().map(|c| if matches!(c, '[' | ']' | '\n' | '\r' | '\t') { ' ' } else { c }).collect();
    let s = s.split_whitespace().collect::<Vec<_>>().join(" ");
    let s = s.trim_matches(|c: char| c == ',' || c == '.' || c == ';').trim().to_string();
    if s.is_empty() {
        return None;
    }
    Some(s.chars().take(MAX_TAG_CHARS).collect::<String>().trim_end().to_string())
}

fn clean_tags(list: Vec<String>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for t in list.iter().filter_map(|t| clean_tag(t)) {
        if !out.iter().any(|x| x.eq_ignore_ascii_case(&t)) {
            out.push(t);
        }
    }
    out
}

fn join_and(xs: &[&str]) -> String {
    match xs {
        [] => String::new(),
        [a] => a.to_string(),
        [init @ .., last] => format!("{} and {last}", init.join(", ")),
    }
}

fn sentence(s: &str) -> String {
    if s.ends_with(['.', '!', '?']) {
        s.to_string()
    } else {
        format!("{s}.")
    }
}

fn capitalize(s: &str) -> String {
    let mut c = s.chars();
    match c.next() {
        Some(f) => f.to_uppercase().chain(c).collect(),
        None => String::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn blend(xs: &[(&str, u32)]) -> MusicStyle {
        let mut w = Vec::new();
        MusicStyle { genres: xs.iter().map(|(n, w)| GenreWeight { name: n.to_string(), weight: *w }).collect(), ..Default::default() }.normalized(false, &mut w)
    }

    #[test]
    fn weights_rebalance_to_100_and_sort() {
        let s = blend(&[("ambient", 1), ("synthwave", 6), ("jazz fusion", 3)]);
        let got: Vec<_> = s.genres.iter().map(|g| (g.name.as_str(), g.weight)).collect();
        assert_eq!(got, vec![("synthwave", 60), ("jazz fusion", 30), ("ambient", 10)]);
        let s = blend(&[("a", 1), ("b", 1), ("c", 1)]);
        assert_eq!(s.genres.iter().map(|g| g.weight).sum::<u32>(), 100);
        let s = blend(&[("a", 0), ("b", 0)]);
        assert_eq!(s.genres.iter().map(|g| g.weight).collect::<Vec<_>>(), vec![50, 50]);
    }

    #[test]
    fn blend_reads_as_emphasis() {
        assert_eq!(blend(&[("synthwave", 60), ("jazz fusion", 30), ("ambient", 10)]).blend_phrase().unwrap(), "primarily synthwave with jazz fusion influences and a touch of ambient");
        assert_eq!(blend(&[("trip hop", 55), ("bossa nova", 45)]).blend_phrase().unwrap(), "trip hop with strong bossa nova elements");
        assert_eq!(blend(&[("folk", 50), ("techno", 50)]).blend_phrase().unwrap(), "an even fusion of folk and techno");
        assert_eq!(blend(&[("a", 25), ("b", 25), ("c", 25), ("d", 25)]).blend_phrase().unwrap(), "an even fusion of a, b, c and d");
        assert_eq!(blend(&[("lo-fi hip hop", 100)]).blend_phrase().unwrap(), "lo-fi hip hop");
        assert_eq!(blend(&[("x", 40), ("y", 35), ("z", 25)]).blend_phrase().unwrap(), "an even fusion of x and y with z influences");
    }

    #[test]
    fn tags_are_cleaned_and_deduped() {
        let mut w = Vec::new();
        let s = MusicStyle {
            genres: vec![GenreWeight { name: " Jazz ".into(), weight: 1 }, GenreWeight { name: "jazz".into(), weight: 1 }, GenreWeight { name: "[Chorus]".into(), weight: 5 }],
            instruments: vec!["Rhodes".into(), "rhodes".into(), "  ".into(), "tenor\nsax".into()],
            vocals: vec!["breathy".into()],
            ..Default::default()
        }
        .normalized(true, &mut w);
        assert_eq!(s.genres.iter().map(|g| g.name.as_str()).collect::<Vec<_>>(), vec!["Chorus", "Jazz"]);
        assert_eq!(s.instruments, vec!["Rhodes", "tenor sax"]);
        assert!(s.vocals.is_empty(), "instrumental tracks drop vocal tags");
    }

    #[test]
    fn caption_orders_blend_prompt_and_tags() {
        let mut w = Vec::new();
        let s = MusicStyle {
            genres: vec![GenreWeight { name: "synthwave".into(), weight: 70 }, GenreWeight { name: "jazz".into(), weight: 30 }],
            instruments: vec!["saxophone".into(), "analog bass".into()],
            moods: vec!["nostalgic".into()],
            ..Default::default()
        }
        .normalized(true, &mut w);
        assert_eq!(
            caption("Night drive through a neon city", Some(&s), true),
            "Genre: primarily synthwave with jazz influences. Night drive through a neon city. Instruments: saxophone, analog bass. Mood: nostalgic. Instrumental, no vocals."
        );
        assert_eq!(caption("Warm pop.", None, false), "Warm pop.");
        assert_eq!(s.title(true), "Synthwave × jazz · instrumental");
    }
}

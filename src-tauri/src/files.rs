//! File management for library assets: safe names, collision-free targets,
//! moves that work across drives, and which formats "Save as" can produce.

use std::{
    io,
    path::{Path, PathBuf},
};

use serde::Serialize;

use crate::error::{AppError, AppResult};

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportReport {
    pub exported: Vec<ExportedFile>,
    pub failed: Vec<ExportFailure>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportedFile {
    pub id: String,
    pub path: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportFailure {
    pub id: String,
    pub error: String,
}

const MAX_STEM_CHARS: usize = 180;
const RESERVED: [&str; 4] = ["CON", "PRN", "AUX", "NUL"];

pub const IMAGE_FORMATS: [&str; 4] = ["png", "jpg", "jpeg", "webp"];
pub const AUDIO_FORMATS: [&str; 3] = ["wav", "flac", "mp3"];

/// Validate a new file name (without extension) for Windows, macOS and Linux.
/// If the user typed the current extension too, it is dropped.
pub fn clean_stem(raw: &str, ext: &str) -> AppResult<String> {
    let mut name = raw.trim().to_string();
    let dotted = format!(".{ext}");
    if !ext.is_empty() && name.to_ascii_lowercase().ends_with(&dotted.to_ascii_lowercase()) {
        name.truncate(name.len() - dotted.len());
    }
    // Windows silently strips trailing dots and spaces; do it visibly instead.
    let name = name.trim_end_matches(['.', ' ']).trim_start().to_string();
    if name.is_empty() {
        return Err(AppError::invalid("The name can't be empty."));
    }
    if let Some(c) = name.chars().find(|c| matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || (*c as u32) < 32) {
        let shown = if (c as u32) < 32 { "control characters".to_string() } else { format!("“{c}”") };
        return Err(AppError::invalid(format!("File names can't contain {shown}.")));
    }
    let base = name.split('.').next().unwrap_or("").trim().to_ascii_uppercase();
    let reserved = RESERVED.contains(&base.as_str())
        || ((base.starts_with("COM") || base.starts_with("LPT")) && base.len() == 4 && base.as_bytes()[3].is_ascii_digit());
    if reserved {
        return Err(AppError::invalid(format!("“{name}” is a reserved name on Windows.")));
    }
    if name.chars().count() > MAX_STEM_CHARS {
        return Err(AppError::invalid(format!("Keep the name under {MAX_STEM_CHARS} characters.")));
    }
    Ok(name)
}

/// `dir/stem.ext`, or `dir/stem (2).ext`, `(3)`… if that is taken.
pub fn unique_path(dir: &Path, stem: &str, ext: &str) -> PathBuf {
    let make = |s: &str| if ext.is_empty() { dir.join(s) } else { dir.join(format!("{s}.{ext}")) };
    let first = make(stem);
    if !first.exists() {
        return first;
    }
    (2..10_000).map(|n| make(&format!("{stem} ({n})"))).find(|p| !p.exists()).unwrap_or(first)
}

/// Same path apart from letter case (a case-only rename on Windows/macOS).
pub fn same_path_ignoring_case(a: &Path, b: &Path) -> bool {
    a.to_string_lossy().to_lowercase() == b.to_string_lossy().to_lowercase()
}

/// Rename, falling back to copy + delete when the target is on another drive.
pub fn move_file(src: &Path, dst: &Path) -> io::Result<()> {
    match std::fs::rename(src, dst) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == io::ErrorKind::CrossesDevices || e.raw_os_error() == Some(17) => {
            std::fs::copy(src, dst)?;
            std::fs::remove_file(src)
        }
        Err(e) => Err(e),
    }
}

/// Friendlier messages for the errors people actually hit.
pub fn io_error(action: &str, path: &Path, e: io::Error) -> AppError {
    let why = match (e.kind(), e.raw_os_error()) {
        (_, Some(32)) | (_, Some(33)) => "the file is open in another program (or playing here). Close it and try again".to_string(),
        (io::ErrorKind::PermissionDenied, _) => "permission denied".to_string(),
        (io::ErrorKind::NotFound, _) => "the file no longer exists (was it moved or deleted outside the app?)".to_string(),
        _ => e.to_string(),
    };
    AppError::msg(format!("Couldn't {action} {}: {why}.", path.display()))
}

/// A thumbnail named after its media file (`clip.thumb.webp` for `clip.mp4`)
/// follows a rename; anything else is left alone.
pub fn renamed_sidecar(thumb: &Path, old_stem: &str, new_stem: &str) -> Option<PathBuf> {
    let name = thumb.file_name()?.to_str()?;
    let rest = name.strip_prefix(old_stem)?;
    rest.starts_with('.').then(|| thumb.with_file_name(format!("{new_stem}{rest}")))
}

pub fn ext_of(path: &Path) -> String {
    path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase()
}

/// Formats an asset of `kind` can be saved as. Same-format saves are copies.
pub fn save_formats(kind: &str, current_ext: &str) -> Vec<String> {
    let list: &[&str] = match kind {
        "image" => &IMAGE_FORMATS,
        "audio" => &AUDIO_FORMATS,
        _ => &[],
    };
    let mut out: Vec<String> = list.iter().map(|s| s.to_string()).collect();
    if !out.iter().any(|e| e == current_ext) {
        out.insert(0, current_ext.to_string());
    }
    out
}

/// True when a save to `target_ext` needs re-encoding (JPG and JPEG are the same).
pub fn needs_conversion(src_ext: &str, target_ext: &str) -> bool {
    let norm = |e: &str| if e == "jpeg" { "jpg".to_string() } else { e.to_string() };
    norm(src_ext) != norm(target_ext)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stems_are_validated() {
        assert_eq!(clean_stem("  Night Drive v2  ", "mp4").unwrap(), "Night Drive v2");
        assert_eq!(clean_stem("cover.PNG", "png").unwrap(), "cover", "typed extension is dropped");
        assert_eq!(clean_stem("final...", "wav").unwrap(), "final");
        assert!(clean_stem("   ", "png").is_err());
        assert!(clean_stem("a/b", "png").is_err());
        assert!(clean_stem("what?", "png").is_err());
        assert!(clean_stem("tab\there", "png").is_err());
        assert!(clean_stem("con", "png").is_err());
        assert!(clean_stem("LPT1.backup", "png").is_err());
        assert!(clean_stem("console", "png").is_ok());
        assert!(clean_stem(&"x".repeat(181), "png").is_err());
    }

    #[test]
    fn unique_paths_skip_existing_files() {
        let dir = std::env::temp_dir().join(format!("ae-files-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(unique_path(&dir, "song", "wav"), dir.join("song.wav"));
        std::fs::write(dir.join("song.wav"), b"x").unwrap();
        std::fs::write(dir.join("song (2).wav"), b"x").unwrap();
        assert_eq!(unique_path(&dir, "song", "wav"), dir.join("song (3).wav"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn sidecars_follow_their_media() {
        let t = Path::new("C:/out/181714_clip_ab12.thumb.webp");
        assert_eq!(renamed_sidecar(t, "181714_clip_ab12", "Harbor"), Some(PathBuf::from("C:/out/Harbor.thumb.webp")));
        assert_eq!(renamed_sidecar(t, "other", "Harbor"), None);
        assert_eq!(renamed_sidecar(Path::new("C:/out/181714_clip_ab12x.webp"), "181714_clip_ab12", "H"), None);
    }

    #[test]
    fn formats_and_conversion() {
        assert_eq!(save_formats("audio", "wav"), vec!["wav", "flac", "mp3"]);
        assert_eq!(save_formats("video", "mp4"), vec!["mp4"]);
        assert!(!needs_conversion("jpeg", "jpg"));
        assert!(needs_conversion("png", "webp"));
    }
}

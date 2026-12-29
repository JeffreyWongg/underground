//! Saves pictures of the city to Pictures/Underground, and nowhere else.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use base64::Engine;
use base64::engine::general_purpose::STANDARD;

/// "2026-12-28 at 21.36.52", the way macOS names screenshots, in this Mac's time zone.
fn stamp() -> String {
    let t = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) as libc::time_t;
    // SAFETY: localtime_r fills the struct it's given and keeps nothing.
    let d = unsafe {
        let mut d: libc::tm = std::mem::zeroed();
        libc::localtime_r(&t, &mut d);
        d
    };
    format!("{:04}-{:02}-{:02} at {:02}.{:02}.{:02}", d.tm_year + 1900, d.tm_mon + 1, d.tm_mday, d.tm_hour, d.tm_min, d.tm_sec)
}

/// Writes a new PNG and never replaces a file. Anything that isn't a PNG is refused.
pub fn save(dir: &Path, data: &str) -> Result<PathBuf, String> {
    let bytes = STANDARD.decode(data).map_err(|_| "the picture didn't arrive whole".to_string())?;
    if !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Err("that isn't a PNG".to_string());
    }
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let name = format!("Underground {}", stamp());
    let path = (1..).map(|n| dir.join(if n == 1 { format!("{name}.png") } else { format!("{name} {n}.png") })).find(|p| !p.exists()).expect("a free name");
    fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saves_only_pictures_and_never_over_another() {
        let dir = std::env::temp_dir().join(format!("underground-pictures-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let png = STANDARD.encode(b"\x89PNG\r\n\x1a\nrest");
        let (a, b) = (save(&dir, &png).unwrap(), save(&dir, &png).unwrap());
        assert_ne!(a, b);
        assert!(save(&dir, &STANDARD.encode("#!/bin/sh")).is_err());
        assert!(save(&dir, "not base64!").is_err());
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 2);
        let _ = fs::remove_dir_all(&dir);
    }
}

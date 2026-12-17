//! Rockbox-compatible M3U/M3U8 playlist reading and writing.
//!
//! Rockbox rules honored here:
//! - `.m3u8` is UTF-8 (preferred); a UTF-8 BOM is detected regardless of
//!   extension.
//! - Paths use forward slashes; backslashes are normalized on read.
//! - Entries may be device-absolute (`/Music/...`) or relative to the
//!   playlist's directory; we always **write** device-absolute paths.

use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};
use walkdir::WalkDir;

use crate::device::{to_device_path, to_host_path, PLAYLISTS_DIR};
use crate::error::AppResult;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistEntry {
    /// Device-absolute path of the track.
    pub path: String,
    /// Optional EXTINF title hint.
    pub title: Option<String>,
    /// Optional EXTINF duration hint in seconds.
    pub duration_secs: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistInfo {
    /// Device-absolute path of the playlist file.
    pub device_path: String,
    /// File stem shown in UI.
    pub name: String,
    pub entry_count: usize,
}

/// List playlists on the device: everything in `Playlists/` plus any
/// `.m3u`/`.m3u8` files in the device root.
pub fn list_playlists(root: &Path) -> AppResult<Vec<PlaylistInfo>> {
    let mut playlists = Vec::new();

    let mut consider = |path: &Path| -> AppResult<()> {
        let is_m3u = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| {
                let e = e.to_ascii_lowercase();
                e == "m3u" || e == "m3u8"
            })
            .unwrap_or(false);
        if !is_m3u {
            return Ok(());
        }
        let device_path = to_device_path(root, path)?;
        let entry_count = read_playlist(root, &device_path)
            .map(|e| e.len())
            .unwrap_or(0);
        playlists.push(PlaylistInfo {
            device_path,
            name: path
                .file_stem()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_default(),
            entry_count,
        });
        Ok(())
    };

    let playlists_dir = root.join(PLAYLISTS_DIR);
    if playlists_dir.is_dir() {
        for entry in WalkDir::new(&playlists_dir)
            .max_depth(2)
            .into_iter()
            .filter_map(Result::ok)
        {
            if entry.file_type().is_file() {
                consider(entry.path())?;
            }
        }
    }
    if let Ok(entries) = fs::read_dir(root) {
        for entry in entries.filter_map(Result::ok) {
            if entry.file_type().map(|t| t.is_file()).unwrap_or(false) {
                consider(&entry.path())?;
            }
        }
    }

    playlists.sort_by_key(|p| p.name.to_lowercase());
    Ok(playlists)
}

/// Read a playlist given its device-absolute path.
pub fn read_playlist(root: &Path, device_path: &str) -> AppResult<Vec<PlaylistEntry>> {
    let host_path = to_host_path(root, device_path)?;
    let bytes = fs::read(&host_path)?;
    // Rockbox treats .m3u as ISO-8859-1 and .m3u8 as UTF-8, honoring a BOM
    // either way. Decode lossily: for library management purposes, UTF-8 with
    // replacement is an acceptable superset.
    let text = String::from_utf8_lossy(&bytes);
    let playlist_dir = parent_device_dir(device_path);
    Ok(parse_m3u(&text, &playlist_dir))
}

fn parent_device_dir(device_path: &str) -> String {
    match device_path.rfind('/') {
        Some(0) | None => "/".to_string(),
        Some(idx) => device_path[..idx].to_string(),
    }
}

/// Parse M3U text. Relative entries are resolved against `playlist_dir`
/// (a device-absolute directory path).
pub fn parse_m3u(text: &str, playlist_dir: &str) -> Vec<PlaylistEntry> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut entries = Vec::new();
    let mut pending_extinf: Option<(Option<i64>, Option<String>)> = None;

    for raw_line in text.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        if let Some(rest) = line.strip_prefix("#EXTINF:") {
            let (duration, title) = match rest.split_once(',') {
                Some((d, t)) => (d.trim().parse::<i64>().ok(), Some(t.trim().to_string())),
                None => (rest.trim().parse::<i64>().ok(), None),
            };
            pending_extinf = Some((duration, title.filter(|t| !t.is_empty())));
            continue;
        }
        if line.starts_with('#') {
            continue;
        }

        let mut path = line.replace('\\', "/");
        // Windows drive-letter paths (C:/Music/...) are treated as
        // device-absolute, mirroring Rockbox's auto-conversion.
        if path.len() >= 2 && path.as_bytes()[1] == b':' {
            path = path[2..].to_string();
        }
        if !path.starts_with('/') {
            path = if playlist_dir == "/" {
                format!("/{path}")
            } else {
                format!("{playlist_dir}/{path}")
            };
        }

        let (duration_secs, title) = pending_extinf.take().unwrap_or((None, None));
        entries.push(PlaylistEntry {
            path,
            title,
            duration_secs,
        });
    }
    entries
}

/// Serialize entries to extended-M3U text with device-absolute paths.
pub fn serialize_m3u(entries: &[PlaylistEntry]) -> String {
    let mut out = String::from("#EXTM3U\n");
    for entry in entries {
        if entry.title.is_some() || entry.duration_secs.is_some() {
            out.push_str(&format!(
                "#EXTINF:{},{}\n",
                entry.duration_secs.unwrap_or(-1),
                entry.title.as_deref().unwrap_or("")
            ));
        }
        out.push_str(&entry.path);
        out.push('\n');
    }
    out
}

/// Atomically write a playlist (UTF-8, LF endings) at a device path.
pub fn write_playlist(root: &Path, device_path: &str, entries: &[PlaylistEntry]) -> AppResult<()> {
    let host_path = crate::device::to_writable_host_path(root, device_path)?;
    if let Some(parent) = host_path.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp = host_path.with_extension("m3u8.tmp");
    fs::write(&tmp, serialize_m3u(entries))?;
    fs::rename(&tmp, &host_path)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_extended_m3u_with_bom_and_backslashes() {
        let text = "\u{feff}#EXTM3U\n#EXTINF:123,Nirvana - Lithium\n\\Music\\Nirvana\\Lithium.mp3\n/Music/Other.flac\n";
        let entries = parse_m3u(text, "/Playlists");
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].path, "/Music/Nirvana/Lithium.mp3");
        assert_eq!(entries[0].title.as_deref(), Some("Nirvana - Lithium"));
        assert_eq!(entries[0].duration_secs, Some(123));
        assert_eq!(entries[1].path, "/Music/Other.flac");
    }

    #[test]
    fn resolves_relative_paths_against_playlist_dir() {
        let entries = parse_m3u("song.mp3\nsub/other.mp3\n", "/Playlists");
        assert_eq!(entries[0].path, "/Playlists/song.mp3");
        assert_eq!(entries[1].path, "/Playlists/sub/other.mp3");
    }

    #[test]
    fn converts_windows_drive_paths() {
        let entries = parse_m3u("C:\\Music\\a.mp3\n", "/");
        assert_eq!(entries[0].path, "/Music/a.mp3");
    }

    #[test]
    fn serializes_round_trip() {
        let entries = vec![
            PlaylistEntry {
                path: "/Music/a.mp3".into(),
                title: Some("A".into()),
                duration_secs: Some(10),
            },
            PlaylistEntry {
                path: "/Music/b.flac".into(),
                title: None,
                duration_secs: None,
            },
        ];
        let text = serialize_m3u(&entries);
        assert_eq!(text, "#EXTM3U\n#EXTINF:10,A\n/Music/a.mp3\n/Music/b.flac\n");
        let parsed = parse_m3u(&text, "/Playlists");
        assert_eq!(parsed, entries);
    }
}

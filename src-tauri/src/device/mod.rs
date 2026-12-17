//! Rockbox device discovery and device-path handling.
//!
//! A "device" is a mounted volume containing a `.rockbox` directory. We parse
//! `.rockbox/rockbox-info.txt` (written by the Rockbox build system, see
//! tools/mkinfo.pl) for the target name, version and feature list.

use std::fs;
use std::path::{Component, Path, PathBuf};

use serde::Serialize;

use crate::error::{AppError, AppResult};

pub const ROCKBOX_DIR: &str = ".rockbox";
pub const ROCKBOX_INFO: &str = ".rockbox/rockbox-info.txt";
pub const MUSIC_DIR: &str = "Music";
pub const PLAYLISTS_DIR: &str = "Playlists";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceInfo {
    /// Host filesystem path of the device root (the mount point).
    pub root: String,
    /// Display name (volume label / directory name).
    pub name: String,
    /// Rockbox target, e.g. "ipod6g". None if rockbox-info.txt is missing.
    pub target: Option<String>,
    /// Rockbox build version.
    pub version: Option<String>,
    /// Colon-separated feature list from rockbox-info.txt (e.g. "albumart").
    pub features: Vec<String>,
    pub supports_album_art: bool,
    pub total_bytes: Option<u64>,
    pub free_bytes: Option<u64>,
    pub has_music_dir: bool,
}

/// Parsed key/value contents of rockbox-info.txt.
#[derive(Debug, Default, Clone)]
pub struct RockboxInfo {
    pub target: Option<String>,
    pub version: Option<String>,
    pub features: Vec<String>,
}

pub fn parse_rockbox_info(contents: &str) -> RockboxInfo {
    let mut info = RockboxInfo::default();
    for line in contents.lines() {
        let Some((key, value)) = line.split_once(':') else {
            continue;
        };
        let value = value.trim();
        match key.trim() {
            "Target" => info.target = Some(value.to_string()),
            "Version" => info.version = Some(value.to_string()),
            "Features" => {
                info.features = value
                    .split(':')
                    .map(str::trim)
                    .filter(|f| !f.is_empty())
                    .map(str::to_string)
                    .collect();
            }
            _ => {}
        }
    }
    info
}

/// Inspect a host directory and build a `DeviceInfo` if it is a Rockbox volume.
pub fn inspect_root(root: &Path) -> AppResult<DeviceInfo> {
    if !root.join(ROCKBOX_DIR).is_dir() {
        return Err(AppError::NotRockbox(root.display().to_string()));
    }

    let info = fs::read_to_string(root.join(ROCKBOX_INFO))
        .ok()
        .map(|c| parse_rockbox_info(&c))
        .unwrap_or_default();

    let name = root
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| root.display().to_string());

    let (total_bytes, free_bytes) = disk_space(root);
    let supports_album_art = info.features.iter().any(|f| f == "albumart");

    Ok(DeviceInfo {
        root: root.display().to_string(),
        name,
        target: info.target,
        version: info.version,
        supports_album_art,
        features: info.features,
        total_bytes,
        free_bytes,
        has_music_dir: root.join(MUSIC_DIR).is_dir(),
    })
}

#[cfg(unix)]
fn disk_space(root: &Path) -> (Option<u64>, Option<u64>) {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;

    let Ok(c_path) = CString::new(root.as_os_str().as_bytes()) else {
        return (None, None);
    };
    let mut stat: libc::statvfs = unsafe { std::mem::zeroed() };
    if unsafe { libc::statvfs(c_path.as_ptr(), &mut stat) } == 0 {
        let block = stat.f_frsize as u64;
        (
            Some(stat.f_blocks as u64 * block),
            Some(stat.f_bavail as u64 * block),
        )
    } else {
        (None, None)
    }
}

#[cfg(not(unix))]
fn disk_space(_root: &Path) -> (Option<u64>, Option<u64>) {
    // TODO(win): implement via GetDiskFreeSpaceExW when Windows support lands.
    (None, None)
}

/// Normalize a device-absolute path (`/Music/...`) into its components,
/// rejecting traversal and host-absolute escapes.
fn normalized_components(device_path: &str) -> AppResult<Vec<String>> {
    let cleaned = device_path.replace('\\', "/");
    let mut parts = Vec::new();
    for part in cleaned.split('/') {
        match part {
            "" | "." => {}
            ".." => return Err(AppError::PathOutsideDevice(device_path.to_string())),
            other => parts.push(other.to_string()),
        }
    }
    Ok(parts)
}

/// Map a device-absolute path (always `/`-separated, rooted at the volume)
/// to a host path under `root`. Fails on traversal attempts.
pub fn to_host_path(root: &Path, device_path: &str) -> AppResult<PathBuf> {
    let parts = normalized_components(device_path)?;
    let mut path = root.to_path_buf();
    for part in &parts {
        path.push(part);
    }
    Ok(path)
}

/// Like [`to_host_path`] but additionally refuses **write** targets inside the
/// Rockbox firmware directory, with the single exception of
/// `/.rockbox/albumart/` which holds user album art.
pub fn to_writable_host_path(root: &Path, device_path: &str) -> AppResult<PathBuf> {
    let parts = normalized_components(device_path)?;
    if parts.first().map(String::as_str) == Some(ROCKBOX_DIR)
        && parts.get(1).map(String::as_str) != Some("albumart")
    {
        return Err(AppError::FirmwarePath(device_path.to_string()));
    }
    to_host_path(root, device_path)
}

/// Map a host path under `root` back to a device-absolute path.
pub fn to_device_path(root: &Path, host_path: &Path) -> AppResult<String> {
    let rel = host_path
        .strip_prefix(root)
        .map_err(|_| AppError::PathOutsideDevice(host_path.display().to_string()))?;
    let mut out = String::new();
    for comp in rel.components() {
        match comp {
            Component::Normal(part) => {
                out.push('/');
                out.push_str(&part.to_string_lossy());
            }
            Component::CurDir => {}
            _ => return Err(AppError::PathOutsideDevice(host_path.display().to_string())),
        }
    }
    if out.is_empty() {
        out.push('/');
    }
    Ok(out)
}

/// Characters Rockbox/FAT cannot represent in file names; replaced by `_`.
pub const FAT_UNSAFE: [char; 9] = ['\\', '/', ':', '<', '>', '?', '*', '|', '"'];

pub fn sanitize_filename(name: &str) -> String {
    let mut out: String = name
        .chars()
        .map(|c| if FAT_UNSAFE.contains(&c) { '_' } else { c })
        .collect();
    // FAT does not allow trailing dots or spaces.
    while out.ends_with('.') || out.ends_with(' ') {
        out.pop();
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_rockbox_info() {
        let text = "Target: ipod6g\nTarget id: 71\nVersion: e106609-240321\nFeatures: backlight_brightness:albumart:radio\n";
        let info = parse_rockbox_info(text);
        assert_eq!(info.target.as_deref(), Some("ipod6g"));
        assert_eq!(info.version.as_deref(), Some("e106609-240321"));
        assert_eq!(info.features, vec!["backlight_brightness", "albumart", "radio"]);
    }

    #[test]
    fn maps_device_paths_to_host() {
        let root = Path::new("/mnt/ipod");
        assert_eq!(
            to_host_path(root, "/Music/Nirvana/song.flac").unwrap(),
            PathBuf::from("/mnt/ipod/Music/Nirvana/song.flac")
        );
        // Backslashes are normalized, leading slash optional.
        assert_eq!(
            to_host_path(root, "Music\\a.mp3").unwrap(),
            PathBuf::from("/mnt/ipod/Music/a.mp3")
        );
        assert!(to_host_path(root, "/Music/../../etc/passwd").is_err());
    }

    #[test]
    fn write_paths_protect_firmware() {
        let root = Path::new("/mnt/ipod");
        assert!(to_writable_host_path(root, "/.rockbox/rockbox.ipod").is_err());
        assert!(to_writable_host_path(root, "/.rockbox/albumart/a-b.jpg").is_ok());
        assert!(to_writable_host_path(root, "/Music/a.mp3").is_ok());
    }

    #[test]
    fn maps_host_paths_to_device() {
        let root = Path::new("/mnt/ipod");
        assert_eq!(
            to_device_path(root, Path::new("/mnt/ipod/Music/a.mp3")).unwrap(),
            "/Music/a.mp3"
        );
        assert!(to_device_path(root, Path::new("/mnt/other/a.mp3")).is_err());
    }

    #[test]
    fn sanitizes_fat_names() {
        assert_eq!(sanitize_filename("a/b:c?.mp3"), "a_b_c_.mp3");
        assert_eq!(sanitize_filename("trailing dot."), "trailing dot");
    }
}

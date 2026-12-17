//! Device backups: copy selected parts of the player (settings, music,
//! playlists) to a folder on the PC, and restore them back.
//!
//! Layout of a backup folder:
//!
//! ```text
//! utunes-backup-YYYYMMDD-HHMMSS/
//!   manifest.json      # what was backed up, when
//!   config.cfg         # player settings (if selected)
//!   Music/...          # music tree (if selected)
//!   Playlists/...      # playlist folder (if selected)
//!   RootPlaylists/...  # loose .m3u/.m3u8 files from the device root
//! ```
//!
//! Preferences persist on the PC in `$XDG_CONFIG_HOME/utunes/backup.json`.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use walkdir::WalkDir;

use crate::device::{MUSIC_DIR, PLAYLISTS_DIR};
use crate::error::{AppError, AppResult};
use crate::settings::CONFIG_PATH;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct BackupPrefs {
    pub dest_dir: String,
    pub include_settings: bool,
    pub include_music: bool,
    pub include_playlists: bool,
    pub auto: bool,
}

impl Default for BackupPrefs {
    fn default() -> Self {
        Self {
            dest_dir: String::new(),
            include_settings: true,
            include_music: true,
            include_playlists: true,
            auto: false,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupSummary {
    pub backup_dir: String,
    pub files_copied: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    created_epoch_secs: u64,
    settings: bool,
    music: bool,
    playlists: bool,
    file_count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupProgress {
    pub done: usize,
    pub total: usize,
    pub label: String,
}

// ---------------------------------------------------------------------------
// Preferences persistence
// ---------------------------------------------------------------------------

fn prefs_path() -> AppResult<PathBuf> {
    let base = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))
        .ok_or_else(|| AppError::Other("cannot locate a config directory".into()))?;
    Ok(base.join("utunes").join("backup.json"))
}

pub fn load_prefs() -> BackupPrefs {
    prefs_path()
        .ok()
        .and_then(|p| fs::read_to_string(p).ok())
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

pub fn save_prefs(prefs: &BackupPrefs) -> AppResult<()> {
    let path = prefs_path()?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(
        &path,
        serde_json::to_string_pretty(prefs).map_err(|e| AppError::Other(e.to_string()))?,
    )?;
    Ok(())
}

// ---------------------------------------------------------------------------
// Timestamped folder names (UTC, no chrono dependency)
// ---------------------------------------------------------------------------

/// Days-since-epoch to (year, month, day); Howard Hinnant's civil algorithm.
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

fn format_timestamp(epoch_secs: u64) -> String {
    let (y, m, d) = civil_from_days((epoch_secs / 86_400) as i64);
    let rem = epoch_secs % 86_400;
    format!(
        "{y:04}{m:02}{d:02}-{:02}{:02}{:02}",
        rem / 3600,
        (rem % 3600) / 60,
        rem % 60
    )
}

// ---------------------------------------------------------------------------
// Backup / restore
// ---------------------------------------------------------------------------

/// (source path, path relative to the backup folder)
type CopyPlan = Vec<(PathBuf, PathBuf)>;

fn plan_tree(source_root: &Path, dest_prefix: &Path, plan: &mut CopyPlan) {
    for entry in WalkDir::new(source_root)
        .follow_links(false)
        .into_iter()
        .filter_map(Result::ok)
    {
        if entry.file_type().is_file() {
            if let Ok(rel) = entry.path().strip_prefix(source_root) {
                plan.push((entry.path().to_path_buf(), dest_prefix.join(rel)));
            }
        }
    }
}

fn is_playlist_file(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| {
            let e = e.to_ascii_lowercase();
            e == "m3u" || e == "m3u8"
        })
        .unwrap_or(false)
}

fn build_backup_plan(root: &Path, prefs: &BackupPrefs) -> CopyPlan {
    let mut plan = CopyPlan::new();
    if prefs.include_settings {
        let cfg = root.join(CONFIG_PATH);
        if cfg.is_file() {
            plan.push((cfg, PathBuf::from("config.cfg")));
        }
    }
    if prefs.include_music {
        plan_tree(&root.join(MUSIC_DIR), Path::new(MUSIC_DIR), &mut plan);
    }
    if prefs.include_playlists {
        plan_tree(&root.join(PLAYLISTS_DIR), Path::new(PLAYLISTS_DIR), &mut plan);
        if let Ok(entries) = fs::read_dir(root) {
            for entry in entries.filter_map(Result::ok) {
                let path = entry.path();
                if path.is_file() && is_playlist_file(&path) {
                    if let Some(name) = path.file_name() {
                        plan.push((path.clone(), Path::new("RootPlaylists").join(name)));
                    }
                }
            }
        }
    }
    plan
}

fn copy_plan<F: FnMut(BackupProgress)>(
    plan: &CopyPlan,
    dest_root: &Path,
    on_progress: &mut F,
) -> AppResult<usize> {
    let total = plan.len();
    for (done, (src, rel)) in plan.iter().enumerate() {
        on_progress(BackupProgress {
            done,
            total,
            label: rel.display().to_string(),
        });
        let dest = dest_root.join(rel);
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::copy(src, &dest)?;
    }
    Ok(total)
}

/// Copy the selected parts of the device into a new timestamped folder.
pub fn run_backup<F: FnMut(BackupProgress)>(
    root: &Path,
    prefs: &BackupPrefs,
    mut on_progress: F,
) -> AppResult<BackupSummary> {
    if prefs.dest_dir.is_empty() {
        return Err(AppError::Other("no backup folder selected".into()));
    }
    let dest_base = Path::new(&prefs.dest_dir);
    if !dest_base.is_dir() {
        return Err(AppError::Other(format!(
            "backup folder does not exist: {}",
            prefs.dest_dir
        )));
    }
    if !prefs.include_settings && !prefs.include_music && !prefs.include_playlists {
        return Err(AppError::Other("nothing selected to back up".into()));
    }

    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let backup_dir = dest_base.join(format!("utunes-backup-{}", format_timestamp(now)));
    fs::create_dir_all(&backup_dir)?;

    let plan = build_backup_plan(root, prefs);
    let files_copied = copy_plan(&plan, &backup_dir, &mut on_progress)?;

    let manifest = Manifest {
        created_epoch_secs: now,
        settings: prefs.include_settings,
        music: prefs.include_music,
        playlists: prefs.include_playlists,
        file_count: files_copied,
    };
    fs::write(
        backup_dir.join("manifest.json"),
        serde_json::to_string_pretty(&manifest).map_err(|e| AppError::Other(e.to_string()))?,
    )?;

    Ok(BackupSummary {
        backup_dir: backup_dir.display().to_string(),
        files_copied,
    })
}

/// Copy a previous backup's contents back onto the device, overwriting
/// existing files. Parts are detected by presence in the backup folder.
pub fn restore_backup<F: FnMut(BackupProgress)>(
    root: &Path,
    backup_dir: &Path,
    mut on_progress: F,
) -> AppResult<usize> {
    let looks_like_backup = backup_dir.join("manifest.json").is_file()
        || backup_dir.join("config.cfg").is_file()
        || backup_dir.join(MUSIC_DIR).is_dir()
        || backup_dir.join(PLAYLISTS_DIR).is_dir();
    if !looks_like_backup {
        return Err(AppError::Other(
            "that folder does not look like a uTunes backup".into(),
        ));
    }

    let mut plan = CopyPlan::new();
    let cfg = backup_dir.join("config.cfg");
    if cfg.is_file() {
        plan.push((cfg, PathBuf::from(CONFIG_PATH)));
    }
    plan_tree(&backup_dir.join(MUSIC_DIR), Path::new(MUSIC_DIR), &mut plan);
    plan_tree(
        &backup_dir.join(PLAYLISTS_DIR),
        Path::new(PLAYLISTS_DIR),
        &mut plan,
    );
    plan_tree(
        &backup_dir.join("RootPlaylists"),
        Path::new(""),
        &mut plan,
    );

    copy_plan(&plan, root, &mut on_progress)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_timestamps() {
        // 2026-07-23 19:30:05 UTC
        assert_eq!(format_timestamp(1_784_835_005), "20260723-193005");
        assert_eq!(format_timestamp(0), "19700101-000000");
    }

    #[test]
    fn backup_and_restore_round_trip() {
        let base = std::env::temp_dir().join(format!("utunes-bk-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let device = base.join("device");
        let dest = base.join("backups");
        fs::create_dir_all(device.join(".rockbox")).unwrap();
        fs::create_dir_all(device.join("Music/Artist")).unwrap();
        fs::create_dir_all(device.join("Playlists")).unwrap();
        fs::create_dir_all(&dest).unwrap();
        fs::write(device.join(".rockbox/config.cfg"), "volume: -20\n").unwrap();
        fs::write(device.join("Music/Artist/a.mp3"), b"audio").unwrap();
        fs::write(device.join("Playlists/mix.m3u8"), "/Music/Artist/a.mp3\n").unwrap();
        fs::write(device.join("OnTheGo.m3u8"), "/Music/Artist/a.mp3\n").unwrap();

        let prefs = BackupPrefs {
            dest_dir: dest.display().to_string(),
            ..BackupPrefs::default()
        };
        let summary = run_backup(&device, &prefs, |_| {}).unwrap();
        assert_eq!(summary.files_copied, 4);
        let backup_dir = PathBuf::from(&summary.backup_dir);
        assert!(backup_dir.join("config.cfg").is_file());
        assert!(backup_dir.join("Music/Artist/a.mp3").is_file());
        assert!(backup_dir.join("Playlists/mix.m3u8").is_file());
        assert!(backup_dir.join("RootPlaylists/OnTheGo.m3u8").is_file());
        assert!(backup_dir.join("manifest.json").is_file());

        // Wipe the device and restore.
        fs::remove_dir_all(device.join("Music")).unwrap();
        fs::remove_file(device.join("OnTheGo.m3u8")).unwrap();
        fs::write(device.join(".rockbox/config.cfg"), "volume: 0\n").unwrap();

        let restored = restore_backup(&device, &backup_dir, |_| {}).unwrap();
        assert_eq!(restored, 4);
        assert!(device.join("Music/Artist/a.mp3").is_file());
        assert!(device.join("OnTheGo.m3u8").is_file());
        assert_eq!(
            fs::read_to_string(device.join(".rockbox/config.cfg")).unwrap(),
            "volume: -20\n"
        );

        fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn restore_rejects_random_folders() {
        let dir = std::env::temp_dir().join(format!("utunes-notbk-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        assert!(restore_backup(Path::new("/tmp"), &dir, |_| {}).is_err());
        fs::remove_dir_all(&dir).unwrap();
    }
}

//! Thin Tauri command wrappers around the core modules.

use std::path::PathBuf;
use std::sync::Mutex;

use serde::Serialize;
use tauri::{Emitter, State};

use crate::backup::{self, BackupPrefs, BackupSummary};
use crate::device::{self, DeviceInfo};
use crate::error::{AppError, AppResult};
use crate::library::{self, CoverRename, Track};
use crate::platform;
use crate::playlist::{self, PlaylistEntry, PlaylistInfo};
use crate::settings::{self, SettingEntry};
use crate::staging::{self, CommitResult, RenameSuggestion, StagedJob};
use crate::validate::{self, ValidationIssue};

#[derive(Default)]
pub struct AppState {
    /// Host path of the currently selected device root.
    device_root: Mutex<Option<PathBuf>>,
}

impl AppState {
    fn require_root(&self) -> AppResult<PathBuf> {
        self.device_root
            .lock()
            .expect("device root lock poisoned")
            .clone()
            .ok_or(AppError::NoDevice)
    }
}

/// Run filesystem work on a blocking thread.
///
/// Commands that touch the device MUST NOT be synchronous Tauri commands:
/// those run on the main thread, so a slow USB read (or a full library scan)
/// would freeze the UI and stall every queued command behind it.
async fn blocking<T: Send + 'static>(
    task: impl FnOnce() -> AppResult<T> + Send + 'static,
) -> AppResult<T> {
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|e| AppError::Other(format!("background task failed: {e}")))?
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MountCandidate {
    pub path: String,
    pub fs_type: String,
    pub is_rockbox: bool,
    pub device: Option<DeviceInfo>,
}

/// Enumerate mounted volumes and flag the ones that look like Rockbox devices.
#[tauri::command]
pub async fn list_candidate_mounts() -> Vec<MountCandidate> {
    blocking(|| {
        Ok(platform::list_mounts()
            .into_iter()
            .map(|mount| {
                let device = device::inspect_root(&mount.path).ok();
                MountCandidate {
                    path: mount.path.display().to_string(),
                    fs_type: mount.fs_type,
                    is_rockbox: device.is_some(),
                    device,
                }
            })
            .collect())
    })
    .await
    .unwrap_or_default()
}

/// Select a device root (from autodetection or the manual folder picker).
#[tauri::command]
pub async fn select_device(state: State<'_, AppState>, root: String) -> AppResult<DeviceInfo> {
    let path = PathBuf::from(&root);
    let inspect_path = path.clone();
    let info = blocking(move || device::inspect_root(&inspect_path)).await?;
    *state.device_root.lock().expect("device root lock poisoned") = Some(path);
    Ok(info)
}

/// Re-inspect the selected device; returns None when it is gone (e.g.
/// unplugged without ejecting), which the UI uses as a liveness check.
#[tauri::command]
pub async fn get_device(state: State<'_, AppState>) -> AppResult<Option<DeviceInfo>> {
    let Some(root) = state
        .device_root
        .lock()
        .expect("device root lock poisoned")
        .clone()
    else {
        return Ok(None);
    };
    blocking(move || Ok(device::inspect_root(&root).ok())).await
}

/// Scan Music/, emitting `library://progress` events. Unchanged files are
/// served from a persistent tag cache, so only new/edited files are parsed.
#[tauri::command]
pub async fn scan_library(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> AppResult<Vec<Track>> {
    let root = state.require_root()?;
    blocking(move || {
        library::scan_music_with_progress(&root, |progress| {
            let _ = app.emit("library://progress", &progress);
        })
    })
    .await
}

#[tauri::command]
pub async fn list_playlists(state: State<'_, AppState>) -> AppResult<Vec<PlaylistInfo>> {
    let root = state.require_root()?;
    blocking(move || playlist::list_playlists(&root)).await
}

#[tauri::command]
pub async fn read_playlist(
    state: State<'_, AppState>,
    device_path: String,
) -> AppResult<Vec<PlaylistEntry>> {
    let root = state.require_root()?;
    blocking(move || playlist::read_playlist(&root, &device_path)).await
}

#[tauri::command]
pub async fn validate_library(
    state: State<'_, AppState>,
    tracks: Vec<Track>,
) -> AppResult<Vec<ValidationIssue>> {
    let root = state.require_root()?;
    blocking(move || validate::validate_library(&root, &tracks)).await
}

#[tauri::command]
pub fn suggest_renames(tracks: Vec<Track>, keep_track_numbers: bool) -> Vec<RenameSuggestion> {
    staging::suggest_prefix_renames(&tracks, keep_track_numbers)
}

/// Find album folders whose JPEG cover is not named `cover.jpg`.
#[tauri::command]
pub async fn suggest_cover_renames(state: State<'_, AppState>) -> AppResult<Vec<CoverRename>> {
    let root = state.require_root()?;
    blocking(move || library::suggest_cover_renames(&root)).await
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtPreview {
    pub mime_type: String,
    pub data_base64: String,
}

/// Album art preview for a device directory (what Rockbox would display).
#[tauri::command]
pub async fn get_album_art(
    state: State<'_, AppState>,
    dir_path: String,
) -> AppResult<Option<ArtPreview>> {
    use base64::Engine;

    let root = state.require_root()?;
    blocking(move || {
        Ok(library::find_album_art(&root, &dir_path)?.map(|art| ArtPreview {
            mime_type: art.mime_type,
            data_base64: base64::engine::general_purpose::STANDARD.encode(art.data),
        }))
    })
    .await
}

/// Safely unmount the device and clear the selection.
#[tauri::command]
pub async fn eject_device(state: State<'_, AppState>) -> AppResult<()> {
    let root = state.require_root()?;
    // udisksctl unmount/power-off can take several seconds; keep it off
    // the main thread.
    blocking(move || platform::eject(&root).map_err(AppError::Other)).await?;
    *state.device_root.lock().expect("device root lock poisoned") = None;
    Ok(())
}

/// Open a device directory in the system file manager.
///
/// Uses the file-manager D-Bus interface (`reveal_item_in_dir`) rather than
/// `open_path`: the latter goes through the `inode/directory` MIME handler,
/// which on some setups resolves to a terminal instead of a file manager.
/// Revealing the first item inside the folder opens the folder itself.
#[tauri::command]
pub async fn reveal_dir(state: State<'_, AppState>, dir_path: String) -> AppResult<()> {
    let root = state.require_root()?;
    blocking(move || {
        let host = device::to_host_path(&root, &dir_path)?;
        if !host.is_dir() {
            return Err(AppError::Other(format!("not a folder: {dir_path}")));
        }

        // Reveal the first entry inside the folder so the file manager opens
        // the folder itself; fall back to revealing the folder (opens its
        // parent).
        let target = std::fs::read_dir(&host)
            .ok()
            .and_then(|mut entries| entries.next().and_then(Result::ok).map(|e| e.path()))
            .unwrap_or_else(|| host.clone());

        tauri_plugin_opener::reveal_item_in_dir(&target)
            .or_else(|_| {
                tauri_plugin_opener::open_path(host.to_string_lossy().as_ref(), None::<&str>)
            })
            .map_err(|e| AppError::Other(format!("could not open file manager: {e}")))
    })
    .await
}

/// Read the Rockbox user settings from /.rockbox/config.cfg.
#[tauri::command]
pub async fn read_settings(state: State<'_, AppState>) -> AppResult<Vec<SettingEntry>> {
    let root = state.require_root()?;
    blocking(move || settings::read_config(&root)).await
}

/// Write updated settings back to /.rockbox/config.cfg.
#[tauri::command]
pub async fn write_settings(
    state: State<'_, AppState>,
    updates: Vec<SettingEntry>,
) -> AppResult<()> {
    let root = state.require_root()?;
    blocking(move || settings::write_config(&root, &updates)).await
}

#[tauri::command]
pub fn get_backup_prefs() -> BackupPrefs {
    backup::load_prefs()
}

#[tauri::command]
pub fn set_backup_prefs(prefs: BackupPrefs) -> AppResult<()> {
    backup::save_prefs(&prefs)
}

/// Run a backup using the saved preferences, emitting `backup://progress`.
#[tauri::command]
pub async fn run_backup(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> AppResult<BackupSummary> {
    let root = state.require_root()?;
    tauri::async_runtime::spawn_blocking(move || {
        let prefs = backup::load_prefs();
        backup::run_backup(&root, &prefs, |progress| {
            let _ = app.emit("backup://progress", &progress);
        })
    })
    .await
    .map_err(|e| AppError::Other(format!("backup task failed: {e}")))?
}

/// Restore a previous backup onto the device, emitting `backup://progress`.
/// Returns the number of files copied back.
#[tauri::command]
pub async fn restore_backup(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    backup_dir: String,
) -> AppResult<usize> {
    let root = state.require_root()?;
    tauri::async_runtime::spawn_blocking(move || {
        backup::restore_backup(&root, std::path::Path::new(&backup_dir), |progress| {
            let _ = app.emit("backup://progress", &progress);
        })
    })
    .await
    .map_err(|e| AppError::Other(format!("restore task failed: {e}")))?
}

/// Apply staged jobs as one bulk commit, emitting `staging://progress`
/// events. Runs on a blocking thread so the UI stays responsive.
#[tauri::command]
pub async fn commit_jobs(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    jobs: Vec<StagedJob>,
) -> AppResult<CommitResult> {
    let root = state.require_root()?;
    let result = tauri::async_runtime::spawn_blocking(move || {
        staging::commit(&root, &jobs, |progress| {
            let _ = app.emit("staging://progress", &progress);
        })
    })
    .await
    .map_err(|e| AppError::Other(format!("commit task failed: {e}")))?;
    Ok(result)
}

import { invoke } from "@tauri-apps/api/core";
import type {
  ArtPreview,
  BackupPrefs,
  BackupSummary,
  CommitResult,
  CoverRename,
  DeviceInfo,
  MountCandidate,
  PlaylistEntry,
  PlaylistInfo,
  RenameSuggestion,
  SettingEntry,
  StagedJob,
  Track,
  ValidationIssue,
} from "./types";

export const api = {
  listCandidateMounts: () => invoke<MountCandidate[]>("list_candidate_mounts"),
  selectDevice: (root: string) => invoke<DeviceInfo>("select_device", { root }),
  getDevice: () => invoke<DeviceInfo | null>("get_device"),
  scanLibrary: () => invoke<Track[]>("scan_library"),
  listPlaylists: () => invoke<PlaylistInfo[]>("list_playlists"),
  readPlaylist: (devicePath: string) =>
    invoke<PlaylistEntry[]>("read_playlist", { devicePath }),
  validateLibrary: (tracks: Track[]) =>
    invoke<ValidationIssue[]>("validate_library", { tracks }),
  suggestRenames: (tracks: Track[], keepTrackNumbers: boolean) =>
    invoke<RenameSuggestion[]>("suggest_renames", { tracks, keepTrackNumbers }),
  suggestCoverRenames: () => invoke<CoverRename[]>("suggest_cover_renames"),
  getAlbumArt: (dirPath: string) =>
    invoke<ArtPreview | null>("get_album_art", { dirPath }),
  ejectDevice: () => invoke<void>("eject_device"),
  revealDir: (dirPath: string) => invoke<void>("reveal_dir", { dirPath }),
  readSettings: () => invoke<SettingEntry[]>("read_settings"),
  writeSettings: (updates: SettingEntry[]) =>
    invoke<void>("write_settings", { updates }),
  getBackupPrefs: () => invoke<BackupPrefs>("get_backup_prefs"),
  setBackupPrefs: (prefs: BackupPrefs) =>
    invoke<void>("set_backup_prefs", { prefs }),
  runBackup: () => invoke<BackupSummary>("run_backup"),
  restoreBackup: (backupDir: string) =>
    invoke<number>("restore_backup", { backupDir }),
  commitJobs: (jobs: StagedJob[]) => invoke<CommitResult>("commit_jobs", { jobs }),
};

// DTOs mirroring the Rust backend (serde camelCase).

export interface DeviceInfo {
  root: string;
  name: string;
  target: string | null;
  version: string | null;
  features: string[];
  supportsAlbumArt: boolean;
  totalBytes: number | null;
  freeBytes: number | null;
  hasMusicDir: boolean;
}

export interface MountCandidate {
  path: string;
  fsType: string;
  isRockbox: boolean;
  device: DeviceInfo | null;
}

export interface Track {
  devicePath: string;
  fileName: string;
  dirPath: string;
  ext: string;
  sizeBytes: number;
  title: string | null;
  artist: string | null;
  album: string | null;
  albumArtist: string | null;
  genre: string | null;
  trackNo: number | null;
  durationSecs: number | null;
  hasEmbeddedArt: boolean;
  tagError: boolean;
}

export interface PlaylistEntry {
  path: string;
  title: string | null;
  durationSecs: number | null;
}

export interface PlaylistInfo {
  devicePath: string;
  name: string;
  entryCount: number;
}

export type Severity = "error" | "warning";

export interface ValidationIssue {
  devicePath: string;
  severity: Severity;
  code: string;
  message: string;
}

export interface ArtPreview {
  mimeType: string;
  dataBase64: string;
}

export interface SettingEntry {
  key: string;
  value: string;
}

export interface BackupPrefs {
  destDir: string;
  includeSettings: boolean;
  includeMusic: boolean;
  includePlaylists: boolean;
  auto: boolean;
}

export interface BackupSummary {
  backupDir: string;
  filesCopied: number;
}

export interface BackupProgress {
  done: number;
  total: number;
  label: string;
}

export interface ScanProgress {
  scanned: number;
  total: number;
}

export interface CoverRename {
  dirPath: string;
  fromPath: string;
  oldName: string;
}

export interface RenameSuggestion {
  devicePath: string;
  oldName: string;
  newName: string;
  reason: string;
}

export type StagedJob =
  | { type: "copyIn"; srcHost: string; destDir: string }
  | { type: "rename"; from: string; newName: string }
  | { type: "move"; from: string; destDir: string }
  | { type: "delete"; path: string }
  | { type: "writePlaylist"; devicePath: string; entries: PlaylistEntry[] };

export interface JobResult {
  label: string;
  ok: boolean;
  error: string | null;
}

export interface CommitResult {
  completed: number;
  total: number;
  results: JobResult[];
  aborted: boolean;
}

export interface CommitProgress {
  index: number;
  total: number;
  label: string;
}

export function jobLabel(job: StagedJob): string {
  switch (job.type) {
    case "copyIn":
      return `Copy ${job.srcHost.split("/").pop()} into ${job.destDir}`;
    case "rename":
      return `Rename ${job.from.split("/").pop()} to ${job.newName}`;
    case "move":
      return `Move ${job.from} into ${job.destDir}`;
    case "delete":
      return `Delete ${job.path}`;
    case "writePlaylist":
      return `Save playlist ${job.devicePath} (${job.entries.length} tracks)`;
  }
}

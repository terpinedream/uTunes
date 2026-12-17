import { create } from "zustand";
import { api } from "./api";
import type {
  BackupPrefs,
  BackupProgress,
  CommitProgress,
  CommitResult,
  DeviceInfo,
  MountCandidate,
  PlaylistEntry,
  PlaylistInfo,
  RenameSuggestion,
  ScanProgress,
  SettingEntry,
  StagedJob,
  Track,
  ValidationIssue,
} from "./types";

export type RightPane = "playlist" | "checkup" | "renames" | "artwork";

export interface Notice {
  kind: "info" | "success" | "error";
  text: string;
}

interface PlaylistDraft {
  /** Device path of the playlist being edited; null for a new one. */
  devicePath: string | null;
  name: string;
  entries: PlaylistEntry[];
  dirty: boolean;
}

interface UTunesState {
  device: DeviceInfo | null;
  mounts: MountCandidate[];
  tracks: Track[];
  scanning: boolean;
  scanProgress: ScanProgress | null;
  playlists: PlaylistInfo[];
  draft: PlaylistDraft;
  /** True while a playlist (or a new draft) is open in the editor. When
   * false, the library checkboxes are cleared and disabled. */
  playlistOpen: boolean;
  stagedJobs: StagedJob[];
  committing: boolean;
  commitProgress: CommitProgress | null;
  lastCommit: CommitResult | null;
  issues: ValidationIssue[];
  suggestions: RenameSuggestion[];
  checkupRan: boolean;
  renamesRan: boolean;
  keepTrackNumbers: boolean;
  rightPane: RightPane;
  notice: Notice | null;
  /** data-URI album art per directory; null = none found. */
  artCache: Record<string, string | null>;
  /** Track to scroll to in the library view; nonce retriggers the jump. */
  focusTrack: string | null;
  focusNonce: number;
  settingsOpen: boolean;
  eqOpen: boolean;
  settings: SettingEntry[];
  ejecting: boolean;
  backupOpen: boolean;
  backupPrefs: BackupPrefs | null;
  backupRunning: boolean;
  backupProgress: BackupProgress | null;

  refreshMounts: () => Promise<void>;
  selectDevice: (root: string) => Promise<void>;
  refreshLibrary: () => Promise<void>;
  openPlaylist: (info: PlaylistInfo | null) => Promise<void>;
  closePlaylist: () => void;
  setDraftName: (name: string) => void;
  togglePlaylistTrack: (track: Track) => void;
  setAlbumInPlaylist: (tracks: Track[], include: boolean) => void;
  removePlaylistEntry: (index: number) => void;
  movePlaylistEntry: (index: number, delta: number) => void;
  renamePlaylist: (newName: string) => void;
  deletePlaylist: () => void;
  stageJob: (job: StagedJob) => void;
  unstageJob: (index: number) => void;
  discardAll: () => void;
  saveAll: () => Promise<void>;
  runCheckup: () => Promise<void>;
  refreshSuggestions: () => Promise<void>;
  setKeepTrackNumbers: (keep: boolean) => Promise<void>;
  loadArt: (dirPath: string) => Promise<void>;
  jumpToIssuePath: (devicePath: string) => void;
  ejectDevice: () => Promise<void>;
  openSettings: () => Promise<void>;
  closeSettings: () => void;
  openEq: () => Promise<void>;
  closeEq: () => void;
  saveSettings: (updates: SettingEntry[]) => Promise<void>;
  loadBackupPrefs: () => Promise<void>;
  openBackup: () => void;
  closeBackup: () => void;
  saveBackupPrefs: (prefs: BackupPrefs) => Promise<void>;
  setAutoBackup: (auto: boolean) => Promise<void>;
  runBackup: () => Promise<void>;
  restoreBackup: (backupDir: string) => Promise<void>;
  setBackupProgress: (progress: BackupProgress) => void;
  setRightPane: (pane: RightPane) => void;
  setNotice: (notice: Notice | null) => void;
  setCommitProgress: (progress: CommitProgress) => void;
  setScanProgress: (progress: ScanProgress) => void;
}

const emptyDraft: PlaylistDraft = {
  devicePath: null,
  name: "New Playlist",
  entries: [],
  dirty: false,
};

/** Prevents overlapping mount polls (the interval keeps firing while a slow
 * poll, e.g. one that triggers a device scan, is still running). */
let mountPollActive = false;

/** Device path the draft will be written to on save. */
export function draftTargetPath(draft: PlaylistDraft): string {
  if (draft.devicePath) return draft.devicePath;
  const safe = draft.name.replace(/[\\/:<>?*|"]/g, "_").trim() || "New Playlist";
  return `/Playlists/${safe}.m3u8`;
}

/** Where a path will live after staged renames run (renames commit before
 * playlist writes, so an edited playlist must be written to its new name). */
function afterStagedRename(jobs: StagedJob[], path: string): string {
  const job = jobs.find((j) => j.type === "rename" && j.from === path);
  if (!job || job.type !== "rename") return path;
  return `${path.slice(0, path.lastIndexOf("/"))}/${job.newName}`;
}

export const useStore = create<UTunesState>((set, get) => ({
  device: null,
  mounts: [],
  tracks: [],
  scanning: false,
  scanProgress: null,
  playlists: [],
  draft: emptyDraft,
  playlistOpen: false,
  stagedJobs: [],
  committing: false,
  commitProgress: null,
  lastCommit: null,
  issues: [],
  suggestions: [],
  checkupRan: false,
  renamesRan: false,
  keepTrackNumbers: false,
  rightPane: "playlist",
  notice: null,
  artCache: {},
  focusTrack: null,
  focusNonce: 0,
  settingsOpen: false,
  eqOpen: false,
  settings: [],
  ejecting: false,
  backupOpen: false,
  backupPrefs: null,
  backupRunning: false,
  backupProgress: null,

  refreshMounts: async () => {
    if (mountPollActive) return;
    const busy = get();
    // Don't poke the device in the middle of a commit/backup/eject.
    if (busy.committing || busy.ejecting || busy.backupRunning) return;
    mountPollActive = true;
    try {
      // Liveness check: if the selected device vanished (unplugged without
      // ejecting), clear it so a re-plug is auto-detected again.
      if (get().device) {
        const alive = await api.getDevice().catch(() => null);
        if (!alive) {
          const hadWork =
            get().stagedJobs.length > 0 ||
            (get().draft.dirty && get().draft.entries.length > 0);
          set({
            device: null,
            tracks: [],
            playlists: [],
            draft: { ...emptyDraft },
            playlistOpen: false,
            stagedJobs: [],
            issues: [],
            suggestions: [],
            checkupRan: false,
            renamesRan: false,
            artCache: {},
            focusTrack: null,
            notice: {
              kind: hadWork ? "error" : "info",
              text: hadWork
                ? "Player disconnected — staged changes were discarded."
                : "Player disconnected.",
            },
          });
        }
      }

      const mounts = await api.listCandidateMounts();
      set({ mounts });
      // Auto-select the first Rockbox mount if nothing is selected yet.
      if (!get().device) {
        const rockbox = mounts.find((m) => m.isRockbox);
        if (rockbox) await get().selectDevice(rockbox.path);
      }
    } catch {
      // Mount scanning is best-effort; the manual picker still works.
    } finally {
      mountPollActive = false;
    }
  },

  selectDevice: async (root: string) => {
    const device = await api.selectDevice(root);
    set({
      device,
      draft: emptyDraft,
      playlistOpen: false,
      stagedJobs: [],
      issues: [],
      suggestions: [],
      checkupRan: false,
      renamesRan: false,
      lastCommit: null,
      artCache: {},
      focusTrack: null,
    });
    await get().refreshLibrary();
  },

  refreshLibrary: async () => {
    set({ scanning: true, scanProgress: null });
    try {
      const [tracks, playlists] = await Promise.all([
        api.scanLibrary(),
        api.listPlaylists(),
      ]);
      set({ tracks, playlists });
    } finally {
      set({ scanning: false, scanProgress: null });
    }
  },

  openPlaylist: async (info) => {
    if (!info) {
      set({ draft: { ...emptyDraft }, playlistOpen: true, rightPane: "playlist" });
      return;
    }
    const entries = await api.readPlaylist(info.devicePath);
    set({
      draft: { devicePath: info.devicePath, name: info.name, entries, dirty: false },
      playlistOpen: true,
      rightPane: "playlist",
    });
  },

  closePlaylist: () => {
    const { draft } = get();
    if (draft.dirty) {
      set({
        notice: {
          kind: "error",
          text: "This playlist has unsaved changes — press Save (or Discard) first.",
        },
      });
      return;
    }
    // Clearing the draft also unticks every song in the library view.
    set({ playlistOpen: false, draft: { ...emptyDraft } });
  },

  setDraftName: (name) =>
    set((s) => ({ draft: { ...s.draft, name, dirty: true } })),

  togglePlaylistTrack: (track) =>
    set((s) => {
      const existing = s.draft.entries.findIndex((e) => e.path === track.devicePath);
      const entries =
        existing >= 0
          ? s.draft.entries.filter((_, i) => i !== existing)
          : [
              ...s.draft.entries,
              {
                path: track.devicePath,
                title:
                  track.artist && track.title
                    ? `${track.artist} - ${track.title}`
                    : track.title,
                durationSecs: track.durationSecs,
              },
            ];
      return { draft: { ...s.draft, entries, dirty: true } };
    }),

  setAlbumInPlaylist: (albumTracks, include) =>
    set((s) => {
      const present = new Set(s.draft.entries.map((e) => e.path));
      let entries = s.draft.entries;
      if (include) {
        const additions = albumTracks
          .filter((t) => !present.has(t.devicePath))
          .map((t) => ({
            path: t.devicePath,
            title:
              t.artist && t.title ? `${t.artist} - ${t.title}` : t.title,
            durationSecs: t.durationSecs,
          }));
        if (additions.length === 0) return s;
        entries = [...entries, ...additions];
      } else {
        const albumPaths = new Set(albumTracks.map((t) => t.devicePath));
        entries = entries.filter((e) => !albumPaths.has(e.path));
        if (entries.length === s.draft.entries.length) return s;
      }
      return { draft: { ...s.draft, entries, dirty: true } };
    }),

  removePlaylistEntry: (index) =>
    set((s) => ({
      draft: {
        ...s.draft,
        entries: s.draft.entries.filter((_, i) => i !== index),
        dirty: true,
      },
    })),

  movePlaylistEntry: (index, delta) =>
    set((s) => {
      const target = index + delta;
      if (target < 0 || target >= s.draft.entries.length) return s;
      const entries = [...s.draft.entries];
      const [moved] = entries.splice(index, 1);
      entries.splice(target, 0, moved);
      return { draft: { ...s.draft, entries, dirty: true } };
    }),

  renamePlaylist: (newName) => {
    const { draft, stagedJobs } = get();
    if (!draft.devicePath) return;
    const safe = newName.replace(/[\\/:<>?*|"]/g, "_").trim();
    if (!safe) return;
    const ext = draft.devicePath.toLowerCase().endsWith(".m3u8") ? ".m3u8" : ".m3u";
    const newFile = safe + ext;
    if (newFile === draft.devicePath.split("/").pop()) return;
    // Replace any earlier staged rename of the same playlist.
    const jobs = stagedJobs.filter(
      (j) => !(j.type === "rename" && j.from === draft.devicePath),
    );
    set({
      stagedJobs: [...jobs, { type: "rename", from: draft.devicePath, newName: newFile }],
      draft: { ...draft, name: safe },
      notice: {
        kind: "info",
        text: `Playlist will be renamed to ${newFile} when you press Save.`,
      },
    });
  },

  deletePlaylist: () => {
    const { draft, stagedJobs } = get();
    if (!draft.devicePath) return;
    // Drop any staged rename of this playlist; deleting supersedes it.
    const jobs = stagedJobs.filter(
      (j) => !(j.type === "rename" && j.from === draft.devicePath),
    );
    set({
      stagedJobs: [...jobs, { type: "delete", path: draft.devicePath }],
      draft: { ...emptyDraft },
      playlistOpen: false,
      notice: {
        kind: "info",
        text: `Staged deletion of ${draft.name}. Press Save to apply.`,
      },
    });
  },

  stageJob: (job) => set((s) => ({ stagedJobs: [...s.stagedJobs, job] })),

  unstageJob: (index) =>
    set((s) => ({ stagedJobs: s.stagedJobs.filter((_, i) => i !== index) })),

  discardAll: () =>
    set((s) => ({
      stagedJobs: [],
      draft: { ...s.draft, dirty: false },
      notice: { kind: "info", text: "Discarded all staged changes." },
    })),

  saveAll: async () => {
    const { stagedJobs, draft, playlistOpen } = get();
    const jobs: StagedJob[] = [...stagedJobs];
    const draftTarget = afterStagedRename(stagedJobs, draftTargetPath(draft));
    const writesDraft = playlistOpen && draft.dirty && draft.entries.length > 0;
    if (writesDraft) {
      jobs.push({
        type: "writePlaylist",
        devicePath: draftTarget,
        entries: draft.entries,
      });
    }
    if (jobs.length === 0) return;

    set({ committing: true, commitProgress: null, lastCommit: null });
    try {
      const result = await api.commitJobs(jobs);
      set({ lastCommit: result });
      if (result.aborted) {
        const failed = result.results.find((r) => !r.ok);
        set({
          notice: {
            kind: "error",
            text: `Stopped after ${result.completed}/${result.total} operations. Failed: ${failed?.label ?? "unknown"} (${failed?.error ?? "unknown error"}). Remaining changes were not applied.`,
          },
        });
      } else {
        // Point the draft at the file it now lives in (after any staged
        // rename); leave an untouched "new playlist" draft alone.
        const draftOnDisk = draft.devicePath !== null || writesDraft;
        set({
          stagedJobs: [],
          draft: draftOnDisk
            ? { ...get().draft, devicePath: draftTarget, dirty: false }
            : get().draft,
          notice: {
            kind: "success",
            text: `Saved ${result.completed} change${result.completed === 1 ? "" : "s"}. Update the database on the player (Settings → Database → Update Now) to see them there.`,
          },
        });
      }
      await get().refreshLibrary();
      set({ artCache: {} }); // files may have moved; re-fetch art lazily
      if (get().checkupRan) await get().runCheckup();
      if (get().renamesRan) await get().refreshSuggestions();
      const prefs = get().backupPrefs;
      if (!result.aborted && prefs?.auto && prefs.destDir) {
        await get().runBackup();
      }
    } catch (err) {
      set({ notice: { kind: "error", text: `Save failed: ${err}` } });
    } finally {
      set({ committing: false, commitProgress: null });
    }
  },

  runCheckup: async () => {
    const issues = await api.validateLibrary(get().tracks);
    set({ issues, checkupRan: true });
  },

  refreshSuggestions: async () => {
    const { tracks, keepTrackNumbers } = get();
    const suggestions = await api.suggestRenames(tracks, keepTrackNumbers);
    set({ suggestions, renamesRan: true });
  },

  setKeepTrackNumbers: async (keep) => {
    set({ keepTrackNumbers: keep });
    if (get().renamesRan) await get().refreshSuggestions();
  },

  loadArt: async (dirPath) => {
    if (get().artCache[dirPath] !== undefined) return;
    set((s) => ({ artCache: { ...s.artCache, [dirPath]: null } })); // in flight
    try {
      const art = await api.getAlbumArt(dirPath);
      set((s) => ({
        artCache: {
          ...s.artCache,
          [dirPath]: art ? `data:${art.mimeType};base64,${art.dataBase64}` : null,
        },
      }));
    } catch {
      // leave as null; previews are best-effort
    }
  },

  jumpToIssuePath: (devicePath) => {
    const { tracks } = get();
    // The issue may point at a track, an image file, or an album directory.
    const target =
      tracks.find((t) => t.devicePath === devicePath) ??
      tracks.find((t) => t.dirPath === devicePath) ??
      tracks.find(
        (t) => t.dirPath === devicePath.slice(0, devicePath.lastIndexOf("/")),
      );
    if (!target) {
      set({
        notice: {
          kind: "info",
          text: `Could not find ${devicePath} in the library view.`,
        },
      });
      return;
    }
    set((s) => ({ focusTrack: target.devicePath, focusNonce: s.focusNonce + 1 }));
  },

  ejectDevice: async () => {
    const { stagedJobs, draft, device } = get();
    if (!device) return;
    if (stagedJobs.length > 0 || (draft.dirty && draft.entries.length > 0)) {
      set({
        notice: {
          kind: "error",
          text: "You have staged changes. Save or discard them before ejecting.",
        },
      });
      return;
    }
    set({ ejecting: true });
    try {
      await api.ejectDevice();
      set({
        device: null,
        tracks: [],
        playlists: [],
        draft: { ...emptyDraft },
        playlistOpen: false,
        issues: [],
        suggestions: [],
        checkupRan: false,
        renamesRan: false,
        artCache: {},
        focusTrack: null,
        notice: {
          kind: "success",
          text: `${device.name} ejected — safe to unplug.`,
        },
      });
    } catch (err) {
      set({ notice: { kind: "error", text: `Eject failed: ${err}` } });
    } finally {
      set({ ejecting: false });
    }
  },

  openSettings: async () => {
    try {
      const settings = await api.readSettings();
      set({ settings, settingsOpen: true });
    } catch (err) {
      set({ notice: { kind: "error", text: `Could not read settings: ${err}` } });
    }
  },

  closeSettings: () => set({ settingsOpen: false }),

  openEq: async () => {
    try {
      const settings = await api.readSettings();
      set({ settings, eqOpen: true });
    } catch (err) {
      set({ notice: { kind: "error", text: `Could not read settings: ${err}` } });
    }
  },

  closeEq: () => set({ eqOpen: false }),

  saveSettings: async (updates) => {
    await api.writeSettings(updates);
    const settings = await api.readSettings();
    set({
      settings,
      settingsOpen: false,
      eqOpen: false,
      notice: {
        kind: "success",
        text: "Settings saved to the player. They take effect after it reboots.",
      },
    });
  },

  loadBackupPrefs: async () => {
    try {
      set({ backupPrefs: await api.getBackupPrefs() });
    } catch {
      // Defaults are fine if the prefs file is unreadable.
    }
  },

  openBackup: () => set({ backupOpen: true }),
  closeBackup: () => set({ backupOpen: false }),

  saveBackupPrefs: async (prefs) => {
    await api.setBackupPrefs(prefs);
    set({ backupPrefs: prefs });
  },

  setAutoBackup: async (auto) => {
    const prefs = get().backupPrefs;
    if (!prefs) return;
    if (auto && !prefs.destDir) {
      // Can't auto-backup without a destination; send the user to the menu.
      set({
        backupOpen: true,
        notice: { kind: "info", text: "Choose a backup folder first." },
      });
      return;
    }
    await get().saveBackupPrefs({ ...prefs, auto });
  },

  runBackup: async () => {
    set({ backupRunning: true, backupProgress: null });
    try {
      const summary = await api.runBackup();
      set({
        notice: {
          kind: "success",
          text: `Backed up ${summary.filesCopied} file${summary.filesCopied === 1 ? "" : "s"} to ${summary.backupDir}.`,
        },
      });
    } catch (err) {
      set({ notice: { kind: "error", text: `Backup failed: ${err}` } });
    } finally {
      set({ backupRunning: false, backupProgress: null });
    }
  },

  restoreBackup: async (backupDir) => {
    set({ backupRunning: true, backupProgress: null });
    try {
      const restored = await api.restoreBackup(backupDir);
      set({
        backupOpen: false,
        notice: {
          kind: "success",
          text: `Restored ${restored} file${restored === 1 ? "" : "s"} from the backup.`,
        },
      });
      await get().refreshLibrary();
      set({ artCache: {} });
    } catch (err) {
      set({ notice: { kind: "error", text: `Restore failed: ${err}` } });
    } finally {
      set({ backupRunning: false, backupProgress: null });
    }
  },

  setBackupProgress: (backupProgress) => set({ backupProgress }),

  setRightPane: (rightPane) => set({ rightPane }),
  setNotice: (notice) => set({ notice }),
  setCommitProgress: (commitProgress) => set({ commitProgress }),
  setScanProgress: (scanProgress) => set({ scanProgress }),
}));

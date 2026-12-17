import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { useStore } from "./shared/store";
import type {
  BackupProgress,
  CommitProgress,
  ScanProgress,
} from "./shared/types";
import { DeviceBar } from "./features/device/DeviceBar";
import { LibraryBrowser } from "./features/library/LibraryBrowser";
import { PlaylistEditor } from "./features/playlist/PlaylistEditor";
import { CheckupPanel } from "./features/validation/CheckupPanel";
import { RenamesPanel } from "./features/validation/RenamesPanel";
import { ArtworkPanel } from "./features/validation/ArtworkPanel";
import { SettingsPanel } from "./features/device/SettingsPanel";
import { EqPanel } from "./features/device/EqPanel";
import { BackupPanel } from "./features/device/BackupPanel";
import { StagingBar } from "./features/staging/StagingBar";
import "./App.css";

const MOUNT_POLL_MS = 4000;

export default function App() {
  const refreshMounts = useStore((s) => s.refreshMounts);
  const setCommitProgress = useStore((s) => s.setCommitProgress);
  const rightPane = useStore((s) => s.rightPane);
  const setRightPane = useStore((s) => s.setRightPane);
  const device = useStore((s) => s.device);
  const settingsOpen = useStore((s) => s.settingsOpen);
  const eqOpen = useStore((s) => s.eqOpen);
  const backupOpen = useStore((s) => s.backupOpen);
  const loadBackupPrefs = useStore((s) => s.loadBackupPrefs);
  const setBackupProgress = useStore((s) => s.setBackupProgress);
  const setScanProgress = useStore((s) => s.setScanProgress);

  useEffect(() => {
    refreshMounts();
    loadBackupPrefs();
    const interval = setInterval(refreshMounts, MOUNT_POLL_MS);
    return () => clearInterval(interval);
  }, [refreshMounts, loadBackupPrefs]);

  useEffect(() => {
    const unlistenCommit = listen<CommitProgress>(
      "staging://progress",
      (event) => setCommitProgress(event.payload),
    );
    const unlistenBackup = listen<BackupProgress>(
      "backup://progress",
      (event) => setBackupProgress(event.payload),
    );
    const unlistenScan = listen<ScanProgress>("library://progress", (event) =>
      setScanProgress(event.payload),
    );
    return () => {
      unlistenCommit.then((fn) => fn());
      unlistenBackup.then((fn) => fn());
      unlistenScan.then((fn) => fn());
    };
  }, [setCommitProgress, setBackupProgress, setScanProgress]);

  return (
    <div className="app">
      <DeviceBar />
      <main className="workspace">
        <LibraryBrowser />
        <div className="right-pane">
          <nav className="pane-tabs" aria-label="Right pane">
            <button
              className={rightPane === "playlist" ? "active" : ""}
              onClick={() => setRightPane("playlist")}
            >
              Playlist
            </button>
            <button
              className={rightPane === "checkup" ? "active" : ""}
              onClick={() => setRightPane("checkup")}
              disabled={!device}
            >
              Checkup
            </button>
            <button
              className={rightPane === "renames" ? "active" : ""}
              onClick={() => setRightPane("renames")}
              disabled={!device}
            >
              Renames
            </button>
            <button
              className={rightPane === "artwork" ? "active" : ""}
              onClick={() => setRightPane("artwork")}
              disabled={!device}
            >
              Artwork
            </button>
          </nav>
          {/* Tabs stay fixed; only the panel below scrolls. */}
          <div className="pane-content">
            {rightPane === "playlist" && <PlaylistEditor />}
            {rightPane === "checkup" && <CheckupPanel />}
            {rightPane === "renames" && <RenamesPanel />}
            {rightPane === "artwork" && <ArtworkPanel />}
          </div>
        </div>
      </main>
      <StagingBar />
      {settingsOpen && <SettingsPanel />}
      {eqOpen && <EqPanel />}
      {backupOpen && <BackupPanel />}
    </div>
  );
}

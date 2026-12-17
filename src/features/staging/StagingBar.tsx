import { useState } from "react";
import { useStore, draftTargetPath } from "../../shared/store";
import { jobLabel } from "../../shared/types";
import { formatBytes } from "../../shared/format";

/** Bottom status bar, classic-iTunes style: stats center, actions right. */
export function StagingBar() {
  const stagedJobs = useStore((s) => s.stagedJobs);
  const draft = useStore((s) => s.draft);
  const committing = useStore((s) => s.committing);
  const saveAll = useStore((s) => s.saveAll);
  const discardAll = useStore((s) => s.discardAll);
  const unstageJob = useStore((s) => s.unstageJob);
  const notice = useStore((s) => s.notice);
  const setNotice = useStore((s) => s.setNotice);
  const tracks = useStore((s) => s.tracks);
  const device = useStore((s) => s.device);
  const backupPrefs = useStore((s) => s.backupPrefs);
  const setAutoBackup = useStore((s) => s.setAutoBackup);
  const backupRunning = useStore((s) => s.backupRunning);

  const [expanded, setExpanded] = useState(false);

  const playlistPending = draft.dirty && draft.entries.length > 0;
  const totalPending = stagedJobs.length + (playlistPending ? 1 : 0);

  return (
    <footer className="staging-bar">
      {notice && (
        <div className={`notice ${notice.kind}`} role="status">
          <span>{notice.text}</span>
          <button className="btn tiny subtle" onClick={() => setNotice(null)}>
            Dismiss
          </button>
        </div>
      )}

      {expanded && totalPending > 0 && (
        <div className="staged-list">
          {stagedJobs.map((job, index) => (
            <div key={index} className="staged-item">
              <span>{jobLabel(job)}</span>
              <button
                className="btn tiny subtle"
                onClick={() => unstageJob(index)}
                disabled={committing}
              >
                Undo
              </button>
            </div>
          ))}
          {playlistPending && (
            <div className="staged-item">
              <span>
                Save playlist {draftTargetPath(draft)} ({draft.entries.length}{" "}
                tracks)
              </span>
              <span className="hint">edit in Playlist pane</span>
            </div>
          )}
        </div>
      )}

      <div className="staging-controls">
        <button
          className="staged-summary"
          onClick={() => setExpanded((e) => !e)}
          disabled={totalPending === 0}
        >
          {totalPending === 0
            ? "No staged changes"
            : `${totalPending} staged change${totalPending === 1 ? "" : "s"} ${expanded ? "▾" : "▸"}`}
        </button>

        <span className="status-stats">
          {device
            ? `${tracks.length} songs · ${formatBytes(device.freeBytes)} free`
            : ""}
          {device && backupPrefs && (
            <label className="auto-backup-toggle" title="Back up automatically after each save">
              <input
                type="checkbox"
                checked={backupPrefs.auto}
                disabled={backupRunning || committing}
                onChange={(e) => setAutoBackup(e.target.checked)}
              />
              Auto-backup
            </label>
          )}
        </span>

        <div className="staging-buttons">
          <button
            className="btn"
            onClick={discardAll}
            disabled={totalPending === 0 || committing}
          >
            Discard
          </button>
          <button
            className="btn primary"
            onClick={saveAll}
            disabled={totalPending === 0 || committing}
          >
            {committing ? "Saving…" : "Save to player"}
          </button>
        </div>
      </div>
    </footer>
  );
}

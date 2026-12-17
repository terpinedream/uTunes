import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { useStore } from "../../shared/store";
import type { BackupPrefs } from "../../shared/types";

/** Modal menu for device backups: destination, what to include, automatic
 * backups, run now, and restore. */
export function BackupPanel() {
  const backupPrefs = useStore((s) => s.backupPrefs);
  const closeBackup = useStore((s) => s.closeBackup);
  const saveBackupPrefs = useStore((s) => s.saveBackupPrefs);
  const runBackup = useStore((s) => s.runBackup);
  const restoreBackup = useStore((s) => s.restoreBackup);
  const backupRunning = useStore((s) => s.backupRunning);
  const backupProgress = useStore((s) => s.backupProgress);
  const setNotice = useStore((s) => s.setNotice);

  const [draft, setDraft] = useState<BackupPrefs | null>(backupPrefs);
  const [restoreDir, setRestoreDir] = useState<string | null>(null);

  useEffect(() => {
    setDraft(backupPrefs);
  }, [backupPrefs]);

  if (!draft) return null;

  const nothingSelected =
    !draft.includeSettings && !draft.includeMusic && !draft.includePlaylists;

  function update(patch: Partial<BackupPrefs>) {
    setDraft((d) => (d ? { ...d, ...patch } : d));
  }

  async function chooseDest() {
    const picked = await open({
      directory: true,
      title: "Choose a folder for backups",
      defaultPath: draft?.destDir || undefined,
    });
    if (typeof picked === "string") update({ destDir: picked });
  }

  async function persist(): Promise<boolean> {
    if (!draft) return false;
    try {
      await saveBackupPrefs(draft);
      return true;
    } catch (err) {
      setNotice({ kind: "error", text: `Could not save backup options: ${err}` });
      return false;
    }
  }

  async function saveAndClose() {
    if (await persist()) closeBackup();
  }

  async function backUpNow() {
    if (!draft?.destDir) {
      setNotice({ kind: "error", text: "Choose a backup folder first." });
      return;
    }
    if (await persist()) await runBackup();
  }

  async function pickRestore() {
    const picked = await open({
      directory: true,
      title: "Choose a backup to restore",
      defaultPath: draft?.destDir || undefined,
    });
    if (typeof picked === "string") setRestoreDir(picked);
  }

  return (
    <div className="modal-backdrop" onClick={closeBackup}>
      <div
        className="modal backup-modal"
        role="dialog"
        aria-label="Backups"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="pane-header">
          <h2>Backups</h2>
        </div>

        <div className="backup-dest">
          <span className="settings-key">Backup folder</span>
          <span className="backup-dest-value">
            <code>{draft.destDir || "not set"}</code>
            <button className="btn tiny" onClick={chooseDest} disabled={backupRunning}>
              Choose…
            </button>
          </span>
        </div>

        <fieldset className="backup-options" disabled={backupRunning}>
          <legend>What to back up</legend>
          <label>
            <input
              type="checkbox"
              checked={draft.includeSettings}
              onChange={(e) => update({ includeSettings: e.target.checked })}
            />
            Settings (config.cfg)
          </label>
          <label>
            <input
              type="checkbox"
              checked={draft.includeMusic}
              onChange={(e) => update({ includeMusic: e.target.checked })}
            />
            Music
          </label>
          <label>
            <input
              type="checkbox"
              checked={draft.includePlaylists}
              onChange={(e) => update({ includePlaylists: e.target.checked })}
            />
            Playlists
          </label>
        </fieldset>

        <label className="backup-auto">
          <input
            type="checkbox"
            checked={draft.auto}
            disabled={backupRunning}
            onChange={(e) => update({ auto: e.target.checked })}
          />
          Back up automatically after each save to the player
        </label>

        {backupRunning && (
          <div className="backup-progress">
            <progress
              max={backupProgress?.total ?? 1}
              value={backupProgress ? backupProgress.done + 1 : 0}
            />
            <span>
              {backupProgress
                ? `${backupProgress.done + 1}/${backupProgress.total} — ${backupProgress.label}`
                : "Preparing…"}
            </span>
          </div>
        )}

        {restoreDir && !backupRunning && (
          <div className="restore-confirm">
            <p>
              Restore <code>{restoreDir}</code>? Files on the player will be
              overwritten.
            </p>
            <div className="modal-actions">
              <button className="btn" onClick={() => setRestoreDir(null)}>
                Cancel
              </button>
              <button
                className="btn primary"
                onClick={() => {
                  const dir = restoreDir;
                  setRestoreDir(null);
                  restoreBackup(dir);
                }}
              >
                Restore
              </button>
            </div>
          </div>
        )}

        <div className="modal-actions backup-actions">
          <button className="btn" onClick={pickRestore} disabled={backupRunning}>
            Restore from backup…
          </button>
          <span className="modal-actions-spacer" />
          <button className="btn" onClick={saveAndClose} disabled={backupRunning}>
            Save &amp; Close
          </button>
          <button
            className="btn primary"
            onClick={backUpNow}
            disabled={backupRunning || nothingSelected || !draft.destDir}
          >
            {backupRunning ? "Backing up…" : "Back Up Now"}
          </button>
        </div>
      </div>
    </div>
  );
}

import { open } from "@tauri-apps/plugin-dialog";
import { useStore } from "../../shared/store";
import { formatBytes } from "../../shared/format";

/** Classic-iTunes-style top chrome: brand left, LCD display center,
 * device buttons right. */
export function DeviceBar() {
  const device = useStore((s) => s.device);
  const mounts = useStore((s) => s.mounts);
  const tracks = useStore((s) => s.tracks);
  const scanning = useStore((s) => s.scanning);
  const committing = useStore((s) => s.committing);
  const commitProgress = useStore((s) => s.commitProgress);
  const selectDevice = useStore((s) => s.selectDevice);
  const setNotice = useStore((s) => s.setNotice);
  const ejectDevice = useStore((s) => s.ejectDevice);
  const ejecting = useStore((s) => s.ejecting);
  const openSettings = useStore((s) => s.openSettings);
  const openEq = useStore((s) => s.openEq);
  const openBackup = useStore((s) => s.openBackup);
  const backupRunning = useStore((s) => s.backupRunning);
  const backupProgress = useStore((s) => s.backupProgress);
  const scanProgress = useStore((s) => s.scanProgress);

  const rockboxMounts = mounts.filter((m) => m.isRockbox);

  async function chooseFolder() {
    const root = await open({
      directory: true,
      title: "Select your Rockbox player's mount point",
    });
    if (typeof root !== "string") return;
    try {
      await selectDevice(root);
    } catch (err) {
      setNotice({ kind: "error", text: String(err) });
    }
  }

  let lcdTitle: string;
  let lcdDetail: string;
  if (backupRunning) {
    lcdTitle = "Backing up…";
    lcdDetail = backupProgress
      ? `${backupProgress.done + 1} of ${backupProgress.total}: ${backupProgress.label}`
      : "Preparing…";
  } else if (committing) {
    lcdTitle = "Saving to player…";
    lcdDetail = commitProgress
      ? `${commitProgress.index + 1} of ${commitProgress.total}: ${commitProgress.label}`
      : "Preparing…";
  } else if (!device) {
    lcdTitle = "No player connected";
    lcdDetail =
      rockboxMounts.length > 0
        ? "Player detected — choose it on the right"
        : "Plug in a player or choose its folder";
  } else if (scanning) {
    lcdTitle = device.name;
    lcdDetail = scanProgress
      ? `Reading songs… ${scanProgress.scanned} of ${scanProgress.total}`
      : "Scanning…";
  } else {
    lcdTitle = device.name;
    lcdDetail = `${device.target ?? "unknown target"} · ${tracks.length} songs · ${formatBytes(device.freeBytes)} free`;
  }

  return (
    <header className="device-bar">
      <div className="brand" title={device?.version ? `Rockbox ${device.version}` : undefined}>
        <span className="brand-note">♫</span>
        <span className="brand-mark">uTunes</span>
      </div>

      <div className="lcd" role="status">
        {(committing || backupRunning || scanning) && (
          <span className="lcd-spinner" aria-hidden="true" />
        )}
        <div className="lcd-text">
          <span className="lcd-title">{lcdTitle}</span>
          <span className="lcd-detail">{lcdDetail}</span>
          {committing && !backupRunning && (
            <progress
              className="lcd-progress"
              max={commitProgress?.total ?? 1}
              value={commitProgress ? commitProgress.index + 1 : 0}
            />
          )}
          {backupRunning && (
            <progress
              className="lcd-progress"
              max={backupProgress?.total ?? 1}
              value={backupProgress ? backupProgress.done + 1 : 0}
            />
          )}
          {scanning && scanProgress && !committing && !backupRunning && (
            <progress
              className="lcd-progress"
              max={scanProgress.total}
              value={scanProgress.scanned}
            />
          )}
        </div>
      </div>

      <div className="device-actions">
        {rockboxMounts
          .filter((m) => m.path !== device?.root)
          .map((m) => (
            <button
              key={m.path}
              className="btn"
              onClick={() =>
                selectDevice(m.path).catch((e) =>
                  setNotice({ kind: "error", text: String(e) }),
                )
              }
            >
              Use {m.device?.name ?? m.path}
            </button>
          ))}
        <button className="btn" onClick={chooseFolder}>
          Choose folder…
        </button>
        {device && (
          <>
            <button
              className="btn icon-btn"
              onClick={openEq}
              disabled={committing || ejecting}
              title="Equalizer"
              aria-label="Equalizer"
            >
              <EqIcon />
            </button>
            <button
              className="btn icon-btn"
              onClick={openSettings}
              disabled={committing || ejecting}
              title="Settings"
              aria-label="Settings"
            >
              <GearIcon />
            </button>
            <button
              className="btn"
              onClick={openBackup}
              disabled={committing || ejecting || backupRunning}
              title="Back up or restore the player"
            >
              Backups
            </button>
            <button
              className="btn"
              onClick={ejectDevice}
              disabled={committing || ejecting}
              title="Safely unmount the player"
            >
              {ejecting ? "Ejecting…" : "⏏ Eject"}
            </button>
          </>
        )}
      </div>
    </header>
  );
}

/** Three vertical sliders, like a mixer/EQ. */
function EqIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 14 14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <line x1="3" y1="1.5" x2="3" y2="12.5" />
      <line x1="7" y1="1.5" x2="7" y2="12.5" />
      <line x1="11" y1="1.5" x2="11" y2="12.5" />
      <circle cx="3" cy="9.5" r="1.8" fill="currentColor" stroke="none" />
      <circle cx="7" cy="4.5" r="1.8" fill="currentColor" stroke="none" />
      <circle cx="11" cy="7.5" r="1.8" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Simple gear: hub plus eight spokes. */
function GearIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 14 14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle cx="7" cy="7" r="2.4" />
      <line x1="7" y1="0.9" x2="7" y2="2.9" />
      <line x1="7" y1="11.1" x2="7" y2="13.1" />
      <line x1="0.9" y1="7" x2="2.9" y2="7" />
      <line x1="11.1" y1="7" x2="13.1" y2="7" />
      <line x1="2.7" y1="2.7" x2="4.1" y2="4.1" />
      <line x1="9.9" y1="9.9" x2="11.3" y2="11.3" />
      <line x1="2.7" y1="11.3" x2="4.1" y2="9.9" />
      <line x1="9.9" y1="4.1" x2="11.3" y2="2.7" />
    </svg>
  );
}

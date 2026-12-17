import { useMemo, useState } from "react";
import { useStore } from "../../shared/store";

export function RenamesPanel() {
  const suggestions = useStore((s) => s.suggestions);
  const renamesRan = useStore((s) => s.renamesRan);
  const refreshSuggestions = useStore((s) => s.refreshSuggestions);
  const keepTrackNumbers = useStore((s) => s.keepTrackNumbers);
  const setKeepTrackNumbers = useStore((s) => s.setKeepTrackNumbers);
  const stageJob = useStore((s) => s.stageJob);
  const stagedJobs = useStore((s) => s.stagedJobs);
  const tracks = useStore((s) => s.tracks);
  const jumpToIssuePath = useStore((s) => s.jumpToIssuePath);

  const [running, setRunning] = useState(false);
  const [checked, setChecked] = useState<Set<string>>(new Set());

  const alreadyStaged = useMemo(
    () =>
      new Set(
        stagedJobs
          .filter((j) => j.type === "rename")
          .map((j) => (j.type === "rename" ? j.from : "")),
      ),
    [stagedJobs],
  );

  const pending = suggestions.filter((s) => !alreadyStaged.has(s.devicePath));
  const allSelected = pending.length > 0 && checked.size >= pending.length;

  async function run() {
    setRunning(true);
    try {
      await refreshSuggestions();
      setChecked(new Set());
    } finally {
      setRunning(false);
    }
  }

  function toggleAll() {
    setChecked(
      allSelected ? new Set() : new Set(pending.map((s) => s.devicePath)),
    );
  }

  function toggleOne(devicePath: string) {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(devicePath)) next.delete(devicePath);
      else next.add(devicePath);
      return next;
    });
  }

  function stageChecked() {
    for (const suggestion of pending) {
      if (checked.has(suggestion.devicePath)) {
        stageJob({
          type: "rename",
          from: suggestion.devicePath,
          newName: suggestion.newName,
        });
      }
    }
    setChecked(new Set());
  }

  return (
    <section className="renames">
      <div className="pane-header">
        <h2>Renames</h2>
        <button className="btn" onClick={run} disabled={running || tracks.length === 0}>
          {running ? "Scanning…" : renamesRan ? "Re-scan" : "Find renames"}
        </button>
      </div>

      {!renamesRan && (
        <p className="hint">
          Finds songs whose filenames repeat the artist or album name and
          suggests shorter ones.
        </p>
      )}

      {renamesRan && (
        <>
          <label className="keep-numbers">
            <input
              type="checkbox"
              checked={keepTrackNumbers}
              onChange={(e) => setKeepTrackNumbers(e.target.checked)}
            />
            Keep / add track numbers (e.g. “07 Cody Freestyle.flac”)
          </label>

          {pending.length === 0 ? (
            <p className="hint">No redundant filename prefixes detected.</p>
          ) : (
            <>
              <div className="rename-actions top">
                <button className="btn subtle" onClick={toggleAll}>
                  {allSelected ? "Select none" : "Select all"}
                </button>
                <button
                  className="btn"
                  disabled={checked.size === 0}
                  onClick={stageChecked}
                >
                  Stage {checked.size || ""} rename
                  {checked.size === 1 ? "" : "s"}
                </button>
              </div>
              <ul className="rename-list">
                {pending.map((s) => (
                  <li key={s.devicePath}>
                    <input
                      type="checkbox"
                      checked={checked.has(s.devicePath)}
                      onChange={() => toggleOne(s.devicePath)}
                    />
                    <button
                      className="rename-body"
                      title="Show this file in the library"
                      onClick={() => jumpToIssuePath(s.devicePath)}
                    >
                      <span className="rename-change">
                        {s.oldName} <span className="arrow">→</span> {s.newName}
                      </span>
                      <span className="issue-message">{s.reason}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  );
}

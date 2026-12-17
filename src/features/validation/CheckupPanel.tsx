import { useState } from "react";
import { useStore } from "../../shared/store";

export function CheckupPanel() {
  const issues = useStore((s) => s.issues);
  const checkupRan = useStore((s) => s.checkupRan);
  const runCheckup = useStore((s) => s.runCheckup);
  const jumpToIssuePath = useStore((s) => s.jumpToIssuePath);
  const tracks = useStore((s) => s.tracks);

  const [running, setRunning] = useState(false);

  const errors = issues.filter((i) => i.severity === "error");
  const warnings = issues.filter((i) => i.severity === "warning");

  async function run() {
    setRunning(true);
    try {
      await runCheckup();
    } finally {
      setRunning(false);
    }
  }

  return (
    <section className="checkup">
      <div className="pane-header">
        <h2>Checkup</h2>
        <button className="btn" onClick={run} disabled={running || tracks.length === 0}>
          {running ? "Checking…" : checkupRan ? "Re-run checkup" : "Run checkup"}
        </button>
      </div>

      {!checkupRan && (
        <p className="hint">
          Checks your music for album art and tags that won’t display on the
          player.
        </p>
      )}

      {checkupRan && (
        <>
          <h3>
            Compatibility issues{" "}
            <span className="count">
              {errors.length} errors · {warnings.length} warnings
            </span>
          </h3>
          {issues.length === 0 && <p className="hint">No problems found.</p>}
          <ul className="issue-list">
            {issues.map((issue, i) => (
              <li key={`${issue.devicePath}-${issue.code}-${i}`}>
                <button
                  className={`issue-button ${issue.severity}`}
                  title="Show this file in the library"
                  onClick={() => jumpToIssuePath(issue.devicePath)}
                >
                  <span className={`severity-tag ${issue.severity}`}>
                    {issue.severity}
                  </span>
                  <span className="issue-body">
                    <span className="issue-path">{issue.devicePath}</span>
                    <span className="issue-message">{issue.message}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

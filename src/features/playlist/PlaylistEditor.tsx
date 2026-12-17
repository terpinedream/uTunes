import { useState } from "react";
import { useStore, draftTargetPath } from "../../shared/store";
import { formatDuration } from "../../shared/format";

export function PlaylistEditor() {
  const playlistOpen = useStore((s) => s.playlistOpen);
  return playlistOpen ? <PlaylistDetail /> : <PlaylistList />;
}

/** The main playlist screen: every playlist on the player, click to open. */
function PlaylistList() {
  const playlists = useStore((s) => s.playlists);
  const openPlaylist = useStore((s) => s.openPlaylist);
  const setNotice = useStore((s) => s.setNotice);

  return (
    <section className="playlist-editor">
      <div className="pane-header">
        <h2>
          Playlists <span className="count">{playlists.length}</span>
        </h2>
        <button className="btn" onClick={() => openPlaylist(null)}>
          New playlist
        </button>
      </div>

      {playlists.length === 0 ? (
        <p className="hint">
          No playlists yet. Press “New playlist” to start one.
        </p>
      ) : (
        <ul className="playlist-list">
          {playlists.map((p) => (
            <li key={p.devicePath}>
              <button
                className="playlist-list-row"
                onClick={() =>
                  openPlaylist(p).catch((err) =>
                    setNotice({ kind: "error", text: String(err) }),
                  )
                }
              >
                <span className="playlist-list-name">{p.name}</span>
                <span className="playlist-list-count">
                  {p.entryCount} song{p.entryCount === 1 ? "" : "s"}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Editor for the open playlist, with a way back to the list. */
function PlaylistDetail() {
  const draft = useStore((s) => s.draft);
  const closePlaylist = useStore((s) => s.closePlaylist);
  const setDraftName = useStore((s) => s.setDraftName);
  const removePlaylistEntry = useStore((s) => s.removePlaylistEntry);
  const movePlaylistEntry = useStore((s) => s.movePlaylistEntry);
  const renamePlaylist = useStore((s) => s.renamePlaylist);
  const deletePlaylist = useStore((s) => s.deletePlaylist);

  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState("");

  function startRename() {
    setRenameValue(draft.name);
    setRenaming(true);
  }

  function submitRename() {
    setRenaming(false);
    if (renameValue.trim()) renamePlaylist(renameValue);
  }

  return (
    <section className="playlist-editor">
      <div className="pane-header">
        <button
          className="btn tiny subtle"
          title="Back to all playlists"
          onClick={closePlaylist}
        >
          ‹ Playlists
        </button>
        <h2 className="playlist-title">{draft.name}</h2>
        {draft.devicePath && !renaming && (
          <div className="playlist-actions">
            <button
              className="btn tiny subtle"
              title="Rename this playlist"
              onClick={startRename}
            >
              Rename
            </button>
            <button
              className="btn tiny subtle danger"
              title="Stage deletion of this playlist"
              onClick={deletePlaylist}
            >
              Delete
            </button>
          </div>
        )}
      </div>

      {renaming && (
        <div className="playlist-rename">
          <input
            autoFocus
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") submitRename();
              if (e.key === "Escape") setRenaming(false);
            }}
            placeholder="New name"
          />
          <button className="btn tiny" onClick={submitRename}>
            OK
          </button>
          <button className="btn tiny subtle" onClick={() => setRenaming(false)}>
            Cancel
          </button>
        </div>
      )}

      {!draft.devicePath && (
        <label className="playlist-name">
          Name
          <input
            value={draft.name}
            onChange={(e) => setDraftName(e.target.value)}
            placeholder="Road Trip"
          />
        </label>
      )}

      <p className="hint">
        Saves to <code>{draftTargetPath(draft)}</code>
        {draft.dirty && <em> — unsaved changes</em>}
      </p>

      {draft.entries.length === 0 ? (
        <p className="hint">Tick songs in the Music list to add them here.</p>
      ) : (
        <ol className="playlist-entries">
          {draft.entries.map((entry, index) => (
            <li key={`${entry.path}-${index}`}>
              <div className="entry-main">
                <span className="track-title">
                  {entry.title ?? entry.path.split("/").pop()}
                </span>
                <span className="track-sub">{entry.path}</span>
              </div>
              <span className="track-duration">
                {formatDuration(entry.durationSecs)}
              </span>
              <div className="entry-actions">
                <button
                  className="btn tiny subtle"
                  disabled={index === 0}
                  onClick={() => movePlaylistEntry(index, -1)}
                  title="Move up"
                >
                  ↑
                </button>
                <button
                  className="btn tiny subtle"
                  disabled={index === draft.entries.length - 1}
                  onClick={() => movePlaylistEntry(index, 1)}
                  title="Move down"
                >
                  ↓
                </button>
                <button
                  className="btn tiny subtle danger"
                  onClick={() => removePlaylistEntry(index)}
                  title="Remove from playlist"
                >
                  ✕
                </button>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { useStore } from "../../shared/store";
import { formatDuration } from "../../shared/format";
import type { Track } from "../../shared/types";
import { AUDIO_EXTENSIONS } from "../../shared/audio";

interface AlbumGroup {
  dirPath: string;
  label: string;
  tracks: Track[];
}

function groupByDir(tracks: Track[]): AlbumGroup[] {
  const groups = new Map<string, Track[]>();
  for (const track of tracks) {
    const list = groups.get(track.dirPath) ?? [];
    list.push(track);
    groups.set(track.dirPath, list);
  }
  return [...groups.entries()].map(([dirPath, groupTracks]) => ({
    dirPath,
    label: dirPath.replace(/^\/Music\/?/, "") || "Music",
    tracks: groupTracks,
  }));
}

/** Map a picked host directory back to a device-absolute path. */
function hostDirToDevicePath(hostDir: string, deviceRoot: string): string | null {
  const root = deviceRoot.replace(/\/+$/, "");
  if (hostDir !== root && !hostDir.startsWith(root + "/")) return null;
  const rel = hostDir.slice(root.length).replace(/\\/g, "/");
  return rel === "" ? "/" : rel;
}

export function LibraryBrowser() {
  const tracks = useStore((s) => s.tracks);
  const scanning = useStore((s) => s.scanning);
  const device = useStore((s) => s.device);
  const draft = useStore((s) => s.draft);
  const playlistOpen = useStore((s) => s.playlistOpen);
  const togglePlaylistTrack = useStore((s) => s.togglePlaylistTrack);
  const setAlbumInPlaylist = useStore((s) => s.setAlbumInPlaylist);
  const stagedJobs = useStore((s) => s.stagedJobs);
  const stageJob = useStore((s) => s.stageJob);
  const setNotice = useStore((s) => s.setNotice);
  const artCache = useStore((s) => s.artCache);
  const loadArt = useStore((s) => s.loadArt);
  const focusTrack = useStore((s) => s.focusTrack);
  const focusNonce = useStore((s) => s.focusNonce);

  const [filter, setFilter] = useState("");
  const [viewMode, setViewMode] = useState<"list" | "albums">("list");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [flashPath, setFlashPath] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const inPlaylist = useMemo(
    () => new Set(draft.entries.map((e) => e.path)),
    [draft.entries],
  );
  const pendingDelete = useMemo(
    () =>
      new Set(
        stagedJobs
          .filter((j) => j.type === "delete")
          .map((j) => (j.type === "delete" ? j.path : "")),
      ),
    [stagedJobs],
  );

  const groups = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const visible = q
      ? tracks.filter((t) =>
          [t.fileName, t.title, t.artist, t.album]
            .filter(Boolean)
            .some((v) => v!.toLowerCase().includes(q)),
        )
      : tracks;
    return groupByDir(visible);
  }, [tracks, filter]);

  // Fetch album art for visible groups (cached per directory).
  useEffect(() => {
    for (const group of groups) {
      if (viewMode === "albums" || !collapsed.has(group.dirPath)) {
        loadArt(group.dirPath);
      }
    }
  }, [groups, collapsed, viewMode, loadArt]);

  // Jump-to-track requests from the Checkup / Renames panels.
  useEffect(() => {
    if (!focusTrack || focusNonce === 0) return;
    setFilter("");
    const dir = focusTrack.slice(0, focusTrack.lastIndexOf("/"));
    setCollapsed((prev) => {
      if (!prev.has(dir)) return prev;
      const next = new Set(prev);
      next.delete(dir);
      return next;
    });
    // Wait for the row to exist after filter/collapse updates.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const el = listRef.current?.querySelector(
          `[data-path="${CSS.escape(focusTrack)}"]`,
        );
        el?.scrollIntoView({ block: "center", behavior: "smooth" });
        setFlashPath(focusTrack);
        setTimeout(() => setFlashPath(null), 2000);
      });
    });
  }, [focusNonce, focusTrack]);

  async function addFiles() {
    const picked = await open({
      multiple: true,
      title: "Add songs to Music/",
      filters: [{ name: "Audio", extensions: AUDIO_EXTENSIONS }],
    });
    if (!picked) return;
    const files = Array.isArray(picked) ? picked : [picked];
    for (const srcHost of files) {
      stageJob({ type: "copyIn", srcHost, destDir: "/Music" });
    }
  }

  async function stageMove(track: Track) {
    if (!device) return;
    const picked = await open({
      directory: true,
      defaultPath: device.root,
      title: `Move "${track.fileName}" to…`,
    });
    if (typeof picked !== "string") return;
    const destDir = hostDirToDevicePath(picked, device.root);
    if (destDir === null) {
      setNotice({
        kind: "error",
        text: "Pick a folder on the player itself — the destination must be inside the device.",
      });
      return;
    }
    if (destDir === "/.rockbox" || destDir.startsWith("/.rockbox/")) {
      setNotice({
        kind: "error",
        text: "The .rockbox firmware folder can't be used as a music destination.",
      });
      return;
    }
    if (destDir === track.dirPath) return; // no-op move
    stageJob({ type: "move", from: track.devicePath, destDir });
  }

  function toggleCollapsed(dir: string) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(dir)) next.delete(dir);
      else next.add(dir);
      return next;
    });
  }

  if (!device) {
    return (
      <section className="library empty-state">
        <p>Connect a Rockbox player to browse its music.</p>
      </section>
    );
  }

  return (
    <section className="library">
      <div className="pane-header">
        <h2>
          Music <span className="count">{tracks.length} songs</span>
        </h2>
        <div className="library-tools">
          <div className="view-toggle" role="group" aria-label="View mode">
            <button
              className={viewMode === "list" ? "active" : ""}
              title="List view"
              onClick={() => setViewMode("list")}
            >
              List
            </button>
            <button
              className={viewMode === "albums" ? "active" : ""}
              title="Album view"
              onClick={() => setViewMode("albums")}
            >
              Albums
            </button>
          </div>
          <input
            type="search"
            placeholder="Search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <button className="btn" onClick={addFiles}>
            Add files…
          </button>
        </div>
      </div>

      {scanning && <p className="hint">Scanning…</p>}
      {!scanning && tracks.length === 0 && (
        <p className="hint">No songs yet. Use “Add files…” to copy some over.</p>
      )}

      {viewMode === "list" && (
        <div className="track-header-row">
          <span className="col-check" />
          <span className="col-art" />
          <span className="col-name">Name</span>
          <span className="col-time">Time</span>
          <span className="col-artist">Artist</span>
          <span className="col-actions" />
        </div>
      )}

      <div
        className={viewMode === "list" ? "track-groups" : "album-cards"}
        ref={listRef}
      >
        {viewMode === "list" &&
          groups.map((group) => {
          const art = artCache[group.dirPath];
          const selectable = group.tracks.filter(
            (t) => !pendingDelete.has(t.devicePath),
          );
          const selectedCount = selectable.filter((t) =>
            inPlaylist.has(t.devicePath),
          ).length;
          const allSelected =
            selectable.length > 0 && selectedCount === selectable.length;
          return (
            <div key={group.dirPath} className="track-group">
              <div className="group-header-row">
                <span className="col-check">
                  <input
                    type="checkbox"
                    title={
                      playlistOpen
                        ? "Add or remove the whole album from the open playlist"
                        : "Open a playlist to add songs"
                    }
                    checked={allSelected}
                    ref={(el) => {
                      if (el)
                        el.indeterminate = selectedCount > 0 && !allSelected;
                    }}
                    disabled={!playlistOpen || selectable.length === 0}
                    onChange={() =>
                      setAlbumInPlaylist(selectable, !allSelected)
                    }
                  />
                </span>
                <button
                  className="group-header"
                  onClick={() => toggleCollapsed(group.dirPath)}
                >
                  <span className="chevron">
                    {collapsed.has(group.dirPath) ? "▸" : "▾"}
                  </span>
                  {group.label}
                  <span className="count">{group.tracks.length}</span>
                </button>
              </div>
              {!collapsed.has(group.dirPath) &&
                group.tracks.map((track, rowIndex) => {
                  const deleted = pendingDelete.has(track.devicePath);
                  return (
                    <div
                      key={track.devicePath}
                      data-path={track.devicePath}
                      className={[
                        "track-row",
                        rowIndex % 2 === 1 ? "alt" : "",
                        deleted ? "deleted" : "",
                        flashPath === track.devicePath ? "flash" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                    >
                      <span className="col-check">
                        <input
                          type="checkbox"
                          title={
                            playlistOpen
                              ? "Add to the open playlist"
                              : "Open a playlist to add songs"
                          }
                          checked={inPlaylist.has(track.devicePath)}
                          disabled={!playlistOpen || deleted}
                          onChange={() => togglePlaylistTrack(track)}
                        />
                      </span>
                      <span className="col-art">
                        {art ? (
                          <img src={art} alt="" className="art-thumb" />
                        ) : (
                          <span className="art-thumb placeholder">♪</span>
                        )}
                      </span>
                      <span className="col-name">
                        <span className="track-title">
                          {track.title ?? track.fileName}
                        </span>
                        <span className="track-sub">
                          {track.album ?? track.dirPath}
                        </span>
                      </span>
                      <span className="col-time">
                        {formatDuration(track.durationSecs)}
                      </span>
                      <span className="col-artist">
                        {track.artist ?? "Unknown"}
                      </span>
                      <span className="col-actions">
                        <button
                          className="btn tiny subtle"
                          title="Move to another folder"
                          disabled={deleted}
                          onClick={() => stageMove(track)}
                        >
                          Move
                        </button>
                        <button
                          className="btn tiny subtle danger"
                          title="Stage deletion"
                          disabled={deleted}
                          onClick={() =>
                            stageJob({ type: "delete", path: track.devicePath })
                          }
                        >
                          Delete
                        </button>
                      </span>
                    </div>
                  );
                })}
            </div>
          );
        })}

        {viewMode === "albums" &&
          groups.map((group) => {
            const art = artCache[group.dirPath];
            const selectable = group.tracks.filter(
              (t) => !pendingDelete.has(t.devicePath),
            );
            const selectedCount = selectable.filter((t) =>
              inPlaylist.has(t.devicePath),
            ).length;
            const allSelected =
              selectable.length > 0 && selectedCount === selectable.length;
            const albumArtist =
              group.tracks[0].albumArtist ?? group.tracks[0].artist;
            return (
              <div key={group.dirPath} className="album-card">
                <div className="album-card-header">
                  {art ? (
                    <img src={art} alt="" className="album-card-art" />
                  ) : (
                    <span className="album-card-art placeholder">♪</span>
                  )}
                  <div className="album-card-info">
                    <span className="album-card-title">{group.label}</span>
                    <span className="album-card-sub">
                      {albumArtist ?? "Unknown"} · {group.tracks.length} track
                      {group.tracks.length === 1 ? "" : "s"}
                    </span>
                    <label
                      className="album-card-select"
                      title={playlistOpen ? "" : "Open a playlist to add songs"}
                    >
                      <input
                        type="checkbox"
                        checked={allSelected}
                        ref={(el) => {
                          if (el)
                            el.indeterminate =
                              selectedCount > 0 && !allSelected;
                        }}
                        disabled={!playlistOpen || selectable.length === 0}
                        onChange={() =>
                          setAlbumInPlaylist(selectable, !allSelected)
                        }
                      />
                      Add album to playlist
                    </label>
                  </div>
                </div>
                <div className="album-card-tracks">
                  {group.tracks.map((track, rowIndex) => {
                    const deleted = pendingDelete.has(track.devicePath);
                    return (
                      <div
                        key={track.devicePath}
                        data-path={track.devicePath}
                        className={[
                          "track-row",
                          "album-track-row",
                          rowIndex % 2 === 1 ? "alt" : "",
                          deleted ? "deleted" : "",
                          flashPath === track.devicePath ? "flash" : "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                      >
                        <span className="col-check">
                          <input
                            type="checkbox"
                            title={
                              playlistOpen
                                ? "Add to the open playlist"
                                : "Open a playlist to add songs"
                            }
                            checked={inPlaylist.has(track.devicePath)}
                            disabled={!playlistOpen || deleted}
                            onChange={() => togglePlaylistTrack(track)}
                          />
                        </span>
                        <span className="col-no">
                          {track.trackNo ?? rowIndex + 1}
                        </span>
                        <span className="col-name">
                          <span className="track-title">
                            {track.title ?? track.fileName}
                          </span>
                        </span>
                        <span className="col-time">
                          {formatDuration(track.durationSecs)}
                        </span>
                        <span className="col-artist">
                          {track.artist ?? "Unknown"}
                        </span>
                        <span className="col-actions">
                          <button
                            className="btn tiny subtle"
                            title="Move to another folder"
                            disabled={deleted}
                            onClick={() => stageMove(track)}
                          >
                            Move
                          </button>
                          <button
                            className="btn tiny subtle danger"
                            title="Stage deletion"
                            disabled={deleted}
                            onClick={() =>
                              stageJob({
                                type: "delete",
                                path: track.devicePath,
                              })
                            }
                          >
                            Delete
                          </button>
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
      </div>
    </section>
  );
}

import { useEffect, useMemo, useState } from "react";
import { useStore } from "../../shared/store";
import { api } from "../../shared/api";

interface AlbumEntry {
  dirPath: string;
  label: string;
  trackCount: number;
}

export function ArtworkPanel() {
  const tracks = useStore((s) => s.tracks);
  const artCache = useStore((s) => s.artCache);
  const loadArt = useStore((s) => s.loadArt);
  const setNotice = useStore((s) => s.setNotice);
  const stageJob = useStore((s) => s.stageJob);
  const stagedJobs = useStore((s) => s.stagedJobs);
  const [fixingCovers, setFixingCovers] = useState(false);

  const albums = useMemo<AlbumEntry[]>(() => {
    const map = new Map<string, number>();
    for (const track of tracks) {
      map.set(track.dirPath, (map.get(track.dirPath) ?? 0) + 1);
    }
    return [...map.entries()].map(([dirPath, trackCount]) => ({
      dirPath,
      label: dirPath.replace(/^\/Music\/?/, "") || "Music",
      trackCount,
    }));
  }, [tracks]);

  useEffect(() => {
    for (const album of albums) loadArt(album.dirPath);
  }, [albums, loadArt]);

  async function openFolder(dirPath: string) {
    try {
      await api.revealDir(dirPath);
    } catch (err) {
      setNotice({ kind: "error", text: String(err) });
    }
  }

  async function fixCoverNames() {
    setFixingCovers(true);
    try {
      const alreadyStaged = new Set(
        stagedJobs.flatMap((j) => (j.type === "rename" ? [j.from] : [])),
      );
      const suggestions = (await api.suggestCoverRenames()).filter(
        (s) => !alreadyStaged.has(s.fromPath),
      );
      if (suggestions.length === 0) {
        setNotice({
          kind: "info",
          text: "Nothing to fix — covers are already named cover.jpg.",
        });
        return;
      }
      for (const s of suggestions) {
        stageJob({ type: "rename", from: s.fromPath, newName: "cover.jpg" });
      }
      setNotice({
        kind: "success",
        text: `Staged ${suggestions.length} cover rename${suggestions.length === 1 ? "" : "s"}. Press Save to apply.`,
      });
    } catch (err) {
      setNotice({ kind: "error", text: String(err) });
    } finally {
      setFixingCovers(false);
    }
  }

  return (
    <section className="artwork">
      <div className="pane-header">
        <h2>
          Artwork <span className="count">{albums.length} albums</span>
        </h2>
        <button
          className="btn"
          onClick={fixCoverNames}
          disabled={fixingCovers || albums.length === 0}
          title="Rename each album's cover JPEG to cover.jpg, the name the player looks for"
        >
          {fixingCovers ? "Checking…" : "Fix cover names"}
        </button>
      </div>

      <p className="hint">Click an album to open its folder and edit the cover art.</p>

      {albums.length === 0 && <p className="hint">No albums yet.</p>}

      <div className="artwork-grid">
        {albums.map((album) => {
          const art = artCache[album.dirPath];
          return (
            <button
              key={album.dirPath}
              className="artwork-card"
              title={`Open ${album.dirPath} in the file manager`}
              onClick={() => openFolder(album.dirPath)}
            >
              {art ? (
                <img src={art} alt="" className="artwork-image" />
              ) : (
                <span className="artwork-image missing">
                  <span>♪</span>
                  <span className="missing-label">no usable art</span>
                </span>
              )}
              <span className="artwork-label">{album.label}</span>
              <span className="artwork-sub">
                {album.trackCount} track{album.trackCount === 1 ? "" : "s"}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

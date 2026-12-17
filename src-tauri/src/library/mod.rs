//! Music library scanning: walks `Music/` and reads tags with lofty.

use std::fs;
use std::path::Path;

use lofty::file::{AudioFile, TaggedFileExt};
use lofty::prelude::{Accessor, ItemKey};
use serde::{Deserialize, Serialize};
use walkdir::WalkDir;

use crate::device::{to_device_path, MUSIC_DIR};
use crate::error::AppResult;

/// Audio file extensions Rockbox ships codecs for (common subset).
pub const AUDIO_EXTENSIONS: [&str; 16] = [
    "mp3", "mp2", "mp1", "ogg", "oga", "opus", "flac", "m4a", "m4b", "mp4", "wav", "aiff", "aif",
    "wv", "mpc", "ape",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    /// Device-absolute path, e.g. `/Music/Artist/Album/01 Song.flac`.
    pub device_path: String,
    pub file_name: String,
    /// Device-absolute path of the containing directory.
    pub dir_path: String,
    pub ext: String,
    pub size_bytes: u64,
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub album_artist: Option<String>,
    pub genre: Option<String>,
    pub track_no: Option<u32>,
    pub duration_secs: Option<u64>,
    pub has_embedded_art: bool,
    /// True when the tag could not be read at all.
    pub tag_error: bool,
}

pub fn is_audio_file(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| AUDIO_EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgress {
    pub scanned: usize,
    pub total: usize,
}

/// Scan the device `Music/` directory into a flat track list.
pub fn scan_music(root: &Path) -> AppResult<Vec<Track>> {
    scan_music_with_progress(root, |_| {})
}

/// Like [`scan_music`], reporting progress and reusing a persistent tag cache
/// so only new or changed files are parsed. Parsing tags for a large library
/// over USB is by far the slowest part of startup; with the cache, relaunches
/// only stat each file.
pub fn scan_music_with_progress<F: FnMut(ScanProgress)>(
    root: &Path,
    mut on_progress: F,
) -> AppResult<Vec<Track>> {
    let music = root.join(MUSIC_DIR);
    if !music.is_dir() {
        return Ok(Vec::new());
    }

    // Pass 1: enumerate audio files with size/mtime (cheap, no tag parsing).
    let mut files: Vec<(std::path::PathBuf, u64, u64)> = Vec::new();
    for entry in WalkDir::new(&music)
        .follow_links(false)
        .into_iter()
        .filter_map(Result::ok)
    {
        if !entry.file_type().is_file() || !is_audio_file(entry.path()) {
            continue;
        }
        let (size, mtime) = entry
            .metadata()
            .map(|m| (m.len(), file_mtime_secs(&m)))
            .unwrap_or((0, 0));
        files.push((entry.path().to_path_buf(), size, mtime));
    }

    // Pass 2: read tags, reusing cached entries for unchanged files.
    let total = files.len();
    let mut cache = load_scan_cache(root);
    let mut cache_dirty = false;
    let mut tracks = Vec::with_capacity(total);

    for (index, (path, size, mtime)) in files.iter().enumerate() {
        let device_path = to_device_path(root, path)?;
        let track = match cache.get(&device_path) {
            Some(entry) if entry.size == *size && entry.mtime == *mtime => entry.track.clone(),
            _ => {
                let track = read_track(root, path)?;
                cache.insert(
                    device_path,
                    CacheEntry {
                        size: *size,
                        mtime: *mtime,
                        track: track.clone(),
                    },
                );
                cache_dirty = true;
                track
            }
        };
        tracks.push(track);
        if index % 25 == 0 || index + 1 == total {
            on_progress(ScanProgress {
                scanned: index + 1,
                total,
            });
        }
    }

    // Drop cache entries for files that no longer exist.
    let live: std::collections::HashSet<&str> =
        tracks.iter().map(|t| t.device_path.as_str()).collect();
    let before = cache.len();
    cache.retain(|key, _| live.contains(key.as_str()));
    if cache_dirty || cache.len() != before {
        save_scan_cache(root, &cache);
    }

    tracks.sort_by(|a, b| a.device_path.cmp(&b.device_path));
    Ok(tracks)
}

// ---------------------------------------------------------------------------
// Persistent scan cache (on the PC, keyed by the device root).
// ---------------------------------------------------------------------------

#[derive(Serialize, Deserialize)]
struct CacheEntry {
    size: u64,
    mtime: u64,
    track: Track,
}

fn file_mtime_secs(meta: &fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn scan_cache_path(root: &Path) -> Option<std::path::PathBuf> {
    use std::hash::{Hash, Hasher};

    let base = std::env::var_os("XDG_CACHE_HOME")
        .map(std::path::PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| std::path::PathBuf::from(h).join(".cache")))?;
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    root.hash(&mut hasher);
    Some(
        base.join("utunes")
            .join(format!("library-{:016x}.json", hasher.finish())),
    )
}

fn load_scan_cache(root: &Path) -> std::collections::HashMap<String, CacheEntry> {
    scan_cache_path(root)
        .and_then(|p| fs::read_to_string(p).ok())
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn save_scan_cache(root: &Path, cache: &std::collections::HashMap<String, CacheEntry>) {
    let Some(path) = scan_cache_path(root) else {
        return;
    };
    let Ok(json) = serde_json::to_string(cache) else {
        return;
    };
    // Cache writes are best-effort; a failed write only costs a re-parse.
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let _ = fs::write(path, json);
}

fn read_track(root: &Path, path: &Path) -> AppResult<Track> {
    let device_path = to_device_path(root, path)?;
    let dir_path = to_device_path(root, path.parent().unwrap_or(root))?;
    let file_name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    let size_bytes = path.metadata().map(|m| m.len()).unwrap_or(0);

    let mut track = Track {
        device_path,
        file_name,
        dir_path,
        ext,
        size_bytes,
        title: None,
        artist: None,
        album: None,
        album_artist: None,
        genre: None,
        track_no: None,
        duration_secs: None,
        has_embedded_art: false,
        tag_error: false,
    };

    match lofty::read_from_path(path) {
        Ok(tagged) => {
            track.duration_secs = Some(tagged.properties().duration().as_secs());
            if let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) {
                track.title = tag.title().map(|s| s.to_string());
                track.artist = tag.artist().map(|s| s.to_string());
                track.album = tag.album().map(|s| s.to_string());
                track.genre = tag.genre().map(|s| s.to_string());
                track.track_no = tag.track();
                track.album_artist = tag
                    .get_string(ItemKey::AlbumArtist)
                    .map(|s| s.to_string());
                track.has_embedded_art = !tag.pictures().is_empty();
            }
        }
        Err(_) => track.tag_error = true,
    }

    Ok(track)
}

// ---------------------------------------------------------------------------
// Cover file renames: Rockbox looks for `cover.jpg` in the album folder.
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoverRename {
    /// Device path of the album directory.
    pub dir_path: String,
    /// Device path of the JPEG to rename to `cover.jpg`.
    pub from_path: String,
    pub old_name: String,
}

fn is_jpeg_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.ends_with(".jpg") || lower.ends_with(".jpeg")
}

/// How likely a filename is to be the album cover (higher wins).
fn cover_name_score(name: &str) -> u8 {
    let stem = name.to_ascii_lowercase();
    if stem.contains("cover") {
        4
    } else if stem.contains("front") {
        3
    } else if stem.contains("folder") {
        2
    } else if stem.contains("album") {
        1
    } else {
        0
    }
}

/// Suggest renaming one JPEG per album folder to `cover.jpg`.
///
/// Folders that already have a `cover.jpg` (any case — the filesystem is
/// case-insensitive FAT) are skipped. When a folder has several JPEGs, the
/// best-named one (cover > front > folder > album) is picked; if there is no
/// clear winner the folder is skipped rather than guessing.
pub fn suggest_cover_renames(root: &Path) -> AppResult<Vec<CoverRename>> {
    use std::collections::BTreeMap;

    let music = root.join(MUSIC_DIR);
    let mut dirs: BTreeMap<std::path::PathBuf, (bool, bool, Vec<String>)> = BTreeMap::new();
    if !music.is_dir() {
        return Ok(Vec::new());
    }

    for entry in WalkDir::new(&music)
        .follow_links(false)
        .into_iter()
        .filter_map(Result::ok)
    {
        if !entry.file_type().is_file() {
            continue;
        }
        let Some(parent) = entry.path().parent() else {
            continue;
        };
        let name = entry.file_name().to_string_lossy().to_string();
        let slot = dirs.entry(parent.to_path_buf()).or_default();
        if is_audio_file(entry.path()) {
            slot.0 = true;
        } else if name.eq_ignore_ascii_case("cover.jpg") {
            slot.1 = true;
        } else if is_jpeg_name(&name) {
            slot.2.push(name);
        }
    }

    let mut suggestions = Vec::new();
    for (dir, (has_audio, has_cover, mut jpegs)) in dirs {
        if !has_audio || has_cover || jpegs.is_empty() {
            continue;
        }
        jpegs.sort();
        let candidate = if jpegs.len() == 1 {
            Some(jpegs.remove(0))
        } else {
            let best = jpegs.iter().map(|n| cover_name_score(n)).max().unwrap_or(0);
            let mut winners = jpegs.into_iter().filter(|n| cover_name_score(n) == best);
            match (best, winners.next(), winners.next()) {
                (score, Some(name), None) if score > 0 => Some(name),
                _ => None, // no clear winner — leave it alone
            }
        };
        if let Some(old_name) = candidate {
            suggestions.push(CoverRename {
                dir_path: to_device_path(root, &dir)?,
                from_path: to_device_path(root, &dir.join(&old_name))?,
                old_name,
            });
        }
    }
    Ok(suggestions)
}

// ---------------------------------------------------------------------------
// Album art lookup (for UI previews).
// ---------------------------------------------------------------------------

pub struct AlbumArt {
    pub mime_type: String,
    pub data: Vec<u8>,
}

/// Find the album art Rockbox would use for a directory: sidecar
/// `cover`/`folder` JPEG/BMP files first (cheap), then any other JPEG/BMP in
/// the folder, then embedded JPEG art from the directory's audio files. Art
/// Rockbox cannot decode (progressive JPEG, RLE BMP, PNG) is skipped.
pub fn find_album_art(root: &Path, dir_device_path: &str) -> AppResult<Option<AlbumArt>> {
    use crate::validate::{bmp_is_rle, classify_jpeg, JpegKind};

    let dir = crate::device::to_host_path(root, dir_device_path)?;

    let usable = |path: &Path| -> Option<AlbumArt> {
        let ext = path.extension()?.to_str()?.to_ascii_lowercase();
        let data = fs::read(path).ok()?;
        match ext.as_str() {
            "jpg" | "jpeg" if classify_jpeg(&data) == JpegKind::Baseline => Some(AlbumArt {
                mime_type: "image/jpeg".into(),
                data,
            }),
            "bmp" if !bmp_is_rle(&data) => Some(AlbumArt {
                mime_type: "image/bmp".into(),
                data,
            }),
            _ => None,
        }
    };

    // Preferred sidecar names, in Rockbox's search order.
    for name in ["cover", "folder"] {
        for ext in ["jpeg", "jpg", "bmp"] {
            let candidate = dir.join(format!("{name}.{ext}"));
            if candidate.is_file() {
                if let Some(art) = usable(&candidate) {
                    return Ok(Some(art));
                }
            }
        }
    }

    // Any other image in the folder (album-title or track-name sidecars).
    let mut audio_files = Vec::new();
    if let Ok(entries) = fs::read_dir(&dir) {
        let mut paths: Vec<_> = entries
            .filter_map(Result::ok)
            .map(|e| e.path())
            .filter(|p| p.is_file())
            .collect();
        paths.sort();
        for path in paths {
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .map(str::to_ascii_lowercase)
                .unwrap_or_default();
            if matches!(ext.as_str(), "jpg" | "jpeg" | "bmp") {
                if let Some(art) = usable(&path) {
                    return Ok(Some(art));
                }
            } else if is_audio_file(&path) {
                audio_files.push(path);
            }
        }
    }

    // Fall back to embedded JPEG art.
    for path in audio_files {
        let Ok(tagged) = lofty::read_from_path(&path) else {
            continue;
        };
        for pic in tagged.tags().iter().flat_map(|t| t.pictures()) {
            if matches!(pic.mime_type(), Some(lofty::picture::MimeType::Jpeg))
                && classify_jpeg(pic.data()) == JpegKind::Baseline
            {
                return Ok(Some(AlbumArt {
                    mime_type: "image/jpeg".into(),
                    data: pic.data().to_vec(),
                }));
            }
        }
    }

    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scan_uses_cache_and_detects_changes() {
        let base = std::env::temp_dir().join(format!("utunes-scan-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let root = base.join("device");
        // Keep the cache inside the temp dir, not the real ~/.cache.
        std::env::set_var("XDG_CACHE_HOME", base.join("cache"));
        fs::create_dir_all(root.join("Music")).unwrap();
        fs::write(root.join("Music/a.mp3"), b"not really audio").unwrap();
        fs::write(root.join("Music/b.flac"), b"also not audio").unwrap();

        let mut seen_totals = Vec::new();
        let first =
            scan_music_with_progress(&root, |p| seen_totals.push(p.total)).unwrap();
        assert_eq!(first.len(), 2);
        assert!(seen_totals.iter().all(|t| *t == 2));

        // Second scan is served from the cache and must match exactly.
        let second = scan_music(&root).unwrap();
        assert_eq!(
            serde_json::to_string(&first).unwrap(),
            serde_json::to_string(&second).unwrap()
        );

        // A removed file must disappear even with a warm cache.
        fs::remove_file(root.join("Music/b.flac")).unwrap();
        let third = scan_music(&root).unwrap();
        assert_eq!(third.len(), 1);
        assert_eq!(third[0].device_path, "/Music/a.mp3");

        fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn suggests_cover_renames() {
        let root = std::env::temp_dir().join(format!("utunes-cover-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let music = root.join("Music");

        // One jpg, no cover.jpg: suggested.
        fs::create_dir_all(music.join("A")).unwrap();
        fs::write(music.join("A/song.mp3"), b"x").unwrap();
        fs::write(music.join("A/front art.jpeg"), b"x").unwrap();

        // Already has a cover (different case): skipped.
        fs::create_dir_all(music.join("B")).unwrap();
        fs::write(music.join("B/song.mp3"), b"x").unwrap();
        fs::write(music.join("B/Cover.JPG"), b"x").unwrap();
        fs::write(music.join("B/other.jpg"), b"x").unwrap();

        // Several jpgs, one clearly the cover by name: suggested.
        fs::create_dir_all(music.join("C")).unwrap();
        fs::write(music.join("C/song.mp3"), b"x").unwrap();
        fs::write(music.join("C/folder.jpg"), b"x").unwrap();
        fs::write(music.join("C/back.jpg"), b"x").unwrap();

        // Several jpgs, no clear winner: skipped.
        fs::create_dir_all(music.join("D")).unwrap();
        fs::write(music.join("D/song.mp3"), b"x").unwrap();
        fs::write(music.join("D/one.jpg"), b"x").unwrap();
        fs::write(music.join("D/two.jpg"), b"x").unwrap();

        // No audio files: skipped even with a jpg.
        fs::create_dir_all(music.join("E")).unwrap();
        fs::write(music.join("E/scan.jpg"), b"x").unwrap();

        let suggestions = suggest_cover_renames(&root).unwrap();
        let froms: Vec<_> = suggestions.iter().map(|s| s.from_path.as_str()).collect();
        assert_eq!(froms, ["/Music/A/front art.jpeg", "/Music/C/folder.jpg"]);
        assert_eq!(suggestions[0].dir_path, "/Music/A");
        assert_eq!(suggestions[0].old_name, "front art.jpeg");

        fs::remove_dir_all(&root).unwrap();
    }
}

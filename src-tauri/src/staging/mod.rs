//! Staged file management: all mutations are described as jobs, held by the
//! UI, and applied in one deterministic bulk commit.

use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::device::{sanitize_filename, to_writable_host_path};
use crate::error::{AppError, AppResult};
use crate::library::Track;
use crate::playlist::PlaylistEntry;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum StagedJob {
    /// Copy a file from the host PC into a device directory.
    #[serde(rename_all = "camelCase")]
    CopyIn { src_host: String, dest_dir: String },
    /// Rename a file in place (same directory).
    #[serde(rename_all = "camelCase")]
    Rename { from: String, new_name: String },
    /// Move a file to another device directory.
    #[serde(rename_all = "camelCase")]
    Move { from: String, dest_dir: String },
    /// Delete a file on the device.
    #[serde(rename_all = "camelCase")]
    Delete { path: String },
    /// Create or overwrite a playlist.
    #[serde(rename_all = "camelCase")]
    WritePlaylist {
        device_path: String,
        entries: Vec<PlaylistEntry>,
    },
}

impl StagedJob {
    /// Commit ordering: additions first, then renames/moves (so playlists can
    /// reference final names), playlists next, deletions last (safest).
    fn phase(&self) -> u8 {
        match self {
            StagedJob::CopyIn { .. } => 0,
            StagedJob::Rename { .. } => 1,
            StagedJob::Move { .. } => 2,
            StagedJob::WritePlaylist { .. } => 3,
            StagedJob::Delete { .. } => 4,
        }
    }

    pub fn label(&self) -> String {
        match self {
            StagedJob::CopyIn { src_host, dest_dir } => {
                format!("Copy {src_host} into {dest_dir}")
            }
            StagedJob::Rename { from, new_name } => format!("Rename {from} to {new_name}"),
            StagedJob::Move { from, dest_dir } => format!("Move {from} into {dest_dir}"),
            StagedJob::Delete { path } => format!("Delete {path}"),
            StagedJob::WritePlaylist { device_path, entries } => {
                format!("Save playlist {device_path} ({} tracks)", entries.len())
            }
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobResult {
    pub label: String,
    pub ok: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitResult {
    pub completed: usize,
    pub total: usize,
    pub results: Vec<JobResult>,
    /// True if the commit stopped early on a failure.
    pub aborted: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitProgress {
    pub index: usize,
    pub total: usize,
    pub label: String,
}

fn file_name_of(device_path: &str) -> AppResult<&str> {
    device_path
        .rsplit('/')
        .next()
        .filter(|n| !n.is_empty())
        .ok_or_else(|| AppError::Other(format!("invalid path: {device_path}")))
}

fn join_device(dir: &str, name: &str) -> String {
    if dir == "/" {
        format!("/{name}")
    } else {
        format!("{}/{name}", dir.trim_end_matches('/'))
    }
}

fn apply_job(root: &Path, job: &StagedJob) -> AppResult<()> {
    match job {
        StagedJob::CopyIn { src_host, dest_dir } => {
            let src = Path::new(src_host);
            let name = src
                .file_name()
                .ok_or_else(|| AppError::Other(format!("invalid source file: {src_host}")))?
                .to_string_lossy();
            let dest_path = join_device(dest_dir, &sanitize_filename(&name));
            let dest = to_writable_host_path(root, &dest_path)?;
            if dest.exists() {
                return Err(AppError::Other(format!("already exists: {dest_path}")));
            }
            if let Some(parent) = dest.parent() {
                fs::create_dir_all(parent)?;
            }
            fs::copy(src, &dest)?;
            Ok(())
        }
        StagedJob::Rename { from, new_name } => {
            let src = to_writable_host_path(root, from)?;
            let dir = from
                .rsplit_once('/')
                .map(|(d, _)| if d.is_empty() { "/" } else { d })
                .unwrap_or("/");
            let dest_path = join_device(dir, &sanitize_filename(new_name));
            let dest = to_writable_host_path(root, &dest_path)?;
            if dest.exists() {
                return Err(AppError::Other(format!("already exists: {dest_path}")));
            }
            fs::rename(&src, &dest)?;
            Ok(())
        }
        StagedJob::Move { from, dest_dir } => {
            let src = to_writable_host_path(root, from)?;
            let dest_path = join_device(dest_dir, file_name_of(from)?);
            let dest = to_writable_host_path(root, &dest_path)?;
            if dest.exists() {
                return Err(AppError::Other(format!("already exists: {dest_path}")));
            }
            if let Some(parent) = dest.parent() {
                fs::create_dir_all(parent)?;
            }
            fs::rename(&src, &dest)?;
            Ok(())
        }
        StagedJob::Delete { path } => {
            let host = to_writable_host_path(root, path)?;
            fs::remove_file(&host)?;
            Ok(())
        }
        StagedJob::WritePlaylist { device_path, entries } => {
            crate::playlist::write_playlist(root, device_path, entries)
        }
    }
}

/// Apply all jobs in phase order. Stops at the first failure so the user gets
/// a truthful partial-state report instead of a half-applied mystery.
pub fn commit<F: FnMut(CommitProgress)>(
    root: &Path,
    jobs: &[StagedJob],
    mut on_progress: F,
) -> CommitResult {
    let mut ordered: Vec<&StagedJob> = jobs.iter().collect();
    ordered.sort_by_key(|j| j.phase()); // stable: preserves user order within a phase

    let total = ordered.len();
    let mut results = Vec::with_capacity(total);
    let mut completed = 0;
    let mut aborted = false;

    for (index, job) in ordered.iter().enumerate() {
        on_progress(CommitProgress {
            index,
            total,
            label: job.label(),
        });
        match apply_job(root, job) {
            Ok(()) => {
                completed += 1;
                results.push(JobResult {
                    label: job.label(),
                    ok: true,
                    error: None,
                });
            }
            Err(err) => {
                results.push(JobResult {
                    label: job.label(),
                    ok: false,
                    error: Some(err.to_string()),
                });
                aborted = true;
                break;
            }
        }
    }

    CommitResult {
        completed,
        total,
        results,
        aborted,
    }
}

// ---------------------------------------------------------------------------
// Bulk-rename suggestions: strip "Artist - " / "Album - " prefixes.
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RenameSuggestion {
    pub device_path: String,
    pub old_name: String,
    pub new_name: String,
    pub reason: String,
}

/// A ` - `-separated filename segment that is just a track number,
/// e.g. "07", "7." or "12".
fn parse_track_number_segment(segment: &str) -> Option<u32> {
    let trimmed = segment.trim().trim_end_matches('.');
    if trimmed.is_empty() || trimmed.len() > 3 || !trimmed.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    trimmed.parse().ok()
}

/// Suggest stripping redundant `Artist - `, `Album - ` and track-number
/// filename prefixes, e.g.
/// `Steve Lacy - Gemini Rights - 07 - Cody Freestyle.flac` -> `Cody Freestyle.flac`
/// (or `07 Cody Freestyle.flac` with `keep_track_numbers`).
///
/// Name segments are only stripped when they match the track's artist, album
/// artist, album tag, or the containing folder names. Track-number segments
/// are only stripped alongside at least one matched name segment. With
/// `keep_track_numbers`, the number (from the filename or, failing that, the
/// track tag) is re-added in Rockbox's usual `NN Title.ext` style.
pub fn suggest_prefix_renames(tracks: &[Track], keep_track_numbers: bool) -> Vec<RenameSuggestion> {
    let mut suggestions = Vec::new();
    for track in tracks {
        let Some((stem, ext)) = track.file_name.rsplit_once('.') else {
            continue;
        };

        let mut candidates: Vec<(String, &str)> = Vec::new();
        for (value, which) in [
            (&track.artist, "artist"),
            (&track.album_artist, "album artist"),
            (&track.album, "album"),
        ] {
            if let Some(v) = value {
                candidates.push((v.trim().to_lowercase(), which));
            }
        }
        // Folder names (e.g. Music/Nirvana/Nevermind) also count as evidence.
        for part in track.dir_path.split('/').filter(|p| !p.is_empty()) {
            candidates.push((part.to_lowercase(), "folder name"));
        }

        let mut segments: Vec<&str> = stem.split(" - ").collect();
        let mut stripped: Vec<String> = Vec::new();
        let mut filename_track_no: Option<u32> = None;
        let mut matched_name_segment = false;

        while segments.len() > 1 {
            let head = segments[0].trim();
            let head_lower = head.to_lowercase();
            if let Some((_, which)) = candidates.iter().find(|(c, _)| *c == head_lower) {
                stripped.push(format!("{which} \"{head}\""));
                matched_name_segment = true;
                segments.remove(0);
            } else if let Some(no) = parse_track_number_segment(head) {
                stripped.push(format!("track number \"{head}\""));
                filename_track_no = Some(no);
                segments.remove(0);
            } else {
                break;
            }
        }

        // Track numbers alone are not enough evidence of a redundant prefix.
        if !matched_name_segment {
            continue;
        }
        let title = segments.join(" - ").trim().to_string();
        if title.is_empty() {
            continue;
        }

        let track_no = filename_track_no.or(track.track_no);
        let new_stem = match (keep_track_numbers, track_no) {
            (true, Some(no)) => format!("{no:02} {title}"),
            _ => title,
        };
        let new_name = sanitize_filename(&format!("{new_stem}.{ext}"));
        if new_name != track.file_name {
            suggestions.push(RenameSuggestion {
                device_path: track.device_path.clone(),
                old_name: track.file_name.clone(),
                new_name,
                reason: format!("prefix matches {}", stripped.join(", ")),
            });
        }
    }
    suggestions
}

#[cfg(test)]
mod tests {
    use super::*;

    fn track(file_name: &str, artist: Option<&str>, dir: &str) -> Track {
        Track {
            device_path: format!("{dir}/{file_name}"),
            file_name: file_name.to_string(),
            dir_path: dir.to_string(),
            ext: "flac".into(),
            size_bytes: 0,
            title: None,
            artist: artist.map(String::from),
            album: None,
            album_artist: None,
            genre: None,
            track_no: None,
            duration_secs: None,
            has_embedded_art: false,
            tag_error: false,
        }
    }

    #[test]
    fn suggests_artist_prefix_strip() {
        let tracks = vec![track(
            "Nirvana - Smells Like Teen Spirit.flac",
            Some("Nirvana"),
            "/Music/Nirvana/Nevermind",
        )];
        let s = suggest_prefix_renames(&tracks, false);
        assert_eq!(s.len(), 1);
        assert_eq!(s[0].new_name, "Smells Like Teen Spirit.flac");
    }

    #[test]
    fn matches_folder_name_when_tags_missing() {
        let tracks = vec![track(
            "Nirvana - Lithium.flac",
            None,
            "/Music/Nirvana/Nevermind",
        )];
        let s = suggest_prefix_renames(&tracks, false);
        assert_eq!(s.len(), 1);
        assert_eq!(s[0].new_name, "Lithium.flac");
    }

    #[test]
    fn ignores_unrelated_prefixes() {
        let tracks = vec![track(
            "Not The Artist - Song.flac",
            Some("Nirvana"),
            "/Music/Nirvana/Nevermind",
        )];
        assert!(suggest_prefix_renames(&tracks, false).is_empty());
    }

    #[test]
    fn strips_artist_album_and_track_number_segments() {
        let mut t = track(
            "Steve Lacy - Gemini Rights - 07 - Cody Freestyle.flac",
            Some("Steve Lacy"),
            "/Music/Steve Lacy/Gemini Rights",
        );
        t.album = Some("Gemini Rights".into());
        let s = suggest_prefix_renames(std::slice::from_ref(&t), false);
        assert_eq!(s.len(), 1);
        assert_eq!(s[0].new_name, "Cody Freestyle.flac");

        // With keep_track_numbers the filename-derived number is re-added.
        let s = suggest_prefix_renames(std::slice::from_ref(&t), true);
        assert_eq!(s[0].new_name, "07 Cody Freestyle.flac");
    }

    #[test]
    fn adds_track_number_from_tag_when_requested() {
        let mut t = track(
            "Nirvana - Lithium.flac",
            Some("Nirvana"),
            "/Music/Nirvana/Nevermind",
        );
        t.track_no = Some(5);
        let s = suggest_prefix_renames(std::slice::from_ref(&t), true);
        assert_eq!(s.len(), 1);
        assert_eq!(s[0].new_name, "05 Lithium.flac");
    }

    #[test]
    fn track_number_alone_is_not_stripped() {
        let tracks = vec![track(
            "07 - Cody Freestyle.flac",
            Some("Steve Lacy"),
            "/Music/Steve Lacy/Gemini Rights",
        )];
        assert!(suggest_prefix_renames(&tracks, false).is_empty());
    }

    #[test]
    fn title_with_internal_dashes_survives() {
        let tracks = vec![track(
            "Nirvana - Something - In The Way.flac",
            Some("Nirvana"),
            "/Music/Nirvana/Nevermind",
        )];
        let s = suggest_prefix_renames(&tracks, false);
        assert_eq!(s.len(), 1);
        assert_eq!(s[0].new_name, "Something - In The Way.flac");
    }

    #[test]
    fn commit_orders_phases_and_stops_on_error() {
        let tmp = tempdir();
        std::fs::create_dir_all(tmp.join("Music")).unwrap();
        std::fs::write(tmp.join("Music/a.mp3"), b"x").unwrap();

        let jobs = vec![
            StagedJob::Delete {
                path: "/Music/a.mp3".into(),
            },
            StagedJob::Rename {
                from: "/Music/a.mp3".into(),
                new_name: "b.mp3".into(),
            },
        ];
        // Rename runs before delete (phase order); the delete then fails
        // because a.mp3 no longer exists.
        let result = commit(&tmp, &jobs, |_| {});
        assert_eq!(result.completed, 1);
        assert!(result.aborted);
        assert!(tmp.join("Music/b.mp3").exists());
        std::fs::remove_dir_all(&tmp).unwrap();
    }

    fn tempdir() -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("utunes-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }
}

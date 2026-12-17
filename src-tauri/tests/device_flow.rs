//! End-to-end flow against a temp fixture device: detect, scan, validate,
//! suggest renames, and commit a staged batch.

use std::fs;
use std::path::PathBuf;

use utunes_lib::device;
use utunes_lib::library;
use utunes_lib::playlist::{self, PlaylistEntry};
use utunes_lib::staging::{self, StagedJob};
use utunes_lib::validate;

/// Minimal valid PCM WAV (44-byte header + 4 bytes of samples).
fn wav_bytes() -> Vec<u8> {
    let data: [u8; 4] = [0, 0, 0, 0];
    let mut out = Vec::new();
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36u32 + data.len() as u32).to_le_bytes());
    out.extend_from_slice(b"WAVE");
    out.extend_from_slice(b"fmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes()); // PCM
    out.extend_from_slice(&1u16.to_le_bytes()); // mono
    out.extend_from_slice(&44100u32.to_le_bytes());
    out.extend_from_slice(&(44100u32 * 2).to_le_bytes());
    out.extend_from_slice(&2u16.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&(data.len() as u32).to_le_bytes());
    out.extend_from_slice(&data);
    out
}

/// Tiny (invalid-image but valid-signature) PNG for the art check.
fn png_bytes() -> Vec<u8> {
    b"\x89PNG\r\n\x1a\n0000".to_vec()
}

fn make_fixture() -> PathBuf {
    let root = std::env::temp_dir().join(format!(
        "utunes-fixture-{}-{:?}",
        std::process::id(),
        std::thread::current().id()
    ));
    let _ = fs::remove_dir_all(&root);
    let album = root.join("Music/Nirvana/Nevermind");
    fs::create_dir_all(root.join(".rockbox")).unwrap();
    fs::create_dir_all(&album).unwrap();
    fs::write(
        root.join(".rockbox/rockbox-info.txt"),
        "Target: ipod6g\nVersion: abc123-260101\nFeatures: albumart:radio\n",
    )
    .unwrap();
    fs::write(album.join("Nirvana - Lithium.wav"), wav_bytes()).unwrap();
    fs::write(album.join("Come as You Are.wav"), wav_bytes()).unwrap();
    fs::write(album.join("cover.png"), png_bytes()).unwrap();
    root
}

#[test]
fn full_device_flow() {
    let root = make_fixture();

    // 1. Detection.
    let info = device::inspect_root(&root).expect("fixture should be detected as Rockbox");
    assert_eq!(info.target.as_deref(), Some("ipod6g"));
    assert!(info.supports_album_art);
    assert!(info.has_music_dir);

    // 2. Library scan.
    let tracks = library::scan_music(&root).unwrap();
    assert_eq!(tracks.len(), 2);
    assert!(tracks
        .iter()
        .any(|t| t.device_path == "/Music/Nirvana/Nevermind/Nirvana - Lithium.wav"));

    // 3. Validation: PNG-only art must be flagged as an error.
    let issues = validate::validate_library(&root, &tracks).unwrap();
    assert!(
        issues.iter().any(|i| i.code == "art-png-only"),
        "expected art-png-only issue, got: {issues:?}"
    );

    // 4. Rename suggestion from the folder name (tags are empty in raw WAV).
    let suggestions = staging::suggest_prefix_renames(&tracks, false);
    assert_eq!(suggestions.len(), 1);
    assert_eq!(suggestions[0].new_name, "Lithium.wav");

    // 5. Staged commit: rename + playlist + delete, in one batch.
    let jobs = vec![
        StagedJob::WritePlaylist {
            device_path: "/Playlists/Grunge.m3u8".into(),
            entries: vec![PlaylistEntry {
                path: "/Music/Nirvana/Nevermind/Lithium.wav".into(),
                title: Some("Lithium".into()),
                duration_secs: Some(257),
            }],
        },
        StagedJob::Rename {
            from: suggestions[0].device_path.clone(),
            new_name: suggestions[0].new_name.clone(),
        },
        StagedJob::Delete {
            path: "/Music/Nirvana/Nevermind/Come as You Are.wav".into(),
        },
    ];
    let result = staging::commit(&root, &jobs, |_| {});
    assert!(!result.aborted, "commit failed: {:?}", result.results);
    assert_eq!(result.completed, 3);

    // Rename happened before the playlist was written; both agree on disk.
    assert!(root.join("Music/Nirvana/Nevermind/Lithium.wav").exists());
    assert!(!root.join("Music/Nirvana/Nevermind/Come as You Are.wav").exists());
    let entries = playlist::read_playlist(&root, "/Playlists/Grunge.m3u8").unwrap();
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0].path, "/Music/Nirvana/Nevermind/Lithium.wav");

    // 6. Firmware stays protected.
    let bad = staging::commit(
        &root,
        &[StagedJob::Delete {
            path: "/.rockbox/rockbox-info.txt".into(),
        }],
        |_| {},
    );
    assert!(bad.aborted);
    assert!(root.join(".rockbox/rockbox-info.txt").exists());

    fs::remove_dir_all(&root).unwrap();
}

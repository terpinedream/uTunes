//! Rockbox-compatibility validation for album art and metadata.
//!
//! Rules (Rockbox manual, appendix "Album Art" and "Audio and metadata
//! formats"):
//! - Sidecar art must be baseline JPEG or uncompressed BMP. Progressive /
//!   multi-scan JPEG and RLE-compressed BMP are not supported. PNG is not
//!   supported for album art at all.
//! - Embedded art is JPEG-only (ID3v2/MP4 tags).
//! - Metadata strings: roughly 1800 bytes total per track, ~500 bytes per
//!   field.

use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use lofty::file::TaggedFileExt;
use lofty::picture::MimeType;
use serde::Serialize;

use crate::device::{to_host_path, to_device_path};
use crate::error::AppResult;
use crate::library::Track;

pub const MAX_TAG_FIELD_BYTES: usize = 500;
pub const MAX_TAG_TOTAL_BYTES: usize = 1800;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    Error,
    Warning,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ValidationIssue {
    /// Device path of the offending track, image, or album directory.
    pub device_path: String,
    pub severity: Severity,
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum JpegKind {
    Baseline,
    Progressive,
    MultiScan,
    Invalid,
}

/// Classify a JPEG by scanning its markers: SOF2/6/10/14 mean progressive
/// DCT; more than one SOS marker means multi-scan.
pub fn classify_jpeg(bytes: &[u8]) -> JpegKind {
    if bytes.len() < 4 || bytes[0] != 0xFF || bytes[1] != 0xD8 {
        return JpegKind::Invalid;
    }
    let mut progressive = false;
    let mut scans = 0usize;
    let mut i = 2;
    while i + 3 < bytes.len() {
        if bytes[i] != 0xFF {
            i += 1;
            continue;
        }
        let marker = bytes[i + 1];
        match marker {
            0xFF | 0x00 | 0x01 | 0xD0..=0xD7 => {
                i += 2;
                continue;
            }
            0xC2 | 0xC6 | 0xCA | 0xCE => progressive = true,
            0xDA => {
                scans += 1;
                if scans > 1 {
                    return JpegKind::MultiScan;
                }
            }
            0xD9 => break,
            _ => {}
        }
        let len = ((bytes[i + 2] as usize) << 8) | bytes[i + 3] as usize;
        if len < 2 {
            return JpegKind::Invalid;
        }
        if marker == 0xDA {
            // Skip entropy-coded data until the next real marker.
            i += 2 + len;
            while i + 1 < bytes.len() {
                if bytes[i] == 0xFF && bytes[i + 1] != 0x00 && !(0xD0..=0xD7).contains(&bytes[i + 1])
                {
                    break;
                }
                i += 1;
            }
            continue;
        }
        i += 2 + len;
    }
    if progressive {
        JpegKind::Progressive
    } else {
        JpegKind::Baseline
    }
}

/// True when the BMP uses RLE compression (biCompression == 1 or 2).
pub fn bmp_is_rle(bytes: &[u8]) -> bool {
    bytes.len() > 33
        && bytes[0] == b'B'
        && bytes[1] == b'M'
        && matches!(
            u32::from_le_bytes([bytes[30], bytes[31], bytes[32], bytes[33]]),
            1 | 2
        )
}

fn field_len(v: &Option<String>) -> usize {
    v.as_deref().map(str::len).unwrap_or(0)
}

/// Validate a whole library: per-track tag checks plus per-album art checks.
pub fn validate_library(root: &Path, tracks: &[Track]) -> AppResult<Vec<ValidationIssue>> {
    let mut issues = Vec::new();

    // ---- Per-track metadata checks ----
    for track in tracks {
        if track.tag_error {
            issues.push(ValidationIssue {
                device_path: track.device_path.clone(),
                severity: Severity::Error,
                code: "tag-unreadable".into(),
                message: "Tags could not be read; the file may be corrupt.".into(),
            });
            continue;
        }
        if track.title.as_deref().unwrap_or("").is_empty() {
            issues.push(ValidationIssue {
                device_path: track.device_path.clone(),
                severity: Severity::Warning,
                code: "missing-title".into(),
                message: "Missing title tag; Rockbox database browsing will show the filename."
                    .into(),
            });
        }
        if track.artist.as_deref().unwrap_or("").is_empty() {
            issues.push(ValidationIssue {
                device_path: track.device_path.clone(),
                severity: Severity::Warning,
                code: "missing-artist".into(),
                message: "Missing artist tag; track will be hard to find in the Rockbox database."
                    .into(),
            });
        }
        for (name, value) in [
            ("title", &track.title),
            ("artist", &track.artist),
            ("album", &track.album),
            ("album artist", &track.album_artist),
        ] {
            if field_len(value) > MAX_TAG_FIELD_BYTES {
                issues.push(ValidationIssue {
                    device_path: track.device_path.clone(),
                    severity: Severity::Warning,
                    code: "tag-field-too-long".into(),
                    message: format!(
                        "The {name} tag is over {MAX_TAG_FIELD_BYTES} bytes and may be truncated by Rockbox."
                    ),
                });
            }
        }
        let total = field_len(&track.title)
            + field_len(&track.artist)
            + field_len(&track.album)
            + field_len(&track.album_artist)
            + field_len(&track.genre);
        if total > MAX_TAG_TOTAL_BYTES {
            issues.push(ValidationIssue {
                device_path: track.device_path.clone(),
                severity: Severity::Warning,
                code: "tags-too-long".into(),
                message: format!(
                    "Combined tag strings exceed Rockbox's ~{MAX_TAG_TOTAL_BYTES} byte metadata buffer."
                ),
            });
        }
    }

    // ---- Per-album (directory) art checks ----
    let mut albums: BTreeMap<&str, Vec<&Track>> = BTreeMap::new();
    for track in tracks {
        albums.entry(track.dir_path.as_str()).or_default().push(track);
    }

    for (dir, album_tracks) in albums {
        issues.extend(validate_album_art(root, dir, &album_tracks)?);
    }

    Ok(issues)
}

fn validate_album_art(
    root: &Path,
    dir_device_path: &str,
    tracks: &[&Track],
) -> AppResult<Vec<ValidationIssue>> {
    let mut issues = Vec::new();
    let host_dir = to_host_path(root, dir_device_path)?;

    let mut has_usable_sidecar = false;
    let mut has_png_only_candidate = false;

    if let Ok(entries) = fs::read_dir(&host_dir) {
        for entry in entries.filter_map(Result::ok) {
            let path = entry.path();
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .map(str::to_ascii_lowercase)
                .unwrap_or_default();
            let image_device_path =
                to_device_path(root, &path).unwrap_or_else(|_| dir_device_path.to_string());
            match ext.as_str() {
                "jpg" | "jpeg" => {
                    let bytes = fs::read(&path)?;
                    match classify_jpeg(&bytes) {
                        JpegKind::Baseline => has_usable_sidecar = true,
                        JpegKind::Progressive => issues.push(ValidationIssue {
                            device_path: image_device_path,
                            severity: Severity::Error,
                            code: "art-progressive-jpeg".into(),
                            message:
                                "Progressive JPEG; Rockbox cannot decode it. Re-save as baseline JPEG."
                                    .into(),
                        }),
                        JpegKind::MultiScan => issues.push(ValidationIssue {
                            device_path: image_device_path,
                            severity: Severity::Error,
                            code: "art-multiscan-jpeg".into(),
                            message:
                                "Multi-scan JPEG; Rockbox requires a single interleaved scan."
                                    .into(),
                        }),
                        JpegKind::Invalid => issues.push(ValidationIssue {
                            device_path: image_device_path,
                            severity: Severity::Error,
                            code: "art-invalid-jpeg".into(),
                            message: "File has a .jpg extension but is not a valid JPEG.".into(),
                        }),
                    }
                }
                "bmp" => {
                    let bytes = fs::read(&path)?;
                    if bmp_is_rle(&bytes) {
                        issues.push(ValidationIssue {
                            device_path: image_device_path,
                            severity: Severity::Error,
                            code: "art-rle-bmp".into(),
                            message: "RLE-compressed BMP; Rockbox only reads uncompressed BMP."
                                .into(),
                        });
                    } else {
                        has_usable_sidecar = true;
                    }
                }
                "png" => has_png_only_candidate = true,
                _ => {}
            }
        }
    }

    let has_embedded = tracks.iter().any(|t| track_has_usable_embedded_art(root, t));

    if !has_usable_sidecar && has_png_only_candidate {
        issues.push(ValidationIssue {
            device_path: dir_device_path.to_string(),
            severity: Severity::Error,
            code: "art-png-only".into(),
            message:
                "Only PNG cover art found; Rockbox album art supports JPEG/BMP only. Convert to baseline JPEG (e.g. cover.jpg)."
                    .into(),
        });
    } else if !has_usable_sidecar && !has_embedded {
        issues.push(ValidationIssue {
            device_path: dir_device_path.to_string(),
            severity: Severity::Warning,
            code: "art-missing".into(),
            message:
                "No usable album art: no JPEG/BMP sidecar and no embedded JPEG. Add a cover.jpg to this folder."
                    .into(),
        });
    }

    Ok(issues)
}

/// Embedded art only counts if it is a JPEG (Rockbox ignores other formats
/// in ID3v2/MP4 tags) and is not progressive.
fn track_has_usable_embedded_art(root: &Path, track: &Track) -> bool {
    if !track.has_embedded_art {
        return false;
    }
    let Ok(host) = to_host_path(root, &track.device_path) else {
        return false;
    };
    let Ok(tagged) = lofty::read_from_path(&host) else {
        return false;
    };
    tagged
        .tags()
        .iter()
        .flat_map(|t| t.pictures())
        .any(|pic| {
            matches!(pic.mime_type(), Some(MimeType::Jpeg))
                && classify_jpeg(pic.data()) == JpegKind::Baseline
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Minimal marker stream: SOI + SOF0 + SOS + EOI.
    fn jpeg_with_sof(sof_marker: u8) -> Vec<u8> {
        let mut b = vec![0xFF, 0xD8];
        b.extend_from_slice(&[0xFF, sof_marker, 0x00, 0x04, 0x08, 0x00]); // SOF, len 4
        b.extend_from_slice(&[0xFF, 0xDA, 0x00, 0x02]); // SOS, len 2
        b.extend_from_slice(&[0x12, 0x34]); // entropy data
        b.extend_from_slice(&[0xFF, 0xD9]); // EOI
        b
    }

    #[test]
    fn detects_baseline_and_progressive_jpeg() {
        assert_eq!(classify_jpeg(&jpeg_with_sof(0xC0)), JpegKind::Baseline);
        assert_eq!(classify_jpeg(&jpeg_with_sof(0xC2)), JpegKind::Progressive);
        assert_eq!(classify_jpeg(b"notajpeg"), JpegKind::Invalid);
    }

    #[test]
    fn detects_multiscan_jpeg() {
        let mut b = vec![0xFF, 0xD8];
        b.extend_from_slice(&[0xFF, 0xC0, 0x00, 0x04, 0x08, 0x00]);
        b.extend_from_slice(&[0xFF, 0xDA, 0x00, 0x02, 0x11]); // scan 1
        b.extend_from_slice(&[0xFF, 0xDA, 0x00, 0x02, 0x22]); // scan 2
        b.extend_from_slice(&[0xFF, 0xD9]);
        assert_eq!(classify_jpeg(&b), JpegKind::MultiScan);
    }

    #[test]
    fn detects_rle_bmp() {
        let mut bmp = vec![0u8; 40];
        bmp[0] = b'B';
        bmp[1] = b'M';
        bmp[30] = 1; // BI_RLE8
        assert!(bmp_is_rle(&bmp));
        bmp[30] = 0;
        assert!(!bmp_is_rle(&bmp));
    }
}

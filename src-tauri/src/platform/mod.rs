//! Platform abstraction for enumerating candidate removable-media mounts.
//!
//! Only the Linux backend is implemented today. macOS (`/Volumes`) and
//! Windows (drive letters) backends can be added here later without touching
//! the rest of the app.

use std::path::PathBuf;

#[derive(Debug, Clone)]
pub struct MountPoint {
    pub path: PathBuf,
    pub fs_type: String,
}

#[cfg(target_os = "linux")]
mod linux;

#[cfg(target_os = "linux")]
pub use linux::{eject, list_mounts};

#[cfg(not(target_os = "linux"))]
pub fn list_mounts() -> Vec<MountPoint> {
    // TODO(macos/windows): enumerate /Volumes or drive letters.
    Vec::new()
}

#[cfg(not(target_os = "linux"))]
pub fn eject(_mount: &std::path::Path) -> Result<(), String> {
    // TODO(macos/windows): diskutil eject / RemoveDrive equivalents.
    Err("Eject is not supported on this platform yet".into())
}

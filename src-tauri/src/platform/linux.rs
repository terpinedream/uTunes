//! Linux mount enumeration via `/proc/mounts` and device ejection.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use super::MountPoint;

/// Mount-point prefixes where removable media typically appears.
const MEDIA_PREFIXES: [&str; 3] = ["/media/", "/run/media/", "/mnt/"];

/// Filesystems a Rockbox player can plausibly be formatted with.
const CANDIDATE_FS: [&str; 4] = ["vfat", "msdos", "exfat", "fat"];

pub fn list_mounts() -> Vec<MountPoint> {
    let Ok(contents) = fs::read_to_string("/proc/mounts") else {
        return Vec::new();
    };
    parse_proc_mounts(&contents)
}

fn parse_proc_mounts(contents: &str) -> Vec<MountPoint> {
    let mut mounts = Vec::new();
    for line in contents.lines() {
        let mut fields = line.split_whitespace();
        let (Some(_dev), Some(raw_path), Some(fs_type)) =
            (fields.next(), fields.next(), fields.next())
        else {
            continue;
        };
        let path = unescape_mount_path(raw_path);
        let in_media_dir = MEDIA_PREFIXES.iter().any(|p| path.starts_with(p));
        let is_fat = CANDIDATE_FS.contains(&fs_type);
        // Keep anything under a media directory (users may loop-mount images
        // or use unusual setups) plus FAT volumes mounted elsewhere.
        if in_media_dir || is_fat {
            mounts.push(MountPoint {
                path: PathBuf::from(path),
                fs_type: fs_type.to_string(),
            });
        }
    }
    mounts
}

/// Source block device for a mount point, from /proc/mounts.
fn source_device(mount: &Path) -> Option<String> {
    let contents = fs::read_to_string("/proc/mounts").ok()?;
    let wanted = mount.to_string_lossy();
    for line in contents.lines() {
        let mut fields = line.split_whitespace();
        let (Some(dev), Some(raw_path)) = (fields.next(), fields.next()) else {
            continue;
        };
        if unescape_mount_path(raw_path) == wanted {
            return Some(dev.to_string());
        }
    }
    None
}

/// Safely unmount (and, when possible, power off) the volume at `mount`.
///
/// Prefers `udisksctl`, which handles unprivileged unmounting of removable
/// media on modern desktops; falls back to plain `umount`.
pub fn eject(mount: &Path) -> Result<(), String> {
    let run = |program: &str, args: &[&str]| -> Result<bool, String> {
        match Command::new(program).args(args).output() {
            Ok(output) if output.status.success() => Ok(true),
            Ok(output) => Err(String::from_utf8_lossy(&output.stderr).trim().to_string()),
            Err(_) => Ok(false), // program not installed
        }
    };

    let device = source_device(mount);

    if let Some(dev) = &device {
        match run("udisksctl", &["unmount", "-b", dev]) {
            Ok(true) => {
                // Best-effort spin-down/power-off; ignore failures (e.g. one
                // of several partitions still mounted).
                let _ = run("udisksctl", &["power-off", "-b", dev]);
                return Ok(());
            }
            Ok(false) => {} // udisksctl missing, fall through to umount
            Err(err) => return Err(format!("udisksctl unmount failed: {err}")),
        }
    }

    match run("umount", &[&mount.to_string_lossy()]) {
        Ok(true) => Ok(()),
        Ok(false) => Err("neither udisksctl nor umount is available".into()),
        Err(err) => Err(format!("umount failed: {err}")),
    }
}

/// /proc/mounts escapes spaces and other characters as octal (`\040`).
fn unescape_mount_path(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut chars = raw.chars().peekable();
    while let Some(c) = chars.next() {
        if c != '\\' {
            out.push(c);
            continue;
        }
        let digits: String = chars.clone().take(3).collect();
        match (digits.len() == 3).then(|| u8::from_str_radix(&digits, 8).ok()).flatten() {
            Some(code) => {
                out.push(code as char);
                chars.nth(2);
            }
            None => out.push(c),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_filters_proc_mounts() {
        let sample = "\
proc /proc proc rw 0 0
/dev/nvme0n1p2 / ext4 rw 0 0
/dev/sdb1 /run/media/user/IPOD vfat rw 0 0
/dev/sdc1 /run/media/user/My\\040Disk ext4 rw 0 0
/dev/sdd1 /home/user/ipod-image vfat rw 0 0
";
        let mounts = parse_proc_mounts(sample);
        let paths: Vec<_> = mounts.iter().map(|m| m.path.display().to_string()).collect();
        assert!(paths.contains(&"/run/media/user/IPOD".to_string()));
        assert!(paths.contains(&"/run/media/user/My Disk".to_string()));
        assert!(paths.contains(&"/home/user/ipod-image".to_string()));
        assert!(!paths.contains(&"/".to_string()));
    }

    #[test]
    fn unescapes_octal() {
        assert_eq!(unescape_mount_path("/a\\040b"), "/a b");
        assert_eq!(unescape_mount_path("/plain"), "/plain");
    }
}

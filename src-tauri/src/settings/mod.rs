//! Read/write the Rockbox user settings file `/.rockbox/config.cfg`.
//!
//! The format is one `key: value` pair per line with `#` comments. Rockbox
//! only creates the file after the first settings change, so a missing file
//! is a normal, empty state. Writes preserve comments, blank lines, and key
//! order, only substituting changed values.

use std::collections::HashMap;
use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::error::AppResult;

pub const CONFIG_PATH: &str = ".rockbox/config.cfg";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SettingEntry {
    pub key: String,
    pub value: String,
}

fn parse_line(line: &str) -> Option<SettingEntry> {
    let trimmed = line.trim();
    if trimmed.is_empty() || trimmed.starts_with('#') {
        return None;
    }
    let (key, value) = trimmed.split_once(':')?;
    Some(SettingEntry {
        key: key.trim().to_string(),
        value: value.trim().to_string(),
    })
}

pub fn parse_config(contents: &str) -> Vec<SettingEntry> {
    contents.lines().filter_map(parse_line).collect()
}

/// Read the device's config.cfg. Missing file -> empty list.
pub fn read_config(root: &Path) -> AppResult<Vec<SettingEntry>> {
    let path = root.join(CONFIG_PATH);
    if !path.is_file() {
        return Ok(Vec::new());
    }
    Ok(parse_config(&fs::read_to_string(path)?))
}

/// Substitute updated values into the original text, leaving comments,
/// blank lines, unknown lines, and ordering untouched.
pub fn apply_updates(original: &str, updates: &[SettingEntry]) -> String {
    let map: HashMap<&str, &str> = updates
        .iter()
        .map(|e| (e.key.as_str(), e.value.as_str()))
        .collect();

    let mut out = String::with_capacity(original.len());
    for line in original.lines() {
        match parse_line(line).and_then(|e| {
            map.get(e.key.as_str())
                .filter(|new| **new != e.value)
                .map(|new| (e.key, new))
        }) {
            Some((key, new_value)) => out.push_str(&format!("{key}: {new_value}")),
            None => out.push_str(line),
        }
        out.push('\n');
    }
    out
}

/// Write updated settings back to config.cfg (atomic temp + rename).
///
/// This intentionally touches a file under `.rockbox/`: editing the user
/// settings file is the whole point, and it is user data, not firmware.
pub fn write_config(root: &Path, updates: &[SettingEntry]) -> AppResult<()> {
    let path = root.join(CONFIG_PATH);
    let original = if path.is_file() {
        fs::read_to_string(&path)?
    } else {
        String::new()
    };
    let updated = apply_updates(&original, updates);
    let tmp = path.with_extension("cfg.tmp");
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(&tmp, updated)?;
    fs::rename(&tmp, &path)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = "\
# .rockbox/config.cfg
volume: -20
shuffle: off
repeat: all

# comment in the middle
backlight timeout: 15
";

    #[test]
    fn parses_config_lines() {
        let entries = parse_config(SAMPLE);
        assert_eq!(entries.len(), 4);
        assert_eq!(entries[0].key, "volume");
        assert_eq!(entries[0].value, "-20");
        assert_eq!(entries[3].key, "backlight timeout");
        assert_eq!(entries[3].value, "15");
    }

    #[test]
    fn applies_updates_preserving_comments_and_order() {
        let updates = vec![
            SettingEntry {
                key: "shuffle".into(),
                value: "on".into(),
            },
            SettingEntry {
                key: "volume".into(),
                value: "-20".into(), // unchanged
            },
        ];
        let updated = apply_updates(SAMPLE, &updates);
        assert!(updated.contains("# .rockbox/config.cfg\n"));
        assert!(updated.contains("shuffle: on\n"));
        assert!(updated.contains("volume: -20\n"));
        assert!(updated.contains("# comment in the middle\n"));
        // Order is preserved.
        let vol = updated.find("volume").unwrap();
        let shuf = updated.find("shuffle").unwrap();
        assert!(vol < shuf);
    }
}

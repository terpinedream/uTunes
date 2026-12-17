# uTunes

A lightweight, open-source desktop library manager for iPods and other music
players running [Rockbox](https://www.rockbox.org/). iTunes, revived, minus the
weight: uTunes talks to your player as a plain USB drive and follows Rockbox's
own filesystem, playlist, and album-art conventions.

![uTunes library view with album-grouped tracks and the playlists panel](media/landing.png)

## Features

- **Device detection** — finds mounted Rockbox volumes by looking for
  `.rockbox/rockbox-info.txt` and shows the target, build version, and free
  space. A manual "Choose folder…" picker covers unusual mounts.
- **Library browser** — scans `Music/`, reads tags (via lofty), and groups
  tracks by folder with search filtering and per-entry album-art previews
  (showing the art Rockbox itself would pick up).
- **Side-by-side playlist editing** — tick songs in the library to build a
  playlist; reorder and remove on the right. Playlists are written as UTF-8
  `.m3u8` files with device-absolute paths into `Playlists/`, exactly how
  Rockbox's Playlist Catalogue expects them.
- **Staged file management** — adds, moves, renames, and deletes are all
  staged and applied in one bulk "Save to player" commit with live progress,
  cutting down on incremental USB waits. Discard anytime before saving.
- **Bulk prefix renaming** — detects files named `Artist - Title.ext` or
  `Artist - Album - 07 - Title.ext` whose prefixes match the track's tags or
  folders and offers one-click staged renames, with an option to keep or add
  `NN Title.ext` track numbers.
- **Rockbox compatibility checkup** — flags album art and metadata the player
  can't handle: progressive/multi-scan JPEGs, RLE-compressed BMPs, PNG-only
  covers, unreadable or missing tags, and tag strings over Rockbox's metadata
  buffer limits. Clicking an issue jumps to the file in the library view.
- **Artwork browser** — a per-album art gallery; click an album to open its
  folder in your file manager to fix or restore cover files.
- **Settings editor** — view and edit the player's `/.rockbox/config.cfg`
  from the GUI, preserving comments and ordering, with color previews for
  hex-color settings and a graphical equalizer editor for the EQ bands.
- **Backups** — back up settings, music, and playlists to a folder on your
  PC (manually or automatically after each save) and restore from any
  previous backup.
- **Safe eject** — one-click unmount (udisksctl with umount fallback) once
  all staged changes are saved or discarded.

## Screenshots

| Graphical equalizer editor | Backups |
| --- | --- |
| ![Equalizer editor with per-band gain sliders and frequency/Q inputs](media/EQ.png) | ![Backups dialog with folder, content selection, and restore options](media/backups.png) |

## Requirements

- Linux (first-class today; the platform layer is structured so macOS and
  Windows mount backends can be added later)
- A player with Rockbox installed, mounted as USB mass storage (FAT32)
- To build: Rust (stable), Node.js 20+, and the
  [Tauri Linux prerequisites](https://v2.tauri.app/start/prerequisites/)
  (`webkit2gtk-4.1`, `gtk3`)

## Install (Linux)

Build a release binary and register uTunes with your application launcher
(installs to `~/.local/bin`, `~/.local/share/applications`, and the hicolor
icon theme — no root required):

```sh
scripts/install-desktop.sh --build
```

Re-run it after pulling changes to update the installed copy. Remove with
`scripts/install-desktop.sh --uninstall`.

## Development

```sh
npm install
npm run tauri dev     # run the app with hot reload
npm run tauri build   # produce a release bundle
```

Backend tests (M3U parsing, path safety, JPEG/BMP classification, staged
commits, and an end-to-end fixture-device flow):

```sh
cd src-tauri && cargo test
```

## Rockbox caveats worth knowing

- After saving changes, update the on-device database yourself:
  **Settings → General → Database → Update Now** (or enable auto-update).
  There is no way to trigger it from the PC.
- Rockbox volumes must be FAT32; individual files are capped at 4 GB.
- Album art must be baseline JPEG or uncompressed BMP. PNG works in the image
  viewer plugin but **not** as album art — the checkup tab will catch this.
- Always eject the player safely before unplugging.

## Architecture

- `src-tauri/src/` — Rust backend: `device` (detection + safe path mapping),
  `library` (scan + tags), `playlist` (M3U8 I/O), `validate` (compatibility
  checks), `staging` (job queue + bulk commit), `platform` (per-OS mount
  enumeration), `commands` (thin Tauri IPC wrappers).
- `src/` — React frontend: feature folders under `src/features/`, shared
  store/API/types under `src/shared/`.

All writes are confined to the selected device root, and the `.rockbox`
firmware directory is never modified (except `.rockbox/albumart/`, which
holds user album art).

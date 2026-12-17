#!/usr/bin/env bash
# Install uTunes for the current user: binary, icons, and a .desktop entry
# so it shows up in GUI application launchers.
#
# Usage:
#   scripts/install-desktop.sh            # install from an existing release build
#   scripts/install-desktop.sh --build    # run `npm run tauri build` first
#   scripts/install-desktop.sh --uninstall

set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BINARY="$REPO_DIR/src-tauri/target/release/utunes"

BIN_DIR="$HOME/.local/bin"
APP_DIR="$HOME/.local/share/applications"
ICON_DIR="$HOME/.local/share/icons/hicolor"
DESKTOP_FILE="$APP_DIR/utunes.desktop"

if [[ "${1:-}" == "--uninstall" ]]; then
  rm -f "$BIN_DIR/utunes" "$DESKTOP_FILE" \
    "$ICON_DIR/32x32/apps/utunes.png" \
    "$ICON_DIR/128x128/apps/utunes.png" \
    "$ICON_DIR/256x256/apps/utunes.png"
  command -v update-desktop-database >/dev/null && update-desktop-database "$APP_DIR" || true
  echo "uTunes uninstalled."
  exit 0
fi

if [[ "${1:-}" == "--build" ]]; then
  (cd "$REPO_DIR" && npm run tauri build -- --no-bundle)
fi

if [[ ! -x "$BINARY" ]]; then
  echo "Release binary not found at $BINARY" >&2
  echo "Run: npm run tauri build -- --no-bundle   (or pass --build)" >&2
  exit 1
fi

# Binary
install -Dm755 "$BINARY" "$BIN_DIR/utunes"

# Icons (hicolor theme, per-user)
install -Dm644 "$REPO_DIR/src-tauri/icons/32x32.png" "$ICON_DIR/32x32/apps/utunes.png"
install -Dm644 "$REPO_DIR/src-tauri/icons/128x128.png" "$ICON_DIR/128x128/apps/utunes.png"
install -Dm644 "$REPO_DIR/src-tauri/icons/128x128@2x.png" "$ICON_DIR/256x256/apps/utunes.png"

# Launcher entry
mkdir -p "$APP_DIR"
cat > "$DESKTOP_FILE" <<EOF
[Desktop Entry]
Type=Application
Name=uTunes
GenericName=Music Player Manager
Comment=Manage music, playlists, and settings on Rockbox players
Exec=$BIN_DIR/utunes
Icon=utunes
Terminal=false
Categories=AudioVideo;Audio;
Keywords=rockbox;ipod;mp3;music;playlist;
StartupWMClass=uTunes
EOF

command -v update-desktop-database >/dev/null && update-desktop-database "$APP_DIR" || true
command -v gtk-update-icon-cache >/dev/null && gtk-update-icon-cache -q -t "$ICON_DIR" 2>/dev/null || true

echo "Installed:"
echo "  $BIN_DIR/utunes"
echo "  $DESKTOP_FILE"
echo "uTunes should now appear in your application launcher."

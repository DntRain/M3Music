#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)"
BIN_DIR="$HOME/.local/bin"
APP_DIR="$HOME/.local/share/applications"
ICON_PNG_DIR="$HOME/.local/share/icons/hicolor/256x256/apps"
ICON_SVG_DIR="$HOME/.local/share/icons/hicolor/scalable/apps"

(cd "$ROOT" && npm run setup:desktop)
chmod +x "$ROOT/scripts/m3-launch.sh"

mkdir -p "$BIN_DIR" "$APP_DIR" "$ICON_PNG_DIR" "$ICON_SVG_DIR"

ln -sfn "$ROOT/scripts/m3-launch.sh" "$BIN_DIR/aoko"
ln -sfn "$ROOT/scripts/m3-launch.sh" "$BIN_DIR/m3"
cp "$ROOT/apps/desktop/assets/icon.png" "$ICON_PNG_DIR/m3-music.png"
cp "$ROOT/apps/desktop/assets/m3-icon.svg" "$ICON_SVG_DIR/m3-music.svg"

cat > "$APP_DIR/m3-music.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Aoko Music
GenericName=Multi-Platform Music Hub
Comment=Unified music player for YouTube Music, QQ Music, Apple Music, Bilibili & Local Audio
Exec="$BIN_DIR/aoko" %U
Icon=m3-music
Terminal=false
StartupWMClass=@m3/desktop
Categories=AudioVideo;Audio;Music;Player;
Keywords=music;player;aoko;m3;youtube;qq;apple;bilibili;
Actions=ToggleWindow;PlayPause;Next;Previous;

[Desktop Action ToggleWindow]
Name=显示 / 隐藏 Aoko Music
Exec="$BIN_DIR/aoko" --toggle

[Desktop Action PlayPause]
Name=播放 / 暂停
Exec=playerctl -p m3,chromium play-pause

[Desktop Action Next]
Name=下一首
Exec=playerctl -p m3,chromium next

[Desktop Action Previous]
Name=上一首
Exec=playerctl -p m3,chromium previous
EOF

update-desktop-database "$APP_DIR" >/dev/null 2>&1 || true
gtk-update-icon-cache -f -t "$HOME/.local/share/icons/hicolor" >/dev/null 2>&1 || true

echo "Installed: $BIN_DIR/aoko, $BIN_DIR/m3 and $APP_DIR/m3-music.desktop"

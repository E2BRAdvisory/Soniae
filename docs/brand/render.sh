#!/usr/bin/env bash
# Renders the raster brand assets from the SVG sources in docs/brand.
# Manual tool (not run by CI): needs rsvg-convert (brew install librsvg) and,
# for the .icns files, macOS iconutil. Commit the outputs.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
b="$root/build"; pub="$root/frontend/public"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
r() { rsvg-convert -w "$2" -h "$2" "$here/$1" -o "$3"; }

# App icon: wails3 generate icons (task common:generate:icons) derives
# build/darwin/icons.icns, build/windows/icon.ico and build/darwin/Assets.car.
r soniae-appicon.svg 1024 "$b/appicon.png"
# Icon Composer source for Assets.car: the mark alone, the navy fill is in icon.json.
cp "$here/soniae-mark-reverse.svg" "$b/appicon.icon/Assets/soniae_mark.svg"

# Linux (nfpm): hicolor sizes plus the scalable SVG.
mkdir -p "$b/linux/icons"
for s in 128 256 512; do r soniae-appicon.svg "$s" "$b/linux/icons/soniae-$s.png"; done
cp "$here/soniae-appicon.svg" "$b/linux/icons/soniae.svg"

# macOS DMG: background and the document icon.
rsvg-convert -w 540 -h 380 "$here/dmg-background.svg" -o "$b/darwin/dmg-background.png"
r soniae-document.svg 1024 "$b/darwin/dmg-file-icon.png"
if command -v iconutil >/dev/null; then
  set_dir="$tmp/doc.iconset"; mkdir -p "$set_dir"
  for s in 16 32 128 256 512; do
    r soniae-document.svg "$s" "$set_dir/icon_${s}x${s}.png"
    r soniae-document.svg "$((s * 2))" "$set_dir/icon_${s}x${s}@2x.png"
  done
  iconutil -c icns "$set_dir" -o "$b/darwin/dmg-file-icon.icns"
fi

# Frontend: favicon (SVG with a dark variant) and PNG fallbacks.
mkdir -p "$pub"
cp "$here/favicon.svg" "$pub/favicon.svg"
rsvg-convert -w 32 -h 32 "$here/favicon.svg" -o "$pub/favicon-32.png"
r soniae-appicon-square.svg 180 "$pub/apple-touch-icon.png"

# Previews for the README of the brand kit.
mkdir -p "$here/png"
r soniae-mark.svg 512 "$here/png/soniae-mark.png"
r soniae-appicon.svg 512 "$here/png/soniae-appicon.png"
rsvg-convert -w 1200 "$here/soniae-lockup.svg" -o "$here/png/soniae-lockup.png"
rsvg-convert -w 1200 "$here/soniae-lockup-reverse.svg" -o "$here/png/soniae-lockup-reverse.png"
echo "brand assets rendered"

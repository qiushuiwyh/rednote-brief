#!/bin/bash
set -euo pipefail
out=${1:?请指定输出目录}
mkdir -p "$out"
out=$(cd "$out" && pwd)
cd "$(dirname "$0")/../.."
bundle="$out/半刻.app"
[[ ! -e "$bundle" ]] || { echo '请指定新的输出目录'; exit 1; }
c="$bundle/Contents"
r="$c/Resources"
mkdir -p "$c/MacOS" "$c/Helpers" "$r"
cp LICENSE "$r"
if [[ -n "${HELPER:-}" ]]; then cp "$HELPER" "$c/Helpers/codex-helper"
else bash mac/desktop/build-helper.sh "$c/Helpers"; fi
python3 -B mac/desktop/page.py "$r/index.html"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
{
 echo '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 144 144" fill="#b64224"><rect x="14" y="14" width="116" height="116" rx="26" fill="#f8f7f2"/><g transform="translate(24 24)">'
 sed -n '/<g /,/<\/g>/p' extension/mark.svg
 echo '</g></svg>'
} > "$tmp/mark.svg"
icons="$tmp/Halftick.iconset"
mkdir "$icons"
for size in 16 32 128 256 512; do
 file="$icons/icon_${size}x${size}"
 sips -s format png -z "$size" "$size" "$tmp/mark.svg" --out "$file.png" >/dev/null
 sips -s format png -z "$((size*2))" "$((size*2))" "$tmp/mark.svg" --out "$file@2x.png" >/dev/null
done
iconutil -c icns "$icons" -o "$r/Halftick.icns"
identifier=org.halftick.desktop
options=(-O)
if [[ "${CHECK:-}" == 1 ]]; then options=(-O -D CHECK mac/desktop/check.swift); identifier=$identifier.check; fi
cat > "$c/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>Halftick</string>
<key>CFBundleIdentifier</key><string>$identifier</string>
<key>CFBundleName</key><string>半刻</string>
<key>CFBundleIconFile</key><string>Halftick</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>0.11.0</string>
<key>CFBundleVersion</key><string>11</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>NSHighResolutionCapable</key><true/>
<key>NSPrincipalClass</key><string>NSApplication</string>
</dict></plist>
PLIST
swiftc -sdk "${SDKROOT:-$(xcrun --show-sdk-path)}" -target arm64-apple-macosx14.0 -swift-version 5 mac/desktop/main.swift "${options[@]}" -o "$c/MacOS/Halftick"
codesign --force --sign - "$bundle"
codesign --verify --strict --deep "$bundle"

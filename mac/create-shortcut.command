#!/bin/zsh -f
# Build a tiny local launcher, with no account data or Chrome profile in the bundle.
set -euo pipefail
umask 077
fail() { print -u2 -r -- "$1"; exit 1; }

dest="$HOME/Desktop/半刻.app"
[[ -d "$HOME/Desktop" ]] || fail '未找到桌面文件夹。'
[[ ! -e "$dest" && ! -L "$dest" ]] || fail '桌面已有「半刻.app」。如需重新创建，请先将原文件改名或移走。'
manifest="$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts/org.rednotebrief.local.json"
id=''
case "$#" in
  0)
    if [[ -f "$manifest" ]]; then
      [[ "$(/usr/bin/plutil -extract allowed_origins raw -o - "$manifest")" == 1 ]] ||
        fail '无法确认唯一的扩展 ID，请指定 --extension-id 或 --web。'
      origin=$(/usr/bin/plutil -extract allowed_origins.0 raw -o - "$manifest")
      [[ "$origin" =~ '^chrome-extension://([a-p]{32})/$' ]] || fail '本机助手的扩展地址无效。'
      id="$match[1]"
    fi ;;
  1) [[ "$1" == --web ]] || fail '可用参数为 --web 或 --extension-id 扩展ID。' ;;
  2) [[ "$1" == --extension-id && "$2" =~ '^[a-p]{32}$' ]] || fail '请传入 --extension-id 和 32 位小写 a 到 p 的扩展 ID。'
     id="$2" ;;
  *) fail '可用参数为 --web 或 --extension-id 扩展ID。' ;;
esac

# The only variable embedded in a command is a validated extension ID.
if [[ -n "$id" ]]; then
  mode='Chrome 扩展版'
  launch="/usr/bin/open -b com.google.Chrome chrome-extension://$id/search.html"
else
  mode='网页版'
  launch='/usr/bin/open https://qiushuiwyh.github.io/rednote-brief/'
fi
tmp=$(/usr/bin/mktemp -d "${TMPDIR:-/tmp}/halftick.XXXXXXXX")
trap '/bin/rm -rf "$tmp"' EXIT
app="$tmp/半刻.app"
/usr/bin/osacompile -o "$app" -e "do shell script \"$launch\"" 2>"$tmp/build.log" ||
  fail "创建失败，$(<"$tmp/build.log")"

# Render the project's original vector mark on a warm, rounded tile.
logo="${0:A:h}/../extension/mark.svg"
[[ -r "$logo" ]] || fail '请将 mac 和 extension 文件夹保存在同一目录。'
{
  print '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 144 144" fill="#b64224">'
  print '<rect x="14" y="14" width="116" height="116" rx="26" fill="#f8f7f2"/><g transform="translate(24 24)">'
  /usr/bin/sed -n '/<g /,/<\/g>/p' "$logo"
  print '</g></svg>'
} > "$tmp/mark.svg"
icons="$tmp/Halftick.iconset"
/bin/mkdir "$icons"
for size in 16 32 128 256 512; do
  file="$icons/icon_${size}x${size}"
  /usr/bin/sips -s format png -z "$size" "$size" "$tmp/mark.svg" --out "$file.png" >/dev/null
  /usr/bin/sips -s format png -z "$((size*2))" "$((size*2))" "$tmp/mark.svg" --out "$file@2x.png" >/dev/null
done
/usr/bin/iconutil -c icns "$icons" -o "$app/Contents/Resources/Halftick.icns"
plist="$app/Contents/Info.plist"
/usr/bin/plutil -remove CFBundleIconName "$plist" 2>/dev/null || true
/usr/bin/plutil -replace CFBundleIconFile -string Halftick.icns "$plist"
/usr/bin/plutil -replace CFBundleIdentifier -string io.github.qiushuiwyh.halftick.launcher "$plist"
/usr/bin/plutil -replace LSUIElement -bool true "$plist"
/usr/bin/codesign --force --sign - "$app" 2>"$tmp/sign.log" ||
  fail "本地签名失败，$(<"$tmp/sign.log")"
/usr/bin/codesign --verify --strict "$app"
/bin/mv -n "$app" "$dest"
[[ ! -e "$app" ]] || fail '无法写入桌面，原有文件保持不变。'
print -r -- "桌面已创建「半刻」，双击打开 $mode。"

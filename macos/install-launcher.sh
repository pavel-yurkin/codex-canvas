#!/bin/bash
set -euo pipefail

project=$(cd "$(dirname "$0")/.." && pwd -P)
applications="$HOME/Applications"
destination="$applications/Orbis.app"
legacy="$applications/Codex Canvas.app"
# The bundle identifier also identifies the existing WebKit data store.
bundle_id=local.codex-canvas.launcher

read_key() {
    /usr/bin/plutil -extract "$2" raw "$1/Contents/Info.plist" 2>/dev/null || true
}

matches_launcher() {
    [[ -d "$1" && ! -L "$1" && $(read_key "$1" CFBundleIdentifier) == "$bundle_id" &&
        $(read_key "$1" CanvasProjectPath) == "$project" && $(read_key "$1" CFBundleExecutable) == "$2" ]]
}

mkdir -p "$applications"
previous=""
if [[ -e "$destination" || -L "$destination" ]]; then
    if ! matches_launcher "$destination" Orbis; then
        echo "Другое приложение уже использует путь $destination." >&2
        exit 1
    fi
    previous="$destination"
elif matches_launcher "$legacy" CodexCanvas; then
    previous="$legacy"
fi

if [[ ! -r "$project/dist/index.html" ]]; then
    (cd "$project" && pnpm install --frozen-lockfile && pnpm build)
fi

stage=$(/usr/bin/mktemp -d)
trap '/bin/rm -rf -- "$stage"' EXIT
app="$stage/Orbis.app"
contents="$app/Contents"
mkdir -p "$contents/MacOS" "$contents/Resources"

export MACOSX_DEPLOYMENT_TARGET=13.0
/usr/bin/xcrun swiftc -parse-as-library -O -framework AppKit -framework WebKit \
    "$project/macos/launcher.swift" -o "$contents/MacOS/Orbis"
/usr/bin/xcrun swift "$project/macos/make-icon.swift" "$project/public/orbis.svg" "$stage/Orbis.iconset"
/usr/bin/iconutil -c icns "$stage/Orbis.iconset" -o "$contents/Resources/AppIcon.icns"

cat > "$contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key><string>ru</string>
  <key>CFBundleDisplayName</key><string>Orbis</string>
  <key>CFBundleExecutable</key><string>Orbis</string>
  <key>CFBundleIconFile</key><string>AppIcon.icns</string>
  <key>CFBundleIdentifier</key><string>local.codex-canvas.launcher</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleName</key><string>Orbis</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.5.0</string>
  <key>CFBundleVersion</key><string>6</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.productivity</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSExceptionDomains</key>
    <dict>
      <key>127.0.0.1</key>
      <dict>
        <key>NSExceptionAllowsInsecureHTTPLoads</key><true/>
      </dict>
    </dict>
  </dict>
</dict>
</plist>
PLIST

plist="$contents/Info.plist"
/usr/bin/plutil -insert CanvasProjectPath -string "$project" "$plist"
copy_setting() {
    local value=""
    if [[ -n "$previous" ]]; then value=$(read_key "$previous" "$1"); fi
    if [[ $# == 2 ]]; then value="$2"; fi
    if [[ -n "$value" ]]; then /usr/bin/plutil -insert "$1" -string "$value" "$plist"; fi
}
copy_setting CanvasVaultPath ${CANVAS_VAULT_DIR+"$CANVAS_VAULT_DIR"}
copy_setting CanvasNodePath ${CANVAS_NODE_BIN+"$CANVAS_NODE_BIN"}
copy_setting CanvasCodexPath ${CANVAS_CODEX_BIN+"$CANVAS_CODEX_BIN"}
copy_setting CanvasCodexHome ${CODEX_HOME+"$CODEX_HOME"}
/usr/bin/codesign --force --sign - "$app"
/usr/bin/codesign --verify --strict "$app"

if [[ -n "$previous" ]]; then
    binary="$previous/Contents/MacOS/$(read_key "$previous" CFBundleExecutable)"
    if /usr/sbin/lsof -t -a -d txt "$binary" >/dev/null 2>&1; then
        echo "Заверши работу приложения $(basename "$previous" .app) перед обновлением." >&2
        exit 1
    fi
    backup="$stage/Previous.app"
    if [[ "$previous" == "$legacy" ]]; then
        # Preserve the old launcher outside Applications so Launch Services sees only Orbis.
        support="$HOME/Library/Application Support/Codex Canvas"
        mkdir -p "$support"
        backup=$(/usr/bin/mktemp -d "$support/LauncherBackup.XXXXXXXX")/CodexCanvas.backup
    fi
    /bin/mv "$previous" "$backup"
fi
if ! /bin/mv "$app" "$destination"; then
    if [[ -n "$previous" ]]; then /bin/mv "$backup" "$previous"; fi
    exit 1
fi

echo "$destination"

#!/bin/bash
set -euo pipefail

project=$(cd "$(dirname "$0")/.." && pwd -P)
applications="$HOME/Applications"
destination="$applications/Codex Canvas.app"
bundle_id=local.codex-canvas.launcher

if [[ ! -r "$project/dist/index.html" ]]; then
    (cd "$project" && pnpm install && pnpm build)
fi

mkdir -p "$applications"
if [[ -e "$destination" && $(/usr/bin/plutil -extract CFBundleIdentifier raw "$destination/Contents/Info.plist" 2>/dev/null || true) != "$bundle_id" ]]; then
    echo "Другое приложение уже использует путь $destination." >&2
    exit 1
fi

stage=$(/usr/bin/mktemp -d)
trap '/bin/rm -rf -- "$stage"' EXIT
app="$stage/Codex Canvas.app"
contents="$app/Contents"
mkdir -p "$contents/MacOS" "$contents/Resources"

export MACOSX_DEPLOYMENT_TARGET=13.0
/usr/bin/xcrun swiftc -parse-as-library -O -framework AppKit -framework WebKit \
    "$project/macos/launcher.swift" -o "$contents/MacOS/CodexCanvas"
/usr/bin/xcrun swift "$project/macos/make-icon.swift" "$stage/CodexCanvas.iconset"
/usr/bin/iconutil -c icns "$stage/CodexCanvas.iconset" -o "$contents/Resources/AppIcon.icns"

cat > "$contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key><string>ru</string>
  <key>CFBundleDisplayName</key><string>Codex Canvas</string>
  <key>CFBundleExecutable</key><string>CodexCanvas</string>
  <key>CFBundleIconFile</key><string>AppIcon.icns</string>
  <key>CFBundleIdentifier</key><string>local.codex-canvas.launcher</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleName</key><string>Codex Canvas</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.4.0</string>
  <key>CFBundleVersion</key><string>4</string>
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
if [[ -n "${CANVAS_VAULT_DIR:-}" ]]; then /usr/bin/plutil -insert CanvasVaultPath -string "$CANVAS_VAULT_DIR" "$plist"; fi
if [[ -n "${CANVAS_NODE_BIN:-}" ]]; then /usr/bin/plutil -insert CanvasNodePath -string "$CANVAS_NODE_BIN" "$plist"; fi
if [[ -n "${CANVAS_CODEX_BIN:-}" ]]; then /usr/bin/plutil -insert CanvasCodexPath -string "$CANVAS_CODEX_BIN" "$plist"; fi
if [[ -n "${CODEX_HOME:-}" ]]; then /usr/bin/plutil -insert CanvasCodexHome -string "$CODEX_HOME" "$plist"; fi
/usr/bin/codesign --force --sign - "$app"
/usr/bin/codesign --verify --strict "$app"

backup="$stage/Previous.app"
if [[ -e "$destination" ]]; then /bin/mv "$destination" "$backup"; fi
if ! /bin/mv "$app" "$destination"; then
    if [[ -e "$backup" ]]; then /bin/mv "$backup" "$destination"; fi
    exit 1
fi

echo "$destination"

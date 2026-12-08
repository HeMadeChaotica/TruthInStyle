#!/bin/zsh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DESKTOP_ROOT="$ROOT/desktop/macos"
DIST_ROOT="$DESKTOP_ROOT/dist"
STAGING_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/chaotica-build.XXXXXX")"
trap 'rm -rf "$STAGING_ROOT"' EXIT
APP_NAME="CHAOTICA"
APP_BUNDLE="$STAGING_ROOT/$APP_NAME.app"
ZIP_PATH="$DIST_ROOT/$APP_NAME-macOS.zip"
STAFF_NAME="CHAOTICA Staff"
STAFF_BUNDLE="$STAGING_ROOT/$STAFF_NAME.app"
STAFF_ZIP_PATH="$DIST_ROOT/CHAOTICA-Staff-macOS.zip"

sign_bundle() {
  local bundle="$1"
  local attempt
  for attempt in 1 2 3; do
    xattr -cr "$bundle"
    xattr -d com.apple.FinderInfo "$bundle" 2>/dev/null || true
    xattr -d 'com.apple.fileprovider.fpfs#P' "$bundle" 2>/dev/null || true
    if codesign --force --deep --sign - "$bundle"; then return 0; fi
  done
  return 1
}

rm -f "$ZIP_PATH" "$STAFF_ZIP_PATH"
mkdir -p "$DIST_ROOT"
mkdir -p "$APP_BUNDLE/Contents/MacOS" "$APP_BUNDLE/Contents/Resources"
mkdir -p "$STAFF_BUNDLE/Contents/MacOS" "$STAFF_BUNDLE/Contents/Resources"

swiftc "$DESKTOP_ROOT/Shared/ChaoticaModifierChordRecognizer.swift" \
  "$DESKTOP_ROOT/Shared/StaffReminderConfiguration.swift" \
  "$DESKTOP_ROOT/TruthInStyle/Sources/main.swift" \
  -framework Cocoa \
  -framework WebKit \
  -framework LocalAuthentication \
  -framework Security \
  -o "$APP_BUNDLE/Contents/MacOS/$APP_NAME"

cp "$DESKTOP_ROOT/TruthInStyle/Resources/Info.plist" "$APP_BUNDLE/Contents/Info.plist"
cp "$DESKTOP_ROOT/TruthInStyle/Resources/CHAOTICA.icns" "$APP_BUNDLE/Contents/Resources/CHAOTICA.icns"
cp "$ROOT/public/opening/chaotica-opening-dormant-v1.png" "$APP_BUNDLE/Contents/Resources/OpeningGate.png"
sign_bundle "$APP_BUNDLE"

swiftc "$DESKTOP_ROOT/Shared/ChaoticaModifierChordRecognizer.swift" \
  "$DESKTOP_ROOT/Shared/StaffReminderConfiguration.swift" \
  "$DESKTOP_ROOT/ChaoticaShrine/Sources/main.swift" \
  -framework Cocoa \
  -framework ApplicationServices \
  -framework QuartzCore \
  -o "$STAFF_BUNDLE/Contents/MacOS/$STAFF_NAME"

cp "$DESKTOP_ROOT/ChaoticaShrine/Resources/Info.plist" "$STAFF_BUNDLE/Contents/Info.plist"
cp "$DESKTOP_ROOT/TruthInStyle/Resources/CHAOTICA.icns" "$STAFF_BUNDLE/Contents/Resources/CHAOTICA.icns"
cp "$DESKTOP_ROOT/ChaoticaShrine/Resources/HopewoodLifeStaff-v2.png" "$STAFF_BUNDLE/Contents/Resources/HopewoodLifeStaff-v2.png"
sign_bundle "$STAFF_BUNDLE"

COPYFILE_DISABLE=1 ditto -c -k --norsrc --noextattr --keepParent "$APP_BUNDLE" "$ZIP_PATH"
COPYFILE_DISABLE=1 ditto -c -k --norsrc --noextattr --keepParent "$STAFF_BUNDLE" "$STAFF_ZIP_PATH"

echo "Packaged: $ZIP_PATH"
echo "Packaged: $STAFF_ZIP_PATH"

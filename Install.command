#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
echo "MQTT Menubar 1.2.0 build 120  |  Local installation"
if [[ "$(uname -s)" != Darwin ]]; then
    echo "Run this installer on a Mac with macOS 12 or later."
    exit 1
fi
if ! /usr/bin/xcode-select -p >/dev/null 2>&1 || ! /usr/bin/xcrun --find clang >/dev/null 2>&1; then
    echo "Apple's free Command Line Tools are needed once to build the app."
    echo "Finish Apple's installer, then run Install.command again."
    /usr/bin/xcode-select --install || true
    exit 1
fi
root="$HOME/Applications"
dest="$root/MQTT Menubar.app"
mkdir -p "$root"
check_destination() {
    if [[ -e "$dest" || -L "$dest" ]]; then
        if [[ -L "$dest" || ! -d "$dest" ]] || \
           [[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$dest/Contents/Info.plist" 2>/dev/null || true)" != io.github.n3bkv.mqttmenubar ]]; then
            echo "An unrecognized item exists at $dest. Leaving it in place."
            exit 1
        fi
        if /usr/bin/pgrep -u "$(id -u)" -x MQTTMenubar >/dev/null; then
            echo "Choose Quit MQTT Menubar from its menu and run this installer again."
            exit 1
        fi
    fi
}
check_destination
work="$(mktemp -d "$root/.mqttmenubar-build.XXXXXXXX")"
trap 'rm -rf "$work"' EXIT
app="$work/MQTT Menubar.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp source/Info.plist "$app/Contents/Info.plist"
cp source/model.js source/ui.js source/dashboard.html "$app/Contents/Resources/"
echo "Building the native menu bar app for this Mac…"
/usr/bin/xcrun --sdk macosx clang -O2 -fobjc-arc -Wall -mmacosx-version-min=12.0 \
    -framework Network -framework Security -framework WebKit -framework Cocoa -framework JavaScriptCore source/main.m -o "$app/Contents/MacOS/MQTTMenubar"
/usr/bin/plutil -lint "$app/Contents/Info.plist"
/usr/bin/codesign --force --sign - --identifier io.github.n3bkv.mqttmenubar "$app"
/usr/bin/codesign --verify --strict "$app"
echo "Testing four MQTT sessions, saved history and menu bar settings…"
/usr/bin/xcrun --sdk macosx clang -O2 -Wall -std=c11 tests/mqtt.c -o "$work/mqtt-test"
"$work/mqtt-test"
"$app/Contents/MacOS/MQTTMenubar" --self-test "$PWD/tests/check.js"
check_destination
previous=""
if [[ -d "$dest" ]]; then
    backups="$HOME/Library/Application Support/MQTTMenubar/Backups"
    mkdir -p "$backups"
    previous="$(mktemp -d "$backups/$(date +%Y%m%d-%H%M%S).XXXXXXXX")/MQTT Menubar.app.previous"
    mv "$dest" "$previous"
    echo "Saved the previous build at $previous"
fi
if ! mv "$app" "$dest"; then
    if [[ -n "$previous" && ! -e "$dest" ]]; then mv "$previous" "$dest"; fi
    echo "Could not install the new build."
    exit 1
fi
echo "Installed at $dest"
echo "Allow Local Network access if prompted. Click MQTT in the menu bar and choose Set up a broker."
/usr/bin/open "$dest"

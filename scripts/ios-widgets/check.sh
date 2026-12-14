#!/usr/bin/env bash
# Compile the production views into a standalone, local-only simulator app.
# No React Native, Apple account, distribution profile, or external data source is needed.
set -euo pipefail
cd "$(dirname "$0")/../.."
out="${1:-build/widget-previews}"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
app="$work/WidgetChecks.app"
bundle="com.shanidms22.WidgetChecks"
mkdir -p "$app" "$out"
device=$(xcrun simctl list devices available -j | python3 -c '
import json, sys
devices = json.load(sys.stdin)["devices"]
for runtime in sorted(devices, reverse=True):
    if ".iOS-" in runtime and int(runtime.split("iOS-")[1].split("-")[0]) >= 17:
        for device in devices[runtime]:
            if device["name"].startswith("iPhone"):
                print(device["udid"])
                sys.exit()
sys.exit("No available iPhone simulator running iOS 17 or later")
')
echo "Booting iPhone simulator for rendering checks"
xcrun simctl bootstatus "$device" -b &
boot_pid=$!
sdk=$(xcrun --sdk iphonesimulator --show-sdk-path)
# Exercise the same generated Swift interface consumed by the host's ObjC
# bridge. Pure Swift type checking misses methods hidden from Objective-C.
target="$(uname -m)-apple-ios15.1-simulator"
xcrun --sdk iphonesimulator swiftc -swift-version 5 -sdk "$sdk" -target "$target" \
  -parse-as-library -module-name shaniDms22 -emit-module -emit-module-path "$work/shaniDms22.swiftmodule" \
  -emit-objc-header-path "$work/shaniDms22-Swift.h" \
  ios/shaniDms22/WidgetStorage.swift ios/ShaniWidgets/WidgetData.swift
xcrun --sdk iphonesimulator clang -isysroot "$sdk" -target "$target" -x objective-c \
  -fsyntax-only -fobjc-arc -fblocks -fmodules -Werror=objc-method-access -I"$work" - <<'OBJC'
#import <Foundation/Foundation.h>
#import "shaniDms22-Swift.h"
void checkBridge(void) {
  [WidgetStorage hasWidgets:^(BOOL installed) {}];
  [WidgetStorage configure:@"" credential:@"" scope:@"" revision:0];
  [WidgetStorage publish:@"{}" revision:0];
  BOOL cleared = [WidgetStorage clear];
}
OBJC
# The simulator reads entitlements from the Mach-O section. Do not request
# iPhone entitlements from the macOS ad-hoc signature.
cat > "$work/checks.entitlements" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>application-identifier</key><string>SIMULATOR1.$bundle</string>
  <key>keychain-access-groups</key><array>
    <string>SIMULATOR1.$bundle</string>
    <string>SIMULATOR1.com.shanidms22.widgetdata</string>
  </array>
</dict></plist>
PLIST
xcrun --sdk iphonesimulator swiftc -swift-version 5 -whole-module-optimization -parse-as-library -sdk "$sdk" \
  -target "$(uname -m)-apple-ios17.0-simulator" -D WIDGET_TEST_HARNESS \
  ios/shaniDms22/WidgetStorage.swift ios/ShaniWidgets/*.swift \
  -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __entitlements -Xlinker "$work/checks.entitlements" \
  scripts/ios-widgets/WidgetChecks.swift -o "$app/WidgetChecks"
cat > "$app/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>ShaniWidgetKeychainGroup</key><string>SIMULATOR1.com.shanidms22.widgetdata</string>
  <key>CFBundleIdentifier</key><string>$bundle</string>
  <key>CFBundleExecutable</key><string>WidgetChecks</string>
  <key>CFBundleName</key><string>WidgetChecks</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>MinimumOSVersion</key><string>17.0</string>
  <key>UIDeviceFamily</key><array><integer>1</integer></array>
  <key>CFBundleSupportedPlatforms</key><array><string>iPhoneSimulator</string></array>
  <key>UILaunchScreen</key><dict/>
  <key>UIApplicationSceneManifest</key><dict>
    <key>UIApplicationSupportsMultipleScenes</key><false/>
    <key>UISceneConfigurations</key><dict/>
  </dict>
</dict></plist>
PLIST
codesign --force --sign - --timestamp=none "$app"
wait "$boot_pid"
echo "Installing widget checks"
xcrun simctl install "$device" "$app"
# A unique run directory prevents an earlier local run from masking a failure.
run_id=$(uuidgen)
results="$(xcrun simctl get_app_container "$device" "$bundle" data)/Documents/$run_id"
for attempt in 1 2 3; do
  if SIMCTL_CHILD_RUN_ID="$run_id" xcrun simctl launch --terminate-running-process "$device" "$bundle"; then
    break
  fi
  if [[ "$attempt" == 3 ]]; then exit 1; fi
  sleep 5
done
for ((i=0; i<60; i++)); do
  if [[ -f "$results/status" ]]; then
    cat "$results/status"
    grep -qx 'Widget checks passed' "$results/status"
    cp "$results"/*.png "$out/"
    exit 0
  fi
  sleep 1
done
echo "Simulator did not finish widget checks within 60 seconds." >&2
xcrun simctl spawn "$device" log show --last 1m --predicate 'process == "WidgetChecks"' | tail -100
exit 1

#!/usr/bin/env bash
# Builds the app for the iPhone simulator, launches it, and fails if it dies.
# A build that compiles and uploads can still crash on launch (2.1 build 98 did).
set -euo pipefail
BUNDLE=com.pablohoney.jazzguitarlab
OUT="${OUT:-/tmp/launch-check}"; mkdir -p "$OUT"
xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Release \
  -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath "$OUT/dd" CODE_SIGNING_ALLOWED=NO build > "$OUT/build.log" 2>&1 \
  || { grep -E "error:" "$OUT/build.log" | head -20; tail -20 "$OUT/build.log"; exit 1; }
APP=$(find "$OUT/dd/Build/Products" -maxdepth 2 -name App.app | head -1)
UDID=$(xcrun simctl list devices available -j | python3 -c '
import json, re, sys
d = json.load(sys.stdin)["devices"]
rt = [r for r in d if ".iOS-" in r and any("iPhone" in x["name"] for x in d[r])]
# Some runtime ids carry a device suffix after the version, so read only the numbers.
rt.sort(key=lambda r: [int(n) for n in re.match(r"[0-9]+(-[0-9]+)*", r.split(".iOS-")[1]).group().split("-")])
print(next(x["udid"] for x in d[rt[-1]] if "iPhone" in x["name"]))')
xcrun simctl list devices | grep "$UDID"
xcrun simctl boot "$UDID" || true
xcrun simctl bootstatus "$UDID" -b > /dev/null
xcrun simctl install "$UDID" "$APP"
xcrun simctl launch "$UDID" "$BUNDLE" || true
sleep 20
xcrun simctl io "$UDID" screenshot "$OUT/launch.png" || true
cp ~/Library/Logs/DiagnosticReports/App-*.ips "$OUT/" 2>/dev/null || true
if xcrun simctl spawn "$UDID" launchctl list | grep "$BUNDLE" | grep -qE '^[0-9]+'; then
  echo "LAUNCH CHECK PASSED: still running after 20 s"
else
  echo "LAUNCH CHECK FAILED: the app is not running"
  grep -hE '"(exception|termination|asi|procName)"|SceneLifecycle' "$OUT"/*.ips 2>/dev/null | head -20 || true
  exit 1
fi

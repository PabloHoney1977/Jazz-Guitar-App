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
# Newest iOS runtime; one iPhone and one iPad. The Duo has two screens, which breaks screenshots.
DEVICES=$(xcrun simctl list devices available -j | python3 -c '
import json, re, sys
d = json.load(sys.stdin)["devices"]
# Some runtime ids carry a device suffix after the version, so read only the numbers.
ver = lambda r: [int(n) for n in re.match(r"[0-9]+(-[0-9]+)*", r.split(".iOS-")[1]).group().split("-")]
found = [(ver(r), x["name"], x["udid"]) for r in d if ".iOS-" in r for x in d[r]]
for kind in ("iPhone", "iPad"):
    c = [f for f in found if f[1].startswith(kind) and "Duo" not in f[1]]
    best = next(f for f in c if f[0] == max(x[0] for x in c))
    print(kind, best[2], ".".join(map(str, best[0])), best[1])')
echo "$DEVICES"
FAIL=0
while read -r KIND UDID DESC; do
  echo "== $KIND: iOS $DESC"
  xcrun simctl boot "$UDID" < /dev/null || true
  xcrun simctl bootstatus "$UDID" -b < /dev/null > /dev/null
  xcrun simctl install "$UDID" "$APP" < /dev/null
  xcrun simctl launch "$UDID" "$BUNDLE" < /dev/null || true
  sleep 20
  xcrun simctl io "$UDID" screenshot "$OUT/launch-$KIND.png" < /dev/null || true
  if xcrun simctl spawn "$UDID" launchctl list < /dev/null | grep "$BUNDLE" | grep -qE '^[0-9]+'; then
    echo "LAUNCH CHECK PASSED on $KIND: still running after 20 s"
  else
    echo "LAUNCH CHECK FAILED on $KIND: the app is not running"
    FAIL=1
    xcrun simctl spawn "$UDID" log show --last 2m --style compact \
      --predicate 'process == "App" AND (messageType == error OR messageType == fault)' < /dev/null | tail -25 || true
  fi
  xcrun simctl shutdown "$UDID" < /dev/null || true
done <<< "$DEVICES"
exit $FAIL

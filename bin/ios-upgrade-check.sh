#!/usr/bin/env bash
# Does saved progress survive the update? Installs the released version in a simulator with a 12-day
# streak, installs the current code over it, and checks the streak is still there.
# OLD_REF = the commit the App Store version was built from. Uploads nothing.
# Needs Xcode 26: versions before 2.1 don't open when built with Xcode 27.
set -euo pipefail
BUNDLE=com.pablohoney.jazzguitarlab
OLD_REF="${OLD_REF:?set OLD_REF}"
ROOT=$PWD
OUT=/tmp/upgrade-check; mkdir -p "$OUT"

build() { # <source dir> <name>
  cd "$1"
  grep -o 'capacitor-swift-pm.*' ios/App/CapApp-SPM/Package.swift
  xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Release -sdk iphonesimulator \
    -destination 'generic/platform=iOS Simulator' -derivedDataPath "$OUT/$2" ARCHS=arm64 \
    CODE_SIGNING_ALLOWED=NO build > "$OUT/$2.log" 2>&1 || { grep -E "error:" "$OUT/$2.log" | head; tail -20 "$OUT/$2.log"; exit 1; }
  cd "$ROOT"
}

git fetch origin "$OLD_REF"
git worktree add --detach /tmp/old "$OLD_REF"
(cd /tmp/old && npm install --no-audit --no-fund > /dev/null && npm run build > /dev/null
 # Only the OLD copy writes the progress, so the new one can only show it if it carried over.
 python3 - <<'P'
p = "www/index.html"; s = open(p, encoding="utf8").read()
seed = """<script>/*UPGRADE_SEED*/(function(){var d=new Date();
var t=new Date(d-d.getTimezoneOffset()*60000).toISOString().slice(0,10);
var v={'jg-streak':'12','jg-last-practice':t,'jg-toured':'1','jg-onboard-seen':'1','jg-rename-seen':'1',
'jg-path':JSON.stringify({qualities:true,shells:true,iivi:true,ear:true,drop2a:true})};
for(var k in v)localStorage.setItem(k,v[k]);})();</script>"""
assert "<head>" in s
open(p, "w", encoding="utf8").write(s.replace("<head>", "<head>" + seed, 1))
P
 npx cap sync ios > /dev/null)
npm ci --no-audit --no-fund > /dev/null && npm run build > /dev/null && npx cap sync ios > /dev/null
if grep -q UPGRADE_SEED www/index.html; then echo "the new build must not carry the seed"; exit 1; fi

build /tmp/old old; build "$ROOT" new
OLD=$(find "$OUT/old/Build/Products" -maxdepth 2 -name App.app | head -1)
NEW=$(find "$OUT/new/Build/Products" -maxdepth 2 -name App.app | head -1)

UDID=$(xcrun simctl list devices available -j | python3 -c '
import json, re, sys
d = json.load(sys.stdin)["devices"]
ver = lambda r: [int(n) for n in re.match(r"[0-9]+(-[0-9]+)*", r.split(".iOS-")[1]).group().split("-")]
f = [(ver(r), x["name"], x["udid"]) for r in d if ".iOS-" in r for x in d[r] if x["name"].startswith("iPhone") and "Duo" not in x["name"]]
print(next(x for x in f if x[0] == max(y[0] for y in f))[2])')
xcrun simctl boot "$UDID" || true; xcrun simctl bootstatus "$UDID" -b > /dev/null

show() { # <name>: launch, wait, screenshot, print what is on disk
  xcrun simctl launch "$UDID" "$BUNDLE"
  # Up to 90 s for the page to load and write to disk, then a little longer for the screen to settle.
  for _ in $(seq 1 30); do sleep 3; [ -n "$(find "$(xcrun simctl get_app_container "$UDID" "$BUNDLE" data)/Library" -name localstorage.sqlite3)" ] && break; done
  sleep 10
  xcrun simctl io "$UDID" screenshot "$OUT/$1.png"
  xcrun simctl spawn "$UDID" launchctl list | grep "$BUNDLE" | grep -qE '^[0-9]+' || { echo "$1: the app is not running"; exit 1; }
  xcrun simctl terminate "$UDID" "$BUNDLE"; sleep 3
  DATA=$(xcrun simctl get_app_container "$UDID" "$BUNDLE" data)
  find "$DATA/Library" -name "localstorage.sqlite3" | while read -r DB; do
    echo "$1: ${DB#"$DATA"/}"
    sqlite3 "$DB" "select key, replace(cast(value as text), char(0), '') from ItemTable where key in ('jg-streak','jg-last-practice','jg-path')" | tr -d '\000'
  done
}
streak() { find "$(xcrun simctl get_app_container "$UDID" "$BUNDLE" data)/Library" -name localstorage.sqlite3 -exec sqlite3 {} "select hex(value) from ItemTable where key='jg-streak'" \; ; }

xcrun simctl install "$UDID" "$OLD"; show 1-released
[ "$(streak)" = 31003200 ] || {
  echo "SETUP FAILED: the released version did not save the streak"
  find "$(xcrun simctl get_app_container "$UDID" "$BUNDLE" data)/Library" -maxdepth 5 | head -30
  xcrun simctl spawn "$UDID" log show --last 3m --style compact --predicate 'process == "App" AND (messageType == error OR messageType == fault)' | tail -30
  exit 1; }
xcrun simctl install "$UDID" "$NEW"; show 2-updated
R=$(streak)
xcrun simctl uninstall "$UDID" "$BUNDLE"; xcrun simctl install "$UDID" "$NEW"; show 3-fresh-install
if [ "$R" = 31003200 ]; then echo "UPGRADE CHECK PASSED: the 12-day streak survived the update"; else echo "UPGRADE CHECK FAILED: streak on disk is '$R'"; exit 1; fi

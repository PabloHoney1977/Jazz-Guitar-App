// UIKit kills an app built with the iOS 27 SDK on launch if it has no scene
// delegate. It still compiles and uploads, so only these checks (and
// bin/ios-launch-check.sh on a Mac) catch it. 2.1 build 98 shipped to TestFlight that way.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('Info.plist declares a scene handled by SceneDelegate', () => {
  const plist = read('ios/App/App/Info.plist');
  assert.match(plist, /<key>UIApplicationSceneManifest<\/key>/);
  assert.match(plist, /<key>UIWindowSceneSessionRoleApplication<\/key>/);
  assert.match(plist, /<string>\$\(PRODUCT_MODULE_NAME\)\.SceneDelegate<\/string>/);
});

test('SceneDelegate exists, shows the web view, and is compiled into the app', () => {
  assert.match(read('ios/App/App/SceneDelegate.swift'), /rootViewController = CAPBridgeViewController\(\)/);
  assert.match(read('ios/App/App/AppDelegate.swift'), /delegateClass = SceneDelegate\.self/);
  assert.match(read('ios/App/App.xcodeproj/project.pbxproj'), /SceneDelegate\.swift in Sources \*\/,/);
});

test('Capacitor iOS supports scenes (8.5+) and matches core', () => {
  const lock = JSON.parse(read('package-lock.json')).packages;
  const v = (n) => lock['node_modules/@capacitor/' + n].version;
  const [maj, min] = v('ios').split('.').map(Number);
  assert.ok(maj > 8 || (maj === 8 && min >= 5), v('ios'));
  assert.equal(v('ios'), v('core'));
});

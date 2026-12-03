// Phase 4 smoke check for the iPhone app's native configuration (P4-T03, D-045, D-048):
//   node scripts/smoke/phase4.js        (run under Node 22, from the repo root)
// Part 1 asks Expo what Info.plist it WOULD generate: fast, no network, no ios/ folder needed.
// Part 2 reads the files `expo prebuild` really wrote. ios/ is generated and not in git, so this
// part is skipped on a fresh clone.
// Exit code 1 = at least one check failed.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';

const MOBILE_DIR = path.resolve('apps/mobile');
const IOS_DIR = path.join(MOBILE_DIR, 'ios');
const BUNDLE_ID = 'com.adhamkiwan.blindassist';
const TEAM_ENV = path.join(MOBILE_DIR, '.env'); // the personal Team ID, not in git (D-095)
const TEAM_ID = existsSync(TEAM_ENV)
  ? parseEnv(readFileSync(TEAM_ENV, 'utf8')).APPLE_TEAM_ID
  : undefined;
const WEBRTC_VERSION = '124.0.8';
// What the WebRTC plugin writes when we give it no text of our own.
const PLUGIN_DEFAULT_TEXT = /^Allow \$\(PRODUCT_NAME\)/;

let failed = false;
function check(ok, message) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${message}`);
  if (!ok) failed = true;
}

/** The same rules apply to the predicted Info.plist and to the generated one. */
function checkInfoPlist(plist, label) {
  for (const key of ['NSCameraUsageDescription', 'NSMicrophoneUsageDescription']) {
    const text = plist[key];
    check(Boolean(text) && !PLUGIN_DEFAULT_TEXT.test(text), `${label}: ${key} is our own text`);
  }
  check(Boolean(plist.NSLocalNetworkUsageDescription), `${label}: local-network text present`);
  const ats = plist.NSAppTransportSecurity ?? {};
  check(ats.NSAllowsArbitraryLoads === false, `${label}: plain HTTP to the internet is refused`);
  check(ats.NSAllowsLocalNetworking === true, `${label}: plain HTTP on the local network allowed`);
  check(plist.NSFaceIDUsageDescription === undefined, `${label}: does not declare Face ID`);
}

/** Part 1: Expo's own answer, with every config plugin applied. */
function checkPredictedConfig() {
  const result = spawnSync(
    'npx',
    ['--no-install', 'expo', 'config', '--type', 'introspect', '--json'],
    {
      cwd: MOBILE_DIR,
      encoding: 'utf8',
    },
  );
  check(result.status === 0, 'expo config runs');
  if (result.status !== 0) {
    console.log(result.stderr);
    return;
  }
  const config = JSON.parse(result.stdout);
  check(config.name === 'BlindAssist', 'app name is BlindAssist');
  check(config.ios?.bundleIdentifier === BUNDLE_ID, `bundle ID is ${BUNDLE_ID}`);
  check(Boolean(TEAM_ID), 'APPLE_TEAM_ID is set in apps/mobile/.env (copy .env.example)');
  check(config.ios?.appleTeamId === TEAM_ID, 'Expo uses the Apple Team ID of apps/mobile/.env');

  // A plugin entry is either "name" or ["name", options].
  const plugins = (config.plugins ?? []).map((entry) => (Array.isArray(entry) ? entry[0] : entry));
  for (const name of ['@config-plugins/react-native-webrtc', 'expo-secure-store']) {
    check(plugins.includes(name), `plugin ${name} is listed`);
  }

  const packageJson = JSON.parse(readFileSync(path.join(MOBILE_DIR, 'package.json'), 'utf8'));
  check(
    packageJson.dependencies['react-native-webrtc'] === WEBRTC_VERSION,
    `react-native-webrtc is exactly ${WEBRTC_VERSION}`,
  );
  check(Boolean(packageJson.dependencies['expo-dev-client']), 'expo-dev-client is installed');

  checkInfoPlist(config._internal.modResults.ios.infoPlist, 'predicted');
}

/** Part 2: the real output of `expo prebuild`. */
function checkGeneratedProject() {
  if (!existsSync(IOS_DIR)) {
    console.log('  SKIP  generated iOS project (run: cd apps/mobile && npx expo prebuild -p ios)');
    return;
  }
  const plist = spawnSync(
    'plutil',
    ['-convert', 'json', '-o', '-', path.join(IOS_DIR, 'BlindAssist/Info.plist')],
    { encoding: 'utf8' },
  );
  check(plist.status === 0, 'generated Info.plist is readable');
  if (plist.status === 0) checkInfoPlist(JSON.parse(plist.stdout), 'generated');

  const project = readFileSync(path.join(IOS_DIR, 'BlindAssist.xcodeproj/project.pbxproj'), 'utf8');
  check(project.includes(`DEVELOPMENT_TEAM = ${TEAM_ID};`), 'Xcode project is signed by our team');
  // Expo writes this value in quotes; Xcode may drop them when it saves the project.
  const bundleIdLine = new RegExp(`PRODUCT_BUNDLE_IDENTIFIER = "?${BUNDLE_ID}"?;`);
  check(bundleIdLine.test(project), 'Xcode project has our bundle ID');

  const podfileLockPath = path.join(IOS_DIR, 'Podfile.lock');
  const pods = existsSync(podfileLockPath) ? readFileSync(podfileLockPath, 'utf8') : '';
  check(
    pods.includes(`react-native-webrtc (${WEBRTC_VERSION})`),
    'pods include react-native-webrtc',
  );
  check(pods.includes('JitsiWebRTC'), 'pods include the WebRTC engine (JitsiWebRTC)');
}

/** D-045: the publish password is typed on the phone, so it must never be in the app's source. */
function checkNoPasswordInSource() {
  try {
    process.loadEnvFile(path.resolve('.env'));
  } catch {
    console.log('  SKIP  publish password not in the app source (no .env yet)');
    return;
  }
  const password = process.env.PUBLISH_PASS;
  if (!password) {
    console.log('  SKIP  publish password not in the app source (PUBLISH_PASS is empty)');
    return;
  }
  const sourceDir = path.join(MOBILE_DIR, 'src');
  const sources = readdirSync(sourceDir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
  const leaked = [path.join(MOBILE_DIR, 'App.js'), ...sources].filter((file) =>
    readFileSync(file, 'utf8').includes(password),
  );
  check(leaked.length === 0, `publish password not in the app source ${leaked.join(' ')}`.trim());
}

console.log('== Phase 4: native configuration ==');
checkPredictedConfig();
checkGeneratedProject();
checkNoPasswordInSource();
process.exit(failed ? 1 : 0);

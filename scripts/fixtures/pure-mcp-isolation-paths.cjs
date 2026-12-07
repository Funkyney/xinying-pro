const assert = require("node:assert/strict");
const path = require("node:path");

function previewFixturePaths(temporary, platform = process.platform) {
  assert.ok(["win32", "darwin"].includes(platform));
  assert.ok(path.isAbsolute(temporary));
  assert.match(path.basename(temporary), /^xinying-preview-startup-/);
  const home = path.join(temporary, "fixture-home");
  const appData = platform === "darwin" ? path.join(home, "Library/Application Support") : path.join(temporary, "app-data");
  const profile = path.join(appData, "xinying-pro-pure-mcp-local-preview");
  return { home, appData, profile, dataDir: path.join(profile, "data") };
}

/** Only an owned fixture child's environment changes. The parent process and
 * user environment are untouched. Mac Node resolves os.homedir() from this
 * child's HOME, matching the bootstrap's redirected Electron appData. */
function previewChildEnvironment(temporary, inherited = process.env, platform = process.platform) {
  const paths = previewFixturePaths(temporary, platform);
  const env = { PATH: platform === "win32" ? path.join(inherited.SystemRoot, "System32") : "/usr/bin:/bin",
    XINYING_DATA_DIR: path.join(temporary, "poison-stable-data"), XINYING_CDP_PORT: "9333",
    VITE_DEV_SERVER_URL: "http://127.0.0.1:5173", APPDATA: paths.appData,
    XINYING_APP_EXECUTABLE: path.join(temporary, "forbidden-stable-executable") };
  for (const key of ["SystemRoot", "WINDIR", "TEMP", "TMP", "TMPDIR"]) if (inherited[key]) env[key] = inherited[key];
  if (platform === "darwin") env.HOME = paths.home;
  return env;
}

module.exports = { previewFixturePaths, previewChildEnvironment };

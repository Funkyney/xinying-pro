const path = require('node:path');
const base = require('../../package.json').build;

// Explicitly normal production identity/profile, for user-authorized LOCAL
// replacement only. Do not inherit any acceptance bootstrap or preview marker.
module.exports = {
  ...base,
  extraMetadata: { ...base.extraMetadata, main: 'dist-electron/main/main.js' },
  directories: { ...base.directories, output: 'test-results/local-floating-replacement-metadata-20261213' },
  electronDist: path.resolve(__dirname, '../../node_modules/electron/dist'),
  npmRebuild: false,
  win: { ...base.win, signExecutable: false },
  publish: null,
};

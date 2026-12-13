const normal = require('./local-floating-replacement.cjs');

// Built for a later explicit local replacement; not an installer or release.
// Normal production identity/profile, no validation bootstrap.
module.exports = {
  ...normal,
  directories: { ...normal.directories, output: 'test-results/local-floating-fixes-20261213' },
  publish: null,
};

const normal = require('./local-floating-replacement.cjs');

// User-authorized local replacement, with normal identity and existing profile.
// Dedicated output preserves every previous candidate; never an installer/release.
module.exports = {
  ...normal,
  directories: { ...normal.directories, output: 'test-results/local-floating-home-quick-20261213' },
  publish: null,
};

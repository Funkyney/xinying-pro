const normal = require('./local-floating-replacement.cjs');

// Explicit local replacement; previous candidates and profiles remain intact.
module.exports = {
  ...normal,
  directories: { ...normal.directories, output: 'test-results/local-floating-manual-overlap-20261213' },
  publish: null,
};

const normal = require('./local-floating-replacement.cjs');

// User-authorized local replacement of the verified history/menu fixes.
// Never reuse an earlier candidate output or change the production identity.
module.exports = {
  ...normal,
  directories: { ...normal.directories, output: 'test-results/local-floating-history-cards-20261214' },
  publish: null,
};

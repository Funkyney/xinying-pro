const refined = require('./local-ui-floating-refined.cjs');

// Preserve both earlier test packages; same UI app identity and filename.
module.exports = {
  ...refined,
  directories: { ...refined.directories, output: 'test-results/ui-floating-final-20261213' },
  publish: null,
};

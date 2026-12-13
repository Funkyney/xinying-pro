const reviewed = require('./local-ui-floating-reviewed.cjs');

// Last readability correction; preserve both review candidates without overwrite.
module.exports = {
  ...reviewed,
  appId: 'com.liambao.xinyingdirector.ui.floating.fidelity.reviewed.readable',
  directories: { ...reviewed.directories, output: 'test-results/ui-floating-readable-20261213' },
  publish: null,
};

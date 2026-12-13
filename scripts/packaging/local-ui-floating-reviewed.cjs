const fidelity = require('./local-ui-floating-fidelity.cjs');

// Preserve the pre-review candidate and all profiles; never install or publish.
module.exports = {
  ...fidelity,
  appId: 'com.liambao.xinyingdirector.ui.floating.fidelity.reviewed',
  directories: { ...fidelity.directories, output: 'test-results/ui-floating-fidelity-reviewed-20261213' },
  publish: null,
};

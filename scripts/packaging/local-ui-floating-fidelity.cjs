const refined = require('./local-ui-floating-refined.cjs');

// Independent user-acceptance build. Preserve every previous package/profile.
module.exports = {
  ...refined,
  appId: 'com.liambao.xinyingdirector.ui.floating.fidelity',
  productName: '心影Pro Floating Studio 对照验收版',
  directories: { ...refined.directories, output: 'test-results/ui-floating-fidelity-20261213' },
  publish: null,
};

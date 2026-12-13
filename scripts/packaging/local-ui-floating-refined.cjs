const original = require('./local-ui-floating.cjs');
const base = require('../../package.json').build;

// A second acceptance build; never overwrites the first package or its profile.
module.exports = {
  ...original,
  appId: `${base.appId}.ui.floating.refinement`,
  productName: '心影Pro Floating Studio 校准验收版',
  directories: { ...original.directories, output: 'test-results/ui-floating-refined-20261213' },
  publish: null,
};

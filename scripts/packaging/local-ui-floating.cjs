const base = require('../../package.json').build;
const isolated = require('./local-ui-opensource.cjs');

// Independent Windows-only test app; no installer, release, or profile migration.
// The preserved bootstrap establishes an executable-adjacent owned data root
// before loading the unchanged real backend. Production resources/hooks remain.
module.exports = {
  ...isolated,
  appId: `${base.appId}.ui.floating.validation`,
  productName: '心影Pro Floating Studio 验收版',
  directories: { ...isolated.directories, output: 'test-results/ui-floating-20261213' },
  publish: null,
};

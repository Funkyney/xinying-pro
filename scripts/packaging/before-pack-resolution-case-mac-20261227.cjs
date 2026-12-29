const assert = require("node:assert/strict");
module.exports = async context => {
  assert.equal(context?.electronPlatformName, "darwin", "Only the separately authorized macOS release may use this hook");
  await require("../qa/release-resolution-case-mac-security-guard-20261227.mjs").guardBeforePack(context);
  await require("../media/before-pack.cjs")(context);
  await require("../python/before-pack.cjs")(context);
  await require("../ai-engine/before-pack.cjs")(context);
  await require("../dsh-mobile/before-pack.cjs")(context);
};

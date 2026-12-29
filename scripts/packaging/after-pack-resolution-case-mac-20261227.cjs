const assert = require("node:assert/strict");
module.exports = async context => {
  assert.equal(context?.electronPlatformName, "darwin", "Only the separately authorized macOS release may use this hook");
  await require("../media/after-pack.cjs")(context);
  await require("../python/after-pack.cjs")(context);
  await require("../ai-engine/after-pack.cjs")(context);
  await require("../dsh-mobile/after-pack.cjs")(context);
  await require("../qa/release-resolution-case-mac-security-guard-20261227.mjs").guardAfterPack(context);
};

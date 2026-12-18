module.exports = async context => {
  await require("../media/after-pack.cjs")(context);
  await require("../python/after-pack.cjs")(context);
  await require("../ai-engine/after-pack.cjs")(context);
  await require("../dsh-mobile/after-pack.cjs")(context);
  await require("../qa/release-model-compatibility-security-guard-20261218.mjs").guardAfterPack(context);
};

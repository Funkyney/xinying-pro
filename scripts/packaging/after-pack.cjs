module.exports = async context => {
  await require("../media/after-pack.cjs")(context);
  await require("../python/after-pack.cjs")(context);
  await require("../ai-engine/after-pack.cjs")(context);
  await require("../dsh-mobile/after-pack.cjs")(context);
  await require("../qa/release-video-authorization-legacy-security-guard-20261220.mjs").guardAfterPack(context);
};

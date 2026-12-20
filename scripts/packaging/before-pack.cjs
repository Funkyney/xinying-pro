module.exports = async context => {
  await require("../qa/release-video-authorization-legacy-security-guard-20261220.mjs").guardBeforePack(context);
  await require("../media/before-pack.cjs")(context);
  await require("../python/before-pack.cjs")(context);
  await require("../ai-engine/before-pack.cjs")(context);
  await require("../dsh-mobile/before-pack.cjs")(context);
};

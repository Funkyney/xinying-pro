module.exports = async context => {
  await require("../media/after-pack.cjs")(context);
  await require("../python/after-pack.cjs")(context);
  await require("../ai-engine/after-pack.cjs")(context);
};

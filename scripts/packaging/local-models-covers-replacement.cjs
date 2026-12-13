const path = require("node:path");
const metadata = require("../../package.json");
const base = metadata.build;
const extraMetadata = Object.fromEntries(Object.entries(base.extraMetadata ?? {}).filter(([key]) => !/preview|synthetic|fixture|validation|xinyingModelsCovers/i.test(key)));

// Normal production identity and existing production profile behavior. Only a
// user-authorized local replacement candidate; never inherit an acceptance app.
// Build/verify only. The deployment step is separate and requires its own guards.
module.exports = {
  ...base,
  extraMetadata: { ...extraMetadata, main: metadata.main },
  directories: { ...base.directories, output: "test-results/local-models-covers-replacement-20261214" },
  electronDist: path.resolve(__dirname, "../../node_modules/electron/dist"),
  npmRebuild: false,
  win: { ...base.win, signExecutable: false },
  publish: null,
};

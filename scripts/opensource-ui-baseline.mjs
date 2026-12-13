import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const target = path.join(root, "artifacts/opensource-ui-integration-20261213");
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const relative = file => path.relative(root, file).split(path.sep).join("/");
const walk = directory => fs.readdirSync(directory, { withFileTypes: true }).sort((a,b) => a.name.localeCompare(b.name)).flatMap(entry => {
  if (entry.isSymbolicLink()) throw Error("Linked source not accepted");
  const file = path.join(directory, entry.name);
  return entry.isDirectory() ? walk(file) : [file];
});
const inventory = () => Object.fromEntries(["src/core", "src/main", "src/shared"].flatMap(name => walk(path.join(root, name))).map(file => [relative(file), hash(file)]));
if (process.argv[2] === "capture") {
  fs.mkdirSync(target); // refuse to overwrite any earlier evidence
  const source = inventory();
  for (const name of ["package.json", "package-lock.json"]) fs.copyFileSync(path.join(root, name), path.join(target, name), fs.constants.COPYFILE_EXCL);
  fs.writeFileSync(path.join(target,"baseline.json"),JSON.stringify({scope:"Source-only; no profiles or credentials",business:source,packages:Object.fromEntries(["package.json","package-lock.json"].map(name=>[name,hash(path.join(root,name))]))},null,2)+"\n",{flag:"wx"});
  console.log(JSON.stringify({captured:true,businessFiles:Object.keys(source).length,target:relative(target)}));
} else if (process.argv[2] === "verify") {
  const before=JSON.parse(fs.readFileSync(path.join(target,"baseline.json"),"utf8")),after=inventory();
  const changes=[...new Set([...Object.keys(before.business),...Object.keys(after)])].filter(name=>before.business[name]!==after[name]);
  console.log(JSON.stringify({businessFiles:Object.keys(after).length,businessChanges:changes,dependencyChangesExpected:true}));
  if(changes.length) process.exitCode=1;
} else throw Error("Use capture or verify");

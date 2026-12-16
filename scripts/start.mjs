/**
 * The one command of a clone: `npm start` plays on testnet, `npm run local` on a network inside this machine.
 * Plain Node with no package, because on a fresh clone nothing is installed yet.
 */
import { spawnSync } from "node:child_process";
import { statSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 12)) {
  console.error(`Nova needs Node 22.12 or later. This is ${process.version}.`);
  process.exit(1);
}

function run(label, command, args) {
  console.log(`> ${label}`);
  const started = Date.now();
  const { status } = spawnSync(command, args, { cwd: root, stdio: ["ignore", "ignore", "inherit"] });
  if (status !== 0) process.exit(status ?? 1);
  console.log(`  done in ${((Date.now() - started) / 1000).toFixed(1)} s`);
}

/** On a fresh clone, and again when an update of the repository brought other packages. */
function packagesAreMissing() {
  const installed = statSync(`${root}/node_modules/.package-lock.json`, { throwIfNoEntry: false });
  return !installed || installed.mtimeMs < statSync(`${root}/package-lock.json`).mtimeMs;
}

if (packagesAreMissing()) run("Installing the packages", "npm", ["ci", "--no-audit", "--no-fund"]);
run("Building the page", "npx", ["vite", "build", "--logLevel", "error"]);

const script = process.argv[2] === "local" ? "scripts/local.ts" : "scripts/testnet.ts";
const { status } = spawnSync("npx", ["tsx", script], { cwd: root, stdio: "inherit" });
process.exit(status ?? 0);

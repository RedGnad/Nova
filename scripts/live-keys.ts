/**
 * Gives the live link what pays its fees: the hosted relay's access key, and an ordinary testnet account for when the
 * relay stops answering. Run by the operator. The secrets go from this machine to Railway and are never printed.
 *   npm run live-keys -- <file holding the relay's access key>
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import testnet from "../networks/testnet.json" with { type: "json" };
import { novaHome, readKey } from "./home.js";

const relayFile = process.argv[2];
if (!relayFile) {
  console.error("Say which file holds the relay's access key: npm run live-keys -- <file>");
  process.exit(1);
}
const { apiKey } = JSON.parse(readFileSync(relayFile, "utf8")) as { apiKey?: string };
if (!apiKey) throw new Error(`No access key in ${relayFile}`);

const payerFile = join(novaHome, "live-payer.json");
if (!existsSync(payerFile)) {
  mkdirSync(novaHome, { recursive: true, mode: 0o700 });
  writeFileSync(payerFile, JSON.stringify({ secret: Keypair.random().secret() }), { mode: 0o600, flag: "wx" });
  const payer = readKey(payerFile).publicKey();
  const funded = await fetch(`${testnet.friendbotUrl}?addr=${payer}`);
  if (!funded.ok) console.error(`The faucet answered ${funded.status}: the account is empty for now.`);
}
const payer = readKey(payerFile);

store("NOVA_RELAY_KEY", apiKey);
store("NOVA_PAYER_SECRET", payer.secret());
console.log(`Spare account, public address: ${payer.publicKey()}`);

function store(name: string, value: string): void {
  const { status } = spawnSync("railway", ["variable", "set", name, "--stdin", "--service", "nova", "--skip-deploys"], {
    input: value,
    stdio: ["pipe", "ignore", "inherit"],
  });
  if (status !== 0) throw new Error(`Railway did not take ${name}`);
  console.log(`${name} is on Railway`);
}

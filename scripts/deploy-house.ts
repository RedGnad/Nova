/**
 * Puts Nova's second contract on testnet with the operator's key: five markets, one house. Seeds the house with
 * the operator's 300,000 test dollars, opens the demo accounts and tops them up, and writes the addresses in
 * networks/testnet.json. The demo accounts' bets are signed by `demoRunner` in that file: the live server's own
 * account, so that no new key is needed. A proof contract goes to a file of its own, and networks/testnet.json is left
 * as it is:
 *   npm run deploy-house
 *   npm run deploy-house -- --out .nova/proof-five.json
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { rpc } from "@stellar/stellar-sdk";
import type { Network } from "../lib/network.js";
import { openHouse } from "./contracts.js";
import { operatorKeyFile, readKey } from "./home.js";

const REFLECTOR_STEP = 300;

const file = fileURLToPath(new URL("../networks/testnet.json", import.meta.url));
const network = JSON.parse(readFileSync(file, "utf8")) as Network;
if (!network.demoRunner) throw new Error("networks/testnet.json names no demoRunner");
const { values } = parseArgs({ options: { out: { type: "string" } } });
const out = values.out ? resolve(values.out) : file;
const operator = readKey(operatorKeyFile);
const server = new rpc.Server(network.rpcUrl);
const deployer = { server, passphrase: network.passphrase, payer: operator };

const { house, demoAccounts } = await openHouse(
  deployer,
  { oracle: network.oracle, step: REFLECTOR_STEP, demoRunner: network.demoRunner },
  (line) => console.log(line),
);
writeFileSync(out, `${JSON.stringify({ ...network, house, demoAccounts }, null, 2)}\n`);
console.log(`Written in ${out}`);

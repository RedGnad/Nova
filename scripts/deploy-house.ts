/**
 * Puts Nova's second contract on testnet with the operator's key: three markets, one house. Seeds the house with
 * the operator's 300,000 test dollars, opens the demo accounts and tops them up, and writes the addresses in
 * networks/testnet.json. The demo accounts' bets are signed by `demoRunner` in that file: the live server's own
 * account, so that no new key is needed.
 *   npm run deploy-house
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { rpc } from "@stellar/stellar-sdk";
import type { Network } from "../lib/network.js";
import { openHouse } from "./contracts.js";
import { operatorKeyFile, readKey } from "./home.js";

const REFLECTOR_STEP = 300;

const file = fileURLToPath(new URL("../networks/testnet.json", import.meta.url));
const network = JSON.parse(readFileSync(file, "utf8")) as Network;
if (!network.demoRunner) throw new Error("networks/testnet.json names no demoRunner");
const operator = readKey(operatorKeyFile);
const server = new rpc.Server(network.rpcUrl);
const deployer = { server, passphrase: network.passphrase, payer: operator };

const { house, demoAccounts } = await openHouse(
  deployer,
  { oracle: network.oracle, step: REFLECTOR_STEP, demoRunner: network.demoRunner },
  (line) => console.log(line),
);
writeFileSync(file, `${JSON.stringify({ ...network, house, demoAccounts }, null, 2)}\n`);

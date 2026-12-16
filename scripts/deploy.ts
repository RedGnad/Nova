/**
 * Puts Nova on testnet with the operator's key and writes its address in networks/testnet.json.
 *   npm run deploy                 the contract of the live link
 *   npm run deploy -- --asset X    a second one that reads another asset, printed and not written down
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { rpc } from "@stellar/stellar-sdk";
import type { Network } from "../lib/network.js";
import { createNova, uploadWasm, wasmFile } from "./contracts.js";
import { operatorKeyFile, readKey } from "./home.js";

const REFLECTOR_STEP = 300;
const { values } = parseArgs({ options: { asset: { type: "string" } } });

const file = fileURLToPath(new URL("../networks/testnet.json", import.meta.url));
const network = JSON.parse(readFileSync(file, "utf8")) as Network;
const deployer = {
  server: new rpc.Server(network.rpcUrl),
  passphrase: network.passphrase,
  payer: readKey(operatorKeyFile),
};

const wasmHash = await uploadWasm(deployer, wasmFile("nova"));
console.log(`Code uploaded: ${wasmHash}`);
const nova = await createNova(deployer, wasmHash, {
  oracle: network.oracle,
  asset: values.asset ?? "BTC",
  step: REFLECTOR_STEP,
});
console.log(`Contract: ${nova}`);
if (!values.asset) writeFileSync(file, `${JSON.stringify({ ...network, nova }, null, 2)}\n`);

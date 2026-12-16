/**
 * Creates the operator's testnet key, on the operator's own machine, outside the repository, and fills the
 * account with free test XLM. Prints the public address only. Refuses to replace an existing key.
 */
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { novaHome, operatorKeyFile } from "./home.js";

if (existsSync(operatorKeyFile)) {
  console.error(`A key already exists in ${operatorKeyFile}. Nothing was changed.`);
  process.exit(1);
}
const key = Keypair.random();
mkdirSync(novaHome, { recursive: true, mode: 0o700 });
writeFileSync(operatorKeyFile, JSON.stringify({ secret: key.secret() }), { mode: 0o600, flag: "wx" });
chmodSync(operatorKeyFile, 0o600);

const funded = await fetch(`https://friendbot.stellar.org?addr=${key.publicKey()}`);
console.log(`Operator address: ${key.publicKey()}`);
console.log(funded.ok ? "Filled with free test XLM." : `The faucet answered ${funded.status}. The key is saved; the account is empty.`);

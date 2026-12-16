/**
 * Plays on testnet, against the same contract as the live link.
 *
 * The fees come from an ordinary testnet account made here, on this machine, and filled by the network's own
 * faucet. No key of ours and no sign-up. With NOVA_RELAY_KEY_FILE set, the hosted relay pays instead.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Keypair, rpc } from "@stellar/stellar-sdk";
import testnet from "../networks/testnet.json" with { type: "json" };
import { readKey } from "./home.js";

const { NOVA_RELAY_KEY, NOVA_RELAY_KEY_FILE, NOVA_PAYER_FILE } = process.env;
if (!NOVA_RELAY_KEY && !NOVA_RELAY_KEY_FILE && !NOVA_PAYER_FILE) {
  const folder = fileURLToPath(new URL("../.nova/", import.meta.url));
  const file = `${folder}payer.json`;
  if (!existsSync(file)) {
    mkdirSync(folder, { recursive: true });
    writeFileSync(file, JSON.stringify({ secret: Keypair.random().secret() }), { mode: 0o600, flag: "wx" });
  }
  const payer = readKey(file).publicKey();
  const server = new rpc.Server(testnet.rpcUrl);
  // Empty the first time, and again after a reset of testnet.
  const funded = await server.getAccount(payer).then(
    () => true,
    () => false,
  );
  if (!funded) {
    console.log("> Asking the testnet faucet for free test XLM, to pay the network's fees");
    const answer = await fetch(`${testnet.friendbotUrl}?addr=${payer}`);
    if (!answer.ok) {
      console.error(`  The faucet answered ${answer.status}. Try again in a minute, or use "npm run local".`);
      process.exit(1);
    }
  }
  process.env.NOVA_PAYER_FILE = file;
}
await import("../server/main.js");

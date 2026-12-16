/**
 * Plays on a Stellar network inside this machine, in Docker. It needs neither testnet nor us.
 * Rounds last seconds instead of minutes, and the prices are made up: the page says so.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Address, Keypair, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import { simulate } from "../lib/chain.js";
import type { Network } from "../lib/network.js";
import { createContract, createNova, type Deployer, openHouse, uploadWasm, wasmFile } from "./contracts.js";

const IMAGE = "stellar/quickstart:v696-b1691.1-testing";
const CONTAINER = "nova-local";
const PASSPHRASE = "Standalone Network ; February 2017";
const RPC_PORT = 8010;
const STEP_SECONDS = 30;
const START_TIMEOUT_MS = 180_000;

const docker = (...args: string[]) => execFileSync("docker", args, { stdio: ["ignore", "pipe", "pipe"] }).toString();

async function timed<T>(label: string, work: () => Promise<T>): Promise<T> {
  const started = Date.now();
  const line = () => `\r> ${label}, ${Math.floor((Date.now() - started) / 1000)} s `;
  process.stdout.write(line());
  const timer = setInterval(() => process.stdout.write(line()), 1000);
  try {
    return await work();
  } finally {
    clearInterval(timer);
    process.stdout.write("\n");
  }
}

try {
  docker("info");
} catch {
  console.error('Docker is not running. Start it, or use "npm start" to play on testnet.');
  process.exit(1);
}
try {
  docker("rm", "-f", CONTAINER);
} catch {
  // There was none.
}
console.log(`> Starting a local Stellar network (the first time, Docker downloads about 520 MB)`);
execFileSync("docker", ["run", "-d", "--rm", "--name", CONTAINER, "-p", `127.0.0.1:${RPC_PORT}:8000`, IMAGE, "--local", "--enable", "rpc"], {
  stdio: ["ignore", "ignore", "inherit"],
});
const stop = () => {
  try {
    docker("rm", "-f", CONTAINER);
  } catch {
    // Already gone.
  }
};
process.on("exit", stop);
process.on("SIGINT", () => process.exit(0));
process.on("SIGTERM", () => process.exit(0));

const rpcUrl = `http://localhost:${RPC_PORT}/rpc`;
const server = new rpc.Server(rpcUrl, { allowHttp: true });
// The first account of every local network. Its key is public by construction: it is derived from the name above.
const payer = Keypair.master(PASSPHRASE);
const deployer: Deployer = { server, passphrase: PASSPHRASE, payer };

await timed("Waiting for the network", async () => {
  const deadline = Date.now() + START_TIMEOUT_MS;
  for (;;) {
    // It answers before it is ready: for a few seconds its limits are too low for the largest contract.
    const largest = xdr.HostFunction.hostFunctionTypeUploadContractWasm(wasmFile("account"));
    const ready = await simulate(server, PASSPHRASE, largest).then(
      () => true,
      () => false,
    );
    if (ready) return;
    if (Date.now() > deadline) throw new Error("The local network did not start");
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
});

const network = await timed("Putting the contracts on it", async (): Promise<Network> => {
  const accountWasmHash = await uploadWasm(deployer, wasmFile("account"));
  const webauthnVerifier = await createContract(deployer, await uploadWasm(deployer, wasmFile("webauthn_verifier")));
  const ed25519Verifier = await createContract(deployer, await uploadWasm(deployer, wasmFile("ed25519_verifier")));
  const oracle = await createContract(deployer, await uploadWasm(deployer, wasmFile("stand_in_oracle")), [
    Address.fromString(payer.publicKey()).toScVal(),
    nativeToScVal(STEP_SECONDS, { type: "u64" }),
  ]);
  const nova = await createNova(deployer, await uploadWasm(deployer, wasmFile("nova")), {
    oracle,
    asset: "BTC",
    step: STEP_SECONDS,
  });
  // The second version: three markets and a house, whose demo accounts this machine's server plays.
  const { house, demoAccounts } = await openHouse(deployer, { oracle, step: STEP_SECONDS, demoRunner: payer.publicKey() }, () => {});
  return {
    name: "local",
    label: "Local network",
    rpcUrl,
    passphrase: PASSPHRASE,
    friendbotUrl: `http://localhost:${RPC_PORT}/friendbot`,
    explorerUrl: null,
    madeUpPrices: true,
    nova,
    oracle,
    accountWasmHash,
    webauthnVerifier,
    ed25519Verifier,
    house,
    demoAccounts,
    demoRunner: payer.publicKey(),
  };
});

const folder = fileURLToPath(new URL("../.nova/", import.meta.url));
mkdirSync(folder, { recursive: true });
writeFileSync(`${folder}local.json`, JSON.stringify(network, null, 2));
writeFileSync(`${folder}local-payer.json`, JSON.stringify({ secret: payer.secret() }));
process.env.NOVA_NETWORK_FILE = `${folder}local.json`;
process.env.NOVA_PAYER_FILE = `${folder}local-payer.json`;
await import("../server/main.js");

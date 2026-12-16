/** Puts contracts on a network: used for testnet (deploy.ts) and for the local network (local.ts). */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Address, hash, type Keypair, nativeToScVal, Operation, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { confirm, send } from "../lib/chain.js";
import { DOLLAR } from "../lib/nova.js";

export interface Deployer {
  server: rpc.Server;
  passphrase: string;
  payer: Keypair;
}

export const wasmFile = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../contracts/wasm/${name}.wasm`, import.meta.url)));

export async function uploadWasm({ server, passphrase, payer }: Deployer, wasm: Uint8Array): Promise<string> {
  await confirm(server, await send(server, passphrase, payer, Operation.uploadContractWasm({ wasm })));
  return Buffer.from(hash(wasm)).toString("hex");
}

export async function createContract(
  { server, passphrase, payer }: Deployer,
  wasmHash: string,
  constructorArgs: xdr.ScVal[] = [],
): Promise<string> {
  const operation = Operation.createCustomContract({
    address: Address.fromString(payer.publicKey()),
    wasmHash: Buffer.from(wasmHash, "hex"),
    salt: randomBytes(32),
    constructorArgs,
  });
  const result = await confirm(server, await send(server, passphrase, payer, operation));
  return scValToNative(result.returnValue!) as string;
}

/** The values the operator set on 15 Dec 2026 (the notes). Only the step depends on the network. */
const PAYOUT_BPS = 17_000n;
const MIN_BET = 1n * DOLLAR;
const MAX_BET = 50n * DOLLAR;
const ROUND_CAP = 500n * DOLLAR;
const WELCOME = 100n * DOLLAR;
const POOL = 25_000n * DOLLAR;

const i128 = (value: bigint) => nativeToScVal(value, { type: "i128" });

export function createNova(
  deployer: Deployer,
  wasmHash: string,
  { oracle, asset, step }: { oracle: string; asset: string; step: number },
): Promise<string> {
  // The fields of a contract struct travel in the alphabetical order of their names.
  const terms = xdr.ScVal.scvMap(
    Object.entries({
      max_bet: i128(MAX_BET),
      min_bet: i128(MIN_BET),
      payout_bps: i128(PAYOUT_BPS),
      round_cap: i128(ROUND_CAP),
      step: nativeToScVal(step, { type: "u64" }),
      welcome: i128(WELCOME),
    }).map(([name, val]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(name), val })),
  );
  return createContract(deployer, wasmHash, [
    Address.fromString(deployer.payer.publicKey()).toScVal(),
    Address.fromString(oracle).toScVal(),
    xdr.ScVal.scvSymbol(asset),
    terms,
    i128(POOL),
  ]);
}

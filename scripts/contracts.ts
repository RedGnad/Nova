/** Puts contracts on a network: used for testnet (deploy.ts) and for the local network (local.ts). */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Address, hash, type Keypair, nativeToScVal, Operation, rpc, scValToNative, StrKey, xdr } from "@stellar/stellar-sdk";
import { confirm, send } from "../lib/chain.js";
import { MARKETS, openDemoCall, seedCall, topUpCall } from "../lib/house.js";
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

/** The second version's rules (docs/design.md, page 4, validated on 16 Dec 2026). Only the step depends on the network. */
const CAP_BPS = 50n;
/** A final price more than 10 % from the start refunds the round (docs/design.md, page 3, 16 Dec 2026). */
const MAX_MOVE_BPS = 1_000n;
export const HOUSE_SEED = 300_000n * DOLLAR;

export function createHouse(
  deployer: Deployer,
  wasmHash: string,
  { oracle, markets, step, demoRunner }: { oracle: string; markets: readonly string[]; step: number; demoRunner: string },
): Promise<string> {
  // The fields of a contract struct travel in the alphabetical order of their names.
  const terms = xdr.ScVal.scvMap(
    Object.entries({
      cap_bps: i128(CAP_BPS),
      max_bet: i128(MAX_BET),
      max_move_bps: i128(MAX_MOVE_BPS),
      min_bet: i128(MIN_BET),
      payout_bps: i128(PAYOUT_BPS),
      step: nativeToScVal(step, { type: "u64" }),
      welcome: i128(WELCOME),
    }).map(([name, val]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(name), val })),
  );
  return createContract(deployer, wasmHash, [
    Address.fromString(deployer.payer.publicKey()).toScVal(),
    Address.fromString(demoRunner).toScVal(),
    Address.fromString(oracle).toScVal(),
    xdr.ScVal.scvVec(markets.map((market) => xdr.ScVal.scvSymbol(market))),
    terms,
  ]);
}

const DEMO_ACCOUNTS = 3;
const DEMO_TOP_UP = 10_000n * DOLLAR;

/**
 * Puts a house on a network with the deployer as its operator: seeds it with 300,000 test dollars, opens the demo
 * accounts and tops them up. A demo account is only a name in the contract: an address nobody holds a key for, whose
 * bets `demoRunner` signs.
 */
export async function openHouse(
  deployer: Deployer,
  { oracle, step, demoRunner }: { oracle: string; step: number; demoRunner: string },
  log: (line: string) => void,
): Promise<{ house: string; demoAccounts: string[] }> {
  const wasmHash = await uploadWasm(deployer, wasmFile("house"));
  log(`Code uploaded: ${wasmHash}`);
  const house = await createHouse(deployer, wasmHash, { oracle, markets: MARKETS, step, demoRunner });
  log(`Contract: ${house}`);
  const target = { passphrase: deployer.passphrase, house };
  const run = async (what: string, func: xdr.HostFunction) => {
    const sent = await send(deployer.server, deployer.passphrase, deployer.payer, Operation.invokeHostFunction({ func, auth: [] }));
    await confirm(deployer.server, sent);
    log(`${what}: ${sent}`);
  };
  await run("Seed of 300,000 test dollars", seedCall(target, HOUSE_SEED));
  const demoAccounts = Array.from({ length: DEMO_ACCOUNTS }, () => StrKey.encodeContract(randomBytes(32)));
  for (const demo of demoAccounts) {
    await run(`Demo account ${demo}`, openDemoCall(target, demo));
    await run(`Top-up of ${demo}`, topUpCall(target, demo, DEMO_TOP_UP));
  }
  return { house, demoAccounts };
}

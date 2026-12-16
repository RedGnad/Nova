/**
 * Keeps everything the game needs alive on testnet for the network's maximum, 180 days. On Stellar, what nobody
 * extends expires, and a fresh contract's code only lasts 7 days. Balances and rounds are not here: each bet extends
 * its own.
 */
import { Contract, hash, Operation, rpc, xdr } from "@stellar/stellar-sdk";
import testnet from "../networks/testnet.json" with { type: "json" };
import { confirm, send } from "../lib/chain.js";
import { wasmFile } from "./contracts.js";
import { operatorKeyFile, readKey } from "./home.js";

/** 180 days of five-second ledgers, less the current one. */
const LONGEST = 180 * 17_280 - 1;
const LEDGERS_PER_DAY = 17_280;
/** Already this close to the maximum: not worth a transaction. */
const CLOSE_ENOUGH = LONGEST - LEDGERS_PER_DAY;

const server = new rpc.Server(testnet.rpcUrl);
const operator = readKey(operatorKeyFile);

const codeOf = (name: string) => xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: hash(wasmFile(name)) }));
const entries: [string, xdr.LedgerKey][] = [
  ["Nova", new Contract(testnet.nova).getFootprint()],
  ["Nova, its code", codeOf("nova")],
  ["Player accounts, their code", codeOf("account")],
  ["Fingerprint verifier", new Contract(testnet.webauthnVerifier).getFootprint()],
  ["Fingerprint verifier, its code", codeOf("webauthn_verifier")],
  ["Second key verifier", new Contract(testnet.ed25519Verifier).getFootprint()],
  ["Second key verifier, its code", codeOf("ed25519_verifier")],
  ["House, the second version", new Contract(testnet.house).getFootprint()],
  ["House, its code", codeOf("house")],
];

for (const [name, key] of entries) {
  const left = await ledgersLeft(key);
  if (left < CLOSE_ENOUGH) {
    const operation = Operation.extendFootprintTtl({ extendTo: LONGEST });
    const sent = await send(server, testnet.passphrase, operator, operation, [key]);
    const { resultXdr } = await confirm(server, sent);
    const cost = Number(resultXdr.feeCharged) / 1e7;
    console.log(`${name}: ${days(left)} to ${days(await ledgersLeft(key))} days, ${cost.toFixed(2)} test XLM, ${sent}`);
  } else {
    console.log(`${name}: ${days(left)} days left, nothing to do`);
  }
}

async function ledgersLeft(key: xdr.LedgerKey): Promise<number> {
  const { entries: found, latestLedger } = await server.getLedgerEntries(key);
  const until = found[0]?.liveUntilLedgerSeq;
  if (until === undefined) throw new Error("This entry is not on the network");
  return until - latestLedger;
}

function days(ledgers: number): number {
  return Math.floor(ledgers / LEDGERS_PER_DAY);
}

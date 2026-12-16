/**
 * Plays one round from an ordinary account, without the page: 10 test dollars on Higher, 10 on Lower, then waits
 * for a server to settle it and prints every transaction. One side wins, the other loses, unless it is refunded.
 *   npx tsx scripts/play.ts <key file> [--contract C...] [--no-wait]
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Operation, rpc } from "@stellar/stellar-sdk";
import { confirm, send } from "../lib/chain.js";
import type { Network } from "../lib/network.js";
import { betCall, DOLLAR, openRound, Outcome, readConfig, readPaidBets, readPlayer, readRounds, resultAt, Side } from "../lib/nova.js";
import { readKey } from "./home.js";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { contract: { type: "string" }, "no-wait": { type: "boolean" } },
});
const file = process.env.NOVA_NETWORK_FILE ?? fileURLToPath(new URL("../networks/testnet.json", import.meta.url));
const network = JSON.parse(readFileSync(file, "utf8")) as Network;
if (values.contract) network.nova = values.contract;
const key = readKey(positionals[0]!);
const player = key.publicKey();
const server = new rpc.Server(network.rpcUrl, { allowHttp: network.name === "local" });
const step = Number((await readConfig(server, network)).terms.step);
const sleep = (seconds: number) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));
const show = (units: bigint) => (Number(units) / Number(DOLLAR)).toFixed(2);

let round = openRound(Date.now() / 1000, step);
const left = round - Date.now() / 1000;
if (left < step / 2 && left < 40) {
  await sleep(left + 2);
  round = openRound(Date.now() / 1000, step);
}
console.log(`Balance before: ${show((await readPlayer(server, network, player)).balance)}`);
for (const [name, side] of Object.entries(Side)) {
  const started = Date.now();
  const func = betCall(network, player, round, side, 10n * DOLLAR);
  const hash = await send(server, network.passphrase, key, Operation.invokeHostFunction({ func }));
  await confirm(server, hash);
  console.log(`Bet 10 on ${name}, round ${new Date(round * 1000).toISOString()}: ${hash} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
}
console.log(`Balance after the bets: ${show((await readPlayer(server, network, player)).balance)}`);

if (!values["no-wait"]) {
  const due = resultAt(round, step);
  console.log(`Result at ${new Date(due * 1000).toISOString()}`);
  await sleep(due - Date.now() / 1000);
  for (;;) {
    const entry = (await readRounds(server, network, [round])).get(round);
    if (entry && entry.outcome !== Outcome.Open && entry.paid === entry.seats) {
      const outcome = Object.entries(Outcome).find(([, value]) => value === entry.outcome)![0];
      console.log(`${outcome}: ${entry.start_price} then ${entry.final_price}, ${(Date.now() / 1000 - due).toFixed(0)} s after the final price was due`);
      break;
    }
    await sleep(1);
  }
  const paid = (await readPaidBets(server, network, player)).find((bet) => bet.round === round);
  console.log(`Paid ${paid ? show(paid.amount) : "?"} for a stake of ${paid ? show(paid.stake) : "?"}: ${paid?.hash}`);
  console.log(`Balance at the end: ${show((await readPlayer(server, network, player)).balance)}`);
}

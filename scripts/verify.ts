/**
 * Checks on testnet what the README says of Nova's public contract, from the chain alone. Read only: no key used or
 * made, nothing signed, nothing sent. `npm run verify`; it ends with the count of checks passed, and exits with 1 if
 * one failed. A figure that cannot be read is said so, never shown as a zero.
 */
import { createHash } from "node:crypto";
import { Address, rpc, xdr } from "@stellar/stellar-sdk";
import testnet from "../networks/testnet.json" with { type: "json" };
import {
  type Account,
  DOLLAR,
  type HouseState,
  readAccounts,
  readRecords,
  readState,
  readTimes,
  type Time,
} from "../lib/house.js";
import { wasmFile } from "./contracts.js";

/** What the README says, checked against the contract's terms. */
const CLAIMED = {
  step: 300n,
  minBet: 1n * DOLLAR,
  maxBet: 50n * DOLLAR,
  payoutBps: 17_000n,
  capBps: 50n,
  maxMoveBps: 1_000n,
  welcome: 100n * DOLLAR,
  seeded: 300_000n * DOLLAR,
};
/** The contract waits this many steps for a missing price before it refunds (contracts/house/src/lib.rs). */
const PATIENCE_STEPS = 6n;
/** Past its patience, a time still unsettled this long after is late: the server settles within a minute. */
const LATE_AFTER = 600;
const DAY = 86_400;
const LEDGERS_PER_DAY = 17_280;
/** The oracle writes every five minutes; a last record older than three steps means it has stopped. */
const ORACLE_STALE = 900;
/** Decimals that show a five-minute move of a price below a few dollars; others get two. */
const PRICE_DECIMALS: Record<string, number> = { XLM: 5, XRP: 4 };
/** How many of the last rounds with bets are listed one by one. */
const LISTED = 8;
/** Tries at reading the books while the contract does not move. */
const BOOK_TRIES = 5;

const server = new rpc.Server(testnet.rpcUrl);
const network = { passphrase: testnet.passphrase, house: testnet.house, oracle: testnet.oracle };
let passed = 0;
let failed = 0;

function check(ok: boolean, line: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${line}`);
  if (ok) passed += 1;
  else failed += 1;
}
const note = (line: string) => console.log(`     ${line}`);
const heading = (line: string) => console.log(`\n${line}`);

/** Runs one part; if the chain cannot be read, says so as a failed check and goes on with the next part. */
async function part(what: string, work: () => Promise<void>): Promise<void> {
  try {
    await work();
  } catch (reason) {
    check(false, `${what}: could not be read (${(reason as Error).message ?? String(reason)})`);
  }
}

const dollars = (amount: bigint) => {
  const sign = amount < 0n ? "-" : "";
  const cents = (amount < 0n ? -amount : amount) / (DOLLAR / 100n);
  return `${sign}$${(cents / 100n).toLocaleString("en-US")}.${String(cents % 100n).padStart(2, "0")}`;
};
const shares = (amount: bigint) => (Number(amount) / Number(DOLLAR)).toLocaleString("en-US", { maximumFractionDigits: 2 });
const percent = (bps: bigint) => `${Number(bps) / 100} %`;
const utc = (seconds: number) => `${new Date(seconds * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC`;
const short = (address: string) => `${address.slice(0, 6)}...${address.slice(-4)}`;
const nowSeconds = () => Math.floor(Date.now() / 1000);

console.log(`Nova's public contract on Stellar testnet: ${testnet.house}`);
console.log(`Read at ${utc(nowSeconds())} from ${testnet.rpcUrl}. Read only: no key, nothing signed or sent.`);

let state: HouseState | null = null;

heading("The contract");
await part("The contract's entry", async () => {
  const instanceKey = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: Address.fromString(testnet.house).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
  const { entries, latestLedger } = await server.getLedgerEntries(instanceKey);
  const instance = entries[0];
  if (instance?.val.type !== "contractData" || instance.val.contractData.val.type !== "scvContractInstance") {
    check(false, "The contract is not on testnet");
    return;
  }
  const executable = instance.val.contractData.val.instance.executable;
  if (executable.type !== "contractExecutableWasm") {
    check(false, "The contract does not run code of its own");
    return;
  }
  const running = Buffer.from(executable.wasmHash.toBytes()).toString("hex");
  const ours = createHash("sha256").update(wasmFile("house")).digest("hex");
  check(running === ours, `Its code is contracts/wasm/house.wasm of this repository (sha256 ${ours.slice(0, 16)}...)`);
  if (running !== ours) note(`The code on testnet is ${running}`);
  const code = await server.getLedgerEntries(
    xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(running, "hex") })),
  );
  const days = (until: number | undefined) => (until === undefined ? null : Math.floor((until - latestLedger) / LEDGERS_PER_DAY));
  const entryDays = days(instance.liveUntilLedgerSeq);
  const codeDays = days(code.entries[0]?.liveUntilLedgerSeq);
  check(
    entryDays !== null && codeDays !== null && entryDays >= 0 && codeDays >= 0,
    `It is alive: its entry for ${entryDays ?? "an unread number of"} more days, its code for ${codeDays ?? "an unread number of"}`,
  );
});

await part("The contract's terms", async () => {
  state = await readState(server, network);
  const { terms } = state.config;
  const found = [
    ["a round every", `${terms.step} s`, terms.step === CLAIMED.step],
    ["bets from", dollars(terms.min_bet), terms.min_bet === CLAIMED.minBet],
    ["to", dollars(terms.max_bet), terms.max_bet === CLAIMED.maxBet],
    ["a win pays", `${Number(terms.payout_bps) / 10_000} times the stake`, terms.payout_bps === CLAIMED.payoutBps],
    ["the loss of one time capped at", `${percent(terms.cap_bps)} of the free money`, terms.cap_bps === CLAIMED.capBps],
    ["a move past", `${terms.max_move_bps === undefined ? "none" : percent(terms.max_move_bps)} refunds`, terms.max_move_bps === CLAIMED.maxMoveBps],
    ["a new account gets", dollars(terms.welcome), terms.welcome === CLAIMED.welcome],
  ] as const;
  const wrong = found.filter(([, , ok]) => !ok);
  check(wrong.length === 0, `Terms as the README says: ${found.map(([what, value]) => `${what} ${value}`).join(", ")}`);
  for (const [what, value] of wrong) note(`Not as the README says: ${what} ${value}`);
  const today = state.config;
  check(
    today.max_bet <= terms.max_bet && today.cap_bps <= terms.cap_bps,
    `Today's limits are within the terms: largest bet ${dollars(today.max_bet)}, cap ${percent(today.cap_bps)}; bets ${today.paused ? "paused by the operator" : "open"}`,
  );
  check(state.totals.seeded === CLAIMED.seeded, `The operator seeded the house with ${dollars(state.totals.seeded)}`);
});

heading("The house's books");
let accounts: { address: string; account: Account }[] = [];
await part("The house's books", async () => {
  // The accounts are read in several requests: the books are summed only if the contract did not move meanwhile.
  let before: HouseState | null = null;
  for (let attempt = 0; attempt < BOOK_TRIES; attempt += 1) {
    before = await readState(server, network);
    accounts = await readAccounts(server, network, 0, before.totals.accounts);
    const after = await readState(server, network);
    if (same(before, after)) break;
    before = null;
  }
  if (!before) {
    check(false, `The books could not be read at one moment: the contract moved during ${BOOK_TRIES} tries`);
    return;
  }
  const { house, totals } = before;
  if (accounts.length !== totals.accounts) {
    check(false, `Only ${accounts.length} of ${totals.accounts} accounts could be read: the sums are not checked`);
    return;
  }
  const made = BigInt(totals.accounts) * before.config.terms.welcome + totals.seeded + totals.topped_up;
  check(
    house.created === made,
    `Test dollars are made only by welcomes, the seed and demo top-ups: ${totals.accounts} x ${dollars(before.config.terms.welcome)} + ${dollars(totals.seeded)} + ${dollars(totals.topped_up)} = ${dollars(made)}`,
  );
  const balances = accounts.reduce((sum, one) => sum + one.account.balance, 0n);
  const placed = balances + house.money + house.stakes + house.owed + house.pending_in + house.unclaimed_out;
  check(
    placed === house.created,
    `Every test dollar is somewhere: balances ${dollars(balances)} + house ${dollars(house.money)} + stakes ${dollars(house.stakes)} + owed ${dollars(house.owed)} + deposits waiting ${dollars(house.pending_in)} + withdrawals unclaimed ${dollars(house.unclaimed_out)} = ${dollars(placed)}, all ever made ${dollars(house.created)}`,
  );
  const held = accounts.reduce((sum, one) => sum + one.account.shares, 0n);
  const counted = held + house.pending_out + house.unclaimed_shares;
  check(
    counted === house.shares,
    `Every share is somewhere: held ${shares(held)} + withdrawals waiting ${shares(house.pending_out)} + unclaimed ${shares(house.unclaimed_shares)} = ${shares(counted)} of ${shares(house.shares)}`,
  );
  const promised = house.shares === 0n ? 0n : (house.pending_out * house.money + house.shares - 1n) / house.shares;
  check(
    house.money >= house.at_risk + promised,
    `The house can pay the worst of every open round and every waiting withdrawal: ${dollars(house.money)} against ${dollars(house.at_risk + promised)}`,
  );
  const value = house.shares === 0n ? 1 : Number(house.money) / Number(house.shares);
  note(`A share is worth $${value.toFixed(4)}. The house since its start: ${dollars(totals.house_result)}`);
  note(`Settled bets of players: ${dollars(totals.players_net)} for them; of the demo accounts: ${dollars(totals.demo_net)} for them`);
});

heading("The demo accounts");
await part("The demo accounts", async () => {
  if (accounts.length === 0) {
    check(false, "The accounts could not be read: the demo accounts are not checked");
    return;
  }
  const marked = new Set(accounts.filter((one) => one.account.demo).map((one) => one.address));
  const named = testnet.demoAccounts;
  check(
    named.every((address) => marked.has(address)),
    `The ${named.length} accounts the README calls demo are marked demo in the contract: ${named.map(short).join(", ")}`,
  );
  const others = [...marked].filter((address) => !named.includes(address));
  check(others.length === 0, `No other account is marked demo (${accounts.length} accounts in all)`);
  for (const address of others) note(`Also marked demo: ${address}`);
});

heading("Rounds of the last 24 hours");
await part("The rounds", async () => {
  const step = state ? Number(state.config.terms.step) : Number(CLAIMED.step);
  const now = nowSeconds();
  const open = Math.floor(now / step) * step + step;
  const wanted = Array.from({ length: DAY / step + 1 }, (_, back) => open - back * step);
  const times = [...(await readTimes(server, network, wanted))]
    .filter(([, entry]) => entry.rounds.some((round) => round.higher + round.lower > 0n))
    .sort(([left], [right]) => right - left);
  const due = (time: number) => time + 2 * step;
  const settled = times.filter(([, entry]) => entry.settled_at !== 0n);
  const playing = times.filter(([time, entry]) => entry.settled_at === 0n && now < due(time));
  const waiting = times.filter(([time, entry]) => entry.settled_at === 0n && now >= due(time));
  const late = waiting.filter(([time]) => now > due(time) + Number(PATIENCE_STEPS) * step + LATE_AFTER);
  const delays = settled.map(([time, entry]) => Number(entry.settled_at) - due(time)).sort((left, right) => left - right);
  for (const [time, entry] of times.slice(0, LISTED)) note(line(time, entry, due(time), now));
  check(
    late.length === 0,
    `${times.length} times with bets: ${settled.length} settled, ${playing.length} still in play, ${waiting.length - late.length} waiting for a price; none late`.replace(
      "none late",
      late.length === 0 ? "none late" : `${late.length} late`,
    ),
  );
  for (const [time] of late) note(`Late: the time of ${utc(time)}, due ${utc(due(time))}`);
  if (delays.length > 0) {
    note(
      `Settled ${delays[0]} to ${delays.at(-1)} s after the final price's time (median ${delays[Math.floor(delays.length / 2)]} s)`,
    );
  }
  const unpaid = settled.filter(([, entry]) => entry.paid < entry.seats && now - Number(entry.settled_at) > LATE_AFTER);
  const seats = settled.reduce((sum, [, entry]) => sum + entry.seats, 0);
  const paid = settled.reduce((sum, [, entry]) => sum + entry.paid, 0);
  check(unpaid.length === 0, `Every settled time is paid in full: ${paid} of ${seats} seats`);
});

heading("The oracle (Reflector)");
await part("The oracle", async () => {
  const now = nowSeconds();
  // The contract's own markets, read with its terms: a contract made before five markets holds three.
  if (!state) throw new Error("the contract's markets were not read");
  for (const market of state.config.markets) {
    const last = (await readRecords(server, network, market, 1)).at(-1);
    if (!last) {
      check(false, `${market}: no record could be read`);
      continue;
    }
    const age = now - last.timestamp;
    const price = (Number(last.price) / 1e14).toLocaleString("en-US", { maximumFractionDigits: PRICE_DECIMALS[market] ?? 2 });
    check(age <= ORACLE_STALE, `${market}: last record $${price}, for ${utc(last.timestamp)}, ${Math.floor(age / 60)} min ${age % 60} s ago`);
  }
});

console.log(`\n${passed} checks passed, ${failed} failed.`);
process.exitCode = failed > 0 ? 1 : 0;

/** Two reads of the contract's own entry that show the same books: nothing moved between them. */
function same(left: HouseState, right: HouseState): boolean {
  const text = (one: HouseState) => JSON.stringify([one.house, one.totals.accounts], (_, value) => (typeof value === "bigint" ? String(value) : value));
  return text(left) === text(right);
}

/** One time with bets, as listed. */
function line(time: number, entry: Time, due: number, now: number): string {
  const staked = entry.rounds.reduce((sum, round) => sum + round.higher + round.lower, 0n);
  const head = `${utc(time)}: ${dollars(staked)} staked, ${entry.seats} seat${entry.seats === 1 ? "" : "s"}`;
  if (entry.settled_at === 0n) return `${head}, ${now < due ? "in play" : "waiting for its price"}`;
  const after = Number(entry.settled_at) - due;
  return `${head}, settled ${after} s after its final price's time, paid ${entry.paid} of ${entry.seats}, the house ${dollars(entry.house_result)}`;
}

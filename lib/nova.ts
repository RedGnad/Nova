/** The Nova contract, seen from TypeScript. */
import { Address, nativeToScVal, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { invocation, read } from "./chain.js";
import type { Network } from "./network.js";

export const DOLLAR = 10_000_000n;

export const Side = { Higher: 0, Lower: 1 } as const;
export type Side = (typeof Side)[keyof typeof Side];

export const Outcome = { Open: 0, Higher: 1, Lower: 2, Refunded: 3 } as const;
export type Outcome = (typeof Outcome)[keyof typeof Outcome];

/** The contract's error numbers (contracts/nova/src/types.rs). */
export const NovaError = {
  Paused: 1,
  RoundNotOpen: 2,
  BadAmount: 3,
  NotEnoughBalance: 4,
  SideFull: 5,
  PoolTooSmall: 6,
  TooManyOpenBets: 7,
  NoSuchRound: 8,
  TooEarly: 9,
  PriceNotReady: 10,
  AlreadySettled: 11,
  NotSettled: 12,
  AllPaid: 13,
} as const;

export interface Config {
  operator: string;
  oracle: string;
  asset: string;
  terms: {
    step: bigint;
    payout_bps: bigint;
    min_bet: bigint;
    max_bet: bigint;
    round_cap: bigint;
    welcome: bigint;
  };
  max_bet: bigint;
  round_cap: bigint;
  paused: boolean;
}

export interface Round {
  higher: bigint;
  lower: bigint;
  outcome: Outcome;
  start_price: bigint;
  final_price: bigint;
  seats: number;
  paid: number;
}

export interface PlayerView {
  balance: bigint;
  bets: { round: bigint; higher: bigint; lower: bigint }[];
}

const u64 = (value: number) => nativeToScVal(value, { type: "u64" });
const address = (value: string) => Address.fromString(value).toScVal();

// ---- Calls ----

export function betCall(network: Network, player: string, round: number, side: Side, amount: bigint): xdr.HostFunction {
  return invocation(network.nova, "bet", [
    address(player),
    u64(round),
    xdr.ScVal.scvU32(side),
    nativeToScVal(amount, { type: "i128" }),
  ]);
}

export const settleCall = (network: Network, round: number) => invocation(network.nova, "settle", [u64(round)]);
export const payCall = (network: Network, round: number) => invocation(network.nova, "pay", [u64(round)]);

// ---- Reads ----

export const readConfig = (server: rpc.Server, network: Network) =>
  read<Config>(server, network.passphrase, network.nova, "config");

export const readPlayer = (server: rpc.Server, network: Network, player: string) =>
  read<PlayerView>(server, network.passphrase, network.nova, "player", [address(player)]);

/** One record of the oracle, or null when it has none for that time. */
export async function readPrice(server: rpc.Server, network: Network, asset: string, at: number): Promise<bigint | null> {
  const record = await read<{ price: bigint; timestamp: bigint } | null | undefined>(
    server,
    network.passphrase,
    network.oracle,
    "price",
    [xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Other"), xdr.ScVal.scvSymbol(asset)]), u64(at)],
  );
  return record && Number(record.timestamp) === at ? record.price : null;
}

const KEYS_PER_REQUEST = 200;

/** Reads many rounds straight from the ledger. A round nobody bet on does not exist there. */
export async function readRounds(server: rpc.Server, network: Network, rounds: number[]): Promise<Map<number, Round>> {
  const found = new Map<number, Round>();
  for (let from = 0; from < rounds.length; from += KEYS_PER_REQUEST) {
    const keys = rounds.slice(from, from + KEYS_PER_REQUEST).map((round) =>
      xdr.LedgerKey.contractData(
        new xdr.LedgerKeyContractData({
          contract: Address.fromString(network.nova).toScAddress(),
          key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Round"), u64(round)]),
          durability: xdr.ContractDataDurability.persistent,
        }),
      ),
    );
    const { entries } = await server.getLedgerEntries(...keys);
    for (const entry of entries) {
      if (entry.val.type !== "contractData") continue;
      const data = entry.val.contractData;
      const [, round] = scValToNative(data.key) as [string, bigint];
      found.set(Number(round), scValToNative(data.val) as Round);
    }
  }
  return found;
}

// ---- The clock of a round ----

/** The round taking bets at `now` (seconds). It is named by the time its bets close. */
export const openRound = (now: number, step: number) => (Math.floor(now / step) + 1) * step;
export const startPriceAt = (round: number, step: number) => round + step;
export const resultAt = (round: number, step: number) => round + 2 * step;

export function payoutOf(stake: bigint, config: Config): bigint {
  return (stake * config.terms.payout_bps) / 10_000n;
}

/** What a side can still take before it closes: the contract's rule on the loss of a round. */
export function roomFor(side: Side, round: Round | undefined, config: Config): bigint {
  const higher = round?.higher ?? 0n;
  const lower = round?.lower ?? 0n;
  const [own, other] = side === Side.Higher ? [higher, lower] : [lower, higher];
  // payout(own + x) - (own + x) - other <= cap
  const edge = config.terms.payout_bps - 10_000n;
  const room = ((config.round_cap + other) * 10_000n) / edge - own;
  return room > 0n ? room : 0n;
}

// ---- What happened ----

export interface PaidBet {
  round: number;
  stake: bigint;
  amount: bigint;
  hash: string;
}

/** The network only searches this many ledgers per request: about fourteen hours on testnet. */
const EVENT_WINDOW = 10_000;
const EVENTS_PER_PAGE = 200;

/** One settlement of a round, as the contract announced it. */
export interface Settlement {
  round: number;
  outcome: Outcome;
  start_price: bigint;
  final_price: bigint;
  hash: string;
  ledger: number;
}

/**
 * The contract's latest settlement from ledger `from` on, newest window first, and the last ledger searched: the
 * next look starts again from it, so a page reads each ledger about once. The network keeps events for about seven days: a
 * contract nobody played on for longer has none to show.
 */
export async function readLastSettlement(
  server: rpc.Server,
  network: Network,
  from = 0,
): Promise<{ found: Settlement | null; through: number }> {
  const { latestLedger, oldestLedger } = await server.getHealth();
  const filters: rpc.Api.EventFilter[] = [
    { type: "contract", contractIds: [network.nova], topics: [[xdr.ScVal.scvSymbol("settled").toXdr("base64"), "*"]] },
  ];
  const floor = Math.max(oldestLedger + 10, from);
  for (let end = latestLedger; end >= floor; end -= EVENT_WINDOW) {
    const start = Math.max(floor, end - EVENT_WINDOW + 1);
    let page = await server.getEvents({ startLedger: start, endLedger: end, filters, limit: EVENTS_PER_PAGE });
    let last = page.events.at(-1);
    // A full page may hide later ones. Past this window there is nothing older to find: newer windows were empty.
    while (page.events.length === EVENTS_PER_PAGE) {
      page = await server.getEvents({ cursor: page.cursor, filters, limit: EVENTS_PER_PAGE });
      last = page.events.at(-1) ?? last;
    }
    if (last) {
      const { outcome, start_price, final_price } = scValToNative(last.value) as Omit<Settlement, "round" | "hash" | "ledger">;
      const round = Number(scValToNative(last.topic[1]!) as bigint);
      return { found: { round, outcome, start_price, final_price, hash: last.txHash, ledger: last.ledger }, through: latestLedger };
    }
  }
  return { found: null, through: latestLedger };
}

/** The player's bets paid or lost lately, latest first, each with the transaction that settled it. */
export async function readPaidBets(server: rpc.Server, network: Network, player: string): Promise<PaidBet[]> {
  const { latestLedger, oldestLedger } = await server.getHealth();
  const { events } = await server.getEvents({
    startLedger: Math.max(oldestLedger + 10, latestLedger - EVENT_WINDOW + 10),
    filters: [
      {
        type: "contract",
        contractIds: [network.nova],
        topics: [[xdr.ScVal.scvSymbol("paid").toXdr("base64"), address(player).toXdr("base64"), "*"]],
      },
    ],
    limit: 100,
  });
  return events
    .map((event) => {
      const { stake, amount } = scValToNative(event.value) as { stake: bigint; amount: bigint };
      return { round: Number(scValToNative(event.topic[2]!) as bigint), stake, amount, hash: event.txHash };
    })
    .reverse();
}

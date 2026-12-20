/** Nova's second contract, seen from TypeScript: up to five markets against one house open to depositors. */
import { Address, nativeToScVal, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { invocation, read, readAt } from "./chain.js";

/** What this file needs of a network: the second contract's address. */
export interface HouseNetwork {
  passphrase: string;
  house: string;
}

export const DOLLAR = 10_000_000n;
/** A share value of one dollar, in the unit the contract gives share values in. */
export const VALUE_ONE = 1_000_000_000n;
/**
 * The markets a new contract is made with, in the order the operator chose (20 Dec 2026): Stellar first. A market's
 * place in this list is its index in the contract, its events and the page. A contract already deployed holds its
 * own list: read it from its config, never from here.
 */
export const MARKETS = ["XLM", "BTC", "ETH", "XRP", "SOL"] as const;
export type Market = (typeof MARKETS)[number];

export const Side = { Higher: 0, Lower: 1 } as const;
export type Side = (typeof Side)[keyof typeof Side];

export const Outcome = { Open: 0, Higher: 1, Lower: 2, Refunded: 3 } as const;
export type Outcome = (typeof Outcome)[keyof typeof Outcome];

export const Kind = { Deposit: 0, Withdrawal: 1 } as const;
export type Kind = (typeof Kind)[keyof typeof Kind];

/** The contract's error numbers (contracts/house/src/types.rs). */
export const HouseError = {
  Paused: 1,
  RoundNotOpen: 2,
  BadAmount: 3,
  NotEnoughBalance: 4,
  SideFull: 5,
  HouseTooSmall: 6,
  TooManyOpenBets: 7,
  NoSuchTime: 8,
  TooEarly: 9,
  PriceNotReady: 10,
  AlreadySettled: 11,
  NotSettled: 12,
  AllPaid: 13,
  EarlierTimeFirst: 14,
  NoSuchMarket: 15,
  RequestWaiting: 16,
  NotEnoughShares: 17,
  NotDemo: 18,
  AccountExists: 19,
  DemoBetsOnly: 20,
} as const;

export interface HouseConfig {
  operator: string;
  demo_runner: string;
  oracle: string;
  markets: string[];
  terms: {
    step: bigint;
    payout_bps: bigint;
    min_bet: bigint;
    max_bet: bigint;
    cap_bps: bigint;
    welcome: bigint;
    /** Absent on the proof contract, made before the limit existed. */
    max_move_bps?: bigint;
  };
  max_bet: bigint;
  cap_bps: bigint;
  paused: boolean;
}

export interface HouseBook {
  money: bigint;
  shares: bigint;
  at_risk: bigint;
  stakes: bigint;
  owed: bigint;
  pending_in: bigint;
  pending_out: bigint;
  unclaimed_out: bigint;
  unclaimed_shares: bigint;
  created: bigint;
}

export interface Totals {
  started: bigint;
  accounts: number;
  depositors: number;
  bets: bigint;
  staked: bigint;
  players_net: bigint;
  demo_net: bigint;
  house_result: bigint;
  seeded: bigint;
  topped_up: bigint;
  peak_value: bigint;
  peak_at: bigint;
  worst_drop_ppm: bigint;
  worst_from: bigint;
  worst_to: bigint;
}

export interface Round {
  higher: bigint;
  lower: bigint;
  outcome: Outcome;
  start_price: bigint;
  final_price: bigint;
}

export interface Time {
  rounds: Round[];
  cap: bigint;
  seats: number;
  paid: number;
  settled_at: bigint;
  house_result: bigint;
  house_total: bigint;
  value: bigint;
}

export interface Requests {
  dollars_in: bigint;
  shares_out: bigint;
  done: boolean;
  value: bigint;
  shares_made: bigint;
  dollars_paid: bigint;
}

export interface Account {
  number: number;
  demo: boolean;
  balance: bigint;
  shares: bigint;
  open: { time: bigint; seat: number }[];
  requests: { kind: Kind; time: bigint; amount: bigint }[];
  bets: number;
  won: number;
  lost: number;
  back: number;
  staked: bigint;
  returned: bigint;
  deposited: bigint;
  withdrawn: bigint;
  first_deposit: bigint;
}

export interface AccountView {
  address: string;
  account: Account;
  bets_open: { time: bigint; higher: bigint[]; lower: bigint[] }[];
}

const u32 = (value: number) => xdr.ScVal.scvU32(value);
const u64 = (value: number | bigint) => nativeToScVal(value, { type: "u64" });
const i128 = (value: bigint) => nativeToScVal(value, { type: "i128" });
const address = (value: string) => Address.fromString(value).toScVal();

// ---- Calls ----

export const betCall = (network: HouseNetwork, account: string, time: number, market: number, side: Side, amount: bigint) =>
  invocation(network.house, "bet", [address(account), u64(time), u32(market), u32(side), i128(amount)]);
export const depositCall = (network: HouseNetwork, account: string, amount: bigint) =>
  invocation(network.house, "deposit", [address(account), i128(amount)]);
export const withdrawCall = (network: HouseNetwork, account: string, shares: bigint) =>
  invocation(network.house, "withdraw", [address(account), i128(shares)]);
export const settleCall = (network: HouseNetwork, time: number) => invocation(network.house, "settle", [u64(time)]);
export const payCall = (network: HouseNetwork, time: number) => invocation(network.house, "pay", [u64(time)]);
export const collectCall = (network: HouseNetwork, account: string) =>
  invocation(network.house, "collect", [address(account)]);
export const seedCall = (network: HouseNetwork, amount: bigint) => invocation(network.house, "seed", [i128(amount)]);
export const openDemoCall = (network: HouseNetwork, account: string) =>
  invocation(network.house, "open_demo", [address(account)]);
export const topUpCall = (network: HouseNetwork, account: string, amount: bigint) =>
  invocation(network.house, "top_up", [address(account), i128(amount)]);
export const setPausedCall = (network: HouseNetwork, paused: boolean) =>
  invocation(network.house, "set_paused", [xdr.ScVal.scvBool(paused)]);

// ---- Reads ----

const call = <T>(server: rpc.Server, network: HouseNetwork, name: string, args: xdr.ScVal[] = []) =>
  read<T>(server, network.passphrase, network.house, name, args);

export const readHouseConfig = (server: rpc.Server, network: HouseNetwork) => call<HouseConfig>(server, network, "config");
export const readHouse = (server: rpc.Server, network: HouseNetwork) => call<HouseBook>(server, network, "house");
export const readTotals = (server: rpc.Server, network: HouseNetwork) => call<Totals>(server, network, "totals");
export const readValue = (server: rpc.Server, network: HouseNetwork) => call<bigint>(server, network, "value");
export const readFreeMoney = (server: rpc.Server, network: HouseNetwork) => call<bigint>(server, network, "free_money");
/** Times with bets not settled yet, and times with requests not carried out yet, oldest first. */
export const readWaiting = (server: rpc.Server, network: HouseNetwork) =>
  call<[bigint[], bigint[]]>(server, network, "waiting");
export const readTime = (server: rpc.Server, network: HouseNetwork, time: number) =>
  call<Time | undefined>(server, network, "time", [u64(time)]);
export const readRequests = (server: rpc.Server, network: HouseNetwork, time: number) =>
  call<Requests | undefined>(server, network, "requests", [u64(time)]);
export const readAccount = (server: rpc.Server, network: HouseNetwork, account: string) =>
  call<AccountView>(server, network, "account", [address(account)]);
/** An account with the ledger it was read at: the balance at that ledger, against which bets on their way count. */
export const readAccountLedger = (server: rpc.Server, network: HouseNetwork, account: string) =>
  readAt<AccountView>(server, network.passphrase, network.house, "account", [address(account)]);
export const readAccountAt = (server: rpc.Server, network: HouseNetwork, number: number) =>
  call<string | undefined>(server, network, "account_at", [u32(number)]);

const KEYS_PER_REQUEST = 200;

/** Reads many times straight from the ledger, 200 per request. A time nobody bet on does not exist there. */
export async function readTimes(server: rpc.Server, network: HouseNetwork, times: number[]): Promise<Map<number, Time>> {
  const found = new Map<number, Time>();
  for (let from = 0; from < times.length; from += KEYS_PER_REQUEST) {
    const keys = times.slice(from, from + KEYS_PER_REQUEST).map((time) => timeKey(network, time));
    const { entries } = await server.getLedgerEntries(...keys);
    for (const entry of entries) {
      if (entry.val.type !== "contractData") continue;
      const data = entry.val.contractData;
      const [, time] = scValToNative(data.key) as [string, bigint];
      found.set(Number(time), scValToNative(data.val) as Time);
    }
  }
  return found;
}

/** The value of `shares` at a share value, rounded down as the contract does. */
export const worth = (shares: bigint, value: bigint) => (shares * value) / VALUE_ONE;

// ---- Everything the contract keeps in its own entry, in one request ----

export interface HouseState {
  config: HouseConfig;
  house: HouseBook;
  totals: Totals;
  /** Times with bets not settled yet, oldest first. */
  openTimes: number[];
  /** Times whose requests are not carried out yet, oldest first. */
  waitingRequests: number[];
  /** The last ledger, for the age of what was read. */
  ledger: number;
}

/** Reads the contract's own entry, where the config, the house, the totals and the queues live. */
export async function readState(server: rpc.Server, network: HouseNetwork): Promise<HouseState> {
  return (await readStateAndTimes(server, network, [])).state;
}

/** The contract's own entry and up to 199 times, in one request and so at one ledger. */
export async function readStateAndTimes(
  server: rpc.Server,
  network: HouseNetwork,
  times: number[],
): Promise<{ state: HouseState; times: Map<number, Time> }> {
  const contract = Address.fromString(network.house).toScAddress();
  const instance = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract,
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
  const asked = times.slice(0, KEYS_PER_REQUEST - 1);
  const { entries, latestLedger } = await server.getLedgerEntries(instance, ...asked.map((time) => timeKey(network, time)));
  const found = new Map<number, Time>();
  for (const one of entries) {
    if (one.val.type !== "contractData" || one.val.contractData.key.type !== "scvVec") continue;
    const [, time] = scValToNative(one.val.contractData.key) as [string, bigint];
    found.set(Number(time), scValToNative(one.val.contractData.val) as Time);
  }
  const entry = entries.find((one) => one.val.type === "contractData" && one.val.contractData.val.type === "scvContractInstance")?.val;
  if (entry?.type !== "contractData" || entry.contractData.val.type !== "scvContractInstance") {
    throw new Error("The second contract is not on this network");
  }
  const stored = new Map<string, unknown>();
  for (const item of entry.contractData.val.instance.storage ?? []) {
    const [name] = scValToNative(item.key) as [string];
    stored.set(name, scValToNative(item.val));
  }
  const state = {
    config: stored.get("Config") as HouseConfig,
    house: stored.get("House") as HouseBook,
    totals: stored.get("Totals") as Totals,
    openTimes: (stored.get("OpenTimes") as bigint[]).map(Number),
    waitingRequests: (stored.get("WaitingRequests") as bigint[]).map(Number),
    ledger: latestLedger,
  };
  return { state, times: found };
}

const timeKey = (network: HouseNetwork, time: number) =>
  xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: Address.fromString(network.house).toScAddress(),
      key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Time"), u64(time)]),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );

/** The share value, as the contract computes it. */
export const valueOf = (house: HouseBook) => (house.shares === 0n ? VALUE_ONE : (house.money * VALUE_ONE) / house.shares);

/** The house's money neither at risk nor promised to waiting withdrawals, as the contract computes it. */
export function freeMoneyOf(house: HouseBook): bigint {
  const promised = house.shares === 0n ? 0n : (house.pending_out * house.money + house.shares - 1n) / house.shares;
  return house.money - house.at_risk - promised;
}

const BPS = 10_000n;
export const payoutOf = (stake: bigint, config: HouseConfig) => (stake * config.terms.payout_bps) / BPS;

/** What the house would lose beyond the round's stakes if `side` won with `extra` more on it. */
export function lossIf(round: Round, side: Side, extra: bigint, config: HouseConfig): bigint {
  const higher = round.higher + (side === Side.Higher ? extra : 0n);
  const lower = round.lower + (side === Side.Lower ? extra : 0n);
  return payoutOf(side === Side.Higher ? higher : lower, config) - higher - lower;
}

/** The cap a time gets at its first bet: its part of the free money, per market. */
export const capFor = (state: HouseState) =>
  (freeMoneyOf(state.house) * state.config.cap_bps) / BPS / BigInt(state.config.markets.length);

// ---- Accounts, many at once ----

/** Reads accounts number `from` to `to - 1`, 200 per request: their addresses, then their entries. */
export async function readAccounts(
  server: rpc.Server,
  network: HouseNetwork,
  from: number,
  to: number,
): Promise<{ address: string; account: Account }[]> {
  const contract = Address.fromString(network.house).toScAddress();
  const keyOf = (key: xdr.ScVal) =>
    xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({ contract, key, durability: xdr.ContractDataDurability.persistent }),
    );
  const addresses: string[] = [];
  for (let start = from; start < to; start += KEYS_PER_REQUEST) {
    const numbers = Array.from({ length: Math.min(KEYS_PER_REQUEST, to - start) }, (_, index) => start + index);
    const { entries } = await server.getLedgerEntries(
      ...numbers.map((number) => keyOf(xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("AccountAt"), u32(number)]))),
    );
    for (const entry of entries) {
      if (entry.val.type === "contractData") addresses.push(scValToNative(entry.val.contractData.val) as string);
    }
  }
  const found: { address: string; account: Account }[] = [];
  for (let start = 0; start < addresses.length; start += KEYS_PER_REQUEST) {
    const { entries } = await server.getLedgerEntries(
      ...addresses
        .slice(start, start + KEYS_PER_REQUEST)
        .map((one) => keyOf(xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Account"), address(one)]))),
    );
    for (const entry of entries) {
      if (entry.val.type !== "contractData") continue;
      const [, owner] = scValToNative(entry.val.contractData.key) as [string, string];
      found.push({ address: owner, account: scValToNative(entry.val.contractData.val) as Account });
    }
  }
  return found.sort((left, right) => left.account.number - right.account.number);
}

// ---- The oracle ----

export interface OracleRecord {
  price: bigint;
  timestamp: number;
}

const assetOf = (market: string) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Other"), xdr.ScVal.scvSymbol(market)]);

/** The oracle's last `count` records of a market, oldest first: at most 20 asked, one more given (docs/facts.md). */
/** The time of the oracle's newest record, the same for every market it writes in one go (docs/facts.md). */
export const readOracleLast = async (server: rpc.Server, network: HouseNetwork & { oracle: string }) =>
  Number(await read<bigint>(server, network.passphrase, network.oracle, "last_timestamp", []));

export async function readRecords(
  server: rpc.Server,
  network: HouseNetwork & { oracle: string },
  market: string,
  count: number,
): Promise<OracleRecord[]> {
  const records = await read<{ price: bigint; timestamp: bigint }[] | undefined>(
    server,
    network.passphrase,
    network.oracle,
    "prices",
    [assetOf(market), u32(count)],
  );
  return (records ?? []).map((record) => ({ price: record.price, timestamp: Number(record.timestamp) })).reverse();
}

// ---- Events, seven days on testnet ----

export interface PaidEvent {
  account: string;
  time: number;
  higher: bigint[];
  lower: bigint[];
  amount: bigint;
  hash: string;
  ledger: number;
  ledgerClosedAt: string;
}

export interface SettledEvent {
  time: number;
  outcomes: Outcome[];
  hash: string;
  ledger: number;
  ledgerClosedAt: string;
}

/** The network only searches this many ledgers per request: about fourteen hours on testnet. */
const EVENT_WINDOW = 10_000;
const EVENTS_PER_PAGE = 200;

/**
 * One event of the contract, from ledger `from` (or as far back as the network keeps, about seven days) to now,
 * oldest first, the first ledger searched (`since`: older events are not in the answer), and the last (`through`): the
 * next read starts after it. `topics` are those after the name: an address, a time, or `null` for any.
 */
export async function readEvents(
  server: rpc.Server,
  network: HouseNetwork,
  name: string,
  topics: (string | number | null)[],
  from = 0,
): Promise<{ events: rpc.Api.EventResponse[]; since: number; through: number }> {
  const { latestLedger, oldestLedger } = await server.getHealth();
  const since = Math.max(oldestLedger + 10, from);
  const filters: rpc.Api.EventFilter[] = [
    {
      type: "contract",
      contractIds: [network.house],
      topics: [
        [
          xdr.ScVal.scvSymbol(name).toXdr("base64"),
          ...topics.map((topic) =>
            topic === null
              ? "*"
              : typeof topic === "number"
                ? nativeToScVal(topic, { type: "u64" }).toXdr("base64")
                : address(topic).toXdr("base64"),
          ),
        ],
      ],
    },
  ];
  const events: rpc.Api.EventResponse[] = [];
  for (let start = since; start <= latestLedger; start += EVENT_WINDOW) {
    const endLedger = Math.min(latestLedger + 1, start + EVENT_WINDOW);
    let page = await server.getEvents({ startLedger: start, endLedger, filters, limit: EVENTS_PER_PAGE });
    events.push(...page.events);
    while (page.events.length === EVENTS_PER_PAGE) {
      page = await server.getEvents({ cursor: page.cursor, filters, limit: EVENTS_PER_PAGE });
      events.push(...page.events.filter((event) => event.ledger < endLedger));
    }
  }
  return { events, since, through: latestLedger };
}

/** When a ledger closed, in seconds: to say from when a list of events starts. */
export async function closedAt(server: rpc.Server, ledger: number): Promise<number> {
  const { ledgers } = await server.getLedgers({ startLedger: ledger, pagination: { limit: 1 } });
  const first = ledgers[0];
  if (!first) throw new Error(`Ledger ${ledger} is not kept`);
  return Number(first.ledgerCloseTime);
}

export function toPaid(event: rpc.Api.EventResponse): PaidEvent {
  const value = scValToNative(event.value) as { higher: bigint[]; lower: bigint[]; amount: bigint };
  return {
    account: scValToNative(event.topic[1]!) as string,
    time: Number(scValToNative(event.topic[2]!) as bigint),
    ...value,
    hash: event.txHash,
    ledger: event.ledger,
    ledgerClosedAt: event.ledgerClosedAt,
  };
}

export function toSettled(event: rpc.Api.EventResponse): SettledEvent {
  const value = scValToNative(event.value) as { outcomes: number[] };
  return {
    time: Number(scValToNative(event.topic[1]!) as bigint),
    outcomes: value.outcomes as Outcome[],
    hash: event.txHash,
    ledger: event.ledger,
    ledgerClosedAt: event.ledgerClosedAt,
  };
}

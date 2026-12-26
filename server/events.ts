/**
 * What our server tells every page about the contract's latest events: the last eight, and the stakes demo accounts
 * placed in the rounds around now. Read once per ledger for all visitors, so that pages do not each ask Stellar.
 * Display only: no balance, no "in" and no win comes from here; the page reads those from the chain itself.
 */
import { Address, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { Outcome, payoutOf, readTimes, type HouseConfig, type HouseNetwork } from "../lib/house.js";

const LEDGER_MS = 5_000;
const KEPT = 8;
const PER_PAGE = 200;
/** A read older than this and the stakes it gives are no longer said to be complete. */
const STALE_MS = 20_000;

export type FeedEvent =
  | { kind: "placed"; account: string; demo: boolean; time: number; market: number; side: number; amount: string; ledger: number }
  /** `returned`: what the contract paid on that market, the stake for a refund; `back`: it was a refund. */
  | { kind: "paid"; account: string; demo: boolean; time: number; market: number; net: string; returned: string; back: boolean; ledger: number }
  | { kind: "settled"; time: number; house: string; ledger: number };

/** Per market, [higher, lower], in units. */
type Sums = [bigint, bigint][];

export interface FeedView {
  /** The last ledger read. */
  through: number;
  /** Newest first. */
  latest: FeedEvent[];
  /**
   * The rounds around now: per market and side, what every account and the demo accounts placed, as read in events.
   * `complete` only when every ledger since the round opened was read, and lately.
   */
  rounds: { time: number; all: string[][]; demo: string[][]; complete: boolean }[];
}

export class EventFeed {
  /** The first ledger read without a gap since, and when it closed (seconds). */
  private since: { ledger: number; closed: number } | null = null;
  private through = 0;
  private readAt = 0;
  private latest: FeedEvent[] = [];
  private readonly demo = new Map<string, boolean>();
  private readonly outcomes = new Map<number, Outcome[]>();
  private readonly all = new Map<number, Sums>();
  private readonly demoSums = new Map<number, Sums>();

  constructor(
    private readonly server: rpc.Server,
    private readonly target: HouseNetwork,
    private readonly config: HouseConfig,
  ) {}

  private get step() {
    return Number(this.config.terms.step);
  }

  /** Reads forever, once per ledger. */
  async run(): Promise<never> {
    for (;;) {
      await this.read().catch((error: Error) => console.error("Events:", error.message.slice(0, 300)));
      await new Promise((resolve) => setTimeout(resolve, LEDGER_MS));
    }
  }

  view(now = Date.now()): FeedView {
    const open = Math.floor(now / 1000 / this.step) * this.step + this.step;
    const fresh = now - this.readAt < STALE_MS;
    const strings = (sums: Sums | undefined) =>
      this.config.markets.map((_, market) => (sums?.[market] ?? [0n, 0n]).map(String));
    return {
      through: this.through,
      latest: this.latest,
      rounds: [open - this.step, open, open + this.step].map((time) => ({
        time,
        all: strings(this.all.get(time)),
        demo: strings(this.demoSums.get(time)),
        complete: fresh && this.since !== null && this.since.closed <= time - this.step,
      })),
    };
  }

  /**
   * Where reading starts, the first time and after a gap: back far enough that the open round is read from its start.
   * What will be read again goes first, its sums and its lines, or it would be counted twice.
   */
  private async start(): Promise<void> {
    const { sequence } = await this.server.getLatestLedger();
    const first = Math.max(1, sequence - Math.ceil((2 * this.step * 1000) / LEDGER_MS));
    const { ledgers } = await this.server.getLedgers({ startLedger: first, pagination: { limit: 1 } });
    const ledger = ledgers[0];
    if (!ledger) throw new Error("No ledger to start from");
    // The rounds still shown had all their bets placed after `first`: their sums are read again whole.
    this.all.clear();
    this.demoSums.clear();
    this.latest = this.latest.filter((event) => event.ledger < ledger.sequence);
    this.since = { ledger: ledger.sequence, closed: Number(ledger.ledgerCloseTime) };
    this.through = ledger.sequence - 1;
  }

  /** One read: everything after the last ledger read, or nothing at all if any part fails. */
  async read(): Promise<void> {
    if (!this.since) await this.start();
    const filters: rpc.Api.EventFilter[] = [
      {
        type: "contract",
        contractIds: [this.target.house],
        // Placed and Paid name an account and a time, Settled only a time.
        topics: [
          [symbol("placed"), "*", "*"],
          [symbol("paid"), "*", "*"],
          [symbol("settled"), "*"],
        ],
      },
    ];
    const events: rpc.Api.EventResponse[] = [];
    let page: rpc.Api.GetEventsResponse;
    try {
      page = await this.server.getEvents({ startLedger: this.through + 1, filters, limit: PER_PAGE });
    } catch (error) {
      // Asked past the latest ledger, or before the oldest the network keeps: the same refusal, told apart by its health.
      const health = await this.server.getHealth();
      if (this.through >= health.latestLedger) {
        // No ledger closed since the last read: nothing new, and still read through the latest.
        this.readAt = Date.now();
        return;
      }
      // The next ledger has closed, but the node that refused has none after the last one read: nothing new from it yet,
      // while the last good read is recent. Past that, a node stuck behind shows below and stops "complete".
      if (latestOfRefusal(error) === this.through && Date.now() - this.readAt < STALE_MS) return;
      // A real gap: start again, and say nothing is complete until it has caught up.
      if (this.through + 1 < health.oldestLedger) this.since = null;
      throw error;
    }
    events.push(...page.events);
    while (page.events.length === PER_PAGE) {
      page = await this.server.getEvents({ cursor: page.cursor, filters, limit: PER_PAGE });
      events.push(...page.events);
    }
    await this.learn(events);
    this.fold(events);
    this.through = page.latestLedger;
    this.readAt = Date.now();
  }

  /** The demo flag of every account named, and the outcomes of every time paid, before anything is counted. */
  private async learn(events: rpc.Api.EventResponse[]): Promise<void> {
    const unknown = new Set<string>();
    const times = new Set<number>();
    const settledNow = new Set(events.filter((event) => nameOf(event) === "settled").map(timeOf));
    for (const event of events) {
      const name = nameOf(event);
      if (name === "placed" || name === "paid") {
        const account = scValToNative(event.topic[1]!) as string;
        if (!this.demo.has(account)) unknown.add(account);
      }
      if (name === "paid" && !this.outcomes.has(timeOf(event)) && !settledNow.has(timeOf(event))) times.add(timeOf(event));
    }
    if (unknown.size > 0) {
      const contract = Address.fromString(this.target.house).toScAddress();
      const accounts = [...unknown];
      const { entries } = await this.server.getLedgerEntries(
        ...accounts.map((account) =>
          xdr.LedgerKey.contractData(
            new xdr.LedgerKeyContractData({
              contract,
              key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Account"), Address.fromString(account).toScVal()]),
              durability: xdr.ContractDataDurability.persistent,
            }),
          ),
        ),
      );
      for (const entry of entries) {
        if (entry.val.type !== "contractData") continue;
        const [, owner] = scValToNative(entry.val.contractData.key) as [string, string];
        this.demo.set(owner, (scValToNative(entry.val.contractData.val) as { demo: boolean }).demo);
      }
      if (accounts.some((account) => !this.demo.has(account))) throw new Error("An account in the events is not readable");
    }
    if (times.size > 0) {
      const read = await readTimes(this.server, this.target, [...times]);
      for (const time of times) {
        const entry = read.get(time);
        if (!entry) throw new Error(`Time ${time} is not readable`);
        this.outcomes.set(time, entry.rounds.map((round) => round.outcome));
      }
    }
  }

  private fold(events: rpc.Api.EventResponse[]): void {
    const found: FeedEvent[] = [];
    const add = (sums: Map<number, Sums>, time: number, market: number, side: number, amount: bigint) => {
      const round = sums.get(time) ?? this.config.markets.map((): [bigint, bigint] => [0n, 0n]);
      round[market]![side as 0 | 1] += amount;
      sums.set(time, round);
    };
    for (const event of events) {
      const name = nameOf(event);
      const time = timeOf(event);
      if (name === "settled") {
        const value = scValToNative(event.value) as { outcomes: number[]; house_result: bigint };
        this.outcomes.set(time, value.outcomes as Outcome[]);
        found.push({ kind: "settled", time, house: String(value.house_result), ledger: event.ledger });
        continue;
      }
      const account = scValToNative(event.topic[1]!) as string;
      const demo = this.demo.get(account)!;
      if (name === "placed") {
        const value = scValToNative(event.value) as { market: number; side: number; amount: bigint };
        add(this.all, time, value.market, value.side, value.amount);
        if (demo) add(this.demoSums, time, value.market, value.side, value.amount);
        found.push({ kind: "placed", account, demo, time, ...value, amount: String(value.amount), ledger: event.ledger });
        continue;
      }
      const value = scValToNative(event.value) as { higher: bigint[]; lower: bigint[] };
      const outcomes = this.outcomes.get(time)!;
      value.higher.forEach((higher, market) => {
        const lower = value.lower[market]!;
        if (higher + lower === 0n) return;
        const outcome = outcomes[market];
        const back =
          outcome === Outcome.Higher
            ? payoutOf(higher, this.config)
            : outcome === Outcome.Lower
              ? payoutOf(lower, this.config)
              : higher + lower;
        const refunded = outcome !== Outcome.Higher && outcome !== Outcome.Lower;
        found.push({
          kind: "paid",
          account,
          demo,
          time,
          market,
          net: String(back - higher - lower),
          returned: String(back),
          back: refunded,
          ledger: event.ledger,
        });
      });
    }
    this.latest = [...found.reverse(), ...this.latest].slice(0, KEPT);
    // Rounds long closed are no longer asked about.
    const oldest = Math.floor(Date.now() / 1000 / this.step) * this.step - 2 * this.step;
    for (const sums of [this.all, this.demoSums]) for (const time of sums.keys()) if (time < oldest) sums.delete(time);
    for (const time of this.outcomes.keys()) if (time < oldest - 12 * this.step) this.outcomes.delete(time);
  }
}

/**
 * The latest ledger of the node that refused a start, from the refusal's own words ("startLedger must be within the
 * ledger range: 6335308 - 6456267", testnet RPC, 26 Dec 2026), or null for any other failure. The SDK throws the RPC's
 * error object as it came, not an Error.
 */
function latestOfRefusal(error: unknown): number | null {
  const message = (error as { message?: unknown } | null)?.message;
  const range = typeof message === "string" ? /ledger range: \d+ - (\d+)/.exec(message) : null;
  return range ? Number(range[1]) : null;
}

const symbol = (name: string) => xdr.ScVal.scvSymbol(name).toXdr("base64");
const nameOf = (event: rpc.Api.EventResponse) => scValToNative(event.topic[0]!) as string;
const timeOf = (event: rpc.Api.EventResponse) => Number(scValToNative(event.topic.at(-1)!) as bigint);

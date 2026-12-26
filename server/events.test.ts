/**
 * What our server tells pages about the latest events: each stake counted once, whatever the network answers.
 * Display only, but a wrong sum hides the demo part or shows a wrong one. Read against a stand-in network.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Address, nativeToScVal, type rpc, StrKey, xdr } from "@stellar/stellar-sdk";
import { type HouseConfig, Outcome } from "../lib/house.js";
import { EventFeed } from "./events.js";

const STEP = 300;
const HOUSE = StrKey.encodeContract(Buffer.alloc(32, 1));
const PLAYER = StrKey.encodeContract(Buffer.alloc(32, 2));
const DEMO = StrKey.encodeContract(Buffer.alloc(32, 3));
/** A win pays 1.7 times the stake. Five markets, in the order of a new contract. */
const config = {
  terms: { step: BigInt(STEP), payout_bps: 17_000n },
  markets: ["XLM", "BTC", "ETH", "XRP", "SOL"],
} as unknown as HouseConfig;
/** The round open now. */
const OPEN = Math.floor(Date.now() / 1000 / STEP) * STEP + STEP;

const placed = (account: string, ledger: number, dollars: number, market = 0, side = 0) =>
  ({
    ledger,
    topic: [xdr.ScVal.scvSymbol("placed"), Address.fromString(account).toScVal(), nativeToScVal(BigInt(OPEN), { type: "u64" })],
    value: nativeToScVal(
      { amount: BigInt(dollars) * 10_000_000n, market, side },
      { type: { amount: ["symbol", "i128"], market: ["symbol", "u32"], side: ["symbol", "u32"] } },
    ),
  }) as unknown as rpc.Api.EventResponse;

const units = (dollars: number) => BigInt(Math.round(dollars * 100)) * 100_000n;
const amounts = (dollars: number[]) => xdr.ScVal.scvVec(dollars.map((one) => nativeToScVal(units(one), { type: "i128" })));

const settled = (ledger: number, outcomes: number[]) =>
  ({
    ledger,
    topic: [xdr.ScVal.scvSymbol("settled"), nativeToScVal(BigInt(OPEN), { type: "u64" })],
    value: nativeToScVal({
      house_result: nativeToScVal(0n, { type: "i128" }),
      outcomes: xdr.ScVal.scvVec(outcomes.map((outcome) => xdr.ScVal.scvU32(outcome))),
    }),
  }) as unknown as rpc.Api.EventResponse;

const paid = (account: string, ledger: number, higher: number[], lower: number[]) =>
  ({
    ledger,
    topic: [xdr.ScVal.scvSymbol("paid"), Address.fromString(account).toScVal(), nativeToScVal(BigInt(OPEN), { type: "u64" })],
    value: nativeToScVal({ amount: nativeToScVal(0n, { type: "i128" }), higher: amounts(higher), lower: amounts(lower) }),
  }) as unknown as rpc.Api.EventResponse;

/** A network that keeps ledgers `oldest` to `latest`, and refuses to read outside them as testnet does. */
class StandIn {
  oldest = 500;
  latest = 1_000;
  events: rpc.Api.EventResponse[] = [];
  readonly demo = new Map([
    [PLAYER, false],
    [DEMO, true],
  ]);

  async getLatestLedger() {
    return { sequence: this.latest };
  }
  async getHealth() {
    return { status: "healthy", latestLedger: this.latest, oldestLedger: this.oldest, ledgerRetentionWindow: 17_280 };
  }
  async getLedgers({ startLedger }: { startLedger: number }) {
    // Ledger 960 closes as the open round opens, one ledger every 5 s.
    const sequence = Math.max(startLedger, this.oldest);
    return { ledgers: [{ sequence, ledgerCloseTime: String(OPEN - STEP + (sequence - 960) * 5) }] };
  }
  async getEvents({ startLedger }: { startLedger: number }) {
    if (startLedger < this.oldest || startLedger > this.latest) {
      throw new Error(`startLedger must be within the ledger range: ${this.oldest} - ${this.latest}`);
    }
    const events = this.events.filter((event) => event.ledger >= startLedger && event.ledger <= this.latest);
    return { events, latestLedger: this.latest, cursor: "end" };
  }
  async getLedgerEntries() {
    return {
      entries: [...this.demo].map(([account, demo]) => ({
        val: {
          type: "contractData",
          contractData: {
            key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Account"), Address.fromString(account).toScVal()]),
            val: nativeToScVal({ demo }),
          },
        },
      })),
    };
  }
}

const feedOn = (network: StandIn) =>
  new EventFeed(network as unknown as rpc.Server, { passphrase: "Test", house: HOUSE } as never, config);
const roundOf = (feed: EventFeed) => feed.view().rounds.find((round) => round.time === OPEN)!;

test("a read with no new ledger is an empty read: each stake is counted once", async () => {
  const network = new StandIn();
  network.events = [placed(PLAYER, 990, 10), placed(DEMO, 995, 5, 1, 1)];
  const feed = feedOn(network);
  await feed.read();
  // No ledger closed since: the network refuses a start past its latest. Twice, then one empty ledger.
  await feed.read();
  await feed.read();
  network.latest += 1;
  await feed.read();
  const round = roundOf(feed);
  assert.deepEqual(round.all[0], [String(10 * 10_000_000), "0"]);
  assert.deepEqual(round.all[1], ["0", String(5 * 10_000_000)]);
  assert.deepEqual(round.demo[0], ["0", "0"]);
  assert.deepEqual(round.demo[1], ["0", String(5 * 10_000_000)]);
  assert.equal(round.complete, true);
  assert.deepEqual(
    feed.view().latest.map((event) => event.ledger),
    [995, 990],
  );
});

test("a real gap starts over: nothing read twice, and nothing said complete until caught up", async () => {
  const network = new StandIn();
  network.events = [placed(PLAYER, 990, 10)];
  const feed = feedOn(network);
  await feed.read();
  // The network moved on past what it keeps since the last read.
  network.oldest = 1_100;
  network.latest = 1_200;
  network.events.push(placed(DEMO, 1_150, 5));
  await assert.rejects(feed.read());
  assert.equal(roundOf(feed).complete, false);
  await feed.read();
  const round = roundOf(feed);
  // Read again from after the round opened: its sums hold only what was read since, and say so.
  assert.equal(round.complete, false);
  assert.deepEqual(round.all[0], [String(5 * 10_000_000), "0"]);
  assert.deepEqual(round.demo[0], [String(5 * 10_000_000), "0"]);
  assert.deepEqual(
    feed.view().latest.map((event) => event.ledger),
    [1_150, 990],
  );
  // A read that fails for any other reason keeps what was read, and counts nothing twice when it works again.
  network.latest += 1;
  const getEvents = network.getEvents.bind(network);
  network.getEvents = async () => {
    throw new Error("socket hang up");
  };
  await assert.rejects(feed.read());
  network.getEvents = getEvents;
  await feed.read();
  assert.deepEqual(roundOf(feed).all[0], [String(5 * 10_000_000), "0"]);
});

/**
 * The next ledger has closed, but the node that answers the read is one ledger behind the one that answers its health:
 * it refuses as testnet does, with the error object the SDK throws as it came.
 */
const behindOnce = (network: StandIn) => {
  const getEvents = network.getEvents.bind(network);
  network.getEvents = async () => {
    network.getEvents = getEvents;
    throw { code: -32600, message: `startLedger must be within the ledger range: ${network.oldest} - ${network.latest - 1}` };
  };
};

test("a node one ledger behind is an empty read, and the next read takes the new ledger once", async () => {
  const network = new StandIn();
  network.events = [placed(PLAYER, 990, 10)];
  const feed = feedOn(network);
  await feed.read();
  network.latest += 1;
  network.events.push(placed(DEMO, 1_001, 5, 1, 1));
  behindOnce(network);
  // Quiet: no error for the log, and nothing read yet.
  await feed.read();
  assert.equal(feed.view().through, 1_000);
  assert.deepEqual(roundOf(feed).all[1], ["0", "0"]);
  await feed.read();
  const round = roundOf(feed);
  assert.equal(feed.view().through, 1_001);
  assert.deepEqual(round.all[0], [String(10 * 10_000_000), "0"]);
  assert.deepEqual(round.all[1], ["0", String(5 * 10_000_000)]);
  assert.deepEqual(round.demo[1], ["0", String(5 * 10_000_000)]);
  assert.equal(round.complete, true);
  assert.deepEqual(
    feed.view().latest.map((event) => event.ledger),
    [1_001, 990],
  );
});

test("a node still behind once the last good read is stale shows in the log, and nothing is said complete", async () => {
  const network = new StandIn();
  network.events = [placed(PLAYER, 990, 10)];
  const feed = feedOn(network);
  await feed.read();
  network.latest += 1;
  behindOnce(network);
  const realNow = Date.now;
  const later = realNow() + 21_000;
  Date.now = () => later;
  try {
    await assert.rejects(feed.read(), { message: /ledger range/ });
    assert.equal(feed.view(later).rounds.find((round) => round.time === OPEN)!.complete, false);
  } finally {
    Date.now = realNow;
  }
});

test("a refund in the latest line gives the stake that came back, a win its net, a loss its stake", async () => {
  const network = new StandIn();
  network.events = [
    placed(PLAYER, 990, 10, 0, 0),
    placed(PLAYER, 991, 4, 1, 1),
    placed(PLAYER, 992, 2, 3, 0),
    placed(PLAYER, 993, 5, 4, 1),
    // XLM refunded, bitcoin and XRP and Solana down, ether up with no stake on it.
    settled(996, [Outcome.Refunded, Outcome.Lower, Outcome.Higher, Outcome.Lower, Outcome.Lower]),
    paid(PLAYER, 997, [10, 0, 0, 2, 0], [0, 4, 0, 0, 5]),
  ];
  const feed = feedOn(network);
  await feed.read();
  const lines = feed.view().latest.flatMap((event) => (event.kind === "paid" ? [[event.market, event.back, event.returned, event.net]] : []));
  assert.deepEqual(lines, [
    [4, false, String(units(8.5)), String(units(3.5))],
    [3, false, "0", String(units(-2))],
    [1, false, String(units(6.8)), String(units(2.8))],
    [0, true, String(units(10)), "0"],
  ]);
});

test("each stake is summed on its own market, the fifth included", async () => {
  const network = new StandIn();
  network.events = [placed(PLAYER, 990, 10, 4, 0), placed(DEMO, 991, 5, 3, 1), placed(PLAYER, 992, 2, 2, 0)];
  const feed = feedOn(network);
  await feed.read();
  const round = roundOf(feed);
  assert.deepEqual(round.all, [
    ["0", "0"],
    ["0", "0"],
    [String(2 * 10_000_000), "0"],
    ["0", String(5 * 10_000_000)],
    [String(10 * 10_000_000), "0"],
  ]);
  assert.deepEqual(round.demo, [["0", "0"], ["0", "0"], ["0", "0"], ["0", String(5 * 10_000_000)], ["0", "0"]]);
});

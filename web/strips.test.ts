/** Which of the player's results a card shows, and which the latest events must tell (web/strips.ts). */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Reading } from "../lib/bets.js";
import { DOLLAR, type HouseConfig, Outcome, type PaidEvent, type Time } from "../lib/house.js";
import { latestOf, stripsOf } from "./strips.js";
import type { FeedEvent } from "./use-feed.js";

const STEP = 300;
const ME = "CPLAYER";
/** 23 Dec 2026, 05:40 UTC: Bitcoin's 04:55 and 05:00 are older than the first strip and still unpaid. */
const NOW = 1_798_004_400 + 20;
const T0455 = 1_798_001_700;
const T0500 = T0455 + STEP;
const BTC = 1;
const CONFIG = { markets: ["XLM", "BTC", "ETH", "XRP", "SOL"], terms: { payout_bps: 17_000n } } as unknown as HouseConfig;

const five = (market: number, amount: bigint) => Array.from({ length: 5 }, (_, index) => (index === market ? amount : 0n));
const seat = (time: number) => ({ time, higher: five(BTC, 5n * DOLLAR), lower: five(BTC, 0n) });
const settledAt = (at: number, outcome: Outcome): Time =>
  ({
    rounds: Array.from({ length: 5 }, () => ({ higher: 0n, lower: 0n, outcome, start_price: 0n, final_price: 0n })),
    settled_at: BigInt(at),
  }) as unknown as Time;
const open = { settled_at: 0n, rounds: [] } as unknown as Time;

function world(seats: number[], times: [number, Time][], paid: PaidEvent[]) {
  const reading: Reading = { ledger: 1, balance: 0n, shares: 0n, seats: seats.map(seat) } as Reading;
  return {
    house: { step: STEP, paid, times: new Map(times), config: CONFIG, landing: [], address: ME },
    bets: { bets: [], reading },
  };
}

const refund: FeedEvent = { kind: "paid", account: ME, demo: false, time: T0455, market: BTC, net: 0n, returned: 5n * DOLLAR, back: true, ledger: 9 };
const paidRefund: PaidEvent = { account: ME, time: T0455, higher: five(BTC, 5n * DOLLAR), lower: five(BTC, 0n), amount: 5n * DOLLAR, hash: "h", ledger: 9, ledgerClosedAt: "" };
const demo = (ledger: number): FeedEvent => ({ kind: "placed", account: "CDEMO", demo: true, time: NOW, market: 0, side: 0, amount: DOLLAR, ledger });

test("a round refunded while a later one of its market still waits is told in the latest events, and stays first", () => {
  const onCard = new Set<string>();
  // The refund's event arrives while the page still reads its seat: the card may yet take it, so the line waits.
  const before = world([T0455, T0500], [[T0455, settledAt(NOW - 5, Outcome.Refunded)], [T0500, open]], []);
  assert.deepEqual(latestOf([refund], before.house, before.bets, NOW, onCard, 2), []);
  // The seat is gone: the shared first strip now stands for 05:00 alone and cannot show it.
  const after = world([T0500], [[T0455, settledAt(NOW - 5, Outcome.Refunded)], [T0500, open]], [paidRefund]);
  assert.equal(stripsOf(after.house, after.bets, BTC, NOW + 5)[0]!.time, T0500);
  assert.deepEqual(latestOf([refund], after.house, after.bets, NOW + 5, onCard, 2), [refund]);
  // Newer lines of demo accounts do not push it out while the round open at its refund lasts.
  assert.deepEqual(latestOf([demo(12), demo(11), refund], after.house, after.bets, NOW + 10, onCard, 2), [refund, demo(12)]);
  // Once that round has closed it is one line among the others.
  assert.deepEqual(latestOf([demo(12), demo(11), refund], after.house, after.bets, NOW + STEP, onCard, 2), [demo(12), demo(11)]);
});

test("a result its card shows never comes into the latest events, even after its strip moved on", () => {
  const onCard = new Set<string>();
  // 05:30 is the first strip's own round: settled, its seat gone, its strip shows the result.
  const t = 1_798_003_800;
  const result: FeedEvent = { kind: "paid", account: ME, demo: false, time: t, market: BTC, net: 0n, returned: 5n * DOLLAR, back: true, ledger: 9 };
  const paid: PaidEvent = { ...paidRefund, time: t };
  const shown = world([], [[t, settledAt(NOW - 5, Outcome.Refunded)]], [paid]);
  assert.equal(stripsOf(shown.house, shown.bets, BTC, NOW).find((strip) => strip.time === t)?.paid?.back, 5n * DOLLAR);
  assert.deepEqual(latestOf([result], shown.house, shown.bets, NOW, onCard, 2), []);
  assert.deepEqual(latestOf([result], shown.house, shown.bets, NOW + 4 * STEP, onCard, 2), []);
});

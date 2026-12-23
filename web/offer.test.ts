/** When a trial account is offered an account that lasts (web/offer.ts), as the page reads its result in turn. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Bet, Reading } from "../lib/bets.js";
import { DOLLAR } from "../lib/house.js";
import { offerDue, offerWaiting, resultsShown, stakedInPlay } from "./offer.js";

const ME = "CTRIAL";
const MARKETS = 5;
const T2220 = 1_798_064_400;
const T2225 = T2220 + 300;
const BTC = 1;
const ETH = 2;

const five = (stakes: [number, bigint][]) => Array.from({ length: MARKETS }, (_, market) => stakes.find(([one]) => one === market)?.[1] ?? 0n);
/** Its two bets of 22:20 in one seat, $10 on BTC Higher and $10 on ETH Lower, as the chain keeps them. */
const both = { time: T2220, higher: five([[BTC, 10n * DOLLAR]]), lower: five([[ETH, 10n * DOLLAR]]) };
const later = { time: T2225, higher: five([[BTC, 10n * DOLLAR]]), lower: five([]) };

/** What the page holds at one moment: the account's reading, its payments read, its seats seen paid and not read yet. */
interface Moment {
  seats: (typeof both)[];
  paid: number[] | null;
  landing: number[];
  bets?: Bet[];
  step?: string | null;
}

/** The page's two effects over the moments, in order: every offer made, at the moment it was made. */
function play(moments: Moment[], trial = true): number[] {
  let before: number | null = null;
  let waiting: string | null = null;
  const offered: string[] = [];
  const offers: number[] = [];
  moments.forEach((moment, at) => {
    const shown = resultsShown(moment.paid?.map((time) => ({ time })) ?? null, moment.landing.map((time) => ({ time })));
    waiting = offerWaiting(waiting, trial, ME, before, shown);
    before = shown;
    const reading: Reading = { ledger: 100 + at, balance: 80n * DOLLAR, shares: 0n, seats: moment.seats };
    const staked = stakedInPlay({ reading, bets: moment.bets ?? [] }, MARKETS);
    if (offerDue({ trial, address: ME, waiting, offered, step: moment.step ?? null, staked })) {
      offers.push(at);
      offered.push(ME);
      waiting = null;
    }
  });
  return offers;
}

test("two bets settled together are one result, and lead to one offer when the seat leaves before its payment is read", () => {
  const offers = play([
    { seats: [both], paid: [], landing: [] },
    // The seat leaves the contract's entries: both results show at once.
    { seats: [], paid: [], landing: [T2220] },
    // Their one payment is read: still one result, offered once.
    { seats: [], paid: [T2220], landing: [] },
    { seats: [], paid: [T2220], landing: [] },
  ]);
  assert.deepEqual(offers, [1]);
});

test("two bets settled together lead to one offer when their payment is read before the seat leaves the reading", () => {
  const offers = play([
    { seats: [both], paid: [], landing: [] },
    // The payment is read while the reading still shows the seat: its $20 counts as in play, nothing is offered yet.
    { seats: [both], paid: [T2220], landing: [] },
    // The next reading has no seat: the offer that waited is due.
    { seats: [], paid: [T2220], landing: [] },
    { seats: [], paid: [T2220], landing: [] },
  ]);
  assert.deepEqual(offers, [2]);
});

test("a result with a bet of a later time still in play waits for that one to be paid", () => {
  const offers = play([
    { seats: [both, later], paid: [], landing: [] },
    { seats: [later], paid: [T2220], landing: [] },
    { seats: [later], paid: [T2220], landing: [] },
    { seats: [], paid: [T2220], landing: [T2225] },
  ]);
  assert.deepEqual(offers, [3]);
});

test("a step open in the tray holds the offer until it is closed, and a tap held in its Undo time does too", () => {
  const held: Bet = { id: "tap", time: T2225, market: BTC, side: 0, amount: 10n * DOLLAR, phase: "held", mine: true } as Bet;
  assert.deepEqual(
    play([
      { seats: [both], paid: [], landing: [] },
      { seats: [], paid: [], landing: [T2220], step: "explain" },
      { seats: [], paid: [], landing: [T2220], bets: [held] },
      { seats: [], paid: [T2220], landing: [] },
    ]),
    [3],
  );
});

test("results already there when the page opens, and an account that lasts, are never offered one", () => {
  assert.deepEqual(
    play([
      { seats: [], paid: null, landing: [] },
      { seats: [], paid: [T2220], landing: [] },
      { seats: [], paid: [T2220], landing: [] },
    ]),
    [],
  );
  assert.deepEqual(
    play(
      [
        { seats: [both], paid: [], landing: [] },
        { seats: [], paid: [T2220], landing: [] },
      ],
      false,
    ),
    [],
  );
});

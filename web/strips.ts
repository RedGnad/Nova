/**
 * What a card's strips stand for, and which of the player's results the latest events must tell instead: without
 * screen, tested in strips.test.ts.
 */
import { stakeOn } from "../lib/bets.js";
import type { Side } from "../lib/house.js";
import { openTime, type RideBet } from "./blocks.js";
import { paidBets } from "./derive.js";
import type { Bets } from "./use-bets.js";
import type { FeedEvent } from "./use-feed.js";
import type { House } from "./use-house.js";

/**
 * Seconds past its time before a record still unread is said late: on a bet's strip, a request's strip, a card and a
 * market's band. On testnet the oracle's records were readable 29.8 and 30.9 s after their time (measured on 18 Dec
 * 2026) and the page reads every 5 s, so it sees them 31 to 37 s after: at 40 s, a record or a read a few seconds slow
 * would show "late" for nothing. A wrong "late" is worse than none. Wording only: no amount and no call depend on it.
 */
export const PRICE_LATE = 60;

/**
 * Whether a market's next record is late: PRICE_LATE past its time and not read. Not said in a tab just shown again
 * until the oracle is read again, its last record may be old news; nor before any record of it is read.
 */
export function priceLate(house: Pick<House, "caughtUp" | "records" | "step">, name: string, now: number): boolean {
  const last = house.records.get(name)?.at(-1);
  return house.caughtUp && last !== undefined && now - (last.timestamp + house.step) >= PRICE_LATE;
}

// ---- Bets on their way: one strip per round still to be paid, oldest first ----

export interface Strip {
  time: number;
  stakes: [bigint, bigint];
  unsure: "Sending" | "Checking" | null;
  paid: { back: bigint } | null;
}

/** What a strip says while one of its bets is signed and sent, or its fate is unknown. */
export function unsureOn(bets: Pick<Bets, "bets" | "reading">, times: number[], market: number): Strip["unsure"] {
  const onWay = bets.bets.filter(
    (bet) =>
      times.includes(bet.time) &&
      bet.market === market &&
      bets.reading !== null &&
      (bet.phase === "sending" || bet.phase === "again" || bet.phase === "opening" || bet.phase === "checking"),
  );
  return onWay.some((bet) => bet.phase === "checking") ? "Checking" : onWay.length ? "Sending" : null;
}

type StripHouse = Pick<House, "step" | "paid" | "times" | "config" | "landing">;

export function stripsOf(house: StripHouse, bets: Pick<Bets, "bets" | "reading">, market: number, now: number): Strip[] {
  const { step } = house;
  const open = openTime(now, step);
  const reading = bets.reading;
  // A result whose time is not read since its settlement is not shown until it is: never as a refund.
  const results = paidBets(house.paid, house.times, house.config, house.landing).filter(
    (bet): bet is RideBet & { paid: { back: bigint } } => bet.market === market && bet.paid?.back != null,
  );
  const first = open - 3 * step;
  // Rounds older than the first strip still unpaid on this market: their price is late, and the contract can wait 30
  // minutes. They share the first strip, oldest first, until each is paid or refunded; the contract settles in order,
  // so a newer round is never paid before them.
  const late = (reading?.seats ?? [])
    .filter((seat) => seat.time < first && (seat.higher[market] ?? 0n) + (seat.lower[market] ?? 0n) > 0n)
    .map((seat) => seat.time)
    .sort((left, right) => left - right);
  const seen = (time: number, side: Side) => {
    const seat = reading?.seats.find((one) => one.time === time);
    return reading ? stakeOn(reading, bets.bets, time, market, side) : ((side === 0 ? seat?.higher : seat?.lower)?.[market] ?? 0n);
  };
  const unsureOf = (times: number[]) => unsureOn(bets, times, market);
  return [3, 2, 1].map((back): Strip => {
    const time = open - back * step;
    if (back === 3 && late.length > 0) {
      const times = [...late, time];
      const sum = (side: Side) => times.reduce((total, one) => total + seen(one, side), 0n);
      return { time: late[0]!, stakes: [sum(0), sum(1)], unsure: unsureOf(times), paid: null };
    }
    // A late round paid since: its result stays in the first strip until the round open at its settlement closes,
    // unless the first strip's own round has a stake to show.
    if (back === 3 && seen(time, 0) + seen(time, 1) === 0n) {
      const shown = results.find((bet) => {
        const settled = Number(house.times.get(bet.time)?.settled_at ?? 0n);
        return bet.time < first && settled > 0 && openTime(settled, step) === open && !reading?.seats.some((seat) => seat.time === bet.time);
      });
      if (shown?.paid) return { time: shown.time, stakes: [shown.higher, shown.lower], unsure: null, paid: { back: shown.paid.back } };
    }
    // A result counts once the reading shows its payment (its seat gone): the balance and the strip then agree.
    const result = reading?.seats.some((seat) => seat.time === time) ? undefined : results.find((bet) => bet.time === time);
    const stakes: [bigint, bigint] = result ? [result.higher, result.lower] : [seen(time, 0), seen(time, 1)];
    return { time, stakes, unsure: unsureOf([time]), paid: result?.paid ? { back: result.paid.back } : null };
  });
}

// ---- The latest events ----

/** An event the line shows: a bet placed or a payment. */
export type Shown = Exclude<FeedEvent, { kind: "settled" }>;

type LatestHouse = StripHouse & Pick<House, "address">;

/**
 * Where a result of this account is told. `card`: a strip of its market stands at its time, its seat gone, so the card
 * shows it or is about to. `soon`: its seat is still read, so the reading has not caught up with its payment and its
 * card may still take it. `line`: no strip can show it, as a round paid while a later one of the same market still
 * waits on the shared first strip: the latest events tell it.
 */
export function toldOn(house: LatestHouse, bets: Pick<Bets, "bets" | "reading">, now: number, time: number, market: number): "card" | "soon" | "line" {
  const held = bets.reading?.seats.some((seat) => seat.time === time && (seat.higher[market] ?? 0n) + (seat.lower[market] ?? 0n) > 0n);
  if (held) return "soon";
  return stripsOf(house, bets, market, now).some((strip) => strip.time === time) ? "card" : "line";
}

/**
 * The latest events, `count` at most: what the others do, and those of this account's results that no card shows.
 * Its placed bets never come in. `onCard` keeps, for the visit, the results a card showed: they never come in, even
 * once their strip has moved on. A result told here stays first until the round open at its settlement closes, so
 * that newer lines of others never push it out before it can be read.
 */
export function latestOf(
  events: FeedEvent[],
  house: LatestHouse,
  bets: Pick<Bets, "bets" | "reading">,
  now: number,
  onCard: Set<string>,
  count: number,
): Shown[] {
  const open = openTime(now, house.step);
  const pinned: Shown[] = [];
  const rest: Shown[] = [];
  for (const event of events) {
    if (event.kind === "settled") continue;
    if (event.account !== house.address) {
      rest.push(event);
      continue;
    }
    if (event.kind === "placed") continue;
    const key = `${event.account}-${event.time}-${event.market}`;
    const told = toldOn(house, bets, now, event.time, event.market);
    if (told === "card") onCard.add(key);
    if (onCard.has(key) || told === "soon") continue;
    const settled = Number(house.times.get(event.time)?.settled_at ?? 0n);
    (settled > 0 && openTime(settled, house.step) === open ? pinned : rest).push(event);
  }
  return [...pinned, ...rest].slice(0, count);
}

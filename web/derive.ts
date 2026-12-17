/** Figures the screens show, worked out from what the chain gave: nothing here is invented or estimated. */
import {
  type AccountView,
  capFor,
  type HouseConfig,
  type HouseState,
  type OracleRecord,
  Outcome,
  type PaidEvent,
  type Round,
  Side,
  type Time,
  type Totals,
} from "../lib/house.js";
import { backOf, type RideBet } from "./blocks.js";

const BPS = 10_000n;

/** What a side can still take in a round before it closes: the contract's rule on the loss of a round. */
export function roomFor(side: Side, round: Round | undefined, cap: bigint, config: HouseConfig): bigint {
  const higher = round?.higher ?? 0n;
  const lower = round?.lower ?? 0n;
  const [own, other] = side === Side.Higher ? [higher, lower] : [lower, higher];
  const edge = config.terms.payout_bps - BPS;
  const room = ((cap + other) * BPS) / edge - own;
  return room > 0n ? room : 0n;
}

/** The cap of a time: set at its first bet, or what it would be if a bet came now. */
export const capOf = (entry: Time | undefined, state: HouseState) => entry?.cap ?? capFor(state);

/** The bets of a player still waiting for their result, one per market of each time. */
export function openBets(me: AccountView | null): RideBet[] {
  const bets: RideBet[] = [];
  for (const seat of me?.bets_open ?? []) {
    seat.higher.forEach((higher, market) => {
      const lower = seat.lower[market]!;
      if (higher + lower > 0n) bets.push({ time: Number(seat.time), market, higher, lower });
    });
  }
  return bets.sort((left, right) => left.time - right.time || left.market - right.market);
}

/**
 * The bets of a player paid lately, one per market of each payment, newest first. `landing` are seats paid whose
 * event is not read yet: what came back is worked out from the outcome, and the transaction comes with the event.
 * While a bet's time is not read since its settlement, what came back is `null`: unknown, never taken for a refund.
 */
export function paidBets(
  paid: PaidEvent[] | null,
  times: Map<number, Time>,
  config: HouseConfig,
  landing: Pick<PaidEvent, "time" | "higher" | "lower">[] = [],
): RideBet[] {
  const bets: RideBet[] = [];
  const seats: (Pick<PaidEvent, "time" | "higher" | "lower"> & { hash: string | null })[] = [
    ...(paid ?? []),
    ...landing.map((seat) => ({ ...seat, hash: null })),
  ];
  for (const seat of seats) {
    const entry = times.get(seat.time);
    const known = entry !== undefined && entry.settled_at !== 0n;
    seat.higher.forEach((higher, market) => {
      const lower = seat.lower[market]!;
      if (higher + lower === 0n) return;
      const back = known ? backOf({ higher, lower }, entry.rounds[market]!.outcome, config) : null;
      bets.push({ time: seat.time, market, higher, lower, paid: { back, hash: seat.hash } });
    });
  }
  return bets.sort((left, right) => right.time - left.time || left.market - right.market);
}

/** The result per round of the last `count` times settled, oldest first; a time nobody bet on gives nothing. */
export function resultsPerRound(times: Map<number, Time>, lastSettled: number, step: number, count: number): bigint[] {
  return Array.from({ length: count }, (_, index) => {
    const time = lastSettled - (count - 1 - index) * step;
    const entry = times.get(time);
    return entry && entry.settled_at !== 0n ? entry.house_result : 0n;
  });
}

/**
 * A round's outcome on one market, from the contract when it settled it, or else from the oracle's records by the
 * contract's own rule, the move limit included.
 */
export function outcomeOf(
  time: number,
  market: number,
  name: string,
  step: number,
  times: Map<number, Time>,
  records: Map<string, OracleRecord[]>,
  config: HouseConfig,
): { outcome: Outcome; start?: bigint; final?: bigint; settled: boolean } | null {
  const entry = times.get(time);
  if (entry && entry.settled_at !== 0n) {
    const round = entry.rounds[market]!;
    return { outcome: round.outcome, start: round.start_price || undefined, final: round.final_price || undefined, settled: true };
  }
  const own = records.get(name) ?? [];
  const start = own.find((record) => record.timestamp === time + step)?.price;
  const final = own.find((record) => record.timestamp === time + 2 * step)?.price;
  if (start === undefined || final === undefined) return null;
  const limit = config.terms.max_move_bps;
  const moved = final > start ? final - start : start - final;
  const tooFar = limit !== undefined && moved * 10_000n > start * limit;
  const outcome = tooFar ? Outcome.Refunded : final > start ? Outcome.Higher : final < start ? Outcome.Lower : Outcome.Refunded;
  return { outcome, start, final, settled: false };
}

/**
 * When a request asked now would get its price: at once when no time closed before now still has bets, otherwise
 * when the last of them is settled, ten minutes after its bets closed.
 */
export function pricedAt(state: HouseState, now: number, step: number): number | null {
  const closed = now - (now % step);
  const blocking = state.openTimes.filter((time) => time <= closed);
  return blocking.length === 0 ? null : Math.max(...blocking) + 2 * step;
}

/**
 * The house's result since the start and its two parts. What demo accounts lost is money Nova made, so it is shown
 * apart (docs/design.md, page 4). The parts are read from the contract's totals and always add up to the total.
 */
export function resultParts(totals: Totals): { total: bigint; demo: bigint; others: bigint } {
  return { total: totals.house_result, demo: -totals.demo_net, others: totals.house_result + totals.demo_net };
}

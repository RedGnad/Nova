/** What several screens share: the page's clock, the open time, a bet's seat and what it paid back. */
import { useEffect, useState } from "react";
import { type HouseConfig, Outcome, payoutOf } from "../lib/house.js";

/** Re-renders every `ms` and returns the server's time in seconds. */
export function useNow(now: () => number, ms = 250): number {
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((tick) => tick + 1), ms);
    return () => clearInterval(timer);
  }, [ms]);
  return now();
}

/** The time taking bets at `now`: it is named by the moment its bets close. */
export const openTime = (now: number, step: number) => (Math.floor(now / step) + 1) * step;

/** A player's stakes on one market of one time. */
export interface RideBet {
  time: number;
  market: number;
  higher: bigint;
  lower: bigint;
  /**
   * Set once the bet is paid: what came back for this market (`null` while its time is not read since its
   * settlement), and the transaction once its event is read.
   */
  paid?: { back: bigint | null; hash: string | null };
}

/** What a market of a seat paid back, from the time's outcome. */
export function backOf(bet: Pick<RideBet, "higher" | "lower">, outcome: Outcome, config: HouseConfig): bigint {
  if (outcome === Outcome.Higher) return payoutOf(bet.higher, config);
  if (outcome === Outcome.Lower) return payoutOf(bet.lower, config);
  return bet.higher + bet.lower;
}

/**
 * When a trial account is offered an account that lasts (web/play.tsx): once, after a result this page has shown, and
 * only with nothing in play. The offer waits from that result until it is due, so a result shown while a stake is
 * still counted, or before its payment is read, is not lost.
 */
import { stakeOn, unseen } from "../lib/bets.js";
import type { Bets } from "./use-bets.js";

/**
 * What the account has in play: the seats the chain shows open, and this page's bets it does not show yet, as You
 * counts them. Null until the account is read.
 */
export function stakedInPlay(bets: Pick<Bets, "reading" | "bets">, markets: number): bigint | null {
  const reading = bets.reading;
  if (!reading) return null;
  const times = new Set(reading.seats.map((seat) => seat.time));
  for (const bet of bets.bets) if (bet.market >= 0 && unseen(bet, reading)) times.add(bet.time);
  let sum = 0n;
  for (const time of times) {
    for (let market = 0; market < markets; market += 1) sum += stakeOn(reading, bets.bets, time, market, 0) + stakeOn(reading, bets.bets, time, market, 1);
  }
  return sum;
}

/**
 * How many results the page shows the account: its times whose payment is read, and those seen paid in the contract's
 * entries whose payment is not read yet. It grows at the first of the two, since the payment is read apart from the
 * entries and can come up to a minute later. Two bets in one time are one result. Null until the payments are read.
 */
export function resultsShown(paid: readonly { time: number }[] | null, landing: readonly { time: number }[]): number | null {
  if (paid === null) return null;
  return new Set([...paid.map((one) => one.time), ...landing.map((one) => one.time)]).size;
}

/** The trial account the offer waits for once the page shows it a new result; otherwise what waited before. */
export function offerWaiting(waiting: string | null, trial: boolean, address: string | null, before: number | null, shown: number | null): string | null {
  return trial && address !== null && before !== null && shown !== null && shown > before ? address : waiting;
}

export interface OfferAt {
  trial: boolean;
  address: string | null;
  /** The trial account a result was shown for, as `offerWaiting` keeps it. */
  waiting: string | null;
  /** The trial accounts this browser was offered an account that lasts for. */
  offered: readonly string[];
  /** The first bet's step open in the tray, if any. */
  step: string | null;
  staked: bigint | null;
}

/** Whether the offer is due: a result shown for this trial account, never offered for it, no step open, nothing in play. */
export function offerDue(at: OfferAt): boolean {
  return (
    at.trial && at.address !== null && at.waiting === at.address && !at.offered.includes(at.address) && at.step === null && at.staked === 0n
  );
}

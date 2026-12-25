/**
 * What You says after "One-tap bets until" for an account that lasts (web/you.tsx). The day its browser's key stops
 * while that key lasts; once its stored end is past, that it ended and what the next bet asks; "Not allowed yet" when
 * this browser was never given one. Only the stored end decides that it ended: the flag that the next bet asks for a
 * fingerprint is also set when the chain could not be read, and a key that still lasts never reads as ended.
 */
import { day } from "./format.js";

/** `until` is when the stored key stops, in seconds, or null when there is none; `now` is the page's clock. */
export function oneTapLine(until: number | null, now: number): string {
  if (until === null) return "Not allowed yet";
  if (until <= now) return `Ended ${day(until)}. Your next bet asks for one fingerprint.`;
  return day(until);
}

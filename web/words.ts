/**
 * Durations as the network has them: five-minute records on testnet, 30 seconds on a local network. Every sentence
 * that names one is written from these.
 */

const NUMBERS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const count = (n: number) => NUMBERS[n] ?? String(n);

/** `five minutes`, `30 seconds`, `an hour`. */
export function duration(seconds: number): string {
  if (seconds === 3600) return "an hour";
  if (seconds % 60 === 0) {
    const minutes = seconds / 60;
    return `${count(minutes)} minute${minutes === 1 ? "" : "s"}`;
  }
  return `${seconds} seconds`;
}

/** `5 to 10 minutes`, `30 to 60 seconds`. */
export const between = (from: number, to: number) =>
  from % 60 === 0 && to % 60 === 0 ? `${from / 60} to ${to / 60} minutes` : `${from} to ${to} seconds`;

/**
 * Steps after the final price during which the contract still waits for a record before it refunds a market
 * (`PATIENCE_STEPS` in `contracts/house`).
 */
export const PATIENCE_STEPS = 6;

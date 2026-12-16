/**
 * Durations and the oracle's name as the network has them: five-minute records from Reflector on testnet,
 * 30 seconds and made-up prices on a local network. Every sentence that names one is written from these.
 */
import type { HouseConfig } from "../../lib/house.js";
import type { Network } from "../../lib/network.js";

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

/** `five-minute`, `30-second`. */
export const durationAdjective = (seconds: number) => (seconds % 60 === 0 ? `${count(seconds / 60)}-minute` : `${seconds}-second`);

/** `5 to 10 minutes`, `30 to 60 seconds`. */
export const between = (from: number, to: number) =>
  from % 60 === 0 && to % 60 === 0 ? `${from / 60} to ${to / 60} minutes` : `${from} to ${to} seconds`;

/** `10 to 15 min`, `60 to 90 s`. */
export const betweenShort = (from: number, to: number) =>
  from % 60 === 0 && to % 60 === 0 ? `${from / 60} to ${to / 60} min` : `${from} to ${to} s`;

/** `The last hour`, `The last 30 minutes`. */
export const theLast = (seconds: number) => (seconds === 3600 ? "The last hour" : `The last ${duration(seconds)}`);

/**
 * Steps after the final price during which the contract still waits for a record before it refunds a market
 * (`PATIENCE_STEPS` in `contracts/house`).
 */
export const PATIENCE_STEPS = 6;

export function oracleWords(network: Network) {
  return network.madeUpPrices
    ? {
        name: "a stand-in for the oracle, with made-up prices",
        source: "Stand-in oracle · made-up prices",
        across: "made up on this local network",
      }
    : {
        name: "the Reflector oracle",
        source: "Reflector oracle · about ten exchanges",
        across: "across about ten exchanges",
      };
}

/** The move past which the contract refunds a round, as a percent; null on the proof contract, made before it. */
export function moveLimit(config: HouseConfig): string | null {
  const bps = config.terms.max_move_bps;
  return bps === undefined ? null : `${Number(bps) / 100} %`;
}

/** When every stake comes back, as the contract decides it. */
export function refundCases(config: HouseConfig): string {
  const limit = moveLimit(config);
  return limit ? `Equal prices, no price, or a move past ${limit}` : "Equal prices, or no price";
}

/** Why a round gave every stake back, from its two records and the contract's move limit. */
export function refundReason(start: bigint, final: bigint, config: HouseConfig): string {
  if (start === 0n || final === 0n) return "no price";
  if (start === final) return "equal";
  const limit = moveLimit(config);
  return limit ? `moved past ${limit}` : "refunded";
}

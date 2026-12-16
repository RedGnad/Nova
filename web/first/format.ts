import { DOLLAR } from "../../lib/nova.js";

/** The oracle writes its prices with 14 decimals. */
const PRICE_UNIT = 1e14;

export const priceNumber = (units: bigint) => Number(units) / PRICE_UNIT;

export const price = (units: bigint) =>
  `$${priceNumber(units).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const dollars = (units: bigint) => `$${(Number(units) / Number(DOLLAR)).toFixed(2)}`;

/** Drops the cents when there are none. */
export const shortDollars = (units: bigint) => dollars(units).replace(/\.00$/, "");

/** With the seconds when the time does not fall on a minute: rounds are that short on the local network. */
export const clock = (seconds: number) =>
  new Date(seconds * 1000).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    ...(seconds % 60 ? { second: "2-digit" } : {}),
  });

export function countdown(seconds: number): string {
  const left = Math.max(0, Math.floor(seconds));
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
}

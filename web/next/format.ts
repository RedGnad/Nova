/** How figures are written: dollars with two decimals, stellar with five, results net with a true minus sign. */
import { DOLLAR, VALUE_ONE } from "../../lib/house.js";

/** The oracle writes its prices with 14 decimals. */
const PRICE_UNIT = 1e14;
const MINUS = "−";

export const MARKET_NAMES: Record<string, string> = { BTC: "Bitcoin", SOL: "Solana", XLM: "Stellar" };
const PRICE_DECIMALS: Record<string, number> = { XLM: 5 };

export const nameOf = (market: string) => MARKET_NAMES[market] ?? market;

export function price(units: bigint, market: string): string {
  const decimals = PRICE_DECIMALS[market] ?? 2;
  const value = Number(units) / PRICE_UNIT;
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
}

/** A price without the dollar sign and with fewer decimals, for tight table cells. */
export function shortPrice(units: bigint): string {
  const value = Number(units) / PRICE_UNIT;
  const decimals = value >= 1000 ? 0 : value >= 1 ? 2 : 5;
  return value.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

/** Test dollars: `$1,234.50`, or `−$10.00`. */
export function dollars(units: bigint, decimals = 2): string {
  const negative = units < 0n;
  const value = Number(negative ? -units : units) / Number(DOLLAR);
  const text = value.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  return `${negative ? MINUS : ""}$${text}`;
}

/** Drops the cents when there are none: `$10`. */
export const shortDollars = (units: bigint) => dollars(units).replace(/\.00$/, "");

/** A result is always net and signed: `+$7.00`, `−$10.00`, `$0.00`. */
export const net = (units: bigint, decimals = 2) => (units > 0n ? `+${dollars(units, decimals)}` : dollars(units, decimals));

/** A share value: `$1.00413`. */
export const shareValue = (value: bigint) => `$${(Number(value) / Number(VALUE_ONE)).toFixed(5)}`;

/** Shares hold seven decimals like dollars; two are shown. */
export const shares = (units: bigint) =>
  (Number(units) / Number(DOLLAR)).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** A signed percent: `+0.28%`, `−0.62%`. */
export function percent(ratio: number, decimals = 2): string {
  const text = `${Math.abs(ratio * 100).toFixed(decimals)}%`;
  return ratio > 0 ? `+${text}` : ratio < 0 ? `${MINUS}${text}` : text;
}

/** 24 hour clock in the visitor's own time: `14:35`. */
export const clock = (seconds: number) =>
  new Date(seconds * 1000).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    ...(seconds % 60 ? { second: "2-digit" } : {}),
  });

/** The same clock, never with seconds, for spans read at a glance. */
export const minutes = (seconds: number) =>
  new Date(seconds * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

export const clockSeconds = (seconds: number) =>
  new Date(seconds * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

/** `16 Dec`. */
export const day = (seconds: number) => new Date(seconds * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

/** `02:12`, minutes and seconds left. */
export function countdown(seconds: number): string {
  const left = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(left / 60)).padStart(2, "0")}:${String(left % 60).padStart(2, "0")}`;
}

/** `CA3K…7QPL`. */
export const shortAddress = (address: string) => `${address.slice(0, 4)}…${address.slice(-4)}`;

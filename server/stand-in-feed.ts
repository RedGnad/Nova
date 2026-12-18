/** Writes made-up prices in the stand-in oracle of a local network. Never used on testnet. */
import { nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { invocation } from "../lib/chain.js";
import type { Network } from "../lib/network.js";
import type { Payer } from "./payer.js";

/** The Reflector oracle gives fourteen decimals. */
const SCALE = 10n ** 14n;
/** The largest move from one record to the next, as a share of the price. */
const LARGEST_MOVE = 0.0006;
/** Where each market starts: round figures, so that nobody takes them for real prices. */
const FEED_ATTEMPTS = 3;
const STARTS: Record<string, number> = { BTC: 90_000, SOL: 150, XLM: 0.25 };

/** Writes one record per market at each step, the moment it falls due, as Reflector does every five minutes. */
export function startFeed(network: Network, payer: Payer, step: number): void {
  const prices = new Map(Object.entries(STARTS));
  let next = (Math.floor(Date.now() / 1000 / step) + 1) * step;
  const write = async () => {
    const at = next;
    next += step;
    for (const [asset, before] of prices) {
      const price = before * (1 + (Math.random() - 0.5) * 2 * LARGEST_MOVE);
      prices.set(asset, price);
      const value = BigInt(Math.round(price * 1e7)) * (SCALE / 10n ** 7n);
      const func = invocation(network.oracle, "write", [
        xdr.ScVal.scvSymbol(asset),
        nativeToScVal(at, { type: "u64" }),
        nativeToScVal(value, { type: "i128" }),
      ]);
      // A missing record refunds its market's round, so a write the local network turned away is tried again.
      for (let attempt = 1; attempt <= FEED_ATTEMPTS; attempt += 1) {
        const done = await payer.submit({ func, auth: [] }).then(
          () => true,
          (error: Error) => {
            if (attempt === FEED_ATTEMPTS) console.error(`Feed, ${asset}:`, error.message);
            return false;
          },
        );
        if (done) break;
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    }
    setTimeout(() => void write(), Math.max(0, next * 1000 - Date.now()));
  };
  setTimeout(() => void write(), next * 1000 - Date.now());
}

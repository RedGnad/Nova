/** Writes made-up prices in the stand-in oracle of a local network. Never used on testnet. */
import { nativeToScVal } from "@stellar/stellar-sdk";
import { invocation } from "../lib/chain.js";
import type { Network } from "../lib/network.js";
import type { Payer } from "./payer.js";

/** The Reflector oracle gives fourteen decimals. */
const SCALE = 10n ** 14n;
const LARGEST_MOVE = 40;

export function startFeed(network: Network, payer: Payer, step: number): void {
  let price = 90_000;
  let next = (Math.floor(Date.now() / 1000 / step) + 1) * step;
  const write = async () => {
    const at = next;
    next += step;
    price += Math.round((Math.random() - 0.5) * 2 * LARGEST_MOVE * 100) / 100;
    const value = (BigInt(Math.round(price * 100)) * SCALE) / 100n;
    const func = invocation(network.oracle, "write", [
      nativeToScVal(at, { type: "u64" }),
      nativeToScVal(value, { type: "i128" }),
    ]);
    await payer.submit({ func, auth: [] }).catch((error: Error) => console.error("Feed:", error.message));
    setTimeout(write, Math.max(0, next * 1000 - Date.now()));
  };
  setTimeout(write, next * 1000 - Date.now());
}

/** What the present House, You and market pages read about a time, until their new pages are built. */
import type { RideContext } from "./blocks.js";
import type { House } from "./use-house.js";

export function rideContext(house: House, now: number, time: number): RideContext {
  return {
    now,
    step: house.step,
    config: house.config,
    markets: house.config.markets,
    entry: house.times.get(time),
    records: house.records,
    explorer: house.network.explorerUrl,
  };
}

/** The last time settled, as read. */
export function latestSettled(house: House): number | null {
  let latest: number | null = null;
  for (const [time, entry] of house.times) if (entry.settled_at !== 0n && (latest === null || time > latest)) latest = time;
  return latest;
}

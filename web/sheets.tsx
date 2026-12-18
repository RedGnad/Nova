/** The wait while the page talks to Stellar: it says what runs and for how long. */
import { useNow } from "./blocks.js";
import { countdown } from "./format.js";
import type { Running } from "./use-house.js";

/** Every wait says what runs and for how long. */
export function RunningSheet({ running }: { running: Running }) {
  const now = useNow(() => Date.now() / 1000);
  return (
    <>
      <div className="running-scrim" />
      <div className="running" role="status" aria-live="polite">
        <p>On Stellar</p>
        <h2>{running.step}</h2>
        <p className="num">
          <b>{countdown(now - running.since / 1000)}</b> so far.
        </p>
      </div>
    </>
  );
}

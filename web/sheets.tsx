/** The wait while the page talks to Stellar: it says what runs and for how long. */
import { useNow } from "./blocks.js";
import { countdown } from "./format.js";
import type { Running } from "./use-house.js";

/** Every wait says what runs and for how long. */
export function RunningSheet({ running }: { running: Running }) {
  const now = useNow(() => Date.now() / 1000);
  return (
    <>
      <div className="scrim" />
      <div className="sheet" role="status" aria-live="polite">
        <div className="grip" />
        <p className="label">On Stellar</p>
        <h2 className="display sheet-h">{running.step}</h2>
        <p className="wait" style={{ marginTop: 14 }}>
          <span className="mono">{countdown(now - running.since / 1000)}</span> so far.
        </p>
      </div>
    </>
  );
}

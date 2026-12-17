/**
 * A result arriving while the page is watched, as the operator validated it (design/app/app.js, `land`): the prices
 * for 750 ms, then the net; on a win, a coin from the house to the strip, the card's blue outline, then the payment
 * flying to the balance, which lights up. A loss stays still. One market after another.
 *
 * Display only: while a payment travels, the balance shown leaves it out. Taps are checked against the real balance
 * (lib/bets.ts `available`), never against this. The true balance shows at once when the tab is hidden, the screen
 * changes or an animation fails, and every result is shown in its final state at once to whoever asked for less motion.
 * The house's figure is held back the same way on a win: it pays at its settlement, and shows it when its coin lands.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { Reading } from "../lib/bets.js";
import { Outcome } from "../lib/house.js";
import { backOf } from "./blocks.js";
import { paidBets } from "./derive.js";
import { shortDollars } from "./format.js";
import { bump, buzz, calm, fly, wait } from "./motion.js";
import type { House } from "./use-house.js";

/** Where a result is in its landing. A result without a stage is shown in its final state. */
export type Stage =
  /** Arrived, waiting for the markets before it: still shown as being paid. */
  | "queued"
  /** Its prices, before its net. */
  | "prices"
  /** Its net, the coin from the house on a win. */
  | "net"
  /** Its payment on its way to the balance. */
  | "paying";

export interface Landing {
  stage: (key: string) => Stage | undefined;
  /** What the balance shown leaves out: payments still travelling. Display only. */
  held: bigint;
  /** What the house's figure shown adds back: the player's wins it paid whose coin has not reached the strip. */
  houseHeld: bigint;
}

/** A result's key: its time and its market, as the strips carry it in `data-result`. */
export const resultKey = (time: number, market: number) => `${time}-${market}`;

/** Results already there when the page opened are not played: only those that arrive while it is watched. */
const SETTLING_MS = 4_000;

export function useLanding(house: House | null, reading: Reading | null, active: boolean): Landing {
  const [stages, setStages] = useState<Map<string, Stage>>(new Map());
  const stagesRef = useRef(stages);
  const seen = useRef(new Set<string>());
  const opened = useRef(Date.now());
  const run = useRef(0);
  /** The chain's time when the page opened: results due before it were paid before, and are shown as they are. */
  const since = useRef<number | null>(null);
  if (house && since.current === null) since.current = house.now();
  const queue = useRef<Promise<void>>(Promise.resolve());

  const put = useCallback((change: (all: Map<string, Stage>) => void) => {
    const next = new Map(stagesRef.current);
    change(next);
    stagesRef.current = next;
    setStages(next);
  }, []);

  // Every result paid on the chain whose payment the reading already shows: its seat has left `bets_open`.
  // A result whose time is not read since its settlement waits until it is: its amount back is unknown.
  const results = house && reading ? paidBets(house.paid, house.times, house.config, house.landing).filter((one) => one.paid?.back != null) : [];
  const arrived = results.filter((one) => !reading?.seats.some((seat) => seat.time === one.time));
  const watching = active && Boolean(house?.visible);
  // A player's history, read a few seconds after opening, is never played as if it had just arrived.
  const recent = (time: number) => since.current !== null && house !== null && time + 2 * house.step >= since.current - 60;

  // Hidden, another screen, or less motion: every result in its final state, and the true balance, at once.
  useEffect(() => {
    if (watching) return;
    run.current += 1;
    queue.current = Promise.resolve();
    if (stagesRef.current.size > 0) put((all) => all.clear());
  }, [watching, put]);

  const keys = arrived.map((one) => resultKey(one.time, one.market)).join(",");
  useEffect(() => {
    const fresh = arrived
      .filter((one) => !seen.current.has(resultKey(one.time, one.market)))
      .sort((left, right) => left.time - right.time || left.market - right.market);
    for (const one of fresh) seen.current.add(resultKey(one.time, one.market));
    const played = fresh.filter((one) => recent(one.time));
    if (!watching || calm() || Date.now() - opened.current < SETTLING_MS || played.length === 0) return;
    const mine = run.current;
    put((all) => played.forEach((one) => all.set(resultKey(one.time, one.market), "queued")));
    for (const one of played) {
      const key = resultKey(one.time, one.market);
      const stake = one.higher + one.lower;
      const back = one.paid?.back ?? 0n;
      const net = back - stake;
      queue.current = queue.current.then(async () => {
        const still = () => run.current === mine;
        try {
          if (!still()) return;
          put((all) => all.set(key, "prices"));
          await wait(750);
          if (!still()) return;
          put((all) => all.set(key, "net"));
          await wait(0);
          const ride = document.querySelector(`[data-result="${key}"]`);
          const shown = ride instanceof HTMLElement && ride.offsetParent !== null ? ride : null;
          if (net > 0n && shown) {
            const them = document.querySelector(".them");
            bump(them, "pays");
            await fly(`+${shortDollars(net)}`, them?.querySelector("b") ?? null, shown, { ms: 560, lift: 10, win: true });
            if (!still()) return;
            bump(shown);
            bump(shown.closest(".card"), "lit");
          }
          put((all) => all.set(key, "paying"));
          if (back > 0n && shown) await fly(shortDollars(back), shown, document.querySelector(".purse b"), { ms: 600, win: net > 0n });
          else await wait(350);
          if (!still()) return;
          put((all) => all.delete(key));
          if (net > 0n) {
            bump(document.querySelector(".purse"), "paid");
            buzz(20);
          }
        } catch (reason) {
          // An animation that fails gives the true figures at once.
          console.warn("Landing:", (reason as Error).message);
          run.current += 1;
          put((all) => all.clear());
        }
      });
    }
    // `arrived` changes with every render; its keys say when a new result came.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys, watching, put]);

  // A result that just arrived is queued from its first drawing, before the effect above has seen it: never one frame
  // of its final state, nor of the balance with its payment.
  const playing = watching && !calm() && Date.now() - opened.current >= SETTLING_MS;
  const arrivedKeys = new Set(arrived.filter((one) => recent(one.time)).map((one) => resultKey(one.time, one.market)));
  const stage = (key: string): Stage | undefined =>
    stages.get(key) ?? (playing && arrivedKeys.has(key) && !seen.current.has(key) ? "queued" : undefined);
  const held = arrived.reduce((sum, one) => (stage(resultKey(one.time, one.market)) ? sum + (one.paid?.back ?? 0n) : sum), 0n);

  // The house paid a win at its settlement, seconds before the payment reaches the account: until its coin leaves
  // for the strip, the house's figure still counts it. Settled seats not yet paid, then results not yet past "net".
  let houseHeld = 0n;
  if (house && reading && playing) {
    for (const seat of reading.seats) {
      const entry = house.times.get(seat.time);
      if (!entry || entry.settled_at === 0n || !recent(seat.time)) continue;
      seat.higher.forEach((higher, market) => {
        const lower = seat.lower[market] ?? 0n;
        if (higher + lower === 0n) return;
        const won = backOf({ higher, lower }, entry.rounds[market]?.outcome ?? Outcome.Refunded, house.config) - higher - lower;
        if (won > 0n) houseHeld += won;
      });
    }
    for (const one of arrived) {
      const now = stage(resultKey(one.time, one.market));
      const won = (one.paid?.back ?? 0n) - one.higher - one.lower;
      if (won > 0n && (now === "queued" || now === "prices" || now === "net")) houseHeld += won;
    }
  }
  return { stage, held, houseHeld };
}

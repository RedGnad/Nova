/**
 * The drawing around the horizon: time runs to the right, the horizon is the start price of the round shown.
 *
 * An oracle record is the average of the minutes before its timestamp, so each one is drawn as a flat step over those
 * minutes. There is no live price here, because the oracle has none.
 */
import { useEffect, useState } from "react";
import { resultAt, Side, startPriceAt } from "../../lib/nova.js";
import { price, priceNumber } from "./format.js";

export interface Scene {
  x: (time: number) => number;
  steps: { at: number; level: number; units: bigint }[];
  startKnown: boolean;
}

/** Below this share of the price, a move is drawn small instead of filling the height. */
const SMALLEST_FULL_MOVE = 0.0003;
/** Keeps the thickness of the highest step inside the drawing. */
const HEADROOM = 0.96;

export function sceneOf(round: number, step: number, prices: Map<number, bigint>, past: number): Scene {
  const from = round - past * step;
  const span = (past + 2) * step;
  const shown = [];
  for (let at = from + step; at <= resultAt(round, step); at += step) {
    const units = prices.get(at);
    if (units !== undefined) shown.push({ at, units });
  }
  const start = prices.get(startPriceAt(round, step));
  const reference = priceNumber(start ?? shown.at(-1)?.units ?? 0n);
  const largest = Math.max(reference * SMALLEST_FULL_MOVE, ...shown.map(({ units }) => Math.abs(priceNumber(units) - reference)));
  return {
    x: (time) => ((time - from) / span) * 100,
    steps: shown.map(({ at, units }) => ({ at, units, level: largest ? ((priceNumber(units) - reference) / largest) * HEADROOM : 0 })),
    startKnown: start !== undefined,
  };
}

/** One half of the drawing: the same steps on both sides, each side showing only its own. */
export function Steps({ scene, side, round, step, stake }: { scene: Scene; side: Side; round: number; step: number; stake: string | null }) {
  const sign = side === Side.Higher ? 1 : -1;
  const edge = side === Side.Higher ? "bottom" : "top";
  const last = scene.steps.at(-1);
  const lastLevel = last ? last.level * sign : 0;
  const decided = last?.at === resultAt(round, step);
  return (
    <div className="steps" aria-hidden="true">
      {!decided && (
        <div
          className={stake ? "target staked" : "target"}
          style={{ left: `${scene.x(startPriceAt(round, step))}%`, right: 0, [edge]: 0 }}
        >
          {stake}
        </div>
      )}
      {scene.steps.map(({ at, level }, index) => {
        const before = scene.steps[index - 1];
        const joined = before && before.at === at - step;
        const low = joined ? Math.min(before.level * sign, level * sign) : 0;
        return (
          <div key={at} className="step-group">
            <i className="flat" style={{ left: `${scene.x(at - step)}%`, width: `${scene.x(at) - scene.x(at - step)}%`, [edge]: levelAt(level * sign) }} />
            {joined && (
              <i className="riser" style={{ left: `${scene.x(at - step)}%`, height: `calc(${Math.abs(level - before.level)} * var(--amp))`, [edge]: levelAt(low) }} />
            )}
          </div>
        );
      })}
      {last && !decided && (lastLevel > 0 || (lastLevel === 0 && side === Side.Higher)) && (
        <span className="last" style={{ left: `calc(${scene.x(last.at)}% + 0.5rem)`, [edge]: `min(${levelAt(lastLevel)}, 100% - 2.6rem)` }}>
          {price(last.units)}
        </span>
      )}
    </div>
  );
}

const levelAt = (level: number) => `calc(${level} * var(--amp))`;

/** Fewer past steps on a narrow screen. */
export function usePastSteps(): number {
  const [wide, setWide] = useState(() => matchMedia("(min-width: 800px)").matches);
  useEffect(() => {
    const query = matchMedia("(min-width: 800px)");
    const update = () => setWide(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return wide ? 6 : 3;
}

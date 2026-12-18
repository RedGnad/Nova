/**
 * One market (the notes, "The four other pages"): beside Play's own card and stake bar (play.tsx), the last
 * hour of the oracle's records, large, and the last eight rounds. Every figure is a record or a time's entry read on
 * the chain; one not read yet is unknown, never a flat line or a result.
 */
import { Outcome } from "../lib/house.js";
import { outcomeOf } from "./derive.js";
import { clock, price } from "./format.js";
import { arrow, steps } from "./play.js";
import type { House } from "./use-house.js";
import { duration } from "./words.js";

/** Records in the last hour's chart: twelve steps and the newest. */
const SLOTS = 13;
const ROUNDS = 8;
/** The step edges that carry a time under the chart, the last one being the newest record's. */
const TICKS = [1, 5, 9, 13];
const [WIDTH, HEIGHT, MARGIN] = [600, 200, 30];

export function MarketPanels({ house, market }: { house: House; market: number }) {
  return (
    <>
      <LastHour house={house} market={market} />
      <LastRounds house={house} market={market} />
    </>
  );
}

/** One average per record, nothing in between: a record the oracle did not write is a gap. */
function LastHour({ house, market }: { house: House; market: number }) {
  const { step } = house;
  const name = house.config.markets[market]!;
  const records = house.records.get(name);
  const last = records?.at(-1);
  const span = (SLOTS - 1) * step;
  const title = span === 3600 ? "Last hour" : `Last ${duration(span)}`;
  const series = last
    ? Array.from({ length: SLOTS }, (_, index) => {
        const at = last.timestamp - (SLOTS - 1 - index) * step;
        return { at, price: records!.find((record) => record.timestamp === at)?.price ?? null };
      })
    : [];
  const known = series.flatMap((one) => (one.price === null ? [] : [one.price]));
  const high = known.reduce<bigint | null>((most, one) => (most === null || one > most ? one : most), null);
  const low = known.reduce<bigint | null>((least, one) => (least === null || one < least ? one : least), null);
  const { line, area } = steps(
    series.map((one) => (one.price === null ? null : Number(one.price))),
    WIDTH,
    HEIGHT,
    MARGIN,
  );
  const slot = WIDTH / SLOTS;
  return (
    <section className="panel" aria-label={title}>
      <h2>{title}</h2>
      <div className="hour">
        {known.length > 0 ? (
          <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" role="img" aria-label={`${title}, one average every ${duration(step)}`}>
            <path className="area" d={area} />
            <path className="line" vectorEffect="non-scaling-stroke" d={line} />
            {series.map((one, index) => (
              <rect key={one.at} x={index * slot} width={slot} height={HEIGHT} fill="transparent">
                <title>
                  {clock(one.at - step)} to {clock(one.at)}: {one.price === null ? "no price" : price(one.price, name)}
                </title>
              </rect>
            ))}
          </svg>
        ) : null}
        <span className="high num">{high === null ? "" : price(high, name)}</span>
        <span className="low num">{low === null ? "" : price(low, name)}</span>
      </div>
      {/* Each tick stands where its time is on the chart: at the end of the steps 1, 5, 9 and 13. */}
      <p className="hours num">
        {last
          ? TICKS.map((edge) => (
              <span key={edge} style={{ left: `${((edge / SLOTS) * 100).toFixed(2)}%` }}>
                {clock(last.timestamp - (SLOTS - edge) * step)}
              </span>
            ))
          : null}
      </p>
      <p className="quiet-line">
        {!last
          ? "Reading the oracle's records"
          : house.network.madeUpPrices
            ? `One made-up average every ${duration(step)}, from a stand-in for the oracle, nothing in between.`
            : `One average every ${duration(step)}, nothing in between.`}
      </p>
    </section>
  );
}

/**
 * The last rounds whose final price is written, newest first. A round settled on the chain gives its own outcome and a
 * link to its settlement; a round nobody bet on is read from the oracle's records by the contract's rule, and has no
 * link. Until a round's time is read since its close, whether anybody bet on it is unknown: its result waits.
 */
function LastRounds({ house, market }: { house: House; market: number }) {
  const { step } = house;
  const name = house.config.markets[market]!;
  const records = house.records.get(name);
  const last = records?.at(-1);
  const explorer = house.network.explorerUrl;
  const at = (time: number) => records?.find((record) => record.timestamp === time)?.price;
  // A round closes at T: its start price is the record of T + one step, its final price the next one.
  const newest = last ? last.timestamp - 2 * step : null;
  const rows =
    newest === null
      ? []
      : Array.from({ length: ROUNDS }, (_, index) => {
          const time = newest - index * step;
          const entry = house.times.get(time);
          const settled = entry !== undefined && entry.settled_at !== 0n;
          const read = settled || house.pastRead.has(time);
          // Both records were read: a missing one is a record the oracle did not write, so the stakes come back.
          const found = outcomeOf(time, market, name, step, house.times, house.records, house.config);
          const outcome = found?.outcome ?? Outcome.Refunded;
          const start = found ? found.start : at(time + step);
          const final = found ? found.final : at(time + 2 * step);
          const settlement = settled ? house.settlements.get(time) : undefined;
          return { time, read, outcome, start, final, hash: settlement?.hash ?? null };
        });
  return (
    <section className="panel" aria-label="Last rounds">
      <h2>Last rounds</h2>
      {rows.length === 0 ? (
        <p className="empty">Reading the oracle's records</p>
      ) : (
        <ul className="list rounds num">
          {rows.map((row) => {
            const side = row.outcome === Outcome.Higher ? 0 : row.outcome === Outcome.Lower ? 1 : null;
            return (
              <li key={row.time}>
                <b>{clock(row.time)}</b>
                <span>
                  {row.start ? price(row.start, name) : "no price"} → {row.final ? price(row.final, name) : "no price"}
                </span>
                <b className={row.read && side !== null ? (side === 0 ? "higher" : "lower") : undefined}>
                  {!row.read ? "…" : side === null ? "Stakes back" : `${arrow(side)} ${side === 0 ? "Higher" : "Lower"}`}
                </b>
                {explorer && row.hash ? (
                  <a href={`${explorer}/tx/${row.hash}`} target="_blank" rel="noreferrer" aria-label="See its settlement on Stellar">
                    ↗
                  </a>
                ) : (
                  <span />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

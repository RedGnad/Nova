/** The pieces every screen is built from: the five-minute block, a bet riding its three blocks, the charts. */
import { type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { type HouseConfig, type OracleRecord, Outcome, payoutOf, Side, type Time } from "../lib/house.js";
import { clock, countdown, dollars, nameOf, net, price, shortDollars } from "./format.js";
import { refundReason } from "./words.js";

// ---- Time ----

/** Re-renders every `ms` and returns the server's time in seconds. */
export function useNow(now: () => number, ms = 250): number {
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((tick) => tick + 1), ms);
    return () => clearInterval(timer);
  }, [ms]);
  return now();
}

/** The time taking bets at `now`: it is named by the moment its bets close. */
export const openTime = (now: number, step: number) => (Math.floor(now / step) + 1) * step;

const share = (value: number) => `${Math.max(0, Math.min(100, value * 100)).toFixed(1)}%`;

// ---- Tags and cells ----

export function SideTag({ side, short }: { side: Side; short?: boolean }) {
  const higher = side === Side.Higher;
  return (
    <span className={`tag ${higher ? "higher" : "lower"}`}>
      {higher ? "↑" : "↓"}
      {short ? "" : higher ? " Higher" : " Lower"}
    </span>
  );
}

/** The sides of a seat: one tag, or both tags each with its stake when the account bet both ways. */
export function Sides({ bet, short }: { bet: Pick<RideBet, "higher" | "lower">; short?: boolean }) {
  if (bet.higher > 0n && bet.lower > 0n) {
    return (
      <span className="sides">
        <SideTag side={Side.Higher} short />
        <span className="mono small">{shortDollars(bet.higher)}</span>
        <SideTag side={Side.Lower} short />
        <span className="mono small">{shortDollars(bet.lower)}</span>
      </span>
    );
  }
  return <SideTag side={sideOf(bet)} short={short} />;
}

export type CellState = "" | "now" | "done" | "won" | "lost" | "back";

export function Cell({ state, k, v, s, progress, faint }: { state: CellState; k: string; v: ReactNode; s?: string; progress?: number; faint?: boolean }) {
  const style = progress === undefined ? undefined : ({ "--p": share(progress) } as CSSProperties);
  return (
    <span className={`cell ${state}`} style={style}>
      <span className="k">{k}</span>
      <span className={`v${faint ? " faint" : ""}`}>{v}</span>
      {s ? <span className="s">{s}</span> : null}
    </span>
  );
}

// ---- A bet riding its three blocks ----

export interface RideBet {
  time: number;
  market: number;
  higher: bigint;
  lower: bigint;
  /** Set once the bet is paid: what came back for this market, and the transaction once its event is read. */
  paid?: { back: bigint; hash: string | null };
}

export function sideOf(bet: Pick<RideBet, "higher" | "lower">): Side {
  return bet.higher >= bet.lower ? Side.Higher : Side.Lower;
}

export const stakeOf = (bet: RideBet) => bet.higher + bet.lower;

/** What a market of a seat paid back, from the time's outcome. */
export function backOf(bet: Pick<RideBet, "higher" | "lower">, outcome: Outcome, config: HouseConfig): bigint {
  if (outcome === Outcome.Higher) return payoutOf(bet.higher, config);
  if (outcome === Outcome.Lower) return payoutOf(bet.lower, config);
  return bet.higher + bet.lower;
}

export interface RideContext {
  now: number;
  step: number;
  config: HouseConfig;
  markets: string[];
  entry: Time | undefined;
  records: Map<string, OracleRecord[]>;
  explorer: string | null;
}

const recordAt = (records: OracleRecord[] | undefined, at: number) => records?.find((record) => record.timestamp === at)?.price;

export type Ending = "won" | "lost" | "back";

export function endingOf(bet: RideBet, entry: Time | undefined, config: HouseConfig): Ending | null {
  if (!entry || entry.settled_at === 0n) return null;
  const outcome = entry.rounds[bet.market]!.outcome;
  const back = backOf(bet, outcome, config);
  const stake = stakeOf(bet);
  return back > stake ? "won" : back < stake ? "lost" : "back";
}

/** The results this page has already shown, so that a result moves the first time only, not at each return. */
const resultsShown = new Set<string>();

/** True for the one card that shows a bet's result for the first time since the page opened. */
function useFirstResult(id: string, ended: boolean): boolean {
  const [first, setFirst] = useState(false);
  useLayoutEffect(() => {
    if (!ended || resultsShown.has(id)) return;
    resultsShown.add(id);
    setFirst(true);
  }, [id, ended]);
  return first;
}

/**
 * True once `value` differs from the first defined value this component saw: what arrives while the page is open fades
 * in, what was there when it opened does not. Key the element by the value so that each new one fades in once.
 */
export function useArrived(value: string | number | undefined): boolean {
  const first = useRef(value);
  if (first.current === undefined) first.current = value;
  return value !== undefined && value !== first.current;
}

/** Scrolls to an element, smoothly unless the visitor asked for less motion. */
export function scrollToId(id: string, block: ScrollLogicalPosition = "start"): void {
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  document.getElementById(id)?.scrollIntoView({ behavior: still ? "auto" : "smooth", block });
}

/** One bet, its three blocks and its result: the card that resolves in place. */
export function Ride({ bet, context, showMarket = true }: { bet: RideBet; context: RideContext; showMarket?: boolean }) {
  const { now, step, config, markets, entry, records, explorer } = context;
  const market = markets[bet.market]!;
  const own = records.get(market);
  const close = bet.time;
  const startAt = close + step;
  const finalAt = close + 2 * step;
  const stake = stakeOf(bet);
  const side = sideOf(bet);
  const round = entry?.rounds[bet.market];
  const settled = entry !== undefined && entry.settled_at !== 0n;
  const ending = endingOf(bet, entry, config);
  const both = bet.higher > 0n && bet.lower > 0n;
  const first = useFirstResult(`${bet.time}-${bet.market}`, bet.paid !== undefined && ending !== null);

  const startPrice = settled && round && round.start_price > 0n ? round.start_price : recordAt(own, startAt);
  const finalPrice = settled && round && round.final_price > 0n ? round.final_price : recordAt(own, finalAt);
  const written = (value: bigint | undefined) => (value === undefined ? "writing" : price(value, market));

  const opening: [CellState, string, ReactNode, number?] =
    now < close ? ["now", `Bets ${clock(close)}`, "open", (now - (close - step)) / step] : ["done", `Closed ${clock(close)}`, dollars(stake)];
  const second: [CellState, string, ReactNode, number?] =
    now < close
      ? ["", `Start ${clock(startAt)}`, "then"]
      : now < startAt
        ? ["now", `Start ${clock(startAt)}`, "averaging", (now - close) / step]
        : ["done", `Start ${clock(startAt)}`, settled && round?.start_price === 0n ? "no price" : written(startPrice)];
  const third: [CellState, string, ReactNode, number?] =
    now < startAt
      ? ["", `Final ${clock(finalAt)}`, now < close ? "then" : "next"]
      : now < finalAt
        ? ["now", `Final ${clock(finalAt)}`, "averaging", (now - startAt) / step]
        : [ending ?? "done", `Final ${clock(finalAt)}`, settled && round?.final_price === 0n ? "no price" : written(finalPrice)];

  const eta = now < finalAt ? countdown(finalAt - now) : bet.paid ? "settled" : "settling";
  const payout = payoutOf(side === Side.Higher ? bet.higher : bet.lower, config);
  const link = bet.paid?.hash && explorer ? `${explorer}/tx/${bet.paid.hash}` : null;

  return (
    <li className={`ride${first ? " fresh" : ""}`}>
      <div className="ride-head">
        <Sides bet={bet} />
        <span className="what">
          {showMarket ? `${nameOf(market)} ` : ""}
          {both ? "" : shortDollars(stake)}
        </span>
        <span className="eta">{eta}</span>
      </div>
      <div className="cells">
        {[opening, second, third].map(([state, k, v, progress]) => (
          <Cell key={k} state={state} k={k} v={v} progress={progress} faint={v === "then" || v === "next"} />
        ))}
      </div>
      {bet.paid && ending ? (
        <Landed
          ending={ending}
          stake={stake}
          back={bet.paid.back}
          link={link}
          both={both ? { bet, outcome: round?.outcome } : undefined}
          why={round && ending === "back" ? refundReason(round.start_price, round.final_price, config) : undefined}
        />
      ) : now >= finalAt ? (
        <div className="ride-foot">
          <span>
            {settled ? "Being paid on Stellar" : "Being settled on Stellar"}, for <b>{countdown(now - finalAt)}</b>
          </span>
        </div>
      ) : (
        <div className="ride-foot">
          <span>Result at {clock(finalAt)}</span>
          {both ? (
            <span>
              Higher pays <b>{dollars(payoutOf(bet.higher, config))}</b> · Lower pays <b>{dollars(payoutOf(bet.lower, config))}</b>
            </span>
          ) : (
            <span>
              A win pays <b>{dollars(payout)}</b>
            </span>
          )}
        </div>
      )}
    </li>
  );
}

/**
 * A result, net, with what came back under it. Only a gain moves and takes the money colour. A bet on both sides
 * says which side won and paid, and which stake stays in the house.
 */
export function Landed({
  ending,
  stake,
  back,
  link,
  both,
  why,
}: {
  ending: Ending;
  stake: bigint;
  back: bigint;
  link: string | null;
  both?: { bet: Pick<RideBet, "higher" | "lower">; outcome: Outcome | undefined };
  /** For a refund: why every stake came back. */
  why?: string;
}) {
  const see = link ? (
    <a href={link} target="_blank" rel="noreferrer">
      See the settlement ↗
    </a>
  ) : null;
  if (both && (both.outcome === Outcome.Higher || both.outcome === Outcome.Lower)) {
    const [won, lost] = both.outcome === Outcome.Higher ? ["Higher", "Lower"] : ["Lower", "Higher"];
    const kept = both.outcome === Outcome.Higher ? both.bet.lower : both.bet.higher;
    return (
      <div className={`landed ${back > stake ? "won" : "lost"}`}>
        <span className={back > stake ? "paid" : "quiet"}>{net(back - stake)}</span>
        <span>
          {won} won and paid {dollars(back)}. Your {dollars(kept)} on {lost} stays in the house. {see}
        </span>
      </div>
    );
  }
  if (ending === "won") {
    return (
      <div className="landed won">
        <span className="paid">{net(back - stake)}</span>
        <span>
          {dollars(back)} paid into your balance. {see}
        </span>
      </div>
    );
  }
  if (ending === "lost") {
    // With a bet on both sides, the winning side still pays: the loss is only the difference.
    return (
      <div className="landed lost">
        <span className="quiet">{net(back - stake)}</span>
        <span>
          {back > 0n ? `${dollars(back)} paid into your balance, the rest stays in the house.` : "Your stake stays in the house."} {see}
        </span>
      </div>
    );
  }
  return (
    <div className="landed back">
      <span className="quiet">$0.00</span>
      <span>
        {dollars(back)} back into your balance{why ? `: ${why === "equal" ? "equal prices" : why}` : ""}. {see}
      </span>
    </div>
  );
}

// ---- Charts ----

function useSize<T extends HTMLElement>(): [React.RefObject<T | null>, { width: number; height: number }] {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry!.contentRect;
      setSize({ width, height });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, size];
}

const RULE_SOFT = "#191c26";
const RULE = "#242836";
const CHALK = "#eef0f5";
const CHALK_2 = "#a7adbb";
const CHALK_3 = "#7d8496";
const MONEY = "#5fe3a6";

/**
 * A price as flat steps, one per five-minute record, then the blocks still to come. A record not written yet
 * leaves its block empty, dashed while it is the one due: no price is ever drawn between two records.
 */
export function Steps({
  records,
  now,
  step,
  blocks,
  future,
  labels = [],
  ticksEvery,
  className = "steps",
  top = 6,
  bottom = 6,
}: {
  records: OracleRecord[] | undefined;
  now: number;
  step: number;
  blocks: number;
  future: number;
  labels?: string[];
  ticksEvery?: number;
  className?: string;
  top?: number;
  bottom?: number;
}) {
  const [ref, { width, height }] = useSize<HTMLDivElement>();
  const phone = width > 0 && window.innerWidth < 701;
  const due = Math.floor(now / step) * step;
  const slots = Array.from({ length: blocks }, (_, index) => due - (blocks - 1 - index) * step);
  const byTime = new Map((records ?? []).map((record) => [record.timestamp, Number(record.price)]));
  const values = slots.map((slot) => byTime.get(slot));
  const known = values.filter((value): value is number => value !== undefined);
  const count = blocks + future;
  const w = width / count;
  const low = Math.min(...known);
  const high = Math.max(...known);
  const pad = (high - low) * 0.12 || Math.abs(high) * 0.0005 || 1;
  const y = (value: number) => top + (1 - (value - (low - pad)) / (high - low + 2 * pad)) * (height - top - bottom);
  const progress = Math.max(0, Math.min(1, (now - due) / step));

  let path = "";
  let last: { index: number; value: number } | null = null;
  values.forEach((value, index) => {
    if (value === undefined) return;
    const joined = last !== null && last.index === index - 1;
    path += `${joined ? "L" : "M"}${index * w},${y(value)} L${(index + 1) * w},${y(value)} `;
    last = { index, value };
  });
  const newest = last as { index: number; value: number } | null;
  const newestTime = newest ? slots[newest.index] : undefined;
  const arrived = useArrived(newestTime);

  return (
    <div className={className} ref={ref}>
      {width > 0 && known.length > 0 ? (
        <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
          {Array.from({ length: count + 1 }, (_, index) => (
            <line key={`g${index}`} x1={index * w} x2={index * w} y1={0} y2={height} stroke={RULE_SOFT} strokeWidth={1} />
          ))}
          {Array.from({ length: future }, (_, index) => {
            const x = (blocks + index) * w;
            const first = index === 0;
            return (
              <g key={`f${index}`}>
                <rect
                  x={x + 1.5}
                  y={1.5}
                  width={Math.max(0, w - 3)}
                  height={Math.max(0, height - 3)}
                  rx={2}
                  fill={first ? "rgba(238,240,245,0.05)" : "transparent"}
                  stroke={first ? CHALK_3 : RULE}
                  strokeDasharray="3 3"
                  strokeWidth={1}
                />
                {first ? (
                  <>
                    <rect x={x + 1.5} y={1.5} width={Math.max(0, (w - 3) * progress)} height={Math.max(0, height - 3)} fill="rgba(238,240,245,0.08)" />
                    <rect x={x + 1.5} y={height - 4.5} width={Math.max(0, (w - 3) * progress)} height={3} fill={CHALK} />
                  </>
                ) : null}
                {labels[index] ? (
                  <text x={x + (phone ? 4 : 8)} y={height - 9} fill={first ? CHALK_2 : CHALK_3} fontFamily="Martian Mono" fontSize={phone ? 8 : 9.5} letterSpacing="0.02em">
                    {labels[index]}
                  </text>
                ) : null}
              </g>
            );
          })}
          {values[blocks - 1] === undefined ? (
            <rect
              x={(blocks - 1) * w + 1.5}
              y={1.5}
              width={Math.max(0, w - 3)}
              height={Math.max(0, height - 3)}
              rx={2}
              fill="transparent"
              stroke={RULE}
              strokeDasharray="3 3"
              strokeWidth={1}
            />
          ) : null}
          <path d={path} fill="none" stroke={CHALK_2} strokeWidth={1.5} strokeLinejoin="miter" />
          {newest ? (
            <line
              key={newestTime}
              className={arrived ? "arrive" : undefined}
              x1={newest.index * w}
              x2={(newest.index + 1) * w}
              y1={y(newest.value)}
              y2={y(newest.value)}
              stroke={CHALK}
              strokeWidth={2.5}
            />
          ) : null}
          {ticksEvery
            ? slots.map((slot, index) =>
                index % (phone ? Math.max(1, ticksEvery - 1) : ticksEvery) === 0 ? (
                  <text key={`t${slot}`} x={index * w + 4} y={12} fill={CHALK_3} fontFamily="Martian Mono" fontSize={9.5}>
                    {clock(slot - step)}
                  </text>
                ) : null,
              )
            : null}
        </svg>
      ) : null}
    </div>
  );
}

/** The house's result per round: above the line it gained, below it paid out more than it took. */
export function Bars({ values }: { values: bigint[] }) {
  const [ref, { width, height }] = useSize<HTMLDivElement>();
  const numbers = values.map(Number);
  const max = Math.max(1, ...numbers.map(Math.abs));
  const mid = height * 0.55;
  const w = width / Math.max(1, numbers.length);
  return (
    <div className="bars" ref={ref}>
      {width > 0 ? (
        <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
          {numbers.map((value, index) => {
            if (value === 0) return null;
            const h = (Math.abs(value) / max) * (value > 0 ? mid - 6 : height - mid - 6);
            return (
              <rect
                key={index}
                x={index * w + 1}
                width={Math.max(1, w - 2)}
                rx={1}
                y={value > 0 ? mid - h : mid}
                height={Math.max(1, h)}
                fill={value > 0 ? MONEY : CHALK_3}
                opacity={value > 0 ? 0.85 : 0.9}
              />
            );
          })}
          <line x1={0} x2={width} y1={mid} y2={mid} stroke={CHALK_2} strokeWidth={1} />
        </svg>
      ) : null}
    </div>
  );
}

/** Recent outcomes of one market, oldest first. */
export function Past({ outcomes }: { outcomes: Outcome[] }) {
  return (
    <div className="past">
      {outcomes.map((outcome, index) => (
        <i key={index} className={outcome === Outcome.Higher ? "h" : outcome === Outcome.Lower ? "l" : "r"} />
      ))}
    </div>
  );
}

/**
 * Play, five markets on two rows: the contract's markets in its order, one tap, the bar that answers, the wait and the result on the card. Every figure comes from the chain, or from our server's reading of its events
 * for the latest line and the demo part of the bars.
 */
import { type CSSProperties, type ReactElement, type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { type Bet, offeredAgain, type Phase, type Reading, stakeOn } from "../lib/bets.js";
import { DOLLAR, Outcome, payoutOf, type Round, type Side } from "../lib/house.js";
import { firstView } from "../lib/opening.js";
import { lastResult } from "../lib/times.js";
import { openTime } from "./blocks.js";
import { capOf, roomFor } from "./derive.js";
import { latestOf, PRICE_LATE, priceLate, type Shown, type Strip, stripsOf } from "./strips.js";

export { PRICE_LATE };
import { clock, countdown, dollars, nameOf, net, price, shortAddress, shortDollars } from "./format.js";
import { type Bets, coming, refusalWord } from "./use-bets.js";
import type { Feed } from "./use-feed.js";
import type { House } from "./use-house.js";
import { type Landing, resultKey, type Stage } from "./use-landing.js";
import { bump, buzz, calm, fly } from "./motion.js";
import { Plain, TooManyAccounts } from "./player.js";
import { offerDue, offerWaiting, resultsShown, stakedInPlay } from "./offer.js";
import { leftWithTrial } from "./trial.js";
import { duration } from "./words.js";

export const STAKES = [5n, 10n, 25n];
export const SIDES: Side[] = [0, 1];
const LOGOS: Record<string, string> = { BTC: "bitcoin", ETH: "ethereum", SOL: "solana", XLM: "stellar", XRP: "xrp" };
/** The bar holds at least this much, so that one small stake never looks like the whole market. */
const BAR_FLOOR = 40n * DOLLAR;
const CLOSING = 5;
/** Measured on the live page: 34 to 39 s from the final price's time to the payment. Only the "Paying" count uses it. */
export const PAYING = 40;
export const arrow = (side: Side) => (side === 0 ? "↑" : "↓");
const sideName = (side: Side) => (side === 0 ? "Higher" : "Lower");

// ---- Figures whose digits roll ----

const DIGITS = "0123456789".split("");

/** A figure whose digits roll to their new value; read by screen readers as plain text. */
export function Roll({ text, className }: { text: string; className?: string }) {
  const shape = text.replace(/\d/g, "0");
  return (
    <b className={`num${className ? ` ${className}` : ""}`}>
      <span className="unseen">{text}</span>
      <span key={shape} className="roll" aria-hidden="true">
        {text.split("").map((char, index) =>
          /\d/.test(char) ? (
            <span key={index} className="digit">
              <span style={{ transform: `translateY(${-10 * Number(char)}%)` }}>
                {DIGITS.map((digit) => (
                  <i key={digit}>{digit}</i>
                ))}
              </span>
            </span>
          ) : (
            <span key={index}>{char}</span>
          ),
        )}
      </span>
    </b>
  );
}

/** A market's logo, or its initial in the same place. */
export function Mark({ market }: { market: string }) {
  const logo = LOGOS[market];
  return (
    <span className={`mark ${logo ?? ""}`}>
      {logo ? <img src={`/logos/${logo}.svg`} alt="" /> : null}
      <i aria-hidden="true" style={logo ? undefined : { display: "grid" }}>
        {nameOf(market)[0]}
      </i>
    </span>
  );
}

// ---- The band ----

/**
 * The words over the house's figure: what the last settled round did to it, net, as House's last bar ("The house won
 * $3.80", "The house lost $6"), so that a newcomer reads that somebody holds the other side and that it can lose. They
 * change when the figure takes that round: while a win's coin has not left the figure (`held`), the words of the round
 * it still shows stay. "The house" alone when there is nothing true to say (lib/times.ts, `lastResult`).
 */
function useHouseWords(house: House, held: bigint, now: number): string | null {
  const result = lastResult(house.times, house.state.totals.house_result, house.pastRead, now, house.step);
  const words = result === null ? null : result > 0n ? `The house won ${shortDollars(result)}` : `The house lost ${shortDollars(-result)}`;
  const shown = useRef<string | null>(null);
  if (held === 0n) shown.current = words;
  return shown.current;
}

/**
 * Whether `words` can stand in the band: they never move the clock nor make the band taller, and keep the pill 8 px
 * from the clock (at 360 px the longest, as "The house lost $999.95", would move it). Tried before the screen is
 * drawn: "The house" first, then the words, measured against it; they give way, never the clock.
 */
function useWordsFit(
  words: string | null,
  clockWords: string,
  band: RefObject<HTMLElement | null>,
  clockRef: RefObject<HTMLElement | null>,
  pill: RefObject<HTMLElement | null>,
): boolean {
  const [width, setWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const resized = () => setWidth(window.innerWidth);
    window.addEventListener("resize", resized);
    return () => window.removeEventListener("resize", resized);
  }, []);
  // Tried again when the words, the width or the clock's own words change ("left to bet", "next round").
  const key = `${words}|${width}|${clockWords}`;
  const [trial, setTrial] = useState<{ key: string; step: "plain" | "words" | "fits" | "gives way" }>({ key: "", step: "plain" });
  const step = trial.key === key ? trial.step : "plain";
  const plain = useRef<{ left: number; height: number } | null>(null);
  useLayoutEffect(() => {
    if (!words || !band.current || !clockRef.current || !pill.current) return;
    const place = { left: clockRef.current.getBoundingClientRect().left, height: band.current.getBoundingClientRect().height };
    if (step === "plain") {
      plain.current = place;
      setTrial({ key, step: "words" });
    } else if (step === "words") {
      const kept = plain.current !== null && place.left === plain.current.left && place.height === plain.current.height;
      setTrial({ key, step: kept && pill.current.getBoundingClientRect().right <= place.left - 8 ? "fits" : "gives way" });
    }
  }, [key, step, words, band, clockRef, pill]);
  return step === "words" || step === "fits";
}

/** `held`: what the house's figure adds back while a win's coin has not left it (web/use-landing.ts). Display only. */
export function PlayHero({ house, held = 0n }: { house: House; held?: bigint }) {
  const now = useTick(house);
  const open = openTime(now, house.step);
  const closing = now >= open - CLOSING;
  const left = closing ? open - now : open - CLOSING - now;
  const band = useRef<HTMLElement>(null);
  const clockRef = useRef<HTMLParagraphElement>(null);
  const pill = useRef<HTMLAnchorElement>(null);
  const words = useHouseWords(house, held, now);
  const fits = useWordsFit(words, closing ? "next round" : "left to bet", band, clockRef, pill);
  return (
    <section className="hero play" ref={band}>
      <h1>
        Bet on the price. <b>Or be the house.</b>
      </h1>
      {/* The pill alone leads to House, as House's "Play" leads back: a link over the whole block answered far past the
          pill. The label and the figure are words, so a copy takes the figure once. */}
      <p className="them">
        <span>{words && fits ? words : "The house"}</span>
        <Roll text={dollars(house.state.house.money + held)} />
        <a className="to-house pill" href="#/house" ref={pill}>
          Be the house
        </a>
      </p>
      <p className="time" ref={clockRef}>
        <span>{closing ? "next round" : "left to bet"}</span>
        <Roll text={countdown(left).replace(/^0(\d:)/, "$1")} />
        <i className="left">
          <i style={{ "--left": closing ? 0 : Math.max(0, left / house.step) } as CSSProperties} />
        </i>
      </p>
    </section>
  );
}

// ---- Latest events ----

/**
 * This account's results that a card showed during this visit, by account, time and market: they never come into the
 * latest events, even once their strip has moved on. One page, one visit.
 */
const onCard = new Set<string>();
/** The latest events shown at once, newest first. */
const LATEST_SHOWN = 2;

/**
 * What the others do, two events at most: demo accounts and other players. The house's result is the band's label. The
 * player's own bets are on their buttons, strips and balance, and live on You: their placed bets never come in, and a
 * result only when its card could not show it (a payment older than the strips, read on arrival). A line names its
 * market by its logo; the name is kept for a screen reader.
 */
export function Latest({ house, feed, bets, now }: { house: House; feed: Feed | null; bets: Bets; now: number }) {
  const list = useRef<HTMLOListElement>(null);
  // Every price late: the cause is the oracle's, not a market's. Said once, first, taking one of the places.
  const oracleLate = house.config.markets.every((name) => priceLate(house, name, now));
  const items = latestOf(feed?.latest ?? [], house, bets, now, onCard, oracleLate ? LATEST_SHOWN - 1 : LATEST_SHOWN);
  const first = items[0] ? keyOf(items[0]) : null;
  const before = useRef<string | null>(null);
  useLayoutEffect(() => {
    const node = list.current;
    const was = before.current;
    before.current = first;
    if (!node || !first || was === null || was === first || calm()) return;
    // A row on a phone and with three markets; a column beside the second row with five, newest on top.
    const down = getComputedStyle(node).flexDirection === "column";
    const box = node.firstElementChild?.getBoundingClientRect();
    const size = (down ? (box?.height ?? 0) : (box?.width ?? 0)) + 8;
    for (const item of node.children) {
      item.animate([{ transform: down ? `translateY(${-size}px)` : `translateX(${-size}px)` }, { transform: "none" }], {
        duration: 450,
        easing: "cubic-bezier(.2,.9,.25,1)",
      });
    }
  }, [first]);
  // The row is always there, empty if need be: its first line must never push the buttons down.
  return (
    <ol className="feed" ref={list} aria-label="Latest on the contract">
      {oracleLate ? (
        <li key="oracle" className="oracle">
          <b>The oracle's prices are late</b>
        </li>
      ) : null}
      {items.map((event) => (
        <li key={keyOf(event)} className="num">
          <FeedLine house={house} event={event} />
        </li>
      ))}
    </ol>
  );
}

const keyOf = (event: Shown) =>
  event.kind === "paid"
    ? `p-${event.account}-${event.time}-${event.market}`
    : `b-${event.account}-${event.time}-${event.market}-${event.side}-${event.amount}-${event.ledger}`;

function FeedLine({ house, event }: { house: House; event: Shown }) {
  const market = house.config.markets[event.market] ?? "";
  const who = event.demo ? <em>demo</em> : event.account === house.address ? <b>You</b> : <b>{shortAddress(event.account)}</b>;
  if (event.kind === "placed") {
    const side = event.side as Side;
    return (
      <>
        {who} {shortDollars(event.amount)}{" "}
        <b className={side === 0 ? "higher" : "lower"}>
          {arrow(side)} {sideName(side)}
        </b>{" "}
        <Mark market={market} />
        <span className="unseen">{nameOf(market)}</span>
      </>
    );
  }
  return (
    <>
      {who} {event.back ? `${shortDollars(event.returned)} back` : net(event.net)} <Mark market={market} />
      <span className="unseen">{nameOf(market)}</span>
    </>
  );
}

// ---- A card ----

const STATE_WORDS: Partial<Record<Phase, string>> = {
  held: "",
  waiting: " waiting",
  opening: ", round opening",
  sending: " sending",
  again: " sending again",
  checking: ", checking",
  in: " in",
  unread: ", checking",
};
const GOING: Phase[] = ["waiting", "opening", "sending", "again", "checking"];

interface CardProps {
  house: House;
  bets: Bets;
  market: number;
  now: number;
  feed: Feed | null;
  onTap: (market: number, side: Side, button: HTMLElement) => void;
  /** Per time and market, the demo stakes last seen to agree with the chain's totals. */
  agreed: Map<string, [bigint, bigint]>;
  landing: Landing;
}

/**
 * The demo part of a market's stakes in the round open to bets, from our server's reading of the events: kept as last
 * seen while that reading agrees with the chain's totals, nothing before it does.
 */
function demoOn(house: House, feed: Feed | null, agreed: Map<string, [bigint, bigint]>, open: number, market: number): [bigint, bigint] {
  const round = house.times.get(open)?.rounds[market];
  const read = feed?.rounds.find((one) => one.time === open);
  const key = `${open}-${market}`;
  if (read?.complete && read.all[market]?.[0] === (round?.higher ?? 0n) && read.all[market]?.[1] === (round?.lower ?? 0n)) {
    agreed.set(key, read.demo[market]!);
  }
  return read?.complete ? (agreed.get(key) ?? [0n, 0n]) : [0n, 0n];
}

/**
 * What a side of the open round can still take, by the contract's rule: the round's entry with this page's bets on
 * their way and not yet in it, held ones left out (they may be undone). Unknown until the round's entry is read.
 */
export function roomOn(house: House, bets: Bets, open: number, market: number, side: Side): bigint | undefined {
  if (!house.timesRead.has(open)) return undefined;
  const entry = house.times.get(open);
  const round = entry?.rounds[market];
  const inEntry = { ledger: house.state.ledger, went: bets.reading?.went };
  const onWay = (one: Side) =>
    coming(bets.bets, inEntry, open, market, one)
      .filter((bet) => bet.phase !== "held")
      .reduce((sum, bet) => sum + bet.amount, 0n);
  const totals = { higher: (round?.higher ?? 0n) + onWay(0), lower: (round?.lower ?? 0n) + onWay(1) };
  return roomFor(side, round ? { ...round, ...totals } : (totals as Round), capOf(entry, house.state), house.config);
}

export function Card({ house, bets, market, now, feed, onTap, agreed, landing, alone = false }: CardProps & { alone?: boolean }) {
  const name = house.config.markets[market]!;
  const { step } = house;
  const open = openTime(now, step);
  const closing = now >= open - CLOSING;
  const entry = house.times.get(open);
  const round = entry?.rounds[market];
  // Until the round's entry has been asked for, its stakes are unknown: blank, never a false zero.
  const known = house.timesRead.has(open);
  // Until the account is read (as when it was just made), the bets on their way still show, on a balance of nothing.
  const reading = bets.reading ?? { ledger: 0, balance: 0n, shares: 0n, seats: [] };
  const records = house.records.get(name);
  const last = records?.at(-1);

  // Stakes: the chain's, with the player's own on their way; the demo part from our server, when it agrees. The
  // round's totals stand on the contract's entry, read at its own ledger: a bet is added only if that entry lacks it.
  const comingOn = (side: Side) => coming(bets.bets, reading, open, market, side);
  const chain: [bigint, bigint] = [round?.higher ?? 0n, round?.lower ?? 0n];
  const inEntry = { ledger: house.state.ledger, went: reading.went };
  const extra = SIDES.map((side) =>
    coming(bets.bets, inEntry, open, market, side).reduce((sum, bet) => sum + bet.amount, 0n),
  ) as [bigint, bigint];
  const totals: [bigint, bigint] = [chain[0] + extra[0], chain[1] + extra[1]];
  const demo = demoOn(house, feed, agreed, open, market);
  const whole = totals[0] + totals[1] > BAR_FLOOR ? totals[0] + totals[1] : BAR_FLOOR;
  const width = (value: bigint) => `${(Number((value * 10_000n) / whole) / 100).toFixed(2)}%`;
  // On a phone the strips take the chart's place: it must not show between them.
  const strips = stripsOf(house, bets, market, now);
  const rides = strips.some((strip) => strip.stakes[0] + strip.stakes[1] > 0n);
  // The card keeps its last price and its chart the gap; play.css says where the words go and when a strip says it.
  const late = priceLate(house, name, now);

  return (
    <article className={`card${closing ? " locked" : ""}${rides ? " rides" : ""}${late ? " price-late" : ""}`} data-market={market} aria-label={nameOf(name)}>
      <div className="top">
        <Mark market={name} />
        <h2>
          <a className="name" href={`#/market/${name}`}>
            {nameOf(name)}
            <i aria-hidden="true">›</i>
          </a>
        </h2>
        <span className="late-tag">Price late</span>
        <Roll text={last ? price(last.price, name) : ""} className="price" />
      </div>
      <Chart house={house} market={name} />
      <div className="stakes num">
        <span className="h">{known ? shortDollars(totals[0]) : ""}</span>
        <div className="meter">
          <i className={`mh${comingOn(0).length ? " sending" : ""}`} style={{ width: width(totals[0] - demo[0]) }} />
          <i className="dh" style={{ width: width(demo[0]) }} />
          <i className="gap" />
          <i className="dl" style={{ width: width(demo[1]) }} />
          <i className={`ml${comingOn(1).length ? " sending" : ""}`} style={{ width: width(totals[1] - demo[1]) }} />
        </div>
        <span className="r">{known ? shortDollars(totals[1]) : ""}</span>
      </div>
      <div className="pair">
        {SIDES.map((side) => {
          const mine = stakeOn(reading, bets.bets, open, market, side);
          const going = comingOn(side).filter((bet) => bet.phase !== "back");
          const latest = going.at(-1);
          const held = going.find((bet) => bet.phase === "held");
          // Full when not even the smallest bet fits: stakes in cents can leave a room of half a cent, never 0.
          const room = roomOn(house, bets, open, market, side);
          const full = room !== undefined && room < house.config.terms.min_bet;
          const note = bets.notes.find((one) => one.market === market && one.side === side);
          const word = latest ? (STATE_WORDS[latest.phase] ?? "") : mine > 0n ? " in" : "";
          const label = note?.text ?? (mine > 0n ? `${shortDollars(mine)}${word}` : full ? "Full" : "");
          const classes = ["btn", mine > 0n || latest ? "mine" : "", latest && GOING.includes(latest.phase) ? "going" : "", full && !latest ? "full" : ""];
          return (
            <div key={side} className={`side ${side === 0 ? "higher" : "lower"}`}>
              <button
                type="button"
                className={classes.filter(Boolean).join(" ")}
                data-side={side}
                onClick={(event) => onTap(market, side, event.currentTarget)}
              >
                <b>
                  {arrow(side)} {sideName(side)}
                </b>
                <span hidden={!label}>{label}</span>
              </button>
              {held ? (
                <button key={held.tappedAt} type="button" className="undo" onClick={() => bets.undo(held.id)}>
                  Undo
                  <span className="drain">
                    <i />
                  </span>
                </button>
              ) : null}
            </div>
          );
        })}
      </div>
      <Way
        house={house}
        market={market}
        now={now}
        landing={landing}
        strips={strips}
        times={alone ? `Start price ${clock(open + step)}, final ${clock(open + 2 * step)}` : null}
      />
    </article>
  );
}

/**
 * The paths of a step chart: one flat step per record, nothing in between; a record missing is a gap, never a line.
 * `margin` keeps the highest and the lowest off the edges.
 */
export function steps(series: (number | null)[], width: number, height: number, margin: number) {
  const known = series.filter((value): value is number => value !== null);
  const [low, high] = [Math.min(...known), Math.max(...known)];
  const y = (value: number) => (height - margin - ((value - low) / (high - low || 1)) * (height - 2 * margin)).toFixed(1);
  const x = (index: number) => ((index * width) / series.length).toFixed(1);
  const line = series
    .map((value, index) => (value === null ? "" : `${index && series[index - 1] !== null ? "V" : `M${x(index)} `}${y(value)}H${x(index + 1)}`))
    .join("");
  const area = series.map((value, index) => (value === null ? "" : `M${x(index)} ${height}V${y(value)}H${x(index + 1)}V${height}Z`)).join("");
  return { line, area };
}

/** A step per record: the oracle gives one average per round, nothing in between. A missing one is a gap. */
function Chart({ house, market }: { house: House; market: string }) {
  const records = house.records.get(market) ?? [];
  const last = records.at(-1);
  if (!last) return <svg className="chart" viewBox="0 0 120 40" aria-hidden="true" />;
  const series = Array.from({ length: 13 }, (_, index) => {
    const at = last.timestamp - (12 - index) * house.step;
    const found = records.find((record) => record.timestamp === at);
    return found ? Number(found.price) : null;
  });
  const { line, area } = steps(series, 120, 40, 4);
  return (
    <svg className="chart" viewBox="0 0 120 40" preserveAspectRatio="none" aria-hidden="true">
      <path className="area" d={area} />
      <path className="line" d={line} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** `times`: on a market's page, when the open round's prices come, shown until a strip takes the place. */
function Way({
  house,
  market,
  now,
  landing,
  strips,
  times = null,
}: {
  house: House;
  market: number;
  now: number;
  landing: Landing;
  strips: Strip[];
  times?: string | null;
}) {
  const name = house.config.markets[market]!;
  return (
    <div className="way num">
      {times ? <p className="times">{times}</p> : null}
      <div>
        {strips.map((strip) => {
          const has = strip.stakes[0] + strip.stakes[1] > 0n;
          const stage = landing.stage(resultKey(strip.time, market));
          const over = strip.paid !== null && strip.unsure === null && stage !== "queued";
          return (
            <div key={strip.time} className={`place${has ? " has" : ""}${has && over ? " wide" : ""}`}>
              {has ? <Ride house={house} market={market} name={name} strip={strip} now={now} stage={stage} /> : null}
            </div>
          );
        })}
      </div>
      <span className="late-tag">Price late</span>
    </div>
  );
}

export function Ride({ house, market, name, strip, now, stage }: { house: House; market: number; name: string; strip: Strip; now: number; stage?: Stage }) {
  const { step } = house;
  const entry = house.times.get(strip.time);
  const round = entry?.rounds[market];
  const startAt = strip.time + step;
  const finalAt = strip.time + 2 * step;
  const records = house.records.get(name);
  const recordAt = (at: number) => records?.find((record) => record.timestamp === at)?.price;
  const from = round && round.start_price > 0n ? round.start_price : recordAt(startAt);
  const to = round && round.final_price > 0n ? round.final_price : recordAt(finalAt);
  const stake = strip.stakes[0] + strip.stakes[1];
  // A bet on both sides reads "↑ $10 ↓ $5": one space between the two.
  const what = SIDES.filter((side) => strip.stakes[side] > 0n).flatMap((side, index) => [
    index ? " " : null,
    <b key={side} className={side === 0 ? "higher" : "lower"}>
      {arrow(side)} {shortDollars(strip.stakes[side])}
    </b>,
  ]);

  const key = resultKey(strip.time, market);
  // A result arriving while watched waits its turn as being paid, then shows its prices before its net.
  if (strip.paid && !strip.unsure && stage !== "queued") {
    const result = strip.paid.back - stake;
    const outcome = round?.outcome ?? Outcome.Refunded;
    const refunded = outcome !== Outcome.Higher && outcome !== Outcome.Lower;
    // In parts, so that a narrow strip can let its start price go and keep the final one (play.css, "A strip in a
    // narrow place"); the amount never gives way.
    const moves =
      from !== undefined && to !== undefined && from > 0n && to > 0n ? (
        <>
          <span className="from">{price(from, name)} → </span>
          <span className="to">{price(to, name)} </span>
          {to > from ? "↑" : to < from ? "↓" : "="}
        </>
      ) : null;
    if (stage === "prices") {
      return (
        <div className="ride over" data-result={key} data-key={key}>
          <span className="what">{what}</span>
          <span className="moves">{moves}</span>
        </div>
      );
    }
    const ending = refunded ? "refund lost" : result > 0n ? "won" : "lost";
    return (
      <div className={`ride over ${ending}`} data-result={key} data-key={key}>
        {/* A refund in two parts: its reason gives way in a narrow strip, "$10 back" always stays whole. */}
        <span className="what">
          {refunded ? (
            <>
              <span className="why">{refundWhy(from, to, house)},</span> <span>{shortDollars(strip.paid.back)} back</span>
            </>
          ) : (
            net(result)
          )}
        </span>
        <span className="moves">{refunded ? refundMoves(from, to, name) : moves}</span>
      </div>
    );
  }

  const left = finalAt - now;
  const settled = Boolean(entry && entry.settled_at !== 0n);
  const startMissing = from === undefined || from === 0n;
  // A start price missing past its time is said at once: no count to a final time that cannot settle the round.
  const startLate = startMissing && now - startAt >= PRICE_LATE;
  // Past a price's time, what the strip says hangs on records and a settlement: in a tab just shown again, not read
  // since, it says "Checking" until they are, never "late" nor a count from what it read before.
  const unread = (left <= 0 || startLate) && !house.caughtUp;
  const late = !unread && !settled && (startLate || (left <= -PRICE_LATE && (to === undefined || to === 0n)));
  const paying = left <= 0;
  // The contract settles times in order: an earlier time still open past its own prices holds this one, however
  // ready its prices are. Said by its time, with no count of seconds.
  const behind = paying && !late && !unread && !settled ? house.state.openTimes.find((time) => time < strip.time && now - (time + 2 * step) >= PRICE_LATE) : undefined;
  const tens = Math.ceil((PAYING + left) / 10) * 10;
  return (
    <div
      className={`ride${paying ? " paying" : ""}${late ? " late" : ""}`}
      data-key={key}
      style={{ "--done": Math.min(1, Math.max(0, 1 - left / (2 * step))).toFixed(3) } as CSSProperties}
      title={from ? `Start price ${price(from, name)}` : "Waiting for its start price"}
    >
      <span className="what">{what}</span>
      <span className="moves">
        {strip.unsure ? (
          strip.unsure
        ) : unread ? (
          "Checking"
        ) : late ? (
          <>
            Price late<i>, 30 min at most</i>
          </>
        ) : !paying ? (
          <>
            <i>Result in</i> {countdown(left).replace(/^0(\d:)/, "$1")}
          </>
        ) : behind !== undefined ? (
          <>
            After {clock(behind)}<i>, its price late</i>
          </>
        ) : (
          <>
            Paying<i>, {tens > 0 ? `about ${tens} s` : "any second"}</i>
          </>
        )}
      </span>
    </div>
  );
}

export function refundWhy(from: bigint | undefined, to: bigint | undefined, house: House): string {
  if (!from || !to) return "No price";
  if (from === to) return "Equal";
  const bps = house.config.terms.max_move_bps;
  return bps === undefined ? "Refunded" : `Moved past ${Number(bps) / 100}%`;
}

export function refundMoves(from: bigint | undefined, to: bigint | undefined, name: string): string {
  if (!from || !to) return "";
  if (from === to) return price(to, name);
  const change = (Number(to - from) / Number(from)) * 100;
  return `${change > 0 ? "+" : "−"}${Math.abs(change).toFixed(1)}%`;
}

// ---- The stake ----

/** `demo`: whether a hatched part is drawn on a bar in view; the key of demo bets shows only then, in its own place. */
export function Dock({ house, stake, setStake, demo }: { house: House; stake: bigint; setStake: (stake: bigint) => void; demo: boolean }) {
  return (
    <section className="dock" aria-label="Stake">
      {STAKES.map((one) => (
        <button key={String(one)} type="button" className={`coin num${one === stake ? " on" : ""}`} aria-pressed={one === stake} onClick={() => setStake(one)}>
          ${String(one)}
        </button>
      ))}
      <p>
        A win pays <b className="num">{shortDollars(payoutOf(stake * DOLLAR, house.config))}</b>{" "}
        <span className={`key${demo ? "" : " off"}`}>
          <i />
          demo bets
        </span>
      </p>
    </section>
  );
}

// ---- The rare bet whose fate is unknown ----

export function CheckingNote({ bets }: { bets: Bets }) {
  const checking = bets.bets.filter((bet) => bet.phase === "checking");
  const since = useRef<number | null>(null);
  if (checking.length === 0) {
    since.current = null;
    return null;
  }
  since.current ??= Date.now();
  const amount = checking.reduce((sum, bet) => sum + bet.amount, 0n);
  return (
    <section className="tray checking-note" role="status">
      <h2>{amount > 0n ? `Checking your ${shortDollars(amount)} with Stellar.` : "Checking your last call with Stellar."}</h2>
      <p>Two minutes at most. No new bet until then.</p>
      <div className="bar">
        <i style={{ animationDuration: "120000ms", animationDelay: `${-(Date.now() - since.current)}ms` }} />
      </div>
    </section>
  );
}

// ---- The first bet ----

/** Why the account tray was opened on purpose: see FirstBet. */
export type Wanted = "explain" | "found" | "retry" | "fresh" | "lasting";

type FirstStep =
  | "explain"
  | "opening"
  | "explain2"
  | "allowing"
  | "declined1"
  | "declined2"
  | "closed"
  | "unopened"
  | "fresh"
  | "lasting"
  | "switch"
  | "limit";

/** After a result, the moment an account that lasts is offered in place of a trial one. */
const OFFER_AFTER_MS = 1_200;
/** How long the note that the account that lasts is open stays up. */
const SWITCHED_NOTE_MS = 4_200;
/** The trial accounts this browser was offered an account that lasts for, once each. */
const OFFERED_KEY = "nova-lasting-offered";

/**
 * `wanted`: opened on purpose, with no bet behind it: at its first step (House's "Open my account"), or looking for an
 * account already made (You's "I already have an account"), or for the account this browser made and could not open:
 * trying it again (`retry`) or, as a separate choice asked twice, starting a different one (`fresh`), or with a trial
 * account, an account that lasts in its place (`lasting`). `done` says it is over; `opening` says, while an account
 * is being opened, whether it is one already made (`true`), a new one (`false`), or none (`null`). Once the account is
 * open, nothing is bet or deposited by itself.
 *
 * With a trial account (web/trial.tsx), an account that lasts is offered once by itself, after a result and with
 * nothing in play. What is left with the trial account is said before the fingerprint, and the person's own account
 * replaces it only when asked; while it opens, a tap waits for it, and comes back when it is not opened.
 */
export function FirstBet({
  house,
  bets,
  wanted = null,
  done,
  opening,
}: {
  house: House;
  bets: Bets;
  wanted?: Wanted | null;
  done?: () => void;
  opening?: (found: boolean | null) => void;
}) {
  const now = useTick(house);
  const [step, setStep] = useState<FirstStep | null>(null);
  const [found, setFound] = useState(false);
  // Why the last try to open or find an account failed, when it is a sentence for the player.
  const [why, setWhy] = useState<string | null>(null);
  // A different account being started while one is open: the sheet stays up until the new one has its second key.
  const [switching, setSwitching] = useState(false);
  // An account that lasts replacing the trial one: said once it can bet ("found": one made before).
  const leftTrial = useRef<"opened" | "found" | null>(null);
  const [switched, setSwitched] = useState<string | null>(null);
  // An account made here and not opened raises the tray once by itself; after "Not now", only a tap raises it.
  const told = useRef(false);
  const latest = useRef(house);
  latest.current = house;
  const latestBets = useRef(bets);
  latestBets.current = bets;
  const stepRef = useRef(step);
  stepRef.current = step;
  // The tray rises once a bet waits for the account, not during its Undo time: on a phone it would cover the third
  // card's button and its Undo.
  const waiting = bets.bets.some((bet) => bet.mine && bet.phase === "waiting");
  const pending = waiting || bets.bets.some((bet) => bet.mine && bet.phase === "held");
  const open = openTime(now, house.step);

  useEffect(() => {
    // An open account with nothing left asks for a different one: its sheet is not closed by the account being ready.
    // A trial account is ready too: what is asked about leaving it stays until answered.
    const leavingTrial = step === "lasting" || step === "switch" || step === "limit" || step === "declined1";
    const trialAsks = house.trial && (wanted === "lasting" || wanted === "found" || leavingTrial);
    const startingOver = switching || (wanted === "fresh" && bets.nothingLeft) || trialAsks;
    if (bets.ready && !startingOver) {
      if (step !== null && step !== "closed") setStep(bets.missed.length ? "closed" : null);
      else if (step === null && bets.missed.length) setStep("closed");
      if (wanted) done?.();
      return;
    }
    if (step === null && house.trial && (wanted === "lasting" || wanted === "found")) {
      setStep(wanted === "found" ? "switch" : "lasting");
      return;
    }
    if (step === null && wanted === "found" && !house.address) {
      void openAccount(true);
      return;
    }
    if (step === null && wanted === "retry" && !house.address) {
      void reopen();
      return;
    }
    if (step === null && wanted === "fresh" && (!house.address || bets.nothingLeft)) {
      setStep("fresh");
      return;
    }
    if (step === null && !told.current && house.opening.kind === "unopened") {
      told.current = true;
      setStep("unopened");
      return;
    }
    // A bet waiting in a browser with no account opens a trial account by itself (web/trial.tsx), and one waiting for
    // the trial account goes on it: no fingerprint asked.
    const trialOpens = house.trial || (!house.address && house.opening.kind === "none");
    if (step === null && (wanted || (waiting && !trialOpens))) setStep(house.address ? "explain2" : (firstView(house.opening) ?? "explain"));
    if (step === null && bets.missed.length) setStep("closed");
    // Its only bet taken back: nothing is behind it any more, unless the player is already asked something (a
    // fingerprint, the account that could not be opened, a different account), which stays until answered.
    const asking =
      step === "opening" || step === "allowing" || step === "closed" || step === "unopened" || step === "fresh" || step === "limit" || (house.trial && leavingTrial);
    if (step !== null && !asking && !pending && !wanted && !bets.missed.length) setStep(null);
  }, [bets.ready, waiting, pending, wanted, done, step, house.address, house.opening, house.trial, bets.missed.length, bets.nothingLeft, switching]);

  // Offered once per trial account, after a result the page shows and 1.2 s with nothing in play (web/offer.ts): then
  // nothing is left behind but dollars and a share of the house. The offer waits from that result until it is due.
  const shown = resultsShown(house.paid, house.landing);
  const shownBefore = useRef<number | null>(null);
  const [offerWaits, setOfferWaits] = useState<string | null>(null);
  useEffect(() => {
    const before = shownBefore.current;
    shownBefore.current = shown;
    setOfferWaits((waiting) => offerWaiting(waiting, house.trial, house.address, before, shown));
  }, [shown, house.trial, house.address]);
  const staked = stakedInPlay(bets, house.config.markets.length);
  useEffect(() => {
    const offered = () => (localStorage.getItem(OFFERED_KEY) ?? "").split(" ").filter(Boolean);
    const address = house.address;
    if (!address || !offerDue({ trial: house.trial, address, waiting: offerWaits, offered: offered(), step, staked })) return;
    const timer = setTimeout(() => {
      const current = latest.current;
      const before = offered();
      const staysDue = offerDue({
        trial: current.trial,
        address: current.address,
        waiting: offerWaits,
        offered: before,
        step: stepRef.current,
        staked: stakedInPlay(latestBets.current, current.config.markets.length),
      });
      if (!staysDue) return;
      localStorage.setItem(OFFERED_KEY, [...before.slice(-9), address].join(" "));
      setOfferWaits(null);
      setStep("lasting");
    }, OFFER_AFTER_MS);
    return () => clearTimeout(timer);
  }, [offerWaits, house.trial, house.address, step, staked]);

  useEffect(() => {
    if (!switched) return;
    const timer = setTimeout(() => setSwitched(null), SWITCHED_NOTE_MS);
    return () => clearTimeout(timer);
  }, [switched]);

  const accountOpening = step === "opening" && !house.address;
  useEffect(() => opening?.(accountOpening ? found : null), [opening, accountOpening, found]);

  const allow = async (byTap: boolean) => {
    setStep(byTap ? "allowing" : "opening");
    try {
      await latest.current.allow(() => undefined);
      setStep(null);
      sayLeft();
    } catch (reason) {
      console.warn("Second fingerprint:", (reason as Error).message);
      // Opened by itself, it may be refused by a browser that wants a tap first: then it asks for one.
      setStep(byTap ? "declined2" : "explain2");
    }
  };
  /** The account that lasts can bet: said once, when it replaced a trial account. */
  const sayLeft = () => {
    if (!leftTrial.current) return;
    setSwitched(leftTrial.current === "found" ? "This browser now opens your account." : "Your account is open, with $100 in test dollars.");
    leftTrial.current = null;
  };
  const openAccount = async (existing: boolean) => {
    // Leaving a trial account: a tap waits for the new account, and comes back when it is not opened.
    const leaving = latest.current.trial;
    if (leaving) latestBets.current.holdForAccount(true);
    setSwitching(Boolean(latest.current.address));
    setFound(existing);
    setWhy(null);
    setStep("opening");
    let needs: boolean;
    try {
      needs = await latest.current.open(existing, () => undefined);
    } catch (reason) {
      console.warn("Account:", (reason as Error).message);
      if (leaving) {
        latestBets.current.giveBackWaiting();
        latestBets.current.holdForAccount(false);
      }
      // Our server's limit on new accounts from one connection: its own tray, which does not offer to try again.
      setWhy(reason instanceof Plain && !(reason instanceof TooManyAccounts) ? reason.message : null);
      setStep(reason instanceof TooManyAccounts ? "limit" : "declined1");
      setSwitching(false);
      return;
    }
    if (leaving) {
      leftTrial.current = existing ? "found" : "opened";
      latestBets.current.holdForAccount(false);
    }
    if (needs) await allow(false);
    else {
      setStep(null);
      sayLeft();
    }
    setSwitching(false);
  };
  /** "I already have an account": with a trial account, what is left with it is said first. */
  const findAccount = () => (latest.current.trial ? setStep("switch") : void openAccount(true));
  /** Opens again the account this browser made, with no fingerprint and never a new account. */
  const reopen = async () => {
    setFound(true);
    setStep("opening");
    const opened = await latest.current.reopen();
    if (opened.kind !== "open") {
      setStep("unopened");
      return;
    }
    if (latest.current.needsFingerprint) await allow(false);
    else setStep(null);
  };
  const cancel = () => {
    bets.cancelWaiting();
    bets.clearMissed();
    done?.();
    setStep(null);
  };
  // Never a button that bets twice: once the player has bet again in the open round, nothing is offered.
  const offered = offeredAgain(bets.missed, bets.bets, bets.reading, open);
  const again = () => {
    for (const bet of offered) bets.tap(open, bet.market, bet.side, bet.amount, roomOn(house, bets, open, bet.market, bet.side));
    bets.clearMissed();
    setStep(null);
  };

  const note = switched ? (
    <p className="later first-note" role="status">
      {switched}
    </p>
  ) : null;
  if (!step) return note;
  // Those bets were never signed: no dollar left the account, so nothing "came back".
  const leaves = house.trial ? leftWithTrial(house, bets) : "";
  const notBet = bets.missed.reduce((sum, bet) => sum + bet.amount, 0n);
  const gone = bets.missed.length ? <p>That round closed first: your {shortDollars(notBet)} was not bet.</p> : null;
  const list = bets.missed.map((bet) => `${shortDollars(bet.amount)} on ${nameOf(house.config.markets[bet.market]!)} ${sideName(bet.side)}`).join(", ");
  const locked = now >= open - CLOSING;
  const views: Record<FirstStep, ReactElement> = {
    explain: (
      <>
        <h2>Your fingerprint opens your account.</h2>
        <p>No email, no password. Your browser asks twice, this first time only.</p>
        {waiting && open - now < 30 ? (
          <p>
            <b>This round closes first.</b> You will be asked before betting in the next one.
          </p>
        ) : null}
        <div className="row">
          <button type="button" className="go" onClick={() => void openAccount(false)}>
            Use my fingerprint
          </button>
          <button type="button" className="quiet" onClick={cancel}>
            {waiting ? "Take my bet back" : "Not now"}
          </button>
        </div>
        <button type="button" className="link" onClick={() => void openAccount(true)}>
          I already have an account
        </button>
      </>
    ),
    // With a trial account: an account that lasts is offered in its place, never as the same account carried over.
    lasting: (
      <>
        <h2>Open an account that lasts?</h2>
        <p>Your fingerprint opens it again, and it is ranked. It starts at $100 in test dollars.</p>
        <p>{leaves}</p>
        <div className="row">
          <button type="button" className="go" onClick={() => void openAccount(false)}>
            Use my fingerprint
          </button>
          <button type="button" className="quiet" onClick={cancel}>
            Not now
          </button>
        </div>
      </>
    ),
    switch: (
      <>
        <h2>Use your account?</h2>
        <p>This browser then opens it instead. {leaves}</p>
        <div className="row">
          <button type="button" className="go" onClick={() => void openAccount(true)}>
            Use my fingerprint
          </button>
          <button type="button" className="quiet" onClick={cancel}>
            Not now
          </button>
        </div>
      </>
    ),
    // Our server's limit on new accounts from one connection. An account already made is not limited.
    limit: (
      <>
        <h2>Many accounts were just opened from this connection.</h2>
        <p>Try again within the hour. {house.trial ? "Your trial account plays on." : "Nothing was taken."}</p>
        <div className="row">
          <button type="button" className="quiet" onClick={cancel}>
            Close
          </button>
        </div>
        <button type="button" className="link" onClick={findAccount}>
          I already have an account
        </button>
      </>
    ),
    opening: (
      <>
        <h2>{found ? "Finding your account" : "Opening your account on Stellar"}</h2>
        {gone ?? (
          <p>
            {found
              ? "Then one last touch."
              : switching
                ? "About 20 seconds, then one last touch."
                : "About 20 seconds, then one last touch. You can keep betting."}
          </p>
        )}
        {found ? null : (
          <div className="bar">
            <i style={{ animationDuration: "18000ms" }} />
          </div>
        )}
      </>
    ),
    explain2: (
      <>
        <h2>One last touch.</h2>
        {gone}
        <p>After it, every bet is a single tap.</p>
        <div className="row">
          <button type="button" className="go" onClick={() => void allow(true)}>
            Use my fingerprint
          </button>
        </div>
      </>
    ),
    allowing: (
      <>
        <h2>One last touch.</h2>
        {gone}
        <p>After it, every bet is a single tap.</p>
        <div className="row">
          <button type="button" className="go" disabled>
            Use my fingerprint
          </button>
        </div>
      </>
    ),
    unopened: (
      <>
        <h2>Your account could not be opened.</h2>
        <p>
          {house.opening.kind === "unopened" ? house.opening.why : null}
          {pending ? " Nothing was bet." : null}
        </p>
        <div className="row">
          <button type="button" className="go" onClick={() => void reopen()}>
            Try again
          </button>
          <button type="button" className="quiet" onClick={cancel}>
            {waiting ? "Take my bet back" : "Not now"}
          </button>
        </div>
        {/* Only once the chain was read: while Stellar cannot be reached, whether the account exists is not known. */}
        {house.opening.kind === "unopened" && house.opening.another ? (
          <button type="button" className="link" onClick={() => setStep("fresh")}>
            Start a different account
          </button>
        ) : null}
      </>
    ),
    fresh: house.address ? (
      <>
        <h2>This account has no test dollars left.</h2>
        <p>
          A different account starts with {String(house.config.terms.welcome / DOLLAR)} new ones. This one stays on
          Stellar with its results.
        </p>
        <div className="row">
          <button type="button" className="go" onClick={() => void openAccount(false)}>
            Start a different account
          </button>
          <button type="button" className="quiet" onClick={cancel}>
            Back
          </button>
        </div>
      </>
    ) : (
      <>
        <h2>Start a different account?</h2>
        <p>It opens with 100 new test dollars. The account this browser could not open is not moved into it.</p>
        <div className="row">
          <button type="button" className="go" onClick={() => void openAccount(false)}>
            Start a different account
          </button>
          <button type="button" className="quiet" onClick={cancel}>
            Back
          </button>
        </div>
      </>
    ),
    // No fingerprint on the device, or none given: a trial account plays on, never a dead end.
    declined1: house.trial ? (
      <>
        <h2>{why ?? (found ? "No account was found." : "No account was opened.")}</h2>
        <p>Your trial account plays on, with its {dollars(bets.balance ?? 0n)}.</p>
        <div className="row">
          <button type="button" className="go" onClick={() => void openAccount(found)}>
            Try again
          </button>
          <button type="button" className="quiet" onClick={cancel}>
            Not now
          </button>
        </div>
      </>
    ) : (
      <>
        <h2>{why ?? (found ? "No account was found. Nothing was taken." : "No account was made. Nothing was taken.")}</h2>
        <div className="row">
          <button type="button" className="go" onClick={() => void openAccount(found)}>
            Try again
          </button>
          <button type="button" className="quiet" onClick={cancel}>
            Not now
          </button>
        </div>
      </>
    ),
    declined2: (
      <>
        <h2>{pending ? "Your account is open. Nothing was bet." : "Your account is open."}</h2>
        <p>{pending ? "Bets need that second touch." : "Bets and deposits need that second touch."}</p>
        <div className="row">
          <button type="button" className="go" onClick={() => void allow(true)}>
            Try again
          </button>
          <button type="button" className="quiet" onClick={cancel}>
            Not now
          </button>
        </div>
      </>
    ),
    closed: (
      <>
        <h2>That round closed before your account was open.</h2>
        <p>{list}: not bet.</p>
        <div className="row">
          {offered.length > 0 ? (
            <button type="button" className="go" disabled={locked || !bets.ready} onClick={again}>
              {locked ? "Next round opens now" : "Bet it in this round"}
            </button>
          ) : null}
          <button type="button" className="quiet" onClick={cancel}>
            {offered.length > 0 ? "Not now" : "OK"}
          </button>
        </div>
      </>
    ),
  };
  return (
    <>
      <section className="tray" aria-label={pending || bets.missed.length ? "Your first bet" : "Your account"} role="dialog">
        {views[step]}
      </section>
      {note}
    </>
  );
}

// ---- How a round works ----

export function Help({ house, close }: { house: House; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const step = duration(house.step);
  const pays = (Number(house.config.terms.payout_bps) / 10_000).toFixed(2);
  return (
    <dialog ref={dialog} className="sheet" onClose={close}>
      <h2>How a round works</h2>
      <ol>
        <li>Bets close every {step}.</li>
        <li>{step[0]!.toUpperCase() + step.slice(1)} later comes the start price.</li>
        <li>{step[0]!.toUpperCase() + step.slice(1)} more, the final price. Above the start, Higher wins; below, Lower; equal, stakes come back.</li>
      </ol>
      <p>Each price is the Reflector oracle's average of {step}, so there is no live price.</p>
      <p>A win pays {pays} times the stake. You never pay a fee. Hatched stakes are demo accounts run by Nova.</p>
      <p className="keys-help">
        <kbd>←</kbd>
        <kbd>→</kbd> market <kbd>↑</kbd>
        <kbd>↓</kbd> bet <kbd>⌫</kbd> take back <kbd>1</kbd>
        <kbd>2</kbd>
        <kbd>3</kbd> stake
      </p>
      <form method="dialog">
        <button className="go">Got it</button>
      </form>
      {/* Required by the Stellar Development Foundation's brand policy for the Stellar logo on a card, in its words. */}
      <p className="notice">This is independent software, not affiliated with, sponsored or endorsed by the Stellar Development Foundation.</p>
      {/* ethereum.org licenses its files under CC BY 4.0, which asks for a credit (web/public/logos/README.md). */}
      {house.config.markets.includes("ETH") ? (
        <p className="notice">
          Ethereum logo from{" "}
          <a href="https://ethereum.org/assets/" target="_blank" rel="noreferrer">
            ethereum.org
          </a>
          ,{" "}
          <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">
            CC BY 4.0
          </a>
          .
        </p>
      ) : null}
    </dialog>
  );
}

// ---- Play ----

export function PlayScreen({
  house,
  bets,
  feed,
  stake,
  setStake,
  landing,
  only,
  openAccount,
  startOver,
  children,
}: {
  house: House;
  bets: Bets;
  feed: Feed | null;
  stake: bigint;
  setStake: (stake: bigint) => void;
  landing: Landing;
  /** One market's page: its own card and the stake bar beside `children`, its panels. */
  only?: number;
  /** Raises the account tray: a tap while this browser's account could not be opened says so there. */
  openAccount?: () => void;
  /** Offers a different account: a tap refused on an account that has nothing left says so there. */
  startOver?: () => void;
  children?: ReactNode;
}) {
  const now = useTick(house);
  const agreed = useRef(new Map<string, [bigint, bigint]>()).current;
  useComingBack(bets);
  useSlide(openTime(now, house.step));
  // Five markets on two rows from 900 px: the stake bar and the latest events take the sixth place.
  const five = only === undefined && house.config.markets.length > 3;
  const main = useRef<HTMLElement>(null);
  useRiseColumn(main, five);
  const drawn = only === undefined ? house.config.markets.map((_, market) => market) : [only];
  const demo = drawn.some((market) => demoOn(house, feed, agreed, openTime(now, house.step), market).some((part) => part > 0n));

  const onTap = (market: number, side: Side, button: HTMLElement) => {
    if (house.opening.kind === "unopened") {
      bump(button, "no");
      openAccount?.();
      return;
    }
    const amount = stake * DOLLAR;
    const open = openTime(house.now(), house.step);
    const refused = bets.tap(open, market, side, amount, roomOn(house, bets, open, market, side));
    if (refused) {
      bets.noteNow(market, side, refusalWord(refused, house));
      bump(button, "no");
      if (refused === "notEnough" && bets.nothingLeft) startOver?.();
      return;
    }
    buzz(8);
    const meter = button.closest(".card")?.querySelector(".meter");
    bump(meter, "hit");
    void fly(shortDollars(amount), document.querySelector(".purse b"), meter?.querySelector(side === 0 ? ".mh" : ".ml") ?? null, { ms: 340, lift: 0, end: 0.4 });
  };

  useKeys(house, bets, setStake, onTap);
  if (only !== undefined) {
    return (
      <main className="two market">
        <div className="col side-col">
          <Card house={house} bets={bets} market={only} now={now} feed={feed} onTap={onTap} agreed={agreed} landing={landing} alone />
          <Dock house={house} stake={stake} setStake={setStake} demo={demo} />
        </div>
        <div className="col">{children}</div>
      </main>
    );
  }
  return (
    <main className={`play${five ? " five" : ""}`} ref={main}>
      <Latest house={house} feed={feed} bets={bets} now={now} />
      <section className="cards">
        {house.config.markets.map((_, market) => (
          <Card key={market} house={house} bets={bets} market={market} now={now} feed={feed} onTap={onTap} agreed={agreed} landing={landing} />
        ))}
      </section>
      <Dock house={house} stake={stake} setStake={setStake} demo={demo} />
    </main>
  );
}

/**
 * With five markets, what rises from the bottom on Play from 900 px (the first bet's tray, the checking note, a
 * passing note) comes up in the sixth place's column, as wide as it: its place on the grid, read from the stake bar
 * that stands there, never worked out from the window's width.
 */
function useRiseColumn(main: RefObject<HTMLElement | null>, five: boolean) {
  useLayoutEffect(() => {
    const node = main.current;
    const dock = node?.querySelector<HTMLElement>(":scope > .dock");
    if (!five || !node || !dock) return;
    const root = document.documentElement.style;
    const place = () => {
      const { left, width } = dock.getBoundingClientRect();
      root.setProperty("--rise-left", `${left}px`);
      root.setProperty("--rise-width", `${width}px`);
    };
    place();
    const watch = new ResizeObserver(place);
    watch.observe(node);
    watch.observe(dock);
    return () => {
      watch.disconnect();
      root.removeProperty("--rise-left");
      root.removeProperty("--rise-width");
    };
  }, [main, five]);
}

/** The page's clock, five times a second. */
export function useTick(house: House): number {
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((tick) => tick + 1), 200);
    return () => clearInterval(timer);
  }, []);
  return house.now();
}

/**
 * An amount coming back flies from its button to the balance: taken back with Undo, or not taken by the chain, which
 * also shakes the button. A first bet whose round closed while the account was made comes back without a shake.
 */
function useComingBack(bets: Bets) {
  const before = useRef(new Map<string, Bet["phase"]>());
  useEffect(() => {
    const was = before.current;
    for (const bet of bets.bets) {
      const then = was.get(bet.id);
      if (bet.phase !== "back" || then === undefined || then === "back" || bet.market < 0 || !bet.mine) continue;
      const button = document.querySelector(`.card[data-market="${bet.market}"] [data-side="${bet.side}"]`);
      if (!(button instanceof HTMLElement) || button.offsetParent === null) continue;
      if (bet.back !== "undone" && then !== "waiting") bump(button, "no");
      void fly(shortDollars(bet.amount), button, document.querySelector(".purse b"), { ms: 480 }).then(() => bump(document.querySelector(".purse b")));
    }
    before.current = new Map(bets.bets.map((bet) => [bet.id, bet.phase]));
  }, [bets.bets]);
}

/** When a round closes, each strip slides from where it stood to its new place (520 ms). */
function useSlide(open: number) {
  const stood = useRef(new Map<string, DOMRect>());
  const last = useRef(open);
  useLayoutEffect(() => {
    const nodes = [...document.querySelectorAll<HTMLElement>("main.play [data-key], main.market [data-key]")];
    if (last.current !== open && !calm()) {
      for (const node of nodes) {
        const from = stood.current.get(node.dataset.key!);
        const to = node.getBoundingClientRect();
        if (!from || !to.width || (Math.abs(from.left - to.left) < 2 && Math.abs(from.top - to.top) < 2)) continue;
        node.animate(
          [
            { transformOrigin: "0 0", transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / Math.max(to.height, 1)})` },
            { transformOrigin: "0 0", transform: "none" },
          ],
          { duration: 520, easing: "cubic-bezier(.3,1.25,.5,1)" },
        );
      }
    }
    last.current = open;
    stood.current = new Map(nodes.map((node) => [node.dataset.key!, node.getBoundingClientRect()]));
  });
}

/** Left and right choose the market, up and down bet on it, Backspace takes back, 1 2 3 the stake. */
function useKeys(house: House, bets: Bets, setStake: (stake: bigint) => void, onTap: (market: number, side: Side, button: HTMLElement) => void) {
  const latest = useRef({ bets, onTap });
  latest.current = { bets, onTap };
  useEffect(() => {
    const pressed = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || document.querySelector("dialog[open]")) return;
      const all = [...document.querySelectorAll<HTMLElement>(".card[data-market]")];
      const here = (document.activeElement as HTMLElement | null)?.closest?.<HTMLElement>(".card[data-market]") ?? null;
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        const index = here ? (all.indexOf(here) + (event.key === "ArrowRight" ? 1 : all.length - 1)) % all.length : event.key === "ArrowRight" ? 0 : all.length - 1;
        all[index]?.querySelector<HTMLElement>("[data-side]")?.focus({ focusVisible: true } as FocusOptions);
        event.preventDefault();
      } else if ((event.key === "ArrowUp" || event.key === "ArrowDown") && here) {
        const button = here.querySelector<HTMLElement>(`[data-side="${event.key === "ArrowUp" ? 0 : 1}"]`);
        if (!button) return;
        button.focus({ focusVisible: true } as FocusOptions);
        if (!event.repeat) {
          button.classList.add("pressed");
          setTimeout(() => button.classList.remove("pressed"), 90);
          latest.current.onTap(Number(here.dataset.market), event.key === "ArrowUp" ? 0 : 1, button);
        }
        event.preventDefault();
      } else if (event.key === "Backspace" || event.key === "Escape") {
        const held = latest.current.bets.bets.filter((bet) => bet.phase === "held").sort((a, b) => b.tappedAt - a.tappedAt)[0];
        if (held) latest.current.bets.undo(held.id);
      } else if ("123".includes(event.key) && event.key.length === 1) {
        setStake(STAKES[Number(event.key) - 1]!);
      }
    };
    addEventListener("keydown", pressed);
    return () => removeEventListener("keydown", pressed);
  }, [house, setStake]);
}

/** The bets shown on a strip or a button never include one that came back. */
export const live = (bets: Bet[], reading: Reading | null) => (reading ? bets.filter((bet) => bet.phase !== "back") : []);

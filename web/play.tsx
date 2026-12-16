/** Play: the clock, the stake, the three markets, the bets in play; and the welcome a visitor sees instead. */
import { DOLLAR, Outcome, payoutOf, Side, VALUE_ONE } from "../lib/house.js";
import { Tick } from "./app.js";
import { openTime, Ride, type RideBet, type RideContext, scrollToId, Sides, SideTag, Steps, useArrived, useNow } from "./blocks.js";
import { capOf, changeSince, houseOver, openBets, paidBets, resultParts, roomFor } from "./derive.js";
import { clock, countdown, dollars, nameOf, net, percent, price, shortDollars } from "./format.js";
import type { House } from "./use-house.js";
import { betweenShort, duration, moveLimit, oracleWords, refundReason } from "./words.js";

export const STAKES = [1n, 5n, 10n, 25n, 50n];
/** A paid bet stays on Play this long after its result, so that it can resolve in place. */
const LANDED_SECONDS = 10 * 60;
const DAY = 24 * 3600;

export interface BetProps {
  house: House;
  stake: bigint;
  setStake: (stake: bigint) => void;
  choose: (market: number, side: Side) => void;
}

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

export function PlayScreen({ house, stake, setStake, choose }: BetProps) {
  const now = useNow(house.now, 1000);
  const open = openBets(house.me);
  const landed = paidBets(house.paid, house.times, house.config, house.landing).filter(
    (bet) => bet.time + 2 * house.step + LANDED_SECONDS > now,
  );
  // Oldest result first, then the bets in play; `landed` itself stays newest first for the phone's strip.
  const rides = [...[...landed].sort((left, right) => left.time - right.time || left.market - right.market), ...open];
  const staked = open.reduce((sum, bet) => sum + bet.higher + bet.lower, 0n);
  const next = open[0];

  return (
    <main className="page">
      <div className="cols">
        <div className="stack">
          <Tick house={house} />
          {next ? null : landed.length > 0 ? <LastLanded house={house} bet={landed[0]!} /> : null}
          {next ? (
            <a className="next" href="#/you">
              <Sides bet={next} short />
              <span>
                Next result: {nameOf(house.config.markets[next.market]!)}
                {next.higher > 0n && next.lower > 0n ? "" : ` ${shortDollars(next.higher + next.lower)}`}
              </span>
              <span className="eta">{countdown(next.time + 2 * house.step - now)}</span>
              <span className="more">{open.length} in play →</span>
            </a>
          ) : null}
          <Stake house={house} stake={stake} setStake={setStake} />
          <section className="markets">
            {house.config.markets.map((market, index) => (
              <MarketCard key={market} house={house} market={index} stake={stake} choose={choose} />
            ))}
          </section>
          <LastResult house={house} />
        </div>

        <aside className="stack">
          <section className="panel" id="in-play">
            <div className="panel-head">
              <h2 className="title">{open.length === 0 && rides.length > 0 ? "Your last results" : "In play"}</h2>
              <span className="label">
                {rides.length === 0
                  ? "No bets yet"
                  : [open.length > 0 ? `${open.length} in play · ${dollars(staked)}` : "", landed.length > 0 ? `${landed.length} settled` : ""].filter(Boolean).join(" · ")}
              </span>
            </div>
            {rides.length === 0 ? (
              <EmptyRides house={house} now={now} />
            ) : (
              <ol className="track">
                {rides.map((bet) => (
                  <Ride key={`${bet.time}-${bet.market}`} bet={bet} context={rideContext(house, now, bet.time)} />
                ))}
              </ol>
            )}
          </section>
          <HouseCard house={house} />
        </aside>
      </div>
    </main>
  );
}

/** On a phone, the strip at the top once the next result is in: the newest settled bet, net, leading to its ride. */
function LastLanded({ house, bet }: { house: House; bet: RideBet }) {
  const back = bet.paid?.back ?? 0n;
  const stake = bet.higher + bet.lower;
  return (
    <a
      className="next"
      href="#/"
      onClick={(event) => {
        event.preventDefault();
        scrollToId("in-play");
      }}
    >
      <Sides bet={bet} short />
      <span>Result: {nameOf(house.config.markets[bet.market]!)}</span>
      <span className={`eta${back > stake ? " money" : ""}`}>{net(back - stake)}</span>
    </a>
  );
}

function EmptyRides({ house, now }: { house: House; now: number }) {
  const close = openTime(now, house.step);
  return (
    <div className="empty">
      <div className="cells ghost">
        <span className="cell">
          <span className="k">Bets</span>
          <span className="v faint">{clock(close)}</span>
        </span>
        <span className="cell">
          <span className="k">Start</span>
          <span className="v faint">{clock(close + house.step)}</span>
        </span>
        <span className="cell">
          <span className="k">Final</span>
          <span className="v faint">{clock(close + 2 * house.step)}</span>
        </span>
      </div>
      <p className="small muted">
        Your bets show here, each with its three blocks: bets close, start price, final price.
        {house.needsFingerprint ? " The first one asks for a second fingerprint, once." : ""}
      </p>
    </div>
  );
}

export function Stake({ house, stake, setStake, bare }: { house: House; stake: bigint; setStake: (stake: bigint) => void; bare?: boolean }) {
  const balance = house.me?.account.balance;
  const max = house.config.max_bet / DOLLAR;
  const win = payoutOf(stake * DOLLAR, house.config);
  return (
    <section className="stake">
      {bare ? null : <span className="label">Stake</span>}
      {STAKES.filter((one) => one <= max).map((one) => {
        const off = balance !== undefined && one * DOLLAR > balance;
        return (
          <button key={String(one)} type="button" className={`chip${one === stake ? " on" : ""}${off ? " off" : ""}`} onClick={() => setStake(one)}>
            ${String(one)}
          </button>
        );
      })}
      {bare ? null : (
        <p className="wins">
          A win on ${String(stake)} pays <b>{dollars(win)}</b>: {(Number(house.config.terms.payout_bps) / 10_000).toFixed(2)} times the stake.
        </p>
      )}
    </section>
  );
}

/** The two bet buttons of a market, or a side closed at its part of the cap. */
export function BetButtons({ house, market, stake, choose, tall }: { house: House; market: number; stake: bigint; choose: (market: number, side: Side) => void; tall?: boolean }) {
  const now = useNow(house.now, 1000);
  const time = openTime(now, house.step);
  const entry = house.times.get(time);
  const cap = capOf(entry, house.state);
  const round = entry?.rounds[market];
  const amount = stake * DOLLAR;
  const times = (Number(house.config.terms.payout_bps) / 10_000).toFixed(2);
  const under = tall ? `$${String(stake)} pays ${dollars(payoutOf(amount, house.config))} on a win` : `×${times}`;
  const paused = house.config.paused;
  const button = (side: Side) => {
    const name = side === Side.Higher ? "Higher" : "Lower";
    const other = side === Side.Higher ? "Lower" : "Higher";
    const room = roomFor(side, round, cap, house.config);
    if (paused) {
      return (
        <span className={`bet full${tall ? " tall" : ""}`}>
          <b>New bets are paused</b>
          <span>Bets in play still settle</span>
        </span>
      );
    }
    if (room < amount) {
      return (
        <span className={`bet full${tall ? " tall" : ""}`}>
          <b>{room < house.config.terms.min_bet ? `${name} is full` : `${name} takes ${shortDollars(room - (room % 1_000_000n))} more`}</b>
          <span>Reopens as {other} fills</span>
        </span>
      );
    }
    return (
      <button type="button" className={`bet ${side === Side.Higher ? "higher" : "lower"}${tall ? " tall" : ""}`} onClick={() => choose(market, side)}>
        <span>{side === Side.Higher ? "↑ Higher" : "↓ Lower"}</span>
        <small>{under}</small>
      </button>
    );
  };
  return (
    <div className="bets">
      {button(Side.Higher)}
      {button(Side.Lower)}
    </div>
  );
}

function MarketCard({ house, market, stake, choose }: { house: House; market: number; stake: bigint; choose: (market: number, side: Side) => void }) {
  const now = useNow(house.now, 1000);
  const name = house.config.markets[market]!;
  const records = house.records.get(name);
  const last = records?.at(-1);
  const arrived = useArrived(last?.timestamp);
  return (
    <article className="market">
      <a className="market-head" href={`#/market/${name}`}>
        <span className="ticker">{name}</span>
        <div>
          <p className="name">{nameOf(name)}</p>
          <p className="label">Last average</p>
        </div>
        <span className="go">→</span>
      </a>
      <div className="price">
        <p key={last?.timestamp} className={`figure${arrived ? " arrive" : ""}`}>
          {last ? price(last.price, name) : "…"}
        </p>
        <p className="small faint">{last ? `${clock(last.timestamp - house.step)} to ${clock(last.timestamp)}` : "Reading the oracle"}</p>
      </div>
      <Steps records={records} now={now} step={house.step} blocks={12} future={1} />
      <BetButtons house={house} market={market} stake={stake} choose={choose} />
    </article>
  );
}

/**
 * Who staked a settled time and what the house won or lost on it. Stakes of the demo accounts run by Nova are named,
 * read from the time's payments: until then nothing is said of the stakes nor of the house, and `named` is false.
 */
function stakeWords(house: House, time: number, staked: bigint, result: bigint): { text: string; named: boolean } {
  if (staked === 0n) return { text: "Nobody bet on it.", named: true };
  const split = house.lastStakes?.time === time ? house.lastStakes : null;
  if (!split) return { text: "Reading who staked this round.", named: false };
  return { text: splitWords(staked, split, result), named: true };
}

function splitWords(staked: bigint, split: NonNullable<House["lastStakes"]>, result: bigint): string {
  const outcome = result > 0n ? `The house won ${dollars(result)}.` : result < 0n ? `The house lost ${dollars(-result)}.` : "The house neither won nor lost.";
  if (!split.complete) return `${dollars(staked)} staked, demo accounts included. ${outcome}`;
  if (split.demo === 0n) return `${dollars(staked)} staked. ${outcome}`;
  if (split.demo === staked) return `Demo accounts run by Nova staked ${dollars(staked)}. ${outcome}`;
  return `${dollars(staked)} staked, ${dollars(split.demo)} of it by demo accounts. ${outcome}`;
}

/** A settled market's outcome as a tag; the arrow alone on a phone. */
function OutcomeTag({ outcome, why }: { outcome: Outcome; why: string }) {
  if (outcome === Outcome.Higher || outcome === Outcome.Lower) {
    const side = outcome === Outcome.Higher ? Side.Higher : Side.Lower;
    return (
      <>
        <span className="hide-phone">
          <SideTag side={side} />
        </span>
        <span className="hide-desk">
          <SideTag side={side} short />
        </span>
      </>
    );
  }
  return <span className="tag plain">Stakes back · {why}</span>;
}

/** The last time settled, all three markets, who staked it and what the house won or lost, with its transaction. */
export function LastResult({ house, panel }: { house: House; panel?: boolean }) {
  const latest = latestSettled(house);
  const arrived = useArrived(latest ?? undefined);
  if (latest === null) return null;
  return <LastRound key={latest} house={house} latest={latest} panel={panel} arrived={arrived} />;
}

/** One settled time, keyed by it: a newer one settled while the page is open fades in once. */
function LastRound({ house, latest, panel, arrived }: { house: House; latest: number; panel?: boolean; arrived: boolean }) {
  const fade = arrived ? "arrive" : undefined;
  const entry = house.times.get(latest)!;
  const settlement = house.settlements.get(latest);
  const staked = entry.rounds.reduce((sum, round) => sum + round.higher + round.lower, 0n);
  const words = stakeWords(house, latest, staked, entry.house_result);
  const why = (index: number) => refundReason(entry.rounds[index]!.start_price, entry.rounds[index]!.final_price, house.config);
  const outcomeOf = (index: number) => {
    const round = entry.rounds[index]!;
    if (round.outcome === Outcome.Higher) return <span className="up">Higher</span>;
    if (round.outcome === Outcome.Lower) return <span className="down">Lower</span>;
    return <span>{why(index)}, stakes returned</span>;
  };
  // The link comes with the words that name who staked, never before them.
  const link =
    words.named && settlement && house.network.explorerUrl ? (
      <a href={`${house.network.explorerUrl}/tx/${settlement.hash}`} target="_blank" rel="noreferrer">
        See the settlement ↗
      </a>
    ) : null;
  if (panel) {
    return (
      <section className="panel last-round">
        <div className="panel-head">
          <h2 className="title">The last round settled</h2>
          <span className="label">
            Round of {clock(latest)} · result {clock(latest + 2 * house.step)}
          </span>
        </div>
        <ul className="last-markets">
          {entry.rounds.map((round, index) => {
            const market = house.config.markets[index]!;
            return (
              <li key={market} className={fade}>
                <span className="what">{nameOf(market)}</span>
                <OutcomeTag outcome={round.outcome} why={why(index)} />
                <span className="prices mono">
                  {round.start_price > 0n && round.final_price > 0n ? `${price(round.start_price, market)} → ${price(round.final_price, market)}` : "no price"}
                </span>
              </li>
            );
          })}
        </ul>
        <p className="small rule-top" style={{ marginTop: 16 }}>
          {words.text} {link}
        </p>
      </section>
    );
  }
  return (
    <p className={`small muted rule-top${arrived ? " arrive" : ""}`}>
      Last result at {clock(latest + 2 * house.step)}, round of {clock(latest)}:{" "}
      {entry.rounds.map((_, index) => (
        <span key={index}>
          {index > 0 ? ", " : ""}
          {nameOf(house.config.markets[index]!)} {outcomeOf(index)}
        </span>
      ))}
      . {words.text} {link}
    </p>
  );
}

export function HouseCard({ house }: { house: House }) {
  const { state } = house;
  const latest = latestSettled(house);
  const day = latest === null ? null : houseOver(house.times, latest + house.step - 24 * 3600, latest + house.step, house.step);
  const before = day ? (day.valueBefore ?? (Number(state.totals.started) >= (latest ?? 0) - 24 * 3600 ? VALUE_ONE : undefined)) : undefined;
  return (
    <section className="panel house-card">
      <div className="panel-head">
        <h2 className="title">The house</h2>
        <span className="label">Open to everyone</span>
      </div>
      <p className="figure">{dollars(state.house.money)}</p>
      <p className="small faint" style={{ marginTop: 6 }}>
        Test dollars. Seeded by Nova with {shortDollars(state.totals.seeded)}.
      </p>
      <dl className="kv" style={{ margin: "18px 0" }}>
        {house.now() - Number(state.totals.started) >= DAY ? (
          <>
            <dt>Last 24 hours</dt>
            <dd className={day && day.result > 0n ? "money" : undefined}>
              {day ? net(day.result) : "$0.00"}
              {before !== undefined ? ` · ${percent(changeSince(state, before))}` : ""}
            </dd>
          </>
        ) : null}
        <dt>Worst drop since start</dt>
        <dd>{percent(-Number(state.totals.worst_drop_ppm) / 1e6)}</dd>
        <ResultRows house={house} />
      </dl>
      <div className="notice">
        <div>
          <b>The house can lose.</b>
          <p>Every bet is against it. It pays winners from its own balance.</p>
        </div>
      </div>
      <p style={{ marginTop: 16 }}>
        <a className="secondary" href="#/house">
          Be the house →
        </a>
      </p>
    </section>
  );
}

/** The house's result since the start and its two parts, each named by what the house did: won from, or paid to. */
export function ResultRows({ house }: { house: House }) {
  const parts = resultParts(house.state.totals);
  return (
    <>
      <dt>Result since start</dt>
      <dd>{net(parts.total)}</dd>
      <dt className="sub">{parts.demo < 0n ? "Paid to demo accounts run by Nova" : "Won from demo accounts run by Nova"}</dt>
      <dd className="sub">{net(parts.demo)}</dd>
      <dt className="sub">{parts.others < 0n ? "Paid to everyone else" : "Won from everyone else"}</dt>
      <dd className="sub">{net(parts.others)}</dd>
    </>
  );
}

export function latestSettled(house: House): number | null {
  let latest: number | null = null;
  for (const [time, entry] of house.times) if (entry.settled_at !== 0n && (latest === null || time > latest)) latest = time;
  return latest;
}

/** What a visitor sees: the sentence, the account in one fingerprint, and the three markets already live. */
export function Welcome({ house, stake, choose }: BetProps) {
  const now = useNow(house.now);
  const close = openTime(now, house.step);
  const times = (Number(house.config.terms.payout_bps) / 10_000).toFixed(2);
  return (
    <main className="page">
      <section className="welcome">
        <div className="welcome-text">
          <p className="label">Bitcoin · Solana · Stellar</p>
          <h1 className="display welcome-h1">
            Everyone bets against the house.
            <br />
            <span className="faint">Here, you can be the house.</span>
          </h1>
          <p className="muted lead-house">
            Bet in one tap that a price ends higher or lower {duration(2 * house.step)} later. Or put test dollars in the house, and take the other side of every bet.
          </p>
          <div className="welcome-cta">
            <button type="button" className="primary" onClick={() => void house.create()}>
              Create an account with your fingerprint
            </button>
            <p className="small faint">
              {String(house.config.terms.welcome / DOLLAR)} test dollars to start. No wallet, no seed phrase, no fee. Test dollars are worth nothing.
            </p>
            <button type="button" className="link small" onClick={() => void house.recover()}>
              I already have an account
            </button>
          </div>
        </div>
        <div className="panel welcome-how">
          <div className="panel-head">
            <h2 className="title">How one bet runs</h2>
            <span className="label">{betweenShort(2 * house.step, 3 * house.step)}</span>
          </div>
          <ol className="how">
            <li>
              <span className="block lit" />
              <div>
                <b>You bet before the round closes</b>
                <p>
                  Higher or Lower, from {shortDollars(house.config.terms.min_bet)} to {shortDollars(house.config.max_bet)}. A win pays {times} times the stake.
                </p>
              </div>
              <span className="mono t">{clock(close)}</span>
            </li>
            <li>
              <span className="block" />
              <div>
                <b>The start price forms</b>
                <p>
                  The oracle's average of the next {duration(house.step)}, {oracleWords(house.network).across}.
                </p>
              </div>
              <span className="mono t">{clock(close + house.step)}</span>
            </li>
            <li>
              <span className="block" />
              <div>
                <b>The final price forms, and the round settles</b>
                <p>
                  Above the start, Higher wins. Equal{moveLimit(house.config) ? `, or a move past ${moveLimit(house.config)}` : ""}, every stake comes back.
                </p>
              </div>
              <span className="mono t">{clock(close + 2 * house.step)}</span>
            </li>
          </ol>
          <p className="small faint rule-top" style={{ marginTop: 14 }}>
            Both prices are written on Stellar by {oracleWords(house.network).name}. Nobody, not even us, picks the moment.
          </p>
        </div>
      </section>

      <LastResult house={house} panel />

      <section className="welcome-markets">
        <div className="panel-head">
          <h2 className="title">
            The round of {clock(close)} closes in <span className="mono">{countdown(close - now)}</span>
          </h2>
          <span className="label hide-phone">One clock for three markets</span>
        </div>
        <section className="markets">
          {house.config.markets.map((market, index) => (
            <MarketCard key={market} house={house} market={index} stake={stake} choose={choose} />
          ))}
        </section>
      </section>

      <div className="notice strong" style={{ marginTop: 28 }}>
        <div>
          <b>The house can lose.</b>
          <p>
            The house is open to everyone. It pays winners from its own balance, so a depositor can end with less than they put in.{" "}
            <a href="#/house">See the house →</a>
          </p>
        </div>
      </div>
    </main>
  );
}

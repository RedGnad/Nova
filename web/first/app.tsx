import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  DOLLAR,
  openRound,
  Outcome,
  type PaidBet,
  payoutOf,
  resultAt,
  type Round,
  roomFor,
  type Settlement,
  Side,
  startPriceAt,
} from "../../lib/nova.js";
import { clock, countdown, dollars, price, shortDollars } from "./format.js";
import { type Scene, sceneOf, Steps, usePastSteps } from "./horizon.js";
import { type Nova, type Running, useNova } from "./use-nova.js";

/** A person with no one-tap key yet needs about 21 s: no round that closes sooner is offered to them. */
const FIRST_BET_SECONDS = 30;
const AMOUNTS = [1, 5, 10, 25, 50];
const RESULT_SHOWN_MS = 15_000;

export function App() {
  return <Stage {...useNova()} />;
}

export function Stage({ nova, running, error }: { nova: Nova | null; running: Running | null; error: string | null }) {
  useTick();
  if (nova) return <Game nova={nova} running={running} error={error} />;
  return (
    <main className="stage" data-horizon="loading">
      <section className="half sky" />
      <section className="half night" />
      <div className="loading">
        <p className="word">Nova</p>
        {running && <Wait running={running} />}
        {error && <p role="alert">{error}</p>}
      </div>
    </main>
  );
}

function Game({ nova, running, error }: { nova: Nova; running: Running | null; error: string | null }) {
  const { config, step, rounds, view } = nova;
  const [wanted, setWanted] = useState(10);
  const [picked, setPicked] = useState<number | null>(null);
  const [result, closeResult] = useNewResult(nova);
  const past = usePastSteps();

  const now = nova.now();
  const open = openRound(now, step);
  const bets = view?.bets ?? [];
  const round = result?.bet.round ?? (bets.some((bet) => Number(bet.round) === picked) ? picked! : open);
  const own = bets.find((bet) => Number(bet.round) === round);
  const taking = round === open && !result;

  const prices = new Map(nova.prices);
  if (result && result.entry.start_price > 0n && result.entry.final_price > 0n) {
    prices.set(startPriceAt(round, step), result.entry.start_price);
    prices.set(resultAt(round, step), result.entry.final_price);
  }
  const scene = sceneOf(round, step, prices, past);

  const amounts = AMOUNTS.filter((amount) => BigInt(amount) * DOLLAR <= config.max_bet);
  const affordable = amounts.filter((amount) => view !== null && BigInt(amount) * DOLLAR <= view.balance);
  const amount = affordable.includes(wanted) ? wanted : affordable.at(-1);
  const stake = BigInt(amount ?? 0) * DOLLAR;

  const tooLate = nova.needsFingerprint && open - now < Math.min(FIRST_BET_SECONDS, step * 0.4);
  const canBet = taking && nova.address !== null && amount !== undefined && !running && !tooLate && !config.paused;

  const half = (side: Side) => {
    const name = side === Side.Higher ? "Higher" : "Lower";
    const full = taking && nova.address !== null && stake > roomFor(side, rounds.get(open), config);
    const staked = own ? (side === Side.Higher ? own.higher : own.lower) : 0n;
    return (
      <section className={side === Side.Higher ? "half sky" : "half night"}>
        {!result && (
          <button
            className="tap"
            disabled={!canBet || full}
            aria-label={`Bet ${shortDollars(stake)} on ${name}, a win pays ${shortDollars(payoutOf(stake, config))}`}
            onClick={() => nova.bet(open, side, stake)}
          />
        )}
        <div className="side">
          {result ? (
            side === winningHalf(result.entry) && <ResultText nova={nova} result={result} close={closeResult} />
          ) : (
            <>
              <p className="word">{name}</p>
              {full && <p>Full for this round, until somebody bets on the other side.</p>}
            </>
          )}
        </div>
        {!result && <Waiting nova={nova} side={side} now={now} shown={round} pick={setPicked} />}
        <div className="chart">
          <Steps scene={scene} side={side} round={round} step={step} stake={staked > 0n ? shortDollars(staked) : null} />
          {side === Side.Lower && !result && <Clocks nova={nova} scene={scene} round={round} now={now} />}
        </div>
      </section>
    );
  };

  return (
    <main className="stage" data-horizon={result ? horizonOf(result.entry) : "even"} data-open={canBet || undefined}>
      {half(Side.Higher)}
      {half(Side.Lower)}
      <div className={scene.startKnown ? "line" : "line unknown"} aria-hidden="true" />
      {!result && (
        <div className="track" aria-hidden="true">
          <i className="now" style={{ left: `${Math.min(100, scene.x(now))}%` }} />
        </div>
      )}

      <header>
        <p className="brand">Nova</p>
        <h1>Will bitcoin be higher or lower?</h1>
        <p className="balance">
          {view && <strong>{dollars(view.balance)}</strong>}
          <span>
            Test dollars, {nova.network.label}
            {nova.network.madeUpPrices && ". Made-up prices"}
          </span>
        </p>
      </header>

      {!result && nova.lastSettled && <LastRound nova={nova} last={nova.lastSettled} now={now} />}

      {!result && (
        <div className="controls">
          <Controls
            nova={nova}
            running={running}
            taking={taking}
            back={() => setPicked(null)}
            amounts={amounts}
            affordable={affordable}
            amount={amount}
            choose={setWanted}
          />
          <p className="note" role={error ? "alert" : undefined}>
            {error ?? noteOf(nova, { running, taking, tooLate, stake, left: open - now, round, now })}
          </p>
        </div>
      )}

      <footer>
        <details>
          <summary>How it works</summary>
          <div className="panel">
            <p>
              You bet that the second price of a round will be higher or lower than the first. Each price is the average of{" "}
              {duration(step)} of trading, written on Stellar by{" "}
              {nova.network.madeUpPrices ? "a stand-in for the oracle: on this local network it is made up" : "the Reflector oracle"}.
            </p>
            <p>
              Bets close before the first price starts to form. A win pays {Number(config.terms.payout_bps) / 10_000} times the
              stake. Equal prices, or no price at all, give the stake back.
            </p>
            <p>
              The other side of every bet is a pool that we fund. These are test dollars: they are worth nothing and cannot be
              taken out.
            </p>
          </div>
        </details>
        {nova.paid && nova.paid.length > 0 && (
          <details>
            <summary>Your results</summary>
            <div className="panel">
              {nova.paid.map((bet) => (
                <PastResult key={`${bet.round}-${bet.hash}`} nova={nova} bet={bet} />
              ))}
            </div>
          </details>
        )}
      </footer>
    </main>
  );
}

// ---- The controls on the horizon ----

function Controls(props: {
  nova: Nova;
  running: Running | null;
  taking: boolean;
  back: () => void;
  amounts: number[];
  affordable: number[];
  amount: number | undefined;
  choose: (amount: number) => void;
}) {
  const { nova, running } = props;
  if (running) return <Wait running={running} />;
  if (!nova.address) {
    return (
      <div className="bar">
        <button className="strong" onClick={nova.create}>Create my account with a fingerprint</button>
        {!nova.network.madeUpPrices && <button onClick={nova.recover}>I already have one</button>}
      </div>
    );
  }
  if (!props.taking) {
    return (
      <div className="bar">
        <button className="strong" onClick={props.back}>Back to the open round</button>
      </div>
    );
  }
  return (
    <fieldset className="bar">
      <legend>Your bet</legend>
      {props.amounts.map((amount) => (
        <label key={amount}>
          <input
            type="radio"
            name="amount"
            checked={amount === props.amount}
            disabled={!props.affordable.includes(amount)}
            onChange={() => props.choose(amount)}
          />
          <span>${amount}</span>
        </label>
      ))}
    </fieldset>
  );
}

function noteOf(
  nova: Nova,
  at: { running: Running | null; taking: boolean; tooLate: boolean; stake: bigint; left: number; round: number; now: number },
): string {
  if (!nova.address) return `You start with ${shortDollars(nova.config.terms.welcome)} in test dollars. No wallet, no sign-up.`;
  if (!at.taking) return `Your round of ${clock(at.round)}.`;
  if (nova.config.paused) return "New bets are paused. Bets already placed are still settled.";
  if (!nova.view) return "Reading your balance.";
  if (at.stake === 0n) return "Your balance is too low for a bet.";
  if (at.tooLate && !at.running) return `This round closes too soon for a first bet. The next one opens in ${countdown(at.left)}.`;
  if (nova.needsFingerprint) return "This bet asks for your fingerprint, so that your next bets need no fingerprint, for 7 days.";
  if (at.running) return "";
  return `Tap a side. ${shortDollars(at.stake)} wins ${shortDollars(payoutOf(at.stake, nova.config))}.`;
}

function Wait({ running }: { running: Running }) {
  return (
    <p className="bar wait" role="status">
      {running.step} <b aria-hidden="true">{Math.floor((Date.now() - running.since) / 1000)} s</b>
    </p>
  );
}

// ---- The rounds in play ----

/** The three clocks of a round, under the moments they count down to. */
function Clocks({ nova, scene, round, now }: { nova: Nova; scene: Scene; round: number; now: number }) {
  const start = startPriceAt(round, nova.step);
  const result = resultAt(round, nova.step);
  const startPrice = nova.prices.get(start);
  const clocks: [string, number, ReactNode][] = [
    ["Bets close", round, now < round ? countdown(round - now) : "closed"],
    ["Start price", start, startPrice ? price(startPrice) : now < start ? countdown(start - now) : `late ${countdown(now - start)}`],
    ["Result", result, now < result ? countdown(result - now) : `settling ${countdown(now - result)}`],
  ];
  return clocks.map(([name, at, value]) => (
    <p key={name} className="tick" style={{ right: `${100 - scene.x(at)}%` }}>
      <span>{name}</span>
      <b>{value}</b>
      <span>{clock(at)}</span>
    </p>
  ));
}

/** The player's bets on one side that wait for a result. Tapping one shows its round. */
function Waiting({ nova, side, now, shown, pick }: { nova: Nova; side: Side; now: number; shown: number; pick: (round: number) => void }) {
  const bets = (nova.view?.bets ?? [])
    .map((bet) => ({ round: Number(bet.round), stake: side === Side.Higher ? bet.higher : bet.lower }))
    .filter(({ stake }) => stake > 0n);
  if (bets.length === 0) return null;
  return (
    <ul className="waiting">
      {bets.map(({ round, stake }) => {
        const result = resultAt(round, nova.step);
        return (
          <li key={round}>
            <button aria-pressed={round === shown} onClick={() => pick(round)}>
              {shortDollars(stake)}<span> to win {shortDollars(payoutOf(stake, nova.config))}</span>
              <b>{now < result ? countdown(result - now) : `settling ${countdown(now - result)}`}</b>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

// ---- Results ----

interface Result {
  bet: PaidBet;
  entry: Round;
}

/** The result that has just arrived, for a moment or until it is closed. */
function useNewResult(nova: Nova): [Result | null, () => void] {
  const seen = useRef<Set<string> | null>(null);
  const [bet, setBet] = useState<PaidBet | null>(null);
  useEffect(() => {
    if (!nova.paid) return;
    const names = nova.paid.map((paid) => `${paid.round}-${paid.hash}`);
    const fresh = seen.current && nova.paid.find((_, index) => !seen.current!.has(names[index]!));
    seen.current = new Set(names);
    if (fresh) setBet(fresh);
  }, [nova.paid]);
  useEffect(() => {
    if (!bet) return;
    const timer = setTimeout(() => setBet(null), RESULT_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [bet]);
  const entry = bet && nova.rounds.get(bet.round);
  return [bet && entry ? { bet, entry } : null, () => setBet(null)];
}

/** The latest round anybody played, so that a visitor sees a settlement before waiting for one of their own. */
function LastRound({ nova, last, now }: { nova: Nova; last: Settlement; now: number }) {
  const at = resultAt(last.round, nova.step);
  const sameDay = new Date(at * 1000).toDateString() === new Date(now * 1000).toDateString();
  const day = new Date(at * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  const prices =
    last.start_price === 0n || last.final_price === 0n
      ? "the oracle had no price"
      : `${price(last.start_price)} to ${price(last.final_price)}`;
  return (
    <p className="last-round">
      Last settled round, result {sameDay ? "at" : `on ${day} at`} {clock(at)}: <b>{outcomeText(last)}</b>, {prices}.{" "}
      <SettlementLink nova={nova} hash={last.hash} />
    </p>
  );
}

const horizonOf = (entry: Round) =>
  entry.outcome === Outcome.Higher ? "higher" : entry.outcome === Outcome.Lower ? "lower" : "refunded";
const winningHalf = (entry: Round) => (entry.outcome === Outcome.Lower ? Side.Lower : Side.Higher);

function outcomeText(entry: Pick<Round, "outcome">): string {
  if (entry.outcome === Outcome.Higher) return "Higher";
  if (entry.outcome === Outcome.Lower) return "Lower";
  return "Refunded";
}

function ResultText({ nova, result: { bet, entry }, close }: { nova: Nova; result: Result; close: () => void }) {
  return (
    <div className="result" role="status">
      <p className="word">{outcomeText(entry)}</p>
      <p className="gain">
        You bet {shortDollars(bet.stake)} and get {bet.amount > 0n ? <mark>{dollars(bet.amount)}</mark> : "nothing"}
      </p>
      <p>{pricesText(entry)}</p>
      <p className="bar">
        <button className="strong" onClick={close}>Back to the open round</button>
        <SettlementLink nova={nova} hash={bet.hash} />
      </p>
    </div>
  );
}

function pricesText(entry: Round): string {
  if (entry.start_price === 0n || entry.final_price === 0n) return "The oracle has no price for this round.";
  return `From ${price(entry.start_price)} to ${price(entry.final_price)}`;
}

function PastResult({ nova, bet }: { nova: Nova; bet: PaidBet }) {
  const entry = nova.rounds.get(bet.round);
  return (
    <p>
      <b>{clock(bet.round)}</b> Bet {shortDollars(bet.stake)}, got {shortDollars(bet.amount)}.{" "}
      {entry && `${outcomeText(entry)}. ${pricesText(entry)} `}
      <SettlementLink nova={nova} hash={bet.hash} />
    </p>
  );
}

function SettlementLink({ nova, hash }: { nova: Nova; hash: string }) {
  if (!nova.network.explorerUrl) return null;
  return <a href={`${nova.network.explorerUrl}/tx/${hash}`} target="_blank" rel="noreferrer">See the settlement</a>;
}

// ---- Time ----

/** Redraws every quarter of a second, for the clocks. */
function useTick() {
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((count) => count + 1), 250);
    return () => clearInterval(timer);
  }, []);
}

const duration = (seconds: number) => (seconds >= 60 ? `${seconds / 60} minutes` : `${seconds} seconds`);

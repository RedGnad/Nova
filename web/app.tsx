import { useEffect, useState } from "react";
import { DOLLAR, openRound, Outcome, payoutOf, resultAt, roomFor, Side, startPriceAt } from "../lib/nova.js";
import { type Nova, type Running, useNova } from "./use-nova.js";

/** A person with no one-tap key yet needs about 21 s: no round that closes sooner is offered to them. */
const FIRST_BET_SECONDS = 30;

export function App() {
  const { nova, running, error } = useNova();
  useTick();
  return (
    <main style={{ maxWidth: 560, margin: "2rem auto", fontFamily: "system-ui", lineHeight: 1.5 }}>
      <h1>Nova</h1>
      {nova && <Game nova={nova} />}
      {running && <Wait running={running} />}
      {error && <p role="alert">{error}</p>}
    </main>
  );
}

function Game({ nova }: { nova: Nova }) {
  const [amount, setAmount] = useState(10);
  const { config, step, rounds, prices, view } = nova;
  const now = nova.now();
  const round = openRound(now, step);
  const stake = BigInt(Math.round(amount * 100)) * (DOLLAR / 100n);
  const busy = nova.running !== null;
  const firstBetMargin = Math.min(FIRST_BET_SECONDS, step * 0.4);
  const tooLate = nova.needsFingerprint && round - now < firstBetMargin;

  return (
    <>
      <p>
        {nova.network.label}. Test dollars only, they are worth nothing.
        {nova.network.madeUpPrices && " The prices here are made up."}
      </p>
      {!nova.address ? (
        <p>
          <button disabled={busy} onClick={nova.create}>Create my account with a fingerprint</button>{" "}
          {!nova.network.madeUpPrices && <button disabled={busy} onClick={nova.recover}>I already have one</button>}
        </p>
      ) : (
        <p>Balance: <strong>{dollars(view?.balance)}</strong></p>
      )}

      <h2>Will bitcoin be higher or lower?</h2>
      <ul>
        <li>Bets close at {clock(round)}, in {countdown(round - now)}</li>
        <li>Start price at {clock(startPriceAt(round, step))}</li>
        <li>Result at {clock(resultAt(round, step))}</li>
      </ul>
      {nova.address && (
        <>
          <p>
            <label>
              Amount{" "}
              <input type="number" min={1} max={Number(config.max_bet / DOLLAR)} value={amount} onChange={(event) => setAmount(Number(event.target.value))} />
            </label>{" "}
            A win pays {dollars(payoutOf(stake, config))}.
          </p>
          <p>
            {([["Higher", Side.Higher], ["Lower", Side.Lower]] as const).map(([name, side]) => (
              <button
                key={name}
                disabled={busy || tooLate || config.paused || !view || stake > view.balance || stake > roomFor(side, rounds.get(round), config)}
                onClick={() => nova.bet(round, side, stake)}
              >
                {name}
              </button>
            ))}
          </p>
          {tooLate && <p>This round closes too soon for a first bet. The next one opens in {countdown(round - now)}.</p>}
          {nova.needsFingerprint && !tooLate && (
            <p>This bet asks for your fingerprint, so that your next bets need no fingerprint, for 7 days.</p>
          )}
        </>
      )}

      {view && view.bets.length > 0 && <h2>Waiting for a result</h2>}
      {view?.bets.map((bet) => {
        const name = Number(bet.round);
        const start = prices.get(startPriceAt(name, step));
        const settled = (rounds.get(name)?.outcome ?? Outcome.Open) !== Outcome.Open;
        return (
          <p key={name}>
            {bet.higher > 0n && `${dollars(bet.higher)} on Higher. `}
            {bet.lower > 0n && `${dollars(bet.lower)} on Lower. `}
            Start price: {start ? price(start) : `at ${clock(startPriceAt(name, step))}`}. Result:{" "}
            {settled ? "being paid" : now < resultAt(name, step) ? `in ${countdown(resultAt(name, step) - now)}` : `settling for ${countdown(now - resultAt(name, step))}`}.
          </p>
        );
      })}

      {nova.paid.length > 0 && <h2>Results</h2>}
      {nova.paid.map((bet) => (
        <p key={`${bet.round}-${bet.hash}`}>
          {clock(bet.round)}: bet {dollars(bet.stake)}, received {dollars(bet.amount)}.{" "}
          {nova.network.explorerUrl && <a href={`${nova.network.explorerUrl}/tx/${bet.hash}`}>Settlement</a>}
        </p>
      ))}
    </>
  );
}

function Wait({ running }: { running: Running }) {
  return <p role="status">{running.step}, {Math.floor((Date.now() - running.since) / 1000)} s</p>;
}

/** Redraws every quarter of a second, for the clocks. */
function useTick() {
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((count) => count + 1), 250);
    return () => clearInterval(timer);
  }, []);
}

const dollars = (units: bigint | undefined) => (units === undefined ? "..." : `$${(Number(units) / Number(DOLLAR)).toFixed(2)}`);
const price = (units: bigint) => `$${(Number(units / 10n ** 10n) / 10_000).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
const clock = (seconds: number) => new Date(seconds * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const countdown = (seconds: number) => {
  const left = Math.max(0, Math.floor(seconds));
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
};

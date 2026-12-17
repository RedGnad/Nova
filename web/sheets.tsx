/** The sheets a bet opens: the wait while it goes, the second fingerprint once, and the bet placed. */
import { payoutOf, Side } from "../lib/house.js";
import { backOf, Cell, endingOf, Landed, openTime, useNow } from "./blocks.js";
import { clock, countdown, day, dollars, nameOf, shortDollars } from "./format.js";
import type { House, Running } from "./use-house.js";
import { refundCases, refundReason } from "./words.js";

export interface Choice {
  time: number;
  market: number;
  side: Side;
  amount: bigint;
}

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

const SECOND_KEY_DAYS = 7;

export function FirstBetSheet({ house, choice, confirm, cancel }: { house: House; choice: Choice; confirm: () => void; cancel: () => void }) {
  const now = useNow(house.now);
  const market = house.config.markets[choice.market]!;
  const close = choice.time;
  const late = openTime(now, house.step) !== close;
  const until = day(now + SECOND_KEY_DAYS * 24 * 3600);
  return (
    <>
      <div className="scrim" onClick={cancel} />
      <div className="sheet" role="dialog" aria-label="Your first bet">
        <div className="grip" />
        <p className="label">Your first bet</p>
        <h2 className="display sheet-h">One more fingerprint, once</h2>
        <p className="muted" style={{ marginTop: 8 }}>
          So that your next bets need no fingerprint, for {SECOND_KEY_DAYS} days.
        </p>
        <div className="slip">
          <div className="ride-head">
            <span className={`tag ${choice.side === Side.Higher ? "higher" : "lower"}`}>{choice.side === Side.Higher ? "↑ Higher" : "↓ Lower"}</span>
            <span className="what">{nameOf(market)}</span>
            <span className="eta">{dollars(choice.amount)}</span>
          </div>
          <dl className="kv">
            <dt>Round of {clock(close)}</dt>
            <dd>{late ? "closed" : `closes in ${countdown(close - now)}`}</dd>
            <dt>Result</dt>
            <dd>{clock(close + 2 * house.step)}</dd>
            <dt>A win pays</dt>
            <dd>{dollars(payoutOf(choice.amount, house.config))}</dd>
            <dt>{refundCases(house.config)}</dt>
            <dd>{dollars(choice.amount)} back</dd>
          </dl>
        </div>
        {late ? (
          <button type="button" className="primary" onClick={cancel}>
            This round closed: choose again
          </button>
        ) : (
          <button type="button" className="primary" onClick={confirm}>
            Confirm with your fingerprint
          </button>
        )}
        <p className="small faint" style={{ marginTop: 12 }}>
          This makes a key that stays in this browser. It can only act on Nova's contract: bets, deposits and withdrawals, until {until}. It cannot send your test
          dollars out of Nova.
        </p>
      </div>
    </>
  );
}

export function PlacedSheet({ house, placed, close }: { house: House; placed: { choice: Choice; hash: string | null; seconds: number }; close: () => void }) {
  const now = useNow(house.now);
  const { choice } = placed;
  const market = house.config.markets[choice.market]!;
  const shut = choice.time;
  const start = shut + house.step;
  const final = shut + 2 * house.step;
  const open = now < shut;
  const average = house.step % 60 === 0 ? `${house.step / 60} min average` : `${house.step} s average`;
  // Left open, the sheet turns into the result once the round is settled.
  const bet = {
    time: shut,
    market: choice.market,
    higher: choice.side === Side.Higher ? choice.amount : 0n,
    lower: choice.side === Side.Lower ? choice.amount : 0n,
  };
  const entry = house.times.get(shut);
  const ending = endingOf(bet, entry, house.config);
  const back = ending && entry ? backOf(bet, entry.rounds[choice.market]!.outcome, house.config) : 0n;
  const settlement = house.settlements.get(shut);
  const link = settlement && house.network.explorerUrl ? `${house.network.explorerUrl}/tx/${settlement.hash}` : null;
  return (
    <>
      <div className="scrim" onClick={close} />
      <div className="sheet" role="dialog" aria-label="Bet placed">
        <div className="grip" />
        <p className="label">Bet placed · confirmed in {placed.seconds.toFixed(1)} s</p>
        <h2 className="display sheet-h">
          {nameOf(market)}, {choice.side === Side.Higher ? "Higher" : "Lower"}, {shortDollars(choice.amount)}
        </h2>
        <div className="cells big3">
          <Cell state={open ? "now" : "done"} k="Bets close" v={clock(shut)} s={open ? `in ${countdown(shut - now)}` : "closed"} progress={open ? (now - (shut - house.step)) / house.step : undefined} />
          <Cell state={!open && now < start ? "now" : now >= start ? "done" : ""} k="Start price" v={clock(start)} s={average} progress={!open && now < start ? (now - shut) / house.step : undefined} />
          <Cell state={ending ?? (now >= start && now < final ? "now" : now >= final ? "done" : "")} k="Final price" v={clock(final)} s={average} progress={now >= start && now < final ? (now - start) / house.step : undefined} />
        </div>
        {ending ? (
          <Landed
            ending={ending}
            stake={choice.amount}
            back={back}
            link={link}
            why={ending === "back" && entry ? refundReason(entry.rounds[choice.market]!.start_price, entry.rounds[choice.market]!.final_price, house.config) : undefined}
          />
        ) : now >= final ? (
          <p className="wait">
            Being settled on Stellar, for <span className="mono">{countdown(now - final)}</span>. You can close Nova: the round settles without you.
          </p>
        ) : (
          <p className="wait">
            <span className="mono">{countdown(final - now)}</span> until your result. You can close Nova: the round settles without you.
          </p>
        )}
        <dl className="kv rule-top">
          <dt>A win pays</dt>
          <dd>{dollars(payoutOf(choice.amount, house.config))}</dd>
          <dt>{refundCases(house.config)}</dt>
          <dd>{dollars(choice.amount)} back</dd>
          {house.network.explorerUrl && placed.hash ? (
            <>
              <dt>Your bet on {nameOf(market)}</dt>
              <dd>
                <a href={`${house.network.explorerUrl}/tx/${placed.hash}`} target="_blank" rel="noreferrer">
                  see it ↗
                </a>
              </dd>
            </>
          ) : null}
        </dl>
        <div className="sheet-actions">
          <button type="button" className="secondary" onClick={close}>
            Another market
          </button>
          <button type="button" className="primary" onClick={close}>
            Done
          </button>
        </div>
      </div>
    </>
  );
}

/** The house: what it holds and risks, round by round, your share, and a deposit or a withdrawal in one tap. */
import { useState } from "react";
import { DOLLAR, Kind, VALUE_ONE, valueOf, worth } from "../lib/house.js";
import { Bars, Cell, useNow } from "./blocks.js";
import { changeSince, houseOver, pricedAt, resultParts, resultsPerRound, sinceStart } from "./derive.js";
import { clock, countdown, day, dollars, minutes, net, percent, shareValue, shares as shareText } from "./format.js";
import { latestSettled } from "./play.js";
import type { House } from "./use-house.js";
import { between, duration, PATIENCE_STEPS } from "./words.js";

const ROUNDS_DRAWN = 48;
const HOUR = 3600;

export function HouseScreen({ house }: { house: House }) {
  const [mode, setMode] = useState<Mode>("deposit");
  const open = (next: Mode) => {
    setMode(next);
    document.getElementById("request")?.scrollIntoView({ behavior: "smooth", block: "center" });
  };
  const { state, step } = house;
  const value = valueOf(state.house);
  const latest = latestSettled(house);
  const end = (latest ?? Math.floor(house.now() / step) * step) + step;
  const four = houseOver(house.times, end - 4 * HOUR, end, step);
  const dayOver = houseOver(house.times, end - 24 * HOUR, end, step);
  const started = Number(state.totals.started);
  const dayBefore = dayOver.valueBefore ?? (started >= end - 24 * HOUR - step ? VALUE_ONE : undefined);
  const bars = latest === null ? [] : resultsPerRound(house.times, latest, step, ROUNDS_DRAWN);
  const drop = Number(state.totals.worst_drop_ppm) / 1e6;
  const sinceStartRatio = sinceStart(state);
  // Rounds since the contract began, at most four hours of them.
  const firstRound = Math.ceil(started / step) * step;
  const fourRounds = Math.max(0, Math.round((end - Math.max(end - 4 * HOUR, firstRound)) / step));

  return (
    <main className="page with-sticky">
      <div className="cols">
        <div className="stack">
          <section className="hero-house">
            <p className="label">The house · open to everyone</p>
            <h1 className="display house-h1">
              Everyone bets against the house.
              <br />
              <span className="faint">Here, you can be the house.</span>
            </h1>
            <p className="muted lead-house">
              The house takes the other side of every bet on Bitcoin, Solana and Stellar. Put test dollars in it and you take that side too: your share grows when players
              lose, and shrinks when they win.
            </p>
          </section>

          <div className="notice strong">
            <div>
              <b>The house can lose.</b>
              <p>
                In any round, players can win more than they stake. The house pays them from its balance, so from your share. Nothing here is guaranteed.
              </p>
            </div>
          </div>

          <section className="figures even">
            <div>
              <span className="label">House balance</span>
              <span className="figure">{dollars(state.house.money, 0)}</span>
              <span className="small faint">test dollars</span>
            </div>
            <div>
              <span className="label">$100 put in on {day(started)}</span>
              <span className={`figure${value > VALUE_ONE ? " money" : ""}`}>{dollars((100n * DOLLAR * value) / VALUE_ONE)}</span>
              <span className="small faint">
                {percent(sinceStartRatio)} · one share {shareValue(value)}
              </span>
            </div>
            <div>
              <span className="label">Worst drop</span>
              <span className="figure">{percent(-drop, drop > 0 && drop < 1e-4 ? 4 : 2)}</span>
              <span className="small faint">
                {drop > 0 ? `${day(Number(state.totals.worst_from))}, ${minutes(Number(state.totals.worst_from))} to ${minutes(Number(state.totals.worst_to))}` : "none yet"}
              </span>
            </div>
            <div>
              <span className="label">At risk now</span>
              <span className="figure">{dollars(state.house.at_risk)}</span>
              <span className="small faint">at most, on the bets in play</span>
            </div>
          </section>

          <section className="panel">
            <div className="panel-head">
              <h2 className="title">The house, round by round</h2>
              <span className="label">Last 4 hours · {ROUNDS_DRAWN} rounds</span>
            </div>
            <Bars values={bars} />
            <div className="bars-legend">
              <span>
                <i className="sw money-sw" />
                Players lost more than they won: the house gains
              </span>
              <span>
                <i className="sw loss-sw" />
                Players won more: the house pays
              </span>
            </div>
            <dl className="kv rule-top" style={{ marginTop: 18 }}>
              <dt>Last 4 hours</dt>
              <dd className={four.result > 0n ? "money" : undefined}>{net(four.result)}</dd>
              <dt>Last 24 hours</dt>
              <dd className={dayOver.result > 0n ? "money" : undefined}>
                {net(dayOver.result)}
                {dayBefore !== undefined ? ` · ${percent(changeSince(state, dayBefore))}` : ""}
              </dd>
              <dt>Since the start, {day(started)}</dt>
              <dd className={state.totals.house_result > 0n ? "money" : undefined}>
                {net(state.totals.house_result)} · {percent(sinceStartRatio)}
              </dd>
              <dt className="sub">{resultParts(state.totals).demo < 0n ? "Paid to demo accounts run by Nova" : "Won from demo accounts run by Nova"}</dt>
              <dd className="sub">{net(resultParts(state.totals).demo)}</dd>
              <dt className="sub">{resultParts(state.totals).others < 0n ? "Paid to everyone else" : "Won from everyone else"}</dt>
              <dd className="sub">{net(resultParts(state.totals).others)}</dd>
              <dt>Rounds the house lost, last 4 hours</dt>
              <dd>
                {four.lost} of {fourRounds}
              </dd>
            </dl>
          </section>

          <HowItWorks house={house} />
        </div>

        <aside className="stack">
          {house.address ? <YourShare house={house} /> : null}
          <Request house={house} mode={mode} setMode={setMode} />
        </aside>
      </div>
      {house.address ? (
        <div className="stickybet">
          <button type="button" className="bet deposit" onClick={() => open("deposit")}>
            <span>Deposit</span>
            <small>into the house</small>
          </button>
          <button type="button" className="bet withdraw" onClick={() => open("withdraw")}>
            <span>Withdraw</span>
            <small>at the next price</small>
          </button>
        </div>
      ) : null}
    </main>
  );
}

function HowItWorks({ house }: { house: House }) {
  const cap = (Number(house.config.cap_bps) / 100).toFixed(1);
  const times = (Number(house.config.terms.payout_bps) / 10_000).toFixed(2);
  return (
    <section className="panel flat">
      <h2 className="title" style={{ marginBottom: 12 }}>
        How the house works
      </h2>
      <ol className="rules">
        <li>
          <span className="mono">1</span>
          <p>Every bet is against the house. A win pays {times} times the stake from the house; a lost stake stays in it.</p>
        </li>
        <li>
          <span className="mono">2</span>
          <p>
            On all the rounds that close at the same time, the house loses at most {cap}% of its available money, split equally between the three markets. When one side
            reaches its part, it closes until the other side catches up.
          </p>
        </li>
        <li>
          <span className="mono">3</span>
          <p>
            A deposit or a withdrawal is carried out once the rounds already closed are settled: at once when none has bets, otherwise {between(house.step, 2 * house.step)} later, up to{" "}
            {duration((2 + PATIENCE_STEPS) * house.step)} if the oracle misses a record. Nobody can step in when they see a result coming. A request cannot be cancelled.
          </p>
        </li>
        <li>
          <span className="mono">4</span>
          <p>
            Nova seeded the house with {dollars(house.state.totals.seeded, 0)} test dollars and holds shares like any depositor. Demo accounts run by Nova keep it moving when
            nobody plays: each is marked demo, and every top-up is public.
          </p>
        </li>
        <li>
          <span className="mono">5</span>
          <p>If Nova pauses the game, only new bets and new deposits stop. Bets in play are still settled or refunded, and withdrawals keep working.</p>
        </li>
      </ol>
    </section>
  );
}

function YourShare({ house }: { house: House }) {
  const now = useNow(house.now, 1000);
  const me = house.me?.account;
  if (!me) return null;
  const value = valueOf(house.state.house);
  const mine = worth(me.shares, value);
  const put = me.deposited - me.withdrawn;
  const gain = mine - put + pendingWorth(house);
  const part = house.state.house.shares > 0n ? Number(me.shares) / Number(house.state.house.shares) : 0;
  const request = me.requests[0];
  return (
    <section className="panel">
      <div className="panel-head">
        <h2 className="title">Your share</h2>
        <span className="label">{me.shares > 0n ? `Since ${day(Number(me.first_deposit))}` : me.withdrawn > 0n ? "Nothing in the house" : "No deposit yet"}</span>
      </div>
      <p className="figure" style={{ fontSize: 32 }}>
        {dollars(mine)}
      </p>
      {me.shares > 0n ? (
        <p className="small" style={{ marginTop: 6 }}>
          <span className={gain > 0n ? "money" : undefined}>
            {net(gain)}
            {put > 0n ? ` · ${percent(Number(gain) / Number(put))}` : ""}
          </span>{" "}
          <span className="faint">since your first deposit</span>
        </p>
      ) : null}
      <dl className="kv" style={{ marginTop: 16 }}>
        <dt>Shares</dt>
        <dd>{shareText(me.shares)}</dd>
        <dt>Part of the house</dt>
        <dd>{(part * 100).toFixed(3)}%</dd>
      </dl>
      {request ? <Pending house={house} now={now} kind={request.kind} time={Number(request.time)} amount={request.amount} /> : null}
    </section>
  );
}

/** What a waiting request is worth now: a deposit its dollars, a withdrawal its shares at today's value. */
function pendingWorth(house: House): bigint {
  const request = house.me?.account.requests[0];
  if (!request) return 0n;
  return request.kind === Kind.Deposit ? request.amount : worth(request.amount, valueOf(house.state.house));
}

/** A request being priced: its two blocks, and the rounds it waits for. */
function Pending({ house, now, kind, time, amount }: { house: House; now: number; kind: number; time: number; amount: bigint }) {
  const { step } = house;
  const waitingFor = house.state.openTimes.filter((open) => open <= time);
  const done = waitingFor.length === 0;
  const at = (done ? time : Math.max(...waitingFor)) + 2 * step;
  const deposit = kind === Kind.Deposit;
  return (
    <div className="pending" style={{ marginTop: 18 }}>
      <div className="ride-head">
        <span className="tag plain">{deposit ? "Deposit" : "Withdrawal"}</span>
        <span className="what">{deposit ? dollars(amount) : `${shareText(amount)} shares`}</span>
        <span className="eta">{done ? "priced" : now < at ? countdown(at - now) : "settling"}</span>
      </div>
      <div className="cells two">
        <Cell state="done" k={`Asked after ${clock(time)}`} v="received" />
        <Cell
          state={done ? "done" : "now"}
          k={`Priced ${clock(at)}`}
          v={done ? "carried out" : "waiting"}
          progress={done ? undefined : Math.max(0, Math.min(1, (now - time) / (2 * step)))}
        />
      </div>
      <p className="small faint">
        {done
          ? "Carried out. It reaches your account with the next call of the server."
          : `Priced after the round${waitingFor.length > 1 ? "s" : ""} of ${waitingFor.map((open) => clock(open)).join(" and ")} ${waitingFor.length > 1 ? "are" : "is"} settled. Until then ${deposit ? "it is not in the house" : "it is still in the house"}.`}
      </p>
    </div>
  );
}

type Mode = "deposit" | "withdraw";

function Request({ house, mode, setMode }: { house: House; mode: Mode; setMode: (mode: Mode) => void }) {
  const now = useNow(house.now, 1000);
  const [text, setText] = useState("25");
  const me = house.me?.account;
  const value = valueOf(house.state.house);
  const balance = me?.balance ?? 0n;
  const mine = me ? worth(me.shares, value) : 0n;
  const cents = Math.round(Number(text.replace(/[^0-9.]/g, "")) * 100);
  const amount = Number.isFinite(cents) ? BigInt(cents) * (DOLLAR / 100n) : 0n;
  const at = pricedAt(house.state, now, house.step);
  const waiting = me?.requests[0];
  const other = waiting && (waiting.kind === Kind.Deposit) !== (mode === "deposit");

  if (!house.address) {
    return (
      <section className="panel">
        <p className="muted">An account is needed to deposit: one fingerprint, and {String(house.config.terms.welcome / DOLLAR)} test dollars to start.</p>
        <button type="button" className="primary" style={{ marginTop: 16 }} onClick={() => void house.create()}>
          Create an account with your fingerprint
        </button>
      </section>
    );
  }

  const deposit = mode === "deposit";
  const shares = deposit ? 0n : amount >= mine && mine > 0n ? me!.shares : (amount * VALUE_ONE) / value;
  const tooMuch = deposit ? amount > balance : amount > mine;
  const paused = deposit && house.config.paused;
  const blocked = amount <= 0n || tooMuch || paused || other || (deposit && amount < house.config.terms.min_bet);
  const send = () => void (deposit ? house.deposit(amount) : house.withdraw(shares));

  return (
    <section className="panel" id="request">
      <div className="segmented">
        <button type="button" className={deposit ? "on" : undefined} onClick={() => setMode("deposit")}>
          Deposit
        </button>
        <button type="button" className={deposit ? undefined : "on"} onClick={() => setMode("withdraw")}>
          Withdraw
        </button>
      </div>
      <label className="field" style={{ marginTop: 16 }}>
        <span className="field-input">
          $<input inputMode="decimal" value={text} onChange={(event) => setText(event.target.value)} aria-label={deposit ? "Dollars to deposit" : "Dollars to withdraw"} />
        </span>
        <span>
          of {dollars(deposit ? balance : mine)}
          {deposit ? null : (
            <button type="button" className="link" onClick={() => setText((Number(mine) / Number(DOLLAR)).toFixed(2))}>
              {" "}
              all
            </button>
          )}
        </span>
      </label>
      <dl className="kv" style={{ margin: "16px 0" }}>
        <dt>{deposit ? "You get about" : "You give"}</dt>
        <dd>{shareText(deposit ? (amount * VALUE_ONE) / value : shares)} shares</dd>
        <dt>Price set at</dt>
        <dd>{at === null ? "at once, at today's value" : `${clock(at)} · in ${countdown(at - now)}`}</dd>
      </dl>
      <button type="button" className="primary" disabled={blocked} onClick={send}>
        {paused
          ? "Deposits are paused"
          : other
            ? "Another request is being priced"
            : tooMuch
              ? deposit
                ? "More than your balance"
                : "More than your share"
              : `${deposit ? "Deposit" : "Withdraw"} ${dollars(amount)} ${deposit ? "into" : "from"} the house`}
      </button>
      <p className="small faint" style={{ marginTop: 12 }}>
        From {dollars(house.config.terms.min_bet, 0)}. Once sent, a request cannot be cancelled. A withdrawal works the same way: your money leaves new rounds at once, and
        is paid when the rounds already closed are settled.
      </p>
    </section>
  );
}

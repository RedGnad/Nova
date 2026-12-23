/**
 * The house, as the notes "The four other pages" and design/app/nova.html draw it: its band, your share with a
 * deposit or a withdrawal, then the last 4 hours round by round and its figures. Every figure has its source in the
 * contract, named in the design's table.
 */
import { type CSSProperties, useState } from "react";
import { unseen } from "../lib/bets.js";
import { DOLLAR, Kind, VALUE_ONE, valueOf, worth } from "../lib/house.js";
import { pricedAt, resultParts, resultsPerRound } from "./derive.js";
import { countdown, day, dollars, net, percent, shortDollars } from "./format.js";
import { PRICE_LATE, Roll, useTick } from "./play.js";
import { FINGERPRINT } from "./player.js";
import type { Bets } from "./use-bets.js";
import type { House } from "./use-house.js";
import { duration, PATIENCE_STEPS } from "./words.js";

const ROUNDS = 48;
const CHIPS = [10, 25, 50] as const;
/** A settlement comes 34 to 39 s after its time is due (docs/facts.md): a request is carried out with it. */
const SETTLING = 39;
const CENT = DOLLAR / 100n;

export function HouseHero({ house }: { house: House }) {
  const value = valueOf(house.state.house);
  return (
    <section className="hero house">
      <h1>
        Everyone bets against the house. <b>Here, you can be the house.</b>
      </h1>
      {/* The way back to Play, the mirror of Play's "Be the house" (design/screens/house-way/). */}
      <p className="fact to-play-row">
        <span>The house</span>
        <Roll text={dollars(house.state.house.money)} />
        <a className="to-play pill" href="#/">
          Play
        </a>
      </p>
      <p className="fact end">
        <span>$100 at the start is now</span>
        <Roll text={dollars((100n * DOLLAR * value) / VALUE_ONE)} />
      </p>
    </section>
  );
}

/**
 * Your share: shares × share value; its change: less what is in (deposited − withdrawn), plus a request waiting, whose
 * dollars the contract counts in `deposited` from its asking. Read on the account; House and You show the same.
 */
export function shareOf(house: House) {
  const me = house.me?.account ?? null;
  const value = valueOf(house.state.house);
  const mine = me ? worth(me.shares, value) : 0n;
  const waiting = me?.requests[0] ?? null;
  const pending = waiting ? (waiting.kind === Kind.Deposit ? waiting.amount : worth(waiting.amount, value)) : 0n;
  const put = me ? me.deposited - me.withdrawn : 0n;
  return { me, value, mine, waiting, pending, put, gain: mine + pending - put };
}

/** `running`: what the page is doing on Stellar for the player (opening the account, sending a request), shown in the panel. */
export function HouseScreen({ house, bets, running, openAccount }: { house: House; bets: Bets; running: string | null; openAccount: () => void }) {
  return (
    <main className="two">
      <div className="col side-col">
        <Share house={house} bets={bets} running={running} openAccount={openAccount} />
      </div>
      <div className="col">
        <Rounds house={house} />
        <How house={house} />
      </div>
    </main>
  );
}

type Mode = "deposit" | "withdraw";

/** A dollar amount typed or chosen, in the contract's units, whole cents. */
const typed = (text: string) => {
  const number = Number(text.replace(/[^0-9.]/g, ""));
  return Number.isFinite(number) ? BigInt(Math.floor(number * 100 + 1e-6)) * CENT : 0n;
};
const asText = (units: bigint) => (Number(units / CENT) / 100).toFixed(2).replace(/\.00$/, "");
/** To the nearest cent, as `dollars` shows it: a share is offered as it is shown, never a cent below. */
const nearest = (units: bigint) => ((units + CENT / 2n) / CENT) * CENT;

function Share({ house, bets, running, openAccount }: { house: House; bets: Bets; running: string | null; openAccount: () => void }) {
  const now = useTick(house);
  const [mode, setMode] = useState<Mode>("deposit");
  const [text, setText] = useState("25");
  const [said, setSaid] = useState<string | null>(null);
  const { me, value, mine, waiting, pending, put, gain } = shareOf(house);
  const deposit = mode === "deposit";
  // Below a cent, nothing to say: shares hold seven decimals, dollars are shown with two.
  const part =
    !me || put <= 0n || mine + pending === 0n
      ? ""
      : gain < CENT && gain > -CENT
        ? "No change yet"
        : `${net(gain)}, ${percent(Number(gain) / Number(put))}`;

  // What can be asked: the dollars and the shares not already on their way (lib/bets.ts, rule 6).
  const shares = bets.shares ?? 0n;
  const most = deposit ? (bets.balance ?? 0n) : worth(shares, value);
  const amount = typed(text);
  // Amounts are typed in cents, a share is worth fractions of one: the whole share, to the cent below or as shown,
  // takes every share. A deposit cannot pass the balance.
  const whole = most > 0n && amount >= (most / CENT) * CENT;
  const ceiling = deposit ? most : nearest(most);
  const withdrawn = whole ? shares : (amount * VALUE_ONE) / value;
  // A request of this page until a reading shows it: then the contract's own record of it takes over, or its share.
  const own = bets.reading ? bets.bets.find((bet) => bet.market === -1 && bet.mine && unseen(bet, bets.reading!)) : undefined;

  const reason = !house.address
    ? null
    : !bets.reading
      ? "Reading your account"
      : bets.blocked
        ? "Checking your last call"
        : own || waiting
          ? "One at a time"
          : bets.going
            ? "Wait for your bet"
            : deposit && house.config.paused
              ? "Deposits are paused"
              : deposit && amount < house.config.terms.min_bet
                ? `From ${shortDollars(house.config.terms.min_bet)}`
                : !deposit && (most < CENT || amount <= 0n || withdrawn <= 0n)
                  ? "Nothing to withdraw"
                  : amount > ceiling
                    ? deposit
                      ? `You have ${dollars(most)}`
                      : `Your share is ${dollars(most)}`
                    : null;
  const label = !house.address ? "Open my account" : (said ?? reason ?? `${deposit ? "Deposit" : "Withdraw"} ${shortDollars(amount)}`);

  const go = () => {
    // The account tray explains first, and offers an account already made.
    if (!house.address) return openAccount();
    const refused = bets.request(mode, deposit ? amount : withdrawn);
    if (!refused) return;
    setSaid(refused === "notEnough" ? "Not enough" : refused === "busy" ? "One at a time" : "Wait");
    setTimeout(() => setSaid(null), 1600);
  };

  // When it counts: once every closed round with bets is settled; at once when none is left.
  const at = pricedAt(house.state, now, house.step);
  const left = at === null ? 0 : at + SETTLING - now;
  const when = `${deposit ? "Enters the house" : "Paid"} ${at === null ? "at once" : `in ${countdown(left).replace(/^0(\d:)/, "$1")}`}. Cannot be cancelled.`;

  // Deposit opens on $25, Withdraw on the whole share.
  const choose = (next: Mode) => {
    if (next === mode) return;
    setMode(next);
    setText(next === "deposit" ? "25" : asText(nearest(worth(shares, value))));
  };
  const pick = (chip: number | "All") => setText(chip === "All" ? asText(deposit ? most : nearest(most)) : String(chip));
  const chosen = (chip: number | "All") =>
    chip === "All" ? most > 0n && amount === most && !CHIPS.some((one) => BigInt(one) * DOLLAR === most) : amount === BigInt(chip) * DOLLAR;

  return (
    <section className="panel" aria-label="Your share">
      <div className="row">
        <h2>Your share</h2>
        <p className="mine-now">
          {/* A visitor has no share; an account not read yet, or made here and not opened, is not shown as $0. */}
          <Roll text={me ? dollars(mine) : house.opening.kind === "none" ? "$0.00" : "$…"} />
          <small>{part}</small>
        </p>
      </div>
      <div className="choice">
        {(["deposit", "withdraw"] as const).map((one) => (
          <button key={one} type="button" className={mode === one ? "on" : undefined} aria-pressed={mode === one} onClick={() => choose(one)}>
            {one === "deposit" ? "Deposit" : "Withdraw"}
          </button>
        ))}
      </div>
      <label className="amount num">
        $
        <input
          inputMode="decimal"
          autoComplete="off"
          maxLength={7}
          aria-label="Test dollars"
          value={text}
          style={{ width: `${Math.max(1, text.length) * 0.66 + 0.1}em` }}
          onChange={(event) => setText(event.target.value.replace(/[^0-9.]/g, ""))}
        />
      </label>
      <div className="chips">
        {[...CHIPS, "All" as const].map((chip) => (
          <button key={chip} type="button" className={`coin num${chosen(chip) ? " on" : ""}`} onClick={() => pick(chip)}>
            {chip === "All" ? "All" : `$${chip}`}
          </button>
        ))}
      </div>
      <p className="risk">
        <b>The house can lose.</b>When players win, your share falls.
      </p>
      <button type="button" className="main" disabled={Boolean(running) || Boolean(house.address && (said ?? reason))} onClick={go}>
        {label}
      </button>
      {/* While a request is on its way its strip says so; a fingerprint awaited is still said. */}
      {running && (!own || running === FINGERPRINT) ? (
        <p className="quiet-line" role="status">
          {running}
        </p>
      ) : house.address && !own && !waiting ? (
        <p className="quiet-line">{when}</p>
      ) : null}
      <Asked house={house} now={now} own={own} />
    </section>
  );
}

/** A request under way: a strip that fills, from its sending until it is carried out. */
function Asked({ house, now, own }: { house: House; now: number; own: Bets["bets"][number] | undefined }) {
  const waiting = house.me?.account.requests[0] ?? null;
  if (!own && !waiting) return null;
  const value = valueOf(house.state.house);
  const deposit = own ? own.shares === undefined : waiting!.kind === Kind.Deposit;
  const dollarsAsked = own ? (deposit ? own.amount : worth(own.shares ?? 0n, value)) : deposit ? waiting!.amount : worth(waiting!.amount, value);
  const what = `${deposit ? "Deposit" : "Withdrawal"} ${shortDollars(dollarsAsked)}`;
  if (own) {
    return (
      <div className="ride num" style={{ "--done": 0 } as CSSProperties}>
        <span className="what">{what}</span>
        <span className="moves">{own.phase === "checking" ? "checking" : "sending"}</span>
      </div>
    );
  }
  // It waits for every closed time up to its own: carried out with the settlement of the last of them.
  const from = Number(waiting!.time);
  const blocking = house.state.openTimes.filter((time) => time <= from);
  const at = blocking.length === 0 ? null : Math.max(...blocking) + 2 * house.step + SETTLING;
  const left = at === null ? 0 : at - now;
  // As on Play: PRICE_LATE past its final price's time, its time unsettled and a price not read yet, a price is late.
  const last = blocking.length === 0 ? null : Math.max(...blocking);
  const priced = (at: number) => house.config.markets.every((market) => house.records.get(market)?.some((record) => record.timestamp === at));
  // In a tab just shown again, past its count: nothing said from what it read before, until it reads again.
  const unread = left <= 0 && !house.caughtUp;
  const late =
    !unread &&
    last !== null &&
    now >= last + 2 * house.step + PRICE_LATE &&
    house.times.get(last)?.settled_at === 0n &&
    !(priced(last + house.step) && priced(last + 2 * house.step));
  return (
    <div className="ride num" style={{ "--done": at === null ? 1 : Math.min(1, Math.max(0, (now - from) / Math.max(1, at - from))).toFixed(3) } as CSSProperties}>
      <span className="what">{what}</span>
      <span className="moves">
        {unread ? (
          "checking"
        ) : late ? (
          <>
            Price late<i>, 30 min at most</i>
          </>
        ) : left > 0 ? (
          `${deposit ? "Enters" : "Paid"} in ${countdown(left).replace(/^0(\d:)/, "$1")}`
        ) : (
          "now"
        )}
      </span>
    </div>
  );
}

/** The last time settled, as read. */
function latestSettled(house: House): number | null {
  let latest: number | null = null;
  for (const [time, entry] of house.times) if (entry.settled_at !== 0n && (latest === null || time > latest)) latest = time;
  return latest;
}

/** The house, round by round: up in blue when it won, down in grey when it lost; then its figures. */
function Rounds({ house }: { house: House }) {
  const { state, step } = house;
  const latest = latestSettled(house);
  const results = latest === null ? [] : resultsPerRound(house.times, latest, step, ROUNDS);
  const timeAt = (index: number) => latest! - (results.length - 1 - index) * step;
  // The contract's first round is the time whose bets were open at its birth. The places before it held no round of
  // this contract: no bar, not counted. A new contract, as every fresh local network makes, shows its own rounds only.
  const first = Math.floor(Number(state.totals.started) / step) * step + step;
  const ran = results.map((_, index) => timeAt(index) >= first);
  // A time never read since its close is unknown, not a round of $0: its bar stays empty, and the sums blank, place kept.
  const known = results.map(
    (_, index) => !ran[index] || (house.pastRead.has(timeAt(index)) && house.times.get(timeAt(index))?.settled_at !== 0n),
  );
  const whole = latest !== null && known.every(Boolean);
  const rounds = results.filter((_, index) => ran[index]);
  const top = rounds.reduce((most, one) => (one < 0n ? (-one > most ? -one : most) : one > most ? one : most), 1n);
  const four = rounds.reduce((sum, one) => sum + one, 0n);
  const lost = rounds.filter((one) => one < 0n).length;
  const parts = resultParts(state.totals);
  const drop = Number(state.totals.worst_drop_ppm) / 1e6;
  // 48 rounds: four hours on testnet, as the design says it; worked out elsewhere, as the market page does.
  const span = ROUNDS * step;
  const title = span === 4 * 3600 ? "Last 4 hours" : `Last ${duration(span)}`;
  const line = (name: string, figure: string, sub = false) => (
    <div className={sub ? "sub" : undefined}>
      <dt>{name}</dt>
      <dd>{figure}</dd>
    </div>
  );
  return (
    <section className="panel">
      <div className="row">
        <h2>{title}</h2>
        <b className="num">{whole ? net(four) : ""}</b>
      </div>
      <div className="bars" role="img" aria-label={whole ? `${rounds.length} rounds, ${lost} lost, ${net(four)} in all` : `Reading the ${title.toLowerCase()}`}>
        {results.map((one, index) => (
          <span key={timeAt(index)} title={ran[index] && known[index] ? net(one) : undefined}>
            {ran[index] && known[index] ? (
              <i
                className={one < 0n ? "down" : one > 0n ? "up" : "none"}
                style={{ height: `${(Number(one < 0n ? -one : one) / Number(top)) * 48}%` }}
              />
            ) : null}
          </span>
        ))}
      </div>
      <p className="legend">
        <span>
          <i />
          Round won
        </span>
        <span>
          <i className="lost" />
          Round lost
        </span>
      </p>
      <dl className="lines num">
        {line("Rounds lost", whole ? `${lost} of ${rounds.length}` : "")}
        {line(`Since ${day(Number(state.totals.started))}`, net(parts.total))}
        {line("from demo accounts", net(parts.demo), true)}
        {line("from players", net(parts.others), true)}
        {line("Worst fall", percent(-drop, drop > 0 && drop < 1e-4 ? 4 : 2))}
        {line("Most it can lose now", dollars(state.house.at_risk))}
      </dl>
    </section>
  );
}

function How({ house }: { house: House }) {
  const times = (Number(house.config.terms.payout_bps) / 10_000).toFixed(2);
  const cap = (Number(house.config.cap_bps) / 100).toFixed(1);
  const minutes = house.step / 60;
  return (
    <section className="panel how">
      <details>
        <summary>How the house works</summary>
        <ul>
          <li>It takes the other side of every bet. A win is paid {times} times the stake; a lost stake stays in it.</li>
          <li>On all the rounds closing together, it can lose {cap}% of its free money at most.</li>
          <li>
            Deposits and withdrawals wait for the rounds already closed, so that nobody steps in knowing a result. That takes {minutes} to{" "}
            {2 * minutes} minutes, up to {(2 + PATIENCE_STEPS) * minutes} if a price is missing. They cannot be cancelled.
          </li>
          <li>
            Nova put in the first {dollars(house.state.totals.seeded, 0)} of test money. Demo accounts run by Nova bet when nobody else does.
          </li>
        </ul>
      </details>
    </section>
  );
}

/**
 * You: your bets, in play and in the house; then the results, the bets in
 * play as strips, and the account. Every figure is read on the chain; the bets and requests on their way are the same
 * entries Play and House show.
 */
import { useState } from "react";
import { stakeOn, unseen } from "../lib/bets.js";
import { DOLLAR, Kind, Outcome, worth } from "../lib/house.js";
import { paidBets } from "./derive.js";
import { clock, day, dollars, nameOf, net, price, shortAddress, shortDollars } from "./format.js";
import { shareOf } from "./house.js";
import { oneTapLine } from "./one-tap.js";
import { arrow, Mark, refundWhy, Ride, Roll, SIDES, useTick } from "./play.js";
import { type Strip, unsureOn } from "./strips.js";
import type { Bets } from "./use-bets.js";
import type { House } from "./use-house.js";
import { between } from "./words.js";

const CENT = DOLLAR / 100n;

interface InPlay extends Strip {
  market: number;
}

/**
 * The bets in play: the seats the chain shows open, and this page's bets it does not show yet, counted as Play's
 * strips count them (`stakeOn`). One per round and market, oldest first.
 */
function inPlayOf(house: House, bets: Bets): InPlay[] {
  const reading = bets.reading;
  if (!reading) return [];
  const times = new Set(reading.seats.map((seat) => seat.time));
  for (const bet of bets.bets) if (bet.market >= 0 && unseen(bet, reading)) times.add(bet.time);
  const rows: InPlay[] = [];
  for (const time of [...times].sort((left, right) => left - right)) {
    house.config.markets.forEach((_, market) => {
      const stakes: [bigint, bigint] = [stakeOn(reading, bets.bets, time, market, 0), stakeOn(reading, bets.bets, time, market, 1)];
      if (stakes[0] + stakes[1] > 0n) rows.push({ time, market, stakes, unsure: unsureOn(bets, [time], market), paid: null });
    });
  }
  return rows;
}

/** A request of this page on its way, until a reading shows it: the same entry House shows. */
function ownRequest(bets: Bets) {
  const reading = bets.reading;
  return reading ? bets.bets.find((bet) => bet.market === -1 && bet.mine && unseen(bet, reading)) : undefined;
}

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

/** The end of a list the network has cut. */
function olderWords(rows: boolean, since: number, older: number): string {
  const when = `${day(since)}, ${clock(since - (since % 60))}`;
  const count = `${plural(older, "older result")} still ${older === 1 ? "counts" : "count"} in the figures above.`;
  return rows
    ? `This list starts on ${when}: the network keeps nothing older. ${count}`
    : `The network keeps no result older than ${when}. Your ${count}`;
}

export function YouHero({ house, bets }: { house: House; bets: Bets }) {
  const { me, value, mine, waiting, pending, gain } = shareOf(house);
  const rows = inPlayOf(house, bets);
  const inPlay = rows.reduce((sum, row) => sum + row.stakes[0] + row.stakes[1], 0n);
  const own = ownRequest(bets);
  // Not read yet, or an account made here and not opened: a figure waits rather than say $0.
  const reading = (house.address !== null && me === null) || house.opening.kind === "unopened";
  const asked = own
    ? own.shares === undefined
      ? `+${shortDollars(own.amount)} waiting`
      : `−${shortDollars(worth(own.shares, value))} waiting`
    : waiting
      ? `${waiting.kind === Kind.Deposit ? "+" : "−"}${shortDollars(pending)} waiting`
      : null;
  return (
    <section className="hero three">
      <p className="fact">
        <span>Your bets</span>
        <Roll text={reading ? "$…" : net(me ? me.returned - me.staked : 0n)} />
        <small>{reading ? "" : me && me.bets > 0 ? `${me.won} won, ${me.lost} lost${me.back ? `, ${me.back} back` : ""}` : "No result yet"}</small>
      </p>
      <p className="fact">
        <span>In play</span>
        <Roll text={reading ? "$…" : dollars(inPlay)} />
        <small>{reading ? "" : plural(rows.length, "bet")}</small>
      </p>
      <p className="fact">
        <span>In the house</span>
        <Roll text={reading ? "$…" : dollars(mine)} />
        <small>{reading ? "" : (asked ?? (mine > 0n ? (gain < CENT && gain > -CENT ? "No change yet" : net(gain)) : "Nothing yet"))}</small>
      </p>
    </section>
  );
}

/**
 * `opening`: while an account is being opened, whether it is one already made; `findAccount` looks for one already
 * made, through the account tray.
 */
export function YouScreen({
  house,
  bets,
  opening,
  findAccount,
  ask,
  trialOpening = false,
}: {
  house: House;
  bets: Bets;
  opening: boolean | null;
  findAccount: () => void;
  /**
   * Opens the account tray: to try the account this browser made again, to start a different one, or to open an
   * account that lasts in place of the trial one.
   */
  ask: (wanted: "retry" | "fresh" | "lasting") => void;
  /** True while the first tap opens a trial account (web/trial.tsx). */
  trialOpening?: boolean;
}) {
  if (!house.address) {
    return (
      <main className="two">
        <section className="panel start" aria-label="Your account">
          {opening !== null || trialOpening ? (
            <>
              <h2>{opening === null ? "Opening a trial account on Stellar" : opening ? "Finding your account" : "Opening your account on Stellar"}</h2>
              <p>It shows here once it is open.</p>
            </>
          ) : house.opening.kind === "unopened" ? (
            <>
              <h2>Your account could not be opened</h2>
              <p>{house.opening.why}</p>
              <p>
                This browser made it: {shortAddress(house.opening.address)}.
              </p>
              <button type="button" className="main" onClick={() => ask("retry")}>
                Try again
              </button>
              {house.opening.another ? (
                <button type="button" className="link" onClick={() => ask("fresh")}>
                  Start a different account
                </button>
              ) : null}
            </>
          ) : (
            <>
              <h2>No account yet</h2>
              <p>Your first bet opens a trial account, in this browser. No sign‑up.</p>
              <p>It starts with 100 test dollars. They are worth nothing.</p>
              <a className="main" href="#/">
                Play
              </a>
              <button type="button" className="link" onClick={findAccount}>
                I already have an account
              </button>
            </>
          )}
        </section>
      </main>
    );
  }
  return (
    <main className="two">
      <div className="col">
        <Results house={house} />
      </div>
      <div className="col side-col">
        <Playing house={house} bets={bets} />
        <Account house={house} ask={ask} findAccount={findAccount} />
      </div>
    </main>
  );
}

/** Results shown at first, and added by each "Show older results". */
const RESULTS_PAGE = 20;

/** `Bitcoin, 23:30`, with the date before the time for another day: `Bitcoin, 16 Dec 23:30`. */
const betName = (name: string, time: number, now: number) => `${nameOf(name)}, ${day(time) === day(now) ? "" : `${day(time)} `}${clock(time)}`;

/** The bets paid, newest first, from the payment events the network keeps (about seven days on testnet). */
function Results({ house }: { house: House }) {
  const now = useTick(house);
  const [shown, setShown] = useState(RESULTS_PAGE);
  const me = house.me?.account ?? null;
  const rows = paidBets(house.paid, house.times, house.config, house.landing);
  const explorer = house.network.explorerUrl;
  // The contract counts every bet paid; the events only go back as far as the network keeps them.
  const older = me && house.paid !== null ? me.bets - rows.length : 0;
  return (
    <section className="panel" aria-label="Results">
      <h2>Results</h2>
      {house.paid === null ? (
        <p className="empty">Reading your results on Stellar</p>
      ) : rows.length === 0 ? (
        older > 0 ? null : <p className="empty">Your results land here, {between(2 * house.step, 3 * house.step)} after each bet.</p>
      ) : (
        <ul className="list num">
          {rows.slice(0, shown).map((bet) => {
            const name = house.config.markets[bet.market]!;
            const round = house.times.get(bet.time)?.rounds[bet.market];
            const stake = bet.higher + bet.lower;
            const back = bet.paid?.back ?? null;
            // Unknown until its time is read since its settlement: never shown as lost, refunded or $0.
            const known = back !== null && round !== undefined;
            const refunded = known && round.outcome !== Outcome.Higher && round.outcome !== Outcome.Lower;
            const start = round && round.start_price > 0n ? round.start_price : undefined;
            const final = round && round.final_price > 0n ? round.final_price : undefined;
            const hash = bet.paid?.hash ?? null;
            return (
              <li key={`${bet.time}-${bet.market}`}>
                <Mark market={name} />
                <b>
                  {SIDES.filter((side) => (side === 0 ? bet.higher : bet.lower) > 0n)
                    .map((side) => `${arrow(side)} ${shortDollars(side === 0 ? bet.higher : bet.lower)}`)
                    .join(" ")}{" "}
                  <small>{betName(name, bet.time, now)}</small>
                </b>
                <span className={`net${known && back > stake ? " money" : ""}`}>{known ? net(back - stake) : "$…"}</span>
                <small>{!known ? "" : refunded ? refundWhy(start, final, house) : start && final ? `${price(start, name)} → ${price(final, name)}` : ""}</small>
                <small>
                  {!known ? "" : refunded ? `${shortDollars(back)} back` : back > 0n ? `${shortDollars(back)} paid` : ""}
                  {explorer && hash ? (
                    <a href={`${explorer}/tx/${hash}`} target="_blank" rel="noreferrer" aria-label="See it on Stellar">
                      ↗
                    </a>
                  ) : null}
                </small>
              </li>
            );
          })}
        </ul>
      )}
      {rows.length > shown ? (
        <button type="button" className="more" onClick={() => setShown(shown + RESULTS_PAGE)}>
          Show older results
        </button>
      ) : null}
      {/* Counted from the contract's figure less every event read, not from the rows shown. */}
      {older > 0 && house.paidSince !== null ? <p className="empty">{olderWords(rows.length > 0, house.paidSince, older)}</p> : null}
    </section>
  );
}

/** The bets in play as Play's strips, from the same entries. */
function Playing({ house, bets }: { house: House; bets: Bets }) {
  const now = useTick(house);
  const rows = inPlayOf(house, bets);
  return (
    <section className="panel" aria-label="In play">
      <h2>In play</h2>
      {rows.length > 0 ? (
        <ul className="list flying-bets num">
          {rows.map((row) => {
            const name = house.config.markets[row.market]!;
            return (
              <li key={`${row.time}-${row.market}`}>
                <Mark market={name} />
                <small>{betName(name, row.time, now)}</small>
                <Ride house={house} market={row.market} name={name} strip={row} now={now} />
              </li>
            );
          })}
        </ul>
      ) : (
        <>
          <p className="empty">No bet in play.</p>
          <a className="main" href="#/">
            Play
          </a>
        </>
      )}
    </section>
  );
}

/**
 * A trial account says where it lives and that it is not ranked, and offers an account that lasts in its place; an
 * account that lasts shows until when its one-tap bets are allowed.
 */
function Account({ house, ask, findAccount }: { house: House; ask: (wanted: "lasting") => void; findAccount: () => void }) {
  const explorer = house.network.explorerUrl;
  const address = house.address!;
  const now = useTick(house);
  return (
    <section className="panel" aria-label="Account" id="account">
      <h2>{house.trial ? "Trial account" : "Account"}</h2>
      <dl className="lines num">
        <div>
          <dt>On Stellar</dt>
          <dd>
            {explorer ? (
              <a href={`${explorer}/contract/${address}`} target="_blank" rel="noreferrer">
                {shortAddress(address)}
              </a>
            ) : (
              shortAddress(address)
            )}
          </dd>
        </div>
        {house.trial ? (
          <>
            <div>
              <dt>Lives</dt>
              <dd>In this browser only</dd>
            </div>
            <div>
              <dt>Ranked</dt>
              <dd>No</dd>
            </div>
          </>
        ) : (
          <div>
            <dt>One-tap bets until</dt>
            <dd className="says">{oneTapLine(house.secondKeyUntil, now)}</dd>
          </div>
        )}
      </dl>
      {house.trial ? (
        <>
          <p className="keep-why">Erase this browser's data and it is gone, with its test dollars.</p>
          <button type="button" className="main" onClick={() => ask("lasting")}>
            Open an account that lasts
          </button>
          <button type="button" className="link" onClick={findAccount}>
            I already have an account
          </button>
        </>
      ) : (
        <p className="empty">Test dollars are worth nothing and stay inside Nova.</p>
      )}
    </section>
  );
}

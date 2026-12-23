/**
 * The first tap's account: with no account in this browser, a bet waiting for one opens a trial account by itself,
 * with no fingerprint and no sign-up (lib/trial.ts). The note says so with its wait as a bar, then that the bet is in.
 * Our server's limit on new accounts gives the bet back, nothing taken, and says so in the tray.
 */
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { stakeOn, unseen } from "../lib/bets.js";
import { DOLLAR, valueOf, worth } from "../lib/house.js";
import { dollars, shortDollars } from "./format.js";
import { Plain, TooManyAccounts, Unconfirmed } from "./player.js";
import type { Bets } from "./use-bets.js";
import type { House } from "./use-house.js";

/**
 * The wait the note says, in ms: from the tap's account opening (its Undo time over) to its bet in, as the page itself
 * shows it. On the proof contract on 23 Dec 2026, ten fresh browsers in turn: nine of ten bets in within 12.98 s
 * (11.69 to 15.73 s), rounded up to the next 5 s.
 */
export const TRIAL_OPENS = 15_000;
/** How long the note that a first bet is in stays up. */
const IN_NOTE_MS = 4_200;

type View = "limit" | "failed";

/**
 * What the account has in play: the seats the chain shows open, and this page's bets it does not show yet, as You
 * counts them. Null until the account is read.
 */
export function stakedInPlay(bets: Pick<Bets, "reading" | "bets">, markets: number): bigint | null {
  const reading = bets.reading;
  if (!reading) return null;
  const times = new Set(reading.seats.map((seat) => seat.time));
  for (const bet of bets.bets) if (bet.market >= 0 && unseen(bet, reading)) times.add(bet.time);
  let sum = 0n;
  for (const time of times) {
    for (let market = 0; market < markets; market += 1) sum += stakeOn(reading, bets.bets, time, market, 0) + stakeOn(reading, bets.bets, time, market, 1);
  }
  return sum;
}

/** What stays with a trial account the person leaves: its balance, its share of the house, its bets in play. */
export function leftWithTrial(house: House, bets: Bets): string {
  const share = worth(house.me?.account?.shares ?? 0n, valueOf(house.state.house));
  const playing = stakedInPlay(bets, house.config.markets.length) ?? 0n;
  return (
    `You leave this trial account and its ${dollars(bets.balance ?? 0n)} in test dollars` +
    (share >= DOLLAR / 100n ? `, with its ${dollars(share)} in the house.` : ".") +
    (playing > 0n ? ` Its ${shortDollars(playing)} in play is still settled, and paid to the trial account.` : "")
  );
}

export function TrialOpener({
  house,
  bets,
  find,
  onOpening,
}: {
  house: House;
  bets: Bets;
  /** "I already have an account": the fingerprint's way to an account made before. */
  find: () => void;
  /** Told while a trial account opens, for the side bar's line. */
  onOpening: (opening: boolean) => void;
}) {
  const [opening, setOpening] = useState(false);
  const [view, setView] = useState<View | null>(null);
  const [why, setWhy] = useState<string | null>(null);
  const [inNote, setInNote] = useState<string | null>(null);
  const latest = useRef({ house, bets });
  latest.current = { house, bets };
  // Opened by this page: the first of its bets to go in is said once.
  const opened = useRef(false);
  const inBefore = useRef(0);

  const waiting = bets.bets.some((bet) => bet.mine && bet.phase === "waiting");
  // Only a browser with no account of any kind: one made here and not opened is said so, never replaced.
  const visitor = !house.address && house.opening.kind === "none";

  useEffect(() => {
    if (!waiting || !visitor || opening || view) return;
    setOpening(true);
    onOpening(true);
    setWhy(null);
    latest.current.house.openTrial(() => undefined).then(
      () => {
        opened.current = true;
        inBefore.current = latest.current.bets.bets.filter((bet) => bet.mine && bet.phase === "in").length;
        setOpening(false);
        onOpening(false);
      },
      (reason: unknown) => {
        console.warn("Trial account:", (reason as Error).message);
        latest.current.bets.giveBackWaiting();
        // Its creation's fate unknown: never "no account was made", which may be untrue.
        setWhy(
          reason instanceof Unconfirmed
            ? "Stellar could not be reached. Nothing was taken."
            : reason instanceof Plain && !(reason instanceof TooManyAccounts)
              ? reason.message
              : null,
        );
        setView(reason instanceof TooManyAccounts ? "limit" : "failed");
        setOpening(false);
        onOpening(false);
      },
    );
  }, [waiting, visitor, opening, view, onOpening]);

  // The first bet this page placed on the trial account it opened: said once.
  const placedCount = bets.bets.filter((bet) => bet.mine && bet.phase === "in").length;
  useEffect(() => {
    if (!opened.current || !house.trial || placedCount <= inBefore.current) return;
    opened.current = false;
    const first = latest.current.bets.bets.filter((bet) => bet.mine && bet.phase === "in").at(-1)!;
    setInNote(`Your ${shortDollars(first.amount)} is in: a real bet on Stellar's test network.`);
  }, [placedCount, house.trial]);
  useEffect(() => {
    if (!inNote) return;
    const timer = setTimeout(() => setInNote(null), IN_NOTE_MS);
    return () => clearTimeout(timer);
  }, [inNote]);

  const close = () => {
    setView(null);
    setWhy(null);
  };

  return (
    <>
      {opening ? (
        <p className="later first-note" role="status">
          <b>Opening a trial account on Stellar</b>About {Math.round(TRIAL_OPENS / 1000)} seconds. No sign‑up.
          <span className="bar">
            <i style={{ animationDuration: `${TRIAL_OPENS}ms` } as CSSProperties} />
          </span>
        </p>
      ) : inNote ? (
        <p className="later first-note" role="status">
          {inNote}
        </p>
      ) : null}
      {view ? (
        <div className="tray" role="dialog" aria-label="Account">
          {view === "limit" ? (
            <>
              <h2>Many accounts were just opened from this connection.</h2>
              <p>Try again within the hour. Nothing was taken.</p>
            </>
          ) : (
            <h2>{why ?? "No account was made. Nothing was taken."}</h2>
          )}
          <div className="row">
            <button type="button" className="quiet" onClick={close}>
              Close
            </button>
          </div>
          <button
            type="button"
            className="link"
            onClick={() => {
              close();
              find();
            }}
          >
            I already have an account
          </button>
        </div>
      ) : null}
    </>
  );
}

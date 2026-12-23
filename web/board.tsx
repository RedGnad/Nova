/**
 * Leaderboard: the band, players, demo accounts and the house, which always
 * add up to zero; then the house on its own row and the players ranked, yours tinted; since the start, or the last 24
 * hours. Demo accounts and trial accounts are never ranked. Every figure is read on the chain.
 */
import { useEffect, useState } from "react";
import { net, shortAddress, shortDollars } from "./format.js";
import { Roll } from "./play.js";
import type { Board, House } from "./use-house.js";

const BOARD_MS = 30_000;
/** Players shown before a cut; the player's own row is shown wherever it ranks. */
const TOP = 10;

type Span = "all" | "day";

interface Row {
  address: string;
  bets: number;
  /** Not counted over the last 24 hours: the payment events give no won count. */
  won: number | null;
  staked: bigint;
  result: bigint;
}

/** The contract's own three totals: what players, demo accounts and the house made since the start. */
export function BoardHero({ house }: { house: House }) {
  const { totals } = house.state;
  return (
    <section className="hero three">
      <p className="fact">
        <span>Players</span>
        <Roll text={net(totals.players_net)} />
        <small>together</small>
      </p>
      <p className="fact">
        <span>Demo accounts</span>
        <Roll text={net(totals.demo_net)} />
        <small>not ranked</small>
      </p>
      <p className="fact">
        <span>The house</span>
        <Roll text={net(totals.house_result)} />
        <small>the other side</small>
      </p>
    </section>
  );
}

/**
 * The players ranked by what their settled bets paid back less what they staked, then by their number of bets; and the
 * house's result over the same span. Since the start, from each account's own figures, which the contract counts when
 * a bet is paid; over the last 24 hours, from the payments of the rounds closed in that time, demo accounts included
 * in the house's side and left out of the ranking.
 */
function rankOf(board: Board, span: Span, houseSince: bigint): { rows: Row[]; house: bigint } {
  const demo = new Set(board.accounts.filter((entry) => entry.account.demo).map((entry) => entry.address));
  const rows: Row[] = [];
  let house = houseSince;
  if (span === "all") {
    for (const { address, account } of board.accounts) {
      if (account.demo || account.bets === 0 || board.trial.has(address)) continue;
      rows.push({ address, bets: account.bets, won: account.won, staked: account.staked, result: account.returned - account.staked });
    }
  } else {
    house = 0n;
    for (const [address, day] of board.lastDay) {
      house -= day.returned - day.staked;
      if (!demo.has(address) && !board.trial.has(address)) rows.push({ address, bets: day.bets, won: null, staked: day.staked, result: day.returned - day.staked });
    }
  }
  rows.sort((left, right) => (right.result > left.result ? 1 : right.result < left.result ? -1 : right.bets - left.bets));
  return { rows, house };
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** `lasting`: offers an account that lasts in place of the trial one. */
export function BoardScreen({ house, lasting }: { house: House; lasting: () => void }) {
  const [span, setSpan] = useState<Span>("all");
  const { loadBoard, board, address, config } = house;
  useEffect(() => {
    loadBoard();
    const timer = setInterval(loadBoard, BOARD_MS);
    return () => clearInterval(timer);
  }, [loadBoard]);

  // Until every account is read, the ranking is unknown: no row is guessed, and the house over 24 hours waits too.
  const ranked = board ? rankOf(board, span, house.state.totals.house_result) : null;
  const houseNet = span === "all" ? house.state.totals.house_result : (ranked?.house ?? null);
  const rows = ranked?.rows ?? [];
  const mine = address ? rows.findIndex((row) => row.address === address) : -1;
  const top = rows.slice(0, TOP);
  const between = mine >= TOP ? mine - TOP : 0;
  const after = rows.length - Math.max(TOP, mine + 1);
  const hasResults = (house.me?.account.bets ?? 0) > 0;

  const line = (row: Row, rank: number) => {
    const me = row.address === address;
    const who = me ? "You" : row.address === config.operator ? "Nova" : null;
    return (
      <li key={row.address} className={me ? "me" : undefined}>
        <span className="rank">{rank}</span>
        <span className="name">
          <b>
            {who ? (
              <>
                {who} <span>{shortAddress(row.address)}</span>
              </>
            ) : (
              shortAddress(row.address)
            )}
          </b>
          <small>{row.won === null ? plural(row.bets, "bet") : `${row.won} won of ${row.bets}`}</small>
        </span>
        <span className="staked">{shortDollars(row.staked)} staked</span>
        <b className={`net${row.result > 0n ? " money" : ""}`}>{net(row.result)}</b>
      </li>
    );
  };

  return (
    <main className="two">
      <div className="col">
        <section className="panel" aria-label="Leaderboard">
          <div className="choice" role="group" aria-label="Span">
            {(["all", "day"] as const).map((one) => (
              <button key={one} type="button" className={span === one ? "on" : undefined} aria-pressed={span === one} onClick={() => setSpan(one)}>
                {one === "all" ? "Since the start" : "Last 24 hours"}
              </button>
            ))}
          </div>
          <ol className="board num">
            <li className="house">
              <span className="name">
                <b>The house</b>
                <small>everyone who deposited</small>
              </span>
              <b className={`net${houseNet !== null && houseNet > 0n ? " money" : ""}`}>{houseNet === null ? "$…" : net(houseNet)}</b>
            </li>
            {ranked === null ? (
              <li className="none">Reading every account on Stellar</li>
            ) : (
              <>
                {top.map((row, index) => line(row, index + 1))}
                {between > 0 ? <li className="none">{plural(between, "player")} between</li> : null}
                {mine >= TOP ? line(rows[mine]!, mine + 1) : null}
                {after > 0 ? <li className="none">{plural(after, "more player")}</li> : null}
                {mine >= 0 ? null : house.trial ? (
                  <li className="none">
                    Your trial account is not ranked. An account that lasts is, from its first result.{" "}
                    <button type="button" className="link" onClick={lasting}>
                      Open one
                    </button>
                  </li>
                ) : !address ? (
                  <li className="none">An account that lasts is ranked here, from its first result.</li>
                ) : (
                  <li className="none">{span === "day" && hasResults ? "No result of yours in the last 24 hours." : "Your first result puts you here."}</li>
                )}
              </>
            )}
          </ol>
          <p className="quiet-line how-ranked">
            {span === "all"
              ? "Ranked by what settled bets paid back less what they staked, then by bets. A bet counts once paid. Demo accounts, run by Nova to keep the house moving, are not ranked, nor are trial accounts."
              : "Rounds closed in the last 24 hours, read from the network's payments. Demo accounts are in the house's side, not ranked. Trial accounts are not ranked."}
          </p>
        </section>
      </div>
      <div className="col side-col">
        <section className="panel" aria-label="Be the house">
          <h2>Be the house</h2>
          <p>
            A stake lost goes to the house. A win, it pays. <b>The house can lose.</b>
          </p>
          <a className="main" href="#/house">
            See the house
          </a>
        </section>
      </div>
    </main>
  );
}

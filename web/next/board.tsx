/** The leaderboard: players ranked by what their settled bets made, the house on its own row, demo accounts apart. */
import { useEffect, useState } from "react";
import { day, dollars, net, shortAddress } from "./format.js";
import type { House } from "./use-house.js";

const BOARD_MS = 30_000;
const TOP = 10;

interface Row {
  address: string;
  bets: number;
  won: number | null;
  staked: bigint;
  result: bigint;
}

export function BoardScreen({ house }: { house: House }) {
  const [window, setWindow] = useState<"all" | "day">("all");
  const { loadBoard, board, state, config, address } = house;
  useEffect(() => {
    loadBoard();
    const timer = setInterval(loadBoard, BOARD_MS);
    return () => clearInterval(timer);
  }, [loadBoard]);

  const demo = new Set(board?.accounts.filter((entry) => entry.account.demo).map((entry) => entry.address) ?? []);
  let rows: Row[] = [];
  let houseRow = { bets: 0, staked: 0n, result: 0n };
  if (board && window === "all") {
    rows = board.accounts
      .filter((entry) => !entry.account.demo && entry.account.bets > 0)
      .map(({ address: owner, account }) => ({
        address: owner,
        bets: account.bets,
        won: account.won,
        staked: account.staked,
        result: account.returned - account.staked,
      }));
    houseRow = { bets: Number(state.totals.bets), staked: state.totals.staked, result: state.totals.house_result };
  } else if (board) {
    for (const [owner, day] of board.lastDay) {
      houseRow.bets += day.bets;
      houseRow.staked += day.staked;
      houseRow.result -= day.returned - day.staked;
      if (!demo.has(owner)) rows.push({ address: owner, bets: day.bets, won: null, staked: day.staked, result: day.returned - day.staked });
    }
  }
  rows.sort((left, right) => (right.result > left.result ? 1 : right.result < left.result ? -1 : right.bets - left.bets));
  const mine = rows.findIndex((row) => row.address === address);
  const shown = rows.length <= TOP + 2 ? rows.map((row, index) => ({ row, rank: index + 1 })) : [
    ...rows.slice(0, TOP).map((row, index) => ({ row, rank: index + 1 })),
    ...(mine >= TOP && mine < rows.length - 1 ? [{ row: rows[mine]!, rank: mine + 1 }] : []),
    { row: rows.at(-1)!, rank: rows.length },
  ];
  const ahead = rows.filter((row) => row.result > 0n).length;
  const since = day(Number(state.totals.started));

  return (
    <main className="page">
      <div className="cols">
        <div className="stack">
          <section className="hero-house">
            <p className="label">Leaderboard · since {since}</p>
            <h1 className="display page-h1">Everyone against the house</h1>
            <p className="muted lead-house">
              Players ranked by what their settled bets made or lost. The house has its own row: when the players lose together, it climbs.
            </p>
          </section>

          <section className="panel">
            <div className="panel-head">
              <div className="segmented small-seg">
                <button type="button" className={window === "all" ? "on" : undefined} onClick={() => setWindow("all")}>
                  Since the start
                </button>
                <button type="button" className={window === "day" ? "on" : undefined} onClick={() => setWindow("day")}>
                  Last 24 hours
                </button>
              </div>
              <span className="label hide-phone">
                {rows.length} player{rows.length === 1 ? "" : "s"} · {houseRow.bets.toLocaleString("en-US")} bets settled
              </span>
            </div>
            {board ? (
              <table className="ledger board">
                <thead>
                  <tr>
                    <th className="n rank">#</th>
                    <th>Player</th>
                    <th className="n hide-phone">Bets</th>
                    <th className="n hide-phone">Staked</th>
                    <th className="n">Result</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="house">
                    <td className="n rank" />
                    <td>
                      <span className="who">
                        <span className="avatar house-mark">
                          <i />
                          <i />
                          <i />
                        </span>
                        <span>
                          <b>The house</b>
                          <span className="sub">
                            Everyone who deposited · {state.totals.depositors} depositor{state.totals.depositors === 1 ? "" : "s"}
                          </span>
                        </span>
                      </span>
                    </td>
                    <td className="n hide-phone">{houseRow.bets.toLocaleString("en-US")}</td>
                    <td className="n hide-phone">{dollars(houseRow.staked, 0)}</td>
                    <td className={`n${houseRow.result > 0n ? " money" : ""}`}>{net(houseRow.result)}</td>
                  </tr>
                  {shown.map(({ row, rank }, index) => (
                    <BoardRow
                      key={row.address}
                      row={row}
                      rank={rank}
                      me={row.address === address}
                      operator={row.address === config.operator}
                      gap={index > 0 && rank - shown[index - 1]!.rank > 1 ? rank - shown[index - 1]!.rank - 1 : 0}
                    />
                  ))}
                  {rows.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="faint small">
                        No settled bet {window === "day" ? "in the last 24 hours" : "yet"}.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            ) : (
              <p className="label">Reading every account on Stellar</p>
            )}
            <p className="small faint rule-top" style={{ marginTop: 16 }}>
              Result: what a player's settled bets paid back, minus what they staked. Bets still in play do not count until they settle. Demo accounts, run by Nova to keep the
              house moving, are not ranked: their total is in the summary.
              {window === "day" ? " The last 24 hours are read from the network's events." : ""}
            </p>
          </section>
        </div>

        <aside className="stack">
          <section className="panel">
            <div className="panel-head">
              <h2 className="title">Players or the house?</h2>
              <span className="label">Since {since}</span>
            </div>
            <dl className="kv">
              <dt>Players together</dt>
              <dd className={state.totals.players_net > 0n ? "money" : undefined}>{net(state.totals.players_net)}</dd>
              <dt>Demo accounts, not ranked</dt>
              <dd>{net(state.totals.demo_net)}</dd>
              <dt>The house</dt>
              <dd className={state.totals.house_result > 0n ? "money" : undefined}>{net(state.totals.house_result)}</dd>
              {window === "all" && board ? (
                <>
                  <dt>Players ahead</dt>
                  <dd>
                    {ahead} of {rows.length}
                  </dd>
                </>
              ) : null}
            </dl>
            <p className="small faint rule-top" style={{ marginTop: 16 }}>
              Every dollar a player wins, the house pays. Every stake lost goes to the house. Players, demo accounts and the house always add up to zero.
            </p>
            <a className="secondary" href="#/house" style={{ marginTop: 16 }}>
              Be the house →
            </a>
          </section>
        </aside>
      </div>
    </main>
  );
}

function BoardRow({ row, rank, me, operator, gap }: { row: Row; rank: number; me: boolean; operator: boolean; gap: number }) {
  return (
    <>
      {gap > 0 ? (
        <tr className="gap">
          <td colSpan={5}>
            <span className="faint small">
              · · · {gap} player{gap > 1 ? "s" : ""} between
            </span>
          </td>
        </tr>
      ) : null}
      <tr className={me ? "me" : undefined}>
        <td className="n rank">{rank}</td>
        <td>
          <span className="who">
            <span className="avatar">{row.address.slice(0, 4)}</span>
            <span>
              {me ? <b>You </b> : null}
              {operator ? <b>Nova </b> : null}
              <span className="addr">{shortAddress(row.address)}</span>
              <span className="sub">{row.won === null ? `${row.bets} settled` : `${row.won} won of ${row.bets}`}</span>
            </span>
          </span>
        </td>
        <td className="n hide-phone">{row.bets}</td>
        <td className="n hide-phone">{dollars(row.staked, 0)}</td>
        <td className={`n${row.result > 0n ? " money" : ""}`}>{net(row.result)}</td>
      </tr>
    </>
  );
}

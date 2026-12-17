/** You: the balance, every settled bet net, the bets in play, and what the account can and cannot do. */
import { Kind, valueOf, worth } from "../lib/house.js";
import { endingOf, Ride, Sides, stakeOf, useNow } from "./blocks.js";
import { openBets, paidBets } from "./derive.js";
import { clock, day, dollars, nameOf, net, shortAddress, shortPrice } from "./format.js";
import { rideContext } from "./ride-context.js";
import type { House } from "./use-house.js";
import { refundReason } from "./words.js";

export function YouScreen({ house }: { house: House }) {
  const now = useNow(house.now, 1000);
  const me = house.me?.account;
  const open = openBets(house.me);
  const history = paidBets(house.paid, house.times, house.config, house.landing);
  const inPlay = open.reduce((sum, bet) => sum + stakeOf(bet), 0n);
  const value = valueOf(house.state.house);
  const request = me?.requests[0];
  const pendingIn = request?.kind === Kind.Deposit ? request.amount : 0n;
  const result = me ? me.returned - me.staked : 0n;
  const historyStaked = history.reduce((sum, bet) => sum + stakeOf(bet), 0n);
  const historyBack = history.reduce((sum, bet) => sum + (bet.paid?.back ?? 0n), 0n);
  const explorer = house.network.explorerUrl;

  return (
    <main className="page">
      <div className="cols">
        <div className="stack">
          <section className="hero-house">
            <p className="label">You · account {house.address ? shortAddress(house.address) : ""}</p>
            <h1 className="display page-h1">Your test dollars</h1>
          </section>

          <section className="figures">
            <div className="big">
              <span className="label">Balance</span>
              <span className="figure">{me ? dollars(me.balance) : "…"}</span>
              <span className="small faint">test dollars, free to bet</span>
            </div>
            <div>
              <span className="label">Bets since you started</span>
              <span className={`figure${result > 0n ? " money" : ""}`}>{net(result)}</span>
              <span className="small faint">{me ? `${me.bets} settled: ${me.won} won, ${me.lost} lost, ${me.back} back` : ""}</span>
            </div>
            <div>
              <span className="label">In play</span>
              <span className="figure">{dollars(inPlay)}</span>
              <span className="small faint">
                {open.length} bet{open.length === 1 ? "" : "s"}
              </span>
            </div>
            <div>
              <span className="label">In the house</span>
              <span className="figure">{me ? dollars(worth(me.shares, value)) : "…"}</span>
              <span className="small faint">{pendingIn > 0n ? `+${dollars(pendingIn)} being priced` : request ? "a withdrawal being priced" : "your share"}</span>
            </div>
          </section>

          <section className="panel">
            <div className="panel-head">
              <h2 className="title">History</h2>
              <span className="label">Last 7 days</span>
            </div>
            {house.paid === null ? (
              <p className="label">Reading your payments on Stellar</p>
            ) : history.length === 0 ? (
              <p className="small muted">Your settled bets show here, each with its prices and its settlement.</p>
            ) : (
              <table className="ledger">
                <thead>
                  <tr>
                    <th>Round</th>
                    <th>Bet</th>
                    <th className="n hide-phone">Stake</th>
                    <th className="n hide-phone">Prices</th>
                    <th className="n">Result</th>
                    <th className="n hide-phone">Settled</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((bet) => {
                    const entry = house.times.get(bet.time);
                    const round = entry?.rounds[bet.market];
                    const ending = endingOf(bet, entry, house.config);
                    const stake = stakeOf(bet);
                    const back = bet.paid!.back;
                    const prices =
                      !round || round.start_price === 0n || round.final_price === 0n
                        ? "no price"
                        : round.start_price === round.final_price
                          ? "equal"
                          : `${shortPrice(round.start_price)} → ${shortPrice(round.final_price)}`;
                    const why = round && ending === "back" ? refundReason(round.start_price, round.final_price, house.config) : null;
                    return (
                      <tr key={`${bet.time}-${bet.market}`}>
                        <td className="mono small">
                          {day(bet.time) === day(now) ? "" : `${day(bet.time)} `}
                          {clock(bet.time)}
                        </td>
                        <td className="bet-cell">
                          <Sides bet={bet} short /> {nameOf(house.config.markets[bet.market]!)}{" "}
                          {bet.higher > 0n && bet.lower > 0n ? null : <span className="hide-desk faint small mono">{dollars(stake)}</span>}
                        </td>
                        <td className="n hide-phone">{dollars(stake)}</td>
                        <td className="n faint hide-phone">{prices}</td>
                        <td className={`n${ending === "won" ? " money" : ending === "lost" ? " muted" : ""}`}>
                          {net(back - stake)}
                          {back > 0n && ending !== "back" ? (
                            <span className="faint note">
                              <span className="sep"> · </span>
                              {dollars(back)} paid
                            </span>
                          ) : ending === "back" ? (
                            <span className="faint note">
                              <span className="sep"> · </span>
                              {dollars(back)} back{why === "no price" || why === "equal" ? "" : `, ${why}`}
                            </span>
                          ) : null}
                        </td>
                        <td className="n hide-phone">
                          {explorer && bet.paid!.hash ? (
                            <a href={`${explorer}/tx/${bet.paid!.hash}`} target="_blank" rel="noreferrer">
                              ↗
                            </a>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
            {history.length > 0 ? (
              <p className="small faint rule-top" style={{ marginTop: 16 }}>
                Staked {dollars(historyStaked)} on these bets, got {dollars(historyBack)} back: {net(historyBack - historyStaked)}, the sum of the column. A lost stake stays in the
                house. Older bets count in the figures above; the network keeps their lines for seven days.
              </p>
            ) : null}
          </section>
        </div>

        <aside className="stack">
          <section className="panel">
            <div className="panel-head">
              <h2 className="title">In play</h2>
              <span className="label">
                {open.length} bet{open.length === 1 ? "" : "s"} · {dollars(inPlay)}
              </span>
            </div>
            {open.length === 0 ? (
              <p className="small muted">
                No bet waiting for its result. <a href="#/">Play →</a>
              </p>
            ) : (
              <ol className="track">
                {open.map((bet) => (
                  <Ride key={`${bet.time}-${bet.market}`} bet={bet} context={rideContext(house, now, bet.time)} />
                ))}
              </ol>
            )}
          </section>

          <section className="panel">
            <div className="panel-head">
              <h2 className="title">Account</h2>
              <span className="label">Passkey</span>
            </div>
            <dl className="kv">
              <dt>Signed with</dt>
              <dd className="text">this device's fingerprint</dd>
              <dt>One-tap bets until</dt>
              <dd>{house.secondKeyUntil && !house.needsFingerprint ? day(house.secondKeyUntil) : "not allowed yet"}</dd>
              <dt>After that</dt>
              <dd className="text">one fingerprint again</dd>
              {house.address && explorer ? (
                <>
                  <dt>Address on Stellar</dt>
                  <dd>
                    <a href={`${explorer}/contract/${house.address}`} target="_blank" rel="noreferrer">
                      {shortAddress(house.address)} ↗
                    </a>
                  </dd>
                </>
              ) : null}
            </dl>
            <p className="small faint rule-top" style={{ marginTop: 16 }}>
              Test dollars live inside Nova's contract. They are worth nothing, cannot be sent out of Nova, and do not show in a Stellar wallet.
            </p>
          </section>
        </aside>
      </div>
    </main>
  );
}

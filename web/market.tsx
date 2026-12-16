/** One market: its last average, the last hour in blocks, its recent rounds, and the bet on the open round. */
import { Outcome, Side } from "../lib/house.js";
import { openTime, Past, Ride, SideTag, Steps, useArrived, useNow } from "./blocks.js";
import { openBets, outcomeOf } from "./derive.js";
import { clock, clockSeconds, countdown, nameOf, price } from "./format.js";
import { BetButtons, type BetProps, rideContext, Stake } from "./play.js";
import { duration, durationAdjective, oracleWords, refundCases, theLast } from "./words.js";

const RECENT = 12;
const TABLE = 6;

export function MarketScreen({ house, market: name, stake, setStake, choose }: BetProps & { market: string }) {
  const now = useNow(house.now);
  const { step } = house;
  const blocks = window.innerWidth < 701 ? 6 : 12;
  const market = house.config.markets.indexOf(name);
  const records = house.records.get(name);
  const last = records?.at(-1);
  const arrived = useArrived(last?.timestamp);
  const close = openTime(now, step);
  const mine = openBets(house.me).filter((bet) => bet.market === market);

  // The rounds whose final price is written: the newest closed two blocks before the last record.
  const newest = (last?.timestamp ?? close - 2 * step) - 2 * step;
  const recent = Array.from({ length: RECENT }, (_, index) => newest - index * step)
    .map((time) => ({ time, found: outcomeOf(time, market, name, step, house.times, house.records, house.config) }))
    .filter((row) => row.found !== null);

  return (
    <main className="page with-sticky">
      <p className="small faint" style={{ marginBottom: 18 }}>
        <a href="#/" style={{ textDecoration: "none" }}>
          ← Play
        </a>
      </p>
      <div className="cols">
        <div className="stack">
          <section className="market-title">
            <span className="ticker big">{name}</span>
            <div>
              <h1 className="display page-h1">{nameOf(name)}</h1>
              <p className="muted">Will the final price beat the start price? Both are the oracle's {durationAdjective(step)} averages.</p>
            </div>
          </section>

          <section className="figures">
            <div className="big">
              <span className="label">Last average</span>
              <span key={last?.timestamp} className={`figure${arrived ? " arrive" : ""}`}>
                {last ? price(last.price, name) : "…"}
              </span>
              <span className="small faint">{last ? `${clock(last.timestamp - step)} to ${clock(last.timestamp)}` : "Reading the oracle"}</span>
            </div>
            <div>
              <span className="label">Bets close</span>
              <span className="figure">{countdown(close - now)}</span>
              <span className="small faint">Round of {clock(close)}</span>
            </div>
            <div>
              <span className="label">Start price</span>
              <span className="figure faint">{clock(close + step)}</span>
              <span className="small faint">
                Average of {clock(close)} to {clock(close + step)}
              </span>
            </div>
            <div>
              <span className="label">Result</span>
              <span className="figure faint">{clock(close + 2 * step)}</span>
              <span className="small faint">
                Average of {clock(close + step)} to {clock(close + 2 * step)}
              </span>
            </div>
          </section>

          <section className="panel">
            <div className="panel-head">
              <h2 className="title">
                {theLast(blocks * step)}, in {durationAdjective(step)} blocks
              </h2>
              <span className="label hide-phone">{oracleWords(house.network).source}</span>
            </div>
            <Steps
              className="steps chart"
              records={records}
              now={now}
              step={step}
              blocks={blocks}
              future={3}
              labels={["BETS", "START", "FINAL"]}
              ticksEvery={3}
              top={22}
              bottom={8}
            />
            <p className="small faint" style={{ marginTop: 14 }}>
              Each step is one record written on Stellar: the average price of the {duration(step)} before it. There is no price between two records, so none is drawn.
            </p>
          </section>

          <section className="panel">
            <div className="panel-head">
              <h2 className="title">Recent rounds</h2>
              <Past outcomes={[...recent].reverse().map((row) => row.found!.outcome)} />
            </div>
            <table className="ledger">
              <thead>
                <tr>
                  <th>Round</th>
                  <th className="n">Start</th>
                  <th className="n">Final</th>
                  <th>Result</th>
                  <th className="n hide-phone">Settled</th>
                </tr>
              </thead>
              <tbody>
                {recent.slice(0, TABLE).map(({ time, found }) => {
                  const settlement = house.settlements.get(time);
                  const entry = house.times.get(time);
                  return (
                    <tr key={time}>
                      <td className="mono small">{clock(time)}</td>
                      <td className="n">{found!.start ? price(found!.start, name) : "no price"}</td>
                      <td className="n">{found!.final ? price(found!.final, name) : "no price"}</td>
                      <td>
                        {found!.outcome === Outcome.Higher ? (
                          <SideTag side={Side.Higher} />
                        ) : found!.outcome === Outcome.Lower ? (
                          <SideTag side={Side.Lower} />
                        ) : (
                          <span className="tag plain">Stakes back</span>
                        )}
                      </td>
                      <td className="n hide-phone">
                        {settlement && house.network.explorerUrl ? (
                          <a href={`${house.network.explorerUrl}/tx/${settlement.hash}`} target="_blank" rel="noreferrer">
                            {clockSeconds(Number(entry?.settled_at ?? 0n))} ↗
                          </a>
                        ) : found!.settled ? (
                          <span className="faint">{clockSeconds(Number(entry!.settled_at))}</span>
                        ) : (
                          <span className="faint">no bets</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="small faint rule-top" style={{ marginTop: 14 }}>
              A round nobody bet on is not settled on Stellar: its result here is read from the same two records.
            </p>
          </section>
        </div>

        <aside className="stack">
          <section className="panel hide-phone">
            <div className="panel-head">
              <h2 className="title">Bet on the {clock(close)} round</h2>
              <span className="label">{countdown(close - now)} left</span>
            </div>
            <Stake house={house} stake={stake} setStake={setStake} bare />
            <div style={{ marginTop: 14 }}>
              <BetButtons house={house} market={market} stake={stake} choose={choose} tall />
            </div>
            <dl className="kv" style={{ marginTop: 18 }}>
              <dt>{refundCases(house.config)}</dt>
              <dd>stake back</dd>
              <dt>Your fee</dt>
              <dd>none</dd>
            </dl>
          </section>

          {mine.length > 0 ? (
            <section className="panel">
              <div className="panel-head">
                <h2 className="title">Your {nameOf(name)} bets</h2>
                <span className="label">{mine.length} in play</span>
              </div>
              <ol className="track">
                {mine.map((bet) => (
                  <Ride key={bet.time} bet={bet} context={rideContext(house, now, bet.time)} showMarket={false} />
                ))}
              </ol>
            </section>
          ) : null}

          <section className="panel flat">
            <h2 className="title" style={{ marginBottom: 12 }}>
              How a round settles
            </h2>
            <ol className="rules">
              <li>
                <span className="mono">1</span>
                <p>Bets close at the round's time, before its start price begins to form.</p>
              </li>
              <li>
                <span className="mono">2</span>
                <p>
                  Start price: the oracle's average of the next {duration(step)}. Final price: the {duration(step)} after.
                </p>
              </li>
              <li>
                <span className="mono">3</span>
                <p>Higher wins if the final price is above the start. {refundCases(house.config)}: every stake comes back.</p>
              </li>
              <li>
                <span className="mono">4</span>
                <p>Anyone can settle once both prices exist. Our server does it as soon as the final price is written.</p>
              </li>
            </ol>
          </section>
        </aside>
      </div>
      <div className="stickybet">
        <BetButtons house={house} market={market} stake={stake} choose={choose} tall />
      </div>
    </main>
  );
}

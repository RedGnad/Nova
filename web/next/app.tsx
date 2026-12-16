/** Nova's second page: the frame, the four tabs, and the sheets a bet opens. */
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { DOLLAR, type Side } from "../../lib/house.js";
import { openTime, useNow } from "./blocks.js";
import { BoardScreen } from "./board.js";
import { countdown, dollars, shortAddress } from "./format.js";
import { HouseScreen } from "./house-screen.js";
import { MarketScreen } from "./market.js";
import { PlayScreen, Welcome } from "./play.js";
import { type Choice, FirstBetSheet, PlacedSheet, RunningSheet } from "./sheets.js";
import { type House, useHouse } from "./use-house.js";
import { YouScreen } from "./you.js";
import { duration } from "./words.js";

type Tab = "play" | "house" | "leaderboard" | "you";

function useRoute(): string[] {
  const read = () => location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const changed = () => {
      setRoute(read());
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", changed);
    return () => window.removeEventListener("hashchange", changed);
  }, []);
  return route;
}

export function App() {
  const { house, running, error } = useHouse();
  const route = useRoute();
  const [stake, setStake] = useState(10n);
  const [asking, setAsking] = useState<Choice | null>(null);
  const [placed, setPlaced] = useState<{ choice: Choice; hash: string; seconds: number } | null>(null);

  const place = useCallback(
    async (choice: Choice) => {
      if (!house) return;
      setAsking(null);
      const done = await house.bet(choice.time, choice.market, choice.side, choice.amount);
      if (done) setPlaced({ choice, ...done });
    },
    [house],
  );

  /** A bet button: a visitor first gets an account, a first bet asks for the second fingerprint, the others go. */
  const choose = useCallback(
    async (market: number, side: Side) => {
      if (!house) return;
      const amount = stake * DOLLAR;
      if (!house.address && !(await house.create())) return;
      const choice = { time: openTime(house.now(), house.step), market, side, amount };
      if (house.needsFingerprint || !house.address) setAsking(choice);
      else void place(choice);
    },
    [house, place, stake],
  );

  if (!house) {
    return (
      <Frame tab="play" house={null}>
        <main className="page">
          <p className="label">{error ? "Stellar could not be reached" : (running?.step ?? "Reaching Stellar")}</p>
          {error ? <p className="muted" style={{ marginTop: 12 }}>{error}</p> : null}
        </main>
      </Frame>
    );
  }

  const [first, second] = route;
  const tab: Tab = first === "house" ? "house" : first === "leaderboard" ? "leaderboard" : first === "you" ? "you" : "play";
  let screen: ReactNode;
  if (first === "market" && second && house.config.markets.includes(second)) {
    screen = <MarketScreen house={house} market={second} stake={stake} setStake={setStake} choose={choose} />;
  } else if (tab === "house") {
    screen = <HouseScreen house={house} />;
  } else if (tab === "leaderboard") {
    screen = <BoardScreen house={house} />;
  } else if (tab === "you") {
    screen = house.address ? <YouScreen house={house} /> : <Welcome house={house} stake={stake} setStake={setStake} choose={choose} />;
  } else {
    screen = house.address ? (
      <PlayScreen house={house} stake={stake} setStake={setStake} choose={choose} />
    ) : (
      <Welcome house={house} stake={stake} setStake={setStake} choose={choose} />
    );
  }

  return (
    <Frame tab={tab} house={house}>
      {screen}
      {error ? (
        <div className="toast" role="alert">
          <p>{error}</p>
          <button type="button" className="secondary" onClick={house.clearError}>
            Close
          </button>
        </div>
      ) : null}
      {running ? <RunningSheet running={running} /> : null}
      {!running && asking ? (
        <FirstBetSheet house={house} choice={asking} confirm={() => void place(asking)} cancel={() => setAsking(null)} />
      ) : null}
      {!running && !asking && placed ? <PlacedSheet house={house} placed={placed} close={() => setPlaced(null)} /> : null}
    </Frame>
  );
}

function Frame({ tab, house, children }: { tab: Tab; house: House | null; children: ReactNode }) {
  const on = (name: Tab) => (tab === name ? "on" : undefined);
  const balance = house?.me?.account.balance;
  const purse = (phone: boolean) =>
    house && !house.address ? (
      <div className="purse">
        <button type="button" className="primary slim" onClick={() => void house.create()}>
          Create account
        </button>
      </div>
    ) : (
      <div className="purse">
        <div className="balance">
          <b>{balance === undefined ? "…" : dollars(balance)}</b>
          <span>Test dollars</span>
        </div>
        {!phone && house?.address ? <span className="avatar">{shortAddress(house.address).slice(0, 4)}</span> : null}
      </div>
    );
  return (
    <>
      <div className="testnet">
        <span>
          <b>{house?.network.madeUpPrices ? "Local network" : "Stellar testnet"}</b>
        </span>
        <span>
          Test dollars only<span className="long">. They are worth nothing</span>
          {house?.network.madeUpPrices ? ". Made-up prices" : ""}.
        </span>
      </div>
      <header className="topbar">
        <Logo />
        <nav className="nav">
          <a className={on("play")} href="#/">
            Play
          </a>
          <a className={on("house")} href="#/house">
            House
          </a>
          <a className={on("leaderboard")} href="#/leaderboard">
            Leaderboard
          </a>
          <a className={on("you")} href="#/you">
            You
          </a>
        </nav>
        {purse(false)}
      </header>
      <header className="phonebar">
        <Logo />
        {purse(true)}
      </header>
      {children}
      <nav className="tabbar">
        <a className={on("play")} href="#/">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
            <rect x="2.5" y="7" width="5" height="10" rx="1" />
            <rect x="9.5" y="7" width="5" height="10" rx="1" />
            <rect x="16.5" y="7" width="5" height="10" rx="1" fill="currentColor" />
          </svg>
          Play
        </a>
        <a className={on("house")} href="#/house">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
            <path d="M3 9.5 12 4l9 5.5" />
            <path d="M5 10v8M9.7 10v8M14.3 10v8M19 10v8M3 20h18" />
          </svg>
          House
        </a>
        <a className={on("leaderboard")} href="#/leaderboard">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
            <rect x="3" y="12" width="5" height="8" rx="1" />
            <rect x="9.5" y="5" width="5" height="15" rx="1" />
            <rect x="16" y="9" width="5" height="11" rx="1" />
          </svg>
          Ranks
        </a>
        <a className={on("you")} href="#/you">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
            <circle cx="12" cy="8.5" r="3.5" />
            <path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5" />
          </svg>
          You
        </a>
      </nav>
    </>
  );
}

function Logo() {
  return (
    <a className="logo" href="#/">
      <span className="mark">
        <i />
        <i />
        <i />
      </span>
      <span className="word">nova</span>
    </a>
  );
}

/** The one clock of the three markets. */
export function Tick({ house }: { house: House }) {
  const now = useNow(house.now);
  const { step } = house;
  const close = openTime(now, step);
  const from = close - step;
  const elapsed = now - from;
  const minute = step / 5;
  return (
    <section className="tick">
      <div>
        <p className="label">Bets close in</p>
        <p className="clock">{countdown(close - now)}</p>
      </div>
      <div className="when">
        <p className="label">
          Round of {clockOf(close)}
          <span className="hide-phone"> · one clock for three markets</span>
        </p>
        <p className="lead">
          <b>{clockOf(close)}</b> bets close · <b>{clockOf(close + step)}</b> start price · <b>{clockOf(close + 2 * step)}</b> result.
          <span className="hide-phone"> Each price is the oracle's average of {duration(step)}.</span>
        </p>
      </div>
      <div className="tickbar">
        {Array.from({ length: 5 }, (_, index) => {
          const fill = Math.max(0, Math.min(1, (elapsed - index * minute) / minute));
          return (
            <i
              key={index}
              className={fill >= 1 ? "full" : fill > 0 ? "part" : undefined}
              style={{ "--p": `${(fill * 100).toFixed(1)}%` } as React.CSSProperties}
            />
          );
        })}
      </div>
      <div className="tickfoot">
        <span className="label">{clockOf(from)}</span>
        <span className="label hide-phone">The oracle writes one average every {duration(step)}</span>
        <span className="label">{clockOf(close)}</span>
      </div>
    </section>
  );
}

const clockOf = (seconds: number) =>
  new Date(seconds * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });


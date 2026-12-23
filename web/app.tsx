/** Nova's page: its shell (the blue band, the navigation, the footer) and its five pages. */
import { type CSSProperties, type ReactNode, useEffect, useState } from "react";
import { openTime } from "./blocks.js";
import { BoardHero, BoardScreen } from "./board.js";
import { clock, countdown, dollars, nameOf, price, shortAddress } from "./format.js";
import { HouseHero, HouseScreen } from "./house.js";
import { MarketPanels } from "./market.js";
import { CheckingNote, FirstBet, Help, Mark, PlayHero, PlayScreen, Roll, useTick, type Wanted } from "./play.js";
import { priceLate } from "./strips.js";
import { TrialOpener } from "./trial.js";
import { RunningSheet } from "./sheets.js";
import { useBets } from "./use-bets.js";
import { useFeed } from "./use-feed.js";
import { type House, useHouse } from "./use-house.js";
import { useLanding } from "./use-landing.js";
import { YouHero, YouScreen } from "./you.js";

type Tab = "Play" | "House" | "Leaderboard" | "You";
const TABS: { name: Tab; path: string; icon: ReactNode }[] = [
  { name: "Play", path: "#/", icon: <path d="M8 20V6M8 6 4 10M8 6l4 4M16 4v14M16 18l-4-4M16 18l4-4" /> },
  { name: "House", path: "#/house", icon: <path d="M4 20V9l8-5 8 5v11zM10 20v-6h4v6" /> },
  { name: "Leaderboard", path: "#/leaderboard", icon: <path d="M4 20v-7h5v7M9.5 20V5h5v15M15 20v-10h5v10" /> },
  {
    name: "You",
    path: "#/you",
    icon: (
      <>
        <circle cx="12" cy="8" r="4" />
        <path d="M4 20.5c1-4.5 4-6 8-6s7 1.5 8 6" />
      </>
    ),
  },
];
/** Set once a bet of this browser went in: from the next visit, Play leaves the opening sentence out (House keeps it). */
const PLAYED = "nova-played";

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

const remembered = () => {
  try {
    return localStorage.getItem(PLAYED) === "1";
  } catch {
    return false;
  }
};

export function App() {
  const { house, running, error } = useHouse();
  const route = useRoute();
  const [stake, setStake] = useState(10n);
  const [help, setHelp] = useState(false);
  // The account tray opened on purpose, with no bet behind it: from House at its first step, from You to find an
  // account already made. And, while an account is being opened, whether it is one already made.
  const [opening, setOpening] = useState<Wanted | null>(null);
  const [accountOpening, setAccountOpening] = useState<boolean | null>(null);
  const [trialOpening, setTrialOpening] = useState(false);
  // Decided when the page loads, never during a visit.
  const [returning] = useState(remembered);
  const bets = useBets(house);
  const feed = useFeed(house?.visible ?? true, house?.network.house ?? null);

  const wentIn = bets.bets.some((bet) => bet.phase === "in");
  useEffect(() => {
    if (!wentIn) return;
    try {
      localStorage.setItem(PLAYED, "1");
    } catch {
      // Then the sentence stays.
    }
  }, [wentIn]);

  const [first, second] = route;
  const tab: Tab = first === "house" ? "House" : first === "leaderboard" ? "Leaderboard" : first === "you" ? "You" : "Play";
  const market = house && first === "market" && second ? house.config.markets.indexOf(second) : -1;
  // A result arriving on the cards: the balance shown waits for its payment to land. Display only.
  const landing = useLanding(house, bets.reading, tab === "Play");
  // Five markets on Play: from 900 px, what rises from the bottom comes up in the sixth place's column.
  const fivePlay = Boolean(house && tab === "Play" && market < 0 && house.config.markets.length > 3);

  let screen: ReactNode = null;
  if (house) {
    if (market >= 0) {
      screen = (
        <PlayScreen house={house} bets={bets} feed={feed} stake={stake} setStake={setStake} landing={landing} only={market} openAccount={() => setOpening("explain")} startOver={() => setOpening("fresh")}>
          <MarketPanels house={house} market={market} />
        </PlayScreen>
      );
    } else if (tab === "House") {
      screen = <HouseScreen house={house} bets={bets} running={running?.step ?? null} openAccount={() => setOpening("explain")} />;
    } else if (tab === "Leaderboard") {
      screen = <BoardScreen house={house} lasting={() => setOpening("lasting")} />;
    } else if (tab === "You") {
      screen = (
        <YouScreen house={house} bets={bets} opening={accountOpening} findAccount={() => setOpening("found")} ask={setOpening} trialOpening={trialOpening} />
      );
    } else {
      screen = <PlayScreen house={house} bets={bets} feed={feed} stake={stake} setStake={setStake} landing={landing} openAccount={() => setOpening("explain")} startOver={() => setOpening("fresh")} />;
    }
  }

  return (
    <div className={`app${bets.blocked ? " checking" : ""}${returning ? " returning" : ""}${fivePlay ? " five-play" : ""}`}>
      <div className="band">
        <header className="bar">
          <a className="logo" href="#/" aria-label="Nova">
            <svg viewBox="0 0 40 40" aria-hidden="true">
              <path d="M6 36A2 2 0 0 1 4 34L4 13.83A2 2 0 0 1 4.59 12.41L11.49 5.51A2 2 0 0 1 14.41 5.61L25.25 18A1 1 0 0 0 27 17.34L27 6A2 2 0 0 1 29 4L34 4A2 2 0 0 1 36 6L36 26.17A2 2 0 0 1 35.41 27.59L28.51 34.49A2 2 0 0 1 25.59 34.39L14.75 22A1 1 0 0 0 13 22.66L13 34A2 2 0 0 1 11 36Z" />
            </svg>
            <span>nova</span>
          </a>
          <nav className="nav" aria-label="Screens">
            {TABS.map(({ name, path, icon }) => (
              <a key={name} href={path} className={tab === name ? "on" : undefined} aria-current={tab === name ? "page" : undefined}>
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  {icon}
                </svg>
                {name}
              </a>
            ))}
          </nav>
          {/* Before the balance, as in the side bar. Its name is the words it shows (WCAG 2.5.3), "How it works" at
              every width; where the bar draws "?" alone, those words are still read (play.css). */}
          {tab === "Play" && market < 0 ? (
            <button type="button" className="help" onClick={() => setHelp(true)}>
              <i aria-hidden="true">?</i>
              <span className="help-words">How it works</span>
            </button>
          ) : null}
          <p className="purse">
            <Roll text={bets.balance === null ? "$…" : dollars(bets.balance - landing.held)} />
            <span>Test dollars</span>
            <a className="who" href="#/you">
              {accountLine(house, accountOpening, trialOpening)}
            </a>
          </p>
        </header>
        {house && tab === "Play" && market < 0 ? <PlayHero house={house} held={landing.houseHeld} /> : null}
        {house && tab === "House" ? <HouseHero house={house} /> : null}
        {house && tab === "You" ? <YouHero house={house} bets={bets} /> : null}
        {house && tab === "Leaderboard" ? <BoardHero house={house} /> : null}
        {house && market >= 0 ? <MarketHero house={house} market={market} /> : null}
      </div>

      {house ? (
        screen
      ) : (
        <main className="play">
          <p className="waiting" role="status">
            {error ?? running?.step ?? "Reaching Stellar"}
          </p>
        </main>
      )}

      {house?.network.madeUpPrices ? (
        <footer>
          <p className="made-up">
            On this local network the prices are made up by a stand-in for the oracle, and every dollar is a test dollar.
          </p>
        </footer>
      ) : null}

      {house ? (
        <>
          <Title house={house} />
          <FirstBet house={house} bets={bets} wanted={opening} done={() => setOpening(null)} opening={setAccountOpening} />
          <TrialOpener house={house} bets={bets} find={() => setOpening("found")} onOpening={setTrialOpening} />
          <CheckingNote bets={bets} />
          {bets.tell ? (
            <p className="later" role="status">
              {bets.tell.text}
            </p>
          ) : null}
          {help ? <Help house={house} close={() => setHelp(false)} /> : null}
        </>
      ) : null}
      {house && (running || error) ? (
        <>
          {error ? (
            <div className="toast" role="alert">
              <p>{error}</p>
              <button type="button" onClick={house.clearError}>
                Close
              </button>
            </div>
          ) : null}
          {/* On House, a request under way is its strip, and the page stays in reach. */}
          {running && tab !== "House" ? <RunningSheet running={running} /> : null}
        </>
      ) : null}
    </div>
  );
}

/**
 * The account's state under the balance, in the side bar from 1440 px. Read as the balance is: "No account yet" only
 * once this browser was read and holds none, an account it made and could not open is never shown as none, and
 * nothing is said before the reading. `opening`: while an account is being opened, whether it is one already made.
 */
function accountLine(house: House | null, opening: boolean | null, trialOpening: boolean): string {
  if (opening !== null) return opening ? "Finding your account" : "Opening your account";
  if (trialOpening) return "Opening a trial account";
  if (!house) return "Reading your account";
  // A trial account says where it lives; an account that lasts shows its address.
  if (house.trial) return "Only in this browser";
  if (house.address) return shortAddress(house.address);
  if (house.opening.kind === "unopened") return "Account not opened";
  return "No account yet";
}

/** One market's band: back to all markets, the others to pass from one to the next, its last average, the clock. */
function MarketHero({ house, market }: { house: House; market: number }) {
  const now = useTick(house);
  const name = house.config.markets[market]!;
  const last = house.records.get(name)?.at(-1);
  const open = openTime(now, house.step);
  const closing = now >= open - 5;
  const left = closing ? open - now : open - 5 - now;
  const late = priceLate(house, name, now);
  return (
    <section className="hero one">
      {/* The markets in the contract's order, the one shown in white; on a phone the logos alone, each named for a screen reader. */}
      <nav className="markets" aria-label="Markets">
        <a className="back" href="#/" aria-label="All markets">
          ←<span className="words"> All markets</span>
        </a>
        {house.config.markets.map((one) => (
          <a key={one} className={`pick${one === name ? " on" : ""}`} href={`#/market/${one}`} aria-label={nameOf(one)} aria-current={one === name ? "page" : undefined}>
            <Mark market={one} />
            <span className="name" aria-hidden="true">
              {nameOf(one)}
            </span>
          </a>
        ))}
      </nav>
      <p className="fact">
        <span>{nameOf(name)}, last average</span>
        <Roll text={last ? price(last.price, name) : "$…"} />
        <small>{last ? `${clock(last.timestamp - house.step)} to ${clock(last.timestamp)}${late ? ", next price late" : ""}` : ""}</small>
      </p>
      <p className="time">
        <span>{closing ? "next round" : "left to bet"}</span>
        <Roll text={countdown(left).replace(/^0(\d:)/, "$1")} />
        <i className="left">
          <i style={{ "--left": closing ? 0 : Math.max(0, left / house.step) } as CSSProperties} />
        </i>
      </p>
    </section>
  );
}

/** The tab's title gives the time left to bet: "3:53 · Nova". */
function Title({ house }: { house: House }) {
  const now = useTick(house);
  const open = openTime(now, house.step);
  const closing = now >= open - 5;
  const text = countdown(closing ? open - now : open - 5 - now).replace(/^0(\d:)/, "$1");
  useEffect(() => {
    document.title = `${text} · Nova`;
  }, [text]);
  useEffect(() => () => void (document.title = "Nova"), []);
  return null;
}

/** Everything the page knows about the second contract, kept up to date from the chain. */
import { Config as SdkConfig, rpc } from "@stellar/stellar-sdk";
import { useCallback, useEffect, useRef, useState } from "react";
import { type Bet, fresh, type Kept, type Reading, type Stamp, wentFrom } from "../lib/bets.js";
import { ChainError, nonceSpent, noncesSpent } from "../lib/chain.js";
import {
  type Account,
  type AccountView,
  betCall,
  depositCall,
  type HouseConfig,
  HouseError,
  type HouseNetwork,
  type HouseState,
  type PaidEvent,
  readAccountLedger,
  readAccounts,
  closedAt,
  readEvents,
  readOracleLast,
  readRecords,
  readState,
  readStateAndTimes,
  readTimes,
  type OracleRecord,
  type SettledEvent,
  type Time,
  toPaid,
  toSettled,
  withdrawCall,
} from "../lib/house.js";
import { markRead, missingTimes } from "../lib/times.js";
import type { Network } from "../lib/network.js";
import type { Opening } from "../lib/opening.js";
import { readTrialAccounts } from "../lib/trial.js";
import { NotOpenYet, NotTaken, type Placed, Plain, PlayerAccount, type Signed, type Step, Unconfirmed } from "./player.js";
import { keptCalls, settleKept } from "./kept.js";

/** Once per ledger. */
const REFRESH_MS = 5_000;
/** Records read per market: the oracle answers nothing above 20 (testnet, 16 Dec 2026), and gives one more. */
const RECORDS_READ = 20;
/** The ledgers the leaderboard reads back for its last 24 hours: about 30 hours at five seconds each. */
const DAY_LEDGERS_READ = 21_600;
/** Times read once at the start: two days, for the house's figures over 24 hours. */
const TIMES_AT_START = 2 * 288;
/**
 * How often the page looks for new settlements and new payments of its player, besides the moment a settlement or a
 * payment shows in the contract's entries, which asks at once.
 */
const EVENTS_MS = 60_000;
/** How often the page looks for a record due and not read yet. */
const RECORDS_MS = 5_000;
const LEDGER_SECONDS = 5;
/** Reads of the nonces on their way that answer from an earlier ledger than the reading, before it waits for the next. */
const FATE_READS = 3;
/** The most nonces one request of the network takes. */
const FATES_PER_READ = 200;

export interface Running {
  step: string;
  since: number;
}

export interface Done {
  /** Null when it went through in a transaction whose hash we never got. */
  hash: string | null;
  seconds: number;
}

export interface Board {
  accounts: { address: string; account: Account }[];
  /** Per account, the rounds closed in the last 24 hours and paid: bets settled, staked, paid back. */
  lastDay: Map<string, { bets: number; staked: bigint; returned: bigint }>;
  /** The accounts read as trial accounts, never ranked. One whose first signer could not be read is not among them. */
  trial: Set<string>;
  readAt: number;
}

/** What the page's bets hear of a deposit or a withdrawal on its way. */
export interface Track {
  /** Signed, its nonce known, before its first sending. */
  signed: (nonce: string) => void;
  step: (step: Step) => void;
  /** Went in at this ledger. */
  took: (ledger: number) => void;
  /** Did not go in, or its fate is unknown. */
  failed: (unknown: boolean) => void;
}

export interface House {
  network: Network & { house: string };
  target: HouseNetwork & { oracle: string };
  config: HouseConfig;
  step: number;
  /** Seconds, on the server's clock and not the visitor's. */
  now: () => number;
  state: HouseState;
  address: string | null;
  /** Whether this browser's account is open, absent, or made here and not opened now: see lib/opening.ts. */
  opening: Opening;
  /** True while the account open is this browser's trial account: not ranked, kept in this browser only. */
  trial: boolean;
  needsFingerprint: boolean;
  /** When the second key stops signing, in seconds, or null when there is none. */
  secondKeyUntil: number | null;
  me: AccountView | null;
  /** The account as the chain gave it, with the ledger it was read at; null for a visitor or until read. */
  reading: Reading | null;
  /** False while the tab is hidden: nothing is read then, except bets on their way. */
  visible: boolean;
  /**
   * True once the chain and the oracle have both been read since the tab was last shown. Until then, what hangs on a
   * record or a settlement read since (a price late, a count to a payment) is not said.
   */
  caughtUp: boolean;
  times: Map<number, Time>;
  /** The times the last read asked for: one of them absent from `times` has no bet yet. Until then, nothing is known. */
  timesRead: Set<number>;
  /**
   * The closed times read after their close (lib/times.ts): one absent from `times` had nobody betting. A closed time
   * not in it is unknown, never a round of $0. The gaps a hidden tab or a failed read leave are read again.
   */
  pastRead: Set<number>;
  records: Map<string, OracleRecord[]>;
  settlements: Map<number, SettledEvent>;
  /** Who staked the last settled time, read from its payments; null until read. */
  lastStakes: LastStakes | null;
  /** The player's paid bets of the last seven days, oldest first; null until read once. */
  paid: PaidEvent[] | null;
  /** When the first ledger searched for them closed, in seconds: older payments are no longer kept by the network. */
  paidSince: number | null;
  /** The player's seats paid since this page opened whose payment event is not read yet: shown at once from the outcome. */
  landing: Seat[];
  board: Board | null;
  loadBoard: () => void;
  create: () => Promise<boolean>;
  recover: () => Promise<boolean>;
  /**
   * The first bet's steps, without the sheet: they throw, and the tray says what happened. Answers whether the account
   * now open still needs its second fingerprint, read from the account itself rather than from a figure on screen,
   * which may still be the one of the account open before.
   */
  open: (found: boolean, report: (step: string) => void) => Promise<boolean>;
  /**
   * No fingerprint: opens this browser's trial account. Throws, and the page says what happened; see
   * PlayerAccount.openTrial.
   */
  openTrial: (report: (step: string) => void) => Promise<void>;
  /** Tries again to open the account this browser made, without a fingerprint. Never throws. */
  reopen: () => Promise<Opening>;
  allow: (report: (step: string) => void) => Promise<void>;
  /** Signs and sends one bet; see PlayerAccount.signed for what each answer means. */
  signBet: (bet: Bet, hooks: { keep: (signed: Signed) => void; onHash: (hash: string) => void; onStep: (step: Step) => void }) => Promise<Placed>;
  /** Reads the chain now, as after a bet went in. */
  readNow: () => void;
  /** The nonces of this page's calls whose fate is open: each reading comes with their fates (lib/bets.ts, rule 7). */
  follow: (nonces: string[]) => void;
  /** Whether a signed call's nonce is used, read on the chain: see lib/bets.ts `judge`. */
  readNonce: (account: string, nonce: string) => ReturnType<typeof nonceSpent>;
  /** `track` hears the request's nonce and its fate, for the page's bets to hold it back (lib/bets.ts, rule 6). */
  deposit: (amount: bigint, track?: Track) => Promise<Done | null>;
  withdraw: (shares: bigint, track?: Track) => Promise<Done | null>;
  clearError: () => void;
}

/** The stakes of one settled time: all of them, and those of the demo accounts run by Nova. */
export interface LastStakes {
  time: number;
  total: bigint;
  demo: bigint;
  /** False while some seats are not paid yet: the split then covers only those paid. */
  complete: boolean;
}

export interface Seat {
  time: number;
  higher: bigint[];
  lower: bigint[];
}

interface Base {
  network: Network & { house: string };
  target: HouseNetwork & { oracle: string };
  server: rpc.Server;
  config: HouseConfig;
  account: PlayerAccount;
  skew: number;
}

export function useHouse(): { house: House | null; running: Running | null; error: string | null } {
  const [base, setBase] = useState<Base | null>(null);
  const [state, setState] = useState<HouseState | null>(null);
  const [address, setAddress] = useState<string | null>(null);
  const [opening, setOpening] = useState<Opening>({ kind: "none" });
  const [trial, setTrial] = useState(false);
  const [needsFingerprint, setNeedsFingerprint] = useState(true);
  const [secondKeyUntil, setSecondKeyUntil] = useState<number | null>(null);
  const [me, setMe] = useState<AccountView | null>(null);
  const [reading, setReading] = useState<Reading | null>(null);
  const [visible, setVisible] = useState(() => document.visibilityState !== "hidden");
  // When the tab was last shown, and what has been read since: the chain's entries, the oracle's records.
  const shownAt = useRef(Date.now());
  const [readSince, setReadSince] = useState({ chain: false, oracle: false });
  const followRef = useRef<string[]>([]);
  const stateRef = useRef<HouseState | null>(null);
  const meRef = useRef<AccountView | null>(null);
  const [times, setTimes] = useState<Map<number, Time>>(new Map());
  const [timesRead, setTimesRead] = useState<Set<number>>(new Set());
  const [pastRead, setPastRead] = useState<Set<number>>(new Set());
  const pastRef = useRef<Set<number>>(new Set());
  const filling = useRef(false);
  const [records, setRecords] = useState<Map<string, OracleRecord[]>>(new Map());
  const [settlements, setSettlements] = useState<Map<number, SettledEvent>>(new Map());
  const [paid, setPaid] = useState<PaidEvent[] | null>(null);
  const [paidSince, setPaidSince] = useState<number | null>(null);
  // The times of the player's payments, read like the past times: a result is unknown until its time is.
  const paidRef = useRef<PaidEvent[] | null>(null);
  paidRef.current = paid;
  const [board, setBoard] = useState<Board | null>(null);
  const [running, setRunning] = useState<Running | null>({ step: "Reaching Stellar", since: Date.now() });
  const [error, setError] = useState<string | null>(null);
  const timesRef = useRef(times);
  const recordsRef = useRef(records);
  /** The seats last seen in `bets_open`, by time, and the seats paid since whose event has not come yet. */
  const openSeen = useRef<{ player: string | null; seats: Map<number, Seat> }>({ player: null, seats: new Map() });
  const [landing, setLanding] = useState<{ player: string | null; seats: Seat[] }>({ player: null, seats: [] });
  /** Look for events now, instead of waiting for the next round of looks. */
  const lookNow = useRef<{ settled?: () => void; paid?: () => void; records?: () => void }>({});
  const ledgerRef = useRef<{ sequence: number; at: number }>({ sequence: 0, at: 0 });
  /** The ledgers of the last read applied: an older answer never replaces it. */
  const appliedRef = useRef<Stamp | null>(null);

  const report = useCallback((step: string) => setRunning({ step, since: Date.now() }), []);

  // A hidden tab reads nothing, except for bets on their way; it reads once on its return. Hidden or shown again, what
  // it read before is not taken as read since: the first frame on its return claims nothing from it.
  useEffect(() => {
    const changed = () => {
      shownAt.current = Date.now();
      setReadSince({ chain: false, oracle: false });
      setVisible(document.visibilityState !== "hidden");
    };
    document.addEventListener("visibilitychange", changed);
    return () => document.removeEventListener("visibilitychange", changed);
  }, []);

  // ---- Start: the network, the contract, the account this browser already has ----
  useEffect(() => {
    let alive = true;
    (async () => {
      const asked = Date.now();
      const { network, now } = (await (await fetch("/api/network")).json()) as { network: Network; now: number };
      const skew = now - (asked + Date.now()) / 2;
      if (!network.house) throw new Error("This server runs no second contract");
      SdkConfig.setAllowHttp(network.name === "local");
      const server = new rpc.Server(network.rpcUrl);
      const target = { passphrase: network.passphrase, house: network.house, oracle: network.oracle };
      const first = await readState(server, target);
      const account = new PlayerAccount(network, server, network.house);
      if (!alive) return;
      setState(first);
      report("Looking for your account");
      await account.restore();
      if (!alive) return;
      // In the same render as the page itself: its first frame never shows a browser that holds an account as one
      // that holds none. syncAccount sets them again, with what it reads.
      setAddress(account.address);
      setOpening(account.opening);
      setBase({ network: { ...network, house: network.house }, target, server, config: first.config, account, skew });
      setRunning(null);
    })().catch((reason: Error) => {
      if (!alive) return;
      setRunning(null);
      setError(`Stellar could not be reached: ${reason.message}`);
    });
    return () => {
      alive = false;
    };
  }, [report]);

  const step = base ? Number(base.config.terms.step) : 300;
  const now = useCallback(() => (Date.now() + (base?.skew ?? 0)) / 1000, [base]);

  /** Seconds at which a ledger closes, from the last one seen. */
  const ledgerTime = useCallback(
    (ledger: number) => ledgerRef.current.at + (ledger - ledgerRef.current.sequence) * LEDGER_SECONDS,
    [],
  );

  const syncAccount = useCallback(async () => {
    if (!base) return;
    const { account, server } = base;
    setAddress(account.address);
    setOpening(account.opening);
    setTrial(account.trial);
    setNeedsFingerprint(await account.needsFingerprint().catch(() => true));
    const until = account.secondKeyUntil;
    if (until !== null && ledgerRef.current.sequence === 0) {
      const { sequence } = await server.getLatestLedger();
      ledgerRef.current = { sequence, at: now() };
    }
    setSecondKeyUntil(until === null ? null : ledgerTime(until));
  }, [base, ledgerTime, now]);

  useEffect(() => {
    void syncAccount();
  }, [syncAccount]);

  // ---- Every few seconds: the contract's own entry, the times that can still change, the player ----
  const refresh = useCallback(async () => {
    if (!base) return;
    const { server, target, account } = base;
    const started = Date.now();
    const current = now();
    const open = (Math.floor(current / step) + 1) * step;
    const player = account.address;

    // The times wanted are known from the last read: the contract's entry and them come in one request.
    const known = timesRef.current;
    // The next round too, in the same request: when it opens, its stakes are already known.
    const wanted = new Set<number>(Array.from({ length: 5 }, (_, back) => open + step - back * step));
    for (const [time, entry] of known) if (entry.settled_at === 0n || entry.paid < entry.seats) wanted.add(time);
    if (meRef.current?.address === player) for (const bet of meRef.current?.bets_open ?? []) wanted.add(Number(bet.time));
    for (const time of stateRef.current?.openTimes ?? []) wanted.add(time);
    const [{ state: nextState, times: read }, mine] = await Promise.all([
      readStateAndTimes(server, target, [...wanted].sort((left, right) => right - left)),
      player ? readAccountLedger(server, target, player) : Promise.resolve(null),
    ]);
    const view = mine?.value ?? null;
    // Rule 7 (lib/bets.ts): the fates of the calls on their way, those kept in the browser by any tab and this page's
    // own, read at a ledger at or after both readings. Read at an earlier one, they decide nothing: the reading waits,
    // and the one on screen stays.
    let went: Map<string, number> | undefined;
    if (player && mine) {
      const kept = keptCalls(base.network, player).all();
      const nonces = [...new Set([...kept.map((one) => one.nonce), ...followRef.current])].slice(0, FATES_PER_READ);
      if (nonces.length > 0) {
        const need = Math.max(mine.ledger, nextState.ledger);
        for (let attempt = 0; attempt < FATE_READS && went === undefined; attempt += 1) {
          if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 1_000));
          went = wentFrom(await noncesSpent(server, player, nonces), need, kept) ?? undefined;
        }
        if (went === undefined) return;
      }
    }
    // Reads overlap (the loop, readNow) and nodes lag: an answer older than the one applied is dropped whole.
    const stamp = { account: player, state: nextState.ledger, reading: mine?.ledger ?? 0 };
    if (!fresh(appliedRef.current, stamp, account.address)) return;
    appliedRef.current = stamp;
    ledgerRef.current = { sequence: nextState.ledger, at: current };
    const newlySettled = [...read].some(([time, entry]) => entry.settled_at !== 0n && known.get(time)?.settled_at === 0n);
    if (read.size > 0) {
      // Onto the times as they are now: a read of the gaps may have landed while this one was on its way.
      const grown = new Map(timesRef.current);
      for (const [time, entry] of read) grown.set(time, entry);
      timesRef.current = grown;
      setTimes(grown);
    }
    pastRef.current = markRead(pastRef.current, wanted, current, step);

    // A seat leaves `bets_open` when it is paid, seconds before the page reads its payment event.
    const seen = openSeen.current.player === player ? openSeen.current.seats : new Map<number, Seat>();
    const stillOpen = new Set((view?.bets_open ?? []).map((seat) => Number(seat.time)));
    const paidNow: Seat[] = [];
    for (const [time, seat] of seen) {
      const entry = timesRef.current.get(time);
      if (stillOpen.has(time) || !entry || entry.settled_at === 0n) continue;
      paidNow.push(seat);
      seen.delete(time);
    }
    for (const seat of view?.bets_open ?? []) seen.set(Number(seat.time), { time: Number(seat.time), higher: seat.higher, lower: seat.lower });
    openSeen.current = { player, seats: seen };
    if (paidNow.length > 0) {
      setLanding((known) => ({ player, seats: [...(known.player === player ? known.seats : []), ...paidNow] }));
      lookNow.current.paid?.();
    }
    if (newlySettled) {
      lookNow.current.settled?.();
      lookNow.current.records?.();
    }
    setTimesRead(wanted);
    setPastRead(pastRef.current);
    stateRef.current = nextState;
    meRef.current = view;
    setState(nextState);
    setMe(view);
    setReading(
      mine && view
        ? {
            ledger: mine.ledger,
            balance: view.account.balance,
            shares: view.account.shares,
            seats: view.bets_open.map((seat) => ({ time: Number(seat.time), higher: seat.higher, lower: seat.lower })),
            ...(went ? { went } : {}),
          }
        : null,
    );
    if (started >= shownAt.current) setReadSince((read) => (read.chain ? read : { ...read, chain: true }));
  }, [base, now, step]);

  // Two days of times: read at the start, then every gap a hidden tab or a failed read left, with the next refresh.
  const fillPast = useCallback(async () => {
    if (!base || filling.current) return;
    const at = now();
    const unread = (time: number) => !pastRef.current.has(time);
    const paidTimes = [...new Set((paidRef.current ?? []).map((one) => one.time))].filter(unread);
    const missing = [...new Set([...missingTimes(pastRef.current, at, step, TIMES_AT_START), ...paidTimes])];
    if (missing.length === 0) return;
    filling.current = true;
    try {
      const read = await readTimes(base.server, base.target, missing);
      const grown = new Map(timesRef.current);
      for (const [time, entry] of read) {
        const held = grown.get(time);
        // A settled entry already held is never replaced by an older, unsettled answer.
        if (!(held && held.settled_at !== 0n && entry.settled_at === 0n)) grown.set(time, entry);
      }
      timesRef.current = grown;
      setTimes(grown);
      pastRef.current = markRead(pastRef.current, missing, at, step);
      setPastRead(pastRef.current);
    } catch (reason) {
      console.warn("Times:", (reason as Error).message);
    } finally {
      filling.current = false;
    }
  }, [base, now, step]);

  useEffect(() => {
    if (!base || !visible) return;
    const fill = () => void fillPast();
    fill();
    const timer = setInterval(fill, REFRESH_MS);
    return () => clearInterval(timer);
  }, [base, visible, fillPast]);

  useEffect(() => repeat(base !== null && visible, refresh, REFRESH_MS), [base, refresh, address, visible]);

  // ---- The oracle: read again only when a newer record is due ----
  const refreshRecords = useCallback(async () => {
    if (!base) return;
    const started = Date.now();
    // Every way out but an error leaves the records as new as the oracle's.
    const done = () => {
      if (started >= shownAt.current) setReadSince((read) => (read.oracle ? read : { ...read, oracle: true }));
    };
    const due = Math.floor(now() / step) * step;
    const markets = base.config.markets.filter((market) => (recordsRef.current.get(market)?.at(-1)?.timestamp ?? 0) < due);
    if (markets.length === 0) return done();
    // While a record is due and not written, one call asks for the newest one's time; the markets are read once it moved.
    // The local network's stand-in oracle has no such call: there the markets are read each time.
    const newest = Math.min(...markets.map((market) => recordsRef.current.get(market)?.at(-1)?.timestamp ?? 0));
    const last = newest > 0 ? await readOracleLast(base.server, base.target).catch(() => null) : null;
    if (last !== null && last <= newest) return done();
    const read = await Promise.all(markets.map((market) => readRecords(base.server, base.target, market, RECORDS_READ)));
    const grown = new Map(recordsRef.current);
    markets.forEach((market, index) => grown.set(market, read[index]!));
    recordsRef.current = grown;
    setRecords(grown);
    done();
  }, [base, now, step]);

  useEffect(() => {
    lookNow.current.records = () => void refreshRecords().catch((reason: Error) => console.warn(reason.message));
    return repeat(base !== null && visible, refreshRecords, RECORDS_MS);
  }, [base, refreshRecords, visible]);

  // ---- Events: settlements for everyone, payments for the player ----
  useEffect(() => {
    if (!base) return;
    let from = 0;
    const look = once(async () => {
      const { events, through } = await readEvents(base.server, base.target, "settled", [null], from);
      from = through + 1;
      if (events.length === 0) return;
      setSettlements((known) => {
        const grown = new Map(known);
        for (const event of events) {
          const settled = toSettled(event);
          grown.set(settled.time, settled);
        }
        return grown;
      });
    });
    lookNow.current.settled = () => void look().catch((reason: Error) => console.warn(reason.message));
    return repeat(visible, look, EVENTS_MS);
  }, [base, visible]);

  // ---- Who staked the last settled time: its payments name each account ----
  const [lastStakes, setLastStakes] = useState<LastStakes | null>(null);
  let lastTime: number | null = null;
  for (const [time, entry] of times) if (entry.settled_at !== 0n && (lastTime === null || time > lastTime)) lastTime = time;
  const lastEntry = lastTime === null ? undefined : times.get(lastTime);
  const lastLedger = lastTime === null ? undefined : settlements.get(lastTime)?.ledger;
  const lastPaid = lastEntry?.paid;
  useEffect(() => {
    if (!base || lastTime === null || lastLedger === undefined || lastPaid === undefined) return;
    let current = true;
    void (async () => {
      const { events } = await readEvents(base.server, base.target, "paid", [null, lastTime], lastLedger);
      const demos = new Set(base.network.demoAccounts ?? []);
      let total = 0n;
      let demo = 0n;
      for (const paid of events.map(toPaid)) {
        const staked = [...paid.higher, ...paid.lower].reduce((sum, one) => sum + one, 0n);
        total += staked;
        if (demos.has(paid.account)) demo += staked;
      }
      if (current) setLastStakes({ time: lastTime, total, demo, complete: events.length === lastPaid && lastPaid === lastEntry?.seats });
    })().catch((reason: Error) => console.warn(reason.message));
    return () => {
      current = false;
    };
  }, [base, lastTime, lastLedger, lastPaid, lastEntry?.seats]);

  useEffect(() => {
    if (!base || !address) {
      setPaid(null);
      setPaidSince(null);
      return;
    }
    let from = 0;
    let mine: PaidEvent[] = [];
    const look = once(async () => {
      const { events, since, through } = await readEvents(base.server, base.target, "paid", [address, null], from);
      if (from === 0) setPaidSince(await closedAt(base.server, since));
      from = through + 1;
      if (events.length > 0 || mine.length === 0) {
        mine = [...mine, ...events.map(toPaid)];
        setPaid(mine);
      }
    });
    lookNow.current.paid = () => void look().catch((reason: Error) => console.warn(reason.message));
    return repeat(visible, look, EVENTS_MS);
  }, [base, address, visible]);

  // ---- The leaderboard, only while someone looks at it ----
  const boardFrom = useRef<{ through: number; events: PaidEvent[] }>({ through: 0, events: [] });
  // Whether each account read is a trial account: its first signer is set at its creation, so read once.
  const trialKinds = useRef(new Map<string, boolean>());
  const loadBoard = useCallback(() => {
    if (!base) return;
    void (async () => {
      const latest = await readState(base.server, base.target);
      const accounts = await readAccounts(base.server, base.target, 0, latest.totals.accounts);
      const { sequence } = await base.server.getLatestLedger();
      // Ledgers close about every five seconds: reading 30 hours of them is sure to hold every payment of a round
      // closed in the last 24 hours, which are then picked by their round's time. Testnet keeps seven days of events.
      const readFrom = sequence - DAY_LEDGERS_READ;
      const seen = boardFrom.current;
      const { events, through } = await readEvents(base.server, base.target, "paid", [null, null], Math.max(seen.through + 1, readFrom));
      const kept = [...seen.events.filter((event) => event.ledger >= readFrom), ...events.map(toPaid)];
      boardFrom.current = { through, events: kept };
      const dayAgo = now() - 24 * 3600;
      const lastDay = new Map<string, { bets: number; staked: bigint; returned: bigint }>();
      for (const event of kept.filter((one) => one.time >= dayAgo)) {
        const row = lastDay.get(event.account) ?? { bets: 0, staked: 0n, returned: 0n };
        event.higher.forEach((higher, market) => {
          const stake = higher + event.lower[market]!;
          if (stake > 0n) {
            row.bets += 1;
            row.staked += stake;
          }
        });
        row.returned += event.amount;
        lastDay.set(event.account, row);
      }
      const kinds = trialKinds.current;
      const unknown = [...new Set([...accounts.map((entry) => entry.address), ...lastDay.keys()])].filter((one) => !kinds.has(one));
      if (unknown.length) {
        // Unread, an account is not said to be a trial account, and is read again at the next load.
        const trial = await readTrialAccounts(base.server, base.network, unknown).catch((reason: Error) => {
          console.warn("Trial accounts:", reason.message);
          return null;
        });
        if (trial) for (const one of unknown) kinds.set(one, trial.has(one));
      }
      const trial = new Set([...kinds].filter(([, isTrial]) => isTrial).map(([one]) => one));
      setBoard({ accounts, lastDay, trial, readAt: Date.now() });
    })().catch((reason: Error) => console.warn("Leaderboard:", reason.message));
  }, [base, now]);

  // ---- Actions ----
  const act = useCallback(
    async <T,>(action: (account: PlayerAccount) => Promise<T>): Promise<T | null> => {
      if (!base) return null;
      setError(null);
      try {
        return await action(base.account);
      } catch (reason) {
        console.error(reason);
        setError(explain(reason));
        return null;
      } finally {
        await syncAccount();
        await refresh().catch(() => undefined);
        setRunning(null);
      }
    },
    [base, refresh, syncAccount],
  );

  const signed = useCallback(
    (
      what: string,
      build: (player: string) => ReturnType<typeof betCall>,
      call: Pick<Kept, "kind" | "time" | "market" | "side"> & { amount: bigint },
      track?: Track,
    ) =>
      act(async (account) => {
        if (!base) return null;
        if (await account.needsFingerprint()) await account.allowSecondKey(report);
        const player = account.address!;
        const calls = keptCalls(base.network, player);
        // A call kept by this page or one closed before it, of unknown fate: nothing new is signed until it is known.
        if ((await settleKept(base.server, calls)) > 0) {
          throw new Plain("Your last call is not confirmed yet, and may still go through. Try again in two minutes.");
        }
        report(what);
        const started = Date.now();
        const held = { kept: null as Kept | null };
        let nonce: string | null = null;
        try {
          const placed = await account.signed(build(player), {
            report,
            keep: (signed) => {
              nonce = signed.nonce;
              track?.signed(nonce);
              calls.send(nonce);
              held.kept = { ...call, amount: String(call.amount), ...signed, hash: null };
              calls.keep(held.kept);
            },
            onHash: (hash) => {
              if (held.kept) calls.keep({ ...held.kept, hash });
            },
            // Its fate unknown, its sender only reads it now: the page's bets hold it back and wait, as for a bet.
            onStep: (step) => {
              track?.step(step);
              if (step === "checking" && nonce) calls.sent(nonce);
            },
          });
          track?.took(placed.ledger);
          if (held.kept) calls.drop(held.kept.nonce);
          return { hash: placed.hash, seconds: (Date.now() - started) / 1000 };
        } catch (reason) {
          // Known not taken: forgotten. Of unknown fate: kept, and read again before anything new is signed.
          track?.failed(Boolean(held.kept) && reason instanceof Unconfirmed);
          if (held.kept && !(reason instanceof Unconfirmed)) calls.drop(held.kept.nonce);
          throw reason;
        } finally {
          // Still kept, its fate is unknown: the page's bets hear it at once, hold its dollars back and wait.
          if (nonce) calls.sent(nonce);
        }
      }),
    [act, base, report],
  );

  if (!base || !state) return { house: null, running, error };
  const { target } = base;
  return {
    running,
    error,
    house: {
      network: base.network,
      target,
      config: state.config,
      step,
      now,
      state,
      address,
      opening,
      trial,
      needsFingerprint,
      secondKeyUntil,
      me,
      reading,
      visible,
      caughtUp: visible && readSince.chain && readSince.oracle,
      times,
      timesRead,
      pastRead,
      records,
      settlements,
      lastStakes: lastStakes?.time === lastTime ? lastStakes : null,
      paid,
      paidSince,
      // Once its event is read, a seat is counted from the event alone.
      landing:
        landing.player === address ? landing.seats.filter((seat) => !paid?.some((event) => event.time === seat.time)) : [],
      board,
      loadBoard,
      create: async () => (await act((account) => account.create(report).then(() => true))) ?? false,
      recover: async () => (await act((account) => account.recover(report).then(() => true))) ?? false,
      open: async (found, tell) => {
        const { account } = base;
        await (found ? account.recover(tell) : account.create(tell));
        await syncAccount();
        await refresh().catch(() => undefined);
        return account.needsFingerprint().catch(() => true);
      },
      openTrial: async (tell) => {
        await base.account.openTrial(tell);
        await syncAccount();
        await refresh().catch(() => undefined);
      },
      reopen: async () => {
        const opened = await base.account.restore();
        await syncAccount();
        await refresh().catch(() => undefined);
        return opened;
      },
      allow: async (tell) => {
        await base.account.allowSecondKey(tell);
        await syncAccount();
      },
      signBet: (bet, { keep, onHash, onStep }) =>
        base.account.signed(betCall(target, base.account.address!, bet.time, bet.market, bet.side, bet.amount), {
          // In the first half of a round, "not open" can only mean the chain has not reached it yet.
          opening: () => now() < bet.time - step / 2,
          keep,
          onHash,
          onStep,
        }),
      readNow: () => void refresh().catch((reason: Error) => console.warn(reason.message)),
      follow: (nonces) => {
        followRef.current = nonces;
      },
      readNonce: (account, nonce) => nonceSpent(base.server, account, nonce),
      deposit: (amount, track) =>
        signed(
          "Sending your deposit on Stellar",
          (player) => depositCall(target, player, amount),
          { kind: "deposit", time: 0, market: 0, side: 0, amount },
          track,
        ),
      withdraw: (shares, track) =>
        signed(
          "Sending your withdrawal on Stellar",
          (player) => withdrawCall(target, player, shares),
          { kind: "withdraw", time: 0, market: 0, side: 0, amount: shares },
          track,
        ),
      clearError: () => setError(null),
    },
  };
}

/**
 * Never two runs of the same task at once, so that events are not read twice. Asked while it runs, it runs once more
 * right after, because what it was asked for may have come after the running one started.
 */
function once(task: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | null = null;
  let again = false;
  return () => {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      do {
        again = false;
        await task();
      } while (again);
    })().finally(() => {
      running = null;
    });
    return running;
  };
}

/** Runs `task` now and every `ms` after the last run ended, while `on`. Returns the way to stop. */
function repeat(on: boolean, task: () => Promise<void>, ms: number): () => void {
  if (!on) return () => undefined;
  let alive = true;
  let timer: ReturnType<typeof setTimeout>;
  const loop = async () => {
    await task().catch((reason: Error) => console.warn(reason.message));
    if (alive) timer = setTimeout(() => void loop(), ms);
  };
  void loop();
  return () => {
    alive = false;
    clearTimeout(timer);
  };
}

const REFUSALS: Record<number, string> = {
  [HouseError.Paused]: "New bets and deposits are paused. Nothing was taken.",
  [HouseError.RoundNotOpen]: "This round closed before your bet arrived. Nothing was taken.",
  [HouseError.BadAmount]: "This amount is outside the limits. Nothing was taken.",
  [HouseError.NotEnoughBalance]: "Your balance is too low. Nothing was taken.",
  [HouseError.SideFull]: "This side is full for this round. Nothing was taken.",
  [HouseError.HouseTooSmall]: "The house cannot cover this right now. Nothing was taken.",
  [HouseError.TooManyOpenBets]: "Too many of your rounds are waiting for a result. Nothing was taken.",
  [HouseError.RequestWaiting]: "Another request of yours is still being priced. Nothing was taken.",
  [HouseError.NotEnoughShares]: "You hold fewer shares than that. Nothing was taken.",
};

/** True when the contract refused a bet because its side is full. */
export const sideFull = (reason: unknown) => reason instanceof ChainError && reason.contractCode === HouseError.SideFull;

/**
 * A failed call in the page's own words, never the node's. `unsent`: the caller knows nothing left (a bet: anything
 * after its sending is "unconfirmed", lib/deliver.ts), so the sentence may say nothing was taken.
 */
export function explain(reason: unknown, unsent = false): string {
  if (reason instanceof ChainError && reason.contractCode && REFUSALS[reason.contractCode]) {
    return REFUSALS[reason.contractCode]!;
  }
  if (reason instanceof Plain) return reason.message;
  if (reason instanceof NotOpenYet) return "Stellar has not opened this round yet. Nothing was taken. Try again in a few seconds.";
  if (reason instanceof NotTaken) return "It did not go through on Stellar. Nothing was taken.";
  if (reason instanceof Unconfirmed) {
    return "Stellar did not confirm it. If it is not in your bets in two minutes, nothing was taken.";
  }
  const error = reason as Error;
  const message = String(error?.message ?? reason);
  if (error?.name === "NotAllowedError" || /NotAllowedError|timed out or was not allowed/.test(message)) {
    return "The fingerprint was cancelled. Nothing was done.";
  }
  // The node's own words (a ledger it could not read, a limit it reached) stay in the console.
  console.warn("Not through:", message.slice(0, 300));
  return unsent ? "Stellar could not take it just now. Nothing was taken. Try again." : "It did not go through. Try again.";
}

/** Everything the page knows about the second contract, kept up to date from the chain. */
import { Config as SdkConfig, rpc } from "@stellar/stellar-sdk";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChainError } from "../lib/chain.js";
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
  readAccount,
  readAccounts,
  readEvents,
  readRecords,
  readState,
  readTimes,
  type OracleRecord,
  type SettledEvent,
  type Side,
  type Time,
  toPaid,
  toSettled,
  withdrawCall,
} from "../lib/house.js";
import type { Network } from "../lib/network.js";
import { NotOpenYet, NotTaken, Plain, PlayerAccount, Unconfirmed } from "./player.js";

const REFRESH_MS = 3_000;
/** Records read per market: the oracle answers nothing above 20 (testnet, 16 Dec 2026), and gives one more. */
const RECORDS_READ = 20;
/** Times read once at the start: two days, for the house's figures over 24 hours. */
const TIMES_AT_START = 2 * 288;
/** How often the page looks for new settlements and new payments of its player, unless a settlement is seen first. */
const EVENTS_MS = 20_000;
/** How often the page looks for a record due and not read yet. */
const RECORDS_MS = 5_000;
const LEDGER_SECONDS = 5;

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
  /** Per account, over the last 24 hours: bets settled, staked, paid back. */
  lastDay: Map<string, { bets: number; staked: bigint; returned: bigint }>;
  readAt: number;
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
  needsFingerprint: boolean;
  /** When the second key stops signing, in seconds, or null when there is none. */
  secondKeyUntil: number | null;
  me: AccountView | null;
  times: Map<number, Time>;
  records: Map<string, OracleRecord[]>;
  settlements: Map<number, SettledEvent>;
  /** Who staked the last settled time, read from its payments; null until read. */
  lastStakes: LastStakes | null;
  /** The player's paid bets of the last seven days, oldest first; null until read once. */
  paid: PaidEvent[] | null;
  /** The player's seats paid since this page opened whose payment event is not read yet: shown at once from the outcome. */
  landing: Seat[];
  board: Board | null;
  loadBoard: () => void;
  create: () => Promise<boolean>;
  recover: () => Promise<boolean>;
  bet: (time: number, market: number, side: Side, amount: bigint) => Promise<Done | null>;
  deposit: (amount: bigint) => Promise<Done | null>;
  withdraw: (shares: bigint) => Promise<Done | null>;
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
  const [needsFingerprint, setNeedsFingerprint] = useState(true);
  const [secondKeyUntil, setSecondKeyUntil] = useState<number | null>(null);
  const [me, setMe] = useState<AccountView | null>(null);
  const [times, setTimes] = useState<Map<number, Time>>(new Map());
  const [records, setRecords] = useState<Map<string, OracleRecord[]>>(new Map());
  const [settlements, setSettlements] = useState<Map<number, SettledEvent>>(new Map());
  const [paid, setPaid] = useState<PaidEvent[] | null>(null);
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

  const report = useCallback((step: string) => setRunning({ step, since: Date.now() }), []);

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
      await account.restore().catch((reason: Error) => console.error("Restore:", reason));
      if (!alive) return;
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
    const current = now();
    const open = (Math.floor(current / step) + 1) * step;
    const player = account.address;

    const [nextState, view] = await Promise.all([
      readState(server, target),
      player ? readAccount(server, target, player) : Promise.resolve(null),
    ]);
    ledgerRef.current = { sequence: nextState.ledger, at: current };

    const known = timesRef.current;
    const wanted = new Set<number>(Array.from({ length: 4 }, (_, back) => open - back * step));
    for (const [time, entry] of known) if (entry.settled_at === 0n || entry.paid < entry.seats) wanted.add(time);
    for (const bet of view?.bets_open ?? []) wanted.add(Number(bet.time));
    for (const time of nextState.openTimes) wanted.add(time);
    const read = await readTimes(server, target, [...wanted]);
    const newlySettled = [...read].some(([time, entry]) => entry.settled_at !== 0n && known.get(time)?.settled_at === 0n);
    if (read.size > 0) {
      const grown = new Map(known);
      for (const [time, entry] of read) grown.set(time, entry);
      timesRef.current = grown;
      setTimes(grown);
    }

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
    setState(nextState);
    setMe(view);
  }, [base, now, step]);

  // Two days of times, once.
  useEffect(() => {
    if (!base) return;
    const latest = Math.floor(now() / step) * step;
    const all = Array.from({ length: TIMES_AT_START }, (_, back) => latest - back * step);
    readTimes(base.server, base.target, all)
      .then((read) => {
        const grown = new Map(read);
        for (const [time, entry] of timesRef.current) grown.set(time, entry);
        timesRef.current = grown;
        setTimes(grown);
      })
      .catch((reason: Error) => console.warn("Times:", reason.message));
  }, [base, now, step]);

  useEffect(() => repeat(base !== null, refresh, REFRESH_MS), [base, refresh, address]);

  // ---- The oracle: read again only when a newer record is due ----
  const refreshRecords = useCallback(async () => {
    if (!base) return;
    const due = Math.floor(now() / step) * step;
    const markets = base.config.markets.filter((market) => (recordsRef.current.get(market)?.at(-1)?.timestamp ?? 0) < due);
    if (markets.length === 0) return;
    const read = await Promise.all(markets.map((market) => readRecords(base.server, base.target, market, RECORDS_READ)));
    const grown = new Map(recordsRef.current);
    markets.forEach((market, index) => grown.set(market, read[index]!));
    recordsRef.current = grown;
    setRecords(grown);
  }, [base, now, step]);

  useEffect(() => {
    lookNow.current.records = () => void refreshRecords().catch((reason: Error) => console.warn(reason.message));
    return repeat(base !== null, refreshRecords, RECORDS_MS);
  }, [base, refreshRecords]);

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
    return repeat(true, look, EVENTS_MS);
  }, [base]);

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
      return;
    }
    let from = 0;
    let mine: PaidEvent[] = [];
    const look = once(async () => {
      const { events, through } = await readEvents(base.server, base.target, "paid", [address, null], from);
      from = through + 1;
      if (events.length > 0 || mine.length === 0) {
        mine = [...mine, ...events.map(toPaid)];
        setPaid(mine);
      }
    });
    lookNow.current.paid = () => void look().catch((reason: Error) => console.warn(reason.message));
    return repeat(true, look, EVENTS_MS);
  }, [base, address]);

  // ---- The leaderboard, only while someone looks at it ----
  const boardFrom = useRef<{ through: number; events: PaidEvent[] }>({ through: 0, events: [] });
  const loadBoard = useCallback(() => {
    if (!base) return;
    void (async () => {
      const latest = await readState(base.server, base.target);
      const accounts = await readAccounts(base.server, base.target, 0, latest.totals.accounts);
      const { sequence } = await base.server.getLatestLedger();
      const dayAgo = sequence - 17_280;
      const seen = boardFrom.current;
      const { events, through } = await readEvents(base.server, base.target, "paid", [null, null], Math.max(seen.through + 1, dayAgo));
      const kept = [...seen.events.filter((event) => event.ledger >= dayAgo), ...events.map(toPaid)];
      boardFrom.current = { through, events: kept };
      const lastDay = new Map<string, { bets: number; staked: bigint; returned: bigint }>();
      for (const event of kept) {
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
      setBoard({ accounts, lastDay, readAt: Date.now() });
    })().catch((reason: Error) => console.warn("Leaderboard:", reason.message));
  }, [base]);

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
    (what: string, build: (player: string) => ReturnType<typeof betCall>, opening?: () => boolean) =>
      act(async (account) => {
        if (await account.needsFingerprint()) await account.allowSecondKey(report);
        report(what);
        const started = Date.now();
        const hash = await account.signed(build(account.address!), { report, opening });
        return { hash, seconds: (Date.now() - started) / 1000 };
      }),
    [act, report],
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
      needsFingerprint,
      secondKeyUntil,
      me,
      times,
      records,
      settlements,
      lastStakes: lastStakes?.time === lastTime ? lastStakes : null,
      paid,
      // Once its event is read, a seat is counted from the event alone.
      landing:
        landing.player === address ? landing.seats.filter((seat) => !paid?.some((event) => event.time === seat.time)) : [],
      board,
      loadBoard,
      create: async () => (await act((account) => account.create(report).then(() => true))) ?? false,
      recover: async () => (await act((account) => account.recover(report).then(() => true))) ?? false,
      bet: (time, market, side, amount) =>
        signed(
          "Placing your bet on Stellar",
          (player) => betCall(target, player, time, market, side, amount),
          // In the first half of a round, "not open" can only mean the chain has not reached it yet.
          () => now() < time - step / 2,
        ),
      deposit: (amount) => signed("Sending your deposit on Stellar", (player) => depositCall(target, player, amount)),
      withdraw: (shares) => signed("Sending your withdrawal on Stellar", (player) => withdrawCall(target, player, shares)),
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
    if (alive) timer = setTimeout(loop, ms);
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

function explain(reason: unknown): string {
  if (reason instanceof ChainError && reason.contractCode && REFUSALS[reason.contractCode]) {
    return REFUSALS[reason.contractCode]!;
  }
  if (reason instanceof Plain) return reason.message;
  if (reason instanceof NotOpenYet) return "Stellar has not opened this round yet. Nothing was taken. Try again in a few seconds.";
  if (reason instanceof NotTaken) return "Stellar did not take it, even sent again. Nothing was taken.";
  if (reason instanceof Unconfirmed) {
    return "Stellar did not confirm it. If it is not in your bets in two minutes, nothing was taken.";
  }
  const error = reason as Error;
  const message = String(error?.message ?? reason);
  if (error?.name === "NotAllowedError" || /NotAllowedError|timed out or was not allowed/.test(message)) {
    return "The fingerprint was cancelled. Nothing was done.";
  }
  // Never a transaction's encoded result or any other long code: only the words around it.
  const words = message.replace(/\S{40,}/g, "…").slice(0, 160);
  return `It did not go through: ${words}`;
}

/**
 * The page's bets, from the tap to their fate. The rules are lib/bets.ts, tested there; this hook only runs them: a
 * clock for the Undo time, the signing of what is due, the watch of every bet whose fate is unknown, and the bets
 * another tab or an earlier visit of this page left in the browser.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ask,
  type Asked,
  available,
  availableShares,
  type Bet,
  blocked,
  due,
  judge,
  type Kept,
  type Ledger,
  nothingLeft,
  onItsWay,
  openFates,
  prune,
  type Reading,
  type Refusal,
  resume,
  type Seen,
  tap as tapBet,
  undo as undoBet,
  unseen,
  update,
} from "../lib/bets.js";
import { DOLLAR, Kind, type Side } from "../lib/house.js";
import { shortDollars } from "./format.js";
import { keptCalls } from "./kept.js";
import { Unconfirmed } from "./player.js";
import { explain, type House, sideFull, type Track } from "./use-house.js";

const TICK_MS = 100;
/** About once per ledger: a bet whose fate is unknown is read again. */
const WATCH_MS = 5_000;
/** How long a refusal stays on its button. */
export const NOTE_MS = 2_600;
/** How long a sentence stays above the navigation. */
export const TELL_MS = 5_000;

/** A word on a button for a moment, or a sentence above the navigation. */
export interface Note {
  market: number;
  side: Side;
  text: string;
  at: number;
}

export interface Bets {
  bets: Bet[];
  /** The balance shown: the chain's, less what it has not taken yet. Null until the account is read. */
  balance: bigint | null;
  /** True while a bet's fate is unknown: nothing new is signed. */
  blocked: boolean;
  /** True once bets can be signed: an account and its second key, and no trial account being left. */
  ready: boolean;
  /**
   * While an account that lasts replaces the trial one: a tap waits for the new account, never going on the one left.
   * Its bets waiting are given back when the new account is not opened (`giveBackWaiting`).
   */
  holdForAccount: (on: boolean) => void;
  /** True when the account, all of it read, can never bet again: no dollar to bet and nothing to come back. */
  nothingLeft: boolean;
  notes: Note[];
  /** Puts a word on a button for a moment: a tap refused before anything was called. */
  noteNow: (market: number, side: Side, text: string) => void;
  /** A sentence above the navigation, for a bet that did not go through. */
  tell: { text: string; at: number } | null;
  /** Bets of the first visit that came back because their round closed while the account was being made. */
  missed: Bet[];
  clearMissed: () => void;
  /** `room`: what the side can still take (lib/bets.ts, `Tap`), unknown until the round is read. */
  tap: (time: number, market: number, side: Side, stake: bigint, room?: bigint) => Refusal | null;
  undo: (id: string) => void;
  /** Gives back every bet still waiting for the account. */
  cancelWaiting: () => void;
  /** Gives back every bet waiting for an account that could not be opened, each button saying "Nothing taken". */
  giveBackWaiting: () => void;
  reading: Reading | null;
  /** The shares that can be withdrawn: the chain's, less a withdrawal on its way. Null until the account is read. */
  shares: bigint | null;
  /** A bet of this page not yet taken, or a request of this page not yet read: a new request waits. */
  going: boolean;
  /**
   * A deposit (dollars) or a withdrawal (shares) confirmed by a tap: held back at once, then signed and followed to its
   * fate. Refused before anything is signed, with the reason.
   */
  request: (kind: "deposit" | "withdraw", amount: bigint) => Asked | null;
}

const WORDS: Record<Refusal, (house: House) => string> = {
  wait: () => "Wait",
  closed: () => "Closed",
  max: (house) => `Max $${house.config.terms.max_bet / DOLLAR}`,
  min: (house) => `Min $${house.config.terms.min_bet / DOLLAR}`,
  notEnough: () => "Not enough",
  full: () => "Full",
};
export const refusalWord = (refusal: Refusal, house: House) => WORDS[refusal](house);

export function useBets(house: House | null): Bets {
  const betsRef = useRef<Bet[]>([]);
  const [bets, setShown] = useState<Bet[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [tell, setTell] = useState<{ text: string; at: number } | null>(null);
  const [missed, setMissed] = useState<Bet[]>([]);
  const houseRef = useRef(house);
  houseRef.current = house;

  const address = house?.address ?? null;
  const network = house?.network;
  const calls = useMemo<Ledger | null>(() => (network && address ? keptCalls(network, address) : null), [network, address]);
  const callsRef = useRef(calls);
  callsRef.current = calls;

  const set = useCallback((next: Bet[]) => {
    betsRef.current = next;
    setShown(next);
  }, []);
  const change = useCallback((edit: (bets: Bet[]) => Bet[]) => set(edit(betsRef.current)), [set]);

  const note = useCallback((bet: Pick<Bet, "market" | "side">, text: string) => {
    const at = Date.now();
    setNotes((all) => [...all.filter((one) => one.market !== bet.market || one.side !== bet.side), { ...bet, text, at }]);
    setTimeout(() => setNotes((all) => all.filter((one) => one.at !== at)), NOTE_MS);
  }, []);
  const say = useCallback((text: string) => {
    const at = Date.now();
    setTell({ text, at });
    setTimeout(() => setTell((now) => (now?.at === at ? null : now)), TELL_MS);
  }, []);

  // A visitor's balance is the one its account will open with. An account this browser made and could not open is not
  // read: nothing is shown for it, never the welcome. A reading of another account (the one this page had just before
  // it started a different one) is not this account's: nothing is shown until its own is read.
  const reading: Reading | null = house
    ? house.address
      ? house.me?.address === house.address
        ? house.reading
        : null
      : house.opening.kind === "none"
        ? { ledger: 0, balance: house.config.terms.welcome, shares: 0n, seats: [] }
        : null
    : null;
  const readingRef = useRef(reading);
  readingRef.current = reading;
  const [holding, setHolding] = useState(false);
  const ready = Boolean(house?.address && !house.needsFingerprint && !holding);
  const readyRef = useRef(ready);
  readyRef.current = ready;

  /** Signs one bet whose Undo time is over, and follows it to its fate. */
  const send = useCallback(
    async (bet: Bet) => {
      const current = houseRef.current;
      const ledger = callsRef.current;
      if (!current || !ledger) return;
      let id = bet.id;
      let kept: Kept | null = null;
      try {
        const placed = await current.signBet(bet, {
          keep: (signed) => {
            ledger.send(signed.nonce);
            kept = { kind: "bet", ...signed, time: bet.time, market: bet.market, side: bet.side, amount: String(bet.amount), hash: null };
            ledger.keep(kept);
            change((all) => update(all, id, { id: signed.nonce }));
            id = signed.nonce;
          },
          onHash: (hash) => {
            if (kept) ledger.keep({ ...kept, hash });
          },
          onStep: (step) => change((all) => update(all, id, { phase: step })),
        });
        change((all) => update(all, id, { phase: "in", inLedger: placed.ledger }));
        if (kept) ledger.drop((kept as Kept).nonce);
        current.readNow();
      } catch (reason) {
        if (reason instanceof Unconfirmed && kept) {
          // Kept in the browser: the watch reads its nonce until its fate is known.
          change((all) => update(all, id, { phase: "checking" }));
          return;
        }
        console.error(reason);
        if (kept) ledger.drop((kept as Kept).nonce);
        // Every failure that reaches here left nothing on its way: one whose fate is unknown is "checking" above.
        change((all) => update(all, id, { phase: "back", back: "notTaken", why: explain(reason, true) }));
        note(bet, sideFull(reason) ? "Full. Nothing taken" : "Nothing taken");
        say(explain(reason, true));
      } finally {
        if (kept) ledger.sent((kept as Kept).nonce);
      }
    },
    [change, note, say],
  );

  // ---- The clock: Undo times that end, bets waiting for the account ----
  useEffect(() => {
    const timer = setInterval(() => {
      const current = houseRef.current;
      if (!current || betsRef.current.every((bet) => bet.phase !== "held" && bet.phase !== "waiting")) return;
      const before = betsRef.current;
      const { bets: next, sign } = due(before, current.now() * 1000, readyRef.current);
      if (next.every((bet, index) => bet === before[index])) return;
      set(next);
      next.forEach((bet, index) => {
        if (bet === before[index] || bet.phase !== "back") return;
        if (before[index]!.phase === "waiting" && bet.back === "closed") setMissed((all) => [...all, bet]);
        else if (bet.back === "checking") note(bet, "Nothing taken");
        else if (bet.back === "closed") {
          note(bet, "Nothing taken");
          say("That round closed before your bet was sent. Nothing was taken.");
        }
      });
      for (const bet of sign) void send(bet);
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [note, say, send, set]);

  // ---- Calls left in the browser: by an earlier visit, by another tab, or by this page's deposits and withdrawals ----
  const takeUp = useCallback(() => {
    const ledger = callsRef.current;
    const current = houseRef.current;
    if (!ledger || !current) return;
    const next = resume(betsRef.current, ledger.found(), current.now() * 1000);
    if (next.length !== betsRef.current.length) set(next);
  }, [set]);

  useEffect(() => {
    takeUp();
    // Other tabs are heard through the storage event; this page, which that event never reaches, through the ledger.
    const changed = (event: StorageEvent) => {
      if (event.key === null || event.key.startsWith("nova-bet-")) takeUp();
    };
    addEventListener("storage", changed);
    const stop = calls?.watch(takeUp);
    return () => {
      removeEventListener("storage", changed);
      stop?.();
    };
  }, [takeUp, calls]);

  // ---- The watch: every bet whose fate is unknown, read on the chain until it is known. Also while hidden. ----
  const watchNow = useRef<() => void>(() => undefined);
  useEffect(() => {
    let alive = true;
    let running = false;
    const watch = async () => {
      const ledger = callsRef.current;
      const current = houseRef.current;
      if (!ledger || !current) return;
      for (const kept of ledger.found()) {
        const fate = judge(kept, await current.readNonce(kept.account, kept.nonce));
        if (!alive || fate.fate === "pending") continue;
        ledger.drop(kept.nonce);
        const bet = betsRef.current.find((one) => one.id === kept.nonce);
        if (!bet) continue;
        if (fate.fate === "in") change((all) => update(all, kept.nonce, { phase: "in", inLedger: fate.ledger }));
        else if (fate.fate === "unread") change((all) => update(all, kept.nonce, { phase: "unread", inLedger: fate.ledger }));
        else {
          change((all) => update(all, kept.nonce, { phase: "back", back: "notTaken" }));
          if (bet.market >= 0) note(bet, "Nothing taken");
          say("It did not go through on Stellar. Nothing was taken.");
        }
        current.readNow();
      }
      // A bet another tab was watching, whose record that tab dropped once it knew its fate: on record, it went in;
      // absent, the chain's balance tells, from the ledger read.
      const records = new Set(ledger.all().map((one) => one.nonce));
      for (const bet of betsRef.current) {
        if (bet.phase !== "checking" || records.has(bet.id) || ledger.isSending(bet.id) || !current.address) continue;
        const read = await current.readNonce(current.address, bet.id);
        if (!alive) return;
        change((all) => update(all, bet.id, { phase: read.spent ? "in" : "unread", inLedger: read.usedAt ?? read.ledger }));
        current.readNow();
      }
    };
    const once = () => {
      if (running || !betsRef.current.some((bet) => bet.phase === "checking")) return;
      running = true;
      void watch()
        .catch((reason: Error) => console.warn(reason.message))
        .finally(() => {
          running = false;
        });
    };
    watchNow.current = once;
    const timer = setInterval(once, WATCH_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [change, note, say, calls]);
  // A bet found in the browser, or one whose fate just became unknown, is read at once: until then its amount may be
  // counted both in the chain's balance and as held back.
  const checking = bets.filter((bet) => bet.phase === "checking").map((bet) => bet.id).join(",");
  useEffect(() => {
    if (checking) watchNow.current();
  }, [checking]);

  // ---- Every reading comes with the fates of this page's calls on their way (lib/bets.ts, rule 7) ----
  const fates = openFates(bets).join(",");
  useEffect(() => {
    house?.follow(fates ? fates.split(",") : []);
  }, [house, fates]);

  // ---- Bets whose story is over for the screen: given back, or shown by the chain's reading ----
  useEffect(() => {
    if (!reading) return;
    const kept = prune(betsRef.current, reading, (bet) => bet.phase === "held" || bet.phase === "waiting");
    if (kept.length !== betsRef.current.length) set(kept);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- a visitor's reading is rebuilt at each render; pruning is idempotent and sets bets only when it drops one
  }, [reading, set, bets]);

  // A visitor's bets belong to the account it opens; another account's do not.
  const owner = useRef(address);
  useEffect(() => {
    if (owner.current !== null && owner.current !== address) set(betsRef.current.filter((bet) => bet.mine && bet.phase === "held"));
    owner.current = address;
  }, [address, set]);

  const tap = useCallback(
    (time: number, market: number, side: Side, stake: bigint, room?: bigint): Refusal | null => {
      const current = houseRef.current;
      const read = readingRef.current;
      if (!current) return "wait";
      if (!read) return "wait";
      const limits = { minBet: current.config.terms.min_bet, maxBet: current.config.terms.max_bet };
      const answer = tapBet(betsRef.current, read, limits, {
        time,
        market,
        side,
        stake,
        now: current.now() * 1000,
        id: `tap-${crypto.randomUUID()}`,
        room,
      });
      if (answer.refused) return answer.refused;
      set(answer.bets);
      return null;
    },
    [set],
  );

  const undo = useCallback((id: string) => change((all) => undoBet(all, id)), [change]);
  const cancelWaiting = useCallback(
    () =>
      change((all) =>
        all.map((bet) => (bet.mine && (bet.phase === "waiting" || bet.phase === "held") ? { ...bet, phase: "back", back: "undone" } : bet)),
      ),
    [change],
  );

  const giveBackWaiting = useCallback(() => {
    for (const bet of betsRef.current) if (bet.mine && bet.market >= 0 && (bet.phase === "waiting" || bet.phase === "held")) note(bet, "Nothing taken");
    cancelWaiting();
  }, [cancelWaiting, note]);

  // ---- The end of a request's wait, said above the navigation; never one already over when the page opened ----
  const waited = useRef<{ address: string; kind: Kind; time: bigint; amount: bigint; deposited: bigint; withdrawn: bigint } | null>(null);
  const me = house?.me ?? null;
  useEffect(() => {
    const account = me?.account;
    if (!account || !me || me.address !== address) {
      waited.current = null;
      return;
    }
    const before = waited.current;
    const now = account.requests[0];
    if (before && before.address === me.address && (!now || now.time !== before.time || now.kind !== before.kind)) {
      // What the contract really did, read on the account: a withdrawal's dollars paid, a deposit given back.
      if (before.kind === Kind.Withdrawal) {
        const paid = account.withdrawn - before.withdrawn;
        if (paid > 0n) say(`${shortDollars(paid)} is back in your balance.`);
      } else if (account.deposited < before.deposited) {
        say(`${shortDollars(before.deposited - account.deposited)} is back in your balance.`);
      } else {
        say(`${shortDollars(before.amount)} is in the house.`);
      }
    }
    waited.current = now
      ? { address: me.address, kind: now.kind, time: now.time, amount: now.amount, deposited: account.deposited, withdrawn: account.withdrawn }
      : null;
  }, [me, address, say]);

  const request = useCallback(
    (kind: "deposit" | "withdraw", amount: bigint): Asked | null => {
      const current = houseRef.current;
      const read = readingRef.current;
      if (!current?.address || !read) return "wait";
      let id = `ask-${crypto.randomUUID()}`;
      const answer = ask(betsRef.current, read, { id, kind, amount, now: current.now() * 1000 });
      if (answer.refused) return answer.refused;
      set(answer.bets);
      let known = false;
      const track: Track = {
        signed: (nonce) => {
          change((all) => update(all, id, { id: nonce }));
          id = nonce;
        },
        step: (step) => {
          if (step === "checking") change((all) => update(all, id, { phase: "checking" }));
        },
        took: (ledger) => {
          known = true;
          change((all) => update(all, id, { phase: "in", inLedger: ledger }));
        },
        failed: (unknown) => {
          known = true;
          change((all) => update(all, id, unknown ? { phase: "checking" } : { phase: "back", back: "notTaken" }));
        },
      };
      void (kind === "deposit" ? current.deposit(amount, track) : current.withdraw(amount, track)).finally(() => {
        // Stopped before anything was signed (the fingerprint refused, an earlier call still unknown): nothing taken.
        if (!known) change((all) => update(all, id, { phase: "back", back: "notTaken" }));
      });
      return null;
    },
    [change, set],
  );

  const shown = reading ? available(reading, bets) : null;
  const requests = house?.address && house.me?.address === house.address ? house.me.account.requests.length : null;
  return {
    bets,
    balance: shown,
    blocked: blocked(bets),
    ready,
    holdForAccount: setHolding,
    nothingLeft: Boolean(house?.address) && nothingLeft(reading, requests, bets, house?.config.terms.min_bet ?? 0n),
    notes,
    noteNow: (market, side, text) => note({ market, side }, text),
    tell,
    missed,
    clearMissed: () => setMissed([]),
    tap,
    undo,
    cancelWaiting,
    giveBackWaiting,
    reading,
    shares: reading ? availableShares(reading, bets) : null,
    going: reading ? onItsWay(bets, reading) : false,
    request,
  };
}

/**
 * The bets of one side of one round that a reading does not show yet, newest last. `seen` is the reading the figure
 * stands on: the account's, or for a round's totals the contract's entry, read at its own ledger with the same fates.
 */
export const coming = (bets: Bet[], seen: Seen, time: number, market: number, side: Side) =>
  bets.filter((bet) => bet.time === time && bet.market === market && bet.side === side && unseen(bet, seen));

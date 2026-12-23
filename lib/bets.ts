/**
 * The bets of one page, from the tap to their fate: a money path, without network or screen, tested in bets.test.ts.
 *
 * The rules it holds:
 * 1. Nothing is signed before a bet's Undo time has passed since its last tap. A held bet lives in memory only: if the
 *    page closes or reloads meanwhile, there is no bet.
 * 2. Several bets can be on their way, each with its own state. The balance shown is the chain's, less every amount
 *    the chain had not taken yet when it was read; a bet that comes back gives back its own amount only. While a bet's
 *    fate is unknown, nothing new is signed, and a bet still held comes back at the end of its Undo time.
 * 3. A bet carries the round on screen at its tap. It is not signed once that round has closed, whatever its timer says:
 *    a hidden tab slows its timers.
 * 4. Every bet is written to the browser's storage before it is first sent, and stays there until its fate is known.
 *    A page that finds a bet it did not send (after a reload, or from another tab) only watches it, and signs nothing
 *    new until it is known. Deposits and withdrawals are kept the same way, and block new bets the same way.
 * 5. A reading of the chain never replaces a newer one of the same account: the balance never goes back in time.
 * 6. A deposit or a withdrawal of this page holds back what it asks for from its confirming tap, before anything is
 *    signed, until a reading shows it taken or it is known not taken: dollars for a deposit, shares for a withdrawal.
 *    It asks only for what is available, and only when no bet or request of this page is on its way.
 * 7. A reading reaches the screen with the fates of the calls on their way, read on the chain at a ledger at or after
 *    the reading's own. A call that went in at or before the reading's ledger is in the reading, and is not held back
 *    on top of it: no figure counts a stake twice, in the tab that sent it or in another. Nothing is guessed: a fate
 *    read at an earlier ledger than the reading decides nothing.
 * 8. An account is said to have nothing left only when all of it was read and nothing can come back to it: less than
 *    the smallest bet to bet, no seat open, no shares, no deposit or withdrawal waiting, no call of any page on its
 *    way. The contract gives test dollars at an account's birth only, so such an account can never bet again.
 */
import { DOLLAR, type Side } from "./house.js";

/** How long a tap can be taken back before anything is signed. */
export const UNDO_MS = 1_600;
/** Taps are closed in a round's last seconds. */
export const CLOSING_MS = 5_000;

export type Phase =
  /** Tapped, in its Undo time: nothing signed. */
  | "held"
  /** First bet: waiting for the account and its second key. Nothing signed. */
  | "waiting"
  /** Signed and on its way. */
  | "sending"
  /** Its transaction failed as another bet took its place; sent again with the same signature. */
  | "again"
  /** Signed, waiting for the chain to open its round. */
  | "opening"
  /** Its fate is unknown: watched on the chain. Nothing new is signed meanwhile. */
  | "checking"
  /** Went in, at `inLedger`. */
  | "in"
  /** Its signature expired, and whether it went in could not be read: the chain's balance tells. */
  | "unread"
  /** Did not go in: its amount is back. */
  | "back";

/** Why a bet came back. */
export type Back =
  | "undone"
  /** Another bet's fate was unknown at the end of its Undo time. */
  | "checking"
  /** Its round closed before it could be signed. */
  | "closed"
  /** Refused or not taken by the chain: nothing taken. */
  | "notTaken";

export interface Bet {
  /** This page's own id until signed, then the signature's nonce. */
  id: string;
  time: number;
  /** -1 for a deposit or a withdrawal: never shown on a card, it holds back and blocks all the same. */
  market: number;
  side: Side;
  /** Dollars held back: a bet's stake or a deposit; 0 for a withdrawal. */
  amount: bigint;
  /** The shares a withdrawal asks for. */
  shares?: bigint;
  phase: Phase;
  /** When the Undo time started again: the last tap on this side. */
  tappedAt: number;
  /** Sent by this page. A bet found in storage is watched only. */
  mine: boolean;
  /** The ledger it went in at, or for "unread" the last at which it could have. */
  inLedger?: number;
  back?: Back;
  /** The contract's code or a sentence, for a bet that came back from the chain. */
  why?: string;
}

/** The chain's view of an account, all read in one call at one ledger. */
export interface Reading {
  ledger: number;
  balance: bigint;
  /** The account's shares of the house. */
  shares: bigint;
  /** Per open time, the account's stakes per market. */
  seats: { time: number; higher: bigint[]; lower: bigint[] }[];
  /**
   * The calls on their way whose fate was read with this reading, at a ledger at or after its own (rule 7), by nonce:
   * the ledger from which a reading shows each. One that went in, the ledger it went in at; one whose signature expired
   * unread, its expiration, after which the chain's balance tells. A call absent is not known to be in this reading.
   */
  went?: Map<string, number>;
}

/** What tells whether a reading shows a call: its ledger and the fates read with it. */
export type Seen = Pick<Reading, "ledger" | "went">;

/** What one read of the chain was: for which account, at which ledgers (the contract's entry, the account's view). */
export interface Stamp {
  account: string | null;
  state: number;
  reading: number;
}

/**
 * Whether a read may replace the one held. Two reads can overlap and a node can lag: a read older than the one held is
 * never applied, or a bet already shown taken would be counted again. A read made for another account than the page's
 * is dropped; the page's new account starts afresh.
 */
export function fresh(held: Stamp | null, read: Stamp, account: string | null): boolean {
  if (read.account !== account) return false;
  if (!held) return true;
  if (read.state < held.state) return false;
  return held.account !== account || read.reading >= held.reading;
}

export interface Limits {
  minBet: bigint;
  maxBet: bigint;
}

/** True while the bet holds money that the chain's reading does not show taken yet. */
export function unseen(bet: Bet, reading: Seen): boolean {
  if (bet.phase === "back") return false;
  // Its fate read with the reading (rule 7): it decides, whatever this page has heard so far.
  const went = reading.went?.get(bet.id);
  if (went !== undefined) return went > reading.ledger;
  if (bet.phase === "in" || bet.phase === "unread") return bet.inLedger === undefined || bet.inLedger > reading.ledger;
  return true;
}

/** What the player can still bet: the chain's balance less every amount it has not taken yet. */
export function available(reading: Reading, bets: Bet[]): bigint {
  return bets.reduce((left, bet) => (unseen(bet, reading) ? left - bet.amount : left), reading.balance);
}

/**
 * Whether the account can never bet again (rule 8). `requests` is how many deposits or withdrawals the contract holds
 * for it, read with `reading`; null, or no reading, and the answer is no: never said on a figure that was not read.
 */
export function nothingLeft(reading: Reading | null, requests: number | null, bets: Bet[], minBet: bigint): boolean {
  if (!reading || requests === null) return false;
  if (requests > 0 || reading.shares > 0n || reading.seats.length > 0) return false;
  // A bet held, waiting, on its way or of unknown fate, in this tab or found from another: its amount may come back.
  if (bets.some((bet) => unseen(bet, reading))) return false;
  return reading.balance < minBet;
}

/** The shares the player can still withdraw: the chain's, less those a withdrawal on its way has asked for. */
export function availableShares(reading: Reading, bets: Bet[]): bigint {
  return bets.reduce((left, bet) => (unseen(bet, reading) ? left - (bet.shares ?? 0n) : left), reading.shares);
}

/** The player's stake on one side of one market in a round: the chain's, and what is on its way. */
export function stakeOn(reading: Reading, bets: Bet[], time: number, market: number, side: Side): bigint {
  const seat = reading.seats.find((one) => one.time === time);
  const onChain = (side === 0 ? seat?.higher : seat?.lower)?.[market] ?? 0n;
  const coming = bets
    .filter((bet) => bet.time === time && bet.market === market && bet.side === side && unseen(bet, reading))
    .reduce((sum, bet) => sum + bet.amount, 0n);
  return onChain + coming;
}

/** True while a bet's fate is unknown: nothing new may be signed. */
export const blocked = (bets: Bet[]) => bets.some((bet) => bet.phase === "checking");

export type Refusal = "wait" | "closed" | "max" | "min" | "notEnough" | "full";

export interface Tap {
  time: number;
  market: number;
  side: Side;
  stake: bigint;
  now: number;
  /** A new id, used only if the tap starts a bet. */
  id: string;
  /**
   * What that side can still take in the round, by the contract's rule, the page's own bets on their way counted:
   * a tap past it would be refused by the contract. Unknown (undefined) until the round is read.
   */
  room?: bigint;
}

const GOING: Phase[] = ["held", "waiting", "sending", "again", "opening", "checking"];

/**
 * True while a bet of this page is not yet taken, or a request of this page not yet in a reading: a new request waits.
 * A bet taken but not yet read only holds its dollars back; a request is one at a time on the contract.
 */
export const onItsWay = (bets: Bet[], reading: Seen) =>
  bets.some((bet) => bet.mine && (bet.market === -1 ? unseen(bet, reading) : GOING.includes(bet.phase)));

export type Asked = "wait" | "busy" | "notEnough";

/**
 * A deposit or a withdrawal confirmed by a tap (rule 6): held back at once, as "sending", before anything is signed.
 * Its sender then gives it its nonce, and its fate, with `update`. Refused while a fate is unknown ("wait"), while a bet
 * or a request of this page is on its way ("busy"), and beyond what is available ("notEnough"). `amount` is dollars for
 * a deposit, shares for a withdrawal.
 */
export function ask(
  bets: Bet[],
  reading: Reading,
  asked: { id: string; kind: "deposit" | "withdraw"; amount: bigint; now: number },
): { bets: Bet[]; refused?: Asked } {
  if (blocked(bets)) return { bets, refused: "wait" };
  if (onItsWay(bets, reading)) return { bets, refused: "busy" };
  const deposit = asked.kind === "deposit";
  const left = deposit ? available(reading, bets) : availableShares(reading, bets);
  if (asked.amount <= 0n || asked.amount > left) return { bets, refused: "notEnough" };
  const request: Bet = {
    id: asked.id,
    time: 0,
    market: -1,
    side: 0,
    amount: deposit ? asked.amount : 0n,
    ...(deposit ? {} : { shares: asked.amount }),
    phase: "sending",
    tappedAt: asked.now,
    mine: true,
  };
  return { bets: [...bets, request] };
}

/**
 * A tap on a side. It adds to the bet held on that side of that round, or holds a new one. Refused before anything
 * is called when a fate is unknown, in a round's last seconds, past the largest bet, beyond the balance, or past what
 * the side can still take ("full"), so that no tray and no signature start for a bet the contract would refuse.
 */
export function tap(bets: Bet[], reading: Reading, limits: Limits, tapped: Tap): { bets: Bet[]; refused?: Refusal } {
  const { time, market, side, stake, now, id, room } = tapped;
  if (blocked(bets)) return { bets, refused: "wait" };
  if (now >= time * 1000 - CLOSING_MS) return { bets, refused: "closed" };
  if (stake < limits.minBet || stake % (DOLLAR / 100n) !== 0n) return { bets, refused: "min" };
  if (available(reading, bets) < stake) return { bets, refused: "notEnough" };
  const held = bets.find((bet) => bet.phase === "held" && bet.time === time && bet.market === market && bet.side === side);
  // The held bet is not on its way yet: the room it is checked against does not count it.
  if (room !== undefined && (held?.amount ?? 0n) + stake > room) return { bets, refused: "full" };
  if (held) {
    if (held.amount + stake > limits.maxBet) return { bets, refused: "max" };
    return { bets: bets.map((bet) => (bet === held ? { ...bet, amount: bet.amount + stake, tappedAt: now } : bet)) };
  }
  if (stake > limits.maxBet) return { bets, refused: "max" };
  return { bets: [...bets, { id, time, market, side, amount: stake, phase: "held", tappedAt: now, mine: true }] };
}

/**
 * Of the bets that came back because their round closed while the account was being opened, those still to offer in
 * the open round `open`: none once this page holds a bet there, held, waiting, on its way or in, or the reading shows
 * a stake there. The player has chosen again, and a press would bet a second time.
 */
export function offeredAgain(missed: Bet[], bets: Bet[], reading: Reading | null, open: number): Bet[] {
  const chosen =
    bets.some((bet) => bet.mine && bet.market >= 0 && bet.time === open && bet.phase !== "back") ||
    (reading?.seats ?? []).some((seat) => seat.time === open && [...seat.higher, ...seat.lower].some((stake) => stake > 0n));
  return chosen ? [] : missed;
}

/** Takes back a bet still in its Undo time. */
export function undo(bets: Bet[], id: string): Bet[] {
  return bets.map((bet) => (bet.id === id && bet.phase === "held" ? { ...bet, phase: "back", back: "undone" } : bet));
}

/**
 * The held bets whose Undo time is over, decided at `now`: signed, kept waiting for the account, or given back.
 * `ready` is true once the account and its second key exist. Returns the bets to sign now.
 */
export function due(bets: Bet[], now: number, ready: boolean): { bets: Bet[]; sign: Bet[] } {
  const stop = blocked(bets);
  const sign: Bet[] = [];
  const next = bets.map((bet): Bet => {
    // A bet waiting for the account comes back once its round closes: it is never moved to another round.
    if (bet.phase === "waiting" && now >= bet.time * 1000) return { ...bet, phase: "back", back: "closed" };
    const over = bet.phase === "held" ? now >= bet.tappedAt + UNDO_MS : bet.phase === "waiting" && ready;
    if (!over) return bet;
    if (stop) return { ...bet, phase: "back", back: "checking" };
    // Its round, not the timer: a hidden tab may come back long after the tap.
    if (now >= bet.time * 1000) return { ...bet, phase: "back", back: "closed" };
    if (!ready) return { ...bet, phase: "waiting" };
    const signing: Bet = { ...bet, phase: "sending" };
    sign.push(signing);
    return signing;
  });
  return { bets: next, sign };
}

/** A bet's new state, as its sending goes. */
export function update(bets: Bet[], id: string, change: Partial<Bet>): Bet[] {
  return bets.map((bet) => (bet.id === id ? { ...bet, ...change } : bet));
}

/** Forgets the bets whose story is over for the screen: back, or in and shown by the chain's reading. */
export function prune(bets: Bet[], reading: Reading, keep: (bet: Bet) => boolean = () => false): Bet[] {
  return bets.filter((bet) => keep(bet) || (bet.phase !== "back" && unseen(bet, reading)));
}

/**
 * A signed call as the browser keeps it, from before its first sending until its fate is known. Deposits and
 * withdrawals are kept too: while one is unknown, nothing new is signed either. Their time, market and side are 0.
 */
export interface Kept {
  kind: "bet" | "deposit" | "withdraw";
  nonce: string;
  account: string;
  time: number;
  market: number;
  side: Side;
  /** Dollars for a bet or a deposit, shares for a withdrawal, in the contract's units. */
  amount: string;
  expiration: number;
  /** The last ledger at which an absent nonce still proves the bet never went in. */
  readableUntil: number;
  hash: string | null;
}

/** The browser's storage, as `localStorage` offers it. */
export interface Store {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * The signed bets of one account in the browser's storage, one entry per bet so that two tabs never overwrite each
 * other, and in memory too, for a browser that refuses storage.
 */
export class Ledger {
  private readonly memory = new Map<string, Kept>();
  /**
   * The nonces this page is sending itself, in memory only: a duplicated tab copies the browser's session storage, and
   * must not believe it sends the other tab's calls.
   */
  private readonly sending = new Set<string>();
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly store: Store | null,
    /** Network and account: `nova-bet-<network>-<account>-`. */
    private readonly prefix: string,
  ) {}

  /**
   * Called on every change this page makes: the browser tells other tabs through its storage event, never the tab
   * that wrote, so a page hears its own calls here. Returns the way to stop listening.
   */
  watch(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changed(): void {
    // oxlint-disable-next-line unicorn/no-useless-spread -- a copy: a listener that subscribes while the others are told waits for the next change
    for (const listener of [...this.listeners]) listener();
  }

  /** This page starts sending a call: until `sent`, it is followed by its sender, not watched. */
  send(nonce: string): void {
    this.sending.add(nonce);
    this.changed();
  }

  /** Its sending is over: if it is still kept, its fate is unknown and it is watched like any other found. */
  sent(nonce: string): void {
    this.sending.delete(nonce);
    this.changed();
  }

  isSending(nonce: string): boolean {
    return this.sending.has(nonce);
  }

  keep(kept: Kept): void {
    this.memory.set(kept.nonce, kept);
    try {
      this.store?.setItem(this.prefix + kept.nonce, JSON.stringify(kept));
    } catch {
      // Kept in memory only.
    }
    this.changed();
  }

  drop(nonce: string): void {
    this.memory.delete(nonce);
    try {
      this.store?.removeItem(this.prefix + nonce);
    } catch {
      // Nothing more to do.
    }
    this.changed();
  }

  all(): Kept[] {
    const found = new Map(this.memory);
    try {
      for (let index = 0; this.store && index < this.store.length; index += 1) {
        const key = this.store.key(index);
        if (!key?.startsWith(this.prefix)) continue;
        const kept = parse(this.store.getItem(key));
        if (kept) found.set(kept.nonce, kept);
      }
    } catch {
      // Memory alone.
    }
    return [...found.values()];
  }

  /** The kept calls no one in this page is sending: those whose fate is to be watched. */
  found(): Kept[] {
    return this.all().filter((kept) => !this.sending.has(kept.nonce));
  }
}

function parse(text: string | null): Kept | null {
  try {
    const kept = JSON.parse(text ?? "") as Kept;
    const whole = [kept.time, kept.market, kept.expiration, kept.readableUntil].every(Number.isInteger);
    if (!whole || typeof kept.nonce !== "string" || typeof kept.account !== "string") return null;
    if (kept.kind !== "bet" && kept.kind !== "deposit" && kept.kind !== "withdraw") return null;
    if ((kept.side !== 0 && kept.side !== 1) || !/^\d+$/.test(kept.amount)) return null;
    return kept;
  } catch {
    return null;
  }
}

/**
 * Takes up the kept calls this page does not hold: each is watched only, as "checking", its amount held back. A call the
 * page already holds, by its nonce, is left as it is. A deposit or a withdrawal comes in on market -1: it blocks new
 * bets the same way, a deposit's dollars held back, a withdrawal's shares not being dollars.
 */
export function resume(bets: Bet[], kept: Kept[], now: number): Bet[] {
  const known = new Set(bets.map((bet) => bet.id));
  const found = kept
    .filter((one) => !known.has(one.nonce))
    .map(
      (one): Bet => ({
        id: one.nonce,
        time: one.kind === "bet" ? one.time : 0,
        market: one.kind === "bet" ? one.market : -1,
        side: one.side,
        amount: one.kind === "withdraw" ? 0n : BigInt(one.amount),
        ...(one.kind === "withdraw" ? { shares: BigInt(one.amount) } : {}),
        phase: "checking",
        tappedAt: now,
        mine: false,
      }),
    );
  return [...bets, ...found];
}

/** A signature's nonce, as the chain writes it: a whole number. A tap's own id before signing is not one. */
const NONCE = /^-?\d{1,19}$/;

/** The nonces of this page's calls whose fate is open: those a reading must be told about (rule 7). */
export const openFates = (bets: Bet[]): string[] =>
  bets.filter((bet) => NONCE.test(bet.id) && (GOING.includes(bet.phase) || bet.phase === "unread")).map((bet) => bet.id);

/**
 * The fates a read of nonces gives a reading made at ledger `need` (rule 7). Null when the nonces were read at an
 * earlier ledger: a lagging node decides nothing, the reading waits. A nonce on record: the ledger its call went in at.
 * A kept call absent once its signature can no longer be told (`judge` says "unread"): its expiration, after which the
 * chain's balance tells. Absent otherwise: nothing, the call is not in the reading.
 */
export function wentFrom(
  read: { ledger: number; used: Map<string, number> },
  need: number,
  kept: Kept[],
): Map<string, number> | null {
  if (read.ledger < need) return null;
  const went = new Map(read.used);
  for (const one of kept) {
    if (went.has(one.nonce)) continue;
    const fate = judge(one, { spent: false, ledger: read.ledger });
    if (fate.fate === "unread") went.set(one.nonce, fate.ledger);
  }
  return went;
}

/** What a reading of a kept bet's nonce says of its fate. */
export type Judged = { fate: "in"; ledger: number } | { fate: "notTaken" } | { fate: "unread"; ledger: number } | { fate: "pending" };

/**
 * A kept bet's fate from its nonce's record: on record, it went in at that record's ledger; absent once its signature
 * has expired, it never went in, if still read while a used nonce is surely kept; read later, it cannot be told.
 */
export function judge(kept: Kept, reading: { spent: boolean; ledger: number; usedAt?: number }): Judged {
  if (reading.spent) return { fate: "in", ledger: reading.usedAt ?? reading.ledger };
  if (reading.ledger <= kept.expiration) return { fate: "pending" };
  return reading.ledger <= kept.readableUntil ? { fate: "notTaken" } : { fate: "unread", ledger: kept.expiration };
}

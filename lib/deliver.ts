/**
 * How a signed call reaches the chain, and when it is sent again. A money path: it decides whether a stake goes in
 * once or not at all, and never twice.
 *
 * Why sending again is sound: the entry a player signs carries a nonce. The network uses it up when the call goes
 * through, and leaves it unused when the transaction fails, so the same entry can be sent again after a failure and can
 * never go through twice (measured on the local network on 17 Dec 2026).
 *
 * Why it is needed: Nova's contract gives each account a numbered seat in a time, and the number of a new seat is
 * fixed when the call is simulated. When another account takes a seat between that simulation and the inclusion, the
 * transaction reaches a ledger entry its footprint does not name and fails. Simulated again, it gets the next seat.
 *
 * The rule:
 * - A sending counts as refused only with a proof that nothing left; any other failure leaves its fate unknown.
 * - Sent again only after the network's final word, a failed transaction, and only when a new simulation of the same
 *   entry says it would now go through. At most `RESENDS` times. Our relay sends at most one transaction per sending,
 *   so a failed transaction is the entry's only copy in flight.
 * - A call whose fate is unknown (no answer in time, a lost connection, a chain that cannot be read) is never sent
 *   again: the network's record of the entry's nonce is read until the entry is used, or can no longer be used.
 * - A refusal the caller names as passing (a round not open yet on the chain) is retried after a ledger, with the same
 *   entry: nothing was sent.
 */

import { chainError, ENTRY_USED } from "./chain.js";

/** What a simulation of the signed call says now. */
export type Check =
  | { kind: "runs" }
  /** The entry's nonce is used up: the call went through, in some transaction. */
  | { kind: "used" }
  | { kind: "refused"; code: number }
  | { kind: "other"; detail: string };

/** What became of one sending. */
export type Sent =
  | { kind: "taken"; hash: string }
  /** Proven that nothing was sent: refused before any transaction, with the contract's code when there is one. */
  | { kind: "refused"; code?: number; detail: string }
  /** The entry was already used up when this sending was checked. */
  | { kind: "used" }
  /** It may be on its way: the answer was lost, or came without a proof that nothing left. */
  | { kind: "unknown"; hash?: string; detail: string };

export type Confirmed = "success" | "failed" | "timeout";
export type Landing = "success" | "failed" | "pending";

export interface Way {
  check(): Promise<Check>;
  send(): Promise<Sent>;
  /** Waits for a transaction's final word, for a bounded time. */
  confirm(hash: string): Promise<Confirmed>;
  /** A transaction's state right now. */
  landing(hash: string): Promise<Landing>;
  /** Whether the entry's nonce is on record, and the ledger of that reading. */
  spent(): Promise<{ spent: boolean; ledger: number }>;
  /** Waits about one ledger. */
  pause(): Promise<void>;
  /** Told before each sending after the first, with the failed transaction when there is one. */
  onResend?(failed: string | null): void;
  /** Told when the call's fate becomes unknown, before the chain is read until it is known. */
  onWatch?(): void;
}

export type Delivered =
  | { placed: true; hash: string | null; sends: number }
  | {
      placed: false;
      sends: number;
      /** refused: the contract or the relay said no, nothing sent. failed: sent and failed every time.
       *  lapsed: the entry can no longer be used and was not. Nothing was taken in these three.
       *  unknown: could not be read either way. */
      reason: "refused" | "failed" | "lapsed" | "unknown";
      code?: number;
      detail: string;
    };

export const RESENDS = 2;
/** Ledgers a passing refusal is retried for. */
export const PASSING_LEDGERS = 3;
/** Simulations tried after a failure, a ledger apart, before its outcome counts as unknown. */
export const CHECKS = 3;

export interface Options {
  /** The last ledger at which the signed entry can be used. */
  expiration: number;
  /**
   * The last ledger at which a nonce used before `expiration` is surely still on record: the ledger of signing plus
   * the network's shortest life of a temporary entry, less one. Its absence is a proof only until then.
   */
  readableUntil: number;
  /** True for a refusal that only means "not yet", such as a round the chain has not opened. */
  passing?: (code: number) => boolean;
}

export async function deliver(way: Way, options: Options): Promise<Delivered> {
  const { passing = () => false } = options;
  let sends = 0;
  let resends = 0;
  let waits = 0;
  let failed: string | null = null;
  for (;;) {
    if (sends > 0) way.onResend?.(failed);
    const sent = await way.send();
    sends += 1;
    if (sent.kind === "used") return { placed: true, hash: null, sends };
    if (sent.kind === "refused") {
      if (sent.code !== undefined && passing(sent.code) && waits < PASSING_LEDGERS) {
        waits += 1;
        await way.pause();
        continue;
      }
      return { placed: false, sends, reason: "refused", code: sent.code, detail: sent.detail };
    }

    const hash = sent.kind === "taken" ? sent.hash : (sent.hash ?? null);
    const word: Confirmed = sent.kind === "taken" ? await way.confirm(sent.hash) : "timeout";
    if (word === "success") return { placed: true, hash, sends };
    if (word === "timeout") {
      const watched = await watch(way, hash, options);
      if (watched.kind !== "failed") return ended(watched, sends);
      // A failed transaction, seen late: the network's final word, as below.
    }

    // The network's final word: the transaction failed, and left its entry unused.
    failed = hash;
    if ((await way.spent()).spent) return { placed: true, hash: null, sends };
    const check = await checkAgain(way);
    if (check.kind === "used") return { placed: true, hash: null, sends };
    if (check.kind === "refused") return { placed: false, sends, reason: "refused", code: check.code, detail: "Refused when checked again" };
    if (check.kind === "other") {
      // The chain could not tell whether it would go through now: not sent again, read until it is known.
      const watched = await watch(way, null, options);
      // Without a hash, the reading cannot end in "failed".
      return ended(watched.kind === "failed" ? { kind: "unknown" } : watched, sends);
    }
    if (resends === RESENDS) return { placed: false, sends, reason: "failed", detail: `Failed ${sends} times` };
    resends += 1;
  }
}

type Watched =
  | { kind: "placed"; hash: string | null }
  | { kind: "failed" }
  | { kind: "lapsed" }
  | { kind: "unknown" };

function ended(watched: Exclude<Watched, { kind: "failed" }>, sends: number): Delivered {
  if (watched.kind === "placed") return { placed: true, hash: watched.hash, sends };
  if (watched.kind === "lapsed") return { placed: false, sends, reason: "lapsed", detail: "The entry expired unused" };
  return { placed: false, sends, reason: "unknown", detail: "The entry's record was read too late to tell" };
}

/** A simulation, tried again a ledger later while the chain cannot be read. */
async function checkAgain(way: Way): Promise<Check> {
  for (let tries = 1; ; tries += 1) {
    const check = await way.check();
    if (check.kind !== "other" || tries === CHECKS) return check;
    await way.pause();
  }
}

/** Reads the chain until a call of unknown fate is known: through, failed, or unable to go through any more. */
async function watch(way: Way, hash: string | null, { expiration, readableUntil }: Options): Promise<Watched> {
  way.onWatch?.();
  for (;;) {
    if (hash) {
      const landing = await way.landing(hash);
      if (landing === "success") return { kind: "placed", hash };
      if (landing === "failed") return { kind: "failed" };
    }
    const { spent, ledger } = await way.spent();
    if (spent) {
      // Used: by this transaction if it landed meanwhile, otherwise by one we have no hash for.
      const landed = hash ? await way.landing(hash) : "pending";
      return { kind: "placed", hash: landed === "success" ? hash : null };
    }
    if (ledger > expiration) {
      // No ledger after `expiration` takes the entry. Not on record at `ledger`: never used, if still within the
      // time a used nonce is kept.
      if (hash && (await way.landing(hash)) === "failed") return { kind: "failed" };
      return ledger <= readableUntil ? { kind: "lapsed" } : { kind: "unknown" };
    }
    await way.pause();
  }
}

/**
 * What our relay's answer says of one sending. Our server marks `nothingSent: true` only with a proof; every other
 * failure, and any answer that is not our server's, leaves the call's fate unknown.
 */
/**
 * Our relay's own code when an address has opened its share of new accounts in the last hour: nothing was sent. The
 * account kit hands the page only the answer's words, so they start the same way each time.
 */
export const TOO_MANY_ACCOUNTS = "tooManyAccounts";
export const TOO_MANY_ACCOUNTS_WORDS = "Too many new accounts from here";

/** A sentence of our server's for the player, with its own code when it has one, such as `TOO_MANY_ACCOUNTS`. */
export type Plainly = { kind: "plain"; detail: string; code?: string };

export function readRelayAnswer(status: number, body: unknown): Sent | Plainly {
  const answer = (body && typeof body === "object" ? body : null) as {
    success?: boolean;
    data?: { hash?: unknown };
    error?: unknown;
    nothingSent?: unknown;
    code?: unknown;
  } | null;
  if (!answer) return { kind: "unknown", detail: `status ${status}` };
  if (answer.success === true && typeof answer.data?.hash === "string") return { kind: "taken", hash: answer.data.hash };
  const detail = typeof answer.error === "string" ? answer.error : `status ${status}`;
  // The entry's nonce is already on record: the call went through, in some transaction.
  if (ENTRY_USED.test(detail)) return { kind: "used" };
  if (answer.nothingSent !== true) return { kind: "unknown", detail };
  // A sentence of our server's for the player: its limit on calls, or what it does not pay for.
  if (status === 403 || status === 429) return typeof answer.code === "string" ? { kind: "plain", detail, code: answer.code } : { kind: "plain", detail };
  return { kind: "refused", code: chainError(detail).contractCode, detail };
}

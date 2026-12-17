/**
 * How a signed call reaches the chain, and when it is sent again. A money path: it decides whether a stake goes in
 * once or not at all, and never twice.
 *
 * Why sending again is sound: the entry a player signs carries a nonce. The network uses it up when the call goes
 * through, and leaves it unused when the transaction fails, so the same entry can be sent again after a failure and can
 * never go through twice (measured on the local network on 17 Dec 2026: see the notes).
 *
 * Why it is needed: Nova's contract gives each account a numbered seat in a time, and the number of a new seat is
 * fixed when the call is simulated. When another account takes a seat between that simulation and the inclusion, the
 * transaction reaches a ledger entry its footprint does not name and fails. Simulated again, it gets the next seat.
 *
 * The rule:
 * - Sent again only after the network's final word, a failed transaction, and only when a new simulation of the same
 *   entry says it would now go through. At most `RESENDS` times.
 * - A call whose fate is unknown (no answer in time, a lost connection) is never sent again: the chain is read until
 *   the entry is used up, or can no longer be used.
 * - A refusal the caller names as passing (a round not open yet on the chain) is retried after a ledger, with the same
 *   entry: nothing was sent.
 */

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
  /** Nothing was sent: refused before any transaction, with the contract's code when there is one. */
  | { kind: "refused"; code?: number; detail: string }
  /** The entry was already used up when this sending was checked. */
  | { kind: "used" }
  /** It may be on its way: the answer was lost, or came without a transaction. */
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
  /** The last closed ledger. */
  ledger(): Promise<number>;
  /** Waits about one ledger. */
  pause(): Promise<void>;
  /** Told before each sending after the first, with the failed transaction when there is one. */
  onResend?(failed: string | null): void;
}

export type Delivered =
  | { placed: true; hash: string | null; sends: number }
  | {
      placed: false;
      sends: number;
      /** refused: the contract said no, nothing taken. failed: sent and failed every time, nothing taken.
       *  unknown: could not be confirmed either way. */
      reason: "refused" | "failed" | "unknown";
      code?: number;
      detail: string;
    };

export const RESENDS = 2;
/** Ledgers a passing refusal is retried for. */
export const PASSING_LEDGERS = 3;

export interface Options {
  /** The last ledger at which the signed entry can be used. */
  expiration: number;
  /** True for a refusal that only means "not yet", such as a round the chain has not opened. */
  passing?: (code: number) => boolean;
}

export async function deliver(way: Way, { expiration, passing = () => false }: Options): Promise<Delivered> {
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

    let word: Confirmed | Landing;
    let hash: string | null;
    if (sent.kind === "unknown") {
      hash = sent.hash ?? null;
      word = "timeout";
    } else {
      hash = sent.hash;
      word = await way.confirm(hash);
    }
    if (word === "success") return { placed: true, hash, sends };
    if (word === "timeout") {
      const watched = await watch(way, hash, expiration);
      if (watched.placed) return { ...watched, sends };
      if (watched.state === "gone") {
        return { placed: false, sends, reason: hash ? "failed" : "unknown", detail: "The entry expired unused" };
      }
      // A failed transaction, seen late: the network's final word, as below.
    }

    // The network's final word: the transaction failed. Its entry is unused unless another transaction used it.
    failed = hash;
    const check = await way.check();
    if (check.kind === "used") return { placed: true, hash: null, sends };
    if (check.kind === "refused") return { placed: false, sends, reason: "refused", code: check.code, detail: "Refused when checked again" };
    if (check.kind === "other") return { placed: false, sends, reason: "failed", detail: check.detail };
    if (resends === RESENDS) return { placed: false, sends, reason: "failed", detail: `Failed ${sends} times` };
    resends += 1;
  }
}

/** Reads the chain until a call of unknown fate is known: through, failed, or unable to go through any more. */
async function watch(
  way: Way,
  hash: string | null,
  expiration: number,
): Promise<{ placed: true; hash: string | null } | { placed: false; state: "failed" | "gone" }> {
  for (;;) {
    if (hash) {
      const landing = await way.landing(hash);
      if (landing === "success") return { placed: true, hash };
      if (landing === "failed") return { placed: false, state: "failed" };
    }
    const check = await way.check();
    if (check.kind === "used") {
      // Used up: by this transaction if it landed meanwhile, otherwise by one we have no hash for.
      const landed = hash ? await way.landing(hash) : "pending";
      return { placed: true, hash: landed === "success" ? hash : null };
    }
    // "runs" means not used yet; a refusal or another error tells nothing of the nonce: the contract may check them
    // before the signature. Keep reading until the entry can no longer be used.
    if ((await way.ledger()) > expiration) {
      if (hash && (await way.landing(hash)) === "success") return { placed: true, hash };
      return { placed: false, state: "gone" };
    }
    await way.pause();
  }
}

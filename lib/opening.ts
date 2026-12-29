/**
 * What this browser knows of its own account once the page has tried to open it, and what the account tray offers
 * then. An account this browser made and could not open is never shown as no account: what was not read is not shown
 * as nothing, and one tap never makes a second account over it.
 */

export type Opening =
  /** Opened: the page reads it and bets with it. */
  | { kind: "open"; address: string }
  /** This browser holds no account it made: the first bet opens one. */
  | { kind: "none" }
  /**
   * This browser made `address` and could not open it now. `another`: whether a different account may be offered,
   * through its two taps and their confirmation. Only when the chain was read: never while Stellar cannot be reached.
   */
  | { kind: "unopened"; address: string; why: string; another: boolean };

/** One record of the kit in the browser, as much of it as the page decides on. */
export interface KitRecord {
  credentialId: string;
  contractId?: string;
  createdAt: number;
  deploymentStatus?: string;
  /** The ledger of its creation: written by the kit only once it confirmed the account on the chain, never removed. */
  creationLedger?: number;
}

/**
 * The account this browser made, as the kit keeps it. `seen`: the kit confirmed it on the chain once. Its status
 * cannot say so: the kit marks a record "pending" after any failed read of the account, a network error included, and
 * leaves its creation ledger as it was (docs/facts.md).
 */
export interface Held {
  credentialId: string;
  contractId: string;
  seen: boolean;
}

/**
 * This browser's account among the kit's records: the newest with an address, "deployed" or "pending". A "failed"
 * one never reached the network, an "occupied" one is written by a call the page never makes, and one without an
 * address is made by calls the page never makes either.
 */
export function heldOf(records: readonly KitRecord[]): Held | null {
  const usable = records
    .filter((record) => record.contractId && (record.deploymentStatus === "deployed" || record.deploymentStatus === "pending"))
    .sort((left, right) => right.createdAt - left.createdAt);
  const newest = usable[0];
  if (!newest?.contractId) return null;
  return { credentialId: newest.credentialId, contractId: newest.contractId, seen: typeof newest.creationLedger === "number" };
}

/** What a read of the account's own entry on the chain answered: there, not there, or no answer. */
export type Entry = "exists" | "absent" | "unread";

/** Said for an account that is not on the chain now. Neither becomes "no account": the page does not guess why. */
export const NOT_FOUND = "It could not be found on Stellar.";
export const NOT_CONFIRMED = "Its creation is not confirmed yet.";
export const UNREACHABLE = "Stellar could not be reached.";

/**
 * Where the page stands after trying to open the account: `opened` is the address it opened, if any; `entry`, read
 * only when it could not open one, what the chain says of the held account's entry. "No account" comes from no usable
 * record only: an account seen once and now absent may be archived or on a reset network, and a creation not
 * confirmed may still land (the kit's record does not carry the ledger its signature expires at).
 */
export function afterOpening(held: Held | null, opened: string | null, failure: unknown, entry: Entry | null): Opening {
  if (opened) return { kind: "open", address: opened };
  if (!held) return { kind: "none" };
  const address = held.contractId;
  if (entry === "absent") return { kind: "unopened", address, why: held.seen ? NOT_FOUND : NOT_CONFIRMED, another: true };
  if (entry === "exists") {
    // The kit says "not found on-chain" after any failed read of the entry: with the entry there, its read did not
    // reach it. Never a different account beside "Stellar could not be reached.": trying again is the answer.
    const why = /not found on-chain/i.test(failure instanceof Error ? failure.message : "") ? UNREACHABLE : whyNotOpened(failure);
    return { kind: "unopened", address, why, another: why !== UNREACHABLE };
  }
  return { kind: "unopened", address, why: UNREACHABLE, another: false };
}

/** A short reason for the player, from the kit's or the network's error. */
export function whyNotOpened(failure: unknown): string {
  const message = failure instanceof Error ? failure.message : "";
  if (/Failed to fetch|NetworkError|Load failed|network|ECONN|timed? ?out/i.test(message)) return UNREACHABLE;
  if (/birth|provenance|outside RPC retention|history/i.test(message)) return "Its creation could not be checked on Stellar.";
  return "Stellar did not confirm it.";
}

/** The tray's first view for a bet waiting for an account, or for "Open my account". */
export function firstView(opening: Opening): "explain" | "unopened" | null {
  if (opening.kind === "open") return null;
  return opening.kind === "unopened" ? "unopened" : "explain";
}

/** What the kit's indexer holds for a fingerprint's account, read before the kit looks for it. */
export type Lookup = "found" | "tooRecent" | "none";

/**
 * The indexer's record of one passkey: `found` once its account's birth is recorded, `tooRecent` while the account is
 * known but its birth is not recorded yet (seen for minutes after a creation), `none` when it knows no account.
 */
export function lookupOf(contracts: { derived_address?: boolean; collision?: boolean; incomplete?: boolean; incompleteReasons?: string[] }[]): Lookup {
  const ours = contracts.filter((contract) => contract.derived_address && !contract.collision);
  if (ours.some((contract) => !contract.incomplete)) return "found";
  if (ours.some((contract) => contract.incompleteReasons?.includes("missing_birth"))) return "tooRecent";
  return "none";
}

// ---- A trial account (lib/trial.ts): its key decides its address, so one key never opens two accounts ----

/** The trial account this browser holds, as much of its record as the page decides on (web/trial-key.ts). */
export interface TrialHeld {
  address: string;
  /** Seen on the chain once. */
  seen: boolean;
  /** The last ledger at which its creation, once handed to the relay, may still go in; null when none is on its way. */
  sentUntil: number | null;
  /** Left for an account that lasts: this browser never opens it again. */
  left: boolean;
}

/**
 * Where the page stands with this browser's trial account, once the chain was asked for its entry (`entry`, read
 * only when there is one held). A key whose account never went in is no account yet: the next tap sends its creation
 * again, to the same address. An account seen once and now absent, or one not read, is never shown as no account.
 */
export function trialOpening(held: TrialHeld | null, entry: Entry | null): Opening {
  if (!held || held.left) return { kind: "none" };
  const { address } = held;
  if (entry === "exists") return { kind: "open", address };
  if (entry === "absent") return held.seen ? { kind: "unopened", address, why: NOT_FOUND, another: true } : { kind: "none" };
  return { kind: "unopened", address, why: UNREACHABLE, another: false };
}

/**
 * The account a page opens when it loads, from the outcome of the account that lasts (`lasting`, from afterOpening)
 * and of this browser's trial account (`trial`, from trialOpening; null when not read, as once the lasting one opened).
 * An account that lasts and opens comes first, and from then on the trial account is left (`leaveTrial`): a creation
 * that landed late is opened, and a read that fails later never brings the trial account back in its place. One that
 * did not open never hides a trial account that opens, with its dollars, bets and shares. When neither opens, the
 * lasting account's words stand, as they did before a trial account was asked.
 */
export function onLoad(lasting: Opening, trial: Opening | null): { opening: Opening; leaveTrial: boolean } {
  if (lasting.kind === "open") return { opening: lasting, leaveTrial: true };
  if (trial?.kind === "open" || lasting.kind === "none") return { opening: trial ?? lasting, leaveTrial: false };
  return { opening: lasting, leaveTrial: false };
}

/** Whether a creation handed to the relay may still go in at `latest`: then the page waits for it, sends no other. */
export function creationOnItsWay(held: Pick<TrialHeld, "sentUntil">, latest: number): boolean {
  return held.sentUntil !== null && latest <= held.sentUntil;
}

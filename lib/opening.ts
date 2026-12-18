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
  /** This browser made `address` and could not open it now. */
  | { kind: "unopened"; address: string; why: string };

/** The account this browser made, as the kit keeps it: a credential whose account was seen on the chain. */
export interface Held {
  contractId: string;
}

/** Where the page stands after trying to open the account: `opened` is the address it opened, if any. */
export function afterOpening(held: Held | null, opened: string | null, failure: unknown): Opening {
  if (opened) return { kind: "open", address: opened };
  if (!held) return { kind: "none" };
  return { kind: "unopened", address: held.contractId, why: whyNotOpened(failure) };
}

/** A short reason for the player, from the kit's or the network's error. */
export function whyNotOpened(failure: unknown): string {
  const message = failure instanceof Error ? failure.message : "";
  if (/Failed to fetch|NetworkError|Load failed|network|ECONN|timed? ?out/i.test(message)) return "Stellar could not be reached.";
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

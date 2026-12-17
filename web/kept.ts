/** The signed calls this browser keeps until their fate is known (lib/bets.ts), per network and account. */
import { nonceSpent } from "../lib/chain.js";
import { judge, Ledger, type Store } from "../lib/bets.js";
import type { Network } from "../lib/network.js";
import type { rpc } from "@stellar/stellar-sdk";

/** The browser's storage, or null where it is refused. */
function browserStore(): Store | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** One ledger per account in this page, so that bets, deposits and withdrawals share its memory, its sendings and its listeners. */
const ledgers = new Map<string, Ledger>();

/** One account's kept calls. A local network starts empty each time: its accounts are kept apart by its contract. */
export function keptCalls(network: Network & { house: string }, account: string): Ledger {
  const place = network.name === "local" ? network.house : network.name;
  const prefix = `nova-bet-${place}-${account}-`;
  const ledger = ledgers.get(prefix) ?? new Ledger(browserStore(), prefix);
  ledgers.set(prefix, ledger);
  return ledger;
}

/**
 * Reads the fate of every kept call, forgets those known, and says how many are still unknown. A call kept by a page
 * that closed is only read here, never sent again.
 */
export async function settleKept(server: rpc.Server, calls: Ledger): Promise<number> {
  let unknown = 0;
  for (const kept of calls.all()) {
    if (calls.isSending(kept.nonce)) {
      unknown += 1;
      continue;
    }
    const fate = judge(kept, await nonceSpent(server, kept.account, kept.nonce));
    if (fate.fate === "pending") unknown += 1;
    else calls.drop(kept.nonce);
  }
  return unknown;
}

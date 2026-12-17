/**
 * Remembers, per account, the last ledger at which a signed call of unknown fate may still go through. Until that
 * ledger has passed, no new call is signed: a player who reloads the page and taps again must not stake twice.
 * Kept in the browser's storage, so it outlives the page; in memory too, for a browser that refuses storage.
 */
export interface Store {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export class Held {
  private readonly memory = new Map<string, number>();

  constructor(
    private readonly store: Store | null,
    private readonly prefix: string,
  ) {}

  /** The ledger until which the account must not sign, or 0. */
  until(account: string): number {
    const key = this.prefix + account;
    let stored = 0;
    try {
      stored = Number(this.store?.getItem(key) ?? 0);
    } catch {
      // A browser that refuses storage: memory alone.
    }
    return Math.max(Number.isFinite(stored) ? stored : 0, this.memory.get(key) ?? 0);
  }

  /** Holds the account until `ledger`. Never shortens a hold already set. */
  hold(account: string, ledger: number): void {
    if (ledger <= this.until(account)) return;
    const key = this.prefix + account;
    this.memory.set(key, ledger);
    try {
      this.store?.setItem(key, String(ledger));
    } catch {
      // Kept in memory only.
    }
  }
}

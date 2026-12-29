/**
 * Keeps Nova's contract moving. Anyone may do each of these calls, the contract decides everything; this
 * only makes sure that somebody does: settle each time once its records are due, pay its bets, and put carried-out
 * deposits and withdrawals in their accounts. On our own server it also plays the demo accounts, whose bets only
 * the demo runner can sign.
 */
import { rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { ChainError, confirm, simulate, TransactionFailed } from "../lib/chain.js";
import {
  betCall,
  collectCall,
  DOLLAR,
  HouseError,
  type HouseNetwork,
  payCall,
  readRequests,
  readTimes,
  readWaiting,
  settleCall,
  Side,
} from "../lib/house.js";
import type { Payer } from "./payer.js";

/** Refusals that only mean "not now" or "somebody else did it". */
const HARMLESS: number[] = [
  HouseError.TooEarly,
  HouseError.PriceNotReady,
  HouseError.AlreadySettled,
  HouseError.AllPaid,
  HouseError.EarlierTimeFirst,
];
/** How far back the keeper looks for unpaid times and for requests, after a restart. */
const LOOK_BACK_TIMES = 24;
const LOOK_BACK_LEDGERS = 17_280;
/** A demo account bets on about half of the times, small amounts on one market. */
const DEMO_CHANCE = 0.5;
/**
 * Seconds before a time closes by which the demo bets start, each one waiting for the last to be confirmed: a minute
 * on testnet's five-minute times, a third of the step on the local network's 30 seconds.
 */
const demoMargin = (step: number) => Math.min(60, step / 3);
/** Seconds after a time opens when no demo bet starts: the chain's last ledger may still be older than the time. */
const DEMO_OPENING = 10;
const DEMO_STAKES = [1n, 2n, 5n, 10n].map((dollars) => dollars * DOLLAR);

/**
 * One demo bet: a market of the contract's own list, a side and a stake, from a source of numbers in [0, 1). The
 * list is the served contract's, so a server built for five markets bets only on the three of an older contract.
 */
export function demoBet(
  markets: readonly string[],
  random: () => number,
): { market: number; name: string; side: Side; stake: bigint } {
  const market = Math.min(markets.length - 1, Math.floor(random() * markets.length));
  const side = random() < 0.5 ? Side.Higher : Side.Lower;
  const stake = DEMO_STAKES[Math.min(DEMO_STAKES.length - 1, Math.floor(random() * DEMO_STAKES.length))]!;
  return { market, name: markets[market]!, side, stake };
}

export class HouseKeeper {
  /** Requests seen and not yet collected: account and the time each waits for. */
  private readonly asked = new Map<string, number>();
  private cursor: string | undefined;
  private running = false;
  /** The time the demo accounts last played. It starts at the open time, as a server that restarts may have played it. */
  private demoTime: number;
  /** One time's demo bets while they are on their way, beside the passes. */
  private demoBets: Promise<void> | null = null;

  constructor(
    private readonly server: rpc.Server,
    private readonly network: HouseNetwork,
    private readonly payer: Payer,
    private readonly step: number,
    /** The served contract's markets, from its config: their place is their index. */
    private readonly markets: readonly string[],
    /**
     * Set only where the key that signs demo bets is at hand: our own server. `payer` is the one queue of that key: its
     * account, as the transaction's source, is the demo bets' signature, so they never go through the hosted relay.
     */
    private readonly demo: { payer: Payer; accounts: string[] } | null,
  ) {
    const now = Math.floor(Date.now() / 1000);
    this.demoTime = now - (now % step) + step;
  }

  /** One pass: settle what is due, pay what is settled, collect what is carried out. */
  async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const now = Date.now() / 1000;
      // Beside the pass, never in it: a demo bet waits up to 45 s for its confirmation, and a settlement due meanwhile
      // does not wait with it. Still one time's bets at a time, one after the other.
      if (this.demo && !this.demoBets) {
        this.demoBets = this.playDemo(now)
          .catch((error: Error) => console.error("Demo bets:", error.message.slice(0, 300)))
          .finally(() => {
            this.demoBets = null;
          });
      }
      const [open] = await readWaiting(this.server, this.network);
      const first = open[0] === undefined ? undefined : Number(open[0]);
      if (first !== undefined && now >= first + 2 * this.step) {
        await this.submit(`Time ${iso(first)} settled`, settleCall(this.network, first));
      }
      await this.payRecent(now);
      await this.collectDone();
    } finally {
      this.running = false;
    }
  }

  /** Pays what is left of the times settled lately, by us or by anybody. */
  private async payRecent(now: number) {
    const last = now - (now % this.step);
    const times = Array.from({ length: LOOK_BACK_TIMES }, (_, index) => last - index * this.step);
    for (const [time, entry] of await readTimes(this.server, this.network, times)) {
      if (entry.settled_at !== 0n && entry.paid < entry.seats) {
        await this.submit(`Time ${iso(time)} paid`, payCall(this.network, time));
      }
    }
  }

  /** Reads the new requests, then collects those whose time has been carried out. */
  private async collectDone() {
    const filters: rpc.Api.EventFilter[] = [
      { type: "contract", contractIds: [this.network.house], topics: [[xdr.ScVal.scvSymbol("asked").toXdr("base64"), "*"]] },
    ];
    // A young network, a local one, holds fewer ledgers than we look back over.
    const firstSearch = async () => {
      const { latestLedger, oldestLedger } = await this.server.getHealth();
      return Math.max(oldestLedger, latestLedger - LOOK_BACK_LEDGERS);
    };
    const request = this.cursor
      ? { cursor: this.cursor, filters, limit: 200 }
      : { startLedger: await firstSearch(), filters, limit: 200 };
    const page = await this.server.getEvents(request);
    this.cursor = page.cursor;
    for (const event of page.events) {
      const account = scValToNative(event.topic[1]!) as string;
      const { time } = scValToNative(event.value) as { time: bigint };
      this.asked.set(account, Number(time));
    }
    for (const [account, time] of this.asked) {
      const requests = await readRequests(this.server, this.network, time);
      // A request carried out at once is already in its account: nothing to collect.
      if (requests && !requests.done) continue;
      this.asked.delete(account);
      const func = collectCall(this.network, account);
      const { result } = await simulate(this.server, this.network.passphrase, func);
      if (result && scValToNative(result.retval) === true) {
        await this.submit(`Request of ${account.slice(0, 8)} for ${iso(time)} collected`, func);
      }
    }
  }

  /** Once per time, each demo account may bet a little on one market, at a random moment while bets are open. */
  private async playDemo(now: number) {
    const open = now - (now % this.step) + this.step;
    if (this.demoTime === open || !this.demo) return;
    // At a random moment, but early enough for every account's bet to land before the time closes.
    const margin = demoMargin(this.step);
    if (open - now > margin + (this.step - margin) * Math.random()) return;
    if (open - now < margin / 2) return;
    if (open - now > this.step - DEMO_OPENING) return;
    this.demoTime = open;
    for (const account of this.demo.accounts) {
      if (Math.random() > DEMO_CHANCE) continue;
      const { market, name, side, stake } = demoBet(this.markets, Math.random);
      const func = betCall(this.network, account, open, market, side, stake);
      for (let attempt = 1; ; attempt += 1) {
        try {
          const hash = await this.demo.payer.submit({ func, auth: [] });
          await confirm(this.server, hash);
          console.log(`Demo bet of ${account.slice(0, 8)}, ${name} ${side === Side.Higher ? "Higher" : "Lower"} ${stake / DOLLAR}: ${hash}`);
          break;
        } catch (error) {
          // A failed transaction changed nothing: another account took that seat first. Simulated again, it gets the next.
          if (error instanceof TransactionFailed && attempt === 1) continue;
          // A full side or a closed round only means "not this time".
          console.error(`Demo bet of ${account.slice(0, 8)} refused:`, (error as Error).message.slice(0, 200));
          break;
        }
      }
    }
  }

  private async submit(what: string, func: xdr.HostFunction) {
    try {
      await simulate(this.server, this.network.passphrase, func);
      const hash = await this.payer.submit({ func, auth: [] });
      await confirm(this.server, hash);
      console.log(`${what}: ${hash}`);
    } catch (error) {
      const code = error instanceof ChainError ? error.contractCode : undefined;
      if (code !== undefined && HARMLESS.includes(code)) return;
      console.error(`${what} failed, trying again:`, (error as Error).message.slice(0, 300));
    }
  }
}

const iso = (time: number) => new Date(time * 1000).toISOString();

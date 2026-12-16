/**
 * Settles the rounds that are due and pays their bets. Anyone may do it, the contract decides everything; this
 * only makes sure that somebody does.
 */
import { rpc } from "@stellar/stellar-sdk";
import { ChainError, confirm, simulate } from "../lib/chain.js";
import type { Network } from "../lib/network.js";
import { NovaError, openRound, Outcome, payCall, readRounds, resultAt, settleCall } from "../lib/nova.js";
import type { Payer } from "./payer.js";

const LOOK_BACK_SECONDS = 2 * 24 * 3600;
/** Even on a very short step, never look at more rounds than this. */
const MOST_ROUNDS = 600;

/** Refusals that only mean "not now" or "somebody else did it". */
const HARMLESS: number[] = [NovaError.TooEarly, NovaError.PriceNotReady, NovaError.AlreadySettled, NovaError.AllPaid];

export class Settler {
  /** Rounds that need nothing more: paid in full, or closed without a bet. */
  private readonly finished = new Set<number>();
  private running = false;

  constructor(
    private readonly server: rpc.Server,
    private readonly network: Network,
    private readonly payer: Payer,
    private readonly step: number,
  ) {}

  /** One pass. Returns the rounds it moved forward. */
  async run(): Promise<number[]> {
    if (this.running) return [];
    this.running = true;
    try {
      const moved: number[] = [];
      for (const [round, call] of await this.due()) {
        try {
          await simulate(this.server, this.network.passphrase, call);
          const hash = await this.payer.submit({ func: call, auth: [] });
          await confirm(this.server, hash);
          console.log(`Round ${new Date(round * 1000).toISOString()}: ${hash}`);
          moved.push(round);
        } catch (error) {
          const code = error instanceof ChainError ? error.contractCode : undefined;
          if (code !== undefined && HARMLESS.includes(code)) continue;
          // Several servers may watch the same contract, and the slower one sees its transaction fail.
          const entry = (await readRounds(this.server, this.network, [round])).get(round);
          if (entry && entry.outcome !== Outcome.Open && entry.paid === entry.seats) {
            console.log(`Round ${new Date(round * 1000).toISOString()}: already settled by somebody else`);
          } else {
            console.error(`Round ${round} not settled, trying again:`, (error as Error).message.slice(0, 300));
          }
        }
      }
      return moved;
    } finally {
      this.running = false;
    }
  }

  private async due() {
    const now = Date.now() / 1000;
    const latest = openRound(now, this.step) - this.step;
    const count = Math.min(Math.floor(LOOK_BACK_SECONDS / this.step), MOST_ROUNDS);
    const candidates = Array.from({ length: count }, (_, index) => latest - index * this.step).filter(
      (round) => !this.finished.has(round),
    );
    const found = await readRounds(this.server, this.network, candidates);
    const calls: [number, ReturnType<typeof settleCall>][] = [];
    for (const round of candidates) {
      const entry = found.get(round);
      if (!entry) {
        // A round nobody bet on before it closed never will exist. One step of margin for slow clocks.
        if (round + this.step < now) this.finished.add(round);
      } else if (entry.outcome === Outcome.Open) {
        if (now >= resultAt(round, this.step)) calls.push([round, settleCall(this.network, round)]);
      } else if (entry.paid < entry.seats) {
        calls.push([round, payCall(this.network, round)]);
      } else {
        this.finished.add(round);
      }
    }
    return calls;
  }
}

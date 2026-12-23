/** Who pays the network's fees for the calls our relay accepts. Never the player. */
import { type Keypair, Operation, rpc } from "@stellar/stellar-sdk";
import { confirm, NotSent, send } from "../lib/chain.js";
import type { Network } from "../lib/network.js";
import type { Call } from "./guard.js";

export interface Payer {
  /** Shown at start-up. Never a secret. */
  readonly label: string;
  /**
   * Sends the call and returns its hash as soon as the network has it. Throws `NotSent` only with a proof that nothing
   * left; any other error means the call may be on its way.
   */
  submit(call: Call): Promise<string>;
}

/**
 * An ordinary account. It sends one transaction per ledger, so calls wait for each other: enough for someone
 * playing alone, not for a crowd.
 */
export class AccountPayer implements Payer {
  readonly label: string;
  private last: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly server: rpc.Server,
    private readonly network: Network,
    private readonly key: Keypair,
  ) {
    this.label = `the account ${key.publicKey()}`;
  }

  /** `maxFee`, in stroops: a call the network prices above it is not sent. */
  submit(call: Call, maxFee?: bigint): Promise<string> {
    const sent = this.last.then(() =>
      send(this.server, this.network.passphrase, this.key, Operation.invokeHostFunction(call), undefined, maxFee),
    );
    // The next call starts once this one is in a ledger, whatever became of it.
    this.last = sent.then((hash) => confirm(this.server, hash)).catch(() => undefined);
    return sent;
  }

  /** The account's XLM, in stroops. */
  async balance(): Promise<bigint> {
    const entry = await this.server.getAccountEntry(this.key.publicKey());
    return BigInt(entry.balance.toString());
  }
}

/**
 * On testnet the price of keeping data follows the size of all contract state: on 22 Dec 2026 our demo bets were
 * charged up to 230 XLM each, against 0.02 to 0.09 on 23 Dec, for the same entries. A demo bet the network prices
 * above this is skipped. A normal bet's charge stayed under 0.73 XLM from 16 to 21 Dec 2026.
 */
export const DEMO_FEE_CEILING = 10_000_000n;
/** Under this, the demo runner says so in the log, once an hour: days ahead of empty at the fees of 17 to 21 Dec 2026. */
export const LOW_BALANCE = 5_000_000_000n;
const HOUR_MS = 3_600_000;

/**
 * Our account as the demo accounts' payer: their bets only, never a player's call nor a settlement, which go through
 * `FallbackPayer` with no ceiling, as a call refused there would be a call that fails.
 */
export class DemoPayer implements Payer {
  readonly label: string;
  private lastLook = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly account: AccountPayer,
    private readonly ceiling = DEMO_FEE_CEILING,
    private readonly low = LOW_BALANCE,
    private readonly now: () => number = Date.now,
  ) {
    this.label = account.label;
  }

  async submit(call: Call): Promise<string> {
    try {
      return await this.account.submit(call, this.ceiling);
    } finally {
      await this.look();
    }
  }

  /** At most once an hour: the account's XLM against the line. Never stops a bet. */
  private async look() {
    if (this.now() - this.lastLook < HOUR_MS) return;
    this.lastLook = this.now();
    const balance = await this.account.balance().catch(() => null);
    if (balance !== null && balance < this.low) {
      console.error(`The demo runner, ${this.account.label}, holds ${xlm(balance)} test XLM, under ${xlm(this.low)}: run npm run fund-demo`);
    }
  }
}

const xlm = (stroops: bigint) => (Number(stroops) / 1e7).toFixed(2);

const HOSTED_RELAY = "https://channels.openzeppelin.com/testnet";
const HASH_TIMEOUT_MS = 20_000;
const ANSWER_TIMEOUT_MS = 20_000;

/**
 * The hosted relay's refusals that come before it sends anything: everything its plugin raises before handing the
 * transaction over, in `@openzeppelin/relayer-plugin-channels` 0.21.1 (dist/plugin, read 17 Dec 2026). Left out:
 * WAIT_TIMEOUT and ONCHAIN_FAILED, raised after sending, and any error without a code, which can come after sending
 * (its fee tracking writes once the transaction is handed over).
 */
const REFUSED_BEFORE_SENDING = new Set([
  "INVALID_PARAMS",
  "INVALID_UNSIGNED_XDR",
  "API_KEY_REQUIRED",
  "CONFIG_MISSING",
  "RELAYER_UNAVAILABLE",
  "UNSUPPORTED_NETWORK",
  "NO_CHANNELS_CONFIGURED",
  "POOL_CAPACITY",
  "FEE_LIMIT_EXCEEDED",
  "INVALID_SIGNATURE",
  "ASSEMBLY_FAILED",
  "AUTH_EXPIRY_TOO_SHORT",
  "SIMULATION_NETWORK_ERROR",
  "SIMULATION_RPC_FAILURE",
  "SIMULATION_INVALID_RESPONSE",
  "SIMULATION_SIGNED_AUTH_VALIDATION_FAILED",
  "SIMULATION_FAILED",
]);

/** Failures to reach a server at all: no byte of the call left. */
const NEVER_CONNECTED = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT"]);

/** The call may well be on its way: sending it again through somebody else would only fail or waste a fee. */
class TakenWithoutHash extends Error {}

type Fetch = typeof fetch;

/** OpenZeppelin's hosted relay for testnet. It has many accounts, so calls go in parallel. */
export class HostedPayer implements Payer {
  readonly label = "OpenZeppelin's hosted relay";

  constructor(
    private readonly apiKey: string,
    private readonly fetcher: Fetch = fetch,
    private readonly hashTimeoutMs = HASH_TIMEOUT_MS,
  ) {}

  async submit({ func, auth }: Call): Promise<string> {
    const sent = await this.ask({
      func: func.toXdr("base64"),
      auth: auth.map((entry) => entry.toXdr("base64")),
      skipWait: true,
    });
    // The relay has taken the call, but may not have given it a transaction yet. From here on, nothing is a proof that
    // nothing left.
    const deadline = Date.now() + this.hashTimeoutMs;
    let hash = sent.hash;
    while (!hash) {
      if (!sent.transactionId || Date.now() > deadline) {
        throw new TakenWithoutHash(`The hosted relay took the call ${sent.transactionId ?? ""} and never named its transaction`);
      }
      await new Promise((resolve) => setTimeout(resolve, 300));
      try {
        hash = (await this.ask({ getTransaction: { transactionId: sent.transactionId } })).hash;
      } catch (error) {
        throw new TakenWithoutHash(`The hosted relay took the call ${sent.transactionId}, then: ${(error as Error).message}`);
      }
    }
    return hash;
  }

  private async ask(params: object): Promise<{ transactionId?: string; hash?: string | null }> {
    let response: Response;
    try {
      response = await this.fetcher(HOSTED_RELAY, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify({ params }),
        signal: AbortSignal.timeout(ANSWER_TIMEOUT_MS),
      });
    } catch (error) {
      const cause = (error as { cause?: { code?: string } }).cause?.code;
      const message = `The hosted relay did not answer: ${(error as Error).message} ${cause ?? ""}`;
      // A timeout or a connection cut once the call was out: the relay may have taken it.
      throw cause && NEVER_CONNECTED.has(cause) ? new NotSent(message) : new Error(message);
    }
    const answer = (await response.json().catch(() => null)) as {
      success?: boolean;
      data?: { transactionId?: string; hash?: string | null; code?: string; details?: unknown };
      error?: string | null;
    } | null;
    if (!answer?.success || !answer.data) {
      const code = answer?.data?.code;
      const message = `The hosted relay refused: ${answer?.error ?? code ?? `status ${response.status}`} ${JSON.stringify(answer?.data?.details ?? "")}`;
      throw code && REFUSED_BEFORE_SENDING.has(code) ? new NotSent(message) : new Error(message);
    }
    return answer.data;
  }
}

/**
 * Uses the second payer only when the first proves it sent nothing. When the first may have sent the call, sending it
 * through the second would put two copies on their way, and the player's page could only follow one.
 */
export class FallbackPayer implements Payer {
  readonly label: string;

  constructor(
    private readonly first: Payer,
    private readonly second: Payer,
  ) {
    this.label = `${first.label}, then ${second.label}`;
  }

  async submit(call: Call): Promise<string> {
    try {
      return await this.first.submit(call);
    } catch (error) {
      if (!(error instanceof NotSent)) throw error;
      console.error(`${this.first.label} sent nothing, using ${this.second.label}:`, error.message.slice(0, 300));
      return this.second.submit(call);
    }
  }
}

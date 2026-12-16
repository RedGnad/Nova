/** Who pays the network's fees for the calls our relay accepts. Never the player. */
import { type Keypair, Operation, rpc } from "@stellar/stellar-sdk";
import { confirm, send } from "../lib/chain.js";
import type { Network } from "../lib/network.js";
import type { Call } from "./guard.js";

export interface Payer {
  /** Shown at start-up. Never a secret. */
  readonly label: string;
  /** Sends the call and returns its hash as soon as the network has it. */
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

  submit(call: Call): Promise<string> {
    const sent = this.last.then(() =>
      send(this.server, this.network.passphrase, this.key, Operation.invokeHostFunction(call)),
    );
    // The next call starts once this one is in a ledger, whatever became of it.
    this.last = sent.then((hash) => confirm(this.server, hash)).catch(() => undefined);
    return sent;
  }
}

const HOSTED_RELAY = "https://channels.openzeppelin.com/testnet";
const HASH_TIMEOUT_MS = 20_000;

/** The call may well be on its way: sending it again through somebody else would only fail or waste a fee. */
class TakenWithoutHash extends Error {}

/** OpenZeppelin's hosted relay for testnet. It has many accounts, so calls go in parallel. */
export class HostedPayer implements Payer {
  readonly label = "OpenZeppelin's hosted relay";

  constructor(private readonly apiKey: string) {}

  async submit({ func, auth }: Call): Promise<string> {
    const sent = await this.ask({
      func: func.toXdr("base64"),
      auth: auth.map((entry) => entry.toXdr("base64")),
      skipWait: true,
    });
    // The relay has taken the call, but may not have given it a transaction yet.
    const deadline = Date.now() + HASH_TIMEOUT_MS;
    let hash = sent.hash;
    while (!hash) {
      if (!sent.transactionId || Date.now() > deadline) {
        throw new TakenWithoutHash(`The hosted relay took the call ${sent.transactionId ?? ""} and never named its transaction`);
      }
      await new Promise((resolve) => setTimeout(resolve, 300));
      hash = (await this.ask({ getTransaction: { transactionId: sent.transactionId } })).hash;
    }
    return hash;
  }

  private async ask(params: object): Promise<{ transactionId?: string; hash?: string | null }> {
    const response = await fetch(HOSTED_RELAY, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify({ params }),
      signal: AbortSignal.timeout(20_000),
    });
    const answer = (await response.json().catch(() => null)) as {
      success?: boolean;
      data?: { transactionId?: string; hash?: string | null; code?: string; details?: unknown };
      error?: string | null;
    } | null;
    if (!answer?.success || !answer.data) {
      const reason = answer?.error ?? answer?.data?.code ?? `status ${response.status}`;
      throw new Error(`The hosted relay refused: ${reason} ${JSON.stringify(answer?.data?.details ?? "")}`);
    }
    return answer.data;
  }
}

/** Uses the second payer when the first does not answer. */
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
      if (error instanceof TakenWithoutHash) throw error;
      console.error(`${this.first.label} failed, using ${this.second.label}:`, (error as Error).message);
      return this.second.submit(call);
    }
  }
}

/**
 * The player's account: created by a fingerprint, then used through the browser's second key; or a trial account,
 * opened with no fingerprint by a key of the browser's alone (lib/trial.ts), until an account that lasts replaces it.
 */
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { Address, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import {
  createCallContractContext,
  IndexedDBStorage,
  KNOWN_AUTH_DIGEST_SCHEMES,
  signAuthEntryWithSigners,
  SmartAccountKit,
} from "smart-account-kit";
import {
  ChainError,
  confirm,
  ENTRY_USED,
  entrySpent,
  nonceKept,
  nonceOf,
  NotConfirmed,
  simulate,
  TransactionFailed,
} from "../lib/chain.js";
import {
  type Check,
  deliver,
  type Delivered,
  PASSING_LEDGERS,
  readRelayAnswer,
  type Sent,
  TOO_MANY_ACCOUNTS,
  TOO_MANY_ACCOUNTS_WORDS,
} from "../lib/deliver.js";
import { HouseError } from "../lib/house.js";
import type { Network } from "../lib/network.js";
import { afterOpening, creationOnItsWay, type Entry, heldOf, type Lookup, lookupOf, onLoad, type Opening, trialOpening, UNREACHABLE } from "../lib/opening.js";
import { signedTrialCreation, TRIAL_SIGNATURE_LEDGERS, trialAddress } from "../lib/trial.js";
import { loadSecondKey, makeKeys, saveSecondKey, type SecondKey, signerOf } from "./second-key.js";
import { loadTrialKey, oneTabAtATime, saveTrialKey, type TrialKey } from "./trial-key.js";

/** Seven days of five-second ledgers: the length of the kit's own stored session. */
const SECOND_KEY_LEDGERS = 7 * 17_280;
/** Do not start a bet with a key about to end. */
const LEDGER_MARGIN = 12;
/**
 * A signed call the network has not taken after about two minutes on testnet is worth nothing any more. It is also the
 * longest a call of unknown fate keeps the screen waiting: until then it may still go through.
 */
const SIGNATURE_LEDGERS = 24;
const LEDGER_LOOK_MS = 500;
const LEDGER_WAIT_MS = 10_000;
/** How often a trial account's entry is read while its creation may go in, and for how long at most. */
const TRIAL_LOOK_MS = 1_000;
const TRIAL_WAIT_MS = 180_000;

/** A credential's id, which the browser gives in base64url, in lowercase hex. */
function hexOf(base64url: string): string {
  const base64 = base64url.replace(/-/g, "+").replace(/_/g, "/");
  const bytes = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
  return Array.from(bytes, (char) => char.charCodeAt(0).toString(16).padStart(2, "0")).join("");
}

/** Tells the page what is running. */
export type Report = (step: string) => void;

/** A sentence our server wrote for the player, such as its limit on calls. Nothing was sent. */
export class Plain extends Error {}
/** Our server's limit on new accounts from one address was reached. Nothing was sent: the page words it. */
export class TooManyAccounts extends Plain {}
/** The chain has not opened the round yet, after a few ledgers. Nothing was sent. */
export class NotOpenYet extends Error {}
/** Not placed, and it can no longer be: it failed each time, or its signature expired unused. Nothing was taken. */
export class NotTaken extends Error {}
/** Sent, and its fate could not be read: it may have gone through or not. */
export class Unconfirmed extends Error {}

/** Where a signed call's sending is, after it started. */
export type Step = "sending" | "opening" | "again" | "checking";

/** A signed call, as it must be kept until its fate is known. */
export interface Signed {
  account: string;
  nonce: string;
  expiration: number;
  /** The last ledger at which an absent nonce still proves the call never went in. */
  readableUntil: number;
}

export interface Signing {
  report?: Report;
  /** True while a refusal for a round not open only means the chain has not reached it yet. */
  opening?: () => boolean;
  /** Told once the call is signed, before its first sending: the caller keeps it until its fate is known. */
  keep?: (signed: Signed) => void;
  /** Told each transaction that carries the call. */
  onHash?: (hash: string) => void;
  onStep?: (step: Step) => void;
}

/** A call that went in: its transaction when known, and the ledger it went in at. */
export interface Placed {
  hash: string | null;
  ledger: number;
}

/** The step said while the browser waits for the player's fingerprint. */
export const FINGERPRINT = "Waiting for your fingerprint";

export class PlayerAccount {
  private readonly kit: SmartAccountKit;
  private readonly storage: IndexedDBStorage;
  private afterFingerprint: () => void = () => undefined;
  address: string | null = null;
  /** Where the page stands with the account this browser made: see lib/opening.ts. */
  opening: Opening = { kind: "none" };
  /** What the kit's indexer held for the last fingerprint, read before the kit looked for its account. */
  private lookup: Lookup | null = null;
  private secondKey: SecondKey | null = null;
  /** This browser's trial key, while its account is the one open. */
  private trialKey: TrialKey | null = null;
  private kept: Promise<number> | null = null;
  /** Where this browser keeps its accounts apart: the network, or on a local network its contract. */
  private readonly place: string;

  /** `contract` is the one contract the second key may call: Nova's. */
  constructor(
    private readonly network: Network,
    private readonly server: rpc.Server,
    private readonly contract: string,
  ) {
    // A local network starts empty each time: its accounts must not be mistaken for those of the last one.
    this.place = network.name === "local" ? network.house : network.name;
    this.storage = new IndexedDBStorage(`nova-account-${this.place}`);
    this.kit = new SmartAccountKit({
      rpcUrl: network.rpcUrl,
      networkPassphrase: network.passphrase,
      accountWasmHash: network.accountWasmHash,
      webauthnVerifierAddress: network.webauthnVerifier,
      ed25519VerifierAddress: network.ed25519Verifier,
      // Past the RPC's history the kit reads an account's creation from Horizon: named here, and in our server's
      // content security policy, rather than left to the kit's default.
      horizonUrl: network.horizonUrl ?? false,
      relayerUrl: `${location.origin}/api/relay`,
      rpName: "Nova",
      storage: this.storage,
      webAuthn: {
        startRegistration: async (options) => this.fingerprint(startRegistration(options)),
        startAuthentication: async (options) => {
          const answer = await this.fingerprint(startAuthentication(options));
          await this.noteCreation(answer.id);
          return answer;
        },
      },
    });
  }

  private async fingerprint<T>(asked: Promise<T>): Promise<T> {
    const answer = await asked;
    this.afterFingerprint();
    return answer;
  }

  /**
   * Opens the account this browser already has, without asking anything. Never throws: an account this browser made
   * and could not open is said so (`unopened`), never taken for no account.
   */
  async restore(): Promise<Opening> {
    // The kit forgets its session after seven days, not the account itself. A record it marked "pending" after a
    // failed read is still this browser's account (lib/opening.ts).
    const held = heldOf(await this.storage.getAll().catch(() => []));
    let failure: unknown = null;
    let found: { contractId: string } | null = null;
    try {
      found = await this.kit.connectWallet();
      if (!found && held) found = await this.kit.connectWallet({ credentialId: held.credentialId });
    } catch (reason) {
      failure = reason;
      console.error("Restore:", reason);
    }
    await this.connected(found?.contractId ?? null);
    // The kit says "not found on-chain" whether the account's entry is absent or could not be read: read it here.
    const entry = !this.address && held ? await this.entryOf(held.contractId) : null;
    const lasting = afterOpening(held, this.address, failure, entry);
    // Unless an account that lasts opened, the trial account this browser has not left, if it opened one: a creation
    // that did not open never hides it (lib/opening.ts).
    const { opening, leaveTrial } = onLoad(lasting, lasting.kind === "open" ? null : await this.restoreTrial());
    if (leaveTrial) await this.leaveTrial();
    this.opening = opening;
    return this.opening;
  }

  /** True while the account open is this browser's trial account. */
  get trial(): boolean {
    return this.address !== null && this.trialKey?.address === this.address;
  }

  private async restoreTrial(): Promise<Opening> {
    const held = (await loadTrialKey(this.place).catch(() => undefined)) ?? null;
    const opening = trialOpening(held, held && !held.left ? await this.entryOf(held.address) : null);
    if (held && opening.kind === "open") await this.useTrial(held);
    return opening;
  }

  /**
   * No fingerprint: opens this browser's trial account, making its key first when it has none. One key per browser
   * and network, made by one tab at a time, decides one address: a creation sent again, from a page closed while
   * opening or from another tab, can only open that same account. Throws `TooManyAccounts` or `Plain` when our server
   * refused it, `NotTaken` when its creation did not go in, `Unconfirmed` when that could not be read: nothing is
   * said open before its entry is read on the chain.
   */
  async openTrial(report: Report): Promise<void> {
    await oneTabAtATime(this.place, async () => {
      let key = (await loadTrialKey(this.place)) ?? null;
      if (!key || key.left) {
        const made = await makeKeys();
        key = { place: this.place, address: trialAddress(this.network, made.publicKey), ...made, seen: false, sentUntil: null, left: false };
        await saveTrialKey(key);
      }
      report("Opening a trial account on Stellar");
      const there = (await this.entryOf(key.address)) === "exists" || (creationOnItsWay(key, await this.latestLedger()) && (await this.trialThere(key)));
      if (!there) await this.sendTrialCreation(key);
      await this.useTrial(key);
      this.opening = { kind: "open", address: key.address };
    });
  }

  /** Hands the trial account's creation to our relay, then waits for its entry until its signature ends. */
  private async sendTrialCreation(key: TrialKey): Promise<void> {
    const latest = await this.latestLedger();
    const { func, auth } = await signedTrialCreation(this.network, key.publicKey, latest);
    const unsent = { ...key, sentUntil: null };
    const sent = { ...key, sentUntil: latest + TRIAL_SIGNATURE_LEDGERS };
    // Kept before it leaves: a page closed from here on waits for this creation instead of sending another.
    await saveTrialKey(sent);
    let answer: Sent;
    try {
      answer = await this.send(func, auth[0]!);
    } catch (error) {
      // Our server's sentence, its limit on new accounts or a call it does not pay for: nothing was sent.
      await saveTrialKey(unsent);
      throw error;
    }
    if (answer.kind === "refused") {
      // Nothing sent: the account may already be there, opened by another tab or an earlier sending.
      if ((await this.entryOf(key.address)) === "exists") return;
      await saveTrialKey(unsent);
      throw new NotTaken(answer.detail);
    }
    if (answer.kind === "taken") await confirm(this.server, answer.hash).catch(() => undefined);
    if (!(await this.trialThere(sent))) throw new NotTaken("The trial account was not opened");
  }

  /**
   * Whether the trial account is on the chain, read again while a creation of it may still go in. Throws
   * `Unconfirmed` when the chain could not be read until its signature ended.
   */
  private async trialThere(key: TrialKey): Promise<boolean> {
    const deadline = Date.now() + TRIAL_WAIT_MS;
    for (;;) {
      const entry = await this.entryOf(key.address);
      if (entry === "exists") return true;
      const latest = await this.latestLedger().catch(() => null);
      if (latest !== null && !creationOnItsWay(key, latest)) {
        if (entry === "absent") return false;
        throw new Unconfirmed(UNREACHABLE);
      }
      if (Date.now() > deadline) throw new Unconfirmed(UNREACHABLE);
      await new Promise((resolve) => setTimeout(resolve, TRIAL_LOOK_MS));
    }
  }

  /** The trial account is open: its key signs every call, under the account's first rule, with no end date. */
  private async useTrial(key: TrialKey): Promise<void> {
    const opened = { ...key, seen: true, sentUntil: null };
    if (!key.seen || key.sentUntil !== null) await saveTrialKey(opened).catch((error: Error) => console.warn("Trial key:", error.message));
    this.trialKey = opened;
    this.address = opened.address;
    this.secondKey = { player: opened.address, nova: this.contract, keys: opened.keys, publicKey: opened.publicKey, ruleId: 0, validUntil: Number.MAX_SAFE_INTEGER };
  }

  /** An account that lasts replaces the trial one in this browser, for good; its money stays in it. */
  private async leaveTrial(): Promise<void> {
    const key = this.trialKey ?? (await loadTrialKey(this.place).catch(() => undefined)) ?? null;
    this.trialKey = null;
    if (key && !key.left) await saveTrialKey({ ...key, left: true }).catch((error: Error) => console.warn("Trial key:", error.message));
  }

  /** The account's own entry on the chain, the one the kit reads to open it: there, not there, or no answer. */
  private async entryOf(contractId: string): Promise<Entry> {
    const key = xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: new Address(contractId).toScAddress(),
        key: xdr.ScVal.scvLedgerKeyContractInstance(),
        durability: xdr.ContractDataDurability.persistent,
      }),
    );
    try {
      const { entries } = await this.server.getLedgerEntries(key);
      return entries.length > 0 ? "exists" : "absent";
    } catch (reason) {
      console.warn("Account entry:", (reason as Error).message);
      return "unread";
    }
  }

  /** One fingerprint: a new account. */
  async create(report: Report): Promise<void> {
    report(FINGERPRINT);
    this.afterFingerprint = () => report("Creating your account on Stellar");
    const created = await this.kit.createWallet("Nova", `Nova ${new Date().toISOString().slice(0, 10)}`, { autoSubmit: true });
    if (!created.submitResult?.success) {
      const error = created.submitResult?.error;
      // Our relay's limit on new accounts from one address: its own sentence, nothing sent.
      if (error instanceof Error && error.message.startsWith(TOO_MANY_ACCOUNTS_WORDS)) throw new TooManyAccounts(error.message);
      throw error ?? new Error("The account was not created");
    }
    await this.leaveTrial();
    await this.connected(created.contractId);
    this.opening = { kind: "open", address: created.contractId };
  }

  /** One fingerprint: an account made on another device or before this browser was cleared. */
  async recover(report: Report): Promise<void> {
    report(FINGERPRINT);
    this.afterFingerprint = () => report("Looking for your account on Stellar");
    this.lookup = null;
    let found: { contractId: string } | null;
    try {
      found = await this.kit.connectWallet({ prompt: true });
    } catch (reason) {
      // The kit only finds an account once the indexer has recorded its creation, which takes minutes.
      if (this.lookup === "tooRecent") {
        throw new Plain("This account was made too recently to be found from another browser. Try again in a few minutes.");
      }
      throw reason;
    }
    if (!found) throw new Error("No account was found for this fingerprint");
    await this.leaveTrial();
    await this.connected(found.contractId);
    this.opening = { kind: "open", address: found.contractId };
  }

  /**
   * Notes where an account unknown to this browser was created, so that the kit can check it on the chain: its
   * creation, its code, its fingerprint. The note itself proves nothing.
   *
   * The kit would ask the same indexer, but it rejects every answer while the indexer reports any error of its own,
   * even when this account's record is complete (seen on testnet on 16 Dec 2026, "reducer_errors").
   */
  private async noteCreation(credentialId: string): Promise<void> {
    if (!this.kit.indexer || (await this.storage.get(credentialId))) return;
    // The indexer's client takes the credential's id in hex, and the browser gives it in base64url.
    const { contracts } = await this.kit.indexer.lookupByCredentialId(hexOf(credentialId));
    this.lookup = lookupOf(contracts);
    const record = contracts.find((contract) => contract.derived_address && !contract.collision && !contract.incomplete);
    if (!record?.creation_transaction_hash || !record.birth_wasm_hash || !record.creation_ledger) return;
    await this.storage.save({
      credentialId,
      // Left out on purpose: the kit then reads it from the account's creation.
      publicKey: undefined as unknown as Uint8Array,
      contractId: record.contract_id,
      createdAt: Date.now(),
      deploymentStatus: "pending",
      birthWasmHash: record.birth_wasm_hash,
      creationTransactionHash: record.creation_transaction_hash,
      creationLedger: record.creation_ledger,
    });
  }

  /** True when the next bet will ask for a fingerprint. */
  async needsFingerprint(): Promise<boolean> {
    if (!this.secondKey) return true;
    const { sequence } = await this.server.getLatestLedger();
    return this.secondKey.validUntil <= sequence + LEDGER_MARGIN;
  }

  /** One fingerprint: allows the browser's key to bet for seven days, or extends the one already allowed. */
  async allowSecondKey(report: Report): Promise<void> {
    const player = this.requireAddress();
    const { sequence } = await this.server.getLatestLedger();
    const validUntil = sequence + SECOND_KEY_LEDGERS;
    report(FINGERPRINT);
    this.afterFingerprint = () => report("Allowing one-tap bets on Stellar");

    if (this.secondKey) {
      const change = await this.kit.rules.updateExpiration(this.secondKey.ruleId, validUntil);
      await this.submitChange(change);
      this.secondKey = { ...this.secondKey, validUntil };
    } else {
      const made = await makeKeys();
      const signer = signerOf(made, this.network.ed25519Verifier).signer;
      const change = await this.kit.rules.add(
        createCallContractContext(this.contract),
        "Nova bets",
        [signer],
        new Map(),
        validUntil,
      );
      const hash = await this.submitChange(change);
      const { returnValue } = await confirm(this.server, hash);
      const rule = scValToNative(returnValue!) as { id: number };
      this.secondKey = { ...made, player, nova: this.contract, ruleId: rule.id, validUntil };
    }
    await saveSecondKey(this.secondKey);
  }

  private async submitChange(change: Parameters<SmartAccountKit["signAndSubmitAdmin"]>[0]): Promise<string> {
    const result = await this.kit.signAndSubmitAdmin(change);
    if (!result.success) throw result.error;
    return result.hash;
  }

  /** The last ledger at which the second key still signs, or null when there is none: a trial key has no end. */
  get secondKeyUntil(): number | null {
    return this.trial ? null : (this.secondKey?.validUntil ?? null);
  }

  /**
   * Any call of the second key's contract, signed by that key with no fingerprint, sent and confirmed. Returns where it
   * went in. Throws when it did not, or `Unconfirmed` when that could not be read: the caller then keeps watching what
   * `keep` gave it. When and how it is sent again: lib/deliver.ts.
   */
  async signed(func: xdr.HostFunction, { report, opening, keep, onHash, onStep }: Signing = {}): Promise<Placed> {
    const key = this.secondKey;
    if (!key) throw new Error("One-tap bets are not allowed yet");
    let step: Step = "sending";
    const tell = (next: Step) => {
      step = next;
      onStep?.(next);
    };
    const passing = (code: number) => code === HouseError.RoundNotOpen && (opening?.() ?? false);

    // In the first seconds of a round the chain's last ledger may still be older than it: wait for the next ones.
    let simulation: Awaited<ReturnType<typeof simulate>>;
    for (let waits = 0; ; waits += 1) {
      try {
        simulation = await simulate(this.server, this.network.passphrase, func);
        break;
      } catch (error) {
        if (!(error instanceof ChainError) || error.contractCode === undefined || !passing(error.contractCode)) throw error;
        if (waits === PASSING_LEDGERS) throw new NotOpenYet("The chain has not opened this round yet");
        report?.("Waiting for Stellar to open this round");
        tell("opening");
        await this.nextLedger();
      }
    }
    const expiration = simulation.latestLedger + SIGNATURE_LEDGERS;
    const readableUntil = simulation.latestLedger + (await this.nonceKeptLedgers()) - 1;
    const signed = await signAuthEntryWithSigners(simulation.result!.auth[0]!, [signerOf(key, this.network.ed25519Verifier)], {
      networkPassphrase: this.network.passphrase,
      authDigestScheme: KNOWN_AUTH_DIGEST_SCHEMES[this.network.accountWasmHash]!,
      contextRuleIds: [key.ruleId],
      expiration,
    });
    // Kept before anything leaves: a page closed from here on finds it again when it opens.
    keep?.({ ...nonceOf(signed), expiration, readableUntil });

    let sent = false;
    let delivered: Delivered;
    try {
      delivered = await deliver(
        {
          check: () => this.check(func, signed),
          send: async () => {
            sent = true;
            // Once the round has opened, the call is on its way again; "again" stays until it went in.
            if (step === "opening") tell("sending");
            const answer = await this.send(func, signed);
            if (answer.kind === "taken") onHash?.(answer.hash);
            return answer;
          },
          confirm: (hash) =>
            confirm(this.server, hash).then(
              () => "success" as const,
              (error: unknown) => {
                if (error instanceof TransactionFailed) return "failed" as const;
                if (error instanceof NotConfirmed) return "timeout" as const;
                throw error;
              },
            ),
          landing: async (hash) => {
            const found = await this.server.getTransaction(hash).catch(() => null);
            return found?.status === "SUCCESS" ? "success" : found?.status === "FAILED" ? "failed" : "pending";
          },
          spent: () => entrySpent(this.server, signed),
          pause: () => this.nextLedger(),
          onResend: (failed) => {
            if (!failed) {
              report?.("Waiting for Stellar to open this round");
              return tell("opening");
            }
            console.info(`Sent again with the same signature: ${failed} failed, as another account took the seat first`);
            report?.("Another bet took that place first. Sending yours again");
            tell("again");
          },
          onWatch: () => tell("checking"),
        },
        { expiration, readableUntil, passing },
      );
    } catch (error) {
      // Our server's sentence: nothing was sent, and every earlier sending failed. Anything else once sent, such as a
      // chain that cannot be read, leaves the call's fate unknown, never "nothing taken".
      if (error instanceof Plain || !sent) throw error;
      throw new Unconfirmed((error as Error).message);
    }
    if (delivered.placed) return { hash: delivered.hash, ledger: await this.wentInAt(signed) };
    if (delivered.reason === "refused") {
      if (delivered.code !== undefined && passing(delivered.code)) throw new NotOpenYet(delivered.detail);
      throw new ChainError(delivered.detail, delivered.code);
    }
    if (delivered.reason === "failed" || delivered.reason === "lapsed") throw new NotTaken(delivered.detail);
    throw new Unconfirmed(delivered.detail);
  }

  /**
   * The ledger a call went in at, from its nonce's record. Read again if it fails; at worst the last ledger, which is
   * never earlier: the page then holds its amount back a little longer, never too little.
   */
  private async wentInAt(signed: xdr.SorobanAuthorizationEntry): Promise<number> {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const read = await entrySpent(this.server, signed).catch(() => null);
      if (read?.usedAt !== undefined) return read.usedAt;
      await new Promise((resolve) => setTimeout(resolve, LEDGER_LOOK_MS * attempt));
    }
    return this.latestLedger();
  }

  /** The network's shortest life of a temporary entry, read once. 0 when it cannot be read: then nothing is proven. */
  private async nonceKeptLedgers(): Promise<number> {
    this.kept ??= nonceKept(this.server);
    try {
      return await this.kept;
    } catch {
      this.kept = null;
      return 0;
    }
  }

  /** Simulates the signed call as the network would run it now. */
  private async check(func: xdr.HostFunction, signed: xdr.SorobanAuthorizationEntry): Promise<Check> {
    try {
      await simulate(this.server, this.network.passphrase, func, [signed]);
      return { kind: "runs" };
    } catch (error) {
      const detail = (error as Error).message ?? String(error);
      if (ENTRY_USED.test(detail)) return { kind: "used" };
      if (error instanceof ChainError && error.contractCode !== undefined) return { kind: "refused", code: error.contractCode };
      return { kind: "other", detail: detail.slice(0, 300) };
    }
  }

  /** One sending through our relay, and what became of it. */
  private async send(func: xdr.HostFunction, signed: xdr.SorobanAuthorizationEntry): Promise<Sent> {
    let response: Response;
    try {
      response = await fetch("/api/relay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ func: func.toXdr("base64"), auth: [signed.toXdr("base64")] }),
      });
    } catch (error) {
      return { kind: "unknown", detail: (error as Error).message };
    }
    const read = readRelayAnswer(response.status, await response.json().catch(() => null));
    if (read.kind === "plain") throw read.code === TOO_MANY_ACCOUNTS ? new TooManyAccounts(read.detail) : new Plain(read.detail);
    return read;
  }

  private async latestLedger(): Promise<number> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return (await this.server.getLatestLedger()).sequence;
      } catch (error) {
        if (attempt === 5) throw error;
        await new Promise((resolve) => setTimeout(resolve, LEDGER_LOOK_MS * attempt));
      }
    }
  }

  /** Waits until a ledger closes after the last one seen. */
  private async nextLedger(): Promise<void> {
    const seen = await this.latestLedger();
    const deadline = Date.now() + LEDGER_WAIT_MS;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, LEDGER_LOOK_MS));
      if ((await this.latestLedger().catch(() => seen)) > seen) return;
    }
  }

  private async connected(address: string | null): Promise<void> {
    this.address = address;
    this.secondKey = address ? ((await loadSecondKey(address, this.contract)) ?? null) : null;
  }

  private requireAddress(): string {
    if (!this.address) throw new Error("There is no account yet");
    return this.address;
  }
}

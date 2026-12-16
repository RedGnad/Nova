/** The player's account: created by a fingerprint, then used through the browser's second key. */
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { rpc, scValToNative, type xdr } from "@stellar/stellar-sdk";
import {
  createCallContractContext,
  IndexedDBStorage,
  KNOWN_AUTH_DIGEST_SCHEMES,
  signAuthEntryWithSigners,
  SmartAccountKit,
} from "smart-account-kit";
import { ChainError, confirm, simulate } from "../lib/chain.js";
import type { Network } from "../lib/network.js";
import { betCall, type Side } from "../lib/nova.js";
import { loadSecondKey, makeKeys, saveSecondKey, type SecondKey, signerOf } from "./second-key.js";

/** Seven days of five-second ledgers: the length of the kit's own stored session. */
const SECOND_KEY_LEDGERS = 7 * 17_280;
/** Do not start a bet with a key about to end. */
const LEDGER_MARGIN = 12;
/** A signed bet that the network has not taken after about five minutes is worth nothing any more. */
const SIGNATURE_LEDGERS = 60;

/** A credential's id, which the browser gives in base64url, in lowercase hex. */
function hexOf(base64url: string): string {
  const base64 = base64url.replace(/-/g, "+").replace(/_/g, "/");
  const bytes = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
  return Array.from(bytes, (char) => char.charCodeAt(0).toString(16).padStart(2, "0")).join("");
}

/** Tells the page what is running. */
export type Report = (step: string) => void;

export class PlayerAccount {
  private readonly kit: SmartAccountKit;
  private readonly storage: IndexedDBStorage;
  private afterFingerprint: () => void = () => undefined;
  address: string | null = null;
  private secondKey: SecondKey | null = null;

  /** `contract` is the one contract the second key may call: the first contract unless told otherwise. */
  constructor(
    private readonly network: Network,
    private readonly server: rpc.Server,
    private readonly contract: string = network.nova,
  ) {
    // A local network starts empty each time: its accounts must not be mistaken for those of the last one.
    this.storage = new IndexedDBStorage(`nova-account-${network.name === "local" ? network.nova : network.name}`);
    this.kit = new SmartAccountKit({
      rpcUrl: network.rpcUrl,
      networkPassphrase: network.passphrase,
      accountWasmHash: network.accountWasmHash,
      webauthnVerifierAddress: network.webauthnVerifier,
      ed25519VerifierAddress: network.ed25519Verifier,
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

  /** Finds the account this browser already has, without asking anything. */
  async restore(): Promise<boolean> {
    let found = await this.kit.connectWallet();
    if (!found) {
      // The kit forgets its session after seven days, not the account itself.
      const known = (await this.storage.getAll()).filter((saved) => saved.deploymentStatus === "deployed");
      const latest = known.sort((left, right) => right.createdAt - left.createdAt)[0];
      if (latest) found = await this.kit.connectWallet({ credentialId: latest.credentialId });
    }
    await this.connected(found?.contractId ?? null);
    return this.address !== null;
  }

  /** One fingerprint: a new account. */
  async create(report: Report): Promise<void> {
    report("Waiting for your fingerprint");
    this.afterFingerprint = () => report("Creating your account on Stellar");
    const created = await this.kit.createWallet("Nova", `Nova ${new Date().toISOString().slice(0, 10)}`, { autoSubmit: true });
    if (!created.submitResult?.success) throw created.submitResult?.error ?? new Error("The account was not created");
    await this.connected(created.contractId);
  }

  /** One fingerprint: an account made on another device or before this browser was cleared. */
  async recover(report: Report): Promise<void> {
    report("Waiting for your fingerprint");
    this.afterFingerprint = () => report("Looking for your account on Stellar");
    const found = await this.kit.connectWallet({ prompt: true });
    if (!found) throw new Error("No account was found for this fingerprint");
    await this.connected(found.contractId);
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
    report("Waiting for your fingerprint");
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

  /** No fingerprint: the second key signs. Returns the hash of the confirmed transaction. */
  bet(round: number, side: Side, amount: bigint, report: Report): Promise<string> {
    report("Placing your bet on Stellar");
    return this.signed(betCall(this.network, this.requireAddress(), round, side, amount));
  }

  /** The last ledger at which the second key still signs, or null when there is none. */
  get secondKeyUntil(): number | null {
    return this.secondKey?.validUntil ?? null;
  }

  /** Any call of the second key's contract, signed by that key with no fingerprint, sent and confirmed. */
  async signed(func: xdr.HostFunction): Promise<string> {
    const key = this.secondKey;
    if (!key) throw new Error("One-tap bets are not allowed yet");
    const simulation = await simulate(this.server, this.network.passphrase, func);
    const asked = simulation.result!.auth[0]!;
    const signed = await signAuthEntryWithSigners(asked, [signerOf(key, this.network.ed25519Verifier)], {
      networkPassphrase: this.network.passphrase,
      authDigestScheme: KNOWN_AUTH_DIGEST_SCHEMES[this.network.accountWasmHash]!,
      contextRuleIds: [key.ruleId],
      expiration: simulation.latestLedger + SIGNATURE_LEDGERS,
    });
    const hash = await this.relay(func, [signed]);
    await confirm(this.server, hash);
    return hash;
  }

  /** Sends a call that needs no signature: settling or paying a round. */
  async callForAnyone(func: xdr.HostFunction): Promise<string> {
    await simulate(this.server, this.network.passphrase, func);
    const hash = await this.relay(func, []);
    await confirm(this.server, hash);
    return hash;
  }

  private async relay(func: xdr.HostFunction, auth: xdr.SorobanAuthorizationEntry[]): Promise<string> {
    const response = await fetch("/api/relay", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ func: func.toXdr("base64"), auth: auth.map((entry) => entry.toXdr("base64")) }),
    });
    const answer = (await response.json()) as { success: boolean; data?: { hash: string }; error?: string };
    if (!answer.success || !answer.data) throw new ChainError(answer.error ?? "The relay did not answer");
    return answer.data.hash;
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

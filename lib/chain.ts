/** The few chain operations shared by the page, the server and the scripts. */
import {
  Account,
  Address,
  BASE_FEE,
  Keypair,
  Operation,
  rpc,
  scValToNative,
  SorobanDataBuilder,
  Transaction,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";

const NOBODY = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
/** What we offer a validator on top of the computed cost, in stroops. Only used when we pay ourselves. */
const INCLUSION_FEE = "10000";
const SEND_ATTEMPTS = 8;

export function invocation(contract: string, name: string, args: xdr.ScVal[]): xdr.HostFunction {
  return xdr.HostFunction.hostFunctionTypeInvokeContract(
    new xdr.InvokeContractArgs({
      contractAddress: Address.fromString(contract).toScAddress(),
      functionName: name,
      args,
    }),
  );
}

export class ChainError extends Error {
  constructor(
    message: string,
    /** The number the contract failed with, when it is the contract that refused. */
    readonly contractCode?: number,
  ) {
    super(message);
  }
}

/** The network's final word on a transaction: it failed, and changed nothing. */
export class TransactionFailed extends ChainError {
  constructor(readonly hash: string, result: string) {
    super(`Transaction ${hash} failed: ${result}`);
  }
}

/**
 * Proof that a call never reached the network: a simulation refused it, or the network turned the transaction away on
 * arrival. Any other failure after a transaction was handed over leaves its fate unknown.
 */
export class NotSent extends ChainError {}

function notSent(error: unknown): NotSent {
  if (error instanceof NotSent) return error;
  const message = (error as { message?: string } | null)?.message ?? String(error);
  return new NotSent(message, error instanceof ChainError ? error.contractCode : undefined);
}

/** No final word in time: the transaction may still go through. */
export class NotConfirmed extends ChainError {
  constructor(readonly hash: string, seconds: number) {
    super(`Transaction ${hash} is not confirmed after ${seconds} s`);
  }
}

/** Reads the contract's own error number out of a simulation failure. */
export function chainError(diagnostic: string): ChainError {
  const code = /Error\(Contract, #(\d+)\)/.exec(diagnostic)?.[1];
  return new ChainError(diagnostic, code === undefined ? undefined : Number(code));
}

/** A simulation's answer when the signed entry's nonce is used up: the call it signs already went through. */
export const ENTRY_USED = /Error\(Auth, ExistingValue\)/;

/** The public testnet RPC sometimes turns simulations away under load (9 times in our server's log on 17 Dec 2026). */
const BUSY = /preflight queue full|retry later/i;
const BUSY_RETRIES = 2;

/** Simulates, trying again after a short pause when the RPC is busy. */
async function simulateRaw(server: rpc.Server, transaction: Transaction): Promise<rpc.Api.SimulateTransactionResponse> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      const result = await server.simulateTransaction(transaction);
      if (!rpc.Api.isSimulationError(result) || !BUSY.test(result.error) || attempt === BUSY_RETRIES) return result;
    } catch (error) {
      const message = (error as { message?: string } | null)?.message ?? String(error);
      if (!BUSY.test(message) || attempt === BUSY_RETRIES) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000 * (attempt + 1)));
  }
}

export async function simulate(
  server: rpc.Server,
  passphrase: string,
  func: xdr.HostFunction,
  auth: xdr.SorobanAuthorizationEntry[] = [],
): Promise<rpc.Api.SimulateTransactionSuccessResponse> {
  const transaction = new TransactionBuilder(new Account(NOBODY, "0"), { fee: BASE_FEE, networkPassphrase: passphrase })
    .addOperation(Operation.invokeHostFunction({ func, auth }))
    .setTimeout(60)
    .build();
  const result = await simulateRaw(server, transaction);
  if (rpc.Api.isSimulationError(result)) throw chainError(result.error);
  return result;
}

/** Calls a contract function that only reads. */
export async function read<T>(
  server: rpc.Server,
  passphrase: string,
  contract: string,
  name: string,
  args: xdr.ScVal[] = [],
): Promise<T> {
  return (await readAt<T>(server, passphrase, contract, name, args)).value;
}

/** A read, with the ledger whose state it gives. */
export async function readAt<T>(
  server: rpc.Server,
  passphrase: string,
  contract: string,
  name: string,
  args: xdr.ScVal[] = [],
): Promise<{ value: T; ledger: number }> {
  const result = await simulate(server, passphrase, invocation(contract, name, args));
  return { value: scValToNative(result.result!.retval) as T, ledger: result.latestLedger };
}

/**
 * Signs and sends one operation from an account we hold the key of. Returns the hash, not yet confirmed. Throws
 * `NotSent` when the network never took it; any other error means it may be on its way.
 */
export async function send(
  server: rpc.Server,
  passphrase: string,
  payer: Keypair,
  operation: xdr.Operation,
  /** The ledger entries concerned, for the operations that cannot name them. */
  entries?: xdr.LedgerKey[],
  /** The most this transaction may cost, in stroops: above it, it is never sent. */
  maxFee?: bigint,
): Promise<string> {
  for (let attempt = 1; ; attempt += 1) {
    // Until the transaction is handed over, nothing has left: every failure is a proof of that.
    let transaction: Transaction;
    try {
      const source = await server.getAccount(payer.publicKey());
      const builder = new TransactionBuilder(source, { fee: INCLUSION_FEE, networkPassphrase: passphrase })
        .addOperation(operation)
        .setTimeout(60);
      if (entries) builder.setSorobanData(new SorobanDataBuilder().setReadOnly(entries).build());
      const raw = builder.build();
      const simulation = await simulateRaw(server, raw);
      if (rpc.Api.isSimulationError(simulation)) throw chainError(simulation.error);
      transaction = rpc.assembleTransaction(raw, simulation).build() as Transaction;
      if (maxFee !== undefined && BigInt(transaction.fee) > maxFee) {
        throw new NotSent(`The network asks ${transaction.fee} stroops, above the ceiling of ${maxFee}`);
      }
      transaction.sign(payer);
    } catch (error) {
      throw notSent(error);
    }
    // A throw here, a lost answer, leaves the transaction's fate unknown.
    const sent = await server.sendTransaction(transaction);
    if (sent.status === "PENDING" || sent.status === "DUPLICATE") return sent.hash;

    // ERROR and TRY_AGAIN_LATER: the network did not take it. The account may already have a transaction on its
    // way: the next ledger frees it.
    const reason = sent.errorResult?.result.type ?? "";
    const busy = sent.status === "TRY_AGAIN_LATER" || reason === "txBadSeq";
    if (!busy || attempt === SEND_ATTEMPTS) {
      throw new NotSent(`The network did not take the transaction: ${sent.status} ${reason}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
}

/** Waits for a transaction to be in a ledger, looking every 250 ms. */
export async function confirm(
  server: rpc.Server,
  hash: string,
  timeoutMs = 45_000,
): Promise<rpc.Api.GetSuccessfulTransactionResponse> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = await server.getTransaction(hash).catch(() => null);
    if (found?.status === "SUCCESS") return found;
    if (found?.status === "FAILED") throw new TransactionFailed(hash, found.resultXdr?.toXdr("base64") ?? "");
    if (Date.now() > deadline) throw new NotConfirmed(hash, timeoutMs / 1000);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/** The account and nonce of an entry signed by an address, the network's key to whether it was used. */
export function nonceOf(entry: xdr.SorobanAuthorizationEntry): { account: string; nonce: string } {
  const credentials = entry.credentials;
  const signer =
    credentials.type === "sorobanCredentialsAddress"
      ? credentials.address
      : credentials.type === "sorobanCredentialsAddressV2"
        ? credentials.addressV2
        : null;
  if (!signer) throw new Error("This entry is signed by the transaction's source and has no nonce");
  return { account: Address.fromScAddress(signer.address).toString(), nonce: signer.nonce.toString() };
}

/**
 * Whether a signed entry has been used, read from the network's record of its nonce, the ledger of that reading, and
 * the ledger the call went through at.
 *
 * The network writes the nonce when the call goes through, and keeps it at least `nonceKept` ledgers. A simulation
 * cannot tell once the entry's expiration has passed: the host refuses an expired signature before it looks at the
 * nonce (soroban-env-host 30.0.1, auth.rs). This reading can.
 */
export async function nonceSpent(
  server: rpc.Server,
  account: string,
  nonce: string,
): Promise<{ spent: boolean; ledger: number; usedAt?: number }> {
  const { ledger, used } = await noncesSpent(server, account, [nonce]);
  return { spent: used.has(nonce), ledger, usedAt: used.get(nonce) };
}

const nonceKey = (account: string, nonce: string) =>
  xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: Address.fromString(account).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyNonce(new xdr.ScNonceKey({ nonce: xdr.Int64.fromString(nonce) })),
      durability: xdr.ContractDataDurability.temporary,
    }),
  );

/**
 * Several nonces of one account in one request, so at one ledger: those used, with the ledger each call went through
 * at, and the ledger of the reading. At most 200, the network's limit per request.
 */
export async function noncesSpent(
  server: rpc.Server,
  account: string,
  nonces: string[],
): Promise<{ ledger: number; used: Map<string, number> }> {
  const { entries, latestLedger } = await server.getLedgerEntries(...nonces.map((nonce) => nonceKey(account, nonce)));
  const used = new Map<string, number>();
  for (const entry of entries) {
    if (entry.key.type !== "contractData" || entry.key.contractData.key.type !== "scvLedgerKeyNonce") continue;
    // Written once, when the call went through: its ledger is the call's.
    used.set(entry.key.contractData.key.nonceKey.nonce.toString(), entry.lastModifiedLedgerSeq ?? latestLedger);
  }
  return { ledger: latestLedger, used };
}

export function entrySpent(server: rpc.Server, entry: xdr.SorobanAuthorizationEntry) {
  const { account, nonce } = nonceOf(entry);
  return nonceSpent(server, account, nonce);
}

/** The fewest ledgers the network keeps a temporary entry, such as a used nonce: 720 on testnet on 17 Dec 2026. */
export async function nonceKept(server: rpc.Server): Promise<number> {
  const { entries } = await server.getLedgerEntries(
    xdr.LedgerKey.configSetting(
      new xdr.LedgerKeyConfigSetting({ configSettingId: xdr.ConfigSettingId.configSettingStateArchival }),
    ),
  );
  const setting = entries[0]?.val;
  if (setting?.type !== "configSetting" || setting.configSetting.type !== "configSettingStateArchival") {
    throw new Error("The network's archival settings could not be read");
  }
  return setting.configSetting.stateArchivalSettings.minTemporaryTtl;
}

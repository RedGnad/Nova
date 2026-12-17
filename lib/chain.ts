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
  const result = await simulate(server, passphrase, invocation(contract, name, args));
  return scValToNative(result.result!.retval) as T;
}

/** Signs and sends one operation from an account we hold the key of. Returns the hash, not yet confirmed. */
export async function send(
  server: rpc.Server,
  passphrase: string,
  payer: Keypair,
  operation: xdr.Operation,
  /** The ledger entries concerned, for the operations that cannot name them. */
  entries?: xdr.LedgerKey[],
): Promise<string> {
  for (let attempt = 1; ; attempt += 1) {
    const source = await server.getAccount(payer.publicKey());
    const builder = new TransactionBuilder(source, { fee: INCLUSION_FEE, networkPassphrase: passphrase })
      .addOperation(operation)
      .setTimeout(60);
    if (entries) builder.setSorobanData(new SorobanDataBuilder().setReadOnly(entries).build());
    const raw = builder.build();
    const simulation = await simulateRaw(server, raw);
    if (rpc.Api.isSimulationError(simulation)) throw chainError(simulation.error);
    const transaction = rpc.assembleTransaction(raw, simulation).build() as Transaction;
    transaction.sign(payer);
    const sent = await server.sendTransaction(transaction);
    if (sent.status === "PENDING" || sent.status === "DUPLICATE") return sent.hash;

    // The account already has a transaction on its way: the next ledger frees it.
    const reason = sent.errorResult?.result.type ?? "";
    const busy = sent.status === "TRY_AGAIN_LATER" || reason === "txBadSeq";
    if (!busy || attempt === SEND_ATTEMPTS) {
      throw new ChainError(`The network did not take the transaction: ${sent.status} ${reason}`);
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

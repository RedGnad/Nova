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

/** Reads the contract's own error number out of a simulation failure. */
export function chainError(diagnostic: string): ChainError {
  const code = /Error\(Contract, #(\d+)\)/.exec(diagnostic)?.[1];
  return new ChainError(diagnostic, code === undefined ? undefined : Number(code));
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
  const result = await server.simulateTransaction(transaction);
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
    const simulation = await server.simulateTransaction(raw);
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
    if (found?.status === "FAILED") {
      throw new ChainError(`Transaction ${hash} failed: ${found.resultXdr?.toXdr("base64") ?? ""}`);
    }
    if (Date.now() > deadline) throw new ChainError(`Transaction ${hash} is not confirmed after ${timeoutMs / 1000} s`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

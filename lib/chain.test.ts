/**
 * `send` tells a transaction the network never took from one that may be on its way: the server's proof that
 * nothing was sent rests on it, so it is a money path. A fake RPC plays the network.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Account, Keypair, Operation, type rpc, SorobanDataBuilder, xdr } from "@stellar/stellar-sdk";
import { invocation, NotSent, send } from "./chain.js";

const PASSPHRASE = "Test SDF Network ; September 2015";
/** A fixed test seed: it holds nothing on any network. */
const PAYER = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 7));
const OPERATION = Operation.invokeHostFunction({
  func: invocation("CCHFPJBK7RMG5O5MIOXTN2JIJ6XYN2L3RVO474HTS7AE7YLHB47JMQCR", "settle", []),
  auth: [],
});

const SIMULATED = {
  latestLedger: 1,
  minResourceFee: "100",
  transactionData: new SorobanDataBuilder().build().toXdr("base64"),
  results: [{ auth: [], xdr: xdr.ScVal.scvVoid().toXdr("base64") }],
  events: [],
};

function network(parts: Partial<Record<"getAccount" | "simulateTransaction" | "sendTransaction", () => Promise<unknown>>>) {
  return {
    getAccount: async () => new Account(PAYER.publicKey(), "1"),
    simulateTransaction: async () => SIMULATED,
    sendTransaction: async () => ({ status: "PENDING", hash: "h1" }),
    ...parts,
  } as unknown as rpc.Server;
}

const sending = (server: rpc.Server) => send(server, PASSPHRASE, PAYER, OPERATION);

test("taken by the network: its hash", async () => {
  assert.equal(await sending(network({})), "h1");
});

test("the payer's account cannot be read: nothing sent", async () => {
  await assert.rejects(sending(network({ getAccount: async () => Promise.reject(new Error("rpc down")) })), NotSent);
});

test("the contract refuses in simulation: nothing sent, with its code", async () => {
  const refused = network({ simulateTransaction: async () => ({ error: "HostError: Error(Contract, #5)", latestLedger: 1 }) });
  await assert.rejects(sending(refused), (error) => error instanceof NotSent && error.contractCode === 5);
});

test("the network turns it away on arrival: nothing sent", async () => {
  const turned = network({ sendTransaction: async () => ({ status: "ERROR", hash: "h1" }) });
  await assert.rejects(sending(turned), NotSent);
});

test("the network asks more than the ceiling: nothing sent, nothing handed over", async () => {
  let handed = 0;
  const dear = network({
    // The assembled transaction's fee is the inclusion fee plus the resource fee its data carries.
    simulateTransaction: async () => ({
      ...SIMULATED,
      minResourceFee: "20000000",
      transactionData: new SorobanDataBuilder().setResourceFee(20_000_000n).build().toXdr("base64"),
    }),
    sendTransaction: async () => {
      handed += 1;
      return { status: "PENDING", hash: "h1" };
    },
  });
  await assert.rejects(
    send(dear, PASSPHRASE, PAYER, OPERATION, undefined, 10_000_000n),
    (error) => error instanceof NotSent && /ceiling/.test(error.message),
  );
  assert.equal(handed, 0);
  assert.equal(await send(network({}), PASSPHRASE, PAYER, OPERATION, undefined, 10_000_000n), "h1");
});

test("the answer to the sending is lost: it may be on its way", async () => {
  const lost = network({ sendTransaction: async () => Promise.reject(new Error("socket hang up")) });
  await assert.rejects(sending(lost), (error) => !(error instanceof NotSent));
});

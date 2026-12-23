/**
 * Moves test XLM from the operator to the demo runner, the account that pays the demo bets' fees on the live link.
 * Testnet only. The operator's key is read here and never shown. Run by the operator: `npm run fund-demo`.
 */
import { Asset, BASE_FEE, Networks, Operation, rpc, TransactionBuilder } from "@stellar/stellar-sdk";
import testnet from "../networks/testnet.json" with { type: "json" };
import { confirm } from "../lib/chain.js";
import { operatorKeyFile, readKey } from "./home.js";

const STROOPS = 10_000_000n;
/**
 * 45 days of demo bets at the mean of the five full days of 17 to 21 Dec 2026 (130.9 test XLM a day), rounded up.
 * At the fees of 23 Dec 2026 (about 34 a day) it lasts months; the reckoning is in the notes.
 */
const AMOUNT = 6_000n * STROOPS;
/** What the operator keeps: twice what the costliest day of deployments and one full extension took (1,181 XLM). */
const OPERATOR_KEEPS = 2_500n * STROOPS;
/** A runner above this was funded already: a second run sends nothing. */
const FUNDED = 1_000n * STROOPS;

if (testnet.name !== "testnet" || testnet.passphrase !== Networks.TESTNET) throw new Error("Testnet only: nothing sent");

const server = new rpc.Server(testnet.rpcUrl);
const operator = readKey(operatorKeyFile);
const runner = testnet.demoRunner;
const balance = async (address: string) => BigInt((await server.getAccountEntry(address)).balance.toString());
const xlm = (stroops: bigint) => `${(Number(stroops) / 1e7).toFixed(2)} test XLM`;
const show = async (when: string) => {
  const [own, its] = [await balance(operator.publicKey()), await balance(runner)];
  console.log(`${when}: the operator ${operator.publicKey()} holds ${xlm(own)}, the demo runner ${runner} ${xlm(its)}`);
  return [own, its] as const;
};

const [own, its] = await show("Before");
if (its >= FUNDED) {
  console.log(`The demo runner holds more than ${xlm(FUNDED)} already: nothing sent.`);
} else if (own - AMOUNT < OPERATOR_KEEPS) {
  console.log(`The operator would keep less than ${xlm(OPERATOR_KEEPS)}: nothing sent.`);
} else {
  const source = await server.getAccount(operator.publicKey());
  const transaction = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: testnet.passphrase })
    .addOperation(Operation.payment({ destination: runner, asset: Asset.native(), amount: (AMOUNT / STROOPS).toString() }))
    .setTimeout(60)
    .build();
  transaction.sign(operator);
  const sent = await server.sendTransaction(transaction);
  if (sent.status !== "PENDING" && sent.status !== "DUPLICATE") throw new Error(`The network did not take it: ${sent.status}`);
  await confirm(server, sent.hash);
  console.log(`Sent ${xlm(AMOUNT)}: ${testnet.explorerUrl}/tx/${sent.hash}`);
  await show("After");
}

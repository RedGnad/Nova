/**
 * Whether a call may have left decides whether the player's page may sign another: a money path. These tests hold
 * the server to one rule: `nothingSent` only with a proof, and never two copies of one call on their way.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { rpc } from "@stellar/stellar-sdk";
import { invocation, NotSent } from "../lib/chain.js";
import { readRelayAnswer } from "../lib/deliver.js";
import type { Network } from "../lib/network.js";
import { createApi } from "./api.js";
import type { Call } from "./guard.js";
import { FallbackPayer, HostedPayer, type Payer } from "./payer.js";

const HOUSE = "CCHFPJBK7RMG5O5MIOXTN2JIJ6XYN2L3RVO474HTS7AE7YLHB47JMQCR";
/** A call anyone may make: the guard lets it through without reading the chain. */
const SETTLE: Call = { func: invocation(HOUSE, "settle", []), auth: [] };

const answer = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });
const timesOut = async (): Promise<Response> => {
  throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
};
const refusesConnection = async (): Promise<Response> => {
  throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
};

/** A payer that answers as told and counts its calls. */
class Scripted implements Payer {
  readonly label = "scripted";
  calls = 0;
  constructor(private readonly answer: () => Promise<string>) {}
  submit() {
    this.calls += 1;
    return this.answer();
  }
}

const hosted = (fetcher: () => Promise<Response>) => new HostedPayer("key", fetcher as typeof fetch, 1_000);

test("hosted relay: a timeout may have sent the call", async () => {
  await assert.rejects(hosted(timesOut).submit(SETTLE), (error) => !(error instanceof NotSent));
});

test("hosted relay: a refused connection sent nothing", async () => {
  await assert.rejects(hosted(refusesConnection).submit(SETTLE), NotSent);
});

test("hosted relay: a refusal its plugin raises before sending is a proof", async () => {
  const refusal = answer(400, { success: false, error: "HostError: Error(Contract, #2)", data: { code: "SIMULATION_FAILED" } });
  await assert.rejects(hosted(refusal).submit(SETTLE), (error) => error instanceof NotSent && /#2/.test(error.message));
  await assert.rejects(hosted(answer(503, { success: false, data: { code: "POOL_CAPACITY" } })).submit(SETTLE), NotSent);
});

test("hosted relay: a refusal without a known code, or not in JSON, may come after sending", async () => {
  const noCode = answer(500, { success: false, error: "Internal error" });
  await assert.rejects(hosted(noCode).submit(SETTLE), (error) => !(error instanceof NotSent));
  const afterSending = answer(504, { success: false, data: { code: "WAIT_TIMEOUT" } });
  await assert.rejects(hosted(afterSending).submit(SETTLE), (error) => !(error instanceof NotSent));
  const html = async () => new Response("<html>Bad gateway</html>", { status: 502 });
  await assert.rejects(hosted(html).submit(SETTLE), (error) => !(error instanceof NotSent));
});

test("hosted relay: taken, then its transaction cannot be asked for: may have been sent", async () => {
  let asked = 0;
  const fetcher = async () => {
    asked += 1;
    if (asked === 1) return new Response(JSON.stringify({ success: true, data: { transactionId: "t1", hash: null } }));
    // Even a refused connection: the call itself already left.
    throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
  };
  await assert.rejects(hosted(fetcher).submit(SETTLE), (error) => !(error instanceof NotSent) && /took the call t1/.test(String(error)));
});

test("fallback: after a possible sending, the second payer is never used", async () => {
  const second = new Scripted(async () => "h2");
  await assert.rejects(new FallbackPayer(hosted(timesOut), second).submit(SETTLE), (error) => !(error instanceof NotSent));
  assert.equal(second.calls, 0);
});

test("fallback: when the first sent nothing, the second's answer is the answer", async () => {
  const second = new Scripted(async () => "h2");
  assert.equal(await new FallbackPayer(hosted(refusesConnection), second).submit(SETTLE), "h2");
  const refusing = new Scripted(async () => {
    throw new NotSent("Error(Contract, #5)", 5);
  });
  await assert.rejects(new FallbackPayer(hosted(refusesConnection), refusing).submit(SETTLE), NotSent);
  const unsure = new Scripted(async () => {
    throw new Error("lost answer");
  });
  await assert.rejects(new FallbackPayer(hosted(refusesConnection), unsure).submit(SETTLE), (error) => !(error instanceof NotSent));
});

/** Our server's answer to the page, read as the page reads it. */
async function relay(payer: Payer, body: unknown = { func: SETTLE.func.toXdr("base64"), auth: [] }) {
  const handle = createApi({} as rpc.Server, { house: HOUSE } as Network, payer);
  const response = (await handle(
    new Request("http://nova.test/api/relay", { method: "POST", body: JSON.stringify(body) }),
    "visitor",
  ))!;
  return readRelayAnswer(response.status, await response.json());
}

test("the double payer: the hosted relay times out though its call lands, our account fails: the page reads unknown", async () => {
  const account = new Scripted(async () => {
    throw new NotSent("Error(Auth, InvalidAction)");
  });
  assert.equal((await relay(new FallbackPayer(hosted(timesOut), account))).kind, "unknown");
  assert.equal(account.calls, 0);
});

test("the page reads a refusal only with the server's proof", async () => {
  const contractNo = new Scripted(async () => {
    throw new NotSent("HostError: Error(Contract, #5)", 5);
  });
  assert.deepEqual(await relay(new FallbackPayer(hosted(refusesConnection), contractNo)), {
    kind: "refused",
    code: 5,
    detail: "HostError: Error(Contract, #5)",
  });
  const lost = new Scripted(async () => {
    throw new Error("socket hang up");
  });
  assert.equal((await relay(lost)).kind, "unknown");
  assert.deepEqual(await relay(new Scripted(async () => "h1")), { kind: "taken", hash: "h1" });
});

test("a call the guard refuses never reaches a payer, and the page may say so", async () => {
  const payer = new Scripted(async () => "h1");
  const refused = await relay(payer, { func: invocation(HOUSE, "upgrade", []).toXdr("base64"), auth: [] });
  assert.equal(refused.kind, "plain");
  assert.equal(payer.calls, 0);
});

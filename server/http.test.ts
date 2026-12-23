import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Address, hash, type rpc, xdr } from "@stellar/stellar-sdk";
import { invocation, NotSent } from "../lib/chain.js";
import { readRelayAnswer, TOO_MANY_ACCOUNTS, TOO_MANY_ACCOUNTS_WORDS } from "../lib/deliver.js";
import type { Network } from "../lib/network.js";
import { createApi, CREATIONS_PER_HOUR } from "./api.js";
import { SHARED_DEPLOYER } from "./guard.js";
import { listener, POLICY_ENFORCED, securityHeaders } from "./http.js";
import type { Payer } from "./payer.js";

const TESTNET = {
  rpcUrl: "https://soroban-testnet.stellar.org",
  passphrase: "Test SDF Network ; September 2015",
  horizonUrl: "https://horizon-testnet.stellar.org",
};
const POLICY = POLICY_ENFORCED ? "content-security-policy" : "content-security-policy-report-only";

/** Our server on a free port, with a built page of one file and the real API, which reads nothing for these calls. */
async function serving(network: Network) {
  const folder = mkdtempSync(join(tmpdir(), "nova-page-"));
  writeFileSync(join(folder, "index.html"), "<!doctype html><title>Nova</title>");
  const payer: Payer = { label: "nobody", submit: () => Promise.reject(new Error("not in this test")) };
  const handle = createApi({} as rpc.Server, network, payer);
  const server = createServer(listener(handle, folder, () => "visitor", securityHeaders(network)));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, close: () => new Promise((resolve) => server.close(resolve)) };
}

function assertSecured(answer: Response, network: Pick<Network, "rpcUrl">) {
  const policy = answer.headers.get(POLICY) ?? "";
  assert.match(policy, /default-src 'none'/);
  assert.match(policy, /script-src 'self'(;|$)/);
  assert.match(policy, /frame-ancestors 'none'/);
  assert.ok(policy.includes(`connect-src 'self' ${new URL(network.rpcUrl).origin}`), policy);
  assert.doesNotMatch(policy, /unsafe-eval|unsafe-inline/);
  assert.match(answer.headers.get("strict-transport-security") ?? "", /^max-age=\d+/);
  assert.equal(answer.headers.get("x-content-type-options"), "nosniff");
  assert.equal(answer.headers.get("referrer-policy"), "no-referrer");
}

test("every answer of our server carries the security headers: a page, an API answer, a missing file", async () => {
  const network = { ...TESTNET, name: "testnet" } as Network;
  const { base, close } = await serving(network);
  try {
    const page = await fetch(`${base}/`);
    assert.equal(page.status, 200);
    assertSecured(page, network);
    const api = await fetch(`${base}/api/network`);
    assert.equal(api.status, 200);
    assertSecured(api, network);
    const missing = await fetch(`${base}/nothing-here.js`);
    assert.equal(missing.status, 404);
    assertSecured(missing, network);
  } finally {
    await close();
  }
});

test("the policy names the network's RPC node, its Horizon, and the kit's indexer, each only where there is one", () => {
  const testnet = Object.values(securityHeaders(TESTNET, true))[0]!;
  assert.match(
    testnet,
    /connect-src 'self' https:\/\/soroban-testnet\.stellar\.org https:\/\/horizon-testnet\.stellar\.org https:\/\/testnet\.mercurydata\.app;/,
  );
  const local = securityHeaders({ rpcUrl: "http://localhost:8010/rpc", passphrase: "Standalone Network ; February 2017", horizonUrl: null }, true);
  assert.match(local["Content-Security-Policy"]!, /connect-src 'self' http:\/\/localhost:8010;/);
  assert.equal("Content-Security-Policy-Report-Only" in local, false);
  assert.ok("Content-Security-Policy-Report-Only" in securityHeaders(TESTNET, false));
});

test("the live network's policy lets the page call each address its network file names", () => {
  const network = JSON.parse(readFileSync(new URL("../networks/testnet.json", import.meta.url), "utf8")) as Network;
  assert.ok(network.horizonUrl, "testnet has a Horizon: the kit reads an account's creation there after 7 days");
  const policy = securityHeaders(network, true)["Content-Security-Policy"]!;
  const connect = policy.split("; ").find((part) => part.startsWith("connect-src "))!.split(" ");
  for (const url of [network.rpcUrl, network.horizonUrl]) assert.ok(connect.includes(new URL(url).origin), url);
});

test("the latest events go only to a page that names the contract served: one loaded before a switch gets none", async () => {
  const HOUSE = "CC4XTWCGLFRJMQLXHVGBNFBIRNFV4JJUHZQJ7QSF4RSXGS2LVAXRFO4E";
  const OLD = "CC3YQMVIVBYMGQV5R3NNYK7KGVRZ5VDU2FSEST5GXAS6STINEYUAQ74O";
  const payer: Payer = { label: "nobody", submit: () => Promise.reject(new Error("not in this test")) };
  const view = { through: 7, latest: [], rounds: [] };
  let read: typeof view | null = view;
  const handle = createApi({} as rpc.Server, { ...TESTNET, house: HOUSE } as Network, payer, () => read);
  const events = async (query: string) => (await handle(new Request(`http://nova.test/api/events${query}`), "visitor"))!;

  const named = await events(`?house=${HOUSE}`);
  assert.equal(named.status, 200);
  assert.deepEqual(await named.json(), view);
  // The page of before a switch names no contract, or the old one: no events, so no line in its own market names.
  for (const query of ["", `?house=${OLD}`, "?house=", `?house=${HOUSE.toLowerCase()}`]) {
    const answer = await events(query);
    assert.equal(answer.status, 503, query);
    assert.equal(((await answer.json()) as { success: boolean }).success, false);
  }
  // The served contract named, but its events not read yet: none either, as before.
  read = null;
  assert.equal((await events(`?house=${HOUSE}`)).status, 503);
});

const LIVE = JSON.parse(readFileSync(new URL("../networks/testnet.json", import.meta.url), "utf8")) as Network;

/** An account creation the guard pays for: the official code, one fingerprint, the shared deployer, its salt. */
function creation(seed: number) {
  const credentialId = Buffer.alloc(16, seed);
  const signer = xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol("External"),
    Address.fromString(LIVE.webauthnVerifier).toScVal(),
    xdr.ScVal.scvBytes(Buffer.concat([Buffer.alloc(65, 4), credentialId])),
  ]);
  const args = new xdr.CreateContractArgsV2({
    contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
      new xdr.ContractIdPreimageFromAddress({ address: Address.fromString(SHARED_DEPLOYER).toScAddress(), salt: hash(credentialId) }),
    ),
    executable: xdr.ContractExecutable.contractExecutableWasm(Buffer.from(LIVE.accountWasmHash, "hex")),
    constructorArgs: [xdr.ScVal.scvVec([signer]), xdr.ScVal.scvMap([])],
  });
  const func = xdr.HostFunction.hostFunctionTypeCreateContractV2(args);
  const auth = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeCreateContractV2HostFn(args),
      subInvocations: [],
    }),
  });
  return { func: func.toXdr("base64"), auth: [auth.toXdr("base64")] };
}

/** A relay with a clock of its own, whose payer counts what it is handed and answers as told. */
function relayAt(creationsPerHour: number | null, answer: () => Promise<string> = async () => "h") {
  let at = Date.UTC(2026, 11, 23, 8);
  const handed = { count: 0 };
  const payer: Payer = { label: "counting", submit: () => ((handed.count += 1), answer()) };
  const handle = createApi({} as rpc.Server, LIVE, payer, () => null, { creationsPerHour, now: () => at });
  const send = async (body: unknown, visitor = "home") => {
    const response = (await handle(new Request("http://nova.test/api/relay", { method: "POST", body: JSON.stringify(body) }), visitor))!;
    return { status: response.status, retry: response.headers.get("retry-after"), body: (await response.json()) as Record<string, unknown> };
  };
  return { send, handed, pass: (ms: number) => (at += ms) };
}

test("ten new accounts an hour per address on our host: the eleventh is refused with its own code, nothing sent", async () => {
  assert.equal(CREATIONS_PER_HOUR, 10);
  const relay = relayAt(CREATIONS_PER_HOUR);
  for (let one = 0; one < 10; one += 1) {
    assert.equal((await relay.send(creation(one))).status, 200, `creation ${one + 1}`);
    relay.pass(7_000);
  }
  assert.equal(relay.handed.count, 10);
  const refused = await relay.send(creation(10));
  assert.equal(refused.status, 429);
  assert.equal(refused.body.code, TOO_MANY_ACCOUNTS);
  assert.equal(refused.body.nothingSent, true);
  assert.equal(relay.handed.count, 10, "the eleventh never reaches the payer");
  assert.equal(refused.retry, String(3_600 - 70));
  assert.match(String(refused.body.error), /in 59 min/);
  // The page reads our own sentence, distinct from the thirty calls a minute.
  const read = readRelayAnswer(refused.status, refused.body);
  assert.equal(read.kind, "plain");
  assert.ok(read.kind === "plain" && read.detail.startsWith(TOO_MANY_ACCOUNTS_WORDS));
  // Another address, and any other call of the same address, are not counted.
  assert.equal((await relay.send(creation(11), "office")).status, 200);
  const settle = { func: invocation(LIVE.house, "settle", [xdr.ScVal.scvU64(1n)]).toXdr("base64"), auth: [] };
  assert.equal((await relay.send(settle)).status, 200);
  // An hour after the first, its place comes back.
  relay.pass(3_600_000 - 70_000);
  assert.equal((await relay.send(creation(12))).status, 200);
});

test("creations sent at the same moment are each counted before the first is answered", async () => {
  const relay = relayAt(CREATIONS_PER_HOUR);
  const answers = await Promise.all(Array.from({ length: 15 }, (_, one) => relay.send(creation(one))));
  assert.equal(answers.filter((answer) => answer.status === 200).length, 10);
  assert.equal(relay.handed.count, 10);
});

test("a creation the payer proved never left does not use a place; one whose fate is unknown does", async () => {
  const never = relayAt(CREATIONS_PER_HOUR, async () => {
    throw new NotSent("The network did not take the transaction: ERROR");
  });
  for (let one = 0; one < 12; one += 1) {
    assert.equal((await never.send(creation(one))).status, 502);
    never.pass(7_000);
  }
  assert.equal(never.handed.count, 12, "each retry reached the payer");
  const unknown = relayAt(CREATIONS_PER_HOUR, async () => {
    throw new Error("socket hang up");
  });
  for (let one = 0; one < 10; one += 1) {
    await unknown.send(creation(one));
    unknown.pass(7_000);
  }
  assert.equal((await unknown.send(creation(10))).status, 429);
});

test("a clone's own server counts no creation: everybody there is the same address", async () => {
  const relay = relayAt(null);
  for (let one = 0; one < 15; one += 1) {
    assert.equal((await relay.send(creation(one))).status, 200);
    relay.pass(7_000);
  }
});

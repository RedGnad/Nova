import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { rpc } from "@stellar/stellar-sdk";
import type { Network } from "../lib/network.js";
import { createApi } from "./api.js";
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

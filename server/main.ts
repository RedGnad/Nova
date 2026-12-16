/**
 * The server a clone runs: the built page, the relay, and the settler.
 * Which network and who pays come from the environment, set by scripts/start.mjs or scripts/local.ts.
 */
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { Keypair, rpc } from "@stellar/stellar-sdk";
import type { Network } from "../lib/network.js";
import { readConfig } from "../lib/nova.js";
import { readKey } from "../scripts/home.js";
import { createApi } from "./api.js";
import { HouseKeeper } from "./house-keeper.js";
import { AccountPayer, FallbackPayer, HostedPayer, type Payer } from "./payer.js";
import { Settler } from "./settler.js";
import { startFeed } from "./stand-in-feed.js";

const SETTLE_EVERY_MS = 4_000;
const PAGE = fileURLToPath(new URL("../dist/", import.meta.url));
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".json": "application/json",
};

const networkFile = process.env.NOVA_NETWORK_FILE ?? fileURLToPath(new URL("../networks/testnet.json", import.meta.url));
const network = JSON.parse(await readFile(networkFile, "utf8")) as Network;
const port = Number(process.env.PORT ?? 4300);
const LARGEST_UPLOAD = 256 * 1024;
/** Set on our host only: the server listens to the outside, and Railway's proxy names the visitor in X-Real-IP. */
const isPublic = process.env.NOVA_PUBLIC === "1";
const server = new rpc.Server(network.rpcUrl, { allowHttp: network.name === "local" });
const { NOVA_PAYER_FILE, NOVA_PAYER_SECRET } = process.env;
const payerKey = NOVA_PAYER_SECRET ? Keypair.fromSecret(NOVA_PAYER_SECRET) : NOVA_PAYER_FILE ? readKey(NOVA_PAYER_FILE) : null;
const payer = await choosePayer();
const handle = createApi(server, network, payer);

createServer(async (incoming, outgoing) => {
  try {
    const response = (await handle(await toRequest(incoming), visitorOf(incoming))) ?? (await page(incoming.url ?? "/"));
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    console.error(error);
    outgoing.writeHead(500).end();
  }
}).listen(port, isPublic ? "0.0.0.0" : "127.0.0.1", () => {
  console.log(`\n  Nova on ${network.label}: http://localhost:${port}`);
  console.log(`  Fees paid by ${payer.label}\n`);
});

const { terms } = await untilAnswered(() => readConfig(server, network));
if (network.madeUpPrices) startFeed(network, payer, Number(terms.step));
const settler = new Settler(server, network, payer, Number(terms.step));
const keeper = network.house ? houseKeeper(network.house, Number(terms.step)) : null;
for (;;) {
  await settler.run().catch((error: Error) => console.error("Settler:", error.message.slice(0, 300)));
  await keeper?.run().catch((error: Error) => console.error("Second contract:", error.message.slice(0, 300)));
  await new Promise((resolve) => setTimeout(resolve, SETTLE_EVERY_MS));
}

/** A host gives up on a server that stops too often: one that starts while Stellar is away waits for it instead. */
async function untilAnswered<T>(ask: () => Promise<T>): Promise<T> {
  for (;;) {
    try {
      return await ask();
    } catch (error) {
      console.error("Stellar does not answer, trying again:", (error as Error).message.slice(0, 300));
      await new Promise((resolve) => setTimeout(resolve, SETTLE_EVERY_MS));
    }
  }
}

/** The second contract's keeper. It plays the demo accounts only where the key that signs their bets is ours. */
function houseKeeper(house: string, step: number): HouseKeeper {
  const runner = payerKey && payerKey.publicKey() === network.demoRunner ? payerKey : null;
  const demo = runner && network.demoAccounts ? { runner, accounts: network.demoAccounts } : null;
  console.log(`  Second contract kept${demo ? `, with ${demo.accounts.length} demo accounts` : ""}`);
  return new HouseKeeper(server, { passphrase: network.passphrase, house }, payer, step, demo);
}

function visitorOf(incoming: IncomingMessage): string {
  const named = isPublic ? incoming.headers["x-real-ip"]?.toString() : undefined;
  return named ?? incoming.socket.remoteAddress ?? "unknown";
}

async function choosePayer(): Promise<Payer> {
  const { NOVA_RELAY_KEY, NOVA_RELAY_KEY_FILE } = process.env;
  const relayKey =
    NOVA_RELAY_KEY ??
    (NOVA_RELAY_KEY_FILE ? (JSON.parse(await readFile(NOVA_RELAY_KEY_FILE, "utf8")) as { apiKey: string }).apiKey : null);
  const hosted = relayKey ? new HostedPayer(relayKey) : null;
  const account = payerKey ? new AccountPayer(server, network, payerKey) : null;
  if (hosted && account) return new FallbackPayer(hosted, account);
  const only = hosted ?? account;
  if (!only) throw new Error("Nobody pays the fees: set NOVA_PAYER_FILE or NOVA_RELAY_KEY_FILE, or use npm start");
  return only;
}

async function toRequest(incoming: IncomingMessage): Promise<Request> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of incoming) {
    size += (chunk as Buffer).length;
    if (size > LARGEST_UPLOAD) throw new Error("Upload refused: too large");
    chunks.push(chunk as Buffer);
  }
  const url = new URL(incoming.url ?? "/", `http://localhost:${port}`);
  const body = incoming.method === "POST" ? Buffer.concat(chunks) : undefined;
  return new Request(url, { method: incoming.method ?? "GET", ...(body ? { body } : {}) });
}

async function page(url: string): Promise<Response> {
  const path = normalize(decodeURIComponent(new URL(url, "http://localhost").pathname));
  const file = path.endsWith("/") ? `${path}index.html` : path;
  const body = await readFile(join(PAGE, file)).catch(() => null);
  if (!body) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(body), {
    headers: { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" },
  });
}

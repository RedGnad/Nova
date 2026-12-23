/**
 * The server a clone runs: the built page, the relay, and the keeper that settles and pays each time.
 * Which network and who pays come from the environment, set by scripts/start.mjs or scripts/local.ts.
 */
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage } from "node:http";
import { fileURLToPath } from "node:url";
import { Keypair, rpc } from "@stellar/stellar-sdk";
import type { Network } from "../lib/network.js";
import { readHouseConfig } from "../lib/house.js";
import { readKey } from "../scripts/home.js";
import { createApi, CREATIONS_PER_HOUR } from "./api.js";
import { listener, securityHeaders } from "./http.js";
import { EventFeed } from "./events.js";
import { HouseKeeper } from "./house-keeper.js";
import { AccountPayer, DemoPayer, FallbackPayer, HostedPayer, type Payer } from "./payer.js";
import { startFeed } from "./stand-in-feed.js";

const SETTLE_EVERY_MS = 4_000;
const PAGE = fileURLToPath(new URL("../dist/", import.meta.url));

const networkFile = process.env.NOVA_NETWORK_FILE ?? fileURLToPath(new URL("../networks/testnet.json", import.meta.url));
const network = JSON.parse(await readFile(networkFile, "utf8")) as Network;
const port = Number(process.env.PORT ?? 4300);
/** Set on our host only: the server listens to the outside, and Railway's proxy names the visitor in X-Real-IP. */
const isPublic = process.env.NOVA_PUBLIC === "1";
const server = new rpc.Server(network.rpcUrl, { allowHttp: network.name === "local" });
const { NOVA_PAYER_FILE, NOVA_PAYER_SECRET } = process.env;
const payerKey = NOVA_PAYER_SECRET ? Keypair.fromSecret(NOVA_PAYER_SECRET) : NOVA_PAYER_FILE ? readKey(NOVA_PAYER_FILE) : null;
/** The one queue of our own account's key: every call it sends waits for the one before, so none takes another's sequence. */
const accountPayer = payerKey ? new AccountPayer(server, network, payerKey) : null;
const payer = await choosePayer();
let feed: EventFeed | null = null;
// On a clone every visitor is this machine's own address: account creations are counted on our host only.
const handle = createApi(server, network, payer, () => feed?.view() ?? null, { creationsPerHour: isPublic ? CREATIONS_PER_HOUR : null });

createServer(listener(handle, PAGE, visitorOf, securityHeaders(network))).listen(port, isPublic ? "0.0.0.0" : "127.0.0.1", () => {
  console.log(`\n  Nova on ${network.label}: http://localhost:${port}`);
  console.log(`  Fees paid by ${payer.label}\n`);
});

const target = { passphrase: network.passphrase, house: network.house };
const config = await untilAnswered(() => readHouseConfig(server, target));
const step = Number(config.terms.step);
feed = new EventFeed(server, target, config);
void feed.run();
if (network.madeUpPrices) startFeed(network, payer, step, config.markets);
const keeper = houseKeeper(step);
for (;;) {
  await keeper.run().catch((error: Error) => console.error("Keeper:", error.message.slice(0, 300)));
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

/** The contract's keeper. It plays the demo accounts only where the key that signs their bets is ours. */
function houseKeeper(step: number): HouseKeeper {
  const runs = accountPayer !== null && payerKey?.publicKey() === network.demoRunner;
  const demo = runs ? { payer: new DemoPayer(accountPayer), accounts: network.demoAccounts } : null;
  console.log(`  Contract kept${demo ? `, with ${demo.accounts.length} demo accounts played` : ""}`);
  return new HouseKeeper(server, target, payer, step, config.markets, demo);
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
  if (hosted && accountPayer) return new FallbackPayer(hosted, accountPayer);
  const only = hosted ?? accountPayer;
  if (!only) throw new Error("Nobody pays the fees: set NOVA_PAYER_FILE or NOVA_RELAY_KEY_FILE, or use npm start");
  return only;
}

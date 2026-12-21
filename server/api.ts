/** The two addresses the page calls. Written on the web's own Request and Response, so it runs on any host. */
import { rpc } from "@stellar/stellar-sdk";
import { NotSent } from "../lib/chain.js";
import type { Network } from "../lib/network.js";
import type { FeedView } from "./events.js";
import { checkCall, parseCall, Refused } from "./guard.js";
import type { Payer } from "./payer.js";

const WINDOW_MS = 60_000;
const CALLS_PER_VISITOR = 30;
const LARGEST_BODY = 64 * 1024;

/** `events` gives null until our server reads the contract's events: the page then shows no line and no hatching. */
export function createApi(server: rpc.Server, network: Network, payer: Payer, events: () => FeedView | null = () => null) {
  const visitors = new Map<string, { since: number; calls: number }>();

  function tooMany(visitor: string): boolean {
    const now = Date.now();
    if (visitors.size > 10_000) visitors.clear();
    const seen = visitors.get(visitor);
    if (!seen || now - seen.since > WINDOW_MS) {
      visitors.set(visitor, { since: now, calls: 1 });
      return false;
    }
    seen.calls += 1;
    return seen.calls > CALLS_PER_VISITOR;
  }

  /** Answers `/api/...`, or null when the address is not ours. */
  return async function handle(request: Request, visitor: string): Promise<Response | null> {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === "/api/network" && request.method === "GET") {
      return json(200, { network, now: Date.now() });
    }
    if (pathname === "/api/events" && request.method === "GET") {
      // The page names the contract it reads. A page loaded before the public contract was replaced, or one that names
      // none, would read another contract's events with its own list of markets: it gets none, and shows no line and
      // no hatching, as while our server has not read the events yet.
      if (searchParams.get("house") !== network.house) {
        return json(503, { success: false, error: "These events are of another contract: load the page again" });
      }
      const view = events();
      return view ? json(200, view) : json(503, { success: false, error: "Events are not read yet" });
    }
    if (pathname !== "/api/relay" || request.method !== "POST") {
      return pathname.startsWith("/api/") ? json(404, { success: false, error: "No such address" }) : null;
    }
    // `nothingSent: true` is a promise to the page that the call did not leave: it may then sign another. It is given
    // only with a proof; without it, the page treats the call's fate as unknown.
    if (tooMany(visitor)) {
      return json(429, { success: false, error: "Too many calls in a minute. Wait a little.", nothingSent: true });
    }
    let handed = false;
    try {
      const text = await request.text();
      if (text.length > LARGEST_BODY) throw new Refused("This call is too large");
      const call = parseCall(parseJson(text));
      await checkCall(server, network, call);
      handed = true;
      return json(200, { success: true, data: { hash: await payer.submit(call) } });
    } catch (error) {
      if (error instanceof Refused) return json(403, { success: false, error: error.message, nothingSent: true });
      console.error("Relay:", (error as Error).message.slice(0, 500));
      const nothingSent = !handed || error instanceof NotSent;
      return json(502, { success: false, error: (error as Error).message, ...(nothingSent ? { nothingSent } : {}) });
    }
  };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Refused("This is not JSON");
  }
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

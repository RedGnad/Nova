/** The two addresses the page calls. Written on the web's own Request and Response, so it runs on any host. */
import { rpc } from "@stellar/stellar-sdk";
import type { Network } from "../lib/network.js";
import { checkCall, parseCall, Refused } from "./guard.js";
import type { Payer } from "./payer.js";

const WINDOW_MS = 60_000;
const CALLS_PER_VISITOR = 30;
const LARGEST_BODY = 64 * 1024;

export function createApi(server: rpc.Server, network: Network, payer: Payer) {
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
    const { pathname } = new URL(request.url);
    if (pathname === "/api/network" && request.method === "GET") {
      return json(200, { network, now: Date.now() });
    }
    if (pathname !== "/api/relay" || request.method !== "POST") {
      return pathname.startsWith("/api/") ? json(404, { success: false, error: "No such address" }) : null;
    }
    if (tooMany(visitor)) return json(429, { success: false, error: "Too many calls in a minute. Wait a little." });
    try {
      const text = await request.text();
      if (text.length > LARGEST_BODY) throw new Refused("This call is too large");
      const call = parseCall(parseJson(text));
      await checkCall(server, network, call);
      return json(200, { success: true, data: { hash: await payer.submit(call) } });
    } catch (error) {
      if (error instanceof Refused) return json(403, { success: false, error: error.message });
      console.error("Relay:", (error as Error).message.slice(0, 500));
      return json(502, { success: false, error: (error as Error).message });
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

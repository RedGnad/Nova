/** The two addresses the page calls. Written on the web's own Request and Response, so it runs on any host. */
import { rpc } from "@stellar/stellar-sdk";
import { NotSent } from "../lib/chain.js";
import { TOO_MANY_ACCOUNTS, TOO_MANY_ACCOUNTS_WORDS } from "../lib/deliver.js";
import type { Network } from "../lib/network.js";
import type { FeedView } from "./events.js";
import { checkCall, parseCall, Refused } from "./guard.js";
import type { Payer } from "./payer.js";

const WINDOW_MS = 60_000;
const CALLS_PER_VISITOR = 30;
const LARGEST_BODY = 64 * 1024;
const HOUR_MS = 3_600_000;
/**
 * New accounts an address may have the relay create in an hour, on our host: a household or an office behind one
 * address, not one person. At about 0.12 XLM of fees each, at worst, one address costs about 29 XLM a day; the count
 * also bounds the welcome dollars one address brings to fill a side (DoS.2, DoS.8 in docs/threats.md).
 */
export const CREATIONS_PER_HOUR = 10;

export interface Limits {
  /** Null where everybody is the same address, as `npm start` on a clone: no count. */
  creationsPerHour?: number | null;
  now?: () => number;
}

/** `events` gives null until our server reads the contract's events: the page then shows no line and no hatching. */
export function createApi(
  server: rpc.Server,
  network: Network,
  payer: Payer,
  events: () => FeedView | null = () => null,
  { creationsPerHour = null, now = Date.now }: Limits = {},
) {
  const visitors = new Map<string, { since: number; calls: number }>();
  /** Per address, when each account creation of the last hour took a place. */
  const creations = new Map<string, number[]>();

  /** Milliseconds until this address may create an account again, or 0 when it may now. */
  function creationWait(visitor: string): number {
    if (creationsPerHour === null) return 0;
    const recent = (creations.get(visitor) ?? []).filter((at) => now() - at < HOUR_MS);
    if (recent.length > 0) creations.set(visitor, recent);
    else creations.delete(visitor);
    if (recent.length < creationsPerHour) return 0;
    return (recent[0] ?? now()) + HOUR_MS - now();
  }
  /** Takes a place before the call leaves, so that creations sent at the same moment are each counted. */
  function takePlace(visitor: string): () => void {
    if (creationsPerHour === null) return () => {};
    if (creations.size > 10_000) creations.clear();
    const at = now();
    creations.set(visitor, [...(creations.get(visitor) ?? []), at]);
    return () => {
      const places = creations.get(visitor) ?? [];
      const index = places.indexOf(at);
      if (index >= 0) creations.set(visitor, places.toSpliced(index, 1));
    };
  }

  function tooMany(visitor: string): boolean {
    const at = now();
    if (visitors.size > 10_000) visitors.clear();
    const seen = visitors.get(visitor);
    if (!seen || at - seen.since > WINDOW_MS) {
      visitors.set(visitor, { since: at, calls: 1 });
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
      const creation = call.func.type === "hostFunctionTypeCreateContractV2";
      if (creation) {
        const wait = creationWait(visitor);
        if (wait > 0) {
          const minutes = Math.ceil(wait / 60_000);
          return json(
            429,
            {
              success: false,
              code: TOO_MANY_ACCOUNTS,
              error: `${TOO_MANY_ACCOUNTS_WORDS} in the last hour. Nothing was sent. One more can be opened in ${minutes} min.`,
              nothingSent: true,
              retryAfter: Math.ceil(wait / 1000),
            },
            { "Retry-After": String(Math.ceil(wait / 1000)) },
          );
        }
      }
      handed = true;
      const giveBack = creation ? takePlace(visitor) : () => {};
      try {
        return json(200, { success: true, data: { hash: await payer.submit(call) } });
      } catch (error) {
        // The payer proved it never left: a retry after such a failure does not use up a place.
        if (error instanceof NotSent) giveBack();
        throw error;
      }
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

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
  });
}

/**
 * How our server answers over HTTP: the API first, then the files of the built page, each answer with the security
 * headers that Stellar's guide "Securing Web-Based Projects" asks for.
 */
import { readFile } from "node:fs/promises";
import type { IncomingMessage, RequestListener } from "node:http";
import { extname, join, normalize } from "node:path";
import { DEFAULT_INDEXER_URLS } from "smart-account-kit";
import type { Network } from "../lib/network.js";

const LARGEST_UPLOAD = 256 * 1024;
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".json": "application/json",
};

/**
 * The browser blocks what the policy does not name. It was first only reported, and read on the live link with
 * nothing to report, because a wrong policy would stop the bets.
 */
export const POLICY_ENFORCED = true;

/**
 * The page loads its own files only, and calls our server, the network's RPC node, its Horizon where it has one (the
 * kit reads an account's creation there once the RPC no longer keeps it) and the account kit's indexer for that
 * network (the kit's own list): nothing inline, no eval, never inside another site's frame.
 */
export function securityHeaders(network: Pick<Network, "rpcUrl" | "passphrase" | "horizonUrl">, enforced = POLICY_ENFORCED) {
  const indexer = DEFAULT_INDEXER_URLS[network.passphrase];
  const connect = [network.rpcUrl, network.horizonUrl, indexer].filter((url): url is string => Boolean(url));
  const origins = ["'self'", ...connect.map((url) => new URL(url).origin)];
  const policy = [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self'",
    "font-src 'self'",
    `connect-src ${origins.join(" ")}`,
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
  return {
    [enforced ? "Content-Security-Policy" : "Content-Security-Policy-Report-Only"]: policy,
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
  };
}

type Handle = (request: Request, visitor: string) => Promise<Response | null>;

/** Answers with the API when it knows the address, else with a file of the built page in `folder`. */
export function listener(
  handle: Handle,
  folder: string,
  visitorOf: (incoming: IncomingMessage) => string,
  headers: Record<string, string>,
): RequestListener {
  // oxlint-disable-next-line typescript/no-misused-promises -- Node does not wait for a request's handler: this one answers its own errors with a 500
  return async (incoming, outgoing) => {
    try {
      const response = (await handle(await toRequest(incoming), visitorOf(incoming))) ?? (await page(folder, incoming.url ?? "/"));
      outgoing.writeHead(response.status, { ...Object.fromEntries(response.headers), ...headers });
      outgoing.end(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      console.error(error);
      outgoing.writeHead(500, headers).end();
    }
  };
}

async function toRequest(incoming: IncomingMessage): Promise<Request> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of incoming) {
    size += (chunk as Buffer).length;
    if (size > LARGEST_UPLOAD) throw new Error("Upload refused: too large");
    chunks.push(chunk as Buffer);
  }
  const url = new URL(incoming.url ?? "/", "http://localhost");
  const body = incoming.method === "POST" ? Buffer.concat(chunks) : undefined;
  return new Request(url, { method: incoming.method ?? "GET", ...(body ? { body } : {}) });
}

/** A path is made absolute and normalised before it is joined to the folder, so that it cannot climb out of it. */
async function page(folder: string, url: string): Promise<Response> {
  const path = normalize(decodeURIComponent(new URL(url, "http://localhost").pathname));
  const file = path.endsWith("/") ? `${path}index.html` : path;
  const body = await readFile(join(folder, file)).catch(() => null);
  if (!body) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(body), {
    headers: { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" },
  });
}

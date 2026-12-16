// Reads the last ~10 hours of oracle records per asset on testnet: missing records, equal consecutive records, step sizes.
// Usage: node bench/feed_ties.mjs (run from the repository root; needs the installed packages).
import { createRequire } from "node:module";
const S = createRequire(new URL("../package.json", import.meta.url))("@stellar/stellar-sdk");
const { xdr, nativeToScVal, scValToNative } = S;
const server = new S.rpc.Server("https://soroban-testnet.stellar.org");
const source = new S.Account("GBFYSUWS5JJNIWDSYZJKJHCJYKYKURWMWWD72IVKXJN3TQOMX62VYTT4", "0");
const FEEDS = {
  exchange: ["CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63", ["BTC", "ETH", "SOL", "XRP", "XLM"]],
  fiat: ["CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W", ["EUR", "GBP", "ARS", "BRL", "XAU"]],
};
const RECORDS = 120;
async function call(contract, fn, ...args) {
  const tx = new S.TransactionBuilder(source, { fee: "100", networkPassphrase: S.Networks.TESTNET })
    .addOperation(new S.Contract(contract).call(fn, ...args)).setTimeout(30).build();
  for (let attempt = 0; attempt < 4; attempt++) {
    try { const r = await server.simulateTransaction(tx); if (r.result) return scValToNative(r.result.retval); return { error: r.error }; }
    catch (e) { await new Promise((ok) => setTimeout(ok, 500 * (attempt + 1))); }
  }
  return { error: "unreachable" };
}
const asset = (code) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Other"), xdr.ScVal.scvSymbol(code)]);
async function pool(jobs, size) { const out = []; let i = 0; await Promise.all(Array.from({ length: size }, async () => { while (i < jobs.length) { const k = i++; out[k] = await jobs[k](); } })); return out; }
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
for (const [feed, [id, codes]] of Object.entries(FEEDS)) {
  const last = Number(await call(id, "last_timestamp"));
  console.log(`\n${feed} feed, last record ${new Date(last * 1000).toISOString()}, ${RECORDS} records back`);
  console.log("asset | records missing | rounds with equal start and final | median move per step | moves under 1 bp");
  for (const code of codes) {
    const times = Array.from({ length: RECORDS }, (_, k) => last - 300 * (RECORDS - 1 - k));
    const got = await pool(times.map((t) => () => call(id, "price", asset(code), nativeToScVal(BigInt(t), { type: "u64" }))), 16);
    const prices = got.map((r, k) => (r && !r.error && r.timestamp !== undefined && Number(r.timestamp) === times[k] ? Number(r.price) : null));
    let pairs = 0, equal = 0; const moves = [];
    for (let k = 1; k < prices.length; k++) if (prices[k] && prices[k - 1]) { pairs++; if (prices[k] === prices[k - 1]) equal++; moves.push(Math.abs(prices[k] / prices[k - 1] - 1) * 1e4); }
    const missing = prices.filter((p) => !p).length;
    console.log(`${code.padEnd(5)} | ${missing}/${RECORDS} | ${equal}/${pairs} (${(100 * equal / Math.max(1, pairs)).toFixed(1)} %) | ${median(moves).toFixed(2)} bp | ${(100 * moves.filter((m) => m < 1).length / Math.max(1, moves.length)).toFixed(0)} %`);
  }
}

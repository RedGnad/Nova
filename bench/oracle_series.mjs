import * as S from "@stellar/stellar-sdk";
import fs from "node:fs";
// Read-only simulation: pull the last 12 hours of BTC records from the oracle, one past price per call.
const rpc = new S.rpc.Server("https://soroban-testnet.stellar.org");
const account = await rpc.getAccount("GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");
const CEX = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63";
const asset = S.xdr.ScVal.scvVec([S.xdr.ScVal.scvSymbol("Other"), S.xdr.ScVal.scvSymbol("BTC")]);
const now = Math.floor(Date.now() / 1000), grid = now - (now % 300) - 300;
const out = [];
for (let k = 0; k < 143; k++) {
  const t = grid - k * 300;
  const tx = new S.TransactionBuilder(account, { fee: "100", networkPassphrase: S.Networks.TESTNET })
    .addOperation(new S.Contract(CEX).call("price", asset, S.nativeToScVal(BigInt(t), { type: "u64" }))).setTimeout(30).build();
  try {
    const sim = await rpc.simulateTransaction(tx);
    const v = sim.error ? null : S.scValToNative(sim.result.retval);
    if (v && v.price) out.push([Number(v.timestamp), Number(v.price) / 1e14]);
  } catch (e) {}
}
out.sort((a, b) => a[0] - b[0]);
fs.writeFileSync(process.argv[2], JSON.stringify(out));
console.log(out.length, "records", new Date(out[0][0] * 1000).toISOString(), "to", new Date(out[out.length - 1][0] * 1000).toISOString(), "last", out[out.length - 1][1]);

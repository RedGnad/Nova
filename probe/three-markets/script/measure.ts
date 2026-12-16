// Measures one settlement of the three markets of a time on testnet, with the real oracle (16 Dec 2026).
// Usage: npx tsx probe/three-markets/script/measure.ts   (pays with the operator's account; writes nothing secret)
import { nativeToScVal, Operation, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { readFileSync, writeFileSync } from "node:fs";
import { confirm, invocation, send, simulate } from "../../../lib/chain.js";
import { createContract, uploadWasm } from "../../../scripts/contracts.js";
import { readKey } from "../../../scripts/home.js";

const network = JSON.parse(readFileSync("networks/testnet.json", "utf8"));
const server = new rpc.Server(network.rpcUrl);
const payer = readKey(`${process.env.HOME}/.config/nova/operator.json`);
const deployer = { server, passphrase: network.passphrase, payer };
const SEATS = [0, 20, 40, 60];
const LIMIT = { instructions: 400_000_000, written: 200, entries: 400, readBytes: 200_000, writeBytes: 132_096 };
const time = Math.floor(Date.now() / 1000 / 300) * 300 - 3600;
const u32 = (n: number) => nativeToScVal(n, { type: "u32" });
const u64 = (n: number) => nativeToScVal(n, { type: "u64" });
const assets = xdr.ScVal.scvVec(["BTC", "SOL", "XLM"].map((asset) => xdr.ScVal.scvSymbol(asset)));
const owner = nativeToScVal(payer.publicKey(), { type: "address" });
const call = (contract: string, name: string, args: xdr.ScVal[]) =>
  send(server, network.passphrase, payer, Operation.invokeHostFunction({ func: invocation(contract, name, args), auth: [] }));

const wasmHash = await uploadWasm(deployer, readFileSync("probe/three-markets/wasm/three_markets.wasm"));
const probe = await createContract(deployer, wasmHash);
await confirm(server, await call(probe, "fill", [owner, u64(time), u32(60)]));

const lines: string[] = [`probe ${probe}, round of ${new Date(time * 1000).toISOString()}`];
const settleArgs = (seats: number) => [nativeToScVal(network.oracle, { type: "address" }), assets, u64(time), u32(seats)];
const percent = (used: number, limit: number) => `${((used / limit) * 100).toFixed(1)} %`;
for (const seats of SEATS) {
  const sim = await simulate(server, network.passphrase, invocation(probe, "settle", settleArgs(seats)));
  const resources = sim.transactionData.build().resources;
  const { readOnly, readWrite } = resources.footprint;
  const found = (scValToNative(sim.result!.retval) as bigint[]).filter((price) => price > 0n).length;
  lines.push(
    `seats ${seats}: instructions ${resources.instructions} (${percent(resources.instructions, LIMIT.instructions)}), ` +
      `entries ${readOnly.length + readWrite.length} (${percent(readOnly.length + readWrite.length, LIMIT.entries)}), ` +
      `written ${readWrite.length} (${percent(readWrite.length, LIMIT.written)}), ` +
      `disk read ${resources.diskReadBytes} B (${percent(resources.diskReadBytes, LIMIT.readBytes)}), ` +
      `written ${resources.writeBytes} B (${percent(resources.writeBytes, LIMIT.writeBytes)}), ` +
      `resource fee ${(Number(sim.minResourceFee) / 1e7).toFixed(4)} XLM, records found ${found} of 6`,
  );
}
const hash = await call(probe, "settle", settleArgs(20));
const done = await confirm(server, hash);
const fee = (done.resultXdr as unknown as { feeCharged: bigint | (() => bigint) }).feeCharged;
const charged = Number(typeof fee === "function" ? fee.call(done.resultXdr) : fee);
lines.push(`sent with 20 seats: ${hash}, charged ${(charged / 1e7).toFixed(4)} XLM`);
console.log(lines.join("\n"));
writeFileSync("probe/three-markets/result.txt", `${lines.join("\n")}\n`);

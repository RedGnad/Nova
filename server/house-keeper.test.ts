/**
 * The demo bets our server signs go to the markets of the contract it serves, named by that contract's list: a money
 * path the day a server built for five markets still serves a contract of three. Read against stand-ins.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { nativeToScVal, type rpc, scValToNative, StrKey, xdr } from "@stellar/stellar-sdk";
import { DOLLAR, MARKETS } from "../lib/house.js";
import type { Call } from "./guard.js";
import type { Payer } from "./payer.js";
import { demoBet, HouseKeeper } from "./house-keeper.js";

const STEP = 300;
const NETWORK = { passphrase: "Test", house: StrKey.encodeContract(Buffer.alloc(32, 1)) };
const THREE = ["BTC", "SOL", "XLM"];
const ACCOUNTS = Array.from({ length: 120 }, (_, n) => StrKey.encodeContract(Buffer.alloc(32, n + 2)));

/** Numbers in [0, 1) that repeat from one run to the next (Park and Miller's generator). */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16_807) % 2_147_483_647;
    return (state - 1) / 2_147_483_646;
  };
}

test("a demo bet takes a market of the list it is given, up to its last and never past it", () => {
  const highest = 1 - 2 ** -53;
  assert.equal(demoBet(THREE, () => highest).market, 2);
  assert.equal(demoBet(MARKETS, () => highest).market, 4);
  assert.equal(demoBet(MARKETS, () => 0).name, "XLM");
  const random = seeded(11);
  for (const markets of [THREE, MARKETS]) {
    const seen = new Set<number>();
    for (let n = 0; n < 2_000; n += 1) {
      const bet = demoBet(markets, random);
      assert.ok(Number.isInteger(bet.market) && bet.market >= 0 && bet.market < markets.length);
      assert.equal(bet.name, markets[bet.market]);
      assert.ok([1n, 2n, 5n, 10n].map((dollars) => dollars * DOLLAR).includes(bet.stake));
      seen.add(bet.market);
    }
    assert.equal(seen.size, markets.length);
  }
});

for (const markets of [THREE, [...MARKETS]]) {
  test(`the keeper's demo bets on a contract of ${markets.length} markets go to its markets, named by its list`, async (t) => {
    t.mock.method(Math, "random", seeded(markets.length));
    const logged: string[] = [];
    t.mock.method(console, "log", (line: string) => logged.push(line));
    t.mock.method(console, "error", (line: string) => assert.fail(`refused: ${line}`));
    const sent = new Map<string, number>();
    const payer: Payer = {
      label: "stand-in",
      async submit({ func }: Call) {
        assert.ok(func.type === "hostFunctionTypeInvokeContract");
        const invoke = func.invokeContract;
        assert.equal(invoke.functionName.toString(), "bet");
        const hash = `hash${sent.size}`;
        sent.set(hash, scValToNative(invoke.args[2]!) as number);
        return hash;
      },
    };
    const server = { getTransaction: async () => ({ status: "SUCCESS" }) } as unknown as rpc.Server;
    const keeper = new HouseKeeper(server, NETWORK, payer, STEP, markets, { payer, accounts: ACCOUNTS });

    // One minute before the close of the time after the one open now: the keeper plays it.
    const now = Math.floor(Date.now() / 1000);
    const close = now - (now % STEP) + 2 * STEP;
    await (keeper as unknown as { playDemo(now: number): Promise<void> }).playDemo(close - 60);

    assert.ok(sent.size > 20, `only ${sent.size} demo bets`);
    assert.deepEqual(new Set(sent.values()), new Set(markets.keys()));
    assert.equal(logged.length, sent.size);
    for (const line of logged) {
      const [, name, hash] = /^Demo bet of \w{8}, (\w+) (?:Higher|Lower) \d+: (\w+)$/.exec(line) ?? [];
      assert.equal(name, markets[sent.get(hash!)!], line);
    }
  });
}

test("a demo bet that never answers holds no settlement back: the next pass still sends it", async (t) => {
  const keeper = (due: { time: number | null }, settled: string[], demoSent: string[]) => {
    const waiting = () =>
      xdr.ScVal.scvVec([xdr.ScVal.scvVec(due.time === null ? [] : [nativeToScVal(BigInt(due.time), { type: "u64" })]), xdr.ScVal.scvVec([])]);
    const server = {
      // The contract's "waiting" view, and the simulation of a settlement, whose answer the keeper does not read.
      simulateTransaction: async () => ({ result: { retval: waiting() }, latestLedger: 1_000 }),
      getLedgerEntries: async () => ({ entries: [] }),
      getHealth: async () => ({ latestLedger: 1_000, oldestLedger: 1 }),
      getEvents: async () => ({ events: [], cursor: "end" }),
      getTransaction: async () => ({ status: "SUCCESS" }),
    } as unknown as rpc.Server;
    const payer: Payer = {
      label: "stand-in",
      async submit({ func }: Call) {
        assert.ok(func.type === "hostFunctionTypeInvokeContract");
        settled.push(scValToNative(func.invokeContract.args[0]!).toString());
        return `hash${settled.length}`;
      },
    };
    // The demo runner's account: it takes the bet and never answers.
    const demo: Payer = {
      label: "silent",
      submit({ func }: Call) {
        assert.ok(func.type === "hostFunctionTypeInvokeContract");
        demoSent.push(func.invokeContract.functionName.toString());
        return new Promise<string>(() => undefined);
      },
    };
    return new HouseKeeper(server, NETWORK, payer, STEP, [...MARKETS], { payer: demo, accounts: ACCOUNTS.slice(0, 1) });
  };
  const due: { time: number | null } = { time: null };
  const settled: string[] = [];
  const demoSent: string[] = [];
  const house = keeper(due, settled, demoSent);
  t.mock.method(console, "log", () => undefined);
  t.mock.method(console, "error", (line: string) => assert.fail(`refused: ${line}`));
  // 45 s before a time closes, when the demo accounts play; every one of them bets.
  const open = 1_800_000_000;
  t.mock.method(Date, "now", () => (open - 45) * 1_000);
  t.mock.method(Math, "random", () => 0);
  const pass = async () => {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("the pass waited for the demo bet")), 2_000);
    });
    await Promise.race([house.run(), late]).finally(() => clearTimeout(timer));
  };
  await pass();
  assert.deepEqual(demoSent, ["bet"]);
  // A time due since: settled by the next pass, while the demo bet is still on its way, and not played again.
  due.time = open - 3 * STEP;
  await pass();
  assert.deepEqual(settled, [String(open - 3 * STEP)]);
  assert.deepEqual(demoSent, ["bet"]);
});

/**
 * The rules of a page's bets, from the tap to their fate: a money path, since a tap now bets.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ask,
  availableShares,
  available,
  type Bet,
  blocked,
  CLOSING_MS,
  due,
  fresh,
  judge,
  type Kept,
  Ledger,
  nothingLeft,
  offeredAgain,
  onItsWay,
  openFates,
  prune,
  type Reading,
  resume,
  type Stamp,
  stakeOn,
  type Store,
  tap,
  UNDO_MS,
  undo,
  unseen,
  update,
  wentFrom,
} from "./bets.js";
import { DOLLAR, Side } from "./house.js";

const LIMITS = { minBet: DOLLAR, maxBet: 50n * DOLLAR };
const TIME = 1_797_535_200;
/** A moment well inside the round of TIME. */
const T0 = (TIME - 200) * 1000;
const usd = (dollars: number) => BigInt(dollars) * DOLLAR;
const reading = (balance: number, ledger = 10, seats: Reading["seats"] = [], shares = 0n): Reading => ({ ledger, balance: usd(balance), shares, seats });

let ids = 0;
const press = (bets: Bet[], read: Reading, market: number, side: Side, dollars: number, now: number, time = TIME) =>
  tap(bets, read, LIMITS, { time, market, side, stake: usd(dollars), now, id: `t${(ids += 1)}` });

class MapStore implements Store {
  readonly items = new Map<string, string>();
  get length() {
    return this.items.size;
  }
  key(index: number) {
    return [...this.items.keys()][index] ?? null;
  }
  getItem(key: string) {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.items.set(key, value);
  }
  removeItem(key: string) {
    this.items.delete(key);
  }
}

const kept = (nonce: string, dollars: number, market = 0, extra: Partial<Kept> = {}): Kept => ({
  kind: "bet",
  nonce,
  account: "CPLAYER",
  time: TIME,
  market,
  side: Side.Higher,
  amount: String(usd(dollars)),
  expiration: 124,
  readableUntil: 819,
  hash: null,
  ...extra,
});

test("nothing is signed before the Undo time has passed since the last tap", () => {
  const read = reading(100);
  let { bets } = press([], read, 0, Side.Higher, 10, T0);
  assert.equal(due(bets, T0 + UNDO_MS - 1, true).sign.length, 0);
  // A second tap on the same side adds up and starts the time again.
  bets = press(bets, read, 0, Side.Higher, 5, T0 + 1_000).bets;
  assert.equal(bets.length, 1);
  assert.equal(bets[0]!.amount, usd(15));
  assert.equal(due(bets, T0 + UNDO_MS + 500, true).sign.length, 0);
  const { sign } = due(bets, T0 + 1_000 + UNDO_MS, true);
  assert.equal(sign.length, 1);
  assert.equal(sign[0]!.amount, usd(15));
});

test("Undo gives the amount back, and a bet taken back is never signed", () => {
  const read = reading(100);
  let { bets } = press([], read, 0, Side.Higher, 10, T0);
  assert.equal(available(read, bets), usd(90));
  bets = undo(bets, bets[0]!.id);
  assert.equal(available(read, bets), usd(100));
  assert.equal(due(bets, T0 + 60_000, true).sign.length, 0);
});

test("a signed bet can no longer be undone", () => {
  const read = reading(100);
  let { bets } = press([], read, 0, Side.Higher, 10, T0);
  bets = due(bets, T0 + UNDO_MS, true).bets;
  bets = undo(bets, bets[0]!.id);
  assert.equal(bets[0]!.phase, "sending");
  assert.equal(available(read, bets), usd(90));
});

test("several bets on their way: the balance held back is exact, and one that comes back gives back its own amount", () => {
  const read = reading(100);
  let bets: Bet[] = [];
  bets = press(bets, read, 0, Side.Higher, 10, T0).bets;
  bets = press(bets, read, 1, Side.Lower, 20, T0 + 100).bets;
  bets = press(bets, read, 2, Side.Higher, 5, T0 + 200).bets;
  const signed = due(bets, T0 + 200 + UNDO_MS, true);
  assert.equal(signed.sign.length, 3);
  bets = signed.bets;
  assert.equal(available(read, bets), usd(65));
  const [first, second, third] = signed.sign;
  bets = update(bets, second!.id, { phase: "back", back: "notTaken" });
  assert.equal(available(read, bets), usd(85));
  // In at ledger 12: a reading at ledger 11 does not show it yet, one at 12 does.
  bets = update(bets, first!.id, { phase: "in", inLedger: 12 });
  assert.equal(available(reading(100, 11), bets), usd(85));
  assert.equal(available(reading(90, 12), bets), usd(85));
  assert.equal(available(reading(90, 13), bets), usd(85));
  bets = update(bets, third!.id, { phase: "in", inLedger: 13 });
  assert.equal(available(reading(90, 12), bets), usd(85));
  assert.equal(available(reading(85, 13), bets), usd(85));
});

test("the stake on a button is the chain's, plus what is on its way, never both", () => {
  const seats = [{ time: TIME, higher: [usd(10), 0n, 0n], lower: [0n, 0n, 0n] }];
  let bets: Bet[] = [{ id: "n1", time: TIME, market: 0, side: Side.Higher, amount: usd(5), phase: "in", tappedAt: T0, mine: true, inLedger: 12 }];
  assert.equal(stakeOn(reading(85, 11, seats), bets, TIME, 0, Side.Higher), usd(15));
  const later = [{ time: TIME, higher: [usd(15), 0n, 0n], lower: [0n, 0n, 0n] }];
  assert.equal(stakeOn(reading(85, 12, later), bets, TIME, 0, Side.Higher), usd(15));
  bets = press(bets, reading(85, 12, later), 0, Side.Higher, 1, T0).bets;
  assert.equal(stakeOn(reading(85, 12, later), bets, TIME, 0, Side.Higher), usd(16));
  assert.equal(stakeOn(reading(85, 12, later), bets, TIME, 0, Side.Lower), 0n);
});

test("taps are refused before any call: beyond the balance, past the largest bet, in the round's last seconds", () => {
  const read = reading(30);
  assert.equal(press([], read, 0, Side.Higher, 31, T0).refused, "notEnough");
  let { bets } = press([], read, 0, Side.Higher, 25, T0);
  assert.equal(press(bets, read, 1, Side.Lower, 10, T0).refused, "notEnough");
  const rich = reading(500);
  bets = press([], rich, 0, Side.Higher, 30, T0).bets;
  assert.equal(press(bets, rich, 0, Side.Higher, 25, T0).refused, "max");
  // Once signed, a new bet on the same side is a bet of its own.
  bets = due(bets, T0 + UNDO_MS, true).bets;
  assert.equal(press(bets, rich, 0, Side.Higher, 25, T0 + UNDO_MS).refused, undefined);
  assert.equal(press([], rich, 0, Side.Higher, 10, TIME * 1000 - CLOSING_MS).refused, "closed");
  assert.equal(press([], rich, 0, Side.Higher, 10, TIME * 1000 - CLOSING_MS - 1).refused, undefined);
});

test("while a fate is unknown nothing new is signed: a tap waits, a held bet comes back at the end of its time", () => {
  const read = reading(100);
  let { bets } = press([], read, 0, Side.Higher, 10, T0);
  bets = press(bets, read, 1, Side.Higher, 10, T0 + 1_000).bets;
  bets = due(bets, T0 + UNDO_MS, true).bets;
  const first = bets.find((bet) => bet.market === 0)!;
  bets = update(bets, first.id, { phase: "checking" });
  assert.equal(press(bets, read, 2, Side.Higher, 10, T0 + 1_200).refused, "wait");
  const after = due(bets, T0 + 1_000 + UNDO_MS, true);
  assert.equal(after.sign.length, 0);
  assert.deepEqual(
    after.bets.map((bet) => [bet.market, bet.phase, bet.back]),
    [
      [0, "checking", undefined],
      [1, "back", "checking"],
    ],
  );
  assert.equal(available(read, after.bets), usd(90));
});

test("a bet is never signed into another round: a tab coming back after its round closed gives it back", () => {
  const read = reading(100);
  let { bets } = press([], read, 0, Side.Higher, 10, TIME * 1000 - 10_000);
  assert.equal(bets[0]!.time, TIME);
  // The timer fired late, in a hidden tab: the round closed meanwhile.
  const late = due(bets, TIME * 1000 + 30_000, true);
  assert.equal(late.sign.length, 0);
  assert.equal(late.bets[0]!.back, "closed");
  // A bet waiting for the account, ready after the round closed, comes back too.
  bets = due(bets, TIME * 1000 - 10_000 + UNDO_MS, false).bets;
  assert.equal(bets[0]!.phase, "waiting");
  const ready = due(bets, TIME * 1000 + 1, true);
  assert.equal(ready.sign.length, 0);
  assert.equal(ready.bets[0]!.back, "closed");
  // And while the account is still not ready: its amount is back as the round closes.
  const still = due(bets, TIME * 1000 + 1, false);
  assert.equal(still.bets[0]!.back, "closed");
  assert.equal(available(read, still.bets), usd(100));
  assert.equal(due(bets, TIME * 1000 - 1, false).bets[0]!.phase, "waiting");
});

test("the first bets wait for the account, then are signed in their own round", () => {
  const read = reading(100);
  let { bets } = press([], read, 0, Side.Higher, 10, T0);
  bets = due(bets, T0 + UNDO_MS, false).bets;
  assert.equal(bets[0]!.phase, "waiting");
  assert.equal(available(read, bets), usd(90));
  const ready = due(bets, T0 + 20_000, true);
  assert.equal(ready.sign.length, 1);
  assert.equal(ready.sign[0]!.time, TIME);
});

test("kept bets: one entry each, so two tabs never overwrite each other; memory when storage is refused", () => {
  const store = new MapStore();
  const tabA = new Ledger(store, "nova-bet-testnet-CPLAYER-");
  const tabB = new Ledger(store, "nova-bet-testnet-CPLAYER-");
  tabA.keep(kept("1", 10));
  tabB.keep(kept("2", 20));
  assert.deepEqual(new Ledger(store, "nova-bet-testnet-CPLAYER-").all().map((one) => one.nonce).sort(), ["1", "2"]);
  assert.equal(new Ledger(store, "nova-bet-testnet-COTHER-").all().length, 0);
  tabA.drop("1");
  assert.deepEqual(tabB.all().map((one) => one.nonce), ["2"]);
  store.setItem("nova-bet-testnet-CPLAYER-3", "{not json");
  store.setItem("nova-bet-testnet-CPLAYER-4", JSON.stringify({ ...kept("4", 1), amount: "-5" }));
  assert.deepEqual(tabB.all().map((one) => one.nonce), ["2"]);
  const refusing: Store = {
    length: 0,
    key: () => null,
    getItem: () => null,
    setItem: () => {
      throw new Error("QuotaExceededError");
    },
    removeItem: () => undefined,
  };
  const memory = new Ledger(refusing, "p-");
  memory.keep(kept("9", 10));
  assert.deepEqual(memory.all().map((one) => one.nonce), ["9"]);
});

test("a kept bet found on loading is watched only, held back, and blocks new bets until known", () => {
  const read = reading(100);
  let bets = resume([], [kept("7", 10), kept("8", 5, 0, { kind: "deposit", time: 0 })], T0);
  assert.equal(bets.length, 2);
  assert.deepEqual([bets[0]!.phase, bets[0]!.mine], ["checking", false]);
  assert.deepEqual([bets[1]!.phase, bets[1]!.market], ["checking", -1]);
  assert.ok(blocked(bets));
  assert.equal(available(read, bets), usd(85));
  assert.equal(press(bets, read, 1, Side.Lower, 10, T0).refused, "wait");
  // Found again later: not doubled.
  assert.equal(resume(bets, [kept("7", 10), kept("8", 5, 0, { kind: "deposit", time: 0 })], T0).length, 2);
});

test("a deposit of unknown fate in this page blocks new bets and holds its dollars back at once", () => {
  const ledger = new Ledger(new MapStore(), "nova-bet-testnet-CPLAYER-");
  let heard = 0;
  ledger.watch(() => (heard += 1));
  const read = reading(100);
  // Sent by this page: followed by its sender, not watched.
  ledger.send("d1");
  ledger.keep(kept("d1", 30, 0, { kind: "deposit", time: 0 }));
  assert.equal(heard, 2);
  assert.equal(resume([], ledger.found(), T0).length, 0);
  // Its answer lost: still kept, and no longer sent. The page that wrote it hears it, with no storage event.
  ledger.sent("d1");
  assert.equal(heard, 3);
  const bets = resume([], ledger.found(), T0);
  assert.deepEqual(bets.map((bet) => [bet.phase, bet.market, bet.mine]), [["checking", -1, false]]);
  assert.ok(blocked(bets));
  assert.equal(available(read, bets), usd(70));
  assert.equal(press(bets, read, 0, Side.Higher, 10, T0).refused, "wait");
  // A withdrawal of unknown fate blocks too; its shares are not dollars, so nothing more is held back.
  ledger.keep(kept("w1", 5, 0, { kind: "withdraw", time: 0 }));
  const both = resume(bets, ledger.found(), T0);
  assert.equal(both.length, 2);
  assert.equal(available(read, both), usd(70));
  ledger.drop("d1");
  assert.equal(heard, 5);
});

test("a deposit holds its dollars back from its confirming tap until a reading shows it, and gives them back if not taken", () => {
  const ask$ = (bets: Bet[], read: Reading, id: string, dollars: number) => ask(bets, read, { id, kind: "deposit", amount: usd(dollars), now: T0 });
  // Held at the tap, before anything is signed: a bet larger than what is left is refused, a smaller one is not.
  let bets = ask$([], reading(100), "r1", 30).bets;
  assert.deepEqual(bets.map((bet) => [bet.phase, bet.market, bet.mine]), [["sending", -1, true]]);
  assert.equal(available(reading(100), bets), usd(70));
  assert.ok(!blocked(bets));
  assert.equal(press(bets, reading(100), 0, Side.Higher, 80, T0).refused, "notEnough");
  assert.equal(press(bets, reading(100), 0, Side.Higher, 10, T0).refused, undefined);
  // One request at a time.
  assert.equal(ask$(bets, reading(100), "r2", 5).refused, "busy");
  // Signed: its id becomes its nonce, and the kept record of its sending is never taken up a second time.
  bets = update(bets, "r1", { id: "d1" });
  assert.equal(resume(bets, [kept("d1", 30, 0, { kind: "deposit", time: 0 })], T0).length, 1);
  // Taken at ledger 40: held back until a reading of ledger 40 or later shows it. Never counted twice, never released early.
  bets = update(bets, "d1", { phase: "in", inLedger: 40 });
  for (const read of [reading(100, 38), reading(100, 39), reading(70, 40), reading(70, 41)]) {
    assert.equal(available(read, bets), usd(70));
  }
  assert.equal(ask$(bets, reading(100, 39), "r3", 5).refused, "busy");
  assert.equal(prune(bets, reading(70, 40)).length, 0);
  // Not signed, or known not taken: its dollars are back at once.
  let back = ask$([], reading(70, 41), "r4", 25).bets;
  assert.equal(available(reading(70, 41), back), usd(45));
  back = update(back, "r4", { phase: "back", back: "notTaken" });
  assert.equal(available(reading(70, 41), back), usd(70));
  // Its fate unknown: still held back, and nothing new is signed or asked.
  const lost = update(ask$([], reading(70, 41), "r5", 20).bets, "r5", { phase: "checking" });
  assert.ok(blocked(lost));
  assert.equal(available(reading(70, 41), lost), usd(50));
  assert.equal(ask$(lost, reading(70, 41), "r6", 5).refused, "wait");
});

test("a request cannot take what a bet already uses, nor ask while a bet is on its way; a withdrawal holds its shares", () => {
  // A bet taken at ledger 12, not yet in the reading of ledger 10: its dollars are spent.
  const taken: Bet = { id: "b1", time: TIME, market: 0, side: Side.Higher, amount: usd(60), phase: "in", inLedger: 12, tappedAt: T0, mine: true };
  const deposit = (bets: Bet[], dollars: number) => ask(bets, reading(100), { id: "r", kind: "deposit", amount: usd(dollars), now: T0 });
  assert.equal(deposit([taken], 50).refused, "notEnough");
  assert.equal(deposit([taken], 40).refused, undefined);
  // A bet held in its Undo time, or sending: the request waits for it.
  for (const phase of ["held", "sending", "opening"] as const) assert.equal(deposit([{ ...taken, phase }], 10).refused, "busy");
  // Shares: what a withdrawal on its way asks for is not offered again until a reading shows it.
  const withdraw = (bets: Bet[], read: Reading, shares: bigint) => ask(bets, read, { id: "w", kind: "withdraw", amount: shares, now: T0 });
  const before = reading(100, 10, [], 1_000n);
  assert.equal(withdraw([], before, 1_001n).refused, "notEnough");
  let bets = withdraw([], before, 600n).bets;
  assert.equal(availableShares(before, bets), 400n);
  assert.equal(available(before, bets), usd(100));
  bets = update(bets, "w", { phase: "in", inLedger: 11 });
  assert.equal(availableShares(before, bets), 400n);
  assert.equal(availableShares(reading(100, 11, [], 400n), bets), 400n);
  // A withdrawal found kept holds its shares too.
  const found = resume([], [kept("w2", 0, 0, { kind: "withdraw", time: 0, amount: "300" })], T0);
  assert.equal(availableShares(before, found), 700n);
});

test("a reading never goes back in time: an older answer is dropped, another account starts afresh", () => {
  // The bet went in at ledger 12, and the read at 12 shows it taken: the page forgets it.
  const bet: Bet = { id: "n1", time: TIME, market: 0, side: Side.Higher, amount: usd(10), phase: "in", inLedger: 12, tappedAt: T0, mine: true };
  const newer = reading(90, 12, [{ time: TIME, higher: [usd(10), 0n, 0n], lower: [0n, 0n, 0n] }]);
  const held: Stamp = { account: "CPLAYER", state: 12, reading: 12 };
  const bets = prune([bet], newer);
  assert.equal(bets.length, 0);
  assert.equal(available(newer, bets), usd(90));
  // An answer read at 11 arrives afterwards (two reads overlapped, or a node lagged). Applied, it would give the
  // stake back as if never taken:
  assert.equal(available(reading(100, 11), bets), usd(100));
  // So it is dropped, whole.
  assert.equal(fresh(held, { account: "CPLAYER", state: 11, reading: 11 }, "CPLAYER"), false);
  assert.equal(fresh(held, { account: "CPLAYER", state: 11, reading: 13 }, "CPLAYER"), false);
  assert.equal(fresh(held, { account: "CPLAYER", state: 13, reading: 11 }, "CPLAYER"), false);
  assert.equal(fresh(held, { account: "CPLAYER", state: 12, reading: 12 }, "CPLAYER"), true);
  assert.equal(fresh(held, { account: "CPLAYER", state: 13, reading: 13 }, "CPLAYER"), true);
  // A read made for an account the page no longer shows is dropped; the page's new account starts afresh.
  assert.equal(fresh(held, { account: "CPLAYER", state: 13, reading: 13 }, "COTHER"), false);
  assert.equal(fresh(held, { account: "COTHER", state: 13, reading: 5 }, "COTHER"), true);
  assert.equal(fresh(null, { account: null, state: 1, reading: 0 }, null), true);
});

test("a kept bet's fate from its nonce's record", () => {
  const one = kept("7", 10);
  assert.deepEqual(judge(one, { spent: true, ledger: 130, usedAt: 118 }), { fate: "in", ledger: 118 });
  assert.deepEqual(judge(one, { spent: false, ledger: 124 }), { fate: "pending" });
  assert.deepEqual(judge(one, { spent: false, ledger: 125 }), { fate: "notTaken" });
  assert.deepEqual(judge(one, { spent: false, ledger: 820 }), { fate: "unread", ledger: 124 });
});

test("two tabs tapping at once: two real bets, and each tab's balance counts both, once", () => {
  const store = new MapStore();
  const prefix = "nova-bet-testnet-CPLAYER-";
  const before = reading(100, 10);
  // Each taps before seeing the other's bet.
  let tabA = due(press([], before, 0, Side.Higher, 10, T0).bets, T0 + UNDO_MS, true);
  let tabB = due(press([], before, 1, Side.Lower, 20, T0).bets, T0 + UNDO_MS, true);
  let a = update(tabA.bets, tabA.sign[0]!.id, { id: "na" });
  let b = update(tabB.bets, tabB.sign[0]!.id, { id: "nb" });
  new Ledger(store, prefix).keep(kept("na", 10, 0));
  new Ledger(store, prefix).keep(kept("nb", 20, 1, { side: Side.Lower }));
  // Each then reads the other's entry.
  a = resume(a, new Ledger(store, prefix).all(), T0);
  b = resume(b, new Ledger(store, prefix).all(), T0);
  assert.equal(available(before, a), usd(70));
  assert.equal(available(before, b), usd(70));
  // Both go in, at ledgers 12 and 13; each tab learns it its own way.
  a = update(update(a, "na", { phase: "in", inLedger: 12 }), "nb", { phase: "in", inLedger: 13 });
  b = update(update(b, "nb", { phase: "in", inLedger: 13 }), "na", { phase: "in", inLedger: 12 });
  for (const tab of [a, b]) {
    assert.equal(available(reading(90, 12), tab), usd(70));
    assert.equal(available(reading(70, 13), tab), usd(70));
  }
});

/**
 * A reload at each step of a bet, then a new tap. A fake chain holds the nonces: a signed bet may go in until its
 * expiration. The rule checked: a new bet is signed only once every earlier one is known, and an earlier one that went
 * in is on screen as "in" when that happens. So the stake never goes in twice unseen.
 */
test("a reload at each step, then a new tap: the first bet is shown before a second is signed", () => {
  type Step = "held" | "sentNoHash" | "sentWithHash" | "failed" | "expired";
  for (const step of ["held", "sentNoHash", "sentWithHash", "failed", "expired"] as Step[]) {
    for (const lands of [true, false]) {
      const store = new MapStore();
      const prefix = "nova-bet-testnet-CPLAYER-";
      const chain = { ledger: 100, used: new Map<string, number>() };
      const read = reading(100, chain.ledger);

      // The first page: a tap, and as far as `step`.
      let page = press([], read, 0, Side.Higher, 10, T0).bets;
      if (step !== "held") {
        due(page, T0 + UNDO_MS, true);
        // Kept before the first sending.
        new Ledger(store, prefix).keep(kept("n1", 10, 0, { hash: step === "sentWithHash" ? "h1" : null, expiration: 124 }));
        // The bet goes in later, or never: after the reload, out of the first page's sight.
        if (lands && step !== "failed") chain.used.set("n1", step === "expired" ? 120 : 103);
      }
      if (step === "expired") chain.ledger = 130;

      // Reload: a new page, with nothing but the storage.
      page = resume([], new Ledger(store, prefix).all(), T0 + 5_000);
      const signedBefore = page.length;
      for (let ledger = chain.ledger; ; ledger += 1) {
        chain.ledger = ledger;
        const attempt = press(page, reading(100, ledger), 1, Side.Higher, 10, T0 + 6_000);
        if (!attempt.refused) {
          // The new tap is accepted: every earlier bet is known, and one that went in is on screen.
          for (const earlier of page) assert.notEqual(earlier.phase, "checking", `${step}/${lands}`);
          if (lands && step !== "held" && step !== "failed") {
            assert.ok(page.some((bet) => bet.id === "n1" && bet.phase === "in"), `${step}/${lands}: went in unseen`);
          }
          break;
        }
        assert.equal(attempt.refused, "wait");
        // The page watches each kept bet by its nonce.
        for (const one of new Ledger(store, prefix).all()) {
          const usedAt = chain.used.get(one.nonce);
          const fate = judge(one, { spent: usedAt !== undefined && usedAt <= ledger, ledger, usedAt });
          if (fate.fate === "pending") continue;
          page = update(page, one.nonce, fate.fate === "in" ? { phase: "in", inLedger: fate.ledger } : { phase: "back", back: "notTaken" });
          new Ledger(store, prefix).drop(one.nonce);
        }
        assert.ok(ledger < 200, `${step}/${lands}: never known`);
      }
      assert.equal(signedBefore, step === "held" ? 0 : 1);
    }
  }
});

/**
 * Rule 7, the two windows of 18 Dec 2026: one window sends a $10 bet, the other finds it in the browser and watches it.
 * A reading that already holds the stake came before the bet's fate: the other window showed $94 and "$20, checking"
 * for 1.3 s. With the fate read after the reading, at a ledger at or after its own, the stake is counted once.
 */
test("a reading that holds a bet on its way counts it once, in the window that sent it and in the other", () => {
  const seats = (dollars: number) => [{ time: TIME, higher: [usd(dollars), 0n, 0n], lower: [0n, 0n, 0n] }];
  const before = reading(114, 20);
  // The sender: signed, its nonce known, on its way. The other window: found in the browser, watched.
  const sender = update(due(press([], before, 0, Side.Higher, 10, T0).bets, T0 + UNDO_MS, true).bets, "t" + ids, { id: "501" });
  const other = resume([], [kept("501", 10)], T0);
  assert.deepEqual(openFates(sender), ["501"]);
  assert.deepEqual(openFates(other), ["501"]);
  for (const page of [sender, other]) {
    // Before it goes in: the chain's $114, less the $10 on its way.
    assert.equal(available(before, page), usd(104));
    // It went in at ledger 22. A reading at 23 holds it; its fate read at 23 says so: counted once.
    const holds: Reading = { ...reading(104, 23, seats(10)), went: wentFrom({ ledger: 23, used: new Map([["501", 22]]) }, 23, [])! };
    assert.equal(available(holds, page), usd(104));
    assert.equal(stakeOn(holds, page, TIME, 0, Side.Higher), usd(10));
    // The same reading without its fates: the double count this rule removes.
    assert.equal(available(reading(104, 23, seats(10)), page), usd(94));
    assert.equal(stakeOn(reading(104, 23, seats(10)), page, TIME, 0, Side.Higher), usd(20));
    // A reading made before it went in, its fate read later: the reading does not hold it, held back once.
    const early: Reading = { ...reading(114, 21), went: wentFrom({ ledger: 23, used: new Map([["501", 22]]) }, 21, [])! };
    assert.equal(available(early, page), usd(104));
    assert.equal(stakeOn(early, page, TIME, 0, Side.Higher), usd(10));
    // Once a reading shows it, its story is over for the screen, and nothing blocks a new tap any more.
    assert.equal(prune(page, holds).length, 0);
  }
});

test("a fate read at an earlier ledger than the reading decides nothing; absent, the call is not in the reading", () => {
  assert.equal(wentFrom({ ledger: 22, used: new Map([["501", 20]]) }, 23, []), null);
  const page = resume([], [kept("501", 10)], T0);
  // Read at 25, absent: not in yet (its signature runs to 124). Held back, once.
  const absent: Reading = { ...reading(114, 25), went: wentFrom({ ledger: 25, used: new Map() }, 25, [kept("501", 10)])! };
  assert.equal(available(absent, page), usd(104));
  // Read past the time a used nonce is surely kept, absent: it cannot be told, and from its expiration the chain's
  // balance tells, as `judge` says. Not held back on top of a reading made after its expiration.
  const late = wentFrom({ ledger: 820, used: new Map() }, 820, [kept("501", 10)])!;
  assert.equal(late.get("501"), 124);
  assert.equal(available({ ...reading(104, 820), went: late }, page), usd(104));
});

test("two bets of one side on their way, one in the reading and one not: each counted once", () => {
  let page = resume([], [kept("601", 10), kept("602", 10)], T0);
  const seats = [{ time: TIME, higher: [usd(10), 0n, 0n], lower: [0n, 0n, 0n] }];
  const went = wentFrom({ ledger: 31, used: new Map([["601", 28], ["602", 31]]) }, 30, [])!;
  const read: Reading = { ...reading(90, 30, seats), went };
  assert.equal(available(read, page), usd(80));
  assert.equal(stakeOn(read, page, TIME, 0, Side.Higher), usd(20));
  // The round's total, read at another ledger (31) than the account (30): it already holds both.
  assert.equal(unseen(page.find((bet) => bet.id === "602")!, { ledger: 31, went }), false);
  assert.equal(unseen(page.find((bet) => bet.id === "602")!, read), true);
  page = prune(page, read);
  assert.deepEqual(page.map((bet) => bet.id), ["602"]);
});

test("a deposit on its way is held back once, and a reading that holds it ends its wait", () => {
  const before = reading(100, 40);
  let page = ask([], before, { id: "ask-1", kind: "deposit", amount: usd(30), now: T0 }).bets;
  page = update(page, "ask-1", { id: "701" });
  assert.equal(available(before, page), usd(70));
  assert.equal(onItsWay(page, before), true);
  const holds: Reading = { ...reading(70, 42), went: wentFrom({ ledger: 42, used: new Map([["701", 41]]) }, 42, [])! };
  assert.equal(available(holds, page), usd(70));
  assert.equal(onItsWay(page, holds), false);
});

test("an account has nothing left only when all of it was read and nothing can come back", () => {
  const none = (read: Reading | null, requests: number | null = 0, page: Bet[] = []) => nothingLeft(read, requests, page, LIMITS.minBet);
  const seat = [{ time: TIME, higher: [usd(10), 0n, 0n], lower: [0n, 0n, 0n] }];
  assert.equal(none(reading(0)), true);
  // Below the smallest bet is as stuck as nothing; the smallest bet itself is not.
  assert.equal(none({ ...reading(0), balance: LIMITS.minBet - DOLLAR / 100n }), true);
  assert.equal(none({ ...reading(0), balance: LIMITS.minBet }), false);
  // Not read: the account's view, or its requests.
  assert.equal(none(null), false);
  assert.equal(none(reading(0), null), false);
  // Something can come back: a seat open, shares in the house, a deposit or a withdrawal waiting.
  assert.equal(none(reading(0, 10, seat)), false);
  assert.equal(none(reading(0, 10, [], 1n)), false);
  assert.equal(none(reading(0), 1), false);

  // A whole balance bet: held, then on its way, then in the reading as a seat, then paid nothing back.
  let page = press([], reading(10), 0, Side.Higher, 10, T0).bets;
  assert.equal(none(reading(0), 0, page), false);
  page = due(page, T0 + UNDO_MS, true).bets;
  const id = page[0]!.id;
  assert.equal(page[0]!.phase, "sending");
  assert.equal(none(reading(0), 0, page), false);
  page = update(page, id, { phase: "in", inLedger: 12 });
  // Taken at ledger 12, not yet in a reading of ledger 11: its stake may still show as a seat.
  assert.equal(none(reading(0, 11), 0, page), false);
  assert.equal(none(reading(0, 12, seat), 0, page), false);
  assert.equal(none(reading(0, 20), 0, page), true);
  // A bet that came back gives its amount back: the reading then shows it, and a bet back holds nothing.
  assert.equal(none(reading(0, 20), 0, [{ ...page[0]!, phase: "back", back: "notTaken" }]), true);
  // A call found from another tab, of unknown fate: it may come back.
  const found = resume([], [kept("801", 5)], T0);
  assert.equal(none(reading(0, 20), 0, found), false);
});

test("eight dollars and a ten dollar stake: the tap is refused, but the account is not out of dollars", () => {
  const read = reading(8);
  assert.equal(press([], read, 0, Side.Higher, 10, T0).refused, "notEnough");
  assert.equal(nothingLeft(read, 0, [], LIMITS.minBet), false);
  assert.equal(press([], read, 0, Side.Higher, 8, T0).refused, undefined);
});

test("a side that cannot take the smallest bet refuses the tap before anything is held, so no tray and no signature", () => {
  // Filled to $428.50 in cents: half a cent of room is left, never 0.
  const halfCent = DOLLAR / 200n;
  const tapped = (dollars: number, room: bigint, bets: Bet[] = []) =>
    tap(bets, reading(100), LIMITS, { time: TIME, market: 1, side: Side.Higher, stake: usd(dollars), now: T0, id: `r${(ids += 1)}`, room });
  assert.deepEqual(tapped(5, halfCent), { bets: [], refused: "full" });
  // A room above the smallest bet but under the stake: refused the same way, nothing held.
  assert.deepEqual(tapped(5, usd(3) + DOLLAR / 2n), { bets: [], refused: "full" });
  // A second tap on a held bet counts what is held: $5 held, $5 more, $8 of room.
  const held = tapped(5, usd(8)).bets;
  assert.equal(held.length, 1);
  assert.deepEqual(tapped(5, usd(8), held), { bets: held, refused: "full" });
  // Room enough: the tap holds its bet. A room not read yet decides nothing.
  assert.equal(tapped(5, usd(5)).bets[0]?.phase, "held");
  assert.equal(press([], reading(100), 1, Side.Higher, 5, T0).bets[0]?.phase, "held");
});

test("a bet whose round closed while the account opened is offered again only if the player has not bet again", () => {
  const OPEN = TIME + 300;
  const missed: Bet = { id: "m", time: TIME, market: 1, side: Side.Higher, amount: usd(5), phase: "back", back: "closed", tappedAt: T0, mine: true };
  // Nothing in the open round yet: the offer stands.
  assert.deepEqual(offeredAgain([missed], [missed], reading(100), OPEN), [missed]);
  // The player tapped again in the open round, and that bet went in: a press would bet $5 more.
  const again: Bet = { ...missed, id: "n", time: OPEN, phase: "in", back: undefined, inLedger: 12 };
  assert.deepEqual(offeredAgain([missed], [missed, again], reading(100), OPEN), []);
  // Still held or on its way: the same.
  assert.deepEqual(offeredAgain([missed], [missed, { ...again, phase: "held" }], reading(100), OPEN), []);
  assert.deepEqual(offeredAgain([missed], [missed, { ...again, phase: "sending" }], reading(100), OPEN), []);
  // The page lost that bet (a reload) but the reading shows a stake in the open round.
  const seat = { time: OPEN, higher: [0n, usd(5), 0n, 0n, 0n], lower: [0n, 0n, 0n, 0n, 0n] };
  assert.deepEqual(offeredAgain([missed], [missed], reading(95, 12, [seat]), OPEN), []);
  // A bet undone in the open round leaves the offer.
  assert.deepEqual(offeredAgain([missed], [missed, { ...again, phase: "back", back: "undone" }], reading(100), OPEN), [missed]);
});

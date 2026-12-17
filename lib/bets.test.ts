/**
 * The rules of a page's bets, from the tap to their fate: a money path, since a tap now bets.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  available,
  type Bet,
  blocked,
  CLOSING_MS,
  due,
  fresh,
  judge,
  type Kept,
  Ledger,
  prune,
  type Reading,
  resume,
  type Stamp,
  stakeOn,
  type Store,
  tap,
  UNDO_MS,
  undo,
  update,
} from "./bets.js";
import { DOLLAR, Side } from "./house.js";

const LIMITS = { minBet: DOLLAR, maxBet: 50n * DOLLAR };
const TIME = 1_797_535_200;
/** A moment well inside the round of TIME. */
const T0 = (TIME - 200) * 1000;
const usd = (dollars: number) => BigInt(dollars) * DOLLAR;
const reading = (balance: number, ledger = 10, seats: Reading["seats"] = []): Reading => ({ ledger, balance: usd(balance), seats });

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
        const { sign } = due(page, T0 + UNDO_MS, true);
        // Kept before the first sending.
        new Ledger(store, prefix).keep(kept("n1", 10, 0, { hash: step === "sentWithHash" ? "h1" : null, expiration: 124 }));
        // The bet goes in later, or never: after the reload, out of the first page's sight.
        if (lands && step !== "failed") chain.used.set("n1", step === "expired" ? 120 : 103);
        void sign;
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

/**
 * The resend rule decides whether a stake goes in once or not at all: a money path, so it has its own tests.
 * A fake chain plays the network's part. Like the real one, it lets a signed entry through once at most: its nonce
 * is used up by the first transaction that goes through, and a transaction that fails leaves it unused. The nonce
 * stays on record until the later of the entry's expiration and `kept` ledgers after its use, as on Stellar.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CHECKS,
  type Check,
  type Confirmed,
  deliver,
  type Landing,
  PASSING_LEDGERS,
  readRelayAnswer,
  TOO_MANY_ACCOUNTS,
  RESENDS,
  type Sent,
  type Way,
} from "./deliver.js";

const ROUND_NOT_OPEN = 2;
const SIDE_FULL = 5;

/** What one sending does. */
type Step =
  | "ok" // taken and through at once
  | "trap" // taken, then fails: another account took the seat
  | "trapClosed" // taken, fails, and the round closes meanwhile
  | "late" // taken, no answer in time, through two ledgers later
  | "lateTrap" // taken, no answer in time, fails two ledgers later
  | "never" // taken, never included
  | "lostLands" // the answer is lost; the transaction goes through two ledgers later
  | "lostNever" // the answer is lost; nothing was sent
  | "notYet" // refused before sending: the round is not open on the chain yet
  | "full" // refused before sending: the side is full
  | "twin" // ours fails, but a twin of it that we hold no hash for, sent by the relay's fallback, goes through
  | "trapBlind" // taken, fails, then the chain cannot be simulated for a while
  | "trapBlip" // taken, fails, then one simulation cannot be read
  | "trapBlindTwin" // as trapBlind, while a twin we hold no hash for goes through two ledgers later
  | "lostLast"; // the answer is lost; the transaction goes through in the entry's very last ledger

interface Tx {
  hash: string;
  state: "pending" | "success" | "failed";
  /** When it is decided: at its confirmation, at a later ledger, or never. */
  decided: "now" | number | "never";
  traps: boolean;
  closes: boolean;
}

const SIGNED_AT = 100;

class FakeChain implements Way {
  now = SIGNED_AT;
  nonceUsed = false;
  usedAt = 0;
  /** Simulations that will fail to be read. */
  blind = 0;
  successes = 0;
  sendings = 0;
  closed = false;
  resends: (string | null)[] = [];
  /** Sendings made after the call's fate was said unknown. */
  sentWhileWatched = 0;
  watched = false;
  readonly txs: Tx[] = [];

  constructor(
    private readonly steps: Step[],
    readonly expiration = 112,
    /** The network's shortest life of a temporary entry. */
    readonly kept = 720,
    /** Ledgers that close during one pause: more than one when the page reads the chain slowly. */
    private readonly stride = 1,
  ) {}

  /** A transaction goes through only if its round is open and its entry unused and still valid. */
  private apply(tx: Tx) {
    if (tx.traps || this.closed || this.nonceUsed || this.now > this.expiration) tx.state = "failed";
    else {
      tx.state = "success";
      this.nonceUsed = true;
      this.usedAt = this.now;
      this.successes += 1;
    }
    if (tx.closes) this.closed = true;
  }

  private add(traps: boolean, decided: Tx["decided"], closes = false): Tx {
    const tx: Tx = { hash: `h${this.txs.length + 1}`, state: "pending", decided, traps, closes };
    this.txs.push(tx);
    return tx;
  }

  async send(): Promise<Sent> {
    // The rule's core: nothing is sent while an earlier transaction can still go through.
    const live = this.txs.filter((tx) => tx.state === "pending" && this.now <= this.expiration);
    assert.equal(live.length, 0, "sent while an earlier transaction could still go through");
    if (this.watched) this.sentWhileWatched += 1;
    this.sendings += 1;
    const step = this.steps.shift() ?? "ok";
    switch (step) {
      case "ok":
        return { kind: "taken", hash: this.add(false, "now").hash };
      case "trap":
        return { kind: "taken", hash: this.add(true, "now").hash };
      case "trapClosed":
        return { kind: "taken", hash: this.add(true, "now", true).hash };
      case "late":
        return { kind: "taken", hash: this.add(false, this.now + 2).hash };
      case "lateTrap":
        return { kind: "taken", hash: this.add(true, this.now + 2).hash };
      case "never":
        return { kind: "taken", hash: this.add(false, "never").hash };
      case "lostLands":
        this.add(false, this.now + 2);
        return { kind: "unknown", detail: "connection lost" };
      case "lostNever":
        return { kind: "unknown", detail: "connection lost" };
      case "notYet":
        return { kind: "refused", code: ROUND_NOT_OPEN, detail: "not open yet" };
      case "full":
        return { kind: "refused", code: SIDE_FULL, detail: "side full" };
      case "twin": {
        this.apply(this.add(false, "now"));
        return { kind: "taken", hash: this.add(true, "now").hash };
      }
      case "trapBlind":
        this.blind = CHECKS;
        return { kind: "taken", hash: this.add(true, "now").hash };
      case "trapBlindTwin":
        this.blind = CHECKS;
        this.add(false, this.now + 2);
        return { kind: "taken", hash: this.add(true, "now").hash };
      case "trapBlip":
        this.blind = 1;
        return { kind: "taken", hash: this.add(true, "now").hash };
      case "lostLast":
        this.add(false, this.expiration);
        return { kind: "unknown", detail: "connection lost" };
    }
  }

  async confirm(hash: string): Promise<Confirmed> {
    const tx = this.txs.find((one) => one.hash === hash)!;
    if (tx.decided !== "now") return "timeout";
    this.apply(tx);
    return tx.state === "success" ? "success" : "failed";
  }

  async landing(hash: string): Promise<Landing> {
    const tx = this.txs.find((one) => one.hash === hash)!;
    return tx.state === "pending" ? "pending" : tx.state;
  }

  async check(): Promise<Check> {
    if (this.blind > 0) {
      this.blind -= 1;
      return { kind: "other", detail: "the RPC did not answer" };
    }
    // As in the contract, the round is checked before the signature.
    if (this.closed) return { kind: "refused", code: ROUND_NOT_OPEN };
    if (this.nonceUsed) return { kind: "used" };
    if (this.now > this.expiration) return { kind: "other", detail: "signature expired" };
    return { kind: "runs" };
  }

  /** The nonce's record, as getLedgerEntries reads it. */
  async spent() {
    const recordUntil = Math.max(this.expiration, this.usedAt + this.kept - 1);
    return { spent: this.nonceUsed && this.now <= recordUntil, ledger: this.now };
  }

  async pause() {
    for (let step = 0; step < this.stride; step += 1) {
      this.now += 1;
      for (const tx of this.txs) {
        if (tx.state === "pending" && typeof tx.decided === "number" && tx.decided <= this.now) this.apply(tx);
      }
    }
  }

  onResend(failed: string | null) {
    this.resends.push(failed);
  }

  onWatch() {
    this.watched = true;
  }
}

const run = async (steps: Step[], passing = false, kept = 720, stride = 1) => {
  const chain = new FakeChain([...steps], 112, kept, stride);
  const result = await deliver(chain, {
    expiration: chain.expiration,
    readableUntil: SIGNED_AT + kept - 1,
    passing: (code) => passing && code === ROUND_NOT_OPEN,
  });
  return { result, chain };
};

test("a call that goes through at once is sent once", async () => {
  const { result, chain } = await run(["ok"]);
  assert.deepEqual(result, { placed: true, hash: "h1", sends: 1 });
  assert.equal(chain.successes, 1);
});

test("a failed transaction is sent again with the same entry, and goes through once", async () => {
  const { result, chain } = await run(["trap", "ok"]);
  assert.deepEqual(result, { placed: true, hash: "h2", sends: 2 });
  assert.deepEqual(chain.resends, ["h1"]);
  assert.equal(chain.successes, 1);
});

test(`it is sent again at most ${RESENDS} times`, async () => {
  const { result, chain } = await run(["trap", "trap", "trap", "ok"]);
  assert.equal(result.placed, false);
  assert.equal(result.sends, 1 + RESENDS);
  assert.equal(!result.placed && result.reason, "failed");
  assert.equal(chain.successes, 0);
});

test("a failure followed by a closed round is a refusal, not sent again", async () => {
  const { result, chain } = await run(["trapClosed", "ok"]);
  assert.equal(result.placed, false);
  assert.equal(!result.placed && result.code, ROUND_NOT_OPEN);
  assert.equal(chain.sendings, 1);
  assert.equal(chain.successes, 0);
});

test("no answer in time: never sent again, and placed when it lands late", async () => {
  const { result, chain } = await run(["late", "ok"]);
  assert.deepEqual(result, { placed: true, hash: "h1", sends: 1 });
  assert.equal(chain.sendings, 1);
  assert.equal(chain.successes, 1);
});

test("no answer in time, failing late: then sent again", async () => {
  const { result, chain } = await run(["lateTrap", "ok"]);
  assert.deepEqual(result, { placed: true, hash: "h2", sends: 2 });
  assert.equal(chain.successes, 1);
});

test("no answer in time and never included: not sent again, nothing taken once the entry expired", async () => {
  const { result, chain } = await run(["never", "ok"]);
  assert.equal(result.placed, false);
  assert.equal(!result.placed && result.reason, "lapsed");
  assert.equal(chain.sendings, 1);
  assert.ok(chain.now > chain.expiration);
  assert.equal(chain.successes, 0);
});

test("a lost answer whose transaction went through is placed, without a hash", async () => {
  const { result, chain } = await run(["lostLands", "ok"]);
  assert.deepEqual(result, { placed: true, hash: null, sends: 1 });
  assert.equal(chain.successes, 1);
});

test("a lost answer that never lands is not sent again, and nothing taken once its entry expired unused", async () => {
  const { result, chain } = await run(["lostNever", "ok"]);
  assert.equal(result.placed, false);
  assert.equal(!result.placed && result.reason, "lapsed");
  assert.equal(chain.sendings, 1);
  assert.ok(chain.now > chain.expiration);
  assert.equal(chain.successes, 0);
});

test("a lost answer whose transaction goes through in the entry's very last ledger is placed", async () => {
  const { result, chain } = await run(["lostLast", "ok"]);
  assert.deepEqual(result, { placed: true, hash: null, sends: 1 });
  assert.equal(chain.successes, 1);
});

test("the same, read slowly: the ledger after the last is already closed at the next reading", async () => {
  // Read at 105, 110, 115: the last ledger, 112, is never read on its own.
  const { result, chain } = await run(["lostLast", "ok"], false, 720, 5);
  assert.deepEqual(result, { placed: true, hash: null, sends: 1 });
  assert.ok(chain.now > chain.expiration);
  assert.equal(chain.successes, 1);
});

test("an absent record read after the network may have dropped it proves nothing: unknown", async () => {
  // The network keeps a used nonce 3 ledgers past its use: from ledger 103 on, an absence no longer proves anything.
  const { result, chain } = await run(["lostNever", "ok"], false, 4);
  assert.equal(result.placed, false);
  assert.equal(!result.placed && result.reason, "unknown");
  assert.equal(chain.sendings, 1);
});

test("a failure the chain cannot simulate afterwards is not sent again, and read until known", async () => {
  const { result, chain } = await run(["trapBlind", "ok"]);
  assert.equal(result.placed, false);
  assert.equal(!result.placed && result.reason, "lapsed");
  assert.equal(chain.sendings, 1);
  assert.ok(chain.now > chain.expiration);
  assert.equal(chain.successes, 0);
});

test("the same, while a twin of it lands later: placed, never said not taken", async () => {
  const { result, chain } = await run(["trapBlindTwin", "ok"]);
  assert.deepEqual(result, { placed: true, hash: null, sends: 1 });
  assert.equal(chain.successes, 1);
});

test("the page is told when a fate becomes unknown, and nothing is sent after that", async () => {
  for (const step of ["late", "never", "lostLands", "lostNever", "trapBlind", "lostLast"] as Step[]) {
    const { chain } = await run([step, "ok", "ok"]);
    assert.equal(chain.watched, true, step);
    assert.equal(chain.sentWhileWatched, 0, step);
  }
  const { chain } = await run(["trap", "ok"]);
  assert.equal(chain.watched, false);
});

test("a failure followed by one unreadable simulation is checked again, then sent again", async () => {
  const { result, chain } = await run(["trapBlip", "ok"]);
  assert.deepEqual(result, { placed: true, hash: "h2", sends: 2 });
  assert.equal(chain.successes, 1);
});

test("a failure whose entry another transaction used up is placed, and not sent again", async () => {
  const { result, chain } = await run(["twin", "ok"]);
  assert.deepEqual(result, { placed: true, hash: null, sends: 1 });
  assert.equal(chain.successes, 1);
});

test("a round not open yet on the chain is tried again after a ledger", async () => {
  const { result, chain } = await run(["notYet", "notYet", "ok"], true);
  assert.deepEqual(result, { placed: true, hash: "h1", sends: 3 });
  assert.deepEqual(chain.resends, [null, null]);
});

test(`a round still not open after ${PASSING_LEDGERS} ledgers is refused`, async () => {
  const { result } = await run(["notYet", "notYet", "notYet", "notYet", "ok"], true);
  assert.equal(result.placed, false);
  assert.equal(!result.placed && result.code, ROUND_NOT_OPEN);
  assert.equal(result.sends, PASSING_LEDGERS + 1);
});

test("a refusal that is not passing is final", async () => {
  const { result, chain } = await run(["full", "ok"], true);
  assert.equal(result.placed, false);
  assert.equal(!result.placed && result.code, SIDE_FULL);
  assert.equal(chain.sendings, 1);
});

test("over many random runs, a stake never goes in twice and is placed exactly when it went in", async () => {
  const kinds: Step[] = [
    "ok",
    "trap",
    "trapClosed",
    "late",
    "lateTrap",
    "never",
    "lostLands",
    "lostNever",
    "notYet",
    "full",
    "twin",
    "trapBlind",
    "trapBlip",
    "trapBlindTwin",
    "lostLast",
  ];
  let seed = 17;
  const random = () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return seed / 2_147_483_648;
  };
  for (let round = 0; round < 3_000; round += 1) {
    const steps = Array.from({ length: 1 + Math.floor(random() * 6) }, () => kinds[Math.floor(random() * kinds.length)]!);
    const stride = 1 + Math.floor(random() * 3);
    const { result, chain } = await run(steps, random() < 0.5, 720, stride);
    assert.ok(chain.successes <= 1, `twice: ${steps.join(",")}`);
    if (result.placed) assert.equal(chain.successes, 1, `placed but not in: ${steps.join(",")}`);
    else {
      // With the record kept long enough, every outcome is known.
      assert.notEqual(result.reason, "unknown", `unknown: ${steps.join(",")}`);
      assert.equal(chain.successes, 0, `said not placed but in: ${steps.join(",")}`);
    }
    // Nothing can go in after the run: every transaction is final, or its entry has expired.
    for (const tx of chain.txs) assert.ok(tx.state !== "pending" || chain.now > chain.expiration, `left in flight: ${steps.join(",")}`);
  }
});

test("the relay's answer: a refusal counts only with the server's proof that nothing was sent", () => {
  assert.deepEqual(readRelayAnswer(200, { success: true, data: { hash: "abc" } }), { kind: "taken", hash: "abc" });
  // The hosted relay timed out and our account's fallback failed: the call may be on its way.
  assert.equal(readRelayAnswer(502, { success: false, error: "The hosted relay did not answer: TimeoutError" }).kind, "unknown");
  assert.equal(readRelayAnswer(502, { success: false, error: "Error(Contract, #5)" }).kind, "unknown");
  assert.deepEqual(readRelayAnswer(502, { success: false, error: "HostError: Error(Contract, #5)", nothingSent: true }), {
    kind: "refused",
    code: 5,
    detail: "HostError: Error(Contract, #5)",
  });
  assert.deepEqual(readRelayAnswer(502, { success: false, error: "rpc down", nothingSent: true }), {
    kind: "refused",
    code: undefined,
    detail: "rpc down",
  });
  assert.deepEqual(readRelayAnswer(429, { success: false, error: "Too many", nothingSent: true }), { kind: "plain", detail: "Too many" });
  assert.deepEqual(readRelayAnswer(403, { success: false, error: "Not paid for", nothingSent: true }), { kind: "plain", detail: "Not paid for" });
  // Our limit on new accounts carries its own code, which the page words for where the player is.
  assert.deepEqual(readRelayAnswer(429, { success: false, code: TOO_MANY_ACCOUNTS, error: "Too many new accounts", nothingSent: true }), {
    kind: "plain",
    detail: "Too many new accounts",
    code: TOO_MANY_ACCOUNTS,
  });
  // Not our server's answer: a proxy's page, or none.
  assert.equal(readRelayAnswer(403, { success: false, error: "Forbidden" }).kind, "unknown");
  assert.equal(readRelayAnswer(504, null).kind, "unknown");
  assert.equal(readRelayAnswer(200, "<html>").kind, "unknown");
  // The nonce is on record: the call went through, whatever else the answer says.
  assert.deepEqual(readRelayAnswer(502, { success: false, error: "HostError: Error(Auth, ExistingValue)" }), { kind: "used" });
});

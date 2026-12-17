/**
 * The resend rule decides whether a stake goes in once or not at all: a money path, so it has its own tests.
 * A fake chain plays the network's part. Like the real one, it lets a signed entry through once at most: its nonce
 * is used up by the first transaction that goes through, and a transaction that fails leaves it unused.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Check, type Confirmed, deliver, type Landing, PASSING_LEDGERS, RESENDS, type Sent, type Way } from "./deliver.js";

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
  | "twin"; // ours fails, but a twin of it that we hold no hash for, sent by the relay's fallback, goes through

interface Tx {
  hash: string;
  state: "pending" | "success" | "failed";
  /** When it is decided: at its confirmation, at a later ledger, or never. */
  decided: "now" | number | "never";
  traps: boolean;
  closes: boolean;
}

class FakeChain implements Way {
  now = 100;
  nonceUsed = false;
  successes = 0;
  sendings = 0;
  closed = false;
  resends: (string | null)[] = [];
  readonly txs: Tx[] = [];

  constructor(
    private readonly steps: Step[],
    readonly expiration = 112,
  ) {}

  /** A transaction goes through only if its round is open and its entry unused and still valid. */
  private apply(tx: Tx) {
    if (tx.traps || this.closed || this.nonceUsed || this.now > this.expiration) tx.state = "failed";
    else {
      tx.state = "success";
      this.nonceUsed = true;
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
    // As in the contract, the round is checked before the signature.
    if (this.closed) return { kind: "refused", code: ROUND_NOT_OPEN };
    if (this.nonceUsed) return { kind: "used" };
    if (this.now > this.expiration) return { kind: "other", detail: "signature expired" };
    return { kind: "runs" };
  }

  async ledger() {
    return this.now;
  }

  async pause() {
    this.now += 1;
    for (const tx of this.txs) if (tx.state === "pending" && typeof tx.decided === "number" && tx.decided <= this.now) this.apply(tx);
  }

  onResend(failed: string | null) {
    this.resends.push(failed);
  }
}

const run = async (steps: Step[], passing = false) => {
  const chain = new FakeChain([...steps]);
  const result = await deliver(chain, { expiration: chain.expiration, passing: (code) => passing && code === ROUND_NOT_OPEN });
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
  assert.equal(!result.placed && result.reason, "failed");
  assert.equal(chain.sendings, 1);
  assert.ok(chain.now > chain.expiration);
  assert.equal(chain.successes, 0);
});

test("a lost answer whose transaction went through is placed, without a hash", async () => {
  const { result, chain } = await run(["lostLands", "ok"]);
  assert.deepEqual(result, { placed: true, hash: null, sends: 1 });
  assert.equal(chain.successes, 1);
});

test("a lost answer that never lands is unknown, and not sent again", async () => {
  const { result, chain } = await run(["lostNever", "ok"]);
  assert.equal(result.placed, false);
  assert.equal(!result.placed && result.reason, "unknown");
  assert.equal(chain.sendings, 1);
  assert.equal(chain.successes, 0);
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
  const kinds: Step[] = ["ok", "trap", "trapClosed", "late", "lateTrap", "never", "lostLands", "lostNever", "notYet", "full", "twin"];
  let seed = 17;
  const random = () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return seed / 2_147_483_648;
  };
  for (let round = 0; round < 3_000; round += 1) {
    const steps = Array.from({ length: 1 + Math.floor(random() * 6) }, () => kinds[Math.floor(random() * kinds.length)]!);
    const { result, chain } = await run(steps, random() < 0.5);
    assert.ok(chain.successes <= 1, `twice: ${steps.join(",")}`);
    if (result.placed) assert.equal(chain.successes, 1, `placed but not in: ${steps.join(",")}`);
    else if (result.reason !== "unknown") assert.equal(chain.successes, 0, `said not placed but in: ${steps.join(",")}`);
    // Nothing can go in after the run: every transaction is final, or its entry has expired.
    for (const tx of chain.txs) assert.ok(tx.state !== "pending" || chain.now > chain.expiration, `left in flight: ${steps.join(",")}`);
  }
});

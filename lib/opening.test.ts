import assert from "node:assert/strict";
import { test } from "node:test";
import { StrKey } from "@stellar/stellar-sdk";
import {
  afterOpening,
  creationOnItsWay,
  type Entry,
  firstView,
  heldOf,
  type KitRecord,
  lookupOf,
  NOT_CONFIRMED,
  NOT_FOUND,
  onLoad,
  trialOpening,
  UNREACHABLE,
  whyNotOpened,
} from "./opening.js";

const ADDRESS = "CDJYCQHML6GPNF7QI45NIDYX7RR24V7XXGI7CCXTWSGGQ7S23FLA5FIG";
// An account the kit confirmed on the chain once, and one whose creation it never confirmed.
const MADE = { credentialId: "IfiZNtg_RIUiUDMovZjKCUppS9TZnsMnm-Zm_dslqEU", contractId: ADDRESS, seen: true };
const UNSEEN = { ...MADE, seen: false };
// What the kit says whether the account's entry is absent or could not be read.
const KIT_FAILURE = new Error("Smart account contract not found on-chain for credential x. The wallet may not have been deployed yet.");

test("an account this browser made and could not open is said so, never taken for no account", () => {
  const failures = [
    new Error("Wallet C… has unverified birth provenance. Birth verification failed: the creation transaction is outside RPC retention and no history source is configured"),
    new TypeError("Failed to fetch"),
    KIT_FAILURE,
    null,
  ];
  for (const held of [MADE, UNSEEN]) {
    for (const entry of ["exists", "unread", "absent", null] as (Entry | null)[]) {
      for (const failure of failures) {
        const opening = afterOpening(held, null, failure, entry);
        assert.equal(opening.kind, "unopened", `${held.seen}, ${entry}`);
        assert.equal(opening.kind === "unopened" && opening.address, ADDRESS);
        // Its tray offers to try again: a new account is never what a tap on a bet or on "Open my account" leads to.
        assert.equal(firstView(opening), "unopened");
      }
    }
  }
});

test("while Stellar cannot be reached, a different account is not offered; once the chain was read, it may be", () => {
  // Read, and there: it exists and the kit refused it (its birth, its code, its fingerprint).
  const BIRTH = new Error("Wallet C… has unverified birth provenance. Birth verification failed: the creation transaction is outside RPC retention");
  assert.deepEqual(afterOpening(MADE, null, BIRTH, "exists"), { kind: "unopened", address: ADDRESS, why: "Its creation could not be checked on Stellar.", another: true });
  assert.deepEqual(afterOpening(MADE, null, new Error("code not accepted"), "exists"), { kind: "unopened", address: ADDRESS, why: "Stellar did not confirm it.", another: true });
  // Read, and there, but the kit's own read of it or of its creation did not get through: never beside a new account.
  for (const failure of [KIT_FAILURE, new TypeError("Failed to fetch")]) {
    assert.deepEqual(afterOpening(MADE, null, failure, "exists"), { kind: "unopened", address: ADDRESS, why: UNREACHABLE, another: false });
  }
  // No answer: whether it exists is not known.
  for (const held of [MADE, UNSEEN]) {
    assert.deepEqual(afterOpening(held, null, KIT_FAILURE, "unread"), { kind: "unopened", address: ADDRESS, why: UNREACHABLE, another: false });
  }
});

test("an account read as absent stays this browser's: seen once, or a creation that may still land", () => {
  // The kit once saw it: archived, or a reset network. The page does not guess which.
  assert.deepEqual(afterOpening(MADE, null, KIT_FAILURE, "absent"), { kind: "unopened", address: ADDRESS, why: NOT_FOUND, another: true });
  // A creation not confirmed: the record does not carry the ledger its deployer's signature expires at, so it is
  // never taken for no account.
  assert.deepEqual(afterOpening(UNSEEN, null, KIT_FAILURE, "absent"), { kind: "unopened", address: ADDRESS, why: NOT_CONFIRMED, another: true });
});

test("only a browser with no account it made is a visitor, whose first bet opens one", () => {
  assert.deepEqual(afterOpening(null, null, null, null), { kind: "none" });
  assert.deepEqual(afterOpening(null, null, new TypeError("Failed to fetch"), null), { kind: "none" });
  assert.equal(heldOf([]), null);
  assert.equal(firstView({ kind: "none" }), "explain");
});

test("a record the kit marked pending after a failed read is still this browser's account; a failed one is not", () => {
  const record = (status: string, createdAt: number, contractId = ADDRESS, credentialId = MADE.credentialId, creationLedger?: number): KitRecord => ({
    credentialId,
    contractId,
    createdAt,
    deploymentStatus: status,
    ...(creationLedger === undefined ? {} : { creationLedger }),
  });
  assert.deepEqual(heldOf([record("deployed", 1, ADDRESS, MADE.credentialId, 6312345)]), MADE);
  // Marked "pending" by the kit after a failed read: its creation ledger stays, so it is still an account seen once.
  assert.deepEqual(heldOf([record("pending", 1, ADDRESS, MADE.credentialId, 6312345)]), MADE);
  // A creation the kit never confirmed, or a record our own recovery noted from the indexer.
  assert.deepEqual(heldOf([record("pending", 1)]), UNSEEN);
  // The relay never took its creation; the kit's own check of an address taken by another; made by calls the page never makes.
  assert.equal(heldOf([record("failed", 1)]), null);
  assert.equal(heldOf([record("occupied", 1)]), null);
  assert.equal(heldOf([record("pending", 1, "")]), null);
  assert.equal(heldOf([{ credentialId: MADE.credentialId, createdAt: 1, deploymentStatus: "pending" }]), null);
  // The newest usable one: a different account started after the first.
  const other = "CBSHGPGZ3MXKX6HPR6SL3AMZJ2Y6V6RRZF4JZQNRYOHRB3N6CGSSBTQD";
  assert.deepEqual(heldOf([record("deployed", 1), record("pending", 2, other, "second"), record("failed", 3, other, "third")]), {
    credentialId: "second",
    contractId: other,
    seen: false,
  });
});

test("an account opened is open, whatever failed before it", () => {
  assert.deepEqual(afterOpening(MADE, ADDRESS, null, null), { kind: "open", address: ADDRESS });
  // The record the kit marked after a failed load, opened at the next: the kit marks it "deployed" again.
  assert.deepEqual(afterOpening(UNSEEN, ADDRESS, null, null), { kind: "open", address: ADDRESS });
  assert.deepEqual(afterOpening(null, ADDRESS, new Error("session"), null), { kind: "open", address: ADDRESS });
  assert.equal(firstView({ kind: "open", address: ADDRESS }), null);
});

test("the reason given to the player follows the failure, in a few words", () => {
  assert.equal(whyNotOpened(new TypeError("Failed to fetch")), "Stellar could not be reached.");
  assert.equal(
    whyNotOpened(new Error("Wallet C has unverified birth provenance. Birth verification failed: the creation transaction is unavailable from RPC and history")),
    "Its creation could not be checked on Stellar.",
  );
  assert.equal(whyNotOpened("anything"), "Stellar did not confirm it.");
});

test("the indexer's record says whether an account is found, too recent to be found, or unknown", () => {
  const complete = { derived_address: true, collision: false, incomplete: false };
  const recent = { derived_address: true, collision: false, incomplete: true, incompleteReasons: ["missing_birth"] };
  // As the indexer answered for CDJYCQHM… on 18 Dec 2026, minutes after its creation.
  assert.equal(lookupOf([recent]), "tooRecent");
  assert.equal(lookupOf([complete]), "found");
  assert.equal(lookupOf([recent, complete]), "found");
  assert.equal(lookupOf([]), "none");
  assert.equal(lookupOf([{ ...recent, derived_address: false }]), "none");
  assert.equal(lookupOf([{ ...recent, collision: true }]), "none");
});

test("a trial account is open only when its entry is read on the chain; one seen once or unread is never no account", () => {
  const trial = { address: ADDRESS, seen: false, sentUntil: null, left: false };
  assert.deepEqual(trialOpening(null, null), { kind: "none" });
  assert.deepEqual(trialOpening(trial, "exists"), { kind: "open", address: ADDRESS });
  // A key whose account never went in: the next tap sends its creation again, to the same address.
  assert.deepEqual(trialOpening(trial, "absent"), { kind: "none" });
  assert.deepEqual(trialOpening({ ...trial, sentUntil: 900 }, "absent"), { kind: "none" });
  assert.deepEqual(trialOpening({ ...trial, seen: true }, "absent"), { kind: "unopened", address: ADDRESS, why: NOT_FOUND, another: true });
  assert.deepEqual(trialOpening(trial, "unread"), { kind: "unopened", address: ADDRESS, why: UNREACHABLE, another: false });
  assert.deepEqual(trialOpening({ ...trial, seen: true }, "unread"), { kind: "unopened", address: ADDRESS, why: UNREACHABLE, another: false });
  // Left for an account that lasts: never opened again here, whatever the chain holds.
  assert.deepEqual(trialOpening({ ...trial, seen: true, left: true }, "exists"), { kind: "none" });
});

test("an account that lasts and did not open never hides the trial account; one that opens comes first and leaves it", () => {
  const TRIAL = StrKey.encodeContract(Buffer.alloc(32, 9));
  const trial = { address: TRIAL, seen: true, sentUntil: null, left: false };
  const trialOpen = trialOpening(trial, "exists");
  // Its fingerprint given, the creation lost on its way: after a reload the trial account opens, in its place.
  const lost = afterOpening(UNSEEN, null, KIT_FAILURE, "absent");
  assert.deepEqual(onLoad(lost, trialOpen), { opening: { kind: "open", address: TRIAL }, leaveTrial: false });
  // The same with a fate not read, a creation not confirmed, or one seen once and now absent.
  for (const entry of ["exists", "unread"] as Entry[]) {
    for (const held of [MADE, UNSEEN]) {
      assert.deepEqual(onLoad(afterOpening(held, null, KIT_FAILURE, entry), trialOpen).opening, { kind: "open", address: TRIAL });
    }
  }
  // Its creation landed late: the next load opens it, and the trial account is left for good.
  const landed = afterOpening(UNSEEN, ADDRESS, KIT_FAILURE, null);
  assert.deepEqual(onLoad(landed, null), { opening: { kind: "open", address: ADDRESS }, leaveTrial: true });
  // Once left, a failed read of the account that lasts never brings the trial account back.
  assert.deepEqual(onLoad(afterOpening(MADE, null, KIT_FAILURE, "unread"), trialOpening({ ...trial, left: true }, null)).opening, {
    kind: "unopened",
    address: ADDRESS,
    why: UNREACHABLE,
    another: false,
  });
  // Neither opens: the words of the account that lasts, as before; with none made, the trial account's own.
  const trialUnread = trialOpening(trial, "unread");
  assert.deepEqual(onLoad(lost, trialUnread), { opening: lost, leaveTrial: false });
  assert.deepEqual(onLoad({ kind: "none" }, trialUnread), { opening: trialUnread, leaveTrial: false });
  assert.deepEqual(onLoad({ kind: "none" }, trialOpening(null, null)), { opening: { kind: "none" }, leaveTrial: false });
  assert.deepEqual(onLoad({ kind: "none" }, trialOpen), { opening: trialOpen, leaveTrial: false });
});

test("a creation handed to the relay is waited for until its signature ends, never sent beside", () => {
  assert.equal(creationOnItsWay({ sentUntil: null }, 100), false);
  assert.equal(creationOnItsWay({ sentUntil: 124 }, 100), true);
  assert.equal(creationOnItsWay({ sentUntil: 124 }, 124), true);
  assert.equal(creationOnItsWay({ sentUntil: 124 }, 125), false);
});

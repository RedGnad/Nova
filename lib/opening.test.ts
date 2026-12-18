import assert from "node:assert/strict";
import { test } from "node:test";
import { afterOpening, firstView, lookupOf, whyNotOpened } from "./opening.js";

const MADE = { contractId: "CDJYCQHML6GPNF7QI45NIDYX7RR24V7XXGI7CCXTWSGGQ7S23FLA5FIG" };

test("an account this browser made and could not open is said so, never taken for no account", () => {
  const failures = [
    new Error("Wallet C… has unverified birth provenance. Birth verification failed: the creation transaction is outside RPC retention and no history source is configured"),
    new TypeError("Failed to fetch"),
    new Error("Smart account contract not found on-chain for credential x. The wallet may not have been deployed yet."),
    null,
  ];
  for (const failure of failures) {
    const opening = afterOpening(MADE, null, failure);
    assert.equal(opening.kind, "unopened");
    assert.equal(opening.kind === "unopened" && opening.address, MADE.contractId);
    // Its tray offers to try again: a new account is never what a tap on a bet or on "Open my account" leads to.
    assert.equal(firstView(opening), "unopened");
  }
});

test("only a browser with no account it made is a visitor, whose first bet opens one", () => {
  assert.deepEqual(afterOpening(null, null, null), { kind: "none" });
  assert.deepEqual(afterOpening(null, null, new TypeError("Failed to fetch")), { kind: "none" });
  assert.equal(firstView({ kind: "none" }), "explain");
});

test("an account opened is open, whatever failed before it", () => {
  assert.deepEqual(afterOpening(MADE, MADE.contractId, null), { kind: "open", address: MADE.contractId });
  assert.deepEqual(afterOpening(null, MADE.contractId, new Error("session")), { kind: "open", address: MADE.contractId });
  assert.equal(firstView({ kind: "open", address: MADE.contractId }), null);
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

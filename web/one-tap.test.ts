/** What You says of the browser's key of an account that lasts (web/one-tap.ts). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { oneTapLine } from "./one-tap.js";

/** 25 Dec 2026, 13:48 UTC: a key allowed seven days before stops. */
const ENDS = 1_798_206_480;
/** 1 Jan 2027, 12:00 UTC: the end of a key allowed again. */
const AGAIN = 1_798_804_800;

test("a browser never given a key reads not allowed yet", () => {
  assert.equal(oneTapLine(null, ENDS), "Not allowed yet");
});

test("a key that still lasts reads its day, up to its last second", () => {
  assert.equal(oneTapLine(AGAIN, ENDS), "1 Jan");
  assert.equal(oneTapLine(ENDS, ENDS - 1), "25 Dec");
});

test("a key whose stored end is past reads ended on its own day, and the one fingerprint its next bet asks", () => {
  const ended = "Ended 25 Dec. Your next bet asks for one fingerprint.";
  assert.equal(oneTapLine(ENDS, ENDS), ended);
  assert.equal(oneTapLine(ENDS, ENDS + 3 * 86_400), ended);
});

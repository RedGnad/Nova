/** The past times a page still has to read (lib/times.ts). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { lastClosed, markRead, missingTimes } from "./times.js";

const STEP = 300;
/** 17 Dec 2026, 21:00 UTC: a time, so a close. */
const T = 1_797_541_200;

test("a page that has read nothing misses every time of its window, newest first", () => {
  assert.equal(lastClosed(T + 10, STEP), T);
  assert.equal(lastClosed(T, STEP), T);
  assert.deepEqual(missingTimes(new Set(), T + 10, STEP, 3), [T, T - STEP, T - 2 * STEP]);
});

test("a page back after an hour misses only the times closed while it was away", () => {
  let read = markRead(new Set(), missingTimes(new Set(), T + 10, STEP, 48), T + 10, STEP);
  assert.deepEqual(missingTimes(read, T + 10, STEP, 48), []);
  // Hidden for an hour: twelve times closed and settled meanwhile, never asked for.
  const back = T + 3600 + 10;
  const missing = missingTimes(read, back, STEP, 48);
  assert.deepEqual(missing, Array.from({ length: 12 }, (_, index) => T + 3600 - index * STEP));
  // Its usual read asks for the times around now only: the hour before stays missing until read.
  read = markRead(read, [back - (back % STEP) + STEP, T + 3600, T + 3300], back, STEP);
  assert.deepEqual(missingTimes(read, back, STEP, 48), missing.slice(2));
  read = markRead(read, missing, back, STEP);
  assert.deepEqual(missingTimes(read, back, STEP, 48), []);
});

test("a time read before its close is still missing once it closes: bets could still come", () => {
  const open = T + STEP;
  const read = markRead(new Set([T]), [open], T + 10, STEP);
  assert.ok(!read.has(open));
  assert.deepEqual(missingTimes(read, open + 10, STEP, 2), [open]);
});

test("a read that failed marks nothing: the same times are asked for again", () => {
  const read = new Set<number>();
  const first = missingTimes(read, T + 10, STEP, 4);
  // The read failed: nothing marked.
  assert.deepEqual(missingTimes(read, T + 20, STEP, 4), first);
});

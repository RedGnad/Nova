/** The past times a page still has to read (lib/times.ts). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { lastClosed, lastResult, markRead, missingTimes } from "./times.js";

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

/** A time's entry as the band reads it: settled when `total` is given. */
const entry = (result: bigint, total: bigint | null) => ({ settled_at: total === null ? 0n : BigInt(T), house_result: result, house_total: total ?? 0n });
/** Every time of the last two hours before `now`, read after its close. */
const allRead = (now: number) => new Set(Array.from({ length: 24 }, (_, back) => lastClosed(now, STEP) - back * STEP));

test("the band's label: the last settled time's result, when the figure read with it holds it", () => {
  const now = T + 2 * STEP + 40;
  const times = new Map([
    [T - STEP, entry(-600n, 1_000n)],
    [T, entry(380n, 1_380n)],
  ]);
  assert.equal(lastResult(times, 1_380n, allRead(now), now, STEP), 380n);
  // The house lost: a negative result, said as lost.
  times.set(T, entry(-600n, 400n));
  assert.equal(lastResult(times, 400n, allRead(now), now, STEP), -600n);
});

test("the band's label says nothing it cannot hold: no round, a zero, another figure, a later time unread", () => {
  const now = T + 2 * STEP + 40;
  assert.equal(lastResult(new Map(), 0n, allRead(now), now, STEP), null);
  // A round at zero (every stake back) is not said as a result.
  assert.equal(lastResult(new Map([[T, entry(0n, 500n)]]), 500n, allRead(now), now, STEP), null);
  // The figure read holds a later settlement than the entries: the last round is not read yet.
  assert.equal(lastResult(new Map([[T - STEP, entry(380n, 1_380n)]]), 1_000n, allRead(now), now, STEP), null);
  // A time after it that could be settled is not read since its close: it may be the last, at zero.
  const later = T + STEP;
  const times = new Map([[T - STEP, entry(380n, 1_380n)]]);
  const read = allRead(now + STEP);
  read.delete(T);
  assert.equal(lastResult(times, 1_380n, read, now + STEP, STEP), null);
  read.add(T);
  assert.equal(lastResult(times, 1_380n, read, now + STEP, STEP), 380n);
  // An entry not settled, as a round waiting for a late price: the one before stays the last.
  times.set(later, entry(0n, null));
  assert.equal(lastResult(times, 1_380n, read, now + STEP, STEP), 380n);
});

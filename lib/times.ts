/**
 * Which past times a page has read, and which it still has to: without network or screen, tested in times.test.ts.
 *
 * A time is named by the moment its bets close. Once closed it takes no new bet, so a read made after its close is
 * final, its settlement apart: a time with no entry then had nobody betting. A read made before its close is not: bets
 * can still come. A page that was hidden, or whose read failed, has gaps; they are found here and read again, and a
 * time never read is unknown, never taken for a round nobody bet on.
 */

/** The last time closed at `now`, in seconds. */
export const lastClosed = (now: number, step: number) => Math.floor(now / step) * step;

/** The times of a read made at `readAt` that it settles for good: those already closed then. */
export function markRead(read: ReadonlySet<number>, times: Iterable<number>, readAt: number, step: number): Set<number> {
  const last = lastClosed(readAt, step);
  const next = new Set(read);
  for (const time of times) if (time <= last) next.add(time);
  return next;
}

/** The `count` times closed last at `now`, newest first, that no read made after their close has answered. */
export function missingTimes(read: ReadonlySet<number>, now: number, step: number, count: number): number[] {
  const last = lastClosed(now, step);
  const missing: number[] = [];
  for (let back = 0; back < count; back += 1) {
    const time = last - back * step;
    if (!read.has(time)) missing.push(time);
  }
  return missing;
}

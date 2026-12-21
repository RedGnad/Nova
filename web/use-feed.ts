/** The latest events and the demo stakes of the rounds around now, as our server reads them once per ledger. */
import { useEffect, useState } from "react";

const FEED_MS = 5_000;

export type FeedEvent =
  | { kind: "placed"; account: string; demo: boolean; time: number; market: number; side: number; amount: bigint; ledger: number }
  /** `returned`: what the contract paid on that market, the stake for a refund; `back`: it was a refund. */
  | { kind: "paid"; account: string; demo: boolean; time: number; market: number; net: bigint; returned: bigint; back: boolean; ledger: number }
  | { kind: "settled"; time: number; house: bigint; ledger: number };

export interface FeedRound {
  time: number;
  /** Per market, [higher, lower]: what every account placed, and the demo accounts, as read in events. */
  all: [bigint, bigint][];
  demo: [bigint, bigint][];
  complete: boolean;
}

export interface Feed {
  through: number;
  latest: FeedEvent[];
  rounds: FeedRound[];
}

interface Raw {
  through: number;
  latest: (Record<string, unknown> & { kind: string })[];
  rounds: { time: number; all: string[][]; demo: string[][]; complete: boolean }[];
}

const pairs = (sums: string[][]) => sums.map(([higher, lower]): [bigint, bigint] => [BigInt(higher!), BigInt(lower!)]);

function parse(raw: Raw): Feed {
  return {
    through: raw.through,
    latest: raw.latest.map((event) => {
      if (event.kind === "placed") return { ...event, amount: BigInt(event.amount as string) } as FeedEvent;
      if (event.kind === "paid") return { ...event, net: BigInt(event.net as string), returned: BigInt(event.returned as string) } as FeedEvent;
      return { ...event, house: BigInt(event.house as string) } as FeedEvent;
    }),
    rounds: raw.rounds.map((round) => ({ ...round, all: pairs(round.all), demo: pairs(round.demo) })),
  };
}

/**
 * Null while our server does not answer, or serves another contract than `contract`, the one this page reads: the
 * line and the hatching are then left out, and betting goes on. Null as well until the page knows its contract.
 */
export function useFeed(visible: boolean, contract: string | null): Feed | null {
  const [feed, setFeed] = useState<Feed | null>(null);
  useEffect(() => {
    if (!visible || !contract) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const look = async () => {
      try {
        const answer = await fetch(`/api/events?house=${encodeURIComponent(contract)}`, { cache: "no-store" });
        if (!answer.ok) throw new Error(`Events: ${answer.status}`);
        const next = parse((await answer.json()) as Raw);
        if (alive) setFeed(next);
      } catch (reason) {
        console.warn((reason as Error).message);
        if (alive) setFeed(null);
      }
      if (alive) timer = setTimeout(() => void look(), FEED_MS);
    };
    void look();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [visible, contract]);
  return feed;
}

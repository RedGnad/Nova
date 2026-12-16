/** Everything the page knows, kept up to date from the chain. */
import { Config as SdkConfig, rpc } from "@stellar/stellar-sdk";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChainError } from "../../lib/chain.js";
import type { Network } from "../../lib/network.js";
import {
  type Config,
  NovaError,
  openRound,
  Outcome,
  payCall,
  type PaidBet,
  type PlayerView,
  readConfig,
  readLastSettlement,
  readPaidBets,
  readPlayer,
  readPrice,
  readRounds,
  resultAt,
  type Round,
  type Settlement,
  settleCall,
  type Side,
  startPriceAt,
} from "../../lib/nova.js";
import { PlayerAccount } from "../player.js";

const REFRESH_MS = 2_000;
/** The server settles rounds. When it has not done so after this long, the page does it. */
const HELP_AFTER_SECONDS = 25;
/** Oracle records behind the current time that the page draws. */
const RECORDS_DRAWN = 8;
const RESULTS_DETAILED = 10;
/** How often the page looks for a settlement newer than the one it shows. */
const LAST_SETTLEMENT_MS = 10_000;

export interface Running {
  step: string;
  since: number;
}

export interface Nova {
  network: Network;
  config: Config;
  step: number;
  /** Seconds, on the server's clock and not the visitor's. */
  now: () => number;
  address: string | null;
  needsFingerprint: boolean;
  view: PlayerView | null;
  rounds: Map<number, Round>;
  /** Oracle records already published, by timestamp. */
  prices: Map<number, bigint>;
  /** Null until read once: what is added later has just happened. */
  paid: PaidBet[] | null;
  /** The contract's latest settlement, whoever played: null when there is none in the last seven days. */
  lastSettled: Settlement | null;
  create: () => void;
  recover: () => void;
  bet: (round: number, side: Side, amount: bigint) => void;
}

interface Base {
  network: Network;
  server: rpc.Server;
  config: Config;
  account: PlayerAccount;
  skew: number;
}

export function useNova(): { nova: Nova | null; running: Running | null; error: string | null } {
  const [base, setBase] = useState<Base | null>(null);
  const [address, setAddress] = useState<string | null>(null);
  const [needsFingerprint, setNeedsFingerprint] = useState(true);
  const [view, setView] = useState<PlayerView | null>(null);
  const [rounds, setRounds] = useState<Map<number, Round>>(new Map());
  const [prices, setPrices] = useState<Map<number, bigint>>(new Map());
  const [paid, setPaid] = useState<PaidBet[] | null>(null);
  const [lastSettled, setLastSettled] = useState<Settlement | null>(null);
  const [running, setRunning] = useState<Running | null>({ step: "Reaching Stellar", since: Date.now() });
  const [error, setError] = useState<string | null>(null);
  const viewRef = useRef<PlayerView | null>(null);
  const paidRef = useRef<PaidBet[]>([]);
  const pricesRef = useRef(prices);
  const helped = useRef(new Map<number, number>());

  const report = useCallback((step: string) => setRunning({ step, since: Date.now() }), []);

  useEffect(() => {
    let alive = true;
    (async () => {
      const asked = Date.now();
      const { network, now } = (await (await fetch("/api/network")).json()) as { network: Network; now: number };
      const skew = now - (asked + Date.now()) / 2;
      // The local network answers on plain http. The setting is global because the kit opens its own connections.
      SdkConfig.setAllowHttp(network.name === "local");
      const server = new rpc.Server(network.rpcUrl);
      const config = await readConfig(server, network);
      const account = new PlayerAccount(network, server);
      if (!alive) return;
      report("Looking for your account");
      await account.restore().catch((reason: Error) => console.error("Restore:", reason));
      if (!alive) return;
      setNeedsFingerprint(await account.needsFingerprint());
      setAddress(account.address);
      setBase({ network, server, config, account, skew });
      setRunning(null);
    })().catch((reason: Error) => {
      if (!alive) return;
      setRunning(null);
      setError(`Stellar could not be reached: ${reason.message}`);
    });
    return () => {
      alive = false;
    };
  }, [report]);

  const step = base ? Number(base.config.terms.step) : 0;

  const refresh = useCallback(async () => {
    if (!base) return;
    const { network, server, config, account, skew } = base;
    const now = (Date.now() + skew) / 1000;
    const open = openRound(now, step);
    const player = account.address;

    const nextView = player ? await readPlayer(server, network, player) : null;
    const mine = nextView?.bets.map((bet) => Number(bet.round)) ?? [];

    const hadBets = viewRef.current?.bets.length ?? 0;
    const first = viewRef.current === null;
    const readPaid = player !== null && (first || mine.length < hadBets);
    if (readPaid) paidRef.current = await readPaidBets(server, network, player);
    viewRef.current = nextView;

    const live = [...new Set([open, open - step, open - 2 * step, ...mine])];
    const results = paidRef.current.slice(0, RESULTS_DETAILED).map((bet) => bet.round);
    setRounds(await readRounds(server, network, [...new Set([...live, ...results])]));
    setView(nextView);
    if (readPaid) setPaid(paidRef.current);

    // Records never change once published: each is read once.
    const latest = open - step;
    const drawn = Array.from({ length: RECORDS_DRAWN }, (_, back) => latest - back * step);
    const due = new Set([...drawn, ...mine.flatMap((round) => [startPriceAt(round, step), resultAt(round, step)])]);
    const unread = [...due].filter((at) => at <= now && !pricesRef.current.has(at));
    const read = await Promise.all(unread.map((at) => readPrice(server, network, config.asset, at)));
    if (read.some((price) => price !== null)) {
      const grown = new Map(pricesRef.current);
      unread.forEach((at, index) => read[index] !== null && grown.set(at, read[index]!));
      pricesRef.current = grown;
      setPrices(grown);
    }

    // A late settlement: anyone can call it, so the page does.
    for (const round of mine) {
      const last = helped.current.get(round) ?? 0;
      if (now < resultAt(round, step) + HELP_AFTER_SECONDS || now < last + HELP_AFTER_SECONDS) continue;
      helped.current.set(round, now);
      const entry = (await readRounds(server, network, [round])).get(round);
      const call = entry?.outcome === Outcome.Open ? settleCall(network, round) : payCall(network, round);
      account.callForAnyone(call).catch((reason: Error) => console.warn("Settling:", reason.message.slice(0, 200)));
    }
  }, [base, step]);

  useEffect(() => {
    if (!base) return;
    let timer: ReturnType<typeof setTimeout>;
    let alive = true;
    const loop = async () => {
      await refresh().catch((reason: Error) => console.warn("Refresh:", reason.message));
      if (alive) timer = setTimeout(loop, REFRESH_MS);
    };
    void loop();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [base, refresh, address]);

  useEffect(() => {
    if (!base) return;
    let timer: ReturnType<typeof setTimeout>;
    let alive = true;
    let from = 0;
    const look = async () => {
      const seen = await readLastSettlement(base.server, base.network, from).catch(
        (reason: Error) => (console.warn("Last settlement:", reason.message), null),
      );
      if (seen && alive) {
        from = seen.through;
        if (seen.found) setLastSettled(seen.found);
      }
      if (alive) timer = setTimeout(look, LAST_SETTLEMENT_MS);
    };
    void look();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [base]);

  const act = useCallback(
    async (action: (account: PlayerAccount) => Promise<void>) => {
      if (!base) return;
      setError(null);
      try {
        await action(base.account);
      } catch (reason) {
        console.error(reason);
        setError(explain(reason));
      } finally {
        setAddress(base.account.address);
        setNeedsFingerprint(await base.account.needsFingerprint().catch(() => true));
        await refresh().catch(() => undefined);
        setRunning(null);
      }
    },
    [base, refresh],
  );

  if (!base) return { nova: null, running, error };
  return {
    running,
    error,
    nova: {
      ...base,
      step,
      now: () => (Date.now() + base.skew) / 1000,
      address,
      needsFingerprint,
      view,
      rounds,
      prices,
      paid,
      lastSettled,
      create: () => void act((account) => account.create(report)),
      recover: () => void act((account) => account.recover(report)),
      bet: (round, side, amount) =>
        void act(async (account) => {
          if (await account.needsFingerprint()) await account.allowSecondKey(report);
          await account.bet(round, side, amount, report);
        }),
    },
  };
}

const REFUSALS: Record<number, string> = {
  [NovaError.Paused]: "New bets are paused. Nothing was taken.",
  [NovaError.RoundNotOpen]: "This round closed before your bet arrived. Nothing was taken.",
  [NovaError.BadAmount]: "This amount is outside the limits. Nothing was taken.",
  [NovaError.NotEnoughBalance]: "Your balance is too low for this bet. Nothing was taken.",
  [NovaError.SideFull]: "This side is full for this round. Nothing was taken.",
  [NovaError.PoolTooSmall]: "The pool cannot cover this bet. Nothing was taken.",
  [NovaError.TooManyOpenBets]: "Too many of your rounds are waiting for a result. Nothing was taken.",
};

function explain(reason: unknown): string {
  if (reason instanceof ChainError && reason.contractCode && REFUSALS[reason.contractCode]) {
    return REFUSALS[reason.contractCode]!;
  }
  const error = reason as Error;
  if (error.name === "NotAllowedError" || /NotAllowedError|timed out or was not allowed/.test(error.message)) {
    return "The fingerprint was cancelled. Nothing was done.";
  }
  return `It did not go through: ${error.message.slice(0, 200)}`;
}

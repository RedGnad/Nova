"""Open-house bench (16 Dec 2026). Plays the up-or-down round on real one-minute history, from the side of the people
who fund the house that takes the other side of every bet.

Answers two questions:
1. Several markets against one house: how often do their rounds end on the same side, and what cap on the rounds
   closing at the same time keeps a depositor's worst fall in check, against the hardest crowds of bench.py?
2. A depositor who enters a minute before a round ends: how much does that take from the others, with the share
   priced at once, and with the share priced only once the rounds already closed at the request are settled?

Usage: python3 -I bench/house.py <btc.json> <eth.json> ...   (files written by fetch_candles.py, one per market, BTC among
       them; a market is named by its file: BTCUSDT-60d-2026-12-20.json or BTC.json is BTC)
"""
import importlib.util, os, sys

spec = importlib.util.spec_from_file_location("bench", os.path.join(os.path.dirname(os.path.abspath(__file__)), "bench.py"))
bench = importlib.util.module_from_spec(spec); spec.loader.exec_module(bench)

PAYOUT = 1.70
WIN = PAYOUT - 1
HARD_CROWDS = ("herd against the last move", "fitted bettor, surest tenth", "herd copying the fitted bettor")
COUNT = {2: "two", 3: "three", 4: "four", 5: "five"}


def load(path):
    times, records, spots, minutes = bench.build_records(path)
    usable = [k for k in range(290, len(times) - 2) if times[k + 2] - times[k - 288] == 290 * bench.STEP]
    return {
        "rows": {times[k]: bench.features(k, times, records, spots, minutes) for k in usable},
        "up": {times[k]: records[k + 2] > records[k + 1] for k in usable},
        "last_up": {times[k]: records[k] > records[k - 1] for k in usable},
        "start": {times[k]: records[k + 1] for k in usable},
        "minutes": minutes,
    }


def capped(higher, lower, cap):
    """A side stops taking bets once its win would cost the house more than the cap."""
    return (min(higher, (cap + min(lower, 1e11)) / WIN) if higher else 0.0,
            min(lower, (cap + min(higher, 1e11)) / WIN) if lower else 0.0)


def house_result(higher, lower, went_up):
    return lower - higher * WIN if went_up else higher - lower * WIN


def main(paths=None):
    paths = paths or sys.argv[1:]
    names = [os.path.basename(path).split("-")[0].split(".")[0].removesuffix("USDT") for path in paths]
    markets = {name: load(path) for name, path in zip(names, paths)}
    count = COUNT[len(names)]
    keys = sorted(set.intersection(*(set(m["rows"]) for m in markets.values())))
    half = len(keys) // 2
    train, play = keys[:half], keys[half:]
    prob, cut = {}, {}
    for name, m in markets.items():
        predict, _ = bench.fit_logistic([m["rows"][t] for t in train], [1 if m["up"][t] else 0 for t in train])
        prob[name] = {t: predict(m["rows"][t]) for t in play}
        cut[name] = sorted((abs(p - .5) for p in prob[name].values()), reverse=True)[int(.10 * len(play))]
    print(f"{len(keys)} rounds common to {', '.join(names)}; learning on the first half, playing the last "
          f"{len(play)} ({len(play) * bench.STEP / 86400:.0f} days)")

    print("\n1. Do the markets move together?")
    for i in range(len(names)):
        for j in range(i + 1, len(names)):
            a, b = names[i], names[j]
            same = sum(markets[a]["up"][t] == markets[b]["up"][t] for t in play) / len(play)
            print(f"   {a} and {b} end on the same side in {same:.1%} of rounds (50 % if they were independent)")
    together = sum(len({markets[n]["up"][t] for n in names}) == 1 for t in play) / len(play)
    print(f"   all {count} on the same side: {together:.1%} ({100 / 2 ** (len(names) - 1):g} % if independent)")

    def stakes(kind, name, t):
        if kind == "herd against the last move":
            return (0.0, 1e12) if markets[name]["last_up"][t] else (1e12, 0.0)
        p = prob[name][t]
        if kind == "fitted bettor, surest tenth" and abs(p - .5) < cut[name]:
            return (0.0, 0.0)
        return (1e12, 0.0) if p > .5 else (0.0, 1e12)

    def worst_fall(kind, chosen, share_each, shift=0):
        """One depositor present the whole time. A round settles three steps after its bets close."""
        pool = peak = 1.0; fall = 0.0; pending = []
        for i, t in enumerate(play):
            while pending and pending[0][0] <= i:
                pool += pending.pop(0)[1]; peak = max(peak, pool); fall = max(fall, 1 - pool / peak)
            cap = share_each * pool; total = 0.0
            for n, name in enumerate(chosen):
                tt = play[(i + n * shift) % len(play)]   # a shift breaks the link between markets
                higher, lower = capped(*stakes(kind, name, tt), cap)
                total += house_result(higher, lower, markets[name]["up"][tt])
            pending.append((i + 3, total))
        for _, r in pending:
            pool += r; peak = max(peak, pool); fall = max(fall, 1 - pool / peak)
        return fall

    print("\n2. A depositor's worst fall from a peak, by the most the house may lose on the rounds closing at the same time")
    print(f"   (crowds betting to the cap every round; {count} markets share the cap equally, or each takes all of it)")
    for kind in HARD_CROWDS:
        print(f"   {kind}")
        for total in (0.01, 0.005, 0.0025):
            share = total / len(names)
            print(f"     {total:.2%} of the house: BTC alone {worst_fall(kind, ['BTC'], total):4.0%} | {count} markets sharing it "
                  f"{worst_fall(kind, names, share):4.0%} (if they moved apart {worst_fall(kind, names, share, shift=997):4.0%})"
                  f" | {count} markets taking {total:.2%} each {worst_fall(kind, names, total):4.0%}")

    print("\n3. A depositor who acts one minute before the final record of a BTC round is complete")
    btc = markets["BTC"]
    def seen_early(t):
        """The side the final record will land on, as seen 60 s before it closes: four of its five minutes and the last price."""
        end = t + 2 * bench.STEP
        window = [btc["minutes"].get(end - bench.STEP + 60 * j) for j in range(4)]
        last = btc["minutes"].get(end - 60)
        if any(c is None for c in window) or last is None:
            return None
        volume = sum(c[2] for c in window)
        if not volume:
            return None
        return (sum(c[3] for c in window) + last[0] * volume / 4) / (volume * 1.25) > btc["start"][t]
    seen = [(seen_early(t), btc["up"][t]) for t in play]
    seen = [s for s in seen if s[0] is not None]
    print(f"   the side seen a minute early is the right one in {sum(a == b for a, b in seen) / len(seen):.1%} of rounds")
    rng = bench.random.Random(7)
    rounds = []
    for t in play:   # about twenty bettors with random sides, a cap of 1 % of a house of 25,000
        higher = sum(rng.uniform(1, 50) for _ in range(rng.randint(5, 20)))
        lower = sum(rng.uniform(1, 50) for _ in range(rng.randint(5, 20)))
        higher, lower = capped(higher, lower, 250.0)
        rounds.append((seen_early(t), higher, lower, house_result(higher, lower, btc["up"][t])))
    alone = sum(r[3] for r in rounds)
    honest = late = 0.0; entries = 0; later = []
    for i, (side, higher, lower, result) in enumerate(rounds):
        if side is not None and house_result(higher, lower, side) > 0:   # the house is seen to win: enter, same size
            late += result / 2; honest += result / 2; entries += 1
            if i + 5 < len(rounds):
                later.append(sum(rounds[i + d][3] for d in (3, 4, 5)) / 3)   # rounds whose bets close after the request
        else:
            honest += result
    print(f"   over the period the house makes {alone:+,.0f}. With a latecomer of the same size who enters only when the house is"
          f" seen to win, priced at once: the honest depositor keeps {honest:+,.0f}, the latecomer takes {late:+,.0f} ({entries} entries)")
    print(f"   priced once the rounds already closed at the request are settled: per round held, the latecomer gets"
          f" {sum(later) / len(later) / 2:+.1f}, any depositor {alone / len(rounds) / 2:+.1f}. The advantage is gone.")

if __name__ == "__main__":
    main()

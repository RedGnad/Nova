"""Payout check per market (16 Dec 2026): does the 15 % fee keep the house ahead of a bettor fitted on past rounds?
Learns on one 30-day half, plays the other, both ways, and keeps only the bettor's surest rounds.

Usage: python3 -I bench/markets.py <candles.json> bench/bench.py   (candles written by fetch_candles.py)
"""
import importlib.util, math, random, sys
spec = importlib.util.spec_from_file_location("bench", sys.argv[2]); B = importlib.util.module_from_spec(spec); spec.loader.exec_module(B)
times, rec, spots, minutes = B.build_records(sys.argv[1])
us = [k for k in range(290, len(times) - 2) if times[k + 2] - times[k - 288] == 290 * 300]
rows = [B.features(k, times, rec, spots, minutes) for k in us]; up = [1 if rec[k + 2] > rec[k + 1] else 0 for k in us]
h = len(us) // 2
print("break-even win rate at 1.70:", f"{1/1.7:.1%}")
for label, tr, te in (("learn first 30 d, play last 30 d", range(0, h), range(h, len(us))), ("learn last 30 d, play first 30 d", range(h, len(us)), range(0, h))):
    p, _ = B.fit_logistic([rows[i] for i in tr], [up[i] for i in tr])
    s = [(p(rows[i]), up[i], i) for i in te]; ranked = sorted(s, key=lambda x: -abs(x[0] - .5))
    print(label)
    for share in (.25, .10, .05, .02):
        pick = sorted(ranked[:int(len(ranked) * share)], key=lambda x: x[2]); n = len(pick)
        won = [(q > .5) == (y == 1) for q, y, _ in pick]; w = sum(won) / n; se = math.sqrt(w * (1 - w) / n)
        out = []
        for stake in (50.0, 500 / .7):
            tot = low = peak = fall = 0.0
            for x in won:
                tot += -stake * .7 if x else stake; low = min(low, tot); peak = max(peak, tot); fall = max(fall, peak - tot)
            out.append(f"stake {stake:.0f}: pool {tot:+,.0f}, lowest {low:+,.0f}, worst run {fall:,.0f}")
        print(f"  surest {share:4.0%} ({n} rounds) wins {w:.1%} +/- {1.96*se:.1%} | " + " | ".join(out))

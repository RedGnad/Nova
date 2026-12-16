"""Money-rules bench (block 1). Plays the up-or-down round on real one-minute bitcoin history.

The oracle record stamped T is the volume-weighted average of the five minutes before T. A round: bets close at
T0, start price = record(T0 + 5 min), final price = record(T0 + 10 min). The pool pays a fixed multiple of the
stake to the winning side. This script answers: which fee holds against a bettor who studies the history, and
what the pool gains or loses under simple crowds.

Usage: python3 -I bench.py <one-minute-candles.json>   (file written by fetch_candles.py)
"""
import json, math, random, sys

STEP = 300
MAX_STAKE = 50.0        # test dollars, per bet
ROUND_LOSS_CAP = 500.0  # most the pool may lose on one round
FEES = (0.08, 0.10, 0.12, 0.15)


def build_records(path):
    minutes = {row[0]: row[1:] for row in json.load(open(path))}
    first = min(minutes); first += (-first) % STEP
    times, records, spots = [], [], []
    t = first + STEP
    while t in minutes or t < max(minutes):
        window = [minutes[m] for m in range(t - STEP, t, 60) if m in minutes]
        volume = sum(c[2] for c in window)
        if len(window) == 5 and volume > 0 and t in minutes:
            times.append(t); records.append(sum(c[3] for c in window) / volume); spots.append(minutes[t][0])
        t += STEP
    return times, records, spots, minutes


def features(k, times, records, spots, minutes):
    """Everything a bettor can know at T_k, the moment bets close."""
    moves = [math.log(records[j] / records[j - 1]) for j in range(k - 11, k + 1)]
    hour_vol = math.sqrt(sum(m * m for m in moves) / len(moves)) or 1e-9
    day = [math.log(records[j] / records[j - 1]) for j in range(k - 287, k + 1)]
    day_vol = math.sqrt(sum(m * m for m in day) / len(day)) or 1e-9
    last_minute = minutes.get(times[k] - 60)
    minute_move = math.log(spots[k] / last_minute[0]) / hour_vol if last_minute else 0.0
    hour = (times[k] % 86400) / 86400 * 2 * math.pi
    return [
        math.log(spots[k] / records[k]) / hour_vol,          # live price against the last record
        moves[-1] / hour_vol,                                 # last record move
        moves[-2] / hour_vol,                                 # the one before
        sum(moves[-3:]) / hour_vol,                           # last 15 minutes
        sum(moves) / hour_vol,                                # last hour
        hour_vol / day_vol,                                   # calm or nervous
        minute_move,                                          # last minute
        math.sin(hour), math.cos(hour),                       # time of day
    ]


def fit_logistic(rows, labels, epochs=400, rate=0.05):
    n, d = len(rows), len(rows[0])
    mean = [sum(r[i] for r in rows) / n for i in range(d)]
    dev = [math.sqrt(sum((r[i] - mean[i]) ** 2 for r in rows) / n) or 1.0 for i in range(d)]
    scaled = [[max(-5.0, min(5.0, (r[i] - mean[i]) / dev[i])) for i in range(d)] for r in rows]
    weights, bias = [0.0] * d, 0.0
    for _ in range(epochs):
        grad, grad_bias = [0.0] * d, 0.0
        for x, y in zip(scaled, labels):
            p = 1 / (1 + math.exp(-(bias + sum(w * v for w, v in zip(weights, x)))))
            err = p - y
            grad_bias += err
            for i in range(d): grad[i] += err * x[i]
        bias -= rate * grad_bias / n
        weights = [w - rate * g / n for w, g in zip(weights, grad)]
    def predict(r):
        x = [max(-5.0, min(5.0, (r[i] - mean[i]) / dev[i])) for i in range(d)]
        return 1 / (1 + math.exp(-(bias + sum(w * v for w, v in zip(weights, x)))))
    return predict, weights


def main():
    times, records, spots, minutes = build_records(sys.argv[1])
    usable = [k for k in range(290, len(times) - 2) if times[k + 2] - times[k - 288] == 290 * STEP]
    rows = [features(k, times, records, spots, minutes) for k in usable]
    up = [1 if records[k + 2] > records[k + 1] else 0 for k in usable]
    half = len(usable) // 2
    days = (times[usable[-1]] - times[usable[half]]) / 86400
    print(f"{len(usable)} rounds; learning on the first {half}, playing the last {len(usable) - half} ({days:.0f} days)")
    print(f"higher won {sum(up[half:]) / (len(up) - half):.1%} of the played rounds")

    # Why bets close one step before the start window: the same bet with the start record already forming.
    late = [(spots[k] > records[k], records[k + 1] > records[k]) for k in usable[half:] if spots[k] != records[k]]
    print(f"\n0. If bets stayed open until the start record is published, betting the side where the live price")
    print(f"   already is would win {sum(1 for s, y in late if s == y) / len(late):.1%} of the played rounds")

    predict, weights = fit_logistic(rows[:half], up[:half])
    scored = [(predict(rows[i]), up[i]) for i in range(half, len(usable))]
    ranked = sorted(scored, key=lambda s: -abs(s[0] - 0.5))
    print("\n1. A bettor who studied the first half (nine signals, fitted), playing the second half")
    print("   bets on the share of rounds it is surest of | wins | fee that cancels it")
    sharp = {}
    for share in (1.0, 0.5, 0.25, 0.10, 0.05):
        pick = ranked[:max(1, int(len(ranked) * share))]
        wins = sum(1 for p, y in pick if (p > 0.5) == (y == 1)) / len(pick)
        sharp[share] = (wins, len(pick))
        print(f"   {share:5.0%} ({len(pick):5} rounds) | {wins:.1%} | {max(0.0, 1 - 0.5 / wins):.1%}")

    print("\n2. What that bettor takes from the pool in the played period, betting the maximum each time")
    print("   (pool result in test dollars; minus = the pool loses)")
    print("   fee  | payout | on its surest 10% | surest 25% | every round")
    for fee in FEES:
        payout = 2 * (1 - fee)
        cells = []
        for share in (0.10, 0.25, 1.0):
            wins, count = sharp[share]
            cells.append(count * MAX_STAKE * ((1 - wins) - wins * (payout - 1)))
        print(f"   {fee:4.0%} | x{payout:.2f}  | {cells[0]:+13,.0f} | {cells[1]:+10,.0f} | {cells[2]:+11,.0f}")

    print("\n3. Crowds with no skill, and herds, over the played period (pool result, worst run of losses)")
    rng = random.Random(7)
    played = usable[half:]
    def run(crowd, fee):
        payout = 2 * (1 - fee); total = 0.0; peak = 0.0; worst = 0.0; capped = 0
        for idx, k in enumerate(played):
            stake_up, stake_down = crowd(idx, k)
            # a side stops taking bets once its win would cost the pool more than the cap
            limit_up = (ROUND_LOSS_CAP + stake_down) / (payout - 1); limit_down = (ROUND_LOSS_CAP + stake_up) / (payout - 1)
            if stake_up > limit_up: stake_up, capped = limit_up, capped + 1
            if stake_down > limit_down: stake_down, capped = limit_down, capped + 1
            went_up = up[half + idx] == 1
            result = stake_down - stake_up * (payout - 1) if went_up else stake_up - stake_down * (payout - 1)
            total += result; peak = max(peak, total); worst = min(worst, total - peak)
        return total, worst, capped
    def lone(idx, k):                      # one visitor, one bet a round, random side
        s = rng.uniform(1, MAX_STAKE); return (s, 0.0) if rng.random() < 0.5 else (0.0, s)
    def crowd20(idx, k):                   # about twenty bettors, random sides
        a = sum(rng.uniform(1, MAX_STAKE) for _ in range(rng.randint(5, 20))); b = sum(rng.uniform(1, MAX_STAKE) for _ in range(rng.randint(5, 20))); return a, b
    def herd_with(idx, k):                 # everyone bets the direction of the last record, up to the cap
        return (1e9, 0.0) if records[k] > records[k - 1] else (0.0, 1e9)
    def herd_against(idx, k):              # everyone bets against the last record, up to the cap
        return (0.0, 1e9) if records[k] > records[k - 1] else (1e9, 0.0)
    def herd_sharp(idx, k):                # everyone follows the fitted bettor, up to the cap
        return (1e9, 0.0) if scored[idx][0] > 0.5 else (0.0, 1e9)
    for name, crowd in (("one visitor, random side", lone), ("about twenty bettors, random sides", crowd20),
                        ("a herd betting with the last move, to the cap", herd_with),
                        ("a herd betting against the last move, to the cap", herd_against),
                        ("a herd copying the fitted bettor, to the cap", herd_sharp)):
        print(f"   {name}")
        for fee in FEES:
            rng.seed(7)
            total, worst, capped = run(crowd, fee)
            print(f"      fee {fee:4.0%}: pool {total:+12,.0f}   worst run {worst:+11,.0f}   rounds capped {capped}")
    print(f"\nLimits used: {MAX_STAKE:.0f} per bet, {ROUND_LOSS_CAP:.0f} lost at most per round. Three rounds are open at once,")
    print(f"so the pool must hold at least {3 * ROUND_LOSS_CAP:,.0f} above the stakes, plus the worst run it accepts.")


if __name__ == "__main__":
    main()

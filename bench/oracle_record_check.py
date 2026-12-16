import json, math, sys, urllib.request
# Does the oracle's 5-minute record track the spot price at its timestamp or an average of the minutes around it?
R = json.load(open(sys.argv[1])); R = [(int(t), p) for t, p in R]
t0, t1 = R[0][0] - 900, R[-1][0] + 900
u = f"https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1m&limit=1000&startTime={t0 * 1000}&endTime={t1 * 1000}"
K = json.load(urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0"}), timeout=30))
o = {k[0] // 1000: (float(k[1]), float(k[4]), float(k[5]), float(k[7])) for k in K}   # open time -> open, close, base vol, quote vol
def spot(t): return o[t][0] if t in o else None                      # price at second t = open of the minute starting at t
def vwap(a, b):
    q = sum(o[m][3] for m in range(a, b, 60) if m in o); v = sum(o[m][2] for m in range(a, b, 60) if m in o)
    return q / v if v else None
cands = {"spot at T": lambda t: spot(t), "average of T-5min..T": lambda t: vwap(t - 300, t), "average of T..T+5min": lambda t: vwap(t, t + 300), "last minute before T": lambda t: vwap(t - 60, t), "spot at T+5min": lambda t: spot(t + 300)}
print("records", len(R), "| span in seconds between records:", sorted(set(R[i][0] - R[i - 1][0] for i in range(1, len(R)))))
for name, f in cands.items():
    d = []
    for i in range(1, len(R)):
        a, b = f(R[i - 1][0]), f(R[i][0])
        if a and b: d.append(math.log(R[i][1] / R[i - 1][1]) - math.log(b / a))
    rm = math.sqrt(sum(x * x for x in d) / len(d))
    print(f"  step changes vs {name:24}: gap {rm * 1e4:6.2f} hundredths of a percent ({len(d)} steps)")
ch = [math.log(R[i][1] / R[i - 1][1]) for i in range(1, len(R))]
m = sum(ch) / len(ch); num = sum((ch[i] - m) * (ch[i - 1] - m) for i in range(1, len(ch))); den = sum((x - m) ** 2 for x in ch)
same = sum(1 for i in range(1, len(ch)) if (ch[i] > 0) == (ch[i - 1] > 0)) / (len(ch) - 1)
print(f"  oracle's own steps: correlation of one step with the next {num / den:+.2f}; next step goes the same way {same:.1%} of {len(ch) - 1}")
print(f"  typical step {math.sqrt(den / len(ch)) * 1e4:.1f} hundredths of a percent")

"""Fetch one-minute candles (open time, open, close, base volume, quote volume) from Binance's public data endpoint.

Usage: python3 -I bench/fetch_candles.py <symbol> <days> <out.json>
"""
import json, sys, time, urllib.request


def fetch(sym, days, out):
    end = int(time.time() * 1000); rows = {}
    while len(rows) < days * 1440:
        u = f"https://data-api.binance.vision/api/v3/klines?symbol={sym}&interval=1m&limit=1000&endTime={end}"
        d = json.load(urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0"}), timeout=30))
        if not d: break
        for k in d: rows[k[0] // 1000] = [float(k[1]), float(k[4]), float(k[5]), float(k[7])]
        end = d[0][0] - 1
        time.sleep(0.2)
    ks = sorted(rows)
    json.dump([[t] + rows[t] for t in ks], open(out, "w"))
    print(sym, len(ks), "minutes from", time.strftime("%Y-%m-%d %H:%M", time.gmtime(ks[0])), "to", time.strftime("%Y-%m-%d %H:%M", time.gmtime(ks[-1])))


if __name__ == "__main__":
    fetch(sys.argv[1], int(sys.argv[2]), sys.argv[3])

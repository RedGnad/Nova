"""Replays Nova's house on real price history, in one command: npm run replay [days]

Fetches the last days of one-minute candles for bitcoin, ether, solana, XRP and stellar from Binance's public data,
rebuilds the oracle's five-minute averages from them, then plays the house's rules (bench/house.py) against simulated
crowds.
No real user and no real bet is in it. Needs Python 3 and nothing else.
"""
import importlib.util, os, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
SYMBOLS = ("BTCUSDT", "ETHUSDT", "SOLUSDT", "XRPUSDT", "XLMUSDT")
NOTICE = ("A replay of the house on real price history, with simulated crowds.\n"
          "No real user and no real bet is in it: the bettors are rules written in bench/house.py.")


def module(name):
    spec = importlib.util.spec_from_file_location(name, os.path.join(HERE, f"{name}.py"))
    loaded = importlib.util.module_from_spec(spec); spec.loader.exec_module(loaded)
    return loaded


def main():
    days = int(sys.argv[1]) if len(sys.argv) > 1 else 60
    print(NOTICE, "\n")
    folder = os.path.join(HERE, "candles"); os.makedirs(folder, exist_ok=True)
    today = time.strftime("%Y-%m-%d", time.gmtime())
    fetch = module("fetch_candles").fetch
    paths = []
    for symbol in SYMBOLS:
        path = os.path.join(folder, f"{symbol}-{days}d-{today}.json")
        if not os.path.exists(path):
            print(f"Fetching {days} days of one-minute {symbol} candles from Binance's public data")
            fetch(symbol, days, path)
        paths.append(path)
    print()
    module("house").main(paths)
    print("\n" + NOTICE)
    print("What these numbers set in the rules: docs/design.md, page 4.")


if __name__ == "__main__":
    main()

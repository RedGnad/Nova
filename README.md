# Nova

**Bet on the price. Or be the house.**

**Watch it, 71 seconds: https://www.youtube.com/watch?v=o0CN-zE2Lx8** (recorded on the live link, test money).

**A market Stellar doesn't have yet: short price rounds whose other side anyone can fund.** Will stellar, bitcoin,
ether, XRP or solana end higher or lower ten minutes from now? A player bets on it in one tap.
A depositor puts dollars in the house, which takes the other side of every bet, and shares what it wins or loses. The
[Reflector](https://reflector.network) oracle on Stellar sets both prices of a round: nobody signs the result, and
anyone can trigger the settlement.

**Who it is for.** People who already place short bets on prices, and people who want to earn on their dollars and
accept that the house can lose. Neither needs a wallet, a seed phrase or a fee. Whether holders of dollars on Stellar
would use it is not established: so far it was played by us, by internal testers, and from two trial accounts that
are not ours.

**Why this form.** Short bets on a price are where this kind of market has its volume. On Kalshi, the bitcoin "up or
down in 15 minutes" markets that closed between 13 and 15 Dec 2026 traded 980 million contracts, against 76 million
for its hourly "above or below a level" ones. On Polymarket, the five-minute bitcoin market took 64 % of the money of
its up-or-down family in August 2026. And pools that anyone can fund to take the other side of traders hold real
money: about $500 million in Jupiter's, $136 million in Hyperliquid's, on 16 Dec 2026. The evidence against is as
real. Of 100 people who played Polymarket's up-or-down markets in February, fewer than 4 still did in August. Azuro's
betting pool, open to depositors, fell from $10.2 million in November 2024 to $0.05 million in December 2026. Overtime,
whose speed markets are the nearest thing to Nova, has a draft proposal to end public deposits: outside depositors
left when the pool most needed them and came back once it paid. None of these figures is on Stellar. Each has its
source and date in [docs/facts.md](docs/facts.md), "The references".

**Fair to both sides, and measured.**
- No edge for the fastest player. One who watches the live price would win 73 % of the time. Bets close one step
  earlier, where the best of six simple rules wins 55.9 %, measured on 60 days of prices
  ([docs/facts.md](docs/facts.md), "What bettors can do against the round").
- No edge for the last depositor. One who could enter a minute before a round ends would pick the winning side 97 %
  of the time. Deposits and withdrawals wait their turn, so nobody can ([docs/design.md](docs/design.md); below,
  "The house").
- A capped house. It cannot lose more than 0.5 % of its free money at one time. Replayed on 30 days of real prices
  against the hardest crowds tried, its worst fall was 8 % (below, "The house").
- Nobody signs a result: the oracle sets both prices, three guards in the contract refuse a bad one, and anyone can
  trigger the settlement (below, "How a round works").
- Of 515 single changes to the contract's code, the tests catch all 482 that compile and that a caller could see
  (below, "The tests, measured").

**What is staged.** It runs on Stellar testnet with test dollars: numbers inside the contract, worth nothing. Nova,
the operator, seeded the house with 300,000 test dollars, as a depositor like any other. Three demo accounts run by
Nova each bet in about half of the rounds, so that the house moves even when nobody else plays. Each is marked demo in
the contract and on every screen, none is ranked in the leaderboard, and what the house wins from them or pays them is
shown apart from everyone else.

**Play it: https://playnova.up.railway.app** The first tap opens a trial account in this browser and bets, with 100
test dollars, no fingerprint and no sign-up: a key made by the browser, which cannot export it, is the account's only
signer. It is not ranked, and erasing the browser's data loses it. An account that lasts, offered after a result, asks
for the fingerprint twice in a row: once to make it, with 100 test dollars, and once, by itself, to let this browser
bet for it for 7 days. After that a bet is one tap, with no fingerprint and no fee. The same fingerprint finds the
account again in another browser that holds the passkey, once the account kit's indexer has recorded its creation:
between 23 and 62 minutes after it, measured on two accounts, on 18 and 19 Dec 2026. An account made on the earlier
contract of three markets (below) keeps its address: its first bet on this contract asks the fingerprint once more and
starts it again at 100, as played on the live link on 21 Dec 2026: the new key allowed at 00:07:01 UTC, the first bet
in 5 seconds later.

**Where it was tried.** By us and internal testers, and from two trial accounts that are not ours, five bets each, on
the live link: on 27 Dec 2026
([c8e0244f](https://stellar.expert/explorer/testnet/tx/c8e0244f3ca7f3387cee3822e3916323253d102f84056c3a25324eac025e389e))
and on 28 Dec
([acc7110d](https://stellar.expert/explorer/testnet/tx/acc7110d912448080f948a5131b75b326180599c29a5893654ab320ba5fd3f6a)).
The trials below are ours or our testers'.
- From a first tap to the money back, on the live link, 29 Dec 2026, one trial account in a headless Chrome the size
  of a phone: the first bet was in 11 seconds after the tap; five bets, four won and one lost, paid $93.50 for $65
  staked
  ([122c9e7e](https://stellar.expert/explorer/testnet/tx/122c9e7e483e0c29cb6d69499419b1d46c075117fc8b14055af2473cc7dadd91));
  $25 put in the house, then all of it asked back and returned 8 minutes later, to within a cent
  ([92c2a3f1](https://stellar.expert/explorer/testnet/tx/92c2a3f1d45173131950658f73bb00d52f18a39a9aeb4495d691c95ad8040a8b)).
  Closed and opened again, the browser found the same account. Opened the next day, 30 Dec, it still had the account,
  its balance and its five results; one more bet, $5, won and was paid $8.50
  ([496d300c](https://stellar.expert/explorer/testnet/tx/496d300c4a2663de940c43afe5db3ab545eb2b8d5ae85a46d0e3b99b58c29afd)).
- The same first visit in two other browsers, on the live link, 29 Dec 2026, driven by a script on GitHub's machines
  ([its log](https://github.com/RedGnad/Nova/actions/runs/52440972792)): Safari 27.2 on macOS and Firefox 162 on Linux.
  One tap opened a trial account, and its $10 bet was in 11.4 seconds later in the first, 11.5 in the second. Reloaded,
  each found the same account; each bet won and was paid $17, by one call, 36 seconds after the final price was due
  ([52a2e30c](https://stellar.expert/explorer/testnet/tx/52a2e30c6ef37541fb144e4af0ed6a2c77dc7d1ce66b104df8c92060079944c1)).
- On the live link, 21 and 23 Dec 2026: nine bets in three rounds, all settled and paid. In the last round, from Chrome
  on a Mac, one bet on each of the five markets within 5 seconds, then all five settled and the account paid $51 for
  $50 staked, 37 seconds after the final price was due
  ([1af40214](https://stellar.expert/explorer/testnet/tx/1af40214e7154086ca79c899f681963adf82cdfb77306f1cba1e30836d31288f)).
- Two trial accounts on the live link, 23 Dec 2026, each in a headless Chrome recording the entry's video and each
  opened by a first tap with no fingerprint. In the first recording: a $10 bet in 11 seconds after the tap, won and
  paid $17
  ([7eb1953c](https://stellar.expert/explorer/testnet/tx/7eb1953c1a60ba216657b00f506243e368a375e4d81dd17f51087bc93afa3617));
  a second bet lost; $25 put in the house became 24.92 shares. Closed and opened again, the browser found the same
  account. In the recording the video shows: the first $10 bet in 21 seconds after the tap, one resend included, a
  second in about 5 seconds; bitcoin Higher lost, ether Lower won and paid $17
  ([a32055df](https://stellar.expert/explorer/testnet/tx/a32055df74c7f412c92800359e4edc359933ae2dc90bc3649721cd66bdee8ee4));
  $25 put in the house became 24.92 shares.
- The offer of an account that lasts, on the live link, 25 Dec 2026, in a headless Chrome as a first visitor: shown 1.3
  seconds after the result of a won bet
  ([96186cb5](https://stellar.expert/explorer/testnet/tx/96186cb52f9045f4c69a68e4fd4a1c552231bb05bfd2c9ed35535df51eae2456)).
  Neither of its buttons was pressed.
- An account that lasts, seven days on, 25 Dec 2026, on two proof contracts (named under "Proven on testnet"), in a
  headless Chrome with the browser profile that made it on 18 Dec and a virtual passkey. The network's RPC no longer
  knew its creation: the page opened it by itself, the account kit reading that creation from Horizon. Its seven days
  of one-tap bets had ended that day: the next bet asked one fingerprint, which extended them on chain
  ([34df9ad2](https://stellar.expert/explorer/testnet/tx/34df9ad2d7fcead2a757d65ec1cdc521ed6f3649f03ae9124321e1fe43a3e85c)),
  and went in 5 seconds later
  ([1e87aa3e](https://stellar.expert/explorer/testnet/tx/1e87aa3ede3cb79fa452ae61e435998c9c6af0f69ae3cf0011e3863bba02f477));
  the bet after it asked none.
- From a fresh clone of this repository, `npm start`, 23 Dec 2026, on the same Mac: it made its own account for the
  fees, three bets were in within 90 seconds of that, and the round was paid
  ([6f809f94](https://stellar.expert/explorer/testnet/tx/6f809f943db0ee97dba5ff8f4ca06c906e89f2fb2b457da677864df6a2152611)).
- From 16 to 20 Dec 2026 the live link ran three markets on an earlier contract with the same contract code,
  [`CC3YQMVI…`](https://stellar.expert/explorer/testnet/contract/CC3YQMVIVBYMGQV5R3NNYK7KGVRZ5VDU2FSEST5GXAS6STINEYUAQ74O),
  played there in Chrome and in Safari 17.6 on a Mac, each with a passkey. In Safari: the account made, this browser's
  key allowed without a second tap, five bets with no fingerprint, the round paid 35 seconds after its final price was due
  ([918d2382](https://stellar.expert/explorer/testnet/tx/918d2382e259b9d5000418dd5ae472ceb02b09cc164deab11a6964d9298aea9a)).
- On a phone: the first version, with one market, once, on Android in Chrome.

Five pages: **Play**, the five markets and their next round; **one market**, opened from a market's name, with its
last hour of prices and its last rounds; **House**, to deposit or withdraw and see how the house does round by
round; **Leaderboard**, players ranked by what their settled bets made, the house on its own row; **You**, your
results, your bets in play and your share of the house.

## How to run

You need Node 22.12 or later. Nothing to sign up for, no environment variable to set, and no key to ask us for.

```
git clone https://github.com/RedGnad/Nova.git
cd Nova
```

**On a network inside your machine** (Docker required): a whole round lasts about a minute. The prices are made up by
a stand-in for the oracle, and the page says so at the foot of every page. This needs neither testnet nor us.

```
npm run local
```

**On testnet**, against the real oracle and the same contract as ours: a result comes 10 to 15 minutes after a bet.

```
npm start
```

Both commands install what they need, build the page, then serve the game at http://localhost:4300 and print that
address: open it in a browser. The first bet asks no fingerprint; an account that lasts needs a browser that can make a
passkey. On the first run, `npm start` makes a testnet account on your machine (`.nova/payer.json`) and fills it from
the network's free faucet: it pays the network fees of your game, so the player never does.

**The tests of the money rules** (Rust required; the first compilation takes several minutes):

```
npm test
```

**The house replayed on 60 days of real prices** (Python 3 required; it fetches public one-minute candles first). It
is a replay with simulated crowds, not real users: `npm run replay`.

## How a round works

One clock for the five markets: a round of each closes every five minutes.

| Time | What happens |
|---|---|
| T0 - 5 min to T0 | Bets are taken, from 1 to 50 test dollars (the page offers 5, 10 and 25) |
| T0 + 5 min | The oracle publishes the start price: the average of the five minutes before |
| T0 + 10 min | It publishes the final price. Higher or lower wins 1.70 times the stake; equal prices refund |

Bets close before the start price begins to form, because someone watching the live price could otherwise guess it.
If the oracle is missing a price, the round waits 30 minutes, then refunds everyone. A final price more than 10 % away
from the start, up or down, refunds that market's round: one of the two records is taken as wrong.

**The oracle's guards**, all in the contract:

| If the price is | Then |
|---|---|
| stale | it is refused: a record must carry the exact time expected |
| absent or zero | the round waits 30 minutes, then refunds |
| wildly different | a move past 10 % refunds. The largest in 60 days of five-minute averages, rebuilt from public candles (20 Oct to 20 Dec 2026), was 5.9 %, on XRP; 4.6 to 4.9 % on the four others |

**Why one oracle and not two.** Comparing two oracles suits a market that asks whether a price is above a level at
a date. A five-minute round turns on moves of 7 to 9 hundredths of a percent (the median step measured on the feed),
less than two honest sources differ by, so a second source could not say which side won; it could only catch a gross
error, which the three guards above and the house's cap already bound. The free second source on testnet, RedStone's
adapter, was probed on 20 Dec 2026: it has no price for SOL, and its newest bitcoin price was 189 minutes old, with
5 to 241 minutes between records. A record wrong by less than 10 % is not detected: see Limits.

## The house

Every bet is against the house. Anyone can put test dollars in it and receives shares; a share is worth the house's
money divided by its shares. A deposit or a withdrawal gets its price once the rounds already in play are settled, so
nobody picks the moment of their price. The house can lose: it pays winners from its own balance. The most it can
lose on the rounds closing at one time is capped at 0.5 % of its free money, shared by the five markets: 300 test
dollars per market and per round on the seed of 300,000.

**Measured with five markets.** One call settles the five markets of a time and pays up to 25 seats; with 25 seats and
a waiting withdrawal it used 69.8 % of a transaction's tightest limit, the bytes of its events (57.0 % with three), on
a local network whose limits equal testnet's. Replayed on the last 30 days of 20 Oct to 20 Dec 2026, against the three
hardest crowds tried, the house's worst fall from a peak was 8 % with the five sharing the cap, and 34 to 36 % had each
market its own 0.5 %, since the five end on the same side in 52 % of rounds. A replay with simulated crowds, not real
users (`npm run replay`).

## Proven on testnet

| What | Transaction |
|---|---|
| The operator seeds the public contract of five markets with 300,000 test dollars | [9d2e9b62](https://stellar.expert/explorer/testnet/tx/9d2e9b62e4a9d07348fb63aad12734be8d684c4a4cbac0eb0dda5b2621d9ba4b) |
| The live server settles its first round of the five markets, 36 s after the final price's time, and pays both seats; the house loses 6.00 | [0bed5d99](https://stellar.expert/explorer/testnet/tx/0bed5d99e718fa0d68b1aa0c65870e2732b8b008fe7114cc4507d391e7c7cfc9) |
| One call settles the five markets against the real oracle, carries out a waiting withdrawal and pays the seat | [573585fd](https://stellar.expert/explorer/testnet/tx/573585fdc0f7848b1fe0d53c51a2b770c7559e62c9b43c278595e07370b46149) |
| One call settles bitcoin, solana and stellar, then prices a waiting deposit | [7f4a74b1](https://stellar.expert/explorer/testnet/tx/7f4a74b1e852ca681c1d45c2801daa4a07768c27e2c92323297b5cb9c8c8878c) |
| A withdrawal is accepted while the operator has paused the game | [a46615bd](https://stellar.expert/explorer/testnet/tx/a46615bd71890a269b07f4c12b2467fd190011df5f62b64765644f08cc717109) |
| That withdrawal gets its price at the next settlement | [0a378496](https://stellar.expert/explorer/testnet/tx/0a378496747b503389e1b44ab4e10d19e21163ccd787609ff015c362dce084a1) |
| A full side takes a bet again after a bet on the other side | [1e3224a9](https://stellar.expert/explorer/testnet/tx/1e3224a9e793749db2ef73d98facab9eefd256cafb93fc79f7e8d545a8949d57) |
| The oracle has no price: every stake comes back | [10f83410](https://stellar.expert/explorer/testnet/tx/10f834100c57b75eab9c6cebe069825e7a9568a93939a058d68756098b227b3b) |
| The oracle has dropped its records: every stake comes back | [25085af5](https://stellar.expert/explorer/testnet/tx/25085af514061dc562631273d6ea2a6be451251fea988fa7be2907bd72b42329) |

The first two ran on the public contract. The third ran on a proof contract of five markets with the public
contract's code,
[`CBEZ7AMP…`](https://stellar.expert/explorer/testnet/contract/CBEZ7AMPS4PFMMKXJOT45QLSTHGRTCKFFJDZAPKRYNILENXAFXQ472GV),
so that our own tests do not count in the public house's results. The next four ran on the first proof contract,
[`CCHFPJBK…`](https://stellar.expert/explorer/testnet/contract/CCHFPJBK7RMG5O5MIOXTN2JIJ6XYN2L3RVO474HTS7AE7YLHB47JMQCR),
three markets, on 16 Dec 2026, with the code before the 10 % move limit. The two refunds ran on the first version's
contract.

**Check it yourself.** One command reads the public contract on testnet and checks this README against the chain:
the code it runs, its terms, that every test dollar and every share is accounted for, that the demo accounts are
marked, that every round of the last 24 hours was settled and paid, and that the oracle is writing. It needs no key
and makes none, signs nothing and sends nothing. Once the packages are installed (`npm ci`, or a first `npm start`):

```
npm run verify
```

Its output on 20 Dec 2026 at 23:58 UTC, three minutes after the first settlement of the five markets, abridged:

```
ok   Its code is contracts/wasm/house.wasm of this repository (sha256 49dd529da3a07571...)
ok   Terms as the README says: a round every 300 s, bets from $1.00, to $50.00, a win pays 1.7 times the stake, the loss of one time capped at 0.5 % of the free money, a move past 10 % refunds, a new account gets $100.00
ok   Every test dollar is somewhere: balances $30,359.00 + house $299,994.00 + stakes $47.00 + owed $0.00 + deposits waiting $0.00 + withdrawals unclaimed $0.00 = $330,400.00, all ever made $330,400.00
ok   Every share is somewhere: held 300,000 + withdrawals waiting 0 + unclaimed 0 = 300,000 of 300,000
ok   The 3 accounts the README calls demo are marked demo in the contract: CCRVSL...5TUC, CBOV6Z...F4SK, CCYQW6...EGEN
ok   4 times with bets: 1 settled, 3 still in play, 0 waiting for a price; none late
     Settled 36 to 36 s after the final price's time (median 36 s)
ok   Every settled time is paid in full: 2 of 2 seats
ok   XRP: last record $0.7776, for 2026-12-20 23:55 UTC, 3 min 52 s ago

18 checks passed, 0 failed.
```

It exits with 1 if a check fails, and says so of a figure it cannot read instead of showing a zero.

## The event's four criteria, and where to check each

| Criterion | What Nova shows | Where to check it |
|---|---|---|
| Working product | A bet from the first tap to its payout on testnet, against the real oracle, and a house that takes deposits and withdrawals | The live link above; `npm run verify`; the transactions of "Proven on testnet"; `npm run local`, which needs neither testnet nor us |
| Innovation | A prediction market whose other side is one house that anyone can fund, with the oracle's guards in the contract. | "The house" and "The oracle's guards" above; `contracts/house/src/lib.rs` |
| Market fit | Short bets on a price, and pools open to depositors, hold real volume and money elsewhere; the evidence against is given with them. Not established on Stellar: so far played by us, by internal testers, and from two trial accounts that are not ours | "Why this form" above; [docs/facts.md](docs/facts.md), "The references"; `npm run replay` |
| Code quality | Tests of the money rules, checked on every push and measured by mutation; a threat model; what is not done, said | `.github/workflows`, and their runs under Actions; `contracts/house/src/test.rs`; [docs/threats.md](docs/threats.md); "Limits" below |

**Done during the event.** The first reads and measurements are dated 14 and 15 Dec 2026
([docs/facts.md](docs/facts.md)), the first commit 16 Dec 2026, and the history has each step since.

**The tests, measured.** 35 tests of the contract and 116 of what the page and the server share run on every push,
after a format check, clippy with warnings as errors, a TypeScript linter and the type check. One of the contract's
tests plays thousands of random bets, deposits, withdrawals and settlements in any order, on three markets and on
five, and checks the money rules throughout. Mutation testing (cargo-mutants 27.1.0, started by hand), run on 23 Dec 2026
on these 35 tests: of 515 single changes to the contract's code, 32 do not compile, 1 changes nothing a caller can see
and is left out with its reason, and a test fails on each of the other 482. The tests run 98.8 % of the lines of the
contract's main file, `lib.rs`. Both reports are under Actions, "Mutants and coverage". This says the tests notice
these changes, not that the contract is right. Scout 0.3.19, a static analyser that Stellar's docs list, was run on it
by hand on 29 Dec 2026: 150 remarks of eight kinds, each kind answered in [docs/threats.md](docs/threats.md), none that
led to a change. None of this is an audit.

## Limits

- One price source. A wrong record that moves the price by less than 10 % is not seen; the cap bounds what it costs.
- The refund of a move past 10 % is shown by the tests and played on the local network, with a stand-in record
  rewritten 15 % higher; not on testnet: the real oracle has not produced one.
- The operator can pause new bets and new deposits, and lower the limits. It cannot stop a settlement or a withdrawal.
- An account that has lost its test dollars gets no more: the contract gives them at an account's birth only. The page then offers a different account, which starts with 100.
- One person can open several accounts, a trial one at each first tap in a fresh browser: many accounts together can fill one side of a round while the other stays open. Trial accounts are not ranked; accounts opened with a fingerprint can still game the leaderboard.
- A trial account lives in one browser: its key cannot be exported, so erasing the browser's data loses it, with its test dollars. Its key is its only signer and has no end date; our relay pays its calls to our contract only, and never a change of its keys.
- Everything in the contract is public: anyone can read an account's bets, balance and shares by its address.
- The page trusts three things it does not check: our server for its own code, one RPC node for what it reads, and the browser for tying a passkey to this address.
- An account idle for more than 30 days may need its entries brought back on the chain before its next call; not played.
- Finding an account from another browser rests on the account kit's indexer, run by Mercury: it finds an account once it has recorded its creation, which took between 23 and 62 minutes for the two accounts measured, on 18 and 19 Dec 2026.
- An account whose creation was never confirmed stays "not opened" in the browser that made it, never "no account": the account kit keeps no ledger after which that creation could no longer land. Starting a different one is the player's choice. A browser that still holds a trial account opens that one instead.
- The network's fee for a bet moves with the size of testnet's data: usually under 1 test XLM, but up to 230 on 22 Dec 2026. The player never pays it. Above 1, a demo bet is skipped; a player's bet still goes.
- If testnet is reset, everything is erased. `npm run local` does not depend on it.
- Not audited.
- What can go wrong, part by part, and what answers each threat, or that nothing does yet: [docs/threats.md](docs/threats.md).

## What is where

| Folder | Content |
|---|---|
| `contracts/house` | The contract: up to five markets on one clock, the house, deposits and withdrawals |
| `contracts/stand-in-oracle` | Replaces the oracle on the local network only |
| `contracts/wasm` | The compiled contracts. `account` and the two verifiers are OpenZeppelin's, copied from testnet; their licence is in `THIRD-PARTY.md` there |
| `server` | The relay that pays the fees, the keeper that settles each time and plays the demo accounts |
| `web` | The page |
| `scripts` | The start commands, the check of the public contract (`verify.ts`), and what the operator runs: deployment, keys, extending the contract's life, refilling the account that pays the demo bets' fees |
| `bench`, `probe/results` | The readings that set the fee, and those of the technical test |
| `lib` | What the page, the server and the scripts share |
| `docs` | The design, the facts it rests on, and the threat model |
| `design` | The prototype the pages are built from, `app/` |

Contract on testnet, since 20 Dec 2026: [`CC4XTWCGLFRJMQLXHVGBNFBIRNFV4JJUHZQJ7QSF4RSXGS2LVAXRFO4E`](https://stellar.expert/explorer/testnet/contract/CC4XTWCGLFRJMQLXHVGBNFBIRNFV4JJUHZQJ7QSF4RSXGS2LVAXRFO4E),
five markets (XLM, BTC, ETH, XRP, SOL); its demo accounts are `CCRVSLRU…`, `CBOV6ZGK…` and `CCYQW6M2…`. From 16 to
20 Dec 2026 the live link ran three markets (BTC, SOL, XLM) on
[`CC3YQMVIVBYMGQV5R3NNYK7KGVRZ5VDU2FSEST5GXAS6STINEYUAQ74O`](https://stellar.expert/explorer/testnet/contract/CC3YQMVIVBYMGQV5R3NNYK7KGVRZ5VDU2FSEST5GXAS6STINEYUAQ74O),
with the same code; its last round was settled and paid after the switch, and nothing is left open there.
A first version, one market against a pool of our own, ran from 14 to 16 Dec 2026 on
[`CDZRUNETWRU4KHOW4F3MYNQYTTZEEZ647XEBL3OE3AFQVWK65ONOGS7O`](https://stellar.expert/explorer/testnet/contract/CDZRUNETWRU4KHOW4F3MYNQYTTZEEZ647XEBL3OE3AFQVWK65ONOGS7O).
Its code left the repository after its last round was paid; commit `6e2ccfc` is the last that holds it.

The repository was published again on 23 Dec 2026 without our working notes: the steps of the code kept their dates,
and `docs/design.md` and `docs/facts.md` came in on that day in their present form.

Built on [smart-account-kit](https://github.com/stellar/smart-account-kit) and OpenZeppelin's account contracts. The
kit describes itself as unaudited integration software.

## Licence

MIT, in [`LICENSE`](LICENSE). The three OpenZeppelin contracts in `contracts/wasm` keep their own MIT licence, in
[`contracts/wasm/THIRD-PARTY.md`](contracts/wasm/THIRD-PARTY.md).

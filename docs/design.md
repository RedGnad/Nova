# Nova: design

What Nova is, the choices behind it, and what was given up for each. Sources and dates of the figures:
[facts.md](facts.md). What can go wrong: [threats.md](threats.md).

---

## Page 1. What it is, for whom, and what is not established (value)

**One sentence.** Bet on the price. Or be the house.

**What it is.** A person bets test dollars on whether Stellar's XLM, bitcoin, ether, XRP or Solana will be higher or
lower a few minutes later, at a payout shown before the bet. One house takes the other side of every bet, and anyone
can put test dollars in it. The Stellar oracle settles every round; no person picks the result.

**Two people, one product.**
- The player places short bets on prices. They do it elsewhere with money: on Polymarket, bitcoin up or down in
  5 minutes took 64 % of the family's money in August 2026.
- The depositor wants to earn on dollars, and accepts that the house can lose. On Stellar the money is already
  there: about 420 M$ in dollars and yield, and no bet market among 973 ecosystem projects.

**Why an open house.** It exists at scale in trading: Jupiter's pool held 500 M$ and Hyperliquid's 136 M$ on
16 Dec 2026.

**Evidence against, kept in view.** Those two pools peaked at 2,652 M$ and 609 M$ in 2025. Azuro's betting pool
is almost empty and Overtime is closing its own to the public (page 4). On Polymarket fewer than 4 of 100
February players were still playing in August. That holders of dollars on Stellar would play or deposit is a
hypothesis: nothing read supports it.

**Alternatives considered.** One market and a house of our own: the first version, built and working, with
nothing to tell apart from the others. Ranges, levels, events and prize savings: set aside on 15 Dec 2026.


---

## Page 2. What the person does (usability)

**To play**
1. Opens the link: the sentence, what the house holds and won or lost on the last round, the five markets on one
   clock, and the latest bets and payments. All of it before any fingerprint. No wallet extension, no seed phrase.
2. Picks a stake of 5, 10 or 25 (the contract takes 1 to 50, page 4), taps Higher or Lower on a market. A tap can be
   undone for 1.6 s; nothing is signed before.
3. The first tap opens a trial account in this browser by itself, with 100 test dollars, said to be test money: no
   fingerprint, no sign-up. Its bet is in about 15 s after the tap (measured, below). Every later bet is one tap,
   confirmed in about 4 s.
4. Watches the bet on its market's card: one strip counts down to the result, then says it is being paid, then shows
   the two prices and what came back. A price that is late, or a refund, is said there with its reason.
5. At the result, a win is paid into the balance. A loss is stated and never celebrated. The settlement is linked
   on the explorer from the market's page and from You.
6. Once, after a result and with nothing in play, an account that lasts is offered: ranked, found again by the
   fingerprint in another browser, from 100 test dollars again. Two fingerprints open it (18 s, then the second key);
   the trial account is left with its dollars, and its bets in play are still paid to it. Offered too from You and
   the leaderboard; "I already have an account" opens one made before, after saying what is left.

**To be the house**
1. Opens House: what it holds, what 100 test dollars put in at the start are worth now, the result of each of the
   last 48 rounds, the worst fall, what is at risk now, and "The house can lose." Next to the house's result since the
   start stand its two parts, read from the contract: from demo accounts and from everyone else.
2. Deposits from the same balance, in one tap. The screen shows when the price of the deposit will be set.
3. Follows the share in dollars and in percent. Asks for it back at any time, with the same wait.

**Leaderboard.** Players ranked by the net result of their settled bets, the house on its own row, since the start or
over the last 24 hours: the first ten, then the player's own row. Demo bettors are not ranked; their total is shown
apart. Trial accounts are not ranked either: an account is one when its first signer, read on the chain, is not a
fingerprint. Known limit: one person can open several accounts with a fingerprint and show the best.

**One market.** Opened from a market's name: its card, the oracle's last hour of records and the last eight rounds,
each with its two prices, its result and the link to its settlement.

**You.** The player's results with their links, the bets in play, the share of the house, and the account: its
address and until when bets take one tap. A trial account says it lives in this browser only and is not ranked, that
erasing the browser's data loses it, and offers an account that lasts.

A figure the page has not read yet is shown as unknown, never as zero. The prototype the screens are built from is in `design/app/`.

Any step that waits shows what is running and for how long.

**Why the first bet needs no fingerprint.** Two fingerprints before a first bet were two prompts before anything was
seen. A trial account is made by the kit's own code, with one key made and kept by the browser, which cannot be
exported, as its only signer: the first tap opens it and bets. On a proof contract on 23 Dec 2026, measured on the
page in ten fresh browsers: nine of ten first bets in within 13.0 s of the end of their Undo time; the page says about
15 seconds. The price: it lives in one browser, is not ranked, and its key signs for it with no end date. An account
that lasts keeps today's two fingerprints: the kit creates it with one general rule, so a limited key needs a second
signature, asked right after the first. A bet that arrives after its round closed is refused by the contract and
nothing is taken.

**The compromise that matters: the wait.** The result comes 10 to 15 minutes after the bet. Polymarket answers
in 5 minutes, Kalshi's most traded market runs 15. The cause is the price source (page 3), not a choice of pace.
For somebody who clones it: the repository runs a whole round in seconds on a local network with a stand-in
oracle, as its tests do. The live link keeps the real pace. No simulated result is ever shown as a real one.

**Account.** `stellar/smart-account-kit` (the Foundation's own kit): a fingerprint signer, plus a second key made and
kept by the browser, which cannot be exported. The chain lets that key call our contract only, until its end date,
7 days later (the length of the kit's own stored session). After that, the next bet asks for one fingerprint again.
Run end to end on testnet on 15 Dec 2026: 17 calls out of 17 with no new prompt. A trial account has one key, kept the
same way, as its only signer; our relay pays its calls to our contract only, and never a change of its keys.
Alternative considered: a wallet extension (one more install and a prompt per bet).

**Where the test dollars live.** Inside our contract, as a balance per account, with no separate token. A real token
would cost a third fingerprint and twice the fee per bet, and the second key could then send it to anyone.
The price of this choice: the balance does not show in a Stellar wallet.

**The second key** can bet, deposit and withdraw for its player only, within the limits of page 4 and until its end
date. Whoever takes over that browser can lose the test dollars, never send them to somebody else. This holds as long
as the contract has no function that sends a player's balance or shares to somebody else: it must have none.

**Who pays the fees.** Never the player: a Stellar contract account cannot pay its own. The page sends each signed
call to our relay, a small server in the repository, which accepts only calls that create an account (with a
fingerprint or a trial key), allow the second key of an account opened by a fingerprint, or reach our contract.
| Where it runs | Who pays |
|---|---|
| the live link | OpenZeppelin's hosted relay, with our access key kept on the server. If it stops answering, our own funded testnet account |
| a clone | an ordinary testnet account that the start command creates on that machine and fills with 10,000 free test XLM from the network's own faucet. No key of ours, no sign-up |
An ordinary account sends one transaction per ledger, so one every 5 seconds: enough for one person alone, not for a
crowd, which is why the live link uses the hosted relay. Run on the local network, where an ordinary account pays
every fee; on testnet from a fresh clone, not run yet.

**Markets.** XLM, bitcoin, ether, XRP and Solana, in that order, on one clock (page 4).


---

## Page 3. Price, settlement, actors, attacks (proofs)

**Price source: Reflector Pulse, the only one that anybody can still run months later, free and without a key.**
| Source on Stellar | Cadence | Access | Fit |
|---|---|---|---|
| Reflector Pulse | one record every 5 minutes, kept 12 h on testnet (probed) | free, no key | chosen |
| Reflector Beam | faster | prepaid in XRF; not in the official testnet list | no |
| Pyth Pro | real time | subscription, 14-day trial | no: a trial that ends is a dead demo |
| Chainlink Data Streams | real time | account allowlisted by Chainlink | no |
| Chainlink Data Feeds, RedStone | on a price deviation or a heartbeat | free | no: no fixed step |
The references settle on a price every second (Chainlink for Polymarket, Pyth for Overtime). That is not
available here without a subscription or an allowlist; this sets the pace of the product.

**What a Pulse record is.** Measured on 143 records: the record stamped T is the volume-weighted average of the
five minutes before T, across about ten exchanges, not the price at T.

**The round, built on that fact.** Bets close at T0. Start price = record of T0 + 5 min. Final price = record of
T0 + 10 min. Higher wins if final > start, Lower if final < start, equal refunds.
Why bets close before the start window begins: if they stayed open until the start record is published, a bettor
who looks at the live price wins 73 % of the time (measured on 60 days). Closed one step earlier, the best of six
simple rules wins 55.9 %.

**Settlement.** Anyone can call it once both records exist; the contract reads `price(asset, timestamp)` itself,
twice per market in the same call: ten reads for five markets (measured on testnet with the real oracle, one seat and
one request: 9.18 M instructions, 2.3 % of the computing limit of a transaction, fee 0.0017 XLM). Our server calls it
for every round that has bets, so that nobody has to be there.
Guards: the record's timestamp must be exactly the expected one; a missing or zero record, or a round not
settled while the oracle still keeps its records, refunds every bet of the round. An absent record comes back as
"nothing", not as an error: the contract must treat it as a refund, not stop on it. A final price more than 10 % away
from the start price, up or down, refunds that market's round: one of the two records is taken as wrong. Measured on
60 days of five-minute averages for the five markets (20 Oct to 20 Dec 2026), 17,398 steps each: the largest move was
5.9 %, on XRP, and 4.6 to 4.9 % on the four others, so this would never have been used. It is not a second source: a record wrong by less than 10 % is not seen, and the cap of page 4
bounds what it can cost the house. Alternative considered: comparing with a second oracle. The others write on a price
move or a heartbeat, not every five minutes, so the comparison would depend on the moment somebody calls the settlement.
A record that is missing means "wait" for 30 minutes after the final price is due, then "refund". Otherwise a losing
player could ask for the settlement just before the price is published and get the stake back.

**Actors.** Player: bets, claims. Depositor: puts test dollars in the house, asks for them back (page 4). Anyone:
settles a round, carries out a deposit or a withdrawal that is due. Operator (us): seeds the house as a depositor,
may lower the limits, may pause new bets and new deposits, may top up a demo bettor. Relay (us): pays the fees and passes on calls
signed by the player; it can neither sign nor change one. Oracle: a cluster of nodes, more than half must sign each
record.

**How the data stays alive.** On Stellar, data that nobody extends expires: 7 days
for lasting data, 1 hour for temporary data, and writing it again extends nothing (measured).
- The contract and its code: extended to the network's maximum on 21 Dec 2026 for the contract of five (`npm run
  extend`, 179 days, so to mid June 2027; read back by `npm run verify`), as the contract of three was
  on 16 Dec 2026. Each bet, deposit or withdrawal also extends the contract's entry to 30 days, never shortens it. This leaves months of margin. Paid: 3.12 test XLM for the contract's entry,
  14.16 for its code; the operator's account gets 10,000 free.
- Balances, rounds and the player's own account: each bet extends the ones it touches to 30 days, paid with the
  fee (run for the account: 0.033 XLM). Somebody who comes back three weeks later finds the same account.
- Nothing that counts is stored as temporary data. Past 30 days unused, data is archived and comes back at its
  next use (official docs, not observed by us).
- What we cannot prevent: a reset of testnet, which erases everything, the oracle included. None is scheduled for
  2026; the 2027 dates are not announced, and come with at least two weeks' notice. The "How to run" section
  therefore starts with the local run, which needs neither testnet nor us.

**Attacks looked at.** Reading the live price before the start (closed by the timing above). Betting against the
last move (bounded by the fee and the limits of page 4). Many accounts to pass a per-person limit (the limit
that counts is per round, not per person). A bet sent at the last second (the contract compares the ledger time
with T0). A wrong or absent price (refund). A stolen second key (it can bet, not withdraw: page 2). Somebody using
our relay for their own calls (it accepts ours only: page 2).


---

## Page 4. Money rules and failure

**Who is on the other side.** The house: one pool of test dollars that takes the other side of every bet on every
market. Anyone can put test dollars in it and receives shares; a share is worth the house's money divided by the
shares. The operator seeds it as a depositor like any other, and the House page says so ("Nova put in the first $300,000 of
test money"). Demo bettors,
accounts the operator runs, keep the house moving when nobody else plays: each is marked demo in the contract and on
every screen, and none is ranked in the leaderboard. The operator may top up a demo account; every top-up is public.
What the house earns from them is money the operator made, so every screen that shows the house's result since the
start shows that part apart. The operator places no bet of its own on the public contract: the proofs run on another one.
Why: every bet of this kind is placed against a house (Overtime, Closer); here the house is open.
Evidence against, kept in view: Overtime is ending public deposits (OIP-265, draft of 22 Jun 2026: outside
depositors left when results were weak and came back once yields were proven, taking about half the profits), and
Azuro's pool fell from 10.16 M$ in Nov 2024 to 0.05 M$ in Dec 2026. People who fund a house leave when it loses:
the page shows that risk, it does not hide it.

**Markets.** XLM, BTC, ETH, XRP and SOL, in that order, on one clock, with the round of page 3: the most the contract
takes. They run on the public contract since 20 Dec 2026, 23:35 UTC.
From 16 to 20 Dec 2026 three ran (BTC, SOL, XLM), on a contract of their own with the same code.
Why five: on Kalshi's fifteen-minute markets ETH and XRP are the most traded after bitcoin, which takes 85 % of the
contracts; three read as narrow. A first measure on 60 days had
kept ETH and XRP out (on them the house lost in half the months on the fitted bettor's surest rounds); it did not hold
when measured again on twelve assets: on the bettor's surest tenth the house is ahead on all of them and bitcoin is
the one read best, and on the surest fiftieth the bettor passes the break-even on most, bitcoin included, on 171
rounds that tell nothing apart. What bounds the house is the cap, not the choice of assets. What five changed: the cap
of a time is split in five (below); a new contract, so every account and its history started again; the pages for
five cards. Set aside: the oracle's other cryptos (they pass the measure, nobody trades them on Kalshi; MATIC has no
record on the feed), currencies and gold (the feed repeats their prices: 33 to 97 % of their rounds would end equal
and be refunded, and every weekend round). (`bench/markets.py`, `bench/feed_ties.mjs`, `docs/facts.md`)

**Payout.** Fixed and shown before the bet: 1.70 times the stake, so a fee of 15 %. The fee is the house's edge and
goes to the house, so to its depositors; the operator earns only through its shares. The margin is thin: on bitcoin
the fitted bettor's surest tenth wins 58.1 % of rounds, and the house breaks even at 58.8 %.

**Limits.** Bets from 1 to 50 test dollars; 100 given to a new account. On all the rounds that close at the same
time, the house loses at most 0.5 % of its free money, split equally between the five markets; when one side of a
market reaches its part, that side closes until the other catches up. Free money: the house's money minus pending
withdrawals minus the most that open rounds can still cost. Seed of 300,000 test dollars, so 300 per market and
per round at the start (500 with three). Replayed on the last 30 days of 20 Oct to 20 Dec 2026, against the three
hardest crowds tried: worst fall from a peak 8 % with the five sharing the cap (8, 6 and 10 % with three on the same
candles), and 34 to 36 % if each market had its own 0.5 %, because the five end on the same side in 52 % of rounds
(two of them in 70.9 to 84.2 %). (`bench/house.py`)

**Deposits and withdrawals.** From the same balance as bets, from 1 test dollar. A request cannot be cancelled. It
is carried out once every round whose bets closed before the request is settled: 5 to 10 minutes, up to 40 if the
oracle misses a record (page 3). A deposit is priced at the share value at that moment and takes part in every
result settled after it. A withdrawal is paid at the share value at that moment and leaves the free money as soon
as it is requested. Why: a person who could enter at once, a minute before a round ends, picks the winning side
97.2 % of the time and takes 62 % of the other depositors' gains; carried out later, the advantage is gone (47.7
against 48.4 per round held, bitcoin, on the 30 days played from 17 Nov to 16 Dec 2026; run again on 21 Dec 2026).
(`bench/house.py`)

**What must always hold.** Test dollars are created only when an account is opened, when the house is seeded, or
by a public demo top-up. Player balances, the house's money, open stakes and pending deposits always add up to
what was created. The house's money never falls below what open rounds can owe. A bet is paid or refunded once,
never both. A request is carried out once. The loss of the rounds closing at one time never passes its cap. These
are the automated tests asked for (tests on money paths).

**Failure.** Oracle silent, a price too far from the start, or round not settled in time: stakes come back, nothing is kept. A pause stops new
bets and new deposits only: bets already placed are still settled by the oracle or refunded without it, and
withdrawals keep working, so the operator can neither cancel a round the house is about to lose nor keep
depositors in.


---

## Page 5. Out, law, and what each next block must establish

**Out of this version.** Real money and mainnet. Markets beyond the five, the most the contract takes. Ranges and events. Selling a bet back
before the result. Selling or sending a share. Quests and referral. A market anyone can create.

**Law.** Test money on testnet only. Before any real money, two questions are for a lawyer, country by country: the status of
prediction markets, and that of taking other people's deposits.

**Not established**
| Unknown | Answered by |
|---|---|
| Three markets settled on one clock within the network's limits, and what it costs | answered on 16 Dec 2026: yes. 25 accounts on the three markets, a deposit and a withdrawal in one call use at most 56 % of a limit (event bytes). |
| Five markets settled on one clock within the network's limits | answered on 20 Dec 2026: yes. 25 seats on the five markets and a withdrawal in one call use at most 69.8 % of a limit (event bytes), on a local network whose limits equal testnet's; one call of one seat against the real oracle on testnet, 2.3 % of the instructions. |
| Deposits and withdrawals under real play, demo bettors included | the build, on testnet |
| Whether anyone would play or deposit with real money | not answered |

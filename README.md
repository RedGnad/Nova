# Nova

Will bitcoin, solana or stellar end higher or lower ten minutes from now? Bet on it in one tap, or be the house that
takes the other side of every bet. Nova is for anyone who wants to try a market settled by a public oracle, with no
wallet, no seed phrase and no fee. The [Reflector](https://reflector.network) oracle on Stellar sets both prices of a
round: nobody signs the result, and anyone can trigger the settlement.

**What is staged.** It runs on Stellar testnet with test dollars: numbers inside the contract, worth nothing. Nova,
the operator, seeded the house with 300,000 test dollars, as a depositor like any other. Three demo accounts run by
Nova bet when nobody else plays, so that the house moves. Each is marked demo in the contract and on every screen,
none appears in the leaderboard, and what the house wins from them or pays them is shown apart from everyone else.

**Play it: https://playnova.up.railway.app** One fingerprint makes an account with 100 test dollars. The first bet
asks for the fingerprint once more. After that a bet is one tap, with no fee, for 7 days. The same fingerprint finds
the account again in another browser that holds the passkey.

## How to run

You need Node 22.12 or later. No account, no key and no sign-up.

**On a network inside your machine** (Docker required): a whole round lasts about a minute. The prices are made up and
the page says so. This needs neither testnet nor us.

```
npm run local
```

**On testnet**, against the real oracle and the same contract as ours: a result comes 10 to 15 minutes after a bet.

```
npm start
```

Both commands install what they need, then open the game at http://localhost:4300. On the first run, `npm start` makes
a testnet account on your machine (`.nova/payer.json`) and fills it from the network's free faucet: it pays the network
fees of your game, so the player never does.

**The tests of the money rules** (Rust required; the first compilation takes several minutes):

```
npm test
```

**The house replayed on 60 days of real prices** (Python 3 required; it fetches public one-minute candles first). It
is a replay with simulated crowds, not real users: `npm run replay`.

## How a round works

One clock for the three markets: a round of each closes every five minutes.

| Time | What happens |
|---|---|
| T0 - 5 min to T0 | Bets are taken, from 1 to 50 test dollars |
| T0 + 5 min | The oracle publishes the start price: the average of the five minutes before |
| T0 + 10 min | It publishes the final price. Higher or lower wins 1.70 times the stake; equal prices refund |

Bets close before the start price begins to form, because someone watching the live price could otherwise guess it.
If the oracle is missing a price, the round waits 30 minutes, then refunds everyone. A final price more than 10 % away
from the start, up or down, refunds that market's round: one of the two records is taken as wrong.

## The house

Every bet is against the house. Anyone can put test dollars in it and receives shares; a share is worth the house's
money divided by its shares. A deposit or a withdrawal gets its price once the rounds already in play are settled, so
nobody picks the moment of their price. The house can lose: it pays winners from its own balance. The most it can
lose on the rounds closing at one time is capped at 0.5 % of its free money.

The transactions that show it on testnet (wins, losses, refunds, deposits, withdrawals, a full side) are in
[the notes](the notes).

## What is where

| Folder | Content |
|---|---|
| `contracts/house` | The contract: three markets on one clock, the house, deposits and withdrawals |
| `contracts/stand-in-oracle` | Replaces the oracle on the local network only |
| `contracts/wasm` | The compiled contracts. `account` and the two verifiers are OpenZeppelin's, copied from testnet |
| `server` | The relay that pays the fees, the keeper that settles each time and plays the demo accounts |
| `web` | The page |
| `scripts` | The start commands, and what the operator runs: deployment, keys, extending the contract's life |
| `bench`, `probe/results` | The readings that set the fee, and those of the technical test |
| `lib` | What the page, the server and the scripts share |
| `docs` | The design, the facts it rests on, and where the project stands |

Contract on testnet: [`CC3YQMVIVBYMGQV5R3NNYK7KGVRZ5VDU2FSEST5GXAS6STINEYUAQ74O`](https://stellar.expert/explorer/testnet/contract/CC3YQMVIVBYMGQV5R3NNYK7KGVRZ5VDU2FSEST5GXAS6STINEYUAQ74O).
A first version, one market against a pool of our own, ran from 14 to 16 Dec 2026 on
[`CDZRUNETWRU4KHOW4F3MYNQYTTZEEZ647XEBL3OE3AFQVWK65ONOGS7O`](https://stellar.expert/explorer/testnet/contract/CDZRUNETWRU4KHOW4F3MYNQYTTZEEZ647XEBL3OE3AFQVWK65ONOGS7O).
Its code left the repository after its last round was paid; commit `1773165` is the last that holds it.

Built on [smart-account-kit](https://github.com/stellar/smart-account-kit) and OpenZeppelin's account contracts. The
kit describes itself as unaudited integration software, and Nova's own contract has not been audited.

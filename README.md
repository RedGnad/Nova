# Nova

Will bitcoin be higher or lower in a few minutes? Bet test dollars on it, against a pool that always takes the other
side at a payout shown before the bet. The [Reflector](https://reflector.network) oracle on Stellar settles the round:
nobody signs the result, and anyone can trigger it.

**Play it: https://playnova.up.railway.app** One fingerprint makes an account with 100 test dollars, with no wallet and
no sign-up. The first bet asks for the fingerprint once more. After that a bet is one tap, with no fee, for 7 days.

**Test money on testnet only.** The test dollars are numbers inside the contract and are worth nothing.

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

Both commands install what they need, then open the game at http://localhost:4300. The second version, three markets
and a house anyone can put test dollars in, is being built: with either command it opens at http://localhost:4300/next/. On the first run, `npm start` makes
a testnet account on your machine (`.nova/payer.json`) and fills it from the network's free faucet: it pays the network
fees of your game, so the player never does.

**The tests of the money rules** (Rust required; the first compilation takes several minutes):

```
npm test
```

## How a round works

| Time | What happens |
|---|---|
| T0 - 5 min to T0 | Bets are taken |
| T0 + 5 min | The oracle publishes the start price: the average of the five minutes before |
| T0 + 10 min | It publishes the final price. Higher or lower wins 1.70 times the stake; equal prices refund |

Bets close before the start price begins to form, because someone watching the live price could otherwise guess it.
If the oracle is missing a price, the round waits 30 minutes, then refunds everyone.

The transactions that show it on testnet, a win, a loss and a refund, are in [the notes](the notes).

## What is where

| Folder | Content |
|---|---|
| `contracts/nova` | The contract: bets, settlement, the pool |
| `contracts/stand-in-oracle` | Replaces the oracle on the local network only |
| `contracts/wasm` | The compiled contracts. `account` and the two verifiers are OpenZeppelin's, copied from testnet |
| `server` | The relay that pays the fees, and the settler that calls the settlement of each round |
| `web` | The page |
| `scripts` | The start commands, and what the operator runs: deployment, keys, extending the contract's life |
| `bench`, `probe/results` | The readings that set the fee, and those of the technical test |
| `lib` | What the page, the server and the scripts share |
| `docs` | The design, the facts it rests on, and where the project stands |

Contract on testnet: [`CDZRUNETWRU4KHOW4F3MYNQYTTZEEZ647XEBL3OE3AFQVWK65ONOGS7O`](https://stellar.expert/explorer/testnet/contract/CDZRUNETWRU4KHOW4F3MYNQYTTZEEZ647XEBL3OE3AFQVWK65ONOGS7O)

Built on [smart-account-kit](https://github.com/stellar/smart-account-kit) and OpenZeppelin's account contracts. The
kit describes itself as unaudited integration software, and Nova's own contract has not been audited.

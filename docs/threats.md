# Nova: threat model

Written on 18 Dec 2026 on the STRIDE template of Stellar's docs ("Threat Modeling How-To Guide" and "STRIDE Threat
Model Template", `developers.stellar.org/docs/build/security-docs/threat-modeling/`, read 18 Dec 2026), and answering
its four questions. Nova runs on Stellar testnet with test dollars: numbers inside the contract, worth nothing.
Brought to the public contract of five markets on 20 Dec 2026: it runs the same code as the contract of three it
replaced, so every guard and test below holds for it; what five markets changed is said where it touches an answer.

Each threat ends in exactly one of:
- **Guard**: the file and function that refuse it;
- **Test**: the test that shows it, in `contracts/house/src/test.rs` unless said otherwise;
- **Proof**: a transaction on testnet;
- **Limits**: a line of the README's "Limits";
- **Open**: nothing of ours answers it yet.

## 1. What are we working on?

### The parts

| Part | Who runs it | What it holds | What crosses to and from it |
|---|---|---|---|
| **The page** | Our server sends it; it runs in the player's browser | The calls the page signed and has not seen land (the browser's local storage): nonce, round, side, amount | Reads from the RPC node; unsigned calls with one signature to our relay; the network's settings from our server |
| **The passkey** (first key of the browser) | The player's device | A key that never leaves the device, used with a fingerprint | Signs the account's creation, and the rule that allows the second key |
| **The second key** | The player's browser | An Ed25519 key made by the browser and kept in its database, which the browser refuses to export | Signs bets, deposits and withdrawals without a fingerprint, for 7 days |
| **The trial key** | The browser of a player with no fingerprint account | An Ed25519 key made and kept as the second key is, the only signer of its trial account | Signs the trial account's creation, with the kit's public deployer key, and then its bets, deposits and withdrawals, with no end date |
| **The player's account** | Stellar testnet | OpenZeppelin's account contract (code `c514d35e…`), the passkey and the second key's rule; for a trial account, the trial key alone | Authorises the calls of its keys to our contract |
| **Our server** (relay, feed, keeper) | Railway, service `nova` | The hosted relay's access key and the spare account's key, in the host's secret settings | Takes the page's calls and pays their fees; reads the contract's events for the feed; settles, pays and plays the demo accounts |
| **The hosted relay** | OpenZeppelin Channels, testnet | Its own fee accounts | Our server's calls in, transactions out |
| **The spare account** | Our server | Test XLM for fees; it is also the **demo runner** `GAD6673IY7ALLNLEF5DZQ4VC7VWPSMEDCVV5TDPGFCQSQFWPZ7BGNXPV` | Pays when the hosted relay sends nothing; signs the demo accounts' bets |
| **The operator key** `GA45IUIJ5B2HOHHGPHDACBDTAFSMCK7S3DILF447AHFFGO5EDFCRXTBA` | The operator's machine, outside the repository | The operator's role in the contract, and its shares in the house | Seeds the house, opens and tops up demo accounts, lowers the limits, pauses; deploys and extends the contract's life |
| **The contract** `CC4XTWCGLFRJMQLXHVGBNFBIRNFV4JJUHZQJ7QSF4RSXGS2LVAXRFO4E` (since 20 Dec 2026, 23:35 UTC; before, `CC3YQMVIVBYMGQV5R3NNYK7KGVRZ5VDU2FSEST5GXAS6STINEYUAQ74O`, three markets, same code) | Stellar testnet | Every balance, share, bet, round and request; the terms fixed at its birth; five markets | Calls the oracle for two records per market and time: ten per time |
| **The oracle** `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63` | Reflector | A price per asset every five minutes | Answers `price(asset, timestamp)` |
| **The RPC node** `soroban-testnet.stellar.org` | Stellar | Nothing of ours | Answers the page, the keeper and `npm run verify` |

### How they talk

```mermaid
flowchart LR
  subgraph Device["Player's device"]
    Passkey[Passkey]
    Page[Page]
    Second[Second key]
  end
  subgraph Host["Our server, Railway"]
    Relay[Relay]
    Feed[Events feed]
    Keeper[Keeper and demo runner]
  end
  subgraph Others["Third parties"]
    Hosted[Hosted relay]
    RPC[RPC node]
    Oracle[Reflector oracle]
  end
  subgraph Chain["Stellar testnet"]
    Account[Player's account contract]
    House[Nova contract]
  end
  Operator[Operator's machine]

  Passkey -- "signs creation and the second key's rule" --> Page
  Second -- "signs bets, deposits, withdrawals" --> Page
  Page -- "call + one signature" --> Relay
  Relay -- "pays the fee" --> Hosted
  Hosted --> Chain
  Page -- "reads" --> RPC
  Keeper -- "settle, pay, collect, demo bets" --> Chain
  Feed -- "reads events" --> RPC
  Page -- "latest events" --> Feed
  Account -- "authorises" --> House
  House -- "price(asset, time)" --> Oracle
  Operator -- "seed, demo, limits, pause" --> House
```

Trust boundaries: the player's device; our server; the three third parties; and the chain, where the contract's rules
hold whoever sends the call. The relay protects our fee budget, not the players: the chain checks every signature.

Two facts shape everything below. The contract holds no token: its dollars cannot leave it, and no call moves an
account's dollars to another account. And the contract cannot be changed: no call replaces its code, its oracle or
its operator.

## 2. What can go wrong?

| Threat | Issues |
|---|---|
| **S**poofing | **Spoof.1** (contract) Someone bets, deposits or withdraws for another player's account. **Spoof.2** (operator key) Someone seeds the house, opens a demo account, lowers the limits or pauses in the operator's place. **Spoof.3** (operator key) Someone makes demo dollars in the operator's place. **Spoof.4** (demo runner) Someone other than the runner signs a demo account's bets. **Spoof.5** (oracle) Another contract answers as the oracle. **Spoof.6** (passkey) Another site uses the player's passkey. **Spoof.7** (relay) Our relay pays to make an account at an address that does not belong to its passkey or its trial key. **Spoof.8** (player's account) Someone who learns a passkey's identifier before its account is made makes an account at that address with a key of their own. |
| **T**ampering | **Tamper.1** (relay, hosted relay) A signed call is changed on its way: amount, side, round. **Tamper.2** (relay) The relay pays for a call whose signature is for another call. **Tamper.3** (contract) A bet goes in after the start price begins to form. **Tamper.4** (oracle) A record of another time is used for a round. **Tamper.5** (oracle) A wrong record moves the price by less than 10 %. **Tamper.6** (oracle) A wrong record moves the price by more than 10 %. **Tamper.7** (contract) A settler makes the oracle's read fail on purpose, with too few resources or an incomplete footprint, so that a round refunds. **Tamper.8** (contract) A depositor or a withdrawer picks the share value by choosing the moment. **Tamper.9** (contract) A time is settled twice, or before an earlier one. **Tamper.10** (contract) A bet is paid twice. **Tamper.11** (page) The page our host sends is changed. **Tamper.12** (page) The page shows a balance or a stake the chain does not hold. **Tamper.13** (RPC node) The RPC node answers false data. |
| **R**epudiation | **Repudiate.1** (player) A player says a bet, a deposit or a withdrawal was not theirs. **Repudiate.2** (operator) The operator denies making demo dollars. **Repudiate.3** (operator) The operator denies a pause or a lowered limit. **Repudiate.4** (keeper) Nova denies a round's result. |
| **I**nformation disclosure | **Info.1** (contract) Every bet, balance and share of an account can be read by anyone, by its address. **Info.2** (our server) The hosted relay's access key or the spare account's key leaks. **Info.3** (second key, trial key) The second key or a trial key is copied out of the browser. **Info.4** (our server) A request reads a file outside the built page. **Info.5** (our server) Visitors' network addresses are kept. |
| **D**enial of service | **DoS.1** (relay) One visitor floods the relay. **DoS.2** (relay) Many visitors together drain the fee budget. **DoS.3** (hosted relay) The hosted relay stops answering. **DoS.4** (keeper) Our keeper stops. **DoS.5** (oracle) The oracle misses a record. **DoS.6** (oracle) A record too large to count stops every settlement. **DoS.7** (contract) A time has more bets than one call can pay. **DoS.8** (contract) Many accounts, each with its welcome dollars, fill one side of a round. **DoS.9** (operator key) The operator pauses. **DoS.10** (contract) The house cannot pay a winner. **DoS.11** (contract) An account's entry grows without bound. **DoS.12** (our server) A huge request. **DoS.13** (contract) An account idle for more than 30 days finds its entries archived. **DoS.14** (contract) The contract's code or entry expires. **DoS.15** (chain) Testnet is reset. **DoS.16** (page) The account a browser made does not open, because its creation is older than the RPC's history, a source does not answer, or one failed read made the account kit mark it as not yet created: the page takes it for no account, and a tap makes a second one. **DoS.17** (indexer) The kit's indexer has not recorded an account's creation, or does not answer: the account is not found from another browser. |
| **E**levation of privilege | **Elevation.1** (relay) The relay pays for calls to other contracts or other functions. **Elevation.2** (second key) The second key reaches more than our contract. **Elevation.3** (second key) The second key keeps working for good. **Elevation.4** (second key, contract) A stolen second key, or anyone through the public calls, moves a player's dollars to someone else. **Elevation.5** (page) A script that runs in our page uses the second key, or asks for a fingerprint for another call. **Elevation.6** (operator key) The operator raises the terms past those the contract was born with. **Elevation.7** (operator key) The operator replaces the code, the oracle or the operator. **Elevation.8** (demo runner) A demo account puts demo dollars in the house. **Elevation.9** (contract) Test dollars are made outside the rules. **Elevation.10** (page) Another site shows our page inside its own, under a decoy, and leads the player to tap a bet the second key then signs. **Elevation.11** (trial key) A trial key, which signs for its account with no end date and under its general rule, changes the account's keys or reaches more than our contract. |

## 3. What are we going to do about it?

### Spoofing

| Issue | What answers it | Ends in |
|---|---|---|
| Spoof.1 | Bet, deposit and withdraw require the account's own signature; a demo account's bets, the runner's | **Test** `only_the_account_moves_its_money_and_only_the_operator_makes_any` |
| Spoof.2 | Every operator call requires the operator's signature | **Test** `only_the_account_moves_its_money_and_only_the_operator_makes_any` |
| Spoof.3 | `top_up` requires the operator's signature, and only for an account marked demo | **Guard** `contracts/house/src/lib.rs`, `House::top_up` |
| Spoof.4 | The test checks that the runner, and nobody else, signed a demo bet | **Test** `demo_accounts_bet_by_the_runner_only_are_topped_up_in_public_and_kept_apart` |
| Spoof.5 | The oracle's address is set once, at the contract's birth; no call changes it | **Guard** `contracts/house/src/lib.rs`, `House::__constructor` |
| Spoof.6 | The browser refuses to use a passkey on another address than the one it was made on; nothing of ours checks it | **Limits** "The page trusts three things it does not check: our server for its own code, one RPC node for what it reads, and the browser for tying a passkey to this address." |
| Spoof.7 | The relay pays for an account only if it has one signer and no policy, and its address is derived from that signer, with the official account code: a passkey's identifier with the WebAuthn verifier, or a 32-byte trial key with the Ed25519 verifier | **Guard** `server/guard.ts`, `checkAccountCreation`; **Test** `every other shape of a trial creation is refused`, in `server/guard.test.ts` |
| Spoof.8 | An account's address follows from the passkey's identifier and the kit's deployer key, which is public. The identifier first shows in the account's creation itself: a copy sent ahead of it, with another key, could take the address, and the player's passkey would not open that account. Left open: it locks a new account out and moves no money | **Open** |

### Tampering

| Issue | What answers it | Ends in |
|---|---|---|
| Tamper.1 | The account signs the exact call, with its arguments; the contract requires that signature | **Guard** `contracts/house/src/lib.rs`, `House::bet` (`account.require_auth()`) |
| Tamper.2 | The relay pays only when the one signature is the account's, for exactly this call and nothing under it | **Guard** `server/guard.ts`, `checkSignature` |
| Tamper.3 | A bet must name the time taking bets now: refused once the time has closed | **Guard** `contracts/house/src/lib.rs`, `House::bet` (`RoundNotOpen`) |
| Tamper.4 | A record must carry the exact time expected, and a price above zero | **Guard** `contracts/house/src/lib.rs`, `read_price` |
| Tamper.5 | One price source; the cap bounds what a wrong record costs: with five markets, 300 per market and per round on the seed of 300,000 | **Limits** "One price source. A wrong record that moves the price by less than 10 % is not seen; the cap bounds what it costs." |
| Tamper.6 | A final price more than 10 % from the start refunds that market's round | **Test** `a_final_price_past_the_limit_refunds_that_market_alone_up_and_down` |
| Tamper.7 | The contract reads the oracle with `try_price`, which catches the oracle's own errors only: Stellar never lets a contract catch running out of resources or reading outside its footprint, so the whole settlement fails instead (`is_recoverable`, `soroban-env-host/src/host/error.rs` in `stellar/rs-soroban-env`, read 18 Dec 2026). Before the 30 minutes of patience, a missing record only means "wait" | **Guard** `contracts/house/src/lib.rs`, `read_price` |
| Tamper.8 | A request gets the share value of the moment every time closed before it is settled, whoever calls when | **Test** `a_request_gets_the_value_after_the_times_closed_before_it_and_no_other` |
| Tamper.9 | Times settle in order, once | **Test** `times_settle_in_order_and_once` |
| Tamper.10 | A seat is paid once: its entry is removed and the count moves past it | **Test** `a_full_time_is_paid_over_several_calls_each_seat_once` |
| Tamper.11 | On its way, the page travels over HTTPS: Railway answers plain HTTP with a redirect to HTTPS (measured on 18 Dec 2026), and our server tells the browser to use HTTPS alone for this address for a year (strict transport security), so after a first visit not even that redirect is asked. A changed server is not caught: "The page trusts three things it does not check: our server for its own code, one RPC node for what it reads, and the browser for tying a passkey to this address." | **Guard** `server/http.ts`, `securityHeaders` |
| Tamper.12 | The figures come from the chain's readings; what the browser keeps only holds back a bet on its way, counted once | **Test** `a reading that holds a bet on its way counts it once, in the window that sent it and in the other` (`lib/bets.test.ts`) |
| Tamper.13 | The page, the keeper and `npm run verify` each read one RPC node; a node that lies is not caught | **Limits** "The page trusts three things it does not check: our server for its own code, one RPC node for what it reads, and the browser for tying a passkey to this address." |

### Repudiation

| Issue | What answers it | Ends in |
|---|---|---|
| Repudiate.1 | Each of these calls carries the account's signature, kept in the ledger's history, and leaves an event (`Placed`, `Asked`) | **Guard** `contracts/house/src/lib.rs`, `House::bet`, `House::deposit`, `House::withdraw` |
| Repudiate.2 | Every top-up is an event and adds to a public total; `npm run verify` checks that dollars come only from welcomes, the seed and top-ups | **Test** `demo_accounts_bet_by_the_runner_only_are_topped_up_in_public_and_kept_apart` |
| Repudiate.3 | `set_paused` and `set_limits` leave no event: only the signed transaction in the ledger's history, and the current state in `config`. Left open: an event needs a change of the contract's code, and the contract of five was made from the same code as the one before it | **Open** |
| Repudiate.4 | A settlement is a public transaction whose event carries both prices of each market | **Proof** [0bed5d99](https://stellar.expert/explorer/testnet/tx/0bed5d99e718fa0d68b1aa0c65870e2732b8b008fe7114cc4507d391e7c7cfc9), the first settlement of the five markets |

### Information disclosure

| Issue | What answers it | Ends in |
|---|---|---|
| Info.1 | By design of a public chain | **Limits** "Everything in the contract is public: anyone can read an account's bets, balance and shares by its address." |
| Info.2 | The secrets go from the operator's machine to the host through standard input, never printed, never in the repository | **Guard** `scripts/live-keys.ts`, `store` |
| Info.3 | The browser makes the key as not extractable, the trial key as the second key: a script can ask it to sign, not read it | **Guard** `web/second-key.ts`, `makeKeys`, used by `web/player.ts`, `openTrial` |
| Info.4 | A path is made absolute and normalised before it is joined to the built page's folder, so it cannot climb out of it | **Guard** `server/main.ts`, `page` |
| Info.5 | A visitor's address is kept in memory to count its calls, for one minute, and on our host its account creations, for one hour; never written | **Guard** `server/api.ts`, `tooMany`, `creationWait` |

### Denial of service

| Issue | What answers it | Ends in |
|---|---|---|
| DoS.1 | 30 calls a minute per visitor, the visitor named by Railway's proxy and not by the caller's headers | **Guard** `server/api.ts`, `tooMany`, with `server/main.ts`, `visitorOf` |
| DoS.2 | The count is per visitor; many visitors, or more than 10,000 at once (the count then starts again), are not limited together. An account creation costs the most of any call and, for a trial account, needs no fingerprint, so a page's first tap or a script makes one: on our host, 10 an hour per address, trial or fingerprint, counted once handed to the network, refused with a code of its own and nothing sent (not on a clone, where every visitor is the same address). Left open: many addresses together; the fees are test XLM, from the hosted relay and a spare account | **Test** `ten new accounts an hour per address on our host`, in `server/http.test.ts`; **Open** for many addresses |
| DoS.3 | A call the hosted relay did not send goes to the spare account | **Guard** `server/payer.ts`, `FallbackPayer` |
| DoS.4 | Settling, paying and collecting take no signature: anyone can do them. On our server, a demo bet whose confirmation is late holds none of them back | **Guard** `contracts/house/src/lib.rs`, `House::settle`, `House::pay`, `House::collect`; **Test** `a demo bet that never answers holds no settlement back: the next pass still sends it` (`server/house-keeper.test.ts`) |
| DoS.5 | A missing record means "wait" for 30 minutes, then that market's round refunds | **Test** `a_market_without_a_record_waits_then_refunds_alone` |
| DoS.6 | A product too large to count is taken as a move too far: that round refunds, the settlement goes on | **Test** `a_price_too_large_to_count_refunds_and_does_not_stop_settlement` |
| DoS.7 | One call pays 25 seats; anyone can call again. With five markets, 25 seats and a request use 69.8 % of the tightest limit, the event bytes (measured on a local network whose limits equal testnet's) | **Test** `a_full_time_is_paid_over_several_calls_each_seat_once` |
| DoS.8 | One person can open many accounts, each with 100 welcome dollars, and stake them on one side until it is full; a trial account needs no fingerprint. Through our host, from one address, 10 new accounts an hour at most, of either kind (DoS.2), so $1,000 of welcome dollars | **Limits** "One person can open several accounts, a trial one at each first tap in a fresh browser: many accounts together can fill one side of a round while the other stays open. Trial accounts are not ranked; accounts opened with a fingerprint can still game the leaderboard." |
| DoS.9 | A pause stops new bets and deposits only | **Limits** "The operator can pause new bets and new deposits, and lower the limits. It cannot stop a settlement or a withdrawal." |
| DoS.10 | A bet is refused when the house could not pay the worst of every open time and every waiting withdrawal | **Test** `the_rules_hold_over_random_play` (rule 3); at the exact boundary, `a_bet_may_take_the_last_of_the_free_money_and_no_more` and `a_withdrawal_may_leave_the_free_money_at_zero_never_below` |
| DoS.11 | An account can wait for at most 12 times at once | **Guard** `contracts/house/src/lib.rs`, `House::bet` (`TooManyOpenBets`) |
| DoS.12 | A body larger than 256 KB is refused, a relay call larger than 64 KB too | **Guard** `server/main.ts`, `toRequest`, with `server/api.ts`, `handle` |
| DoS.13 | Each of an account's calls gives its entries 30 days | **Limits** "An account idle for more than 30 days may need its entries brought back on the chain before its next call; not played." |
| DoS.14 | The operator extends the life of the code and of the contract's entry to the network's maximum; each bet, deposit or withdrawal also extends the entry to 30 days, never shortens it. On the contract of five, extended on 21 Dec 2026, `npm run verify` read 179 days for both | **Guard** `scripts/extend.ts` |
| DoS.15 | Everything is erased | **Limits** "If testnet is reset, everything is erased. `npm run local` does not depend on it." |
| DoS.16 | The kit reads an old account's creation from Horizon, which the page names and our server's policy allows. An account this browser made and could not open is said so, with Try again, never taken for no account; starting a different one is a separate choice, asked twice. The page counts the records the kit marked "pending" and reads the account's entry itself when the kit cannot open it: only no usable record is no account. An account absent from the chain is said so. One whose creation did not complete never hides the trial account the browser still holds: that one opens instead. A different account is never offered beside "Stellar could not be reached." | **Test** `an account this browser made and could not open is said so, never taken for no account`, `a record the kit marked pending after a failed read is still this browser's account; a failed one is not`, `while Stellar cannot be reached, a different account is not offered; once the chain was read, it may be`, `an account that lasts and did not open never hides the trial account; one that opens comes first and leaves it` (`lib/opening.test.ts`) |
| DoS.17 | The page tells a player to try again in a few minutes while the indexer knows the account but not its creation | **Limits** "Finding an account from another browser rests on the account kit's indexer, run by Mercury: it finds an account once it has recorded its creation, which took between 23 and 62 minutes for the two accounts measured, on 18 and 19 Dec 2026." |

### Elevation of privilege

| Issue | What answers it | Ends in |
|---|---|---|
| Elevation.1 | The relay pays for: making an account; the second key's rule on our contract only, or its end date, for an account opened by a fingerprint; a bet, a deposit or a withdrawal signed by its player; settle, pay, collect | **Guard** `server/guard.ts`, `checkCall` |
| Elevation.2 | The rule the page asks the passkey to sign allows calls to our contract only | **Guard** `web/player.ts`, `allowSecondKey` |
| Elevation.3 | The rule ends 7 days of ledgers after it is made or extended | **Guard** `web/player.ts`, `allowSecondKey` (`SECOND_KEY_LEDGERS`) |
| Elevation.4 | No call credits another account than the one it names: a payment goes to the bet's own account, a request's dollars or shares to the requester's; there is no transfer. A stolen second key can bet, deposit and withdraw the player's own dollars, within the house | **Guard** `contracts/house/src/lib.rs`, `pay_next` and `collect_request` |
| Elevation.5 | Our server's content security policy, enforced, lets the page run only its own files: no script from another address, nothing inline, no eval, and calls only to our server, the network's RPC node and the kit's indexer. A script our own server sends is not caught: "The page trusts three things it does not check: our server for its own code, one RPC node for what it reads, and the browser for tying a passkey to this address." | **Guard** `server/http.ts`, `securityHeaders` |
| Elevation.6 | Limits can only go down, or back up to those of the contract's birth | **Test** `the_operator_can_lower_the_limits_but_never_pass_the_first_ones` |
| Elevation.7 | No call replaces the code, the oracle or the operator; `npm run verify` checks that the code running is `contracts/wasm/house.wasm` | **Guard** `contracts/house/src/lib.rs`, `House::__constructor` (the only place they are set) |
| Elevation.8 | A demo account can only bet | **Test** `demo_accounts_bet_by_the_runner_only_are_topped_up_in_public_and_kept_apart` |
| Elevation.9 | Dollars are made only by welcomes, the seed and public top-ups, checked after every step of the random play | **Test** `the_rules_hold_over_random_play` (rule 1) |
| Elevation.10 | Our server tells the browser never to show the page inside another site (`X-Frame-Options: DENY`, and `frame-ancestors 'none'` in the content security policy) | **Guard** `server/http.ts`, `securityHeaders` |
| Elevation.11 | Our relay pays a change of an account's keys only for an account whose first rule is a fingerprint's, read on the chain, and pays nothing else of a trial account but calls to our contract. Signed elsewhere and paid by its holder, a trial key can do anything its account can: the account holds only its test dollars in our contract, and the contract moves them to nobody else (Elevation.4) | **Guard** `server/guard.ts`, `openedByFingerprint`; **Test** `only an account opened by a fingerprint allows a second key at our cost: a trial account, or an unreadable one, does not`, in `server/guard.test.ts` |

### Left open on purpose (18 Dec 2026)

The others of the ten first found open became lines of the README's Limits.

1. **Spoof.8**: an account's address can be taken by a copy of its creation sent ahead of it. It locks a new account
   out and moves no money.
2. **Repudiate.3**: a pause or a lowered limit leaves no event. An event needs a change of the contract's code; the
   contract of five, made on 20 Dec 2026, kept the same code.
3. **DoS.2**: many visitors together are not limited. The fees are test XLM, from the hosted relay and a spare account.

### What a static analyser says (29 Dec 2026)

Scout 0.3.19, by CoinFabrik, is listed by Stellar's docs among the security tools
(`developers.stellar.org/docs/tools/developer-tools/security-tools`, read 29 Dec 2026). It reads the code without
running it. On the contract's `lib.rs` it makes 150 remarks of eight kinds (`.github/workflows/scout.yml`, started by
hand; its report is under Actions, "Scout"). Each kind was read against the code, and none led to a change:

| What it points at | Remarks | What answers it |
|---|---|---|
| Arithmetic that could overflow (critical) | 95 | The contract is built with `overflow-checks = true` (`contracts/Cargo.toml`): an overflow stops the call, and a call that stops changes nothing |
| `unwrap` of a value that may be missing (medium) | 23 | Each reads what the constructor or an earlier call of the contract wrote, or a market whose number was checked; a missing value stops the call |
| A list of changing length kept in storage (medium) | 6 | Two lists: the times still to settle, and the times whose requests wait. Each grows by one entry per five minutes at most, and a settlement, which anyone can trigger, shortens it |
| A list that grows in a call anyone can make (medium) | 5 | Four are made and dropped within the call, no longer than the markets or an account's twelve open bets; the fifth is the second list above |
| A loop with no fixed bound (medium) | 4 | All four go over the contract's markets, five at most |
| A storage change with no event (enhancement) | 11 | Eight of these functions do emit one. `set_limits` and `set_paused` do not (Repudiate.3), nor does `open_demo`, whose mark stays in the account it opens |
| `assert!` in place of an error (enhancement) | 5 | In the constructor only: a contract with impossible terms is never made |
| A newer SDK exists (enhancement) | 1 | The code uses 30.0.0. 30.1.0 came out on 18 Dec 2026; nothing in its release notes touches what the contract uses |

## 4. Did we do a good job?

- **Has the data flow diagram been referenced since it was created?** It was drawn for this file on 18 Dec 2026, from
  the code; nothing has used it yet.
- **Did the STRIDE model uncover new issues?** Yes: Spoof.8, DoS.2, DoS.8, DoS.13 and Repudiate.3 had not been written
  anywhere before, and Tamper.7 was checked in Stellar's own code for the first time. The others were known, each
  with its guard or test.
- **Did the treatments address the issues?** Every issue above points at a guard, a test, a proof or a line of the
  README, or says "open". Nothing here has been reviewed by anyone outside the project, and the contract is not
  audited.
- **Have additional issues been found after the threat model?** The first mutation run on the contract,
  on 18 Dec 2026, found 67 changes no test noticed. Some break money rules this file leans on: a bet or a withdrawal
  carried out at once that leaves the free money below zero (rule 3), a deposit sent back from a house a time emptied
  (rule 2); the random play never reached those cases. The others are boundaries tested on one side only, the
  figures kept for the screens and the thirty days kept at each call. Each now has a test, but one left out with its
  reason in `contracts/.cargo/mutants.toml`, and the full run of 23 Dec 2026 found every other change caught (482 of 482). This
  file is to be read again after any change to the parts above.
- **What would improve it next time?** A second reader who did not write the code.

# Nova: facts, with source and date

What the design rests on. A fact enters here once read at its source or measured, with the date.

## The price source
- Reflector Pulse, exchange feed on testnet: `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63`. SEP-40
  interface, 14 decimals, one record every 300 s. Free to read, no key. Assets include BTC.
  (`developers.stellar.org/docs/data/oracles/oracle-providers`; probed 14 and 15 Dec 2026)
- `price(asset, timestamp)` answered back to 12 hours and not at 24; `prices(asset, n)` up to n = 20. The docs
  say 24 hours of retention "by default". (read-only probe on testnet, 15 Dec 2026)
- `prices(asset, n)` gives n + 1 records, newest first, and nothing at all for n = 21 or more. (browser probe on
  testnet, 16 Dec 2026)
- `last_timestamp()` answers the time of the newest record, the same as the newest record of BTC, SOL and XLM: all
  three are written in one go. (read-only, testnet, 17 Dec 2026)
- On 16 Dec 2026 at 14:45 UTC the oldest bitcoin record kept was 15 Dec 17:30 UTC: 21.25 hours back. So the oracle
  keeps more than 12 hours at times, up to the 24 hours of its docs. (read-only, 16 Dec 2026)
- A record stamped T is the volume-weighted average of the five minutes before T, not the price at T: over 143
  BTC records (15 Dec 2026, 08:55 to 20:45 UTC) the step changes sit 2.4 hundredths of a percent from that
  average on Binance and 16.7 from the price at T. (`bench/oracle_series.mjs`, `bench/oracle_record_check.py`)
  The connector reads one-minute candles from about ten exchanges. (`github.com/reflector-network/reflector-exchanges-connector`, README)
- More than half of the oracle's nodes must sign each record. (`reflector.network/llms-full.txt`)
- Over 120 consecutive records on testnet (06:50 to 14:45 UTC, 16 Dec 2026), no record missing. Exchange feed: no two
  consecutive records equal for BTC, ETH, SOL, XRP or XLM, a median move of 7 to 9 hundredths of a percent per step.
  Fiat feed (`CCSSOHTB...NV4W`): consecutive records equal for EUR 33 %, GBP 59 %, BRL 77 %, ARS 79 %, gold 97 %, so a
  five-minute round on them would mostly end equal and be refunded. Weekends not observed. (`bench/feed_ties.mjs`)
- What the oracle publishes on testnet, `assets()` read on 20 Dec 2026 (read-only):
  exchange feed, 16 assets: BTC, ETH, USDT, XRP, SOL, USDC, ADA, AVAX, DOT, MATIC, LINK, DAI, ATOM, XLM, UNI, EURC;
  fiat feed, 9: EUR, GBP, CHF, CAD, MXN, ARS, BRL, THB and gold (XAU). No share, index, commodity other than gold,
  sport or event. Measured for a round so far: BTC, SOL, XLM, ETH, XRP and five of the fiat feed (above and
  `docs/design.md`, Markets); ADA, AVAX, DOT, MATIC, LINK, ATOM and UNI were not measured.
- The oracle's feeds on a Sunday, 120 records to 20 Dec 2026 07:15 UTC (`bench/feed_ties.mjs` with all the
  crypto codes): no record missing and no two consecutive records equal for BTC, ETH, SOL, XRP, XLM, ADA, AVAX, DOT,
  LINK, ATOM and UNI, median move per step 4.8 to 9.6 hundredths of a percent; MATIC has no record at all; EUR and
  gold on the fiat feed: 119 of 119 consecutive records equal, so every weekend round on them would be refunded.
- The fitted bettor against the 15 % fee, measured again on 60 days of Binance one-minute candles (20 Oct to 20 Dec
  2026) for twelve assets (`bench/markets.py`, output kept outside the repository). The house breaks even when the
  bettor wins 58.8 % of rounds. On the bettor's surest tenth (855 rounds per half, plus or minus 3.3 points), both
  halves: BTC 58.0 and 57.5, ETH 56.4 and 56.4, XRP 55.7 and 55.3, SOL 53.9 and 56.4, XLM 54.5 and 52.9, ADA 55.3
  and 53.2, AVAX 57.0 and 54.2, DOT 53.5 and 55.1, LINK 56.6 and 54.5, ATOM 54.6 and 54.4, UNI 55.1 and 54.4, POL
  (the former MATIC) 53.9 and 55.2: the house is ahead on every asset, and bitcoin is the one the bettor reads
  best. On the surest fiftieth (171 rounds per half, plus or minus 7.4 points) the bettor passes 58.8 % in both
  halves on ETH (62.6, 62.0) and ADA (59.1, 60.2), in one half on BTC (60.8), XRP (64.3, and 60.7 on its surest
  twentieth), DOT (60.5), ATOM (59.2), SOL and LINK (59.1), on AVAX's surest twentieth (60.2), and never on XLM,
  UNI and POL. With 171 rounds, none of these figures is told apart from 58.8 % with confidence. The worst month
  for the house on those rounds, a bettor alone taking a whole side each time (714 a round): -11,429 on XRP, -7,786
  on ETH, -4,143 on BTC, against a seed of 300,000. So the line drawn on 16 Dec 2026 between BTC, SOL, XLM and
  ETH, XRP is not one this measure supports: bitcoin fails the same strict reading. The prices are Binance's, not
  the oracle's about ten exchanges.
- RedStone on testnet, probed read-only on 20 Dec 2026, 05:35 UTC (read-only): the adapter `CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3` (created 17 Dec 2025, 37,615 calls)
  answers `read_price_history(feed, 20)` with 10 records for BTC, XLM and ETH and an error for SOL. The newest BTC
  and XLM records were 189 minutes old, ETH 164; between consecutive records, 5 to 283 minutes (BTC: 58, 241, 56,
  144, 79, 16, 5, 227, 5). So it carries no SOL and writes far less often than once per five-minute round.
- Other sources on Stellar: Reflector Beam (prepaid in XRF, not in the official testnet list), Pyth Pro
  (subscription, 14-day trial), Chainlink Data Streams (allowlisted account), Chainlink Data Feeds and RedStone
  (updates on a deviation or a heartbeat). Read on the official providers page, 15 Dec 2026; none tried.

## What bettors can do against the round
- Rebuilt records from 60 days of Binance one-minute candles (16 Oct to 15 Dec 2026). If bets stay open until
  the start record is published, betting the side where the live price already is wins 73.3 % and 72.1 % (first
  and second half). (`bench/bench.py`, line 0 of its output, 15 Dec 2026)
- With bets closed one step earlier, the best of six simple rules wins 55.9 %. (`bench/bench.py`, 15 Dec 2026)

## The references
- Kalshi, bitcoin, markets closed 13 to 15 Dec 2026: up or down in 15 minutes 979,985,813 contracts; above or
  below a level, hourly, 76,318,173; which range, hourly, 2,043,460. (public API, 15 Dec 2026)
- Kalshi, fifteen-minute up or down, contracts traded on markets closed from 17 Dec 06:45 to 20 Dec 2026 06:45 UTC
  (a Thursday to a Sunday morning), by asset: BTC 1,524.8 M, ETH 66.5 M, XRP 44.3 M, SOL 35.6 M, DOGE 31.9 M, ZEC
  24.5 M, HYPE 23.7 M, NEAR 19.1 M, BNB 15.1 M: bitcoin 85.4 % of the nine, the eight others 14.6 % together. Three
  listed series had no market in the window (ADA, BCH, TON). The same form exists on currencies and indices: EUR/USD
  2.26 M, USD/JPY 2.40 M, USD/CAD 1.79 M, GBP/USD 1.72 M, USD/MXN 0.42 M, with 149 markets each against 280 for a
  crypto (closed at the weekend), S&P 500 2.01 M on 50 markets, so EUR/USD is 0.15 % of bitcoin. A contract pays at
  most one dollar: these are counts, not dollars. (public API, series lists of the Crypto and Financials
  categories, 20 Dec 2026)
- On starting narrow: Eric Ries defines the minimum viable product as the version that lets a team learn the most
  about customers with the least effort, and adds that it "is not about creating minimal products"
  (`startuplessonslearned.com/2009/08/minimum-viable-product-guide.html`); Paul Graham advises a deliberately
  narrow market at first, like a fire kept contained until it is hot (`paulgraham.com/ds.html`, "Fire"). Both read
  on 20 Dec 2026. They speak of the audience and of what is learnt, not of a count of features.
- Polymarket up or down markets: bitcoin in 5 minutes took 64 % of the family's money in August 2026; hourly,
  daily and weekly formats shut in July; about 150 M$ of fees in eight months; fewer than 4 of 100 February
  players still playing in August. (Bitquery Research, figures verified 19 Aug 2026)
- Overtime Speed Markets: up or down against a pool; "a winning trader will see a 2x payout (minus the quoted LP
  fee and a fixed 2% Safebox fee)"; LP fee 10 to 15 %; buy-in 3 to 200 USD; risk cap 5,000 USD per asset per
  day; "The Overtime treasury is the sole liquidity provider". (`docs.overtime.io`, 15 Dec 2026)
- Overtime Speed Markets, read again on 22 Dec 2026, 23:09 UTC: the page now says the LP fee "varies with the strike
  time and with how much is already open in each direction", with no range; a buyer pays `buyinAmount * (1 +
  safeBoxImpact + lpFeeWithSkew)` and a win pays twice `buyinAmount`. Live on Optimism (`SpeedMarketsAMM`
  `0xE16B8a01490835EC1e76bAbbB3Cadd8921b32001`, `safeBoxImpact()` and `getLpFeeWithSkew()` read by `eth_call` on
  `mainnet.optimism.io`): safe box 2.00 %; LP fee on BTC 9.07 to 9.20 % at 1 minute, 11.59 to 11.72 % from 5 minutes
  to an hour, ETH alike; so a win pays 1.80 times what was paid at 1 minute and 1.76 from 5 minutes. It settles on a
  price taken at the second (Chainlink Data Streams), the strike being the price at the purchase. Its chained markets
  pay "from 1.7 for the second round, up to 1.9 for 6 rounds" per round. (`docs.overtime.io/introduction-to-speed-
  markets.md`, `build-your-own-speed-markets-app.md`, `chained-speed-markets.md`)
- Overtime OIP-265, "End Public Liquidity Provision", status Draft, created 22 Jun 2026: outside depositors took a
  share "on the order of 50%" of pool profits; "When the protocol most needed liquidity, and when LP performance was
  not great, most external LPs exited. Now that yields are proven, they are back." (`github.com/thales-markets/
  overtime-improvement-proposals`, `OIPs/OIP-265.md`, read 16 Dec 2026)
- Azuro, a betting pool open to depositors: value locked 10.16 M$ on 1 Nov 2024 (its peak), 0.05 M$ on 16 Dec 2026.
  (`api.llama.fi/protocol/azuro`, 16 Dec 2026)
- Pools where anyone funds the other side of traders, value on 16 Dec 2026 and peak: Jupiter Perpetual Exchange
  500.4 M$, peak 2,652 M$ on 14 Sep 2025; Hyperliquid HLP 136.2 M$, peak 609 M$ on 31 Aug 2025. (`api.llama.fi/protocol/`
  `jupiter-perpetual-exchange` and `hyperliquid-hlp`; HLP also read on `api.hyperliquid.xyz`, 136.2 M$)
- PoolTogether, the best-known no-loss product (deposits kept, only the interest is played): deposits peaked at
  $236.1M on 14 May 2021 and stood at $5.8M on 18 Dec 2026. (`api.llama.fi/protocol/pooltogether`, 18 Dec 2026)
- Established apps on Stellar nearest to Nova, 19 Dec 2026. DefiLlama lists 52 protocols holding value on Stellar
  (`api.llama.fi/protocols`, chain "Stellar"); none is a prediction market or a betting product, and its one
  "Derivatives" entry, Normal, holds $0 there and presents itself as a savings app. Value held on Stellar that day:
  Blend pools V2 $97.6M (`blend.capital`, lending pools with a backstop that takes the first loss), Aquarius $33.7M
  (`aqua.network`, pools against traders), DeFindex $17.3M (`defindex.io`, dollar vaults), Curve Stellar $1.5M
  (`stellar.curve.finance`), Soroswap $0.96M (`soroswap.finance`), Vaquita $0.02M (`vaquita.fi`, a savings game),
  FxDAO $0 listed (`fxdao.io`, stablecoins backed by XLM). Outside DefiLlama: Reflector (`reflector.network`, the
  oracle), LOBSTR (`lobstr.co`, the consumer wallet), KALE Farm (`kalefarm.xyz`, a game played "with a passkey smart
  wallet", its own words). Nearest by mechanism and not on mainnet: win-trader (`win-trader.com`, perpetual futures
  with "a liquidity pool as the counterparty", testnet by its own page) and Noether (`testnet.noether.exchange`).
  A web search for a prediction market live on Stellar mainnet found testnet prototypes only. Each site's own title
  and description read the same day; none of these products was used.
- Closer: "Closer is the counterparty to your calls ... Prices are set by automated market-making rules."
  (`closer.market/legal/terms`, section 11, 15 Dec 2026)
- PancakeSwap Prediction: bets close before the lock price; oracle failure refunds. (its docs, 15 Dec 2026)

## Account, fees, test money
- `stellar/smart-account-kit` 0.11.1 (9 Dec 2026): passkey signers, Ed25519 signers, context rules of type
  `CallContract(address)` with policies and a `valid_until` expiry, a spending-limit policy, an optional relayer
  for fees, Friendbot funding on testnet. Its README says "Unaudited integration software". Run on testnet on
  15 Dec 2026: 17 calls of 17 with no new prompt.
- OpenZeppelin Relayer, hosted on testnet as "Stellar Channels": server side only. Run on 15 Dec
  2026 with a direct call to our own contract: accepted, and it pays the fee. With `skipWait` it answers in about 1 s.
- Three test dollars exist on testnet and do not mix (Circle's, Blend's, Soroswap's). (probed 14 Dec 2026)
- Network: Protocol 30 on testnet and mainnet; Stellar CLI 30.0.1, Soroban Rust SDK 30.0.0, JS SDK 17.4.0. No
  testnet reset scheduled for 2026. (official docs, 14 Dec 2026)

- The kit's testnet deployment (its `demo/.env.example`, read 15 Dec 2026): account WASM hash
  `c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1` (stellar-accounts 0.8.0); WebAuthn verifier
  `CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F`; Ed25519 verifier
  `CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4`; spending-limit policy
  `CC3CEYQAP6NPNFIYSWL5MVZRCPJZGWX4XO7WDEJOUVGO2FZX5OONYPA5`; native XLM token
  `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`. The kit ships a demo app (Vite, React) whose
  Ed25519 signers are "in-memory keys only".
- Cost of one `price(asset, timestamp)` read of the oracle: 867,932 instructions, three entries read, a resource
  fee of 6,871 stroops; one ledger entry holds a timestamp's record. Testnet limit: 400,000,000 instructions per
  transaction, 580,000,000 per ledger. (read-only simulation and the network's own settings, 15 Dec 2026)
- The official spending-limit policy (`OpenZeppelin/stellar-contracts` v0.8.0, `policies/spending_limit.rs`) accepts
  only a call named `transfer` whose third argument is the amount; it keeps at most 815 calls per period. The
  account's constructor sets one general rule only, so a limited key needs a second signature
  (`multisig-smart-account/account/src/contract.rs`). Read, then confirmed on testnet, 15 Dec 2026.
- The kit refuses to sign several account changes at once (`src/kit/auth-payload.ts`, 0.11.1): one fingerprint per
  rule added. Its public relay accepts only a listed set of account functions and token transfers
  (`relayer-proxy/wrangler.toml`). Read 15 Dec 2026.
- A policy that limits a key's token transfers to a list of recipients exists upstream
  (`policies/recipient_guard.rs`, added 4 Dec 2026, tag `v0.9.0-rc.1`). It is absent from v0.8.0, the version the
  kit deployed on testnet. (`OpenZeppelin/stellar-contracts` read with `gh`, 16 Dec 2026)
- Testnet lifetimes, in ledgers: lasting entries 120,960, temporary 720, maximum 3,110,400. (network settings read
  with the Stellar CLI, 15 Dec 2026)

- A contract account cannot pay its own fees: another account must be the source and pay; one can run the relay
  oneself with a funded account. (`docs/build/guides/transactions/fee-sponsorship`, 16 Dec 2026) One transaction per
  source account per ledger. (`docs/learn/fundamentals/transactions/transaction-lifecycle`, 16 Dec 2026)
- Testnet resets erase all accounts and contracts, 2 to 4 times a year, announced at least two weeks ahead; none
  scheduled for 2026, 2027 dates not announced. Friendbot gives 10,000 XLM. (`docs/networks`, 16 Dec 2026; read again
  on 23 Dec 2026: "There are no more resets scheduled for 2026", 2027 still not announced)
- Licences of what Nova ships or builds on: OpenZeppelin `stellar-contracts` MIT, Reflector's contract MIT,
  smart-account-kit, stellar-sdk and soroban-sdk Apache-2.0. (GitHub API and the packages' own files, 18 Dec 2026)
  Nova's repository has no licence file on that day.

- The kit's account indexer (`testnet.mercurydata.app/rest/smart-account-indexer`) answers `complete: false`,
  `incompleteReasons: ["reducer_errors"]`, even for an account whose own record is complete. The kit 0.11.1 then
  refuses to find any account from a new browser. (`/api/lookup/<credential id in hex>`, 16 Dec 2026)
- The kit's account indexer records an account's birth (its creation transaction) later than the account itself:
  `CDJYCQHM…`, made at ledger 6315607 (about 13:48 UTC), still had `incomplete: true`, `missing_birth` at 14:25:52
  UTC, and was complete, with its creation `74b35ef3…`, at 14:49:40 UTC: between 38 and 62 minutes. Accounts made
  the same way on 16, 17 and 18 Dec 2026 were complete. (`/api/lookup/<credential id in hex>` and
  `/api/contract/<address>`, 18 Dec 2026)
- The kit refuses to find an account without a record of its birth, from the browser's storage or the indexer, then
  checks that birth on chain: it reads the creation transaction from the RPC, then past the RPC's history from Horizon:
  `horizonUrl`, or by default `horizon-testnet.stellar.org` on testnet and `horizon.stellar.org` on mainnet
  (`dist/kit.js`, `defaultHorizonUrl`); with `horizonUrl: false`, or on another network, it fails with "the creation
  transaction is outside RPC retention and no history source is configured". A Horizon call that cannot be made
  (refused, unreachable) is not a 404: the kit rethrows it. The address itself follows from the passkey: `deriveContractAddress` (shared
  deployer, salt = sha256 of the credential id), used inside the kit but not exported. (`smart-account-kit`
  0.11.1, `dist/kit/wallet-ops.js` `connectWithCredentials`, `dist/kit/wallet-provenance.js`, `dist/utils.js`,
  `package.json` `exports`, read 18 Dec 2026)
- The testnet RPC answers `NOT_FOUND` for a transaction older than its window: the first transaction Horizon
  testnet holds, `b9d0b229…` (17 Dec 2025), read on 18 Dec 2026. Horizon testnet (`horizon-testnet.stellar.org`,
  Horizon 30.0.0) holds the whole history since the last reset: `history_elder_ledger` 128, closed on
  17 Dec 2025 at 17:30:12 UTC, and it returns a Soroban transaction with its `envelope_xdr` (`f9cad214…`). Stellar's
  docs say SDF's public Horizon was cut to one year of history on 1 Aug 2024, and that no testnet reset is scheduled
  for the rest of 2026. (`/`, `/ledgers?order=asc`, `/transactions/<hash>`; developers.stellar.org
  `docs/data/apis/horizon` and `docs/networks`, read 18 Dec 2026)
- The kit checks the account's birth at every connection, not only from a new browser: `connectWallet` (the
  session, a known credential, or a fingerprint) always goes through `connectWithCredentials`, which always calls
  `verifyWalletBirth`, which reads the creation transaction with the RPC's `getTransaction`, then Horizon (see above).
  The kit's session lasts 7 days (`DEFAULT_SESSION_EXPIRY_MS`). (`smart-account-kit` 0.11.1,
  `dist/kit/wallet-ops.js`, `dist/kit/wallet-provenance.js`, `dist/constants.js`, read 18 Dec 2026)
- When the kit cannot read an account's contract entry at a connection, whatever the cause, a network error
  included, it marks the account's record in the browser `deploymentStatus: "pending"` and throws "Smart account
  contract not found on-chain … The wallet may not have been deployed yet."; a later connection that reads it marks
  it "deployed" again. (`smart-account-kit` 0.11.1, `dist/kit/wallet-ops.js` `connectWithCredentials`, lines 191 to
  203, read 19 Dec 2026. Seen on the proof contract, the account's one-key read failed on purpose in a headless
  Chrome: "deployed" before, "pending" after, "deployed" after the next load, 19 Dec 2026)
- The kit writes a record's `creationLedger` only once it has confirmed the account on the chain: after its own
  creation went through (`dist/kit/deploy-ops.js`, `submitDeploymentTx`), or at a connection that verified its birth
  (`dist/kit/wallet-ops.js`, lines 340 to 377). Its `update` merges into the record, so marking it "pending" after a
  failed read keeps that ledger (`dist/storage/indexeddb.js`, `update`). The deployer's signature on a creation
  expires 720 ledgers after the simulation's latest ledger (`dist/kit/deploy-ops.js`, `LEDGERS_PER_HOUR`), but the
  record does not keep that ledger. (`smart-account-kit` 0.11.1, read 19 Dec 2026. Seen on the proof contract: ledger
  6325194 kept through "pending" and back to "deployed", 19 Dec 2026)
- The testnet RPC's `getEvents` reads at most 10,000 ledgers per call and gives a cursor to go on: one call from
  the oldest ledger, filtered on one account, returned no event and a cursor about 10,000 ledgers later. (read-only
  probe, 18 Dec 2026)
- The kit's `indexer.lookupByCredentialId` takes the credential's id in hex and only lowercases it; a browser gives the
  id in base64url. (`smart-account-kit` 0.11.1, `dist/indexer.js`; the kit's own lookup converts first,
  `dist/kit/indexer-ops.js`, read 16 Dec 2026)
- The kit opens a player's account in the name of its shared deployer, an ordinary key it publishes
  (`GAAH4OT36RRCCAGKARGPN2HLHT2NOBVFHO4GUHA6CF7UKQ4MMV24WQ4N`). The network checks that signature against an existing
  account: on a fresh local network, where nobody has opened it, the creation fails with `Error(Auth, InvalidAction)`,
  "trying to get non-existing value for account". Testnet has it. (simulation on the local network of
  `npm run local`, 17 Dec 2026)
- The hosted relay, with `skipWait`, sometimes accepts a call with `hash: null`: the hash must be asked again with
  `getTransaction` and its `transactionId`. (seen on testnet and in the README of
  `@openzeppelin/relayer-plugin-channels` 0.21.1, 16 Dec 2026)
- Building a contract with `soroban-sdk` 30.0.0 requires the Stellar CLI 30 or later: plain `cargo build` refuses. Its
  tests run with `cargo test` alone. (16 Dec 2026)

- A contract's code uploaded to testnet lives 7 days unless somebody extends it. (read on testnet, 16 Dec 2026)
- The testnet RPC (`soroban-testnet.stellar.org`) keeps events for 120,960 ledgers (`getHealth`,
  `ledgerRetentionWindow`), about seven days: on 17 Dec 2026 at 22:55 UTC its oldest ledger was 6183802, and ledger
  6183812 closed on 10 Dec 2026 at 22:45:11 UTC (`getLedgers`). Nova's entries on the contract live 30 days, so a
  payment's time can still be read after its event is gone. (read-only, 17 Dec 2026)
- Railway names the visitor in `X-Real-IP`. Hobby: 5 $ a month with 5 $ of usage included, memory at 10 $ per GB and
  month. Its config files (`railway.json`) stop working on 1 Jan 2027, a `Dockerfile` does not. (docs.railway.com,
  "Specs & Limits", "Plans", "Config as Code", 16 Dec 2026)
- Railway keeps a deployment's own log after it is replaced, not its HTTP log: read on 23 Dec 2026 at 03:10 UTC, the
  deployment of 21 Dec answered 0 HTTP lines but still gave its log, and the one replaced at 02:55 kept only its last
  7 minutes of HTTP lines (257). Our service: plan "hobby", `sleepApplication` false; over 7 days memory 214 MB on
  average (717 at most), CPU 0.01 vCPU, about 5 MB out. (`railway logs --http`, `railway status --json`,
  `railway metrics --since 7d`, 23 Dec 2026)
- Testnet prices the keeping of contract data by the size of all contract state. Per 1 KB of rent, below the target
  size: (high - low) x size / target + low; above it: high + (high - low) x excess x growth factor / target
  (`compute_rent_write_fee_per_1kb`, soroban-env-host 30.0.1, `src/fees.rs`). Testnet's settings read on 23 Dec 2026:
  target 11,000,000,000 bytes, low -17,000 and high 10,000 stroops, growth factor 5,000; state at 03:30 UTC about
  7.41 GB, so about 1,178 stroops per KB. At 1 % past the target: 1,360,000 stroops, about 1,150 times that. The
  network keeps the state's size for its last 30 samples of 64 ledgers only, about 32 minutes. (`getLedgerEntries` on
  the config settings, 23 Dec 2026)
- Our demo bet (4 entries written, 4,340 bytes) is almost all rent: 0.0224 of 0.0234 XLM charged on 23 Dec 2026 at
  03:16, and 230.05 of 230.05 on 22 Dec at 15:40:47 (tx `a8d420c4b3cb…`, 264.56 offered, 34.51 refunded), for the
  same entries. The median charge per day rose from 0.26 XLM (16 Dec) to 0.73 (22 Dec) before the spike, and was 0.08
  on 23 Dec. (Horizon and the RPC's `getTransaction` for `GAD6673…`, 23 Dec 2026)

- Safari no longer asks for a tap right before a fingerprint request. WebKit removed that rule for the device's own
  fingerprint or face on 9 Dec 2021 (commit 0dc4de89f6, "Remove user gesture requirement for using platform
  authenticator on the web") and for every WebAuthn request on 7 Dec 2023 (commit 4a1b667b2f). In WebKit's code of
  16 Dec 2026, only a conditional registration still asks for consent. So Nova's network calls before the fingerprint
  do not block it in Safari. (WebKit commit history and source, read 16 Dec 2026; not measured in Safari)
- WebKit bug 312279 (a key read back as null from IndexedDB) concerns X25519 keys only: its cause is a check that
  accepted Ed25519 only. Nova's second key is Ed25519, and was measured working in Safari 17.6 on 16 Dec 2026.
  (bugs.webkit.org 312279, read 16 Dec 2026)
- Security notice of the Stellar Development Foundation, 18 Dec 2026: the code hash that `Address::executable`
  returns can change (a contract upgrading itself, or since protocol 28 an executable reference its owner repoints),
  so no lasting trust can rest on it. Nova's contract calls it once (`keep_alive`), reads only the kind of address
  (a contract or an ordinary account) to know whether to extend the account's life, and ignores the hash. The relay
  compares an account's code hash off the chain, at each call, only to decide whether it pays that call's fee: it
  guards the fee budget, not players' money, and refuses an executable reference. OpenZeppelin's account code was
  not read for this. (`github.com/orgs/stellar/discussions/2092`; `contracts/house/src/lib.rs`, `server/guard.ts`)

## Marks shown on the page
- Ethereum diamond: `ethereum.org/terms-of-use`, read on 20 Dec 2026: the site's material other than
  code, images included, is "licensed under the Creative Commons Attribution 4.0 International License", so a credit
  is required; and "the Foundation logo and all related names, logos, product and service names, designs and slogans
  are trademarks of the Foundation", not to be used "without the prior written permission of the Foundation". The
  diamond is not named there. The file is `eth-diamond-black.svg` from
  ethereum.org/assets, whose page states no condition. The page shows the diamond with its credit.
- Stellar logo: allowed for software built on Stellar with the sentence "This is independent software, not affiliated
  with, sponsored or endorsed by the Stellar Development Foundation." shown as it is; the notices may stand on a
  credits page. (stellar.org/brand-policy, effective 21 Jan 2025, read 19 Dec 2026)
- Solana logomark: the Foundation's "Brand Guidelines (June 2026)" require no attribution or disclaimer. They forbid a
  use that suggests sponsorship, endorsement or affiliation, any change to the mark, and combining it with another
  design, word or graphic without written permission. (the document linked from solana.com/branding, Google Docs id
  1gOjdCVI2tp-hpCJciSNZAR93cxgw_gh2, read in its text export on 20 Dec 2026; solana.com itself answered with a bot
  checkpoint that day)
- XRP mark, read on 20 Dec 2026: the X of the "XRP Brand Toolkit" linked from
  `xrpl.org/about/xrp` asks that it not be altered or redrawn, black on white or white on black, a clear space of a
  quarter of its height, at least 20 px high on a screen, and no notice; Ripple's post of 16 May 2018 says that no
  entity holds legal rights to the symbol and that it is available for use.

## Not established
- Safari on an iPhone, and the whole game in Safari. Phones other than one Android phone in Chrome. How many calls
  the hosted relay accepts per day.
- Whether the testnet feed and the mainnet feed keep the same history length.
- Whether holders of dollars on Stellar would play.

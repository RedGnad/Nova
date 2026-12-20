//! The money rules of the design, page 4, "What must always hold":
//! 1. test dollars are made only when an account opens, when the house is seeded, or by a public demo top-up;
//! 2. balances, the house's money, open stakes and pending deposits always add up to what was made;
//! 3. the house's money never falls below what open rounds can cost it;
//! 4. a bet is paid or refunded once, never both;
//! 5. a request is carried out once;
//! 6. the loss of the rounds closing at one time never passes its cap;
//!
//! And page 4's point on the moment of the price: nobody picks when a request gets its value.
extern crate std;

use super::*;
use crate::types::{CarriedOut, Collected, Key};
use soroban_sdk::testutils::storage::Persistent as _;
use soroban_sdk::testutils::{Address as _, Deployer as _, EnvTestConfig, Events as _, Ledger};
use soroban_sdk::{vec, Env, Symbol, Vec};
use std::vec::Vec as StdVec;

const STEP: u64 = 300;
/// The close of the first time, far from zero and a multiple of the step.
const T0: u64 = 1_800_000_000;
const SEED: i128 = 300_000 * DOLLAR;
const WELCOME: i128 = 100 * DOLLAR;
/// The markets of the contracts made before five: the public one of 16 Dec 2026 and the proof contract.
const THREE: [&str; 3] = ["BTC", "SOL", "XLM"];
const BTC: u32 = 0;
const SOL: u32 = 1;
const XLM: u32 = 2;
/// The markets of a new contract, in the order (20 Dec 2026): Stellar first.
const FIVE: [&str; 5] = ["XLM", "BTC", "ETH", "XRP", "SOL"];

/// An oracle whose records the test writes, one series per asset.
mod fake_oracle {
    use crate::oracle::{Asset, PriceData};
    use soroban_sdk::{contract, contractimpl, Env, Symbol};

    #[contract]
    pub struct FakeOracle;

    #[contractimpl]
    impl FakeOracle {
        pub fn write(env: Env, asset: Symbol, at: u64, price: i128) {
            env.storage().instance().set(&(asset, at), &PriceData { price, timestamp: at });
        }

        pub fn price(env: Env, asset: Asset, timestamp: u64) -> Option<PriceData> {
            match asset {
                Asset::Other(symbol) => env.storage().instance().get(&(symbol, timestamp)),
                Asset::Stellar(_) => None,
            }
        }
    }
}
use fake_oracle::{FakeOracle, FakeOracleClient};

struct Table<'a> {
    env: Env,
    house: HouseClient<'a>,
    oracle: FakeOracleClient<'a>,
    operator: Address,
    runner: Address,
}

fn terms() -> Terms {
    Terms {
        step: STEP,
        payout_bps: 17_000,
        min_bet: DOLLAR,
        max_bet: 50 * DOLLAR,
        cap_bps: 50,
        welcome: WELCOME,
        max_move_bps: 1_000,
    }
}

impl Table<'_> {
    fn new() -> Self {
        Table::with_terms(terms())
    }

    fn with_terms(terms: Terms) -> Self {
        Table::with_markets(&THREE, terms)
    }

    fn with_markets(names: &[&str], terms: Terms) -> Self {
        let env = Env::new_with_config(EnvTestConfig { capture_snapshot_at_drop: false });
        env.mock_all_auths();
        env.ledger().set_timestamp(T0 - STEP);
        let oracle = env.register(FakeOracle, ());
        let operator = Address::generate(&env);
        let runner = Address::generate(&env);
        let mut markets = Vec::new(&env);
        for name in names {
            markets.push_back(Symbol::new(&env, name));
        }
        let house = env.register(House, (operator.clone(), runner.clone(), oracle.clone(), markets, terms));
        Table {
            house: HouseClient::new(&env, &house),
            oracle: FakeOracleClient::new(&env, &oracle),
            operator,
            runner,
            env,
        }
    }

    fn seeded() -> Self {
        let table = Table::new();
        table.house.seed(&SEED);
        table
    }

    /// A house of the five markets of a new contract, seeded.
    fn five() -> Self {
        let table = Table::with_markets(&FIVE, terms());
        table.house.seed(&SEED);
        table
    }

    /// The index of a market in this house's list.
    fn market(&self, name: &str) -> u32 {
        self.house.config().markets.first_index_of(Symbol::new(&self.env, name)).unwrap()
    }

    fn at(&self, time: u64) {
        self.env.ledger().set_timestamp(time);
    }

    fn now(&self) -> u64 {
        self.env.ledger().timestamp()
    }

    fn player(&self) -> Address {
        Address::generate(&self.env)
    }

    fn view(&self, account: &Address) -> Account {
        self.house.account(account).account
    }

    fn balance(&self, account: &Address) -> i128 {
        self.view(account).balance
    }

    fn record(&self, market: u32, at: u64, price: i128) {
        let asset = self.house.config().markets.get(market).unwrap();
        self.oracle.write(&asset, &at, &price);
    }

    /// Writes the start and final records of each market of a time and moves to the moment it can be settled.
    /// Outside the move-limit tests, prices move by less than 10 %.
    fn play_out<const N: usize>(&self, time: u64, prices: [(i128, i128); N]) {
        assert_eq!(N as u32, self.house.config().markets.len());
        for (market, (start, last)) in prices.iter().enumerate() {
            self.record(market as u32, time + STEP, *start);
            self.record(market as u32, time + 2 * STEP, *last);
        }
        self.at(time + 2 * STEP);
    }

    fn settle_all(&self, time: u64) {
        self.house.settle(&time);
        while let Ok(Ok(_)) = self.house.try_pay(&time) {}
    }

    fn accounts(&self) -> StdVec<Address> {
        (0..self.house.totals().accounts).map(|n| self.house.account_at(&n).unwrap()).collect()
    }
}

/// The value of `shares` at a share value, as the contract counts it.
fn worth(shares: i128, value: i128) -> i128 {
    shares * value / VALUE_ONE
}

/// Whether the last call to the house published `event`.
fn published<E: soroban_sdk::Event>(t: &Table, event: E) -> bool {
    t.env.events().all().events().contains(&event.to_xdr(&t.env, &t.house.address))
}

// ---- Bets on three markets ----

#[test]
fn one_call_settles_the_three_markets_of_a_time() {
    let t = Table::seeded();
    let (a, b, c) = (t.player(), t.player(), t.player());
    t.house.bet(&a, &T0, &BTC, &Side::Higher, &(10 * DOLLAR));
    t.house.bet(&b, &T0, &SOL, &Side::Lower, &(10 * DOLLAR));
    t.house.bet(&c, &T0, &XLM, &Side::Higher, &(10 * DOLLAR));
    let money = t.house.house().money;

    // Bitcoin rises, Solana rises, XLM stays equal.
    t.play_out(T0, [(100, 101), (50, 51), (7, 7)]);
    let outcomes = t.house.settle(&T0);
    assert_eq!(outcomes, vec![&t.env, Outcome::Higher, Outcome::Higher, Outcome::Refunded]);

    assert_eq!(t.balance(&a), 107 * DOLLAR);
    assert_eq!(t.balance(&b), 90 * DOLLAR);
    assert_eq!(t.balance(&c), 100 * DOLLAR);
    // The house paid 7 to a and kept b's 10: 3 more, its shares worth that much more.
    assert_eq!(t.house.house().money, money + 3 * DOLLAR);
    let time = t.house.time(&T0).unwrap();
    assert_eq!(time.house_result, 3 * DOLLAR);
    assert_eq!(time.value, (SEED + 3 * DOLLAR) * VALUE_ONE / SEED);
    let view = t.view(&a);
    assert_eq!((view.bets, view.won, view.lost, view.back), (1, 1, 0, 0));
    assert_eq!(view.returned - view.staked, 7 * DOLLAR);
}

#[test]
fn a_market_without_a_record_waits_then_refunds_alone() {
    let t = Table::seeded();
    let (a, b) = (t.player(), t.player());
    t.house.bet(&a, &T0, &BTC, &Side::Higher, &(10 * DOLLAR));
    t.house.bet(&b, &T0, &SOL, &Side::Higher, &(10 * DOLLAR));
    t.play_out(T0, [(100, 101), (50, 51), (70, 71)]);
    // Solana's final record is not there: zero counts as nothing.
    t.record(SOL, T0 + 2 * STEP, 0);
    assert_eq!(t.house.try_settle(&T0), Err(Ok(Error::PriceNotReady)));
    t.at(T0 + 2 * STEP + 6 * STEP - 1);
    assert_eq!(t.house.try_settle(&T0), Err(Ok(Error::PriceNotReady)));
    t.at(T0 + 2 * STEP + 6 * STEP);
    let outcomes = t.house.settle(&T0);
    assert_eq!(outcomes, vec![&t.env, Outcome::Higher, Outcome::Refunded, Outcome::Higher]);
    assert_eq!(t.balance(&a), 107 * DOLLAR);
    assert_eq!(t.balance(&b), 100 * DOLLAR);
}

/// Prices with the oracle's 14 decimals, around one dollar, so that 10 % is a whole number of units.
const PRICE: i128 = 100_000_000_000_000;

#[test]
fn a_final_price_at_the_limit_settles_up_and_down() {
    let t = Table::seeded();
    let (a, b, c) = (t.player(), t.player(), t.player());
    t.house.bet(&a, &T0, &BTC, &Side::Higher, &(10 * DOLLAR));
    t.house.bet(&b, &T0, &SOL, &Side::Lower, &(10 * DOLLAR));
    t.house.bet(&c, &T0, &XLM, &Side::Higher, &(10 * DOLLAR));
    // Bitcoin ends exactly 10 % up, Solana exactly 10 % down: neither is more than the limit.
    t.play_out(T0, [(PRICE, PRICE * 11 / 10), (PRICE, PRICE * 9 / 10), (PRICE, PRICE + 1)]);
    let outcomes = t.house.settle(&T0);
    assert_eq!(outcomes, vec![&t.env, Outcome::Higher, Outcome::Lower, Outcome::Higher]);
    for player in [&a, &b, &c] {
        assert_eq!(t.balance(player), 107 * DOLLAR);
    }
}

#[test]
fn a_final_price_past_the_limit_refunds_that_market_alone_up_and_down() {
    let t = Table::seeded();
    let (a, b, c, d) = (t.player(), t.player(), t.player(), t.player());
    t.house.bet(&a, &T0, &BTC, &Side::Higher, &(10 * DOLLAR));
    t.house.bet(&b, &T0, &SOL, &Side::Lower, &(10 * DOLLAR));
    t.house.bet(&c, &T0, &XLM, &Side::Higher, &(10 * DOLLAR));
    t.house.bet(&d, &T0, &XLM, &Side::Lower, &(5 * DOLLAR));
    let money = t.house.house().money;
    // Bitcoin ends one unit past 10 % up, Solana one unit past 10 % down; XLM moves little and settles.
    t.play_out(T0, [(PRICE, PRICE * 11 / 10 + 1), (PRICE, PRICE * 9 / 10 - 1), (PRICE, PRICE + 1)]);
    let outcomes = t.house.settle(&T0);
    assert_eq!(outcomes, vec![&t.env, Outcome::Refunded, Outcome::Refunded, Outcome::Higher]);
    // The bettors on the jumped markets get their stakes back, those who would have won included.
    assert_eq!(t.balance(&a), 100 * DOLLAR);
    assert_eq!(t.balance(&b), 100 * DOLLAR);
    assert_eq!(t.balance(&c), 107 * DOLLAR);
    assert_eq!(t.balance(&d), 95 * DOLLAR);
    assert_eq!(t.house.house().money, money - 2 * DOLLAR);
    // Both records stay in the round, so that anyone can see why it was refunded.
    let btc = t.house.time(&T0).unwrap().rounds.get(BTC).unwrap();
    assert_eq!((btc.start_price, btc.final_price), (PRICE, PRICE * 11 / 10 + 1));
    let view = t.view(&a);
    assert_eq!((view.bets, view.won, view.lost, view.back), (1, 0, 0, 1));
}

#[test]
fn a_price_too_large_to_count_refunds_and_does_not_stop_settlement() {
    let t = Table::seeded();
    let a = t.player();
    t.house.bet(&a, &T0, &BTC, &Side::Higher, &(10 * DOLLAR));
    t.play_out(T0, [(i128::MAX, 1), (1, i128::MAX), (PRICE, PRICE)]);
    let outcomes = t.house.settle(&T0);
    assert_eq!(outcomes, vec![&t.env, Outcome::Refunded, Outcome::Refunded, Outcome::Refunded]);
    assert_eq!(t.balance(&a), 100 * DOLLAR);
}

#[test]
fn times_settle_in_order_and_once() {
    let t = Table::seeded();
    let a = t.player();
    t.house.bet(&a, &T0, &BTC, &Side::Higher, &DOLLAR);
    t.at(T0 + 1);
    t.house.bet(&a, &(T0 + STEP), &BTC, &Side::Lower, &DOLLAR);
    t.play_out(T0 + STEP, [(100, 101), (1, 1), (1, 1)]);
    t.record(BTC, T0 + STEP, 99);
    assert_eq!(t.house.try_settle(&(T0 + STEP)), Err(Ok(Error::EarlierTimeFirst)));
    t.settle_all(T0);
    assert_eq!(t.house.try_settle(&T0), Err(Ok(Error::AlreadySettled)));
    assert_eq!(t.house.try_pay(&T0), Err(Ok(Error::AllPaid)));
    t.settle_all(T0 + STEP);
    assert_eq!(t.house.try_pay(&(T0 + STEP)), Err(Ok(Error::AllPaid)));
    // Higher won the first, Lower lost the second: 100 - 1 + 1.70 - 1 = 99.70.
    assert_eq!(t.balance(&a), 9_970 * CENT);
}

#[test]
fn a_full_time_is_paid_over_several_calls_each_seat_once() {
    let t = Table::seeded();
    let players: StdVec<Address> = (0..60).map(|_| t.player()).collect();
    for (n, player) in players.iter().enumerate() {
        t.house.bet(player, &T0, &(n as u32 % 3), &Side::Lower, &DOLLAR);
    }
    t.play_out(T0, [(100, 99), (100, 99), (100, 99)]);
    t.house.settle(&T0);
    assert_eq!(t.house.time(&T0).unwrap().paid, 25);
    assert_eq!(t.house.pay(&T0), 10);
    assert_eq!(t.house.pay(&T0), 0);
    assert_eq!(t.house.try_pay(&T0), Err(Ok(Error::AllPaid)));
    for player in &players {
        assert_eq!(t.balance(player), 10_070 * CENT);
    }
    assert_eq!(t.house.house().owed, 0);
}

#[test]
fn a_side_closes_at_its_share_of_the_cap_and_reopens_when_the_other_catches_up() {
    let t = Table::seeded();
    // 0.5 % of 300,000 split between three markets: 500 per market.
    let players: StdVec<Address> = (0..16).map(|_| t.player()).collect();
    for player in &players[..14] {
        t.house.bet(player, &T0, &BTC, &Side::Higher, &(50 * DOLLAR));
    }
    assert_eq!(t.house.time(&T0).unwrap().cap, 500 * DOLLAR);
    // 750 on Higher would cost 525 beyond the stakes.
    assert_eq!(t.house.try_bet(&players[14], &T0, &BTC, &Side::Higher, &(50 * DOLLAR)), Err(Ok(Error::SideFull)));
    // Another market is not touched by it.
    t.house.bet(&players[14], &T0, &SOL, &Side::Higher, &(50 * DOLLAR));
    t.house.bet(&players[15], &T0, &BTC, &Side::Lower, &(50 * DOLLAR));
    t.house.bet(&players[14], &T0, &BTC, &Side::Higher, &(50 * DOLLAR));
}

#[test]
fn a_side_may_cost_exactly_its_cap_and_no_more() {
    let t = Table::seeded();
    // 0.01 % of 300,000 split between three markets: 10 per market.
    t.house.set_limits(&(50 * DOLLAR), &1);
    let (a, b, c) = (t.player(), t.player(), t.player());
    t.house.bet(&a, &T0, &BTC, &Side::Lower, &(4 * DOLLAR));
    assert_eq!(t.house.time(&T0).unwrap().cap, 10 * DOLLAR);
    // Higher winning would pay 34 for the 24 staked: exactly the cap.
    t.house.bet(&b, &T0, &BTC, &Side::Higher, &(20 * DOLLAR));
    // One more dollar on Higher would cost 10.70.
    assert_eq!(t.house.try_bet(&c, &T0, &BTC, &Side::Higher, &DOLLAR), Err(Ok(Error::SideFull)));
}

#[test]
fn a_bet_may_take_the_last_of_the_free_money_and_no_more() {
    let t = Table::new();
    t.house.seed(&(1_000 * DOLLAR));
    let (a, b, c) = (t.player(), t.player(), t.player());
    // A bet of 1 on Higher can cost the house 0.70.
    t.house.bet(&a, &T0, &BTC, &Side::Higher, &DOLLAR);
    // The operator takes out all but 1.40 while T0 still takes bets: 0.70 stays free.
    t.house.withdraw(&t.operator, &(998 * DOLLAR + 60 * CENT));
    assert_eq!(t.house.free_money(), 70 * CENT);
    t.house.bet(&b, &T0, &SOL, &Side::Higher, &DOLLAR);
    assert_eq!(t.house.free_money(), 0);
    assert_eq!(t.house.try_bet(&c, &T0, &XLM, &Side::Higher, &DOLLAR), Err(Ok(Error::HouseTooSmall)));
}

#[test]
fn a_bet_is_taken_from_the_first_second_of_its_five_minutes_to_the_last() {
    let t = Table::seeded();
    let a = t.player();
    // One second before the five minutes of T0 begin.
    t.at(T0 - STEP - 1);
    assert_eq!(t.house.try_bet(&a, &T0, &BTC, &Side::Higher, &DOLLAR), Err(Ok(Error::RoundNotOpen)));
    t.at(T0 - STEP);
    t.house.bet(&a, &T0, &BTC, &Side::Higher, &DOLLAR);
    // A time that is not a multiple of the step, though this moment would be inside its five minutes.
    assert_eq!(t.house.try_bet(&a, &(T0 - 1), &BTC, &Side::Higher, &DOLLAR), Err(Ok(Error::RoundNotOpen)));
    t.at(T0 - 1);
    t.house.bet(&a, &T0, &BTC, &Side::Higher, &DOLLAR);
    // The close itself.
    t.at(T0);
    assert_eq!(t.house.try_bet(&a, &T0, &BTC, &Side::Higher, &DOLLAR), Err(Ok(Error::RoundNotOpen)));
    assert_eq!(t.house.time(&T0).unwrap().rounds.get(BTC).unwrap().higher, 2 * DOLLAR);
}

#[test]
fn a_seat_counts_each_market_it_bet_on_by_what_came_back() {
    let t = Table::seeded();
    let a = t.player();
    // Bitcoin: 2 on Higher and 1 on Lower. Solana: 1 on Higher. XLM: 1 on each side.
    t.house.bet(&a, &T0, &BTC, &Side::Higher, &(2 * DOLLAR));
    t.house.bet(&a, &T0, &BTC, &Side::Lower, &DOLLAR);
    t.house.bet(&a, &T0, &SOL, &Side::Higher, &DOLLAR);
    t.house.bet(&a, &T0, &XLM, &Side::Higher, &DOLLAR);
    t.house.bet(&a, &T0, &XLM, &Side::Lower, &DOLLAR);
    // Bitcoin and Solana fall, XLM rises: 1.70 back of 3, nothing of 1, 1.70 of 2. Three bets, three lost.
    t.play_out(T0, [(100, 99), (100, 99), (100, 101)]);
    t.house.settle(&T0);
    let view = t.view(&a);
    assert_eq!((view.bets, view.won, view.lost, view.back), (3, 0, 3, 0));
    assert_eq!((view.staked, view.returned, view.balance), (6 * DOLLAR, 340 * CENT, 9_740 * CENT));
    let totals = t.house.totals();
    assert_eq!((totals.bets, totals.staked, totals.players_net), (3, 6 * DOLLAR, -260 * CENT));
}

// ---- Five markets, as a new contract holds them ----

#[test]
fn a_house_takes_five_markets_and_refuses_six() {
    let t = Table::five();
    assert_eq!(t.house.config().markets.len(), 5);
    assert_eq!((t.market("XLM"), t.market("BTC"), t.market("SOL")), (0, 1, 4));
    let six = ["XLM", "BTC", "ETH", "XRP", "SOL", "ADA"];
    let refused = std::panic::catch_unwind(|| Table::with_markets(&six, terms()));
    assert!(refused.is_err());
}

#[test]
fn one_call_settles_the_five_markets_of_a_time() {
    let t = Table::five();
    let players: StdVec<Address> = (0..5).map(|_| t.player()).collect();
    // One player on each market: XLM Higher, bitcoin Lower, ether Lower, XRP Higher, Solana Higher.
    let sides = [Side::Higher, Side::Lower, Side::Lower, Side::Higher, Side::Higher];
    for (market, (player, side)) in players.iter().zip(sides).enumerate() {
        t.house.bet(player, &T0, &(market as u32), &side, &(10 * DOLLAR));
    }
    let money = t.house.house().money;

    // XLM and bitcoin rise, ether falls, XRP stays equal, Solana falls.
    t.play_out(T0, [(100, 101), (100, 101), (100, 99), (7, 7), (100, 99)]);
    let outcomes = t.house.settle(&T0);
    let decided = vec![&t.env, Outcome::Higher, Outcome::Higher, Outcome::Lower, Outcome::Refunded, Outcome::Lower];
    assert_eq!(outcomes, decided);
    // Every seat is paid in that same call.
    assert_eq!(t.house.time(&T0).unwrap().paid, 5);
    let balances: StdVec<i128> = players.iter().map(|player| t.balance(player)).collect();
    assert_eq!(balances, [107, 90, 107, 100, 90].map(|dollars| dollars * DOLLAR));
    // The house paid 7 twice and kept 10 twice: 6 more, its shares worth that much more.
    assert_eq!(t.house.house().money, money + 6 * DOLLAR);
    let time = t.house.time(&T0).unwrap();
    assert_eq!(time.house_result, 6 * DOLLAR);
    assert_eq!(time.value, (SEED + 6 * DOLLAR) * VALUE_ONE / SEED);
    check(&t);
}

#[test]
fn a_side_closes_at_its_fifth_of_the_cap_and_the_four_other_markets_stay_open() {
    let t = Table::five();
    let eth = t.market("ETH");
    let players: StdVec<Address> = (0..10).map(|_| t.player()).collect();
    for player in &players[..8] {
        t.house.bet(player, &T0, &eth, &Side::Higher, &(50 * DOLLAR));
    }
    // 0.5 % of 300,000 split between five markets: 300 per market, where three markets had 500.
    assert_eq!(t.house.time(&T0).unwrap().cap, 300 * DOLLAR);
    // 400 on Higher can cost 280 beyond the stakes; 450 would cost 315.
    assert_eq!(t.house.try_bet(&players[8], &T0, &eth, &Side::Higher, &(50 * DOLLAR)), Err(Ok(Error::SideFull)));
    // The four other markets are not touched by it.
    for market in (0..5).filter(|market| *market != eth) {
        t.house.bet(&players[8], &T0, &market, &Side::Higher, &(10 * DOLLAR));
    }
    // A bet on the other side makes room: 450 against 50 can cost 265.
    t.house.bet(&players[9], &T0, &eth, &Side::Lower, &(50 * DOLLAR));
    t.house.bet(&players[9], &T0, &eth, &Side::Higher, &(50 * DOLLAR));
    check(&t);
}

#[test]
fn a_market_of_five_without_a_record_waits_then_refunds_alone_and_the_four_others_pay() {
    let t = Table::five();
    let (a, b) = (t.player(), t.player());
    let sol = t.market("SOL");
    // One seat on all five markets, and a bet on Solana alone.
    for market in 0..5 {
        t.house.bet(&a, &T0, &market, &Side::Higher, &(10 * DOLLAR));
    }
    t.house.bet(&b, &T0, &sol, &Side::Lower, &(10 * DOLLAR));
    let money = t.house.house().money;

    // XLM, bitcoin and XRP rise, ether falls; Solana's final record is not there.
    t.play_out(T0, [(100, 101), (100, 101), (100, 99), (100, 101), (100, 99)]);
    t.record(sol, T0 + 2 * STEP, 0);
    assert_eq!(t.house.try_settle(&T0), Err(Ok(Error::PriceNotReady)));
    t.at(T0 + 2 * STEP + 6 * STEP - 1);
    assert_eq!(t.house.try_settle(&T0), Err(Ok(Error::PriceNotReady)));
    t.at(T0 + 2 * STEP + 6 * STEP);
    let outcomes = t.house.settle(&T0);
    let decided = vec![&t.env, Outcome::Higher, Outcome::Higher, Outcome::Lower, Outcome::Higher, Outcome::Refunded];
    assert_eq!(outcomes, decided);

    // Three wins of 17, a loss, and the stake back on Solana: 61 for 50 staked.
    let view = t.view(&a);
    assert_eq!((view.bets, view.won, view.lost, view.back), (5, 3, 1, 1));
    assert_eq!((view.staked, view.returned, view.balance), (50 * DOLLAR, 61 * DOLLAR, 111 * DOLLAR));
    assert_eq!(t.balance(&b), 100 * DOLLAR);
    assert_eq!(t.house.house().money, money - 11 * DOLLAR);
    // Solana keeps its start record, so that anyone can see why it was refunded.
    let round = t.house.time(&T0).unwrap().rounds.get(sol).unwrap();
    assert_eq!((round.start_price, round.final_price), (100, 0));
    check(&t);
}

#[test]
fn a_move_past_the_limit_on_one_of_five_markets_refunds_it_alone_at_once() {
    let t = Table::five();
    let a = t.player();
    for market in 0..5 {
        t.house.bet(&a, &T0, &market, &Side::Higher, &(10 * DOLLAR));
    }
    // XRP ends one unit past 10 % up; the four others move little and are decided at once.
    let jump = PRICE * 11 / 10 + 1;
    t.play_out(T0, [(PRICE, PRICE + 1), (PRICE, PRICE - 1), (PRICE, PRICE + 1), (PRICE, jump), (PRICE, PRICE + 1)]);
    let outcomes = t.house.settle(&T0);
    let decided = vec![&t.env, Outcome::Higher, Outcome::Lower, Outcome::Higher, Outcome::Refunded, Outcome::Higher];
    assert_eq!(outcomes, decided);
    let view = t.view(&a);
    assert_eq!((view.bets, view.won, view.lost, view.back), (5, 3, 1, 1));
    assert_eq!(view.balance, 111 * DOLLAR);
    check(&t);
}

// ---- Deposits and withdrawals ----

#[test]
fn the_seed_makes_shares_at_one_dollar() {
    let t = Table::seeded();
    let house = t.house.house();
    assert_eq!((house.money, house.shares), (SEED, SEED));
    assert_eq!(t.house.value(), VALUE_ONE);
    assert_eq!(t.view(&t.operator).shares, SEED);
    assert_eq!(t.house.free_money(), SEED);
}

#[test]
fn a_request_with_nothing_in_play_is_carried_out_at_once() {
    let t = Table::seeded();
    let depositor = t.player();
    t.house.deposit(&depositor, &(40 * DOLLAR));
    let view = t.view(&depositor);
    assert_eq!((view.balance, view.shares, view.requests.len()), (60 * DOLLAR, 40 * DOLLAR, 0));
    t.house.withdraw(&depositor, &(15 * DOLLAR));
    let view = t.view(&depositor);
    assert_eq!((view.balance, view.shares, view.withdrawn), (75 * DOLLAR, 25 * DOLLAR, 15 * DOLLAR));
}

/// Page 4: "personne ne choisit le moment où une demande prend son prix". A request waits for the times closed
/// before it, and gets the share value right after them, whatever is called and in whatever order afterwards.
#[test]
fn a_request_gets_the_value_after_the_times_closed_before_it_and_no_other() {
    let t = Table::seeded();
    let (depositor, gambler, late) = (t.player(), t.player(), t.player());
    t.house.deposit(&depositor, &(80 * DOLLAR));

    // Time T0: the house will lose on it. Time T1 = T0 + STEP: the house will win on it.
    t.house.bet(&gambler, &T0, &BTC, &Side::Higher, &(50 * DOLLAR));
    t.at(T0 + 10);
    let t1 = T0 + STEP;
    t.house.bet(&late, &t1, &SOL, &Side::Higher, &(50 * DOLLAR));
    // Asked after T0 closed: waits for T0, takes part in T1.
    let waits_for = t.house.withdraw(&depositor, &(30 * DOLLAR));
    assert_eq!(waits_for, T0);
    let other = t.player();
    assert_eq!(t.house.deposit(&other, &(20 * DOLLAR)), T0);
    assert_eq!(t.view(&depositor).requests.len(), 1);

    // Each time's final record is the next time's start record.
    t.play_out(T0, [(100, 105), (100, 105), (1, 1)]);
    t.play_out(t1, [(105, 105), (105, 100), (1, 1)]);
    // Both times can be settled now. The later one cannot go first.
    assert_eq!(t.house.try_settle(&t1), Err(Ok(Error::EarlierTimeFirst)));
    t.house.settle(&T0);
    let after_t0 = t.house.time(&T0).unwrap().value;
    assert!(after_t0 < VALUE_ONE);
    let carried = t.house.requests(&T0).unwrap();
    assert!(carried.done);
    assert_eq!(carried.value, after_t0);

    // The depositor waits to collect until after T1, which the house won: the value stays the one after T0.
    t.house.settle(&t1);
    assert!(t.house.time(&t1).unwrap().value > after_t0);
    assert!(t.house.collect(&depositor));
    let view = t.view(&depositor);
    assert_eq!(view.withdrawn, worth(30 * DOLLAR, after_t0));
    assert_eq!(view.balance, 20 * DOLLAR + worth(30 * DOLLAR, after_t0));
    t.house.collect(&other);
    assert_eq!(t.view(&other).shares, 20 * DOLLAR * VALUE_ONE / after_t0);
}

#[test]
fn a_request_is_carried_out_and_collected_once() {
    let t = Table::seeded();
    let (depositor, gambler) = (t.player(), t.player());
    t.house.bet(&gambler, &T0, &BTC, &Side::Higher, &DOLLAR);
    t.at(T0 + 1);
    t.house.deposit(&depositor, &(50 * DOLLAR));
    t.play_out(T0, [(100, 101), (1, 1), (1, 1)]);
    t.settle_all(T0);
    assert!(t.house.collect(&depositor));
    let shares = t.view(&depositor).shares;
    assert!(!t.house.collect(&depositor));
    assert_eq!(t.view(&depositor).shares, shares);
    assert!(t.house.house().unclaimed_shares >= 0);
    // A second request in the same time adds to the first; another kind waits for it.
    t.at(T0 + 2 * STEP + 10);
    t.house.bet(&gambler, &(T0 + 3 * STEP), &BTC, &Side::Higher, &DOLLAR);
    t.at(T0 + 3 * STEP + 1);
    t.house.bet(&gambler, &(T0 + 4 * STEP), &BTC, &Side::Higher, &DOLLAR);
    t.house.deposit(&depositor, &(10 * DOLLAR));
    t.house.deposit(&depositor, &(5 * DOLLAR));
    assert_eq!(t.view(&depositor).requests.get(0).unwrap().amount, 15 * DOLLAR);
    assert_eq!(t.house.try_withdraw(&depositor, &DOLLAR), Err(Ok(Error::RequestWaiting)));
}

#[test]
fn a_pause_stops_bets_and_deposits_but_not_withdrawals_nor_settlement() {
    let t = Table::seeded();
    let (depositor, gambler) = (t.player(), t.player());
    t.house.deposit(&depositor, &(50 * DOLLAR));
    t.house.bet(&gambler, &T0, &BTC, &Side::Higher, &(10 * DOLLAR));
    t.house.set_paused(&true);
    assert_eq!(t.house.try_bet(&gambler, &T0, &BTC, &Side::Higher, &DOLLAR), Err(Ok(Error::Paused)));
    assert_eq!(t.house.try_deposit(&depositor, &DOLLAR), Err(Ok(Error::Paused)));
    t.at(T0 + 1);
    t.house.withdraw(&depositor, &(50 * DOLLAR));
    t.play_out(T0, [(100, 101), (1, 1), (1, 1)]);
    t.settle_all(T0);
    t.house.collect(&depositor);
    assert_eq!(t.view(&depositor).shares, 0);
    assert!(t.balance(&depositor) > 99 * DOLLAR);
    assert_eq!(t.balance(&gambler), 107 * DOLLAR);
}

#[test]
fn a_withdrawal_bigger_than_the_free_money_is_refused() {
    let t = Table::new();
    t.house.seed(&(1_000 * DOLLAR));
    // 0.5 % of 1,000 over three markets: 1.66 per market. A bet of 2 on Higher can cost the house 1.40.
    t.house.bet(&t.player(), &T0, &BTC, &Side::Higher, &(2 * DOLLAR));
    t.at(T0 + 1);
    assert_eq!(t.house.try_withdraw(&t.operator, &(1_000 * DOLLAR)), Err(Ok(Error::HouseTooSmall)));
    t.house.withdraw(&t.operator, &(998 * DOLLAR));
}

#[test]
fn a_withdrawal_may_leave_the_free_money_at_zero_never_below() {
    // The bet can cost the house 1.40: 998.60 of its 1,000 are free.
    let free = 998 * DOLLAR + 60 * CENT;

    // Carried out at once, while T0 still takes bets.
    let t = Table::new();
    t.house.seed(&(1_000 * DOLLAR));
    t.house.bet(&t.player(), &T0, &BTC, &Side::Higher, &(2 * DOLLAR));
    assert_eq!(t.house.free_money(), free);
    assert_eq!(t.house.try_withdraw(&t.operator, &(free + 1)), Err(Ok(Error::HouseTooSmall)));
    t.house.withdraw(&t.operator, &free);
    assert_eq!(t.house.free_money(), 0);
    assert!(t.view(&t.operator).requests.is_empty());

    // Waiting for T0, closed.
    let t = Table::new();
    t.house.seed(&(1_000 * DOLLAR));
    t.house.bet(&t.player(), &T0, &BTC, &Side::Higher, &(2 * DOLLAR));
    t.at(T0 + 1);
    assert_eq!(t.house.try_withdraw(&t.operator, &(free + 1)), Err(Ok(Error::HouseTooSmall)));
    t.house.withdraw(&t.operator, &free);
    assert_eq!(t.house.free_money(), 0);
    assert_eq!(t.view(&t.operator).requests.len(), 1);
}

#[test]
fn a_deposit_is_whole_cents_from_the_smallest_bet_up_to_the_whole_balance() {
    let t = Table::seeded();
    let p = t.player();
    for amount in [DOLLAR - CENT, DOLLAR + 1] {
        assert_eq!(t.house.try_deposit(&p, &amount), Err(Ok(Error::BadAmount)));
    }
    let first = t.now();
    let time = first - first % STEP;
    t.house.deposit(&p, &DOLLAR);
    // Nothing in play: carried out at once, and the time's event and the account's say the same.
    let carried =
        CarriedOut { time, value: VALUE_ONE, dollars_in: DOLLAR, shares_made: DOLLAR, shares_out: 0, dollars_paid: 0 };
    assert!(published(&t, carried));
    assert!(published(&t, Collected { account: p.clone(), kind: Kind::Deposit, time, shares: DOLLAR, dollars: 0 }));
    let view = t.view(&p);
    assert_eq!((view.shares, view.deposited, view.first_deposit), (DOLLAR, DOLLAR, first));
    // The operator, by the seed, and this account.
    assert_eq!(t.house.totals().depositors, 2);

    // The rest of the balance, later: the same depositor, counted once, first seen at the first deposit.
    t.at(first + 10);
    t.house.deposit(&p, &(99 * DOLLAR));
    let view = t.view(&p);
    assert_eq!((view.balance, view.shares, view.deposited, view.first_deposit), (0, 100 * DOLLAR, 100 * DOLLAR, first));
    assert_eq!(t.house.totals().depositors, 2);

    let out = 30 * DOLLAR;
    t.house.withdraw(&p, &out);
    let carried =
        CarriedOut { time, value: VALUE_ONE, dollars_in: 0, shares_made: 0, shares_out: out, dollars_paid: out };
    assert!(published(&t, carried));
    assert!(published(&t, Collected { account: p.clone(), kind: Kind::Withdrawal, time, shares: out, dollars: out }));
}

#[test]
fn a_deposit_waiting_on_a_time_that_empties_the_house_goes_back_to_its_owner() {
    // A house that may lose all of its free money on one time: a third of it on each market.
    let t = Table::with_terms(Terms { cap_bps: 10_000, ..terms() });
    t.house.seed(&(3 * DOLLAR));
    let (gambler, depositor, late) = (t.player(), t.player(), t.player());
    for market in [BTC, SOL, XLM] {
        // Higher winning pays 5.10 for 4.10 staked: exactly the cap of 1 beyond the stakes.
        t.house.bet(&gambler, &T0, &market, &Side::Lower, &(110 * CENT));
        t.house.bet(&gambler, &T0, &market, &Side::Higher, &(3 * DOLLAR));
    }
    assert_eq!(t.house.time(&T0).unwrap().cap, DOLLAR);
    assert_eq!(t.house.free_money(), 0);
    t.at(T0 + 1);
    t.house.deposit(&depositor, &(10 * DOLLAR));

    // Higher wins on the three markets: the house loses its 3 dollars and cannot price a share.
    t.play_out(T0, [(100, 101), (100, 101), (100, 101)]);
    t.house.settle(&T0);
    let house = t.house.house();
    assert_eq!((house.money, house.shares, house.pending_in, house.unclaimed_out), (0, 3 * DOLLAR, 0, 10 * DOLLAR));
    let carried = t.house.requests(&T0).unwrap();
    assert!(carried.done);
    assert_eq!((carried.value, carried.shares_made), (0, 0));
    // Nobody can put money in it until it has some again.
    assert_eq!(t.house.try_deposit(&late, &(10 * DOLLAR)), Err(Ok(Error::HouseTooSmall)));

    assert!(t.house.collect(&depositor));
    let view = t.view(&depositor);
    assert_eq!((view.balance, view.shares, view.deposited, view.requests.len()), (WELCOME, 0, 0, 0));
    assert_eq!(t.house.house().unclaimed_out, 0);
    check(&t);
}

#[test]
fn a_deposit_waiting_on_a_house_without_shares_makes_one_share_per_dollar() {
    let t = Table::new();
    t.house.seed(&(1_000 * DOLLAR));
    let (gambler, depositor) = (t.player(), t.player());
    // Both sides of one market: nothing at risk.
    t.house.bet(&gambler, &T0, &BTC, &Side::Higher, &DOLLAR);
    t.house.bet(&gambler, &T0, &BTC, &Side::Lower, &DOLLAR);
    assert_eq!(t.house.house().at_risk, 0);
    // The operator takes everything out: no share is left.
    t.house.withdraw(&t.operator, &(1_000 * DOLLAR));
    let house = t.house.house();
    assert_eq!((house.money, house.shares), (0, 0));
    t.at(T0 + 1);
    t.house.deposit(&depositor, &(10 * DOLLAR));

    // Higher wins: the house keeps 0.30 of the 2 staked, then the deposit is carried out at one share per dollar.
    t.play_out(T0, [(100, 101), (100, 100), (100, 100)]);
    t.house.settle(&T0);
    assert_eq!(t.house.requests(&T0).unwrap().shares_made, 10 * DOLLAR);
    assert!(t.house.collect(&depositor));
    assert_eq!(t.view(&depositor).shares, 10 * DOLLAR);
    let house = t.house.house();
    assert_eq!((house.money, house.shares), (10 * DOLLAR + 30 * CENT, 10 * DOLLAR));
    check(&t);
}

// ---- Demo accounts and the operator ----

#[test]
fn demo_accounts_bet_by_the_runner_only_are_topped_up_in_public_and_kept_apart() {
    let t = Table::seeded();
    let demo = t.player();
    t.house.open_demo(&demo);
    assert_eq!(t.house.try_open_demo(&demo), Err(Ok(Error::AccountExists)));
    t.house.top_up(&demo, &(500 * DOLLAR));
    assert_eq!(t.house.totals().topped_up, 500 * DOLLAR);
    assert_eq!(t.house.try_top_up(&t.player(), &DOLLAR), Err(Ok(Error::NotDemo)));
    assert_eq!(t.house.try_deposit(&demo, &DOLLAR), Err(Ok(Error::DemoBetsOnly)));

    t.house.bet(&demo, &T0, &BTC, &Side::Higher, &(10 * DOLLAR));
    let signers: StdVec<Address> = t.env.auths().into_iter().map(|(address, _)| address).collect();
    assert_eq!(signers, core::slice::from_ref(&t.runner));

    t.play_out(T0, [(100, 99), (1, 1), (1, 1)]);
    t.settle_all(T0);
    let totals = t.house.totals();
    assert_eq!((totals.demo_net, totals.players_net), (-10 * DOLLAR, 0));
}

#[test]
fn only_the_account_moves_its_money_and_only_the_operator_makes_any() {
    let t = Table::seeded();
    let player = t.player();
    t.house.deposit(&player, &(10 * DOLLAR));
    t.env.set_auths(&[]);
    assert!(t.house.try_bet(&player, &T0, &BTC, &Side::Higher, &DOLLAR).is_err());
    assert!(t.house.try_deposit(&player, &DOLLAR).is_err());
    assert!(t.house.try_withdraw(&player, &DOLLAR).is_err());
    assert!(t.house.try_seed(&DOLLAR).is_err());
    assert!(t.house.try_open_demo(&t.player()).is_err());
    assert!(t.house.try_set_limits(&DOLLAR, &0).is_err());
    assert!(t.house.try_set_paused(&true).is_err());
}

#[test]
fn the_operator_can_lower_the_limits_but_never_pass_the_first_ones() {
    let t = Table::seeded();
    assert_eq!(t.house.try_set_limits(&(51 * DOLLAR), &50), Err(Ok(Error::BadAmount)));
    assert_eq!(t.house.try_set_limits(&(50 * DOLLAR), &51), Err(Ok(Error::BadAmount)));
    t.house.set_limits(&(20 * DOLLAR), &10);
    let player = t.player();
    assert_eq!(t.house.try_bet(&player, &T0, &BTC, &Side::Higher, &(21 * DOLLAR)), Err(Ok(Error::BadAmount)));
    t.house.bet(&player, &T0, &BTC, &Side::Higher, &(20 * DOLLAR));
    assert_eq!(t.house.time(&T0).unwrap().cap, SEED * 10 / 10_000 / 3);
}

#[test]
fn the_limits_can_be_set_to_their_bounds_and_no_further() {
    let t = Table::seeded();
    assert_eq!(t.house.try_set_limits(&(DOLLAR - CENT), &50), Err(Ok(Error::BadAmount)));
    assert_eq!(t.house.try_set_limits(&(50 * DOLLAR), &-1), Err(Ok(Error::BadAmount)));
    // The lowest: the smallest stake is also the largest, and nothing may be at risk.
    t.house.set_limits(&DOLLAR, &0);
    let config = t.house.config();
    assert_eq!((config.max_bet, config.cap_bps), (DOLLAR, 0));
    // Back to the values the contract was born with, exactly.
    t.house.set_limits(&(50 * DOLLAR), &50);
    let config = t.house.config();
    assert_eq!((config.max_bet, config.cap_bps), (50 * DOLLAR, 50));
}

#[test]
fn a_top_up_is_whole_cents_above_zero() {
    let t = Table::seeded();
    let demo = t.player();
    t.house.open_demo(&demo);
    for amount in [0, -DOLLAR, DOLLAR + 1] {
        assert_eq!(t.house.try_top_up(&demo, &amount), Err(Ok(Error::BadAmount)));
    }
    t.house.top_up(&demo, &CENT);
    assert_eq!(t.balance(&demo), WELCOME + CENT);
    assert_eq!(t.house.totals().topped_up, CENT);
}

// ---- Figures for the screens ----

#[test]
fn the_share_value_keeps_its_peak_and_its_worst_fall() {
    let t = Table::new();
    t.house.seed(&(1_000 * DOLLAR));
    let a = t.player();
    let started = T0 - STEP;
    // Four times in a row, a bet on Bitcoin in each while it takes bets: 2, 1, 2, then 1 on Higher.
    let times = [T0, T0 + STEP, T0 + 2 * STEP, T0 + 3 * STEP];
    for (n, time) in times.iter().enumerate() {
        t.at(time - STEP);
        t.house.bet(&a, time, &BTC, &Side::Higher, &(if n % 2 == 0 { 2 * DOLLAR } else { DOLLAR }));
    }
    let flat = [(100, 100), (100, 100), (100, 100)];

    // Bitcoin rises: the house pays 1.40 of its 1,000, 1,400 millionths under its first value.
    t.play_out(times[0], [(100, 101), (100, 100), (100, 100)]);
    t.house.settle(&times[0]);
    let totals = t.house.totals();
    assert_eq!((totals.peak_value, totals.peak_at), (VALUE_ONE, started));
    assert_eq!((totals.worst_drop_ppm, totals.worst_from, totals.worst_to), (1_400, started, T0 + 2 * STEP));

    // Refunded: the value does not move, and a fall equal to the worst is not a new worst.
    t.play_out(times[1], flat);
    t.house.settle(&times[1]);
    let totals = t.house.totals();
    assert_eq!((totals.worst_drop_ppm, totals.worst_from, totals.worst_to), (1_400, started, T0 + 2 * STEP));

    // Bitcoin falls: the house keeps 2, 1,000.60 in all, a new peak.
    t.play_out(times[2], [(100, 99), (100, 100), (100, 100)]);
    t.house.settle(&times[2]);
    let peak_at = times[2] + 2 * STEP;
    let totals = t.house.totals();
    assert_eq!((totals.peak_value, totals.peak_at), (1_000_600_000, peak_at));

    // Refunded again: a value equal to the peak leaves the peak where it was reached.
    t.play_out(times[3], flat);
    t.house.settle(&times[3]);
    let totals = t.house.totals();
    assert_eq!((totals.peak_value, totals.peak_at), (1_000_600_000, peak_at));
    assert_eq!((totals.worst_drop_ppm, totals.worst_to), (1_400, T0 + 2 * STEP));
}

// ---- Storage ----

#[test]
fn each_call_of_an_account_keeps_the_contract_and_the_account_for_thirty_days() {
    let t = Table::seeded();
    let a = t.player();
    let account_ttl =
        || t.env.as_contract(&t.house.address, || t.env.storage().persistent().get_ttl(&Key::Account(a.clone())));
    t.house.bet(&a, &T0, &BTC, &Side::Higher, &DOLLAR);
    assert_eq!(t.env.deployer().get_contract_instance_ttl(&t.house.address), KEEP);
    assert_eq!(account_ttl(), KEEP);
    // Two days later, the account's next call brings both back to thirty days.
    t.env.ledger().set_sequence_number(t.env.ledger().sequence() + 2 * DAY);
    t.house.bet(&a, &T0, &BTC, &Side::Higher, &DOLLAR);
    assert_eq!(t.env.deployer().get_contract_instance_ttl(&t.house.address), KEEP);
    assert_eq!(account_ttl(), KEEP);
}

// ---- Random play ----

/// Thousands of random bets on three markets and on five, deposits, withdrawals, top-ups, pauses, settlements in any
/// order and oracle failures. After every step the six rules hold.
#[test]
fn the_rules_hold_over_random_play() {
    // What happened on three markets, then on five.
    let mut seen = [[0u32; 7]; 2];
    for seed in 1..=14u64 {
        let mut state = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15);
        let mut random = move |below: u64| {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            state % below
        };
        // Seeds 9 to 14 play the five markets of a new contract, the others the three of the contracts before it.
        let five = seed > 8;
        let t = if five { Table::with_markets(&FIVE, terms()) } else { Table::new() };
        let markets = t.house.config().markets.len();
        t.env.cost_estimate().budget().reset_unlimited();
        // Even seeds play with a house so small that its limits are often reached.
        t.house.seed(&(if seed % 2 == 0 { 2_000 * DOLLAR } else { SEED }));
        let players: StdVec<Address> = (0..30).map(|_| t.player()).collect();
        let demos: StdVec<Address> = (0..4).map(|_| t.player()).collect();
        for demo in &demos {
            t.house.open_demo(demo);
            t.house.top_up(demo, &(1_000 * DOLLAR));
        }
        let mut written: u64 = T0;
        // What the play really did, so that a test that only meets refusals fails.
        let (mut bets, mut full, mut waited, mut immediate, mut withdrawals, mut settled) = (0, 0, 0, 0, 0, 0);
        let mut jumps = 0u32;

        for _ in 0..1_500 {
            let now = t.now();
            let open = now - now % STEP + STEP;
            match random(100) {
                0..=44 => {
                    let crowd = if random(3) == 0 { &demos } else { &players };
                    let who = &crowd[random(crowd.len() as u64) as usize];
                    let side = if random(100) < 70 { Side::Higher } else { Side::Lower };
                    let amount = (100 + random(4_901) as i128) * CENT;
                    match t.house.try_bet(who, &open, &(random(markets as u64) as u32), &side, &amount) {
                        Ok(Ok(())) => bets += 1,
                        Err(Ok(Error::SideFull)) => full += 1,
                        _ => {}
                    }
                }
                45..=56 => {
                    let who = &players[random(players.len() as u64) as usize];
                    if let Ok(Ok(_)) = t.house.try_deposit(who, &((100 + random(5_000) as i128) * CENT)) {
                        if t.view(who).requests.is_empty() {
                            immediate += 1;
                        } else {
                            waited += 1;
                        }
                    }
                }
                57..=64 => {
                    let who = &players[random(players.len() as u64) as usize];
                    let held = t.view(who).shares;
                    if held > 0 {
                        if let Ok(Ok(_)) = t.house.try_withdraw(who, &(1 + random(held as u64) as i128)) {
                            withdrawals += 1;
                        }
                    }
                }
                65 => {
                    // Pauses are rare and short.
                    let paused = t.house.config().paused;
                    t.house.set_paused(&(!paused && random(3) == 0));
                }
                66..=67 => {
                    let _ = t.house.try_top_up(&demos[random(4) as usize], &(200 * DOLLAR));
                }
                68..=71 => {
                    let _ = t.house.try_collect(&players[random(players.len() as u64) as usize]);
                }
                72..=84 => {
                    // The oracle writes the records due by now, sometimes missing one market.
                    while written + STEP <= now {
                        written += STEP;
                        for market in 0..markets {
                            if random(10) > 0 {
                                // Now and then a record jumps to the edge of the limit, on either side of it.
                                let price = if random(25) == 0 {
                                    [880, 899, 900, 901, 1_099, 1_100, 1_101, 1_120][random(8) as usize]
                                } else {
                                    1_000 + random(3) as i128
                                };
                                t.record(market, written, price);
                            }
                        }
                    }
                    // Settles the times that can be, in order, sometimes leaving them for later.
                    while random(4) > 0 {
                        let (times, _) = t.house.waiting();
                        let Some(first) = times.first() else { break };
                        if !settle_and_check(&t, first, &mut jumps) {
                            break;
                        }
                        settled += 1;
                    }
                }
                _ => {
                    let paused = t.house.config().paused;
                    if paused && random(2) == 0 {
                        t.house.set_paused(&false);
                    }
                    t.at(now + 1 + random(STEP));
                }
            }
            check(&t);
        }

        // Long after, everything left settles or refunds, every request is carried out and collected, and the
        // house owes nothing.
        t.at(t.now() + 1_000 * STEP);
        loop {
            let (times, _) = t.house.waiting();
            let Some(first) = times.first() else { break };
            settle_and_check(&t, first, &mut jumps);
        }
        for account in t.accounts() {
            t.house.collect(&account);
        }
        check(&t);
        let (house, totals) = (t.house.house(), t.house.totals());
        assert_eq!((house.owed, house.stakes, house.at_risk, house.pending_in, house.pending_out), (0, 0, 0, 0, 0));
        assert_eq!(totals.house_result + totals.players_net + totals.demo_net, 0);
        std::println!(
            "seed {seed}, {markets} markets: {bets} bets, {full} refused at the cap, {waited} deposits waited, \
             {immediate} at once, {withdrawals} withdrawals, {settled} times settled in play, {jumps} rounds refunded \
             for a jump, worst drop {} ppm",
            totals.worst_drop_ppm
        );
        let counts = [bets, full, waited, immediate, withdrawals, settled, jumps];
        for (total, count) in seen[usize::from(five)].iter_mut().zip(counts) {
            *total += count;
        }
    }
    // Every kind of step happened, many times, on three markets and on five: the rules were not checked on refusals
    // alone.
    let [bets, full, waited, immediate, withdrawals, settled, jumps] = seen[0];
    assert!(bets > 2_000 && full > 20 && waited > 100 && immediate > 3 && withdrawals > 100 && settled > 300);
    assert!(jumps > 20, "only {jumps} rounds were refunded for a jump");
    let [bets, full, waited, _, withdrawals, settled, jumps] = seen[1];
    assert!(bets > 600 && full > 5 && waited > 25 && withdrawals > 25 && settled > 75, "five markets: {:?}", seen[1]);
    assert!(jumps > 5, "only {jumps} rounds of five markets were refunded for a jump");
}

/// Settles a time and pays all of it, checking rule 4 (each seat once), rule 6 (the cap per market) and the move
/// limit of page 3; counts in `jumps` the rounds refunded for a move past it.
fn settle_and_check(t: &Table, time: u64, jumps: &mut u32) -> bool {
    let Ok(Ok(_)) = t.house.try_settle(&time) else { return false };
    while let Ok(Ok(_)) = t.house.try_pay(&time) {}
    let config = t.house.config();
    let entry = t.house.time(&time).unwrap();
    assert_eq!(entry.paid, entry.seats);
    assert_eq!(t.house.try_pay(&time), Err(Ok(Error::AllPaid)));
    assert_eq!(t.house.try_settle(&time), Err(Ok(Error::AlreadySettled)));
    for round in entry.rounds.iter() {
        let lost = round.due(&config) - round.higher - round.lower;
        assert!(lost <= entry.cap, "a market lost {lost} over a cap of {}", entry.cap);
        let (start, last) = (round.start_price, round.final_price);
        if start > 0 && last > 0 {
            // More than 10 % from the start, up or down, refunds; anything else is decided by the prices.
            let too_far = (last - start).abs() * 10 > start;
            let expected = if too_far {
                Outcome::Refunded
            } else if last > start {
                Outcome::Higher
            } else if last < start {
                Outcome::Lower
            } else {
                Outcome::Refunded
            };
            assert_eq!(round.outcome, expected, "start {start}, final {last}");
            if too_far && round.higher + round.lower > 0 {
                *jumps += 1;
            }
        }
    }
    true
}

fn check(t: &Table) {
    let (house, totals, config) = (t.house.house(), t.house.totals(), t.house.config());

    // 1. Dollars are made only by welcomes, the seed and top-ups.
    assert_eq!(house.created, totals.accounts as i128 * WELCOME + totals.seeded + totals.topped_up);

    // 2. Every dollar is somewhere, and every share.
    let (mut balances, mut shares) = (0, 0);
    for account in t.accounts() {
        let view = t.view(&account);
        assert!(view.balance >= 0 && view.shares >= 0);
        balances += view.balance;
        shares += view.shares;
    }
    assert_eq!(
        balances + house.money + house.stakes + house.owed + house.pending_in + house.unclaimed_out,
        house.created
    );
    assert_eq!(shares + house.pending_out + house.unclaimed_shares, house.shares);
    for part in
        [house.stakes, house.owed, house.pending_in, house.pending_out, house.unclaimed_out, house.unclaimed_shares]
    {
        assert!(part >= 0);
    }

    // 3. The house can pay the worst of every open time and every waiting withdrawal.
    let promised = if house.shares == 0 { 0 } else { house.pending_out * house.money / house.shares };
    assert!(house.money >= house.at_risk + promised, "the house cannot pay what it can owe");
    let (times, _) = t.house.waiting();
    let mut risk = 0;
    for time in times.iter() {
        let entry = t.house.time(&time).unwrap();
        risk += at_risk(&entry, &config);
        // 6. No side of an open round can cost more than its cap.
        for round in entry.rounds.iter() {
            for side in [Side::Higher, Side::Lower] {
                assert!(round.loss_if(&side, &config) <= entry.cap);
            }
        }
    }
    assert_eq!(house.at_risk, risk);
}

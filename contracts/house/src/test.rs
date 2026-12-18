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
use soroban_sdk::testutils::{Address as _, EnvTestConfig, Ledger};
use soroban_sdk::{symbol_short, vec, Env};
use std::vec::Vec as StdVec;

const STEP: u64 = 300;
/// The close of the first time, far from zero and a multiple of the step.
const T0: u64 = 1_800_000_000;
const SEED: i128 = 300_000 * DOLLAR;
const WELCOME: i128 = 100 * DOLLAR;
const BTC: u32 = 0;
const SOL: u32 = 1;
const XLM: u32 = 2;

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
        let env = Env::new_with_config(EnvTestConfig { capture_snapshot_at_drop: false });
        env.mock_all_auths();
        env.ledger().set_timestamp(T0 - STEP);
        let oracle = env.register(FakeOracle, ());
        let operator = Address::generate(&env);
        let runner = Address::generate(&env);
        let markets = vec![&env, symbol_short!("BTC"), symbol_short!("SOL"), symbol_short!("XLM")];
        let house = env.register(House, (operator.clone(), runner.clone(), oracle.clone(), markets, terms()));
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
    fn play_out(&self, time: u64, prices: [(i128, i128); 3]) {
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

// ---- Random play ----

/// Thousands of random bets on three markets, deposits, withdrawals, top-ups, pauses, settlements in any order and
/// oracle failures. After every step the six rules hold.
#[test]
fn the_rules_hold_over_random_play() {
    let mut seen = [0u32; 7];
    for seed in 1..=8u64 {
        let mut state = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15);
        let mut random = move |below: u64| {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            state % below
        };
        let t = Table::new();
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
                    match t.house.try_bet(who, &open, &(random(3) as u32), &side, &amount) {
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
                        for market in 0..3 {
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
            "seed {seed}: {bets} bets, {full} refused at the cap, {waited} deposits waited, {immediate} at once, \
             {withdrawals} withdrawals, {settled} times settled in play, {jumps} rounds refunded for a jump, worst drop {} ppm",
            totals.worst_drop_ppm
        );
        for (total, count) in seen.iter_mut().zip([bets, full, waited, immediate, withdrawals, settled, jumps]) {
            *total += count;
        }
    }
    // Every kind of step happened, many times: the rules were not checked on refusals alone.
    let [bets, full, waited, immediate, withdrawals, settled, jumps] = seen;
    assert!(bets > 2_000 && full > 20 && waited > 100 && immediate > 3 && withdrawals > 100 && settled > 300);
    assert!(jumps > 20, "only {jumps} rounds were refunded for a jump");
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

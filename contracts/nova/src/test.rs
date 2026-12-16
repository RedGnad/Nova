//! The money rules of the design, page 4, "What must always hold":
//! 1. the pool holds at least every open stake plus the most it can owe;
//! 2. a bet is paid or refunded once, never both;
//! 3. the loss of a round never passes its cap.
extern crate std;

use super::*;
use soroban_sdk::testutils::{Address as _, EnvTestConfig, Ledger};
use soroban_sdk::{symbol_short, Env};
use std::vec::Vec;

const STEP: u64 = 300;
/// The close of the first round, far from zero and a multiple of the step.
const T0: u64 = 1_800_000_000;
const POOL: i128 = 25_000 * DOLLAR;

/// An oracle whose records the test writes.
mod fake_oracle {
    use crate::oracle::{Asset, PriceData};
    use soroban_sdk::{contract, contractimpl, Env};

    #[contract]
    pub struct FakeOracle;

    #[contractimpl]
    impl FakeOracle {
        pub fn write(env: Env, at: u64, price: i128, stamp: u64) {
            env.storage().instance().set(&at, &PriceData { price, timestamp: stamp });
        }

        pub fn erase(env: Env, at: u64) {
            env.storage().instance().remove(&at);
        }

        pub fn price(env: Env, _asset: Asset, timestamp: u64) -> Option<PriceData> {
            env.storage().instance().get(&timestamp)
        }
    }
}
use fake_oracle::{FakeOracle, FakeOracleClient};

struct Table<'a> {
    env: Env,
    nova: NovaClient<'a>,
    oracle: FakeOracleClient<'a>,
}

fn terms() -> Terms {
    Terms {
        step: STEP,
        payout_bps: 17_000,
        min_bet: DOLLAR,
        max_bet: 50 * DOLLAR,
        round_cap: 500 * DOLLAR,
        welcome: 100 * DOLLAR,
    }
}

impl Table<'_> {
    fn new(pool: i128) -> Self {
        let env = Env::new_with_config(EnvTestConfig { capture_snapshot_at_drop: false });
        env.mock_all_auths();
        let oracle = env.register(FakeOracle, ());
        let operator = Address::generate(&env);
        let nova = env.register(Nova, (operator, oracle.clone(), symbol_short!("BTC"), terms(), pool));
        let table = Table {
            nova: NovaClient::new(&env, &nova),
            oracle: FakeOracleClient::new(&env, &oracle),
            env,
        };
        table.at(T0 - STEP);
        table
    }

    fn at(&self, time: u64) {
        self.env.ledger().set_timestamp(time);
    }

    fn player(&self) -> Address {
        Address::generate(&self.env)
    }

    fn balance(&self, player: &Address) -> i128 {
        self.nova.player(player).balance
    }

    fn record(&self, at: u64, price: i128) {
        self.oracle.write(&at, &price, &at);
    }

    /// Writes both records of a round and moves to the moment it can be settled.
    fn play_out(&self, round: u64, start: i128, last: i128) {
        self.record(round + STEP, start);
        self.record(round + 2 * STEP, last);
        self.at(round + 2 * STEP);
    }
}

// ---- A round, seen from the player's balance ----

#[test]
fn the_winner_gets_1_70_times_the_stake_and_the_loser_nothing() {
    let t = Table::new(POOL);
    let (up, down) = (t.player(), t.player());
    assert_eq!(t.balance(&up), 100 * DOLLAR);
    t.nova.bet(&up, &T0, &Side::Higher, &(10 * DOLLAR));
    t.nova.bet(&down, &T0, &Side::Lower, &(20 * DOLLAR));
    assert_eq!(t.balance(&up), 90 * DOLLAR);
    assert_eq!(t.balance(&down), 80 * DOLLAR);

    t.play_out(T0, 100, 101);
    assert_eq!(t.nova.settle(&T0), Outcome::Higher);
    assert_eq!(t.balance(&up), 107 * DOLLAR);
    assert_eq!(t.balance(&down), 80 * DOLLAR);
    assert_eq!(t.nova.book(), Book { pool: POOL + 13 * DOLLAR, owed: 0 });
}

#[test]
fn lower_wins_when_the_final_price_is_under_the_start() {
    let t = Table::new(POOL);
    let player = t.player();
    t.nova.bet(&player, &T0, &Side::Lower, &(1234 * DOLLAR / 100));
    t.play_out(T0, 101, 100);
    assert_eq!(t.nova.settle(&T0), Outcome::Lower);
    assert_eq!(t.balance(&player), 100 * DOLLAR - 12_3400000 + 20_9780000);
}

// ---- 2. Paid or refunded once ----

#[test]
fn a_settled_round_cannot_be_settled_or_paid_again() {
    let t = Table::new(POOL);
    let player = t.player();
    t.nova.bet(&player, &T0, &Side::Higher, &(10 * DOLLAR));
    t.nova.bet(&player, &T0, &Side::Higher, &(5 * DOLLAR));
    assert_eq!(t.nova.try_pay(&T0), Err(Ok(Error::NotSettled)));
    t.play_out(T0, 100, 101);
    t.nova.settle(&T0);
    let paid = 85 * DOLLAR + 255 * DOLLAR / 10;
    assert_eq!(t.balance(&player), paid);

    // Not even with other prices, or with none left.
    t.record(T0 + 2 * STEP, 100);
    t.oracle.erase(&(T0 + STEP));
    t.at(T0 + 100 * STEP);
    assert_eq!(t.nova.try_settle(&T0), Err(Ok(Error::AlreadySettled)));
    assert_eq!(t.nova.try_pay(&T0), Err(Ok(Error::AllPaid)));
    assert_eq!(t.balance(&player), paid);
}

#[test]
fn a_full_round_is_paid_in_several_calls_each_player_once() {
    let t = Table::new(POOL);
    let players: Vec<Address> = (0..45).map(|_| t.player()).collect();
    for player in &players {
        t.nova.bet(player, &T0, &Side::Higher, &(10 * DOLLAR));
    }
    t.play_out(T0, 100, 101);
    t.nova.settle(&T0);
    assert!(t.nova.book().owed > 0);
    assert_eq!(t.nova.pay(&T0), 5);
    assert_eq!(t.nova.pay(&T0), 0);
    assert_eq!(t.nova.try_pay(&T0), Err(Ok(Error::AllPaid)));
    for player in &players {
        assert_eq!(t.balance(player), 107 * DOLLAR);
    }
    assert_eq!(t.nova.book(), Book { pool: POOL - 45 * 7 * DOLLAR, owed: 0 });
}

// ---- Refunds ----

#[test]
fn equal_prices_refund() {
    let t = Table::new(POOL);
    let player = t.player();
    t.nova.bet(&player, &T0, &Side::Higher, &(10 * DOLLAR));
    t.play_out(T0, 100, 100);
    assert_eq!(t.nova.settle(&T0), Outcome::Refunded);
    assert_eq!(t.balance(&player), 100 * DOLLAR);
    assert_eq!(t.nova.book(), Book { pool: POOL, owed: 0 });
}

#[test]
fn a_record_missing_zero_or_misdated_waits_then_refunds_both_sides() {
    let cases: [fn(&Table); 4] = [
        |_| {},
        |t| t.record(T0 + STEP, 100),
        |t| {
            t.record(T0 + STEP, 100);
            t.record(T0 + 2 * STEP, 0);
        },
        |t| {
            t.record(T0 + STEP, 100);
            t.oracle.write(&(T0 + 2 * STEP), &101, &(T0 + STEP));
        },
    ];
    for break_the_oracle in cases {
        let t = Table::new(POOL);
        let (up, down) = (t.player(), t.player());
        t.nova.bet(&up, &T0, &Side::Higher, &(10 * DOLLAR));
        t.nova.bet(&down, &T0, &Side::Lower, &(50 * DOLLAR));
        break_the_oracle(&t);

        // Before the wait is over, nobody can turn a late record into a refund.
        t.at(T0 + 2 * STEP);
        assert_eq!(t.nova.try_settle(&T0), Err(Ok(Error::PriceNotReady)));
        t.at(T0 + (2 + PATIENCE_STEPS) * STEP - 1);
        assert_eq!(t.nova.try_settle(&T0), Err(Ok(Error::PriceNotReady)));

        t.at(T0 + (2 + PATIENCE_STEPS) * STEP);
        assert_eq!(t.nova.settle(&T0), Outcome::Refunded);
        assert_eq!(t.balance(&up), 100 * DOLLAR);
        assert_eq!(t.balance(&down), 100 * DOLLAR);
        assert_eq!(t.nova.book(), Book { pool: POOL, owed: 0 });
    }
}

// ---- Bets that must take nothing ----

#[test]
fn a_refused_bet_takes_nothing() {
    let t = Table::new(POOL);
    let player = t.player();
    let refused = |round: u64, amount: i128, error: Error| {
        assert_eq!(t.nova.try_bet(&player, &round, &Side::Higher, &amount), Err(Ok(error)));
        assert_eq!(t.balance(&player), 100 * DOLLAR);
        assert_eq!(t.nova.book(), Book { pool: POOL, owed: 0 });
    };
    refused(T0, DOLLAR - CENT, Error::BadAmount);
    refused(T0, 51 * DOLLAR, Error::BadAmount);
    refused(T0, -DOLLAR, Error::BadAmount);
    refused(T0, DOLLAR + 1, Error::BadAmount);
    refused(T0 + STEP, DOLLAR, Error::RoundNotOpen);
    refused(T0 - STEP, DOLLAR, Error::RoundNotOpen);
    refused(T0 - 1, DOLLAR, Error::RoundNotOpen);
    t.at(T0);
    refused(T0, DOLLAR, Error::RoundNotOpen);
    t.at(T0 - 1);
    t.nova.set_paused(&true);
    refused(T0, DOLLAR, Error::Paused);
    t.nova.set_paused(&false);
    t.nova.bet(&player, &T0, &Side::Higher, &DOLLAR);
}

#[test]
fn a_player_cannot_bet_more_than_the_balance() {
    let t = Table::new(POOL);
    let player = t.player();
    t.nova.bet(&player, &T0, &Side::Higher, &(50 * DOLLAR));
    t.nova.bet(&player, &T0, &Side::Lower, &(50 * DOLLAR));
    assert_eq!(t.nova.try_bet(&player, &T0, &Side::Lower, &DOLLAR), Err(Ok(Error::NotEnoughBalance)));
    assert_eq!(t.balance(&player), 0);
}

// ---- 1 and 3. The pool ----

#[test]
fn a_side_closes_at_the_cap_and_reopens_when_the_other_catches_up() {
    let t = Table::new(POOL);
    let bet = |side: Side| t.nova.try_bet(&t.player(), &T0, &side, &(50 * DOLLAR));
    // 14 bets of 50 lose the pool 490. A fifteenth would make it 525.
    for _ in 0..14 {
        bet(Side::Higher).unwrap().unwrap();
    }
    assert_eq!(bet(Side::Higher), Err(Ok(Error::SideFull)));
    bet(Side::Lower).unwrap().unwrap();
    bet(Side::Higher).unwrap().unwrap();
    assert_eq!(bet(Side::Higher), Err(Ok(Error::SideFull)));
}

#[test]
fn a_pool_too_small_refuses_what_it_could_not_pay() {
    let t = Table::new(10 * DOLLAR);
    let player = t.player();
    t.nova.bet(&player, &T0, &Side::Higher, &(14 * DOLLAR));
    assert_eq!(t.nova.try_bet(&player, &T0, &Side::Higher, &DOLLAR), Err(Ok(Error::PoolTooSmall)));
    // What is left is owed to nobody, to the last cent and no further.
    let free = 10 * DOLLAR - 98 * DOLLAR / 10;
    assert_eq!(t.nova.try_withdraw(&(free + 1)), Err(Ok(Error::BadAmount)));
    t.nova.withdraw(&free);
    t.play_out(T0, 100, 101);
    t.nova.settle(&T0);
    assert_eq!(t.balance(&player), 86 * DOLLAR + 238 * DOLLAR / 10);
    assert_eq!(t.nova.book(), Book { pool: 0, owed: 0 });
}

#[test]
fn the_operator_can_lower_the_limits_but_never_pass_the_first_ones() {
    let t = Table::new(POOL);
    let first = terms();
    t.nova.set_limits(&(5 * DOLLAR), &0);
    assert_eq!(t.nova.try_bet(&t.player(), &T0, &Side::Higher, &DOLLAR), Err(Ok(Error::SideFull)));
    for (max_bet, cap) in [(first.max_bet + 1, 0), (first.max_bet, first.round_cap + 1), (first.min_bet - 1, 0)] {
        assert_eq!(t.nova.try_set_limits(&max_bet, &cap), Err(Ok(Error::BadAmount)));
    }
    t.nova.set_limits(&first.max_bet, &first.round_cap);
    t.nova.bet(&t.player(), &T0, &Side::Higher, &first.max_bet);
}

#[test]
fn only_the_player_bets_and_only_the_operator_touches_the_pool() {
    let t = Table::new(POOL);
    let player = t.player();
    t.env.set_auths(&[]);
    assert!(t.nova.try_bet(&player, &T0, &Side::Higher, &DOLLAR).is_err());
    assert!(t.nova.try_fund(&DOLLAR).is_err());
    assert!(t.nova.try_withdraw(&DOLLAR).is_err());
    assert!(t.nova.try_set_limits(&DOLLAR, &0).is_err());
    assert!(t.nova.try_set_paused(&true).is_err());
}

/// Thousands of random bets, withdrawals, settlements and oracle failures. After every step the three rules hold,
/// and no test dollar appears or disappears.
#[test]
fn the_rules_hold_over_random_play() {
    for seed in 1..=12u64 {
        let mut state = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15);
        let mut random = move |below: u64| {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            state % below
        };
        // Odd seeds play with a pool so small that it is often the limit.
        let funded = if seed % 2 == 1 { 300 * DOLLAR } else { POOL };
        let t = Table::new(funded);
        t.env.cost_estimate().budget().reset_unlimited();
        let players: Vec<Address> = (0..30).map(|_| t.player()).collect();
        let mut withdrawn = 0;
        let mut waiting: Vec<u64> = Vec::new();

        for index in 0..25u64 {
            let round = T0 + index * STEP;
            t.at(round - STEP + random(STEP));
            // A crowd with a favourite side, so that the cap is reached.
            let favourite = random(100);
            let mut stakes: Vec<(usize, Side, i128)> = Vec::new();
            for _ in 0..random(60) {
                let who = random(players.len() as u64) as usize;
                let side = if random(100) < favourite { Side::Higher } else { Side::Lower };
                let amount = (100 + random(4_901) as i128) * CENT;
                if t.nova.try_bet(&players[who], &round, &side, &amount).is_ok() {
                    stakes.push((who, side, amount));
                }
                check(&t, &players, &waiting, round, funded - withdrawn);
            }
            if random(4) == 0 {
                let amount = random(400) as i128 * DOLLAR;
                if t.nova.try_withdraw(&amount).is_ok() {
                    withdrawn += amount;
                }
                check(&t, &players, &waiting, round, funded - withdrawn);
            }
            if !stakes.is_empty() {
                waiting.push(round);
            }

            // The oracle publishes the start record of this round, which is the final one of the round before.
            if random(8) > 0 {
                t.record(round + STEP, 1_000 + random(3) as i128);
            }

            // Settles whatever can be, in any order, sometimes leaving it for later.
            t.at(round + STEP);
            waiting.retain(|&due| {
                if random(3) == 0 {
                    return true;
                }
                let before = t.nova.book();
                let owed_before = t.nova.round(&due).unwrap().most_owed(&t.nova.config());
                let Ok(Ok(outcome)) = t.nova.try_settle(&due) else { return true };
                while let Ok(Ok(_)) = t.nova.try_pay(&due) {}
                let entry = t.nova.round(&due).unwrap();
                let after = t.nova.book();
                let stake = entry.higher + entry.lower;
                let lost = before.pool - stake - after.pool;
                assert!(lost <= 0 || outcome != Outcome::Refunded);
                assert!(lost <= 500 * DOLLAR, "a round lost {lost}");
                assert_eq!(before.owed - after.owed, owed_before);
                assert_eq!(entry.paid, entry.seats);
                false
            });
            check(&t, &players, &waiting, round, funded - withdrawn);
        }

        // Long after, everything left settles or refunds, and the pool owes nothing.
        t.at(T0 + 1_000 * STEP);
        for due in waiting {
            t.nova.settle(&due);
            while let Ok(Ok(_)) = t.nova.try_pay(&due) {}
        }
        check(&t, &players, &[], 0, funded - withdrawn);
        assert_eq!(t.nova.book().owed, 0);
    }
}

fn check(t: &Table, players: &[Address], waiting: &[u64], current: u64, funded: i128) {
    let book = t.nova.book();
    assert!(book.pool >= book.owed, "the pool cannot pay what it can owe");

    // `owed` is exactly the sum of the most each unsettled round can owe.
    let config = t.nova.config();
    let mut owed = 0;
    let mut rounds: Vec<u64> = waiting.to_vec();
    if !rounds.contains(&current) {
        rounds.push(current);
    }
    for round in rounds {
        if let Some(entry) = t.nova.round(&round) {
            owed += entry.most_owed(&config);
            for side in [Side::Higher, Side::Lower] {
                assert!(entry.worst_loss(&config, &side) <= 500 * DOLLAR);
            }
        }
    }
    assert_eq!(book.owed, owed);

    let balances: i128 = players.iter().map(|player| t.balance(player)).sum();
    assert_eq!(balances + book.pool, players.len() as i128 * 100 * DOLLAR + funded);
}

#![no_std]
//! Measurement for the second version (16 Dec 2026): what one settlement of the three markets of a time costs on
//! testnet, with the real oracle. Not part of the product.
//!
//! `settle` does what the second version's settlement will do in one call: read the start and final records of
//! each asset, rewrite the three rounds, carry out the pending deposits and withdrawals of that time as one sum,
//! and pay `seats` bets (read the bet and its player, rewrite the player, remove the bet).

use soroban_sdk::{contract, contractclient, contractimpl, contracttype, Address, Env, Symbol, Vec};

#[contracttype]
#[derive(Clone)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[allow(dead_code)]
#[contractclient(name = "OracleClient")]
pub trait Oracle {
    fn price(env: Env, asset: Asset, timestamp: u64) -> Option<PriceData>;
}

/// About the size of the second version's entries: a player holds a balance, shares, a net result, up to twelve
/// open bets and a pending request.
#[contracttype]
#[derive(Clone)]
pub struct Player {
    pub balance: i128,
    pub shares: i128,
    pub net: i128,
    pub open: Vec<(u64, u32, u32)>,
    pub request: (u64, i128, i128),
}

#[contracttype]
#[derive(Clone)]
pub struct Bet {
    pub player: Address,
    pub market: u32,
    pub higher: i128,
    pub lower: i128,
}

#[contracttype]
#[derive(Clone)]
pub struct Round {
    pub higher: i128,
    pub lower: i128,
    pub outcome: u32,
    pub start_price: i128,
    pub final_price: i128,
    pub seats: u32,
    pub paid: u32,
}

#[contracttype]
#[derive(Clone)]
pub struct House {
    pub money: i128,
    pub shares: i128,
    pub at_risk: i128,
    pub pending_in: i128,
    pub pending_out: i128,
}

#[contracttype]
pub enum Key {
    House,
    Round(u32, u64),
    Bet(u64, u32),
    Player(u32),
    Requests(u64),
}

#[contract]
pub struct Probe;

#[contractimpl]
impl Probe {
    /// Writes `seats` bets of `owner`, each with its own player entry, as a busy time would hold.
    pub fn fill(env: Env, owner: Address, time: u64, seats: u32) {
        let store = env.storage().persistent();
        let mut open = Vec::new(&env);
        for k in 0..12u32 {
            open.push_back((time - 300 * k as u64, k % 3, k));
        }
        for seat in 0..seats {
            store.set(&Key::Bet(time, seat), &Bet { player: owner.clone(), market: seat % 3, higher: 1_000_000_000, lower: 0 });
            store.set(&Key::Player(seat), &Player { balance: 10, shares: 10, net: 10, open: open.clone(), request: (time, 10, 10) });
        }
        for market in 0..3u32 {
            store.set(&Key::Round(market, time), &Round { higher: 1, lower: 1, outcome: 0, start_price: 0, final_price: 0, seats, paid: 0 });
        }
        store.set(&Key::Requests(time), &(10i128, 10i128));
        env.storage().instance().set(&Key::House, &House { money: 1, shares: 1, at_risk: 0, pending_in: 0, pending_out: 0 });
    }

    /// Reads two records per asset, settles the three rounds, carries out the time's requests and pays `seats` bets.
    /// Returns the six prices read, zero for a missing record.
    pub fn settle(env: Env, oracle: Address, assets: Vec<Symbol>, time: u64, seats: u32) -> Vec<i128> {
        let client = OracleClient::new(&env, &oracle);
        let store = env.storage().persistent();
        let mut prices = Vec::new(&env);
        for (market, asset) in assets.iter().enumerate() {
            let mut pair = [0i128; 2];
            for (i, at) in [time + 300, time + 600].iter().enumerate() {
                pair[i] = match client.try_price(&Asset::Other(asset.clone()), at) {
                    Ok(Ok(Some(record))) if record.timestamp == *at => record.price,
                    _ => 0,
                };
                prices.push_back(pair[i]);
            }
            let key = Key::Round(market as u32, time);
            let mut round: Round = store.get(&key).unwrap();
            round.start_price = pair[0];
            round.final_price = pair[1];
            round.outcome = if pair[1] > pair[0] { 1 } else if pair[1] < pair[0] { 2 } else { 3 };
            store.set(&key, &round);
        }

        let mut house: House = env.storage().instance().get(&Key::House).unwrap();
        let (deposits, withdrawals): (i128, i128) = store.get(&Key::Requests(time)).unwrap();
        house.money += deposits - withdrawals;
        house.shares += deposits - withdrawals;
        store.set(&Key::Requests(time), &(house.money, house.shares));

        for seat in 0..seats {
            let bet: Bet = store.get(&Key::Bet(time, seat)).unwrap();
            let mut player: Player = store.get(&Key::Player(seat)).unwrap();
            player.balance += bet.higher * 17 / 10;
            player.net += bet.higher * 7 / 10;
            player.open.pop_front();
            store.set(&Key::Player(seat), &player);
            store.remove(&Key::Bet(time, seat));
            env.events().publish((Symbol::new(&env, "paid"), bet.player, time), (bet.market, bet.higher, player.balance));
        }
        house.money -= 1;
        env.storage().instance().set(&Key::House, &house);
        prices
    }
}

#![no_std]
//! A stand-in for the Reflector oracle, for the local network only. It answers the calls Nova makes,
//! `price(asset, timestamp)` and `prices(asset, records)`, with prices its admin wrote, one series per asset. It is
//! never deployed on testnet.

use soroban_sdk::{contract, contractimpl, contracttype, Address, Env, Symbol, Vec};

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

#[contracttype]
enum Key {
    Admin,
    /// Seconds between two records.
    Resolution,
    Record(Symbol, u64),
    /// The timestamp of an asset's newest record.
    Last(Symbol),
}

#[contract]
pub struct StandInOracle;

#[contractimpl]
impl StandInOracle {
    pub fn __constructor(env: Env, admin: Address, resolution: u64) {
        env.storage().instance().set(&Key::Admin, &admin);
        env.storage().instance().set(&Key::Resolution, &resolution);
    }

    pub fn write(env: Env, asset: Symbol, timestamp: u64, price: i128) {
        let admin: Address = env.storage().instance().get(&Key::Admin).unwrap();
        admin.require_auth();
        env.storage().persistent().set(&Key::Record(asset.clone(), timestamp), &price);
        let last: u64 = env.storage().persistent().get(&Key::Last(asset.clone())).unwrap_or(0);
        if timestamp > last {
            env.storage().persistent().set(&Key::Last(asset), &timestamp);
        }
    }

    pub fn price(env: Env, asset: Asset, timestamp: u64) -> Option<PriceData> {
        let Asset::Other(symbol) = asset else { return None };
        let price = env.storage().persistent().get(&Key::Record(symbol, timestamp))?;
        Some(PriceData { price, timestamp })
    }

    /// The newest records first, as Reflector's testnet contract answers: `records + 1` of them when they exist.
    pub fn prices(env: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>> {
        let Asset::Other(symbol) = asset else { return None };
        let last: u64 = env.storage().persistent().get(&Key::Last(symbol.clone()))?;
        let resolution: u64 = env.storage().instance().get(&Key::Resolution).unwrap();
        let mut found = Vec::new(&env);
        for index in 0..=u64::from(records) {
            let Some(timestamp) = last.checked_sub(index * resolution) else { break };
            if let Some(price) = env.storage().persistent().get(&Key::Record(symbol.clone(), timestamp)) {
                found.push_back(PriceData { price, timestamp });
            }
        }
        Some(found)
    }
}

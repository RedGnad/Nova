#![no_std]
//! A stand-in for the Reflector oracle, for the local network only. It answers the one call Nova makes,
//! `price(asset, timestamp)`, with prices its admin wrote. It is never deployed on testnet.

use soroban_sdk::{contract, contractimpl, contracttype, Address, Env, Symbol};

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
    Record(u64),
}

#[contract]
pub struct StandInOracle;

#[contractimpl]
impl StandInOracle {
    pub fn __constructor(env: Env, admin: Address) {
        env.storage().instance().set(&Key::Admin, &admin);
    }

    pub fn write(env: Env, timestamp: u64, price: i128) {
        let admin: Address = env.storage().instance().get(&Key::Admin).unwrap();
        admin.require_auth();
        env.storage().persistent().set(&Key::Record(timestamp), &price);
    }

    pub fn price(env: Env, _asset: Asset, timestamp: u64) -> Option<PriceData> {
        let price = env.storage().persistent().get(&Key::Record(timestamp))?;
        Some(PriceData { price, timestamp })
    }
}

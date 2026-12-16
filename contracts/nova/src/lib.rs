#![no_std]
//! Nova: a bet on whether bitcoin will be higher or lower, against a funded pool, settled by an oracle.
//!
//! A round is named by the time its bets close, T0. With a step of five minutes:
//! bets are taken from T0 - step to T0, the start price is the oracle's record of T0 + step, the final price its
//! record of T0 + 2 * step. A record is the average of the step before it, so bets close before the start price
//! begins to form.
//!
//! The money is test money. It exists only as numbers in this contract: there is no token behind it.

mod oracle;
mod types;

use oracle::{Asset, OracleClient};
use soroban_sdk::{contract, contractimpl, Address, Env, Executable, Symbol};
use types::*;

pub use types::{Bet, Book, Config, Error, Outcome, Player, PlayerBet, PlayerView, Round, Side, Terms};

/// One test dollar. Stellar's usual seven decimals.
pub const DOLLAR: i128 = 10_000_000;
/// Stakes are whole cents, so a payout is always an exact number.
const CENT: i128 = DOLLAR / 100;
const BPS: i128 = 10_000;

/// How long after the final record is due a missing record still means "wait". After that it means "refund".
const PATIENCE_STEPS: u64 = 6;
/// Bets paid by one call. The rest of the round is paid by the next calls.
const PAID_PER_CALL: u32 = 20;
/// Rounds one player can have waiting for payment. Bounds the size of the player's entry.
const MAX_OPEN_BETS: u32 = 12;

const DAY: u32 = 17_280;
const KEEP: u32 = 30 * DAY;
const KEEP_THRESHOLD: u32 = 29 * DAY;

#[contract]
pub struct Nova;

#[contractimpl]
impl Nova {
    /// `terms` are the ceilings for the life of the contract: the operator may later lower the limits, never pass
    /// these values. `pool` is the test money the operator puts up.
    pub fn __constructor(env: Env, operator: Address, oracle: Address, asset: Symbol, terms: Terms, pool: i128) {
        assert!(terms.step > 0 && pool >= 0);
        assert!(terms.payout_bps > BPS && terms.payout_bps <= 2 * BPS);
        assert!(terms.min_bet >= CENT && terms.max_bet >= terms.min_bet && terms.round_cap > 0);
        assert!(terms.welcome >= 0);
        let config = Config {
            operator,
            oracle,
            asset,
            max_bet: terms.max_bet,
            round_cap: terms.round_cap,
            terms,
            paused: false,
        };
        let store = env.storage().instance();
        store.set(&Key::Config, &config);
        store.set(&Key::Book, &Book { pool, owed: 0 });
    }

    // ---- The player ----

    /// Places a bet on the round that is taking bets now. `round` is what the player saw on screen: if that round
    /// has closed in the meantime the call fails and nothing is taken.
    pub fn bet(env: Env, player: Address, round: u64, side: Side, amount: i128) -> Result<(), Error> {
        player.require_auth();
        let config = config(&env);
        if config.paused {
            return Err(Error::Paused);
        }
        let now = env.ledger().timestamp();
        let step = config.terms.step;
        if round % step != 0 || now >= round || now < round - step {
            return Err(Error::RoundNotOpen);
        }
        if amount < config.terms.min_bet || amount > config.max_bet || amount % CENT != 0 {
            return Err(Error::BadAmount);
        }

        let mut account = load_player(&env, &player, &config);
        if account.balance < amount {
            return Err(Error::NotEnoughBalance);
        }

        let mut entry = load_round(&env, round).unwrap_or(Round::empty());
        let reserved = entry.most_owed(&config);
        match side {
            Side::Higher => entry.higher += amount,
            Side::Lower => entry.lower += amount,
        }
        if entry.worst_loss(&config, &side) > config.round_cap {
            return Err(Error::SideFull);
        }

        let mut book = book(&env);
        book.pool += amount;
        book.owed += entry.most_owed(&config) - reserved;
        if book.pool < book.owed {
            return Err(Error::PoolTooSmall);
        }

        // One seat per player and round: a second bet adds to the first.
        let seat = match account.seat_in(round) {
            Some(seat) => seat,
            None => {
                if account.open.len() >= MAX_OPEN_BETS {
                    return Err(Error::TooManyOpenBets);
                }
                let seat = entry.seats;
                entry.seats += 1;
                account.open.push_back(OpenBet { round, seat });
                seat
            }
        };
        let bet_key = Key::Bet(round, seat);
        let mut bet: Bet = env
            .storage()
            .persistent()
            .get(&bet_key)
            .unwrap_or(Bet { player: player.clone(), higher: 0, lower: 0 });
        match side {
            Side::Higher => bet.higher += amount,
            Side::Lower => bet.lower += amount,
        }
        account.balance -= amount;

        save(&env, &bet_key, &bet);
        save(&env, &Key::Round(round), &entry);
        save(&env, &Key::Player(player.clone()), &account);
        env.storage().instance().set(&Key::Book, &book);
        keep_alive(&env, &player);
        Placed { player, round, side, amount }.publish(&env);
        Ok(())
    }

    // ---- Anyone ----

    /// Decides a round from the oracle's two records, then pays its first bets. Anyone can call it.
    ///
    /// A record that is not there yet means "wait"; one that is still missing after `PATIENCE_STEPS`, or that the
    /// oracle has already dropped, refunds the round.
    pub fn settle(env: Env, round: u64) -> Result<Outcome, Error> {
        let config = config(&env);
        let mut entry = load_round(&env, round).ok_or(Error::NoSuchRound)?;
        if entry.outcome != Outcome::Open {
            return Err(Error::AlreadySettled);
        }
        let step = config.terms.step;
        let (start_at, final_at) = (round + step, round + 2 * step);
        let now = env.ledger().timestamp();
        if now < final_at {
            return Err(Error::TooEarly);
        }

        let start = read_price(&env, &config, start_at);
        let last = read_price(&env, &config, final_at);
        entry.outcome = match (start, last) {
            (Some(start), Some(last)) => {
                entry.start_price = start;
                entry.final_price = last;
                if last > start {
                    Outcome::Higher
                } else if last < start {
                    Outcome::Lower
                } else {
                    Outcome::Refunded
                }
            }
            _ if now < final_at + PATIENCE_STEPS * step => return Err(Error::PriceNotReady),
            _ => Outcome::Refunded,
        };

        // From "the most it can owe" to what it does owe.
        let mut book = book(&env);
        book.owed -= entry.most_owed(&config);
        book.owed += match entry.outcome {
            Outcome::Higher => payout(entry.higher, &config),
            Outcome::Lower => payout(entry.lower, &config),
            _ => entry.higher + entry.lower,
        };
        Settled {
            round,
            outcome: entry.outcome.clone(),
            start_price: entry.start_price,
            final_price: entry.final_price,
        }
        .publish(&env);

        pay_next(&env, &config, round, &mut entry, &mut book);
        env.storage().instance().set(&Key::Book, &book);
        Ok(entry.outcome)
    }

    /// Pays the next bets of a settled round, each into its own player's balance. Returns how many are left.
    /// Anyone can call it.
    pub fn pay(env: Env, round: u64) -> Result<u32, Error> {
        let config = config(&env);
        let mut entry = load_round(&env, round).ok_or(Error::NoSuchRound)?;
        if entry.outcome == Outcome::Open {
            return Err(Error::NotSettled);
        }
        if entry.paid == entry.seats {
            return Err(Error::AllPaid);
        }
        let mut book = book(&env);
        pay_next(&env, &config, round, &mut entry, &mut book);
        env.storage().instance().set(&Key::Book, &book);
        Ok(entry.seats - entry.paid)
    }

    // ---- The operator ----

    /// Adds test money to the pool.
    pub fn fund(env: Env, amount: i128) -> Result<(), Error> {
        config(&env).operator.require_auth();
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        let mut book = book(&env);
        book.pool += amount;
        env.storage().instance().set(&Key::Book, &book);
        Ok(())
    }

    /// Takes test money out of the pool, only what no round can owe.
    pub fn withdraw(env: Env, amount: i128) -> Result<(), Error> {
        config(&env).operator.require_auth();
        let mut book = book(&env);
        if amount <= 0 || amount > book.pool - book.owed {
            return Err(Error::BadAmount);
        }
        book.pool -= amount;
        env.storage().instance().set(&Key::Book, &book);
        Ok(())
    }

    /// Lowers the limits for the bets to come, or puts them back up to the values the contract was born with.
    pub fn set_limits(env: Env, max_bet: i128, round_cap: i128) -> Result<(), Error> {
        let mut config = config(&env);
        config.operator.require_auth();
        let terms = &config.terms;
        if max_bet < terms.min_bet || max_bet > terms.max_bet || round_cap < 0 || round_cap > terms.round_cap {
            return Err(Error::BadAmount);
        }
        config.max_bet = max_bet;
        config.round_cap = round_cap;
        env.storage().instance().set(&Key::Config, &config);
        Ok(())
    }

    /// Stops or resumes new bets. Bets already placed are still settled by the oracle, or refunded without it.
    pub fn set_paused(env: Env, paused: bool) {
        let mut config = config(&env);
        config.operator.require_auth();
        config.paused = paused;
        env.storage().instance().set(&Key::Config, &config);
    }

    // ---- Reading ----

    pub fn config(env: Env) -> Config {
        config(&env)
    }

    pub fn book(env: Env) -> Book {
        book(&env)
    }

    pub fn round(env: Env, round: u64) -> Option<Round> {
        load_round(&env, round)
    }

    /// A player's balance and the bets not paid yet. An address never seen holds the welcome amount.
    pub fn player(env: Env, player: Address) -> PlayerView {
        let account = load_player(&env, &player, &config(&env));
        let mut bets = soroban_sdk::Vec::new(&env);
        for open in account.open.iter() {
            let bet: Bet = env.storage().persistent().get(&Key::Bet(open.round, open.seat)).unwrap();
            bets.push_back(PlayerBet { round: open.round, higher: bet.higher, lower: bet.lower });
        }
        PlayerView { balance: account.balance, bets }
    }
}

// ---- Money ----

fn payout(stake: i128, config: &Config) -> i128 {
    stake * config.terms.payout_bps / BPS
}

impl Round {
    fn empty() -> Self {
        Round { higher: 0, lower: 0, outcome: Outcome::Open, start_price: 0, final_price: 0, seats: 0, paid: 0 }
    }

    /// The most an open round can owe its players: either side winning, or everyone refunded.
    fn most_owed(&self, config: &Config) -> i128 {
        payout(self.higher, config).max(payout(self.lower, config)).max(self.higher + self.lower)
    }

    /// What the pool loses if `side` wins.
    fn worst_loss(&self, config: &Config, side: &Side) -> i128 {
        let stake = match side {
            Side::Higher => self.higher,
            Side::Lower => self.lower,
        };
        payout(stake, config) - self.higher - self.lower
    }
}

/// Pays bets in the order of their seats. A seat is paid once: its entry is removed and `paid` moves past it.
fn pay_next(env: &Env, config: &Config, round: u64, entry: &mut Round, book: &mut Book) {
    let end = entry.seats.min(entry.paid + PAID_PER_CALL);
    while entry.paid < end {
        let bet_key = Key::Bet(round, entry.paid);
        let bet: Bet = env.storage().persistent().get(&bet_key).unwrap();
        let due = match entry.outcome {
            Outcome::Higher => payout(bet.higher, config),
            Outcome::Lower => payout(bet.lower, config),
            _ => bet.higher + bet.lower,
        };
        let mut account = load_player(env, &bet.player, config);
        account.balance += due;
        account.close(round);
        book.pool -= due;
        book.owed -= due;
        env.storage().persistent().remove(&bet_key);
        save(env, &Key::Player(bet.player.clone()), &account);
        entry.paid += 1;
        Paid { player: bet.player, round, stake: bet.higher + bet.lower, amount: due }.publish(env);
    }
    save(env, &Key::Round(round), entry);
}

/// The oracle's record stamped exactly `timestamp`, or nothing. A zero price and a failed call count as nothing.
fn read_price(env: &Env, config: &Config, timestamp: u64) -> Option<i128> {
    let client = OracleClient::new(env, &config.oracle);
    match client.try_price(&Asset::Other(config.asset.clone()), &timestamp) {
        Ok(Ok(Some(record))) if record.timestamp == timestamp && record.price > 0 => Some(record.price),
        _ => None,
    }
}

// ---- Storage ----

fn config(env: &Env) -> Config {
    env.storage().instance().get(&Key::Config).unwrap()
}

fn book(env: &Env) -> Book {
    env.storage().instance().get(&Key::Book).unwrap()
}

fn load_round(env: &Env, round: u64) -> Option<Round> {
    env.storage().persistent().get(&Key::Round(round))
}

fn load_player(env: &Env, player: &Address, config: &Config) -> Player {
    env.storage()
        .persistent()
        .get(&Key::Player(player.clone()))
        .unwrap_or(Player { balance: config.terms.welcome, open: soroban_sdk::Vec::new(env) })
}

/// Writes a lasting entry and gives it thirty days: on Stellar writing alone extends nothing.
fn save<V: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &Key, value: &V) {
    let store = env.storage().persistent();
    store.set(key, value);
    store.extend_ttl(key, KEEP_THRESHOLD, KEEP);
}

/// Each bet also keeps this contract and the player's own account reachable for thirty days. The code of both is
/// shared and costs far more to extend: the deployment does it once.
fn keep_alive(env: &Env, player: &Address) {
    env.deployer().extend_ttl_for_contract_instance(env.current_contract_address(), KEEP_THRESHOLD, KEEP);
    if let Some(Executable::Wasm(_)) = player.executable() {
        env.deployer().extend_ttl_for_contract_instance(player.clone(), KEEP_THRESHOLD, KEEP);
    }
}

#[cfg(test)]
mod test;

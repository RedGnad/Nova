use soroban_sdk::{contracterror, contractevent, contracttype, Address, Symbol, Vec};

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq)]
#[repr(u32)]
pub enum Side {
    Higher = 0,
    Lower = 1,
}

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq)]
#[repr(u32)]
pub enum Outcome {
    Open = 0,
    Higher = 1,
    Lower = 2,
    Refunded = 3,
}

/// The rules a contract is born with.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Terms {
    /// Seconds between two records of the oracle.
    pub step: u64,
    /// What a winning stake is multiplied by, in ten-thousandths: 17,000 is 1.70 times.
    pub payout_bps: i128,
    pub min_bet: i128,
    pub max_bet: i128,
    /// The most the pool can lose on one round.
    pub round_cap: i128,
    /// What a new player holds.
    pub welcome: i128,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Config {
    pub operator: Address,
    pub oracle: Address,
    pub asset: Symbol,
    pub terms: Terms,
    /// Today's limits, at or under those of `terms`.
    pub max_bet: i128,
    pub round_cap: i128,
    pub paused: bool,
}

/// The pool's two totals. `pool` holds the operator's money and every stake not settled yet; `owed` is the most it
/// can have to pay for them. `pool >= owed` at all times.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Book {
    pub pool: i128,
    pub owed: i128,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Round {
    pub higher: i128,
    pub lower: i128,
    pub outcome: Outcome,
    pub start_price: i128,
    pub final_price: i128,
    /// How many players bet, and how many of them are paid.
    pub seats: u32,
    pub paid: u32,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Bet {
    pub player: Address,
    pub higher: i128,
    pub lower: i128,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct OpenBet {
    pub round: u64,
    pub seat: u32,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Player {
    pub balance: i128,
    pub open: Vec<OpenBet>,
}

impl Player {
    pub fn seat_in(&self, round: u64) -> Option<u32> {
        self.open.iter().find(|bet| bet.round == round).map(|bet| bet.seat)
    }

    pub fn close(&mut self, round: u64) {
        if let Some(index) = self.open.iter().position(|bet| bet.round == round) {
            self.open.remove(index as u32);
        }
    }
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct PlayerBet {
    pub round: u64,
    pub higher: i128,
    pub lower: i128,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct PlayerView {
    pub balance: i128,
    pub bets: Vec<PlayerBet>,
}

#[contracttype]
pub enum Key {
    Config,
    Book,
    Round(u64),
    /// The bet of one seat of a round. Seats are numbered from zero, so anyone can list a round's bets.
    Bet(u64, u32),
    Player(Address),
}

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq)]
#[repr(u32)]
pub enum Error {
    Paused = 1,
    RoundNotOpen = 2,
    BadAmount = 3,
    NotEnoughBalance = 4,
    SideFull = 5,
    PoolTooSmall = 6,
    TooManyOpenBets = 7,
    NoSuchRound = 8,
    TooEarly = 9,
    PriceNotReady = 10,
    AlreadySettled = 11,
    NotSettled = 12,
    AllPaid = 13,
}

#[contractevent]
pub struct Placed {
    #[topic]
    pub player: Address,
    #[topic]
    pub round: u64,
    pub side: Side,
    pub amount: i128,
}

#[contractevent]
pub struct Settled {
    #[topic]
    pub round: u64,
    pub outcome: Outcome,
    pub start_price: i128,
    pub final_price: i128,
}

#[contractevent]
pub struct Paid {
    #[topic]
    pub player: Address,
    #[topic]
    pub round: u64,
    pub stake: i128,
    pub amount: i128,
}

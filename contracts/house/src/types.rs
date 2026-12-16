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

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq)]
#[repr(u32)]
pub enum Kind {
    Deposit = 0,
    Withdrawal = 1,
}

/// The rules a contract is born with. The operator may later lower the limits, never pass these values.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Terms {
    /// Seconds between two records of the oracle.
    pub step: u64,
    /// What a winning stake is multiplied by, in ten-thousandths: 17,000 is 1.70 times.
    pub payout_bps: i128,
    pub min_bet: i128,
    pub max_bet: i128,
    /// The most the house can lose on all the rounds of one time, in ten-thousandths of its free money, split
    /// equally between the markets: 50 is 0.5 %.
    pub cap_bps: i128,
    /// What a new account holds.
    pub welcome: i128,
    /// A final price further than this from the start price, up or down, in ten-thousandths of the start price,
    /// refunds that market's round: one of the two records is taken as wrong. 1,000 is 10 %.
    pub max_move_bps: i128,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Config {
    pub operator: Address,
    /// The address that signs the bets of the demo accounts.
    pub demo_runner: Address,
    pub oracle: Address,
    /// The oracle's names of the markets' assets: a market is its number in this list.
    pub markets: Vec<Symbol>,
    pub terms: Terms,
    /// Today's limits, at or under those of `terms`.
    pub max_bet: i128,
    pub cap_bps: i128,
    pub paused: bool,
}

/// Where every test dollar and every share is. Two sums always hold:
/// balances + `money` + `stakes` + `owed` + `pending_in` + `unclaimed_out` = `created`;
/// shares held by accounts + `pending_out` + `unclaimed_shares` = `shares`.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct HouseBook {
    /// The house's own dollars: what its shares are worth together.
    pub money: i128,
    /// Shares in existence, handed out or not yet.
    pub shares: i128,
    /// The most the times not settled yet can still cost the house.
    pub at_risk: i128,
    /// Stakes of the bets not settled yet.
    pub stakes: i128,
    /// What settled bets will pay into balances and have not yet.
    pub owed: i128,
    /// Dollars of deposits waiting for their price.
    pub pending_in: i128,
    /// Shares of withdrawals waiting for their price.
    pub pending_out: i128,
    /// Dollars of priced withdrawals not yet in their owners' balances.
    pub unclaimed_out: i128,
    /// Shares of priced deposits not yet in their owners' accounts.
    pub unclaimed_shares: i128,
    /// Every test dollar ever made: welcomes, the seed, demo top-ups.
    pub created: i128,
}

/// Figures kept for the screens, from the contract's birth.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Totals {
    pub started: u64,
    pub accounts: u32,
    pub depositors: u32,
    /// Bets settled, one per market of a seat, and their stakes.
    pub bets: u64,
    pub staked: i128,
    /// What settled bets paid back minus what they staked, for real accounts and for demo accounts.
    pub players_net: i128,
    pub demo_net: i128,
    /// What the settled times brought the house: the opposite of the two above once every bet is paid.
    pub house_result: i128,
    pub seeded: i128,
    pub topped_up: i128,
    /// The highest share value reached, when, and the worst fall from a peak, in millionths, with its two times.
    pub peak_value: i128,
    pub peak_at: u64,
    pub worst_drop_ppm: i128,
    pub worst_from: u64,
    pub worst_to: u64,
}

/// One market's round in a time.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Round {
    pub higher: i128,
    pub lower: i128,
    pub outcome: Outcome,
    pub start_price: i128,
    pub final_price: i128,
}

/// The rounds of every market that close at the same time T0, named by T0.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Time {
    pub rounds: Vec<Round>,
    /// The most the house can lose on one market of this time, set by its first bet.
    pub cap: i128,
    /// How many accounts bet, and how many of them are paid.
    pub seats: u32,
    pub paid: u32,
    pub settled_at: u64,
    /// What the time brought the house, the house's result since the start, and the share value, after it.
    pub house_result: i128,
    pub house_total: i128,
    pub value: i128,
}

/// The deposits and withdrawals asked for while `time` was the last closed time, carried out together.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Requests {
    pub dollars_in: i128,
    pub shares_out: i128,
    pub done: bool,
    /// Once done: the share value used, the shares made for the deposits and the dollars paid for the withdrawals.
    pub value: i128,
    pub shares_made: i128,
    pub dollars_paid: i128,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Request {
    pub kind: Kind,
    pub time: u64,
    /// Dollars for a deposit, shares for a withdrawal.
    pub amount: i128,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct OpenBet {
    pub time: u64,
    pub seat: u32,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Account {
    /// The account's place in the list of accounts, from zero.
    pub number: u32,
    pub demo: bool,
    pub balance: i128,
    pub shares: i128,
    pub open: Vec<OpenBet>,
    /// At most one, not carried out or not collected yet.
    pub requests: Vec<Request>,
    /// Settled bets: how many, won, lost, given back; what they staked and what they paid back.
    pub bets: u32,
    pub won: u32,
    pub lost: u32,
    pub back: u32,
    pub staked: i128,
    pub returned: i128,
    /// Dollars put in the house and taken back, and the time of the first deposit.
    pub deposited: i128,
    pub withdrawn: i128,
    pub first_deposit: u64,
}

/// One seat of a time: an account's stakes on each market, Higher then Lower.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Bet {
    pub account: Address,
    pub higher: Vec<i128>,
    pub lower: Vec<i128>,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct BetView {
    pub time: u64,
    pub higher: Vec<i128>,
    pub lower: Vec<i128>,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct AccountView {
    pub address: Address,
    pub account: Account,
    pub bets_open: Vec<BetView>,
}

#[contracttype]
pub enum Key {
    Config,
    House,
    Totals,
    /// Times with bets not settled yet, oldest first; times with requests not carried out yet, oldest first.
    OpenTimes,
    WaitingRequests,
    Time(u64),
    Requests(u64),
    /// A seat of a time. Seats are numbered from zero, so anyone can list a time's bets.
    Bet(u64, u32),
    Account(Address),
    /// The accounts in the order they were opened, so anyone can list them.
    AccountAt(u32),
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
    HouseTooSmall = 6,
    TooManyOpenBets = 7,
    NoSuchTime = 8,
    TooEarly = 9,
    PriceNotReady = 10,
    AlreadySettled = 11,
    NotSettled = 12,
    AllPaid = 13,
    EarlierTimeFirst = 14,
    NoSuchMarket = 15,
    RequestWaiting = 16,
    NotEnoughShares = 17,
    NotDemo = 18,
    AccountExists = 19,
    DemoBetsOnly = 20,
}

#[contractevent]
pub struct Placed {
    #[topic]
    pub account: Address,
    #[topic]
    pub time: u64,
    pub market: u32,
    pub side: Side,
    pub amount: i128,
}

#[contractevent]
pub struct Settled {
    #[topic]
    pub time: u64,
    pub outcomes: Vec<Outcome>,
    pub start_prices: Vec<i128>,
    pub final_prices: Vec<i128>,
    pub house_result: i128,
    pub value: i128,
}

/// One seat paid: per market, what it staked on each side, and in all what came back to the balance.
#[contractevent]
pub struct Paid {
    #[topic]
    pub account: Address,
    #[topic]
    pub time: u64,
    pub higher: Vec<i128>,
    pub lower: Vec<i128>,
    pub amount: i128,
}

#[contractevent]
pub struct Asked {
    #[topic]
    pub account: Address,
    pub kind: Kind,
    pub time: u64,
    pub amount: i128,
}

#[contractevent]
pub struct CarriedOut {
    #[topic]
    pub time: u64,
    pub value: i128,
    pub dollars_in: i128,
    pub shares_made: i128,
    pub shares_out: i128,
    pub dollars_paid: i128,
}

#[contractevent]
pub struct Collected {
    #[topic]
    pub account: Address,
    pub kind: Kind,
    pub time: u64,
    pub shares: i128,
    pub dollars: i128,
}

#[contractevent]
pub struct ToppedUp {
    #[topic]
    pub account: Address,
    pub amount: i128,
}

#[contractevent]
pub struct Seeded {
    pub amount: i128,
}

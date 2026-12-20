#![no_std]
//! Nova, second version: bets on whether up to five markets will be higher or lower (on testnet XLM, bitcoin, ether,
//! XRP and Solana), against one house that anyone can put test dollars in, settled by an oracle.
//!
//! A time is named by the moment its bets close, T0, and holds one round per market. With a step of five minutes:
//! bets are taken from T0 - step to T0, the start price is the oracle's record of T0 + step, the final price its
//! record of T0 + 2 * step. A record is the average of the step before it, so bets close before the start price
//! begins to form.
//!
//! The house is a pool of test dollars split into shares. A deposit or a withdrawal is carried out once every time
//! whose bets closed before the request is settled, at the share value of that moment. Times are settled in order,
//! and the requests that fall due are carried out before the next time can be settled: so nobody picks the value
//! their request gets by choosing when to ask for it to be carried out.
//!
//! The money is test money. It exists only as numbers in this contract: there is no token behind it.

mod oracle;
mod types;

use oracle::{Asset, OracleClient};
use soroban_sdk::{contract, contractimpl, Address, Env, Executable, Symbol, Vec};
use types::*;

pub use types::{
    Account, AccountView, Bet, BetView, Config, Error, HouseBook, Kind, OpenBet, Outcome, Request, Requests, Round,
    Side, Terms, Time, Totals,
};

/// One test dollar. Stellar's usual seven decimals. A share has the same unit: one share is worth one dollar at the
/// first deposit.
pub const DOLLAR: i128 = 10_000_000;
/// Stakes and requests are whole cents.
const CENT: i128 = DOLLAR / 100;
const BPS: i128 = 10_000;
/// A share value of one dollar, in the unit share values are given in.
pub const VALUE_ONE: i128 = 1_000_000_000;
const MILLION: i128 = 1_000_000;

/// How long after the final record is due a missing record still means "wait". After that it means "refund".
const PATIENCE_STEPS: u64 = 6;
/// Seats paid by one call: each writes two entries and one event, within the network's limits per transaction.
const PAID_PER_CALL: u32 = 25;
/// Times one account can have waiting for payment. Bounds the size of its entry.
const MAX_OPEN_BETS: u32 = 12;
const MAX_MARKETS: u32 = 5;

const DAY: u32 = 17_280;
const KEEP: u32 = 30 * DAY;
const KEEP_THRESHOLD: u32 = 29 * DAY;

#[contract]
pub struct House;

#[contractimpl]
impl House {
    /// `terms` are the ceilings for the life of the contract. The house starts empty: the operator seeds it with
    /// `seed`, as a depositor.
    pub fn __constructor(
        env: Env,
        operator: Address,
        demo_runner: Address,
        oracle: Address,
        markets: Vec<Symbol>,
        terms: Terms,
    ) {
        assert!(terms.step > 0 && !markets.is_empty() && markets.len() <= MAX_MARKETS);
        assert!(terms.payout_bps > BPS && terms.payout_bps <= 2 * BPS);
        assert!(terms.min_bet >= CENT && terms.min_bet % CENT == 0 && terms.max_bet >= terms.min_bet);
        assert!(terms.cap_bps > 0 && terms.cap_bps <= BPS && terms.welcome >= 0);
        assert!(terms.max_move_bps > 0 && terms.max_move_bps <= BPS);
        let config = Config {
            operator,
            demo_runner,
            oracle,
            markets,
            max_bet: terms.max_bet,
            cap_bps: terms.cap_bps,
            terms,
            paused: false,
        };
        let now = env.ledger().timestamp();
        let store = env.storage().instance();
        store.set(&Key::Config, &config);
        store.set(&Key::House, &HouseBook::empty());
        store.set(&Key::Totals, &Totals::new(now));
        store.set(&Key::OpenTimes, &Vec::<u64>::new(&env));
        store.set(&Key::WaitingRequests, &Vec::<u64>::new(&env));
    }

    // ---- Accounts ----

    /// Places a bet on a market of the time that is taking bets now. `time` is what the player saw on screen: if
    /// that time has closed in the meantime the call fails and nothing is taken. A demo account's bets are signed
    /// by the demo runner.
    pub fn bet(env: Env, account: Address, time: u64, market: u32, side: Side, amount: i128) -> Result<(), Error> {
        let config = config(&env);
        if config.paused {
            return Err(Error::Paused);
        }
        let now = env.ledger().timestamp();
        let step = config.terms.step;
        if !time.is_multiple_of(step) || now >= time || now < time - step {
            return Err(Error::RoundNotOpen);
        }
        if market >= config.markets.len() {
            return Err(Error::NoSuchMarket);
        }
        if amount < config.terms.min_bet || amount > config.max_bet || amount % CENT != 0 {
            return Err(Error::BadAmount);
        }

        let mut house = house(&env);
        let mut totals = totals(&env);
        let mut player = load_or_open(&env, &account, &config, &mut house, &mut totals);
        if player.demo {
            config.demo_runner.require_auth();
        } else {
            account.require_auth();
        }
        collect_request(&env, &account, &mut player, &mut house);
        if player.balance < amount {
            return Err(Error::NotEnoughBalance);
        }

        let mut entry = match load_time(&env, time) {
            Some(entry) => entry,
            None => {
                let markets = config.markets.len() as i128;
                let cap = (free_money(&house) * config.cap_bps / BPS / markets).max(0);
                let mut open: Vec<u64> = env.storage().instance().get(&Key::OpenTimes).unwrap();
                open.push_back(time);
                env.storage().instance().set(&Key::OpenTimes, &open);
                Time::new(&env, config.markets.len(), cap)
            }
        };
        let before = at_risk(&entry, &config);
        let mut round = entry.rounds.get(market).unwrap();
        match side {
            Side::Higher => round.higher += amount,
            Side::Lower => round.lower += amount,
        }
        if round.loss_if(&side, &config) > entry.cap {
            return Err(Error::SideFull);
        }
        entry.rounds.set(market, round);
        house.at_risk += at_risk(&entry, &config) - before;
        house.stakes += amount;
        if free_money(&house) < 0 {
            return Err(Error::HouseTooSmall);
        }

        // One seat per account and time: a second bet adds to the first.
        let seat = match player.open.iter().find(|bet| bet.time == time) {
            Some(bet) => bet.seat,
            None => {
                if player.open.len() >= MAX_OPEN_BETS {
                    return Err(Error::TooManyOpenBets);
                }
                let seat = entry.seats;
                entry.seats += 1;
                player.open.push_back(OpenBet { time, seat });
                seat
            }
        };
        let bet_key = Key::Bet(time, seat);
        let mut bet: Bet = env.storage().persistent().get(&bet_key).unwrap_or(Bet {
            account: account.clone(),
            higher: zeros(&env, config.markets.len()),
            lower: zeros(&env, config.markets.len()),
        });
        let stakes = match side {
            Side::Higher => &mut bet.higher,
            Side::Lower => &mut bet.lower,
        };
        stakes.set(market, stakes.get(market).unwrap() + amount);
        player.balance -= amount;

        save(&env, &bet_key, &bet);
        save(&env, &Key::Time(time), &entry);
        save_account(&env, &account, &player);
        set_house(&env, &house, &totals);
        keep_alive(&env, &account);
        Placed { account, time, market, side, amount }.publish(&env);
        Ok(())
    }

    /// Asks to put `amount` test dollars of the balance in the house. They leave the balance now; the shares come
    /// once every time closed before this moment is settled. Returns the time the request waits for.
    pub fn deposit(env: Env, account: Address, amount: i128) -> Result<u64, Error> {
        let config = config(&env);
        if config.paused {
            return Err(Error::Paused);
        }
        let mut house = house(&env);
        let mut totals = totals(&env);
        let mut player = load_or_open(&env, &account, &config, &mut house, &mut totals);
        if player.demo {
            return Err(Error::DemoBetsOnly);
        }
        account.require_auth();
        let time = ask(&env, &config, &account, &mut player, &mut house, &mut totals, Kind::Deposit, amount)?;
        carry_out_due(&env, &mut house);
        collect_request(&env, &account, &mut player, &mut house);
        save_account(&env, &account, &player);
        set_house(&env, &house, &totals);
        keep_alive(&env, &account);
        Ok(time)
    }

    /// Asks to take `shares` out of the house. They stop counting as the account's now; the dollars come once every
    /// time closed before this moment is settled, at the share value of then. Works during a pause. Returns the
    /// time the request waits for.
    pub fn withdraw(env: Env, account: Address, shares: i128) -> Result<u64, Error> {
        let config = config(&env);
        let mut house = house(&env);
        let mut totals = totals(&env);
        let mut player = load_account(&env, &account).ok_or(Error::NotEnoughShares)?;
        account.require_auth();
        let time = ask(&env, &config, &account, &mut player, &mut house, &mut totals, Kind::Withdrawal, shares)?;
        carry_out_due(&env, &mut house);
        collect_request(&env, &account, &mut player, &mut house);
        save_account(&env, &account, &player);
        set_house(&env, &house, &totals);
        keep_alive(&env, &account);
        Ok(time)
    }

    // ---- Anyone ----

    /// Decides the rounds of a time from the oracle's records, carries out the requests that fall due, then pays the
    /// first bets. Anyone can call it. Times are settled in order.
    ///
    /// A record that is not there yet means "wait" for a market with bets; one still missing after
    /// `PATIENCE_STEPS`, or already dropped by the oracle, refunds that market's round. So does a final price that
    /// moved further from the start than `terms.max_move_bps`.
    pub fn settle(env: Env, time: u64) -> Result<Vec<Outcome>, Error> {
        let config = config(&env);
        let mut open: Vec<u64> = env.storage().instance().get(&Key::OpenTimes).unwrap();
        let mut entry = load_time(&env, time).ok_or(Error::NoSuchTime)?;
        if entry.settled_at != 0 {
            return Err(Error::AlreadySettled);
        }
        if open.first() != Some(time) {
            return Err(Error::EarlierTimeFirst);
        }
        let step = config.terms.step;
        let (start_at, final_at) = (time + step, time + 2 * step);
        let now = env.ledger().timestamp();
        if now < final_at {
            return Err(Error::TooEarly);
        }

        let mut house = house(&env);
        let mut totals = totals(&env);
        carry_out_due(&env, &mut house);

        let mut outcomes = Vec::new(&env);
        let (mut starts, mut finals) = (Vec::new(&env), Vec::new(&env));
        let (mut result, mut stakes, mut due) = (0i128, 0i128, 0i128);
        let risk = at_risk(&entry, &config);
        for market in 0..config.markets.len() {
            let mut round = entry.rounds.get(market).unwrap();
            let asset = config.markets.get(market).unwrap();
            let start = read_price(&env, &config, &asset, start_at);
            let last = read_price(&env, &config, &asset, final_at);
            let staked = round.higher + round.lower;
            round.start_price = start.unwrap_or(0);
            round.final_price = last.unwrap_or(0);
            round.outcome = match (start, last) {
                (Some(start), Some(last)) if moved_too_far(start, last, config.terms.max_move_bps) => Outcome::Refunded,
                (Some(start), Some(last)) if last > start => Outcome::Higher,
                (Some(start), Some(last)) if last < start => Outcome::Lower,
                (Some(_), Some(_)) => Outcome::Refunded,
                _ if staked > 0 && now < final_at + PATIENCE_STEPS * step => return Err(Error::PriceNotReady),
                _ => Outcome::Refunded,
            };
            let back = round.due(&config);
            stakes += staked;
            due += back;
            result += staked - back;
            outcomes.push_back(round.outcome);
            starts.push_back(round.start_price);
            finals.push_back(round.final_price);
            entry.rounds.set(market, round);
        }

        house.money += result;
        house.stakes -= stakes;
        house.owed += due;
        house.at_risk -= risk;
        totals.house_result += result;
        open.pop_front();
        env.storage().instance().set(&Key::OpenTimes, &open);

        let value = value_of(&house);
        entry.settled_at = now;
        entry.house_result = result;
        entry.house_total = totals.house_result;
        entry.value = value;
        totals.watch(value, now, house.shares);
        Settled {
            time,
            outcomes: outcomes.clone(),
            start_prices: starts,
            final_prices: finals,
            house_result: result,
            value,
        }
        .publish(&env);

        carry_out_due(&env, &mut house);
        pay_next(&env, &config, time, &mut entry, &mut house, &mut totals);
        set_house(&env, &house, &totals);
        Ok(outcomes)
    }

    /// Pays the next bets of a settled time, each into its own account's balance. Returns how many are left.
    /// Anyone can call it.
    pub fn pay(env: Env, time: u64) -> Result<u32, Error> {
        let config = config(&env);
        let mut entry = load_time(&env, time).ok_or(Error::NoSuchTime)?;
        if entry.settled_at == 0 {
            return Err(Error::NotSettled);
        }
        if entry.paid == entry.seats {
            return Err(Error::AllPaid);
        }
        let mut house = house(&env);
        let mut totals = totals(&env);
        pay_next(&env, &config, time, &mut entry, &mut house, &mut totals);
        set_house(&env, &house, &totals);
        Ok(entry.seats - entry.paid)
    }

    /// Puts a carried-out request's shares or dollars in its account. Anyone can call it; the account's own next
    /// call does it too. Returns whether there was one.
    pub fn collect(env: Env, account: Address) -> bool {
        let Some(mut player) = load_account(&env, &account) else {
            return false;
        };
        let mut house = house(&env);
        let done = collect_request(&env, &account, &mut player, &mut house);
        if done {
            save_account(&env, &account, &player);
            env.storage().instance().set(&Key::House, &house);
        }
        done
    }

    // ---- The operator ----

    /// Makes `amount` test dollars and puts them in the house as the operator's deposit: the operator holds shares
    /// like any depositor.
    pub fn seed(env: Env, amount: i128) -> Result<u64, Error> {
        let config = config(&env);
        config.operator.require_auth();
        if config.paused {
            return Err(Error::Paused);
        }
        if amount <= 0 || amount % CENT != 0 {
            return Err(Error::BadAmount);
        }
        let mut house = house(&env);
        let mut totals = totals(&env);
        let operator = config.operator.clone();
        let mut player = load_or_open(&env, &operator, &config, &mut house, &mut totals);
        player.balance += amount;
        house.created += amount;
        totals.seeded += amount;
        Seeded { amount }.publish(&env);
        let time = ask(&env, &config, &operator, &mut player, &mut house, &mut totals, Kind::Deposit, amount)?;
        carry_out_due(&env, &mut house);
        collect_request(&env, &operator, &mut player, &mut house);
        save_account(&env, &operator, &player);
        set_house(&env, &house, &totals);
        Ok(time)
    }

    /// Opens a demo account: its bets are signed by the demo runner, it cannot deposit, and it is marked demo
    /// wherever it shows.
    pub fn open_demo(env: Env, account: Address) -> Result<(), Error> {
        let config = config(&env);
        config.operator.require_auth();
        if load_account(&env, &account).is_some() {
            return Err(Error::AccountExists);
        }
        let mut house = house(&env);
        let mut totals = totals(&env);
        let player = open_account(&env, &account, &config, &mut house, &mut totals, true);
        save_account(&env, &account, &player);
        set_house(&env, &house, &totals);
        Ok(())
    }

    /// Makes test dollars for a demo account. Every top-up is public: an event and a total.
    pub fn top_up(env: Env, account: Address, amount: i128) -> Result<(), Error> {
        let config = config(&env);
        config.operator.require_auth();
        let mut player = load_account(&env, &account).ok_or(Error::NotDemo)?;
        if !player.demo {
            return Err(Error::NotDemo);
        }
        if amount <= 0 || amount % CENT != 0 {
            return Err(Error::BadAmount);
        }
        let mut house = house(&env);
        let mut totals = totals(&env);
        player.balance += amount;
        house.created += amount;
        totals.topped_up += amount;
        save_account(&env, &account, &player);
        set_house(&env, &house, &totals);
        ToppedUp { account, amount }.publish(&env);
        Ok(())
    }

    /// Lowers the limits for the bets to come, or puts them back up to the values the contract was born with.
    pub fn set_limits(env: Env, max_bet: i128, cap_bps: i128) -> Result<(), Error> {
        let mut config = config(&env);
        config.operator.require_auth();
        let terms = &config.terms;
        if max_bet < terms.min_bet || max_bet > terms.max_bet || cap_bps < 0 || cap_bps > terms.cap_bps {
            return Err(Error::BadAmount);
        }
        config.max_bet = max_bet;
        config.cap_bps = cap_bps;
        env.storage().instance().set(&Key::Config, &config);
        Ok(())
    }

    /// Stops or resumes new bets and new deposits. Bets already placed are still settled by the oracle, or
    /// refunded without it, and withdrawals keep working.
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

    pub fn house(env: Env) -> HouseBook {
        house(&env)
    }

    pub fn totals(env: Env) -> Totals {
        totals(&env)
    }

    /// The share value now, in billionths of a dollar.
    pub fn value(env: Env) -> i128 {
        value_of(&house(&env))
    }

    /// The house's money that is neither at risk in open times nor promised to waiting withdrawals.
    pub fn free_money(env: Env) -> i128 {
        free_money(&house(&env))
    }

    pub fn time(env: Env, time: u64) -> Option<Time> {
        load_time(&env, time)
    }

    pub fn requests(env: Env, time: u64) -> Option<Requests> {
        env.storage().persistent().get(&Key::Requests(time))
    }

    /// Times with bets not settled yet, and times with requests not carried out yet, oldest first.
    pub fn waiting(env: Env) -> (Vec<u64>, Vec<u64>) {
        let store = env.storage().instance();
        (store.get(&Key::OpenTimes).unwrap(), store.get(&Key::WaitingRequests).unwrap())
    }

    /// An account and its bets not paid yet. An address never seen holds the welcome amount and has no number.
    pub fn account(env: Env, account: Address) -> AccountView {
        let config = config(&env);
        let player = load_account(&env, &account).unwrap_or(Account::new(&env, u32::MAX, false, config.terms.welcome));
        let mut bets_open = Vec::new(&env);
        for open in player.open.iter() {
            let bet: Bet = env.storage().persistent().get(&Key::Bet(open.time, open.seat)).unwrap();
            bets_open.push_back(BetView { time: open.time, higher: bet.higher, lower: bet.lower });
        }
        AccountView { address: account, account: player, bets_open }
    }

    /// The address of the account opened `number`-th, from zero.
    pub fn account_at(env: Env, number: u32) -> Option<Address> {
        env.storage().persistent().get(&Key::AccountAt(number))
    }
}

// ---- Money ----

fn payout(stake: i128, config: &Config) -> i128 {
    stake * config.terms.payout_bps / BPS
}

impl Round {
    fn empty() -> Self {
        Round { higher: 0, lower: 0, outcome: Outcome::Open, start_price: 0, final_price: 0 }
    }

    /// What the house loses beyond the round's stakes if `side` wins.
    fn loss_if(&self, side: &Side, config: &Config) -> i128 {
        let stake = match side {
            Side::Higher => self.higher,
            Side::Lower => self.lower,
        };
        payout(stake, config) - self.higher - self.lower
    }

    /// What the round pays back to its players, once decided.
    fn due(&self, config: &Config) -> i128 {
        match self.outcome {
            Outcome::Higher => payout(self.higher, config),
            Outcome::Lower => payout(self.lower, config),
            _ => self.higher + self.lower,
        }
    }
}

impl Time {
    fn new(env: &Env, markets: u32, cap: i128) -> Self {
        let mut rounds = Vec::new(env);
        for _ in 0..markets {
            rounds.push_back(Round::empty());
        }
        Time { rounds, cap, seats: 0, paid: 0, settled_at: 0, house_result: 0, house_total: 0, value: 0 }
    }
}

/// The most the house can lose on a time: on each market, its worse side winning, or nothing.
fn at_risk(entry: &Time, config: &Config) -> i128 {
    entry
        .rounds
        .iter()
        .map(|round| round.loss_if(&Side::Higher, config).max(round.loss_if(&Side::Lower, config)).max(0))
        .sum()
}

impl HouseBook {
    fn empty() -> Self {
        HouseBook {
            money: 0,
            shares: 0,
            at_risk: 0,
            stakes: 0,
            owed: 0,
            pending_in: 0,
            pending_out: 0,
            unclaimed_out: 0,
            unclaimed_shares: 0,
            created: 0,
        }
    }
}

fn value_of(house: &HouseBook) -> i128 {
    if house.shares == 0 {
        VALUE_ONE
    } else {
        house.money * VALUE_ONE / house.shares
    }
}

/// The house's money minus what open times can still cost and what waiting withdrawals are worth now.
fn free_money(house: &HouseBook) -> i128 {
    let promised = if house.shares == 0 {
        0
    } else {
        // Rounded up: the house never counts on money it has promised.
        (house.pending_out * house.money + house.shares - 1) / house.shares
    };
    house.money - house.at_risk - promised
}

impl Totals {
    fn new(now: u64) -> Self {
        Totals {
            started: now,
            accounts: 0,
            depositors: 0,
            bets: 0,
            staked: 0,
            players_net: 0,
            demo_net: 0,
            house_result: 0,
            seeded: 0,
            topped_up: 0,
            peak_value: VALUE_ONE,
            peak_at: now,
            worst_drop_ppm: 0,
            worst_from: 0,
            worst_to: 0,
        }
    }

    /// Follows the share value after each settled time: its peak, and the worst fall from a peak.
    fn watch(&mut self, value: i128, now: u64, shares: i128) {
        if shares == 0 {
            return;
        }
        if value > self.peak_value {
            self.peak_value = value;
            self.peak_at = now;
            return;
        }
        let drop = (self.peak_value - value) * MILLION / self.peak_value;
        if drop > self.worst_drop_ppm {
            self.worst_drop_ppm = drop;
            self.worst_from = self.peak_at;
            self.worst_to = now;
        }
    }
}

impl Account {
    fn new(env: &Env, number: u32, demo: bool, balance: i128) -> Self {
        Account {
            number,
            demo,
            balance,
            shares: 0,
            open: Vec::new(env),
            requests: Vec::new(env),
            bets: 0,
            won: 0,
            lost: 0,
            back: 0,
            staked: 0,
            returned: 0,
            deposited: 0,
            withdrawn: 0,
            first_deposit: 0,
        }
    }
}

/// Records a deposit or a withdrawal. It waits for every time closed before it. When none is left to settle, it is
/// carried out at once and alone, at the share value of now: that value cannot move before the next time is
/// settled, and that time's bets were still open when the request was made. Otherwise it joins the requests of the
/// last closed time, carried out together when their turn comes. A second waiting request of the same kind in the
/// same time adds to the first; any other waits until the first is collected.
// Allowed: the account, the house's book and the totals are separate entries that the caller saves after the call.
#[allow(clippy::too_many_arguments)]
fn ask(
    env: &Env,
    config: &Config,
    account: &Address,
    player: &mut Account,
    house: &mut HouseBook,
    totals: &mut Totals,
    kind: Kind,
    amount: i128,
) -> Result<u64, Error> {
    collect_request(env, account, player, house);
    let now = env.ledger().timestamp();
    let time = now - now % config.terms.step;
    // Dollars come in whole cents; shares go out in any number, so that an account can take all of its own.
    let bad = match kind {
        Kind::Deposit => amount < config.terms.min_bet || amount % CENT != 0,
        Kind::Withdrawal => amount <= 0,
    };
    if bad {
        return Err(Error::BadAmount);
    }
    match kind {
        Kind::Deposit => {
            if player.balance < amount {
                return Err(Error::NotEnoughBalance);
            }
            if house.money <= 0 && house.shares > 0 {
                return Err(Error::HouseTooSmall);
            }
            player.balance -= amount;
            if player.deposited == 0 {
                totals.depositors += 1;
                player.first_deposit = now;
            }
            player.deposited += amount;
        }
        Kind::Withdrawal => {
            if player.shares < amount {
                return Err(Error::NotEnoughShares);
            }
            player.shares -= amount;
        }
    }
    Asked { account: account.clone(), kind, time, amount }.publish(env);

    let open: Vec<u64> = env.storage().instance().get(&Key::OpenTimes).unwrap();
    if !matches!(open.first(), Some(first) if first <= time) {
        let value = value_of(house);
        let (money, shares) = (house.money, house.shares);
        let (mut made, mut paid) = (0, 0);
        match kind {
            Kind::Deposit => {
                made = if shares == 0 { amount } else { amount * shares / money };
                if made <= 0 {
                    return Err(Error::BadAmount);
                }
                house.money += amount;
                house.shares += made;
                player.shares += made;
            }
            Kind::Withdrawal => {
                paid = amount * money / shares;
                house.money -= paid;
                house.shares -= amount;
                player.balance += paid;
                player.withdrawn += paid;
                if free_money(house) < 0 {
                    return Err(Error::HouseTooSmall);
                }
            }
        }
        let (dollars_in, shares_out) = if kind == Kind::Deposit { (amount, 0) } else { (0, amount) };
        CarriedOut { time, value, dollars_in, shares_made: made, shares_out, dollars_paid: paid }.publish(env);
        let (shares, dollars) = if kind == Kind::Deposit { (made, 0) } else { (amount, paid) };
        Collected { account: account.clone(), kind, time, shares, dollars }.publish(env);
        return Ok(time);
    }

    let mut merged = false;
    if let Some(mut waiting) = player.requests.first() {
        if waiting.kind != kind || waiting.time != time {
            return Err(Error::RequestWaiting);
        }
        waiting.amount += amount;
        player.requests.set(0, waiting);
        merged = true;
    }
    if !merged {
        player.requests.push_back(Request { kind, time, amount });
    }
    // An earlier time is still to settle, so this time's requests cannot have been carried out yet.
    let key = Key::Requests(time);
    let mut requests: Requests = match env.storage().persistent().get(&key) {
        Some(requests) => requests,
        None => {
            let mut waiting: Vec<u64> = env.storage().instance().get(&Key::WaitingRequests).unwrap();
            waiting.push_back(time);
            env.storage().instance().set(&Key::WaitingRequests, &waiting);
            Requests { dollars_in: 0, shares_out: 0, done: false, value: 0, shares_made: 0, dollars_paid: 0 }
        }
    };
    match kind {
        Kind::Deposit => {
            house.pending_in += amount;
            requests.dollars_in += amount;
        }
        Kind::Withdrawal => {
            house.pending_out += amount;
            requests.shares_out += amount;
            // A withdrawal leaves the free money as soon as it is asked for.
            if free_money(house) < 0 {
                return Err(Error::HouseTooSmall);
            }
        }
    }
    save(env, &key, &requests);
    Ok(time)
}

/// Carries out, oldest first, the requests whose times have no bets left to settle at or before them, all at the
/// share value of now. The share value moves only when a time is settled, and the next time cannot be settled
/// before this runs: so the value a request gets does not depend on when this is called.
fn carry_out_due(env: &Env, house: &mut HouseBook) {
    let store = env.storage().instance();
    let open: Vec<u64> = store.get(&Key::OpenTimes).unwrap();
    let mut waiting: Vec<u64> = store.get(&Key::WaitingRequests).unwrap();
    let first_open = open.first();
    let mut changed = false;
    while let Some(time) = waiting.first() {
        if matches!(first_open, Some(open) if open <= time) {
            break;
        }
        carry_out(env, time, house);
        waiting.pop_front();
        changed = true;
    }
    if changed {
        store.set(&Key::WaitingRequests, &waiting);
    }
}

fn carry_out(env: &Env, time: u64, house: &mut HouseBook) {
    let key = Key::Requests(time);
    let mut requests: Requests = env.storage().persistent().get(&key).unwrap();
    let (money, shares) = (house.money, house.shares);
    let value = value_of(house);
    // Both kinds at the value before either: rounded down, so the house never pays a share more than it is worth.
    let paid = if shares > 0 { requests.shares_out * money / shares } else { 0 };
    let made = if shares == 0 {
        requests.dollars_in
    } else if money > 0 {
        requests.dollars_in * shares / money
    } else {
        // A house worth nothing cannot price a share: the deposits go back to their owners.
        0
    };
    house.money -= paid;
    house.shares -= requests.shares_out;
    house.pending_out -= requests.shares_out;
    house.unclaimed_out += paid;
    house.pending_in -= requests.dollars_in;
    if made > 0 || requests.dollars_in == 0 {
        house.money += requests.dollars_in;
        house.shares += made;
        house.unclaimed_shares += made;
    } else {
        house.unclaimed_out += requests.dollars_in;
    }
    requests.done = true;
    requests.value = value;
    requests.shares_made = made;
    requests.dollars_paid = paid;
    save(env, &key, &requests);
    CarriedOut {
        time,
        value,
        dollars_in: requests.dollars_in,
        shares_made: made,
        shares_out: requests.shares_out,
        dollars_paid: paid,
    }
    .publish(env);
}

/// Moves an account's carried-out request into its shares or its balance: its part of the time's total, rounded
/// down. Returns whether there was one.
fn collect_request(env: &Env, account: &Address, player: &mut Account, house: &mut HouseBook) -> bool {
    let Some(request) = player.requests.first() else {
        return false;
    };
    let requests: Requests = env.storage().persistent().get(&Key::Requests(request.time)).unwrap();
    if !requests.done {
        return false;
    }
    let (mut shares, mut dollars) = (0, 0);
    match request.kind {
        Kind::Deposit if requests.shares_made == 0 => {
            dollars = request.amount;
            player.balance += dollars;
            player.deposited -= dollars;
            house.unclaimed_out -= dollars;
        }
        Kind::Deposit => {
            shares = request.amount * requests.shares_made / requests.dollars_in;
            player.shares += shares;
            house.unclaimed_shares -= shares;
        }
        Kind::Withdrawal => {
            shares = request.amount;
            dollars = request.amount * requests.dollars_paid / requests.shares_out;
            player.balance += dollars;
            player.withdrawn += dollars;
            house.unclaimed_out -= dollars;
        }
    }
    player.requests.pop_front();
    Collected { account: account.clone(), kind: request.kind, time: request.time, shares, dollars }.publish(env);
    true
}

/// Pays seats in their order. A seat is paid once: its entry is removed and `paid` moves past it.
fn pay_next(env: &Env, config: &Config, time: u64, entry: &mut Time, house: &mut HouseBook, totals: &mut Totals) {
    let end = entry.seats.min(entry.paid + PAID_PER_CALL);
    while entry.paid < end {
        let bet_key = Key::Bet(time, entry.paid);
        let bet: Bet = env.storage().persistent().get(&bet_key).unwrap();
        let mut player = load_account(env, &bet.account).unwrap();
        let (mut staked, mut due) = (0i128, 0i128);
        for market in 0..config.markets.len() {
            let round = entry.rounds.get(market).unwrap();
            let (higher, lower) = (bet.higher.get(market).unwrap(), bet.lower.get(market).unwrap());
            if higher + lower == 0 {
                continue;
            }
            let back = match round.outcome {
                Outcome::Higher => payout(higher, config),
                Outcome::Lower => payout(lower, config),
                _ => higher + lower,
            };
            player.bets += 1;
            if back > higher + lower {
                player.won += 1;
            } else if back < higher + lower {
                player.lost += 1;
            } else {
                player.back += 1;
            }
            staked += higher + lower;
            due += back;
            totals.bets += 1;
        }
        player.balance += due;
        player.staked += staked;
        player.returned += due;
        if let Some(index) = player.open.iter().position(|open| open.time == time) {
            player.open.remove(index as u32);
        }
        house.owed -= due;
        totals.staked += staked;
        if player.demo {
            totals.demo_net += due - staked;
        } else {
            totals.players_net += due - staked;
        }
        env.storage().persistent().remove(&bet_key);
        save_account(env, &bet.account, &player);
        entry.paid += 1;
        Paid { account: bet.account, time, higher: bet.higher, lower: bet.lower, amount: due }.publish(env);
    }
    save(env, &Key::Time(time), entry);
}

/// The oracle's record of `asset` stamped exactly `timestamp`, or nothing. A zero price and a failed call count as
/// nothing.
fn read_price(env: &Env, config: &Config, asset: &Symbol, timestamp: u64) -> Option<i128> {
    let client = OracleClient::new(env, &config.oracle);
    match client.try_price(&Asset::Other(asset.clone()), &timestamp) {
        Ok(Ok(Some(record))) if record.timestamp == timestamp && record.price > 0 => Some(record.price),
        _ => None,
    }
}

/// Whether `last` is further from `start` than `max_move_bps` ten-thousandths of `start`, up or down. Both prices
/// are positive. A product too large to count is taken as too far, so that no record can stop a settlement.
fn moved_too_far(start: i128, last: i128, max_move_bps: i128) -> bool {
    let moved = last.checked_sub(start).and_then(i128::checked_abs).and_then(|moved| moved.checked_mul(BPS));
    match (moved, start.checked_mul(max_move_bps)) {
        (Some(moved), Some(limit)) => moved > limit,
        _ => true,
    }
}

fn zeros(env: &Env, count: u32) -> Vec<i128> {
    let mut values = Vec::new(env);
    for _ in 0..count {
        values.push_back(0);
    }
    values
}

// ---- Storage ----

fn config(env: &Env) -> Config {
    env.storage().instance().get(&Key::Config).unwrap()
}

fn house(env: &Env) -> HouseBook {
    env.storage().instance().get(&Key::House).unwrap()
}

fn totals(env: &Env) -> Totals {
    env.storage().instance().get(&Key::Totals).unwrap()
}

fn set_house(env: &Env, house: &HouseBook, totals: &Totals) {
    let store = env.storage().instance();
    store.set(&Key::House, house);
    store.set(&Key::Totals, totals);
}

fn load_time(env: &Env, time: u64) -> Option<Time> {
    env.storage().persistent().get(&Key::Time(time))
}

fn load_account(env: &Env, account: &Address) -> Option<Account> {
    env.storage().persistent().get(&Key::Account(account.clone()))
}

/// An account, opened with the welcome amount the first time it is seen.
fn load_or_open(env: &Env, account: &Address, config: &Config, house: &mut HouseBook, totals: &mut Totals) -> Account {
    load_account(env, account).unwrap_or_else(|| open_account(env, account, config, house, totals, false))
}

fn open_account(
    env: &Env,
    account: &Address,
    config: &Config,
    house: &mut HouseBook,
    totals: &mut Totals,
    demo: bool,
) -> Account {
    let number = totals.accounts;
    totals.accounts += 1;
    house.created += config.terms.welcome;
    save(env, &Key::AccountAt(number), account);
    Account::new(env, number, demo, config.terms.welcome)
}

fn save_account(env: &Env, account: &Address, player: &Account) {
    save(env, &Key::Account(account.clone()), player);
    let store = env.storage().persistent();
    store.extend_ttl(&Key::AccountAt(player.number), KEEP_THRESHOLD, KEEP);
}

/// Writes a lasting entry and gives it thirty days: on Stellar writing alone extends nothing.
fn save<V: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &Key, value: &V) {
    let store = env.storage().persistent();
    store.set(key, value);
    store.extend_ttl(key, KEEP_THRESHOLD, KEEP);
}

/// Each call of an account also keeps this contract and the account's own contract reachable for thirty days. The
/// code of both is shared and costs far more to extend: the deployment does it once.
fn keep_alive(env: &Env, account: &Address) {
    env.deployer().extend_ttl_for_contract_instance(env.current_contract_address(), KEEP_THRESHOLD, KEEP);
    if let Some(Executable::Wasm(_)) = account.executable() {
        env.deployer().extend_ttl_for_contract_instance(account.clone(), KEEP_THRESHOLD, KEEP);
    }
}

#[cfg(test)]
mod test;

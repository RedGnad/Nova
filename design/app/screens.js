// Nova, the House, You, one market and Leaderboard screens. Every figure has a source in the contract; the comments name it.
(function () {
  const { game, money, short, signed, clock, price } = window.Nova;
  const S = window.Shell;
  const { $, $$, arrow } = S;
  const cents = (value) => Math.round(value * 100) / 100;
  const hour = (seconds) => clock(seconds / 60); // a time of day, from seconds since midnight
  const read = (name, text) => $$(`[data-read=${name}]`).forEach((node) => S.write.call(null, node, text));
  const plain = (name, text) => $$(`[data-read=${name}]`).forEach((node) => { if (node.textContent !== text) node.textContent = text; });
  const share = () => cents(game.state.myShares * game.value()); // account.shares × house.money / house.shares
  let mode = "deposit";
  let amount = 25;

  // ---- House ----
  $("#screen-house").innerHTML = `
    <div class="col side-col">
      <section class="panel" aria-label="Your share">
        <div class="row"><h2>Your share</h2><p class="mine-now"><b class="num" data-read="share"></b><small data-read="sharePart"></small></p></div>
        <div class="choice"><button data-mode="deposit">Deposit</button><button data-mode="withdraw">Withdraw</button></div>
        <label class="amount">$<input id="amount" inputmode="decimal" autocomplete="off" maxlength="7" aria-label="Test dollars"></label>
        <div class="chips" id="chips"></div>
        <p class="risk"><b>The house can lose.</b>When players win, your share falls.</p>
        <button class="main" id="ask"></button>
        <p class="quiet-line" id="when"></p>
        <div id="asked"></div>
      </section>
    </div>
    <div class="col">
      <section class="panel">
        <div class="row"><h2>Last 4 hours</h2><b class="num" data-read="four"></b></div>
        <div class="bars" id="bars" role="img"></div>
        <p class="legend"><span><i></i>Round won</span><span><i class="lost"></i>Round lost</span></p>
        <dl class="lines num" id="lines"></dl>
      </section>
      <section class="panel how"><details><summary>How the house works</summary><ul>
        <li>It takes the other side of every bet. A win is paid 1.70 times the stake; a lost stake stays in it.</li>
        <li>On all the rounds closing together, it can lose 0.5% of its free money at most.</li>
        <li>Deposits and withdrawals wait for the rounds already closed, so that nobody steps in knowing a result. That takes 5 to 10 minutes, up to 40 if a price is missing. They cannot be cancelled.</li>
        <li>Nova put in the first $300,000 of test money. Demo accounts run by Nova bet when nobody else does.</li>
      </ul></details></section>
    </div>`;

  function drawAsk() {
    const { state } = game;
    const deposit = mode === "deposit";
    const most = deposit ? state.balance : share();
    $$("[data-mode]").forEach((node) => { node.classList.toggle("on", node.dataset.mode === mode); node.setAttribute("aria-pressed", node.dataset.mode === mode); });
    $("#chips").innerHTML = [10, 25, 50, "All"].map((chip) => `<button class="coin num${chip === amount || (chip === "All" && amount === most && most > 0 && ![10, 25, 50].includes(amount)) ? " on" : ""}" data-chip="${chip}">${chip === "All" ? "All" : `$${chip}`}</button>`).join("");
    const field = $("#amount");
    if (document.activeElement !== field) field.value = amount || "";
    field.style.width = `${Math.max(1, field.value.length) * 0.66 + 0.1}em`;
    const button = $("#ask");
    const reason = state.request ? "One at a time" : !(amount >= (deposit ? 1 : 0.01)) ? (deposit ? "From $1" : "Nothing to withdraw") : amount > most ? (deposit ? `You have ${money(most)}` : `Your share is ${money(most)}`) : null;
    button.disabled = Boolean(reason) && state.account === "ready";
    button.textContent = state.account !== "ready" ? "Open my account" : reason || `${deposit ? "Deposit" : "Withdraw"} ${short(amount)}`;
  }

  // The contract carries a request out once every round already closed is settled.
  function drawWait() {
    const { request } = game.state;
    const at = game.pricedAt();
    const left = at === null ? 0 : at - game.state.now;
    const time = clock(game.pace() > 1 ? Math.ceil(left / 5) * 5 : left);
    const deposit = mode === "deposit";
    $("#when").hidden = Boolean(request) || game.state.account !== "ready";
    $("#when").textContent = `${deposit ? "Enters the house" : "Paid"} ${at === null ? "at once" : `in ${time}`}. Cannot be cancelled.`;
    const holder = $("#asked");
    if (!request) return holder.replaceChildren();
    if (!holder.firstChild) holder.innerHTML = `<div class="ride num"><span class="what"></span><span class="moves"></span></div>`;
    const ride = holder.firstChild;
    $(".what", ride).textContent = `${request.kind === "deposit" ? "Deposit" : "Withdrawal"} ${short(request.amount)}`;
    $(".moves", ride).textContent = request.status === "sending" ? "sending" : left > 0 ? `${request.kind === "deposit" ? "Enters" : "Paid"} in ${time}` : "now";
    ride.style.setProperty("--done", request.status === "sending" ? 0 : Math.min(1, (game.state.now - request.from) / Math.max(1, at - request.from)).toFixed(3));
  }

  function drawHouse() {
    const { state } = game;
    read("hundred", money(100 * game.value())); // value(), one share against its first value
    read("share", money(share()));
    const gain = cents(share() - state.put); // shares now, less deposited, plus withdrawn
    plain("sharePart", !(state.myShares > 0) ? "" : !gain ? "No change yet" : `${signed(gain)}, ${gain < 0 ? "−" : "+"}${Math.abs((gain / state.put) * 100).toFixed(2)}%`);
    const { results } = state; // time(T).house_result of the last 48 rounds
    const top = Math.max(...results.map(Math.abs), 1);
    $("#bars").innerHTML = results.map((one) => `<span title="${signed(one)}"><i class="${one < 0 ? "down" : "up"}" style="height:${(Math.abs(one) / top) * 48}%"></i></span>`).join("");
    const four = cents(results.reduce((sum, one) => sum + one, 0));
    const lost = results.filter((one) => one < 0).length;
    $("#bars").setAttribute("aria-label", `48 rounds, ${lost} lost, ${signed(four)} in all`);
    read("four", signed(four));
    const all = cents(state.house - game.SEEDED - state.put); // totals().house_result
    const line = (name, value, sub) => `<div${sub ? ' class="sub"' : ""}><dt>${name}</dt><dd>${value}</dd></div>`;
    $("#lines").innerHTML = line("Rounds lost", `${lost} of 48`)
      + line("Since 16 Dec", signed(all))
      + line("from demo accounts", signed(cents(-state.demoNet)), true) // −totals().demo_net
      + line("from players", signed(cents(all + state.demoNet)), true)
      + line("Worst fall", "−0.02%") // totals().worst_drop_ppm, example
      + line("Most it can lose now", money(game.atRisk())); // house().at_risk
    drawAsk();
    drawWait();
  }

  // ---- You ----
  $("#screen-you").innerHTML = `
    <section class="panel start" id="no-account"></section>
    <div class="col"><section class="panel"><h2>Results</h2><div id="history"></div></section></div>
    <div class="col side-col">
      <section class="panel" id="playing"></section>
      <section class="panel" id="account"></section>
    </div>`;

  const coin = (one) => S.mark(one.market);
  const say = (value, market) => (value === null ? "no price" : price(value, market));
  // Before an account exists there is no address, no key and no result: the page says so, and what opens one.
  function drawNoAccount() {
    const { account } = game.state;
    $("#screen-you").classList.toggle("empty-you", account !== "ready");
    $("#no-account").innerHTML = account === "opening"
      ? `<h2>${game.state.found ? "Finding your account" : game.state.opening === "trial" ? "Opening a trial account on Stellar" : "Opening your account on Stellar"}</h2><p>It shows here once it is open.</p>`
      : `<h2>No account yet</h2><p>Your first bet opens a trial account, in this browser. No sign‑up.</p><p>It starts with 100 test dollars. They are worth nothing.</p><button class="main" data-go="Play">Play</button><button class="link" data-found>I already have an account</button>`;
  }

  // A trial account lives in this browser only and is never kept: You says so, and offers an account that lasts in its
  // place, which starts from $100. Addresses are examples.
  function drawAccount() {
    const trial = game.state.kind === "trial";
    $("#account").innerHTML = `<h2>${trial ? "Trial account" : "Account"}</h2><dl class="lines num"><div><dt>On Stellar</dt><dd>${trial ? "CA3T…R9LM" : "C7QF…X2MA"}</dd></div>${trial ? `<div><dt>Lives</dt><dd>In this browser only</dd></div><div><dt>Ranked</dt><dd>No</dd></div>` : `<div><dt>One-tap bets until</dt><dd>24 Dec</dd></div>`}</dl>
      ${trial ? `<p class="keep-why">Erase this browser's data and it is gone, with its test dollars.</p><button class="main" data-do="lasting">Open an account that lasts</button><button class="link" data-found>I already have an account</button>` : ""}
      <p class="empty">Test dollars are worth nothing and stay inside Nova.</p>`;
  }

  function drawYou() {
    drawNoAccount();
    drawAccount();
    const { state } = game;
    const { history } = state; // Paid events, seven days on testnet
    const net = cents(history.reduce((sum, one) => sum + one.paid - one.stake, 0)); // account.returned − account.staked
    const won = history.filter((one) => one.paid > one.stake).length;
    const back = history.filter((one) => one.equal).length;
    read("net", signed(net));
    plain("count", history.length ? `${won} won, ${history.length - won - back} lost${back ? `, ${back} back` : ""}` : "No result yet");
    const flying = state.rounds.filter((round) => !round.settled).flatMap((round) => game.MARKETS.flatMap((_, market) => ["higher", "lower"].map((side) => ({ round, market, side, stake: game.stakeOf(round, market, side, "placed") })))).filter((one) => one.stake); // account.bets_open
    read("inPlay", money(flying.reduce((sum, one) => sum + one.stake, 0)));
    plain("inPlayCount", `${flying.length} bet${flying.length === 1 ? "" : "s"}`);
    read("share", money(share()));
    const gain = cents(share() - state.put);
    plain("shareGain", state.request ? `${state.request.kind === "deposit" ? "+" : "−"}${short(state.request.amount)} waiting` : state.myShares > 0 ? (gain ? signed(gain) : "No change yet") : "Nothing yet");
    $("#playing").innerHTML = `<h2>In play</h2>${flying.length ? `<ul class="list flying-bets num">${flying.map((one, index) => `<li>${coin(one)}<div class="ride" data-fly="${index}"><span class="what">${arrow(one.side)} ${short(one.stake)}</span><span class="moves"></span></div></li>`).join("")}</ul>` : `<p class="empty">No bet in play.</p><button class="main" data-go="Play">Play</button>`}`;
    tickYou.flying = flying;
    $("#history").innerHTML = history.length
      ? `<ul class="list num">${history.slice(0, 20).map((one) => `<li>${coin(one)}<b>${arrow(one.side)} ${short(one.stake)} <small>${S.name(one.market)}, ${hour(one.close)}</small></b><span class="net${one.paid > one.stake ? " money" : ""}">${one.equal ? "$0.00" : signed(cents(one.paid - one.stake))}</span><small>${one.equal ? one.why : `${price(one.start, one.market)} → ${price(one.final, one.market)}`}</small><small>${one.equal ? `${short(one.paid)} back` : one.paid ? `${short(one.paid)} paid` : ""} <button data-tell="Opens this result on Stellar's explorer." aria-label="See it on Stellar">↗</button></small></li>`).join("")}</ul>`
      : `<p class="empty">Your results land here, 10 to 15 minutes after each bet.</p>`;
    tickYou();
  }
  function tickYou() {
    (tickYou.flying || []).forEach((one, index) => {
      const ride = $(`[data-fly="${index}"]`);
      if (!ride) return;
      const left = one.round.close + 2 * game.STEP - game.state.now;
      $(".moves", ride).innerHTML = S.sayLeft(left, one.round.final?.[one.market] === null || one.round.start?.[one.market] === null);
      ride.classList.toggle("paying", left <= 0);
      ride.style.setProperty("--done", Math.max(0, Math.min(1, 1 - left / (2 * game.STEP))).toFixed(3));
    });
  }

  // ---- One market: its card and the stake bar move here, so that a bet lives in one place ----
  $("#screen-market").innerHTML = `
    <div class="col side-col" id="market-card"></div>
    <div class="col">
      <section class="panel"><h2>Last hour</h2><div class="hour"><svg viewBox="0 0 600 200" preserveAspectRatio="none" role="img" aria-label="Five-minute averages"></svg><span class="high num"></span><span class="low num"></span></div>
        <p class="hours num"></p><p class="quiet-line">One average every five minutes, nothing in between.</p></section>
      <section class="panel"><h2>Last rounds</h2><ul class="list rounds num" id="rounds"></ul></section>
    </div>`;

  function placeCard() {
    const all = $$(".card").sort((a, b) => a.dataset.market - b.dataset.market);
    const here = S.screen === "market";
    all.forEach((card) => (here && Number(card.dataset.market) === S.market ? $("#market-card") : $("#cards")).append(card));
    (here ? $("#market-card") : $("main[data-on=play]")).append($("#dock"));
  }

  // From one market to the next without going back: the five, in the order of Play, the one shown in white.
  $("#markets").append(...game.MARKETS.map((one, index) => S.make(`<button class="pick" data-go="Market" data-of="${index}">${S.mark(index)}<span class="name">${one.name}</span></button>`)));
  function drawMarket() {
    const { state } = game;
    const { market } = S;
    $$("#markets .pick").forEach((node) => { const on = Number(node.dataset.of) === market; node.classList.toggle("on", on); if (on) node.setAttribute("aria-current", "page"); else node.removeAttribute("aria-current"); });
    const series = state.prices[market]; // the oracle's last 13 records
    const last = Math.floor(state.now / game.STEP) * game.STEP;
    const time = (index) => last - (series.length - 1 - index) * game.STEP;
    plain("marketName", `${S.name(market)}, last average`);
    read("average", price(series.findLast((value) => value !== null), market));
    plain("averageOf", `${hour(last - game.STEP)} to ${hour(last)}`);
    const { line, area, low, high } = S.steps(series, 600, 200, 30);
    const width = 600 / series.length;
    $(".hour svg").innerHTML = `<path class="area" d="${area}"/><path class="line" vector-effect="non-scaling-stroke" d="${line}"/>${series.map((value, index) => `<rect x="${index * width}" width="${width}" height="200" fill="transparent"><title>${hour(time(index) - game.STEP)} to ${hour(time(index))}: ${say(value, market)}</title></rect>`).join("")}`;
    $(".hour .high").textContent = price(high, market);
    $(".hour .low").textContent = price(low, market);
    // Each label stands where its time is on the chart: at the end of steps 1, 5, 9 and 13.
    $(".hours").innerHTML = [1, 5, 9, 13].map((edge) => `<span style="left:${((edge / series.length) * 100).toFixed(2)}%">${hour(time(edge - 1))}</span>`).join("");
    // A round closes at T; its start price is the record of T + 5 min, its final price the next one.
    $("#rounds").innerHTML = series.slice(0, -1).map((start, index) => ({ close: time(index) - game.STEP, start, final: series[index + 1] })).reverse().slice(0, 8).map((round) => {
      const gone = round.start === null || round.final === null;
      const moved = !gone && Math.abs(round.final - round.start) > round.start * 0.1;
      const side = gone || moved ? null : round.final > round.start ? "higher" : round.final < round.start ? "lower" : null;
      return `<li><b>${hour(round.close)}</b><span>${say(round.start, market)} → ${say(round.final, market)}</span><b class="${side || ""}">${side ? `${arrow(side)} ${S.sideName(side)}` : "Stakes back"}</b><button data-tell="Opens this round on Stellar's explorer." aria-label="See it on Stellar">↗</button></li>`;
    }).join("");
    const { close } = game.open();
    $("#market-card .times").textContent = `Start price ${hour(close + game.STEP)}, final ${hour(close + 2 * game.STEP)}`;
  }

  // ---- Leaderboard: example players; the house, demo and player totals always add up to zero ----
  const PLAYERS = { // address, bets won, bets settled, staked, returned − staked
    all: [["CDK4…9QTR", 14, 22, 265, 48.5], ["CB7M…L2WE", 9, 15, 120, 21], ["CAVX…74PD", 3, 5, 25, 3.5], ["CCQ2…KH8S", 4, 8, 61, -8.5], ["CBYE…T5NA", 2, 9, 130, -45]],
    day: [["CB7M…L2WE", null, 6, 50, 21], ["CCQ2…KH8S", null, 5, 41, -8.5]],
  };
  const DEMO_DAY = -96.4;
  let span = "all";
  $("#screen-leaderboard").innerHTML = `
    <div class="col"><section class="panel"><div class="choice"><button data-span="all">Since the start</button><button data-span="day">Last 24 hours</button></div><ol class="board num" id="board"></ol><p class="quiet-line how-ranked" id="how-ranked"></p></section></div>
    <div class="col side-col"><section class="panel"><h2>Be the house</h2><p>A stake lost goes to the house. A win, it pays. <b>The house can lose.</b></p><button class="main" data-go="House">See the house</button></section></div>`;

  function drawBoard() {
    const { state } = game;
    const { history } = state;
    const mine = cents(history.reduce((sum, one) => sum + one.paid - one.stake, 0));
    const houseAll = cents(state.house - game.SEEDED - state.put); // totals().house_result
    read("houseNet", signed(houseAll));
    read("demoNet", signed(state.demoNet)); // totals().demo_net
    read("playersNet", signed(cents(-houseAll - state.demoNet))); // totals().players_net
    $$("[data-span]").forEach((node) => { node.classList.toggle("on", node.dataset.span === span); node.setAttribute("aria-pressed", node.dataset.span === span); });
    const rows = PLAYERS[span].map(([name, won, bets, staked, net]) => ({ name, won, bets, staked, net }));
    const trial = state.kind === "trial"; // a trial account is not ranked
    if (history.length && !trial) rows.push({ name: "C7QF…X2MA", me: true, won: span === "all" ? history.filter((one) => one.paid > one.stake).length : null, bets: history.length, staked: history.reduce((sum, one) => sum + one.stake, 0), net: mine });
    rows.sort((a, b) => b.net - a.net || b.bets - a.bets);
    const ranked = cents(rows.reduce((sum, one) => sum + one.net, 0));
    const houseNet = span === "all" ? houseAll : cents(-ranked - DEMO_DAY);
    const line = (rank, name, sub, staked, net, kind = "") => `<li class="${kind}"><span class="rank">${rank}</span><span class="name"><b>${name}</b><small>${sub}</small></span><span class="staked">${staked}</span><b class="net${net > 0 ? " money" : ""}">${signed(net)}</b></li>`;
    $("#board").innerHTML = line("", "The house", "everyone who deposited", "", houseNet, "house")
      + rows.map((one, index) => line(index + 1, one.me ? `You <span>${one.name}</span>` : one.name, one.won === null ? `${one.bets} bet${one.bets === 1 ? "" : "s"}` : `${one.won} won of ${one.bets}`, `${short(one.staked)} staked`, one.net, one.me ? "me" : "")).join("")
      + (trial ? `<li class="none">Your trial account is not ranked. An account that lasts is, from its first result. <button class="link" data-do="lasting">Open one</button></li>`
        : history.length ? "" : state.account === "ready" ? `<li class="none">Your first result puts you here.</li>` : `<li class="none">An account that lasts is ranked here, from its first result.</li>`);
    $("#how-ranked").textContent = span === "all" // the words of web/board.tsx
      ? "Ranked by what settled bets paid back less what they staked, then by bets. A bet counts once paid. Demo accounts, run by Nova to keep the house moving, are not ranked, nor are trial accounts."
      : "Rounds closed in the last 24 hours, read from the network's payments. Demo accounts are in the house's side, not ranked. Trial accounts are not ranked.";
  }

  // ---- Events ----
  S.refresh = (type, detail) => {
    if (type === "tick") return S.screen === "house" ? drawWait() : S.screen === "you" ? tickYou() : undefined;
    if (type === "carried") S.tell(detail.kind === "deposit" ? `${short(detail.amount)} is in the house.` : `${short(detail.amount)} is back in your balance.`);
    if (S.screen === "house") drawHouse();
    if (S.screen === "you") drawYou();
    if (S.screen === "market") drawMarket();
    if (S.screen === "leaderboard") drawBoard();
  };
  document.addEventListener("screen", () => { placeCard(); S.refresh("screen"); });
  $("#amount").addEventListener("input", (event) => { amount = cents(Number(event.target.value.replace(/[^0-9.]/g, "")) || 0); drawAsk(); });
  document.addEventListener("click", (event) => {
    const target = event.target.closest("[data-mode], [data-chip], [data-span], [data-found], #ask");
    if (!target) return;
    if (target.dataset.found !== undefined) return game.first.found();
    if (target.dataset.span) { span = target.dataset.span; return drawBoard(); }
    if (target.dataset.mode) { mode = target.dataset.mode; amount = mode === "deposit" ? 25 : share(); drawAsk(); return drawWait(); }
    if (target.dataset.chip) { amount = target.dataset.chip === "All" ? (mode === "deposit" ? game.state.balance : share()) : Number(target.dataset.chip); $("#amount").blur(); return drawAsk(); }
    if (game.state.account !== "ready") return game.first.begin();
    S.buzz(8);
    game.ask(mode, amount);
  });
})();

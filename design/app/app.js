// Nova, the Play screen: five markets, one tap, the bar that answers, the wait and the result in place.
// The simulated game and the first bet's steps come from ../prototypes (engine.js, shell.js).
(function () {
  const { game, short, signed, clock, price } = window.Nova;
  const S = window.Shell;
  const { $, $$, make, arrow, wait } = S;
  const SIDES = ["higher", "lower"];
  const LOGO = { BTC: "bitcoin", ETH: "ethereum", XRP: "xrp", SOL: "solana", XLM: "stellar" };
  const LOGOS = game.MARKETS.map((market) => LOGO[market.id]);
  const notes = {}; // a refusal or a block, kept on its button for a moment

  // ---- Figures whose digits roll ----
  const STRIP = [..."0123456789"].map((digit) => `<i>${digit}</i>`).join("");
  S.rolls = true;
  S.write = (node, text) => {
    if (node.dataset.text === text) return;
    const before = node.dataset.text;
    node.dataset.text = text;
    const shape = (value) => value && value.replace(/\d/g, "0");
    if (shape(before) !== shape(text)) {
      node.innerHTML = `<span class="unseen"></span><span class="roll" aria-hidden="true">${[...text].map((char) => (/\d/.test(char) ? `<span class="digit"><span>${STRIP}</span></span>` : `<span>${char}</span>`)).join("")}</span>`;
    }
    $(".unseen", node).textContent = text;
    const digits = $$(".digit > span", node);
    text.replace(/\D/g, "").split("").forEach((digit, index) => { digits[index].style.transform = `translateY(${-10 * digit}%)`; });
  };

  // ---- Navigation ----
  const ICONS = {
    Play: '<path d="M8 20V6M8 6 4 10M8 6l4 4M16 4v14M16 18l-4-4M16 18l4-4"/>',
    House: '<path d="M4 20V9l8-5 8 5v11zM10 20v-6h4v6"/>',
    Leaderboard: '<path d="M4 20v-7h5v7M9.500 20V5h5v15M15 20v-10h5v10"/>',
    You: '<circle cx="12" cy="8" r="4"/><path d="M4 20.500c1-4.500 4-6 8-6s7 1.500 8 6"/>',
  };
  $("#nav").innerHTML = Object.entries(ICONS).map(([name, icon]) => `<button${name === "Play" ? ' class="on" aria-current="page" data-go="Play"' : ` data-go="${name}"`}><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>${name}</button>`).join("");
  document.addEventListener("click", (event) => {
    // The first bet's notes lie over the stake bar on a phone: a tap on one closes it at once.
    if (event.target.closest(".later.first-note")) return event.target.closest(".later").remove();
    const target = event.target.closest("[data-go], [data-tell]");
    if (!target) return;
    if (target.dataset.go) return S.go(target.dataset.go, Number(target.dataset.of));
    S.tell(target.dataset.tell);
  });
  S.tell = (text, ms = 2600, kind = "") => {
    $(".later")?.remove();
    document.body.append(make(`<p class="later${kind ? ` ${kind}` : ""}" role="status">${text}</p>`));
    setTimeout(() => $(".later")?.remove(), ms);
  };
  S.screen = "play";
  document.body.dataset.screen = S.screen;
  S.go = (name, market) => {
    S.screen = name.toLowerCase();
    S.market = market;
    $$("[data-on]").forEach((node) => { node.hidden = node.dataset.on !== S.screen; });
    $$("#nav button").forEach((node) => { const on = node.dataset.go === (name === "Market" ? "Play" : name); node.classList.toggle("on", on); if (on) node.setAttribute("aria-current", "page"); else node.removeAttribute("aria-current"); });
    document.body.dataset.screen = S.screen;
    scrollTo(0, 0);
    document.dispatchEvent(new CustomEvent("screen"));
  };

  // ---- Latest events: what the contract's Placed, Settled and Paid events say, newest first ----
  const feed = $("#feed");
  // One switch per logo: with the class `no-solana` (or `no-ethereum`) on the page, a letter takes the same place and nothing else changes.
  const logo = (market) => `<span class="mark ${LOGOS[market]}"><img src="logos/${LOGOS[market]}.svg" alt=""><i aria-hidden="true">${S.name(market)[0]}</i></span>`;
  S.mark = logo;
  const who = (demo) => (demo ? "<em>demo</em>" : "<b>You</b>");
  const sayBet = (demo, market, side, amount) => `${who(demo)} ${short(amount)} <b class="${side}">${arrow(side)} ${S.sideName(side)}</b> ${logo(market)}<span class="unseen">${S.name(market)}</span>`;
  function report(html, quiet) {
    const item = make(`<li class="num">${html}</li>`);
    feed.hidden = false;
    const oracle = $(".oracle", feed); // while every price is late, its line stays first
    if (oracle) oracle.after(item);
    else feed.prepend(item);
    while (feed.children.length > 8) feed.lastElementChild.remove();
    if (quiet || S.calm.matches) return;
    const down = getComputedStyle(feed).flexDirection === "column";
    const size = (down ? item.getBoundingClientRect().height : item.getBoundingClientRect().width) + 8;
    $$("li", feed).forEach((node) => node.animate([{ transform: down ? `translateY(${-size}px)` : `translateX(${-size}px)` }, { transform: "none" }], { duration: 450, easing: "cubic-bezier(.2,.9,.25,1)" }));
  }
  function resetFeed() {
    feed.replaceChildren();
    report(sayBet(true, 1, "lower", 5), true); // example events
    report(sayBet(true, 0, "higher", 10), true);
  }

  // ---- The house's label: the last round, net, from its `house_result` ----
  // "The house won $3.80" or "The house lost $6", the words House uses: a newcomer reads that somebody holds the other
  // side and that it can lose. It changes when the figure takes a round, so that the words say why the figure moved.
  // With nothing true to say (no round settled yet, a round at zero, the last round not read yet) it says "The house"
  // alone, never a zero nor an older round given as the last; where the words would take room from the clock or make
  // the band taller (a round above about $1,000 at 360 px), they give way, never the clock.
  const said = (one) => (!one ? "The house" : one > 0 ? `The house won ${short(one)}` : `The house lost ${short(-one)}`);
  const place = () => ({ left: $(".hero[data-on=play] .time").getBoundingClientRect().left, band: $(".hero[data-on=play]").getBoundingClientRect().height });
  function drawSaid(arriving) {
    const label = $(".them > span:first-child");
    let text = said(game.state.results.at(-1));
    if (label.textContent === text) return;
    label.textContent = "The house";
    const before = place();
    label.textContent = text;
    const after = place();
    const pill = $(".them > button").getBoundingClientRect();
    if (text !== "The house" && (after.left !== before.left || after.band !== before.band || pill.right > before.left - 8)) label.textContent = text = "The house";
    if (arriving && !S.calm.matches) label.animate([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: 420, easing: "cubic-bezier(.2,.9,.25,1)" });
  }
  S.drawSaid = drawSaid; // for the prototype's checks

  // ---- Cards ----
  $("#cards").append(...game.MARKETS.map((market, index) => make(`<article class="card" data-market="${index}" aria-label="${market.name}">
    <div class="top">${logo(index)}<h2><button data-go="Market" data-of="${index}">${market.name}<i aria-hidden="true">›</i></button></h2><span class="late-tag">Price late</span><span class="price num"></span></div>
    <svg class="chart" viewBox="0 0 120 40" preserveAspectRatio="none" aria-hidden="true"><path class="area"/><path class="line" vector-effect="non-scaling-stroke"/></svg>
    <div class="stakes num"><span class="h"></span><div class="meter"><i class="mh"></i><i class="dh"></i><i class="gap"></i><i class="dl"></i><i class="ml"></i></div><span class="r"></span></div>
    <div class="pair">${SIDES.map((side) => `<div class="side ${side}"><button class="btn" data-side="${side}"><b>${arrow(side)} ${S.sideName(side)}</b><span></span></button></div>`).join("")}</div>
    <div class="way num"><p class="times"></p><div><div class="place"></div><div class="place"></div><div class="place"></div></div><span class="late-tag">Price late</span></div>
  </article>`)));
  const card = (market) => $(`.card[data-market="${market}"]`);
  const button = (market, side) => $(`[data-side=${side}]`, card(market));

  function drawDock() {
    $("#dock").innerHTML = `${S.STAKES.map((stake) => `<button class="coin num${stake === S.stake ? " on" : ""}" data-stake="${stake}" aria-pressed="${stake === S.stake}">$${stake}</button>`).join("")}<p>A win pays <b class="num">${S.pays(S.stake)}</b> <span class="key"><i></i>demo bets</span></p>`;
  }

  // A step per record: the oracle gives one average every five minutes, nothing in between. A missing one is a gap.
  S.steps = (series, width, height, margin) => {
    const known = series.filter((value) => value !== null);
    const [low, high] = [Math.min(...known), Math.max(...known)];
    const y = (value) => (height - margin - ((value - low) / (high - low || 1)) * (height - 2 * margin)).toFixed(1);
    const x = (index) => ((index * width) / series.length).toFixed(1);
    const line = series.map((value, index) => (value === null ? "" : `${index && series[index - 1] !== null ? "V" : `M${x(index)} `}${y(value)}H${x(index + 1)}`)).join("");
    const area = series.map((value, index) => (value === null ? "" : `M${x(index)} ${height}V${y(value)}H${x(index + 1)}V${height}Z`)).join("");
    return { line, area, low, high };
  };
  function drawSteps(market) {
    const series = game.state.prices[market];
    const { line, area } = S.steps(series, 120, 40, 4);
    $(".line", card(market)).setAttribute("d", line);
    $(".area", card(market)).setAttribute("d", area);
    S.write($(".price", card(market)), price(series.findLast((value) => value !== null), market));
  }

  function drawCard(market) {
    const round = game.open();
    const mine = SIDES.map((side) => game.stakeOf(round, market, side));
    const demo = SIDES.map((side) => round.demo[market][side]);
    // The bar holds at least $40, so that one small stake never looks like the whole market.
    const scale = 100 / Math.max(40, mine[0] + mine[1] + demo[0] + demo[1]);
    const parts = { mh: mine[0], dh: demo[0], dl: demo[1], ml: mine[1] };
    for (const [part, value] of Object.entries(parts)) $(`.${part}`, card(market)).style.width = `${value * scale}%`;
    // The bar is always drawn and each side says its stake, "$0" included: an empty round reads as open, not broken.
    // In the page in web/ a side not read yet shows nothing, never "$0".
    const sides = [mine[0] + demo[0], mine[1] + demo[1]];
    $(".stakes .h", card(market)).textContent = short(sides[0]);
    $(".stakes .r", card(market)).textContent = short(sides[1]);
    // The key of demo bets, only while a demo stake is drawn on a bar.
    document.body.classList.toggle("demo-drawn", game.MARKETS.some((_, one) => SIDES.some((side) => round.demo[one][side] > 0)));
    SIDES.forEach((side, index) => {
      const node = button(market, side);
      const holder = node.parentElement;
      const bets = round.bets.filter((bet) => bet.market === market && bet.side === side);
      const last = bets.filter((bet) => ["holding", "waiting", "early", "sending", "again", "checking", "placed"].includes(bet.status)).pop();
      const full = round.full[`${market}-${side}`];
      const states = { holding: "", waiting: " waiting", early: ", round opening", sending: " sending", again: " sending again", checking: ", checking", placed: " in" };
      const note = notes[`${market}-${side}`];
      const label = $("span", node);
      label.textContent = note || (last ? `${short(mine[index])}${states[last.status]}` : full ? "Full" : "");
      label.hidden = !label.textContent;
      node.classList.toggle("mine", Boolean(last));
      node.classList.toggle("going", Boolean(last && ["sending", "again", "waiting", "early", "checking"].includes(last.status)));
      node.classList.toggle("full", Boolean(full));
      $(index ? ".ml" : ".mh", card(market)).classList.toggle("sending", Boolean(last && last.status !== "placed"));
      const undo = $(".undo", holder);
      if (!last || last.status !== "holding") undo?.remove();
      else if (!undo || undo.dataset.stamp !== String(last.heldAt)) {
        undo?.remove();
        holder.append(make(`<button class="undo" data-back="${last.id}" data-stamp="${last.heldAt}">Undo<span class="drain"><i></i></span></button>`));
      }
    });
  }

  // The time to a result, then the payment: 34 to 39 s after the final price on the live page, counted down by tens.
  S.sayLeft = (left, missing) => {
    if (missing) return "Price late<i>, 30 min at most</i>";
    if (left > 0) return `<i>Result in</i> ${clock(game.pace() > 1 ? Math.ceil(left / 5) * 5 : left)}`;
    const tens = Math.ceil((40 + left) / 10) * 10;
    return `Paying<i>, ${tens > 0 ? `about ${tens} s` : "any second"}</i>`;
  };

  // ---- Bets on their way to a result ----
  const rideKey = (round, market) => `${round.close}-${market}`;
  function drawWay(market) {
    const { rounds, now } = game.state;
    $$(".place", card(market)).forEach((place, index) => {
      const round = rounds.find((one) => one.close === game.open().close - (3 - index) * game.STEP);
      const stakes = round ? SIDES.map((side) => game.stakeOf(round, market, side)) : [0, 0];
      const has = stakes[0] + stakes[1] > 0;
      place.classList.toggle("has", has);
      if (!has) { place.replaceChildren(); place.classList.remove("wide"); return; }
      const key = rideKey(round, market);
      let ride = $(".ride", place);
      if (!ride || ride.dataset.key !== key) {
        ride = make(`<div class="ride" data-key="${key}"><span class="what"></span><span class="moves"></span></div>`);
        $(".what", ride).innerHTML = SIDES.map((side, at) => (stakes[at] ? `<b class="${side}">${arrow(side)} ${short(stakes[at])}</b>` : "")).join(" ");
        place.replaceChildren(ride);
        place.classList.remove("wide");
      }
      if (!ride.classList.contains("over")) {
        const left = round.close + 2 * game.STEP - now;
        const unsure = round.bets.filter((bet) => bet.market === market).map((bet) => bet.status).find((status) => ["sending", "again", "checking"].includes(status) || (status === "waiting" && game.state.account === "opening"));
        const missing = round.final?.[market] === null || round.start?.[market] === null;
        $(".moves", ride).innerHTML = unsure ? ({ checking: "Checking", waiting: "Opening account" }[unsure] || "Sending") : S.sayLeft(left, missing);
        ride.classList.toggle("late", !unsure && missing); // its "30 min at most" gives way under 210 px, as in web/
        ride.classList.toggle("paying", left <= 0);
        ride.style.setProperty("--done", Math.min(1, 1 - left / (2 * game.STEP)).toFixed(3));
        ride.title = round.start?.[market] ? `Start price ${price(round.start[market], market)}` : "Waiting for its start price";
      }
    });
    card(market).classList.toggle("rides", Boolean($(".place.has", card(market))));
  }

  // One market after another, so that each result is read.
  let queue = Promise.resolve();
  let run = 0; // counts the prototype's restarts: a result of an earlier game changes nothing
  function land({ round }) {
    const sayHouse = () => drawSaid(true); // the house's label says the round, so the line of events does not
    const mine = round.results;
    if (!mine.length) return sayHouse();
    S.held.balance += mine.reduce((sum, one) => sum + one.paid, 0);
    S.held.house += mine.reduce((sum, one) => sum - one.net, 0);
    const mineRun = run;
    queue = queue.then(async () => {
      for (const market of new Set(mine.map((one) => one.market))) {
        if (mineRun !== run) return;
        const results = mine.filter((one) => one.market === market);
        const net = results.reduce((sum, one) => sum + one.net, 0);
        const paid = results.reduce((sum, one) => sum + one.paid, 0);
        const from = round.start[market];
        const to = round.final[market];
        const found = $(`.way [data-key="${rideKey(round, market)}"]`);
        const ride = found?.offsetParent ? found : null; // the card may be on another screen
        const equal = results[0].equal;
        if (ride) {
          ride.parentElement.classList.add("wide");
          ride.classList.remove("paying");
          ride.classList.add("over");
          $(".moves", ride).innerHTML = from === null || to === null ? "" : `<span class="from">${price(from, market)} → </span><span class="to">${price(to, market)} </span>${to > from ? "↑" : to < from ? "↓" : "="}`;
          await wait(750);
          $(".what", ride).innerHTML = equal ? `<span class="why">${results[0].why},</span> <span>${short(paid)} back</span>` : signed(net); // the reason gives way first in a narrow strip
          if (equal) { ride.classList.add("refund"); $(".moves", ride).textContent = results[0].why === "Equal" ? price(to, market) : to && from ? `${to > from ? "+" : "−"}${(Math.abs(to - from) / from * 100).toFixed(1)}%` : ""; }
          ride.classList.add(net > 0 ? "won" : "lost");
          S.say(`${S.name(market)}: ${equal ? `${results[0].why}, stake back` : signed(net)}.`);
          if (net > 0) {
            S.bump($(".them"), "pays");
            await S.fly(make(`<span class="token win num">+${short(net)}</span>`), $(".them b").offsetParent && $(".them b").getBoundingClientRect(), ride.getBoundingClientRect(), { ms: 560, lift: 10 });
            S.bump(ride);
            S.bump(card(market), "lit");
          }
        }
        if (mineRun !== run) return;
        S.held.house -= results.reduce((sum, one) => sum - one.net, 0);
        if (paid) {
          if (ride) await S.fly(make(`<span class="token num${net > 0 ? " win" : ""}">${short(paid)}</span>`), ride.getBoundingClientRect(), $(".purse b").getBoundingClientRect(), { ms: 600 });
          if (mineRun !== run) return;
          S.held.balance -= paid;
          if (net > 0) { S.bump($(".purse"), "paid"); S.buzz(20); }
        } else await wait(350);
        // Your result is on its card and in your balance; the latest events carry it only when the card could not show it.
        if (!ride) report(`${who(false)} ${equal ? `${short(paid)} back` : signed(net)} ${logo(market)}<span class="unseen">${S.name(market)}</span>`);
      }
      sayHouse();
      if (mineRun === run) setTimeout(() => game.first.offerLasting(), 1200); // once the result has been read
    });
  }

  function drawAll() { game.MARKETS.forEach((_, market) => { drawSteps(market); drawCard(market); drawWay(market); }); drawLate(); }

  // ---- A late price: the oracle's next record not read 60 s after it was due (`late` in web/app.tsx) ----
  // The card says it, the price shown being an old one; nothing while it is on time. All five late, the cause is the
  // oracle's, not a market's: the latest events say it once, at their head, until a price comes back.
  function drawLate() {
    const late = game.MARKETS.map((_, market) => game.priceLate(market));
    late.forEach((one, market) => card(market).classList.toggle("price-late", one));
    const all = late.every(Boolean), line = $(".oracle", feed);
    if (all && !line) feed.prepend(make(`<li class="oracle"><b>The oracle's prices are late</b></li>`));
    if (!all && line) line.remove();
  }

  function note(market, side, text) {
    const key = `${market}-${side}`;
    notes[key] = text;
    drawCard(market);
    setTimeout(() => { if (notes[key] === text) { delete notes[key]; drawCard(market); } }, 2600);
  }
  S.onBlocked = (market, side, text) => { note(market, side, text); S.bump(button(market, side), "no"); };

  // The rare bet whose fate is unknown: said once, with its end, and nothing new can be bet until then.
  function drawChecking() {
    const bet = game.state.checking;
    document.body.classList.toggle("checking", Boolean(bet));
    $(".checking-note")?.remove();
    if (bet) document.body.append(make(`<section class="tray checking-note" role="status"><h2>Checking your ${short(bet.amount)} with Stellar.</h2><p>Two minutes at most. No new bet until then.</p><div class="bar"><i style="animation-duration:${game.UNKNOWN}ms"></i></div></section>`));
  }

  document.addEventListener("stake", drawDock);
  drawDock();
  const chip = (amount) => make(`<span class="token num">${short(amount)}</span>`);
  // The opening sentence leaves at the next visit, never during a game: nothing may move under the thumb.
  const VISITED = "nova-prototype-played";
  const memory = { get: () => { try { return localStorage.getItem(VISITED); } catch { return null; } }, set: (value) => { try { if (value) localStorage.setItem(VISITED, "1"); else localStorage.removeItem(VISITED); } catch {} } };
  let started = false;
  // The account's state, under the balance in the side bar: the page in web/ reads the address from the chain.
  // A trial account says where it lives; an account that lasts shows its address.
  const WHO = { none: "No account yet", opening: "Opening your account", ready: "C7QF…X2MA", trial: "Only in this browser", trialOpening: "Opening a trial account" };
  const drawWho = () => {
    const { account, kind, opening } = game.state;
    const text = WHO[account === "ready" && kind === "trial" ? "trial" : account === "opening" && opening === "trial" ? "trialOpening" : account] || WHO.none;
    if (node().textContent !== text) node().textContent = text;
  };
  const node = () => $(".who");
  let told = false; // the first bet's notes, once a game
  S.start("", (type, detail) => {
    S.refresh?.(type, detail);
    drawWho();
    if (type === "reset") told = false;
    // The wait the note says is the one measured for a trial account's two calls (TRIAL_OPENS).
    if (type === "account" && game.state.account === "opening") S.tell(`<b>Opening a trial account on Stellar</b>About ${Math.round(game.TRIAL_OPENS / 1000)} seconds. No sign‑up.<span class="bar"><i style="animation-duration:${game.TRIAL_OPENS}ms"></i></span>`, game.TRIAL_OPENS + 400, "first-note");
    // Refused by the limit of new accounts: the opening note goes, the tray says why.
    if (type === "account" && game.state.account === "none") $$(".later.first-note").forEach((note) => note.remove());
    if (type === "account") drawAll();
    if (type === "confirmed" && game.state.kind === "trial" && !told) { told = true; S.tell(`Your ${short(detail.amount)} is in: a real bet on Stellar's test network.`, 4200, "first-note"); }
    if (type === "lasting") { S.tell(detail.found ? "This browser now opens your account." : "Your account is open, with $100 in test dollars.", 4200, "first-note"); drawAll(); }
    if (type === "reset") { run += 1; document.body.classList.toggle("returning", !started && Boolean(memory.get())); if (started) memory.set(false); started = true; }
    if (type === "confirmed") memory.set(true);
    if (type === "checking" || type === "confirmed" || type === "reset") drawChecking();
    if (type === "reset") { resetFeed(); drawSaid(false); return drawAll(); }
    if (type === "tick") { drawLate(); return game.MARKETS.forEach((_, market) => drawWay(market)); }
    if (type === "beat") { const before = S.remember(); drawAll(); S.travel(before); return S.bump($(".time b")); }
    if (type === "demo") { report(sayBet(true, detail.market, detail.side, detail.amount)); return drawCard(detail.market); }
    if (type === "settled") return land(detail);
    if (!detail || detail.market === undefined) return;
    drawCard(detail.market);
    const meter = $(".meter", card(detail.market));
    if (type === "bet") {
      S.bump(meter, "hit");
      S.fly(chip(detail.taps[detail.taps.length - 1]), $(".purse b").getBoundingClientRect(), $(detail.side === "higher" ? ".mh" : ".ml", meter).getBoundingClientRect(), { ms: 340, lift: 0, end: 0.4 });
    }
    if ((type === "refused" || type === "undone" || type === "missed") && button(detail.market, detail.side).offsetParent) {
      const from = button(detail.market, detail.side);
      if (type === "refused") { S.bump(from, "no"); const lost = detail.reason === "lost"; note(detail.market, detail.side, detail.reason !== "full" ? "Nothing taken" : "Full. Nothing taken"); if (lost) S.tell("It did not go through on Stellar. Nothing was taken.", 5000); }
      S.fly(chip(detail.amount), from.getBoundingClientRect(), $(".purse b").getBoundingClientRect(), { ms: 480 }).then(() => S.bump($(".purse b")));
    }
  });
  // No footer. What the marks require, once, last in this sheet: the Stellar Development Foundation's brand policy asks this
  // sentence for the Stellar logo; ethereum.org licenses its files under CC BY 4.0, which asks for a credit.
  $("#help").append(make(`<p class="notice">This is independent software, not affiliated with, sponsored or endorsed by the Stellar Development Foundation.</p>`), make(`<p class="notice">Ethereum logo from <a href="https://ethereum.org/assets/">ethereum.org</a>, <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>.</p>`));
})();

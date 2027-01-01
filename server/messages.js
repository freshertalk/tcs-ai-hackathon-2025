"use strict";
// The words of every message that reaches the owner's phone, on Telegram and on WhatsApp (1 Jan 2027, the owner: "very crisp, clear,
// direct … warmer, full of greetings … exact information at real time as well as the right set of emotions").
//
// One place decides how each kind of moment is told; what is told comes from whoever saw it happen, as figures. No AI writes here, so a
// message is never late, never costs anything and never says a number nobody gave.
//
//   THE ORDER    the fact first (what, which stock), then the figures, then what to do if anything is to be done, then one short human
//                line. A stop, a loss or a fault is read in the lock screen's two lines.
//   THE FEELING  set by what happened and by how big it was (feel(): against the trade's own first risk, the capital, or the price move):
//                  a small loss   ordinary, and said so: the cost of trading by rules
//                  a big loss     short and steady; a pause is the next step, never the next trade
//                  a small profit thanks
//                  a big profit   joy, and the reminder that the next trade starts from zero (over-confidence follows a big win)
//                  a stop hit     the stop did its work; no blame
//                  trouble        calm, no greeting, the one thing to do
//   NEVER        a promise, a hurry, "win it back", a push towards a trade. test/messages.test.js reads every line for such words.
//   GREETING     the first calm message of the morning, the afternoon and the evening is greeted (greeted()); an urgent one never is.
//   NOT A PARROT each kind of moment has several closing lines and takes them in turn.
//
// *bold* is WhatsApp's; Telegram gets the same words without the stars (plain()).

const { BRAND } = require("./brand");
const { num, upTo2 } = require("./figures");
const { clockAt } = require("./market/session");

const IST = 5.5 * 3600000;
const rs = (/** @type {number | null | undefined} */ x) => (num(x) ? `₹${upTo2(/** @type {number} */ (x))}` : "—");
const whole = (/** @type {number} */ x) => `₹${Math.abs(Math.round(x)).toLocaleString("en-IN")}`;
/** A profit or loss: "+₹1,240", "−₹310", "₹0"; not known is a dash. */
const pnl = (/** @type {number | null | undefined} */ x) => (!num(x) ? "—" : `${Math.round(x) > 0 ? "+" : Math.round(x) < 0 ? "−" : ""}${whole(/** @type {number} */ (x))}`);
const plural = (/** @type {number} */ n, /** @type {string} */ one, /** @type {string} */ many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** @type {Record<string, string[]>} the closing line of each kind of moment */
const WARM = {
  entry: ["Well begun. Now let the plan do the work.", "You are in, calmly and by plan. Wish you a good one.", "The trade is on. Patience is your friend now.", "Best wishes for this one. The stop watches the risk."],
  entryBare: ["Good luck with this one. First give it a stop, then a smile.", "You are in. A stop now buys you peace of mind."],
  add: ["The position is bigger now, so is its risk. Keep the stop in mind.", "Added. Let the stop cover all the shares."],
  reduce: ["Part of it is settled. Let the rest follow the plan.", "Good housekeeping: a smaller position is an easier one to hold."],
  "profit-small": ["Nicely done. Small, steady gains build the account.", "A good, clean trade. Thank you for following the plan.", "Well managed. Every booked profit counts."],
  profit: ["Wonderful! Well planned and well closed.", "Congratulations! Discipline paid today.", "Lovely trade. Take a breath and enjoy it."],
  "profit-big": ["Congratulations, a superb trade! Enjoy it; the next one starts from zero, at your usual size.", "Brilliant work! Keep the gain safe: a short break is a fine reward.", "What a trade! Smile, note what worked, and keep your usual size next time."],
  flat: ["No harm done. Coming out level is a skill too.", "Even money. Your capital is intact for a better moment."],
  "loss-small": ["A small, controlled loss: an ordinary cost of trading.", "That is all right. You kept it small, and that is what matters.", "Part of the game. Your plan limited it well."],
  loss: ["It happens to every good trader. Take a few quiet minutes before anything else.", "You are all right. One trade does not define the day; rest a little first.", "Losses are part of this work. Breathe; the market will still be here."],
  "loss-big": ["I know this one hurts. Please take a long pause before any new trade.", "A hard one. Your wellbeing comes first: have some water, breathe, and look at it later.", "This is heavy, and it will pass. No new trade is needed today."],
  "stop-profit": ["The trailing stop kept your gain for you. Beautifully done.", "Your stop turned a good move into a booked profit. Well done."],
  "stop-loss": ["The stop did its job and kept the loss limited. That is discipline.", "Well protected: the stop closed it before it could grow.", "Your rule held. That protects you over the long run."],
  locked: ["From here the stop itself stands in profit. Relax a little.", "Your gain has a guard now. Let it run."],
  trail: ["Your stop keeps following the price.", "One more step of protection."],
  protected: ["Your risk is limited now. Trade in peace.", "Good. The downside has a floor."],
  waived: ["Your decision is respected. Please keep an eye on it yourself.", "As you wish. It is in your hands now."],
  rejected: ["No worry, nothing was bought or sold. Read the reason, then decide calmly."],
  near: ["Stay calm: the stop is there for this moment.", "No need to widen it. Let the plan decide."],
  alert: ["The level you were waiting for is here. Look first, decide after.", "As you asked, a gentle tap on the shoulder."],
  call: ["Look at the chart before you decide. No trade is also a decision.", "Take it only if it fits your plan."],
  "news-good": ["Pleasant news. Let the price confirm it first."],
  "news-bad": ["Stay calm; see how the price takes it."],
  "news-plain": ["For your information; nothing to do in haste."],
  "news-held-bad": ["You hold this one: check that its stop is in place, calmly."],
  target: ["Your plan's level is here. Decide calmly."],
  goal: ["A lovely day so far. Well earned!", "Wonderful. Protecting this is the best next step."],
  caution: ["Small steps now. Protecting what you have comes first.", "A good moment to slow down."],
  lock: ["You have done enough for today. Rest; tomorrow is a fresh start.", "The guard is here for you. Tomorrow begins from zero again."],
  ready: ["Wishing you a calm and disciplined day."],
  fixed: ["All well again. Thank you for your patience."],
  morning: ["Trade the plan, keep the size small, and have a lovely day.", "One good trade is enough. Wishing you a calm day.", "May your day be calm and your stops be kind."],
  "close-good": ["Well done today! Switch off now and enjoy the evening.", "A good day's work. Thank you, and have a lovely evening."],
  "close-big": ["What a day, congratulations! Celebrate a little, and come back tomorrow at your usual size."],
  "close-bad": ["Not your day, and that is all right. Rest well; tomorrow is new.", "Some days the market wins. You kept going by your rules. Good evening."],
  "close-worst": ["A hard day. Please leave the screen now and be with your people; the review can wait."],
  "close-flat": ["A quiet day keeps the capital ready. Have a good evening."],
  "close-none": ["No trade is also a position. Have a good evening."],
  "up-good": ["Going well. Let the plan do its work."],
  "up-bad": ["A little against you now. Stay with the plan, and see that each stop is in place."],
  "up-flat": ["Steady so far. Nothing needs your hand."],
  info: ["Shared for your information."],
};

/** How big a result is: "profit-small" | "profit" | "profit-big" | "flat" | "loss-small" | "loss" | "loss-big".
 *  Read against the trade's first risk when it is known, else the capital, else the price's own move. */
function feel(/** @type {{ net: number, risk?: number | null, capital?: number | null, movePct?: number | null }} */ { net, risk = null, capital = null, movePct = null }) {
  if (!num(net) || Math.round(net) === 0) return "flat";
  const side = net > 0 ? "profit" : "loss";
  const size = Math.abs(net);
  /** @type {number[]} */ const marks = []; // 1 = an ordinary result, 2 and more = a big one
  if (num(risk) && /** @type {number} */ (risk) > 0) marks.push(size / /** @type {number} */ (risk) / (net > 0 ? 1 : 0.75)); // a loss of 1.5 times the risk was not meant to be
  if (num(capital) && /** @type {number} */ (capital) > 0) marks.push(size / /** @type {number} */ (capital) / 0.01);
  if (!marks.length && num(movePct)) marks.push(Math.abs(/** @type {number} */ (movePct)) / 1);
  const most = marks.length ? Math.max(...marks) : 1;
  return most >= 2 ? `${side}-big` : most < 0.5 ? `${side}-small` : side;
}
const FACE = /** @type {Record<string, string>} */ ({ "profit-small": "✅", profit: "🎉", "profit-big": "🏆", flat: "🤝", "loss-small": "🔸", loss: "🔻", "loss-big": "🫂" });

/** Telegram shows no *stars*. Only whole *words* are unwrapped: 5*3*2 in a headline stays as it is. */
const plain = (/** @type {unknown} */ text) => String(text).replace(/(^|[\s(“])\*(\S[^*\n]*\S|\S)\*(?=$|[\s.,:;!?)”])/gm, "$1$2");

const URGENT = /^\s*(🛑|🚨|⚠️|🛡️|🔑|🫂)/u;
/** Is this a message that must be read at once? It is never greeted. */
const urgent = (/** @type {unknown} */ text) => URGENT.test(String(text));
const partOf = (/** @type {number} */ ms) => {
  const h = new Date(ms + IST).getUTCHours();
  return h < 12 ? "morning" : h < 17 ? "afternoon" : "evening";
};

class Voice {
  constructor(/** @type {{ now?: () => number, docs?: FileDocs | null }} */ { now = () => Date.now(), docs = null } = {}) {
    this.now = now;
    this.docs = docs;
    /** @type {Record<string, number>} */ this.turn = {};
    /** @type {string} */ this.met = (docs && (docs.read(MET, null) || {}).met) || "";
  }

  /** The closing line of a kind of moment, each in its turn. */
  warm(/** @type {string} */ kind) {
    const list = WARM[kind];
    if (!list) return "";
    const day = Math.floor((this.now() + IST) / 86400000);
    const n = this.turn[kind] === undefined ? day : this.turn[kind] + 1;
    this.turn[kind] = n;
    return list[n % list.length];
  }

  /** "(DrishtiAI · 10:30 AM · nothing was traded)" */
  foot(/** @type {string} */ note = "") {
    return `(${BRAND.name} · ${clockAt(this.now())}${note ? ` · ${note}` : ""})`;
  }

  /** The lines that are there, one under another. */
  say(/** @type {(string | null | undefined | false)[]} */ lines, /** @type {{ warm?: string, note?: string }} */ { warm = "", note = "" } = {}) {
    return [...lines, warm && this.warm(warm), this.foot(note)].filter(Boolean).join("\n");
  }

  /** The first calm message of each part of the day starts with a greeting. */
  greeted(/** @type {string} */ text) {
    if (urgent(text) || /Jai Shri Ram|Good (morning|afternoon|evening)[!,]/.test(text)) return text;
    const now = this.now();
    const key = `${new Date(now + IST).toISOString().slice(0, 10)} ${partOf(now)}`;
    if (this.met === key) return text;
    this.met = key;
    if (this.docs) this.docs.write(MET, { met: key });
    return `🙏 Good ${partOf(now)}! Jai Shri Ram.\n${text}`;
  }

  /* ------------------------------------------------------------------ your orders (server/trade-notes.js) */

  /** A new position, or more shares of one. */
  opened(/** @type {Opened} */ { symbol, side, qty, price, total = qty, avg = price, added = false, product = "", stop = null, limit = false }) {
    const head = added
      ? `${side === "long" ? "🟢" : "🔴"} *${symbol}: added ${qty}*, now ${side} ${total} at ${rs(avg)}`
      : `${side === "long" ? "🟢" : "🔴"} *${side === "long" ? "Bought" : "Sold short"} ${qty} ${symbol}* at ${rs(price)}`;
    const how = [product === "MIS" ? "Intraday" : product === "CNC" ? "Delivery" : product, limit && "your limit order filled"].filter(Boolean).join(" · ");
    const risk = num(stop) ? Math.abs(avg - /** @type {number} */ (stop)) * total : null;
    const cover = num(stop) ? `🛡 Stop ${rs(stop)}${(side === "long" ? /** @type {number} */ (stop) < avg : /** @type {number} */ (stop) > avg) ? `, risk about ${whole(/** @type {number} */ (risk))}` : ", already in profit"}` : product === "CNC" ? "" : "🛡 No stop at Zerodha yet. You are told when it rests there.";
    return this.say([head, how, cover], { warm: added ? "add" : num(stop) || product === "CNC" ? "entry" : "entryBare" });
  }

  /** Part of a position closed. */
  reduced(/** @type {Reduced} */ { symbol, side, qty, left, price, net }) {
    return this.say([`✂️ *${symbol}: closed ${qty}, ${left} left*`, `At ${rs(price)}${num(net) ? ` · ${pnl(net)} on this part, after charges` : ""} · still ${side}`], { warm: "reduce" });
  }

  /** The whole position closed: by your order, a stop, or a stop that stood in profit. */
  closed(/** @type {Closed} */ { symbol, side, qty, entry = null, price, net = null, gross = null, by = "order", risk = null, capital = null, minutes = null, day = null }) {
    const movePct = num(entry) && /** @type {number} */ (entry) > 0 ? ((price - /** @type {number} */ (entry)) / /** @type {number} */ (entry)) * 100 * (side === "short" ? -1 : 1) : null;
    const out = num(net) ? net : gross;
    if (!num(out)) return this.say([`✅ *${symbol} closed*: ${qty} ${side} at ${rs(price)}`, "Its profit or loss is on the Positions page."], {});
    const f = feel({ net: /** @type {number} */ (out), risk, capital, movePct });
    const good = /** @type {number} */ (out) > 0;
    const head = `${FACE[f]} *${symbol} closed: ${pnl(out)}*${num(movePct) ? ` (${/** @type {number} */ (movePct) > 0 ? "+" : /** @type {number} */ (movePct) < 0 ? "−" : ""}${Math.abs(/** @type {number} */ (movePct)).toFixed(2)}%)` : ""}`;
    const how = `${by === "stop" ? (good ? "Trailing stop hit" : "Stop-loss hit") : side === "long" ? "Sold" : "Bought back"} ${qty} at ${rs(price)}${num(entry) ? `, entry ${rs(entry)}` : ""}${num(minutes) ? ` · held ${held(/** @type {number} */ (minutes))}` : ""}`;
    const r = num(risk) && /** @type {number} */ (risk) > 0 ? `${good ? "+" : "−"}${(Math.abs(/** @type {number} */ (out)) / /** @type {number} */ (risk)).toFixed(1)} times the first risk` : "";
    const tail = [num(net) ? "after charges (estimate)" : "before charges", r, num(day) && `today ${pnl(day)}`].filter(Boolean).join(" · ");
    return this.say([head, how, tail[0].toUpperCase() + tail.slice(1)], { warm: by === "stop" && f !== "profit-big" && f !== "loss-big" && f !== "flat" ? (good ? "stop-profit" : "stop-loss") : f });
  }

  reversed(/** @type {Opened} */ { symbol, side, qty, price, avg = price }) {
    return this.say([`⚠️ *${symbol} has turned ${side.toUpperCase()}*: ${qty} at ${rs(avg)}`, "More was traded than you held. If you did not mean it, close it in Kite."], {});
  }

  rejected(/** @type {{ symbol: string, side: string, qty: number, why?: string, closing?: boolean }} */ { symbol, side, qty, why = "", closing = false }) {
    if (closing) return this.say([`🛑 *${symbol}: your exit was refused*`, `${side} ${qty}. ${why || "Zerodha gave no reason."}`, "The position is still open. Close it in Kite, or try again."], {});
    return this.say([`↩️ *${symbol}: order refused*`, `${side} ${qty}. ${why || "Zerodha gave no reason."}`], { warm: "rejected" });
  }

  stopPlaced(/** @type {StopSet} */ { symbol, side, stop, avg, qty }) {
    const safe = side === "long" ? stop < avg : stop > avg;
    return this.say([`🛡 *${symbol} is protected*: stop ${rs(stop)}`, safe ? `${side === "long" ? "Long" : "Short"} ${qty} at ${rs(avg)} · at most about ${whole(Math.abs(avg - stop) * qty)} at risk` : `${side === "long" ? "Long" : "Short"} ${qty} at ${rs(avg)} · the stop already stands in profit`], { warm: "protected" });
  }

  /** The stop has followed the price: the first time it passes the entry, and now and then after it. */
  stopMoved(/** @type {StopSet & { first?: boolean }} */ { symbol, side, stop, avg, qty, first = false }) {
    const kept = (side === "long" ? stop - avg : avg - stop) * qty;
    return first
      ? this.say([`🔒 *${symbol}: ${Math.round(kept) > 0 ? `about ${whole(kept)} is locked in` : "no loss from here"}*`, `The trailing stop moved to ${rs(stop)}, past your entry ${rs(avg)}`, "A fast market can fill a stop a little away from it."], { warm: "locked" })
      : this.say([`📈 *${symbol}: stop moved up to ${rs(stop)}*`.replace("moved up", side === "long" ? "moved up" : "moved down"), `About ${whole(kept)} is locked in now`], { warm: "trail" });
  }

  /* ------------------------------------------------------------------ what the desk sees */

  /** Any part's own title and text (guards, switches, faults), with the right closing line for what it is. */
  note(/** @type {{ level?: string, title: string, text?: string, warm?: string, icon?: string, note?: string }} */ { level = "info", title, text = "", warm = "", icon = "", note = "" }) {
    const face = icon || (level === "danger" ? "🛑" : level === "warn" || level === "warning" ? "⚠️" : level === "success" || level === "ok" ? "✅" : "ℹ️");
    return this.say([`${face} *${title}*`, text], { warm, note });
  }

  nearStop(/** @type {{ symbol: string, side: string, last: number, stop: number, room: number }} */ { symbol, side, last, stop, room }) {
    return this.say([`⚠️ *${symbol} (${side}) ${room > 0 ? `is ${rs(room)} from its stop` : "is at or past its stop"}*`, `Now ${rs(last)}, stop ${rs(stop)}. Check that the stop order stands at Zerodha.`], { warm: room > 0 ? "near" : "", note: "nothing was traded" });
  }

  price(/** @type {{ symbol: string, what: string, note?: string }} */ { symbol, what, note = "" }) {
    return this.say([`🔔 *${symbol}* ${what}`, note], { warm: "alert", note: "nothing was traded" });
  }

  news(/** @type {{ symbols: string[], held: boolean, tone: number, impact: string, title: string, source: string, link?: string }} */ { symbols, held: mine, tone, impact, title, source, link = "" }) {
    const kind = tone >= 0.2 ? "good" : tone <= -0.2 ? "bad" : "plain";
    const head = `${kind === "good" ? "🟢" : kind === "bad" ? "🔴" : "📰"} *${symbols.join(", ")}*${mine ? " (you hold it)" : ""}: ${kind === "good" ? "good news" : kind === "bad" ? "worrying news" : "news"}, ${impact} impact`;
    return this.say([head, title, `${source}${link ? ` · ${link}` : ""}`], { warm: mine && kind === "bad" ? "news-held-bad" : `news-${kind}`, note: "a news alert, nothing was traded" });
  }

  /** The day at its end, in the 3:45 PM report. */
  dayReport(/** @type {{ date: string, net: number, profit: number, loss: number, charges: number, trades: number, wins: number, score?: number | null, capital?: number | null }} */ d) {
    const f = d.trades ? feel({ net: d.net, capital: d.capital, movePct: null }) : "none";
    const warm = { none: "close-none", flat: "close-flat", "profit-big": "close-big", "loss-big": "close-worst" }[f] || (d.net > 0 ? "close-good" : "close-bad");
    return this.say([`📒 *Your day, ${dayName(d.date)}: ${pnl(d.net)}*`, d.trades ? `${plural(d.trades, "trade")}, ${d.wins} won · made ${whole(d.profit)}, lost ${whole(d.loss)}, charges ${whole(d.charges)}` : "No trades today.", num(d.score) ? `Process score ${d.score}` : ""], { warm });
  }
}
const MET = "notify/greeted.json";

/** 47 → "47 min", 130 → "2 h 10 min" */
const held = (/** @type {number} */ m) => (m < 1 ? "under a minute" : m < 60 ? `${Math.round(m)} min` : `${Math.floor(m / 60)} h ${Math.round(m % 60)} min`);
const dayName = (/** @type {string} */ d) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }) : d);

module.exports = { Voice, WARM, feel, plain, urgent };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {{ symbol: string, side: string, qty: number, price: number, total?: number, avg?: number, added?: boolean, product?: string, stop?: number | null, limit?: boolean }} Opened */
/** @typedef {{ symbol: string, side: string, qty: number, left: number, price: number, net?: number | null }} Reduced */
/** @typedef {{ symbol: string, side: string, qty: number, entry?: number | null, price: number, net?: number | null, gross?: number | null, by?: string, risk?: number | null, capital?: number | null, minutes?: number | null, day?: number | null }} Closed */
/** @typedef {{ symbol: string, side: string, stop: number, avg: number, qty: number }} StopSet */

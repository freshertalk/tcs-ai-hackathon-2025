// server/brain/settings.js
// 2 Jan 2027: every setting a person can change, and every job they can start, as data: its names, where it is read and written, what it
// may be, and which way it loosens a protection. One action each for all of them (setting.show, setting.set, job.run): a new setting is a
// line here, and the chat reads it, shows its card and saves it the same way as the others.
//
// A setting: [id, label, names, { get: path, at: "where.in.the.answer", put: [method, path], body: "key" (or "a.b"), type, loose }]
//   type   "onoff" | { min, max, int?, unit? } | { of: { value: "words, for it" } } | "time"
//   loose  "up" / "down": that way asks for the new value to be typed; "off": switching it off does; a list: these values do
// Keys, passwords and the choice of an AI company are not here: they are typed on their own screens, never in a chat.
"use strict";

/** @typedef {"onoff" | "time" | { min: number, max: number, int?: boolean, unit?: string } | { of: Record<string, string> }} Type */
/** @typedef {{ id: string, label: string, names: string, get: string, at: string, put: [string, string], body: string, type: Type, loose?: string | string[], role?: string }} Setting */

/** @type {(get: string, at: string, put: string, rows: [string, string, string, string, Type, (string | string[])?][], role?: string) => Setting[]} */
const group = (get, at, put, rows, role) => rows.map(([id, label, names, key, type, loose]) => ({ id, label, names, get, at: `${at}${at ? "." : ""}${key}`, put: ["PUT", put], body: key, type, ...(loose ? { loose } : {}), ...(role ? { role } : {}) }));
const pct = (/** @type {number} */ min, /** @type {number} */ max) => ({ min, max, unit: "%" });
const whole = (/** @type {number} */ min, /** @type {number} */ max, unit = "") => ({ min, max, int: true, unit });
const rupees = (/** @type {number} */ min, /** @type {number} */ max) => ({ min, max, unit: "₹" });

/** @type {Setting[]} */
const SETTINGS = [
  ...group("trading/status", "auto", "trading/auto-switch", [
    ["schedule.on", "Trading turns ON at", "trading on time,trading start time,auto on time,trading on hone ka time,trading on ka time,ट्रेडिंग ऑन का समय", "on", "time"],
    ["schedule.off", "Trading turns OFF at", "trading off time,auto off time,trading off hone ka time,trading off ka time,ट्रेडिंग ऑफ का समय", "off", "time"],
  ], "trader"),
  ...group("trading/status", "shield", "trading/shield", [
    ["shield.day", "Loss Shield: loss of a day", "shield day loss,shield daily loss,loss shield day limit,loss shield daily limit,शील्ड डेली लॉस", "dayLossPct", pct(0.25, 10), "up"],
    ["shield.week", "Loss Shield: loss of a week", "weekly loss limit,week loss limit,shield week loss,shield weekly loss,hafte ka loss limit,हफ्ते की लॉस लिमिट", "weekLossPct", pct(0.5, 20), "up"],
    ["shield.trade", "Loss Shield: loss of one trade", "shield trade loss,loss per trade limit,shield per trade loss,ek trade ka max loss,एक ट्रेड का लॉस", "tradeLossPct", pct(0.1, 5), "up"],
    ["shield.streak", "Loss Shield: losses in a row", "losing streak limit,losses in a row,shield streak,lagatar loss,लगातार लॉस", "streak", whole(2, 10), "up"],
    ["shield.cool", "Loss Shield: pause after a streak", "cool off time,cooling time,cooldown,cool down,shield pause,कूलिंग टाइम", "coolMin", whole(5, 240, " min"), "down"],
    ["shield.trades", "Loss Shield: trades a day", "shield trades per day,shield trades a day,शील्ड ट्रेड्स", "tradesPerDay", whole(1, 50), "up"],
    ["shield.sector", "Loss Shield: positions in one sector", "positions per sector,sector limit,sector max,ek sector me max,सेक्टर लिमिट", "sectorMax", whole(1, 10), "up"],
  ], "trader"),
  ...group("trading/risk-guardian", "settings", "trading/risk-guardian/settings", [
    ["trail.distance", "Trailing stop: distance", "trailing stop distance,trailing distance,trail distance,trailing percent,trailing stop percent,tsl distance,tsl percent,ट्रेलिंग दूरी,ट्रेलिंग प्रतिशत", "trail.pct", pct(0.2, 5), "up"],
    ["guardian.month", "Risk Guardian: loss of a month", "monthly loss limit,month loss limit,mahine ka loss limit,महीने की लॉस लिमिट", "limits.monthlyLossPct", pct(1, 30), "up"],
  ]),
  ...group("chattrade/status", "settings", "chattrade/settings", [
    ["desk.circuit", "Circuit exit: distance from the limit", "circuit exit distance,circuit distance,circuit exit percent,सर्किट दूरी", "circuitExitPct", { min: 0.5, max: 3, unit: "%" }, "down"],
    ["desk.cutoff", "No new entry in the last", "entry cutoff,entry cut off,entry cut-off,last entry time,एंट्री कटऑफ", "entryCutoffMin", whole(5, 120, " min"), "down"],
    ["desk.squareoff", "Square off before Zerodha by", "square off minutes,square-off minutes,squareoff minutes,square off kitna pehle,स्क्वायर ऑफ मिनट", "squareOffMin", whole(1, 30, " min"), "down"],
    ["desk.onepress", "One press up to", "one press limit,one press amount,one tap limit,वन प्रेस लिमिट", "fastMax", rupees(0, 500000), "up"],
    ["desk.card", "An order card waits for", "card time,card seconds,order card time,कार्ड टाइम", "cardSeconds", whole(20, 300, " s")],
    ["desk.paper", "Practice money in the chat", "chat paper capital,practice money,paper money,पेपर मनी", "paperCapital", rupees(10000, 100000000)],
  ]),
  ...group("trading/exit-guard", "settings", "trading/exit-guard/settings", [
    ["exitguard.sense", "Exit Guard: how early it speaks", "exit guard sensitivity,exit guard mode,exit guard timing,एग्ज़िट गार्ड मोड", "sensitivity", { of: { early: "early,jaldi,जल्दी", balanced: "balanced,normal,medium,बैलेंस्ड", patient: "patient,late,slow,der se,देर से" } }, ["patient"]],
    ["exitguard.min", "Exit Guard: from a profit of", "exit guard profit,exit guard minimum profit,exit guard minimum,एग्ज़िट गार्ड प्रॉफिट", "minProfit", rupees(0, 1000000)],
    ["exitguard.sound", "Exit Guard: sound", "exit guard sound,exit guard ki awaaz,एग्ज़िट गार्ड की आवाज़", "sound", "onoff"],
  ]),
  ...group("autopilot", "settings", "autopilot/settings", [
    ["autopilot.risk", "Autopilot: risk of a trade", "autopilot risk,autopilot risk per trade,autopilot ka risk,ऑटोपायलट रिस्क", "riskPct", pct(0.1, 2), "up"],
    ["autopilot.max", "Autopilot: proposals at once", "autopilot proposals,autopilot max proposals,autopilot kitne proposal,ऑटोपायलट प्रपोज़ल", "maxProposals", whole(1, 12), "up"],
    ["autopilot.practice", "Autopilot: practice capital", "autopilot capital,autopilot practice capital,autopilot dummy amount,ऑटोपायलट कैपिटल", "practice", rupees(0, 100000000)],
    ["autopilot.notify", "Autopilot: messages to the phone", "autopilot messages,autopilot notifications,autopilot notification,autopilot ke message,ऑटोपायलट मैसेज", "notify", "onoff"],
  ]),
  ...group("market/sniper", "settings", "market/sniper/settings", [
    ["sniper.shots", "Sniper: shots a day", "sniper shots,sniper shots per day,sniper ke shot,स्नाइपर शॉट", "maxShots", whole(1, 20), "up"],
    ["sniper.phone", "Sniper: messages to the phone", "sniper messages,sniper notifications,sniper notification,sniper ke message,स्नाइपर मैसेज", "phone", "onoff"],
  ]),
  ...group("notify", "kinds", "notify", [
    ["tell.stops", "Messages: stop-loss updates", "stop messages,stop loss messages,stop notifications,stop loss notifications,stop loss ke message,स्टॉप मैसेज", "stops", "onoff"],
    ["tell.trades", "Messages: orders executed", "trade messages,order messages,trade notifications,order notifications,order ke message,ऑर्डर मैसेज", "trades", "onoff"],
    ["tell.calls", "Messages: new calls", "call messages,call notifications,signal notifications,call ke message,कॉल मैसेज", "calls", "onoff"],
    ["tell.market", "Messages: the market's own", "market messages,market notifications,market ke message,मार्केट मैसेज", "market", "onoff"],
    ["tell.day", "Messages: the day report", "day report message,daily report message,day report notification,din ki report ka message,डे रिपोर्ट मैसेज", "dayReport", "onoff"],
    ["tell.risk", "Messages: risk notices", "risk messages,risk notifications,risk ke message,रिस्क मैसेज", "risk", "onoff", "off"],
  ]).map((s) => ({ ...s, body: `kinds.${s.body}` })),
  ...group("flight/settings", "", "flight/settings", [["flight.notify", "Flight recorder: messages", "flight messages,flight notifications,position watch messages,फ्लाइट मैसेज", "notify", "onoff"]]),
  ...group("research/auto", "", "research/auto", [["research.auto", "Research by itself at 8:45 and 16:00", "automatic research,auto research,research automation,research apne aap,ऑटो रिसर्च", "enabled", "onoff"]]),
  ...group("robot/settings", "", "robot/settings", [["robot.on", "Paper robot", "paper robot,practice robot,robot,पेपर रोबोट", "on", "onoff"]]),
  ...group("tradeai/settings", "", "tradeai/settings", [["chat.cap", "TradeAI: paid answers a day", "paid answers per day,paid answers a day,tradeai daily cap,tradeai answers limit,paid answer limit", "paidDailyCap", whole(0, 500), "up"]]),
  ...group("vault/status", "settings", "vault/settings", [
    ["vault.auto", "Backup every night", "automatic backup,auto backup,nightly backup,backup every night,ऑटो बैकअप", "auto", "onoff", "off"],
    ["vault.keep", "Backups kept", "backups kept,number of backups,kitne backup,कितने बैकअप", "keep", whole(2, 30), "down"],
  ], "owner"),
  ...group("prefs", "prefs", "prefs", [
    ["look.density", "Spacing of the screens", "spacing,density,screen spacing,layout density,स्पेसिंग", "density", { of: { compact: "compact,tight,chhota,कॉम्पैक्ट", comfortable: "comfortable,roomy,loose,khula,कम्फर्टेबल" } }],
    ["look.motion", "Movement on the screens", "animations,animation,motion,एनिमेशन", "motion", "onoff"],
  ], "trader"),
];

/** Jobs a press can start. `loose`: the word to type first, when it takes a protection away for the day. */
/** @type {{ id: string, label: string, names: string, post: string, body?: object, loose?: string, role?: string, done?: string }[]} */
const JOBS = [
  { id: "news.refresh", label: "Read the news sources now", names: "refresh news,refresh the news,reload news,update the news,news refresh karo,news update karo,न्यूज रिफ्रेश", post: "social/refresh", role: "trader" },
  { id: "world.refresh", label: "Read the overseas markets now", names: "refresh global markets,refresh world markets,global market refresh karo", post: "market/global/refresh" },
  { id: "picks.refresh", label: "Build the Top 10 again", names: "refresh the top 10,refresh top 10,top 10 refresh karo,rebuild the top 10", post: "picks/refresh", role: "trader" },
  { id: "day.refresh", label: "Build Stocks of the Day again", names: "refresh stocks of the day,rebuild stocks of the day,stocks of the day refresh karo", post: "daypicks/refresh" },
  { id: "index.refresh", label: "Read the index history again", names: "refresh index history,refresh indices,index history refresh karo", post: "indices/refresh" },
  { id: "holiday.refresh", label: "Read NSE's holiday list again", names: "refresh holidays,refresh the holiday list,holiday list refresh karo", post: "stock/holidays/nse/refresh" },
  { id: "screener.sync", label: "Load the screener's daily history", names: "sync the screener,sync screener,load screener history,screener sync karo,refresh the screener,refresh screener", post: "market/screener/sync", role: "trader" },
  { id: "journal.capture", label: "Save today's trades in the journal", names: "capture journal,capture todays trades,save todays trades,journal capture karo,update the journal,aaj ke trade journal me save karo", post: "trading/journal/capture" },
  { id: "charges.refresh", label: "Read the exact charges again", names: "refresh charges,refresh the charges,charges refresh karo", post: "trading/journal/charges/refresh" },
  { id: "vault.backup", label: "Back up everything now", names: "take a backup,back up now,backup now,backup everything,backup lo,backup le lo,backup karo,बैकअप लो,बैकअप करो", post: "vault/backup", role: "owner" },
  { id: "tell.test", label: "Send a test message to Telegram", names: "test message,send a test message,test telegram,telegram test,test message bhejo,टेस्ट मैसेज भेजो", post: "notify/test" },
  { id: "tell.mail", label: "Send the e-mail update now", names: "send the email update,send email now,email update bhejo,test email,send a test email,ईमेल भेजो", post: "notify/test", body: { channel: "email" } },
  { id: "warm.run", label: "Warm up the screens", names: "warm up,warm up the desk,warm up now,warmup karo", post: "warmup/run" },
  { id: "day.skip", label: "Leave today's square-off to me", names: "skip todays square off,skip square off today,skip the square off today,aaj square off mat karna khud karunga,leave todays square off to me", post: "chattrade/eod/skip", loose: "SKIP" },
  { id: "desk.unlock", label: "Open new positions again after the kill switch", names: "unlock tradeai,unlock the order desk,unlock order desk,remove the kill switch,kill switch hatao,release the kill switch,किल स्विच हटाओ", post: "chattrade/unlock", body: { confirm: "UNLOCK" }, loose: "UNLOCK" },
  { id: "learn.run", label: "Run the learning now", names: "run the learning,learn now,start learning,run learning now,learning chalao,learning shuru karo,लर्निंग चलाओ", post: "learn/run" },
  { id: "setups.run", label: "Test the set-ups on the stored days", names: "test the setups,test the set-ups,run the setup test,run the setup lab,setup test chalao", post: "setups/run" },
  { id: "bench.run", label: "Run the bench of all engines", names: "run the bench,run bench,start the bench,bench chalao,bench run karo", post: "bench/run" },
  { id: "ten.run", label: "Work out Ten at 8 AM again", names: "refresh ten at 8,run ten at 8,rebuild ten at 8,ten at 8 dobara banao", post: "ten/run" },
  { id: "paper.reset", label: "Start the practice trades afresh", names: "reset paper trades,reset the paper account,reset practice trades,clear the paper account,paper reset karo", post: "paper/reset", loose: "RESET" },
  { id: "halt.reset", label: "Open new entries again after the guardian's stop", names: "reset the halt,reset halt,remove the halt,lift the halt,halt hatao,guardian reset karo", post: "trading/risk-guardian/halt/reset", role: "owner", loose: "RESET" },
  { id: "left.cancel", label: "Cancel orders left by closed trades", names: "cancel leftover orders,cancel left over orders,cancel orders of closed trades,leftover orders hatao,bache hue order hatao", post: "trading/risk-guardian/left/cancel" },
];

const settingOf = (/** @type {string} */ id) => SETTINGS.find((s) => s.id === id);
const jobOf = (/** @type {string} */ id) => JOBS.find((j) => j.id === id);
/** A value as this setting may hold it, or undefined. */
function valueFor(/** @type {Setting} */ s, /** @type {any} */ v) {
  const t = s.type;
  if (t === "onoff") return typeof v === "boolean" ? v : undefined;
  if (t === "time") return typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : undefined;
  if ("of" in t) return Object.prototype.hasOwnProperty.call(t.of, String(v)) ? String(v) : undefined;
  const n = Number(v);
  return v !== null && v !== "" && typeof v !== "boolean" && Number.isFinite(n) && n >= t.min && n <= t.max && (!t.int || Number.isInteger(n)) ? n : undefined;
}
/** How a value is shown. */
function shown(/** @type {Setting} */ s, /** @type {any} */ v) {
  if (v === undefined || v === null || v === "") return "not set";
  if (typeof v === "boolean") return v ? "ON" : "OFF";
  const t = s.type;
  if (typeof t === "object" && "unit" in t && t.unit) return t.unit === "₹" ? `₹${Number(v).toLocaleString("en-IN")}` : `${v}${t.unit}`;
  return String(v);
}
/** The limits of a setting in words, for when a value does not fit. */
function range(/** @type {Setting} */ s) {
  const t = s.type;
  if (t === "onoff") return "ON, OFF";
  if (t === "time") return "HH:MM";
  return "of" in t ? Object.keys(t.of).join(", ") : `${shown(s, t.min)} – ${shown(s, t.max)}`;
}
/** Whether this change takes some of a protection away. */
function loosens(/** @type {Setting} */ s, /** @type {any} */ from, /** @type {any} */ to) {
  if (!s.loose) return false;
  if (Array.isArray(s.loose)) return s.loose.includes(String(to));
  if (s.loose === "off") return to === false;
  return s.loose === "up" ? !(Number(to) <= Number(from)) : !(Number(to) >= Number(from));
}
const dig = (/** @type {any} */ o, /** @type {string} */ at) => at.split(".").filter(Boolean).reduce((x, k) => (x === undefined || x === null ? undefined : x[k]), o);
const nest = (/** @type {string} */ at, /** @type {any} */ v) => at.split(".").reverse().reduce((x, k) => ({ [k]: x }), v);

module.exports = { SETTINGS, JOBS, settingOf, jobOf, valueFor, shown, range, loosens, dig, nest };

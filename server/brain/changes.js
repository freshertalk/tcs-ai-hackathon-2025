"use strict";
// What TradeAI changes when it is asked (2 January 2027): switches, limits, alerts, lists, preferences. Nothing here changes anything by
// itself: `card` says what would change, old and new, and only the person's own press (and, for a change that loosens a protection, the
// new value typed) lets service.js send `run` to the very address the screen's own button uses. So the checks, the permissions and the
// audit are that address's own. Orders are not here (orders.js): they go to the order desk and its card.

const { label, rs, count, ok } = require("./words");
const { switches, at, view } = require("./reads");
const { CHAT } = require("../prefs");

/** @typedef {any} Data */
/** @typedef {import("./reads").Say} Say */
/** @typedef {{ title: string, rows: string[][], loosens?: boolean, word?: string, note?: string } | { say: string, href?: string }} Card */
/** @typedef {{ method: string, path: string, body?: unknown, ms?: number }} Call */

const enc = encodeURIComponent;
const on = (/** @type {any} */ x) => (x ? "ON" : "OFF");
const unset = (/** @type {Say} */ c) => c.t("not set", "set nahi", "सेट नहीं");
const money = (/** @type {Say} */ c, /** @type {any} */ n) => (Number(n) > 0 ? rs(n, 0) : unset(c));
const num = (/** @type {Say} */ c, /** @type {any} */ n) => (Number(n) > 0 ? count(n) : unset(c));
/** A limit is looser when it goes up, or goes away. 0 is "not set". */
const looser = (/** @type {any} */ was, /** @type {any} */ now) => Number(was) > 0 && (!(Number(now) > 0) || Number(now) > Number(was));
const unread = (/** @type {Say} */ c) => ({ say: c.t("This setting could not be read just now, so nothing was prepared.", "Ye setting abhi padhi nahi ja saki, isliye kuchh taiyaar nahi kiya.", "यह सेटिंग अभी पढ़ी नहीं जा सकी, इसलिए कुछ तैयार नहीं किया।") });
const same = (/** @type {Say} */ c, /** @type {string} */ what) => ({ say: c.t(`${what}: it is already so.`, `${what}: ye pehle se aisa hi hai.`, `${what}: यह पहले से ऐसा ही है।`) });
const done = (/** @type {Say} */ c, /** @type {string} */ what) => c.t(`Done: ${what}.`, `Ho gaya: ${what}.`, `हो गया: ${what}।`);

/** Several figures of one record at once: rows of what moves, whether any loosens, and the word to type. */
function figures(/** @type {Say} */ c, /** @type {string} */ title, /** @type {{ name: string, was: any, now: any, show: (c: Say, n: any) => string, risk?: boolean }[]} */ list, note = "") {
  const moving = list.filter((x) => x.now !== undefined && Number(x.now) !== Number(x.was));
  if (!moving.length) return same(c, title);
  const loose = moving.filter((x) => x.risk !== false && looser(x.was, x.now));
  return { title, rows: moving.map((x) => [x.name, x.show(c, x.was), x.show(c, x.now)]), ...(loose.length ? { loosens: true, word: String(loose[0].now) } : {}), ...(note ? { note } : {}) };
}

const PROTECT = new Set(["trail", "cancel-on-close", "circuit", "square-off", "exit-guard", "shield", "risk", "goal", "schedule"]);
const OPENS = new Set(["one-press", "whatsapp-trade", "autopilot"]); // these let more be sent with less asking
const NAMES = /** @type {Record<string, string>} */ ({ trading: "Trading", schedule: "On and off by itself", trail: "Trailing stop on every position", "cancel-on-close": "Cancel the rest when a position closes", circuit: "Out before a circuit", "square-off": "Square-off at the day's end", "exit-guard": "Exit guard", sniper: "Sniper", autopilot: "Autopilot", shield: "Loss Shield", risk: "Risk guard", goal: "Daily goal", "one-press": "One press for small orders" });

/** @type {Record<string, { title: string, group: string, role?: string, reads: (i: Data) => string[], card: (i: Data, c: Say, d: Data[]) => Card, run: (i: Data, d: Data[], c: Say) => Call[], done: (i: Data, c: Say, res: Data[]) => { say: string, href?: string, refresh?: string }, say: string[] }>} */
const CHANGES = {
  "control.set": {
    title: "Turn a switch on or off", group: "switches", role: "trader", reads: () => ["trading/controls"], say: ["Turn Trading ON", "Turn off autopilot", "Turn everything off"],
    card: (i, c, [k]) => {
      const l = switches(k);
      if (!l.length) return unread(c);
      if (i.id === "all") {
        const lit = l.filter((x) => x.on);
        if (!lit.length) return same(c, c.t("Every switch is OFF", "Saare switch OFF hain", "सभी स्विच बंद हैं"));
        return { title: c.t("Turn every switch OFF", "Saare switch OFF karna", "सभी स्विच बंद करना"), rows: lit.map((x) => [x.label, "ON", "OFF"]), loosens: true, word: "OFF", note: c.t("The stops and exits that run by themselves stop too. Stops already resting at Zerodha stay there.", "Apne aap chalne wale stop aur exit bhi ruk jaate hain. Zerodha par pehle se lage stop wahin rehte hain.", "अपने-आप चलने वाले स्टॉप और एग्ज़िट भी रुक जाते हैं। Zerodha पर पहले से लगे स्टॉप वहीं रहते हैं।") };
      }
      const x = /** @type {any} */ (l.find((y) => y.id === i.id));
      if (!x) return { say: c.t("This switch is not available in your account.", "Ye switch aapke account me nahi hai.", "यह स्विच आपके खाते में नहीं है।") };
      if (x.on === i.on) return same(c, `${x.label} ${on(x.on)}`);
      const loose = PROTECT.has(i.id) ? !i.on : OPENS.has(i.id) && i.on;
      return { title: `${x.label}: ${on(i.on)}`, rows: [[x.label, on(x.on), on(i.on)]], ...(loose ? { loosens: true, word: on(i.on) } : {}), note: i.on && x.ask ? x.ask : i.id === "trading" && !i.on ? c.t("While it is OFF no order, exit or cancel leaves this site.", "OFF rehne par is site se koi order, exit ya cancel nahi jaata.", "बंद रहने पर इस साइट से कोई ऑर्डर, एग्ज़िट या कैंसिल नहीं जाता।") : "" };
    },
    run: (i) => [{ method: "PUT", path: `trading/controls/${enc(i.id)}`, body: { on: i.on } }],
    done: (i, c, [r]) => {
      const left = (i.id === "all" && r && r.all && r.all.missed) || [];
      if (left.length) return { say: c.t(`Still ON: ${left.map((/** @type {Data} */ x) => x.label).join(", ")}.`, `Ab bhi ON: ${left.map((/** @type {Data} */ x) => x.label).join(", ")}.`, `अब भी चालू: ${left.map((/** @type {Data} */ x) => x.label).join(", ")}।`) };
      return { say: i.id === "all" ? done(c, c.t("every switch is OFF", "saare switch OFF", "सभी स्विच बंद")) : done(c, `${NAMES[i.id] || i.id} ${on(i.on)}`), refresh: "controls" };
    },
  },
  "ai.switch": {
    title: "Turn the AI on or off", group: "switches", role: "super", reads: () => ["ai/status", "ai/need"], say: ["Turn AI ON", "Turn AI OFF"],
    card: (i, c, [s, n]) => {
      const was = Boolean(s?.master?.on);
      if (!s?.master) return unread(c);
      if (was === i.on) return same(c, `AI ${on(was)}`);
      return { title: `AI: ${on(i.on)}`, rows: [["AI", on(was), on(i.on)], ...(i.on && n?.limit?.usd ? [[c.t("Paid limit a day", "Din ki paid limit", "दिन की भुगतान सीमा"), `$${n.limit.usd}`, `$${n.limit.usd}`]] : [])], note: i.on ? c.t("AI is used only when you ask for an explanation or a question your data cannot answer.", "AI tabhi lagta hai jab aap samjhane ko kahein ya sawaal ka jawab data me na ho.", "AI तभी लगता है जब आप समझाने को कहें या सवाल का जवाब डेटा में न हो।") : "" };
    },
    run: (i) => [{ method: "PUT", path: "ai/master", body: { on: i.on } }],
    done: (i, c) => ({ say: done(c, `AI ${on(i.on)}`), refresh: "ai" }),
  },
  "ai.limit": {
    title: "The day's paid-AI limit", group: "switches", role: "super", reads: () => ["ai/need"], say: ["Set the AI limit to 3 dollars"],
    card: (i, c, [n]) => (n?.limit ? figures(c, c.t("Paid-AI limit for a day", "Din ki paid AI limit", "दिन की AI भुगतान सीमा"), [{ name: c.t("Limit", "Limit", "सीमा"), was: n.limit.usd, now: i.usd, show: (_c, x) => `$${x}` }]) : unread(c)),
    run: (i) => [{ method: "PUT", path: "ai/need", body: { limitUsd: i.usd } }],
    done: (i, c) => ({ say: done(c, c.t(`the AI limit is $${i.usd} a day`, `AI limit ab $${i.usd} roz`, `AI सीमा अब $${i.usd} रोज़`)), refresh: "ai" }),
  },
  // 2 Jan 2027: the card said only that new positions are locked, while the press also closes what is open at the market. Nothing that moves
  // stands in the rows: a card that had to be shown again because a position changed would cost time in an emergency.
  kill: {
    title: "Kill switch", group: "switches", role: "super", reads: () => ["chattrade/status"], say: ["Kill switch"],
    card: (_i, c, [s]) => {
      const live = s?.mode === "live" || !s?.mode; // not known: said as if it were live
      return {
        title: c.t("Kill switch: close everything intraday and lock new positions", "Kill switch: saari intraday position band aur nayi position lock", "किल स्विच: सभी इंट्राडे पोज़िशन बंद और नई पोज़िशन लॉक"),
        rows: [
          ...(live ? [
            [c.t("Open NSE intraday positions", "Khuli NSE intraday position", "खुली NSE इंट्राडे पोज़िशन"), c.t("open", "khuli", "खुली"), c.t("closed at the market price now", "abhi market price par band", "अभी बाज़ार भाव पर बंद")],
            [c.t("Waiting NSE intraday orders", "Pending NSE intraday order", "रुके NSE इंट्राडे ऑर्डर"), c.t("waiting", "pending", "रुके"), c.t("cancelled", "cancel", "रद्द")],
          ] : []),
          [c.t("New positions from TradeAI", "TradeAI se nayi position", "TradeAI से नई पोज़िशन"), c.t("allowed", "khuli", "खुली"), c.t("locked until the next session", "agle session tak lock", "अगले सत्र तक लॉक")],
        ],
        note: live ? c.t("BSE and delivery positions are not touched. To close one position only, ask for that stock.", "BSE aur delivery position ko nahi chhuta. Sirf ek position band karni ho to us stock ka naam likhein.", "BSE और डिलीवरी पोज़िशन को नहीं छूता। केवल एक पोज़िशन बंद करनी हो तो उस शेयर का नाम लिखें।") : c.t("Trading is OFF, so nothing is closed or cancelled at Zerodha. Waiting cards are withdrawn.", "Trading OFF hai, isliye Zerodha par kuchh band ya cancel nahi hoga. Pending card hat jaate hain.", "ट्रेडिंग बंद है, इसलिए Zerodha पर कुछ बंद या रद्द नहीं होगा। रुके हुए कार्ड हट जाते हैं।"),
      };
    },
    run: () => [{ method: "POST", path: "chattrade/kill", body: { confirm: "KILL" }, ms: 90000 }], // it waits for the account's queue, then closes one by one
    done: (_i, c, [r]) => {
      const list = [...(r?.live || []), ...(r?.paper || [])];
      const n = (/** @type {string} */ kind) => (r?.live || []).filter((/** @type {Data} */ x) => x.ok && x.kind === kind).length;
      const bad = [...new Set(list.filter((x) => !x.ok).map((x) => x.symbol || x.kind))];
      const lock = c.t("New positions are locked until the next session.", "Agle session tak nayi position lock.", "अगले सत्र तक नई पोज़िशन लॉक।");
      const did = c.t(`${n("exit")} closed, ${n("cancel")} orders cancelled.`, `${n("exit")} band, ${n("cancel")} order cancel.`, `${n("exit")} बंद, ${n("cancel")} ऑर्डर रद्द।`);
      if (bad.length) return { say: `${c.t(`NOT done for ${bad.join(", ")}: close these in Kite now.`, `${bad.join(", ")} me nahi hua: inhe abhi Kite me band karein.`, `${bad.join(", ")} में नहीं हुआ: इन्हें अभी Kite में बंद करें।`)} ${did} ${lock}`, href: view("positions") };
      return { say: `${did} ${lock}`, href: view("positions") };
    },
  },
  "risk.set": {
    title: "My day's limits", group: "risk", role: "trader", reads: () => ["trading/risk"], say: ["Set my daily loss limit to 5000", "Maximum 10 orders a day"],
    card: (i, c, [r]) => (r?.config ? figures(c, c.t("Limits of the day", "Din ki limits", "दिन की सीमाएँ"), [
      { name: c.t("Daily loss limit", "Din ki loss limit", "दिन की नुकसान सीमा"), was: r.config.dailyLoss, now: i.dailyLoss, show: money },
      { name: "Profit lock", was: r.config.profitLock, now: i.profitLock, show: money },
      { name: c.t("Orders a day", "Din ke order", "दिन के ऑर्डर"), was: r.config.maxOrders, now: i.maxOrders, show: num },
      { name: c.t("Open positions", "Open positions", "खुली पोज़िशन"), was: r.config.maxOpen, now: i.maxOpen, show: num },
    ], r.config.enabled ? "" : c.t("The Risk guard is OFF: these limits stop nothing until you turn it ON (\"Turn on the risk guard\").", "Risk guard OFF hai: ON karne tak ye limits kuchh nahi rokengi (\"Risk guard on karo\").", "रिस्क गार्ड बंद है: चालू करने तक ये सीमाएँ कुछ नहीं रोकेंगी (\"रिस्क गार्ड ऑन करो\")।")) : unread(c)),
    // only what was asked: the record keeps the rest, the switch included
    run: (i, [r]) => [{ method: "PUT", path: "trading/risk", body: { ...r.config, enabled: undefined, ...i } }],
    done: (_i, c, [r]) => ({ say: `${done(c, c.t("the day's limits are saved", "din ki limits save", "दिन की सीमाएँ सेव"))}${r?.risk?.enabled === false ? ` ${c.t("The Risk guard is OFF, so they stop nothing yet.", "Risk guard OFF hai, isliye abhi ye kuchh nahi rokengi.", "रिस्क गार्ड बंद है, इसलिए अभी ये कुछ नहीं रोकेंगी।")}` : ""}`, refresh: "controls" }),
  },
  "limits.set": {
    title: "Limits of one order", group: "risk", role: "trader", reads: () => ["trading/status"], say: ["Maximum 200 shares per order"],
    card: (i, c, [s]) => (s?.limits ? figures(c, c.t("Limits of one order", "Ek order ki limits", "एक ऑर्डर की सीमाएँ"), [
      { name: c.t("Shares", "Shares", "शेयर"), was: s.limits.maxQty, now: i.maxQty, show: num },
      { name: c.t("Value", "Value", "राशि"), was: s.limits.maxValue, now: i.maxValue, show: money },
    ]) : unread(c)),
    run: (i, [s]) => [{ method: "PUT", path: "trading/limits", body: { maxQty: s.limits.maxQty, maxValue: s.limits.maxValue, ...i } }],
    done: (_i, c) => ({ say: done(c, c.t("the limits of one order are saved", "ek order ki limits save", "एक ऑर्डर की सीमाएँ सेव")) }),
  },
  "goal.set": {
    title: "My daily goal", group: "risk", role: "trader", reads: () => ["trading/discipline"], say: ["Daily target 2 percent and stop 1 percent"],
    card: (i, c, [g]) => (g?.config ? figures(c, c.t("Daily goal", "Din ka goal", "दिन का लक्ष्य"), [
      { name: label(c.lang, "Target"), was: g.config.targetPct, now: i.targetPct, show: (_c, n) => `${n}%`, risk: false },
      { name: label(c.lang, "Daily stop"), was: g.config.stopPct, now: i.stopPct, show: (_c, n) => `${n}%` },
    ]) : unread(c)),
    run: (i) => [{ method: "PUT", path: "trading/discipline", body: i }],
    done: (_i, c) => ({ say: done(c, c.t("the daily goal is saved", "din ka goal save", "दिन का लक्ष्य सेव")) }),
  },
  "alert.add": {
    title: "Set a price alert", group: "alerts", reads: (i) => [`market/quotes?symbols=${enc(i.symbol)}`], say: ["Alert me when SBIN crosses 800"],
    card: (i, c, [q]) => {
      const last = q?.quotes?.[i.symbol]?.last;
      if (!i.dir && !ok(last)) return unread(c);
      const dir = i.dir || (i.price >= last ? "above" : "below");
      return { title: c.t(`Alert: ${i.symbol} ${dir} ${rs(i.price)}`, `Alert: ${i.symbol} ${rs(i.price)} ke ${dir === "above" ? "upar" : "neeche"}`, `अलर्ट: ${i.symbol} ${rs(i.price)} के ${dir === "above" ? "ऊपर" : "नीचे"}`), rows: [[i.symbol, rs(last), `${dir === "above" ? "≥" : "≤"} ${rs(i.price)}`]] };
    },
    run: (i, [q]) => [{ method: "POST", path: "market/alerts", body: { symbol: i.symbol, price: i.price, dir: i.dir || (i.price >= q?.quotes?.[i.symbol]?.last ? "above" : "below") } }],
    done: (i, c) => ({ say: done(c, c.t(`alert on ${i.symbol} at ${rs(i.price)}`, `${i.symbol} par ${rs(i.price)} ka alert`, `${i.symbol} पर ${rs(i.price)} का अलर्ट`)), href: view("watchlist") }),
  },
  "alert.remove": {
    title: "Remove price alerts", group: "alerts", reads: () => ["market/alerts"], say: ["Remove the SBIN alert", "Remove all alerts"],
    card: (i, c, [a]) => {
      if (!a?.alerts) return unread(c);
      const l = a.alerts.filter((/** @type {Data} */ x) => !i.symbol || x.symbol === i.symbol);
      if (!l.length) return { say: i.symbol ? c.t(`There is no alert on ${i.symbol}.`, `${i.symbol} par koi alert nahi hai.`, `${i.symbol} पर कोई अलर्ट नहीं है।`) : c.t("There are no alerts.", "Koi alert nahi hai.", "कोई अलर्ट नहीं है।") };
      return { title: c.t(`Remove ${l.length} alert${l.length === 1 ? "" : "s"}`, `${l.length} alert hatana`, `${l.length} अलर्ट हटाना`), rows: l.slice(0, 12).map((/** @type {Data} */ x) => [x.symbol, `${x.dir === "below" ? "≤" : "≥"} ${rs(x.price)}`, "—"]) };
    },
    run: (i, [a]) => a.alerts.filter((/** @type {Data} */ x) => !i.symbol || x.symbol === i.symbol).map((/** @type {Data} */ x) => ({ method: "DELETE", path: `market/alerts/${enc(x.id)}` })),
    done: (_i, c, r) => ({ say: done(c, c.t(`${r.length} alert${r.length === 1 ? "" : "s"} removed`, `${r.length} alert hataye`, `${r.length} अलर्ट हटाए`)) }),
  },
  "watchlist.add": {
    title: "Add to my watchlist", group: "watchlist", reads: () => ["market/watchlist"], say: ["Add SBIN to my watchlist"],
    card: (i, c, [w]) => {
      if (!w?.watchlist) return unread(c);
      if (names(w).includes(i.symbol)) return same(c, c.t(`${i.symbol} is in your watchlist`, `${i.symbol} watchlist me hai`, `${i.symbol} वॉचलिस्ट में है`));
      return { title: c.t(`Add ${i.symbol} to the watchlist`, `${i.symbol} watchlist me jodna`, `${i.symbol} को वॉचलिस्ट में जोड़ना`), rows: [[label(c.lang, "Stock"), "—", i.symbol]] };
    },
    run: (i, [w]) => [{ method: "PUT", path: "market/watchlist", body: { symbols: [...names(w), i.symbol] } }],
    done: (i, c) => ({ say: done(c, c.t(`${i.symbol} is in your watchlist`, `${i.symbol} watchlist me`, `${i.symbol} वॉचलिस्ट में`)), href: view("watchlist") }),
  },
  "watchlist.remove": {
    title: "Remove from my watchlist", group: "watchlist", reads: () => ["market/watchlist"], say: ["Remove SBIN from my watchlist"],
    card: (i, c, [w]) => {
      if (!w?.watchlist) return unread(c);
      if (!names(w).includes(i.symbol)) return { say: c.t(`${i.symbol} is not in your watchlist.`, `${i.symbol} aapki watchlist me nahi hai.`, `${i.symbol} आपकी वॉचलिस्ट में नहीं है।`) };
      return { title: c.t(`Remove ${i.symbol} from the watchlist`, `${i.symbol} watchlist se hatana`, `${i.symbol} को वॉचलिस्ट से हटाना`), rows: [[label(c.lang, "Stock"), i.symbol, "—"]] };
    },
    run: (i, [w]) => [{ method: "PUT", path: "market/watchlist", body: { symbols: names(w).filter((x) => x !== i.symbol) } }],
    done: (i, c) => ({ say: done(c, c.t(`${i.symbol} is out of your watchlist`, `${i.symbol} watchlist se hata`, `${i.symbol} वॉचलिस्ट से हटा`)), href: view("watchlist") }),
  },
  "notify.set": {
    title: "Phone messages on or off", group: "preferences", role: "super", reads: () => ["notify"], say: ["Turn off phone messages"],
    card: (i, c, [n]) => {
      if (!n?.kinds) return unread(c);
      const l = Object.entries(n.kinds).filter(([k, v]) => v !== i.on && !(i.on && k === "calls"));
      if (!l.length) return same(c, c.t(`Phone messages ${on(i.on)}`, `Phone messages ${on(i.on)}`, `फ़ोन मैसेज ${i.on ? "चालू" : "बंद"}`));
      return { title: c.t(`Phone messages: ${on(i.on)}`, `Phone messages: ${on(i.on)}`, `फ़ोन मैसेज: ${i.on ? "चालू" : "बंद"}`), rows: l.map(([k, v]) => [KINDS[k] || k, on(v), on(i.on)]), ...(i.on ? {} : { loosens: true, word: "OFF", note: c.t("Warnings about risk and stops stop too.", "Risk aur stop ki chetavni bhi band ho jaati hai.", "रिस्क और स्टॉप की चेतावनी भी बंद हो जाती है।") }) };
    },
    run: (i, [n]) => [{ method: "PUT", path: "notify", body: { kinds: Object.fromEntries(Object.keys(n.kinds).map((k) => [k, k === "calls" && i.on ? n.kinds[k] : i.on])) } }],
    done: (i, c) => ({ say: done(c, c.t(`phone messages ${on(i.on)}`, `phone messages ${on(i.on)}`, `फ़ोन मैसेज ${i.on ? "चालू" : "बंद"}`)) }),
  },
  "pref.set": {
    title: "My preferences", group: "preferences", reads: () => ["prefs"], say: ["Dark theme", "Reply in Hindi", "Read answers aloud", "Hide amounts", "My usual quantity is 50"],
    card: (i, c, [p]) => {
      const q = p?.prefs;
      if (!q) return unread(c);
      const was = i.key === "theme" || i.key === "privacy" ? q[i.key] : { ...CHAT, ...q.chat }[i.key];
      const show = (/** @type {any} */ v) => (v === true ? "ON" : v === false ? "OFF" : i.key === "language" ? /** @type {any} */ ({ auto: c.t("as I write", "jaise main likhun", "जैसे मैं लिखूँ"), en: "English", hi: "हिन्दी", hinglish: "Hinglish" })[v] || String(v) : i.key === "risk" ? `${v}%` : i.key === "quantity" ? num(c, v) : String(v));
      const name = { theme: c.t("Theme", "Theme", "थीम"), language: c.t("Language of replies", "Jawab ki bhasha", "जवाब की भाषा"), voice: c.t("Spoken replies", "Bolkar jawab", "बोलकर जवाब"), quantity: c.t("Usual quantity", "Aam quantity", "सामान्य क्वांटिटी"), risk: c.t("Risk per trade", "Har trade ka risk", "हर ट्रेड का रिस्क"), privacy: c.t("Hide amounts", "Amount chhupana", "राशि छिपाना") }[/** @type {"theme"} */ (i.key)];
      if (was === i.value) return same(c, `${name}: ${show(was)}`);
      if (i.key === "risk" && !(i.value >= 0.1 && i.value <= 2)) return { say: c.t("Risk per trade can be 0.1% to 2%.", "Har trade ka risk 0.1% se 2% tak ho sakta hai.", "हर ट्रेड का रिस्क 0.1% से 2% तक हो सकता है।") };
      if (i.key === "quantity" && !(i.value >= 0 && i.value <= 100000)) return { say: c.t("The usual quantity can be up to 1,00,000 shares.", "Aam quantity 1,00,000 share tak ho sakti hai.", "सामान्य क्वांटिटी 1,00,000 शेयर तक हो सकती है।") };
      const up = i.key === "risk" && looser(was, i.value);
      return { title: `${name}: ${show(i.value)}`, rows: [[name, show(was), show(i.value)]], ...(up ? { loosens: true, word: String(i.value) } : {}) };
    },
    run: (i) => [{ method: "PUT", path: "prefs", body: i.key === "theme" || i.key === "privacy" ? { [i.key]: i.value } : { chat: { [i.key]: i.value } } }],
    done: (_i, c) => ({ say: done(c, c.t("saved", "save", "सेव")), refresh: "prefs" }),
  },
};
const names = (/** @type {Data} */ w) => /** @type {string[]} */ ((w?.watchlist || []).map((/** @type {Data} */ x) => (typeof x === "string" ? x : x.symbol)));
/** @type {Record<string, string>} */ const KINDS = { alerts: "Price alerts", risk: "Risk", dayReport: "Day report", ops: "System", stops: "Stops", calls: "Calls", trades: "Trades", market: "Market" };

module.exports = { CHANGES, NAMES, at };

// server/brain/more.js
// 2 Jan 2027: the rest of what the screens show, each in a few lines (the shapes are those of reads.js), and the two actions that cover
// every setting and every job of settings.js.
"use strict";

const { label, rs, pc, clock } = require("./words");
const { view } = require("./reads");
const S = require("./settings");

/** @typedef {any} Data */
/** @typedef {import("./reads").Say} Say */
/** @typedef {import("./reads").Out} Out */

const not = (/** @type {Say} */ c, /** @type {string} */ why = "") => ({ say: `${c.t("This cannot be read just now.", "Ye abhi padha nahi ja saka.", "यह अभी पढ़ा नहीं जा सका।")}${why ? ` ${why}` : ""}` });
const ON = (/** @type {unknown} */ x) => (x ? "ON" : "OFF");
const H = (/** @type {Say} */ c, /** @type {string[]} */ ...h) => h.map((x) => label(c.lang, x));
const ist = (/** @type {number} */ now) => new Date(now + 5.5 * 3600000).toISOString().slice(0, 10);
const named = (/** @type {string} */ d) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/** @type {Record<string, { title: string, group: string, role?: string, reads: (i: Data, now?: number) => string[], answer: (d: Data[], i: Data, c: Say) => Out, say: string[] }>} */
const MORE = {
  "calendar.events": {
    title: "Events of the coming days", group: "market", reads: (_i, now = Date.now()) => [`calendar/year?year=${ist(now).slice(0, 4)}`], say: ["Any big event this week?"],
    answer: ([y], _i, c) => {
      if (!y?.days) return not(c);
      const from = ist(c.now);
      const to = ist(c.now + 7 * 86400000);
      const rows = Object.entries(y.days).filter(([d]) => d >= from && d <= to).flatMap(([d, x]) => [...(x.holiday ? [[named(d), x.holiday]] : []), ...(x.events || []).map((/** @type {Data} */ e) => [named(d), String(e.title || e.name || e.text || e.kind || "")])]).filter((r) => r[1]).slice(0, 12);
      return rows.length ? { say: c.t(`${rows.length} in the next seven days:`, `Agle saat din me ${rows.length}:`, `अगले सात दिन में ${rows.length}:`), table: { head: H(c, "Date", "Event"), rows }, href: view("calendar") } : { say: c.t("Nothing is marked for the next seven days.", "Agle saat din ke liye kuchh nahi likha hai.", "अगले सात दिन के लिए कुछ दर्ज नहीं है।"), href: view("calendar") };
    },
  },
  "autopilot.show": {
    title: "What the Autopilot is doing", group: "advisory", role: "super", reads: () => ["autopilot"], say: ["Autopilot status"],
    answer: ([a], _i, c) => {
      if (!a?.settings) return not(c);
      const p = a.proposals || [];
      return {
        say: c.t(`Autopilot is ${ON(a.on)}; ${p.length} proposal${p.length === 1 ? "" : "s"} now.`, `Autopilot ${ON(a.on)} hai; abhi ${p.length} proposal.`, `ऑटोपायलट ${a.on ? "चालू" : "बंद"} है; अभी ${p.length} प्रस्ताव।`),
        facts: [{ k: c.t("Risk of a trade", "Ek trade ka risk", "एक ट्रेड का रिस्क"), v: `${a.settings.riskPct}%` }, { k: c.t("Practice capital", "Practice capital", "अभ्यास पूँजी"), v: rs(a.settings.practice, 0) }],
        ...(p.length ? { table: { head: H(c, "Stock", "Side", "Entry", "Stop-loss", "Target"), rows: p.slice(0, 8).map((/** @type {Data} */ x) => [{ v: x.symbol, sym: true }, String(x.side || x.direction || ""), rs(x.entry), rs(x.stop), rs(x.target)]) } } : {}),
        href: view("autopilot"),
      };
    },
  },
  "exitguard.show": {
    title: "What the Exit Guard is watching", group: "risk", role: "super", reads: () => ["trading/exit-guard"], say: ["What is the Exit Guard watching?"],
    answer: ([g], _i, c) => {
      if (!g?.settings) return not(c);
      const p = g.proposals || [];
      return { say: c.t(`Exit Guard is ${ON(g.settings.enabled)}; ${p.length} waiting for your answer, ${(g.watching || []).length} watched.`, `Exit Guard ${ON(g.settings.enabled)} hai; ${p.length} aapke jawab ke intezaar me, ${(g.watching || []).length} par nazar.`, `एग्ज़िट गार्ड ${g.settings.enabled ? "चालू" : "बंद"} है; ${p.length} आपके जवाब के इंतज़ार में, ${(g.watching || []).length} पर नज़र।`), ...(p.length ? { list: p.slice(0, 6).map((/** @type {Data} */ x) => ({ t: `${x.symbol}: ${x.title || x.why || ""}` })) } : g.why ? { note: String(g.why) } : {}), href: view("account") };
    },
  },
  "paper.show": {
    title: "Practice trades and their record", group: "reports", reads: () => ["paper"], say: ["How are the practice trades doing?"],
    answer: ([p], _i, c) => {
      if (!p?.tested) return not(c);
      const a = p.tested.all;
      return { say: a.finished ? c.t(`${a.finished} practice trades: ${a.winPct}% won, ${a.netR}R in all.`, `${a.finished} practice trade: ${a.winPct}% jeete, kul ${a.netR}R.`, `${a.finished} अभ्यास ट्रेड: ${a.winPct}% जीते, कुल ${a.netR}R।`) : c.t("No practice trade has finished yet.", "Abhi koi practice trade poora nahi hua.", "अभी कोई अभ्यास ट्रेड पूरा नहीं हुआ।"), facts: [{ k: c.t("Today", "Aaj", "आज"), v: String(p.today?.trades?.length || 0) }, { k: c.t("Open", "Khule", "खुले"), v: String(a.open) }], href: view("paper") };
    },
  },
  "stock.history": {
    title: "How a stock has behaved", group: "stock", reads: (i) => [`market/behaviour/${encodeURIComponent(i.symbol)}`], say: ["How has SBIN behaved over the year?"],
    answer: ([b], i, c) => {
      if (!b?.available) return not(c, b?.reason);
      const p = b.price;
      return {
        symbol: i.symbol, say: c.t(`${i.symbol} is ${pc(p.changePct?.y1)} over a year and sits at ${Math.round(p.pos52Pct)}% of its 52-week range.`, `${i.symbol} ek saal me ${pc(p.changePct?.y1)}, 52-week range ke ${Math.round(p.pos52Pct)}% par.`, `${i.symbol} एक साल में ${pc(p.changePct?.y1)}, 52 हफ़्ते की रेंज के ${Math.round(p.pos52Pct)}% पर।`),
        facts: [{ k: "1 W", v: pc(p.changePct?.w1) }, { k: "1 M", v: pc(p.changePct?.m1) }, { k: "3 M", v: pc(p.changePct?.m3) }, { k: "52W High", v: rs(p.high52) }, { k: "52W Low", v: rs(p.low52) }, { k: c.t("Usual daily range", "Roz ki aam range", "रोज़ की सामान्य रेंज"), v: `${b.volatility?.avgRangePct}%` }], href: `${view("research")}&s=${encodeURIComponent(i.symbol)}`,
      };
    },
  },
  "automation.show": {
    title: "What runs by itself", group: "system", role: "super", reads: () => ["automation"], say: ["What is running by itself?"],
    answer: ([a], _i, c) => {
      if (!a?.duties) return not(c);
      const bad = a.duties.filter((/** @type {Data} */ d) => d.lastError);
      return { say: c.t(`${a.running ? `Running now: ${a.running.name || a.running}. ` : ""}${a.behind} of ${a.duties.length} jobs are waiting for their time.`, `${a.running ? `Abhi chal raha: ${a.running.name || a.running}. ` : ""}${a.duties.length} me se ${a.behind} kaam apne samay ke intezaar me.`, `${a.running ? `अभी चल रहा: ${a.running.name || a.running}। ` : ""}${a.duties.length} में से ${a.behind} काम अपने समय के इंतज़ार में।`), ...(bad.length ? { list: bad.slice(0, 6).map((/** @type {Data} */ d) => ({ t: d.name, s: d.lastError })) } : {}), href: "/vdesk/health" };
    },
  },
  "warning.list": {
    title: "Urgent notices", group: "alerts", role: "super", reads: () => ["alerts/critical"], say: ["Any urgent notice?"],
    answer: ([a], _i, c) => {
      if (!Array.isArray(a?.items)) return not(c);
      return a.items.length ? { say: c.t(`${a.items.length} notices:`, `${a.items.length} soochna:`, `${a.items.length} सूचनाएँ:`), list: a.items.slice(-8).reverse().map((/** @type {Data} */ x) => ({ t: String(x.title || x.text || ""), s: x.at ? clock(x.at) : "" })) } : { say: c.t("There is no urgent notice.", "Koi zaroori soochna nahi hai.", "कोई ज़रूरी सूचना नहीं है।") };
    },
  },
  "ai.asks": {
    title: "AI requests waiting for my yes", group: "ai", reads: () => ["ai/asks"], say: ["Is the AI waiting for my permission?"],
    answer: ([a], _i, c) => {
      if (!Array.isArray(a?.asks)) return not(c);
      return a.asks.length ? { say: c.t(`${a.asks.length} waiting:`, `${a.asks.length} intezaar me:`, `${a.asks.length} इंतज़ार में:`), list: a.asks.slice(0, 8).map((/** @type {Data} */ x) => ({ t: String(x.title || x.name || x.feature || x.key) })), href: "/vdesk/ai" } : { say: c.t("No AI request is waiting.", "Koi AI request intezaar me nahi.", "कोई AI अनुरोध इंतज़ार में नहीं।") };
    },
  },
  "expense.show": {
    title: "My expenses this month", group: "reports", role: "super", reads: () => ["expenses"], say: ["My expenses this month"],
    answer: ([e], _i, c) => {
      if (!Array.isArray(e?.items)) return not(c);
      const m = String(e.today || ist(c.now)).slice(0, 7);
      const l = e.items.filter((/** @type {Data} */ x) => String(x.date || "").startsWith(m));
      const sum = l.reduce((/** @type {number} */ n, /** @type {Data} */ x) => n + (Number(x.amount) || 0), 0);
      return { say: l.length ? c.t(`${l.length} entries this month: ${c.money(sum).replace("+", "")}.`, `Is mahine ${l.length} entry: ${c.money(sum).replace("+", "")}.`, `इस महीने ${l.length} प्रविष्टि: ${c.money(sum).replace("+", "")}।`) : c.t("No expense is written for this month.", "Is mahine ka koi kharch nahi likha hai.", "इस महीने का कोई ख़र्च दर्ज नहीं है।"), href: "/vdesk/expenses" };
    },
  },
  "loan.show": {
    title: "My loans and the next payment", group: "reports", role: "super", reads: () => ["loans"], say: ["When is my next loan payment?"],
    answer: ([l], _i, c) => {
      const t = l?.totals;
      if (!t) return not(c);
      if (!t.loans) return { say: c.t("No loan is written here.", "Yahan koi loan nahi likha hai.", "यहाँ कोई लोन दर्ज नहीं है।"), href: "/vdesk/loans" };
      const hide = (/** @type {unknown} */ n) => c.money(n).replace("+", "");
      return { say: c.t(`${t.active} open loan${t.active === 1 ? "" : "s"}, ${hide(t.outstanding)} outstanding.`, `${t.active} loan khule, ${hide(t.outstanding)} baaki.`, `${t.active} लोन खुले, ${hide(t.outstanding)} बाकी।`), facts: [{ k: c.t("Each month", "Har mahine", "हर महीने"), v: hide(t.emiPerMonth) }, ...(t.next?.date ? [{ k: c.t("Next", "Agla", "अगला"), v: named(t.next.date) }] : [])], href: "/vdesk/loans" };
    },
  },
  "setting.show": {
    title: "My settings", group: "preferences", role: "trader", reads: (i) => (i.setting ? [/** @type {S.Setting} */ (S.settingOf(i.setting)).get] : PATHS), say: ["Show all my settings", "What is the trailing stop distance?"],
    answer: (d, i, c) => {
      if (i.setting) {
        const s = /** @type {S.Setting} */ (S.settingOf(i.setting));
        const v = S.dig(d[0], s.at);
        if (v === undefined) return not(c);
        return { say: `${s.label}: ${S.shown(s, v)}.`, facts: [{ k: c.t("It can be", "Ho sakta hai", "हो सकता है"), v: S.range(s) }] };
      }
      const rows = S.SETTINGS.map((s) => ({ s, v: S.dig(d[PATHS.indexOf(s.get)], s.at) })).filter((x) => x.v !== undefined).map(({ s, v }) => [s.label, S.shown(s, v)]);
      return rows.length ? { say: c.t("Your settings. To change one, say its name and the new value.", "Aapki settings. Badalne ke liye naam aur naya value kahein.", "आपकी सेटिंग। बदलने के लिए नाम और नया मान कहें।"), table: { head: [c.t("Setting", "Setting", "सेटिंग"), label(c.lang, "Now")], rows } } : not(c);
    },
  },
};
const PATHS = [...new Set(S.SETTINGS.map((s) => s.get))];

/** @type {Record<string, { title: string, group: string, role?: string, reads: (i: Data) => string[], card: (i: Data, c: Say, d: Data[]) => Data, run: (i: Data, d: Data[], c: Say) => { method: string, path: string, body?: Data }[], done: (i: Data, c: Say, r: Data[]) => Data, say: string[] }>} */
const DO = {
  "setting.set": {
    title: "Change a setting", group: "preferences", role: "trader", reads: (i) => [/** @type {S.Setting} */ (S.settingOf(i.setting)).get], say: ["Set the trailing stop distance to 0.6%", "Turn off order messages", "Trading off time 3:20 pm"],
    card: (i, c, [d]) => {
      const s = /** @type {S.Setting} */ (S.settingOf(i.setting));
      const was = S.dig(d, s.at);
      if (was === undefined) return { say: c.t("This setting could not be read just now, so nothing was prepared.", "Ye setting abhi padhi nahi ja saki, isliye kuchh taiyaar nahi kiya.", "यह सेटिंग अभी पढ़ी नहीं जा सकी, इसलिए कुछ तैयार नहीं किया।") };
      const to = S.valueFor(s, i.to);
      if (to === undefined) return { say: `${s.label}: ${c.t("it can be", "ho sakta hai", "हो सकता है")} ${S.range(s)}.` };
      if (to === was) return { say: c.t(`${s.label}: it is already ${S.shown(s, was)}.`, `${s.label}: ye pehle se ${S.shown(s, was)} hai.`, `${s.label}: यह पहले से ${S.shown(s, was)} है।`) };
      const loose = S.loosens(s, was, to);
      return { title: `${s.label}: ${S.shown(s, to)}`, rows: [[s.label, S.shown(s, was), S.shown(s, to)]], ...(loose ? { loosens: true, word: typeof to === "boolean" ? ON(to) : String(to) } : {}) };
    },
    run: (i) => {
      const s = /** @type {S.Setting} */ (S.settingOf(i.setting));
      return [{ method: s.put[0], path: s.put[1], body: S.nest(s.body, S.valueFor(s, i.to)) }];
    },
    done: (i, c) => ({ say: c.t("Done: saved.", "Ho gaya: save.", "हो गया: सेव।"), refresh: /^look\./.test(i.setting) ? "prefs" : "controls" }),
  },
  "job.run": {
    title: "Start a job now", group: "system", role: "trader", reads: () => [], say: ["Take a backup now", "Refresh the news", "Send a test message"],
    card: (i, c) => {
      const j = /** @type {NonNullable<ReturnType<typeof S.jobOf>>} */ (S.jobOf(i.job));
      return { title: j.label, rows: [[j.label, "—", c.t("now", "abhi", "अभी")]], ...(j.loose ? { loosens: true, word: j.loose } : {}) };
    },
    run: (i) => {
      const j = /** @type {NonNullable<ReturnType<typeof S.jobOf>>} */ (S.jobOf(i.job));
      return [{ method: "POST", path: j.post, body: j.body || {} }];
    },
    done: (i, c) => {
      const j = /** @type {NonNullable<ReturnType<typeof S.jobOf>>} */ (S.jobOf(i.job));
      return { say: c.t(`Started: ${j.label}.`, `Shuru: ${j.label}.`, `शुरू: ${j.label}।`) };
    },
  },
};

module.exports = { MORE, DO };

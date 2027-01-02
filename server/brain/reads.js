"use strict";
// What TradeAI answers from DrishtiAI's own data, without any AI (2 January 2027). Each action names the addresses of the app it
// reads (the same ones the screens read, so the chat and a screen can never say two things) and turns them into a short answer in
// the person's language: one sentence, the figures, a small table, and where to see more. A figure that could not be read is said
// so; nothing is filled in.
//
// answer(d, i, c): d the data in the order of `reads`, i the action's input, c { t, lang, money, now } (service.js)

const { label, rs, pc, count, tone, clock, span, ok } = require("./words");

/** @typedef {any} Data */
/** @typedef {{ t: (en: string, hinglish: string, hi: string) => string, lang: string, money: (n: unknown) => string, plain: (n: unknown, d?: number) => string, now: number }} Say */
/** @typedef {{ k: string, v: string, tone?: string }} Fact */
/** @typedef {{ say: string, facts?: Fact[], table?: { head: string[], rows: (string | { v: string, tone?: string, sym?: boolean })[][] }, list?: { t: string, s?: string, href?: string }[], note?: string, more?: { label: string, say: string }[], href?: string, symbol?: string }} Out */

const DESK = "/vdesk/stock-report";
const at = (/** @type {string} */ s) => `${DESK}?s=${encodeURIComponent(s)}`;
const view = (/** @type {string} */ v) => `${DESK}?view=${v}`;
const enc = encodeURIComponent;
const fact = (/** @type {Say} */ c, /** @type {string} */ k, /** @type {string} */ v, /** @type {string} */ t = "") => ({ k: label(c.lang, k), v, ...(t ? { tone: t } : {}) });
const facts = (/** @type {(Fact | null | false | "" | undefined)[]} */ ...x) => /** @type {Fact[]} */ (x.filter((f) => f && f.v && f.v !== "—"));
const sym = (/** @type {string} */ s) => ({ v: s, sym: true });
const cell = (/** @type {string} */ v, /** @type {unknown} */ n) => ({ v, tone: tone(n) });
const heads = (/** @type {Say} */ c, /** @type {string[]} */ ...h) => h.map((x) => label(c.lang, x));
const notNow = (/** @type {Say} */ c, /** @type {string} */ why = "") => ({ say: `${c.t("This cannot be read just now.", "Ye abhi padha nahi ja saka.", "यह अभी पढ़ा नहीं जा सका।")}${why ? ` ${why}` : ""}` });
const sideWord = (/** @type {Say} */ c, /** @type {any} */ s) => (/^(long|up|buy)/i.test(String(s)) || s === 1 ? c.t("▲ up", "▲ upar", "▲ ऊपर") : /^(short|down|sell)/i.test(String(s)) || s === -1 ? c.t("▼ down", "▼ neeche", "▼ नीचे") : "—");
const open = (/** @type {Data} */ list) => (Array.isArray(list) ? list : []).filter((/** @type {Data} */ p) => p.quantity && p.product === "MIS");
const PENDING = /^(OPEN|TRIGGER PENDING|AMO REQ RECEIVED|VALIDATION PENDING|PUT ORDER REQ RECEIVED|OPEN PENDING|MODIFY PENDING|MODIFY VALIDATION PENDING)$/;

/** @type {Record<string, { title: string, group: string, role?: string, reads: (i: Data, now?: number) => string[], answer: (d: Data[], i: Data, c: Say) => Out, say: string[] }>} */
const READS = {
  /* ------------------------------------------------------------------------------------------------- the market */
  "market.status": {
    title: "Market status and time to close", group: "market", reads: () => ["market/next-session"], say: ["Is the market open?"],
    answer: ([s], _i, c) => {
      if (!s?.today) return notNow(c);

      const o = s.session?.phase === "open";
      const close = s.today.closeClock || "3:30 PM";
      const mins = o ? minsTo(close, c.now) : null;

      return {
        say: o ? c.t(`The market is open. ${span(c.lang, mins)} left until ${close}.`, `Market khula hai. ${close} tak ${span(c.lang, mins)} bache hain.`, `बाज़ार खुला है। ${close} तक ${span(c.lang, mins)} बचे हैं।`) : c.t(`The market is closed. It next opens on ${s.next?.label || "the next trading day"} at ${s.next?.openClock || "9:15 AM"}.`, `Market band hai. Agli baar ${s.next?.label || ""} ko ${s.next?.openClock || "9:15 AM"} par khulega.`, `बाज़ार बंद है। अगली बार ${s.next?.label || ""} को ${s.next?.openClock || "9:15 AM"} पर खुलेगा।`),
        facts: facts(fact(c, "Status", s.today.text || ""), o && fact(c, "Time left", span(c.lang, mins)), fact(c, "Next session", s.next?.label || "")),
      };
    },
  },
  "market.holiday": {
    title: "Next trading day and holidays", group: "market", reads: () => ["market/next-session"], say: ["When is the next market holiday?"],
    answer: ([s], _i, c) => {
      if (!s?.next) return notNow(c);
      const h = (s.upcoming || [])[0];
      return {
        say: `${c.t(`The next trading day is ${s.next.label}.`, `Agla trading din ${s.next.label} hai.`, `अगला ट्रेडिंग दिन ${s.next.label} है।`)}${h ? ` ${c.t(`The next holiday is ${h.name}, ${h.short}.`, `Agli chhutti ${h.name}, ${h.short} ko hai.`, `अगली छुट्टी ${h.name}, ${h.short} को है।`)}` : ""}`,
        table: (s.upcoming || []).length ? { head: heads(c, "Holiday", "Date"), rows: s.upcoming.slice(0, 6).map((/** @type {Data} */ x) => [x.name, x.short]) } : undefined,
        href: view("calendar"),
      };
    },
  },
  "market.expiry": {
    title: "Next expiry", group: "market", reads: () => ["market/expiries"], say: ["When is the next expiry?"],
    answer: ([e], _i, c) => {
      const n = (e?.exchanges || []).find((/** @type {Data} */ x) => x.id === "NSE") || e?.exchanges?.[0];
      if (!n?.next) return notNow(c);
      return { say: c.t(`The next NSE expiry is ${n.next.day}, ${n.next.date} (${n.next.what}).`, `NSE ki agli expiry ${n.next.day}, ${n.next.date} ko hai (${n.next.what}).`, `NSE की अगली एक्सपायरी ${n.next.day}, ${n.next.date} को है (${n.next.what})।`), facts: facts(fact(c, "Expiry", `${n.next.date} · ${n.next.kind}`), n.nextMonthly && { k: n.nextMonthly.kind, v: n.nextMonthly.date }), href: view("calendar") };
    },
  },
  "market.overview": {
    title: "How the market is", group: "market", reads: () => ["market/context"], say: ["How is the market?"],
    answer: ([m], _i, c) => {
      if (!m?.available || !m.nifty) return notNow(c, m?.reason);
      const up = m.nifty.changePct >= 0;
      const b = m.breadth || {};
      return {
        say: c.t(`NIFTY is at ${c.plain(m.nifty.last)}, ${up ? "up" : "down"} ${pc(Math.abs(m.nifty.changePct)).replace("+", "")} today. ${m.tide?.summary || ""}`, `NIFTY ${c.plain(m.nifty.last)} par hai, aaj ${pc(Math.abs(m.nifty.changePct)).replace("+", "")} ${up ? "upar" : "neeche"}.`, `निफ़्टी ${c.plain(m.nifty.last)} पर है, आज ${pc(Math.abs(m.nifty.changePct)).replace("+", "")} ${up ? "ऊपर" : "नीचे"}।`).trim(),
        facts: facts({ k: "NIFTY 50", v: `${c.plain(m.nifty.last)} · ${pc(m.nifty.changePct)}`, tone: tone(m.nifty.changePct) }, m.sensex && { k: "SENSEX", v: `${c.plain(m.sensex.last)} · ${pc(m.sensex.changePct)}`, tone: tone(m.sensex.changePct) }, m.vix && { k: "India VIX", v: `${c.plain(m.vix.last)} · ${pc(m.vix.changePct)}` }, fact(c, "High", c.plain(m.nifty.high)), fact(c, "Low", c.plain(m.nifty.low)), m.tide && fact(c, "Market", `${m.tide.label} (${m.tide.score > 0 ? "+" : ""}${m.tide.score})`, tone(m.tide.score)), b.total ? { k: "▲ / ▼", v: `${b.up} / ${b.down}` } : null),
        href: view("now"),
      };
    },
  },
  "market.vix": {
    title: "India VIX", group: "market", reads: () => ["market/context"], say: ["What is India VIX now?"],
    answer: ([m], _i, c) => (m?.vix && ok(m.vix.last) ? { say: c.t(`India VIX is ${c.plain(m.vix.last)} (${pc(m.vix.changePct)} today), ${m.vix.level || "normal"}.`, `India VIX ${c.plain(m.vix.last)} hai (aaj ${pc(m.vix.changePct)}).`, `इंडिया VIX ${c.plain(m.vix.last)} है (आज ${pc(m.vix.changePct)})।`), facts: [{ k: "India VIX", v: c.plain(m.vix.last) }, fact(c, "Day", pc(m.vix.changePct))] } : notNow(c, m?.reason)),
  },
  "market.sectors": {
    title: "Sectors today", group: "market", reads: () => ["market/context"], say: ["Which sectors are strong today?"],
    answer: ([m], _i, c) => {
      const s = (m?.sectors || []).filter((/** @type {Data} */ x) => ok(x.changePct)).sort((/** @type {Data} */ a, /** @type {Data} */ b) => b.changePct - a.changePct);
      if (!s.length) return notNow(c, m?.reason);
      const w = s[s.length - 1];
      return { say: c.t(`${s[0].name} leads at ${pc(s[0].changePct)}; ${w.name} is weakest at ${pc(w.changePct)}.`, `${s[0].name} sabse aage hai (${pc(s[0].changePct)}), ${w.name} sabse kamzor (${pc(w.changePct)}).`, `${s[0].name} सबसे आगे है (${pc(s[0].changePct)}), ${w.name} सबसे कमज़ोर (${pc(w.changePct)})।`), table: { head: heads(c, "Sector", "Day"), rows: s.slice(0, 14).map((/** @type {Data} */ x) => [x.name, cell(pc(x.changePct), x.changePct)]) } };
    },
  },
  "market.movers": {
    title: "Top gainers and losers", group: "market", reads: () => ["market/screener/board"], say: ["Top gainers", "Top losers"],
    answer: ([b], i, c) => {
      const up = i.dir !== "down";
      const r = (b?.rows || []).filter((/** @type {Data} */ x) => ok(x.changePct) && (up ? x.changePct > 0 : x.changePct < 0)).sort((/** @type {Data} */ a, /** @type {Data} */ z) => (up ? z.changePct - a.changePct : a.changePct - z.changePct)).slice(0, 10);
      if (!b?.rows) return notNow(c, b?.reason);
      const where = b.index?.name || "NIFTY 50";
      if (!r.length) return { say: c.t(`No stock of ${where} is ${up ? "up" : "down"} just now.`, `${where} ka koi stock abhi ${up ? "upar" : "neeche"} nahi hai.`, `${where} का कोई शेयर अभी ${up ? "ऊपर" : "नीचे"} नहीं है।`) };
      return { say: up ? c.t(`${r[0].symbol} leads ${where} at ${pc(r[0].changePct)}.`, `${where} me ${r[0].symbol} sabse upar hai (${pc(r[0].changePct)}).`, `${where} में ${r[0].symbol} सबसे ऊपर है (${pc(r[0].changePct)})।`) : c.t(`${r[0].symbol} has fallen the most in ${where}, ${pc(r[0].changePct)}.`, `${where} me ${r[0].symbol} sabse zyada gira hai (${pc(r[0].changePct)}).`, `${where} में ${r[0].symbol} सबसे ज़्यादा गिरा है (${pc(r[0].changePct)})।`), table: priceTable(c, r), href: view("screener") };
    },
  },
  "market.global": {
    title: "World markets", group: "market", reads: () => ["market/global"], say: ["How are the global markets?"],
    answer: ([g], _i, c) => {
      const m = g?.quotes?.markets || [];
      if (!m.length) return notNow(c, g?.quotes?.reason);
      return { say: c.t("The world's markets as last read:", "Duniya ke bazaar, jaise abhi padhe gaye:", "दुनिया के बाज़ार, जैसे अभी पढ़े गए:"), table: { head: heads(c, "Market", "Last", "Day"), rows: m.slice(0, 14).map((/** @type {Data} */ x) => [x.name, c.plain(x.last ?? x.price), cell(pc(x.changePct), x.changePct)]) } };
    },
  },
  "market.options": {
    title: "Option chain readings", group: "market", reads: (i) => [`market/options/${enc(i.symbol)}`, "market/setup"], say: ["NIFTY PCR and max pain"],
    answer: ([o, s], i, c) => {
      const bank = i.symbol === "BANKNIFTY";
      const pcr = o?.available ? o.pcr ?? o.summary?.pcr : bank ? s?.pcr?.bank : i.symbol === "NIFTY" ? s?.pcr?.nifty : null;
      const pain = o?.available ? o.maxPain ?? o.summary?.maxPain : bank ? s?.maxPain?.bank : i.symbol === "NIFTY" ? s?.maxPain?.nifty : null;
      if (!ok(pcr) && !ok(pain)) return notNow(c, o?.reason);
      return { say: c.t(`${i.symbol}: put-call ratio ${c.plain(pcr)}, max pain ${c.plain(pain)}.`, `${i.symbol}: put-call ratio ${c.plain(pcr)}, max pain ${c.plain(pain)}.`, `${i.symbol}: पुट-कॉल रेशियो ${c.plain(pcr)}, मैक्स पेन ${c.plain(pain)}।`), facts: facts({ k: "PCR", v: c.plain(pcr) }, fact(c, "Max pain", c.plain(pain)), (o?.expiry || s?.pcr?.expiry) && fact(c, "Expiry", String(o?.expiry || s.pcr.expiry))), note: c.t("A reading of open interest, not a forecast. DrishtiAI trades shares only.", "Ye open interest ki reading hai, forecast nahi. DrishtiAI sirf shares me trade karta hai.", "यह ओपन इंटरेस्ट की रीडिंग है, अनुमान नहीं। DrishtiAI सिर्फ़ शेयरों में ट्रेड करता है।"), href: view("setup") };
    },
  },

  /* -------------------------------------------------------------------------------------------------- one stock */
  "stock.quote": {
    title: "Price of a stock", group: "stock", reads: (i) => [`market/quotes?symbols=${enc(i.symbol)}`], say: ["SBIN price"],
    answer: ([d], i, c) => {
      const q = d?.quotes?.[i.symbol];
      if (!q || !ok(q.last)) return notNow(c, c.t(`There is no price for ${i.symbol}.`, `${i.symbol} ka bhav nahi mila.`, `${i.symbol} का भाव नहीं मिला।`));
      const u = q.changePct >= 0;
      const p = pc(Math.abs(q.changePct)).replace("+", "");
      return {
        symbol: i.symbol,
        say: c.t(`${i.symbol} is at ${rs(q.last)}, ${u ? "up" : "down"} ${p} today.`, `${i.symbol} ${rs(q.last)} par hai, aaj ${p} ${u ? "upar" : "neeche"}.`, `${i.symbol} ${rs(q.last)} पर है, आज ${p} ${u ? "ऊपर" : "नीचे"}।`),
        facts: facts(fact(c, "Price", rs(q.last), tone(q.changePct)), fact(c, "Day", pc(q.changePct), tone(q.changePct)), fact(c, "Open", rs(q.open)), fact(c, "High", rs(q.high)), fact(c, "Low", rs(q.low)), fact(c, "Previous close", rs(q.prevClose)), fact(c, "VWAP", rs(q.avgPrice)), fact(c, "Volume", count(q.volume)), fact(c, "Upper circuit", rs(q.upperCircuit)), fact(c, "Lower circuit", rs(q.lowerCircuit))),
        more: about(c, i.symbol), href: at(i.symbol),
      };
    },
  },
  "stock.levels": {
    title: "Support, resistance and VWAP", group: "stock", reads: (i) => [`market/verdict/${enc(i.symbol)}`, `ai/outlook/${enc(i.symbol)}`], say: ["SBIN support and resistance"],
    answer: ([v, o], i, c) => {
      const last = v?.last ?? o?.last;
      const pv = o?.pivots || {};
      const all = [...(v?.ladder || []).map((/** @type {Data} */ l) => ({ n: l.label, p: l.price })), ...Object.entries(pv).map(([k, p]) => ({ n: k.toUpperCase(), p }))].filter((l) => ok(l.p));
      if (!ok(last) || !all.length) return notNow(c, v?.reason || o?.reason);
      const uniq = (/** @type {{ n: string, p: number }[]} */ l) => l.filter((x, k) => !l.slice(0, k).some((y) => Math.abs(y.p - x.p) < x.p * 0.0005)).slice(0, 4);
      const above = uniq(/** @type {any[]} */ (all).filter((l) => l.p > last).sort((a, b) => a.p - b.p));
      const below = uniq(/** @type {any[]} */ (all).filter((l) => l.p < last).sort((a, b) => b.p - a.p));
      const s = below[0];
      const r = above[0];
      return {
        symbol: i.symbol,
        say: c.t(`${i.symbol} at ${rs(last)}: nearest support ${rs(s?.p)}, nearest resistance ${rs(r?.p)}.`, `${i.symbol} ${rs(last)} par: sabse paas ka support ${rs(s?.p)}, resistance ${rs(r?.p)}.`, `${i.symbol} ${rs(last)} पर: सबसे पास का सपोर्ट ${rs(s?.p)}, रेज़िस्टेंस ${rs(r?.p)}।`),
        table: { head: [label(c.lang, "Resistance"), "", label(c.lang, "Support"), ""], rows: [0, 1, 2, 3].filter((k) => above[k] || below[k]).map((k) => [above[k] ? rs(above[k].p) : "", above[k]?.n || "", below[k] ? rs(below[k].p) : "", below[k]?.n || ""]) },
        facts: facts(fact(c, "VWAP", rs(v?.intraday?.vwap)), fact(c, "Pivot", rs(pv.p))),
        more: about(c, i.symbol, "levels"), href: at(i.symbol),
      };
    },
  },
  "stock.forecast": {
    title: "Forecast for a stock", group: "stock", reads: (i) => [`market/bestcast/${enc(i.symbol)}`, `ai/outlook/${enc(i.symbol)}`, `market/core/${enc(i.symbol)}`], say: ["SBIN forecast"],
    answer: ([b, o, k], i, c) => {
      const hz = b?.available ? (b.horizons || []).slice(0, 4) : [];
      if (!hz.length && !o?.available) return notNow(c, b?.reason || o?.reason);
      const r = o?.range;
      const dir = o?.lean === "up" ? c.t("leans up", "upar ki taraf jhukaav", "ऊपर की ओर झुकाव") : o?.lean === "down" ? c.t("leans down", "neeche ki taraf jhukaav", "नीचे की ओर झुकाव") : c.t("no clear lean", "koi saaf jhukaav nahi", "कोई साफ़ झुकाव नहीं");
      return {
        symbol: i.symbol,
        say: `${i.symbol}: ${c.t("next session", "agla session", "अगला सत्र")} ${dir}${r ? `, ${c.t("a normal day stays between", "aam din ki range", "सामान्य दिन की रेंज")} ${rs(r.low)} ${c.t("and", "se", "से")} ${rs(r.high)}` : ""}.`,
        facts: facts(r && fact(c, "Expected range", `${rs(r.low)} – ${rs(r.high)}`), o?.lean && fact(c, "Lean", sideWord(c, o.lean), o.lean === "up" ? "up" : o.lean === "down" ? "down" : ""), k?.grade && fact(c, "Grade", String(k.grade))),
        table: hz.length ? { head: [label(c.lang, "Time"), label(c.lang, "Expected range"), label(c.lang, "Lean")], rows: hz.map((/** @type {Data} */ h) => [`${h.minutes || h.key} min`, `${rs(h.low ?? h.p10)} – ${rs(h.high ?? h.p90)}`, h.direction || h.lean ? sideWord(c, h.direction || h.lean) : "—"]) } : undefined,
        note: c.t("Measured odds, not a promise.", "Ye naape hue chances hain, vaada nahi.", "ये नापी गई संभावनाएँ हैं, वादा नहीं।"),
        more: about(c, i.symbol, "forecast"), href: at(i.symbol),
      };
    },
  },
  "stock.plan": {
    title: "Entry, stop and target", group: "stock", reads: (i) => [`market/core/${enc(i.symbol)}`, `market/verdict/${enc(i.symbol)}`], say: ["SBIN entry, stop-loss and target"],
    answer: ([k, v], i, c) => {
      const p = k?.plan;
      const w = v?.intraday;
      if (!p && !w) return notNow(c, k?.reason || v?.reason);
      if (!p) {
        const row = (/** @type {Data} */ x, /** @type {string} */ n) => (x ? [n, rs(x.entry), rs(x.stop), rs(x.targets?.[0])] : null);
        return { symbol: i.symbol, say: c.t(`${i.symbol} has no live trade plan now. These are the day's two triggers.`, `${i.symbol} me abhi koi live plan nahi hai. Ye din ke do trigger hain.`, `${i.symbol} में अभी कोई लाइव प्लान नहीं है। ये दिन के दो ट्रिगर हैं।`), table: { head: heads(c, "Side", "Entry", "Stop", "Target"), rows: /** @type {string[][]} */ ([row(w.long, sideWord(c, "long")), row(w.short, sideWord(c, "short"))].filter(Boolean)) }, href: at(i.symbol) };
      }
      const s = k.stand || {};
      return {
        symbol: i.symbol,
        say: c.t(`${i.symbol}: ${p.side === "short" ? "short" : "buy"} near ${rs(p.entry)}, stop ${rs(p.stop)}, target ${rs(p.target)}.`, `${i.symbol}: ${rs(p.entry)} ke paas ${p.side === "short" ? "short" : "buy"}, stop ${rs(p.stop)}, target ${rs(p.target)}.`, `${i.symbol}: ${rs(p.entry)} के पास ${p.side === "short" ? "शॉर्ट" : "ख़रीद"}, स्टॉप ${rs(p.stop)}, टारगेट ${rs(p.target)}।`),
        facts: facts(fact(c, "Side", sideWord(c, p.side), p.side === "short" ? "down" : "up"), fact(c, "Entry", rs(p.entry)), fact(c, "Stop", rs(p.stop)), fact(c, "Target", rs(p.target)), fact(c, "Grade", String(k.grade || "")), ok(p.rr) && { k: "Reward : risk", v: `${p.rr}` }),
        note: standing(c, s), more: about(c, i.symbol, "plan"), href: at(i.symbol),
      };
    },
  },
  "stock.advice": {
    title: "Should I buy, sell, hold or exit", group: "stock", reads: (i) => [`market/core/${enc(i.symbol)}`, "trading/positions"], say: ["Should I buy SBIN?"],
    answer: ([k, pos], i, c) => {
      if (!k?.available) return notNow(c, k?.reason);
      const held = open(pos?.net).find((/** @type {Data} */ p) => p.symbol === i.symbol);
      const act = { trade: c.t("the checks allow a trade", "checks trade ki ijaazat dete hain", "जाँच ट्रेड की इजाज़त देती है"), watch: c.t("wait and watch; not a trade now", "abhi ruk kar dekhein, trade nahi", "अभी रुककर देखें, ट्रेड नहीं"), none: c.t("no trade now", "abhi trade nahi", "अभी ट्रेड नहीं") }[/** @type {"trade"} */ (k.action === "enter" || k.action === "trade" || k.action === "go" ? "trade" : k.action === "watch" ? "watch" : "none")];
      const no = (k.checks || []).filter((/** @type {Data} */ x) => x.ok === false).slice(0, 4);
      return {
        symbol: i.symbol,
        say: `${i.symbol}: ${act}${k.grade ? ` (${label(c.lang, "Grade").toLowerCase()} ${k.grade})` : ""}.`,
        facts: facts(k.side && fact(c, "Side", sideWord(c, k.side), k.side === "short" ? "down" : "up"), k.plan && fact(c, "Entry", rs(k.plan.entry)), k.plan && fact(c, "Stop", rs(k.plan.stop)), k.plan && fact(c, "Target", rs(k.plan.target)), held && { k: c.t("You hold", "Aapke paas", "आपके पास"), v: `${held.quantity > 0 ? "▲" : "▼"} ${Math.abs(held.quantity)} @ ${rs(held.average)}` }),
        list: no.map((/** @type {Data} */ x) => ({ t: String(x.text) })),
        note: standing(c, k.stand), more: about(c, i.symbol, "advice"), href: at(i.symbol),
      };
    },
  },
  "stock.news": {
    title: "News on a stock", group: "news", reads: (i) => [`market/news/${enc(i.symbol)}`], say: ["News on SBIN"],
    answer: ([n], i, c) => {
      if (!n) return notNow(c);
      const all = [...(n.official || []), ...(n.headlines || [])].slice(0, 8);
      if (!all.length) return { symbol: i.symbol, say: c.t(`No fresh news on ${i.symbol} in the sources read.`, `${i.symbol} par koi taaza khabar nahi mili.`, `${i.symbol} पर कोई ताज़ा ख़बर नहीं मिली।`), href: at(i.symbol) };
      return { symbol: i.symbol, say: c.t(`${all.length} recent item${all.length === 1 ? "" : "s"} on ${i.symbol}.`, `${i.symbol} par ${all.length} taaza khabrein.`, `${i.symbol} पर ${all.length} ताज़ा ख़बरें।`), list: all.map(newsRow), href: at(i.symbol) };
    },
  },
  "stock.delivery": {
    title: "Delivery percentage", group: "stock", reads: (i) => [`market/dossier/${enc(i.symbol)}`, "market/setup"], say: ["SBIN delivery percentage"],
    answer: ([d, s], i, c) => {
      const r = d?.delivery?.latest || d?.delivery || (s?.delivery || []).find((/** @type {Data} */ x) => x.symbol === i.symbol);
      const p = r && (r.pct ?? r.deliveryPct ?? r.delivPct ?? r.last);
      if (!ok(p)) return notNow(c, c.t("NSE's delivery figures come after the close.", "NSE ke delivery figures market band hone ke baad aate hain.", "NSE के डिलीवरी आँकड़े बाज़ार बंद होने के बाद आते हैं।"));
      return { symbol: i.symbol, say: c.t(`${i.symbol}: ${p}% of the last session's volume was delivered.`, `${i.symbol}: pichhle session ke volume ka ${p}% delivery me gaya.`, `${i.symbol}: पिछले सत्र के वॉल्यूम का ${p}% डिलीवरी में गया।`), facts: facts(fact(c, "Delivery", `${p}%`), r.date && fact(c, "Date", r.date)), href: at(i.symbol) };
    },
  },
  "stock.compare": {
    title: "Compare stocks", group: "stock", reads: (i) => [`market/quotes?symbols=${(i.symbols || []).slice(0, 4).map(enc).join(",")}`, ...(i.symbols || []).slice(0, 4).map((/** @type {string} */ s) => `market/core/${enc(s)}`)], say: ["Compare SBIN and ICICIBANK"],
    answer: ([d, ...k], i, c) => {
      const q = d?.quotes || {};
      const l = (i.symbols || []).slice(0, 4);
      if (!l.some((/** @type {string} */ s) => q[s])) return notNow(c);
      const best = [...l].filter((s) => q[s]).sort((a, b) => q[b].changePct - q[a].changePct)[0];
      return { say: c.t(`${best} is the stronger one today (${pc(q[best].changePct)}).`, `Aaj ${best} zyada mazboot hai (${pc(q[best].changePct)}).`, `आज ${best} ज़्यादा मज़बूत है (${pc(q[best].changePct)})।`), table: { head: heads(c, "Stock", "Price", "Day", "VWAP", "Grade"), rows: l.map((/** @type {string} */ s, /** @type {number} */ x) => [sym(s), rs(q[s]?.last), cell(pc(q[s]?.changePct), q[s]?.changePct), rs(q[s]?.avgPrice), String(k[x]?.grade || "—")]) } };
    },
  },

  /* ------------------------------------------------------------------------------------------------ my account */
  "account.positions": {
    title: "My open positions", group: "account", role: "trader", reads: () => ["trading/positions"], say: ["Show my positions"],
    answer: ([p], i, c) => {
      if (!p?.net) return notNow(c, p?.reason);
      let l = open(p.net);
      if (i.symbol) l = l.filter((/** @type {Data} */ x) => x.symbol === i.symbol);
      const day = (p.net || []).reduce((/** @type {number} */ a, /** @type {Data} */ x) => a + (x.pnl || 0), 0);
      if (!l.length) return { say: i.symbol ? c.t(`You have no open position in ${i.symbol}.`, `${i.symbol} me aapki koi open position nahi hai.`, `${i.symbol} में आपकी कोई खुली पोज़िशन नहीं है।`) : c.t("You have no open positions.", "Aapki koi open position nahi hai.", "आपकी कोई खुली पोज़िशन नहीं है।"), facts: p.net.length ? [fact(c, "Net today", c.money(day), tone(day))] : [], href: view("account") };
      const tot = l.reduce((/** @type {number} */ a, /** @type {Data} */ x) => a + (x.pnl || 0), 0);
      return {
        say: c.t(`${l.length} open position${l.length === 1 ? "" : "s"}, ${c.money(tot)} in all.`, `${l.length} open position, kul ${c.money(tot)}.`, `${l.length} खुली पोज़िशन, कुल ${c.money(tot)}।`),
        table: { head: heads(c, "Stock", "Quantity", "Average", "Last", "P&L"), rows: l.map((/** @type {Data} */ x) => [sym(x.symbol), `${x.quantity > 0 ? "▲" : "▼"} ${count(Math.abs(x.quantity))}`, rs(x.average), rs(x.last), cell(c.money(x.pnl), x.pnl)]) },
        more: [...(l.length > 1 ? [{ label: c.t("Exit all", "Sab exit", "सब बंद करें"), say: "Exit all positions" }] : []), ...l.slice(0, 2).map((/** @type {Data} */ x) => ({ label: c.t(`Exit ${x.symbol}`, `${x.symbol} exit`, `${x.symbol} बंद करें`), say: `Exit ${x.symbol}` }))], href: view("account"),
        ...(l.length === 1 ? { symbol: l[0].symbol } : {}),
      };
    },
  },
  "account.orders": {
    title: "My orders", group: "account", role: "trader", reads: () => ["trading/orders"], say: ["Pending orders", "Today's orders"],
    answer: ([o], i, c) => {
      if (!o?.orders) return notNow(c, o?.reason);
      const l = o.orders.filter((/** @type {Data} */ x) => i.which !== "pending" || PENDING.test(x.status));
      if (!l.length) return { say: i.which === "pending" ? c.t("No order is waiting.", "Koi order pending nahi hai.", "कोई ऑर्डर लंबित नहीं है।") : c.t("No orders today.", "Aaj koi order nahi hai.", "आज कोई ऑर्डर नहीं है।"), href: view("account") };
      return { say: i.which === "pending" ? c.t(`${l.length} order${l.length === 1 ? " is" : "s are"} waiting.`, `${l.length} order pending hain.`, `${l.length} ऑर्डर लंबित हैं।`) : c.t(`${l.length} order${l.length === 1 ? "" : "s"} today.`, `Aaj ${l.length} order.`, `आज ${l.length} ऑर्डर।`), table: { head: heads(c, "Time", "Stock", "Side", "Quantity", "Price", "Status"), rows: l.slice(-15).reverse().map((/** @type {Data} */ x) => [String(x.placedAt || "").slice(11, 16), sym(x.symbol), x.side, `${count(x.filled)}/${count(x.quantity)}`, x.trigger ? `${rs(x.trigger)} ${x.type}` : x.price ? rs(x.price) : x.average ? rs(x.average) : x.type, x.message ? `${x.status}: ${String(x.message).slice(0, 90)}` : x.status]) }, more: i.which === "pending" ? [{ label: c.t("Cancel all", "Sab cancel", "सब रद्द करें"), say: "Cancel all pending orders" }] : [], href: view("account") };
    },
  },
  "account.pnl": {
    title: "Today's profit or loss", group: "account", role: "trader", reads: () => ["trading/summary"], say: ["Today's P&L"],
    answer: ([s], _i, c) => {
      const net = s?.positions?.net;
      if (!net) return notNow(c, s?.errors?.positions);
      const gross = net.reduce((/** @type {number} */ a, /** @type {Data} */ x) => a + (x.pnl || 0), 0);
      const ch = s.charges || {};
      const all = ok(ch.total) ? gross - ch.total : gross;
      const op = open(net).reduce((/** @type {number} */ a, /** @type {Data} */ x) => a + (x.unrealised || 0), 0);
      return { say: c.t(`Today: ${c.money(all)} after charges (${c.money(gross)} before).`, `Aaj: charges ke baad ${c.money(all)} (pehle ${c.money(gross)}).`, `आज: शुल्क के बाद ${c.money(all)} (पहले ${c.money(gross)})।`), facts: facts(fact(c, "Net today", c.money(all), tone(all)), { k: c.t("Before charges", "Charges se pehle", "शुल्क से पहले"), v: c.money(gross), tone: tone(gross) }, fact(c, "Charges", c.money(ch.total).replace("+", "")), fact(c, "Open P&L", c.money(op), tone(op))), href: view("account") };
    },
  },
  "account.funds": {
    title: "Funds and margin", group: "account", role: "trader", reads: () => ["trading/summary"], say: ["How much margin do I have?"],
    answer: ([s], _i, c) => {
      const e = s?.funds?.equity;
      if (!e) return notNow(c, s?.errors?.funds);
      const m = (/** @type {unknown} */ n) => c.money(n).replace("+", "");
      const used = e.used?.debits;
      return { say: c.t(`${m(e.net)} is available for intraday trades.`, `Intraday ke liye ${m(e.net)} available hai.`, `इंट्राडे के लिए ${m(e.net)} उपलब्ध है।`), facts: facts(fact(c, "Available", m(e.net)), fact(c, "In use", m(used)), fact(c, "Cash", m(e.available?.cash))), href: view("account") };
    },
  },
  "account.holdings": {
    title: "My holdings", group: "account", role: "trader", reads: () => ["trading/summary"], say: ["Show my holdings"],
    answer: ([s], _i, c) => {
      const h = s?.holdings;
      if (!Array.isArray(h)) return notNow(c, s?.errors?.holdings);
      if (!h.length) return { say: c.t("There are no delivery holdings in the account.", "Account me koi delivery holding nahi hai.", "खाते में कोई डिलीवरी होल्डिंग नहीं है।") };
      const t = h.reduce((a, x) => a + (x.pnl || 0), 0);
      return { say: c.t(`${h.length} holding${h.length === 1 ? "" : "s"}, ${c.money(t)} in all.`, `${h.length} holding, kul ${c.money(t)}.`, `${h.length} होल्डिंग, कुल ${c.money(t)}।`), table: { head: heads(c, "Stock", "Quantity", "Average", "Last", "P&L"), rows: h.slice(0, 25).map((x) => [sym(x.symbol), count(x.quantity), rs(x.average), rs(x.last), cell(c.money(x.pnl), x.pnl)]) }, href: view("account") };
    },
  },
  "account.trades": {
    title: "Today's trades", group: "account", role: "trader", reads: () => ["trading/summary"], say: ["Show today's trades"],
    answer: ([s], _i, c) => {
      const t = s?.trades;
      if (!Array.isArray(t)) return notNow(c, s?.errors?.trades);
      if (!t.length) return { say: c.t("No trades today.", "Aaj koi trade nahi hua.", "आज कोई ट्रेड नहीं हुआ।"), href: view("journal") };
      return { say: c.t(`${t.length} fill${t.length === 1 ? "" : "s"} today.`, `Aaj ${t.length} fill.`, `आज ${t.length} फ़िल।`), table: { head: heads(c, "Time", "Stock", "Side", "Quantity", "Price"), rows: t.slice(-20).reverse().map((x) => [String(x.at || "").slice(11, 16), sym(x.symbol), x.side, count(x.quantity), rs(x.price)]) }, href: view("journal") };
    },
  },
  "account.charges": {
    title: "Today's charges", group: "account", role: "trader", reads: () => ["trading/summary"], say: ["Today's brokerage and taxes"],
    answer: ([s], _i, c) => {
      const h = s?.charges;
      if (!h || !ok(h.total)) return notNow(c);
      const m = (/** @type {unknown} */ n) => c.money(n).replace("+", "");
      return { say: c.t(`Today's charges: ${m(h.total)}${h.estimate ? " (estimate)" : ""}.`, `Aaj ke charges: ${m(h.total)}${h.estimate ? " (andaza)" : ""}.`, `आज का शुल्क: ${m(h.total)}${h.estimate ? " (अनुमान)" : ""}।`), facts: facts(fact(c, "Charges", m(h.total)), fact(c, "Brokerage", m(h.brokerage)), fact(c, "Taxes", m(h.taxes))), href: view("account") };
    },
  },
  "account.protection": {
    title: "Are my stops in place", group: "account", role: "trader", reads: () => ["trading/positions", "trading/orders", "trading/controls"], say: ["Are my stop-losses in place?"],
    answer: ([p, o, k], _i, c) => {
      if (!p?.net || !o?.orders) return notNow(c);
      const l = open(p.net);
      if (!l.length) return { say: c.t("Nothing is open, so nothing needs a stop.", "Koi position open nahi hai, isliye stop ki zaroorat nahi.", "कोई पोज़िशन खुली नहीं है, इसलिए स्टॉप की ज़रूरत नहीं।") };
      const stop = (/** @type {Data} */ x) => o.orders.find((/** @type {Data} */ y) => y.symbol === x.symbol && PENDING.test(y.status) && /^SL/.test(y.type) && (y.side === "SELL") === (x.quantity > 0));
      const bare = l.filter((/** @type {Data} */ x) => !stop(x));
      const tr = switches(k).find((x) => x.id === "trail");
      return {
        say: bare.length ? c.t(`No stop is resting for ${bare.map((/** @type {Data} */ x) => x.symbol).join(", ")}.`, `${bare.map((/** @type {Data} */ x) => x.symbol).join(", ")} me koi stop laga hua nahi hai.`, `${bare.map((/** @type {Data} */ x) => x.symbol).join(", ")} में कोई स्टॉप नहीं लगा है।`) : c.t("Every open position has a stop resting at Zerodha.", "Har open position ka stop Zerodha par laga hua hai.", "हर खुली पोज़िशन का स्टॉप Zerodha पर लगा हुआ है।"),
        table: { head: heads(c, "Stock", "Quantity", "Last", "Stop"), rows: l.map((/** @type {Data} */ x) => [sym(x.symbol), `${x.quantity > 0 ? "▲" : "▼"} ${count(Math.abs(x.quantity))}`, rs(x.last), stop(x) ? rs(stop(x).trigger) : { v: c.t("none", "nahi hai", "नहीं है"), tone: "down" }]) },
        facts: tr ? [{ k: tr.label, v: tr.on ? "ON" : "OFF", tone: tr.on ? "up" : "down" }] : [], href: view("account"),
      };
    },
  },
  "risk.show": {
    title: "My limits and guards", group: "risk", role: "trader", reads: () => ["trading/risk", "trading/status"], say: ["Show my risk limits"],
    answer: ([r, s], _i, c) => {
      if (!r?.config) return notNow(c);
      const g = r.config;
      const sh = r.shield?.config || {};
      const m = (/** @type {any} */ n) => (n ? rs(n, 0) : c.t("not set", "set nahi", "सेट नहीं"));
      const room = r.shield?.standing?.day;
      return { say: r.lock ? c.t("New entries are locked for today by the risk guard.", "Risk guard ne aaj ke liye nayi entry lock kar di hai.", "रिस्क गार्ड ने आज के लिए नई एंट्री लॉक कर दी है।") : c.t(`Risk guard is ${g.enabled ? "ON" : "OFF"}, Loss Shield is ${sh.enabled ? "ON" : "OFF"}.`, `Risk guard ${g.enabled ? "ON" : "OFF"} hai, Loss Shield ${sh.enabled ? "ON" : "OFF"} hai.`, `रिस्क गार्ड ${g.enabled ? "चालू" : "बंद"} है, लॉस शील्ड ${sh.enabled ? "चालू" : "बंद"} है।`), facts: facts({ k: c.t("Daily loss limit", "Din ki loss limit", "दिन की नुकसान सीमा"), v: m(g.dailyLoss) }, { k: c.t("Profit lock", "Profit lock", "प्रॉफ़िट लॉक"), v: m(g.profitLock) }, { k: c.t("Orders a day", "Din ke order", "दिन के ऑर्डर"), v: g.maxOrders ? String(g.maxOrders) : m(0) }, { k: c.t("Open positions", "Open positions", "खुली पोज़िशन"), v: g.maxOpen ? String(g.maxOpen) : m(0) }, ok(sh.dayLossPct) && { k: c.t("Shield: day, week", "Shield: din, hafta", "शील्ड: दिन, हफ़्ता"), v: `${sh.dayLossPct}% · ${sh.weekLossPct}%` }, room && ok(room.left) && { k: c.t("Loss room left today", "Aaj bachi loss limit", "आज बची नुकसान सीमा"), v: c.money(room.left).replace("+", "") }, s?.limits && { k: c.t("Per order", "Ek order me", "एक ऑर्डर में"), v: `${count(s.limits.maxQty)} · ${rs(s.limits.maxValue, 0)}` }), href: view("account") };
    },
  },
  "controls.show": {
    title: "Which switches are on", group: "risk", role: "trader", reads: () => ["trading/controls"], say: ["Which switches are on?"],
    answer: ([k], _i, c) => {
      const l = switches(k);
      if (!l.length) return notNow(c);
      const t = l.find((x) => x.id === "trading");
      return { say: c.t(`Trading is ${t?.on ? "ON" : "OFF"}. ${l.filter((x) => x.on).length} of ${l.length} switches are on.`, `Trading ${t?.on ? "ON" : "OFF"} hai. ${l.length} me se ${l.filter((x) => x.on).length} switch ON hain.`, `ट्रेडिंग ${t?.on ? "चालू" : "बंद"} है। ${l.length} में से ${l.filter((x) => x.on).length} स्विच चालू हैं।`), table: { head: heads(c, "Switch", "Now"), rows: l.map((x) => [x.label, { v: x.on ? "ON" : "OFF", tone: x.on ? "up" : "" }]) }, href: "/vdesk#controls" };
    },
  },
  "goal.show": {
    title: "My daily goal", group: "risk", role: "trader", reads: () => ["trading/discipline"], say: ["How far am I from my daily goal?"],
    answer: ([g], _i, c) => {
      if (!g?.available) return notNow(c, g?.reason);
      const m = (/** @type {unknown} */ n) => c.money(n).replace("+", "");
      return { say: c.t(`${c.money(g.pnl)} of the ${m(g.target)} target (${g.progressPct}%).`, `${m(g.target)} ke target me se ${c.money(g.pnl)} (${g.progressPct}%).`, `${m(g.target)} के टारगेट में से ${c.money(g.pnl)} (${g.progressPct}%)।`), facts: facts(fact(c, "Target", m(g.target)), fact(c, "Net today", c.money(g.pnl), tone(g.pnl)), fact(c, "Progress", `${g.progressPct}%`), fact(c, "Daily stop", m(g.stop)), { k: c.t("Target, stop", "Target, stop", "टारगेट, स्टॉप"), v: `${g.config?.targetPct}% · ${g.config?.stopPct}%` }), href: view("account") };
    },
  },

  /* ------------------------------------------------------------------------------------------ lists and watches */
  "alert.list": {
    title: "My price alerts", group: "alerts", reads: () => ["market/alerts"], say: ["Show my alerts"],
    answer: ([a], _i, c) => {
      if (!a?.alerts) return notNow(c);
      const l = a.alerts.filter((/** @type {Data} */ x) => !x.firedAt && !x.fired);
      if (!l.length) return { say: c.t("No price alert is set.", "Koi price alert nahi laga hai.", "कोई प्राइस अलर्ट नहीं लगा है।"), href: view("watchlist") };
      return { say: c.t(`${l.length} alert${l.length === 1 ? "" : "s"} set.`, `${l.length} alert lage hain.`, `${l.length} अलर्ट लगे हैं।`), table: { head: heads(c, "Stock", "Alert"), rows: l.map((/** @type {Data} */ x) => [sym(x.symbol), `${x.dir === "below" ? "≤" : "≥"} ${rs(x.price)}`]) }, href: view("watchlist") };
    },
  },
  "watchlist.show": {
    title: "My watchlist", group: "watchlist", reads: () => ["market/lists"], say: ["Show my watchlist"],
    answer: ([l, q], _i, c) => {
      const a = (l?.lists || []).find((/** @type {Data} */ x) => x.id === l.active) || l?.lists?.[0];
      if (!a) return notNow(c);
      if (!a.symbols?.length) return { say: c.t(`The list “${a.name}” is empty.`, `“${a.name}” list khaali hai.`, `“${a.name}” सूची खाली है।`), href: view("watchlist") };
      const rows = a.symbols.map((/** @type {string} */ s) => ({ symbol: s, ...(q?.quotes?.[s] || {}) })).sort((/** @type {Data} */ x, /** @type {Data} */ y) => (y.changePct ?? -99) - (x.changePct ?? -99));
      return { say: c.t(`“${a.name}”: ${a.symbols.length} stocks.`, `“${a.name}”: ${a.symbols.length} stocks.`, `“${a.name}”: ${a.symbols.length} शेयर।`), table: priceTable(c, rows.slice(0, 30)), href: view("watchlist") };
    },
  },
  "picks.day": {
    title: "Stocks of the Day", group: "advisory", reads: () => ["daypicks"], say: ["Which stocks today?"],
    answer: ([d], _i, c) => {
      const l = d?.snap && !d.stale ? d.snap.list || [] : [];
      if (!l.length) return { say: c.t("Stocks of the Day are not ready for this session yet.", "Is session ke Stocks of the Day abhi taiyaar nahi hain.", "इस सत्र के Stocks of the Day अभी तैयार नहीं हैं।"), facts: facts(d?.phase?.label && fact(c, "Status", d.phase.label)), more: [{ label: "Ten at 8 AM", say: "Ten at 8 AM" }], href: view("research") };
      const r = d.record?.total || {};
      return { say: c.t(`${l.length} candidates as of ${d.snap.clock}; ${l[0].symbol} ranks first.`, `${d.snap.clock} tak ${l.length} candidate; ${l[0].symbol} sabse upar.`, `${d.snap.clock} तक ${l.length} उम्मीदवार; ${l[0].symbol} सबसे ऊपर।`), table: { head: heads(c, "Stock", "Side", "Entry", "Stop", "Target"), rows: l.slice(0, 10).map((/** @type {Data} */ x) => [sym(x.symbol), sideWord(c, x.side), rs(x.plan?.entry ?? x.price), rs(x.plan?.stop), rs(x.plan?.target ?? x.plan?.t1)]) }, note: d.hold ? c.t(d.hold.text, `Abhi trade nahi. ${d.hold.text}`, `अभी ट्रेड नहीं। ${d.hold.text}`) : ok(r.avgR) ? c.t(`Record: ${r.n} calls in 20 sessions, ${r.avgR > 0 ? "+" : ""}${r.avgR}R each after costs.`, `Record: 20 session me ${r.n} call, charges ke baad har call ${r.avgR > 0 ? "+" : ""}${r.avgR}R.`, `रिकॉर्ड: 20 सत्रों में ${r.n} कॉल, शुल्क के बाद हर कॉल ${r.avgR > 0 ? "+" : ""}${r.avgR}R।`) : c.t("No record yet to say what such calls are worth.", "Abhi itna record nahi ki aisi calls ki keemat kahi ja sake.", "अभी इतना रिकॉर्ड नहीं कि ऐसी कॉल की क़ीमत कही जा सके।"), href: view("research") };
    },
  },
  "picks.ten": {
    title: "Ten at 8 AM", group: "advisory", reads: () => ["ten"], say: ["Ten at 8 AM"],
    answer: ([d], _i, c) => {
      const l = d?.list?.picks || [];
      if (!l.length) return { say: c.t(`There is no Ten at 8 AM list for ${d?.session || "this session"} yet.`, `${d?.session || "Is session"} ki Ten at 8 AM list abhi nahi bani hai.`, `${d?.session || "इस सत्र"} की Ten at 8 AM सूची अभी नहीं बनी है।`), note: d?.why || "", href: view("research") };
      return { say: c.t(`Ten at 8 AM for ${d.session}: the stocks likeliest to move.`, `${d.session} ki Ten at 8 AM: jin stocks me move ki sabse zyada sambhavna hai.`, `${d.session} की Ten at 8 AM: जिन शेयरों में हलचल की सबसे ज़्यादा संभावना है।`), table: { head: [label(c.lang, "Stock"), label(c.lang, "Expected range"), label(c.lang, "Lean")], rows: l.slice(0, 10).map((/** @type {Data} */ x) => [sym(x.symbol), ok(x.expRangePct) ? `${x.expRangePct.toFixed(2)}%` : "—", sideWord(c, x.lean)]) }, note: c.t("A ranking of likely movement, not a promise.", "Ye move ki sambhavna ki ranking hai, vaada nahi.", "यह हलचल की संभावना की रैंकिंग है, वादा नहीं।"), href: view("research") };
    },
  },
  "picks.top": {
    title: "Top 10 stocks", group: "advisory", reads: () => ["picks"], say: ["Top 10 stocks"],
    answer: ([d], _i, c) => {
      const l = d?.snap?.list || [];
      if (!l.length) return { say: c.t("The Top 10 has not been made for this session yet.", "Is session ka Top 10 abhi nahi bana hai.", "इस सत्र का टॉप 10 अभी नहीं बना है।"), href: view("research") };
      const r = d.record || {};
      return { say: c.t(`Top 10 as of ${d.snap.clock || ""}; ${l[0].symbol} is first.`, `${d.snap.clock || ""} ka Top 10; ${l[0].symbol} pehla.`, `${d.snap.clock || ""} का टॉप 10; ${l[0].symbol} पहला।`), table: { head: heads(c, "Stock", "Side", "Price", "Day", "Score"), rows: l.slice(0, 10).map((/** @type {Data} */ x) => [sym(x.symbol), sideWord(c, x.side), rs(x.last), cell(pc(x.changePct), x.changePct), String(Math.round(x.score ?? 0))]) }, note: r.sessions ? c.t(`Record: ${r.sessions} sessions, ${r.hitRate}% closed the called way.`, `Record: ${r.sessions} session, ${r.hitRate}% sahi disha me band hue.`, `रिकॉर्ड: ${r.sessions} सत्र, ${r.hitRate}% सही दिशा में बंद हुए।`) : "", href: view("research") };
    },
  },
  "scanner.calls": {
    title: "Live calls now", group: "advisory", reads: () => ["scanner"], say: ["Live calls now"],
    answer: ([d], _i, c) => {
      const l = d?.picks || [];
      const s = d?.stand;
      if (!d) return notNow(c);
      if (!l.length) return { say: c.t("The live scanner has no eligible call just now.", "Live scanner me abhi koi eligible call nahi hai.", "लाइव स्कैनर में अभी कोई योग्य कॉल नहीं है।"), note: d.reason || "", href: view("now") };
      return { say: c.t(`${l.length} live call${l.length === 1 ? "" : "s"} at ${d.clock}.`, `${d.clock} par ${l.length} live call.`, `${d.clock} पर ${l.length} लाइव कॉल।`), table: { head: heads(c, "Stock", "Side", "Entry", "Stop", "Target"), rows: l.map((/** @type {Data} */ x) => [sym(x.symbol), sideWord(c, x.side), rs(x.plan?.entry), rs(x.plan?.stop), rs(x.plan?.t1)]) }, note: standing(c, s), href: view("now") };
    },
  },
  "setup.market": {
    title: "Trade setup for the day", group: "advisory", reads: () => ["market/setup"], say: ["Trade setup"],
    answer: ([d], _i, c) => {
      if (!d || (!d.available && !d.nifty)) return notNow(c, c.t("The trade setup fills itself after the close.", "Trade setup market band hone ke baad apne aap banta hai.", "ट्रेड सेटअप बाज़ार बंद होने के बाद अपने आप बनता है।"));
      const n = d.nifty || {};
      const pv = n.pivots || n.levels || {};
      return { say: c.t(`NIFTY setup: ${d.lean?.label || "no lean"}.`, `NIFTY setup: ${d.lean?.label || "koi jhukaav nahi"}.`, `निफ़्टी सेटअप: ${d.lean?.label || "कोई झुकाव नहीं"}।`), facts: facts(ok(pv.p) && fact(c, "Pivot", c.plain(pv.p)), ok(pv.r1) && { k: "R1", v: c.plain(pv.r1) }, ok(pv.s1) && { k: "S1", v: c.plain(pv.s1) }, ok(d.pcr?.nifty) && { k: "PCR", v: c.plain(d.pcr.nifty) }, ok(d.maxPain?.nifty) && fact(c, "Max pain", c.plain(d.maxPain.nifty)), ok(d.vix?.last ?? d.vix) && { k: "India VIX", v: c.plain(d.vix?.last ?? d.vix) }), href: view("setup") };
    },
  },
  "screener.run": {
    title: "Run the screener", group: "screener", reads: () => ["market/screener/board"], say: ["RSI below 30 stocks", "Volume shockers", "Near 52-week high"],
    answer: ([b], i, c) => {
      const R = b?.rows || [];
      if (!R.length) return notNow(c, b?.reason);
      /** @type {Record<string, [(x: Data) => boolean, (x: Data) => number, string, (x: Data) => string, string, string, string]>} */ const F = {
        rsi_low: [(x) => ok(x.rsi) && x.rsi <= 30, (x) => x.rsi, "RSI", (x) => x.rsi.toFixed(1), "RSI of 30 or less", "RSI 30 ya kam", "RSI 30 या कम"],
        rsi_high: [(x) => ok(x.rsi) && x.rsi >= 70, (x) => -x.rsi, "RSI", (x) => x.rsi.toFixed(1), "RSI of 70 or more", "RSI 70 ya zyada", "RSI 70 या ज़्यादा"],
        gainers: [(x) => x.changePct > 0, (x) => -x.changePct, "", () => "", "up today", "aaj upar", "आज ऊपर"],
        losers: [(x) => x.changePct < 0, (x) => x.changePct, "", () => "", "down today", "aaj neeche", "आज नीचे"],
        volume: [(x) => ok(x.relTurnover) && x.relTurnover >= 1.5, (x) => -x.relTurnover, "×", (x) => `${x.relTurnover.toFixed(1)}×`, "turnover 1.5 times the usual or more", "turnover aam din se 1.5 guna ya zyada", "टर्नओवर सामान्य से 1.5 गुना या ज़्यादा"],
        near_high: [(x) => ok(x.fromHigh52Pct) && Math.abs(x.fromHigh52Pct) <= 3, (x) => Math.abs(x.fromHigh52Pct), "52w", (x) => pc(x.fromHigh52Pct, 1), "within 3% of the 52-week high", "52-week high ke 3% ke andar", "52 सप्ताह के ऊपरी स्तर के 3% के भीतर"],
        near_low: [(x) => ok(x.fromLow52Pct) && Math.abs(x.fromLow52Pct) <= 3, (x) => Math.abs(x.fromLow52Pct), "52w", (x) => pc(x.fromLow52Pct, 1), "within 3% of the 52-week low", "52-week low ke 3% ke andar", "52 सप्ताह के निचले स्तर के 3% के भीतर"],
      };
      const f = F[i.filter] || F.gainers;
      const l = R.filter(f[0]).sort((/** @type {Data} */ a, /** @type {Data} */ z) => f[1](a) - f[1](z));
      const where = b.index?.name || "";
      const need = /^(rsi|volume|near)/.test(i.filter) && !b.withRsi && !l.length;
      return { say: need ? c.t("The screener's daily history is still loading, so this filter cannot be run yet.", "Screener ki daily history abhi load ho rahi hai, isliye ye filter abhi nahi chal sakta.", "स्क्रीनर का दैनिक इतिहास अभी लोड हो रहा है, इसलिए यह फ़िल्टर अभी नहीं चल सकता।") : c.t(`${l.length} ${where} stock${l.length === 1 ? "" : "s"}: ${f[4]}.`, `${where} ke ${l.length} stock: ${f[5]}.`, `${where} के ${l.length} शेयर: ${f[6]}।`), table: l.length ? { head: [...heads(c, "Stock", "Price", "Day"), ...(f[2] ? [f[2]] : [])], rows: l.slice(0, 15).map((/** @type {Data} */ x) => [sym(x.symbol), rs(x.last), cell(pc(x.changePct), x.changePct), ...(f[2] ? [f[3](x)] : [])]) } : undefined, href: view("screener") };
    },
  },

  /* ----------------------------------------------------------------------------------------------------- news */
  "news.latest": { title: "Latest market news", group: "news", reads: () => ["social/feed"], say: ["Latest news"], answer: ([f], _i, c) => newsOut(c, f?.items, "") },
  "news.positions": {
    title: "News on my open stocks", group: "news", role: "trader", reads: () => ["social/feed?mine=held&limit=40", "trading/positions"], say: ["News on my positions"],
    answer: ([f, p], _i, c) => {
      const l = open(p?.net).map((/** @type {Data} */ x) => x.symbol);
      if (!l.length) return { say: c.t("You have no open positions, so there is nothing to match the news with.", "Koi position open nahi hai, isliye usse judi khabar bhi nahi.", "कोई पोज़िशन खुली नहीं है, इसलिए उससे जुड़ी ख़बर भी नहीं।") };
      return newsOut(c, (f?.items || []).filter((/** @type {Data} */ x) => tags(x).some((s) => l.includes(s))), l.join(", "));
    },
  },
  "news.watchlist": {
    title: "News on my watchlist", group: "news", reads: () => ["social/feed?mine=watch&limit=40", "market/watchlist"], say: ["News on my watchlist"],
    answer: ([f, w], _i, c) => {
      const l = (w?.watchlist || []).map((/** @type {Data} */ x) => (typeof x === "string" ? x : x.symbol));
      return newsOut(c, (f?.items || []).filter((/** @type {Data} */ x) => tags(x).some((s) => l.includes(s))), c.t("your watchlist", "aapki watchlist", "आपकी वॉचलिस्ट"));
    },
  },
  "news.announcements": {
    title: "Exchange announcements", group: "news", reads: () => ["social/feed?type=filing&from=today&limit=200", "social/feed?type=filing&limit=10"], say: ["Exchange announcements"],
    answer: ([t, f], _i, c) => {
      const today = t?.items || [];
      if (!today.length) return newsOut(c, f?.items, c.t("the exchange (none today yet)", "exchange (aaj abhi koi nahi)", "एक्सचेंज (आज अभी कोई नहीं)"));
      const weight = (/** @type {Data} */ x) => (x.reading?.impact === "low" ? 0 : 1); // routine paperwork after the rest, each newest first
      const l = [...today].sort((/** @type {Data} */ a, /** @type {Data} */ z) => weight(z) - weight(a));
      const n = today.filter(weight).length;
      return { ...newsOut(c, l, ""), say: c.t(`${t.total} filing${t.total === 1 ? "" : "s"} at NSE today, ${n} beyond routine paperwork.`, `Aaj NSE par ${t.total} filings, jinme ${n} routine kaagaz se alag hain.`, `आज NSE पर ${t.total} फ़ाइलिंग, जिनमें ${n} नियमित काग़ज़ों से अलग हैं।`) };
    },
  },
  "news.results": {
    title: "Results calendar", group: "news", reads: () => ["social/digest"], say: ["Which companies report results?"],
    answer: ([d], _i, c) => {
      const l = (d?.calendar || []).filter((/** @type {Data} */ x) => x && x.symbol).sort((/** @type {Data} */ a, /** @type {Data} */ z) => String(a.date).localeCompare(String(z.date)));
      if (!l.length) return { say: c.t("No results dates are known for the coming days. The Calendar has the full list.", "Aane wale dino ki koi results date abhi nahi mili. Poori list Calendar me hai.", "आने वाले दिनों की कोई नतीजों की तारीख़ अभी नहीं मिली। पूरी सूची कैलेंडर में है।"), href: view("calendar") };
      return { say: c.t(`${l.length} results ahead.`, `${l.length} results aane wale hain.`, `${l.length} नतीजे आने वाले हैं।`), table: { head: heads(c, "Stock", "Date"), rows: l.slice(0, 15).map((/** @type {Data} */ x) => [sym(x.symbol), x.date || x.when || ""]) }, href: view("calendar") };
    },
  },

  /* -------------------------------------------------------------------------------------------------- reports */
  "report.day": {
    title: "Today's summary", group: "reports", role: "trader", reads: () => ["trading/summary", "trading/discipline", "market/context", "trading/journal/periods"], say: ["Today's summary"],
    answer: ([s, g, m, j], _i, c) => {
      const net = s?.positions?.net;
      const gross = (net || []).reduce((/** @type {number} */ a, /** @type {Data} */ x) => a + (x.pnl || 0), 0);
      const all = gross - (s?.charges?.total || 0);
      const t = (j?.rows || []).find((/** @type {Data} */ x) => x.id === "today");
      if (!net && !m?.nifty) return notNow(c);
      return { say: net ? c.t(`Today ${c.money(all)} after charges; ${open(net).length} position${open(net).length === 1 ? "" : "s"} open.`, `Aaj charges ke baad ${c.money(all)}; ${open(net).length} position open.`, `आज शुल्क के बाद ${c.money(all)}; ${open(net).length} पोज़िशन खुली।`) : c.t("Your account could not be read; here is the market.", "Account nahi padha ja saka; market ye raha.", "खाता नहीं पढ़ा जा सका; बाज़ार यह रहा।"), facts: facts(net && fact(c, "Net today", c.money(all), tone(all)), net && fact(c, "Charges", c.money(s?.charges?.total).replace("+", "")), t && t.trades ? fact(c, "Trades", String(t.trades)) : null, t && t.trades ? fact(c, "Win rate", `${t.winRate}%`) : null, g?.available && fact(c, "Progress", `${g.progressPct}%`), m?.nifty && { k: "NIFTY 50", v: `${c.plain(m.nifty.last)} · ${pc(m.nifty.changePct)}`, tone: tone(m.nifty.changePct) }), href: view("journal") };
    },
  },
  "report.journal": {
    title: "My trades of a period", group: "reports", role: "super", reads: () => ["trading/journal/periods"], say: ["My results this month"],
    answer: ([j], i, c) => {
      const r = i.period === "all" ? j?.all : (j?.rows || []).find((/** @type {Data} */ x) => x.id === (i.period || "week"));
      if (!r) return notNow(c);
      if (!r.trades) return { say: c.t(`No closed trades: ${r.label}.`, `${r.label}: koi band trade nahi.`, `${r.label}: कोई बंद ट्रेड नहीं।`), href: view("journal") };
      return { say: c.t(`${r.label}: ${c.money(r.net)} after charges in ${r.trades} trades, ${r.winRate}% won.`, `${r.label}: ${r.trades} trade me charges ke baad ${c.money(r.net)}, ${r.winRate}% jeete.`, `${r.label}: ${r.trades} ट्रेड में शुल्क के बाद ${c.money(r.net)}, ${r.winRate}% जीते।`), facts: facts(fact(c, "P&L", c.money(r.net), tone(r.net)), fact(c, "Trades", String(r.trades)), fact(c, "Win rate", `${r.winRate}%`), fact(c, "Charges", c.money(r.charges).replace("+", "")), ok(r.profitFactor) && { k: "Profit factor", v: String(r.profitFactor) }), href: view("journal") };
    },
  },
  "report.accuracy": {
    title: "How often the desk was right", group: "reports", reads: () => ["daypicks", "picks", "scanner", "market/bestcast"], say: ["How accurate are the forecasts?"],
    answer: ([d, p, s, b], _i, c) => {
      /** @type {(string | { v: string, tone?: string })[][]} */ const rows = [];
      const none = c.t("no record yet", "abhi record nahi", "अभी रिकॉर्ड नहीं");
      const t = d?.record?.total;
      rows.push(["Stocks of the Day", t?.n ? `${t.n}` : none, t?.n ? `${t.winPct}%` : "—", t?.n && ok(t.avgR) ? cell(`${t.avgR > 0 ? "+" : ""}${t.avgR}R`, t.avgR) : "—"]);
      const r = p?.record;
      rows.push(["Top 10", r?.sessions ? `${r.picks}` : none, r?.sessions ? `${r.hitRate}%` : "—", r?.sessions ? cell(pc(r.avgPct), r.avgPct) : "—"]);
      const h = s?.history;
      rows.push([c.t("Live scanner", "Live scanner", "लाइव स्कैनर"), h?.calls ? `${h.calls}` : none, h?.calls && ok(h.hitPct) ? `${h.hitPct}%` : "—", h?.trust && ok(h.trust.net) ? cell(pc(h.trust.net), h.trust.net) : "—"]);
      void b;
      return { say: c.t("What the desk's calls have been worth, after costs where shown:", "Desk ki calls ka record (jahan dikhe, charges ke baad):", "डेस्क की कॉल का रिकॉर्ड (जहाँ दिखे, शुल्क के बाद):"), table: { head: [label(c.lang, "Source"), "n", label(c.lang, "Win rate"), c.t("Per call", "Har call", "हर कॉल")], rows }, note: c.t("Past results, not a promise.", "Ye pichhla record hai, vaada nahi.", "यह पिछला रिकॉर्ड है, वादा नहीं।"), href: view("record") };
    },
  },
  "system.health": {
    title: "Is everything working", group: "system", role: "super", reads: () => ["health"], say: ["Is everything working?"],
    answer: ([h], _i, c) => {
      if (!h?.checks) return notNow(c);
      const bad = h.checks.filter((/** @type {Data} */ x) => x.status === "error" || x.status === "warn");
      const z = h.checks.find((/** @type {Data} */ x) => /zerodha|kite/i.test(x.id));
      return { say: bad.length ? c.t(`${bad.length} thing${bad.length === 1 ? " needs" : "s need"} attention.`, `${bad.length} cheez par dhyaan chahiye.`, `${bad.length} चीज़ों पर ध्यान चाहिए।`) : c.t("Everything is working.", "Sab theek chal raha hai.", "सब ठीक चल रहा है।"), facts: facts({ k: "OK", v: String(h.counts?.ok ?? "") }, z && { k: z.name, v: z.detail, tone: z.status === "ok" ? "up" : "down" }), list: bad.slice(0, 8).map((/** @type {Data} */ x) => ({ t: x.name, s: x.detail })), href: "/vdesk/health" };
    },
  },
  "ai.usage": {
    title: "AI used today and its cost", group: "ai", reads: () => ["ai/need", "ai/status"], say: ["How much AI have I used today?"],
    answer: ([n, s], _i, c) => {
      if (!n?.today) return notNow(c);
      const on = Boolean(s?.master?.on);
      const usd = (/** @type {any} */ x) => `$${(Number(x) || 0).toFixed(2)}`;
      return { say: c.t(`AI is ${on ? "ON" : "OFF"}. Today: ${n.today.calls} requests, ${usd(n.limit?.used ?? n.today.usd)}${n.limit?.usd ? ` of ${usd(n.limit.usd)}` : ""}.`, `AI ${on ? "ON" : "OFF"} hai. Aaj: ${n.today.calls} request, ${usd(n.limit?.used ?? n.today.usd)}${n.limit?.usd ? ` / ${usd(n.limit.usd)}` : ""}.`, `AI ${on ? "चालू" : "बंद"} है। आज: ${n.today.calls} अनुरोध, ${usd(n.limit?.used ?? n.today.usd)}${n.limit?.usd ? ` / ${usd(n.limit.usd)}` : ""}।`), facts: facts({ k: "AI", v: on ? "ON" : "OFF", tone: on ? "up" : "" }, fact(c, "Used today", usd(n.limit?.used ?? n.today.usd)), fact(c, "Limit", n.limit?.usd ? usd(n.limit.usd) : "—")), href: "/vdesk/ai" };
    },
  },
};

const switches = (/** @type {Data} */ k) => /** @type {{ id: string, label: string, on: boolean }[]} */ ((k?.groups || []).flatMap((/** @type {Data} */ g) => g.items || []));
const priceTable = (/** @type {Say} */ c, /** @type {Data[]} */ r) => ({ head: heads(c, "Stock", "Price", "Day"), rows: r.map((x) => [sym(x.symbol), rs(x.last), cell(pc(x.changePct), x.changePct)]) });
/** What calls like this one have been worth, in the record's own plain words. */
function standing(/** @type {Say} */ c, /** @type {Data} */ s) {
  if (!s) return "";
  if (s.proof === "losing") return c.t(`Record: ${s.text || "such calls have lost money"}.`, "Record: aisi calls ne charges ke baad paisa ganwaya hai.", "रिकॉर्ड: ऐसी कॉल ने शुल्क के बाद पैसा गँवाया है।");
  if (s.proof === "proven" || s.act) return c.t(`Record: ${s.text || "such calls have earned after costs"}.`, "Record: aisi calls charges ke baad faayde me rahi hain. Ye vaada nahi hai.", "रिकॉर्ड: ऐसी कॉल शुल्क के बाद फ़ायदे में रही हैं। यह वादा नहीं है।");
  return c.t("Not proven: there is too little record to say that such calls earn.", "Saabit nahi: abhi itna record nahi ki aisi calls kamaati hain ya nahi.", "साबित नहीं: अभी इतना रिकॉर्ड नहीं कि ऐसी कॉल कमाती हैं या नहीं।");
}
/** The questions that usually follow about the same stock. */
function about(/** @type {Say} */ c, /** @type {string} */ s, /** @type {string} */ not = "") {
  const all = [["levels", c.t("Levels", "Levels", "लेवल"), `${s} levels`], ["plan", c.t("Entry, stop, target", "Entry, stop, target", "एंट्री, स्टॉप, टारगेट"), `${s} entry stop target`], ["forecast", c.t("Forecast", "Forecast", "अनुमान"), `${s} forecast`], ["news", c.t("News", "News", "ख़बरें"), `${s} news`]];
  return all.filter((x) => x[0] !== not).slice(0, 3).map(([, l, q]) => ({ label: l, say: q }));
}
const tags = (/** @type {Data} */ x) => /** @type {string[]} */ ((x.symbols || x.rules?.symbols || x.stocks || []).map((/** @type {Data} */ s) => (typeof s === "string" ? s : s.symbol)));
const newsRow = (/** @type {Data} */ x) => ({ t: String(x.title || x.headline || x.text || "").slice(0, 200), s: [x.sourceLabel || x.source || x.where || "", x.at || x.time || x.publishedAt ? clock(x.at || x.time || x.publishedAt) : ""].filter(Boolean).join(" · "), ...(/^https?:\/\//.test(String(x.link || x.url || "")) ? { href: String(x.link || x.url) } : {}) });
/** @returns {Out} */
function newsOut(/** @type {Say} */ c, /** @type {Data[] | undefined} */ items, /** @type {string} */ what) {
  const l = (items || []).slice(0, 10);
  if (!l.length) return { say: what ? c.t(`No recent news on ${what}.`, `${what} par koi taaza khabar nahi.`, `${what} पर कोई ताज़ा ख़बर नहीं।`) : c.t("No news has been read yet.", "Abhi koi khabar nahi padhi gayi hai.", "अभी कोई ख़बर नहीं पढ़ी गई है।"), href: "/vdesk/social" };
  return { say: what ? c.t(`${l.length} recent on ${what}.`, `${what} par ${l.length} taaza khabrein.`, `${what} पर ${l.length} ताज़ा ख़बरें।`) : c.t("The latest headlines:", "Taaza khabrein:", "ताज़ा ख़बरें:"), list: l.map(newsRow), href: "/vdesk/social" };
}
/** Minutes from now to "3:30 PM" today in India. */
function minsTo(/** @type {string} */ hhmm, /** @type {number} */ now) {
  const m = /^(\d+):(\d+)\s*(AM|PM)$/i.exec(hhmm);
  if (!m) return null;
  const d = new Date(now + 5.5 * 3600000);
  return Math.max(0, ((Number(m[1]) % 12) + (/pm/i.test(m[3]) ? 12 : 0)) * 60 + Number(m[2]) - (d.getUTCHours() * 60 + d.getUTCMinutes()));
}

module.exports = { READS, switches, open, PENDING, at, view };

"use strict";
// What TradeAI does with the chat itself (2 January 2027): a new chat, a search, an export, a saved question, a question asked by itself
// at a time, the help, and opening a screen. `do` is carried out by the page; the two that are kept (a saved and a scheduled question)
// show a card first, as every change does.

/** @typedef {any} Data */
/** @typedef {import("./reads").Say} Say */

const DESK = "/vdesk/stock-report";
const PAGES = /** @type {Record<string, string>} */ ({ home: "/vdesk", ai: "/vdesk/ai", expenses: "/vdesk/expenses", loans: "/vdesk/loans", academy: "/vdesk/academy", kundali: "/vdesk/kundali", news: "/vdesk/social", paper: `${DESK}?view=paper`, record: `${DESK}?view=record`, setup: `${DESK}?view=setup` });
const NAMES = /** @type {Record<string, [string, string]>} */ ({
  orders: ["Orders and positions", "ऑर्डर और पोज़िशन"], switches: ["Switches", "स्विच"], risk: ["Risk and limits", "रिस्क और सीमाएँ"], alerts: ["Alerts", "अलर्ट"], watchlist: ["Watchlist", "वॉचलिस्ट"], market: ["Market", "बाज़ार"], stock: ["One stock", "एक शेयर"], account: ["My account", "मेरा खाता"],
  advisory: ["Advisory", "सलाह"], screener: ["Screener", "स्क्रीनर"], news: ["News", "ख़बरें"], reports: ["Reports", "रिपोर्ट"], preferences: ["Preferences", "पसंद"], chat: ["Chat", "चैट"], system: ["System", "सिस्टम"], ai: ["AI", "AI"],
});
const groupName = (/** @type {string} */ g, /** @type {string} */ lang) => (NAMES[g] ? NAMES[g][lang === "hi" ? 1 : 0] : g);

/** @type {Record<string, { title: string, group: string, say: string[], answer: (i: Data, c: Say, x: Data) => Data, card?: (i: Data, c: Say, d: Data, mine: Data) => Data, reads: (i: Data) => string[], own?: (i: Data) => Data, done?: (i: Data, c: Say, r: Data) => Data }>} */
const CHATS = {
  help: {
    title: "What TradeAI can do", group: "chat", say: ["What can you do?"], reads: () => [],
    answer: (_i, c, { registry }) => {
      /** @type {Record<string, string[]>} */ const by = {};
      for (const a of /** @type {Data[]} */ (Object.values(registry))) (by[a.group] = by[a.group] || []).push(a.say[0]);
      return { say: c.t("Ask in your own words, in English, Hindi or Hinglish. For example:", "Apne shabdon me poochhein: English, Hindi ya Hinglish. Jaise:", "अपने शब्दों में पूछें: अंग्रेज़ी, हिन्दी या हिंग्लिश। जैसे:"), groups: Object.entries(by).map(([g, l]) => ({ name: groupName(g, c.lang), say: l })) };
    },
  },
  "screen.open": {
    title: "Open a screen", group: "chat", say: ["Open the screener", "Open SBIN"], reads: () => [],
    answer: (i, c, { link }) => {
      const l = link({ screen: i.screen, symbol: i.symbol }) || (PAGES[i.screen] ? { label: i.screen, href: PAGES[i.screen] } : null);
      if (!l) return { say: c.t("There is no such screen.", "Aisi koi screen nahi hai.", "ऐसी कोई स्क्रीन नहीं है।") };
      const name = l.label.replace(/^(the|your) /i, "");
      return { say: c.t(`Opening ${l.label}.`, `${name} khol rahe hain.`, `${name} खोल रहे हैं।`), do: { open: l.href }, href: l.href, ...(i.symbol ? { symbol: i.symbol } : {}) };
    },
  },
  "chat.new": { title: "New chat", group: "chat", say: ["New chat"], reads: () => [], answer: (_i, c) => ({ say: c.t("A new chat is open.", "Nayi chat khul gayi.", "नई चैट खुल गई।"), do: { chat: "new" } }) },
  "chat.search": { title: "Search my chats", group: "chat", say: ["Search chats for RELIANCE"], reads: () => [], answer: (i, c) => ({ say: c.t(`Chats with “${i.q || ""}” are in the sidebar.`, `“${i.q || ""}” wali chats sidebar me hain.`, `“${i.q || ""}” वाली चैट साइडबार में हैं।`), do: { chat: "search", q: i.q || "" } }) },
  "chat.export": { title: "Export this chat", group: "chat", say: ["Export this chat"], reads: () => [], answer: (_i, c) => ({ say: c.t("The chat is being saved as a file.", "Chat file me save ho rahi hai.", "चैट फ़ाइल में सेव हो रही है।"), do: { chat: "export" } }) },
  "schedule.list": {
    title: "My scheduled questions", group: "chat", say: ["Show my scheduled questions"], reads: () => [],
    answer: (_i, c, { record }) => (record.scheduled.length ? { say: c.t(`${record.scheduled.length} scheduled.`, `${record.scheduled.length} schedule hain.`, `${record.scheduled.length} शेड्यूल हैं।`), table: { head: [c.t("Time", "Samay", "समय"), c.t("Question", "Sawaal", "सवाल")], rows: record.scheduled.map((/** @type {Data} */ s) => [s.time, `${s.ask}${s.on ? "" : " (OFF)"}`]) } } : { say: c.t("No question is scheduled.", "Koi sawaal schedule nahi hai.", "कोई सवाल शेड्यूल नहीं है।"), more: [{ label: c.t("9:20 briefing", "9:20 briefing", "9:20 ब्रीफ़िंग"), say: "Every day at 9:20 am: How is the market?" }, { label: c.t("3:10 review", "3:10 review", "3:10 समीक्षा"), say: "Every day at 3:10 pm: Today's summary" }] }),
  },
  "schedule.add": {
    title: "Ask a question by itself at a time", group: "chat", say: ["Every day at 9:20 am: How is the market?"], reads: () => [], answer: () => ({ say: "" }),
    card: (i, c) => (i.ask && i.time ? { title: c.t("Scheduled question, every trading day", "Har trading din ka sawaal", "हर ट्रेडिंग दिन का सवाल"), rows: [[i.time, "—", i.ask]] } : { say: c.t("Say the time and the question, for example “Every day at 9:20 am: How is the market?”.", "Samay aur sawaal kahein, jaise “Every day at 9:20 am: How is the market?”.", "समय और सवाल कहें, जैसे “Every day at 9:20 am: How is the market?”।") }),
    own: (i) => ({ schedule: { time: i.time, ask: i.ask } }),
    done: (i, c) => ({ say: c.t(`Done: asked at ${i.time} on every trading day.`, `Ho gaya: har trading din ${i.time} par poochha jayega.`, `हो गया: हर ट्रेडिंग दिन ${i.time} पर पूछा जाएगा।`), refresh: "mine" }),
  },
  "prompt.save": {
    title: "Save a question", group: "chat", say: ["Save this question"], reads: () => [], answer: () => ({ say: "" }),
    card: (i, c) => (i.ask ? { title: c.t("Save this question", "Ye sawaal save karna", "यह सवाल सेव करना"), rows: [[c.t("Question", "Sawaal", "सवाल"), "—", i.ask]] } : { say: c.t("There is no question before this one to save.", "Isse pehle koi sawaal nahi hai.", "इससे पहले कोई सवाल नहीं है।") }),
    own: (i) => ({ prompt: i.ask }),
    done: (_i, c) => ({ say: c.t("Done: the question is saved.", "Ho gaya: sawaal save.", "हो गया: सवाल सेव।"), refresh: "mine" }),
  },
};

module.exports = { CHATS, PAGES, groupName };

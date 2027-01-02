"use strict";
// TradeAI's own words (2 January 2027): which language the person wrote in, and how figures, times and labels are written in it.
// "en" English · "hinglish" Hindi in Roman letters · "hi" Hindi in Devanagari. A sentence is kept as a triple [en, hinglish, hi].

const { num } = require("../figures");

const LANGS = ["en", "hinglish", "hi"];
// Roman Hindi that is no English word ("do", "me", "to", "hi", "par" are left out: they are both)
const HINDI = new Set("ka ke ki ko hai hain kya kyu kyun mera meri mere aaj kal abhi kitna kitne kitni karo kardo karna kar dikhao dikha batao bata bataiye chahiye kharido kharid becho bech lelo nikalo nikal hatao lagao lagana laga chalu band bhav kaisa kaise kaisi kaun kaunsa konsa kab kahan kaha aur nahi nahin mat wala wali wale upar neeche niche raha rahi rahe hua hui gaya gayi jayega jaega hoga sab saare sabhi bolo sakta sakti sakte munafa nuksan paisa paise rupaye bazaar tha thi mujhe mein isko usko iska uska iski kuch kuchh lena dena khol kholo rakho badha ghata shukriya dhanyavaad haan theek thik accha acha bhai yaar".split(" "));

/** The language of a message: by its script first, then by its words. */
function langOf(/** @type {string} */ text, /** @type {string} */ before = "en") {
  const s = String(text || "");
  if (/[\u0900-\u097F]/.test(s)) return "hi";
  const words = s.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  if (words.some((w) => HINDI.has(w))) return "hinglish";
  return words.filter((w) => w.length > 2).length >= 3 || !LANGS.includes(before) ? "en" : before; // "SBIN", "ok": as the chat was going
}

/** @type {Record<string, [string, string]>} */
const LABEL = {
  Price: ["Bhav", "भाव"], Day: ["Aaj", "आज"], Open: ["Khula", "खुला"], High: ["Upar tak", "ऊपर तक"], Low: ["Neeche tak", "नीचे तक"], "Previous close": ["Kal ka close", "कल का बंद भाव"],
  Volume: ["Volume", "वॉल्यूम"], VWAP: ["VWAP", "VWAP"], Support: ["Support", "सपोर्ट"], Resistance: ["Resistance", "रेज़िस्टेंस"], Pivot: ["Pivot", "पिवट"], Entry: ["Entry", "एंट्री"], Stop: ["Stop-loss", "स्टॉप लॉस"],
  Target: ["Target", "टारगेट"], Quantity: ["Quantity", "क्वांटिटी"], Side: ["Side", "दिशा"], Stock: ["Stock", "शेयर"], "P&L": ["P&L", "मुनाफ़ा/नुकसान"], Average: ["Average", "औसत भाव"], Last: ["Abhi", "अभी"], Status: ["Status", "स्थिति"],
  Type: ["Type", "प्रकार"], Time: ["Samay", "समय"], "Net today": ["Aaj ka net", "आज का नेट"], Charges: ["Charges", "शुल्क"], Brokerage: ["Brokerage", "ब्रोकरेज"], Taxes: ["Taxes", "टैक्स"], Available: ["Available", "उपलब्ध"], "In use": ["Use me", "इस्तेमाल में"],
  Cash: ["Cash", "नकद"], "Open P&L": ["Khuli positions", "खुली पोज़िशन"], Trades: ["Trades", "ट्रेड"], "Win rate": ["Jeet", "जीत की दर"], Score: ["Score", "स्कोर"], Why: ["Kyon", "क्यों"], Lean: ["Jhukaav", "झुकाव"], Grade: ["Grade", "ग्रेड"],
  Market: ["Market", "बाज़ार"], "Time left": ["Bacha samay", "बचा समय"], "Next session": ["Agla session", "अगला सत्र"], Holiday: ["Chhutti", "छुट्टी"], Date: ["Tareekh", "तारीख़"], Sector: ["Sector", "सेक्टर"], Setting: ["Setting", "सेटिंग"], Now: ["Abhi", "अभी"],
  New: ["Naya", "नया"], Switch: ["Switch", "स्विच"], Alert: ["Alert", "अलर्ट"], "Upper circuit": ["Upper circuit", "अपर सर्किट"], "Lower circuit": ["Lower circuit", "लोअर सर्किट"], "Expected range": ["Range ka andaza", "रेंज का अनुमान"], "Used today": ["Aaj use hua", "आज इस्तेमाल"], Limit: ["Limit", "सीमा"],
  Source: ["Source", "स्रोत"], Record: ["Record", "रिकॉर्ड"], "Daily stop": ["Din ka stop", "दिन का स्टॉप"], Progress: ["Progress", "प्रगति"], Delivery: ["Delivery", "डिलीवरी"], Value: ["Value", "मूल्य"], "Max pain": ["Max pain", "मैक्स पेन"], Expiry: ["Expiry", "एक्सपायरी"],
};
const label = (/** @type {string} */ lang, /** @type {string} */ en) => (lang === "en" || !LABEL[en] ? en : LABEL[en][lang === "hi" ? 1 : 0]);

const ok = num;
const rs = (/** @type {any} */ n, /** @type {number} */ d = 2) => (ok(n) ? `₹${Number(n).toLocaleString("en-IN", { minimumFractionDigits: Math.abs(n) % 1 && d ? 2 : 0, maximumFractionDigits: d })}` : "—");
const signed = (/** @type {any} */ n) => (ok(n) ? `${n > 0 ? "+" : n < 0 ? "−" : ""}${rs(Math.abs(Math.round(n)), 0)}` : "—");
const pc = (/** @type {any} */ n, /** @type {number} */ d = 2) => (ok(n) ? `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toFixed(d)}%` : "—");
const count = (/** @type {any} */ n) => (ok(n) ? Number(n).toLocaleString("en-IN") : "—");
const tone = (/** @type {any} */ n) => (ok(n) && n !== 0 ? (n > 0 ? "up" : "down") : "");
const IST = 5.5 * 3600000;
/** "10:42 AM" of a time in milliseconds or ISO, in India. */
const clock = (/** @type {any} */ at) => {
  const ms = typeof at === "number" ? at : Date.parse(String(at || ""));
  if (!Number.isFinite(ms)) return "—";
  const d = new Date(ms + IST);
  return `${d.getUTCHours() % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, "0")} ${d.getUTCHours() < 12 ? "AM" : "PM"}`;
};
/** 135 → "2 h 15 min" in the language. */
const span = (/** @type {string} */ lang, /** @type {any} */ min) => {
  if (!ok(min)) return "—";
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  const u = lang === "hi" ? [" घंटे", " मिनट"] : lang === "hinglish" ? [" ghante", " minute"] : [" h", " min"];
  return [h ? `${h}${u[0]}` : "", m || !h ? `${m}${u[1]}` : ""].filter(Boolean).join(" ");
};

module.exports = { LANGS, langOf, label, rs, signed, pc, count, tone, clock, span, ok };

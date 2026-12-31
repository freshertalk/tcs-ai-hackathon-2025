"use strict";
// Where a birth happened: Indian towns, 548,000 Indian villages, and the world's larger cities, found by a name typed in
// Hindi or in English, however it is spelt ("गोरखपुर", "Gorakhpur", "Gorakpur").
//
//   places.json        3,400 Indian towns (Hindi names for the well-known ones) and 3,000 cities elsewhere with their time zones
//   villages.txt.br    "Name\tSS lat lon" in thousandths of a degree, sorted by name. Read once, on the first search that needs
//                      it, and kept as one Latin-1 string (13 MB); a search reads the part of its first letter only.
// Both from GeoNames (geonames.org), CC BY 4.0 — the page says so beside the search.
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

/** @type {Record<string, string>} */ const STATES = {
  AN: "अंडमान और निकोबार", AP: "आंध्र प्रदेश", AR: "अरुणाचल प्रदेश", AS: "असम", BR: "बिहार", CG: "छत्तीसगढ़", CH: "चंडीगढ़", DL: "दिल्ली", DN: "दादरा और नगर हवेली, दमन और दीव", GA: "गोवा", GJ: "गुजरात", HP: "हिमाचल प्रदेश", HR: "हरियाणा", JH: "झारखंड", JK: "जम्मू और कश्मीर", KA: "कर्नाटक", KL: "केरल", LA: "लद्दाख", LD: "लक्षद्वीप", MH: "महाराष्ट्र", ML: "मेघालय", MN: "मणिपुर", MP: "मध्य प्रदेश", MZ: "मिज़ोरम", NL: "नागालैंड", OD: "ओडिशा", PB: "पंजाब", PY: "पुदुच्चेरी", RJ: "राजस्थान", SK: "सिक्किम", TN: "तमिलनाडु", TR: "त्रिपुरा", TS: "तेलंगाना", UK: "उत्तराखंड", UP: "उत्तर प्रदेश", WB: "पश्चिम बंगाल",
};
const COUNTRY = (() => {
  try {
    const n = new Intl.DisplayNames(["hi"], { type: "region" });
    return (/** @type {string} */ c) => n.of(c) || c;
  } catch {
    return (/** @type {string} */ c) => c;
  }
})();

/* ------------------------------------------------------------------ spelling */
/** @type {Record<string, string>} */ const DEV = { क: "k", ख: "kh", ग: "g", घ: "gh", ङ: "n", च: "ch", छ: "chh", ज: "j", झ: "jh", ञ: "n", ट: "t", ठ: "th", ड: "d", ढ: "dh", ण: "n", त: "t", थ: "th", द: "d", ध: "dh", न: "n", प: "p", फ: "ph", ब: "b", भ: "bh", म: "m", य: "y", र: "r", ल: "l", व: "v", श: "sh", ष: "sh", स: "s", ह: "h", ळ: "l" };
/** @type {Record<string, string>} */ const VOW = { अ: "a", आ: "a", इ: "i", ई: "i", उ: "u", ऊ: "u", ऋ: "ri", ए: "e", ऐ: "ai", ओ: "o", औ: "au", ऑ: "o", "ा": "a", "ि": "i", "ी": "i", "ु": "u", "ू": "u", "ृ": "ri", "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ॉ": "o", "ॅ": "a" };
/** Devanagari to plain Latin letters, close enough to look a place up by. */
function latin(/** @type {string} */ text) {
  // ड़ and ढ़ are written with an r in English (Aligarh, Barhalganj); the other dots change no letter here
  const t = String(text).normalize("NFC").replace(/गा[ँं]व/g, "गाओन").replace(/[\u0921\u0922]\u093c/g, "\u0930").replace(/\u093c/g, "");
  let out = "";
  for (let i = 0; i < t.length; i += 1) {
    const c = t[i];
    const n = t[i + 1] || "";
    if (DEV[c]) out += DEV[c] + (n === "्" || /[\u093e-\u094c]/.test(n) || !n || /\s/.test(n) ? "" : "a");
    else if (VOW[c]) out += VOW[c];
    else if (c === "ं" || c === "ँ") out += "n";
    else if (c !== "्" && c !== "ः") out += c;
  }
  return out;
}
/** What is left of a name when spelling is ignored: consonants only, the pairs people swap made one. */
function skeleton(/** @type {string} */ name) {
  return latin(name)
    .toLowerCase()
    .replace(/[^a-z]/g, "")
    .replace(/x/g, "ks")
    .replace(/chh?/g, "c")
    .replace(/sh/g, "s")
    .replace(/ph|f/g, "p")
    .replace(/z/g, "j")
    .replace(/q|ck/g, "k")
    .replace(/w/g, "v")
    .replace(/([kgcjtdpb])h/g, "$1")
    .replace(/n(?=[pb])/g, "m")
    .replace(/(?!^)[aeiouyh]/g, "")
    .replace(/^[aeiouy]+/, "a")
    .replace(/(.)\1+/g, "$1");
}
const plain = (/** @type {string} */ s) => latin(s).toLowerCase().replace(/[^a-z]/g, "");
/** The consonants alone, the "h" kept: a half-typed name is known by them ("बड़हल" → brhl → Barhalganj, not Bareilly). */
const bones = (/** @type {string} */ pl) => pl.replace(/w/g, "v").replace(/q/g, "k").replace(/z/g, "j").replace(/[aeiouy]/g, "").replace(/(.)\1+/g, "$1");
/** How far two spellings are apart (edits), for the order of answers. */
function apart(/** @type {string} */ a, /** @type {string} */ b) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[b.length];
}
/** The typed Hindi name may stand for a place only when the two are truly the same word. */
const sameWord = (/** @type {string} */ typed, /** @type {string} */ name) => apart(typed, name) <= Math.max(1, Math.floor(typed.length * 0.2));
const pause = () => new Promise((r) => setImmediate(r));
const km = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ c, /** @type {number} */ d) => Math.hypot((a - c) * 111.2, (b - d) * 111.2 * Math.cos((a * Math.PI) / 180));

/* ------------------------------------------------------------------ the lists */
/** @type {Record<string, string>} */ const WORLD_HI = { "New York|US": "न्यूयॉर्क", "Los Angeles|US": "लॉस एंजिलिस", "Chicago|US": "शिकागो", "Houston|US": "ह्यूस्टन", "Dallas|US": "डलास", "San Francisco|US": "सैन फ्रांसिस्को", "San Jose|US": "सैन होज़े", "Washington, D.C.|US": "वाशिंगटन डीसी", "Boston|US": "बोस्टन", "Seattle|US": "सिएटल", "Atlanta|US": "अटलांटा", "London|GB": "लंदन", "Birmingham|GB": "बर्मिंघम", "Manchester|GB": "मैनचेस्टर", "Toronto|CA": "टोरंटो", "Vancouver|CA": "वैंकूवर", "Sydney|AU": "सिडनी", "Melbourne|AU": "मेलबर्न", "Auckland|NZ": "ऑकलैंड", "Dubai|AE": "दुबई", "Abu Dhabi|AE": "अबू धाबी", "Sharjah|AE": "शारजाह", "Doha|QA": "दोहा", "Riyadh|SA": "रियाद", "Jeddah|SA": "जेद्दा", "Kuwait|KW": "कुवैत", "Muscat|OM": "मस्कट", "Manama|BH": "मनामा", "Singapore|SG": "सिंगापुर", "Kuala Lumpur|MY": "कुआलालंपुर", "Bangkok|TH": "बैंकॉक", "Hong Kong|HK": "हांगकांग", "Tokyo|JP": "टोक्यो", "Paris|FR": "पेरिस", "Berlin|DE": "बर्लिन", "Frankfurt|DE": "फ्रैंकफर्ट", "Moscow|RU": "मॉस्को", "Kathmandu|NP": "काठमांडू", "Pokhara|NP": "पोखरा", "Biratnagar|NP": "विराटनगर", "Birganj|NP": "बीरगंज", "Janakpur|NP": "जनकपुर", "Nepalganj|NP": "नेपालगंज", "Butwal|NP": "बुटवल", "Dhaka|BD": "ढाका", "Chittagong|BD": "चटगाँव", "Lahore|PK": "लाहौर", "Karachi|PK": "कराची", "Islamabad|PK": "इस्लामाबाद", "Colombo|LK": "कोलंबो", "Port Louis|MU": "पोर्ट लुई", "Suva|FJ": "सुवा", "Durban|ZA": "डरबन", "Johannesburg|ZA": "जोहान्सबर्ग", "Nairobi|KE": "नैरोबी" };
// towns people name otherwise than the list does: a district whose town has another name, a town listed under its old one
// [name in the list, state, the Hindi to show, other names, and for one the list lacks: latitude, longitude, thousands of people]
const ALSO = /** @type {[string, string, string, string[], number?, number?, number?][]} */ ([
  ["Chillupar", "UP", "बड़हलगंज", ["Barhalganj"]], ["Naugarh", "UP", "नौगढ़ (सिद्धार्थनगर)", ["Siddharthnagar", "Siddharth Nagar"], 27.302, 83.096, 25],
  ["Khalilabad", "UP", "खलीलाबाद (संत कबीर नगर)", ["Sant Kabir Nagar"]], ["Noida", "UP", "नोएडा", ["Gautam Buddha Nagar"]], ["Manjhanpur", "UP", "मंझनपुर (कौशांबी)", ["Kaushambi"]],
  ["Robertsganj", "UP", "रॉबर्ट्सगंज (सोनभद्र)", ["Sonbhadra"]], ["Bhabhua", "BR", "भभुआ (कैमूर)", ["Bhabua", "Kaimur"]], ["Sasaram", "BR", "सासाराम (रोहतास)", ["Rohtas"]], ["Chapra", "BR", "छपरा (सारण)", ["Saran"]],
  ["Hajipur", "BR", "हाजीपुर (वैशाली)", ["Vaishali"]], ["Bettiah", "BR", "बेतिया (पश्चिम चंपारण)", ["Pashchim Champaran", "West Champaran"]], ["Mothihari", "BR", "मोतिहारी (पूर्वी चंपारण)", ["Motihari", "Purvi Champaran", "East Champaran"]], ["Bihar Sharif", "BR", "बिहार शरीफ़ (नालंदा)", ["Nalanda"]],
]);
/** @type {{ india: IndiaRow[], world: IndiaRow[] } | null} */ let towns = null;
function load() {
  if (towns) return towns;
  const j = JSON.parse(fs.readFileSync(path.join(__dirname, "places.json"), "utf8"));
  for (const [n, s, h, more, lat, lon, k] of ALSO) {
    const row = j.india.find((/** @type {PlaceRow} */ x) => x[0] === n && x[3] === s);
    if (row) Object.assign(row, { 1: h, 2: [...row[2], ...more] });
    else if (lat) j.india.push([n, h, more, s, lat, lon, k]);
  }
  const india = j.india.map((/** @type {PlaceRow} */ [n, h, also, s, lat, lon, k]) => ({ n, h, s, lat, lon, k, zone: "Asia/Kolkata", keys: [n, ...(h ? [h.replace(/ \(.*/, "")] : []), ...also].map((x) => [skeleton(x), plain(x), bones(plain(x))]) }));
  const world = j.world.map((/** @type {[string, string, string, number, number, number, number]} */ [n, p, c, lat, lon, z, k]) => {
    const h = WORLD_HI[`${n}|${c}`] || "";
    return { n, h, p, c, lat, lon, k, zone: j.zones[z], keys: (h ? [n, h] : [n]).map((x) => [skeleton(x), plain(x), bones(plain(x))]) };
  });
  towns = { india, world };
  return towns;
}
/** @type {Promise<unknown> | null} */ let villages = null; // a promise of the string
function loadVillages() {
  if (!villages)
    villages = new Promise((resolve) => {
      fs.readFile(path.join(__dirname, "villages.txt.br"), (err, buf) => {
        if (err) return resolve("");
        zlib.brotliDecompress(buf, (e, t) => resolve(e ? "" : t.toString("latin1")));
      });
    });
  return villages;
}
/** The part of the village list that starts with a letter. */
function letterPart(/** @type {string} */ text, /** @type {string} */ letter) {
  const L = letter.toUpperCase();
  const at = text.indexOf(`\n${L}`);
  if (at < 0) return "";
  let to = -1;
  for (let c = L.charCodeAt(0) + 1; c <= 90 && to < 0; c += 1) to = text.indexOf(`\n${String.fromCharCode(c)}`, at);
  return text.slice(at, to < 0 ? undefined : to + 1);
}
/** @type {Record<string, string[]>} */ const SWAPS = { v: ["V", "W", "B"], b: ["B", "V"], k: ["K", "C", "Q"], c: ["C"], s: ["S"], p: ["P", "F"], j: ["J", "Z"], a: ["A", "E", "I", "O", "U", "Y"], y: ["Y"], g: ["G"] };

function nearest(/** @type {number} */ lat, /** @type {number} */ lon, /** @type {string} */ but) {
  let best = null;
  for (const t of load().india) {
    if (t.k < 40 || t.n === but) continue;
    const d = km(lat, lon, t.lat, t.lon);
    if (!best || d < best.d) best = { d, t };
  }
  return best && best.d < 150 ? best : null;
}

/**
 * Places like a typed name: [{ name, detail, lat, lon, zone }], the likeliest first.
 * A name typed in Hindi is given back as it was typed, for the Kundali to carry.
 */
async function searchPlaces(/** @type {string} */ query, /** @type {{ limit?: number }} */ { limit = 12 } = {}) {
  const [first, ...rest] = String(query || "").trim().slice(0, 60).split(/[,،]/);
  const q = first.trim();
  const want = plain(q);
  const key = skeleton(q);
  if (want.length < 2) return [];
  const hint = rest.join(" ").trim();
  const hindi = /[\u0900-\u097f]/.test(q);
  /** @type {FoundRow[]} */ const found = [];
  const bone = bones(want);
  // a letter that was typed must be in the name ("h" of बड़हल); one left out ("Gorakpur") is nearly forgiven
  const lost = (/** @type {string} */ bn) => (bn === bone ? 0 : bn.length < bone.length ? 2.5 : 0.3);
  // how much of the name is still to come; the endings that half of India's towns have count for little
  const tail = (/** @type {string} */ bn) => (/^(gnj|pr|ngr|gr|gd|bd)$/.test(bn.slice(bone.length)) ? 0.2 : (bn.length - bone.length) * 0.35);
  const rate = (/** @type {string[][]} */ keys, /** @type {number} */ k) => {
    let best = null;
    for (const [sk, pl, bn] of keys) {
      const exact = pl === want ? 0 : pl.startsWith(want) ? 1 + (pl.length - want.length) * 0.2 : sk === key && key.length > 1 ? 1.2 + apart(pl, want) * 0.6 + lost(bn) : bone.length > 2 && bn.startsWith(bone) ? 2 + tail(bn) : key.length > 2 && sk.startsWith(key) ? 5 + apart(pl.slice(0, want.length), want) : null;
      if (exact !== null && (best === null || exact < best)) best = exact;
    }
    return best === null ? null : best - Math.log10(1 + k) * 1.1;
  };
  const { india, world } = load();
  for (const t of india) {
    const r = rate(t.keys, t.k);
    if (r !== null) found.push({ r, name: t.h || (hindi && sameWord(want, t.keys[0][1]) ? q : t.n), latin: t.n, state: t.s, lat: t.lat, lon: t.lon, zone: t.zone });
  }
  for (const t of world) {
    const r = rate(t.keys, t.k);
    if (r !== null) found.push({ r: r + 1.5, name: t.h || (hindi && sameWord(want, t.keys[0][1]) ? q : t.n), latin: t.n, country: t.c, prov: t.p, lat: t.lat, lon: t.lon, zone: t.zone });
  }
  // the villages: names whose consonants agree, among those starting with the letters this sound is written with
  if (want.length >= 3 && key.length >= 2) {
    const text = /** @type {string} */ (await loadVillages());
    /** @type {FoundRow[]} */ const seen = [];
    for (const L of SWAPS[key[0]] || [key[0].toUpperCase()]) {
      const part = letterPart(text, L);
      let at = 1;
      let n = 0;
      // walk the lines by index: no array of half a million strings is ever made
      while (at > 0 && at < part.length) {
        // the desk's live prices share this thread: never hold it for more than a few milliseconds
        if ((n += 1) % 4000 === 0) await pause();
        const tab = part.indexOf("\t", at);
        const end = part.indexOf("\n", tab);
        if (tab < 0 || end < 0) break;
        const name = part.slice(at, tab);
        // most names are ruled out by their length alone
        if (Math.abs(tab - at - want.length) <= 5 || part.slice(at, at + want.length).toLowerCase() === want) {
          const pl = name.toLowerCase().replace(/[^a-z]/g, "");
          let exact = pl === want ? 0.6 : pl.startsWith(want) ? 2 + (pl.length - want.length) * 0.3 : skeleton(name) === key ? 1.6 + apart(pl, want) * 0.7 : null;
          if (exact === null && bone.length > 2) {
            const bn = bones(pl);
            if (bn.startsWith(bone)) exact = 2.4 + tail(bn) + (name.includes(" ") ? 0.5 : 0);
          }
          if (exact !== null) {
            const [a, b] = part.slice(tab + 3, end).split(" ").map((n) => Number(n) / 1000);
            seen.push({ r: exact, name: hindi && sameWord(want, pl) ? q : name, latin: name, state: part.slice(tab + 1, tab + 3), lat: a, lon: b, zone: "Asia/Kolkata", village: true });
          }
        }
        at = end + 1;
      }
    }
    for (const v of seen) if (!found.some((f) => f.state === v.state && !f.village && km(f.lat, f.lon, v.lat, v.lon) < 6)) found.push(v);
  }
  // a hint after a comma ("रामपुर, गोरखपुर") is a state, a country, or the town a village lies near
  if (hint) {
    const h = skeleton(hint);
    const land = found.some((f) => skeleton(f.state ? STATES[f.state] : COUNTRY(/** @type {string} */ (f.country))) === h);
    const by = land ? [] : india.filter((t) => t.keys.some(([sk]) => sk === h));
    for (const f of found) {
      if (skeleton(f.state ? STATES[f.state] : COUNTRY(/** @type {string} */ (f.country))) === h || (f.state && f.state.toLowerCase() === hint.toLowerCase())) f.r -= 4;
      else {
        const d = Math.min(...by.map((t) => km(t.lat, t.lon, f.lat, f.lon)), Infinity);
        if (d < 80) f.r -= 5 - d / 20;
      }
    }
  }
  found.sort((a, b) => a.r - b.r);
  return found.slice(0, limit).map((f) => {
    const place = f.state ? STATES[f.state] : [f.prov, COUNTRY(/** @type {string} */ (f.country))].filter(Boolean).join(", ");
    const near = f.village ? nearest(f.lat, f.lon, f.latin) : null;
    return { name: `${f.name}, ${f.state ? STATES[f.state] : COUNTRY(/** @type {string} */ (f.country))}`, title: f.name, detail: `${place}${near ? ` · ${near.t.h || near.t.n} से ${Math.round(near.d)} किमी` : ""}${/[\u0900-\u097f]/.test(f.name) ? ` · ${f.latin}` : ""}`, lat: f.lat, lon: f.lon, zone: f.zone };
  });
}

module.exports = { searchPlaces, skeleton, latin, STATES };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {{ n: string, h: string, s?: string, lat: number, lon: number, k: number, zone: string, keys: string[][], p?: string, c?: string }} IndiaRow */
/** @typedef {{ r: number, name: string, latin: string, state?: string, lat: number, lon: number, zone: string, village?: boolean, country?: string, prov?: string }} FoundRow */
/** @typedef {[string, string, string[], string, number, number, number]} PlaceRow */

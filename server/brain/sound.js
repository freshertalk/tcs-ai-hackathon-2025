"use strict";
// TradeAI's reader · how a word sounds (2 Jan 2027). Hindi typed in Devanagari is written in Roman letters here, and a Roman word is
// brought to one spelling, so "खरीदो", "kharido", "khareedo" and "kharidoo" meet in one place. Pure: no list of stocks, no meaning.

/** @type {Record<string, string>} */ const CONS = { क: "k", ख: "kh", ग: "g", घ: "gh", ङ: "n", च: "ch", छ: "chh", ज: "j", झ: "jh", ञ: "n", ट: "t", ठ: "th", ड: "d", ढ: "dh", ण: "n", त: "t", थ: "th", द: "d", ध: "dh", न: "n", प: "p", फ: "f", ब: "b", भ: "bh", म: "m", य: "y", र: "r", ल: "l", व: "v", श: "sh", ष: "sh", स: "s", ह: "h", ळ: "l" };
/** @type {Record<string, string>} */ const NUKTA = { क: "k", ख: "kh", ग: "g", ज: "z", ड: "r", ढ: "rh", फ: "f" };
/** @type {Record<string, string>} */ const MATRA = { "ा": "a", "ि": "i", "ी": "i", "ु": "u", "ू": "u", "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ृ": "ri", "ॉ": "o", "ॅ": "e", "ॆ": "e", "ॊ": "o" };
/** @type {Record<string, string>} */ const VOWEL = { अ: "a", आ: "a", इ: "i", ई: "i", उ: "u", ऊ: "u", ए: "e", ऐ: "ai", ओ: "o", औ: "au", ऑ: "o", ऋ: "ri", ऍ: "e" };

const isDev = (/** @type {string} */ s) => /[\u0900-\u097F]/.test(s);

/** "रिलायंस" → "rilayans". The silent "a" at the end, and between two sounded syllables, is left out as it is when spoken. */
function roman(/** @type {string} */ word) {
  /** @type {{ c: string, v: string | null }[]} */ const units = [];
  const s = [...word.normalize("NFD")];
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (CONS[ch]) {
      let c = CONS[ch];
      if (s[i + 1] === "\u093C") {
        c = NUKTA[ch] || c;
        i += 1;
      }
      /** @type {string | null} */ let v = "";
      if (s[i + 1] === "\u094D") {
        v = null;
        i += 1;
      } else if (MATRA[s[i + 1]]) {
        v = MATRA[s[i + 1]];
        i += 1;
      }
      units.push({ c, v });
    } else if (VOWEL[ch]) units.push({ c: "", v: VOWEL[ch] });
    else if (ch === "ं" || ch === "ँ") units.push({ c: "n", v: null });
    else if (/[a-z0-9&-]/i.test(ch)) units.push({ c: ch.toLowerCase(), v: null });
  }
  // v === "" is the inherent "a": silent at the end, and in the middle when a vowel stands on both sides
  for (let i = units.length - 1; i > 0; i -= 1) {
    if (units[i].v !== "") continue;
    const last = i === units.length - 1;
    const before = units[i - 1].v !== null;
    const after = units[i + 1] && units[i + 1].c && units[i + 1].v !== null && !(units[i + 1].v === "" && i + 1 === units.length - 1);
    if (last || (before && after)) units[i].v = null;
  }
  return units.map((u) => u.c + (u.v === "" ? "a" : u.v || "")).join("");
}

// the names of the letters, as they are written in Hindi: "एसबीआई" is S-B-I
/** @type {[string, string][]} */ const LETTERS = [["डब्ल्यू", "W"], ["डब्लू", "W"], ["एफ", "F"], ["एच", "H"], ["एल", "L"], ["एम", "M"], ["एन", "N"], ["एस", "S"], ["एक्स", "X"], ["आर", "R"], ["आई", "I"], ["आइ", "I"], ["क्यू", "Q"], ["यू", "U"], ["वी", "V"], ["वाई", "Y"], ["जेड", "Z"], ["जी", "G"], ["टी", "T"], ["पी", "P"], ["बी", "B"], ["सी", "C"], ["डी", "D"], ["के", "K"], ["जे", "J"], ["ओ", "O"], ["ई", "E"], ["ए", "A"]];
/** "एचडीएफसी" → "HDFC"; "" when the word is not spelled-out letters. */
function letters(/** @type {string} */ word) {
  let rest = word.normalize("NFC");
  let out = "";
  while (rest) {
    const hit = LETTERS.find(([w]) => rest.startsWith(w));
    if (!hit) return "";
    out += hit[1];
    rest = rest.slice(hit[0].length);
  }
  return out.length >= 2 ? out : "";
}

/** One spelling for the many ways a Hindi word is typed in Roman letters. */
function squash(/** @type {string} */ w) {
  return String(w)
    .toLowerCase()
    .replace(/[^a-z0-9&]/g, "")
    .replace(/^(?=.{4})(.*)$/, (x) => x.replace(/c(?=[eiy])/g, "s").replace(/c(?!h)/g, "k")) // "circuit" and "sarkit", "cipla" and "सिप्ला"
    .replace(/iy(?=e)/g, "i")
    .replace(/aa+/g, "a").replace(/ee+|ie(?=[^s]|$)/g, "i").replace(/oo+|ou/g, "u")
    .replace(/w/g, "v").replace(/ph/g, "f").replace(/z/g, "j").replace(/q/g, "k").replace(/ck/g, "k").replace(/chh/g, "ch").replace(/y$/g, "i")
    .replace(/(.)\1+/g, "$1");
}

/** Edit distance with swaps, stopped past `cap`. */
function far(/** @type {string} */ a, /** @type {string} */ b, /** @type {number} */ cap) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  let prev2 = /** @type {number[]} */ ([]);
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let d = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, prev2[j - 2] + 1);
      cur[j] = d;
      if (d < best) best = d;
    }
    if (best > cap) return cap + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[b.length];
}
/** How many slips a word of this length may carry and still be read. */
const slips = (/** @type {number} */ n) => (n >= 9 ? 2 : n >= 5 ? 1 : 0);

module.exports = { isDev, roman, letters, squash, far, slips };

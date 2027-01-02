"use strict";
// TradeAI's reader · numbers in figures and in words (2 Jan 2027): "2k", "1.5 lakh", "1,50,000", "dhai sau", "sadhe teen hazaar", "पचास", "twenty five".

const { isDev, roman, squash } = require("./sound");

/** @type {Record<string, number>} */ const ONES = {};
const list = (/** @type {number} */ from, /** @type {string} */ s) => s.split(" ").forEach((w, i) => w.split("/").forEach((x) => { if (x !== "-") ONES[squash(x)] = from + i; }));
list(0, "zero/shunya one/ek two/do three/teen/tin four/char/chaar five/paanch/panch/paach six/chhe/chhah/che seven/saat/sat eight/aath/ath nine/nau ten/das/dus eleven/gyarah/gyara twelve/barah/bara thirteen/terah/tera fourteen/chaudah/chauda fifteen/pandrah/pandra sixteen/solah/sola seventeen/satrah/satra eighteen/atharah/athara nineteen/unnis/unnees twenty/bees/bis");
list(21, "ikkis/ikkees bais/baees teis/teyees chaubis/chaubees pachchis/pachis/pachees/pacchis chhabbis/chabbis sattais/satais atthais/athais/atthaees untis/unatis thirty/tees/tis ikattis/iktis battis tetis/taintis chautis/chauntis paintis/pentis chhattis/chattis saintis adtis/artis untalis/unchalis forty/fourty/chalis/chaalis iktalis/ektalis bayalis tetalis/taintalis chauvalis/chavalis paintalis/pentalis chhiyalis/chiyalis saintalis adtalis/artalis unchas/unanchas fifty/pachas/pachaas");
list(51, "ikyavan/ikyawan bavan/bawan tirpan/tirepan chauvan/chawan pachpan chhappan/chappan sattavan/sattawan atthavan/athawan unsath sixty/saath/sath iksath basath tirsath chausath painsath chhiyasath sadsath adsath unhattar seventy/sattar ikhattar bahattar tihattar chauhattar pachhattar/pachattar chhihattar/chihattar satattar/sathattar athattar/athhattar unasi eighty/assi/asi ikyasi bayasi tirasi chaurasi pachasi chhiyasi satasi/sattasi atthasi/athasi navasi ninety/ninty/nabbe/navve ikyanve banve/bayanve tiranve chauranve pachanve/pachchanve chhiyanve sattanve atthanve ninyanve/ninyanave");
/** @type {Record<string, number>} */ const SCALE = {};
for (const [v, s] of /** @type {[number, string][]} */ ([[100, "hundred hundreds sau so sou saw"], [1000, "thousand thousands hazar hazaar hajar hajaar hjar k"], [1e5, "lakh lakhs lac lacs laakh lkh l"], [1e7, "crore crores karod karor cr"]])) for (const w of s.split(" ")) SCALE[squash(w)] = v;
/** @type {Record<string, number>} */ const PART = {};
for (const [v, s] of /** @type {[number, string][]} */ ([[1.5, "dedh derh ded"], [2.5, "dhai dhaai adhai dhayi dhaee"]])) for (const w of s.split(" ")) PART[squash(w)] = v;
/** @type {Record<string, number>} */ const LEAN = {};
for (const [v, s] of /** @type {[number, string][]} */ ([[0.25, "sava sawa savaa"], [0.5, "sadhe saadhe sade saade"], [-0.25, "paune pone paun"]])) for (const w of s.split(" ")) LEAN[squash(w)] = v;
const ENGLISH = new Set("one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety".split(" "));
// words that are numbers only beside another number word or a unit: "do" is mostly "give", "tera" "yours", "saath" "with", "bara" …
const SHY = new Set(["ek", "do", "tera", "bara", "sat", "sath", "das", "che", "panch", "tin", "char", "ath", "nau", "bis", "tis", "sola", "satra", "one", "asi", "so", "sav", "l", "k", "cr", "sati", "pachis"].map(squash).filter((w) => ["ek", "do", "tera", "bara", "sat", "sath", "che", "one", "so", "sav", "asi", "l", "k", "cr"].includes(w)));

const keyOf = (/** @type {string} */ w) => squash(isDev(w) ? roman(w) : w);
// Devanagari words whose sound is that of another word, or is written unlike the Roman form
/** @type {Record<string, string>} */ const HINDI = { सौ: "sau", छह: "chhe", छः: "chhe", छै: "chhe", हज़ार: "hazar", हजार: "hazar", लाख: "lakh", करोड़: "karod", ढाई: "dhai", डेढ़: "dedh", साढ़े: "sadhe", सवा: "sava", पौने: "paune", पाँच: "panch", पांच: "panch", दो: "do", एक: "ek", तीन: "teen", चार: "char", सात: "saat", आठ: "aath", नौ: "nau", दस: "das", बीस: "bees", तीस: "tees", साठ: "saath", सत्तर: "sattar", अस्सी: "assi", नब्बे: "nabbe", चालीस: "chalis", पचास: "pachas", पच्चीस: "pachis", पंद्रह: "pandrah", पन्द्रह: "pandrah", बारह: "barah", तेरह: "terah", ग्यारह: "gyarah", चौदह: "chaudah", सोलह: "solah", सत्रह: "satrah", अठारह: "atharah", उन्नीस: "unnis", पैंतीस: "paintis", पैंतालीस: "paintalis", पचपन: "pachpan", पैंसठ: "painsath", पचहत्तर: "pachhattar", पचासी: "pachasi", पचानवे: "pachanve", सैकड़ा: "sau" };
const word = (/** @type {string} */ w) => (HINDI[w.normalize("NFC")] ? squash(HINDI[w.normalize("NFC")]) : keyOf(w));

/**
 * Reads a number that begins at word `i`. @param {string[]} w words, lower case @param {number} i
 * @param {(s: string) => boolean} isUnit whether the word after makes a shy number sure ("do share")
 * @returns {{ value: number, used: number, words: boolean } | null}
 */
function numberAt(w, i, isUnit) {
  const t = w[i];
  const d = t.match(/^(\d+(?:\.\d+)?)(k|l|lakh|lac|cr|hazar|hazaar|hajar)?$/);
  if (d) {
    let v = Number(d[1]) * (d[2] ? SCALE[squash(d[2])] : 1);
    let n = 1;
    const s = w[i + 1] ? word(w[i + 1]) : "";
    if (!d[2] && SCALE[s] && !["so", "l"].includes(s)) {
      v *= SCALE[s];
      n = 2;
    }
    return Number.isFinite(v) ? { value: round(v), used: n, words: false } : null;
  }
  if (/\d/.test(t)) return null;
  // a dozen, "ek darjan", "do darjan"
  const DOZEN = /^(dozen|dozens|darjan|darzan|दर्जन)$/;
  if (DOZEN.test(t)) return { value: 12, used: 1, words: true };
  if (w[i + 1] && DOZEN.test(w[i + 1]) && (ONES[word(t)] || /^(half|aadha|aadhe|आधा|आधे)$/.test(t))) return { value: 12 * (ONES[word(t)] || 0.5), used: 2, words: true };
  // "half a lakh", "aadha lakh", "आधा करोड़"
  if (/^(half|aadha|aadhe|adha|आधा|आधे)$/.test(t)) {
    const a = /^(a|an)$/.test(w[i + 1] || "") ? 1 : 0;
    const s = SCALE[word(w[i + 1 + a] || "")];
    if (s >= 1000 && (w[i + 1 + a] || "").length > 2) return { value: s / 2, used: 2 + a, words: true };
  }
  let total = 0;
  let cur = 0;
  let used = 0;
  /** @type {number | null} */ let lean = null;
  let sure = false;
  for (let j = i; j < w.length; j += 1) {
    const k = word(w[j]);
    const next = w[j + 1] ? word(w[j + 1]) : "";
    if (used && k === "and" && w[j + 1] === "a" && w[j + 2] === "half") {
      cur += 0.5;
      used += 3;
      break;
    }
    // "nine eighty five" is 985, "two fifty" is 250
    if (used === 1 && cur >= 1 && cur <= 20 && ENGLISH.has(w[j - 1]) && ENGLISH.has(w[j]) && ONES[k] >= 10) {
      cur = cur * 100 + ONES[k];
      used += 1;
      sure = true;
      const o = ONES[next];
      if (ONES[k] >= 20 && ONES[k] % 10 === 0 && o >= 1 && o <= 9 && ENGLISH.has(w[j + 1])) {
        cur += o;
        used += 1;
      }
      break;
    }
    if (PART[k] !== undefined && !used && !["ded"].includes(k)) {
      cur += PART[k];
      sure = true;
    } else if (LEAN[k] !== undefined && (ONES[next] !== undefined || (SCALE[next] && k !== squash("sadhe")))) {
      lean = LEAN[k];
      sure = true;
      if (SCALE[next]) cur += 1; // "sava sau" = 1.25 hundred, "paune" alone with a scale = 0.75
    } else if (ONES[k] !== undefined) {
      if (cur && !(cur % 100 === 0 && ONES[k] < 100) && !(cur % 10 === 0 && cur % 100 >= 20 && ONES[k] < 10)) break;
      if (SHY.has(k) && w[j] !== "सात" && !sure && !SCALE[next] && !isUnit(w[j + 1] || "") && !(w[j + 1] === "and" && w[j + 3] === "half") && !(used && !SHY.has(word(w[j - 1])))) break;
      if (["do", "ek", "sath", "tera"].includes(k) && used && !SCALE[next] && !isUnit(w[j + 1] || "") && !ENGLISH.has(w[j - 1])) break;
      cur += ONES[k] + (lean || 0);
      lean = null;
      if (!SHY.has(k)) sure = true;
    } else if (SCALE[k] !== undefined && !["l", "k"].includes(k)) {
      if (["so", "sav"].includes(k) && !cur) break;
      if (!cur && !used && SCALE[k] >= 1e5 && !isUnit(w[j + 1] || "")) break;
      if (lean !== null) {
        cur += lean;
        lean = null;
      }
      const v = (cur || 1) * SCALE[k];
      if (SCALE[k] === 100) cur = v;
      else {
        total += v;
        cur = 0;
      }
      sure = true;
    } else if (used && k === "and" && (ONES[next] !== undefined) && ENGLISH.has(w[j + 1])) {
      used += 1;
      continue;
    } else break;
    used += 1;
  }
  if (!used) return null;
  return { value: round(total + cur), used, words: true };
}
const round = (/** @type {number} */ v) => Math.round(v * 100) / 100;

module.exports = { numberAt, word };

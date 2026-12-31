"use strict";
// अंक ज्योतिष (numerology) and नाम सुधार (name correction): a section of its own beside the Kundali, not a part of it
// (30 Dec 2026, the owner: "ek alag section kundali se alag banao Numerology ke liye … Name Correction (existing name change
// or adding extra characters etc) eska bhi ek alag section banao").
//
// Everything here is arithmetic and a table, so nothing is guessed and no AI writes a word of it:
//   BIRTH      मूलांक is the day of birth brought to one digit, भाग्यांक the whole date. Each digit has a graha for its lord.
//   NAME       The name as it is written in Latin letters, letter by letter: the Chaldean values (1 to 8, the way name
//              numbers are read in India) give the नामांक and its compound number; the Pythagorean values give the
//              expression, the heart's and the outer number.
//   FIT        A name number is held to the two birth numbers by the natural friendship of their lords (the table the
//              Kundali uses, with Rahu like Saturn and Ketu like Mars), and its compound number by the meanings Cheiro set
//              down for 10 to 52. Schools differ on both; the page says so.
//   CORRECTION Small changes of spelling that keep the sound (a consonant or an "a" doubled, "ee" for "i", an "h" at the
//              end, v for w), each weighed the same way. A suggestion is never a promise, and a change on paper is the
//              person's own decision and a legal step.
const T = require("./tables");

const CHALDEAN = Object.fromEntries(Object.entries({ 1: "AIJQY", 2: "BKR", 3: "CGLS", 4: "DMT", 5: "EHNX", 6: "UVW", 7: "OZ", 8: "FP" }).flatMap(([n, s]) => [...s].map((c) => [c, Number(n)])));
const PYTHA = Object.fromEntries(Object.entries({ 1: "AJS", 2: "BKT", 3: "CLU", 4: "DMV", 5: "ENW", 6: "FOX", 7: "GPY", 8: "HQZ", 9: "IR" }).flatMap(([n, s]) => [...s].map((c) => [c, Number(n)])));
const VOWELS = "AEIOU";
/** @type {Record<string, string>} */ const LORD = { 1: "su", 2: "mo", 3: "ju", 4: "ra", 5: "me", 6: "ve", 7: "ke", 8: "sa", 9: "ma" };
// how each lord looks at the others: the natural friendships of the seven, and the nodes by the old line "शनिवत् राहु, कुजवत् केतु"
/** @type {Record<string, Record<string, number>>} */ const REL = {
  su: { mo: 1, ma: 1, me: 0, ju: 1, ve: -1, sa: -1, ra: -1, ke: -1 },
  mo: { su: 1, ma: 0, me: 1, ju: 0, ve: 0, sa: 0, ra: -1, ke: -1 },
  ma: { su: 1, mo: 1, me: -1, ju: 1, ve: 0, sa: 0, ra: -1, ke: 1 },
  me: { su: 1, mo: -1, ma: 0, ju: 0, ve: 1, sa: 0, ra: 1, ke: 0 },
  ju: { su: 1, mo: 1, ma: 1, me: -1, ve: -1, sa: 0, ra: -1, ke: 0 },
  ve: { su: -1, mo: -1, ma: 0, me: 1, ju: 0, sa: 1, ra: 1, ke: 1 },
  sa: { su: -1, mo: -1, ma: -1, me: 1, ju: 0, ve: 1, ra: 1, ke: 1 },
  ra: { su: -1, mo: -1, ma: -1, me: 1, ju: 0, ve: 1, sa: 1, ke: 0 },
  ke: { su: -1, mo: -1, ma: 1, me: 0, ju: 0, ve: 1, sa: 1, ra: 0 },
};
/** @type {Record<string, string>} */ const DAY_OF = { ra: "शनिवार", ke: "मंगलवार" };
const dayOf = (/** @type {string} */ lord) => DAY_OF[lord] || T.VARAS[T.VARA_LORD.indexOf(lord)];

const digits = (/** @type {number} */ n) => String(Math.abs(n)).split("").reduce((a, c) => a + Number(c), 0);
/** A number brought to one digit, 1 to 9. */
const digit = (/** @type {number} */ n) => {
  let v = Math.abs(Math.round(n));
  while (v > 9) v = digits(v);
  return v;
};
/** Two numbers by their lords: 2 dearest friends, 1 friends, 0 even, -1 at odds, -2 enemies. */
const pair = (/** @type {number} */ a, /** @type {number} */ b) => (a === b ? 2 : REL[LORD[a]][LORD[b]] + REL[LORD[b]][LORD[a]]);
/** @type {Record<string, string>} */ const PAIR_WORD = { 2: "परम मित्र", 1: "मित्र", 0: "सम", "-1": "विरोधी", "-2": "शत्रु" };
const lordName = (/** @type {number} */ n) => T.PLANETS[LORD[n]];

/* ------------------------------------------------------------------ the nine numbers */
/** @type {Record<string, string[]>} */ const NUM = {
  1: ["नेतृत्व और आत्मविश्वास", "स्वतंत्र सोच, पहल करने का साहस और आगे रहने की इच्छा इस अंक की पहचान है। ऐसे लोग अपना रास्ता स्वयं बनाते हैं और ज़िम्मेदारी उठाने से नहीं डरते।", "आत्मविश्वास, निर्णय लेने की क्षमता, संगठन", "अहंकार, हठ और दूसरों की बात न सुनने की आदत से बचें", "प्रशासन, प्रबंधन, राजनीति, अपना व्यवसाय, सरकारी सेवा"],
  2: ["संवेदना और सहयोग", "मन कोमल, कल्पनाशील और दूसरों की भावना को जल्दी समझने वाला होता है। ऐसे लोग मेल-जोल, कला और देखभाल के कामों में खिलते हैं।", "कल्पना, सहानुभूति, कूटनीति, स्मरण शक्ति", "मन का बार-बार बदलना, निर्णय में देर और छोटी बात को मन पर लेना", "कला, लेखन, शिक्षण, देखभाल और चिकित्सा, खान-पान, जनसंपर्क"],
  3: ["ज्ञान और अनुशासन", "सीखने और सिखाने की रुचि, ऊँचा लक्ष्य और नियम से चलने का स्वभाव इस अंक में मिलता है। ऐसे लोग सलाहकार और मार्गदर्शक के रूप में माने जाते हैं।", "ज्ञान, आशावाद, अनुशासन, वाणी में प्रभाव", "दूसरों पर अपनी बात थोपना और बहुत अधिक अपेक्षा रखना", "शिक्षा, परामर्श, बैंक और वित्त, न्याय, प्रबंधन, धर्म-कर्म"],
  4: ["अलग सोच और परिश्रम", "लीक से हटकर सोचना, व्यवस्था बनाना और लगातार मेहनत इस अंक की शक्ति है। जीवन में मोड़ अचानक आते हैं, और ऐसे लोग उन्हें अवसर में बदलना जानते हैं।", "व्यावहारिक बुद्धि, तकनीकी समझ, मेहनत, साफ़ बात", "जल्दबाज़ी के निर्णय, बात-बात पर विरोध और अचानक के उतार-चढ़ाव", "तकनीक, इंजीनियरिंग, शोध, मीडिया, मशीन और निर्माण के काम"],
  5: ["बुद्धि और वाणी", "तेज़ समझ, हाज़िरजवाबी और हर स्थिति में ढल जाने का गुण इस अंक में है। ऐसे लोग व्यापार, संवाद और नई चीज़ें सीखने में आगे रहते हैं।", "तर्क, संचार, गणना, चपलता", "अधीरता, एक साथ बहुत से काम उठाना और बात अधूरी छोड़ना", "व्यापार, लेखा, बिक्री, लेखन और पत्रकारिता, संचार, परामर्श"],
  6: ["प्रेम, सौंदर्य और परिवार", "सुंदरता की समझ, मधुर स्वभाव और परिवार को साथ लेकर चलना इस अंक की पहचान है। ऐसे लोग सुख-सुविधा जुटाते हैं और दूसरों को अपना बना लेते हैं।", "आकर्षण, कला-बोध, मेल-मिलाप, ज़िम्मेदारी", "दिखावे और विलास पर खर्च, और दूसरों को खुश रखने में स्वयं को भूलना", "कला, डिज़ाइन, फ़ैशन, आतिथ्य, मनोरंजन, सौंदर्य और सज्जा"],
  7: ["चिंतन और अंतर्ज्ञान", "गहराई से सोचना, खोजना और भीतर की आवाज़ सुनना इस अंक का स्वभाव है। ऐसे लोग अध्ययन, शोध और अध्यात्म में संतोष पाते हैं।", "विश्लेषण, अंतर्ज्ञान, एकाग्रता, आध्यात्मिक रुचि", "अकेले पड़ जाना, संदेह करना और मन की बात न कहना", "शोध, दर्शन, चिकित्सा, लेखन, अध्यात्म, तकनीकी विश्लेषण"],
  8: ["धैर्य और न्याय", "अनुशासन, गंभीरता और लंबी मेहनत के बाद टिकाऊ सफलता इस अंक की राह है। ऐसे लोग ज़िम्मेदारी निभाते हैं और न्याय की बात पर अडिग रहते हैं।", "धैर्य, संगठन, व्यावहारिकता, दूर की सोच", "देर से फल मिलने पर निराशा, कठोरता और अकेले सब उठाने की आदत", "प्रशासन, उद्योग, क़ानून, भूमि और निर्माण, सेवा के बड़े काम"],
  9: ["साहस और ऊर्जा", "जोश, निडरता और दूसरों के लिए खड़े होने का भाव इस अंक में है। ऐसे लोग चुनौती से घबराते नहीं और आगे बढ़कर काम पूरा करते हैं।", "साहस, नेतृत्व, सेवा-भाव, शारीरिक ऊर्जा", "क्रोध, जल्दबाज़ी और बिना सोचे बोल देना", "सेना और पुलिस, खेल, इंजीनियरिंग, शल्य चिकित्सा, भूमि के काम"],
};
/** One of the nine, in full. */
function number(/** @type {number} */ n) {
  const lord = LORD[n];
  const r = T.REMEDY[lord];
  const [word, nature, strengths, care, work] = NUM[n];
  return {
    n, lord: T.PLANETS[lord], word, nature, strengths, care, work, day: dayOf(lord), colour: r.colour, hex: r.hex, gem: r.ratna, deity: r.deity, mantra: r.simple,
    friends: [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((x) => x !== n && pair(n, x) > 0),
    even: [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((x) => pair(n, x) === 0),
    against: [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((x) => pair(n, x) < 0),
  };
}

/* ------------------------------------------------------------------ compound numbers, 10 to 52 */
const GOOD = "शुभ";
const MIXED = "मिश्रित";
const CARE = "सावधानी";
const COMPOUND = {
  10: [GOOD, "भाग्य का चक्र: मान, आत्मविश्वास और योजनाओं के पूरे होने का अंक। उतार और चढ़ाव दोनों आते हैं, पर नाम जाना जाता है।"],
  11: [CARE, "छिपी कठिनाइयों की चेतावनी: दूसरों की ओर से परीक्षा और विश्वास में चूक। साथी सोच-समझकर चुनें।"],
  12: [CARE, "दूसरों की योजनाओं के लिए अपनी बात छोड़नी पड़ती है; मन पर चिंता का भार रहता है।"],
  13: [MIXED, "परिवर्तन का अंक: योजना और स्थान बदलते हैं। शक्ति का सही उपयोग हो तो ऊँचाई मिलती है; अचानक की स्थिति के लिए तैयार रहें।"],
  14: [MIXED, "गति और मेल-जोल का अंक: धन के लेन-देन और बदलाव में लाभ देता है, पर दूसरों की लापरवाही से जोखिम रहता है।"],
  15: [GOOD, "आकर्षण और वाणी का अंक: धन, उपहार और दूसरों का सहयोग मिलता है; संगीत, कला और मंच से जुड़ाव रहता है।"],
  16: [CARE, "अचानक रुकावट की चेतावनी: बनी हुई योजना बिगड़ सकती है। हर बड़ा काम पहले से सोच-समझकर और सुरक्षा रखकर करें।"],
  17: [GOOD, "अत्यंत आध्यात्मिक अंक: कठिनाई से ऊपर उठने की शक्ति देता है; काम लंबे समय तक याद रखा जाता है।"],
  18: [CARE, "भौतिकता और भीतर की शांति की खींचतान: घर-परिवार में कलह और धोखे से सावधानी; क्रोध और जल्दबाज़ी से बचें।"],
  19: [GOOD, "सूर्य का अंक: सुख, सफलता, सम्मान और प्रतिष्ठा का सबसे अनुकूल अंकों में से एक।"],
  20: [MIXED, "जागरण का अंक: नया उद्देश्य और नई योजनाएँ देता है; सांसारिक सफलता में देर और रुकावट आती है, इसलिए धैर्य चाहिए।"],
  21: [GOOD, "उन्नति और सम्मान का अंक: लंबे प्रयास के बाद सफलता और ऊँचा पद मिलता है।"],
  22: [CARE, "भ्रम की चेतावनी: भला व्यक्ति दूसरों की बातों में आकर ग़लत निर्णय ले लेता है। परखकर चलें।"],
  23: [GOOD, "अत्यंत शुभ अंक: सफलता, बड़ों की सहायता और ऊँचे पद वालों का संरक्षण मिलता है।"],
  24: [GOOD, "शुभ अंक: पद और प्रतिष्ठा वालों का साथ, प्रेम और संबंधों से लाभ।"],
  25: [MIXED, "अनुभव से आई शक्ति: शुरू के वर्षों में संघर्ष रहता है, बाद का समय अनुकूल होता है।"],
  26: [CARE, "साझेदारी और ग़लत सलाह से हानि की चेतावनी: उधार, जोखिम भरे दाँव और बिना परखे साथ से दूर रहें।"],
  27: [GOOD, "अधिकार का अंक: बुद्धि के काम का फल, आदेश देने की स्थिति और अपनी योजना पर चलने में सफलता।"],
  28: [CARE, "विरोधाभास का अंक: अच्छी शुरुआत के बाद हानि हो सकती है यदि भविष्य की व्यवस्था न की जाए; दूसरों पर अधिक भरोसे और मुक़दमे से बचें।"],
  29: [CARE, "अनिश्चितता की चेतावनी: भरोसे में चूक, अविश्वसनीय मित्र और अप्रत्याशित कठिनाई। संबंधों में सावधानी रखें।"],
  30: [MIXED, "चिंतन और मानसिक श्रेष्ठता का अंक: न शुभ न अशुभ; फल व्यक्ति की इच्छाशक्ति पर टिका है। भौतिक लाभ की ओर रुचि कम रहती है।"],
  31: [MIXED, "30 के समान, पर अधिक एकांतप्रिय: अपने में रहने का स्वभाव; सांसारिक दृष्टि से बहुत अनुकूल नहीं।"],
  32: [GOOD, "लोगों को जोड़ने की शक्ति वाला अंक: अपने निर्णय पर टिके रहें तो बहुत शुभ; दूसरों की ज़िद में आने पर योजना बिगड़ती है।"],
  37: [GOOD, "अच्छी मित्रता, प्रेम और हर तरह की साझेदारी के लिए शुभ अंक।"],
  43: [CARE, "उथल-पुथल, संघर्ष और रुकावट की चेतावनी देने वाला अंक।"],
  51: [MIXED, "योद्धा का अंक: जो काम उठाया जाए उसमें अचानक उन्नति देता है, पर विरोधियों से सावधान रहना पड़ता है।"],
};
// the rest repeat an earlier one, as Cheiro gives them
/** @type {Record<string, number>} */ const SAME = { 33: 24, 34: 25, 35: 26, 36: 27, 38: 29, 39: 30, 40: 31, 41: 32, 42: 24, 44: 26, 45: 27, 46: 37, 47: 29, 48: 30, 49: 31, 50: 32, 52: 43 };
/** What a name's total says as a compound number: nothing under 10; above 52 its digits are added until it is within the table. */
function compound(/** @type {number} */ total) {
  let n = total;
  while (n > 52) n = digits(n);
  if (n < 10) return null;
  const [kind, text] = /** @type {Record<number, string[]>} */ (COMPOUND)[SAME[n] || n];
  return { n, kind, text, tone: kind === GOOD ? "strong" : kind === CARE ? "low" : "mid" };
}

/* ------------------------------------------------------------------ a name, letter by letter */
class AnkError extends Error {
  constructor(/** @type {string} */ message, /** @type {string} */ code = "invalid", /** @type {number} */ status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}
/**
 * The name as written in Latin letters: its words, capitalised. Throws with a sentence for the page.
 * @param {string} [x]
 */
function readName(x) {
  const raw = String(x === undefined || x === null ? "" : x).normalize("NFKC").replace(/[.\u2019'`-]/g, " ").replace(/\s+/g, " ").trim();
  if (!raw) throw new AnkError("नाम लिखें।");
  if (/[\u0900-\u097F]/.test(raw)) throw new AnkError("नाम अंग्रेज़ी अक्षरों में लिखें, वैसे ही जैसे काग़ज़ों में लिखा जाता है: अंक अंग्रेज़ी वर्णमाला के अक्षरों से गिने जाते हैं।");
  if (!/^[A-Za-z ]+$/.test(raw)) throw new AnkError("नाम में केवल अंग्रेज़ी अक्षर और खाली जगह रखें।");
  const words = raw.split(" ").map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase());
  if (raw.length > 60 || words.length > 6) throw new AnkError("नाम बहुत लंबा है।");
  if (raw.replace(/ /g, "").length < 2) throw new AnkError("नाम में कम से कम दो अक्षर हों।");
  return words;
}
/** The birth date as "YYYY-MM-DD". Throws with a sentence for the page. */
function readDate(/** @type {string | undefined} */ x, /** @type {number} */ now = Date.now()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(x || ""));
  const ymd = m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
  const real = ymd && new Date(Date.UTC(ymd[0], ymd[1] - 1, ymd[2]));
  if (!ymd || /** @type {Date} */ (real).getUTCMonth() + 1 !== ymd[1] || /** @type {Date} */ (real).getUTCDate() !== ymd[2]) throw new AnkError("जन्म तिथि सही नहीं है।");
  if (ymd[0] < 1900) throw new AnkError("जन्म वर्ष 1900 या उसके बाद का होना चाहिए।");
  if (/** @type {Date} */ (real).getTime() > now + 24 * 3600 * 1000) throw new AnkError("जन्म तिथि भविष्य की है।");
  return ymd;
}
const sum = (/** @type {string} */ word, /** @type {Record<string, number>} */ table, /** @type {(c: string) => boolean} */ keep = () => true) => [...word.toUpperCase()].reduce((a, c) => a + (keep(c) ? table[c] || 0 : 0), 0);
const chaldean = (/** @type {string[]} */ words) => words.reduce((a, w) => a + sum(w, CHALDEAN), 0);

/** The two birth numbers. */
function birthOf(/** @type {number[]} */ ymd) {
  return { mool: digit(ymd[2]), bhagya: digit(digits(ymd[0]) + digits(ymd[1]) + digits(ymd[2])) };
}

/** How a name's Chaldean total sits with the two birth numbers and as a compound number: -6 to 6. */
function fitOf(/** @type {number} */ total, /** @type {number} */ mool, /** @type {number} */ bhagya) {
  const n = digit(total);
  const c = compound(total);
  const [pm, pb] = [pair(n, mool), pair(n, bhagya)];
  const score = pm + pb + (c ? /** @type {Record<string, number>} */ ({ strong: 2, mid: 0, low: -2 })[c.tone] : 0);
  // "suits" only when the name's number quarrels with neither birth number: a good total does not cover a quarrel
  const tone = score >= 3 && pm >= 0 && pb >= 0 ? "strong" : score >= 0 ? "mid" : "low";
  return {
    total, n, lord: lordName(n), compound: c, score, tone, word: { strong: "अनुकूल", mid: "सामान्य", low: "प्रतिकूल" }[tone],
    lines: [
      `नामांक ${n} (${lordName(n)}) और मूलांक ${mool} (${lordName(mool)}): ${PAIR_WORD[pm]}।`,
      `नामांक ${n} (${lordName(n)}) और भाग्यांक ${bhagya} (${lordName(bhagya)}): ${PAIR_WORD[pb]}।`,
      c ? `संयुक्त अंक ${c.n} (${c.kind}): ${c.text}` : `नाम का जोड़ ${total} एक ही अंक का है, इसलिए संयुक्त अंक का विचार नहीं बनता।`,
    ],
  };
}

/* ------------------------------------------------------------------ the Lo Shu grid */
const GRID = [[4, 9, 2], [3, 5, 7], [8, 1, 6]];
/** @type {Record<string, string>} */ const QUALITY = { 1: "अपनी बात कहने की क्षमता", 2: "संवेदनशीलता और अंतर्ज्ञान", 3: "कल्पना और बुद्धि", 4: "व्यवस्था और मेहनत", 5: "संतुलन और संवाद", 6: "घर, प्रेम और सौंदर्य-बोध", 7: "आस्था और सीखने की लगन", 8: "धन की समझ और बारीकी", 9: "ऊर्जा और महत्वाकांक्षा" };
/** @type {Record<string, string>} */ const MISSING = {
  1: "अपनी बात खुलकर कहने में झिझक रहती है। रोज़ थोड़ा बोलने का अभ्यास करें और प्रातः सूर्य को जल दें।",
  2: "दूसरों की भावना समझने और अपने अंतर्मन की सुनने में चूक हो सकती है। निर्णय से पहले ठहरकर सुनें।",
  3: "एकाग्रता और अपनी बात रचकर कहने में मेहनत लगती है। पढ़ा हुआ लिखकर दोहराने की आदत डालें।",
  4: "व्यवस्था और अनुशासन की कमी से काम अधूरे छूटते हैं। दिन की सूची बनाकर चलें।",
  5: "लक्ष्य बार-बार बदलता है और संतुलन बिगड़ता है। एक समय में एक लक्ष्य रखें।",
  6: "घर-परिवार की ज़िम्मेदारी और सुख-सुविधा की ओर ध्यान कम जाता है। परिवार के साथ समय तय करें।",
  7: "धैर्य और आस्था की परीक्षा होती है। प्रतिदिन कुछ समय शांत बैठकर चिंतन या प्रार्थना करें।",
  8: "धन का हिसाब ढीला रहता है। आय और खर्च लिखकर रखें और बचत अपने आप कटने दें।",
  9: "उत्साह और बड़े लक्ष्य की आग धीमी रहती है। सेवा के काम और व्यायाम से ऊर्जा बढ़ाएँ।",
};
/** @type {[number[], string, string][]} */
const LINES = [
  [[4, 9, 2], "बुद्धि की रेखा", "सोचने, याद रखने और योजना बनाने की शक्ति"],
  [[3, 5, 7], "भाव की रेखा", "संवेदना, आस्था और अंतर्ज्ञान"],
  [[8, 1, 6], "कर्म की रेखा", "सोचे हुए को व्यवहार और धन में उतारने की क्षमता"],
  [[4, 3, 8], "विचार की रेखा", "योजना और व्यवस्था"],
  [[9, 5, 1], "संकल्प की रेखा", "इच्छाशक्ति और टिके रहने का बल"],
  [[2, 7, 6], "क्रिया की रेखा", "काम को कर दिखाने की तत्परता"],
  [[4, 5, 6], "स्वर्ण रेखा", "मान, सफलता और पहचान"],
  [[2, 5, 8], "रजत रेखा", "भूमि, भवन और संपत्ति"],
];
function loshu(/** @type {number[]} */ ymd, /** @type {number} */ mool, /** @type {number} */ bhagya) {
  const two = (/** @type {number} */ n) => String(n).padStart(2, "0");
  const own = `${two(ymd[2])}${two(ymd[1])}${ymd[0]}`.split("").map(Number).filter(Boolean);
  // the practice in India: the two birth numbers stand in the grid too, the मूलांक only when the day has two digits that are not a ten
  const added = [...(ymd[2] > 9 && ymd[2] % 10 ? [mool] : []), bhagya];
  const count = Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [n, 0]));
  for (const d of [...own, ...added]) count[d] += 1;
  const has = (/** @type {number} */ n) => count[n] > 0;
  return {
    grid: GRID.map((row) => row.map((n) => ({ n, count: count[n] }))),
    added,
    missing: [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((n) => !has(n)).map((n) => ({ n, lord: lordName(n), text: MISSING[n] })),
    repeats: [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((n) => count[n] > 1).map((n) => ({ n, count: count[n], text: `अंक ${n} (${count[n]} बार): ${QUALITY[n]} प्रबल है${count[n] > 2 ? "; इसकी अति से बचें और संतुलन रखें" : ""}।` })),
    lines: LINES.map(([nums, name, what]) => {
      const got = nums.filter(has).length;
      return { name, nums, state: got === 3 ? "full" : got === 0 ? "none" : "part", text: got === 3 ? `${name} पूरी है: ${what} आपमें सहज है।` : got === 0 ? `${name} खाली है: ${what} पर जान-बूझकर काम करना होगा।` : `${name} अधूरी है (${nums.filter(has).join(", ")} है, ${nums.filter((/** @type {number} */ n) => !has(n)).join(", ")} नहीं): ${what} अभ्यास से बढ़ती है।` };
    }),
  };
}

/* ------------------------------------------------------------------ the personal year */
/** @type {Record<string, string[]>} */ const YEAR = {
  1: ["नई शुरुआत", "नया काम, नई दिशा और पहल का वर्ष है। जो बीज इस वर्ष बोए जाते हैं, वे अगले नौ वर्ष फल देते हैं।"],
  2: ["धैर्य और सहयोग", "संबंध, साझेदारी और प्रतीक्षा का वर्ष है। जल्दबाज़ी न करें; साथ मिलकर चलने से काम बनते हैं।"],
  3: ["अभिव्यक्ति और विस्तार", "सीखने, रचने और लोगों से जुड़ने का वर्ष है। अपनी बात रखें और कौशल बढ़ाएँ।"],
  4: ["मेहनत और नींव", "अनुशासन, व्यवस्था और ठोस काम का वर्ष है। घर और काम की नींव मज़बूत करें और स्वास्थ्य का ध्यान रखें।"],
  5: ["परिवर्तन और गति", "बदलाव, यात्रा और नए अवसरों का वर्ष है। लचीले रहें, पर जोखिम सोच-समझकर लें।"],
  6: ["घर और ज़िम्मेदारी", "परिवार, विवाह, घर और वाहन से जुड़े निर्णयों का वर्ष है। सेवा और संबंधों पर ध्यान दें।"],
  7: ["चिंतन और सीख", "अध्ययन, आत्म-परीक्षण और अध्यात्म का वर्ष है। बड़े निवेश सोचकर करें और भीतर की तैयारी करें।"],
  8: ["कर्मफल और अधिकार", "पद, धन और बड़ी ज़िम्मेदारी का वर्ष है। अनुशासन और ईमानदारी से किए काम का फल मिलता है।"],
  9: ["समापन और विदाई", "पुराने काम पूरे करने और जो बोझ बन गया है उसे छोड़ने का वर्ष है। दान और सेवा से अगला चक्र हल्का शुरू होता है।"],
};
const toneOf = (/** @type {number} */ n, /** @type {number} */ mool, /** @type {number} */ bhagya) => {
  const v = pair(n, mool) + pair(n, bhagya);
  return v >= 2 ? "strong" : v >= 0 ? "mid" : "low";
};
const valueOf = (/** @type {number} */ n, /** @type {number} */ mool, /** @type {number} */ bhagya) => Math.round(50 + (pair(n, mool) + pair(n, bhagya)) * 11); // 6 to 94, for a pillar's height
function years(/** @type {number[]} */ ymd, /** @type {number[]} */ today, /** @type {number} */ mool, /** @type {number} */ bhagya) {
  const of = (/** @type {number} */ year) => digit(digits(ymd[2]) + digits(ymd[1]) + digits(year));
  const year = (/** @type {number} */ y) => {
    const n = of(y);
    return { year: y, n, lord: lordName(n), word: YEAR[n][0], text: YEAR[n][1], tone: toneOf(n, mool, bhagya), value: valueOf(n, mool, bhagya) };
  };
  const now = year(today[0]);
  return {
    now: { ...now, months: T.GREGORIAN.map((name, i) => {
      const n = digit(now.n + i + 1);
      return { m: i + 1, name, n, word: YEAR[n][0], tone: toneOf(n, mool, bhagya), now: i + 1 === today[1] };
    }) },
    ahead: Array.from({ length: 9 }, (_, i) => year(today[0] + i)),
    day: digit(of(today[0]) + today[1] + digits(today[2])),
  };
}

/* ------------------------------------------------------------------ अंक ज्योतिष: the whole reading */
const NOTE = "अंक ज्योतिष एक परंपरागत मान्यता है, विज्ञान से सिद्ध पद्धति नहीं। अंकों की मित्रता उनके स्वामी ग्रहों की नैसर्गिक मित्रता से ली गई है और संयुक्त अंकों के अर्थ कीरो की परंपरा से; अलग-अलग पद्धतियों में ये थोड़े अलग मिलते हैं। कोई अंक किसी फल का निश्चित कथन नहीं है।";
/**
 * @param b - { name: as written in Latin letters, date: "YYYY-MM-DD" }
 * @param today - [y, m, d]
 */
function ankOf(/** @type {{ name: string, date: string }} */ b, /** @type {number[]} */ today, /** @type {number} */ now = Date.now()) {
  /** @type {{ name?: string, date?: string, part?: number }} */
  const x = b && typeof b === "object" ? b : {};
  const words = readName(x.name);
  const ymd = readDate(x.date, now);
  const { mool, bhagya } = birthOf(ymd);
  const total = chaldean(words);
  const flat = words.join("");
  const py = sum(flat, PYTHA);
  const master = (() => {
    let v = py;
    while (v > 9 && ![11, 22, 33].includes(v)) v = digits(v);
    return v > 9 ? v : 0;
  })();
  const pm = pair(mool, bhagya);
  return {
    name: words.join(" "),
    birth: { ymd, text: `${ymd[2]} ${T.GREGORIAN[ymd[1] - 1]} ${ymd[0]}` },
    mool: number(mool),
    bhagya: number(bhagya),
    both: { rel: pm, word: PAIR_WORD[pm], text: mool === bhagya ? `मूलांक और भाग्यांक दोनों ${mool} हैं: स्वभाव और भाग्य एक ही दिशा में चलते हैं, इसलिए ${lordName(mool)} के गुण बहुत प्रबल हैं।` : `मूलांक ${mool} (${lordName(mool)}) और भाग्यांक ${bhagya} (${lordName(bhagya)}) आपस में ${PAIR_WORD[pm]} हैं: ${pm > 0 ? "स्वभाव और भाग्य एक-दूसरे का साथ देते हैं।" : pm === 0 ? "दोनों अपनी-अपनी राह चलते हैं; मेहनत से तालमेल बनता है।" : "जो स्वभाव चाहता है और जो भाग्य देता है, उनमें खींचतान रहती है; धैर्य और योजना से संतुलन बनता है।"}` },
    naam: {
      words: words.map((w) => ({ word: w, letters: [...w.toUpperCase()].map((c) => ({ c, v: CHALDEAN[c] })), total: sum(w, CHALDEAN) })),
      fit: fitOf(total, mool, bhagya),
      number: number(digit(total)),
      pytha: { total: py, n: digit(py), master, text: `पाइथागोरस पद्धति से नाम का जोड़ ${py} और अंक ${digit(py)} है${master ? ` (मास्टर अंक ${master}: ऊँची संभावना और उतनी ही बड़ी ज़िम्मेदारी)` : ""}: यह बताता है कि व्यक्ति संसार में क्या करने आया है।` },
      soul: { n: digit(sum(flat, PYTHA, (/** @type {string} */ c) => VOWELS.includes(c))), text: "स्वरों का अंक (हृदय की इच्छा): भीतर से व्यक्ति क्या चाहता है।" },
      outer: { n: digit(sum(flat, PYTHA, (/** @type {string} */ c) => !VOWELS.includes(c))), text: "व्यंजनों का अंक (बाहरी छवि): दूसरे लोग पहली बार में क्या देखते हैं।" },
    },
    loshu: loshu(ymd, mool, bhagya),
    lucky: {
      numbers: [...new Set([mool, bhagya, ...number(mool).friends.filter((n) => pair(n, bhagya) > 0)])],
      care: [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((n) => pair(n, mool) < 0 && pair(n, bhagya) < 0),
      days: [...new Set([number(mool).day, number(bhagya).day])],
      colours: [...new Set([number(mool).colour, number(bhagya).colour])],
      hex: [...new Set([...number(mool).hex, ...number(bhagya).hex])].slice(0, 4),
      gems: [...new Set([number(mool).gem, number(bhagya).gem])],
      mantra: number(mool).mantra,
    },
    time: years(ymd, today, mool, bhagya),
    note: NOTE,
  };
}

/* ------------------------------------------------------------------ नाम सुधार: spellings that keep the sound */
const CONS = "bcdfgjklmnprstvz";
/**
 * Every small change of one word (lower case): where it is made, what it takes out and puts in, what was done in words,
 * and how far it is from the plain spelling.
 */
function edits(/** @type {string} */ w) {
  /** @type {Arg[]} */ const out = [];
  const n = w.length;
  const put = (/** @type {number} */ at, /** @type {number} */ del, /** @type {string} */ ins, /** @type {string} */ say, /** @type {number} */ cost, /** @type {{ rare?: boolean, end?: boolean }} */ more = {}) => out.push({ at, del, ins, say, cost, ...more });
  for (let i = 0; i < n; i += 1) {
    const [c, prev, next] = [w[i], w[i - 1], w[i + 1]];
    // only "a" may be written twice: "ee" and "oo" are read as other vowels
    if (c === "a" && prev !== c && next !== c && !(i === n - 1 && n < 4)) put(i, 1, "aa", "“a” को दो बार लिखा (aa)", 1);
    if (c === "i" && prev !== "i" && next !== "i" && prev !== "e" && prev !== "a") put(i, 1, "ee", "“i” की जगह “ee”", 1.1);
    if (c === "u" && prev !== "u" && next !== "u" && prev !== "o" && prev !== "a") put(i, 1, "oo", "“u” की जगह “oo”", 1.1);
    if (c === "e" && next === "e") put(i, 2, "i", "“ee” की जगह “i”", 1.1);
    if (c === "o" && next === "o") put(i, 2, "u", "“oo” की जगह “u”", 1.1);
    if (i > 0 && CONS.includes(c) && prev !== c && next !== c && next !== "h") put(i, 1, c + c, `“${c}” को दो बार लिखा (${c}${c})`, i === n - 1 ? 1.2 : 1.5);
    if (c === "v" && i > 0) put(i, 1, "w", "“v” की जगह “w”", 1.3);
    if (c === "w" && i > 0) put(i, 1, "v", "“w” की जगह “v”", 1.3);
    // the first letter is the name's own: it is never swapped for another
    if (i > 0 && c === "p" && next === "h") put(i, 2, "f", "“ph” की जगह “f”", 1.3);
    if (i > 0 && c === "f") put(i, 1, "ph", "“f” की जगह “ph”", 1.3);
    if (i > 0 && c === "k" && w.slice(i, i + 3) === "ksh") put(i, 3, "x", "“ksh” की जगह “x”", 1.3);
    if (i > 0 && c === "x") put(i, 1, "ksh", "“x” की जगह “ksh”", 1.3);
    if (i > 0 && c === "c" && next !== "h") put(i, 1, "k", "“c” की जगह “k”", 1.3);
    if (c === "i" && i > 0 && i < n - 1 && !"aeiou".includes(prev) && !"aeiouy".includes(next)) put(i, 1, "ie", "“i” के बाद “e” जोड़ा (ie)", 1.6, { rare: true });
    if (c === "e" && i > 0 && i < n - 1 && !"aeiou".includes(prev) && !"aeiouy".includes(next)) put(i, 1, "ei", "“e” के बाद “i” जोड़ा (ei)", 1.6, { rare: true });
  }
  const last = w[n - 1];
  if (last === "i") put(n - 1, 1, "y", "अंत के “i” की जगह “y”", 1.2);
  if (last === "y" && n > 2) put(n - 1, 1, "i", "अंत के “y” की जगह “i”", 1.2);
  if (last === "t") put(n, 0, "h", "अंत में “h” जोड़ा (th)", 1.4, { end: true });
  if (last === "a") put(n, 0, "h", "अंत में “h” जोड़ा", 1.2, { end: true });
  return out;
}
const cap = (/** @type {string} */ w) => w[0].toUpperCase() + w.slice(1);
const ODD = /(.)\1\1|vw|wv|eie|iei|[^aeiou]{5}/; // spellings nobody would write
/** One change, or two that do not touch each other, to a word: each spelling once, by its smallest change. */
function variants(/** @type {string} */ word) {
  const from = word.toLowerCase();
  const n = from.length;
  /** @type {Map<string, { word: string, changes: string[], cost: number }>} */ const seen = new Map();
  const made = (/** @type {Arg[]} */ ...es) => es.sort((p, q) => q.at - p.at).reduce((w, e) => w.slice(0, e.at) + e.ins + w.slice(e.at + e.del), from);
  const add = (/** @type {string} */ w, /** @type {string[]} */ says, /** @type {number} */ cost) => {
    if (w === from || w.length > n + 3 || w.length < 2 || ODD.test(w)) return;
    const had = seen.get(w);
    if (!had || had.cost > cost) seen.set(w, { word: cap(w), changes: says, cost });
  };
  const all = edits(from);
  for (const a of all) add(made(a), [a.say], a.cost);
  for (let i = 0; i < all.length; i += 1) {
    for (let j = i + 1; j < all.length; j += 1) {
      const [a, b] = all[i].at <= all[j].at ? [all[i], all[j]] : [all[j], all[i]];
      // apart from each other; an addition at the end never beside a change to the last letter; one rare change at most
      if (a.at + Math.max(a.del, 1) > b.at || (b.end && a.at + a.del === n) || (a.rare && b.rare)) continue;
      add(made(a, b), [a.say, b.say], a.cost + b.cost + 0.4);
    }
  }
  return [...seen.values()];
}

/**
 * @param b - { name, date, part: which word's spelling may change (0 = the first; the family name is left alone) }
 */
function sudharOf(/** @type {{ name: string, date: string }} */ b, /** @type {number[]} */ today, /** @type {number} */ now = Date.now()) {
  /** @type {{ name?: string, date?: string, part?: number }} */
  const x = b && typeof b === "object" ? b : {};
  const words = readName(x.name);
  const ymd = readDate(x.date, now);
  const part = Number.isInteger(x.part) && /** @type {number} */ (x.part) >= 0 && /** @type {number} */ (x.part) < words.length ? /** @type {number} */ (x.part) : 0;
  const { mool, bhagya } = birthOf(ymd);
  const total = chaldean(words);
  const nowFit = fitOf(total, mool, bhagya);
  const rest = total - sum(words[part], CHALDEAN);
  const whole = (/** @type {string} */ w) => words.map((old, i) => (i === part ? w : old)).join(" ");
  const lettersOf = (/** @type {string[]} */ ws) => ws.map((w) => ({ word: w, letters: [...w.toUpperCase()].map((c) => ({ c, v: CHALDEAN[c] })), total: sum(w, CHALDEAN) }));
  const options = variants(words[part])
    .map((/** @type {{ word: string, changes: string[], cost: number }} */ v) => ({ ...v, fit: fitOf(rest + sum(v.word, CHALDEAN), mool, bhagya) }))
    .filter((v) => v.fit.score > nowFit.score && v.fit.tone !== "low" && !(v.fit.compound && v.fit.compound.tone === "low"))
    .sort((p, q) => Number(q.fit.tone === "strong") - Number(p.fit.tone === "strong") || q.fit.score - p.fit.score || p.cost - q.cost || p.word.length - q.word.length || (p.word < q.word ? -1 : 1))
    .slice(0, 12)
    .map((v) => ({ name: whole(v.word), word: v.word, letters: lettersOf(whole(v.word).split(" ")), changes: v.changes, total: v.fit.total, n: v.fit.n, lord: v.fit.lord, compound: v.fit.compound, score: v.fit.score, tone: v.fit.tone, say: v.fit.word, lines: v.fit.lines }));
  // one more letter beside the name (a parent's initial, say): which letters lift the total
  const initials = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("")
    .map((c) => ({ c, fit: fitOf(total + CHALDEAN[c], mool, bhagya) }))
    .filter((v) => v.fit.score > nowFit.score && v.fit.tone === "strong")
    .sort((p, q) => q.fit.score - p.fit.score || (p.c < q.c ? -1 : 1))
    .slice(0, 8)
    .map((v) => ({ letter: v.c, total: v.fit.total, n: v.fit.n, compound: v.fit.compound ? { n: v.fit.compound.n, kind: v.fit.compound.kind } : null, score: v.fit.score }));
  const best = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({ n, lord: lordName(n), v: pair(n, mool) + pair(n, bhagya) })).filter((t) => t.v >= 2).sort((p, q) => q.v - p.v || p.n - q.n);
  const verdict = nowFit.tone === "strong"
    ? "इस वर्तनी का नामांक जन्म के अंकों के अनुकूल है। अंक की दृष्टि से नाम बदलने की आवश्यकता नहीं दिखती।"
    : options.length
      ? nowFit.tone === "low" ? "इस वर्तनी का नामांक जन्म के अंकों से मेल नहीं खाता। नीचे वे वर्तनियाँ हैं जिनमें उच्चारण वही रहता है और अंक अधिक अनुकूल हो जाता है।" : "इस वर्तनी का नामांक सामान्य है। नीचे वे वर्तनियाँ हैं जिनमें उच्चारण वही रहता है और अंक अधिक अनुकूल हो जाता है।"
      : "एक-दो अक्षर के बदलाव से इससे अधिक अनुकूल वर्तनी नहीं बनती। नाम का दूसरा शब्द चुनकर देखें, या एक अक्षर जोड़ने के सुझाव देखें।";
  return {
    name: words.join(" "), words, part,
    birth: { ymd, text: `${ymd[2]} ${T.GREGORIAN[ymd[1] - 1]} ${ymd[0]}`, mool, moolLord: lordName(mool), bhagya, bhagyaLord: lordName(bhagya) },
    now: { ...nowFit, letters: lettersOf(words) },
    best,
    verdict,
    options,
    initials,
    notes: [
      "सुझाई गई हर वर्तनी में उच्चारण वही रहता है; केवल अंग्रेज़ी अक्षर बदलते या बढ़ते हैं।",
      "नई वर्तनी पहले हस्ताक्षर, परिचय और रोज़ के व्यवहार में अपनाई जाती है। काग़ज़ों (आधार, पैन, बैंक, पासपोर्ट) में नाम बदलना एक क़ानूनी प्रक्रिया है: शपथ पत्र, समाचार पत्र में सूचना और राजपत्र। यह निर्णय सोच-समझकर और अपनी सुविधा देखकर लें।",
      NOTE,
    ],
  };
}

module.exports = { ankOf, sudharOf, fitOf, pair, digit, digits, compound, birthOf, chaldean, readName, readDate, edits, variants, number, loshu, AnkError, CHALDEAN, PYTHA, LORD, COMPOUND, SAME };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {{ at: number, del: number, ins: string, say: string, cost: number, rare?: boolean, end?: boolean }} Arg */
/** @typedef {{ total: number, n: number, lord: string, compound: Compound, score: number, tone: string, word: string, lines: string[] }} Fit */
/** @typedef {{ n: number, kind: string, text: string, tone: string }} Compound */

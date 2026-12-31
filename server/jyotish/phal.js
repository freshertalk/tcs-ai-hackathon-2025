"use strict";
// शास्त्रीय फलादेश: a whole reading written by rule from the chart's own figures, with no AI. (29 Dec 2026, the owner: "फलादेश nhi
// aa rha … ensure kre ki ye bhi aaye … ek baar me saare kundali ki jaankari calculate kre … baar baar click na krna pade".)
//
// The page had nothing to show wherever an AI company refused (a rejected key left every tab empty). Now every Kundali made
// here carries this reading from its first moment: seventeen sides of life, the key points, every house, every mahadasha and
// antardasha, the transits, the year ahead, the yogas, the doshas and the steps. What an AI writes later takes the place of
// the same part (kundali-people.js), and each part says which of the two wrote it.
//
// How it reads: a house by its sign, its lord (where it sits, how strong), who sits in it and looks at it, and its points in
// the ashtakavarga; a side of life by its houses and the graha that stands for it; a period by what its lord owns, where it
// sits and how it stands to the lord above it. The sentences are the classical ones (gyan*.js). Nothing here foretells a
// death, an illness or a sum of money, and no period is promised: it is called favourable or one of care.
const T = require("./tables");
const D = require("./dasha");
const { GRAHA, BHAVA, RASHI, AVASTHA, DUSTHANA } = require("./gyan");
const { IN_BHAVA, LORD_HINT } = require("./gyan-bhav");
const { NAK, YOGA, DOSHA, DOSHA_KEY, GOCHAR } = require("./gyan-more");
const { lens, standing, strength, joinAnd, dateWords, monthYear, houseFrom, ord, sign, SHORT, P } = require("./lens");
const { rinOf } = require("./rin");

const SRC = "शास्त्रीय नियम";
const names = (/** @type {string[]} */ ids) => joinAnd(ids.map((id) => P[id]));
const nakOf = (/** @type {string} */ name) => Math.max(0, T.NAKSHATRAS.indexOf(name));
const first = (/** @type {string} */ text) => String(text).split("।")[0].trim() + "।";

/* ------------------------------------------------------------------ a house, a graha, in words */
/** One paragraph on a house: its sign and lord, who sits there, who looks at it, its points. */
function bhavPara(/** @type {Shape} */ L, /** @type {number} */ h) {
  const s = L.houseScore(h);
  const l = s.lord;
  /** @type {string[]} */ const out = [];
  out.push(
    L.by[l].house === h
      ? `${ord(h)} भाव (${BHAVA[h - 1].vishay}) में ${sign(L.signOf(h))} राशि है और इसका स्वामी ${P[l]} अपने ही भाव में (${L.by[l].state}) बैठा है: भाव को अपने स्वामी का पूरा बल मिलता है।`
      : `${ord(h)} भाव (${BHAVA[h - 1].vishay}) में ${sign(L.signOf(h))} राशि है। इसका स्वामी ${standing(L, l, { own: false })} है और ${strength(L, l)} है; इससे यह भाव ${LORD_HINT[L.by[l].house - 1]}।`
  );
  for (const id of s.here) {
    const r = L.rank(id);
    out.push(`${IN_BHAVA[id][h - 1]}${r >= 3 ? ` यहाँ ${P[id]} ${L.by[id].state} में होने से यह फल और बली है।` : r <= -2 || L.by[id].combust ? ` ${P[id]} ${L.by[id].combust ? "अस्त" : L.by[id].state} में होने से यह फल प्रयास और समय के बाद मिलता है।` : ""}`);
  }
  const good = s.look.filter((/** @type {string} */ id) => L.natBenefic(id) || id === l);
  const hard = s.look.filter((/** @type {string} */ id) => !good.includes(id));
  if (good.length && hard.length) out.push(`इस भाव पर ${names(good)} की शुभ दृष्टि रक्षा और वृद्धि देती है, जबकि ${names(hard)} की दृष्टि अनुशासन, विलंब या दबाव लाती है।`);
  else if (good.length) out.push(`इस भाव पर ${names(good)} की शुभ दृष्टि है, जो इसकी रक्षा और वृद्धि करती है।`);
  else if (hard.length) out.push(`इस भाव पर ${names(hard)} की दृष्टि है, जो यहाँ परिश्रम, धैर्य और सावधानी की माँग करती है।`);
  if (s.sav !== null) out.push(`सर्वाष्टकवर्ग में इस भाव को ${s.sav} बिंदु मिले हैं (औसत 28): ${s.sav >= 30 ? "भाव बली है और यहाँ से गुज़रने वाले ग्रह सहज फल देते हैं" : s.sav >= 25 ? "भाव सामान्य बल का है" : "भाव औसत से कमज़ोर है, इसलिए इसके विषयों में अधिक प्रयास चाहिए"}।`);
  return out.join(" ");
}
/** A house in one line, where a whole paragraph would be too much. */
const bhavLine = (/** @type {Shape} */ L, /** @type {number} */ h) => `${ord(h)} भाव (${SHORT[h - 1]}) में ${sign(L.signOf(h))} राशि है; स्वामी ${P[L.lordOf(h)]} ${ord(L.by[L.lordOf(h)].house)} भाव में (${L.by[L.lordOf(h)].state}) है और भाव का बल ${L.houseScore(h).score}/100 है।`;
/** The graha that stands for a subject, in one or two sentences. */
function karakLine(/** @type {Shape} */ L, /** @type {string} */ id, /** @type {string} */ what) {
  const f = L.force(id);
  if (!T.SEVEN.includes(id)) return `${what} का कारक ${standing(L, id)} है। ${IN_BHAVA[id][L.by[id].house - 1]}`;
  return `${what} का कारक ${standing(L, id)} है और ${strength(L, id)} है। ${f >= 0.55 ? GRAHA[id].bali : f >= 0.42 ? `फल मध्यम है: ${GRAHA[id].bali.replace(/।$/, "")}, पर इसके लिए प्रयास और अनुकूल दशा चाहिए।` : GRAHA[id].nirbal}`;
}
/** How a graha stands in a sign of a divisional chart, where only the sign is known. */
const inVarga = (/** @type {string} */ id, /** @type {number} */ s) => (!T.EXALT[id] ? "" : T.EXALT[id][0] === s ? " (उच्च: भीतरी बल उत्तम)" : T.OWN[id].includes(s) ? " (स्वराशि: भीतरी बल अच्छा)" : houseFrom(s, T.EXALT[id][0]) === 7 ? " (नीच: भीतरी बल कम, उपाय उपयोगी)" : "");
const LEVEL = ["विशेष ध्यान माँगता है", "मिश्रित फल देता है", "संतोषजनक है", "बली है"];
/** The sum of it for a set of houses. */
function verdict(/** @type {Shape} */ L, /** @type {number[]} */ hs, /** @type {string} */ what, /** @type {string} */ area) {
  const all = hs.map((h) => L.houseScore(h));
  const shown = area && (L.chart.areas || []).find((/** @type {Area} */ a) => a.id === area);
  // the figure the page shows for this side of life, where it shows one: a reading may not give another for the same thing
  const avg = shown ? shown.value : all.reduce((a, b) => a + b.score, 0) / all.length;
  const lv = avg >= 66 ? 3 : avg >= 50 ? 2 : avg >= 36 ? 1 : 0;
  const by = all.map((x, i) => ({ h: hs[i], score: x.score })).sort((p, q) => (lv >= 2 ? q.score - p.score : p.score - q.score))[0];
  const b = BHAVA[by.h - 1];
  const say = [
    `कुल मिलाकर ${what} का क्षेत्र इस कुंडली में ${LEVEL[0]} (बल ${Math.round(avg)}/100)। ${b.nirbal} जैसी स्थिति बन सकती है; नीचे दिए कदम और उपाय इसी के लिए हैं, और अनुकूल दशा में यही क्षेत्र सँभल जाता है।`,
    `कुल मिलाकर ${what} का क्षेत्र ${LEVEL[1]} (बल ${Math.round(avg)}/100): अनुकूल दशा में अच्छा फल, और कमज़ोर समय में ${b.nirbal} की संभावना। योजना और धैर्य से यह क्षेत्र अच्छा बनाया जा सकता है।`,
    `कुल मिलाकर ${what} का क्षेत्र ${LEVEL[2]} (बल ${Math.round(avg)}/100): प्रयास का फल मिलता है और ${b.bali} के अच्छे योग हैं।`,
    `कुल मिलाकर ${what} का क्षेत्र इस कुंडली के बली क्षेत्रों में है (बल ${Math.round(avg)}/100): ${b.bali} सहज मिलते हैं। इसी शक्ति पर जीवन की योजना टिकाना अच्छा है।`,
  ][lv];
  return { level: lv, score: Math.round(avg), say };
}
const basisOf = (/** @type {Shape} */ L, /** @type {number[]} */ hs, /** @type {string[]} */ ks = []) =>
  [
    ...hs.map((h) => `${ord(h)} भाव: ${sign(L.signOf(h))}, स्वामी ${P[L.lordOf(h)]} ${ord(L.by[L.lordOf(h)].house)} भाव में (${L.by[L.lordOf(h)].state})${L.sav(h) !== null ? `, बिंदु ${L.sav(h)}` : ""}`),
    ...ks.map((id) => `${P[id]} ${ord(L.by[id].house)} भाव में, ${sign(L.by[id].sign)} (${L.by[id].state})`),
  ].join("; ") + "।";

/* ------------------------------------------------------------------ periods */
/** @type {Record<string, number>} */ const REL = { 1: 0.3, 7: 0.4, 5: 0.8, 9: 0.8, 4: 0.5, 10: 0.5, 3: 0.4, 11: 0.4, 2: -0.6, 12: -0.6, 6: -1, 8: -1 };
/** @type {Record<string, string>} */ const REL_SAY = {
  1: "दोनों एक ही राशि में हैं, इसलिए दोनों का फल घुलकर एक साथ मिलता है",
  2: "दोनों एक-दूसरे से दूसरे और बारहवें स्थान पर (द्विर्द्वादश) हैं: तालमेल कम रहता है और कमाई-खर्च की खींचतान रहती है",
  3: "दोनों एक-दूसरे से तीसरे और ग्यारहवें स्थान पर हैं: प्रयास और लाभ का सहयोगी संबंध है",
  4: "दोनों एक-दूसरे से केंद्र में हैं: काम को बल और गति मिलती है",
  5: "दोनों एक-दूसरे से त्रिकोण (नव-पंचम) में हैं: यह सबसे सहज और भाग्य बढ़ाने वाला संबंध है",
  6: "दोनों एक-दूसरे से छठे और आठवें स्थान पर (षडाष्टक) हैं: रुकावट, मतभेद या स्वास्थ्य पर ध्यान देने का संकेत है",
  7: "दोनों आमने-सामने (सम-सप्तक) हैं: एक-दूसरे को पूरा करते हैं, और संबंध तथा साझेदारी के विषय सक्रिय रहते हैं",
};
const relKey = (/** @type {number} */ d) => (d > 7 ? 14 - d : d);
const GRADE = (/** @type {number} */ v) => (v >= 3 ? 3 : v >= 1.6 ? 2 : v >= 0.3 ? 1 : 0);
const GRADE_WORD = ["परिश्रम और सावधानी का समय", "मिश्रित फल का समय", "अनुकूल समय", "बहुत अनुकूल समय"];
/** What a graha brings into its period: the houses it owns and the one it sits in. */
function carries(/** @type {Shape} */ L, /** @type {string} */ id) {
  const lordly = T.SEVEN.includes(id) ? id : L.disp(id);
  const o = L.by[lordly] ? L.owns(lordly) : [];
  const own = T.SEVEN.includes(id) ? o : [];
  return { own, seat: L.by[id].house, via: T.SEVEN.includes(id) ? "" : lordly, viaOwn: T.SEVEN.includes(id) ? [] : o };
}
const subjects = (/** @type {number[]} */ hs) => {
  const l = [...new Set(hs)].map((h) => SHORT[h - 1]);
  return l.length <= 1 ? l.join("") : `${l.slice(0, -1).join(", ")} तथा ${l[l.length - 1]}`;
};
/** The score of a period within a period (or alone): its own worth and how the two lords stand to each other. */
function periodScore(/** @type {Shape} */ L, /** @type {string[]} */ lords) {
  const s = lords.map((id) => L.dashaScore(id));
  if (lords.length === 1) return s[0];
  const [a, b] = lords.slice(-2);
  const rel = a === b ? 0 : REL[L.dist(a, b)] || 0;
  const base = lords.length === 2 ? 0.45 * s[0] + 0.55 * s[1] : 0.25 * s[0] + 0.3 * s[1] + 0.45 * s[2];
  return Math.round((base + rel) * 10) / 10;
}
/** A mahadasha in three paragraphs. */
function mahaText(/** @type {Shape} */ L, /** @type {Mahadasha} */ m) {
  const id = m.lord;
  const c = carries(L, id);
  const g = GRADE(L.dashaScore(id));
  const p1 = c.via
    ? `${P[id]} की महादशा ${m.years} वर्ष की है (${dateWords(m.from)} से ${dateWords(m.to)})। ${standing(L, id)} है। छाया ग्रह होने से वह अपनी राशि के स्वामी ${standing(L, c.via)} की तरह फल देता है${c.viaOwn.length ? `, इसलिए ${subjects(c.viaOwn)} के विषय भी इस दशा में जागते हैं` : ""}।`
    : `${P[id]} की महादशा ${m.years} वर्ष की है (${dateWords(m.from)} से ${dateWords(m.to)})। ${standing(L, id)} है और ${strength(L, id)} है।`;
  const p2 = `इस पूरी अवधि का मुख्य स्वर ${P[id]} का है: ${GRAHA[id].karak}। आपकी कुंडली में इस दशा में सबसे अधिक सक्रिय विषय हैं ${subjects([...c.own, c.seat])}। ${first(IN_BHAVA[id][c.seat - 1])}`;
  const p3 = [
    `यह दशा ${GRADE_WORD[0]} है। ${GRAHA[id].nirbal} बड़े जोखिम, नया उधार और जल्दबाज़ी के निर्णय टालें; नियम, धैर्य और ${P[id]} के उपाय इस समय को सँभाल देते हैं।`,
    `यह दशा ${GRADE_WORD[1]} है: कुछ क्षेत्रों में प्रगति और कुछ में प्रतीक्षा। ${GRAHA[id].bali.replace(/।$/, "")}, पर यह फल प्रयास के अनुपात में ही मिलेगा।`,
    `यह दशा ${GRADE_WORD[2]} है। ${GRAHA[id].bali} इस समय में योजना बनाकर आगे बढ़ना अच्छा है।`,
    `यह दशा जीवन के ${GRADE_WORD[3]}ों में है। ${GRAHA[id].bali} बड़े लक्ष्य, नए आरंभ और लंबे निवेश के निर्णय इसी समय में फलते हैं।`,
  ][g];
  return [p1, p2, p3];
}
/** An antardasha in one paragraph. */
function antarText(/** @type {Shape} */ L, /** @type {Mahadasha} */ m, /** @type {Part} */ a) {
  const [x, y] = [m.lord, a.lord];
  const c = carries(L, y);
  const g = GRADE(periodScore(L, [x, y]));
  const rel = x === y ? `यह महादशा की अपनी अंतर्दशा है: ${P[x]} के विषय सबसे शुद्ध रूप में सामने आते हैं` : `महादशा के स्वामी ${P[x]} से ${P[y]} ${ord(L.dist(x, y))} स्थान पर है; ${REL_SAY[relKey(L.dist(x, y))]}`;
  const tail = [
    "यह समय परिश्रम और सावधानी का है: तय काम निभाएँ, नया जोखिम और उधार टालें, और स्वास्थ्य तथा संबंधों में धैर्य रखें।",
    "फल मिला-जुला रहेगा: जो काम पहले से चल रहे हैं उन्हें पूरा करें और बड़े नए निर्णय सोचकर लें।",
    "यह समय अनुकूल है: रुके काम आगे बढ़ाने और नए प्रयास शुरू करने के लिए अच्छा है।",
    "यह समय बहुत अनुकूल है: बड़े निर्णय, नया काम, निवेश या पद के प्रयास के लिए इसे चुनें।",
  ][g];
  return `${P[x]}–${P[y]} (${dateWords(a.from)} से ${dateWords(a.to)}): ${standing(L, y)}${c.via ? `; छाया ग्रह होने से ${P[c.via]} की तरह फल देता है` : ""}। ${rel}। इस अंतर्दशा में ${subjects([...c.own, ...c.viaOwn, c.seat])} के विषय सामने रहेंगे। ${tail}`;
}
/** A pratyantar in two sentences. */
function pratyText(/** @type {Shape} */ L, /** @type {Mahadasha} */ m, /** @type {Shape2} */ a, /** @type {Shape2} */ p) {
  const z = p.lord;
  const c = carries(L, z);
  const g = GRADE(periodScore(L, [m.lord, a.lord, z]));
  const rel = z === a.lord ? "यह अंतर्दशा का अपना प्रत्यंतर है" : `अंतर्दशा के स्वामी ${P[a.lord]} से ${ord(L.dist(a.lord, z))} स्थान पर: ${REL_SAY[relKey(L.dist(a.lord, z))]}`;
  return `${P[z]} का प्रत्यंतर (${dateWords(p.from)} से ${dateWords(p.to)}): ${subjects([...c.own, ...c.viaOwn, c.seat])} के विषय इन दिनों में सामने आते हैं। ${rel}। ${["इन दिनों में संयम रखें और बड़े निर्णय टालें।", "इन दिनों का फल मिला-जुला है; चलते काम निभाएँ।", "ये दिन अनुकूल हैं; अटके काम निपटाएँ।", "ये दिन बहुत अनुकूल हैं; महत्वपूर्ण काम इन्हीं में रखें।"][g]}`;
}
/** The antardashas still to come, each with its worth. */
function ahead(/** @type {Shape} */ L, /** @type {number} */ years = 12) {
  const end = D.stamp([L.today[0] + years, L.today[1], L.today[2]]);
  const now = D.stamp(L.today);
  /** @type {Shape3[]} */ const out = [];
  for (const m of L.run.list) for (const a of D.antardashas(m)) if (D.stamp(a.to) > now && D.stamp(a.from) < end && D.stamp(a.to) > D.stamp(L.chart.birth.ymd)) out.push({ m, a, score: periodScore(L, [m.lord, a.lord]), now: D.stamp(a.from) <= now });
  return out;
}
const spanOf = (/** @type {Shape} */ L, /** @type {Shape3} */ x) => `${P[x.m.lord]}–${P[x.a.lord]} (${monthYear(D.stamp(x.a.from) < D.stamp(L.today) ? L.today : x.a.from)} – ${monthYear(x.a.to)})`;
/** When a subject is favoured: the coming antardashas of the grahas that carry it, the best first in time. */
function whenFor(/** @type {Shape} */ L, /** @type {string[]} */ ids, /** @type {number[]} */ hs = []) {
  const want = new Set(ids);
  const list = ahead(L).filter((/** @type {Shape3} */ x) => want.has(x.a.lord) || (x.now && want.has(x.m.lord))).slice(0, 4);
  /** @type {string[]} */ const out = [];
  if (list.length) {
    const best = list.slice().sort((/** @type {Shape3} */ p, /** @type {Shape3} */ q) => q.score - p.score)[0];
    out.push(`इस विषय को चलाने वाली आने वाली अंतर्दशाएँ: ${list.map((/** @type {Shape3} */ x) => `${spanOf(L, x)}: ${GRADE_WORD[GRADE(x.score)]}`).join("; ")}।${list.length > 1 ? ` इनमें सबसे अनुकूल ${P[best.m.lord]}–${P[best.a.lord]} है।` : ""}`);
  } else out.push(`अगले बारह वर्षों में ${names([...want].slice(0, 3))} की अंतर्दशा नहीं आती; इस विषय में फल चल रही दशा के स्वामी और नियमित प्रयास से आएगा।`);
  const ju = ((L.chart.gochar && L.chart.gochar.rows) || []).filter((/** @type {Row2} */ r) => r.id === "ju" && L.known).find((/** @type {Row2} */ r) => {
    const h = houseFrom(r.signNo, L.lagna);
    return hs.includes(h) || hs.some((x) => [5, 7, 9].some((k) => ((h - 1 + k - 1) % 12) + 1 === x));
  });
  if (ju) out.push(`गुरु का ${ju.sign} राशि में गोचर (${ju.when}) इस विषय के भाव को बल देगा।`);
  return out.join(" ");
}

/* ------------------------------------------------------------------ the seventeen sides of life */
const DO = {
  swabhav: ["अपने स्वभाव की शक्ति वाले काम चुनें और कमज़ोरी वाले कामों में किसी का साथ लें।"],
  mann: ["रोज़ एक ही समय पर सोएँ और जागें; मन का आधा संतुलन दिनचर्या से आता है।", "बड़े निर्णय उत्तेजना या उदासी में न लें; एक रात रुककर लें।"],
  dhan: ["आय आते ही पहले बचत और किश्त अलग करें, फिर खर्च।", "धन को एक ही जगह न रखें; सुरक्षित और बढ़ने वाले साधनों में बाँटें।", "हर बड़े लेन-देन को लिखित में रखें।"],
  rin: ["सबसे ऊँचे ब्याज वाला ऋण सबसे पहले चुकाएँ।", "दबाव वाले समय में नया उधार और किसी की ज़मानत न लें।"],
  karma: ["जिस ग्रह का दशम भाव पर सबसे अधिक प्रभाव है, उसी के क्षेत्र में दक्षता बढ़ाएँ।", "काम बदलने का निर्णय अनुकूल अंतर्दशा में और नया अवसर हाथ में होने पर ही लें।"],
  vyapar: ["साझेदारी हमेशा लिखित अनुबंध से करें।", "व्यापार छोटे परीक्षण से आरंभ करें; पूरी पूँजी एक साथ न लगाएँ।"],
  sampatti: ["संपत्ति ख़रीदने से पहले काग़ज़ों की कानूनी जाँच कराएँ।", "घर का ऋण आय के एक-तिहाई से अधिक किश्त वाला न लें।"],
  shiksha: ["पढ़ाई का समय रोज़ एक ही रखें; थोड़ा पर नियमित अध्ययन सबसे अधिक फल देता है।", "जिस विषय में बुद्धि सहज चलती है उसी में गहराई लें।"],
  bachpan: ["बच्चे की दिनचर्या, नींद और खेल नियमित रखें।", "तुलना न करें; जिस काम में बच्चा रमता है उसे बढ़ावा दें।"],
  vivah: ["संबंध में अपेक्षाएँ साफ़ शब्दों में कहें; मौन से दूरी बढ़ती है।", "विवाह का निर्णय कुंडली मिलान के साथ स्वभाव और परिवार देखकर लें।"],
  santan: ["संतान के विषय में धैर्य रखें और आवश्यकता हो तो चिकित्सक से सलाह लें।", "संतान पर अपनी अधूरी इच्छाओं का भार न रखें।"],
  parivar: ["परिवार में धन के विषय लिखित और स्पष्ट रखें।", "माता-पिता के साथ सप्ताह में तय समय बिताएँ।"],
  swasthya: ["वर्ष में एक बार पूरी स्वास्थ्य जाँच कराएँ; कोई भी लक्षण हो तो डॉक्टर से मिलें।", "नियमित व्यायाम, समय पर भोजन और पूरी नींद सबसे बड़ा उपाय है।"],
  samaj: ["अपने काम की गुणवत्ता से पहचान बनाएँ; प्रचार अपने आप होगा।", "जिन लोगों से मान मिलता है, उनके लिए समय निकालें।"],
  videsh: ["विदेश का निर्णय काग़ज़ों, बचत और वहाँ के काम की पक्की जानकारी के साथ लें।", "जाने से पहले छह माह के खर्च की निधि रखें।"],
  vivad: ["विवाद को अदालत से पहले बातचीत और लिखित समझौते से सुलझाने का प्रयास करें।", "हर महत्वपूर्ण बात का लिखित प्रमाण रखें।"],
  adhyatma: ["रोज़ एक ही समय पर दस मिनट जप या ध्यान करें; अवधि से अधिक नियमितता फल देती है।", "सेवा और दान को साधना का अंग बनाएँ।"],
};
/** @type {Record<string, string>} */ const FIELD = { su: "प्रशासन, सरकारी सेवा, प्रबंधन और चिकित्सा", mo: "जनता से जुड़े काम, आतिथ्य, खाद्य, देखभाल और जल से जुड़े क्षेत्र", ma: "इंजीनियरिंग, भूमि-निर्माण, पुलिस-सेना, खेल और शल्य चिकित्सा", me: "व्यापार, लेखा, लेखन, सूचना तकनीक, संचार और शिक्षण", ju: "शिक्षा, परामर्श, वित्त, कानून और धर्म", ve: "कला, डिज़ाइन, सौंदर्य, वित्त, वाहन और विलास के क्षेत्र", sa: "उद्योग, श्रम प्रबंधन, खनन, कृषि, न्याय और दीर्घकालीन परियोजनाएँ", ra: "तकनीक, विदेश व्यापार, मीडिया, शोध और अपरंपरागत क्षेत्र", ke: "शोध, अध्यात्म, सूक्ष्म तकनीक और चिकित्सा" };

function topicsOf(/** @type {Shape} */ L, /** @type {About} */ about, /** @type {Rin} */ rin) {
  const { by, known } = L;
  /** @type {Record<string, Out>} */ const out = {};
  const put = (/** @type {string} */ id, /** @type {string[]} */ paras, /** @type {string[]} */ points, /** @type {string} */ when, /** @type {string} */ basis) => (out[id] = { paras: paras.filter(Boolean), points: [...new Set(points.filter(Boolean))].slice(0, 6), when, basis, src: SRC });
  const upayOf = (/** @type {string} */ id) => `${P[id]} को बल देने के लिए ${T.REMEDY[id].day.split(",")[0]} को “${T.REMEDY[id].simple}” का 108 बार जप करें।`;
  const { weakest, strongest } = L;
  const yoga = (/** @type {RegExp} */ re) => (L.chart.yogas || []).filter((/** @type {Yoga} */ y) => re.test(y.name));
  const fig = (/** @type {string} */ id) => (L.chart.charts || []).find((/** @type {Chart2} */ c) => c.id === id);
  const l1 = L.lordOf(1);

  /* स्वभाव */
  {
    const here = L.inHouse(1);
    const ln = nakOf(L.chart.lagna.nak);
    put(
      "swabhav",
      [
        known ? `${RASHI[L.lagna - 1].lagna} लग्न ${L.chart.lagna.nak} नक्षत्र में है: ${NAK[ln][2]}` : `जन्म समय ज्ञात न होने से स्वभाव चंद्र राशि से देखा गया है। चंद्र ${sign(by.mo.sign)} राशि में है: ${RASHI[by.mo.sign - 1].chandra}`,
        known ? `लग्नेश ${standing(L, l1, { own: false })} है और ${strength(L, l1)} है; इससे आपका जीवन ${LORD_HINT[by[l1].house - 1]}। ${here.length ? here.map((/** @type {string} */ id) => IN_BHAVA[id][0]).join(" ") : "लग्न में कोई ग्रह नहीं है, इसलिए स्वभाव पर लग्नेश और लग्न को देखने वाले ग्रहों की छाप सबसे अधिक है।"}` : "",
        `${L.shad ? "षड्बल के अनुपात से कुंडली" : "कुंडली"} का सबसे बली ग्रह ${P[strongest]} है: ${GRAHA[strongest].bali} सबसे कम बल ${P[weakest]} का है: ${GRAHA[weakest].nirbal}`,
      ],
      [...GRAHA[l1].aacharan.slice(0, 2), GRAHA[weakest].aacharan[0], ...DO.swabhav],
      whenFor(L, [l1, strongest], [1]),
      basisOf(L, [1], ["su", "mo"])
    );
  }
  /* मन */
  {
    const mn = nakOf(by.mo.nak);
    const paksha = ((L.chart.panchang || []).find((/** @type {string[]} */ [k]) => k === "पक्ष") || [])[1] || "";
    put(
      "mann",
      [
        `चंद्र ${sign(by.mo.sign)} राशि में, ${by.mo.nak} नक्षत्र के चरण ${by.mo.pada} में है। ${RASHI[by.mo.sign - 1].chandra} ${by.mo.nak} नक्षत्र: ${NAK[mn][2]}`,
        `${known ? IN_BHAVA.mo[by.mo.house - 1] : ""} चंद्र ${strength(L, "mo")} है${paksha ? ` और जन्म ${paksha} पक्ष का है (${/शुक्ल/.test(paksha) ? "बढ़ता चंद्र: मन को स्वाभाविक बल" : "घटता चंद्र: मन को एकांत और विश्राम की अधिक आवश्यकता"})` : ""}। ${L.force("mo") >= 0.5 ? GRAHA.mo.bali : GRAHA.mo.nirbal}`,
        known ? bhavPara(L, 4) : "",
      ],
      [...GRAHA.mo.aacharan.slice(0, 2), ...DO.mann],
      whenFor(L, ["mo", L.lordOf(4)], [4]),
      basisOf(L, known ? [4] : [], ["mo", "me"])
    );
  }
  /* धन */
  {
    const v = verdict(L, [2, 11], "धन", "dhan");
    const dy = yoga(/धनयोग|लक्ष्मी|चंद्र–मंगल/);
    const block = yoga(/आय में रुकावट/);
    const hora = fig("D2");
    const sun = hora ? T.NINE.filter((id) => hora.at[id] === 5) : [];
    put(
      "dhan",
      [
        bhavPara(L, 2),
        bhavPara(L, 11),
        `${karakLine(L, "ju", "धन")} ${dy.length ? `कुंडली में ${joinAnd(dy.map((/** @type {Yoga} */ y) => y.name))} बना है, जो आय और संचय दोनों को बल देता है।` : "कुंडली में कोई बड़ा धनयोग नहीं बना है; धन नियमित परिश्रम और बचत से जुड़ेगा।"}${block.length ? " साथ ही लाभेश दुःस्थान में है, इसलिए कमाई को टिकाने के लिए बचत का नियम ज़रूरी है।" : ""}${hora ? ` होरा कुंडली में ${sun.length} ग्रह सूर्य की होरा में और ${T.NINE.length - sun.length} चंद्र की होरा में हैं: ${sun.length >= 5 ? "धन मुख्यतः अपने पुरुषार्थ और अधिकार से आएगा" : "धन मुख्यतः परिवार, जनता और सहज प्रवाह से आएगा"}।` : ""}`,
        v.say,
      ],
      [...DO.dhan, v.level <= 1 ? upayOf(L.lordOf(2)) : "", L.force("ju") < 0.45 ? GRAHA.ju.aacharan[1] : ""],
      whenFor(L, [L.lordOf(2), L.lordOf(11), "ju", ...L.inHouse(2), ...L.inHouse(11)], [2, 11]),
      basisOf(L, [2, 11], ["ju"])
    );
  }
  /* ऋण */
  put(
    "rin",
    [`${rin.say} ${rin.basis}`, rin.signs.slice(0, 4).map((/** @type {{ tone: string, t: string, d: string }} */ s) => `${s.t}: ${s.d}`).join(" "), rin.now, rin.relief],
    [...rin.plan.slice(0, 3), ...DO.rin],
    rin.relief,
    rin.basis
  );
  /* कर्म */
  {
    const v = verdict(L, [10], "कर्म और पद", "karma");
    const l10 = L.lordOf(10);
    const pull = [...L.inHouse(10), l10, ...L.seers(10).filter((/** @type {string} */ id) => T.SEVEN.includes(id))].filter((id, i, a) => a.indexOf(id) === i).sort((a, b) => L.force(b) - L.force(a)).slice(0, 2);
    const d10 = fig("D10");
    put(
      "karma",
      [
        bhavPara(L, 10),
        `दशम भाव पर सबसे अधिक प्रभाव ${names(pull)} का है, इसलिए अनुकूल क्षेत्र हैं: ${pull.map((id) => FIELD[id]).join("; ")}। ${karakLine(L, "sa", "कर्म")}`,
        `${d10 ? `दशमांश (करियर की कुंडली) में लग्न ${sign(d10.lagna)} है और दशमेश ${P[l10]} वहाँ ${ord(houseFrom(d10.at[l10], d10.lagna))} भाव में है: ${[1, 4, 5, 7, 9, 10, 11].includes(houseFrom(d10.at[l10], d10.lagna)) ? "यह करियर में स्थिर प्रगति का समर्थन करता है" : "इसलिए करियर में ऊँचाई धैर्य और दक्षता बढ़ाने से आएगी"}। ` : ""}${v.say}`,
      ],
      [...DO.karma, ...GRAHA[l10].aacharan.slice(0, 1), v.level <= 1 ? upayOf(l10) : ""],
      whenFor(L, [l10, ...L.inHouse(10), "sa", "su"], [10]),
      basisOf(L, [10], ["sa", "su"])
    );
  }
  /* व्यापार */
  {
    const [s6, s7] = [L.houseScore(6).score, L.houseScore(7).score];
    const biz = s7 >= s6 + 6 && L.force("me") >= 0.45;
    put(
      "vyapar",
      [
        bhavPara(L, 7),
        `${karakLine(L, "me", "व्यापार")} नौकरी का भाव (षष्ठ) ${s6}/100 और व्यापार-साझेदारी का भाव (सप्तम) ${s7}/100 बल पर है: ${biz ? "कुंडली स्वतंत्र व्यापार या साझेदारी का समर्थन करती है" : s6 >= s7 + 6 ? "कुंडली में नौकरी का पक्ष अधिक बली है; व्यापार करना हो तो नौकरी के साथ छोटे रूप में आरंभ करें" : "दोनों लगभग बराबर हैं; जिस काम में आपका अनुभव अधिक है उसी को चुनें"}।`,
        `पराक्रम का भाव (तृतीय) ${L.houseScore(3).score}/100 और आय का भाव (एकादश) ${L.houseScore(11).score}/100 पर है: ${L.houseScore(3).score >= 55 ? "अपने बल पर काम खड़ा करने का साहस है" : "पहल करने के लिए किसी अनुभवी का साथ उपयोगी रहेगा"}।`,
      ],
      [...DO.vyapar, GRAHA.me.aacharan[0]],
      whenFor(L, [L.lordOf(7), "me", L.lordOf(11), L.lordOf(3)], [7, 11]),
      basisOf(L, [7, 3], ["me"])
    );
  }
  /* संपत्ति */
  if (known) {
    const v = verdict(L, [4], "भूमि, मकान और वाहन", "sampatti");
    put(
      "sampatti",
      [bhavPara(L, 4), `${karakLine(L, "ma", "भूमि और मकान")} ${karakLine(L, "ve", "वाहन और सुख-साधन")}`, v.say],
      [...DO.sampatti, v.level <= 1 ? upayOf(L.lordOf(4)) : ""],
      whenFor(L, [L.lordOf(4), "ma", "ve", ...L.inHouse(4)], [4]),
      basisOf(L, [4], ["ma", "ve"])
    );
  }
  /* शिक्षा */
  {
    const v = verdict(L, [5, 4], "शिक्षा और बुद्धि", "shiksha");
    const mind = ["me", "ju", "ma", "ve", "sa", "su", "mo"].slice().sort((a, b) => L.force(b) - L.force(a)).slice(0, 2);
    put(
      "shiksha",
      [bhavPara(L, 5), `${karakLine(L, "me", "बुद्धि")} ${karakLine(L, "ju", "ज्ञान")}`, `सबसे बली ग्रह ${names(mind)} हैं, इसलिए अनुकूल विषय और क्षेत्र हैं: ${mind.map((id) => FIELD[id]).join("; ")}। ${v.say}`],
      [...DO.shiksha, GRAHA.me.aacharan[2]],
      whenFor(L, [L.lordOf(5), L.lordOf(4), "me", "ju"], [5, 4]),
      basisOf(L, [5, 4], ["me", "ju"])
    );
  }
  /* बचपन */
  put(
    "bachpan",
    [
      `बालक का मन चंद्र से देखा जाता है। चंद्र ${sign(by.mo.sign)} राशि में है: ${RASHI[by.mo.sign - 1].chandra} ${by.mo.nak} नक्षत्र: ${NAK[nakOf(by.mo.nak)][2]}`,
      known ? bhavPara(L, 4) : "",
      known ? `${bhavLine(L, 5)} बच्चे की स्वाभाविक रुचि ${FIELD[strongest]} की ओर हो सकती है, क्योंकि ${P[strongest]} सबसे बली ग्रह है।` : "",
    ],
    [...DO.bachpan, GRAHA.mo.aacharan[1]],
    whenFor(L, ["mo", L.lordOf(4), L.lordOf(5)], [4, 5]),
    basisOf(L, known ? [4, 5] : [], ["mo"])
  );
  /* विवाह */
  {
    const v = verdict(L, [7], "विवाह और दांपत्य", "vivah");
    const k = about && about.gender === "स्त्री" ? "ju" : "ve";
    const mangal = (L.chart.doshas || []).find((/** @type {Dosha} */ d) => d.key === "mangal");
    const d9 = fig("D9");
    const wed = about && about.marital === "विवाहित";
    put(
      "vivah",
      [
        bhavPara(L, 7),
        `${karakLine(L, k, wed ? "दांपत्य" : "विवाह")}${k !== "ve" ? ` ${karakLine(L, "ve", "प्रेम और सुख")}` : ""}${mangal ? ` मंगल दोष: ${mangal.status}। ${first(DOSHA.mangal.sach)}` : ""}`,
        `${d9 ? `नवांश (विवाह की कुंडली) में लग्न ${sign(d9.lagna)} है और सप्तम भाव में ${sign(((d9.lagna + 5) % 12) + 1)} राशि; ${P[k]} नवांश में ${sign(d9.at[k])} में है${d9.at[k] === by[k].sign ? " (वर्गोत्तम: बहुत बली)" : inVarga(k, d9.at[k])}। ` : ""}${v.say}`,
      ],
      [...DO.vivah, GRAHA.ve.aacharan[0], v.level <= 1 ? upayOf(L.lordOf(7)) : ""],
      whenFor(L, [L.lordOf(7), k, "ve", ...L.inHouse(7)], [7]),
      basisOf(L, [7], [k])
    );
  }
  /* संतान */
  {
    const v = verdict(L, [5], "संतान", "santan");
    const d7 = fig("D7");
    put(
      "santan",
      [bhavPara(L, 5), `${karakLine(L, "ju", "संतान")}${d7 ? ` सप्तांश (संतान की कुंडली) में लग्न ${sign(d7.lagna)} है और गुरु वहाँ ${ord(houseFrom(d7.at.ju, d7.lagna))} भाव में है।` : ""}`, v.say],
      [...DO.santan, v.level <= 1 ? upayOf("ju") : ""],
      whenFor(L, [L.lordOf(5), "ju", ...L.inHouse(5)], [5]),
      basisOf(L, [5], ["ju"])
    );
  }
  /* परिवार */
  {
    const line = (/** @type {number} */ h, /** @type {string} */ who) => `${who} (${ord(h)} भाव, बल ${L.houseScore(h).score}/100): स्वामी ${standing(L, L.lordOf(h), { own: false })}; ${["यहाँ सहयोग के लिए विशेष प्रयास चाहिए", "संबंध मिला-जुला, संवाद से सुधरता है", "संबंध संतोषजनक और सहयोगी है", "यह संबंध आपकी शक्ति है"][L.houseScore(h).level]}।`;
    put(
      "parivar",
      [
        `${line(2, "कुटुंब और घर का वातावरण")} ${line(4, "माता")}`,
        `${line(9, "पिता")} ${line(3, "छोटे भाई-बहन")} ${line(11, "बड़े भाई-बहन और मित्र")}`,
        `पिता का कारक सूर्य ${strength(L, "su")} और माता का कारक चंद्र ${strength(L, "mo")} है। ${L.force("su") < 0.45 ? GRAHA.su.aacharan[1] : ""} ${L.force("mo") < 0.45 ? GRAHA.mo.aacharan[0] : ""}`.trim(),
      ],
      [...DO.parivar, GRAHA.su.aacharan[1]],
      whenFor(L, [L.lordOf(2), L.lordOf(4), L.lordOf(9)], [2, 4, 9]),
      basisOf(L, [2, 4, 9], ["su", "mo"])
    );
  }
  /* स्वास्थ्य */
  {
    const v = verdict(L, [1], "स्वास्थ्य", "swasthya");
    const care = T.SEVEN.slice().sort((a, b) => L.force(a) - L.force(b)).slice(0, 2);
    put(
      "swasthya",
      [
        `स्वास्थ्य का आधार लग्न और लग्नेश है। लग्नेश ${standing(L, l1, { own: false })} है और ${strength(L, l1)} है। लग्न ${RASHI[L.lagna - 1].tatva} तत्व की राशि है${{ अग्नि: ": शरीर में ऊष्मा और ऊर्जा अधिक; पानी और विश्राम का ध्यान रखें", पृथ्वी: ": शरीर स्थिर और सहनशील; वज़न और जोड़ों का ध्यान रखें", वायु: ": तंत्रिकाएँ सक्रिय; नींद और नियमित भोजन का ध्यान रखें", जल: ": शरीर संवेदनशील; कफ, पाचन और मन के प्रभाव का ध्यान रखें" }[RASHI[L.lagna - 1].tatva]}।`,
        `सबसे कम बल ${names(care)} का है, इसलिए ध्यान रखने योग्य क्षेत्र हैं: ${care.map((id) => GRAHA[id].sharir).join("; ")}। यह रोग की भविष्यवाणी नहीं, केवल सावधानी का संकेत है। रोग का भाव (षष्ठ) ${L.houseScore(6).score}/100 बल पर है: ${L.houseScore(6).score >= 55 ? "रोग प्रतिरोधक शक्ति अच्छी है" : "दिनचर्या और खान-पान में नियम ज़रूरी है"}।`,
        v.say,
      ],
      [...DO.swasthya, GRAHA[care[0]].aacharan[0]],
      whenFor(L, [l1, "su"], [1]),
      basisOf(L, [1, 6], ["su"])
    );
  }
  /* समाज */
  {
    const v = verdict(L, [10, 11], "यश और सामाजिक उन्नति", "samaj");
    put(
      "samaj",
      [
        `${bhavLine(L, 10)} ${bhavLine(L, 11)}`,
        `${karakLine(L, "su", "मान और प्रतिष्ठा")}${L.chart.arudha ? ` आरूढ़ लग्न ${sign(L.chart.arudha.lagna)} है (लग्न से ${ord(houseFrom(L.chart.arudha.lagna, L.lagna))} भाव): संसार आपको इसी भाव के गुणों से पहचानता है, यानी ${SHORT[houseFrom(L.chart.arudha.lagna, L.lagna) - 1]}।` : ""}`,
        v.say,
      ],
      [...DO.samaj, GRAHA.su.aacharan[2]],
      whenFor(L, [L.lordOf(10), L.lordOf(11), "su"], [10, 11]),
      basisOf(L, [10, 11], ["su", "mo"])
    );
  }
  /* विदेश */
  if (known) {
    /** @type {string[]} */ const marks = [];
    if ([1, 7, 9, 12].includes(by.ra.house)) marks.push(`राहु ${ord(by.ra.house)} भाव में`);
    if ([1, 7, 9, 10, 12].includes(by[L.lordOf(12)].house)) marks.push(`व्ययेश ${P[L.lordOf(12)]} ${ord(by[L.lordOf(12)].house)} भाव में`);
    if ([7, 9, 12].includes(by[l1].house)) marks.push(`लग्नेश ${ord(by[l1].house)} भाव में`);
    if (by[L.lordOf(9)].house === 12) marks.push("भाग्येश द्वादश भाव में");
    if ([7, 9, 12].includes(by.mo.house)) marks.push(`चंद्र ${ord(by.mo.house)} भाव में`);
    if (DUSTHANA.includes(by[L.lordOf(4)].house)) marks.push(`सुखेश ${ord(by[L.lordOf(4)].house)} भाव में (जन्म स्थान से दूरी)`);
    const chara = L.ids.filter((/** @type {string} */ id) => [1, 4, 7, 10].includes(by[id].sign)).length;
    if (chara >= 4) marks.push(`${chara} ग्रह चर राशियों में`);
    put(
      "videsh",
      [
        bhavPara(L, 12),
        `विदेश यात्रा या निवास के ${marks.length} संकेत मिले${marks.length ? `: ${marks.join("; ")}` : ""}। ${marks.length >= 4 ? "विदेश से संबंध के योग प्रबल हैं: लंबा प्रवास या विदेश से जुड़ा काम संभव है।" : marks.length >= 2 ? "विदेश से संबंध के योग मध्यम हैं: यात्राएँ या कुछ समय का प्रवास संभव है।" : "विदेश में बसने के योग कम हैं; उन्नति मुख्यतः अपने देश में दिखती है।"}`,
        `${bhavLine(L, 9)} ${karakLine(L, "ra", "विदेश")}`,
      ],
      [...DO.videsh],
      whenFor(L, ["ra", L.lordOf(12), L.lordOf(9)], [12, 9]),
      basisOf(L, [12, 9], ["ra"])
    );
    /* विवाद */
    const v6 = L.houseScore(6);
    put(
      "vivad",
      [
        bhavPara(L, 6),
        `${v6.here.some((/** @type {string} */ id) => !L.natBenefic(id)) ? "षष्ठ भाव में पाप ग्रह शत्रु और विवाद पर विजय देते हैं: विरोधी टिक नहीं पाते।" : v6.score >= 55 ? "षष्ठ भाव बली है: प्रतिस्पर्धा और विवाद में आप टिके रहते हैं।" : "षष्ठ भाव कोमल है: विवाद में पड़ने के बजाय समझौते का रास्ता आपके लिए अधिक लाभकारी है।"} ${karakLine(L, "ma", "प्रतिस्पर्धा")}`,
        `छिपे विरोध और अचानक उलझन का भाव (अष्टम) ${L.houseScore(8).score}/100 और खर्च-हानि का भाव (द्वादश) ${L.houseScore(12).score}/100 पर है। कानूनी मामलों में निर्णय की घड़ी अनुकूल अंतर्दशा में रखने का प्रयास करें।`,
      ],
      [...DO.vivad, GRAHA.sa.aacharan[2]],
      whenFor(L, [L.lordOf(6), "ma", "sa", ...L.inHouse(6)], [6]),
      basisOf(L, [6, 8], ["ma", "sa"])
    );
  }
  /* अध्यात्म */
  {
    const l5 = L.lordOf(5);
    put(
      "adhyatma",
      [
        bhavPara(L, 9),
        `${karakLine(L, "ju", "धर्म और ज्ञान")} ${karakLine(L, "ke", "वैराग्य और मोक्ष")}`,
        `मंत्र और उपासना का भाव पंचम है; उसका स्वामी ${P[l5]} है, इसलिए ${T.REMEDY[l5].deity} की उपासना और “${T.REMEDY[l5].simple}” का जप आपके मन को सबसे सहज एकाग्र करेगा। ${known ? bhavLine(L, 12) : ""}`,
      ],
      [...DO.adhyatma, GRAHA.ke.aacharan[0]],
      whenFor(L, [L.lordOf(9), "ju", "ke", L.lordOf(12)], [9, 12]),
      basisOf(L, [9, 5], ["ju", "ke"])
    );
  }
  return out;
}

/* ------------------------------------------------------------------ the whole built-in reading */
const QUESTION = [
  [/ऋण|कर्ज|कर्ज़|उधार|लोन|loan|debt/i, "rin"], [/विवाह|शादी|दांपत्य|पत्नी|पति|marriage/i, "vivah"], [/नौकरी|करियर|पद|प्रमोशन|job|career|काम/i, "karma"], [/व्यापार|बिज़नेस|बिजनेस|business|दुकान/i, "vyapar"],
  [/धन|पैसा|आय|कमाई|बचत|money|income/i, "dhan"], [/संतान|बच्च|पुत्र|पुत्री/i, "santan"], [/स्वास्थ्य|बीमार|रोग|health/i, "swasthya"], [/विदेश|abroad|foreign/i, "videsh"], [/घर|मकान|ज़मीन|जमीन|भूमि|संपत्ति|वाहन|गाड़ी|property/i, "sampatti"],
  [/पढ़ाई|शिक्षा|परीक्षा|exam|study/i, "shiksha"], [/मुकदम|केस|विवाद|कोर्ट|court/i, "vivad"],
];
/** @type {Record<string, string>} */ const TITLES = { swabhav: "व्यक्तित्व और स्वभाव", mann: "मन और भावनाएँ", dhan: "धन और बचत", rin: "ऋण और ऋण मुक्ति", karma: "कर्म, नौकरी और पद", vyapar: "व्यापार और साझेदारी", sampatti: "भूमि, मकान और वाहन", shiksha: "शिक्षा और बुद्धि", bachpan: "बचपन और पालन-पोषण", vivah: "विवाह और दांपत्य", santan: "संतान", parivar: "परिवार और संबंध", swasthya: "स्वास्थ्य", samaj: "यश और सामाजिक उन्नति", videsh: "विदेश और यात्रा", vivad: "विवाद और प्रतिस्पर्धा", adhyatma: "धर्म और अध्यात्म" };

/**
 * The reading by rule. @param chart a calculated Kundali; @param about what was told of the person; @param today - [y, m, d]
 * Returns { topics, keyPoints, message, houses, dasha, gochar, year, sadesati, yogas, doshas, aacharan, steps, daily, answers, rin }
 */
function builtIn(/** @type {Chart} */ chart, /** @type {About} */ about, /** @type {number[]} */ today) {
  const L = lens(chart, today);
  const { by, known } = L;
  const rin = rinOf(L);
  const topics = topicsOf(L, about || {}, rin);
  const score = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((h) => ({ h, ...L.houseScore(h) }));
  const { weakest, strongest } = L;
  const areas = (chart.areas || []).filter((a) => a.id !== "rin").sort((a, b) => b.value - a.value); // as the page shows them
  const l1 = L.lordOf(1);
  const run = L.run;
  const sade = (chart.sadesati && chart.sadesati.rows) || [];
  const onNow = sade.find((r) => r[2] === "चल रही है");
  const good = (chart.yogas || []).filter((y) => y.kind === "शुभ").slice(0, 2);
  const keyPoints = [
    known ? `लग्न ${sign(L.lagna)} (${RASHI[L.lagna - 1].tatva} तत्व, ${RASHI[L.lagna - 1].guna} राशि): ${first(RASHI[L.lagna - 1].lagna)}` : `जन्म समय ज्ञात न होने से यह कुंडली चंद्र लग्न से बनी है; भावों के फल संकेत मात्र हैं, दशा और गोचर के फल पक्के हैं।`,
    known ? `लग्नेश ${standing(L, l1, { own: false })} है: आपका जीवन ${LORD_HINT[by[l1].house - 1]}।` : "",
    `चंद्र ${sign(by.mo.sign)} राशि, ${by.mo.nak} नक्षत्र में: ${first(RASHI[by.mo.sign - 1].chandra)}`,
    areas.length > 2 ? `सबसे बली क्षेत्र: ${areas[0].title} (${areas[0].value}/100) और ${areas[1].title} (${areas[1].value}/100)। सबसे अधिक ध्यान: ${areas[areas.length - 1].title} (${areas[areas.length - 1].value}/100)।` : "",
    `सबसे बली ग्रह ${P[strongest]}: ${first(GRAHA[strongest].bali)} सबसे कम बल ${P[weakest]} का: ${first(GRAHA[weakest].aacharan[0])}`,
    good.length ? `मुख्य योग: ${good.map((y) => `${y.name} (${String(y.effect).replace(/।$/, "")})`).join("; ")}।` : "",
    run.maha && run.antar ? `अभी ${P[run.maha.lord]}–${P[run.antar.lord]} की दशा ${dateWords(run.antar.to)} तक है: ${GRADE_WORD[GRADE(periodScore(L, [run.maha.lord, run.antar.lord]))]}।` : "",
    onNow ? `${onNow[0]} ${onNow[1].split("–").pop().trim()} तक चल रही है: धैर्य, अनुशासन और नियमित दिनचर्या का समय।` : "",
    `ऋण: ${rin.head}। ${first(rin.relief)}`,
  ].filter(Boolean);
  const message = `इस कुंडली की सबसे बड़ी शक्ति ${areas.length ? areas[0].title : GRAHA[strongest].tatva} है और सबसे बड़ी सीख ${P[weakest]} से जुड़ी है: ${first(GRAHA[weakest].aacharan[0])} अनुकूल दशा में आगे बढ़ें और कठिन दशा में धैर्य तथा नियम रखें: ग्रह दिशा दिखाते हैं, चलना स्वयं होता है।`;
  const houses = Object.fromEntries(
    score.map((x) => [
      x.h,
      `${["ध्यान चाहिए", "मिश्रित", "संतोषजनक", "बली"][x.level]} (बल ${x.score}/100)। स्वामी ${P[x.lord]} ${ord(by[x.lord].house)} भाव में है, इसलिए यह भाव ${LORD_HINT[by[x.lord].house - 1]}। ${x.here.length ? x.here.map((/** @type {string} */ id) => first(IN_BHAVA[id][x.h - 1])).join(" ") : "भाव में कोई ग्रह नहीं; फल स्वामी और दृष्टि से।"}`,
    ])
  );
  /** @type {Record<string, { md: string[], ad: At }>} */ const dasha = {};
  for (const m of run.list) dasha[m.lord] = { md: mahaText(L, m), ad: Object.fromEntries(D.antardashas(m).map((a) => [a.lord, antarText(L, m, a)])) };
  const gochar = ((chart.gochar && chart.gochar.rows) || []).map((r) => {
    const g = GOCHAR[r.id];
    if (!g) return "";
    const m = houseFrom(r.signNo, by.mo.sign);
    const l = houseFrom(r.signNo, L.lagna);
    const bindu = r.bindu === null || r.bindu === undefined ? "" : ` इस राशि में ${r.graha} के अपने ${r.bindu} बिंदु हैं (8 में से): ${r.bindu >= 5 ? "फल अपेक्षा से अच्छा रहेगा" : r.bindu >= 4 ? "फल सामान्य रहेगा" : "सावधानी अधिक रखें"}।`;
    return `${g[m - 1][1]}${known ? ` लग्न से यह ${ord(l)} भाव है: ${SHORT[l - 1]} के विषय सक्रिय रहेंगे।` : ""}${bindu}`;
  });
  // the year ahead, a quarter at a time: the antardasha that holds it and the pratyantars inside it
  const year = [0, 1, 2, 3].map((k) => {
    const from = [today[0] + Math.floor((today[1] - 1 + k * 3) / 12), ((today[1] - 1 + k * 3) % 12) + 1, Math.min(28, today[2])];
    const to = [today[0] + Math.floor((today[1] - 1 + (k + 1) * 3) / 12), ((today[1] - 1 + (k + 1) * 3) % 12) + 1, Math.min(28, today[2])];
    /** @type {InsideRow[]} */ const inside = [];
    for (const m of run.list) for (const a of D.antardashas(m)) for (const p of D.pratyantars(a)) if (D.stamp(p.from) < D.stamp(to) && D.stamp(p.to) > D.stamp(from)) inside.push({ m, a, p, v: periodScore(L, [m.lord, a.lord, p.lord]) });
    if (!inside.length) return null;
    const main = inside[0];
    const best = inside.slice().sort((a, b) => b.v - a.v)[0];
    const hard = inside.slice().sort((a, b) => a.v - b.v)[0];
    const c = carries(L, main.a.lord);
    return {
      title: `${dateWords(from)} – ${dateWords(to)}`,
      when: inside.slice(0, 6).map((x) => `${P[x.a.lord]}–${P[x.p.lord]} (${dateWords(x.p.to)} तक)`),
      text: `इस तिमाही का मुख्य स्वर ${P[main.m.lord]}–${P[main.a.lord]} की अंतर्दशा का है: ${subjects([...c.own, ...c.viaOwn, c.seat])} के विषय सामने रहेंगे। ${best.v >= 1.6 ? `${P[best.p.lord]} का प्रत्यंतर (${dateWords(best.p.from)} से ${dateWords(best.p.to)}) सबसे अनुकूल है: महत्वपूर्ण काम इसी में रखें।` : "इस तिमाही में कोई विशेष रूप से अनुकूल प्रत्यंतर नहीं है; चलते काम नियम से निभाएँ।"}${hard.v < 0.3 && hard !== best ? ` ${P[hard.p.lord]} के प्रत्यंतर (${dateWords(hard.p.from)} से ${dateWords(hard.p.to)}) में संयम रखें और बड़े निर्णय टालें।` : ""}`,
    };
  }).filter(Boolean);
  const sat = ((chart.gochar && chart.gochar.rows) || []).find((r) => r.id === "sa" && (r.spans || []).some(([a, b]) => a <= `${today[0]}-${String(today[1]).padStart(2, "0")}-${String(today[2]).padStart(2, "0")}` && `${today[0]}-${String(today[1]).padStart(2, "0")}-${String(today[2]).padStart(2, "0")}` < b));
  const next = sade.find((r) => r[2] === "आगे");
  const sadesati = `${onNow ? `${onNow[0]} ${onNow[1]} की है और अभी चल रही है।` : `अभी साढ़े साती या ढैया नहीं चल रही${next ? `; अगली ${next[0]} ${next[1]} में है` : ""}।`} ${sat ? GOCHAR.sa[houseFrom(sat.signNo, by.mo.sign) - 1][1] : ""} ${DOSHA.sadesati.sach} इस कुंडली में शनि ${strength(L, "sa")} है: ${L.force("sa") >= 0.5 ? "इसलिए परिश्रम का फल इसी समय में ठोस रूप लेता है" : "इसलिए इस समय में शनि के उपाय (समय की पाबंदी, सेवा और शनिवार का जप) विशेष उपयोगी हैं"}।`;
  const inText = (/** @type {string} */ text) => T.NINE.filter((id) => text.includes(P[id]));
  const yogas = (chart.yogas || []).map((y) => {
    const def = YOGA.find(([k]) => y.name.includes(k));
    const ids = inText(`${y.name} ${y.basis}`).slice(0, 3);
    const soon = ahead(L, 20).filter((/** @type {Shape3} */ x) => ids.includes(x.a.lord) || ids.includes(x.m.lord)).slice(0, 2);
    return {
      detail: def ? [def[1], def[2]] : [],
      when: ids.length ? `यह योग ${names(ids)} की महादशा और अंतर्दशा में सबसे अधिक फल देता है${soon.length ? `; निकटतम: ${soon.map((/** @type {Shape3} */ x) => spanOf(L, x)).join(", ")}` : ""}।` : "",
      do: ids.length ? `${P[ids[0]]} को बली रखें: ${GRAHA[ids[0]].aacharan[0]}` : "",
    };
  });
  const doshas = (chart.doshas || []).map((d) => {
    const g = DOSHA[DOSHA_KEY[d.key] || d.key];
    return g ? g.sach : "";
  });
  const aacharan = Object.fromEntries((chart.remedies || []).map((r) => [r.id, GRAHA[r.id] ? GRAHA[r.id].aacharan : []]));
  const wealth = [L.lordOf(2), L.lordOf(11), L.lordOf(10)].filter((id, i, a) => a.indexOf(id) === i).sort((a, b) => L.force(b) - L.force(a))[0];
  const steps = {
    rin: rin.plan,
    unnati: [
      areas.length ? `आपकी कुंडली का सबसे बली क्षेत्र ${areas[0].title} है (${areas[0].value}/100): उन्नति की योजना इसी क्षेत्र के कामों पर टिकाएँ।` : "",
      `धन और कर्म के भावों में सबसे बली स्वामी ${P[wealth]} है: ${FIELD[wealth]} से जुड़े काम आपको सबसे सहज फल देंगे।`,
      `सबसे बली ग्रह ${P[strongest]} की शक्ति का उपयोग करें: ${first(GRAHA[strongest].bali)}`,
      `सबसे कम बल ${P[weakest]} का है; इसे साधने से उन्नति की रुकावट हटती है: ${GRAHA[weakest].aacharan.join(" ")}`,
      "हर वर्ष एक नया कौशल सीखें और उसे आय से जोड़ें; समाज में मान काम की गुणवत्ता और वचन निभाने से बनता है।",
      (() => {
        const best = ahead(L, 10).filter((/** @type {Shape3} */ x) => x.score >= 1.6).slice(0, 2);
        return best.length ? `बड़े निर्णय (नौकरी बदलना, व्यापार, निवेश) के लिए निकटतम अनुकूल अंतर्दशाएँ: ${best.map((/** @type {Shape3} */ x) => spanOf(L, x)).join(", ")}।` : "अगले कुछ वर्षों में बड़े निर्णय धीरे और परखकर लें; नियमित बचत ही उन्नति का मुख्य रास्ता है।";
      })(),
    ].filter(Boolean),
  };
  const daily = [
    "सूर्योदय से पहले उठें; पाँच मिनट शांत बैठकर दिन का एक मुख्य काम तय करें।",
    `स्नान के बाद ${T.REMEDY[L.lordOf(5)].deity} का स्मरण और “${T.REMEDY[l1].simple}” का 108 बार जप (लग्नेश ${P[l1]} का मंत्र)।`,
    "उगते सूर्य को जल दें और माता-पिता या बड़ों को प्रणाम करें।",
    "दिन का सबसे कठिन काम सबसे पहले करें; शाम को दिन के खर्च लिखें।",
    "सोने से पहले दस मिनट मोबाइल से दूर रहकर दिन का धन्यवाद करें; समय पर सोएँ।",
  ];
  const answers = ((about && about.questions) || []).map((q) => {
    const hit = QUESTION.find(([re]) => re.test(q));
    const t = hit && topics[hit[1]];
    return t ? `${t.paras[t.paras.length - 1]}${t.paras.includes(t.when) ? "" : ` समय: ${t.when}`} (यह उत्तर शास्त्रीय नियमों की गणना से है; “${TITLES[hit[1]]}” में पूरा विवरण है।)` : "इस प्रश्न का सीधा उत्तर नियमों की गणना से नहीं निकाला जा सकता; इससे जुड़े विषय फलादेश में देखें, या एआई से फलादेश लिखवाएँ।";
  });
  // each graha's place, said in two or three sentences under the table of positions (the owner: "ग्रह स्थिति ko bhi ache se
  // vyakhya kiya jaaye"): how it stands, what that house makes of it, and how strong it is
  const grahas = Object.fromEntries(
    L.ids.map((/** @type {string} */ id) => {
      const p = L.by[id];
      const nk = p.nak ? NAK[nakOf(p.nak)] : null;
      return [
        id,
        [
          `${standing(L, id)}: ${P[id]} ${AVASTHA[p.dignity] || "अपनी राशि के स्वामी के अनुसार फल देता है"}।`,
          L.known ? IN_BHAVA[id][p.house - 1] : `${P[id]} इन विषयों का कारक है: ${GRAHA[id].karak}।`,
          `बल: ${strength(L, id)}।${nk ? ` नक्षत्र ${p.nak}: ${nk[2]}` : ""}`,
        ].filter(Boolean),
      ];
    }),
  );
  return { topics, keyPoints, message, houses, dasha, gochar, year, sadesati, yogas, doshas, aacharan, steps, daily, answers, rin, grahas };
}

module.exports = { builtIn, SRC, TITLES, inVarga, names, mahaText, antarText, pratyText, periodScore, carries, subjects, bhavPara, verdict, whenFor, ahead, GRADE, GRADE_WORD, first, nakOf };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../kundali-people").WithReadingAnalysi} WithReadingAnalysi */
/** @typedef {import("../kundali-people").WithReadingAnswer} WithReadingAnswer */
/** @typedef {import("../kundali-people").WithReadingSadhana} WithReadingSadhana */
/** @typedef {import("../kundali-people").WithReadingWrote} WithReadingWrote */
/** @typedef {import("./dasha").Mahadasha} Mahadasha */
/** @typedef {import("./dasha").Part} Part */
/** @typedef {import("./dasha").RunningOnOut} RunningOnOut */
/** @typedef {import("./varsh").AdhikariOfRow} AdhikariOfRow */
/** @typedef {import("./varsh").DaysOfRow} DaysOfRow */
/** @typedef {import("./varsh").MaasOfRow} MaasOfRow */
/** @typedef {{ chart: Chart, today: number[], known: boolean, lagna: number, by: At, ids: string[], signOf: (h: number) => number, lordOf: (h: number) => string, owns: (id: string) => number[], rank: (id: string) => number, ratio: (id: string) => number | null, disp: (id: string) => string, force: (id: string) => number, inHouse: (h: number) => string[], seers: (h: number) => string[], sav: (h: number) => number, natBenefic: (id: string) => boolean, func: (id: string) => number, yogakarak: string, houseScore: (h: number) => HouseScore, dist: (a: string, b: string) => number, dashaScore: (id: string) => number, run: RunningOnOut, age: number, shad: At | null, strongest: string, weakest: string }} Shape */
/** @typedef {{ version: number, made: { by: string, at: string, asOf: string }, person: { name: string, gender: string }, source: Source, birth: Birth, panchang: string[][], avakhada: string[][], lagna: Lagna, planets: Planet[], charts: Chart2[], vargas?: { cols: string[], rows: ((string | number)[])[], note: string }, summary: { k: string, v: string, d: string }[], keyPoints: string[], areas?: Area[], karakas?: { role: string, id: string }[], arudha?: { lagna: number, upapada: number }, houses: House[], housesNote: string, shadbala?: { rows: Row[], note: string }, ashtakavarga: { rows: { id: string, by: number[], sum: number }[], total: number[] }, yogas: Yoga[], doshas: Dosha[], doshasNote: string, dasha: Dasha, sadesati: { rows: string[][], note: string, text?: string }, gochar: { intro: string, rows: Row2[], notes: Note[] }, analysis: WithReadingAnalysi[], remedies: Remedy[], remediesNote: string, favourable: string[][], numerology: { rows: string[][], note: string }, cautions: { title: string, text: string }[], message?: string, year?: { title: string, when: string[], text: string }[], steps?: { rin: string[], unnati: string[] }, answers?: WithReadingAnswer[], rin?: Rin, grahas?: At, varsh?: Varsh, sadhana?: WithReadingSadhana, wrote?: WithReadingWrote }} Chart */
/** @typedef {{ name: string, pages: string, printed: string, ayanamsa: string, note: string }} Source */
/** @typedef {{ ymd: number[], time: string, place: Place, utc: string, timeKnown: boolean, rows: string[][] }} Birth */
/** @typedef {{ name: string, lat: number, lon: number, zone: string }} Place */
/** @typedef {{ sign: number, deg: string, nak: string, pada: number, lord: string, lon: number }} Lagna */
/** @typedef {{ id: string, sign: number, deg: string, lon: number, nak: string, pada: number, house: number, state: string, dignity: string, retro: boolean, combust: boolean, lords: string, navamsa: number, aspects: number[], chalit?: number, note: string }} Planet */
/** @typedef {{ id: string, title: string, sub?: string, lagna: number, at: At, note?: string, lons?: At, marks?: At }} Chart2 */
/** @typedef {{ su?: string | number | string[] | Planet, mo: string | number | string[] | Planet, ma?: string | number | string[] | Planet, me: string | number | string[] | Planet, ju?: string | number | string[] | Planet, ve?: string | number | string[] | Planet, sa?: string | number | string[] | Planet, ra: string | number | string[] | Planet, ke?: string | number | string[] | Planet }} At */
/** @typedef {{ id: string, title: string, houses: number[], value: number }} Area */
/** @typedef {{ n: number, sign: number, lord: string, lordId: string, lordIn: string, has: string, sees: string, sav: number, bala: number | null, rank: number, text: string }} House */
/** @typedef {{ id: string, rupa: number, need: number, ratio: number }} Row */
/** @typedef {{ name: string, kind: string, from: string, basis: string, effect: string, strength?: string, detail?: string[], when?: string, do?: string }} Yoga */
/** @typedef {{ key: string, name: string, status: string, tone: string, basis: string, detail: string | string[], remedy?: string }} Dosha */
/** @typedef {{ system: string, first: string, balance: number[], birth: number[], detail?: At }} Dasha */
/** @typedef {{ id: string, graha: string, sign: string, signNo: number, house: string, when: string, spans: string[][], bindu: number | null, sav: number, effect?: string }} Row2 */
/** @typedef {{ id: string, topic: string, title: string, stance: string, side: string, text: string, weight?: number, counts?: boolean }} Note */
/** @typedef {{ id: string, planet: string, why: string, items: string[], mantra: string, ratna: string, japa: string, vedic: string, gayatri: string, stotra: string, day: string, daan: string, vrat: string, uparatna: string, rudraksha: string, aacharan?: string[] }} Remedy */
/** @typedef {{ level: number, head: string, say: string, now: string, relief: string, signs: { tone: string, t: string, d: string }[], basis: string, rows: Row3[], plan: string[], upay: string[][], first: { text: string, months: number } | null, best: { text: string, months: number } | null, covered: string, note: string }} Rin */
/** @typedef {{ from: string, to: string, text: string, kind: string, months: number, v: number, dasha: string, why: string[], far?: boolean }} Row3 */
/** @typedef {{ known: boolean, src: string, now: Now | null, years: Year[], days: DaysOfRow[], note: string }} Varsh */
/** @typedef {{ n: number, title: string, when: string, from: string, to: string, score: number, tone: string, word: string, pravesh: Pravesh, chart: Chart2, muntha: Muntha, adhikari: AdhikariOfRow[], claim: string, saar: string[], mudda: MuddaRow[], maas: MaasOfRow[] }} Now */
/** @typedef {{ at: string, utc: string, din: boolean, place: string }} Pravesh */
/** @typedef {{ sign: number, house: number, lord: string, tone: string, text: string }} Muntha */
/** @typedef {{ lord: string, name: string, from: string, to: string, when: string, tone: string, text: string }} MuddaRow */
/** @typedef {{ n: number, y: string, age: number, when: string, score: number, tone: string, word: string, line: string }} Year */
/** @typedef {{ score: number, level: number, lord: string, here: string[], look: string[], sav: number }} HouseScore */
/** @typedef {{ lord: string, from: number[], to: number[], days: number }} Shape2 */
/** @typedef {{ m: Mahadasha, a: Shape2, score: number, now: boolean }} Shape3 */
/** @typedef {{ name?: string, gender?: string, ymd?: number[], time?: string, timeKnown?: boolean, timeSure?: boolean, place?: Place, marital?: string, work?: string, concerns?: string[], questions: string[] }} About */
/** @typedef {{ paras: string[], points: string[], when: string, basis: string, src: string }} Out */
/** @typedef {{ m: Mahadasha, a: Part, p: Part, v: number }} InsideRow */
/** @typedef {NonNullable<ReturnType<typeof topicsOf>>} TopicsOfOut */

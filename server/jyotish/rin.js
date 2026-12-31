"use strict";
// ऋण और कर्ज़: what a Kundali says about debt, by the classical rules, and which stretches of time favour getting out of it.
// (29 Dec 2026, the owner: "ek alag se tab banao … rin aur karz se sambandhit … abhi kya samasya hai aur kab tak nirakaran".)
//
//   AT BIRTH   the sixth house (debt) and its lord, the second and eleventh (savings and income) against the twelfth (outgo),
//              Mars who stands for debt, and who sits in or looks at these houses.
//   IN TIME    every antardasha from today weighed by what its lords own and where they sit, and month by month the transits
//              of Saturn, Jupiter and Rahu from the Moon and the ascendant. Months of one kind run together into a stretch.
//
// What comes out is an indication, said as one: a stretch that favours repayment, never a date by which a debt will be gone,
// and never a word about how much anyone owes (the chart cannot know that).
const T = require("./tables");
const D = require("./dasha");
const { P, ord, sign, joinAnd, standing, strength, monthYear, houseFrom } = require("./lens");
const { DUSTHANA } = require("./gyan");

const iso = (/** @type {number[]} */ [y, m, d]) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const MALEFIC = ["su", "ma", "sa", "ra", "ke"];

/** What a graha's period does to debt: above zero it presses, below zero it eases. */
function tone(/** @type {Shape} */ L, /** @type {string} */ id) {
  if (!L.by[id]) return 0;
  const lordly = T.SEVEN.includes(id) ? id : L.disp(id);
  const o = L.by[lordly] ? L.owns(lordly) : [];
  const k = lordly === id ? 1 : 0.6;
  const f = 0.5 + L.force(id); // a strong graha gives more of whatever it gives
  let s = 0;
  for (const h of o) s += k * ({ 6: 1.1, 8: 1, 12: 1, 2: -0.8 * f, 11: -1.2 * f, 5: -0.6 * f, 9: -0.7 * f, 10: -0.5 * f, 1: -0.5 * f }[h] || 0);
  const h = L.by[id].house;
  const bad = MALEFIC.includes(id);
  s += { 6: bad ? -0.7 : 1, 8: 0.9, 12: 0.9, 2: -0.7 * f, 11: -0.9 * f, 10: -0.4 * f, 1: -0.3 * f, 5: -0.3 * f, 9: -0.4 * f, 3: bad ? -0.4 : 0 }[h] || 0;
  // both lords of trouble in a house of trouble: the classical reversal
  if (o.some((/** @type {number} */ x) => DUSTHANA.includes(x)) && DUSTHANA.includes(h) && lordly === id) s -= 0.9;
  if (id === "ma") s += L.force("ma") >= 0.6 ? -0.5 : 0.4;
  if (id === "ju" && L.force("ju") >= 0.5) s -= 0.4;
  if (id === "ra" && ![3, 6, 11].includes(h)) s += 0.5;
  return Math.round(s * 100) / 100;
}

/** Where Saturn, Jupiter and Rahu are on a day, from the transit table the chart carries (five years from its making). */
function skyOn(/** @type {Chart} */ chart, /** @type {string} */ day) {
  /** @type {Record<string, number>} */ const out = {};
  for (const r of (chart.gochar && chart.gochar.rows) || []) if ((r.spans || []).some(([a, b]) => a <= day && day < b)) out[r.id] = r.signNo;
  return out;
}
/** What those places do to debt, from the Moon and from the ascendant, and the reasons in words. */
function skyTone(/** @type {Shape} */ L, /** @type {SkyOnOut} */ sky) {
  const moon = L.by.mo.sign;
  let s = 0;
  /** @type {{ text: string, up: boolean }[]} */ const why = [];
  const push = why.push.bind(why);
  why.push = (/** @type {string} */ text) => push({ text, up: s > before });
  let before = 0;
  if (sky.sa) {
    const m = houseFrom(sky.sa, moon);
    const l = houseFrom(sky.sa, L.lagna);
    if ([12, 1, 2].includes(m)) (before = s), (s += 0.9), why.push("शनि की साढ़े साती");
    else if (m === 8) (before = s), (s += 0.9), why.push("शनि चंद्र से अष्टम (ढैया)");
    else if (m === 4) (before = s), (s += 0.5), why.push("शनि चंद्र से चतुर्थ (ढैया)");
    else if ([3, 6, 11].includes(m)) (before = s), (s -= 0.9), why.push(`शनि चंद्र से ${ord(m)} (शुभ स्थान)`);
    if (L.known && l === 6) (before = s), (s -= 0.6), why.push("शनि लग्न से षष्ठ भाव में (ऋण और शत्रु को दबाता है)");
    else if (L.known && [2, 12].includes(l)) (before = s), (s += 0.3), why.push(`शनि लग्न से ${ord(l)} भाव में (धन पर कसावट)`);
  }
  if (sky.ju) {
    const m = houseFrom(sky.ju, moon);
    const l = houseFrom(sky.ju, L.lagna);
    if ([2, 5, 7, 9, 11].includes(m)) (before = s), (s -= 0.7), why.push(`गुरु चंद्र से ${ord(m)} (शुभ स्थान)`);
    else if ([6, 8, 12].includes(m)) (before = s), (s += 0.5), why.push(`गुरु चंद्र से ${ord(m)} (खर्च और रुकावट)`);
    if (L.known && [2, 11].includes(l)) (before = s), (s -= 0.5), why.push(`गुरु लग्न से ${ord(l)} भाव (धन-आय) में`);
    else if (L.known && l === 6) (before = s), (s += 0.4), why.push("गुरु लग्न से षष्ठ भाव में (उधार बढ़ाने की प्रवृत्ति)");
  }
  if (sky.ra && L.known) {
    const l = houseFrom(sky.ra, L.lagna);
    if ([2, 8, 12].includes(l)) (before = s), (s += 0.4), why.push(`राहु लग्न से ${ord(l)} भाव में (अचानक खर्च)`);
    else if ([3, 6, 11].includes(l)) (before = s), (s -= 0.4), why.push(`राहु लग्न से ${ord(l)} भाव में (रुकावट हटाता है)`);
  }
  return { s, why };
}
const KIND = (/** @type {number} */ v) => (v <= -0.55 ? "राहत" : v >= 0.55 ? "दबाव" : "मिश्रित");

/** @param L a lens (lens.js). @returns everything the page's debt tab shows. */
function rinOf(/** @type {Shape} */ L, /** @type {number} */ years = 8) {
  const { by, known } = L;
  const l6 = L.lordOf(6);
  const s6 = L.houseScore(6);
  /** @type {{ tone: string, t: string, d: string }[]} */ const signs = [];
  const mark = (/** @type {string} */ toneOf, /** @type {string} */ t, /** @type {string} */ d) => signs.push({ tone: toneOf, t, d });
  let burden = 0;

  /* ---- at birth */
  if (known) {
    const here = L.inHouse(6);
    const bad = here.filter((/** @type {string} */ id) => MALEFIC.includes(id));
    const good = here.filter((/** @type {string} */ id) => !MALEFIC.includes(id));
    if (bad.length) (burden -= Math.min(2, bad.length)), mark("ok", `षष्ठ भाव में ${joinAnd(bad.map((/** @type {string} */ id) => P[id]))}`, "पाप ग्रह छठे भाव में ऋण, रोग और शत्रु को दबाते हैं: उधार हो भी तो उससे लड़ने और निकलने की शक्ति रहती है।");
    if (good.length) (burden += 0.7 * good.length), mark("warn", `षष्ठ भाव में ${joinAnd(good.map((/** @type {string} */ id) => P[id]))}`, "शुभ ग्रह छठे भाव में कोमल पड़ते हैं: उधार लेना सहज लगता है और चुकाने में ढील हो जाती है। उधार की सीमा पहले से तय रखें।");
    const h6 = by[l6].house;
    if (DUSTHANA.includes(h6) && h6 !== 6) (burden -= 1), mark("ok", `षष्ठेश ${P[l6]} ${ord(h6)} भाव में (विपरीत राजयोग)`, "ऋण के भाव का स्वामी दुःस्थान में हो तो कठिन समय के बाद ऋण अपने आप घटने के रास्ते बनते हैं।");
    else if (h6 === 6) mark("info", `षष्ठेश ${P[l6]} अपने ही भाव में`, "ऋण का भाव बली है: काम के लिए ऋण लेने और उसे नियम से चुकाने, दोनों की क्षमता है। ऋण को साधन की तरह बरतें, आदत की तरह नहीं।");
    else if ([2, 11].includes(h6)) (burden += 1.3), mark("warn", `षष्ठेश ${P[l6]} ${ord(h6)} भाव (${h6 === 2 ? "संचित धन" : "आय"}) में`, "ऋण का स्वामी धन के भाव को छूता है: आय होते हुए भी उसका भाग किश्त और ब्याज में जाने की प्रवृत्ति। हर माह पहले किश्त, फिर खर्च का नियम यहाँ सबसे उपयोगी है।");
    else if (h6 === 1) (burden += 1), mark("warn", `षष्ठेश ${P[l6]} लग्न में`, "ऋण और प्रतिस्पर्धा सीधे आपसे जुड़ते हैं: दूसरों के लिए ज़मानत देना या अपने नाम पर उधार लेना सोच-समझकर करें।");
    else mark("info", `षष्ठेश ${P[l6]} ${ord(h6)} भाव में`, `ऋण का विषय ${ord(h6)} भाव के कामों (${["", "", "", "परिश्रम और भाई-बहन", "घर और संपत्ति", "संतान और निवेश", "", "विवाह और साझेदारी", "", "भाग्य और पिता", "काम और पद", "", ""][h6] || "उस भाव"}) से जुड़कर आता है।`);
    if (by[L.lordOf(1)].house === 6) (burden += 1.2), mark("warn", `लग्नेश ${P[L.lordOf(1)]} षष्ठ भाव में`, "जीवन में परिश्रम, सेवा और देनदारियों का भाग बड़ा रहता है; पर यही स्थिति नौकरी और प्रतिस्पर्धा में जीत भी देती है।");
    for (const [h, what] of [[2, "संचित धन"], [11, "आय"]]) {
      const l = L.lordOf(h);
      if (DUSTHANA.includes(by[l].house)) (burden += 1.3), mark("warn", `${h === 2 ? "धनेश" : "लाभेश"} ${P[l]} ${ord(by[l].house)} भाव में`, `${what} का स्वामी दुःस्थान में है: धन आता है पर टिकने में कठिनाई रहती है। बचत को अपने आप कटने वाली (स्वचालित) बनाएँ।`);
      else if (L.force(l) >= 0.6) (burden -= 0.6), mark("ok", `${h === 2 ? "धनेश" : "लाभेश"} ${P[l]} बली`, `${what} का स्वामी ${strength(L, l)} है: चुकाने के लिए ${what} का आधार मज़बूत है।`);
    }
    const [n2, n11, n12] = [L.sav(2), L.sav(11), L.sav(12)];
    if (n11 !== null) {
      if (n12 > n11) (burden += 1.2), mark("warn", `व्यय भाव के बिंदु (${n12}) आय भाव (${n11}) से अधिक`, "अष्टकवर्ग का नियम है कि आय भाव के बिंदु व्यय भाव से अधिक हों तो बचत होती है। यहाँ उलटा है: खर्च पर लिखित सीमा और मासिक बजट अनिवार्य है।");
      else (burden -= 0.6), mark("ok", `आय भाव के बिंदु (${n11}) व्यय भाव (${n12}) से अधिक`, "अष्टकवर्ग के नियम से आय खर्च से आगे रहती है: नियम से चलें तो ऋण टिकता नहीं।");
      if (n2 < 25) (burden += 0.6), mark("warn", `धन भाव में केवल ${n2} बिंदु`, "संचित धन का भाव औसत (28) से कम है: बड़ी बचत एक बार में नहीं, छोटी-छोटी नियमित किश्तों से बनेगी।");
    }
  }
  const fm = L.force("ma");
  if (fm >= 0.6) (burden -= 0.8), mark("ok", "ऋण का कारक मंगल बली", `मंगल ${strength(L, "ma")} है: उधार चुकाने का साहस और ऊर्जा है। चुकाने का काम मंगलवार से आरंभ करना परंपरा में शुभ माना गया है।`);
  else if (fm < 0.42) (burden += 0.8), mark("warn", "ऋण का कारक मंगल निर्बल", `मंगल ${strength(L, "ma")} है: उधार टालने की प्रवृत्ति बन सकती है। किश्तें अपने आप कटने वाली रखें और मंगल के उपाय करें।`);
  const lookers = known ? L.seers(2).concat(L.seers(11)) : [];
  if (lookers.includes("ju") || (known && [2, 11].includes(by.ju.house))) (burden -= 0.7), mark("ok", "धन या आय भाव पर गुरु का प्रभाव", "गुरु की दृष्टि या स्थिति धन के भावों की रक्षा करती है: संकट में भी कोई न कोई रास्ता निकल आता है।");
  if (known && [2, 8, 12].includes(by.ra.house)) (burden += 0.8), mark("warn", `राहु ${ord(by.ra.house)} भाव में`, "अचानक और बिना योजना के खर्च या उधार की प्रवृत्ति: जल्दी लाभ के वादे वाली हर योजना से दूर रहें।");

  /* ---- in time: month by month */
  const start = L.today;
  const end = [start[0] + years, start[1], start[2]];
  /** @type {At2[]} */ const ads = [];
  for (const m of L.run.list) for (const a of D.antardashas(m)) if (D.stamp(a.to) > D.stamp(start) && D.stamp(a.from) < D.stamp(end)) ads.push({ m, a, t: 0.4 * tone(L, m.lord) + 0.6 * tone(L, a.lord) });
  /** @type {ListRow[]} */ const months = [];
  for (let k = 0; k < years * 12; k += 1) {
    const day = [start[0] + Math.floor((start[1] - 1 + k) / 12), ((start[1] - 1 + k) % 12) + 1, k ? 1 : start[2]];
    const mid = [day[0], day[1], 15];
    const at = ads.find((x) => D.stamp(x.a.from) <= D.stamp(mid) && D.stamp(mid) < D.stamp(x.a.to)) || ads[ads.length - 1];
    if (!at) break;
    const sky = skyTone(L, skyOn(L.chart, iso(mid)));
    months.push({ day, at, sky, v: at.t + sky.s });
  }
  // a single odd month between two alike is not a stretch of its own: each month is read with the two on either side of it
  const W = [1, 2, 3, 2, 1];
  months.forEach((x, k) => {
    let [sum, n] = [0, 0];
    W.forEach((w, j) => {
      const y = months[k + j - 2];
      if (y) (sum += w * y.v), (n += w);
    });
    x.avg = sum / n;
  });
  const covered = ((L.chart.gochar && L.chart.gochar.rows) || []).reduce((/** @type {string} */ a, /** @type {Row2} */ r) => (r.spans || []).reduce((/** @type {string} */ b, /** @type {(string | null)[]} */ [, to]) => (to > b ? to : b), a), "");
  /** @type {{ kind: string, far: boolean, list: ListRow[] }[]} */ let windows = [];
  for (const x of months) {
    const kind = KIND(x.avg);
    const far = Boolean(covered) && iso(x.day) >= covered; // past the transit table: read from the dashas alone
    const last = windows[windows.length - 1];
    if (last && last.kind === kind && last.far === far) last.list.push(x);
    else windows.push({ kind, far, list: [x] });
  }
  // a stretch shorter than three months is not one a person can plan by: it joins the longer stretch beside it
  for (;;) {
    const k = windows.reduce((best, w, i) => (w.list.length < 3 && (best < 0 || w.list.length < windows[best].list.length) ? i : best), -1);
    if (k < 0 || windows.length < 2) break;
    const side = [windows[k - 1], windows[k + 1]].filter((w) => w && w.far === windows[k].far).sort((p, q) => q.list.length - p.list.length)[0] || windows[k - 1] || windows[k + 1];
    if (windows.indexOf(side) < k) side.list.push(...windows[k].list);
    else side.list.unshift(...windows[k].list);
    windows.splice(k, 1);
    windows = windows.reduce((out, w) => {
      const last = out[out.length - 1];
      if (last && last.kind === w.kind && last.far === w.far) last.list.push(...w.list);
      else out.push(w);
      return out;
    }, []);
  }
  const span = (/** @type {{ kind: string, far: boolean, list: ListRow[] }} */ w) => {
    const [from, to] = [w.list[0].day, w.list[w.list.length - 1].day];
    const next = [to[0] + (to[1] === 12 ? 1 : 0), (to[1] % 12) + 1, 1];
    return { from: iso(from), to: iso(next), text: monthYear(from) === monthYear(to) ? monthYear(from) : `${monthYear(from)} – ${monthYear(to)}` };
  };
  const rows = windows.map((w) => {
    const v = w.list.reduce((a, x) => a + x.avg, 0) / w.list.length;
    const dashas = [...new Set(w.list.map((x) => `${P[x.at.m.lord]}–${P[x.at.a.lord]}`))];
    const sky = [...new Set(w.list.flatMap((x) => x.sky.why.filter((/** @type {{ text: string, up: boolean }} */ y) => w.kind === "मिश्रित" || y.up === (w.kind === "दबाव")).map((/** @type {{ text: string, up: boolean }} */ y) => y.text)))].slice(0, 5);
    return { ...span(w), kind: w.kind, months: w.list.length, v: Math.round(v * 100) / 100, dasha: dashas.join(", "), why: [`${dashas.join(" और ")} की अंतर्दशा`, ...sky], ...(w.far ? { far: true } : {}) };
  });
  const now = rows[0] || null;
  // months of relief run together, whatever antardasha they fall in
  /** @type {Run[]} */ const runs = [];
  for (const r of rows) {
    const last = runs[runs.length - 1];
    if (r.kind === "राहत" && last && last.open) (last.to = r.to), (last.months += r.months), (last.sum += r.v * r.months), (last.end = r.text.split(" – ").pop());
    else if (r.kind === "राहत") runs.push({ open: true, from: r.from, to: r.to, months: r.months, sum: r.v * r.months, begin: r.text.split(" – ")[0], end: r.text.split(" – ").pop() });
    else if (last) last.open = false;
  }
  const first = runs.find((r) => r.months >= 4) || runs[0] || null;
  const best = runs.slice().sort((a, b) => a.sum - b.sum)[0] || null;
  const level = burden >= 3 ? 3 : burden >= 1.2 ? 2 : burden >= -0.5 ? 1 : 0;
  const HEAD = ["ऋण के योग हल्के हैं", "ऋण के योग सामान्य हैं", "ऋण के योग उल्लेखनीय हैं", "ऋण के योग प्रबल हैं"];
  const SAY = [
    "जन्म कुंडली में ऋण टिकने के संकेत कम हैं: उधार हो भी तो नियम से चलने पर जल्दी उतर जाता है।",
    "जन्म कुंडली में ऋण के संकेत सामान्य हैं: उधार काम के लिए लिया जाए और समय पर चुकाया जाए तो बोझ नहीं बनता।",
    "जन्म कुंडली में ऋण की ओर झुकाव के संकेत हैं: आय के साथ देनदारियाँ भी बढ़ती हैं, इसलिए चुकाने की लिखित योजना ज़रूरी है।",
    "जन्म कुंडली में ऋण के संकेत प्रबल हैं: यह जीवन का एक बड़ा विषय रह सकता है, और इसे अनुशासन, लिखित योजना और अनुकूल समय के सही उपयोग से ही साधा जाता है।",
  ];
  const nowText = now
    ? now.kind === "दबाव"
      ? `अभी ${now.text} तक का समय ऋण के लिए दबाव वाला है (${now.why.join("; ")})। इस समय नया उधार, दूसरों की ज़मानत और जोखिम वाला निवेश न लें; केवल तय किश्तें निभाएँ।`
      : now.kind === "राहत"
      ? `अभी ${now.text} तक का समय ऋण घटाने के लिए अनुकूल है (${now.why.join("; ")})। इसी समय में सबसे महँगे ऋण का बड़ा भाग चुकाने या उसे सस्ते ब्याज पर बदलने की बात करें।`
      : `अभी ${now.text} तक का समय मिला-जुला है (${now.why.join("; ")})। किश्तें नियम से चलती रहें, पर बड़ा नया उधार न लें।`
    : "";
  const reliefText = first
    ? `ऋण घटाने के लिए सबसे पहला अनुकूल समय ${first.begin} से ${first.end} तक दिखता है${best && best !== first ? `, और सबसे बली समय ${best.begin} से ${best.end} तक` : ""}। यह परंपरा के नियमों से निकला अनुकूल समय है, कोई निश्चित तिथि नहीं: ऋण उतना ही घटेगा जितना उस समय में नियम से चुकाया जाएगा।`
    : `अगले ${years} वर्षों में दशा और गोचर से कोई लंबा, स्पष्ट राहत का समय नहीं दिखता; इसलिए यहाँ समय की प्रतीक्षा नहीं, हर माह की तय किश्त ही रास्ता है।`;
  const lord6 = T.REMEDY[l6];
  return {
    level, head: HEAD[level], say: SAY[level], now: nowText, relief: reliefText,
    signs: signs.sort((/** @type {{ tone: string, t: string, d: string }} */ a, /** @type {{ tone: string, t: string, d: string }} */ b) => (a.tone === "warn" ? 0 : a.tone === "info" ? 1 : 2) - (b.tone === "warn" ? 0 : b.tone === "info" ? 1 : 2)),
    basis: known ? `षष्ठ भाव: ${sign(L.signOf(6))}, स्वामी ${standing(L, l6, { own: false })}; भाव का बल ${s6.score}/100${s6.sav !== null ? `, बिंदु ${s6.sav}` : ""}।` : "जन्म समय ज्ञात न होने से भाव चंद्र से गिने गए हैं; इसलिए ऋण के भाव का फल पक्का नहीं माना जाता, केवल समय (दशा और गोचर) के संकेत लिए गए हैं।",
    rows,
    plan: [
      "अपने सभी ऋण एक पन्ने पर लिखें: किससे, कितना शेष, ब्याज दर और मासिक किश्त। जो लिखा नहीं जाता वह घटता नहीं।",
      "सबसे ऊँचे ब्याज वाला ऋण (क्रेडिट कार्ड, व्यक्तिगत ऋण, साहूकार) सबसे पहले चुकाएँ; बाक़ी पर केवल न्यूनतम किश्त दें।",
      "वेतन या आय आते ही, खर्च से पहले, तय भाग किश्त में जाए: इसे बैंक से अपने आप कटने वाला बना दें।",
      "पुराना ऋण चुकाने के लिए नया ऋण तभी लें जब उसकी ब्याज दर सचमुच कम हो और कुल अवधि न बढ़े।",
      first ? `${first.begin} से ${first.end} के अनुकूल समय में बैंक से ब्याज घटाने, ऋण मिलाने (एकीकरण) या एकमुश्त भुगतान की बात करें।` : "हर छह माह में बैंक से ब्याज दर घटाने या ऋण मिलाने (एकीकरण) की बात करें।",
      "दबाव वाले समय में किसी की ज़मानत न दें, उधार न दें और जल्दी लाभ के वादे वाले निवेश से दूर रहें।",
      "तीन माह के खर्च के बराबर आपात निधि धीरे-धीरे बनाएँ, ताकि अचानक खर्च के लिए फिर उधार न लेना पड़े।",
    ],
    upay: [
      ["ऋणमोचक मंगल स्तोत्र", "मंगलवार को, स्नान के बाद, लाल आसन पर बैठकर पाठ करें। परंपरा में ऋण मुक्ति के लिए यही मुख्य पाठ है; मंगल ऋण का कारक है।"],
      ["मंगलवार का नियम", "परंपरा में मंगलवार को ऋण लेना वर्जित और ऋण चुकाना शुभ माना गया है। चुकाने की पहली किश्त मंगलवार को दें; बुधवार को किसी को उधार न दें।"],
      ["हनुमान चालीसा", "मंगलवार और शनिवार को पाठ; मसूर की दाल या गुड़ का दान अपनी सामर्थ्य से।"],
      ["श्री सूक्त या कनकधारा स्तोत्र", "शुक्रवार को माँ लक्ष्मी के सामने घी का दीपक जलाकर पाठ करें: आय और बरकत के लिए।"],
      [`षष्ठेश ${P[l6]} का उपाय`, `${lord6.day}: “${lord6.simple}” का 108 बार जप और ${lord6.daan.split(",")[0]} का दान। ऋण के भाव का स्वामी शांत हो तो देनदारियों का दबाव घटता है।`],
    ],
    // the first stretch a person can plan by, and the strongest one: the page names them beside "now"
    first: first ? { text: first.begin === first.end ? first.begin : `${first.begin} – ${first.end}`, months: first.months } : null,
    best: best && best !== first ? { text: best.begin === best.end ? best.begin : `${best.begin} – ${best.end}`, months: best.months } : null,
    covered: covered ? monthYear(covered.split("-").map(Number)) : "",
    note: "ये संकेत ज्योतिष की परंपरा के नियमों से निकाले गए हैं और आपकी वास्तविक देनदारी की जानकारी के बिना हैं। उपाय कर्म का विकल्प नहीं हैं: ऋण आय, खर्च और नियम से ही उतरता है। बड़े वित्तीय निर्णय किसी योग्य वित्तीय सलाहकार से पूछकर लें।",
  };
}

module.exports = { rinOf, tone };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./dasha").Antardasha} Antardasha */
/** @typedef {import("./dasha").Mahadasha} Mahadasha */
/** @typedef {import("./dasha").Part} Part */
/** @typedef {import("./dasha").RunningOnOut} RunningOnOut */
/** @typedef {{ chart: Chart, today: number[], known: boolean, lagna: number, by: At, ids: string[], signOf: (h: number) => number, lordOf: (h: number) => string, owns: (id: string) => number[], rank: (id: string) => number, ratio: (id: string) => number | null, disp: (id: string) => string, force: (id: string) => number, inHouse: (h: number) => string[], seers: (h: number) => string[], sav: (h: number) => number, natBenefic: (id: string) => boolean, func: (id: string) => number, yogakarak: string, houseScore: (h: number) => HouseScore, dist: (a: string, b: string) => number, dashaScore: (id: string) => number, run: RunningOnOut, age: number, shad: At | null, strongest: string, weakest: string }} Shape */
/** @typedef {{ version: number, made: { by: string, at: string, asOf: string }, person: { name: string, gender: string }, source: Source, birth: Birth, panchang: string[][], avakhada: string[][], lagna: Lagna, planets: Planet[], charts: Chart2[], vargas?: { cols: string[], rows: ((string | number)[])[], note: string }, summary: { k: string, v: string, d: string }[], keyPoints: unknown[], areas?: Area[], karakas?: { role: string, id: string }[], arudha?: { lagna: number, upapada: number }, houses: House[], housesNote: string, shadbala?: { rows: Row[], note: string }, ashtakavarga: { rows: { id: string, by: number[], sum: number }[], total: number[] }, yogas: Yoga[], doshas: Dosha[], doshasNote: string, dasha: Dasha, sadesati: { rows: string[][], note: string }, gochar: { intro: string, rows: Row2[], notes: Note[] }, analysis: unknown[], remedies: Remedy[], remediesNote: string, favourable: string[][], numerology: { rows: string[][], note: string }, cautions: { title: string, text: string }[] }} Chart */
/** @typedef {{ name: string, pages: string, printed: string, ayanamsa: string, note: string }} Source */
/** @typedef {{ ymd: number[], time: string, place: Place, utc: string, timeKnown: boolean, rows: string[][] }} Birth */
/** @typedef {{ name: string, lat: number, lon: number, zone: string }} Place */
/** @typedef {{ sign: number, deg: string, nak: string, pada: number, lord: string, lon: number }} Lagna */
/** @typedef {{ id: string, sign: number, deg: string, lon: number, nak: string, pada: number, house: number, state: string, dignity: string, retro: boolean, combust: boolean, lords: string, navamsa: number, aspects: number[], chalit?: number, note: string }} Planet */
/** @typedef {{ id: string, title: string, sub: string, lagna: number, at: At, note: string }} Chart2 */
/** @typedef {{ su: number | Planet, mo: number | Planet, ma: number | Planet, me: number | Planet, ju: number | Planet, ve: number | Planet, sa: number | Planet, ra: number | Planet, ke?: number | Planet }} At */
/** @typedef {{ id: string, title: string, houses: number[], value: number }} Area */
/** @typedef {{ n: number, sign: number, lord: string, lordId: string, lordIn: string, has: string, sees: string, sav: number, bala: number | null, rank: number, text: string }} House */
/** @typedef {{ id: string, rupa: number, need: number, ratio: number }} Row */
/** @typedef {{ name: string, kind: string, from: string, basis: string, effect: string, strength?: string }} Yoga */
/** @typedef {{ key: string, name: string, status: string, tone: string, basis: string, detail: string, remedy?: string }} Dosha */
/** @typedef {{ system: string, first: string, balance: number[], birth: number[] }} Dasha */
/** @typedef {{ id: string, graha: string, sign: string, signNo: number, house: string, when: string, spans: string[][], bindu: number | null, sav: number }} Row2 */
/** @typedef {{ id: string, topic: string, title: string, stance: string, side: string, text: string, weight?: number, counts?: boolean }} Note */
/** @typedef {{ id: string, planet: string, why: string, items: string[], mantra: string, ratna: string, japa: string, vedic: string, gayatri: string, stotra: string, day: string, daan: string, vrat: string, uparatna: string, rudraksha: string }} Remedy */
/** @typedef {{ score: number, level: number, lord: string, here: string[], look: string[], sav: number }} HouseScore */
/** @typedef {NonNullable<ReturnType<typeof skyOn>>} SkyOnOut */
/** @typedef {{ day: number[], at: At2, sky: { s: number, why: { text: string, up: boolean }[] }, v: number, avg: number }} ListRow */
/** @typedef {{ m: Mahadasha, a: Part | Antardasha, t: number }} At2 */
/** @typedef {{ open: boolean, from: string, to: string, months: number, sum: number, begin: string, end: string }} Run */

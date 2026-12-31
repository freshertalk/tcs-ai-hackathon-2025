"use strict";
// What one thing on the Kundali page means, in full, when it is pressed (29 Dec 2026, the owner: "pratyek line item ko select
// krne par jo uska matlab ho skta hai usko vistrit se likh ke bataye … sabhi khaano pe click krne par aap us khaana ko vistaar
// se varnit kre aur jaatak ke jeewan pe hone waale prabhav aur usko prabal ya uske bachao ke upay bhi bataye").
//
// Everything here is written by rule from the calculated chart: what the thing is (the tradition's definition), how it stands
// in THIS chart, what that means for the person's life, when it acts, and what strengthens or guards it. No AI and no network,
// so an answer is there at once and is the same every time. `about` names the thing: "graha:ma", "bhava:7", "cell:D9:4",
// "dasha:3-2-5", "yoga:0", "area:dhan" and so on (see KINDS at the foot).
const T = require("./tables");
const D = require("./dasha");
const { GRAHA, BHAVA, RASHI, AVASTHA, KENDRA, TRIKONA, DUSTHANA } = require("./gyan");
const { IN_BHAVA, LORD_HINT } = require("./gyan-bhav");
const { NAK, VARGA, VARGA_VISHAY, YOGA, DOSHA, DOSHA_KEY, GOCHAR, SHABD, KARAK } = require("./gyan-more");
const { lens, standing, strength, joinAnd, dateWords, houseFrom, ord, sign, SHORT, P } = require("./lens");
const { tone: rinTone } = require("./rin");
const { sheet: varshSheet } = require("./varsh");
const { bhavPara, inVarga, names, mahaText, antarText, pratyText, periodScore, carries, subjects, whenFor, GRADE, GRADE_WORD } = require("./phal");

const block = (/** @type {string} */ h, /** @type {string[]} */ p, /** @type {{ li?: string[], rows?: string[][] }} */ more = {}) => ({ h, p: [].concat(p || []).filter(Boolean), ...more });
const stampOf = (/** @type {number[]} */ ymd) => D.stamp(ymd);
const nakIndex = (/** @type {string} */ name) => Math.max(0, T.NAKSHATRAS.indexOf(name));
const LEVEL = ["विशेष ध्यान माँगता है", "मिश्रित है", "संतोषजनक है", "बली है"];
const levelOf = (/** @type {number} */ v) => (v >= 66 ? 3 : v >= 50 ? 2 : v >= 36 ? 1 : 0);
/** @type {Record<string, string>} */ const VARG_SAY = {
  केंद्र: "केंद्र (1, 4, 7, 10) कुंडली के चार स्तंभ हैं: यहाँ के ग्रह सबसे अधिक सक्रिय होकर फल देते हैं।",
  त्रिकोण: "त्रिकोण (1, 5, 9) लक्ष्मी के स्थान हैं: भाग्य, बुद्धि और पुण्य यहीं से आते हैं।",
  दुःस्थान: "दुःस्थान (6, 8, 12) संघर्ष, परिवर्तन और व्यय के भाव हैं: यहाँ का फल परिश्रम और सावधानी के बाद मिलता है।",
  उपचय: "उपचय (3, 6, 10, 11) बढ़ने वाले भाव हैं: यहाँ का फल आयु और प्रयास के साथ बढ़ता जाता है, और पाप ग्रह भी यहाँ अच्छा फल देते हैं।",
};

/** What to do for a graha: its mantra, day, gifts and the conduct that is its real remedy. */
function upayOf(/** @type {Shape} */ L, /** @type {string} */ id) {
  const R = T.REMEDY[id];
  const own = (L.chart.remedies || []).find((/** @type {WithReadingRemedy} */ r) => r.id === id)?.ratna;
  return [
    `${R.day} को “${R.simple}” का 108 बार जप करें (देवता: ${R.deity})।`,
    `दान: ${R.daan}; ${R.day} को, अपनी सामर्थ्य के अनुसार।`,
    `पाठ: ${R.stotra}।`,
    ...GRAHA[id].aacharan,
    own ? `रत्न (${own}) केवल किसी योग्य ज्योतिषी से पूछकर ही पहनें; उससे पहले ${R.uparatna} या ${R.rudraksha} रुद्राक्ष जैसे सौम्य विकल्प देखें।` : "इस ग्रह का रत्न इस कुंडली में बिना परामर्श के न पहनें: जप, दान और आचरण ही इसके सुरक्षित उपाय हैं।",
  ];
}
/** The periods of one graha: its mahadasha, and its antardashas in the years just ahead. */
function periodsOf(/** @type {Shape} */ L, /** @type {string} */ id) {
  const now = stampOf(L.today);
  /** @type {string[]} */ const out = [];
  const m = L.run.list.find((/** @type {Mahadasha} */ x) => x.lord === id);
  if (m) out.push(`${P[id]} की महादशा: ${dateWords(m.from)} से ${dateWords(m.to)}${stampOf(m.to) <= now ? " (बीत चुकी)" : stampOf(m.from) <= now ? " (अभी चल रही है)" : ""}।`);
  /** @type {string[]} */ const near = [];
  for (const x of L.run.list) for (const a of D.antardashas(x)) if (a.lord === id && stampOf(a.to) > now && near.length < 3 && stampOf(a.to) > stampOf(L.chart.birth.ymd)) near.push(`${P[x.lord]}–${P[id]} (${dateWords(a.from)} से ${dateWords(a.to)}): ${GRADE_WORD[GRADE(periodScore(L, [x.lord, id]))]}`);
  if (near.length) out.push(`आने वाली अंतर्दशाएँ: ${near.join("; ")}।`);
  return out;
}

/* ------------------------------------------------------------------ a graha */
/** @param {Shape} L @param {string} id @param {{ h: string, p: string[] }} [lead] */
function grahaX(L, id, lead) {
  const p = L.by[id];
  const g = GRAHA[id];
  const seven = T.SEVEN.includes(id);
  const f = L.force(id);
  const nk = NAK[nakIndex(p.nak)];
  const own = seven ? L.owns(id) : [];
  const sh = L.shad && L.shad[id];
  const d9 = (L.chart.charts || []).find((/** @type {WithReadingChart} */ c) => c.id === "D9");
  const aspects = p.aspects || [];
  /** @type {BlockOut[]} */ const blocks = [];
  if (lead) blocks.push(lead);
  blocks.push(block("यह ग्रह क्या है", [`${P[id]}: ${g.tatva}। ${g.swabhav}`, `यह इन विषयों का कारक है: ${g.karak}। शरीर में: ${g.sharir}।`]));
  blocks.push(
    block("आपकी कुंडली में", [
      `${standing(L, id)} है${p.deg ? `, ${p.deg} पर` : ""}। ${P[id]} ${AVASTHA[p.dignity] || "अपनी राशि के स्वामी के अनुसार फल देता है"}।`,
      p.nak ? `नक्षत्र ${p.nak}${p.pada ? ` (चरण ${p.pada})` : ""}: देवता ${nk[0]}, प्रतीक ${nk[1]}। ${nk[2]}` : "",
      p.retro && seven ? "वक्री होने से यह ग्रह अपने विषयों को भीतर की ओर मोड़ता है: फल देर से पर गहरा मिलता है, और पुराने अधूरे काम लौटकर पूरे होने को आते हैं।" : "",
      p.combust ? "अस्त (सूर्य के बहुत निकट) होने से इसके विषय सूर्य के प्रभाव में दब जाते हैं; इसका पूरा फल इसकी अपनी दशा में, प्रयास के बाद मिलता है।" : "",
    ]),
  );
  if (L.known) {
    blocks.push(block(`${ord(p.house)} भाव में ${P[id]} का फल`, [IN_BHAVA[id][p.house - 1], `यह भाव ${BHAVA[p.house - 1].vishay} का है, इसलिए ${P[id]} के गुण इन्हीं विषयों में सबसे पहले दिखते हैं।`]));
    blocks.push(
      block(
        "स्वामित्व: यह ग्रह किन भावों को चलाता है",
        seven
          ? [
              ...own.map((/** @type {number} */ h) => `${ord(h)} भाव (${SHORT[h - 1]}) का स्वामी होकर ${ord(p.house)} भाव में बैठा है: इससे ${ord(h)} भाव ${LORD_HINT[p.house - 1]}।`),
              own.includes(1)
                ? "यह लग्नेश है: कुंडली का सबसे महत्वपूर्ण ग्रह, जो जहाँ बैठे उस भाव से जातक को जोड़ता है और सदा जातक के पक्ष में काम करता है। इसे बली रखना पूरी कुंडली को बल देता है।"
                : id === L.yogakarak
                ? "यह इस लग्न का योगकारक है (केंद्र और त्रिकोण दोनों का स्वामी): अपनी दशा में पद, प्रतिष्ठा और प्रगति देने में सबसे सक्षम ग्रह।"
                : L.func(id) > 0
                ? "लग्न से यह त्रिकोण का स्वामी है, इसलिए इस कुंडली के लिए शुभ फल देने वाला ग्रह है।"
                : L.func(id) < 0
                ? "लग्न से यह कठिन भावों का स्वामी है, इसलिए इसकी दशा में सावधानी चाहिए; इसके उपाय (जप, दान, आचरण) उपयोगी हैं।"
                : "लग्न से यह सम फल देने वाला ग्रह है: फल इसकी स्थिति, बल और दशा से तय होता है।",
            ]
          : [`${P[id]} छाया ग्रह है और इसकी अपनी राशि नहीं होती: यह जिस राशि में बैठा है उसके स्वामी ${P[L.disp(id)]} की तरह, और जिन ग्रहों के साथ है उनकी तरह फल देता है। ${standing(L, L.disp(id))} है, इसलिए ${P[id]} का फल भी उसी दिशा में जाता है।`],
      ),
    );
    if (aspects.length) {
      blocks.push(
        block("दृष्टि: यह ग्रह कहाँ देख रहा है", [
          `${P[id]} की दृष्टि ${joinAnd(aspects.map((/** @type {number} */ h) => `${ord(h)}`))} भाव पर है, यानी ${subjects(aspects)} पर।`,
          L.natBenefic(id) ? "शुभ ग्रह की दृष्टि जिस भाव पर पड़ती है उसकी रक्षा और वृद्धि करती है।" : "पाप ग्रह की दृष्टि जिस भाव पर पड़ती है वहाँ परिश्रम, अनुशासन और सावधानी माँगती है; पर अपने ही भाव पर पड़े तो उसे बल देती है।",
          L.seers(p.house).filter((/** @type {string} */ x) => x !== id).length ? `इस ग्रह के भाव पर ${names(L.seers(p.house).filter((/** @type {string} */ x) => x !== id))} की दृष्टि है, जो इसके फल में अपना रंग मिलाती है।` : "",
        ]),
      );
    }
  }
  blocks.push(
    block("बल", [
      sh ? `षड्बल ${sh.rupa} रूप है और आवश्यकता ${sh.need} रूप: यानी आवश्यकता का ${sh.ratio} गुना। 1 से ऊपर का अर्थ है कि ग्रह अपना फल देने में समर्थ है; 1 से नीचे हो तो उसके विषयों में अधिक प्रयास और उपाय चाहिए।` : "",
      `कुल मिलाकर ${P[id]} ${strength(L, id)} है।`,
      d9 && d9.at[id] ? `नवांश में ${P[id]} ${sign(d9.at[id])} में है${d9.at[id] === p.sign ? " (वर्गोत्तम: लग्न और नवांश में एक ही राशि, इसलिए बहुत बली)" : inVarga(id, d9.at[id])}। नवांश ग्रह का भीतरी, वास्तविक बल बताता है।` : "",
    ]),
  );
  blocks.push(block("जीवन पर प्रभाव", [f >= 0.6 ? `बली होने से: ${g.bali}` : f >= 0.42 ? `मध्यम बल से: ${g.bali.replace(/।$/, "")}, पर यह फल प्रयास और अनुकूल दशा के साथ मिलता है। कमज़ोर समय में: ${g.nirbal}` : `निर्बल होने से: ${g.nirbal} बल बढ़ाने पर: ${g.bali}`]));
  const when = periodsOf(L, id);
  if (when.length) blocks.push(block("कब फल देगा", [`हर ग्रह अपना मुख्य फल अपनी महादशा और अंतर्दशा में देता है। ${when.join(" ")}`]));
  blocks.push(block(f >= 0.6 ? "इसे प्रबल बनाए रखने के उपाय" : "इसे बल देने और बचाव के उपाय", [], { li: upayOf(L, id) }));
  return { title: P[id], sub: [p.sign ? `${sign(p.sign)} राशि` : "", p.deg, p.nak ? `${p.nak}${p.pada ? ` चरण ${p.pada}` : ""}` : "", L.known ? `${ord(p.house)} भाव` : ""].filter(Boolean).join(" · "), blocks };
}

/* ------------------------------------------------------------------ a house of the birth chart */
/** @param {Shape} L @param {number} n @param {string} [title] */
function bhavaX(L, n, title) {
  const b = BHAVA[n - 1];
  const s = L.houseScore(n);
  const lord = L.lordOf(n);
  const here = L.inHouse(n);
  const bad = here.filter((/** @type {string} */ id) => !L.natBenefic(id));
  const varg = Object.keys(VARG_SAY).filter((k) => b.varg.includes(k));
  const blocks = [
    block("यह भाव क्या दिखाता है", [`${b.naam}: ${b.vishay}।`, ...varg.map((k) => VARG_SAY[k])]),
    block("आपकी कुंडली में", [bhavPara(L, n)]),
    block("भाव का बल", [`इस भाव का बल ${s.score}/100 है: यह ${LEVEL[s.level]}। यह अंक चार बातों से बना है: भाव के स्वामी ${P[lord]} का बल, स्वामी किस भाव में बैठा है, इस भाव में बैठे और इसे देखने वाले ग्रह, और सर्वाष्टकवर्ग के बिंदु${s.sav !== null ? ` (${s.sav}; औसत 28)` : ""}। यह एक ही कुंडली के भीतर की तुलना है, सफलता की संभावना नहीं।`]),
    block("जातक के जीवन पर प्रभाव", [s.level >= 2 ? `भाव ${s.level === 3 ? "बली" : "संतोषजनक बल का"} होने से ${b.bali} के योग हैं।` : `भाव कमज़ोर पड़ने पर ${b.nirbal} जैसी स्थिति बन सकती है। इसे बल देने पर यही भाव ${b.bali} देता है।`, here.length ? `यहाँ बैठे ${names(here)} इस भाव के विषयों को सीधे चलाते हैं; इनकी दशा में ये विषय सबसे अधिक सक्रिय होंगे।` : `भाव खाली है: खाली भाव कमज़ोर नहीं होता, उसका फल उसके स्वामी ${P[lord]} की स्थिति और दशा से आता है।`]),
    block("कब सक्रिय होगा", [whenFor(L, [lord, ...here], [n])]),
    block(s.level >= 2 ? "इस भाव को प्रबल बनाए रखने के उपाय" : "इस भाव को बल देने और बचाव के उपाय", [`इस भाव का स्वामी ${P[lord]} है, इसलिए पहला उपाय ${P[lord]} को साधना है${bad.length ? `; यहाँ बैठे ${names(bad)} की शांति दूसरा` : ""}।`], { li: [...upayOf(L, lord).slice(0, 5), ...bad.filter((/** @type {string} */ id) => id !== lord).flatMap((/** @type {string} */ id) => upayOf(L, id).slice(0, 2))] }),
  ];
  return { title: title || `${ord(n)} भाव`, sub: `${b.naam} · ${sign(L.signOf(n))} राशि · बल ${s.score}/100`, blocks };
}

/* ------------------------------------------------------------------ a divisional chart, and one house of one */
const vargaKey = (/** @type {string} */ id) => (id === "moon" ? "MOON" : id);
const SIX = ["D1", "moon", "D9", "D10", "D2", "D7"];
function chartX(/** @type {Shape} */ L, /** @type {string} */ id) {
  const ch = (L.chart.charts || []).find((/** @type {WithReadingChart} */ c) => c.id === id);
  const V = VARGA[vargaKey(id)];
  if (!ch || !V) return null;
  const seven = T.SEVEN.filter((k) => ch.at[k]);
  const good = seven.filter((k) => T.EXALT[k][0] === ch.at[k] || T.OWN[k].includes(ch.at[k]));
  const low = seven.filter((k) => houseFrom(ch.at[k], T.EXALT[k][0]) === 7);
  const d1 = (L.chart.charts || []).find((/** @type {WithReadingChart} */ c) => c.id === "D1");
  const same = id === "D9" && d1 ? L.ids.filter((/** @type {string} */ k) => ch.at[k] && ch.at[k] === d1.at[k]) : [];
  const kendra = L.ids.filter((/** @type {string} */ k) => ch.at[k] && KENDRA.includes(houseFrom(ch.at[k], ch.lagna)));
  const blocks = [
    block("यह कुंडली क्या है", [V.kya]),
    block("इसे कब देखें", [V.kab]),
    block("इसे कैसे पढ़ें", [V.kaise]),
    block("आपकी इस कुंडली में", [
      `${V.naam} का लग्न ${sign(ch.lagna)} है (${RASHI[ch.lagna - 1].tatva} तत्व, ${RASHI[ch.lagna - 1].guna} राशि); इसका स्वामी ${P[T.LORD_OF[ch.lagna - 1]]} इसी कुंडली में ${ord(houseFrom(ch.at[T.LORD_OF[ch.lagna - 1]], ch.lagna))} भाव में है।`,
      good.length ? `${names(good)} यहाँ अपनी या उच्च राशि में ${good.length > 1 ? "हैं" : "है"}: ${VARGA_VISHAY[vargaKey(id)]} के विषय में ${good.length > 1 ? "ये ग्रह" : "यह ग्रह"} सहज और बली फल ${good.length > 1 ? "देते हैं" : "देता है"}।` : "",
      low.length ? `${names(low)} यहाँ नीच राशि में ${low.length > 1 ? "हैं" : "है"}: ${VARGA_VISHAY[vargaKey(id)]} के विषय में ${low.length > 1 ? "इनके" : "इसके"} उपाय उपयोगी रहेंगे।` : "",
      same.length ? `वर्गोत्तम ग्रह (लग्न कुंडली और नवांश में एक ही राशि): ${names(same)}। ये ग्रह अपना फल पूरे बल से देते हैं।` : "",
      kendra.length ? `केंद्र (1, 4, 7, 10) में ${names(kendra)} ${kendra.length > 1 ? "हैं" : "है"}: इस कुंडली के विषय में सबसे सक्रिय ग्रह यही ${kendra.length > 1 ? "हैं" : "है"}।` : "",
      "किसी भी खाने को दबाएँ: उस भाव का अर्थ, वहाँ बैठे ग्रहों का फल और उपाय खुल जाएँगे।",
    ]),
    block("छहों कुंडलियों में अंतर: किसे कब देखें", ["लग्न कुंडली पूरे जीवन का मूल नक्शा है; बाक़ी कुंडलियाँ उसी के एक-एक विषय को बड़ा करके दिखाती हैं। किसी वर्ग कुंडली का फल तभी पूरा मिलता है जब लग्न कुंडली भी उसका समर्थन करे।"], {
      rows: SIX.map((k) => [VARGA[vargaKey(k)].naam, `${VARGA_VISHAY[vargaKey(k)]}: ${VARGA[vargaKey(k)].kab}`]),
    }),
  ];
  return { title: V.naam, sub: `लग्न ${sign(ch.lagna)} · विषय: ${VARGA_VISHAY[vargaKey(id)]}`, blocks };
}
/** @returns {{ title: string, sub: string, blocks: BlockOut[] } | null} */
function cellX(/** @type {Shape} */ L, /** @type {string} */ id, /** @type {number} */ h) {
  const ch = (L.chart.charts || []).find((/** @type {WithReadingChart} */ c) => c.id === id);
  const V = VARGA[vargaKey(id)];
  if (!ch || !V || !(h >= 1 && h <= 12)) return null;
  if (id === "D1" && L.known) {
    const x = bhavaX(L, h, `लग्न कुंडली · ${ord(h)} भाव`);
    x.blocks.push(block("यह कुंडली कब देखें", [V.kab]));
    return x;
  }
  const s = ((ch.lagna - 1 + h - 1) % 12) + 1;
  const here = L.ids.filter((/** @type {string} */ k) => ch.at[k] === s);
  const lord = T.LORD_OF[s - 1];
  const lordAt = ch.at[lord] ? houseFrom(ch.at[lord], ch.lagna) : null;
  const what = VARGA_VISHAY[vargaKey(id)];
  const b = BHAVA[h - 1];
  const good = here.filter((/** @type {string} */ k) => L.natBenefic(k)).length - here.filter((/** @type {string} */ k) => !L.natBenefic(k)).length;
  const seat = lordAt === null ? 0 : KENDRA.includes(lordAt) || TRIKONA.includes(lordAt) ? 1 : DUSTHANA.includes(lordAt) ? -1 : 0;
  const dig = ch.at[lord] && T.EXALT[lord] ? (T.EXALT[lord][0] === ch.at[lord] || T.OWN[lord].includes(ch.at[lord]) ? 1 : houseFrom(ch.at[lord], T.EXALT[lord][0]) === 7 ? -1 : 0) : 0;
  const total = seat + dig + Math.sign(good) + ([3, 6, 11].includes(h) && good < 0 ? 1 : 0);
  const lv = total >= 2 ? 2 : total >= 0 ? 1 : 0;
  const bad = here.filter((/** @type {string} */ k) => !L.natBenefic(k));
  const blocks = [
    block("यह खाना क्या दिखाता है", [
      id === "moon"
        ? `चंद्र कुंडली में भाव जन्म की चंद्र राशि से गिने जाते हैं: यह जीवन को मन की दृष्टि से दिखाती है, और गोचर (ग्रहों की आज की चाल) इसी से देखा जाता है। चंद्र से ${ord(h)} भाव: ${b.vishay}।`
        : `${V.naam} ${what} की कुंडली है। इसमें ${ord(h)} भाव उसी विषय के भीतर इन बातों को दिखाता है: ${b.vishay}।`,
    ]),
    block("आपकी कुंडली के इस खाने में", [
      `यहाँ ${sign(s)} राशि है (${RASHI[s - 1].tatva} तत्व, ${RASHI[s - 1].guna})। इसका स्वामी ${P[lord]} इसी कुंडली में ${lordAt ? `${ord(lordAt)} भाव में, ${sign(ch.at[lord])} राशि में है${inVarga(lord, ch.at[lord])}` : "है"}।`,
      seat > 0 ? "स्वामी केंद्र या त्रिकोण में है, इसलिए इस खाने के विषय को सहारा और बल मिलता है।" : seat < 0 ? "स्वामी छठे, आठवें या बारहवें भाव में है, इसलिए इस खाने के विषय में प्रयास, धैर्य और उपाय चाहिए।" : "स्वामी सामान्य स्थान पर है: फल उसकी दशा और बल के अनुसार मिलेगा।",
      ...here.map((/** @type {string} */ k) => `${P[k]}${inVarga(k, s)}${id === "D9" && L.by[k].sign === s ? " (वर्गोत्तम)" : ""}: ${IN_BHAVA[k][h - 1]}`),
      here.length ? "" : "इस खाने में कोई ग्रह नहीं है। खाली खाना कमज़ोर नहीं होता: उसका फल उसके स्वामी की स्थिति से आता है।",
    ]),
    block("जातक के जीवन पर प्रभाव", [
      [
        `${what} के विषय में इस खाने की बातें (${b.vishay}) ध्यान माँगती हैं: ${b.nirbal} जैसी स्थिति बन सकती है। नीचे दिए उपाय और अनुकूल दशा इसे सँभाल देते हैं।`,
        `${what} के विषय में इस खाने का फल मिला-जुला है: अनुकूल दशा में ${b.bali}, और कमज़ोर समय में धैर्य की ज़रूरत।`,
        `${what} के विषय में यह खाना बली है: ${b.bali} के योग सहज बनते हैं।`,
      ][lv],
      id === "D1" ? "" : "ध्यान रहे: वर्ग कुंडली अकेले निर्णय नहीं देती। जो बात लग्न कुंडली और इस कुंडली दोनों में दिखे, वही पक्का फल देती है।",
    ]),
    block(lv === 2 ? "इसे प्रबल बनाए रखने के उपाय" : "इसे बल देने और बचाव के उपाय", [`इस खाने का स्वामी ${P[lord]} है${bad.length ? ` और यहाँ ${names(bad)} बैठे हैं` : ""}; इसलिए:`], { li: [...upayOf(L, lord).slice(0, 4), ...bad.filter((/** @type {string} */ k) => k !== lord).flatMap((/** @type {string} */ k) => upayOf(L, k).slice(0, 2))] }),
    block("यह कुंडली कब देखें", [V.kab]),
  ];
  return { title: `${V.naam} · ${ord(h)} भाव`, sub: `${sign(s)} राशि · ${here.length ? names(here) : "कोई ग्रह नहीं"}`, blocks };
}
/** A row of the table of sixteen vargas. */
function vargaX(/** @type {Shape} */ L, /** @type {number} */ i) {
  const v = L.chart.vargas;
  const row = v && v.rows[i];
  if (!row) return null;
  const key = String(row[0]).split(" ")[0];
  const V = VARGA[key] || VARGA[vargaKey(key)];
  if (!V) return null;
  const cells = v.cols.map((/** @type {string} */ c, /** @type {number} */ k) => [c, sign(row[k + 1])]);
  return {
    title: V.naam,
    sub: `विषय: ${VARGA_VISHAY[key] || ""}`,
    blocks: [block("यह वर्ग क्या है", [V.kya]), block("इसे कब देखें", [V.kab]), block("इसे कैसे पढ़ें", [V.kaise]), block("आपकी कुंडली में", ["इस वर्ग में लग्न और हर ग्रह इन राशियों में हैं:"], { rows: cells }), block("सोलह वर्ग क्यों", ["पाराशरी ज्योतिष में एक ग्रह का बल सोलह वर्गों में उसकी स्थिति से तौला जाता है। जो ग्रह अधिक वर्गों में अपनी, मित्र या उच्च राशि में हो, उसका फल उतना ही पक्का होता है। जन्म समय में कुछ मिनट का अंतर सूक्ष्म वर्गों (D16 से आगे) को बदल देता है, इसलिए उनका फल तभी देखें जब जन्म समय पक्का हो।"])],
  };
}

/* ------------------------------------------------------------------ periods */
/** @param {Shape} L @param {number} mi @param {number} [ai] @param {number} [pi] */
function dashaX(L, mi, ai, pi) {
  const m = L.run.list[mi];
  if (!m) return null;
  const now = stampOf(L.today);
  const live = (/** @type {Shape2} */ r) => stampOf(r.from) <= now && now < stampOf(r.to);
  const past = (/** @type {Shape2} */ r) => stampOf(r.to) <= now;
  const tag = (/** @type {Shape2} */ r) => (live(r) ? " · अभी चल रही है" : past(r) ? " · बीत चुकी" : "");
  const ads = D.antardashas(m).filter((a) => stampOf(a.to) > stampOf(L.chart.birth.ymd));
  if (ai === undefined) {
    const t = mahaText(L, m);
    return {
      title: `${P[m.lord]} की महादशा`,
      sub: `${dateWords(m.from)} से ${dateWords(m.to)}${tag(m)}`,
      blocks: [
        block("महादशा क्या है", ["विंशोत्तरी दशा में जीवन के 120 वर्ष नौ ग्रहों में बँटे हैं। जिस ग्रह की महादशा चल रही हो, उन वर्षों में जीवन का मुख्य स्वर वही ग्रह तय करता है: वह जिन भावों का स्वामी है और जहाँ बैठा है, वही विषय सामने आते हैं।"]),
        block("इस महादशा का फल", t),
        block("इस दशा के स्वामी की स्थिति", [IN_BHAVA[m.lord][L.by[m.lord].house - 1], `${P[m.lord]} ${AVASTHA[L.by[m.lord].dignity] || "अपनी राशि के स्वामी के अनुसार फल देता है"}।`]),
        block("इसकी अंतर्दशाएँ", ["हर अंतर्दशा पर दबाएँ तो उसका पूरा फल खुलेगा।"], { rows: ads.map((a) => [`${P[m.lord]}–${P[a.lord]} (${dateWords(a.from)} – ${dateWords(a.to)})${live(a) ? " · अभी" : ""}`, GRADE_WORD[GRADE(periodScore(L, [m.lord, a.lord]))]]) }),
        block("इस दशा में क्या करें", [], { li: upayOf(L, m.lord).slice(0, 6) }),
      ],
    };
  }
  const a = D.antardashas(m)[ai];
  if (!a) return null;
  const pds = D.pratyantars(a);
  if (pi === undefined) {
    const c = carries(L, a.lord);
    const hs = [...new Set([...c.own, ...c.viaOwn, c.seat])];
    return {
      title: `${P[m.lord]}–${P[a.lord]} की अंतर्दशा`,
      sub: `${dateWords(a.from)} से ${dateWords(a.to)}${tag(a)}`,
      blocks: [
        block("अंतर्दशा क्या है", [`महादशा के भीतर नौ ग्रहों की बारी-बारी से अंतर्दशा आती है। महादशा का स्वामी (${P[m.lord]}) दिशा तय करता है और अंतर्दशा का स्वामी (${P[a.lord]}) यह कि उस दिशा में अभी कौन-से विषय और कैसा फल आएगा।`]),
        block("इस अंतर्दशा का फल", [antarText(L, m, a)]),
        block("इस समय सक्रिय होने वाले भाव", [], { rows: hs.map((h) => [`${ord(h)} भाव`, BHAVA[h - 1].vishay]) }),
        block("इसके प्रत्यंतर", ["हर प्रत्यंतर पर दबाएँ तो उन दिनों का फल खुलेगा।"], { rows: pds.map((p) => [`${P[p.lord]} (${dateWords(p.from)} – ${dateWords(p.to)})${live(p) ? " · अभी" : ""}`, GRADE_WORD[GRADE(periodScore(L, [m.lord, a.lord, p.lord]))]]) }),
        block("इस अंतर्दशा में क्या करें", [], { li: upayOf(L, a.lord).slice(0, 6) }),
      ],
    };
  }
  const p = pds[pi];
  if (!p) return null;
  const c = carries(L, p.lord);
  const hs = [...new Set([...c.own, ...c.viaOwn, c.seat])];
  return {
    title: `${P[m.lord]}–${P[a.lord]}–${P[p.lord]} का प्रत्यंतर`,
    sub: `${dateWords(p.from)} से ${dateWords(p.to)}${live(p) ? " · अभी चल रहा है" : past(p) ? " · बीत चुका" : ""}`,
    blocks: [
      block("प्रत्यंतर क्या है", ["अंतर्दशा के भीतर का छोटा भाग, कुछ सप्ताहों से कुछ महीनों का। इससे पता चलता है कि अंतर्दशा का फल किन दिनों में सबसे अधिक दिखेगा।"]),
      block("इन दिनों का फल", [pratyText(L, m, a, p), IN_BHAVA[p.lord][L.by[p.lord].house - 1]]),
      block("इन दिनों में सक्रिय भाव", [], { rows: hs.map((h) => [`${ord(h)} भाव`, BHAVA[h - 1].vishay]) }),
      block("इन दिनों में क्या करें", [], { li: [...GRAHA[p.lord].aacharan, `${T.REMEDY[p.lord].day} को “${T.REMEDY[p.lord].simple}” का जप करें।`] }),
    ],
  };
}

/* ------------------------------------------------------------------ yogas, doshas, transits */
function yogaX(/** @type {Shape} */ L, /** @type {number} */ i) {
  const y = (L.chart.yogas || [])[i];
  if (!y) return null;
  const known = YOGA.find(([k]) => y.name.includes(k));
  const made = L.ids.filter((/** @type {string} */ id) => String(y.basis || "").includes(P[id]) || String(y.name).includes(P[id]));
  /** @type {Record<string, string>} */ const STR = { प्रबल: "प्रबल: बनाने वाले ग्रह बली हैं, इसलिए योग अपना फल स्पष्ट रूप से देता है।", मध्यम: "मध्यम: योग बना है, पर फल बनाने वाले ग्रहों की दशा और प्रयास के साथ मिलता है।", क्षीण: "क्षीण: योग बना तो है, पर बनाने वाले ग्रह निर्बल हैं; उनके उपाय से ही फल जागता है।" };
  return {
    title: y.name,
    sub: [y.kind, y.strength].filter(Boolean).join(" · "),
    blocks: [
      block("यह योग क्या है", [known ? known[1] : "", "योग का अर्थ है ग्रहों का ऐसा विशेष मेल जो जीवन में कोई निश्चित प्रवृत्ति बनाता है।"]),
      block("आपकी कुंडली में कैसे बना", [y.basis ? `${String(y.basis).replace(/[।.]$/, "")}।` : "", ...made.slice(0, 3).map((/** @type {string} */ id) => `${standing(L, id)} है और ${strength(L, id)} है।`)]),
      block("इसका फल", [y.effect, known ? known[2] : "", ...[].concat(y.detail || []).filter((t) => !known || (t !== known[1] && t !== known[2]))]),
      block("योग कितना बली है", [STR[y.strength] || "", y.kind === "अशुभ" ? "यह योग सावधानी का संकेत है, कोई निर्णय नहीं: नीचे दिए उपाय और सही आचरण इसे सँभाल लेते हैं।" : y.kind === "मिश्रित" || y.kind === "मिश्र" ? "यह योग मिला-जुला फल देता है: उसका अच्छा पक्ष अनुशासन से जागता है।" : ""]),
      block("कब फल देगा", [y.when]),
      block("क्या करें", [y.do], made.length ? { li: upayOf(L, made[0]).slice(0, 4) } : {}),
    ],
  };
}
function doshaX(/** @type {Shape} */ L, /** @type {number} */ i) {
  const d = (L.chart.doshas || [])[i];
  if (!d) return null;
  const g = DOSHA[DOSHA_KEY[d.key] || d.key];
  const absent = /नहीं/.test(d.status);
  return {
    title: d.name,
    sub: d.status,
    blocks: [
      block("यह दोष क्या है", [g ? g.kya : ""]),
      block("आपकी कुंडली में", [`स्थिति: ${d.status}। ${d.basis || ""}`, absent ? "यह दोष इस कुंडली में नहीं है, इसलिए इसके लिए कोई उपाय आवश्यक नहीं।" : /शमित|भंग/.test(d.status) ? "दोष बनता है, पर कुंडली में ही उसका शमन (भंग) भी मौजूद है: इसलिए उसका प्रभाव बहुत घट जाता है।" : ""]),
      block("सच और भ्रम", [g ? g.sach : "", ...[].concat(d.detail || []).filter((t) => !g || t !== g.sach)]),
      ...(absent ? [] : [block("उपाय", [d.remedy], { li: g ? [g.upay] : [] })]),
      block("ध्यान रखें", ["दोष डरने की चीज़ नहीं, ध्यान देने की दिशा है। कोई भी दोष अकेला जीवन का निर्णय नहीं करता: पूरी कुंडली, चल रही दशा और व्यक्ति का आचरण मिलकर फल देते हैं।"]),
    ],
  };
}
function gocharX(/** @type {Shape} */ L, /** @type {number} */ i) {
  const r = (L.chart.gochar?.rows || [])[i];
  if (!r) return null;
  const moon = L.by.mo ? houseFrom(r.signNo, L.by.mo.sign) : null;
  const lag = L.known ? houseFrom(r.signNo, L.lagna) : null;
  const rule = moon && GOCHAR[r.id] ? GOCHAR[r.id][moon - 1] : null;
  return {
    title: `${r.graha} का ${r.sign} राशि में गोचर`,
    sub: r.when,
    blocks: [
      block("गोचर क्या है", ["गोचर ग्रहों की आज की चाल है। जन्म कुंडली बताती है कि जीवन में क्या संभव है, दशा बताती है कब, और गोचर उस समय को जगाता या रोकता है। गोचर जन्म के चंद्र से गिना जाता है, और लग्न से यह देखा जाता है कि जीवन का कौन-सा क्षेत्र सक्रिय होगा। शनि, गुरु और राहु-केतु धीरे चलते हैं, इसलिए इन्हीं के गोचर का फल सबसे स्पष्ट दिखता है।"]),
      block("आप पर प्रभाव", [r.effect, moon ? `यह गोचर आपकी चंद्र राशि से ${ord(moon)} स्थान पर${lag ? ` और लग्न से ${ord(lag)} भाव (${SHORT[lag - 1]}) में` : ""} है।` : ""]),
      block("अष्टकवर्ग से बल", [typeof r.bindu === "number" ? `इस राशि में ${r.graha} के अपने ${r.bindu} बिंदु हैं (8 में से): 4 या अधिक हों तो गोचर सहज फल देता है, 3 या कम हों तो वही गोचर भारी लगता है।` : "", typeof r.sav === "number" ? `राशि के कुल बिंदु (सर्वाष्टकवर्ग) ${r.sav} हैं; 28 औसत है, 30 से ऊपर बली।` : ""]),
      block("इस समय क्या करें", [rule && rule[0] ? "यह गोचर अनुकूल है: रुके काम, नए प्रयास और बड़े निर्णय इसी अवधि में रखें।" : "यह गोचर परिश्रम और धैर्य का है: तय काम निभाएँ, बड़े जोखिम टालें और स्वास्थ्य तथा नियम पर ध्यान दें।"], { li: upayOf(L, r.id).slice(0, 4) }),
    ],
  };
}
function sadeX(/** @type {Shape} */ L, /** @type {number} */ i) {
  /** @type {Partial<NonNullable<typeof L.chart.sadesati>>} */ const s = L.chart.sadesati || {};
  const r = (s.rows || [])[i];
  if (!r) return null;
  const dhaiya = /ढैया/.test(r[0]);
  return {
    title: r[0],
    sub: [r[1], r[2]].filter(Boolean).join(" · "),
    blocks: [
      block("यह क्या है", [
        dhaiya
          ? "ढैया शनि का ढाई वर्ष का गोचर है, जब शनि जन्म की चंद्र राशि से चौथी (चतुर्थ ढैया, जिसे कंटक शनि भी कहते हैं) या आठवीं (अष्टम ढैया) राशि में चलता है। चतुर्थ ढैया घर, माता, वाहन और मन की शांति पर और अष्टम ढैया स्वास्थ्य, अचानक खर्च और रुकावटों पर ध्यान माँगती है।"
          : "साढ़े साती शनि का साढ़े सात वर्ष का गोचर है, जब शनि जन्म की चंद्र राशि से बारहवीं, पहली और दूसरी राशि में चलता है। यह तीन चरणों में आती है, हर चरण लगभग ढाई वर्ष का।",
        dhaiya ? "" : "पहला चरण (चंद्र से बारहवें): खर्च, स्थान परिवर्तन और नींद पर असर। दूसरा चरण (चंद्र पर): मन और ज़िम्मेदारियों पर सबसे अधिक दबाव। तीसरा चरण (चंद्र से दूसरे): धन, परिवार और वाणी पर ध्यान; इसके बाद राहत मिलती है।",
      ]),
      block("आपकी कुंडली में", [s.text, s.note]),
      block("सच और भ्रम", ["साढ़े साती और ढैया दंड नहीं हैं। शनि अनुशासन का ग्रह है: इस समय में जो काम नियम, परिश्रम और ईमानदारी से किया जाता है वह टिकाऊ फल देता है, और जो जल्दबाज़ी या छल से किया जाता है वह रुकता है। जिनकी कुंडली में शनि बली या शुभ भावों का स्वामी हो, उन्हें इसी समय में बड़ी उन्नति भी मिलती है।"]),
      block("इस समय के उपाय", [], { li: upayOf(L, "sa").slice(0, 6) }),
    ],
  };
}

/* ------------------------------------------------------------------ the summary tiles, the rows of facts, the sides of life */
/** @param {Shape} L @param {string} k @param {string} v @param {string} [d] */
function rowX(L, k, v, d) {
  const what = SHABD[k];
  const blocks = [block("यह क्या है", [what || "यह जन्म विवरण की एक पंक्ति है, जिससे कुंडली की गणना होती है।"]), block("आपकी कुंडली में", [`${k}: ${v}${d ? ` (${d})` : ""}।`])];
  if (k === "नक्षत्र" || k === "नक्षत्र स्वामी") {
    const nk = L.by.mo && NAK[nakIndex(L.by.mo.nak)];
    if (nk) blocks.push(block(`${L.by.mo.nak} नक्षत्र`, [`देवता ${nk[0]}, प्रतीक ${nk[1]}। ${nk[2]}`, "जन्म नक्षत्र (चंद्र का नक्षत्र) से ही विंशोत्तरी दशा का आरंभ, नामाक्षर, गण, योनि और नाड़ी तय होते हैं।"]));
  }
  if (["जन्म तिथि", "जन्म समय", "जन्म स्थान"].includes(k)) blocks.push(block("यह क्यों महत्वपूर्ण है", ["कुंडली जन्म की तिथि, समय और स्थान, तीनों से बनती है। समय में चार मिनट का अंतर लग्न को लगभग एक अंश खिसका देता है, और स्थान से स्थानीय समय तथा लग्न बदलते हैं। इसलिए जन्म समय जितना पक्का होगा, भाव और वर्ग कुंडलियाँ उतनी ही विश्वसनीय होंगी।"]));
  return { title: k, sub: String(v), blocks };
}
/** @returns {{ title: string, sub: string, blocks: (BlockOut | GrahaXBlock)[] } | null} */
function tileX(/** @type {Shape} */ L, /** @type {number} */ i) {
  const s = (L.chart.summary || [])[i];
  if (!s) return null;
  const lead = block("यह क्या है", [SHABD[s.k] || ""]);
  if (/^लग्न/.test(s.k)) {
    const n = L.lagna;
    const lord = L.lordOf(1);
    const nk = L.chart.lagna && L.chart.lagna.nak ? NAK[nakIndex(L.chart.lagna.nak)] : null;
    const x = L.known ? bhavaX(L, 1) : { blocks: [] };
    return {
      title: `लग्न: ${sign(n)}`,
      sub: s.d || "",
      blocks: [lead, block(`${sign(n)} लग्न का स्वभाव`, [RASHI[n - 1].lagna, `${sign(n)} ${RASHI[n - 1].tatva} तत्व की ${RASHI[n - 1].guna} राशि है; इसका स्वामी ${P[lord]} है, जो इस कुंडली का लग्नेश यानी सबसे महत्वपूर्ण ग्रह है।`, nk ? `लग्न ${L.chart.lagna.nak} नक्षत्र में है: ${nk[2]}` : ""]), block("लग्नेश की स्थिति", [`${standing(L, lord)} है और ${strength(L, lord)} है।`, L.known ? IN_BHAVA[lord][L.by[lord].house - 1] : ""]), ...x.blocks.slice(2)],
    };
  }
  if (s.k === "चंद्र राशि") {
    const m = L.by.mo;
    const nk = NAK[nakIndex(m.nak)];
    return { title: `चंद्र राशि: ${sign(m.sign)}`, sub: s.d || "", blocks: [lead, block("मन का स्वभाव", [RASHI[m.sign - 1].chandra, `${m.nak} नक्षत्र${m.pada ? ` (चरण ${m.pada})` : ""}: देवता ${nk[0]}, प्रतीक ${nk[1]}। ${nk[2]}`]), ...grahaX(L, "mo").blocks.slice(1)] };
  }
  if (s.k === "सूर्य राशि") return { ...grahaX(L, "su", lead), title: `सूर्य राशि: ${sign(L.by.su.sign)}`, sub: s.d || "" };
  if (s.k === "सबसे बली ग्रह") return grahaX(L, L.strongest, lead);
  if (s.k === "अभी की दशा" && L.run.maha) {
    const mi = L.run.list.indexOf(L.run.maha);
    const ai = D.antardashas(L.run.maha).findIndex((a) => L.run.antar && a.lord === L.run.antar.lord);
    const x = dashaX(L, mi, ai < 0 ? undefined : ai);
    return { ...x, blocks: [lead, block(`${P[L.run.maha.lord]} की महादशा`, mahaText(L, L.run.maha)), ...x.blocks.slice(1)] };
  }
  if (s.k === "साढ़े साती") {
    const rows = L.chart.sadesati?.rows || [];
    const at = rows.findIndex((/** @type {string[]} */ r) => /चल रही/.test(r[2]));
    const next = at >= 0 ? at : rows.findIndex((r) => !/बीत/.test(r[2]));
    const x = sadeX(L, next >= 0 ? next : rows.length - 1);
    if (x) return { ...x, blocks: [lead, ...x.blocks, block("सभी अवधियाँ", [], { rows: rows.map((/** @type {string[]} */ r) => [r[0], `${r[1]} · ${r[2]}`]) })] };
  }
  return rowX(L, s.k, s.v, s.d);
}
/** @type {Record<string, string>} */ const AREA_TOPIC = { swasthya: "swasthya", dhan: "dhan", karma: "karma", bhagya: "adhyatma", shiksha: "shiksha", vivah: "vivah", santan: "santan", sampatti: "sampatti", rin: "rin", samaj: "samaj" };
function areaX(/** @type {Shape} */ L, /** @type {string} */ id) {
  const a = (L.chart.areas || []).find((/** @type {WithReadingArea} */ x) => x.id === id);
  if (!a) return null;
  const lv = levelOf(a.value);
  const topic = (L.chart.analysis || []).find((/** @type {WithReadingAnalysi} */ t) => t.id === AREA_TOPIC[id]);
  const lords = [...new Set(a.houses.map((/** @type {number} */ h) => L.lordOf(h)))];
  return {
    title: a.title,
    sub: `बल ${a.value}/100 · ${LEVEL[lv]}`,
    blocks: [
      block("यह अंक क्या है", [
        `${a.value}/100 इस क्षेत्र का बल है: यह क्षेत्र ${LEVEL[lv]}। अंक 0 से 100 के बीच है और केवल गणना से बना है: इस क्षेत्र के भावों (${joinAnd(a.houses.map((/** @type {number} */ h) => ord(h)))}) के अष्टकवर्ग बिंदु औसत 28 से कितने ऊपर या नीचे हैं, उन भावों के स्वामियों का षड्बल, इस विषय के कारक ग्रह का बल, और स्वामी किस भाव में बैठे हैं।`,
        "66 या अधिक: बली। 50 से 65: संतोषजनक। 36 से 49: मिश्रित। 35 या कम: विशेष ध्यान। यह एक ही कुंडली के भीतर क्षेत्रों की तुलना है; यह सफलता की संभावना या प्रतिशत नहीं है, और दूसरों से तुलना भी नहीं।",
      ]),
      block("यह किन भावों से बना है", [], {
        rows: a.houses.map((/** @type {number} */ h) => {
          const s = L.houseScore(h);
          return [`${ord(h)} भाव (${sign(L.signOf(h))})`, `स्वामी ${standing(L, s.lord, { own: false })}; ${s.here.length ? `बैठे ग्रह: ${names(s.here)}` : "कोई ग्रह नहीं"}; ${s.look.length ? `दृष्टि: ${names(s.look)}` : "किसी की दृष्टि नहीं"}${s.sav !== null ? `; बिंदु ${s.sav}` : ""}`];
        }),
      }),
      ...(topic ? [block("इस क्षेत्र का फल", topic.paras), block("कब", [topic.when]), block("क्या करें", [], { li: topic.points })] : a.houses.map((h) => block(`${ord(h)} भाव`, [bhavPara(L, h)]))),
      block("इसे प्रबल कैसे करें", [lords.length > 1 ? `इस क्षेत्र के भावों के स्वामी ${names(lords)} हैं; इन्हें साधने से अंक के पीछे का बल बढ़ता है:` : `इस क्षेत्र के भाव का स्वामी ${P[lords[0]]} है; इसे साधने से अंक के पीछे का बल बढ़ता है:`], { li: lords.flatMap((k) => upayOf(L, k).slice(0, 3)) }),
    ],
  };
}
function binduX(/** @type {Shape} */ L, /** @type {number} */ n) {
  const av = L.chart.ashtakavarga;
  if (!av || !(n >= 1 && n <= 12)) return null;
  const s = L.signOf(n);
  const total = av.total[s - 1];
  const hits = (L.chart.gochar?.rows || []).filter((/** @type {WithReadingGocharRow} */ r) => r.signNo === s);
  return {
    title: `${ord(n)} भाव के बिंदु`,
    sub: `${sign(s)} राशि · सर्वाष्टकवर्ग ${total}`,
    blocks: [
      block("अष्टकवर्ग क्या है", ["अष्टकवर्ग में सात ग्रह और लग्न, हर राशि को अपनी-अपनी ओर से शुभ बिंदु देते हैं। एक ग्रह किसी राशि को अधिक से अधिक 8 बिंदु दे सकता है। सातों ग्रहों के बिंदु जोड़ने पर सर्वाष्टकवर्ग बनता है: बारह राशियों का योग सदा 337 होता है, यानी औसत 28 प्रति राशि।"]),
      block("इस भाव में", [`${ord(n)} भाव (${SHORT[n - 1]}) की राशि ${sign(s)} को ${total} बिंदु मिले हैं: ${total >= 30 ? "भाव बली है। इस भाव के विषय सहज फल देते हैं, और यहाँ से गुज़रने वाले ग्रह शुभ फल देते हैं।" : total >= 25 ? "भाव सामान्य बल का है: फल प्रयास के अनुपात में मिलता है।" : "भाव औसत से कमज़ोर है: इसके विषयों में अधिक प्रयास चाहिए, और जब शनि या राहु यहाँ से गुज़रें तब सावधानी रखें।"}`], { rows: av.rows.map((/** @type {WithReadingAshtakavargaRow} */ r) => [P[r.id], `${r.by[s - 1]} बिंदु${r.by[s - 1] >= 5 ? " (बली)" : r.by[s - 1] <= 2 ? " (कमज़ोर)" : ""}`]) }),
      block("इसका उपयोग", ["जिस ग्रह के बिंदु किसी राशि में 4 या अधिक हों, उस राशि से उसका गोचर अच्छा फल देता है; 3 या कम हों तो वही गोचर भारी लगता है। इसी से पता चलता है कि एक ही साढ़े साती किसी को भारी और किसी को हल्की क्यों लगती है।", hits.length ? `आने वाले वर्षों में इस राशि से ${names([...new Set(hits.map((/** @type {WithReadingGocharRow} */ r) => r.id))])} का गोचर होगा (${hits.map((/** @type {WithReadingGocharRow} */ r) => r.when).join("; ")})।` : ""]),
    ],
  };
}
function karakX(/** @type {Shape} */ L, /** @type {number} */ i) {
  const k = (L.chart.karakas || [])[i];
  if (!k) return null;
  const x = grahaX(L, k.id, block("यह कारक क्या है", [KARAK[k.role] || "", "जैमिनी पद्धति में सात ग्रहों को उनके अंशों के क्रम से सात कारक माना जाता है: जिसके अंश सबसे अधिक, वह आत्मकारक।"]));
  return { ...x, title: `${k.role}: ${P[k.id]}` };
}
function arudhaX(/** @type {Shape} */ L, /** @type {string} */ which) {
  const a = L.chart.arudha;
  if (!a || !a[which]) return null;
  const s = a[which];
  const h = houseFrom(s, L.lagna);
  const lord = T.LORD_OF[s - 1];
  const k = which === "lagna" ? "आरूढ़ लग्न" : "उपपद";
  return {
    title: `${k}: ${sign(s)}`,
    sub: `लग्न से ${ord(h)} भाव`,
    blocks: [
      block("यह क्या है", [SHABD[k] || ""]),
      block("आपकी कुंडली में", [`${k} ${sign(s)} राशि में है, जो लग्न से ${ord(h)} भाव (${SHORT[h - 1]}) है। इसका स्वामी ${standing(L, lord)} है और ${strength(L, lord)} है।`, L.inHouse(h).length ? `इस राशि में ${names(L.inHouse(h))} बैठे हैं, जो ${which === "lagna" ? "समाज में आपकी छवि" : "विवाह और जीवनसाथी के परिवार"} को सीधे रंग देते हैं।` : ""]),
      block("जीवन पर प्रभाव", [which === "lagna" ? `लग्न बताता है कि आप वास्तव में क्या हैं; आरूढ़ लग्न बताता है कि दुनिया आपको कैसे देखती है। आपकी सामाजिक छवि ${SHORT[h - 1]} के विषयों से बनती है। ${L.force(lord) >= 0.5 ? "स्वामी बली है, इसलिए छवि और प्रतिष्ठा समय के साथ बढ़ती है।" : "स्वामी को बल देने से प्रतिष्ठा सँभलती और बढ़ती है।"}` : `उपपद विवाह और उसकी स्थिरता का सूचक है। ${L.force(lord) >= 0.5 ? "स्वामी बली है: विवाह में स्थिरता और जीवनसाथी के परिवार का सहयोग मिलता है।" : "स्वामी को बल देने और संबंध में संवाद रखने से स्थिरता बढ़ती है।"}`]),
      block("इसे बल देने के उपाय", [], { li: upayOf(L, lord).slice(0, 4) }),
    ],
  };
}
function upayX(/** @type {Shape} */ L, /** @type {string} */ id) {
  const r = (L.chart.remedies || []).find((/** @type {WithReadingRemedy} */ x) => x.id === id);
  if (!r) return null;
  const rows = [["बीज मंत्र", r.mantra], ["जप संख्या", r.japa], ["वैदिक मंत्र", r.vedic], ["गायत्री", r.gayatri], ["स्तोत्र", r.stotra], ["दिन", r.day], ["दान", r.daan], ["व्रत", r.vrat], ["रत्न (परामर्श के बाद)", r.ratna], ["उपरत्न", r.uparatna], ["रुद्राक्ष", r.rudraksha]].filter((x) => x[1]);
  return {
    title: `${r.planet} के उपाय`,
    sub: r.why || "",
    blocks: [
      block("यह उपाय क्यों", [`${r.why ? `${r.why}। ` : ""}${standing(L, id)} है और ${strength(L, id)} है।`, `${P[id]} इन विषयों का कारक है: ${GRAHA[id].karak}। इसे साधने से यही विषय सुधरते हैं।`]),
      block("विधि", [], { li: r.items || [] }),
      block("मंत्र, दान और व्रत", [], { rows }),
      block("आचरण: सबसे बड़ा उपाय", ["ग्रह का असली उपाय उसके स्वभाव के अनुसार आचरण है; मंत्र और दान उसी को सहारा देते हैं।"], { li: [].concat(r.aacharan || [], GRAHA[id].aacharan).filter((t, k, l) => l.indexOf(t) === k) }),
      block("नियम", ["उपाय श्रद्धा, नियम और निरंतरता से फल देते हैं: 40 दिन या एक निश्चित संख्या का संकल्प लेकर करें। दान अपनी सामर्थ्य के भीतर हो और किसी ज़रूरतमंद को मिले। रत्न बिना किसी योग्य ज्योतिषी के परामर्श के न पहनें: गलत रत्न हानि भी कर सकता है। उपाय कर्म का विकल्प नहीं, उसका सहारा हैं।"]),
    ],
  };
}

/* ------------------------------------------------------------------ debt: a stretch of time, a sign in the chart, a remedy */
/** @type {Record<string, string[]>} */ const RIN_DO = {
  दबाव: [
    "नया उधार, क्रेडिट कार्ड की बड़ी खरीद और किसी की ज़मानत इस समय न लें।",
    "केवल तय किश्तें समय पर दें; एक भी किश्त न चूके, इसके लिए बैंक से अपने आप कटने की व्यवस्था रखें।",
    "जल्दी लाभ के वादे वाली योजना, उधार लेकर निवेश और बिना लिखा-पढ़ी का लेन-देन इस समय टालें।",
    "खर्च का हिसाब हर सप्ताह लिखें: दबाव के समय में छोटे-छोटे खर्च ही ऋण बढ़ाते हैं।",
    "किसी लेनदार से कठिनाई हो तो बात टालें नहीं: लिखकर समय माँगें और जो तय हो उसे निभाएँ।",
  ],
  मिश्रित: [
    "किश्तें नियम से चलती रहें; बड़ा नया उधार न लें।",
    "हर माह तय किश्त के ऊपर थोड़ी अतिरिक्त राशि सबसे महँगे ऋण में डालें।",
    "आय बढ़ाने का एक छोटा, पक्का उपाय इसी समय में आरंभ करें (अतिरिक्त काम, कौशल, पुराना बकाया वसूलना)।",
    "आपात निधि बनाना आरंभ करें, ताकि अगला दबाव का समय नया उधार न माँगे।",
  ],
  राहत: [
    "सबसे ऊँचे ब्याज वाले ऋण का बड़ा भाग इसी समय में चुकाएँ।",
    "बैंक से ब्याज घटाने, ऋणों को एक में मिलाने या एकमुश्त भुगतान पर छूट की बात इसी समय में करें।",
    "जो अतिरिक्त आय, बोनस या रुका हुआ धन आए, उसका तय भाग सीधे ऋण में जाए; उसे खर्च में न घुलने दें।",
    "इस समय में नया ऋण तभी लें जब वह पुराने महँगे ऋण को सस्ता करता हो और कुल अवधि न बढ़ाता हो।",
    "राहत के समय में ही अगले कठिन समय के लिए तीन माह के खर्च की निधि अलग रख दें।",
  ],
};
/** @type {Record<string, string>} */ const RIN_KIND = {
  दबाव: "दबाव का समय: परंपरा के नियमों से इस समय में खर्च, देनदारी और रुकावट की प्रवृत्ति अधिक रहती है। इसका अर्थ यह नहीं कि ऋण बढ़ेगा ही; अर्थ यह है कि इस समय में लापरवाही महँगी पड़ती है और सावधानी सबसे अधिक काम आती है।",
  मिश्रित: "मिला-जुला समय: कुछ संकेत सहारा देते हैं और कुछ दबाव। ऐसे समय में ऋण न अपने आप घटता है, न बढ़ता है: जो नियम से चुकाता है वह आगे निकलता है।",
  राहत: "राहत का समय: परंपरा के नियमों से इस समय में आय, सहायता और बातचीत के रास्ते खुलते हैं और देनदारी घटाना सहज होता है। यह अवसर है, वचन नहीं: ऋण उतना ही घटेगा जितना इस समय में चुकाया जाएगा।",
};
const idOfName = (/** @type {string} */ name) => T.NINE.find((id) => P[id] === name);
function rinX(/** @type {Shape} */ L, /** @type {string} */ what, /** @type {number} */ i) {
  const r = L.chart.rin;
  if (!r) return null;
  if (what === "samay") {
    const row = (r.rows || [])[i];
    if (!row || !RIN_KIND[row.kind]) return null;
    const lords = [...new Set(String(row.dasha).split(/[,–]/).map((x) => idOfName(x.trim())).filter(Boolean))];
    const lean = (/** @type {string} */ id) => {
      const t = rinTone(L, id);
      return t >= 0.4 ? "ऋण पर दबाव की ओर झुकता है" : t <= -0.4 ? "ऋण घटाने की ओर झुकता है" : "ऋण के विषय में लगभग सम है";
    };
    const last = lords[lords.length - 1];
    return {
      title: `${row.kind}: ${row.text}`,
      sub: `${row.months} माह · ${row.dasha} की अंतर्दशा`,
      blocks: [
        block("यह समय ऋण के लिए कैसा है", [RIN_KIND[row.kind], row.far ? `ग्रहों के गोचर की गणना ${r.covered} तक की है; यह समय उसके आगे का है, इसलिए यहाँ केवल दशा से पढ़ा गया है और यह संकेत कम पक्का है।` : ""]),
        block("ऐसा क्यों दिखता है", ["हर माह के लिए दो बातें देखी गई हैं: उस समय चल रही महादशा-अंतर्दशा के स्वामी आपकी कुंडली में ऋण (षष्ठ), व्यय (द्वादश), संचित धन (द्वितीय) और आय (एकादश) भाव से कैसे जुड़े हैं; और शनि, गुरु तथा राहु उस समय चंद्र और लग्न से किस भाव में चल रहे हैं।"], { li: row.why }),
        block("दशा के स्वामी आपकी कुंडली में", [], { rows: lords.map((id) => [P[id], `${standing(L, id)}; ${strength(L, id)}। यह ग्रह आपकी कुंडली में ${lean(id)}।`]) }),
        block("इस समय क्या करें", [], { li: RIN_DO[row.kind] }),
        ...(last ? [block(`इस समय के स्वामी ${P[last]} के उपाय`, [], { li: upayOf(L, last).slice(0, 4) })] : []),
        block("ध्यान रहे", [r.note]),
      ],
    };
  }
  if (what === "sanket") {
    const s = (r.signs || [])[i];
    if (!s) return null;
    const who = L.ids.filter((/** @type {string} */ id) => String(s.t).includes(P[id]));
    const say = { warn: "ऋण की ओर झुकाने वाला संकेत", ok: "ऋण से बचाने वाला संकेत", info: "जानने योग्य संकेत" }[s.tone] || "संकेत";
    return {
      title: s.t,
      sub: say,
      blocks: [
        block("यह संकेत क्या कहता है", [s.d]),
        block("ऋण कुंडली में कहाँ से देखा जाता है", [], {
          rows: [
            ["षष्ठ भाव", "ऋण, रोग और प्रतिस्पर्धा का भाव: उधार लेने की प्रवृत्ति और उसे चुकाने का संघर्ष यहीं से।"],
            ["द्वितीय भाव", "संचित धन और परिवार: बचत टिकती है या नहीं।"],
            ["एकादश भाव", "आय और लाभ: चुकाने के लिए धन कहाँ से और कितना आता है।"],
            ["द्वादश भाव", "व्यय और हानि: खर्च आय से आगे निकलता है या नहीं।"],
            ["मंगल", "ऋण का कारक: चुकाने का साहस, और जल्दबाज़ी में लिया गया उधार भी।"],
            ["अष्टकवर्ग", "आय भाव के बिंदु व्यय भाव से अधिक हों तो बचत बनती है; कम हों तो खर्च आगे रहता है।"],
          ],
        }),
        block(s.tone === "warn" ? "इससे बचाव कैसे करें" : s.tone === "ok" ? "इस सहारे का उपयोग कैसे करें" : "इसका उपयोग कैसे करें", [], {
          li: s.tone === "warn" ? [...r.plan.slice(0, 3), "यह संकेत प्रवृत्ति बताता है, परिणाम नहीं: लिखित योजना और अपने आप कटने वाली किश्त इस प्रवृत्ति को काट देती है।"] : ["यह आपकी कुंडली का बल है: इसी के भरोसे चुकाने की योजना बनाएँ और उसे अनुकूल समय में तेज़ करें।", ...r.plan.slice(1, 3)],
        }),
        ...who.slice(0, 2).map((/** @type {string} */ id) => block(`${P[id]} के उपाय`, [], { li: upayOf(L, id).slice(0, 4) })),
        block("ध्यान रहे", [r.note]),
      ],
    };
  }
  if (what === "upay") {
    const u = (r.upay || [])[i];
    if (!u) return null;
    return {
      title: u[0],
      sub: "ऋण मुक्ति का उपाय",
      blocks: [
        block("विधि", [u[1]]),
        block("कैसे करें", [], { li: ["स्नान के बाद, शांत स्थान पर, एक ही समय पर करें; बीच में छूट जाए तो अगले दिन से फिर आरंभ करें।", "कम से कम 43 दिन या 11 सप्ताह निरंतर करें: परंपरा में फल निरंतरता से माना गया है, मात्रा से नहीं।", "दान अपनी सामर्थ्य के भीतर ही दें: उधार लेकर दान या पूजा न करें।"] }),
        block("इसके साथ जो कर्म ज़रूरी है", [], { li: r.plan.slice(0, 4) }),
        block("ध्यान रहे", [r.note]),
      ],
    };
  }
  return null;
}

/* ------------------------------------------------------------------ the door */
const SHAPE = /^[a-z]+(:[A-Za-z0-9]{1,12}(-[a-z]{2}){0,2}){0,2}$/;
const num = /** @param {string} [t] */ (t) => (/^\d{1,3}$/.test(String(t)) ? Number(t) : NaN);
const KINDS = {
  tile: (/** @type {Shape} */ L, /** @type {string} */ a) => tileX(L, num(a)),
  graha: (/** @type {Shape} */ L, /** @type {string} */ a) => (T.NINE.includes(a) && L.by[a] ? grahaX(L, a) : null),
  bala: (/** @type {Shape} */ L, /** @type {string} */ a) => (T.NINE.includes(a) && L.by[a] ? grahaX(L, a, block("षड्बल क्या है", [SHABD["षड्बल"] || "षड्बल ग्रह के बल का छह स्रोतों से जोड़ है: स्थान बल (राशि और वर्गों में स्थिति), दिग्बल (दिशा), काल बल (जन्म का समय), चेष्टा बल (गति), नैसर्गिक बल (स्वाभाविक तेज) और दृग्बल (दूसरे ग्रहों की दृष्टि)। हर ग्रह की एक न्यूनतम आवश्यकता होती है: उससे अधिक बल वाला ग्रह अपना फल देने में समर्थ माना जाता है।"])) : null),
  bhava: (/** @type {Shape} */ L, /** @type {string} */ a) => (L.known && num(a) >= 1 && num(a) <= 12 ? bhavaX(L, num(a)) : null),
  bindu: (/** @type {Shape} */ L, /** @type {string} */ a) => binduX(L, num(a)),
  chart: (/** @type {Shape} */ L, /** @type {string} */ a) => chartX(L, a),
  cell: (/** @type {Shape} */ L, /** @type {string} */ a, /** @type {string} */ b) => cellX(L, a, num(b)),
  varga: (/** @type {Shape} */ L, /** @type {string} */ a) => vargaX(L, num(a)),
  // by the lords' names ("ra", "ra-ju", "ra-ju-sa"): a lord comes once at each depth, so the name is the period
  dasha: (/** @type {Shape} */ L, /** @type {string} */ a) => {
    const [m, x, y] = String(a).split("-");
    const mi = L.run.list.findIndex((/** @type {Mahadasha} */ r) => r.lord === m);
    if (mi < 0) return null;
    const ads = D.antardashas(L.run.list[mi]);
    const ai = x === undefined ? undefined : ads.findIndex((r) => r.lord === x);
    if (ai === -1) return null;
    const pi = y === undefined ? undefined : D.pratyantars(ads[ai]).findIndex((r) => r.lord === y);
    return pi === -1 ? null : dashaX(L, mi, ai, pi);
  },
  yoga: (/** @type {Shape} */ L, /** @type {string} */ a) => yogaX(L, num(a)),
  dosha: (/** @type {Shape} */ L, /** @type {string} */ a) => doshaX(L, num(a)),
  gochar: (/** @type {Shape} */ L, /** @type {string} */ a) => gocharX(L, num(a)),
  sade: (/** @type {Shape} */ L, /** @type {string} */ a) => sadeX(L, num(a)),
  area: (/** @type {Shape} */ L, /** @type {string} */ a) => areaX(L, a),
  karak: (/** @type {Shape} */ L, /** @type {string} */ a) => karakX(L, num(a)),
  arudha: (/** @type {Shape} */ L, /** @type {string} */ a) => (a === "lagna" || a === "upapada" ? arudhaX(L, a) : null),
  upay: (/** @type {Shape} */ L, /** @type {string} */ a) => (T.NINE.includes(a) ? upayX(L, a) : null),
  rin: /** @param {Shape} L @param {string} a @param {string} [b] */ (L, a, b) => (["samay", "sanket", "upay"].includes(a) ? rinX(L, a, num(b)) : null),
  varsh: (/** @type {Shape} */ L, /** @type {string} */ a) => varshSheet(L.chart, L.today, a), // a year of the ten ahead ("0" … "9"), or "muntha", "mudda", "adhikari", "pravesh", "tara", "ank"
  row: (/** @type {Shape} */ L, /** @type {string} */ a, /** @type {string} */ b) => {
    const c = L.chart;
    const groups = { birth: c.birth?.rows, panchang: c.panchang, avakhada: c.avakhada, fav: c.favourable, ank: c.numerology?.rows };
    const rows = Object.prototype.hasOwnProperty.call(groups, a) ? groups[a] : null;
    const r = rows && rows[num(b)];
    return r ? rowX(L, r[0], r[1]) : null;
  },
};
/**
 * The full meaning of one thing on the page: { title, sub, blocks: [{ h, p[], li[], rows[[k, v]] }] }, or null when the chart
 * does not hold it. `chart` is the chart as the page shows it (with its reading), `today` an IST day.
 */
function explain(/** @type {WithReadingOut} */ chart, /** @type {string} */ about, /** @type {number[]} */ today) {
  const text = String(about || "");
  if (text.length > 40 || !SHAPE.test(text)) return null;
  const [kind, a, b] = text.split(":");
  // only a kind of this file's own: "constructor" and its like are names every object answers to
  const make = Object.prototype.hasOwnProperty.call(KINDS, kind) ? KINDS[kind] : null;
  if (!make || a === undefined) return null;
  const L = lens(chart, today);
  const out = make(L, a, b);
  if (!out) return null;
  return { title: out.title, sub: out.sub || "", blocks: out.blocks.map((/** @type {BlockOut | BlockOut2} */ x) => ({ ...x, p: (x.p || []).filter(Boolean), ...(x.li ? { li: x.li.filter(Boolean) } : {}), ...(x.rows ? { rows: x.rows.filter((/** @type {string[]} */ r) => r && r[1] !== undefined && r[1] !== "") } : {}) })).filter((/** @type {Shape3} */ x) => x.p.length || (x.li && x.li.length) || (x.rows && x.rows.length)) };
}

module.exports = { explain, KINDS };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../kundali-people").WithReadingAnalysi} WithReadingAnalysi */
/** @typedef {import("../kundali-people").WithReadingArea} WithReadingArea */
/** @typedef {import("../kundali-people").WithReadingAshtakavargaRow} WithReadingAshtakavargaRow */
/** @typedef {import("../kundali-people").WithReadingChart} WithReadingChart */
/** @typedef {import("../kundali-people").WithReadingGocharRow} WithReadingGocharRow */
/** @typedef {import("../kundali-people").WithReadingOut} WithReadingOut */
/** @typedef {import("../kundali-people").WithReadingRemedy} WithReadingRemedy */
/** @typedef {import("./dasha").Mahadasha} Mahadasha */
/** @typedef {import("./dasha").RunningOnOut} RunningOnOut */
/** @typedef {import("./varsh").BlockOut} BlockOut2 */
/** @typedef {{ chart: WithReadingOut, today: number[], known: boolean, lagna: number, by: By, ids: string[], signOf: (h: number) => number, lordOf: (h: number) => string, owns: (id: string) => number[], rank: (id: string) => number, ratio: (id: string) => number | null, disp: (id: string) => string, force: (id: string) => number, inHouse: (h: number) => string[], seers: (h: number) => string[], sav: (h: number) => number, natBenefic: (id: string) => boolean, func: (id: string) => number, yogakarak: string, houseScore: (h: number) => HouseScore, dist: (a: string, b: string) => number, dashaScore: (id: string) => number, run: RunningOnOut, age: number, shad: By | null, strongest: string, weakest: string }} Shape */
/** @typedef {{ su: Su, mo: Su, ma: Su, me: Su, ju: Su, ve: Su, sa: Su, ra?: Su, ke?: Su }} By */
/** @typedef {{ id: string, sign: number, deg: string, lon: number, nak: string, pada: number, house: number, state: string, dignity: string, retro: boolean, combust: boolean, lords: string, navamsa: number, aspects: number[], chalit?: number, note: string }} Su */
/** @typedef {{ score: number, level: number, lord: string, here: string[], look: string[], sav: number }} HouseScore */
/** @typedef {{ lord: string, from: number[], to: number[], days?: number, start?: number[], years?: number }} Shape2 */
/** @typedef {NonNullable<ReturnType<typeof block>>} BlockOut */
/** @typedef {{ h: string, p: string[], li?: string[], rows?: string[][] }} Shape3 */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof grahaX>>["blocks"]>[number]} GrahaXBlock */

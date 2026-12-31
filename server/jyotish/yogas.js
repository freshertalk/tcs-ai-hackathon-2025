"use strict";
// The yogas and doshas of a chart, each found by its rule and shown with what makes it: which grahas, in which houses. A rule
// that is not met is not mentioned; one that is weakened says by what. The words of effect here are the classical ones, short;
// an AI reading may add to them, never change what was found.
const T = require("./tables");
const { houseFrom } = require("./varga");

const P = T.PLANETS;
const ord = (/** @type {number} */ n) => T.ORDINALS[n - 1];
const KENDRA = [1, 4, 7, 10];
const TRIKONA = [1, 5, 9];
const DUSTHANA = [6, 8, 12];
const names = (/** @type {string[]} */ ids) => ids.map((id) => P[id]).join("–");

/** @param x - { signs, lons, houses: { id: house }, lagna, dig: { id: dignity }, combust, retro, shad, timeKnown } */
function yogasOf(/** @type {Shape} */ x) {
  const { signs, houses, lagna, dig } = x;
  /** @type {OutRow[]} */ const out = [];
  const add = (/** @type {string} */ name, /** @type {string} */ kind, /** @type {string} */ basis, /** @type {string} */ effect, /** @type {string} */ strength = "") => out.push({ name, kind, from: "गणना से", basis, effect, ...(strength ? { strength } : {}) });
  const lordOf = (/** @type {number} */ h) => T.LORD_OF[(lagna - 1 + h - 1) % 12];
  const owns = (/** @type {string} */ id) => [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].filter((h) => lordOf(h) === id);
  const together = (/** @type {string} */ a, /** @type {string} */ b) => a !== b && signs[a] === signs[b];
  const sees = (/** @type {string} */ a, /** @type {string} */ b) => (T.ASPECTS[a] || [7]).includes(houseFrom(signs[b], signs[a]));
  const exchange = (/** @type {string} */ a, /** @type {string} */ b) => a !== b && T.LORD_OF[signs[a] - 1] === b && T.LORD_OF[signs[b] - 1] === a;
  const link = (/** @type {string} */ a, /** @type {string} */ b) => (together(a, b) ? "युति" : exchange(a, b) ? "राशि परिवर्तन" : sees(a, b) && sees(b, a) ? "परस्पर दृष्टि" : "");
  const strong = (/** @type {string} */ id) => dig[id].rank >= 3;
  const weak = (/** @type {string} */ id) => dig[id].rank <= -4 || x.combust[id];
  const power = (/** @type {string[]} */ ...ids) => {
    const r = x.shad ? ids.filter((i) => x.shad[i]).map((i) => x.shad[i].ratio) : [];
    const hurt = ids.filter(weak);
    const avg = r.length ? r.reduce((a, b) => a + b, 0) / r.length : 1;
    const base = avg >= 1.2 ? "प्रबल" : avg >= 0.95 ? "मध्यम" : "साधारण";
    return hurt.length ? `${base}, पर ${hurt.map((i) => `${P[i]} ${dig[i].rank <= -4 ? "नीच" : "अस्त"}`).join(", ")} होने से फल घटता है` : base;
  };
  const inWords = (/** @type {string} */ id) => `${P[id]} ${ord(houses[id])} भाव (${T.SIGNS[signs[id] - 1]})`;

  // पंच महापुरुष
  for (const [id, name, effect] of [
    ["ma", "रुचक योग", "साहस, नेतृत्व, भूमि और पराक्रम से उन्नति।"],
    ["me", "भद्र योग", "तीव्र बुद्धि, वाणी, लेखन, गणना और व्यापार में सफलता।"],
    ["ju", "हंस योग", "ज्ञान, सम्मान, सदाचार और मार्गदर्शक की प्रतिष्ठा।"],
    ["ve", "मालव्य योग", "सुख-साधन, कला, वाहन और दांपत्य सुख।"],
    ["sa", "शश योग", "अनुशासन, संगठन, जनता के बीच अधिकार और दीर्घकालीन उन्नति।"],
  ])
    if (KENDRA.includes(houses[id]) && strong(id)) add(name, "शुभ", `${inWords(id)}, ${dig[id].name} — पंच महापुरुष योग`, effect, power(id));

  if (KENDRA.includes(houseFrom(signs.ju, signs.mo))) add("गजकेसरी योग", "शुभ", `चंद्र से गुरु ${ord(houseFrom(signs.ju, signs.mo))} (केंद्र) में`, "बुद्धि, यश, सहायता और स्थायी सम्मान।", power("ju", "mo"));
  if (together("su", "me")) add("बुधादित्य योग", "शुभ", `सूर्य और बुध ${ord(houses.su)} भाव में साथ`, "विश्लेषण, प्रशासन और संवाद की क्षमता।", x.combust.me ? "बुध सूर्य के बहुत निकट (अस्त) है, इसलिए फल मध्यम" : "मध्यम से अच्छा");
  const cm = link("mo", "ma");
  if (cm === "युति" || cm === "परस्पर दृष्टि") add("चंद्र–मंगल (लक्ष्मी) योग", "शुभ", `चंद्र और मंगल की ${cm}`, "उद्यम से धन, आय के लिए सक्रियता; मन में आवेग भी।", power("mo", "ma"));

  // योगकारक, राजयोग, धनयोग
  const yk = T.SEVEN.find((id) => owns(id).some((h) => [4, 7, 10].includes(h)) && owns(id).some((h) => [5, 9].includes(h)));
  if (yk) add(`${P[yk]} — योगकारक`, "शुभ", `${P[yk]} ${owns(yk).map(ord).join(" और ")} भाव का स्वामी है (केंद्र और त्रिकोण दोनों); ${inWords(yk)}`, "यह ग्रह अपनी दशा में पद, प्रतिष्ठा और प्रगति देने में सबसे सक्षम है।", power(yk));
  /** @type {Set<string>} */ const seen = new Set();
  const pair = (/** @type {string} */ a, /** @type {string} */ b, /** @type {string} */ name, /** @type {string} */ effect) => {
    if (a === b) return;
    const key = [a, b].sort().join() + name;
    const how = link(a, b);
    if (!how || seen.has(key)) return;
    seen.add(key);
    add(`${name} (${names([a, b])})`, "शुभ", `${ord(owns(a)[0])}${owns(a)[1] ? `/${ord(owns(a)[1])}` : ""} भाव के स्वामी ${P[a]} और ${ord(owns(b)[0])}${owns(b)[1] ? `/${ord(owns(b)[1])}` : ""} भाव के स्वामी ${P[b]} की ${how}`, effect, power(a, b));
  };
  pair(lordOf(9), lordOf(10), "धर्म–कर्माधिपति राजयोग", "भाग्य और कर्म का मेल: पद, अधिकार और यश का श्रेष्ठ योग।");
  const done = new Set([[lordOf(9), lordOf(10)].sort().join()]);
  for (const k of KENDRA) for (const t of [5, 9, 1]) {
    const [a, b] = [lordOf(k), lordOf(t)];
    const key = [a, b].sort().join();
    if (k === t || a === b || done.has(key)) continue;
    if (link(a, b)) done.add(key), pair(a, b, "राजयोग", "केंद्र और त्रिकोण के स्वामियों का संबंध: अवसर, पद और मान में वृद्धि।");
  }
  /** @type {Set<string>} */ const rich = new Set();
  for (const [h, k] of [[2, 11], [2, 5], [2, 9], [11, 5], [11, 9], [1, 2], [1, 11]]) {
    const [a, b] = [lordOf(h), lordOf(k)];
    const key = [a, b].sort().join();
    if (a === b || rich.has(key) || !link(a, b)) continue;
    rich.add(key);
    if (rich.size <= 4) pair(a, b, "धनयोग", "आय और संचय के भावों का मेल: धन के अनेक स्रोत।");
  }
  for (const [h, name] of [[6, "हर्ष"], [8, "सरल"], [12, "विमल"]]) {
    const l = lordOf(h);
    if (DUSTHANA.includes(houses[l])) add(`विपरीत राजयोग (${name})`, "मिश्र", `${ord(h)} भाव के स्वामी ${P[l]} ${ord(houses[l])} भाव में`, "कठिन परिस्थिति के बाद लाभ; विरोध और संकट से उबरने की शक्ति।", power(l));
  }
  for (const id of T.SEVEN) {
    if (dig[id].key !== "debilitated") continue;
    const lord = T.LORD_OF[signs[id] - 1];
    const exalts = T.SEVEN.find((q) => T.EXALT[q][0] === signs[id]);
    /** @type {string[]} */ const why = [];
    for (const q of new Set([lord, exalts].filter((q) => q && q !== id))) {
      if (KENDRA.includes(houses[q])) why.push(`${P[q]} लग्न से केंद्र में`);
      else if (KENDRA.includes(houseFrom(signs[q], signs.mo))) why.push(`${P[q]} चंद्र से केंद्र में`);
    }
    if (together(id, lord) || sees(lord, id)) why.push(`राशि स्वामी ${P[lord]} की ${together(id, lord) ? "युति" : "दृष्टि"}`);
    if (why.length) add(`नीचभंग राजयोग (${P[id]})`, "मिश्र", `${inWords(id)} नीच है, पर ${why.join("; ")}`, "आरंभ में संघर्ष, फिर उसी क्षेत्र में उल्लेखनीय उन्नति।", why.length > 1 ? "प्रबल" : "मध्यम");
  }

  // चंद्र और सूर्य के आसपास
  const others = ["ma", "me", "ju", "ve", "sa"];
  const second = others.filter((id) => houseFrom(signs[id], signs.mo) === 2);
  const twelfth = others.filter((id) => houseFrom(signs[id], signs.mo) === 12);
  if (second.length && twelfth.length) add("दुरुधरा योग", "शुभ", `चंद्र से द्वितीय में ${names(second)}, द्वादश में ${names(twelfth)}`, "साधन-संपन्नता, उदारता और सहयोग।", power(...second, ...twelfth));
  else if (second.length) add("सुनफा योग", "शुभ", `चंद्र से द्वितीय में ${names(second)}`, "स्वयं के प्रयत्न से अर्जित धन और बुद्धि।", power(...second));
  else if (twelfth.length) add("अनफा योग", "शुभ", `चंद्र से द्वादश में ${names(twelfth)}`, "अच्छा स्वास्थ्य, स्वभाव और यश।", power(...twelfth));
  const ben = ["me", "ju", "ve"].filter((id) => [6, 7, 8].includes(houseFrom(signs[id], signs.mo)));
  if (ben.length === 3) add("अधि योग", "शुभ", "चंद्र से छठे, सातवें और आठवें में बुध, गुरु और शुक्र", "नेतृत्व, अधिकार और शत्रुओं पर विजय।", power("me", "ju", "ve"));
  const s2 = others.filter((id) => houseFrom(signs[id], signs.su) === 2);
  const s12 = others.filter((id) => houseFrom(signs[id], signs.su) === 12);
  if (s2.length && s12.length) add("उभयचरी योग", "शुभ", `सूर्य से द्वितीय में ${names(s2)}, द्वादश में ${names(s12)}`, "संतुलित व्यक्तित्व, राजकीय सम्मान।");
  else if (s2.length) add("वेशि योग", "शुभ", `सूर्य से द्वितीय में ${names(s2)}`, "सत्यनिष्ठा और स्थिर उन्नति।");
  else if (s12.length) add("वाशि योग", "शुभ", `सूर्य से द्वादश में ${names(s12)}`, "कार्यकुशलता और दानशीलता।");
  const tenth = ["me", "ju", "ve"].filter((id) => houses[id] === 10 || houseFrom(signs[id], signs.mo) === 10);
  if (tenth.length && !["su", "ma", "sa", "ra", "ke"].some((id) => tenth.some((t) => signs[t] === signs[id]))) add("अमला योग", "शुभ", `लग्न या चंद्र से दशम में शुभ ग्रह ${names(tenth)}`, "निर्मल कीर्ति और सम्मानित कर्म।", power(...tenth));
  if (["ju", "ve", "me"].every((id) => [1, 2, 4, 5, 7, 9, 10].includes(houses[id])) && dig.ju.rank >= 1) add("सरस्वती योग", "शुभ", "गुरु, शुक्र और बुध केंद्र, त्रिकोण या द्वितीय में, गुरु बली", "विद्या, कला, लेखन और वाणी में प्रवीणता।", power("ju", "ve", "me"));
  const l9 = lordOf(9);
  if ([...KENDRA, ...TRIKONA].includes(houses[l9]) && strong(l9) && !weak(lordOf(1))) add("लक्ष्मी योग", "शुभ", `भाग्येश ${inWords(l9)}, ${dig[l9].name}`, "समृद्धि, सौभाग्य और मान।", power(l9, lordOf(1)));

  // परिवर्तन
  for (let a = 1; a <= 12; a += 1) for (let b = a + 1; b <= 12; b += 1) {
    const [p, q] = [lordOf(a), lordOf(b)];
    if (p === q || houses[p] !== b || houses[q] !== a) continue;
    const bad = [a, b].some((h) => DUSTHANA.includes(h));
    const khala = !bad && [a, b].includes(3);
    add(`${bad ? "दैन्य" : khala ? "खल" : "महा"} परिवर्तन योग`, bad || khala ? "मिश्र" : "शुभ", `${ord(a)} भाव के स्वामी ${P[p]} और ${ord(b)} भाव के स्वामी ${P[q]} का स्थान बदलना`, bad ? "दोनों भावों के फल में उतार-चढ़ाव, सावधानी से लाभ।" : khala ? "परिश्रम और साहस से मिलने वाला, घटता-बढ़ता फल।" : "दोनों भाव एक-दूसरे को बल देते हैं।", power(p, q));
  }
  // सावधानी के योग
  if (DUSTHANA.includes(houses[lordOf(11)])) add("आय में रुकावट का योग", "अशुभ", `लाभेश ${inWords(lordOf(11))}`, "आय होने पर भी बचत कठिन; लेन-देन लिखित रखें, उधार देने में सावधानी।");
  if (DUSTHANA.includes(houseFrom(signs.mo, signs.ju)) && !KENDRA.includes(houses.mo)) add("शकट योग", "अशुभ", `गुरु से चंद्र ${ord(houseFrom(signs.mo, signs.ju))} में, और चंद्र लग्न से केंद्र में नहीं`, "भाग्य में पहिए जैसा उतार-चढ़ाव; बचत और धैर्य से संतुलन।");
  return out;
}

const KAAL = ["अनंत", "कुलिक", "वासुकि", "शंखपाल", "पद्म", "महापद्म", "तक्षक", "कर्कोटक", "शंखचूड़", "घातक", "विषधर", "शेषनाग"];

function doshasOf(/** @type {Shape} */ x) {
  const { signs, lons, houses, lagna, dig, nakshatra, pada } = x;
  /** @type {OutRow2[]} */ const out = [];
  const lordOf = (/** @type {number} */ h) => T.LORD_OF[(lagna - 1 + h - 1) % 12];
  const together = (/** @type {string} */ a, /** @type {string} */ b) => signs[a] === signs[b];
  const sees = (/** @type {string} */ a, /** @type {string} */ b) => T.ASPECTS[a].includes(houseFrom(signs[b], signs[a]));

  // मंगल दोष
  const HM = [1, 2, 4, 7, 8, 12];
  const from = [["लग्न", lagna], ["चंद्र", signs.mo], ["शुक्र", signs.ve]].filter(([, s]) => HM.includes(houseFrom(signs.ma, s)));
  const fromLagna = from.some(([k]) => k === "लग्न");
  /** @type {string[]} */ const eased = [];
  if (dig.ma.rank >= 3) eased.push(`मंगल ${dig.ma.name} में है`);
  if (together("ma", "ju") || sees("ju", "ma")) eased.push(`मंगल पर गुरु की ${together("ma", "ju") ? "युति" : "दृष्टि"} है`);
  if (together("ma", "mo")) eased.push("मंगल चंद्र के साथ है");
  if (houses.ma === 2 && [3, 6].includes(signs.ma)) eased.push("द्वितीय भाव में बुध की राशि है");
  if (houses.ma === 12 && [2, 7].includes(signs.ma)) eased.push("द्वादश भाव में शुक्र की राशि है");
  if (houses.ma === 8 && [9, 12].includes(signs.ma)) eased.push("अष्टम भाव में गुरु की राशि है");
  out.push(
    !from.length
      ? { key: "mangal", name: "मंगल दोष", status: "नहीं है", tone: "ok", basis: "लग्न, चंद्र और शुक्र तीनों से मंगल दोष के भावों (1, 2, 4, 7, 8, 12) से बाहर है।", detail: "विवाह के लिए मंगल दोष की कोई चिंता नहीं।" }
      : {
          key: "mangal",
          name: "मंगल दोष",
          status: eased.length ? "है, पर शमित" : fromLagna && from.length > 1 ? "है" : "आंशिक",
          tone: eased.length ? "info" : fromLagna && from.length > 1 ? "warn" : "info",
          basis: `मंगल ${from.map(([k, s]) => `${k} से ${T.ORDINALS[houseFrom(signs.ma, s) - 1]}`).join(", ")} भाव में।${eased.length ? ` शमन: ${eased.join("; ")}।` : ""}`,
          detail: "इसका अर्थ विवाह में बाधा निश्चित होना नहीं है; कुंडली मिलान में दोनों पक्षों का मंगल देखा जाता है।",
          remedy: "मंगलवार को हनुमान चालीसा; विवाह से पहले कुंडली मिलान; क्रोध और जल्दबाज़ी पर संयम।",
        }
  );

  // कालसर्प: सातों ग्रह राहु और केतु के एक ही ओर
  const side = T.SEVEN.map((id) => ((lons[id] - lons.ra + 360) % 360) < 180);
  const all = side.every(Boolean) || side.every((v) => !v);
  const kn = KAAL[houses.ra - 1];
  out.push(
    all
      ? { key: "kaalsarp", name: `कालसर्प योग (${kn})`, status: "है", tone: "warn", basis: `सातों ग्रह राहु (${T.ORDINALS[houses.ra - 1]} भाव) और केतु (${T.ORDINALS[houses.ke - 1]} भाव) के बीच एक ही ओर हैं।`, detail: "यह योग प्राचीन पाराशरी ग्रंथों में नहीं मिलता, बाद की परंपरा का है; इसे संघर्ष के बाद सफलता के रूप में पढ़ा जाता है, भय के रूप में नहीं।", remedy: "सोमवार को शिव पूजन और महामृत्युंजय मंत्र; नाग पंचमी पर पूजा। महँगे अनुष्ठान अनिवार्य नहीं।" }
      : { key: "kaalsarp", name: "कालसर्प योग", status: "नहीं है", tone: "ok", basis: "ग्रह राहु–केतु अक्ष के दोनों ओर हैं।", detail: "कोई उपाय आवश्यक नहीं।" }
  );

  // पितृ दोष
  const l9 = lordOf(9);
  /** @type {string[]} */ const pit = [];
  for (const n of ["ra", "ke"]) if (together("su", n)) pit.push(`सूर्य के साथ ${T.PLANETS[n]}`);
  if (together("su", "sa")) pit.push("सूर्य–शनि की युति");
  for (const n of ["ra", "ke"]) if (houses[n] === 9) pit.push(`नवम भाव में ${T.PLANETS[n]}`);
  for (const n of ["ra", "ke"]) if (l9 !== "su" && together(l9, n)) pit.push(`भाग्येश ${T.PLANETS[l9]} के साथ ${T.PLANETS[n]}`);
  out.push(
    pit.length
      ? { key: "pitru", name: "पितृ दोष", status: pit.length > 1 ? "है" : "आंशिक", tone: pit.length > 1 ? "warn" : "info", basis: `${pit.join("; ")}।`, detail: "परंपरा में इसे पूर्वजों के प्रति कर्तव्य का संकेत माना जाता है।", remedy: "अमावस्या पर तर्पण या अन्नदान, माता-पिता और बुज़ुर्गों की सेवा, पीपल में जल।" }
      : { key: "pitru", name: "पितृ दोष", status: "नहीं है", tone: "ok", basis: "सूर्य, नवम भाव और भाग्येश राहु, केतु और शनि की युति से मुक्त हैं।", detail: "पूर्वजों का स्मरण फिर भी शुभ है।" }
  );
  const pairs = [
    ["ju", "ra", "गुरु चांडाल योग", "निर्णय और विश्वास में भ्रम संभव; योग्य गुरु चुनें।", "गुरुवार को विष्णु पूजन, चने की दाल का दान, गुरुजनों का आदर।"],
    ["ma", "ra", "अंगारक योग", "आवेग, दुर्घटना और विवाद से सावधानी।", "हनुमान चालीसा, वाहन में संयम, नियमित व्यायाम।"],
    ["mo", "ra", "चंद्र ग्रहण योग", "मन में चिंता या भ्रम; नींद और दिनचर्या का ध्यान।", "सोमवार को शिव पूजन, ध्यान, माता की सेवा।"],
    ["mo", "ke", "चंद्र ग्रहण योग (केतु)", "मन की अंतर्मुखता और अचानक विरक्ति।", "गणेश पूजन, नियमित ध्यान।"],
    ["su", "ra", "सूर्य ग्रहण योग", "अधिकारियों या पिता से मतभेद संभव।", "प्रातः सूर्य को अर्घ्य, आदित्य हृदय स्तोत्र।"],
    ["su", "ke", "सूर्य ग्रहण योग (केतु)", "आत्मविश्वास में उतार-चढ़ाव।", "प्रातः सूर्य को अर्घ्य।"],
    ["mo", "sa", "विष योग (चंद्र–शनि)", "मन पर भार, देरी; साथ ही गंभीरता और धैर्य।", "शिव पूजन, सोमवार और शनिवार का संयम, खुलकर बात करना।"],
  ];
  for (const [a, b, name, detail, remedy] of pairs) if (together(a, b)) out.push({ key: `${a}${b}`, name, status: "है", tone: "info", basis: `${T.PLANETS[a]} और ${T.PLANETS[b]} ${T.ORDINALS[houses[a] - 1]} भाव में साथ (${Math.round(Math.abs(((lons[a] - lons[b] + 540) % 360) - 180))}° की दूरी पर)।`, detail, remedy });

  // केमद्रुम
  const near = ["ma", "me", "ju", "ve", "sa"].filter((id) => [1, 2, 12].includes(houseFrom(signs[id], signs.mo)));
  if (!near.length) {
    const help = ["ma", "me", "ju", "ve", "sa"].filter((id) => [1, 4, 7, 10].includes(houseFrom(signs[id], signs.mo)) || [1, 4, 7, 10].includes(houses[id]));
    out.push({ key: "kemadruma", name: "केमद्रुम योग", status: help.length ? "भंग" : "है", tone: help.length ? "ok" : "warn", basis: `चंद्र के साथ और उसके दोनों ओर की राशियों में कोई ग्रह नहीं${help.length ? `, पर ${help.map((i) => T.PLANETS[i]).join(", ")} केंद्र में होने से योग भंग है` : ""}।`, detail: help.length ? "अकेले निर्णय लेने की आदत; विशेष हानि नहीं।" : "एकाकीपन और आर्थिक उतार-चढ़ाव; संबंध और बचत सँभालें।", remedy: help.length ? "" : "सोमवार व्रत, शिव पूजन, माता का आशीर्वाद।" });
  }
  if (T.GANDMOOL.includes(nakshatra)) out.push({ key: "gandmool", name: "गंडमूल नक्षत्र", status: "है", tone: "info", basis: `जन्म ${T.NAKSHATRAS[nakshatra]} नक्षत्र, चरण ${pada} में हुआ।`, detail: "परंपरा में जन्म के 27वें दिन मूल शांति कराई जाती है; बड़े होने पर भी एक बार कराई जा सकती है।", remedy: "मूल शांति पूजा, गणेश और नक्षत्र स्वामी का मंत्र।" });
  return out;
}

module.exports = { yogasOf, doshasOf };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./varga").DignityOut} DignityOut */
/** @typedef {import("./varga").ShadbalaOut} ShadbalaOut */
/** @typedef {{ signs: Signs, lons: Signs, houses: Signs, lagna: number, dig: Signs, combust: Signs, shad: ShadbalaOut | null, nakshatra: number, pada: number }} Shape */
/** @typedef {{ su: number | boolean | DignityOut, mo: number | boolean | DignityOut, ma: number | boolean | DignityOut, me: number | boolean | DignityOut, ju: number | boolean | DignityOut, ve: number | boolean | DignityOut, sa: number | boolean | DignityOut, ra: number | boolean | DignityOut, ke: number | boolean | DignityOut }} Signs */
/** @typedef {{ name: string, kind: string, from: string, basis: string, effect: string, strength?: string }} OutRow */
/** @typedef {{ key: string, name: string, status: string, tone: string, basis: string, detail: string, remedy?: string }} OutRow2 */

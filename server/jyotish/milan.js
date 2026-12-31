"use strict";
// Two Kundalis held to each other for a marriage, the way a family's pandit does it (30 Dec 2026, the owner: "vivah ke liye
// ladka aur ladki ke match ke liye bhi banao jisme pta chl ske ki kitne gun ban rhe hain aur unki details bhi").
//
// ASHTAKOOT: eight tests of the two birth Moons (sign, nakshatra and pada), 36 gunas in all:
//   varna 1 · vashya 2 · tara 3 · yoni 4 · graha maitri 5 · gana 6 · bhakoot 7 · nadi 8
// Every figure is counted from the two calculated Moons by the fixed tables below; nothing is written by an AI. Where the
// almanacs themselves differ (a cell or two of the vashya and gana tables), the table in common use in north India is taken
// and the page says so. What the tradition lets soften a fault (parihara) is named beside it and never added to the figure.
// Beside the eight: Mangal dosha in both charts, read from each chart's own check.
//
// The tables are worded for a groom and a bride. Two charts of a man and a woman take those places; any other pair is held
// in the order it was asked (the first in the groom's place), and the answer says so.
const T = require("./tables");
const { vashya } = require("./chart");
const { houseFrom, sign, P } = require("./lens");

const SPAN = 360 / 27;
/** @type {Record<string, number>} */ const VARNA_RANK = { ब्राह्मण: 4, क्षत्रिय: 3, वैश्य: 2, शूद्र: 1 };
const VASHYA = ["चतुष्पद", "मानव", "जलचर", "वनचर", "कीट"];
// rows: the bride's group, columns: the groom's
const VASHYA_PTS = [[2, 1, 1, 0.5, 1], [1, 2, 0.5, 0, 1], [1, 0.5, 2, 1, 1], [0, 0, 0, 2, 0], [1, 1, 1, 0, 2]];
const YONI = ["अश्व", "गज", "मेष", "सर्प", "श्वान", "मार्जार", "मूषक", "गौ", "महिष", "व्याघ्र", "मृग", "वानर", "नकुल", "सिंह"];
// the same either way round: 4 one's own, 3 a friend, 2 neither, 1 an enemy, 0 the sworn enemy
const YONI_PTS = [
  [4, 2, 2, 3, 2, 2, 2, 1, 0, 1, 3, 3, 2, 1],
  [2, 4, 3, 3, 2, 2, 2, 2, 3, 1, 2, 3, 2, 0],
  [2, 3, 4, 2, 1, 2, 1, 3, 3, 1, 2, 0, 3, 1],
  [3, 3, 2, 4, 2, 1, 1, 1, 1, 2, 2, 2, 0, 2],
  [2, 2, 1, 2, 4, 2, 1, 2, 2, 1, 0, 2, 1, 1],
  [2, 2, 2, 1, 2, 4, 0, 2, 2, 1, 3, 3, 2, 1],
  [2, 2, 1, 1, 1, 0, 4, 2, 2, 2, 2, 2, 1, 2],
  [1, 2, 3, 1, 2, 2, 2, 4, 3, 0, 3, 2, 2, 1],
  [0, 3, 3, 1, 2, 2, 2, 3, 4, 1, 2, 2, 2, 1],
  [1, 1, 1, 2, 1, 1, 2, 0, 1, 4, 1, 1, 2, 1],
  [3, 2, 2, 2, 0, 3, 2, 3, 2, 1, 4, 2, 2, 1],
  [3, 3, 0, 2, 2, 3, 2, 2, 2, 1, 2, 4, 3, 2],
  [2, 2, 3, 0, 1, 2, 1, 2, 2, 2, 2, 3, 4, 2],
  [1, 0, 1, 2, 1, 1, 2, 1, 1, 1, 1, 2, 2, 4],
];
const GANA = ["देव", "मनुष्य", "राक्षस"];
// rows: the bride's gana, columns: the groom's
const GANA_PTS = [[6, 5, 1], [6, 6, 0], [0, 0, 6]];
const TARA = ["परम मित्र", "जन्म", "संपत", "विपत", "क्षेम", "प्रत्यरि", "साधक", "सप्तम (कष्ट)", "मित्र"];
/** @type {Record<string, string>} */ const BHAKOOT = { 2: "द्विर्द्वादश (2-12)", 12: "द्विर्द्वादश (2-12)", 5: "नव-पंचम (5-9)", 9: "नव-पंचम (5-9)", 6: "षडाष्टक (6-8)", 8: "षडाष्टक (6-8)" };
/** @type {Record<string, string>} */ const REL = { 1: "मित्र", 0: "सम", "-1": "शत्रु" };
const fmt = (/** @type {number} */ n) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** The birth Moon of a chart, as the eight tests need it. */
function moonOf(/** @type {Chart} */ chart, /** @type {Input} */ input) {
  const mo = (chart.planets || []).find((p) => p.id === "mo");
  if (!mo || !Number.isFinite(mo.lon)) return null;
  const nak = Math.floor(mo.lon / SPAN);
  const s = Math.floor(mo.lon / 30) + 1;
  const mangal = (chart.doshas || []).find((d) => d.key === "mangal");
  return {
    name: (input && input.name) || (chart.person && chart.person.name) || "", gender: (input && input.gender) || (chart.person && chart.person.gender) || "",
    lon: Math.round(mo.lon * 100) / 100, sign: s, rashi: sign(s), lord: T.LORD_OF[s - 1], nak, nakshatra: T.NAKSHATRAS[nak], pada: Math.floor((mo.lon % SPAN) / (SPAN / 4)) + 1,
    varna: T.VARNA[(s - 1) % 4], vashya: vashya(s, mo.lon % 30), yoni: T.YONI[nak], gana: T.GANA[nak], nadi: T.NADI[nak],
    mangal: mangal ? mangal.status : "", timeKnown: !(chart.birth && chart.birth.timeKnown === false),
  };
}
const natural = (/** @type {string} */ a, /** @type {string} */ b) => (a === b ? 1 : T.NATURAL[a][b]);
const maitriOf = (/** @type {string} */ a, /** @type {string} */ b) => {
  if (a === b) return [5, "दोनों राशियों का स्वामी एक ही है"];
  const [x, y] = [natural(a, b), natural(b, a)].sort((p, q) => q - p);
  const pts = x === 1 && y === 1 ? 5 : x === 1 && y === 0 ? 4 : x === 0 && y === 0 ? 3 : x === 1 && y === -1 ? 1 : x === 0 && y === -1 ? 0.5 : 0;
  return [pts, `${P[a]} के लिए ${P[b]} ${REL[natural(a, b)]} है और ${P[b]} के लिए ${P[a]} ${REL[natural(b, a)]}`];
};
const tone = (/** @type {number} */ got, /** @type {number} */ max) => (got / max >= 0.75 ? "strong" : got / max >= 0.4 ? "mid" : "low");

/**
 * @param a, b { chart, input } of the two Kundalis; a man and a woman take the groom's and the bride's place, any other pair
 *             the order given
 * Returns { sides: [groom's place, bride's place], byGender, total, max, tone, verdict, koots, faults, mangal, notes, sky }, or
 *          null when a chart holds no calculated Moon
 */
function milan(/** @type {{ chart: Chart, input: Input }} */ a, /** @type {Shape} */ b) {
  let [g, w] = [moonOf(a.chart, a.input), moonOf(b.chart, b.input)];
  if (!g || !w) return null;
  const byGender = (g.gender === "पुरुष" && w.gender === "स्त्री") || (g.gender === "स्त्री" && w.gender === "पुरुष");
  if (g.gender === "स्त्री" && w.gender === "पुरुष") [g, w] = [w, g];
  const [G, W] = byGender ? ["वर", "वधू"] : ["पहला पक्ष", "दूसरा पक्ष"];
  /** @type {Shape2[]} */ const koots = [];
  const add = (/** @type {string} */ id, /** @type {string} */ name, /** @type {number} */ max, /** @type {number} */ got, /** @type {string} */ x, /** @type {string} */ y, /** @type {string} */ what, /** @type {string} */ why, /** @type {string} */ means, /** @type {{ fault?: string, parihar?: string }} */ more = {}) => koots.push({ id, name, max, got, a: x, b: y, tone: tone(got, max), what, why, means, ...more });

  // 1 varna
  const varna = VARNA_RANK[g.varna] >= VARNA_RANK[w.varna] ? 1 : 0;
  add("varna", "वर्ण", 1, varna, g.varna, w.varna,
    "वर्ण कूट (1 गुण) स्वभाव, संस्कार और काम के प्रति दृष्टि का मेल देखता है। चंद्र राशि से चार वर्ण बनते हैं: ब्राह्मण (कर्क, वृश्चिक, मीन), क्षत्रिय (मेष, सिंह, धनु), वैश्य (वृष, कन्या, मकर) और शूद्र (मिथुन, तुला, कुंभ)। ये राशियों के गुण-वर्ग हैं, सामाजिक जाति नहीं।",
    `${G} का वर्ण ${g.varna} है और ${W} का ${w.varna}। ${G} का वर्ण ${W} के बराबर या ऊपर हो तो 1 गुण मिलता है${varna ? "; यहाँ ऐसा ही है।" : "; यहाँ ऐसा नहीं है, इसलिए शून्य।"}`,
    varna ? "दोनों के सोचने और काम करने के ढंग में सहज तालमेल रहता है।" : "सोच और प्राथमिकताओं में अंतर रह सकता है; एक-दूसरे के काम और निर्णय का सम्मान इसे पाट देता है। यह सबसे हल्का कूट है।");

  // 2 vashya
  const vash = VASHYA_PTS[VASHYA.indexOf(w.vashya)][VASHYA.indexOf(g.vashya)];
  add("vashya", "वश्य", 2, vash, g.vashya, w.vashya,
    "वश्य कूट (2 गुण) आपसी आकर्षण और एक-दूसरे की बात मानने की सहजता देखता है। राशियाँ पाँच वर्गों में बँटी हैं: चतुष्पद (मेष, वृष, धनु का उत्तरार्ध, मकर का पूर्वार्ध), मानव (मिथुन, कन्या, तुला, कुंभ, धनु का पूर्वार्ध), जलचर (कर्क, मीन, मकर का उत्तरार्ध), वनचर (सिंह) और कीट (वृश्चिक)।",
    `${G} की राशि ${g.rashi} ${g.vashya} वर्ग की है और ${W} की राशि ${w.rashi} ${w.vashya} वर्ग की: तालिका से ${fmt(vash)} गुण। वश्य की तालिका पंचांगों में एक-दो खानों में अलग मिलती है; यहाँ उत्तर भारत में प्रचलित तालिका ली गई है।`,
    vash >= 2 ? "दोनों एक-दूसरे की ओर सहज खिंचते हैं और एक-दूसरे की बात आसानी से मानते हैं।" : vash >= 1 ? "आकर्षण और तालमेल सामान्य है; बातचीत से एक-दूसरे को मनाना आसान रहता है।" : "एक-दूसरे पर अपनी बात थोपने की खींचतान हो सकती है; निर्णय मिलकर लेने की आदत इसे सँभालती है।");

  // 3 tara
  const [t1, t2] = [(((g.nak - w.nak + 27) % 27) + 1) % 9, (((w.nak - g.nak + 27) % 27) + 1) % 9];
  const ok = (/** @type {number} */ r) => ![3, 5, 7].includes(r);
  const tara = ok(t1) && ok(t2) ? 3 : ok(t1) || ok(t2) ? 1.5 : 0;
  add("tara", "तारा", 3, tara, g.nakshatra, w.nakshatra,
    "तारा कूट (3 गुण) दोनों के जन्म नक्षत्रों की आपसी दूरी से भाग्य और स्वास्थ्य का साथ देखता है। एक के नक्षत्र से दूसरे के नक्षत्र तक गिनकर 9 से भाग देते हैं; शेष 3 (विपत), 5 (प्रत्यरि) या 7 आए तो वह तारा अशुभ है।",
    `${W} के नक्षत्र ${w.nakshatra} से ${G} का नक्षत्र ${g.nakshatra} गिनने पर ${TARA[t1]} तारा आती है (${ok(t1) ? "शुभ" : "अशुभ"}), और ${G} के नक्षत्र से ${W} का गिनने पर ${TARA[t2]} (${ok(t2) ? "शुभ" : "अशुभ"})। दोनों शुभ हों तो 3, एक शुभ हो तो 1.5, दोनों अशुभ हों तो शून्य।`,
    tara === 3 ? "दोनों का भाग्य एक-दूसरे को सहारा देता है; साथ रहने से काम बनते हैं।" : tara ? "भाग्य का साथ एक ओर से पूरा और दूसरी ओर से कम है; बड़े निर्णय साथ बैठकर लें।" : "एक-दूसरे के समय में उतार-चढ़ाव का असर पड़ सकता है; स्वास्थ्य और बचत की साझा योजना रखें।");

  // 4 yoni
  const yoni = YONI_PTS[YONI.indexOf(g.yoni)][YONI.indexOf(w.yoni)];
  add("yoni", "योनि", 4, yoni, g.yoni, w.yoni,
    "योनि कूट (4 गुण) शारीरिक और स्वभावगत अनुकूलता देखता है। हर नक्षत्र का एक प्रतीक पशु है (14 योनियाँ)। एक ही योनि को 4, मित्र योनि को 3, सम को 2, शत्रु को 1 और महाशत्रु (जैसे गौ-व्याघ्र, मार्जार-मूषक, सर्प-नकुल) को शून्य गुण मिलते हैं।",
    `${G} के नक्षत्र ${g.nakshatra} की योनि ${g.yoni} है और ${W} के नक्षत्र ${w.nakshatra} की ${w.yoni}: तालिका से ${yoni} गुण।`,
    yoni >= 3 ? "स्वभाव और निकटता में सहज अनुकूलता है।" : yoni === 2 ? "अनुकूलता सामान्य है; एक-दूसरे की आदतों को समय देने से निकटता बढ़ती है।" : "स्वभाव और आदतों में टकराव हो सकता है; एक-दूसरे की निजी जगह और रुचि का सम्मान आवश्यक है।");

  // 5 graha maitri
  const [maitri, how] = maitriOf(g.lord, w.lord);
  add("maitri", "ग्रह मैत्री", 5, maitri, `${g.rashi} (${P[g.lord]})`, `${w.rashi} (${P[w.lord]})`,
    "ग्रह मैत्री कूट (5 गुण) मन का मेल देखता है: दोनों की चंद्र राशियों के स्वामी आपस में मित्र, सम या शत्रु हैं। दोनों मित्र हों तो 5, एक मित्र एक सम 4, दोनों सम 3, एक मित्र एक शत्रु 1, एक सम एक शत्रु आधा और दोनों शत्रु हों तो शून्य।",
    `${G} की राशि ${g.rashi} का स्वामी ${P[g.lord]} है और ${W} की राशि ${w.rashi} का ${P[w.lord]}। ${how}: ${fmt(maitri)} गुण।`,
    maitri >= 4 ? "दोनों के मन मिलते हैं; विचार, रुचि और मित्रता का भाव सहज है।" : maitri >= 3 ? "मन का मेल सामान्य है; न विशेष खिंचाव, न विरोध।" : "सोच और रुचियों में अंतर रहेगा; एक-दूसरे को सुनने की आदत और साझा लक्ष्य इसे सँभालते हैं।");

  // 6 gana
  const gana = GANA_PTS[GANA.indexOf(w.gana)][GANA.indexOf(g.gana)];
  // 7 bhakoot (needed for what softens the others)
  const d = houseFrom(g.sign, w.sign);
  const bhakoot = BHAKOOT[d] ? 0 : 7;
  const lordsAgree = g.lord === w.lord || (natural(g.lord, w.lord) === 1 && natural(w.lord, g.lord) === 1);
  const ganaSoft = gana < 5 && maitri >= 4 && bhakoot === 7;
  add("gana", "गण", 6, gana, g.gana, w.gana,
    "गण कूट (6 गुण) स्वभाव का मेल देखता है। नक्षत्र तीन गणों में बँटे हैं: देव (सौम्य, उदार), मनुष्य (व्यावहारिक, संतुलित) और राक्षस (तीव्र, स्वतंत्र, दृढ़)। ये स्वभाव के नाम हैं, अच्छे या बुरे होने का निर्णय नहीं।",
    `${G} का गण ${g.gana} है और ${W} का ${w.gana}: तालिका से ${gana} गुण। गण की तालिका भी पंचांगों में एक-दो खानों में 1 अंक से अलग मिलती है; यहाँ उत्तर भारत में प्रचलित तालिका ली गई है।`,
    gana >= 5 ? "दोनों का स्वभाव एक-दूसरे के अनुकूल है; रोज़ के व्यवहार में सहजता रहती है।" : "स्वभाव की गति अलग है: एक को जो सहज लगता है, दूसरे को तीखा या ढीला लग सकता है। क्रोध के समय रुककर बात करना सबसे बड़ा उपाय है।",
    gana < 5 ? { fault: "गण दोष", parihar: ganaSoft ? "ग्रह मैत्री और भकूट दोनों शुभ हैं; परंपरा में ऐसा होने पर गण दोष शिथिल माना जाता है।" : "" } : {});

  add("bhakoot", "भकूट", 7, bhakoot, g.rashi, w.rashi,
    "भकूट कूट (7 गुण) दोनों की चंद्र राशियों की आपसी दूरी से परिवार की समृद्धि और आपसी भावना देखता है। राशियाँ एक-दूसरे से 2-12 (द्विर्द्वादश), 5-9 (नव-पंचम) या 6-8 (षडाष्टक) पर हों तो गुण नहीं मिलते; बाकी दूरियों (1-1, 1-7, 3-11, 4-10) पर पूरे 7।",
    `${W} की राशि ${w.rashi} से ${G} की राशि ${g.rashi} ${T.ORDINALS[d - 1]} है${BHAKOOT[d] ? `: यह ${BHAKOOT[d]} संबंध है, इसलिए शून्य।` : ": यह शुभ दूरी है, इसलिए पूरे 7 गुण।"}`,
    bhakoot ? "परिवार की बढ़त, धन और आपसी भावना के लिए राशियों की दूरी अनुकूल है।" : d === 6 || d === 8 ? "षडाष्टक में मतभेद और स्वास्थ्य के विषय ध्यान माँगते हैं; धैर्य और स्पष्ट संवाद आवश्यक है।" : d === 2 || d === 12 ? "द्विर्द्वादश में कमाई और खर्च की खींचतान रह सकती है; धन की साझा योजना बनाकर चलें।" : "नव-पंचम में संतान और आपसी अपेक्षाओं के विषय ध्यान माँगते हैं; बहुत-से आचार्य इसे हल्का दोष मानते हैं।",
    bhakoot ? {} : { fault: "भकूट दोष", parihar: lordsAgree ? `दोनों राशियों के स्वामी ${g.lord === w.lord ? "एक ही हैं" : "परस्पर मित्र हैं"}; परंपरा में ऐसा होने पर भकूट दोष का परिहार माना जाता है।` : "" });

  // 8 nadi
  const nadi = g.nadi === w.nadi ? 0 : 8;
  const nadiSoft = g.nadi !== w.nadi ? "" : g.sign === w.sign && g.nak !== w.nak ? "दोनों की राशि एक है पर नक्षत्र अलग हैं; परंपरा में ऐसा होने पर नाड़ी दोष का परिहार माना जाता है।" : g.nak === w.nak && g.sign !== w.sign ? "दोनों का नक्षत्र एक है पर राशि अलग है; परंपरा में ऐसा होने पर नाड़ी दोष का परिहार माना जाता है।" : g.nak === w.nak && g.pada !== w.pada ? "दोनों का नक्षत्र एक है पर चरण अलग हैं; परंपरा में ऐसा होने पर नाड़ी दोष का परिहार माना जाता है।" : "";
  add("nadi", "नाड़ी", 8, nadi, g.nadi, w.nadi,
    "नाड़ी कूट (8 गुण) सबसे भारी कूट है। नक्षत्र तीन नाड़ियों में बँटे हैं: आदि (वात), मध्य (पित्त) और अंत्य (कफ); यह शरीर की प्रकृति और संतान के विषय का मेल देखता है। दोनों की नाड़ी अलग हो तो पूरे 8 गुण, एक ही हो तो शून्य (नाड़ी दोष)।",
    `${G} की नाड़ी ${g.nadi} है और ${W} की ${w.nadi}${nadi ? ": अलग-अलग हैं, इसलिए पूरे 8 गुण।" : ": दोनों एक ही हैं, इसलिए शून्य।"}`,
    nadi ? "शरीर की प्रकृति एक-दूसरे की पूरक है; स्वास्थ्य और संतान के विषय में यह शुभ संकेत है।" : "एक ही नाड़ी को परंपरा स्वास्थ्य और संतान के विषय में विचारणीय मानती है। विवाह से पहले दोनों की सामान्य स्वास्थ्य जाँच समझदारी है; यह दोष अंकों से अलग देखा जाता है।",
    nadi ? {} : { fault: "नाड़ी दोष", parihar: nadiSoft });

  const total = koots.reduce((/** @type {number} */ s, /** @type {Shape2} */ k) => s + k.got, 0);
  const open = koots.filter((/** @type {Shape2} */ k) => k.fault && !k.parihar && k.id !== "gana");
  const band = total > 32 ? 3 : total > 24 ? 2 : total >= 18 ? 1 : 0;
  const verdict = {
    title: ["परंपरा की कसौटी पर मिलान कमज़ोर है", "मध्यम मिलान: परंपरा में स्वीकार्य", "उत्तम मिलान", "अति उत्तम मिलान"][band],
    text: [
      `36 में से ${fmt(total)} गुण मिले। परंपरा में 18 से कम गुण पर विवाह की सलाह नहीं दी जाती; ${[
        "ऐसे में केवल अंकों पर न रुकें: दोनों कुंडलियों का पूरा विचार (सप्तम भाव, शुक्र, गुरु और दशा) किसी अनुभवी ज्योतिषी से कराएँ।",
        "18 से 24 गुण का मिलान सामान्य और स्वीकार्य माना जाता है।",
        "25 से 32 गुण का मिलान उत्तम माना जाता है।",
        "32 से ऊपर का मिलान अति उत्तम माना जाता है।",
      ][band]}`,
      open.length ? `ध्यान रहे: ${open.map((/** @type {Shape2} */ k) => k.fault).join(" और ")} बना हुआ है और उसका कोई परिहार यहाँ नहीं मिलता। परंपरा इसे कुल अंकों से अलग, अपने में गंभीरता से देखती है।` : koots.some((/** @type {Shape2} */ k) => k.fault && k.parihar) ? "जो दोष बने हैं उनका परिहार मिलता है, इसलिए वे शिथिल माने जाते हैं; गुण वही गिने गए हैं जो तालिका देती है।" : "आठों कूटों में कोई बड़ा दोष नहीं बना।",
      "गुण मिलान मेल की एक कसौटी है, पूरा निर्णय नहीं। दोनों की समझ, परिवार, स्वास्थ्य और आपसी सहमति उतनी ही देखी जानी चाहिए।",
    ],
  };
  const has = (/** @type {string} */ m) => Boolean(m) && !m.startsWith("नहीं");
  const calm = (/** @type {string} */ m) => m.includes("शमित");
  const [mg, mw] = [g.mangal, w.mangal];
  const mangal = !mg || !mw
    ? null
    : !has(mg) && !has(mw)
      ? { tone: "ok", text: "दोनों कुंडलियों में मंगल दोष नहीं है।" }
      : has(mg) && has(mw)
        ? { tone: "ok", text: `दोनों कुंडलियों में मंगल दोष है (${G}: ${mg}; ${W}: ${mw})। परंपरा में दोनों ओर का मंगल दोष एक-दूसरे को शांत करता है, इसलिए यह मिलान में बाधा नहीं माना जाता।` }
        : calm(has(mg) ? mg : mw)
          ? { tone: "info", text: `${has(mg) ? G : W} की कुंडली में मंगल दोष है, पर वह उसी कुंडली में शमित है; दूसरी कुंडली में दोष नहीं है। शमित दोष मिलान में बाधा नहीं माना जाता।` }
          : { tone: "warn", text: `केवल ${has(mg) ? G : W} की कुंडली में मंगल दोष है; दूसरी में नहीं है। परंपरा में ऐसे मिलान पर विशेष विचार किया जाता है और विवाह से पहले मंगल की शांति (मंगलवार का व्रत, हनुमान चालीसा, मंगल का दान) की सलाह दी जाती है।` };
  /** @type {string[]} */ const notes = [];
  if (!byGender) notes.push("अष्टकूट की तालिकाएँ वर और वधू के क्रम से बनी हैं। यहाँ दोनों कुंडलियाँ पुरुष और स्त्री की नहीं हैं, इसलिए जो कुंडली खुली है वह पहले पक्ष (वर के स्थान) पर और चुनी हुई दूसरे पक्ष पर रखी गई है; वर्ण, वश्य और गण के गुण इसी क्रम पर निर्भर हैं।");
  for (const x of [g, w]) if (!x.timeKnown) notes.push(`${x.name || "एक कुंडली"} का जन्म समय ज्ञात नहीं है: चंद्र की स्थिति दोपहर 12 बजे की ली गई है। उस दिन चंद्र ने नक्षत्र या राशि बदली हो तो गुण बदल सकते हैं।`);
  notes.push("गुण दोनों की जन्म राशि और जन्म नक्षत्र (चंद्र की गणित से निकली स्थिति) से गिने गए हैं; नाम के अक्षर से नहीं।");
  const side = (/** @type {MoonOfOut} */ x) => ({ name: x.name, gender: x.gender, rashi: x.rashi, lord: P[x.lord], nakshatra: x.nakshatra, pada: x.pada, varna: x.varna, vashya: x.vashya, yoni: x.yoni, gana: x.gana, nadi: x.nadi, mangal: x.mangal, lon: x.lon });
  return { sides: [side(g), side(w)], labels: [G, W], byGender, total, max: 36, tone: ["low", "mid", "strong", "strong"][band], verdict, koots, mangal, notes };
}

module.exports = { milan, VASHYA_PTS, YONI, YONI_PTS, GANA, GANA_PTS };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/records").Stored} ReadD8d2bc31d7d8bf32Chart */
/** @typedef {import("../types/records").Stored} ReadD8d2bc31d7d8bf32Input */
/** @typedef {{ version?: number, made?: { by: string, at: string, asOf: string }, person?: { name: string, gender: string }, source?: Source, birth?: Birth, panchang?: string[][], avakhada?: string[][], lagna?: Lagna, planets: Planet[], charts?: Chart2[], vargas?: { cols: string[], rows: ((string | number)[])[], note: string }, summary?: { k: string, v: string, d: string }[], keyPoints?: unknown[], areas?: Area[], karakas?: { role: string, id: string }[], arudha?: { lagna: number, upapada: number }, houses?: House[], housesNote?: string, shadbala?: { rows: Row[], note: string }, ashtakavarga?: { rows: { id: string, by: number[], sum: number }[], total: number[] }, yogas?: Yoga[], doshas?: Dosha[], doshasNote?: string, dasha?: Dasha, sadesati?: { rows: string[][], note: string }, gochar?: { intro: string, rows: Row2[], notes: Note[] }, analysis?: unknown[], remedies?: Remedy[], remediesNote?: string, favourable?: string[][], numerology?: { rows: string[][], note: string }, cautions?: { title: string, text: string }[] }} Chart */
/** @typedef {{ name: string, pages: string, printed: string, ayanamsa: string, note: string }} Source */
/** @typedef {{ ymd?: number[], time?: string, place?: Place, utc?: string, timeKnown: boolean, rows?: string[][] }} Birth */
/** @typedef {{ name: string, lat: number, lon: number, zone: string }} Place */
/** @typedef {{ sign: number, deg: string, nak: string, pada: number, lord: string, lon: number }} Lagna */
/** @typedef {{ id: string, sign?: number, deg?: string, lon: number, nak?: string, pada?: number, house?: number, state?: string, dignity?: string, retro?: boolean, combust?: boolean, lords?: string, navamsa?: number, aspects?: number[], chalit?: number, note?: string }} Planet */
/** @typedef {{ id: string, title: string, sub: string, lagna: number, at: At, note: string }} Chart2 */
/** @typedef {{ su: number, mo: number, ma: number, me: number, ju: number, ve: number, sa: number, ra: number, ke: number }} At */
/** @typedef {{ id: string, title: string, houses: number[], value: number }} Area */
/** @typedef {{ n: number, sign: number, lord: string, lordId: string, lordIn: string, has: string, sees: string, sav: number, bala: number, rank: number, text: string }} House */
/** @typedef {{ id: string, rupa: number, need: number, ratio: number }} Row */
/** @typedef {{ name: string, kind: string, from: string, basis: string, effect: string, strength?: string }} Yoga */
/** @typedef {{ key: string, name?: string, status: string, tone?: string, basis?: string, detail?: string, remedy?: string }} Dosha */
/** @typedef {{ system: string, first: string, balance: number[], birth: number[] }} Dasha */
/** @typedef {{ id: string, graha: string, sign: string, signNo: number, house: string, when: string, spans: string[][], bindu: number | null, sav: number }} Row2 */
/** @typedef {{ id: string, topic: string, title: string, stance: string, side: string, text: string, weight?: number, counts?: boolean }} Note */
/** @typedef {{ id: string, planet: string, why: string, items: string[], mantra: string, ratna: string, japa: string, vedic: string, gayatri: string, stotra: string, day: string, daan: string, vrat: string, uparatna: string, rudraksha: string }} Remedy */
/** @typedef {{ name?: string, gender?: string, ymd?: number[], time?: string, timeKnown?: boolean, timeSure?: boolean, place?: Place, marital?: string, work?: string, concerns?: string[], questions?: Question[] }} Input */
/** @typedef {{ question: string, answer: string | number, options?: string[], explanation?: string, chapter?: string }} Question */
/** @typedef {{ chart: ReadD8d2bc31d7d8bf32Chart, input: ReadD8d2bc31d7d8bf32Input }} Shape */
/** @typedef {{ id: string, name: string, max: number, got: number, a: string, b: string, tone: string, what: string, why: string, means: string, fault?: string, parihar?: string }} Shape2 */
/** @typedef {NonNullable<ReturnType<typeof moonOf>>} MoonOfOut */

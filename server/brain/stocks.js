"use strict";
// TradeAI's reader · which stock is meant (2 Jan 2027). A symbol, a company's name, a nickname, a misspelling or a Hindi spelling in, one NSE
// symbol out; or several, when the words fit several. It never picks one of several by itself: the caller asks.
//
// Three sources, the surest first: the names below (how traders call the large companies), NSE's own list (symbol and company name), and
// closeness of spelling. The list of the day is handed in (`build`), so a company listed tomorrow is known tomorrow.

const { isDev, roman, letters, squash, far, slips } = require("./sound");

// symbol: the names it goes by. A name that fits several companies ("tata", "hdfc") is never written here: that is what makes it a question
/** @type {Record<string, string>} */
const NAMES = {
  RELIANCE: "reliance,ril,reliance industries,reliance ind,relience,रिलायंस,रिलायन्स", TCS: "tcs,tata consultancy,tata consultancy services,टाटा कंसल्टेंसी", INFY: "infosys,infy,infosis,infi,इन्फोसिस,इंफोसिस",
  HDFCBANK: "hdfc bank,hdfcbank,hdfcbnk,hdfc bk,एचडीएफसी बैंक", ICICIBANK: "icici bank,icicibank,icici bk,आईसीआईसीआई बैंक", SBIN: "sbi,sbin,state bank,state bank of india,sbi bank,स्टेट बैंक,एसबीआई,एसबीआई बैंक",
  AXISBANK: "axis bank,axis,axisbank,एक्सिस,एक्सिस बैंक", KOTAKBANK: "kotak,kotak bank,kotak mahindra,kotak mahindra bank,कोटक,कोटक बैंक,कोटक महिंद्रा", INDUSINDBK: "indusind,indusind bank,indus ind,इंडसइंड,इंडसइंड बैंक",
  YESBANK: "yes bank,yesbank,यस बैंक,येस बैंक", PNB: "pnb,punjab national bank,पीएनबी,पंजाब नेशनल बैंक", BANKBARODA: "bank of baroda,bob,bank baroda,baroda bank,बैंक ऑफ बड़ौदा,बैंक ऑफ़ बड़ौदा", CANBK: "canara bank,canara,canbk,केनरा बैंक,केनरा",
  IDFCFIRSTB: "idfc first,idfc first bank,idfc bank,idfc,आईडीएफसी,आईडीएफसी फर्स्ट", FEDERALBNK: "federal bank,फेडरल बैंक", UNIONBANK: "union bank,यूनियन बैंक", BANKINDIA: "bank of india,boi", IDBI: "idbi,idbi bank,आईडीबीआई", AUBANK: "au bank,au small finance", RBLBANK: "rbl,rbl bank,आरबीएल",
  INDIANB: "indian bank", CENTRALBK: "central bank,central bank of india", UCOBANK: "uco bank,uco", IOB: "iob,indian overseas bank", MAHABANK: "bank of maharashtra,maha bank", BANDHANBNK: "bandhan,bandhan bank,बंधन बैंक,बंधन",
  ITC: "itc,आईटीसी,आयटीसी", HINDUNILVR: "hul,hindustan unilever,hind unilever,unilever,हिंदुस्तान यूनिलीवर,हिन्दुस्तान यूनिलीवर,एचयूएल", NESTLEIND: "nestle,nestle india,नेस्ले,नेस्ले इंडिया", BRITANNIA: "britannia,britania,ब्रिटानिया", DABUR: "dabur,डाबर", MARICO: "marico,मैरिको",
  TATACONSUM: "tata consumer,tata tea", COLPAL: "colgate,colgate palmolive,कोलगेट", GODREJCP: "godrej consumer", UBL: "united breweries,ubl", UNITDSPR: "united spirits,mcdowell", VBL: "varun beverages,varun bev,वरुण बेवरेजेस",
  LT: "larsen,larsen and toubro,larsen toubro,l&t,l and t,lnt,लार्सन,एल एंड टी,एलएंडटी,एलटी", BHARTIARTL: "airtel,bharti airtel,bharti,एयरटेल,भारती एयरटेल,भारती", IDEA: "vodafone,vodafone idea,voda idea,voda,वोडाफोन,वोडाफोन आइडिया,वोडा आइडिया", INDUSTOWER: "indus tower,indus towers", 
  MARUTI: "maruti,mrti,maruti suzuki,maruthi,maruti suzuki india,मारुति,मारुती,मारुति सुजुकी", "M&M": "m&m,mahindra and mahindra,mahindra & mahindra,m and m,mnm,महिंद्रा एंड महिंद्रा,एम एंड एम", "BAJAJ-AUTO": "bajaj auto,बजाज ऑटो", EICHERMOT: "eicher,eicher motors,eicher motor,royal enfield,आयशर,आयशर मोटर्स",
  HEROMOTOCO: "hero motocorp,hero moto,hero,hero honda,हीरो,हीरो मोटोकॉर्प", TVSMOTOR: "tvs motor,tvs motors,tvs,टीवीएस,टीवीएस मोटर", ASHOKLEY: "ashok leyland,ashok ley,अशोक लेलैंड", MOTHERSON: "motherson,samvardhana motherson,मदरसन", BOSCHLTD: "bosch,बॉश", MRF: "mrf,एमआरएफ", APOLLOTYRE: "apollo tyre,apollo tyres,अपोलो टायर", BHARATFORG: "bharat forge,भारत फोर्ज", HYUNDAI: "hyundai,hyundai motor,ह्युंडई", OLAELEC: "ola electric,ola,ओला",
  TATASTEEL: "tata steel,tatasteel,tatastel,टाटा स्टील", JSWSTEEL: "jsw steel,jsw,जेएसडब्ल्यू स्टील,जेएसडब्ल्यू", HINDALCO: "hindalco,हिंडाल्को,हिंडालको", VEDL: "vedanta,vedl,वेदांता,वेदांत", SAIL: "steel authority,सेल इंडिया,स्टील अथॉरिटी", NMDC: "nmdc,एनएमडीसी", JINDALSTEL: "jindal steel,jspl,जिंदल स्टील", HINDZINC: "hindustan zinc,hind zinc,हिंदुस्तान जिंक", HINDCOPPER: "hindustan copper,hind copper,हिंदुस्तान कॉपर", NATIONALUM: "nalco,national aluminium,नाल्को",
  COALINDIA: "coal india,coalindia,coal,कोल इंडिया", ONGC: "ongc,oil and natural gas,ओएनजीसी", NTPC: "ntpc,एनटीपीसी", POWERGRID: "power grid,powergrid,pgcil,पावर ग्रिड,पावरग्रिड", TATAPOWER: "tata power,tatapower,टाटा पावर", ADANIPOWER: "adani power,adanipower,अडानी पावर,अदानी पावर", ADANIENT: "adani enterprises,adani enterprise,adani ent,adanient,अडानी एंटरप्राइजेज,अडानी एंटरप्राइज,अदानी एंटरप्राइजेज", ADANIPORTS: "adani ports,adani port,adaniports,अडानी पोर्ट्स,अडानी पोर्ट,अदानी पोर्ट्स,अदानी पोर्ट", ADANIGREEN: "adani green,अडानी ग्रीन,अदानी ग्रीन", ADANIENSOL: "adani energy,adani energy solutions,adani transmission", ATGL: "adani total gas,adani gas", AWL: "adani wilmar",
  GAIL: "gail,gail india,गेल,गेल इंडिया", IOC: "ioc,indian oil,iocl,indian oil corporation,इंडियन ऑयल,आईओसी", BPCL: "bpcl,bharat petroleum,बीपीसीएल,भारत पेट्रोलियम", HINDPETRO: "hpcl,hindustan petroleum,hind petro,एचपीसीएल,हिंदुस्तान पेट्रोलियम", OIL: "oil india,ऑयल इंडिया", PETRONET: "petronet,petronet lng,पेट्रोनेट", IGL: "igl,indraprastha gas", MGL: "mgl,mahanagar gas", JSWENERGY: "jsw energy,जेएसडब्ल्यू एनर्जी", NHPC: "nhpc,एनएचपीसी", SJVN: "sjvn,एसजेवीएन", TORNTPOWER: "torrent power", SUZLON: "suzlon,suzlan,suzlon energy,सुजलॉन,सुज़लॉन,सुजलोन", INOXWIND: "inox wind", RPOWER: "reliance power,r power,रिलायंस पावर", RELINFRA: "reliance infra,reliance infrastructure", TATATECH: "tata technologies,tata tech,टाटा टेक", TATAELXSI: "tata elxsi,टाटा एलेक्सी", TATACHEM: "tata chemicals,tata chemical,टाटा केमिकल्स", TATACOMM: "tata communications",
  WIPRO: "wipro,wirpo,विप्रो", HCLTECH: "hcl tech,hcl,hcl technologies,hcltech,एचसीएल,एचसीएल टेक", TECHM: "tech mahindra,techm,tech m,टेक महिंद्रा,टेक महिन्द्रा", LTIM: "lti mindtree,ltimindtree,mindtree,माइंडट्री", PERSISTENT: "persistent,persistent systems", COFORGE: "coforge,कोफोर्ज", MPHASIS: "mphasis,एम्फेसिस", OFSS: "oracle financial", KPITTECH: "kpit,kpit tech", 
  SUNPHARMA: "sun pharma,sunpharma,sun pharmaceutical,सन फार्मा,सनफार्मा", CIPLA: "cipla,सिप्ला", DRREDDY: "dr reddy,dr reddys,dr reddy's,drreddy,dr. reddy,डॉ रेड्डी,डॉक्टर रेड्डी,डॉ रेड्डीज", DIVISLAB: "divis,divis lab,divi's,divis labs,divis laboratories,डिवीज लैब,डिविस लैब,डिवीस लैब", LUPIN: "lupin,ल्यूपिन,लुपिन", AUROPHARMA: "aurobindo,aurobindo pharma,auro pharma,अरबिंदो", ZYDUSLIFE: "zydus,zydus life,cadila,जाइडस", TORNTPHARM: "torrent pharma", ALKEM: "alkem,alkem lab", BIOCON: "biocon,बायोकॉन", GLENMARK: "glenmark,ग्लेनमार्क", MANKIND: "mankind,mankind pharma,मैनकाइंड", APOLLOHOSP: "apollo hospital,apollo hospitals,अपोलो हॉस्पिटल,अपोलो", MAXHEALTH: "max health,max healthcare", FORTIS: "fortis,fortis healthcare",
  BAJFINANCE: "bajaj finance,bajfinance,baj finance,bajaj fin,बजाज फाइनेंस,बजाज फाइनैंस", BAJAJFINSV: "bajaj finserv,bajajfinsv,बजाज फिनसर्व", HDFCLIFE: "hdfc life,एचडीएफसी लाइफ", HDFCAMC: "hdfc amc,एचडीएफसी एएमसी", SBILIFE: "sbi life,एसबीआई लाइफ", SBICARD: "sbi card,sbi cards,एसबीआई कार्ड", ICICIPRULI: "icici pru,icici prudential,icici pru life", ICICIGI: "icici lombard", LICI: "lic,lici,life insurance corporation,एलआईसी", LICHSGFIN: "lic housing,lic housing finance", CHOLAFIN: "chola,cholamandalam", SHRIRAMFIN: "shriram finance,shriram fin,श्रीराम फाइनेंस", MUTHOOTFIN: "muthoot,muthoot finance,मुथूट,मुथूट फाइनेंस", MANAPPURAM: "manappuram,मणप्पुरम", PFC: "pfc,power finance,पीएफसी", RECLTD: "rec,rec ltd,आरईसी", JIOFIN: "jio financial,jio finance,jio fin,jio,जियो,जियो फाइनेंशियल,जियो फाइनेंस", IRFC: "irfc,indian railway finance,आईआरएफसी", IREDA: "ireda,इरेडा", HUDCO: "hudco,हुडको", ANGELONE: "angel one,angel broking,एंजेल वन", BSE: "bse ltd,bse limited", CDSL: "cdsl,सीडीएसएल", MCX: "mcx ltd", CAMS: "cams", POLICYBZR: "policybazaar,policy bazaar,pb fintech,पॉलिसीबाजार", PAYTM: "paytm,one97,one 97,पेटीएम", LTF: "l&t finance,lt finance",
  TITAN: "titan,टाइटन", ASIANPAINT: "asian paints,asian paint,asianpaint,asianpaints,एशियन पेंट्स,एशियन पेंट", BERGEPAINT: "berger,berger paints,बर्जर", PIDILITIND: "pidilite,fevicol,पिडिलाइट", HAVELLS: "havells,हैवेल्स", VOLTAS: "voltas,वोल्टास", DIXON: "dixon,dixon tech,डिक्सन", POLYCAB: "polycab,पॉलीकैब", KEI: "kei industries", CROMPTON: "crompton,क्रॉम्पटन", BLUESTARCO: "blue star,ब्लू स्टार", TRENT: "trent,zudio,ट्रेंट", DMART: "dmart,d mart,avenue supermarts,avenue supermart,डीमार्ट,डी मार्ट", PAGEIND: "page industries,jockey", ABFRL: "aditya birla fashion", NYKAA: "nykaa,nyka,नायका", ETERNAL: "zomato,eternal,zomto,ज़ोमैटो,जोमैटो,इटर्नल", SWIGGY: "swiggy,स्विगी", INDHOTEL: "indian hotels,taj hotel", JUBLFOOD: "jubilant food,jubilant foodworks,dominos,जुबिलेंट", IRCTC: "irctc,आईआरसीटीसी", INDIGO: "indigo,interglobe,interglobe aviation,इंडिगो", NAUKRI: "naukri,info edge,नौकरी", DELHIVERY: "delhivery,डेल्हीवरी", CONCOR: "concor,container corporation,कॉनकोर",
  ULTRACEMCO: "ultratech,ultratech cement,ultra tech,अल्ट्राटेक,अल्ट्राटेक सीमेंट", AMBUJACEM: "ambuja,ambuja cement,ambuja cements,अंबुजा,अंबुजा सीमेंट", ACC: "acc,acc cement,एसीसी", SHREECEM: "shree cement,श्री सीमेंट", DALBHARAT: "dalmia,dalmia bharat", GRASIM: "grasim,ग्रासिम", DLF: "dlf,डीएलएफ", GODREJPROP: "godrej properties,godrej property,गोदरेज प्रॉपर्टीज", LODHA: "lodha,macrotech", OBEROIRLTY: "oberoi,oberoi realty", PRESTIGE: "prestige,prestige estates",
  BEL: "bel,bharat electronics,बीईएल,भारत इलेक्ट्रॉनिक्स", HAL: "hal,hindustan aeronautics,एचएएल,हिंदुस्तान एयरोनॉटिक्स", BHEL: "bhel,bharat heavy,bharat heavy electricals,भेल", BDL: "bdl,bharat dynamics,भारत डायनामिक्स", MAZDOCK: "mazagon,mazagon dock,mazdock,मझगांव डॉक,मझगांव", COCHINSHIP: "cochin shipyard,कोचीन शिपयार्ड", GRSE: "grse,garden reach", BEML: "beml", RVNL: "rvnl,rail vikas,rail vikas nigam,आरवीएनएल,रेल विकास", IRCON: "ircon,इरकॉन", RITES: "rites ltd", RAILTEL: "railtel,रेलटेल", TITAGARH: "titagarh", NBCC: "nbcc,एनबीसीसी", SIEMENS: "siemens,सीमेंस", ABB: "abb,एबीबी", CUMMINSIND: "cummins,cummins india", CGPOWER: "cg power,सीजी पावर", THERMAX: "thermax",
  GMRAIRPORT: "gmr,gmr airport,gmr airports,gmr infra,जीएमआर", UPL: "upl,यूपीएल", PIIND: "pi industries", SRF: "srf,एसआरएफ", DEEPAKNTR: "deepak nitrite,दीपक नाइट्राइट", COROMANDEL: "coromandel", CHAMBLFERT: "chambal,chambal fertiliser", TATAINVEST: "tata investment", BAJAJHFL: "bajaj housing,bajaj housing finance,बजाज हाउसिंग", BAJAJHLDNG: "bajaj holdings", ZEEL: "zee,zee entertainment,ज़ी,जी एंटरटेनमेंट", PVRINOX: "pvr,pvr inox,inox", SUNTV: "sun tv", KALYANKJIL: "kalyan,kalyan jewellers,कल्याण ज्वैलर्स", EXIDEIND: "exide,exide industries,एक्साइड",
  MFSL: "max financial", ASTRAL: "astral,astral pipes,एस्ट्रल,एस्ट्राल", SUPREMEIND: "supreme industries", WAAREEENER: "waaree,waaree energies,वारी", NTPCGREEN: "ntpc green,ntpc green energy,एनटीपीसी ग्रीन", TRIDENT: "trident,ट्राइडेंट", JPPOWER: "jp power,jaiprakash power,जेपी पावर", GTLINFRA: "gtl,gtl infra", SOUTHBANK: "south indian bank,साउथ इंडियन बैंक", HFCL: "hfcl", TTML: "tata teleservices,ttml", MMTC: "mmtc", "M&MFIN": "mahindra finance,m&m finance,महिंद्रा फाइनेंस",
};

// a house with several listed companies: its name alone is a question, and these are what is offered, the most traded first
/** @type {Record<string, string[]>} */
const HOUSES = {
  hdfc: ["HDFCBANK", "HDFCLIFE", "HDFCAMC"], tata: ["TATASTEEL", "TATAPOWER", "TCS", "TATACONSUM"], adani: ["ADANIENT", "ADANIPORTS", "ADANIPOWER", "ADANIGREEN"], bajaj: ["BAJFINANCE", "BAJAJFINSV", "BAJAJ-AUTO"],
  icici: ["ICICIBANK", "ICICIPRULI", "ICICIGI"], mahindra: ["M&M", "TECHM", "M&MFIN"], birla: ["ABCAPITAL", "ABFRL", "ULTRACEMCO", "GRASIM"], jindal: ["JINDALSTEL", "JSWSTEEL", "JSL"], godrej: ["GODREJCP", "GODREJPROP"], torrent: ["TORNTPHARM", "TORNTPOWER"],
  "aditya birla": ["ABCAPITAL", "ABFRL", "ULTRACEMCO", "GRASIM"], "tata motors": ["TMPV", "TMCV"], tatamotors: ["TMPV", "TMCV"], "hindustan": ["HINDUNILVR", "HAL", "HINDPETRO", "HINDZINC"],
};
/** @type {Record<string, string>} */ const HOUSE_HI = { एचडीएफसी: "hdfc", टाटा: "tata", अडानी: "adani", अदानी: "adani", बजाज: "bajaj", आईसीआईसीआई: "icici", महिंद्रा: "mahindra", महिन्द्रा: "mahindra", बिड़ला: "birla", बिरला: "birla", जिंदल: "jindal", जिन्दल: "jindal", गोदरेज: "godrej", "टाटा मोटर्स": "tata motors", हिंदुस्तान: "hindustan", "आदित्य बिड़ला": "aditya birla" };

const LARGE = require("../market/index-snapshots.json").indices;
const EVERYDAY = new Set(LARGE.nifty500);
const key = (/** @type {string} */ phrase) => phrase.split(/\s+/).map((w) => (isDev(w) ? letters(w).toLowerCase() || squash(roman(w)) : squash(w))).filter(Boolean).join(" ");

/** A company's own name without the words that say nothing about which company it is. */
const DROP = new Set(["ltd", "limited", "the", "co", "corp", "corporation", "company", "of", "and"]);
const words = (/** @type {string} */ n) => String(n || "").toLowerCase().replace(/&/g, " and ").split(/[^a-z0-9]+/).filter((w) => w && !DROP.has(w));

/**
 * The look-up for one day's list of stocks. @param {{ s?: string, n?: string, k?: string }[]} instruments Kite's NSE list ({ s, n, k })
 */
function build(instruments = []) {
  /** @type {Map<string, string[]>} */ const phrases = new Map(); // "hdfc bank" → ["HDFCBANK"]
  /** @type {Set<string>} */ const symbols = new Set();
  const listed = instruments.filter((i) => i && i.s && (!i.k || i.k === "EQ") && !/-[A-Z0-9]{2}$| |^(NIFTY|BANKNIFTY|FINNIFTY|SENSEX)/.test(String(i.s))); // shares only: an index is not a stock
  for (const i of listed) symbols.add(String(i.s));
  const whole = symbols.size > 300; // a short list (a test, a day with no list) does not say what is not listed
  if (!whole) for (const s of EVERYDAY) symbols.add(s);
  const known = (/** @type {string} */ s) => !whole || symbols.has(s);
  for (const [s, list] of Object.entries(NAMES)) if (known(s)) for (const n of list.split(",")) phrases.set(key(n), [s]);
  for (const s of symbols) if (EVERYDAY.has(s) && !phrases.has(key(s))) phrases.set(key(s), [s]);
  for (const [h, list] of [...Object.entries(HOUSES), ...Object.entries(HOUSE_HI).map(([k, v]) => /** @type {[string, string[]]} */ ([k, HOUSES[v]]))]) {
    const l = list.filter(known);
    if (l.length) phrases.set(key(h), l);
  }
  // NSE's own names: the whole name, and its first two words when only one large company begins with them
  /** @type {Map<string, Set<string>>} */ const heads = new Map();
  for (const i of listed) {
    const w = words(String(i.n || ""));
    if (!w.length) continue;
    const full = w.map(squash).join(" ");
    if (!phrases.has(full) && w.length > 1) phrases.set(full, [String(i.s)]);
    for (const n of [1, 2]) if (w.length >= n && (n > 1 || w[0].length >= 5)) {
      const h = w.slice(0, n).map(squash).join(" ");
      (heads.get(h) || /** @type {Set<string>} */ (heads.set(h, new Set()).get(h))).add(String(i.s));
    }
  }
  for (const [h, set] of heads) {
    if (phrases.has(h)) continue;
    const big = [...set].filter((s) => EVERYDAY.has(s));
    const list = big.length ? big : [...set];
    if (list.length <= 4) phrases.set(h, list);
  }
  /** @type {Map<string, string[]>} */ const byLen = new Map();
  for (const p of phrases.keys()) if (!p.includes(" ") && p.length >= 4) {
    const k = p[0];
    (byLen.get(k) || /** @type {string[]} */ (byLen.set(k, []).get(k))).push(p);
  }
  /** @type {Map<string, string[]>} */ const joined = new Map(); // "bajaj finance" → "bajajfinans", for a slip inside a longer name
  for (const p of phrases.keys()) if (p.includes(" ") && p.length >= 8) (joined.get(p[0]) || /** @type {string[]} */ (joined.set(p[0], []).get(p[0]))).push(p);
  return { symbols, phrases, byLen, joined };
}

/** One to four words as a stock, exactly. Returns the symbols they fit, or null. */
function exact(/** @type {Index} */ index, /** @type {string[]} */ span) {
  const k = key(span.join(" "));
  const hit = index.phrases.get(k) || (span.length > 1 ? index.phrases.get(k.replace(/ /g, "")) : undefined);
  if (hit) return hit;
  if (span.length !== 1) return null;
  const up = span[0].toUpperCase();
  return EVERYDAY.has(up) && index.symbols.has(up) ? [up] : null;
}

/** One misspelt word. → { list, slips } | null: every name at the smallest distance, so two equally close ones are both named. */
function near(/** @type {Index} */ index, /** @type {string} */ word) {
  const k = key(word);
  const cap = slips(k.length) || (k.length === 4 ? 1 : 0); // four letters: only one left out, or two swapped
  if (!cap || /\d/.test(k)) return null;
  let best = cap + 1;
  /** @type {Set<string>} */ let found = new Set();
  for (const p of index.byLen.get(k[0]) || []) {
    if (Math.abs(p.length - k.length) > cap || (k.length === 4 && p.length < 4)) continue;
    const d = far(k, p, cap);
    if (d > cap || d > best || (k.length === 4 && p.length === 4 && d && [...k].sort().join("") !== [...p].sort().join(""))) continue;
    if (d < best) {
      best = d;
      found = new Set();
    }
    for (const s of /** @type {string[]} */ (index.phrases.get(p))) found.add(s);
  }
  return found.size ? { list: [...found].slice(0, 4), slips: best } : null;
}

/** Two words whose second is misspelt: "bajaj finanace". The first must be right. */
function nearTwo(/** @type {Index} */ index, /** @type {string} */ a, /** @type {string} */ b) {
  const ka = key(a);
  const kb = key(b);
  if (kb.length < 4 || /\d/.test(kb)) return null;
  for (const p of index.joined.get(ka[0]) || []) {
    const w = p.split(" ");
    if (w.length === 2 && w[0] === ka && far(kb, w[1], slips(kb.length)) <= slips(kb.length)) return { list: /** @type {string[]} */ (index.phrases.get(p)), slips: 1 };
  }
  return null;
}

module.exports = { build, exact, near, nearTwo, NAMES, HOUSES, EVERYDAY, key };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {ReturnType<typeof build>} Index */

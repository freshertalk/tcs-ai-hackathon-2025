"use strict";
// TradeAI · the trader's own way of speaking (11 Dec 2026, the owner: "in natural English or Hinglish or in Hindi if users
// asks anything or gives any commands it will act upon without fail").
//
// TradeAI answers a data question at once from the desk's own figures, with no model (route.js). Its router reads English.
// This file gives it Hindi (Devanagari) and Hinglish: a question is turned into a ROUTING GLOSS, a rough line of English
// words the router's own patterns understand. "SBIN ka bhav kya hai" → "SBIN price"; "आज का P&L दिखाओ" → "my p&l today
// show". The gloss is never shown and never sent to a model: the trader's own words are what a model reads.
//
// It also says where a message belongs:
//   · a COMMAND (an order, a stop-loss, a trailing stop, the Trading switch, an alert, the watchlist, the day's goal) goes to
//     the order desk (server/chattrade), where a model reads the trader's words, the code checks them, and NOTHING is done
//     before the trader's own press on a card;
//   · everything else is a question for the analyst (data first, a model only for judgement).
// This is a signpost, not an order reader: it never works out a stock, a side, a quantity or a price. A message sent to the
// wrong desk is handed back by that desk (the order desk's ask_analyst; the analyst's "Prepare this as an order" button).
//
// Nothing here reads a file, a clock or the network.

/* ─────────────────────────────────────────────────────────────── Devanagari → Latin ─────────────────────────────────── */
// The trading words a Hindi speaker types, each as it is usually written in Latin letters (so the Hinglish table below reads
// it). A word not listed is spelled out letter by letter (rough, but enough for a name or an English word written in Hindi).
/** @type {Record<string, string>} */ const HINDI = {
  // people and things
  मेरा: "mera", मेरी: "meri", मेरे: "mere", मुझे: "mujhe", मैं: "main", हम: "hum", हमारा: "hamara", हमारी: "hamari", अपना: "apna", अपनी: "apni", अपने: "apne", आप: "aap", तुम: "tum",
  का: "ka", की: "ki", के: "ke", को: "ko", में: "mein", मे: "me", पर: "par", पे: "pe", से: "se", तक: "tak", और: "aur", या: "ya", भी: "bhi", तो: "to", ही: "hi", ने: "ne", लिए: "liye", वाला: "wala", वाली: "wali", वाले: "wale",
  है: "hai", हैं: "hain", था: "tha", थी: "thi", हो: "ho", होगा: "hoga", होगी: "hogi", रहा: "raha", रही: "rahi", रहे: "rahe", गया: "gaya", गई: "gayi", गए: "gaye",
  // asking
  क्या: "kya", क्यों: "kyon", क्यूँ: "kyon", क्यूं: "kyon", कब: "kab", कहाँ: "kahan", कहां: "kahan", कैसा: "kaisa", कैसी: "kaisi", कैसे: "kaise", कितना: "kitna", कितनी: "kitni", कितने: "kitne", कौन: "kaun", कौनसा: "kaunsa", किस: "kis", किधर: "kidhar",
  चाहिए: "chahiye", सकता: "sakta", सकते: "sakte", सकती: "sakti", लगता: "lagta", सही: "sahi", ठीक: "theek", अच्छा: "accha", बेहतर: "behtar", खराब: "kharab",
  // doing
  दिखाओ: "dikhao", दिखा: "dikha", दिखाइए: "dikhao", बताओ: "batao", बता: "bata", बताइए: "batao", दो: "do", दे: "de", दीजिए: "do", करो: "karo", कर: "kar", करें: "karo", करना: "karna", करूं: "karu", करूँ: "karu", कीजिए: "karo", करदो: "kardo",
  खरीद: "kharid", खरीदो: "kharido", खरीदना: "kharidna", खरीदें: "kharido", खरीदूं: "kharidu", खरीदूँ: "kharidu", ले: "le", लो: "lo", लेना: "lena", लूं: "lu", लूँ: "lu", उठाओ: "uthao",
  बेच: "bech", बेचो: "becho", बेचना: "bechna", बेचें: "becho", बेचूं: "bechu", बेचूँ: "bechu",
  निकाल: "nikal", निकालो: "nikalo", निकलो: "niklo", निकलूं: "niklu", निकलूँ: "niklu", निकलना: "nikalna", काट: "kaat", काटो: "kaato",
  लगा: "laga", लगाओ: "lagao", लगाना: "lagana", हटा: "hata", हटाओ: "hatao", बदल: "badal", बदलो: "badlo", रद्द: "cancel", रोक: "rok", रोको: "roko", रखो: "rakho", रखूं: "rakhu", रखूँ: "rakhu", रखना: "rakhna",
  बंद: "band", चालू: "chalu", शुरू: "shuru", खोलो: "kholo", खोल: "khol", जोड़ो: "jodo", जोड़: "jod", डालो: "daalo", डाल: "daal", सेट: "set", भेजो: "bhejo",
  जाएगा: "jayega", जायेगा: "jayega", जाएगी: "jayegi", बढ़ेगा: "badhega", गिरेगा: "girega", चढ़ेगा: "chadhega", टूटेगा: "tootega", खुलेगा: "khulega", खुला: "khula", चल: "chal",
  // the market's words
  भाव: "bhav", दाम: "daam", कीमत: "kimat", रेट: "rate", प्राइस: "price", बाजार: "bazaar", बाज़ार: "bazaar", मार्केट: "market", शेयर: "share", शेयर्स: "shares", स्टॉक: "stock", स्टॉक्स: "stocks",
  पोजीशन: "position", पोज़िशन: "position", पोजिशन: "position", पोजीशंस: "positions", ऑर्डर: "order", आर्डर: "order", ऑर्डर्स: "orders", मार्जिन: "margin", फंड: "fund", फंड्स: "funds", पैसा: "paisa", पैसे: "paise", बैलेंस: "balance",
  मुनाफा: "munafa", मुनाफ़ा: "munafa", फायदा: "fayda", फ़ायदा: "fayda", प्रॉफिट: "profit", नुकसान: "nuksan", घाटा: "ghata", लॉस: "loss", कमाया: "kamaya", कमाई: "kamai", हिसाब: "hisaab",
  स्टॉप: "stop", स्टॉपलॉस: "stoploss", ट्रेलिंग: "trailing", ट्रेल: "trail", टारगेट: "target", लक्ष्य: "target", लिमिट: "limit", एंट्री: "entry", एग्जिट: "exit", एक्जिट: "exit",
  सपोर्ट: "support", रेजिस्टेंस: "resistance", लेवल: "level", लेवल्स: "levels", ट्रेंड: "trend", वॉल्यूम: "volume", डिलीवरी: "delivery", इंट्राडे: "intraday", ट्रेडिंग: "trading", ट्रेड: "trade",
  सेक्टर: "sector", निफ्टी: "nifty", सेंसेक्स: "sensex", बैंकनिफ्टी: "banknifty", खबर: "khabar", ख़बर: "khabar", समाचार: "samachar", न्यूज़: "news", न्यूज: "news",
  रिसर्च: "research", जानकारी: "jankari", विश्लेषण: "analysis", एनालिसिस: "analysis", पूर्वानुमान: "forecast", अनुमान: "forecast", सलाह: "salah", राय: "rai",
  अलर्ट: "alert", वॉचलिस्ट: "watchlist", स्विच: "switch", ऑन: "on", ऑफ: "off", ऑफ़: "off", किल: "kill", गोल: "goal", चार्ट: "chart", स्क्रीन: "screen", डेस्क: "desk",
  // time and size
  आज: "aaj", कल: "kal", अभी: "abhi", अब: "ab", सुबह: "subah", शाम: "shaam", हफ्ता: "hafta", हफ्ते: "hafte", महीना: "mahina", छुट्टी: "chutti",
  आधा: "aadha", आधी: "aadhi", पूरा: "pura", पूरी: "puri", सब: "sab", सारा: "sara", सारे: "sare", सभी: "sabhi", कुछ: "kuch", थोड़ा: "thoda", ज्यादा: "zyada", ज़्यादा: "zyada",
  सौ: "sau", हजार: "hazaar", हज़ार: "hazaar", लाख: "lakh", करोड़: "crore", रुपये: "rupees", रुपए: "rupees", रुपया: "rupees", रु: "rs",
  ऊपर: "upar", नीचे: "niche", पास: "paas", बाद: "baad", पहले: "pehle", हाँ: "haan", हां: "haan", नहीं: "nahi", मत: "mat", कृपया: "please", जी: "ji",
};

// Companies as they are written in Hindi → the NSE symbol (checked against the day's instrument list before it is used).
/** @type {Record<string, string>} */ const HINDI_NAMES = {
  रिलायंस: "RELIANCE", एसबीआई: "SBIN", "स्टेट बैंक": "SBIN", टीसीएस: "TCS", इन्फोसिस: "INFY", इंफोसिस: "INFY", इन्फी: "INFY", विप्रो: "WIPRO", आईटीसी: "ITC",
  "एचडीएफसी बैंक": "HDFCBANK", एचडीएफसी: "HDFCBANK", "आईसीआईसीआई बैंक": "ICICIBANK", आईसीआईसीआई: "ICICIBANK", "एक्सिस बैंक": "AXISBANK", एक्सिस: "AXISBANK", कोटक: "KOTAKBANK", "कोटक बैंक": "KOTAKBANK",
  "टाटा स्टील": "TATASTEEL", "टाटा मोटर्स": "TATAMOTORS", "टाटा पावर": "TATAPOWER", एयरटेल: "BHARTIARTL", मारुति: "MARUTI", "बजाज फाइनेंस": "BAJFINANCE", "सन फार्मा": "SUNPHARMA",
  एनटीपीसी: "NTPC", ओएनजीसी: "ONGC", "कोल इंडिया": "COALINDIA", "पावर ग्रिड": "POWERGRID", हिंडाल्को: "HINDALCO", वेदांता: "VEDL", पीएनबी: "PNB", "बैंक ऑफ बड़ौदा": "BANKBARODA",
  एचसीएल: "HCLTECH", "टेक महिंद्रा": "TECHM", टाइटन: "TITAN", "एशियन पेंट्स": "ASIANPAINT", एलएंडटी: "LT", लार्सन: "LT", "हिंदुस्तान यूनिलीवर": "HINDUNILVR", एचयूएल: "HINDUNILVR",
  "जेएसडब्ल्यू स्टील": "JSWSTEEL", बीपीसीएल: "BPCL", आईओसी: "IOC", डीएलएफ: "DLF", सिप्ला: "CIPLA", ल्यूपिन: "LUPIN", "इंडसइंड बैंक": "INDUSINDBK", "यस बैंक": "YESBANK", "हिंदुस्तान कॉपर": "HINDCOPPER",
};

// How people name the large stocks in Latin letters → the NSE symbol (checked against the instrument list before it is used).
/** @type {Record<string, string>} */ const NICKNAMES = {
  sbi: "SBIN", "state bank": "SBIN", "state bank of india": "SBIN", ril: "RELIANCE", reliance: "RELIANCE", infosys: "INFY", infy: "INFY", tcs: "TCS", wipro: "WIPRO",
  "hdfc bank": "HDFCBANK", hdfcbank: "HDFCBANK", hdfc: "HDFCBANK", "icici bank": "ICICIBANK", icici: "ICICIBANK", "axis bank": "AXISBANK", axis: "AXISBANK", "kotak bank": "KOTAKBANK", kotak: "KOTAKBANK", "kotak mahindra": "KOTAKBANK",
  airtel: "BHARTIARTL", "bharti airtel": "BHARTIARTL", bharti: "BHARTIARTL", maruti: "MARUTI", "maruti suzuki": "MARUTI", "l&t": "LT", larsen: "LT", "larsen and toubro": "LT", "m&m": "M&M", mahindra: "M&M",
  hul: "HINDUNILVR", "hindustan unilever": "HINDUNILVR", "bajaj finance": "BAJFINANCE", "bajaj finserv": "BAJAJFINSV", "bajaj auto": "BAJAJ-AUTO", "sun pharma": "SUNPHARMA", "dr reddy": "DRREDDY", "dr reddys": "DRREDDY",
  "tata steel": "TATASTEEL", "tata motors": "TATAMOTORS", "tata power": "TATAPOWER", "tata consumer": "TATACONSUM", "tata elxsi": "TATAELXSI", titan: "TITAN", "asian paints": "ASIANPAINT", "asian paint": "ASIANPAINT",
  "coal india": "COALINDIA", "power grid": "POWERGRID", "jsw steel": "JSWSTEEL", vedanta: "VEDL", hindalco: "HINDALCO", "hind copper": "HINDCOPPER", "hindustan copper": "HINDCOPPER", "tech mahindra": "TECHM", "hcl tech": "HCLTECH", hcl: "HCLTECH",
  "bank of baroda": "BANKBARODA", bob: "BANKBARODA", "punjab national bank": "PNB", indusind: "INDUSINDBK", "indusind bank": "INDUSINDBK", "yes bank": "YESBANK", "idfc first": "IDFCFIRSTB", "federal bank": "FEDERALBNK",
  "adani enterprises": "ADANIENT", "adani ports": "ADANIPORTS", "adani power": "ADANIPOWER", "adani green": "ADANIGREEN", ultratech: "ULTRACEMCO", "ultratech cement": "ULTRACEMCO", nestle: "NESTLEIND", britannia: "BRITANNIA",
  "hero motocorp": "HEROMOTOCO", eicher: "EICHERMOT", "eicher motors": "EICHERMOT", "tvs motor": "TVSMOTOR", "ashok leyland": "ASHOKLEY", cipla: "CIPLA", lupin: "LUPIN", divis: "DIVISLAB",
  "indian oil": "IOC", "bharat petroleum": "BPCL", "hindustan petroleum": "HINDPETRO", hpcl: "HINDPETRO", "bharat electronics": "BEL", irctc: "IRCTC", paytm: "PAYTM", zomato: "ETERNAL", eternal: "ETERNAL",
  "sbi life": "SBILIFE", "hdfc life": "HDFCLIFE", "icici pru": "ICICIPRULI", "icici lombard": "ICICIGI", "jio financial": "JIOFIN", "jio fin": "JIOFIN", dmart: "DMART", "avenue supermarts": "DMART", pidilite: "PIDILITIND",
};

const DEVANAGARI = /[ऀ-ॿ]/;
const DEV_RUN = /[ऀ-ॿ]+(?:[ \t]+[ऀ-ॿ]+)*/g;
const DEV_DIGITS = "०१२३४५६७८९";

// a rough letter-by-letter spelling for a word the table above does not hold
/** @type {Record<string, string>} */ const CONS = { क: "k", ख: "kh", ग: "g", घ: "gh", ङ: "n", च: "ch", छ: "chh", ज: "j", झ: "jh", ञ: "n", ट: "t", ठ: "th", ड: "d", ढ: "dh", ण: "n", त: "t", थ: "th", द: "d", ध: "dh", न: "n", प: "p", फ: "ph", ब: "b", भ: "bh", म: "m", य: "y", र: "r", ल: "l", व: "v", श: "sh", ष: "sh", स: "s", ह: "h" };
/** @type {Record<string, string>} */ const NUKTA_CONS = { क: "q", ख: "kh", ग: "g", ज: "z", ड: "d", ढ: "dh", फ: "f" };
/** @type {Record<string, string>} */ const VOWELS = { अ: "a", आ: "aa", इ: "i", ई: "ee", उ: "u", ऊ: "oo", ए: "e", ऐ: "ai", ओ: "o", औ: "au", ऋ: "ri", ऑ: "o" };
/** @type {Record<string, string>} */ const MATRAS = { "ा": "a", "ि": "i", "ी": "i", "ु": "u", "ू": "u", "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ृ": "ri", "ॉ": "o", "ॅ": "e" };
const VIRAMA = "्";
const NUKTA = "़";
const NASAL = new Set(["ं", "ँ"]);
function spell(/** @type {string} */ word) {
  let out = "";
  const chars = [...String(word).normalize("NFD")];
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i];
    let base = CONS[ch];
    if (base !== undefined && chars[i + 1] === NUKTA) {
      base = NUKTA_CONS[ch] || base;
      i += 1;
    }
    const next = chars[i + 1];
    if (base !== undefined) {
      out += base;
      if (next === VIRAMA) i += 1;
      else if (MATRAS[next] !== undefined) {
        out += MATRAS[next];
        i += 1;
      } else if (i + 1 < chars.length && !NASAL.has(next)) out += "a"; // the vowel a consonant carries, except at the end of the word
    } else if (VOWELS[ch] !== undefined) out += VOWELS[ch];
    else if (NASAL.has(ch)) out += "n";
    else if (DEV_DIGITS.includes(ch)) out += String(DEV_DIGITS.indexOf(ch));
  }
  return out;
}

/** Hindi written in Devanagari → the same words in Latin letters (company names → their NSE symbol). Other text is left alone. */
function latin(/** @type {string} */ text) {
  let t = String(text || "");
  if (!DEVANAGARI.test(t)) return t;
  t = t.normalize("NFC").replace(/[०-९]/g, (d) => String(DEV_DIGITS.indexOf(d))).replace(/[।॥]/g, ". ");
  // company names first, the longest first ("एचडीएफसी बैंक" before "एचडीएफसी")
  for (const name of Object.keys(HINDI_NAMES).sort((a, b) => b.length - a.length)) if (t.includes(name)) t = t.split(name).join(` ${HINDI_NAMES[name]} `);
  return t
    .replace(DEV_RUN, (run) =>
      run
        .split(/[ \t]+/)
        .map((w) => (HINDI[w] !== undefined ? HINDI[w] : spell(w)))
        .join(" ")
    )
    .replace(/[ \t]+/g, " ");
}

/* ─────────────────────────────────────────────────────────────── Hinglish → the router's English ────────────────────── */
// In order. Each right-hand side is written in the words route.js and tradeai.js already look for.
/** @type {[RegExp, string][]} */
const PHRASES = [
  // the day and the account
  [/\b(aaj|aj) (ka|ki|ke) (p ?& ?l|pnl|pl|profit|loss|munafa|fayda|nuksan|ghata|hisaab|kamai)(?![a-z])/g, " my p&l today "],
  [/\b(aaj|aj|abhi tak) kitna (kamaya|profit|loss|munafa|fayda|nuksan|gaya|gawaya|bana|hua)\b/g, " my p&l today "],
  [/\bkitna (kamaya|kamaye|profit hua|loss hua|nuksan hua|munafa hua)\b/g, " my p&l today "],
  [/\b(mera|meri|mere|apna|apni) (p ?& ?l|pnl|profit|loss|munafa|nuksan|hisaab)(?![a-z])/g, " my p&l today "],
  [/\b(mera|meri|mere|apna|apni|apne) (position|positions|sauda|saude)\b/g, " my positions "],
  [/\b(mera|meri|mere|apna|apni|apne) holdings?\b/g, " my holdings "],
  [/\b(mere|apne) paas kya (kya )?(hai|pada hai)\b/g, " my positions "],
  [/\b(position|positions|sauda|saude) (dikhao|dikha do|batao|bata do|kya hai|kya hain)\b/g, " my positions "],
  [/\b(mera|meri|mere|apna|apne) (order|orders)\b/g, " my orders "],
  [/\b(pending|khule|open) (order|orders)\b/g, " pending orders "],
  [/\b(order|orders) (dikhao|dikha do|batao|bata do)\b/g, " my orders "],
  // "kitna paisa lagau SBIN me", "SBIN ke kitne share lu": the size of a trade, not the money in the account (1 Jan 2027)
  [/\bkitn[aei] (?:(?:paisa|paise|paisay|rupaye|rupay|rupees|rs|money|capital|amount|share|shares|stock|stocks|qty|quantity) )?(?:ka |ke |ki |ko |me |mein |main |tak )?(?:lagau|lagaun|lagaoon|lagana|lagane|lagaye|lagaya jaye|daalu|dalu|daalun|dalna|invest karu|invest karun|invest karna|lu|lun|loon|le lu|lena|lene|kharidu|khareedu|kharidun|kharidna|kharidne|buy karu|buy karun)\b(?: (?:chahiye|sahi hai|sahi rahega|theek hai))?/g, " how much should i buy "],
  [/\bkitn[aei] (?:(?:share|shares|stock|stocks|qty|quantity) )?short (?:karu|karun|karna)\b(?: chahiye)?/g, " how many can i short "],
  [/\b(margin|fund|funds|paisa|paise|balance|cash) kitn[aei]\b/g, " margin "],
  [/\bkitn[aei] (margin|fund|funds|paisa|paise|balance|cash)\b/g, " margin "],
  [/\b(mera|meri|mere) (alert|alerts)\b/g, " my alerts "],
  [/\b(daily|aaj ka|aaj ke|mera) (target|goal|lakshya) (kitna|kahan|kya|pura)\b/g, " how am i doing my daily target "],
  [/\b(target|goal) (kitna )?(pura|poora|hua|bacha)\b/g, " how am i doing my daily target "],
  // the market
  [/\b(market|bazaar|bajar|bazar) (kaisa|kaisi|kaise|kya) (hai|chal raha hai|chal rha hai|chal raha|lag raha hai|h)\b/g, " how is the market "],
  [/\b(market|bazaar|bajar|bazar) (ka|ki) (haal|halat|mood|sthiti|chaal)\b/g, " how is the market "],
  [/\b(kal|aaj|aj) (market|bazaar|bajar|bazar) (khula|khulega|chalu|open|band|bandh)\b/g, " is the market open tomorrow market holiday "],
  [/\b(kal|aaj|aj) (chutti|chhutti|holiday) (hai|h)\b/g, " market holiday "],
  [/\b(market|bazaar) (kab|kitne baje) (khulega|khulta|band hoga|band hota)\b/g, " when is the next trading day "],
  [/\b(market|nifty) (kaise|kaisa) khulega\b/g, " how will the market open "],
  [/\b(aaj|aj) (ka )?(market|bazaar|bajar|bazar)\b/g, " market today "],
  [/\bnifty (kaisa|kaise|kahan|kya) (hai|chal raha hai|chal raha|h)\b/g, " nifty today "],
  [/\b(kaun ?s[aei]|kon ?s[aei]|kis) (sector|sectors) (chal|aage|upar|tej|strong|majboot|leading)\b/g, " which sectors leading "],
  [/\b(kaun ?s[aei]|kon ?s[aei]) (sector|sectors)\b/g, " which sectors "],
  [/\b(khabar|khabre|khabrein|samachar)\b/g, " news "],
  // one stock
  [/\b(bhav|bhaav|bhao|daam|dam|kimat|keemat|rate|price) (kya|kitn[aei]|batao|bata do|dikhao)( hai| h| chal raha hai)?\b/g, " price "],
  [/\b(kitne|kis) (ka|pe|par|me|mein|bhav|rate) (hai|chal raha hai|chal raha|mil raha hai|h)\b/g, " price "],
  [/\b(kya|kahan|kis bhav) (chal|trade ho) (raha|rha|rahi) (hai|h)\b/g, " price "],
  [/\b(bhav|bhaav|bhao|daam|kimat|keemat)\b/g, " price "],
  [/\b(upar|uper|oopar) (jayega|jaega) ya (niche|neeche)( jayega| jaega)?\b/g, " forecast which way "],
  [/\b(badhega|chadhega|upar jayega) ya (girega|tootega|niche jayega)\b/g, " forecast which way "],
  [/\b(kahan|kidhar|kaha|kahaan) (tak )?(jayega|jaega|jayegi|jaayega|ja sakta hai)\b/g, " forecast which way "],
  [/\b(badhega|chadhega|girega|tootega|upar jayega|niche jayega)\b/g, " forecast which way "],
  [/\b(target|tgt) (kya|kitna|kahan) (hai|h|hoga|rakhu|rakhun|rakhe)\b/g, " target for forecast "],
  [/\bkya lagta hai\b/g, " what do you think forecast "],
  [/\b(support|resistance) (kahan|kaha|kya|kitna) (hai|h)\b/g, " support resistance levels for "],
  [/\b(ke|ki|ka) (level|levels)\b/g, " levels for "],
  [/\b(ke baare (me|mein|main)|ke bare (me|mein|main)) (batao|bata do|bataiye|jankari do|research karo)\b/g, " research tell me about detailed "],
  [/\b(research|analysis|vishleshan) (karo|kar do|kardo|karke batao|chahiye|do)\b/g, " research analysis detailed "],
  [/\b(poori|puri|sari|saari|full|detail) (jankari|detail|research|kundli|kundali)\b/g, " research detailed "],
  [/\b(detail|vistar) (me|mein|main|se) (batao|bata do|samjhao)\b/g, " detailed explain "],
  [/\bdelivery kitn[aei]\b/g, " delivery percentage "],
  // judgement
  [/\b(le ?lu|le ?lun|lelu|kharid ?lu|kharidu|khareedu|lena chahiye|kharidna chahiye|khareedna chahiye|le sakte hain|le sakta hu|lena sahi|lena theek)( kya)?\b/g, " should i buy "],
  [/\b(bech ?du|bechu|bech dena chahiye|bechna chahiye|nikal jau|nikal jaun|nikal jana chahiye)( kya)?\b/g, " should i sell exit "],
  [/\b(hold|rakhu|rakhun|rakhe rahu|pakde rahu|rakhna chahiye) (karu|karun|kya|ya)\b/g, " should i hold "],
  [/\b(?:(?:profit )?(?:exit|book|sell)|profit book) kab (?:karu|karun|karoon|kare|karen|karna|karna chahiye)\b|\bkab (?:(?:profit )?(?:exit|book|sell)|profit book) (?:karu|karun|karoon|kare|karen|karna|karna chahiye)\b/g, " when should i exit "],
  [/\b(kab|kahan) (nikalu|niklu|nikalun|bechu|bechun|exit karu|exit karun|book karu|book karun|nikalna chahiye|bechna chahiye)\b/g, " when should i exit "],
  [/\b(sl|stop ?loss|stoploss) (kahan|kaha|kitna|kya) (rakhu|rakhun|rakhe|lagau|lagaun|hona chahiye|rakhna chahiye)\b/g, " where should i put my stop "],
  [/\b(kya|ab kya) (karu|karun|karna chahiye|kare|karein)\b/g, " what should i do "],
  [/\b(sahi|theek|thik|accha|acha|badhiya) (rahega|hai kya|hoga|time hai|samay hai)\b/g, " is it a good time should i "],
  [/\b(kyon|kyun|kyu|kyo|kis wajah se|kis karan)\b/g, " why "],
  [/\b(salah|rai|raay|sujhav|suggestion) (do|dijiye|chahiye|batao)\b/g, " advice recommend "],
  [/\b(kaun ?s[aei]|kon ?s[aei]) (accha|acha|behtar|better|badhiya|majboot|strong) (hai|h|rahega)\b/g, " which is better compare "],
  // lists and the day
  [/\b(aaj|aj) (kya|kaun ?s[aei]|kon ?s[aei]|kis)( stock| share)? (trade|kharidu|lu|le|lena|karu)( karu| karun)?\b/g, " what should i trade today "],
  // the order words typed as two (a signpost for the order desk; the order itself is read there, by a model)
  [/\b(le lo|le le|lelo|le lena|lena hai|leni hai|lene hain|utha lo|uthalo|kharid lo|kharid le|khareed lo|kharid do|kharid lena|kharidna hai|khareedna hai)\b/g, " buy "],
  [/\b(bech do|bech de|bechdo|bech dena|bechna hai|bech lo|bech dalo)\b/g, " sell "],
  [/\b(nikal do|nikal de|nikaldo|nikal lo|nikal jao|nikalna hai|kaat do|kaat de|kaatdo|exit kar do|exit kardo|exit karo|square off kar do|square off karo)\b/g, " exit "],
  [/\b(cancel kar do|cancel kardo|cancel karo|radd kar do|radd karo|hata do|hatado)\b/g, " cancel "],
  [/\b(aaj|aj) (ke|ka) (stock|stocks|share|shares|picks)\b/g, " stocks of the day "],
  [/\b(watchlist|watch list) (dikhao|dikha do|batao|me kya|mein kya|ka haal|scan karo|kaisi hai)\b/g, " show my watchlist "],
  [/\b(kitne|kitni|kitna) (share|shares|quantity|qty|maal)( lu| lun| lena| kharidu| le sakta| lene chahiye)?\b/g, " how many shares "],
  [/\b(aaj ka haal|din ka haal|subah ki briefing|briefing do|brief do|brief karo|aaj ka brief|haal batao)\b/g, " brief me "],
  [/\b(kaisa|kaise) chal raha (hai|h) (mera|aaj ka) (din|trading)\b/g, " how am i doing "],
  // screens
  [/\b(kholo|khol do|open karo) (chart|desk|screen|page)\b/g, " open desk "],
  [/\b(chart|desk|screen|page) (kholo|khol do|open karo|dikhao|dikha do)\b/g, " open desk "],
];

// one word → the router's word
/** @type {Record<string, string>} */ const WORDS = {
  aaj: "today", aj: "today", abhi: "now", ab: "now", kal: "tomorrow", subah: "morning", hafta: "week", hafte: "week", mahina: "month", mahine: "month",
  mera: "my", meri: "my", mere: "my", apna: "my", apni: "my", apne: "my", hamara: "my", hamari: "my",
  dikhao: "show", dikha: "show", dikhaiye: "show", batao: "tell me", bata: "tell me", bataiye: "tell me", samjhao: "explain", samjha: "explain",
  munafa: "profit", fayda: "profit", nafa: "profit", kamai: "profit", nuksan: "loss", ghata: "loss", ghaata: "loss",
  bazaar: "market", bajar: "market", bazar: "market", maal: "shares", sauda: "position", saude: "positions",
  kharid: "buy", kharido: "buy", khareed: "buy", khareedo: "buy", kharidna: "buy", khareedna: "buy", lelo: "buy", uthao: "buy", uthalo: "buy",
  bech: "sell", becho: "sell", bechna: "sell", bechdo: "sell", nikal: "exit", nikalo: "exit", niklo: "exit", nikaldo: "exit", kaat: "exit", kaato: "exit", kaatdo: "exit",
  lagao: "place", lagado: "place", lagana: "place", hatao: "remove", hatado: "remove", badlo: "change", badal: "change", badaldo: "change", radd: "cancel",
  chalu: "on", shuru: "on", bandh: "off", aadha: "half", aadhi: "half", pura: "all", puri: "all", poora: "all", poori: "all", sab: "all", sara: "all", sare: "all", saare: "all", sabhi: "all",
  upar: "above", uper: "above", oopar: "above", niche: "below", neeche: "below", jankari: "research", salah: "advice", rai: "opinion", chutti: "holiday", chhutti: "holiday",
  kitna: "how much", kitni: "how much", kitne: "how many", kab: "when", kahan: "where", kaha: "where", kaisa: "how is", kaisi: "how is", kaise: "how", kaun: "which", kaunsa: "which", konsa: "which",
};

// words that carry no meaning for the router (and must not be mistaken for a stock's symbol)
const DROP = new Set("ka ki ke ko me mein main mai pe par se tak aur bhi to toh hi ne na hai hain h tha thi ho hoga hogi raha rahi rahe rha rhi gaya gayi gaye kya ji bhai yaar zara jara please pls plz kripya karo kar kardo kijiye kariye do de dena dijiye lo le lena liye wala wali wale ek ye yeh wo woh iska uska isko usko inko unko hum aap tum mujhe mujhko humko chahiye sakta sakte sakti hu hun hoon rs rupees rupaye rupay rupee bacha bachi bache".split(" "));

// is there Hinglish in it? (words that do not appear in an English question)
const HINGLISH = /\b(le lena|le lo|aaye|aaya|uthao|utha lo|buying karo|bhai|wala|wali|hai|hain|kya|ka|ki|ke|ko|mein|karo|kardo|kar do|kar de|karu|karun|karna|dikhao|dikha do|batao|bata do|mera|meri|mere|apna|apni|aaj|aj|kal|kab|abhi|kitna|kitni|kitne|kahan|kaisa|kaisi|kaise|kaun|kyon|kyun|kyu|chahiye|bhav|bhaav|daam|kharid\w*|khareed\w*|bech|bech[oduae]\w*|nikal\w*|lelo|le lo|le lu|lu kya|lagao|laga do|hatao|hata do|badlo|badal do|band karo|band kar|chalu|bazaar|bajar|munafa|nuksan|fayda|paisa|paise|aadha|aadhi|pura|poora|sab|upar|niche|neeche|jayega|badhega|girega|rakhu|rakhun|nahi|haan|yaar|daal do|daalo|rupay|rupaye)\b/;

/** A message in Hindi or Hinglish → the rough English line the router reads. English is returned as it is. */
function gloss(/** @type {string} */ text) {
  const raw = String(text || "");
  // 1 Jan 2027: the point and the commas inside a number are part of it: "stop 807.85" reached the desk as "807 85", "20,000" as "20 000"
  const whole = latin(raw).replace(/(?<![\d.,])\d{1,2}(?:,\d{2,3})+(?![\d])|(?<![\d.,])\d{3}(?:,000)+(?![\d])/g, (x) => x.replace(/,/g, ""));
  const before = ` ${whole.replace(/(?<=\d)\.(?=\d)|[?!.,;:()"“”‘’]+/g, (x, i, all) => (x === "." && /\d/.test(all[i - 1] || "") && /\d/.test(all[i + 1] || "") ? x : " ")).replace(/\s+/g, " ").trim()} `;
  let t = before.toLowerCase();
  // nothing Hindi about it: an English question is left exactly as it was typed
  if (!DEVANAGARI.test(raw) && !HINGLISH.test(t)) return raw;
  /** @type {string[]} */ const kept = [];
  const keep = (/** @type {string} */ to) => ` \u0001${kept.push(to.trim()) - 1}\u0001 `;
  for (const [re, to] of PHRASES) t = t.replace(re, () => keep(to));
  /** @type {string[]} */ const out = [];
  for (const w of t.split(/\s+/).filter(Boolean)) {
    const k = /^\u0001(\d+)\u0001$/.exec(w);
    if (k) out.push(kept[Number(k[1])]);
    else if (WORDS[w] !== undefined) out.push(WORDS[w]);
    else if (!DROP.has(w)) out.push(w);
  }
  // a symbol typed in capitals (or put in by the Hindi name table) stays in capitals, so it is still read as a symbol
  const caps = new Set((before.match(/\b[A-Z][A-Z0-9&-]{1,19}\b/g) || []).map((w) => w.toLowerCase()));
  return out.map((w) => (caps.has(w) ? w.toUpperCase() : w)).join(" ").replace(/\s+/g, " ").trim();
}

/** "hi" Hindi in Devanagari · "hinglish" Hindi in Latin letters · "en". */
function language(/** @type {string} */ text) {
  const t = String(text || "");
  if (DEVANAGARI.test(t)) return "hi";
  return HINGLISH.test(` ${t.toLowerCase()} `) ? "hinglish" : "en";
}

/* ─────────────────────────────────────────────────────────────── stocks named in words ──────────────────────────────── */
/**
 * The NSE symbols a message names by company name or nickname ("sbi", "hdfc bank", "टाटा स्टील", "tata motors").
 * @param has  (symbol) => boolean: is it in today's instrument list? A name whose symbol is not listed is ignored.
 */
function namedSymbols(/** @type {string} */ text, /** @type {(x: string) => boolean} */ has, /** @type {{ limit?: number }} */ { limit = 3 } = {}) {
  const t = ` ${latin(text).toLowerCase().replace(/[^a-z0-9&\-\s]/g, " ").replace(/\s+/g, " ").trim()} `;
  /** @type {{ at: number, sym: string }[]} */ const found = [];
  const put = (/** @type {number} */ at, /** @type {string} */ sym) => {
    if (sym && has(sym) && !found.some((f) => f.sym === sym)) found.push({ at, sym });
  };
  // the Hindi name table writes the symbol itself into the text
  for (const sym of new Set(Object.values(HINDI_NAMES))) {
    const i = t.indexOf(` ${sym.toLowerCase()} `);
    if (i >= 0) put(i, sym);
  }
  /** @type {number[][]} */ const taken = [];
  for (const name of Object.keys(NICKNAMES).sort((a, b) => b.length - a.length)) {
    const i = t.indexOf(` ${name} `);
    if (i < 0 || taken.some(([a, b]) => i < b && i + name.length + 1 > a)) continue; // "hdfc" inside "hdfc bank" is not a second name
    if (has(NICKNAMES[name])) {
      taken.push([i, i + name.length + 1]);
      put(i, NICKNAMES[name]);
    }
  }
  // two words that together are a symbol: "tata steel" → TATASTEEL, "coal india" → COALINDIA
  const words = t.trim().split(" ");
  let pos = 0;
  for (let i = 0; i < words.length - 1; i += 1) {
    const joined = `${words[i]}${words[i + 1]}`.toUpperCase();
    const span = words[i].length + words[i + 1].length + 1;
    if (joined.length >= 6 && /^[A-Z]+$/.test(joined) && has(joined) && !taken.some(([a, b]) => pos < b && pos + span > a)) put(pos, joined);
    pos += words[i].length + 1;
  }
  return found.sort((a, b) => a.at - b.at).slice(0, limit).map((f) => f.sym);
}

/** The symbol a whole phrase is a known name of ("hdfc bank", "sbi"), or "": "hdfc ergo" is the name of no stock here. */
function nameOf(/** @type {string} */ phrase) {
  const t = latin(phrase).toLowerCase().replace(/[^a-z0-9&\-\s]/g, " ").replace(/\b(ltd|limited)\b/g, " ").replace(/\s+/g, " ").trim();
  return Object.prototype.hasOwnProperty.call(NICKNAMES, t) ? NICKNAMES[t] : "";
}

/* ─────────────────────────────────────────────────────────────── a command, or a question? ──────────────────────────── */
// Read on the gloss (so Hindi and Hinglish count too) and on the Latin form of the trader's own words.
const STRONG_VERB = /\b(buy|sell|short|exit|square.?off|squareoff|cover|cancel|go long|go short|open (a |an |one )?(new )?(long|short)|close (my|all|the|it|that|this|them|everything|half|position|\d+)|get (me )?out|book (my |the |half |all |partial |some )?profits?|purchase|pick up|long \d+|dump|bid \d+|invest|flatten|cut (all|my|the|half)|kill (all|the|my)|uthao|utha lo|buying|selling|bikwali|kharid\w*|khareed\w*|bech\w*|scale (in|out)|add (to|more)|get (me )?\d+|take \d+|use .{0,20}margin|repeat the last order|same again|pledge|convert|straddle|strangle|positions?\w* (band|close|khatam|kaat)|(remove|delete|hata\w*) .{0,30}orders?)\b/;
// slips of the keyboard that still mean an order when a number follows ("by 10 sbi", "buyy 20 wipro", "bought 20 infy now")
const SLIP = /^\s*(by|bye|buyy|byu|buuy|bu|bought|sold|sel|sll|sale|selll|purchse|purchas|purchace|exitt|ext)\s?\d|^\s*(buy|sell)\d/;
// Hinglish puts the verb last: "bse pe 10 reliance lo", "693 aaye to 50 le lena"
const TAIL_VERB = /\b(lo|le|lelo|le lo|lena|le lena|lu|uthao|becho|bech|nikalo|kaato)\s*[.!]?\s*$/;
const WEAK_VERB = /\b(make|order|place|put|set|add|reduce|book|change|modify|move|shift|trail|trailing|stop.?loss|stoploss|sl|target|tgt|limit order|iceberg|average)\b/;
const IMPERATIVE = /\b(karo|kar do|kardo|kar de|karde|kar dena|kijiye|kariye|laga do|lagado|lagao|laga de|daal do|daal de|hata do|hatado|hatao|le lo|lelo|bech do|bechdo|nikal do|nikaldo|kaat do|kaatdo|rakh do|rakhdo|place|please|pls|plz|now|abhi|turant|immediately|right away|fatafat|jaldi)\b/;
const QUANTITY = /\b\d[\d,.]*\s?(k|l|lakh|lac|cr|crore|hazaar|hazar|thousand|shares?|qty|quantity|lots?|rs|rupees|%|percent)?\b/;
const SIZE_WORD = /\b(half|all|everything|full|entire|quarter|double|usual size|same size)\b/;
// a judgement or an explanation is asked for: the analyst's
const ASKS = /\b(should|shall|worth (it|buying|selling|a|the)|good (time|idea|buy|stock)|is it|would it|will it|why|when (should|will|do|did|is|are|can|to)|where should|where do|which|what if|what (do|did|would|should|is|are|about|have|has|was|were)|(did|have|has) (i|we|it)|how many|kitn[aei]|kya (maine|mene|humne)|how (is|are|about|much is|will|do|does)|opinion|advice|advise|suggest|suggestion|recommend|explain|think|analysis|analy[sz]e|research|forecast|predict|outlook|compare|news|better|safe|risky|kyon|kyun|kyu|kab|chahiye|sahi rahega|theek rahega|kaisa|kaise|lagta|salah|rai)\b/;
const JUDGE = /\b(should|shall|worth (it|buying|selling|a|the)|why|chahiye|sahi rahega|theek rahega|good (time|idea)|what if|opinion|advice|recommend)\b/;
// 1 Jan 2027: a verb of trading inside a plain question. These went to the order desk, which read them with its own model and handed
// them back: the same answer, one model's wait later. The first list whatever else is said; the second only when no number stands in it.
const TRADE = "(?:buy|sell|short|long|purchase|kharid\\w*|khareed\\w*|bech\\w*)";
const QUESTION = new RegExp(`\\b(?:layak|layak wale|laayak) (?:stocks?|shares?)\\b|\\b${TRADE}(?: (?:karu|karun|karoon|kare|karen|karna|lu|loon|du|doon))? (?:or|ya|vs) (?:a |to |not )?${TRADE}\\b|\\b(?:stocks?|shares?|kya|what|trades?) (?:to|for) (?:a )?(?:quick )?(?:${TRADE}|buying|selling|shorting|trade|intraday)\\b|\\bbest (?:stocks?|shares?|trades?|pick)\\b`);
const QUESTION_NO_SIZE = new RegExp(`^ ?kya (?:main|mai|mein|hum) .*\\b(?:sakta|sakte|sakti)\\b|\\b(?:is|are) .{2,30} (?:a|an) (?:good |strong )?${TRADE}\\b|^ ?can (?:i|we) ${TRADE}\\b|\\b${TRADE}(?:ing)? (?:signals?|pressure|calls?|side|zones?|volumes?|interest)\\b|^ ?how (?:to|do i|can i|do we)\\b`);
// asked politely, it is still a command
const POLITE = /\b(can you|could you|will you|would you|please|pls|plz|kya aap|kya tum|kar sakte|kar doge|kar dijiye|kijiye|kripya)\b/;
// the desk's controls: these go to the order desk whether typed as a command or as a question about their state
const CONTROL = new RegExp(
  [
    "\\btrading (switch )?(ko )?(on|off|chalu|band|bandh|shuru)\\b",
    "\\b(turn|switch|make|keep|put) (the )?trading (switch )?(on|off)\\b",
    "\\b(turn|switch) (on|off) (the )?trading\\b",
    "\\btrading switch\\b",
    "\\b(stop|halt|pause|resume|start|rok do|roko) (all |the )?trading\\b",
    "\\btrading (rok|roko|rok do|stop|shuru)\\b",
    "\\bis trading (on|off|live)\\b",
    "\\bkill ?switch\\b",
    "\\b(risk )?guardian\\b",
    "\\btrailing\\b",
    "\\btrail\\b",
    "\\b(is|are) (my|all) .{0,40}protected\\b",
    // 11 Dec 2026: "am I protected?", "do I have a stop on SBIN?", "sab positions pe SL laga hai kya" (the desk's own reading: get_protection)
    "\\bam i (fully |all )?(protected|covered|safe)\\b",
    "\\b(do i have|have i got|is there|have i) (a |an |any )?(stop|sl|stop ?loss)\\b",
    "\\b(stop ?loss|sl) (laga|lagi|lage|lagaa) (hai|hain|hua|hui|hue)\\b",
    "\\b(protected|covered|surakshit|safe) (hai|hain|hu|hoon) (kya|na)\\b",
    "\\b(set|add|create|put|place|remove|delete) (an? |the |my )?(price )?alerts?\\b",
    "\\balert me\\b",
    "\\b\\d[\\d,.]* .{0,40}\\b(to|toh) (mujhe )?(bata|batao|batana|bata do|bata dena|alert|inform)",
    "\\b\\d[\\d,.]* .{0,30}\\balert\\b",
    "\\b(put|keep|rakho|rakh do|daalo|daal do) .{0,40}\\bwatch ?list\\b",
    "\\b(daily|aaj ka|aaj ki|todays?|today's|day's) (goal|target|stop|loss limit|loss stop) .{0,30}(set|rakho|kar do|karo|badlo|change|\\d)",
    "\\b(tell|notify|ping|inform|remind) me (when|if|once|as soon as)\\b",
    "\\b(cross|touch|pahunch|pahunche|aaye|aa jaye|jaye|gire|toote|tute|break|hit) .{0,24}(to|toh) (mujhe )?(bata|batana|bata do|bata dena|alert|inform|tell)",
    "\\balerts? (laga|lagao|laga do|set|add|bana|bana do|bhejo|karo|kar do|hatao|hata do|place|remove)\\b",
    "\\b(add|remove|daal|daalo|daal do|jod|jodo|hatao|hata do|nikal|nikalo|place|exit) .{0,40}watch ?list\\b",
    "\\bwatch ?list (me|mein|main|mai|se) .{0,40}(add|daal|daalo|daal do|jod|jodo|hatao|hata do|remove|nikal|nikalo|place)\\b",
    "\\b(set|change|badlo|badal do|rakho|kar do|place) .{0,30}(goal|target|loss limit) .{0,20}(%|percent|pct|\\d)",
    "\\b(daily|aaj ka|today) (goal|target) .{0,30}(set|rakho|kar do|karo|badlo|change)\\b",
  ].join("|")
);
// 1 Jan 2027: an exit is never kept waiting for a model to read it. A message that begins with closing something goes to the order desk at
// once, misspelt or with a reason or a question behind it ("exit sbin and tell me why it fell"); so does one that ends with it.
const LEAVE = "(?:close|clos|clsoe|exit|exitt|exti|cut|liquidate|flatten|square ?off|sqaure ?off|squre ?off|squar ?off|sq\\.? ?off|trim|lighten|get rid of|get (?:me )?out of|(?:i )?(?:want|need) (?:to (?:get|be) )?out of|out of|sell|sel|cover|covr|cancel|cancle|cancl)";
// what is closed: a word for the position, a number, a known name, or one word (a stock) with nothing behind it that makes it a subject
const WHAT = `(?:it|them|this|that|both|all|every|everything|half|(?:a |one )?(?:third|quarter|half)|my|(?:the |these |those |any |open )*(?:positions?|trades?|orders?|stocks?|longs?|shorts?|rest|sl|stop ?loss|stop|target|lot)|now|\\d+(?! (?:trades|days|times|calls|stocks|paise|percent|%))|(?:${Object.keys(NICKNAMES).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).sort((x, y) => y.length - x.length).join("|")})|[a-z0-9&-]{2,20}(?=[,.;!]| (?:$|to \\d|now\\b|please|pls|plz|jaldi|abhi|at\\b|if\\b|when\\b|before|after|by\\b|and\\b|because|fully|completely|(?:half|position|trade|short|long|immediately|today)\\b))(?! trades))`;
const LEAVES = new RegExp(`^ ?(?:(?:please|pls|plz|ok|okay|now|abhi|jaldi|quick|quickly|just|can you|could you) )*${LEAVE} (?!(?:price|prices|rate|above|below|near|to|at|on|off|yesterday|today|value|call|calls|range|strategy|plan|point|points|levels?|target|load|time|timing|guard|polls?|signals?|pressure|side|zones?|volumes?|interest|interview|story|losses|late|early|ratio|options?|date|or|vs|if|when|how|what|why|debt) )${WHAT}(?:[ ,.;!]|$)`);
const LEAVES_LAST = /[,;.!]\s*(?:so |then |just |please |pls )*(?:exit|close|sell|square ?off|sq ?off|cover|cut) (?:it|them|all|everything|now|half|my)\b[^?]*$/i;
const LEAVES_HINDI = /^ (?:i )?want out (?:now )?$|\b(?:se|mein se) (?:niklo|nikal jao|nikalo) $|\b(?:cut|exit|close|cover|square ?off) (?:karo|kar ?do|kar de) $|\bband (?:karo|kar ?do|kar de|kar)\b|\b(?:sl|stop ?loss|stop) (?:to|at|ko) (?:cost|break ?even|my entry|entry)\b/;
const ASKS_ADVICE = /\b(which|better|kaun ?s[aei]|hota hai|matlab|meaning|or (?:hold|keep|wait|buy|sell)|should|shall|chahiye|worth|sahi rahega|theek rahega|good (?:time|idea))\b/;

// short answers to a question the order desk asked, or about a card that is waiting
const FOLLOW = /^\s*(yes|yeah|yep|ya|haan|han|ha|ji|ji haan|ok|okay|theek hai|thik hai|sahi hai|no|nahi|nahin|nope|cancel|rehne do|chhodo|confirm|kar do|kardo|done|go ahead|proceed|same|wahi|dono|both|first|second|pehla|dusra|market|limit|sl|sl-m|long|short|buy|sell|exit|\d[\d,.]*\s?(k|l|lakh|cr|shares?|qty|%)?|make it .{1,24}|.{0,24} kar do|.{0,24} karo)\s*[.!]?\s*$/i;

/**
 * Where a typed message belongs.
 * @param text      the trader's own words
 * @param pending   the order desk's last turn in this chat, if it is still open: { question: bool, card: bool }
 * Returns { to: "trade" | "ask", why, kind: "order" | "control" | "follow" | "" }
 */
// 11 Dec 2026: "open the SBIN chart", "watchlist kholo", "journal pe le chalo": the order desk answers with a link to the
// screen (open_screen). "Show my positions" is NOT here: that is an instant answer of the analyst's, with the figures.
const SCREEN_NOUN = "(chart|charts|desk|page|screen|watch ?list|journal|screener|calendar|research|positions?|orders?|order book|risk guardian|home|dashboard|setup|trade setup)";
const SCREEN = new RegExp(
  [
    `^ ?(please |pls |plz )?(open|go to|goto|take me to|navigate to|launch|bring up) (?!(positions?|orders?) ?$).{0,40}\\b${SCREEN_NOUN}\\b`,
    `\\b${SCREEN_NOUN} (ko |pe |par )?(kholo|khol do|khol|kholna|open karo|open kar do|le chalo|pe chalo|par chalo)\\b`,
    `\\b(chart|charts|screen|page) (dikhao|dikha do|dikhana)\\b`,
  ].join("|"),
  "i"
);

function desk(/** @type {string} */ text, /** @type {{ pending?: { question: boolean, card: boolean } | null }} */ { pending = null } = {}) {
  const raw = String(text || "").trim();
  if (!raw) return { to: "ask", why: "", kind: "" };
  const lat = ` ${latin(raw).toLowerCase().replace(/[.,;:()"“”‘’]+/g, " ").replace(/\s+/g, " ")} `;
  const g = ` ${gloss(raw).toLowerCase()} `;
  const both = `${lat}|${g}`;
  // the order desk asked a question: the next message answers it (it hands back anything that is not an answer)
  if (pending && pending.question) return { to: "trade", kind: "follow", why: "An answer to the order desk's question." };
  // "how does a trailing stop work?" is a lesson, not a control ("can you…" and "is trading on?" still are)
  const lesson = /\b(how (do|does|to)|what is an?|what are|kya hota|kya hoti|kaise kaam|explain|meaning of|matlab)\b/.test(both) && !POLITE.test(both);
  const advice = lesson || JUDGE.test(both) || /\b(where|when|kahan|kab) (should|do|to|shall)\b/.test(both);
  if ((CONTROL.test(lat) || CONTROL.test(g)) && !advice) return { to: "trade", kind: "control", why: "A control of the desk (the Trading switch, a trailing stop, an alert, the watchlist, the day's goal)." };
  if (SCREEN.test(lat) && !advice) return { to: "trade", kind: "screen", why: "A screen to open: the order desk answers with its link." };
  if (!ASKS_ADVICE.test(both) && (LEAVES.test(`${lat} `.replace(/\s+/g, " ")) || LEAVES.test(` ${latin(raw).toLowerCase().split(/[,;?.!]/)[0].replace(/\s+/g, " ").trim()} `) || LEAVES_LAST.test(raw) || LEAVES_HINDI.test(lat))) return { to: "trade", kind: "order", why: "An instruction to close or cancel: the order desk prepares a card for your confirmation." };
  const strong = STRONG_VERB.test(both) || /\bsab(hi)? (kuch )?(band|bandh) (kar do|kardo|karo)\b/.test(lat);
  const weak = WEAK_VERB.test(both) || /\bstop (laga|lagao|lagado|rakho|rakh do)\b/.test(lat);
  const asks = ASKS.test(both) || /\?\s*$/.test(raw) || QUESTION.test(both) || (!/\d/.test(lat) && QUESTION_NO_SIZE.test(lat));
  const polite = POLITE.test(both);
  const sized = QUANTITY.test(lat) || SIZE_WORD.test(both);
  const imperative = IMPERATIVE.test(lat);
  if (pending && pending.card && FOLLOW.test(raw) && !asks) return { to: "trade", kind: "follow", why: "About the card that is waiting." };
  if (!asks && (SLIP.test(lat.trim()) || (TAIL_VERB.test(lat.trim()) && QUANTITY.test(lat)))) return { to: "trade", kind: "order", why: "An instruction to trade: the order desk prepares a card for your confirmation." };
  if (strong && (!asks || (polite && !JUDGE.test(both)))) return { to: "trade", kind: "order", why: "An instruction to trade: the order desk prepares a card for your confirmation." };
  if (weak && !asks && (sized || imperative)) return { to: "trade", kind: "order", why: "An instruction about an order: the order desk prepares a card for your confirmation." };
  return { to: "ask", why: "", kind: "" };
}

/** Does a question read like something the order desk could act on? (the analyst's answer then offers "Prepare this as an order") */
function actionable(/** @type {string} */ text) {
  const raw = String(text || "");
  const lat = ` ${latin(raw).toLowerCase()} `;
  const g = ` ${gloss(raw).toLowerCase()} `;
  const both = `${lat}|${g}`;
  return STRONG_VERB.test(both) || CONTROL.test(lat) || CONTROL.test(g) || (WEAK_VERB.test(both) && (QUANTITY.test(lat) || IMPERATIVE.test(lat)));
}

module.exports = { gloss, latin, language, namedSymbols, nameOf, desk, actionable, HINDI };

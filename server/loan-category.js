"use strict";
// Who a loan is from, and what it is for (2 January 2027, the owner: "classify with different loan categories … automatically classify and
// put, let user … edit later"). Fixed rules on the loan's own words, no AI: what is not recognised says so and is never guessed.
// What the owner chose always wins (loan.category, loan.kindSet) and nothing here is stored: a better rule sorts old loans too.

const CATEGORIES = [
  { id: "bank", label: "Bank" },
  { id: "nbfc", label: "NBFC" },
  { id: "card", label: "Credit card" },
  { id: "people", label: "Friends & relatives" },
  { id: "other", label: "To check" },
];

// finance and housing-finance companies by name; several carry a bank's name ("PNB Housing"), so they are looked for first
const NBFC = /\b(?:bajaj (?:fin\w*|housing|emi)|tata capital|tata motors fin\w*|hdb|credila|avanse|aditya birla|abfl|muthoot|manappuram|shriram|cholamandalam|poonawalla|iifl|hero fin\w*|home credit|fullerton|smfg|incred|piramal|sundaram|tvs credit|l(?: and)? t fin\w*|mahindra (?:and mahindra |mahindra )?fin\w*|mmfsl|kotak mahindra prime|toyota fin\w*|indiabulls|sammaan|aavas|repco|can fin|dmi fin\w*|lendingkart|credit saison|kisetsu|clix|axis finance|hinduja leyland|navi(?! mumbai)|fibe|early ?salary|kredit ?bee|krazy ?bee|money ?view|mpokket|stashfin|kissht|(?:lic|pnb|icici|aadhar) (?:home|housing) fin\w*|(?:lic|pnb|aadhar) housing)\b/;
const BANK = /\b(?:sbi|hdfc|icici|axis|kotak|pnb|bob|canara|idfc|idbi|indusind|rbl|bandhan|uco|iob|hsbc|citi|dbs|federal|standard chartered|bank)\b/;
const CARD = /\b(?:credit ?cards?|cc (?:emi|loan|dues?|bill|outstanding)|(?:sbi|hdfc|icici|axis|kotak|amex|american express|indusind|rbl|idfc|first|hsbc|citi|au|yes)(?: bank)? cards?)\b/;
// said last, when no lender is named; "car finance" and "working capital" name a purpose, not a lender
const FINANCE = /\b(?:nbfc|bajaj|fin ?corp|finserv|financial services|leasing|(?<!\b(?:car|home|vehicle|bike|personal|gold|auto) )finance|(?<!working )capital)\b/;

// "home" last: a housing company also lends for other things ("PNB Housing personal loan")
/** @type {[string, RegExp][]} */
const KIND_WORDS = [
  ["card", CARD],
  ["car", /\b(?:car|auto|vehicle|bike|scooter|scooty|two wheeler|tractor)\b/],
  ["education", /\b(?:education|student)\b/],
  ["gold", /\bgold\b/],
  ["business", /\b(?:business|msme|mudra|working capital|overdraft)\b/],
  ["personal", /\b(?:personal|consumer|pl)\b/],
  ["home", /\b(?:home(?! credit)|house|housing|mortgage|loan against property|lap|flat|plot|hl)\b/],
];
const plain = (/** @type {unknown} */ s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const labelOf = (/** @type {string} */ id) => (CATEGORIES.find((c) => c.id === id) || CATEGORIES[4]).label;

/**
 * The words to go by, best first: the loan's name, the lender its papers name, then the papers' own names. A bank statement
 * tells where the EMI is paid from, not who lent. @returns {[string, string][]}
 */
const wordsOf = (/** @type {Loan} */ loan) => {
  const papers = loan.documents || [];
  return [
    [plain(loan.name), "Its name"],
    .../** @type {[string, string][]} */ (papers.map((d) => [plain(d.values && d.values.lender && d.values.lender.value), "A document’s lender"])),
    .../** @type {[string, string][]} */ (papers.map((d) => [plain(d.name), "A document’s name"]).filter(([w]) => /\bloan\b/.test(w) || !/\b(?:statement|passbook)\b/.test(w))),
  ];
};
const typeIn = (/** @type {string} */ words) => (KIND_WORDS.find(([, re]) => re.test(words)) || [""])[0];

/** What it is for: as chosen, else as kept; "other" (or "home", on which the form stood by itself before this day) gives way to clear words. */
function kindOf(/** @type {Loan} */ loan) {
  const kept = loan.kind || "other";
  if (loan.kindSet || !["home", "other"].includes(kept)) return kept;
  if (kept === "home") return /\b(?:home|house|housing|mortgage|property|flat|plot)\b/.test(plain(loan.name)) ? kept : typeIn(plain(loan.name)) || kept;
  for (const [words] of wordsOf(loan)) if (typeIn(words)) return typeIn(words);
  return kept;
}

/** Who lent it and what it is for, and in words why. @returns {{ category: string, label: string, kind: string, auto: boolean, kindAuto: boolean, why: string }} */
function sortOf(/** @type {Loan} */ loan) {
  const kind = loan.type === "cash" ? "" : kindOf(loan);
  const said = (/** @type {string} */ category, /** @type {string} */ why, auto = true) => ({ category, label: labelOf(category), kind, auto, kindAuto: !loan.kindSet, why });
  if (loan.category && CATEGORIES.some((c) => c.id === loan.category)) return said(loan.category, "You chose it.", false);
  if (loan.type === "cash" || kind === "family") return said("people", "It is cash from a person.");
  if (kind === "card") return said("card", "It is a credit card’s.");
  for (const [words, where] of wordsOf(loan)) {
    if (CARD.test(words)) return said("card", `${where} says credit card.`);
    const nbfc = NBFC.exec(words);
    if (nbfc) return said("nbfc", `${where} has “${nbfc[0]}”, a finance company.`);
    const bank = BANK.exec(words);
    if (bank) return said("bank", `${where} has “${bank[0]}”, a bank.`);
    const fin = FINANCE.exec(words);
    if (fin) return said("nbfc", `${where} has “${fin[0]}”, as finance companies do.`);
  }
  return said("other", "Its name does not say who lent it. Choose the category.");
}

/** What was chosen on the page, checked: {} when nothing of it was sent; "" goes back to the rules. */
function chosen(/** @type {{ category?: unknown, kindSet?: unknown }} */ b) {
  /** @type {{ category?: string, kindSet?: boolean }} */ const out = {};
  if (b.category !== undefined) {
    const c = String(b.category || "");
    if (c && !CATEGORIES.some((x) => x.id === c)) return null;
    out.category = c;
  }
  if (b.kindSet !== undefined) out.kindSet = b.kindSet === true;
  return out;
}

module.exports = { CATEGORIES, sortOf, chosen, labelOf };

/** @typedef {{ type?: string, name: string, kind: string, category?: string, kindSet?: boolean, documents?: { name: string, values?: { lender?: { value: unknown } } }[] }} Loan */

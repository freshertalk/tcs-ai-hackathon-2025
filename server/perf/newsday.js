"use strict";
// A made-up morning of news for the tests and the browser check (2 Jan 2027): each of the hub's sources answers as its publisher does, in the
// shape its feed has, with one that is down, one that hangs and one that sends rubbish. SEBI's three items and their odd dates are as its feed
// sent them on 2 January 2027; the rest is invented. `calls` counts what was asked and with which headers.

const esc = (/** @type {string} */ s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const two = (/** @type {number} */ n) => String(n).padStart(2, "0");
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** What each source says: [the feed's address holds this, [minutes ago, headline, snippet, link][]] @type {[string, [number, string, string, string][]][]} */
const SAYS = [
  ["economictimes.indiatimes.com/markets/stocks", [
    [4, "SBI Q3 net profit rises 28% to Rs 18,000 crore, beats estimates", "The lender's net interest income grew 12% on steady loan growth.", "https://economictimes.example/sbi-q3?utm_source=rss"],
    [22, "Infosys bags $1.5 billion order from European retailer", "The deal runs for seven years.", "https://economictimes.example/infy-order"],
  ]],
  ["livemint.com/rss/companies", [[3, "SBI Q3 net profit rises 28% to Rs 18000 crore; asset quality improves - Mint", "", "https://mint.example/sbi-profit"]]],
  ["business-standard.com", [[40, "Gold slips as dollar index firms; rupee at 90.1 against the dollar", "", "https://bs.example/gold"]]],
  ["moneycontrol.com/rss/latestnews", [[12, "Reliance Industries offloads 2% stake in retail arm through block deal", "The stake was sold to a sovereign fund.", "https://mc.example/ril-block"]]],
  ["moneycontrol.com/rss/marketreports", [[55, "Nifty opens flat; IT stocks lead gains", "", "https://mc.example/open"]]],
  ["hindi.cnbctv18.com", [[8, "रिलायंस के नतीजे आज, एचडीएफसी बैंक में ब्लॉक डील पर नज़र", "", "https://awaaz.example/1"], [70, "कच्चा तेल फिसला, रुपया मज़बूत", "", "https://awaaz.example/2"]]],
  ["feeds.bloomberg.com", [[31, "Fed officials signal patience on rate cuts as US inflation cools", "", "https://bbg.example/fed"]]],
  ["economist.com", [[400, "Why Asia's factories are humming again", "", "https://economist.example/asia"]]],
  ["feedburner.com/ndtvprofit", [[18, "TCS appoints Asha Rao as chief financial officer", "", "https://ndtvprofit.example/tcs-cfo"]]],
  ["nsearchives.nseindia.com/content/RSS/Circulars", [[65, "Revision in price bands of securities with effect from tomorrow", "", "https://nse.example/circular.pdf"]]],
];
const SEBI = `<?xml version="1.0" encoding="UTF-8" standalone="no"?><rss version="2.0"><channel><ttl>60</ttl><title>SEBI RSS Feed</title><pubDate>02 Jan 2027 10:00:04 +0530</pubDate>${[
  ["Conviction by the Special Court in the prosecution cases", "media-and-notifications/press-releases/jan-2027/conviction-by-the-special-court-in-the-prosecution-cases_106615"],
  ["Removal of Additional Disclosure Framework", "legal/circulars/jan-2027/removal-of-additional-disclosure-framework_106609"],
  ["Settlement Order in the matter of delay in intimation change by FPI QSF", "enforcement/orders/jan-2027/settlement-order-in-the-matter-of-delay-in-intimation-change-by-fpi-qsf_106605"],
].map(([t, l]) => `<item><title>${t}</title><description>${t}</description><link>https://www.sebi.gov.in/${l}.html</link><pubDate>@DAY@ +0530</pubDate></item>`).join("")}</channel></rss>`;

/** @param now the made-up clock; `more`: headlines added later ([address part, [minutes ago, title, text, link]]) */
function newsFetch(/** @type {() => number} */ now, /** @type {{ hangMs?: number }} */ { hangMs = 3000 } = {}) {
  /** @type {{ url: string, headers: Record<string, string> }[]} */ const calls = [];
  /** @type {[string, [number, string, string, string]][]} */ const more = [];
  const start = now();
  const answer = (/** @type {number} */ status, /** @type {string} */ body = "", /** @type {Record<string, string>} */ h = {}) => ({ ok: status < 400, status, headers: { get: (/** @type {string} */ k) => h[k.toLowerCase()] || null }, text: async () => body, json: async () => JSON.parse(body || "{}") });
  const fetch = async (/** @type {unknown} */ u, /** @type {{ headers?: Record<string, string>, signal?: AbortSignal }} */ opts = {}) => {
    const url = String(u);
    const headers = opts.headers || {};
    calls.push({ url, headers });
    if (/^https:\/\/news\.google\.com\/.*site%3A/.test(url)) return answer(200, '<?xml version="1.0"?><rss version="2.0"><channel><title>x</title></channel></rss>'); // a search for a paper's pages is not the paper's own address
    if (/business-standard\.com/.test(url) && calls.filter((x) => x.url === url).length > 1 && headers["If-None-Match"] === '"bs-1"') return answer(304);
    if (/financialexpress\.com/.test(url)) return answer(503, "down", { "retry-after": "120" });
    if (/cnbctv18\.com\/commonfeeds\/v1\/cne/.test(url)) return new Promise((_, no) => {
      const t = setTimeout(() => no(Object.assign(new Error("slow"), { name: "TimeoutError" })), hangMs);
      if (opts.signal) opts.signal.addEventListener("abort", () => (clearTimeout(t), no(opts.signal && opts.signal.reason)));
    });
    if (/thehindubusinessline/.test(url)) return answer(200, "<html><body>We are upgrading our systems</body></html>");
    if (/sebi\.gov\.in/.test(url)) {
      const d = new Date(start + 5.5 * 3600000);
      return answer(200, SEBI.replace(/@DAY@/g, `${two(d.getUTCDate())} ${MON[d.getUTCMonth()]}, ${d.getUTCFullYear()}`));
    }
    if (/zeebiz\.com\/robots\.txt/.test(url)) return answer(200, "User-agent: *\nDisallow: /search\nAllow: /");
    if (/etnownews\.com\/robots\.txt/.test(url)) return answer(200, "User-agent: *\nDisallow: /");
    if (/zeebiz\.com\/$/.test(url)) return answer(200, '<html><head><link rel="alternate" type="application/rss+xml" href="/rss/markets.xml"></head></html>');
    const rows = SAYS.filter(([k]) => url.includes(k)).flatMap(([, l]) => l);
    if (/zeebiz\.com\/rss/.test(url)) rows.push([15, "Zee Business: bank stocks in focus after RBI circular", "", "https://zee.example/rbi"]);
    const late = more.filter(([k]) => url.includes(k)).map(([, x]) => x);
    if (!rows.length && !late.length && !/google|livemint|economictimes/.test(url)) return answer(404, "not found");
    const item = (/** @type {[number, string, string, string]} */ [ago, t, text, link], /** @type {number} */ from) => `<item><title>${esc(t)}</title><link>${esc(link)}</link><guid>${esc(link)}</guid><pubDate>${new Date(from - ago * 60000).toUTCString()}</pubDate><description>${esc(text)}</description></item>`;
    return answer(200, `<?xml version="1.0"?><rss version="2.0"><channel><title>x</title>${rows.map((r) => item(r, start)).join("")}${late.map((r) => item(r, now())).join("")}</channel></rss>`, { etag: /business-standard/.test(url) ? '"bs-1"' : "" });
  };
  return { fetch, calls, more };
}

module.exports = { newsFetch };

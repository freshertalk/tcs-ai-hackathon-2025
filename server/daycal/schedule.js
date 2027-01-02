"use strict";
// The dates known long before the day (2 January 2027): economic releases and policy meetings, as their own offices publish them, and for the
// months they have not published yet, the office's usual rule (`rule: true`, shown with ◦: it may move). Nothing is fetched here.
//
// Checked on 2 January 2027 against: the US Bureau of Labor Statistics' 2027 schedule (CPI, jobs, PPI), the US Bureau of Economic Analysis'
// 2027 schedule (GDP, PCE), the ECB's 2027 calendar, the Bank of Japan's 2027 dates, MoSPI's advance release calendar 2026-27 (CPI, IIP,
// GDP) and the Office of Economic Adviser's rule for the WPI. Where a live source gives the same release with its figures, that one is
// shown instead. The Budget, the RBI and the US Fed are in market/policydays.js, with what each has been measured to do.

const DAY = 86400000;
const iso = (/** @type {number} */ ms) => new Date(ms).toISOString().slice(0, 10);
const pad = (/** @type {number} */ n) => String(n).padStart(2, "0");

/** The date and the time in India when it is `hm` on `date` in that time zone. */
function inIndia(/** @type {string} */ date, /** @type {string} */ hm, /** @type {string} */ tz) {
  const guess = Date.parse(`${date}T${hm}:00Z`);
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(guess)).map((x) => [x.type, x.value]));
  const ahead = Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`) - guess;
  const s = new Date(guess - ahead + 5.5 * 3600000).toISOString();
  return { date: s.slice(0, 10), at: s.slice(11, 16) };
}

/** [what it is (one class a day), its name, weight, the zone and hour it comes out, the dates of 2027] @type {[string, string, string, number, string, string, string[]][]} */
const ABROAD = [
  ["us", "us-jobs", "US jobs report", 3, "America/New_York", "08:30", ["01-08", "02-05", "03-05", "04-02", "05-07", "06-04", "07-02", "08-06", "09-03", "10-08", "11-05", "12-03"]],
  ["us", "us-cpi", "US inflation (CPI)", 3, "America/New_York", "08:30", ["01-13", "02-11", "03-10", "04-13", "05-12", "06-10", "07-14", "08-11", "09-14", "10-14", "11-10", "12-10"]],
  ["us", "us-ppi", "US producer prices (PPI)", 2, "America/New_York", "08:30", ["01-14", "02-12", "03-12", "04-14", "05-13", "06-14", "07-15", "09-10", "10-15", "11-12", "12-15"]],
  ["us", "us-gdp", "US GDP", 2, "America/New_York", "08:30", ["01-28", "03-31", "04-29", "05-27", "06-25", "07-29", "08-25", "09-30", "10-28", "11-24", "12-22"]],
  ["us", "us-pce", "US PCE inflation and spending", 2, "America/New_York", "08:30", ["01-28", "02-25", "03-31", "04-29", "06-25", "07-29", "08-25", "09-30", "10-28", "11-24", "12-22"]],
  ["world", "eu-rate", "ECB rate decision", 2, "Europe/Berlin", "14:15", ["02-04", "03-18", "04-29", "06-10", "07-22", "09-09", "10-28", "12-16"]],
  ["world", "jp-rate", "Bank of Japan decision (no fixed hour; often mid-morning in India)", 2, "", "", ["01-22", "03-18", "04-28", "06-11", "07-22", "09-22", "10-29", "12-17"]],
];
/** India's own, with the hour here. @type {{ c: string, t: string, w: number, at: string, days: string[] }[]} */
const INDIA = [
  { c: "in-gdp", t: "India GDP: first advance estimate for 2026-27", w: 3, at: "16:00", days: ["2027-01-07"] },
  { c: "in-gdp", t: "India GDP: October to December, and the second advance estimate", w: 3, at: "16:00", days: ["2027-02-26"] },
  { c: "in-cpi", t: "India inflation (CPI)", w: 3, at: "16:00", days: ["2027-01-12", "2027-02-12", "2027-03-12"] },
  { c: "in-iip", t: "India industrial output (IIP)", w: 2, at: "16:00", days: ["2027-01-28"] },
  { c: "in-wpi", t: "India wholesale prices (WPI)", w: 2, at: "12:00", days: ["2027-01-14"] },
];

/**
 * Every release and meeting of a year, from 2027 on.
 * @param {{ year: number, isWorkday?: (d: string) => boolean, lastSession?: (d: string) => string }} a
 * @returns {Entry[]}
 */
function scheduled({ year, isWorkday = (d) => ![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()), lastSession = (d) => d }) {
  if (year < 2027) return [];
  /** @type {Entry[]} */ const out = [];
  if (year === 2027) {
    for (const [k, c, t, w, tz, hm, days] of ABROAD) {
      for (const md of days) {
        const x = tz ? inIndia(`2027-${md}`, hm, tz) : { date: `2027-${md}`, at: "" };
        out.push({ d: x.date, k, c, t, w, at: x.at });
      }
    }
  }
  for (const { c, t, w, at, days } of INDIA) for (const d of days) if (d.startsWith(String(year))) out.push({ d, k: "india", c, t, w, at });
  const have = new Set(out.filter((x) => x.k === "india").map((x) => `${x.c}${x.d.slice(0, 7)}`));
  const onwards = (/** @type {string} */ d) => {
    let ms = Date.parse(`${d}T00:00:00Z`);
    for (let i = 0; i < 8 && !isWorkday(iso(ms)); i += 1) ms += DAY;
    return iso(ms);
  };
  for (let m = 1; m <= 12; m += 1) {
    const ym = `${year}-${pad(m)}`;
    const add = (/** @type {string} */ c, /** @type {string} */ t, /** @type {number} */ w, /** @type {string} */ at, /** @type {number} */ day, next = true) => {
      if (have.has(`${c}${ym}`)) return;
      const d = `${ym}-${pad(Math.min(day, new Date(Date.UTC(year, m, 0)).getUTCDate()))}`;
      out.push({ d: next ? onwards(d) : d, k: "india", c, t, w, at, rule: true });
    };
    add("in-cpi", "India inflation (CPI)", 3, "16:00", 12, false); // MoSPI keeps the 12th, also on a Saturday
    add("in-wpi", "India wholesale prices (WPI)", 2, "12:00", 14);
    add("in-iip", "India industrial output (IIP)", 2, "16:00", 28, false); // and the 28th
    add("in-gst", "GST collections of the month before", 1, "", 1, false);
    add("in-auto", "Auto companies' sales of the month before", 2, "", 1, false);
    if (m === 8 || m === 11) add("in-gdp", `India GDP: ${m === 8 ? "April to June" : "July to September"}`, 3, "16:00", 31, false);
    if (m === 3 || m === 9) out.push({ d: lastSession(`${ym}-28`), k: "india", c: "in-index", t: "NSE's half-yearly index changes take effect after this session", w: 2, at: "", rule: true });
  }
  return out.filter((x) => x.d.startsWith(String(year)));
}

module.exports = { scheduled, inIndia };

// ---------------------------------------------------------------- shapes, for the type check only
/**
 * One thing that can move a trading day. `d` the day, `k` its kind, `t` what it is, `w` weight 1 to 3, `s` the stock, `c` the class it belongs to
 * (one line a day), `at` the hour in India, `n` a note (forecast and last figure), `l` a link, `o` who says so, `rule` worked out from a rule, `night` its hour is after that midnight.
 * @typedef {{ d: string, k: string, t: string, w: number, s?: string, c?: string, at?: string, n?: string, l?: string, o?: string, co?: string, rule?: boolean, night?: boolean, v?: number, more?: string[] }} Entry
 */

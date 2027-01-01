"use strict";
// The AI's reading of the expense ledger (29 Nov 2026, the owner: "implement the NVIDIA free AI tool to do analysis by default
// automatically and suggest best, also keep option to choose paid models"). For superadmins only, like the ledger.
//
//   PRIVATE BY DESIGN  only totals leave the server: by month, group, category and way of paying, and the costs that come round,
//                      under the page's own fixed category names. Never a description, a note, a single entry or who entered it.
//   THE DEFAULT MODEL  the AI page's default model answers: once a day by itself where the credit guard lets it, else on a press.
//
// Nothing here changes an entry. The page's own figures are worked out in the browser (src/admin/expenses/ledger.js).

const { PageDesk } = require("./ai/pagedesk");
const { mayStart } = require("./ai/lead");

const DOC = "expenses/review.json";
const RETRY_MS = 30 * 60000;
const IST = 5.5 * 3600000;
const { istDate } = require("./figures");
const r0 = (/** @type {number} */ x) => Math.round(x);
const ymOf = (/** @type {string} */ d) => String(d).slice(0, 7);
const addMonths = (/** @type {string} */ ym, /** @type {number} */ n) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + n, 1)).toISOString().slice(0, 7);
const median = (/** @type {number[]} */ list) => {
  const v = [...list].sort((a, b) => a - b);
  return v.length ? (v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2) : 0;
};

/** The totals the AI reads. No title, note, date of a single entry or person is in it. */
function figuresOf(/** @type {FiguresOfArgs} */ { items = [], groups = [], categories = [], methods = [], today }) {
  const cat = new Map(categories.map((c) => [c.id, c]));
  const groupName = new Map(groups.map((g) => [g.id, g.label]));
  const methodName = new Map(methods.map((m) => [m.id, m.label]));
  const label = (/** @type {string} */ id) => (cat.get(id) || { label: "Other" }).label;
  const sum = (/** @type {Item[]} */ list) => r0(list.reduce((a, x) => a + x.amount, 0));
  /** @template {string | number} K @param {Item[]} list @param {(x: Item) => K} key @param {(g: K) => string} name */
  const grouped = (list, key, name, top = 99) => {
    /** @type {Map<K, number>} */ const m = new Map();
    for (const x of list) m.set(key(x), (m.get(key(x)) || 0) + x.amount);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, top).map(([k, v]) => `${name(k)}: ${r0(v)}`);
  };
  const byGroup = (/** @type {Item[]} */ list) => grouped(list, (x) => (cat.get(x.category) || { group: "other" }).group, (g) => groupName.get(g) || g);
  const byCat = (/** @type {Item[]} */ list, /** @type {number} */ top) => grouped(list, (x) => x.category, label, top);
  const ym = ymOf(today);
  const day = Number(today.slice(8, 10));
  const month = (/** @type {string} */ m) => items.filter((x) => ymOf(x.date) === m);
  const now = month(ym);
  const last = month(addMonths(ym, -1));
  const year = items.filter((x) => ymOf(x.date) > addMonths(ym, -12) && ymOf(x.date) <= ym);
  const recent = items.filter((x) => x.date > istDate(Date.parse(`${today}T00:00:00Z`) - 90 * 86400000) && x.date <= today);
  const past = [1, 2, 3].map((n) => addMonths(ym, -n));
  /** @type {Map<string, { months: Map<string, { total: number, count: number }>, now: boolean }>} */ const repeat = new Map();
  for (const x of items) {
    const m = ymOf(x.date);
    if (m !== ym && !past.includes(m)) continue;
    const r = repeat.get(x.category) || { months: new Map(), now: false };
    if (m === ym) r.now = true;
    else {
      const v = r.months.get(m) || { total: 0, count: 0 };
      v.total += x.amount;
      v.count += 1;
      r.months.set(m, v);
    }
    repeat.set(x.category, r);
  }
  const comingRound = [...repeat.entries()]
    .map(([id, r]) => {
      const v = [...r.months.values()];
      const t = v.map((m) => m.total);
      if (v.length < 2 || v.some((m) => m.count > 2) || Math.max(...t) > Math.min(...t) * 1.35) return null;
      return `${label(id)}: about ${r0(median(t))} a month, seen ${v.length} of the last 3 months, ${r.now ? "entered" : "not yet entered"} this month`;
    })
    .filter(Boolean);
  const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  return {
    currency: "INR",
    today,
    thisMonth: { month: ym, dayOfMonth: day, spent: sum(now), entries: now.length, byGroup: byGroup(now), topCategories: byCat(now, 10) },
    lastMonth: { month: addMonths(ym, -1), spent: sum(last), spentBySameDay: sum(last.filter((x) => Number(x.date.slice(8, 10)) <= day)), entries: last.length, byGroup: byGroup(last), topCategories: byCat(last, 10) },
    last12Months: Array.from({ length: 12 }, (_, i) => addMonths(ym, i - 11)).map((m) => `${m}: ${sum(month(m))}`),
    last12MonthsByGroup: byGroup(year),
    last12MonthsByCategory: byCat(year, 14),
    costsThatComeRound: comingRound,
    last90DaysByWeekday: grouped(recent, (x) => new Date(`${x.date}T00:00:00Z`).getUTCDay(), (d) => weekdays[d]),
    last90DaysByWayOfPaying: grouped(recent, (x) => x.method, (m) => methodName.get(m) || m),
  };
}

/** What the page says is sent, so the owner can see it. */
const SENT = "Totals only: by month, group, category and way of paying, and the costs that come round. Never your descriptions, notes or single entries.";

class ExpenseReview {
  constructor(/** @type {ConstructorArgs} */ { docs, ai, expenses, now = () => Date.now() }) {
    this.docs = docs;
    this.expenses = expenses;
    this.desk = new PageDesk({ ai });
    this.now = now;
    this.busy = null;
  }

  _doc() {
    const d = this.docs.read(DOC, null);
    return d && typeof d === "object" ? d : {};
  }

  _figures() {
    const meta = this.expenses.meta();
    const items = this.expenses.list();
    if (!items.length) throw Object.assign(new Error("The review comes once there are expenses to read."), { status: 409, code: "not_ready" });
    return figuresOf({ items, ...meta });
  }

  _write(/** @type {MarkAllAnswer} */ review, /** @type {By} */ by, /** @type {Record<string, never>} */ extra = {}) {
    const rec = { day: istDate(this.now()), at: new Date(this.now()).toISOString(), review, by, ...extra };
    this.docs.write(DOC, rec);
    return rec;
  }

  /** The review now; a free one starts by itself when none is in for today. */
  view() {
    const have = this._doc();
    const today = istDate(this.now());
    const choices = this.desk.choices();
    const fresh = have.day === today && Boolean(have.review);
    const tried = have.day === today && have.error && Date.parse(have.errorAt || 0) > this.now() - RETRY_MS;
    if (!fresh && !tried && mayStart(choices, true) && !this.busy && this.expenses.list().length) {
      this.busy = Promise.resolve()
        .then(() => this.desk.review("expenses", this._figures()))
        .then((x) => this._write(x.data, { company: x.company, model: x.model, free: x.free, auto: true }))
        .catch((err) => this.docs.write(DOC, { ...this._doc(), day: today, error: err && err.message ? err.message : "The AI could not answer.", errorAt: new Date(this.now()).toISOString() }))
        .finally(() => {
          this.busy = null;
        });
    }
    return {
      page: "expenses",
      sent: SENT,
      ai: { review: have.review || null, by: have.by || null, at: have.at || null, current: fresh, running: Boolean(this.busy), error: !fresh && have.day === today ? have.error || null : null, choices },
    };
  }

  /** A review on a press: the default model, or the company and model chosen. */
  async analyse(/** @type {{ provider?: string, model?: string }} */ { provider = "", model = "" } = {}) {
    const x = await this.desk.review("expenses", this._figures(), { provider: String(provider || "").slice(0, 20), model: String(model || "").slice(0, 120) });
    const rec = this._write(x.data, { company: x.company, model: x.model, free: x.free, auto: false });
    return { review: rec.review, by: rec.by, at: rec.at, current: true };
  }
}

module.exports = { ExpenseReview, figuresOf, SENT, DOC };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./ai/service").AiService>} AiService */
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./expenses").Expenses>} Expenses */
/** @typedef {import("./ai/grounded").MarkAllAnswer} MarkAllAnswer */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof figuresOf>>["thisMonth"]>} FiguresOfThisMonth */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof figuresOf>>["lastMonth"]>} FiguresOfLastMonth */
/** @typedef {NonNullable<ReturnType<typeof figuresOf>>} FiguresOfOut */
/** @typedef {{ id: string, date: string, amount: number, category: string, title: string, method: string, note: string, by: string }} Item */
/** @typedef {{ items?: Item[], groups?: { id: string, label: string }[], categories?: { id: string, label: string, group: string }[], methods?: { id: string, label: string }[], today: string }} FiguresOfArgs */
/** @typedef {{ docs: FileDocs, ai: AiService, expenses: Expenses, now?: () => number }} ConstructorArgs */
/** @typedef {{ company: string, model: string, free: boolean, auto: boolean }} By */

// Numbers and dates, written without building a new formatter each time (28 Dec 2026).
//
// `value.toLocaleString("en-IN", { … })` makes a whole Intl formatter on every call and throws it away. The Desk writes
// thousands of prices a minute: a profile of one scroll put more than half of its script time in this one line. Here the
// formatter for a locale and its options is made once and kept. The words that come out are the browser's own, letter for
// letter (fastIntl.test.js compares them); any call whose result could depend on the method's own defaults goes to the
// browser's method as before.

const MAX = 300; // shapes of options on the site: about 60. A runaway caller cannot fill the memory
const kept = new Map();
function formatter(Kind, tag, locale, options) {
  const key = `${tag}|${locale}|${JSON.stringify(options)}`;
  let f = kept.get(key);
  if (!f) {
    if (kept.size >= MAX) kept.clear();
    f = new Kind(locale, options);
    kept.set(key, f);
  }
  return f;
}
const plain = (locale, options) => (locale === undefined || typeof locale === "string") && options !== null && typeof options === "object";
const DAY = ["weekday", "year", "month", "day", "dateStyle"];
const TIME = ["hour", "minute", "second", "timeStyle"];
const names = (o, list) => list.some((k) => o[k] !== undefined);

/** A date formatter, kept: for code that would write `new Intl.DateTimeFormat(…)` inside a function. */
export const dateFormat = (locale, options) => formatter(Intl.DateTimeFormat, "d", locale, options);

let done = false;
export function installFastIntl() {
  if (done || typeof Intl === "undefined") return;
  done = true;
  const swap = (proto, name, make) => {
    const own = proto[name];
    Object.defineProperty(proto, name, { configurable: true, writable: true, enumerable: false, value: make(own) });
  };
  swap(Number.prototype, "toLocaleString", (own) =>
    function toLocaleString(locale, options) {
      if (options === undefined ? typeof locale !== "string" : !plain(locale, options)) return own.call(this, locale, options);
      return formatter(Intl.NumberFormat, "n", locale, options).format(this.valueOf());
    }
  );
  // which fields must be named for the method to add none of its own
  const dates = [
    ["toLocaleString", (o) => names(o, DAY) || names(o, TIME)],
    ["toLocaleDateString", (o) => names(o, DAY) && o.timeStyle === undefined],
    ["toLocaleTimeString", (o) => names(o, TIME) && o.dateStyle === undefined],
  ];
  for (const [name, sure] of dates) {
    swap(Date.prototype, name, (own) => ({
      [name](locale, options) {
        if (!plain(locale, options) || !sure(options) || Number.isNaN(this.getTime())) return own.call(this, locale, options);
        return dateFormat(locale, options).format(this);
      },
    })[name]);
  }
}
installFastIntl();

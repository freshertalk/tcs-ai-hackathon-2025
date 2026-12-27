const own = {
  n: Number.prototype.toLocaleString,
  toLocaleString: Date.prototype.toLocaleString,
  toLocaleDateString: Date.prototype.toLocaleDateString,
  toLocaleTimeString: Date.prototype.toLocaleTimeString,
};
require("./fastIntl");

const tz = "Asia/Kolkata";
test("numbers read exactly as the browser writes them", () => {
  const shapes = [[], ["en-IN"], [undefined], ["en-IN", {}], ["en-IN", { maximumFractionDigits: 0 }], ["en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }], [undefined, { maximumFractionDigits: 1 }], [["en-IN", "en"], { maximumFractionDigits: 1 }], ["en-IN", { style: "currency", currency: "INR" }], ["en-IN", null]];
  for (const v of [0, -0, 1234567.891, -98765.4321, 0.005, NaN, Infinity])
    for (const args of shapes) {
      let want;
      try {
        want = own.n.apply(v, args);
      } catch (e) {
        expect(() => v.toLocaleString(...args)).toThrow(e.constructor);
        continue;
      }
      expect(v.toLocaleString(...args)).toBe(want);
      expect(v.toLocaleString(...args)).toBe(want); // and again, from the kept one
    }
});

test("dates and times read exactly as the browser writes them, its own defaults included", () => {
  const options = [undefined, {}, { timeZone: tz }, { hour12: false }, { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false }, { day: "numeric", month: "short" }, { weekday: "short", timeZone: "UTC" }, { timeZone: tz, dateStyle: "medium", timeStyle: "short" }, { dateStyle: "medium" }, { timeStyle: "short" }, { day: "numeric", hour: "2-digit" }, { timeZoneName: "short" }, { timeZone: "Nowhere/Here", hour: "2-digit" }];
  for (const d of [new Date("2026-12-28T03:45:09Z"), new Date("2026-01-01T19:00:00Z"), new Date(NaN)])
    for (const name of ["toLocaleString", "toLocaleDateString", "toLocaleTimeString"])
      for (const locale of ["en-IN", "en-GB", "hi-IN", undefined])
        for (const o of options) {
          let want;
          try {
            want = own[name].call(d, locale, o);
          } catch (e) {
            expect(() => d[name](locale, o)).toThrow();
            continue;
          }
          expect(d[name](locale, o)).toBe(want);
        }
});

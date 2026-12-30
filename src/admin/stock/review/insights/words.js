// The few words the glance charts share: a number, a percentage, rupees and a day, written one way on every page.
export const fin = (x) => typeof x === "number" && Number.isFinite(x);
const sign = (x) => (x > 0 ? "+" : x < 0 ? "−" : "");
export const pc = (x, d = 2) => (fin(x) ? `${sign(x)}${Math.abs(x).toFixed(d)}%` : "—");
export const rupees = (x) => (fin(x) ? `${sign(x)}₹${Math.abs(Math.round(x)).toLocaleString("en-IN")}` : "—");
export const shortDate = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });

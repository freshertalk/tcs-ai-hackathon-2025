// Every printout and saved PDF of the site (6 Dec 2026). The owner: a PDF saved from the print window came out named just
// "DrishtiAI", and a landscape PDF printed on the office printer's Letter paper lost its right edge at "Actual size".
//
//  · The name says what it is and which dates it covers: "DrishtiAI - Trading days - FY 2017-18 (1 Apr 2017 to 31 Mar 2018)".
//    A browser's "Save as PDF" names the file after the tab's title (Chrome takes the tab's even when a hidden frame is
//    printed), so the title wears that name while the print window is open and goes back afterwards.
//  · The sheet is the part A4 and US Letter share: 279.4 × 210 mm (11 in × 210 mm). The same PDF then prints whole at
//    "Actual size" on either paper, and the margins stay wider than any printer's unprintable edge (about 3 to 6.4 mm).
import { BRAND } from "../brand";

/** The sheet both papers hold, in millimetres: Letter's width (11 in) by A4's height (210 mm). */
export const PAPER_MM = { long: 279.4, short: 210 };
const PX_PER_MM = 96 / 25.4;

/** The sheet in CSS pixels (96 to the inch): portrait 794 × 1056, landscape 1056 × 794. */
export function paperPx(orientation = "portrait") {
  const long = Math.round(PAPER_MM.long * PX_PER_MM);
  const short = Math.round(PAPER_MM.short * PX_PER_MM);
  return orientation === "landscape" ? { width: long, height: short } : { width: short, height: long };
}

/** The @page rule for that sheet. */
export function pageRule(orientation = "portrait", margin = "12mm 10mm") {
  const [w, h] = orientation === "landscape" ? [PAPER_MM.long, PAPER_MM.short] : [PAPER_MM.short, PAPER_MM.long];
  return `@page { size: ${w}mm ${h}mm; margin: ${margin}; }`;
}

/**
 * Where a picture drawn for A4 (or any size) sits on the shared sheet in a PDF made in the page (jsPDF): as large as fits
 * inside `pad` millimetres of margin, centred. @returns { pageW, pageH, x, y, w, h } in mm
 */
export function fitOnSheet(srcW, srcH, orientation = "landscape", pad = 7) {
  const [pageW, pageH] = orientation === "landscape" ? [PAPER_MM.long, PAPER_MM.short] : [PAPER_MM.short, PAPER_MM.long];
  const roomW = pageW - 2 * pad;
  const roomH = pageH - 2 * pad;
  const k = Math.min(roomW / srcW, roomH / srcH);
  const w = srcW * k;
  const h = srcH * k;
  return { pageW, pageH, x: (pageW - w) / 2, y: (pageH - h) / 2, w, h };
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const isDay = (s) => /^\d{4}-\d{2}-\d{2}/.test(String(s || ""));

/** "2017-04-01" → "1 Apr 2017". */
export function dayWords(iso) {
  if (!isDay(iso)) return "";
  const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number);
  return `${d} ${MON[m - 1]} ${y}`;
}

/** "2018-03" or "2018-03-31" → "March 2018". */
export function monthWords(iso) {
  const m = /^(\d{4})-(\d{2})/.exec(String(iso || ""));
  return m ? `${MONTH[Number(m[2]) - 1]} ${m[1]}` : "";
}

/** A financial year by its first year: 2017 → "FY 2017-18". */
export function fyWords(y) {
  return `FY ${y}-${String((Number(y) + 1) % 100).padStart(2, "0")}`;
}

/** Today in India, "YYYY-MM-DD". */
export function todayIst(now = Date.now()) {
  return new Date(now + 5.5 * 3600000).toISOString().slice(0, 10);
}

/** "1 Apr 2017 to 31 Mar 2018"; one day alone when both are the same. */
export function spanWords(from, to) {
  const a = dayWords(from);
  const b = dayWords(to);
  if (a && b) return a === b ? a : `${a} to ${b}`;
  if (b) return `to ${b}`;
  return a ? `from ${a}` : "";
}

/** "FY 2017-18 (1 Apr 2017 to 31 Mar 2018)"; the dates alone when there is no name for the period (your own dates). */
export function periodPart(label, from, to) {
  const span = spanWords(from, to);
  const l = String(label || "").trim();
  if (!l) return span;
  return span ? `${l} (${span})` : l;
}

// what no file name may hold on Windows, macOS or Android (and control characters, below); a colon becomes a space
// ("Month: March" → "Month March")
const BAD = /[\\/:*?"<>|]+/g;
const printable = (s) => [...s].map((c) => (c.charCodeAt(0) < 32 ? " " : c)).join("");

/** The parts joined into a file name ("a - b - c"), with nothing a file name may not hold. No brand added. */
export function cleanName(...parts) {
  const name = parts
    .flat()
    .map((p) => printable(String(p == null ? "" : p)).replace(BAD, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join(" - ");
  // a whole word cut at 150 characters (no "…": the owner's rule), and no dot or space at the end (Windows drops them)
  const cut = name.length > 150 ? name.slice(0, 150).replace(/\s+\S*$/, "") : name;
  return cut.replace(/[.\s-]+$/, "");
}

/** The name of a DrishtiAI printout or saved file: "DrishtiAI - <what> - <period>…". */
export function printName(...parts) {
  const first = String(parts.flat()[0] || "").trim();
  return first.startsWith(BRAND.name) ? cleanName(...parts) : cleanName(BRAND.name, ...parts);
}

/** The tab's title wears `name` until the returned function is called (then it goes back, unless something else changed it). */
export function nameTab(name, doc = document) {
  if (!name) return () => {};
  const before = doc.title;
  doc.title = name;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    if (doc.title === name) doc.title = before;
  };
}

/** The shared sheet for the time the print window is open: a <style> put last in <head> (it wins over earlier @page rules). */
export function pinPage(orientation = "portrait", margin = "12mm 10mm", doc = document) {
  const style = doc.createElement("style");
  style.setAttribute("data-print-page", "");
  style.textContent = `@media print { ${pageRule(orientation, margin)} }`;
  doc.head.appendChild(style);
  return () => style.remove();
}

/**
 * Print this page with a file name and the shared sheet. The name and the sheet stay until the print window closes
 * (afterprint), or 1.5 s after print() returns in a browser that never says so.
 * @param name  the name "Save as PDF" offers (printName())
 * @param orientation, margin  the sheet; page: false keeps the page's own @page rules
 * @param delay  ms before the print window opens (the page lays out first, the tab's new title reaches the browser)
 * @param onDone  after the print window has closed
 * @returns a function that ends it early
 */
export function printPage({ name = "", orientation = "portrait", margin = "12mm 10mm", page = true, delay = 60, onDone = null, win = window } = {}) {
  const doc = win.document;
  const restore = nameTab(name, doc);
  const unpin = page ? pinPage(orientation, margin, doc) : () => {};
  let finished = false;
  let fallback = null;
  const end = () => {
    if (finished) return;
    finished = true;
    win.removeEventListener("afterprint", end);
    clearTimeout(fallback);
    restore();
    unpin();
    if (onDone) onDone();
  };
  win.addEventListener("afterprint", end);
  const id = setTimeout(() => {
    try {
      win.print();
    } finally {
      if (!finished) fallback = setTimeout(end, 1500); // also when print() is not there to call: the page came back never
    }
  }, delay);
  return () => {
    clearTimeout(id);
    end();
  };
}

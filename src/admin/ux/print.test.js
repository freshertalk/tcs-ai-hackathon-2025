// The site's printouts and saved PDFs (6 Dec 2026): named after what they show and their dates, and laid on the part of the
// sheet A4 and US Letter share, so a saved PDF prints whole at "Actual size" on either paper.
import { PAPER_MM, cleanName, dayWords, fitOnSheet, fyWords, monthWords, nameTab, pageRule, paperPx, periodPart, pinPage, printName, printPage, spanWords, todayIst } from "./print";

test("the sheet both papers hold: Letter's width by A4's height, in mm and in CSS pixels", () => {
  expect(PAPER_MM).toEqual({ long: 279.4, short: 210 });
  expect(279.4).toBeLessThanOrEqual(297); // A4's long side
  expect(210).toBeLessThanOrEqual(215.9); // Letter's short side
  expect(paperPx("landscape")).toEqual({ width: 1056, height: 794 });
  expect(paperPx("portrait")).toEqual({ width: 794, height: 1056 });
  expect(pageRule("landscape", "9mm 10mm")).toBe("@page { size: 279.4mm 210mm; margin: 9mm 10mm; }");
  expect(pageRule("portrait")).toBe("@page { size: 210mm 279.4mm; margin: 12mm 10mm; }");
});

test("a page drawn for A4 sits whole inside the margins, centred", () => {
  const f = fitOnSheet(2246, 1588, "landscape", 7); // an A4 landscape page photographed at twice its size
  expect(f.pageW).toBe(279.4);
  expect(f.pageH).toBe(210);
  expect(f.w).toBeCloseTo(265.4, 1);
  expect(f.h / f.w).toBeCloseTo(1588 / 2246, 5); // not stretched
  expect(f.x).toBeCloseTo(7, 5);
  expect(f.y).toBeGreaterThanOrEqual(7);
  expect(f.y + f.h).toBeLessThanOrEqual(210 - 7 + 1e-9);
  const tall = fitOnSheet(1000, 3000, "landscape", 7); // one day with very many trades: scaled down, never cut
  expect(tall.h).toBeCloseTo(196, 5);
  expect(tall.x + tall.w).toBeLessThanOrEqual(279.4);
});

test("dates in words, periods and file names", () => {
  expect(dayWords("2017-04-01")).toBe("1 Apr 2017");
  expect(dayWords("2018-03-31T10:00:00")).toBe("31 Mar 2018");
  expect(dayWords("")).toBe("");
  expect(monthWords("2018-03")).toBe("March 2018");
  expect(fyWords(2017)).toBe("FY 2017-18");
  expect(fyWords(2099)).toBe("FY 2099-00");
  expect(todayIst(Date.parse("2026-12-06T20:00:00Z"))).toBe("2026-12-07"); // after midnight in India
  expect(spanWords("2017-04-01", "2018-03-31")).toBe("1 Apr 2017 to 31 Mar 2018");
  expect(spanWords("2026-12-06", "2026-12-06")).toBe("6 Dec 2026");
  expect(spanWords("", "2026-12-06")).toBe("to 6 Dec 2026");
  expect(periodPart("FY 2017-18", "2017-04-01", "2018-03-31")).toBe("FY 2017-18 (1 Apr 2017 to 31 Mar 2018)");
  expect(periodPart("", "2026-11-02", "2026-11-13")).toBe("2 Nov 2026 to 13 Nov 2026");
  expect(printName("Trading days", periodPart("FY 2017-18", "2017-04-01", "2018-03-31"))).toBe("DrishtiAI - Trading days - FY 2017-18 (1 Apr 2017 to 31 Mar 2018)");
  expect(printName("DrishtiAI — complete guide", "", "printed 6 Dec 2026")).toBe("DrishtiAI — complete guide - printed 6 Dec 2026"); // no brand twice, empty parts dropped
  // nothing a file name may not hold; no dot or space at the end; long names cut at a whole word, without "…"
  expect(cleanName('Month: March/April "2026"?', "a*b|c")).toBe("Month March April 2026 - a b c");
  expect(cleanName("Notes.  ")).toBe("Notes");
  const long = cleanName("word ".repeat(60));
  expect(long.length).toBeLessThanOrEqual(150);
  expect(long.endsWith("word")).toBe(true);
  expect(long).not.toContain("…");
  expect(cleanName("जन्म कुंडली", "6 दिसंबर 2026")).toBe("जन्म कुंडली - 6 दिसंबर 2026");
});

test("the tab wears the name while printing and gets its own title back, unless something else changed it meanwhile", () => {
  document.title = "DrishtiAI";
  const back = nameTab("DrishtiAI - Journal report - FY 2017-18 (1 Apr 2017 to 31 Mar 2018)");
  expect(document.title).toBe("DrishtiAI - Journal report - FY 2017-18 (1 Apr 2017 to 31 Mar 2018)");
  back();
  expect(document.title).toBe("DrishtiAI");
  const again = nameTab("x");
  document.title = "INFY (NSE) 1151.3 - DrishtiAI"; // the Desk's live title moved on
  again();
  expect(document.title).toBe("INFY (NSE) 1151.3 - DrishtiAI");
  expect(nameTab("")).toBeInstanceOf(Function);
  const unpin = pinPage("landscape", "10mm 7mm");
  const style = document.head.querySelector("style[data-print-page]");
  expect(style.textContent).toBe("@media print { @page { size: 279.4mm 210mm; margin: 10mm 7mm; } }");
  expect(document.head.lastElementChild).toBe(style); // last, so it wins over earlier @page rules
  unpin();
  expect(document.head.querySelector("style[data-print-page]")).toBeNull();
});

test("printPage: name and sheet while the print window is open, everything back on afterprint (or 1.5 s after a silent one)", () => {
  jest.useFakeTimers();
  document.title = "DrishtiAI";
  const print = jest.spyOn(window, "print").mockImplementation(() => {});
  const onDone = jest.fn();
  printPage({ name: "DrishtiAI - Kundali", orientation: "portrait", onDone });
  expect(document.title).toBe("DrishtiAI - Kundali");
  expect(document.head.querySelector("style[data-print-page]").textContent).toContain("size: 210mm 279.4mm");
  expect(print).not.toHaveBeenCalled(); // the browser hears of the new title first
  jest.advanceTimersByTime(60);
  expect(print).toHaveBeenCalledTimes(1);
  window.dispatchEvent(new Event("afterprint"));
  expect(document.title).toBe("DrishtiAI");
  expect(document.head.querySelector("style[data-print-page]")).toBeNull();
  expect(onDone).toHaveBeenCalledTimes(1);
  window.dispatchEvent(new Event("afterprint"));
  expect(onDone).toHaveBeenCalledTimes(1); // once

  // a browser that never says the print window closed
  printPage({ name: "y", page: false, onDone });
  expect(document.head.querySelector("style[data-print-page]")).toBeNull(); // page: false keeps the page's own rules
  jest.advanceTimersByTime(60);
  expect(document.title).toBe("y");
  jest.advanceTimersByTime(1500);
  expect(document.title).toBe("DrishtiAI");
  expect(onDone).toHaveBeenCalledTimes(2);

  // ended early (the page closed before the print window opened)
  const stop = printPage({ name: "z" });
  stop();
  jest.advanceTimersByTime(100);
  expect(print).toHaveBeenCalledTimes(2);
  expect(document.title).toBe("DrishtiAI");
  print.mockRestore();
  jest.useRealTimers();
});

test("1 Jan 2027: a print that cannot be called still gives the page back", () => {
  jest.useFakeTimers();
  document.title = "DrishtiAI";
  const print = jest.spyOn(window, "print").mockImplementation(() => {
    throw new Error("printing is not available here");
  });
  const onDone = jest.fn();
  printPage({ name: "DrishtiAI - Green to Red", onDone });
  expect(() => jest.advanceTimersByTime(60)).toThrow("printing is not available here");
  expect(document.title).toBe("DrishtiAI - Green to Red");
  jest.advanceTimersByTime(1500);
  expect(document.title).toBe("DrishtiAI"); // it stayed under the report's name, on a white page, with Print disabled
  expect(document.head.querySelector("style[data-print-page]")).toBeNull();
  expect(onDone).toHaveBeenCalledTimes(1);
  print.mockRestore();
  jest.useRealTimers();
});

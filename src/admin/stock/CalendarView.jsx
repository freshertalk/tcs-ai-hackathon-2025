// The Calendar workspace in the Journal's anatomy (23 Nov 2026): the head card, the sticky bar (the next trading day,
// the next holiday, NSE's time, whether the holiday list is NSE's own) and the parts in tabs. The first tab is the coming
// days only: the next expiries, the holidays ahead and your own results by kind of day (30 Dec 2026 — it was everything
// on one sheet, 6,400 px on a phone). The other parts are the same components as before, one press away.

import React from "react";
import WorldClock from "./WorldClock";
import TimeConverter from "./TimeConverter";
import ExpiryCalendar from "./ExpiryCalendar";
import HolidayCalendar from "./HolidayCalendar";
import { useNextSession } from "../NextSession";
import { useExchangeNow } from "../clock/exchangeClock";
import { PageBar, PageHead, PagePart, usePageTab } from "../ux/PageKit";
import PageAi, { usePageReview } from "./review/PageAi";
import CalendarInsights from "./review/insights/Calendar";
import PrintCalendar from "./calendar-print/PrintCalendar";

const PARTS = [
  { id: "all", label: "Coming days", tip: "The next expiries, the holidays ahead and how you did on such days." },
  { id: "expiry", label: "Expiries", tip: "Every weekly and monthly NSE and BSE expiry, from the exchanges' own contract lists." },
  { id: "holidays", label: "Holidays", tip: "BSE / NSE holidays (NSE's own list) and NASDAQ holidays." },
  { id: "clocks", label: "Clocks & converter", tip: "Six live clocks on exchange time and a time-zone converter." },
  // 28 Nov 2026: the printable calendar — one page a month or the year on one page, saved as PDF, PNG or JPG, or printed
  { id: "print", label: "Print", tip: "A personal NSE trading calendar: one page a month or the whole year; print it or save it as PDF, PNG or JPG." },
];
const PART_IDS = PARTS.map((p) => p.id);

/** NSE's time, ticking by itself: the page around it is not drawn again every second */
function NseTime() {
  const now = useExchangeNow(1000);
  return new Date(now).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}

export default function CalendarView() {
  const [part, setPart] = usePageTab("calendar", PART_IDS);
  // 28 Nov 2026: the coming 30 days in charts, your results by kind of day, and the AI's plan (NVIDIA free by itself; paid on a press)
  const [review, reloadReview] = usePageReview("calendar");
  const ns = useNextSession();
  const d = ns.data;
  const later = d ? (d.upcoming || [])[0] : null;
  return (
    <>
      <PageHead
        title="Calendar"
        text="The next trading day, every expiry and the holiday lists, read from the exchanges themselves and kept current by the server."
      />
      <PageBar
        label={d ? d.next.label : "…"}
        labelTitle="Next trading day"
        kpis={[
          { label: "NSE time (IST)", value: <NseTime />, tip: "NSE's time, kept in step with India's time servers — not this computer's clock." },
          { label: "Market opens", value: d ? `${d.next.short}, ${d.next.openClock}` : null },
          { label: "Next holiday", value: later ? `${later.short} · ${later.name}` : d ? "none listed" : null, more: true },
          { label: "Holiday list", value: d ? (d.verify.status === "match" ? "NSE ✓" : d.verify.status === "differs" ? "NSE (differs)" : "built-in") : null, tone: d && d.verify.status === "differs" ? "warn" : "", more: true, tip: d ? d.verify.text : undefined },
        ]}
        tabs={PARTS}
        tab={part}
        onTab={setPart}
        tabsLabel="Calendar sections"
      />
      <PagePart id="all" tab={part}>
        <CalendarInsights cal={review && review.calendar} />
        <PageAi page="calendar" title="AI plan for the coming days" data={review} onDone={reloadReview} />
      </PagePart>
      <PagePart id="print" tab={part}>
        <PrintCalendar />
      </PagePart>
      <PagePart id="clocks" tab={part}>
        <WorldClock />
        <TimeConverter />
      </PagePart>
      <PagePart id="expiry" tab={part}>
        {/* every weekly and monthly derivatives expiry, from the exchanges' own contract lists (server/expiry.js) */}
        <ExpiryCalendar />
      </PagePart>
      <PagePart id="holidays" tab={part}>
        <div className="sr-two">
          <HolidayCalendar market="india" />
          <HolidayCalendar market="nasdaq" />
        </div>
      </PagePart>
    </>
  );
}

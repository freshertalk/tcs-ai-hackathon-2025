// The Calendar workspace in the Journal's anatomy (23 Nov 2026): the head card, the sticky bar (the next trading day,
// the next holiday, NSE's time, whether the holiday list is NSE's own) and the parts in tabs. The first tab is the month with everything
// known of each date (MonthBoard.jsx, 2 Jan 2027); the second is the coming
// days only: the next expiries, the holidays ahead and your own results by kind of day (30 Dec 2026 — it was everything
// on one sheet, 6,400 px on a phone). The other parts are the same components as before, one press away.

import React from "react";
import WorldClock from "./WorldClock";
import TimeConverter from "./TimeConverter";
import ExpiryCalendar from "./ExpiryCalendar";
import HolidayCalendar from "./HolidayCalendar";
import { useNextSession } from "../NextSession";
import { PageBar, PageHead, PagePart, usePageTab } from "../ux/PageKit";
import PageAi, { usePageReview } from "./review/PageAi";
import Indices from "./indices/Indices";
import CalendarInsights from "./review/insights/Calendar";
import PrintCalendar from "./calendar-print/PrintCalendar";
import MonthBoard from "./calendar-print/MonthBoard";

const PARTS = [
  // 2 Jan 2027: each date with everything known of it, filled by the server at 8:30 AM and 8:30 PM
  { id: "month", label: "Calendar", tip: "Every date with what can move it: results, ex-dates, data and policy, the US and the world, expiries, deals and news." },
  { id: "all", label: "Coming days", tip: "The next expiries, the holidays ahead and how you did on such days." },
  { id: "expiry", label: "Expiries", tip: "Every weekly and monthly NSE and BSE expiry, from the exchanges' own contract lists." },
  { id: "holidays", label: "Holidays", tip: "BSE / NSE holidays (NSE's own list) and NASDAQ holidays." },
  { id: "clocks", label: "Clocks & converter", tip: "Six live clocks on exchange time and a time-zone converter." },
  // 1 Jan 2027: the year and the month by NIFTY and SENSEX, beside the dates they are read with (it was a page of its own)
  { id: "indices", label: "Indices by month", tip: "NIFTY 50 and SENSEX year by year and month by month: points and percent, how each calendar month behaves, and projections kept to a measured record." },
  // 28 Nov 2026: the printable calendar — one page a month or the year on one page, saved as PDF, PNG or JPG, or printed
  { id: "print", label: "Print", tip: "A personal NSE trading calendar: one page a month or the whole year; print it or save it as PDF, PNG or JPG." },
];
const PART_IDS = PARTS.map((p) => p.id);

export default function CalendarView() {
  const [part, setPart] = usePageTab("calendar", PART_IDS);
  // 28 Nov 2026: the coming 30 days in charts, your results by kind of day, and the AI's plan (the default model)
  const [review, reloadReview] = usePageReview("calendar");
  const ns = useNextSession();
  const d = ns.data;
  const later = d ? (d.upcoming || [])[0] : null;
  return (
    <>
      <PageHead
        title="Calendar & indices"
        text="Every date with what can move it, filled at 8:30 AM and 8:30 PM every day; the expiries and holidays as the exchanges list them; and NIFTY 50 and SENSEX month by month: the move in points and percent, how each calendar month behaves, the patterns traders watch, and projections kept to a measured record."
      />
      <PageBar
        label={d ? d.next.label : "…"}
        labelTitle="Next trading day"
        kpis={[
          { label: "Market opens", value: d ? `${d.next.short}, ${d.next.openClock}` : null },
          { label: "Next holiday", value: later ? `${later.short} · ${later.name}` : d ? "none listed" : null, more: true },
          { label: "Holiday list", value: d ? (d.verify.status === "match" ? "NSE ✓" : d.verify.status === "differs" ? "NSE (differs)" : "built-in") : null, tone: d && d.verify.status === "differs" ? "warn" : "", more: true, tip: d ? d.verify.text : undefined },
        ]}
        tabs={PARTS}
        tab={part}
        onTab={setPart}
        tabsLabel="Calendar sections"
          first={window.innerWidth < 1000 ? 133 : 0}
      />
      <PagePart id="month" tab={part}>
        <MonthBoard />
      </PagePart>
      <PagePart id="all" tab={part}>
        <CalendarInsights cal={review && review.calendar} />
        <PageAi page="calendar" title="AI plan for the coming days" data={review} onDone={reloadReview} />
      </PagePart>
      <PagePart id="print" tab={part}>
        <PrintCalendar />
      </PagePart>
      {part === "indices" && <Indices />}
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

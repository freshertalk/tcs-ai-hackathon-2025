// The Desk in six steps, for a first visit (27 Dec 2026).
//
// The first time the Desk is opened this sits open above the trade plan. "Got it" tucks it away for good: from then on
// it is one folded line at the foot of the page ("How to use the Desk"), so the screen a trader looks at all day carries
// nothing extra. The choice is remembered on this device.
import React, { useEffect, useState } from "react";

const KEY = "vpt.desk.guide";
const EVENT = "vpt:desk-guide";

const seen = () => {
  try {
    return window.localStorage.getItem(KEY) === "seen";
  } catch (_) {
    return false;
  }
};

/** On a phone the answer comes first: the guide is one line there, opened by a tap (29 Dec 2026). */
const small = () => typeof window.matchMedia === "function" && Boolean((window.matchMedia("(max-width: 760px)") || {}).matches);

/** @param place "top" (shown until "Got it") or "foot" (the folded line, once it has been seen) */
export default function DeskGuide({ place = "top" }) {
  const [done, setDone] = useState(seen);
  const [phone] = useState(small);
  useEffect(() => {
    const sync = () => setDone(seen());
    window.addEventListener(EVENT, sync);
    return () => window.removeEventListener(EVENT, sync);
  }, []);
  const gotIt = () => {
    try {
      window.localStorage.setItem(KEY, "seen");
    } catch (_) {
      /* remembered for this visit only */
    }
    setDone(true);
    window.dispatchEvent(new Event(EVENT));
  };
  if (place === "top" ? done : !done) return null;

  return (
    <details className="an-card dbg dkg" open={place === "top" && !phone} aria-label="How to use the Desk">
      <summary>
        <b>How to use the Desk</b>
        <span>A 1-minute guide</span>
      </summary>

      <p className="dbg__lead">
        The Desk answers one question for the stock you have open: <b>is there a trade worth taking right now, and exactly how?</b> Read it from the top; most days the answer is
        “no trade”, and that is a useful answer.
      </p>

      <ol className="dbg__steps">
        <li>
          <b>The clear picture.</b> One sentence on what to do now, which way each reading points, and the buy and the sell side by side with how often each target comes first. The
          intraday data beside it holds the day in figures: the move, how far the price may go, the order book and the volume. “Kite chart” opens the candles in Kite.
        </li>
        <li>
          <b>The grade.</b> A, B, C or “No trade”. A means the set-up, the market, the day’s trend and the forecast agree. C means something important is against it: trade smaller
          or skip it.
        </li>
        <li>
          <b>The plan.</b> Where to enter, where the stop goes, the target, how many shares, and the rupees at risk — worked out from your own risk settings, after charges.
        </li>
        <li>
          <b>The checks.</b> What is against the plan is listed first. If the risk gate says no (daily loss limit, too many trades, too little time), the plan cannot be taken.
        </li>
        <li>
          <b>News &amp; events.</b> Exchange filings and today’s headlines appear by themselves. “Get AI news” reads the web for this one stock; it uses AI credit and shows what it
          cost.
        </li>
        <li>
          <b>One press.</b> “Review buy order” (or sell) opens the order ticket already filled in with the stop; nothing is sent until you confirm there. With Trading switched
          OFF the button is “Take on paper”: no order is sent, and the plan is followed to its end.
        </li>
      </ol>

      <div className="dbg__eg">
        <b>Remember.</b> A grade is a reading, not a promise: an A can lose and often will. Every graded plan is recorded and scored after charges, taken or not — see{" "}
        <b>Debrief → Trade plans</b> for what has actually paid.
      </div>
      <div className="dbg__eg">
        <b>The odds, plainly.</b> SEBI’s own study found that 7 in 10 individual intraday traders in shares lost money in 2022–23, and that charges were a large part of it. So the Desk refuses a trade whose charges are a quarter of what it risks, keeps every plan small against your capital, and says “no trade” often. That is it working.
      </div>

      {place === "top" ? (
        <p className="dkg__act">
          <button type="button" className="adm-btn adm-btn--solid" onClick={gotIt}>
            Got it
          </button>
          <small>This guide stays folded under Technicals (Details on a phone).</small>
        </p>
      ) : null}
    </details>
  );
}

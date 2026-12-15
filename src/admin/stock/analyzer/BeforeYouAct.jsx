// "Before you act" (15 Dec 2026): the live call's plan read against the 5- and 15-minute forecast, as a short list beside the
// two forecast tiles. The reading itself is in intradayChecks.js (rules only); this draws it. A check is a reading, not advice.

import React, { useState } from "react";
import { useExchangeNow } from "../../clock/exchangeClock";
import { checksHeadline, tradeChecks } from "./intradayChecks";
import "./intraday-now.css";

const MARK = { good: "✓", warn: "!", info: "i" };
const WORD = { good: "In favour", warn: "Look twice", info: "Note" };
const FIRST = 3; // the row stays short: what needs a second look first, the rest on a press

/** Minutes from now (exchange time) to the automatic MIS square-off, on a weekday; else null. */
export function minsToSquareOff(sq, now) {
  if (!sq || typeof sq.min !== "number") return null;
  const d = new Date(now + 5.5 * 3600 * 1000);
  if (d.getUTCDay() < 1 || d.getUTCDay() > 5) return null;
  return sq.min - (d.getUTCHours() * 60 + d.getUTCMinutes());
}

/**
 * @param day       the live call (verdict.day) or null
 * @param cast      the combined forecast (useBestcast's data) or null
 * @param price     the price now
 * @param squareOff the MIS square-off time ({ min, clock }) or null
 */
export default function BeforeYouAct({ day = null, cast = null, price = null, squareOff = null }) {
  const now = useExchangeNow(30000);
  const hz = cast && cast.available ? cast.horizons || [] : [];
  const list = tradeChecks({ day, h5: hz.find((x) => x.key === "5") || null, h15: hz.find((x) => x.key === "15") || null, price, minsToSquareOff: minsToSquareOff(squareOff, now) });
  const head = checksHeadline(list);
  const [all, setAll] = useState(false);
  const ordered = [...list.filter((c) => c.tone === "warn"), ...list.filter((c) => c.tone !== "warn")];
  const shown = all ? ordered : ordered.slice(0, FIRST);
  const more = ordered.length - shown.length;
  return (
    <div className={`bya bya--${head.tone}`} role="group" aria-label="Before you act">
      <div className="bya__top">
        <span className="bya__k">Before you act</span>
        <small className={`bya__sum is-${head.tone}`}>{head.text}</small>
      </div>
      {list.length === 0 ? (
        <p className="bya__none">The call and the forecast are read against each other here once both are in.</p>
      ) : (
        <ul className="bya__list">
          {shown.map((c) => (
            <li key={c.id} className={`bya__item is-${c.tone}`}>
              <span className="bya__mark" aria-hidden="true">
                {MARK[c.tone]}
              </span>
              <span>
                <span className="adm-sr">{WORD[c.tone]}: </span>
                {c.text}
              </span>
            </li>
          ))}
        </ul>
      )}
      {(more > 0 || all) && ordered.length > FIRST && (
        <button type="button" className="bya__more" aria-expanded={all} onClick={() => setAll((x) => !x)}>
          {all ? "Show fewer" : `${more} more check${more === 1 ? "" : "s"}`}
        </button>
      )}
      <small className="bya__foot">The call's plan read against the forecast. A reading, not advice.</small>
    </div>
  );
}

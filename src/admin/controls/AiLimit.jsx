// The day's limit for paid AI, among the limits of Controls (1 Jan 2027, the owner: "give this control also in /vdesk along with other
// controls"). The amount is held by the server for every paid AI request for trading (server/ai/need.js, ai/engine.js). The AI page sets
// the same amount (AiCredit.jsx); nothing raises it by itself.

import React, { useId } from "react";
import InfoButton from "./InfoButton";
import useAiCredit, { usd } from "./useAiCredit";

export default function AiLimit() {
  const id = useId();
  const { limit, text, setTyped, busy, bad, same, submit } = useAiCredit();
  if (!limit) return null;
  return (
    <li className="ctl-row">
      <span className="ctl-words">
        <span className="ctl-name">
          <label htmlFor={id}>Paid AI limit a day</label>
          <InfoButton id="ai-limit" label="Paid AI limit a day" />
        </span>
        <small className={limit.reached ? "ctl-needs" : undefined}>
          {`About ${usd(limit.used)} used today${limit.usd === null ? ", no limit" : ` of ${usd(limit.usd)}`}.${limit.reached ? " Reached: paid AI is not asked until you raise it or the day ends." : ""}`}
        </small>
      </span>
      <form className="ctl-amount" onSubmit={submit}>
        <span aria-hidden="true">$</span>
        <input id={id} type="number" inputMode="decimal" min="0.5" step="0.5" placeholder="none" value={text} disabled={busy} onChange={(e) => setTyped(e.target.value)} />
        {!same && (
          <button type="submit" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={busy || bad}>
            Save
          </button>
        )}
      </form>
    </li>
  );
}

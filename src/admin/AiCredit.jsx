// The AI credit for a day, on the AI page beside the default model (1 Jan 2027, the owner: "give an option to set AI credit on the given
// screen … user can set AI credit to use"). It is the same amount as "Paid AI limit a day" in Controls.

import React, { useId } from "react";
import { useAuth } from "./auth";
import InfoButton from "./controls/InfoButton";
import useAiCredit, { usd } from "./controls/useAiCredit";

const QUICK = [2, 5, 10, 20];

export default function AiCredit() {
  const id = useId();
  const { user } = useAuth() || {};
  const mine = Boolean(user && user.role === "superadmin");
  const { limit, text, setTyped, busy, bad, same, save, submit } = useAiCredit();
  if (!limit) return null;
  const left = limit.usd === null ? null : Math.max(0, limit.usd - limit.used);
  const share = limit.usd ? Math.min(100, (limit.used / limit.usd) * 100) : 0;
  return (
    <section className={`ais-card aic ${limit.reached ? "is-over" : ""}`} aria-labelledby={id}>
      <h2 id={id}>
        AI credit for a day <InfoButton id="ai-limit" label="AI credit for a day" />
      </h2>
      <p className="aic-sum">
        <b>{usd(limit.used)}</b> used today{limit.usd === null ? " · no limit" : ` of ${usd(limit.usd)} · ${usd(left)} left`}
      </p>
      {limit.usd !== null && (
        <div className="aic-bar" aria-hidden="true">
          <i style={{ width: `${share}%` }} />
        </div>
      )}
      {limit.reached && <p className="ais-note is-over">The credit for today is used up. Paid AI is not asked until you raise it or the day ends.</p>}
      {mine && (
        <form className="aic-set" onSubmit={submit}>
          <label htmlFor={`${id}-usd`}>Use up to</label>
          <span className="aic-box">
            <span aria-hidden="true">$</span>
            <input id={`${id}-usd`} type="number" inputMode="decimal" min="0.5" step="0.5" placeholder="no limit" value={text} disabled={busy} onChange={(e) => setTyped(e.target.value)} />
          </span>
          <span>a day</span>
          <button type="submit" className="adm-btn adm-btn--solid adm-btn--sm" disabled={busy || bad || same}>
            Set
          </button>
          <span className="aic-quick">
            {QUICK.map((x) => (
              <button key={x} type="button" className="ais-chip" aria-pressed={limit.usd === x} disabled={busy || limit.usd === x} onClick={() => save(x)}>
                ${x}
              </button>
            ))}
          </span>
        </form>
      )}
      <p className="ais-note">An estimate at list prices, for AI used in trading. It starts again at midnight. The balance itself is bought and shown in the AI company’s own console.</p>
    </section>
  );
}

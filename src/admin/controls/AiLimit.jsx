// The day's limit for paid AI, among the limits of Controls (1 Jan 2027, the owner: "give this control also in /vdesk along with other
// controls"). The amount is held by the server for every paid AI request for trading (server/ai/need.js, ai/engine.js). Read when the
// section opens and after a change; nothing raises it by itself.

import React, { useEffect, useId, useState } from "react";
import { api } from "../api";
import { snack } from "../ux/snack";
import InfoButton from "./InfoButton";

const URL = "/api/admin/ai/need";
const usd = (x) => `$${Number(x).toFixed(2).replace(/\.00$/, "")}`;

export default function AiLimit() {
  const id = useId();
  const [limit, setLimit] = useState(null); // { usd, used, reached }
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const take = (d) => {
    if (!d || !d.limit) return;
    setLimit(d.limit);
    setTyped(d.limit.usd === null ? "" : String(d.limit.usd));
  };
  useEffect(() => {
    let alive = true;
    api(URL)
      .then((d) => alive && take(d))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  if (!limit) return null;
  const value = typed.trim() === "" ? null : Number(typed);
  const same = value === limit.usd;
  const bad = value !== null && !(value > 0);
  const save = (e) => {
    e.preventDefault();
    if (same || bad || busy) return;
    setBusy(true);
    api(URL, { method: "PUT", body: { limitUsd: value } })
      .then((d) => {
        take(d);
        snack(value === null ? "Paid AI has no daily limit now." : `Paid AI may cost up to ${usd(value)} a day.`, { tone: value === null ? "warn" : "ok", key: "ctl-ai-limit" });
      })
      .catch((x) => snack(x.message || "The limit could not be changed.", { tone: "error" }))
      .finally(() => setBusy(false));
  };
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
      <form className="ctl-amount" onSubmit={save}>
        <span aria-hidden="true">$</span>
        <input id={id} type="number" inputMode="decimal" min="0.5" step="0.5" placeholder="none" value={typed} disabled={busy} onChange={(e) => setTyped(e.target.value)} />
        {!same && (
          <button type="submit" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={busy || bad}>
            Save
          </button>
        )}
      </form>
    </li>
  );
}

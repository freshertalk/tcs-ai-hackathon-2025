// The AI switch (1 Jan 2027, the owner: "a new switch in the AI page which will be super button; if that is ON, then only we can turn ON or
// OFF the AI of a stock on the Desk"). One press over every AI feature of trading. The server holds it and turns it off by itself
// (server/ai/master.js): at 3:35 PM, with a new day, without Zerodha, and when nobody is using DrishtiAI.

import React, { useId, useState } from "react";
import { api } from "./api";
import { useAuth } from "./auth";
import { publishAiStatus, useAiStatus } from "./aiStatus";
import { snack } from "./ux/snack";
import InfoButton from "./controls/InfoButton";
import { adminPath } from "./paths";

const at = (iso) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }).toUpperCase();

export default function AiMaster() {
  const id = useId();
  const { user } = useAuth() || {};
  const s = useAiStatus();
  const [busy, setBusy] = useState(false);
  const m = s && s.master;
  if (!m) return null;
  const mine = Boolean(user && user.role === "superadmin");
  const flip = () => {
    setBusy(true);
    api("/api/admin/ai/master", { method: "PUT", body: { on: !m.on } })
      .then((d) => {
        publishAiStatus(d);
        snack(d.master.on ? "The AI is on. Switch it on for a stock on the Desk, or ask in TradeAI." : "The AI is off everywhere. Nothing more is asked.", { tone: d.master.on ? "ok" : "warn", key: "ai-master" });
      })
      .catch((e) => snack(e.message || "The AI could not be switched.", { tone: "error" }))
      .finally(() => setBusy(false));
  };
  return (
    <section className={`aim ${m.on ? "is-on" : ""}`} aria-labelledby={id}>
      <div>
        <h2>
          <span id={id}>AI for trading is {m.on ? "on" : "off"}</span> <InfoButton id="ai-master" label="The AI switch" />
        </h2>
        <p>
          {m.on
            ? `${m.since ? `On since ${at(m.since)}. ` : ""}It turns itself off ${m.closes ? "at 3:35 PM, " : ""}after ${m.idleMin} minutes without activity, or if Zerodha disconnects.`
            : `${m.why} No AI is asked on the Desk, in TradeAI or anywhere else until you turn it on.`}
        </p>
      </div>
      <button type="button" role="switch" aria-checked={m.on} aria-labelledby={id} className="aim__switch" disabled={busy || !mine} onClick={flip}>
        <i aria-hidden="true" />
        <span>{m.on ? "ON" : "OFF"}</span>
      </button>
    </section>
  );
}

/** One line where the AI is used, shown only while the switch is off. */
export function AiOff({ className = "", children = "The AI is off." }) {
  const s = useAiStatus();
  if (!s || !s.master || s.master.on) return null;
  return (
    <p className={className} role="status">
      {children} <a href={adminPath("/ai")}>Turn it on</a>
    </p>
  );
}

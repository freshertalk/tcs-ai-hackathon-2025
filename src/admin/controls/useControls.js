// Every switch of trading, as the server obeys it (1 Jan 2027; server/trading/controls.js). One read, shown on /vdesk and nowhere else
// switched: a change made here, in TradeAI or by the clock reaches every open page over the live channel at once.

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { adminPath } from "../paths";
import { everyVisible } from "../visible";

export const URL = "/api/admin/trading/controls";
export const CONTROLS_HREF = `${adminPath("")}#controls`;
export const LIMITS_HREF = `${adminPath("")}?open=limits#controls`; // on a phone the group of limits is folded: this opens it
const TOPICS = ["controls", "trading", "riskguardian", "exitguard", "chattrade", "sniper", "autopilot", "system"];

export function useControls(allowed = true) {
  const [view, setView] = useState(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState({}); // the switches whose answer is awaited
  const asked = useRef(0); // a reading that left before a press must not undo what the press brought back
  const load = useCallback(() => {
    const n = asked.current;
    return api(URL)
      .then((v) => {
        if (n !== asked.current || !v || !Array.isArray(v.groups)) return;
        setView(v);
        setErr("");
      })
      .catch((e) => n === asked.current && setErr(e.message || "The controls could not be read."));
  }, []);
  useEffect(() => {
    if (!allowed) return undefined;
    load();
    return everyVisible(load, 15000, { topics: TOPICS });
  }, [allowed, load]);

  /** Turns one switch, or "all". Resolves with what the server read back after it; what it refuses is thrown, and the switch stays as it stands. */
  const put = useCallback(
    async (id, on) => {
      asked.current += 1;
      setBusy((b) => ({ ...b, [id]: true }));
      try {
        const v = await api(`${URL}/${id}`, { method: "PUT", body: { on } });
        asked.current += 1;
        if (v && Array.isArray(v.groups)) setView(v);
        setErr("");
        return v;
      } catch (e) {
        load();
        throw e;
      } finally {
        setBusy((b) => ({ ...b, [id]: false }));
      }
    },
    [load]
  );
  return { view, err, busy, put, load };
}

// The day's limit for paid AI (server/ai/need.js), for the two places that set it: Controls on /vdesk (AiLimit.jsx) and the AI page
// (AiCredit.jsx). One amount, held by the server; a change made in one place is read again by the other.

import { useEffect, useState } from "react";
import { api } from "../api";
import { useTopics } from "../live";
import { snack } from "../ux/snack";

const URL = "/api/admin/ai/need";
export const usd = (x) => `$${Number(x).toFixed(2).replace(/\.00$/, "")}`;

export default function useAiCredit() {
  const [limit, setLimit] = useState(null); // { usd, used, reached }
  const [typed, setTyped] = useState(null); // what is in the box while it is being changed
  const [busy, setBusy] = useState(false);
  const take = (d) => d && d.limit && setLimit(d.limit);
  useEffect(() => {
    let alive = true;
    api(URL)
      .then((d) => alive && take(d))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  useTopics(["ai"], () => {
    api(URL)
      .then(take)
      .catch(() => {});
  });
  const text = typed !== null ? typed : !limit || limit.usd === null ? "" : String(limit.usd);
  const value = text.trim() === "" ? null : Number(text);
  const bad = value !== null && !(value > 0);
  const save = (amount) => {
    if (busy) return;
    setBusy(true);
    api(URL, { method: "PUT", body: { limitUsd: amount } })
      .then((d) => {
        take(d);
        setTyped(null);
        snack(amount === null ? "Paid AI has no daily limit now." : `Paid AI may cost up to ${usd(amount)} a day.`, { tone: amount === null ? "warn" : "ok", key: "ctl-ai-limit" });
      })
      .catch((x) => snack(x.message || "The limit could not be changed.", { tone: "error" }))
      .finally(() => setBusy(false));
  };
  const submit = (e) => {
    e.preventDefault();
    if (limit && value !== limit.usd && !bad) save(value);
  };
  return { limit, text, setTyped, busy, bad, same: !limit || value === limit.usd, save, submit };
}

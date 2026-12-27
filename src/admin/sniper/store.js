// What the sniper's popup and its board both read (28 Dec 2026): one copy, one poll, however many of them are on screen.
import { useEffect, useState } from "react";
import { api } from "../api";
import { onTopics } from "../live";
import { everyVisible } from "../visible";

export const URL = "/api/admin/market/sniper";
const listeners = new Set();
let state = null;
let stop = null;
/** The server's clock minus this device's, so a countdown is right on a phone whose clock is not. */
let skew = 0;

function put(next) {
  state = next;
  for (const fn of listeners) fn(next);
}
export function refresh() {
  return api(URL)
    .then((d) => {
      if (!d || !Array.isArray(d.asks)) return;
      skew = Date.parse(d.at) - Date.now() || 0;
      put(d);
    })
    .catch(() => {});
}
export const serverNow = () => Date.now() + skew;

export function useSniper() {
  const [data, setData] = useState(state);
  useEffect(() => {
    listeners.add(setData);
    if (listeners.size === 1) {
      refresh();
      const poll = everyVisible(refresh, 15000, { topics: ["sniper"] });
      // a ready shot is read at once in a background tab too: its sound and the tab's title are how you hear of it
      const off = onTopics(["sniper"], () => document.visibilityState === "hidden" && refresh());
      stop = () => {
        poll();
        if (off) off();
      };
    } else setData(state);
    return () => {
      listeners.delete(setData);
      if (!listeners.size && stop) {
        stop();
        stop = null;
      }
    };
  }, []);
  return data;
}

/** One press. The answer (or the reason nothing was sent) comes back; the state is read again either way. */
export async function press(shotId, action, body) {
  try {
    return await api(`${URL}/${encodeURIComponent(shotId)}/${action}`, { method: "POST", body: body || {} });
  } finally {
    refresh();
  }
}

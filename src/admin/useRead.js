// One read kept fresh, for any page (from the Academy's own, 31 Dec 2026): at once, again whenever the server says one of its topics
// changed (the live channel), and every so often as a safety net. A failed refresh keeps what is on screen, with the error beside it.
// An answer for an address already left (another stock was opened meanwhile) is never shown.

import { useCallback, useEffect, useRef, useState } from "react";
import { api, peek } from "./api";
import { everyVisible } from "./visible";

/**
 * @param url    what to read; empty = nothing is read
 * @param every  the safety net, ms   @param topics live topics (server/live.js)
 * @param seen   ms: an answer from this visit no older than this is drawn while the fresh one is on its way
 * @param hold   when the address changes, the last answer stays on screen until the new one is in (a filter of the same page)
 * @param gate   the page tab it sits in (ux/partGate.js): it waits while that tab is hidden
 * @returns { data, error, loading, reload(), set(data) }  set: what a button's own answer replaces it with
 */
export default function useRead(url, { every = 120000, topics = ["academy"], seen = 0, hold = false, gate = null } = {}) {
  const [state, setState] = useState({ url: "", data: null, error: "" });
  const latest = useRef(url);
  latest.current = url;
  const load = useCallback(() => {
    if (!url) return Promise.resolve();
    return api(url)
      .then((data) => latest.current === url && setState({ url, data, error: "" }))
      .catch((e) => latest.current === url && setState((s) => ({ url, data: s.url === url ? s.data : null, error: (e && e.message) || "Could not be read." })));
  }, [url]);
  const set = useCallback((next) => setState((s) => ({ url, data: typeof next === "function" ? next(s.url === url ? s.data : null) : next, error: "" })), [url]);
  const key = topics.join(",");
  useEffect(() => {
    if (!url) return undefined;
    load();
    return everyVisible(load, every, { topics: key.split(","), gate });
  }, [url, load, key, every, gate]);
  const mine = state.url === url;
  const data = mine ? state.data : (url && seen && peek(url, seen)) || (hold ? state.data : null);
  return { data, error: mine ? state.error : "", loading: Boolean(url) && !mine, reload: load, set };
}

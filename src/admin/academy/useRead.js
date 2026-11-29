// Read one Academy page's data: at once, again whenever the course or this person's progress changes (the live channel), and
// every two minutes as a safety net. A failed refresh keeps what is on screen.

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { everyVisible } from "../visible";

export default function useRead(url, { topics = ["academy"] } = {}) {
  const [state, setState] = useState({ url: "", data: null, error: "" });
  const latest = useRef(url);
  latest.current = url;
  const load = useCallback(() => {
    if (!url) return Promise.resolve();
    return api(url)
      .then((data) => latest.current === url && setState({ url, data, error: "" }))
      .catch((e) => latest.current === url && setState((s) => ({ url, data: s.url === url ? s.data : null, error: e.message })));
  }, [url]);
  const key = topics.join(",");
  useEffect(() => {
    load();
    return everyVisible(load, 120000, { catchUp: true, topics: key.split(",") });
  }, [load, key]);
  const mine = state.url === url;
  return { data: mine ? state.data : null, error: mine ? state.error : "", reload: load };
}

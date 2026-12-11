// What /vdesk's first screen reads, and how often. Only what the server already works out — no AI is asked, nothing is sent
// to the broker but reads. A tab in the background does not poll (visible.js); a change the server announces is read at
// once. A part that fails keeps its last answer and says so; it never takes the others with it.

import { useEffect, useState } from "react";
import { api } from "../api";
import { everyVisible } from "../visible";
import { INDICES, QUOTES_URL } from "./homeData";

/** Reads each of `urls` { key: path } every `ms`, and when a live topic says so. @returns { key: answer, errors: {} } */
function useReads(urls, ms, topics) {
  const [d, setD] = useState({ errors: {} });
  const list = JSON.stringify(urls);
  useEffect(() => {
    const entries = Object.entries(JSON.parse(list));
    if (!entries.length) return undefined;
    let alive = true;
    const load = () => {
      entries.forEach(([key, path]) => {
        api(path)
          .then((v) => alive && setD((x) => ({ ...x, [key]: v, errors: { ...x.errors, [key]: null } })))
          .catch((e) => alive && setD((x) => ({ ...x, errors: { ...x.errors, [key]: (e && e.message) || "Could not be read." } })));
      });
    };
    load();
    const stop = everyVisible(load, ms, { topics });
    return () => {
      alive = false;
      stop();
    };
    // the list of topics is a constant at each call
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, ms]);
  return d;
}

/** Prices, the market's reading and the slower daily work. `on` false (hidden under Customize) reads nothing. */
export function useMarketData(on) {
  const status = useReads(on ? { status: "/api/admin/market/status" } : {}, 60000, ["market"]);
  // the indices and your watchlist in one read, so the watchlist's up and down count has prices without the live stream too
  const watch = ((status.status && status.status.watchlist) || []).slice(0, 90);
  const quotesUrl = watch.length ? `/api/admin/market/quotes?symbols=${encodeURIComponent([...INDICES.map((i) => i.symbol), ...watch].join(","))}` : QUOTES_URL;
  const fast = useReads(on ? { quotes: quotesUrl } : {}, status.status && status.status.marketHours ? 10000 : 60000, ["market"]);
  const mid = useReads(on ? { context: "/api/admin/market/context", alerts: "/api/admin/market/alerts" } : {}, 60000, ["market", "alerts"]);
  const slow = useReads(on ? { expiries: "/api/admin/market/expiries" } : {}, 180000, ["expiry"]);
  // 6 Dec 2026: the morning trade setup (lean, PCR, its record) has its own live topic, "setup" — it was read with the expiry
  // calendar every 3 minutes and missed its own changes; now it is re-read the moment the setup changes, a minute's safety net
  const setup = useReads(on ? { setup: "/api/admin/market/setup" } : {}, 60000, ["setup", "expiry"]);
  return {
    status: status.status,
    quotes: fast.quotes,
    context: mid.context,
    alerts: mid.alerts,
    setup: setup.setup,
    expiries: slow.expiries,
    errors: { ...status.errors, ...fast.errors, ...mid.errors, ...slow.errors, ...setup.errors },
  };
}

const SPARKS = { s_nifty: "NIFTY 50", s_sensex: "SENSEX", s_bank: "NIFTY BANK", s_vix: "INDIA VIX" };
const sparkUrl = (s) => `/api/admin/market/candles/${encodeURIComponent(s)}?interval=5minute&days=5`;

/**
 * The charts and lists below the indices (29 Nov 2026). `live`: Zerodha is connected (the board and the candles come from it).
 * A block switched off under Customize reads nothing.
 */
export function useDeskData({ analytics, picks, sparks, live, open }) {
  const lines = useReads(sparks && live ? Object.fromEntries(Object.entries(SPARKS).map(([k, s]) => [k, sparkUrl(s)])) : {}, open ? 60000 : 600000, ["market"]);
  const board = useReads(analytics && live ? { board: "/api/admin/market/screener/board?index=nifty500" } : {}, open ? 60000 : 300000, ["market"]);
  const news = useReads(analytics ? { social: "/api/admin/social/digest?hours=24" } : {}, 180000, ["social"]);
  const day = useReads(picks ? { daypicks: "/api/admin/daypicks" } : {}, open ? 30000 : 180000, ["daypicks"]);
  // the ten at 8 AM, in brief (4 Dec 2026): it changes twice a day, so it is read rarely and at once when the server says so
  const ten = useReads(picks ? { ten: "/api/admin/ten/brief" } : {}, 300000, ["ten"]);
  const candles = {};
  for (const [k, s] of Object.entries(SPARKS)) if (lines[k]) candles[s] = lines[k];
  return { candles, board: board.board, boardError: board.errors.board || null, social: news.social, daypicks: day.daypicks, daypicksError: day.errors.daypicks || null, ten: ten.ten, tenError: ten.errors.ten || null };
}

/**
 * 11 Dec 2026: the followed stocks with a trade in play (server/watchboard.js inPlay — the Desk's own live calls, kept by
 * the server for a minute a stock). Every 15 seconds while the market is open, every 2 minutes otherwise, and at once when
 * the market's live topic says so. `on` false reads nothing.
 */
export function useInPlay(on, open) {
  const d = useReads(on ? { inplay: "/api/admin/market/watchboard/inplay?limit=6" } : {}, open ? 15000 : 120000, ["market"]);
  return { data: d.inplay, error: d.errors.inplay || "" };
}

/** The signed-in person's own Zerodha account: its status first, and the figures only while it is connected. */
export function useAccountData(on) {
  const s = useReads(on ? { status: "/api/admin/trading/status" } : {}, 60000, ["trading"]);
  const connected = Boolean(s.status && s.status.connected);
  const f = useReads(on && connected ? { summary: "/api/admin/trading/summary" } : {}, 30000, ["trading"]);
  return { status: s.status, summary: connected ? f.summary : undefined, errors: { ...s.errors, ...f.errors } };
}

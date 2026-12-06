// Real-time (6 Dec 2026, the real-time rebuild): the numbers it is judged by, under Site health — superadmins only.
//   warm start     ready in how long, which steps loaded, what waits for the Zerodha login; run it again
//   Zerodha budget calls in the last second against each limit, waiting by lane, rate-limit answers, the circuit breaker
//   shared reads   how often a page's account read was answered without another call to Zerodha
//   connections    tabs on the live channel, events kept for catch-up, replays and resyncs, slow readers let go
//   live prices    instruments streamed (by mode), parked for lack of room, Zerodha's cap
//   switches       every new piece can be switched off at once; only the owner changes them
// It reads on opening and whenever the live channel says health or a switch changed (no timer). Nothing here trades.
import React, { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import { useAuth } from "./auth";
import { useTopics } from "./live";

const pct = (x) => (x === null || x === undefined ? "—" : `${x}%`);
const took = (ms) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);
const LANES = { trade: "orders and protection", interactive: "pages", background: "background" };

export default function RealtimeCard() {
  const { user } = useAuth() || {};
  const owner = Boolean(user && user.owner);
  const [m, setM] = useState(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  const load = useCallback(() => {
    api("/api/admin/metrics")
      .then((v) => {
        setM(v);
        setErr("");
      })
      .catch((e) => setErr(e.message));
  }, []);
  useEffect(load, [load]);
  useTopics(["health", "system"], load, { gap: 3000 });

  const setFlag = async (name, value) => {
    setBusy(name);
    setNote("");
    try {
      await api(`/api/admin/flags/${encodeURIComponent(name)}`, { method: "PUT", body: { on: value === "default" ? null : value === "on" } });
      setNote("Switch saved. Pages follow within a moment.");
      load();
    } catch (e) {
      setNote(e.message);
    }
    setBusy("");
  };
  const rewarm = async () => {
    setBusy("warm");
    setNote("");
    try {
      await api("/api/admin/warmup/run", { method: "POST" });
      setNote("Warm-up started.");
      load();
    } catch (e) {
      setNote(e.message);
    }
    setBusy("");
  };

  const g = m && m.kite && m.kite[0];
  const w = m && m.warmup;
  const run = w && w.runs && w.runs[0];
  const t = m && m.streams && m.streams.market;
  return (
    <section className="mnt" aria-labelledby="rt-h">
      <h4 id="rt-h">Real-time</h4>
      <p className="auto__dim">How live data is kept fresh: the warm start, Zerodha's request budget, shared reads, the live connections and the switches. Nothing here places an order or spends AI credit.</p>
      {note && (
        <p className="adm-alert adm-alert--info" role="status">
          {note}
        </p>
      )}
      {err && !m ? <p className="adm-alert adm-alert--error">{err}</p> : null}
      {m && m.live && m.warmup && m.cache && m.memory && m.critical && m.idempotency ? (
        <ul className="mnt__list">
          <li>
            <b>Warm start</b>
            <span>
              {w.state === "idle" ? "not run on this server" : w.state === "warming" ? "warming up now" : `${w.state === "waiting-login" ? "ready, waiting for the Zerodha login" : w.state === "ready" ? "ready" : w.state}${w.readyMs !== null ? ` ${took(w.readyMs)} after start` : ""}${w.partial ? " (partial: the time budget ran out; the rest carried on)" : ""}`}
              {run ? ` · ${run.running ? "running now" : "last run"} (${run.reason}): ${run.steps.filter((s) => s.ok).length} of ${run.steps.length} steps loaded${run.running ? " so far" : ""}` : ""}
            </span>
            {run ? <small>{run.steps.map((s) => `${s.name}: ${s.ok ? s.note || "loaded" : s.note}`).join(" · ")}</small> : null}
            <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={Boolean(busy)} onClick={rewarm}>
              Warm up again
            </button>
          </li>
          {g ? (
            <li>
              <b>Zerodha request budget</b>
              <span>
                {Object.entries(g.buckets)
                  .map(([k, b]) => `${k} ${b.lastSecond}/${b.limitPerSecond} a second (${pct(b.usePercent)})${b.r429 ? ` · ${b.r429} rate-limited` : ""}${b.refused ? ` · ${b.refused} refused` : ""}`)
                  .join(" · ")}
              </span>
              <small>
                Circuit breaker {g.breaker.state}
                {g.breaker.opens ? ` (opened ${g.breaker.opens} time${g.breaker.opens === 1 ? "" : "s"})` : ""} · waiting now:{" "}
                {Object.entries(LANES)
                  .map(([k, label]) => `${label} ${Object.values(g.buckets).reduce((n, b) => n + ((b.waiting && b.waiting[k]) || 0), 0)}`)
                  .join(", ")}
              </small>
            </li>
          ) : (
            <li>
              <b>Zerodha request budget</b>
              <span>No Zerodha calls made yet on this server.</span>
            </li>
          )}
          <li>
            <b>Shared account reads</b>
            <span>{m.cache.accountHitPct === null ? "no account reads yet" : `${pct(m.cache.accountHitPct)} of page reads answered without another call to Zerodha`}</span>
            <small>Orders, protection and approvals always read fresh; any order update clears what is kept.</small>
          </li>
          <li>
            <b>Live connections</b>
            <span>
              {m.live.clients} on the live channel · {m.live.kept} events kept for catch-up · {m.live.replayed} replayed, {m.live.resyncs} full re-reads{m.live.dropped ? ` · ${m.live.dropped} slow readers let go` : ""}
            </span>
          </li>
          {t ? (
            <li>
              <b>Live prices from Zerodha</b>
              <span>
                {t.state} · {t.subscribed} of {t.wanted} instruments streamed (full {t.byMode.full}, quote {t.byMode.quote}, ltp {t.byMode.ltp}){t.parked ? ` · ${t.parked} parked for lack of room` : ""}
              </span>
              <small>Zerodha allows {t.cap.toLocaleString("en-IN")} instruments a connection and {t.maxConnections} connections; open positions come first, then orders, pages, watchlists, the screener universe.</small>
            </li>
          ) : null}
          <li>
            <b>Critical alerts</b>
            <span>{m.critical.on ? `${m.critical.kept} kept${m.critical.last ? ` · newest ${new Date(m.critical.last).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })}` : ""}` : "switched off"}</span>
          </li>
          <li>
            <b>Server</b>
            <span>
              memory {m.memory.rssMB} MB (heap {m.memory.heapMB} MB) · up {Math.round(m.uptimeS / 60)} min · once-only answers kept {m.idempotency.kept}
              {m.warmTier ? ` · live screener ${m.warmTier.state}${m.warmTier.stocks ? ` (${m.warmTier.stocks} stocks)` : ""}` : ""}
            </span>
          </li>
          {(m.flags || []).map((f) => (
            <li key={f.name}>
              <b>{f.label}</b>
              <span>{f.tip}</span>
              {owner ? (
                <span className="mnt__ctl">
                  <label>
                    <span>Switch</span>
                    <select value={f.source === "owner" ? (f.on ? "on" : "off") : "default"} disabled={busy === f.name} onChange={(e) => setFlag(f.name, e.target.value)} aria-label={`${f.label}: switch`}>
                      <option value="default">Default ({f.default ? "on" : "off"})</option>
                      <option value="on">On</option>
                      <option value="off">Off</option>
                    </select>
                  </label>
                  <small>{f.on ? "On" : "Off"}{f.source === "environment" ? ` (set by ${f.env} on the server)` : ""}</small>
                </span>
              ) : (
                <small>{f.on ? "On" : "Off"}</small>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

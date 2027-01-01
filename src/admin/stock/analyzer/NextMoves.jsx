// The Desk's forecast for the next 5 and 15 minutes (11 Dec 2026, the owner: "provide most accurate predictions for next 5
// minutes and 15 minutes for each stock in Desk screen").
//
//   NextMoves      under the stock's first-sight panel: about 5 and about 15 minutes ahead — the price, the move from now,
//                  the likely band (aimed at 70%), the chance of a rise and the lean — with what it was made from and its
//                  record on this desk.
//   useFollowedCasts, CastCell  the same two forecasts for every stock the desk follows live (your watchlist and the stocks
//                  opened in the last three hours), made on every 5-minute bar: cells of the board on the Now page.
//
// The server combines every forecast the desk already makes for the same moment, and "no change", by their measured misses
// (server/bestcast.js); this only shows it. It is a probability, not a promise: the record says how often it has been right.

import React, { useEffect, useMemo, useState } from "react";
import { api, peek } from "../../api";
import { everyVisible } from "../../visible";
import useRead from "../../useRead";
import { inr, isNum } from "./format";
import { StaleNote, isOld, missed, took } from "./staleNote";
import "./nextmoves.css";

const enc = encodeURIComponent;
const TOPICS = ["bestcast", "horizon", "consensus"];
const CASTS = "/api/admin/market/bestcast";
const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }) : "");
const pc = (x) => (isNum(x) ? `${Math.round(x * 100)}%` : "—");
const sgn = (x, d = 2) => (isNum(x) ? `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(d)}%` : "—");
const rs = (x) => (isNum(x) ? `${x > 0 ? "+" : x < 0 ? "−" : ""}₹${Math.abs(x).toFixed(2)}` : "—");
const sideOf = (h) => (h && h.lean === "up" ? "up" : h && h.lean === "down" ? "down" : "flat");
const SHORT = { still: "No change", forecaster: "Forecaster", update: "Live update", consensus: "Consensus", consensusUpdated: "Consensus + live" };

/** What the lean says, in words. */
export function leanWords(h) {
  if (!h) return "";
  if (h.lean === "up") return `Rise more likely · ${pc(h.pUp)} · ${h.tier}`;
  if (h.lean === "down") return `Fall more likely · ${pc(1 - h.pUp)} · ${h.tier}`;
  return `No clear lean · rise ${pc(h.pUp)}`;
}

/** The record of one horizon in one line. */
const sentence = (t) => (/[.!?]$/.test(t) ? t : `${t}.`);

export function recordWords(r) {
  if (!r || !r.checks) return "Not checked yet on this desk: its record starts with the first session it sees";
  const bits = [`${r.checks.toLocaleString("en-IN")} checks over ${r.sessions} session${r.sessions === 1 ? "" : "s"}`];
  if (r.leanCalls) bits.push(`leans right ${pc(r.leanRight)} of ${r.leanCalls.toLocaleString("en-IN")}`);
  if (r.leanHeld && r.leanHeld.length) bits.push(r.leanHeld.length >= 3 ? "leans held back" : `${r.leanHeld.join(" and ")} leans held back`);
  if (r.bandChecks) bits.push(`band held ${pc(r.bandHeld)} (aim 70%)`);
  if (isNum(r.skill)) bits.push(r.skill >= 0 ? `missed ${pc(r.skill)} less than "no change"` : `missed ${pc(-r.skill)} more than "no change"`);
  return bits.join(" · ");
}

export function useBestcast(symbol, enabled = true) {
  const url = `/api/admin/market/bestcast/${enc(symbol || "")}`;
  const [s, setS] = useState(() => {
    const seen = enabled && symbol ? peek(url, 30000) : null;
    return { loading: Boolean(enabled && symbol && !seen), data: seen || null, error: "" };
  });
  useEffect(() => {
    let alive = true;
    if (!enabled || !symbol) return undefined;
    const seen = peek(url, 30000);
    setS(seen ? took(seen) : { loading: true, data: null, error: "" });
    const read = () =>
      api(url)
        .then((d) => alive && setS(took(d)))
        .catch((e) => alive && setS(missed(e)));
    read();
    // every 10 seconds: the forecast moves with the live price between bars
    const stop = everyVisible(read, 10000, { topics: TOPICS });
    return () => {
      alive = false;
      if (stop) stop();
    };
  }, [url, symbol, enabled]);
  return s;
}

/** The band drawn around the price now: where the forecast sits and where "now" is. */
function Band({ h }) {
  if (!isNum(h.low) || !isNum(h.high)) return null;
  const lo = Math.min(h.low, h.from, h.price);
  const hi = Math.max(h.high, h.from, h.price);
  const span = hi - lo || 1;
  const at = (v) => `${(((v - lo) / span) * 100).toFixed(1)}%`;
  return (
    <div className="nm-band" role="img" aria-label={`Likely between ${inr(h.low)} and ${inr(h.high)}; now ${inr(h.from)}; forecast ${inr(h.price)}`}>
      <i className="nm-band__fill" style={{ left: at(h.low), width: `calc(${at(h.high)} - ${at(h.low)})` }} />
      <i className="nm-band__now" style={{ left: at(h.from) }} />
      <i className={`nm-band__mid nm-band__mid--${sideOf(h)}`} style={{ left: at(h.price) }} />
    </div>
  );
}

function Tile({ h, old = false }) {
  const side = sideOf(h);
  const move = isNum(h.price) && isNum(h.from) ? h.price - h.from : null;
  return (
    <div className={`nm-tile nm-tile--${side}`}>
      <div className="nm-tile__top">
        <span className="nm-tile__k">Next {h.key} min</span>
        <small>
          by {clock(h.at)}
          {old ? "" : ` · in ${h.minutesAhead} min`}
        </small>
      </div>
      <div className="nm-tile__mid">
        <b className="nm-tile__price">{inr(h.price)}</b>
        <span className={`nm-move nm-move--${side}`}>
          {rs(move)} ({sgn(h.pct)})
        </span>
      </div>
      <Band h={h} />
      <span className="nm-tile__band">
        {isNum(h.low) && isNum(h.high) ? `Likely ${inr(h.low)} – ${inr(h.high)} · ` : ""}
        {h.basis === "bar" ? `from ${inr(h.from)}, the last bar's close (no fresh price)` : `from ${inr(h.from)} now`}
      </span>
      <span className={`nm-lean nm-lean--${side}`}>
        <span aria-hidden="true">{side === "up" ? "▲" : side === "down" ? "▼" : "●"}</span> {leanWords(h)}
      </span>
      {h.tierRecord && (
        <span className="nm-tile__rec">
          A {h.tier} lean has been right {pc(h.tierRecord.right)} of {h.tierRecord.calls.toLocaleString("en-IN")} times here.
        </span>
      )}
      {h.helped && (
        <span className="nm-tile__rec">
          The evidence desk’s lean: right {pc(h.helped.right)} of {h.helped.calls.toLocaleString("en-IN")} times over {h.helped.sessions} sessions here.
        </span>
      )}
      {h.held && (
        <span className="nm-tile__rec">
          No lean is stated: {h.held.of === "all" ? "leans" : `${h.held.tier} leans`} have been right {pc(h.held.right)} of the last {h.held.calls.toLocaleString("en-IN")} here.
        </span>
      )}
      <span className="nm-tile__from">
        Made from:{" "}
        {(h.weights || []).map((w) => (
          <span key={w.key} className="nm-chip" data-tip={w.name}>
            {SHORT[w.key] || w.key} {pc(w.weight)}
          </span>
        ))}
      </span>
    </div>
  );
}

/** The Desk's panel for the open stock. */
/** In words: what the forecast starts from and who leads it (15 Dec 2026). */
export function basisWords(hz) {
  const list = hz || [];
  if (!list.length) return "";
  if (list.some((x) => x.learnedLeads)) return "Learned weights lead";
  if (list.some((x) => x.by === "carried")) return "From the price now";
  return "Best proven forecast";
}

/** The record by third of the 5-minute bar, in one line (or "" while there is none). */
export function phaseWords(r) {
  const list = ((r && r.byPhase) || []).filter((q) => q.checks >= 20 && isNum(q.skill));
  if (!list.length) return "";
  return `Made ${list.map((q) => `${q.phase} in the bar: ${q.skill >= 0 ? `${pc(q.skill)} less` : `${pc(-q.skill)} more`} miss than "no change"${isNum(q.bandHeld) ? `, band held ${pc(q.bandHeld)}` : ""}`).join(" · ")}.`;
}

/**
 * The Desk's panel for the open stock.
 * @param state  the forecast already read by the page (useBestcast), so the head's chips and this panel show one reading
 * @param lead   shown above the two forecasts (the live call's strip)
 * @param aside  shown beside the two forecasts (the "before you act" checks)
 */
export default function NextMoves({ symbol, onAll, state = null, lead = null, aside = null }) {
  const own = useBestcast(symbol, !state);
  const read = state || own;
  const { loading, data, error } = read;
  const old = isOld(read);
  const [open, setOpen] = useState(false);
  if (loading && !data) {
    return (
      <section className={`nm nm--wait${lead || aside ? " nm--now" : ""}`} aria-label="Next 5 and 15 minutes">
        {lead}
        <p className="nm-dim">Working out the next 5 and 15 minutes…</p>
      </section>
    );
  }
  if (!data)
    return error || lead ? (
      <section className={`nm nm--wait${lead || aside ? " nm--now" : ""}`} aria-label="Next 5 and 15 minutes">
        {lead}
        {error && <p className="nm-dim">The 5- and 15-minute forecast could not be read ({error}).</p>}
      </section>
    ) : null;
  const hz = data.available ? data.horizons || [] : [];
  const first = hz.find((x) => x.key === "15") || hz[0];
  return (
    <section className={`nm${first ? ` nm--${sideOf(first)}` : " nm--wait"}${lead || aside ? " nm--now" : ""}${old ? " is-old" : ""}`} aria-label="Next 5 and 15 minutes">
      {lead}
      <StaleNote s={read} />
      <div className="nm-head">
        <h3>Next 5 &amp; 15 minutes</h3>
        {data.available && (
          <span className={`nm-who${hz.some((x) => x.learnedLeads) ? " is-learned" : ""}`} data-tip={data.rule}>
            {basisWords(hz)}
          </span>
        )}
        <span className="nm-when">{data.available ? `Updated ${clock(data.asOf)}${old ? "" : " · moves with the live price"}` : ""}</span>
        {onAll && (
          <button type="button" className="nm-link" onClick={onAll}>
            All followed stocks →
          </button>
        )}
      </div>
      {!data.available ? (
        <p className="nm-dim">{data.reason}</p>
      ) : (
        <>
          <div className={`nm-tiles${aside ? " nm-tiles--aside" : ""}`}>
            {hz.map((h) => (
              <Tile key={h.key} h={h} old={old} />
            ))}
            {aside}
          </div>
          {(data.notes || []).length > 0 && (
            <ul className="nm-notes">
              {data.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
          <button type="button" className="nm-more" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            {open ? "Hide how it is made and its record" : "How it is made and its record"}
          </button>
          {open && (
            <div className="nm-detail">
              <p>{data.rule}</p>
              <p>{data.checkRule}</p>
              {hz.map((h) => (
                <div key={h.key} className="nm-parts">
                  <h4>Next {h.key} min — every forecast combined</h4>
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">Forecast</th>
                        <th scope="col">Price</th>
                        <th scope="col">Chance of a rise</th>
                        <th scope="col">Weight now</th>
                        <th scope="col">Miss here</th>
                      </tr>
                    </thead>
                    <tbody>
                      {Object.entries(h.parts || {}).map(([k, p]) => {
                        const w = (h.weights || []).find((x) => x.key === k);
                        const each = h.record && (h.record.each || []).find((x) => x.key === k);
                        return (
                          <tr key={k}>
                            <th scope="row">{(each && each.name) || SHORT[k] || k}</th>
                            <td>{inr(p.price)}</td>
                            <td>{pc(p.pUp)}</td>
                            <td>{w ? pc(w.weight) : "0%"}</td>
                            <td>{each && isNum(each.miss) ? `${each.miss} usual moves` : "—"}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  <p className="nm-dim">{recordWords(h.record)}</p>
                  {phaseWords(h.record) && <p className="nm-dim">{phaseWords(h.record)}</p>}
                  {h.record && isNum(h.record.moveKept) && h.record.moveChecks >= 30 && h.record.moveKept !== 1 && (
                    <p className="nm-dim">
                      {h.record.moveKept < 1
                        ? `The outcomes have followed about ${pc(h.record.moveKept)} of a forecast move here, so that much of the move is shown.`
                        : `The outcomes have run further than the forecast moves here, so the move shown is stretched by ${pc(h.record.moveKept - 1)}.`}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
          <p className="nm-foot">
            {first && first.key === "15" ? "15-minute record: " : ""}
            {sentence(recordWords(first && first.record))} A forecast is a probability, not a promise.
          </p>
        </>
      )}
    </section>
  );
}

/** The same two forecasts for every followed stock, read once for the board of the Now page (until 1 Jan 2027 a table under the Desk). */
export function useFollowedCasts(enabled = true) {
  const { data, error } = useRead(enabled ? CASTS : "", { every: 20000, topics: TOPICS, seen: 30000 });
  const by = useMemo(() => new Map(((data && data.rows) || []).map((r) => [r.symbol, r])), [data]);
  return { by, error, record: data ? data.record : null, asOf: data ? data.asOf : null };
}

/** One horizon of one stock in a cell: the price, the move, the lean in words, the likely band. */
export function CastCell({ h }) {
  if (!h) return null;
  return (
    <span className="nm-cell" data-tip={`${leanWords(h)}${h.passed ? ". Its time has passed: a new one comes with the next bar" : ""}. A forecast is a probability, not a promise.`}>
      <b>{inr(h.price)}</b>
      <span className={`nm-move nm-move--${sideOf(h)}`}>{sgn(h.pct)}</span>
      {isNum(h.low) && isNum(h.high) && (
        <small>
          {inr(h.low)} – {inr(h.high)}
        </small>
      )}
      {h.passed && <small>time passed</small>}
    </span>
  );
}

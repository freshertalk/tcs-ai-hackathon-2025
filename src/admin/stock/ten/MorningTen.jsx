// Research → Ten at 8 AM (4 Dec 2026, the owner: "at 8 AM on each market trading day provide 10 Stocks for the day and their
// all trading levels, momentums (up or down trends), reason for this"). The server (server/morningten.js) downloads the NIFTY
// 500's history in the evening, learns from it at night, prepares the list and publishes it at 8:00 AM with the morning's cues.
// This page shows the list as it was published: for each stock how far it is expected to move, which way it leans (and whether
// that lean is proven), the trend as it stands, every level, the reasons, and afterwards what the session really did. It reads
// only: nothing here places an order, and no AI is used.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../api";
import { useAuth } from "../../auth";
import { everyVisible } from "../../visible";
import { inr, isNum, pct } from "../analyzer/format";
import { usePartGate } from "../../ux/partGate";
import "./morning-ten.css";
import GroupPicker, { useGroupChoice } from "../../ux/GroupPicker";
import PageAi, { usePageReview } from "../review/PageAi";
import "../review/review.css";
import OneList, { AgreeLine } from "../trade/OneList";

const URL = "/api/admin/ten";

/** The tab's data, kept current: every minute, at once when the server says the list changed, faster while a job runs. */
export function useMorningTen() {
  const gate = usePartGate(); // a hidden page tab stops asking
  const [s, setS] = useState({ d: null, error: "" });
  // 8 Dec 2026: the chosen stock group (the /vdesk panel's link may name one: ?group=…), remembered on this device
  const [group, setGroupRaw] = useGroupChoice("ten");
  useEffect(() => {
    try {
      const g = new URLSearchParams(window.location.search).get("group");
      if (g && /^[a-z0-9]{2,40}$/.test(g)) setGroupRaw(g);
    } catch (_) {
      /* no address to read */
    }
  }, [setGroupRaw]);
  const seq = useRef(0); // only the newest question may answer: a slow reply for the group just left is dropped (28 Dec 2026)
  const load = useCallback(() => {
    seq.current += 1;
    const mine = seq.current;
    return api(group ? `${URL}?group=${encodeURIComponent(group)}` : URL)
      .then((d) => mine === seq.current && setS({ d: d && d.layer ? d : null, error: "" }))
      .catch((e) => mine === seq.current && setS((p) => ({ d: p.d, error: e.message || "Could not be read." })));
  }, [group]);
  useEffect(() => {
    load();
    return everyVisible(load, 60000, { topics: ["ten"], gate });
  }, [load, gate]);
  const st = (s.d && s.d.stores) || {};
  const busy = Boolean(s.d && (s.d.job || (st.daily && st.daily.running) || (st.wide && st.wide.running)));
  useEffect(() => {
    if (!busy) return undefined;
    const id = setInterval(load, 5000);
    return () => clearInterval(id);
  }, [busy, load]);
  return { ...s, reload: load, group, setGroup: setGroupRaw };
}

const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true }).toUpperCase() : "—");
const dayWords = (k, weekday = true) => (k ? new Date(`${k}T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", ...(weekday ? { weekday: "short" } : {}), day: "numeric", month: "short" }) : "—");
const price = (x) => (isNum(x) ? inr(x) : "—");
/** A width (a range), never signed. */
const wide = (x) => (isNum(x) ? `${Number(x.toFixed(2))}%` : "—");
const times = (x) => (isNum(x) ? `${x.toFixed(1)}×` : "—");
const tone = (x) => (isNum(x) && x !== 0 ? (x > 0 ? "is-up" : "is-down") : "");
const TREND = { up: "▲ Uptrend", down: "▼ Downtrend", sideways: "Sideways" };

/** Every level of one stock on one ladder, highest first, with the last close in its place. */
export function ladderOf(p) {
  const rows = [];
  const add = (px, label, kind = "") => {
    if (isNum(px) && px > 0) rows.push({ price: px, label, kind });
  };
  const L = p.levels;
  if (L) {
    add(L.r2, "Pivot R2");
    add(L.r1, "Pivot R1");
    add(L.pivot, "Pivot");
    add(L.s1, "Pivot S1");
    add(L.s2, "Pivot S2");
    add(L.high, "Last session's high", "is-key");
    add(L.low, "Last session's low", "is-key");
    add(L.high20, "20-session high");
    add(L.low20, "20-session low");
  }
  const R = p.range;
  if (R && R.high && R.low) {
    add(R.high.half, "Likely high: half of sessions stay under", "is-range");
    add(R.high.p68, "Likely high: 68% of sessions stay under", "is-range");
    add(R.low.half, "Likely low: half of sessions stay above", "is-range");
    add(R.low.p68, "Likely low: 68% of sessions stay above", "is-range");
  }
  const zone = (word) => (z) => add(z.price, `${word}: ${(z.names || []).join(", ")}${z.proven && isNum(z.holdPct) ? ` (held ${z.holdPct}% of its tests${isNum(z.mirrorPct) ? `, any price ${z.mirrorPct}%` : ""})` : ""}`, z.proven ? "is-strong" : "");
  if (p.zones) {
    (p.zones.resistances || []).forEach(zone("Resistance"));
    (p.zones.supports || []).forEach(zone("Support"));
  }
  if (p.expOpen) add(p.expOpen.price, "Expected open this morning", "is-open");
  add(p.close, "Last close", "is-now");
  rows.sort((a, b) => b.price - a.price);
  const out = [];
  for (const r of rows) {
    const last = out[out.length - 1];
    // two names at one price are one line
    if (last && Math.abs(last.price - r.price) < 0.005) {
      last.label = `${last.label} · ${r.label}`;
      if (r.kind === "is-now" || !last.kind) last.kind = r.kind || last.kind;
    } else out.push({ ...r });
  }
  return out.map((r) => ({ ...r, awayPct: isNum(p.close) && p.close > 0 ? (r.price / p.close - 1) * 100 : null }));
}

function Reading({ k, v, cls = "", tip = "" }) {
  return (
    <div data-tip={tip}>
      <dt>{k}</dt>
      <dd className={cls}>{v}</dd>
    </div>
  );
}

/** What the session really did, once it is scored. */
function Outcome({ p }) {
  const o = p.outcome;
  if (!o) return null;
  return (
    <p className="mt-out" role="status">
      <b>The session:</b> moved {wide(o.rangePct)} high to low ({o.inBand ? "inside the expected band" : "outside the expected band"}) · open to close <span className={tone(o.ocPct)}>{pct(o.ocPct)}</span>
      {o.leanRight === null || o.leanRight === undefined ? "" : o.leanRight ? " · the lean was right" : " · the lean was wrong"}
      {o.upBroke ? ` · went above ${price(p.plan && p.plan.upAbove)}` : ""}
      {o.downBroke ? ` · went below ${price(p.plan && p.plan.downBelow)}` : ""}
    </p>
  );
}

function TenCard({ p, max, onOpen }) {
  const rows = useMemo(() => ladderOf(p), [p]);
  const f = p.facts || {};
  const lean = p.lean === "up" || p.lean === "down" ? p.lean : "";
  const t = p.trend;
  const share = (x) => `${Math.max(2, Math.min(100, ((isNum(x) ? x : 0) / (max || 1)) * 100)).toFixed(1)}%`;
  return (
    <article className={`mt-card ${lean ? `is-${lean}` : "is-flat"}`} aria-label={`${p.rank ? `${p.rank}. ` : ""}${p.symbol}`}>
      <header className="mt-card__head">
        <span className="mt-rank">{p.rank || "–"}</span>
        <div className="mt-card__id">
          <button type="button" className="mt-sym" onClick={() => onOpen && onOpen(p.symbol)} data-tip="Open on the Desk">
            {p.symbol}
          </button>
          <span className="mt-dim">{p.sector}</span>
        </div>
        <div className="mt-card__px">
          <b>{price(p.close)}</b>
          <span className="mt-dim">
            last close{isNum(f.movePct) ? " · " : ""}
            {isNum(f.movePct) && <span className={tone(f.movePct)}>{pct(f.movePct)}</span>}
          </span>
        </div>
      </header>
      <AgreeLine agree={p.agree} className="mt-dim" />

      <div className="mt-move">
        <div className="mt-move__fig">
          <small>Expected move, high to low</small>
          <b>{wide(p.expRangePct)}</b>
        </div>
        <p>
          {times(p.rangeX)} its usual {wide(p.usualRangePct)} · two sessions in three: {wide(p.low68Pct)} to {wide(p.high68Pct)}
        </p>
        <span className="mt-meter" role="img" aria-label={`Expected ${wide(p.expRangePct)} against its usual ${wide(p.usualRangePct)}`}>
          <i style={{ width: share(p.expRangePct) }} />
          <em style={{ left: share(p.usualRangePct) }} />
        </span>
      </div>

      <ul className="mt-chips" aria-label="Lean and trend">
        <li className={lean ? `is-${lean}` : "is-flat"} data-tip="From the open to the close of the session. Named only for the third of stocks the model leans hardest on.">
          <b>{lean ? `${lean === "up" ? "▲ Leans up" : "▼ Leans down"} from the open` : "No lean either way"}</b>
          {lean && (
            <span>
              {isNum(p.leanHitPct) ? `such leans were right ${p.leanHitPct}% of the time · ` : ""}
              <em className={p.leanProven && p.leanPays ? "is-proven" : "is-open"}>{!p.leanProven ? "not proven" : p.leanPays ? "proven" : "right more often, not proven to pay"}</em>
            </span>
          )}
        </li>
        {t && (
          <li className={t.state === "up" ? "is-up" : t.state === "down" ? "is-down" : "is-flat"} data-tip="The trend as it stands on the daily bars: five trend readings, the majority decides.">
            <b>{TREND[t.state] || t.state}</b>
            <span>
              {isNum(t.agree) ? `${t.agree} of ${t.of} readings` : "from its 50-session average"}
              {isNum(t.age) ? ` · ${t.age} session${t.age === 1 ? "" : "s"}` : ""}
              {t.change && t.change !== "none" ? ` · a change is ${t.change}` : ""}
            </span>
          </li>
        )}
        {p.next && p.next.direction && (
          <li className={p.next.direction === "up" ? "is-up" : "is-down"} data-tip="The call card's next-session reading, shown beside the list's own lean.">
            <b>Call card: {p.next.direction}</b>
            <span>
              {isNum(p.next.probability) ? `${Math.round(p.next.probability * 100)}% · ` : ""}
              <em className={p.next.proven ? "is-proven" : "is-open"}>{p.next.proven ? "proven" : "not proven"}</em>
            </span>
          </li>
        )}
      </ul>

      {p.plan && (
        <dl className="mt-plan">
          <Reading k="Up above" v={price(p.plan.upAbove)} cls="is-up" tip="The last session's high" />
          <Reading k="Down below" v={price(p.plan.downBelow)} cls="is-down" tip="The last session's low" />
          {p.expOpen && <Reading k="Expected open" v={`${price(p.expOpen.price)} (${pct(p.expOpen.gapPct)})`} tip={`The Nifty's expected gap × ${p.expOpen.beta}, this stock's usual move against the market`} />}
          {p.levels && <Reading k="Pivot" v={price(p.levels.pivot)} />}
        </dl>
      )}
      {p.plan && <p className="mt-dim">{p.plan.note}</p>}

      <dl className="mt-reads">
        {p.levels && <Reading k="R1 · R2" v={`${price(p.levels.r1)} · ${price(p.levels.r2)}`} />}
        {p.levels && <Reading k="S1 · S2" v={`${price(p.levels.s1)} · ${price(p.levels.s2)}`} />}
        {p.range && p.range.high && <Reading k="Likely high" v={price(p.range.high.half)} tip={`Half of sessions stay under it; 68% stay under ${price(p.range.high.p68)}. From ${p.range.fromWhat || "the last close"}${p.range.proven ? "" : " (average-range lines: no better method is proven yet)"}.`} />}
        {p.range && p.range.low && <Reading k="Likely low" v={price(p.range.low.half)} tip={`Half of sessions stay above it; 68% stay above ${price(p.range.low.p68)}.`} />}
        <Reading k="Volume" v={isNum(f.volumeX) ? `${times(f.volumeX)} usual` : "—"} cls={f.volumeX >= 1.3 ? "is-up" : ""} />
        <Reading k="Week · month" v={`${pct(f.weekPct, 1)} · ${pct(f.monthPct, 1)}`} />
        <Reading k="Futures OI" v={p.oi ? `${p.oi.label}${isNum(p.oi.oiPct) ? ` ${pct(p.oi.oiPct, 1)}` : ""}` : "not read"} tip={p.oi && p.oi.note ? p.oi.note : "Open interest is read in the evening while Zerodha is connected, for stocks with futures."} />
        <Reading k="Delivery" v={p.delivery && isNum(p.delivery.pct) ? `${p.delivery.pct}%${isNum(p.delivery.vsAvg) ? ` · ${times(p.delivery.vsAvg)} avg` : ""}${p.delivery.reading && p.delivery.reading !== "ordinary" ? ` · ${p.delivery.reading}` : ""}` : "—"} tip="The share of the volume taken for delivery (NSE's own file)." />
        <Reading k="Against the market" v={isNum(p.beta) ? `${times(p.beta)}` : "—"} tip="How much it has moved for each 1% of the average NIFTY 500 stock." />
      </dl>

      {(p.reasons || []).length > 0 && (
        <div className="mt-why">
          <h4>Why it is on the list</h4>
          <ul>
            {p.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </div>
      )}

      {rows.length > 1 && (
        <details className="mt-levels">
          <summary>All levels ({rows.length - 1})</summary>
          <ul>
            {rows.map((r) => (
              <li key={`${r.price}${r.label}`} className={r.kind}>
                <b>{price(r.price)}</b>
                <span>{r.label}</span>
                <em>{r.kind === "is-now" ? "" : pct(r.awayPct)}</em>
              </li>
            ))}
          </ul>
        </details>
      )}

      <Outcome p={p} />
    </article>
  );
}

/** The morning's cues: where the Nifty is expected to open, and what that rests on. */
function Cues({ list, phase }) {
  const c = list.cues;
  if (!c) {
    return (
      <section className="an-card mt-cues" aria-labelledby="mt-cues-h" data-jump="Cues">
        <h3 id="mt-cues-h">This morning's cues</h3>
        <p className="mt-dim">Read at 8:00 AM on {dayWords(list.session)}: where the Nifty is expected to open, from GIFT Nifty when Zerodha is connected, otherwise from the overseas closes.{phase === "before 8" ? " Not yet." : ""}</p>
      </section>
    );
  }
  return (
    <section className="an-card mt-cues" aria-labelledby="mt-cues-h" data-jump="Cues">
      <header className="mt-sec">
        <h3 id="mt-cues-h">This morning's cues</h3>
        <p className="mt-dim">
          Read {clock(c.at)}
          {c.refreshed ? " (read again)" : ""} · {c.gift ? "GIFT Nifty was read" : "no GIFT Nifty reading: the overseas closes stand in"}
        </p>
      </header>
      {c.available ? (
        <>
          <p className="mt-cues__head">{c.headline}</p>
          {c.open && c.open.basis && <p className="mt-dim">{c.open.basis}</p>}
          {(c.markets || []).length > 0 && (
            <ul className="mt-marks" aria-label="Overnight markets">
              {c.markets.map((m) => (
                <li key={m.id}>
                  <span>{m.name}</span>
                  <b className={tone(m.changePct)}>{pct(m.changePct)}</b>
                </li>
              ))}
            </ul>
          )}
          {(c.sectors || []).length > 0 && (
            <ul className="mt-notes">
              {c.sectors.map((x) => (
                <li key={x.sector}>
                  <b className={x.bias === "tailwind" ? "is-up" : x.bias === "headwind" ? "is-down" : ""}>
                    {x.sector}: {x.bias}
                  </b>{" "}
                  {x.why}
                </li>
              ))}
            </ul>
          )}
          {(c.cautions || []).map((x) => (
            <p key={x} className="mt-warn">
              {x}
            </p>
          ))}
        </>
      ) : (
        <p className="mt-warn">{c.reason || "No overnight cue could be read."} The list stands as it was prepared.</p>
      )}
    </section>
  );
}

function Tiles({ d }) {
  const l = d.list;
  const r = d.record || {};
  const up = l ? l.picks.filter((p) => p.lean === "up").length : 0;
  const down = l ? l.picks.filter((p) => p.lean === "down").length : 0;
  const avg = l && l.picks.length ? l.picks.reduce((a, p) => a + (p.expRangePct || 0), 0) / l.picks.length : null;
  return (
    <ul className="mt-tiles" aria-label="At a glance">
      <li className="is-blue">
        <small>Expected move of the ten</small>
        <b>{l ? wide(avg) : "—"}</b>
        <span>{l ? `${l.universe.eligible} liquid stocks ranked of ${l.universe.stocks}` : "no list yet"}</span>
      </li>
      <li className="is-long">
        <small>Lean up · lean down</small>
        <b>{l ? `${up} · ${down}` : "—"}</b>
        <span>{l ? `${l.picks.length - up - down} without a lean` : "named only where the model has one"}</span>
      </li>
      <li className="is-teal" data-tip="Is the choice of stocks better than simply taking the ten with the widest average range? Measured on sessions the model was not fitted on.">
        <small>Choice of stocks</small>
        <b>{l ? (l.proven.activity ? "Proven" : "Not proven") : "—"}</b>
        <span>against the average-range rule</span>
      </li>
      <li className="is-purple" data-tip="Is the lean right more often than always calling the usual direction? Measured on sessions the model was not fitted on.">
        <small>The lean</small>
        <b>{l ? (l.proven.direction ? "Proven" : "Not proven") : "—"}</b>
        <span>{l && l.proven.direction ? (l.proven.pays ? "and it paid after costs" : "but not a proven profit after costs") : "against the usual drift"}</span>
      </li>
      <li className="is-orange" data-tip="Published lists, scored on the session's own prices.">
        <small>Live record</small>
        <b>{r.sessions ? `${r.sessions} session${r.sessions === 1 ? "" : "s"}` : "None yet"}</b>
        <span>{r.sessions ? `the ten moved ${wide(r.rangePct)}${isNum(r.allRangePct) ? `, every liquid stock ${wide(r.allRangePct)}` : ""}` : "scored on the evening of each session"}</span>
      </li>
    </ul>
  );
}

function Record({ r }) {
  if (!r || !r.sessions) {
    return (
      <section className="an-card mt-rec" aria-labelledby="mt-rec-h" data-jump="Record">
        <h3 id="mt-rec-h">How the published lists have done</h3>
        <p className="mt-dim">{(r && r.note) || "No published list has been scored yet."}</p>
      </section>
    );
  }
  return (
    <section className="an-card mt-rec" aria-labelledby="mt-rec-h" data-jump="Record">
      <header className="mt-sec">
        <h3 id="mt-rec-h">How the published lists have done</h3>
        <p className="mt-dim">
          {r.sessions} session{r.sessions === 1 ? "" : "s"}, {dayWords(r.from, false)} to {dayWords(r.to, false)}. {r.note}
        </p>
      </header>
      <dl className="mt-plan mt-plan--rec">
        <Reading k="The ten moved" v={wide(r.rangePct)} tip="Average range of the ten on the day, high to low" />
        <Reading k="Every liquid stock" v={wide(r.allRangePct)} />
        <Reading k="Sessions the ten moved more" v={r.compared ? `${r.wider} of ${r.compared}` : "—"} />
        <Reading k="Inside the expected band" v={isNum(r.inBandPct) ? `${r.inBandPct}%` : "—"} tip="The band is meant to hold two sessions in three (68%)." />
        <Reading k="Leans that were right" v={r.leanCalls ? `${r.leanRightPct}% of ${r.leanCalls}` : "no lean yet"} />
        {r.leanCalls && isNum(r.leanAnyPct) ? <Reading k="Any of the ten, the same way" v={`${r.leanAnyPct}%`} tip="How often any stock of that day's list went the way the lean said. Only what is above this comes from the lean itself." /> : null}
      </dl>
      <div className="mt-table">
        <table>
          <thead>
            <tr>
              <th scope="col">Session</th>
              <th scope="col">The ten moved</th>
              <th scope="col">Every liquid stock</th>
              <th scope="col">Leans right</th>
              <th scope="col">The stocks (open to close)</th>
            </tr>
          </thead>
          <tbody>
            {r.days.map((x) => (
              <tr key={x.session}>
                <td data-label="Session">{dayWords(x.session)}</td>
                <td data-label="The ten moved" className={isNum(x.allRangePct) ? (x.rangePct > x.allRangePct ? "is-up" : "is-down") : ""}>
                  {wide(x.rangePct)}
                </td>
                <td data-label="Every liquid stock">{wide(x.allRangePct)}</td>
                <td data-label="Leans right">{x.leanCalls ? `${x.leanRight} of ${x.leanCalls}` : "no lean"}</td>
                <td data-label="The stocks">
                  <span className="mt-syms">
                    {x.picks.map((p) => (
                      <span key={p.symbol}>
                        {p.symbol} <i className={tone(p.ocPct)}>{pct(p.ocPct, 1)}</i>
                      </span>
                    ))}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

const VERDICT_GOOD = /^(beats|cuts)/;

/** How the list is made and measured: the model's four rows on the bench, and the stored history it learns from. */
function Method({ d }) {
  const m = d.model;
  const day = d.stores && d.stores.daily;
  const w = d.stores && d.stores.wide;
  const rules = (m && m.rules) || {};
  return (
    <details className="an-card mt-method" data-jump="Method">
      <summary>How the list is made and measured</summary>
      <p>
        Every evening the NIFTY 500's prices are downloaded by themselves while Zerodha is connected: daily bars for up to five years and 5-minute bars for a year, kept in the website's own storage. At night a model is fitted again on that history and asked two questions about each liquid stock: how far will it move tomorrow against its usual, and which way from the open. The ten widest expected moves among the NIFTY 100 stocks are listed (the model learns from all 500, but picks only from the 100), no more than three from one sector, and published at 8:00 AM with the morning's cues.
      </p>
      {m && m.available ? (
        <>
          <p>
            Learned from {m.stocks} stocks, {dayWords(m.from, false)} {m.from ? m.from.slice(0, 4) : ""} to {dayWords(m.to, false)} {m.to ? m.to.slice(0, 4) : ""}. Every verdict below is from {m.scored} sessions the model was not fitted on (from {dayWords(m.firstScored, false)} {m.firstScored ? m.firstScored.slice(0, 4) : ""}), and has to survive the count of everything that was tried.
            {m.peopled && m.peopled.text ? ` The ten of a past day are picked where the list picks them: ${m.peopled.text}` : ""}
          </p>
          <ul className="mt-bench">
            {(m.rows || []).map((r) => (
              <li key={r.id}>
                <div>
                  <b>{r.name}</b>
                  <span className={`mt-verdict ${r.leads ? "is-proven" : VERDICT_GOOD.test(r.verdict) ? "is-part" : /^worse/.test(r.verdict) ? "is-worse" : "is-open"}`}>{r.leads ? r.verdict : VERDICT_GOOD.test(r.verdict) ? `${r.verdict}, not yet strictly` : r.verdict}</span>
                </div>
                <p>{r.why}</p>
                {r.strict && r.strict.why && !r.leads && <p className="mt-dim">{r.strict.why}</p>}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="mt-warn">{(m && m.reason) || "Not learned yet: the first evening run needs the NIFTY 500's daily history, which fills itself while Zerodha is connected."}</p>
      )}
      <dl className="mt-reads mt-reads--stores">
        <Reading k="Daily history" v={day ? `${day.kept} of ${day.stocks} stocks${day.to ? ` · to ${dayWords(day.to, false)}` : ""}${day.running ? " · downloading" : ""}` : "—"} />
        <Reading k="5-minute history" v={w ? `${w.stocks + (w.base || 0)} of ${w.universe} stocks${w.to ? ` · to ${dayWords(w.to, false)}` : ""}${w.running ? " · downloading" : ""}` : "—"} tip={w ? `${w.stocks} stocks in the database (${Math.round((w.kb || 0) / 1024)} MB, ${w.sessions || 0} sessions); the NIFTY 100's are kept by the paper robot's store.` : ""} />
        <Reading k="Liquid means" v={isNum(rules.minPrice) ? `₹${rules.minPrice}+ a share, ₹${rules.minTurnoverCr} crore+ a day` : "—"} />
        <Reading k="Learned" v={m && m.at ? `${dayWords(m.at.slice(0, 10), false)}, ${clock(m.at)}` : "not yet"} />
      </dl>
      <ul className="mt-notes">
        <li>Past sessions are measured on the stocks in the index today. Those that have since dropped out are missing, so the past looks better than it was.</li>
        <li>The move is the day's range, high to low, as a share of the open. The lean is open to close. Neither is a target or a stop.</li>
        <li>"Up above" and "Down below" are the last session's high and low: reference levels to watch, not signals.</li>
        <li>Open interest and the morning's cues are shown as reasons and saved every session. The model does not use them yet: they have no history here to be tested on.</li>
        <li>Stocks of the Day (the live intraday list from 9:30) and the Top 10 work as before; this list is beside them.</li>
      </ul>
    </details>
  );
}

export default function MorningTen({ data, error, reload, onOpen, group = "", setGroup = null }) {
  const { user } = useAuth() || {};
  const owner = Boolean(user && user.role === "superadmin");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const d = data;
  // 8 Dec 2026: the AI review of the list shown (the default model)
  const tenSyms = useMemo(() => (d && d.list && Array.isArray(d.list.picks) ? d.list.picks.map((p) => p.symbol) : []), [d]);
  const [review, reloadReview] = usePageReview(tenSyms.length ? "ten" : "", { index: group || "nifty100", symbols: tenSyms });

  const act = async (what) => {
    setBusy(what);
    setMsg("");
    try {
      await api(`${URL}/${what}`, { method: "POST" });
      setMsg(what === "run" ? "Scoring, learning and preparing now: a few minutes. The page updates by itself." : "The cues were read again.");
      if (reload) reload();
    } catch (e) {
      setMsg(e.message || "That did not work.");
    } finally {
      setBusy("");
    }
  };

  if (!d) return <section className="an-card mt-empty">{error ? <p className="adm-alert adm-alert--info">{error}</p> : <p className="mt-dim">Reading the morning's list.</p>}</section>;
  const l = d.list;
  const job = d.job;
  const max = l ? Math.max(...l.picks.map((p) => Math.max(p.high68Pct || 0, p.expRangePct || 0)), 1) : 1;
  const final = Boolean(l && l.stage === "final");
  const status = !l ? "Not prepared yet" : final ? `Published ${clock(l.publishedAt)}` : d.forToday ? "Draft · published at 8:00 AM" : `Draft · published 8:00 AM, ${dayWords(l.session)}`;

  return (
    <div className="mt">
      <section className={`an-card mt-top ${final ? "is-final" : ""}`} aria-labelledby="mt-h" data-jump="Overview">
        <div className="mt-top__row">
          <div>
            <h2 id="mt-h">Ten at 8 AM</h2>
            <p className="mt-dim">
              The {l && l.picks && l.picks.length > 0 && l.picks.length < 10 ? `${l.picks.length === 1 ? "one" : l.picks.length} listed` : "ten"} {(l && l.group && l.group.name) || "NIFTY 100"} {l && l.picks && l.picks.length === 1 ? "stock" : "stocks"} expected to move most on {dayWords(d.session)}, with their levels, lean, trend and reasons. Prepared the evening before from the stored history; published at 8:00 AM with the morning's cues.
              {l ? ` Prices to ${dayWords(l.barsTo, false)}.` : ""}
            </p>
            {d.group && d.group.missing && <p className="mt-dim">No ten has been prepared for {((d.group.choices || []).find((c) => c.id === group) || {}).name || "that group"} yet: the evening run adds it. Until then the NIFTY 100 list is shown.</p>}
          </div>
          <div className="mt-top__acts">
            {setGroup && <GroupPicker id="mt-group" choices={(d.group && d.group.choices) || []} value={group} onChange={setGroup} />}
            <span className={`mt-stage ${final ? "is-final" : ""}`}>{status}</span>
            {owner && (
              <>
                <button type="button" className="mt-btn is-primary" onClick={() => act("run")} disabled={Boolean(busy) || Boolean(job)}>
                  Run the evening job now
                </button>
                {final && d.forToday && (
                  <button type="button" className="mt-btn" onClick={() => act("cues")} disabled={Boolean(busy) || Boolean(job)}>
                    Read the cues again
                  </button>
                )}
              </>
            )}
          </div>
        </div>
        {job && (
          <p className="mt-job" role="status">
            Working now: {job.step}.
          </p>
        )}
        {msg && <p className="mt-dim">{msg}</p>}
        {error && <p className="adm-alert adm-alert--info">{error}</p>}
        {l && l.stale && <p className="mt-warn">The stored prices end on {dayWords(l.barsTo)}: Zerodha was not connected after the last session, so this list rests on older prices. Connect in the evening and it is prepared again by itself.</p>}
        {d.error && <p className="mt-warn">{l ? `The last update failed, so this list may be old. ${d.error}` : d.error}</p>}
      </section>

      <Tiles d={d} />

      {l ? (
        <>
          <Cues list={l} phase={d.phase} />
          <OneList one={d.oneList} onOpen={onOpen} />
          <section className="mt-list" aria-label="The ten" data-jump="The ten">
            {l.picks.map((p) => (
              <TenCard key={p.symbol} p={p} max={max} onOpen={onOpen} />
            ))}
          </section>
          {(l.reserves || []).length > 0 && (
            <section className="an-card mt-res" aria-labelledby="mt-res-h" data-jump="Next five">
              <header className="mt-sec">
                <h3 id="mt-res-h">The next five</h3>
                <p className="mt-dim">Ranked just below the ten, by the same reading.</p>
              </header>
              <ul>
                {l.reserves.map((x) => (
                  <li key={x.symbol}>
                    <button type="button" className="mt-sym" onClick={() => onOpen && onOpen(x.symbol)}>
                      {x.symbol}
                    </button>
                    <span className="mt-dim">{x.sector}</span>
                    <b>{wide(x.expRangePct)}</b>
                    <span className="mt-dim">usual {wide(x.usualRangePct)}</span>
                    <span className={x.lean === "up" ? "is-up" : x.lean === "down" ? "is-down" : "mt-dim"}>{x.lean === "up" ? "▲ leans up" : x.lean === "down" ? "▼ leans down" : "no lean"}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      ) : (
        <section className="an-card mt-empty" data-jump="The ten">
          <h3>No list for {dayWords(d.session)} yet</h3>
          <p className="mt-dim">{d.why}</p>
        </section>
      )}

      {tenSyms.length > 0 && <PageAi page="ten" title="AI review" index={group || "nifty100"} data={review} onDone={reloadReview} onOpen={onOpen} />}
      <Record r={d.record} />
      <Method d={d} />
      <p className="mt-foot">{d.note} No method predicts every move, and a measured past does not guarantee the next session: trade only with a stop, sized so a loss is small.</p>
    </div>
  );
}

// Ten at 8 AM on /vdesk (4 Dec 2026): the list the server prepared the evening before and published at 8:00 AM, in brief —
// each stock's expected move, lean, trend and the two levels to watch, opening on the Desk; all the levels and the reasons are
// one press away in Research. Reads only: no AI is asked, nothing is posted, no order is placed.

import React, { useEffect, useState } from "react";
import { num, price } from "./homeData";
import { api } from "../api";
import GroupPicker, { useGroupChoice } from "../ux/GroupPicker";

const day = (k) => (k ? new Date(`${k}T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }) : "");
/** The time of day in India, to the minute ("8:00 AM"). */
const istTime = (iso) => {
  const t = iso ? new Date(iso) : null;
  return t && !Number.isNaN(t.getTime()) ? t.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true }).toUpperCase() : "";
};
const wide = (x) => (num(x) ? `${Number(x.toFixed(2))}%` : "—");
const TREND = { up: "uptrend", down: "downtrend", sideways: "sideways" };

function Row({ p, deskOf }) {
  const lean = p.lean === "up" || p.lean === "down" ? p.lean : "";
  return (
    <li className={`fs-ten__row ${lean ? `is-${lean}` : ""}`} aria-label={`${p.rank ? `${p.rank}. ` : ""}${p.symbol}`}>
      <div className="fs-ten__top">
        <span className="fs-ten__rank">{p.rank || "–"}</span>
        <a href={deskOf(p.symbol)} target="_blank" rel="noopener noreferrer">
          {p.symbol}
        </a>
        <b title="Expected move, high to low">{wide(p.expRangePct)}</b>
      </div>
      <p className="fs-ten__lean">
        <span className={lean ? `is-${lean}` : ""}>{lean ? `${lean === "up" ? "▲ leans up" : "▼ leans down"}${p.leanProven ? "" : " (not proven)"}` : "no lean"}</span>
        {p.trend ? ` · ${TREND[p.trend] || p.trend}` : ""}
        {num(p.usualRangePct) ? ` · usual ${wide(p.usualRangePct)}` : ""}
        {p.agree && p.agree.status === "disagree" ? <b> · the lists disagree: leave it</b> : null}
      </p>
      <dl className="fs-ten__plan">
        <div className="is-up">
          <dt>Up above</dt>
          <dd>{price(p.upAbove)}</dd>
        </div>
        <div className="is-down">
          <dt>Down below</dt>
          <dd>{price(p.downBelow)}</dd>
        </div>
        <div>
          <dt>{num(p.expOpen) ? "Expected open" : "Last close"}</dt>
          <dd>{price(num(p.expOpen) ? p.expOpen : p.close)}</dd>
        </div>
      </dl>
    </li>
  );
}

/** 8 Dec 2026: the ten of a chosen stock group (NIFTY 50, NIFTY IT …), read from the server; null while the default is shown. */
function useGroupTen(group, base) {
  const [d, setD] = useState({ group: "", ten: null, error: "" });
  const stamp = base ? `${base.session}|${base.stage}|${base.publishedAt || ""}` : "";
  useEffect(() => {
    if (!group) return undefined;
    let alive = true;
    api(`/api/admin/ten/brief?group=${encodeURIComponent(group)}`)
      .then((x) => alive && setD({ group, ten: x, error: "" }))
      .catch((e) => alive && setD({ group, ten: null, error: e.message || "Could not be read." }));
    return () => {
      alive = false;
    };
  }, [group, stamp]);
  return group && d.group === group ? d : { group, ten: null, error: "" };
}

export default function TenPanel({ ten: base, error, deskOf, allHref }) {
  const [group, setGroup] = useGroupChoice("ten");
  const chosen = useGroupTen(group, base);
  const ten = group && chosen.ten ? chosen.ten : base;
  // nothing read yet (or an older server): the section leaves no bar
  if (!ten || !ten.session) return error ? <p className="fs-dim">The 8 AM list could not be read: {error}</p> : null;
  const gName = ten.group && ten.group.name ? ten.group.name : "NIFTY 100";
  const missing = Boolean(group && chosen.ten && ten.group && ten.group.id !== group);
  const final = ten.stage === "final";
  const r = ten.record;
  return (
    <section className="fs-box fs-ten" aria-labelledby="fs-ten-h">
      <header className="fs-box__head">
        <h2 id="fs-ten-h">Ten at 8 AM</h2>
        <span className={`fs-pill ${final ? "is-done" : ""}`}>{!ten.picks.length ? "not prepared yet" : final ? `published ${istTime(ten.publishedAt)}` : `draft · published ${ten.publishAt || "8:00 AM"}`}</span>
        <a href={`${allHref}${group ? `&group=${encodeURIComponent(group)}` : ""}`} target="_blank" rel="noopener noreferrer">
          All levels &amp; reasons
        </a>
      </header>
      <GroupPicker id="fs-ten-group" choices={(base && base.choices) || []} value={group} onChange={setGroup} />
      {missing && <p className="fs-ten__warn">No ten has been prepared for {((base && base.choices) || []).find((c) => c.id === group)?.name || "that group"} yet: the evening run adds it. Until then the {gName} list is shown.</p>}
      {group && chosen.error && <p className="fs-ten__warn">That group could not be read just now: {chosen.error}</p>}
      {ten.picks.length ? (
        <>
          <p className="fs-dim">
            The {ten.picks && ten.picks.length > 0 && ten.picks.length < 10 ? `${ten.picks.length === 1 ? "one" : ten.picks.length} listed` : "ten"} {gName} {ten.picks && ten.picks.length === 1 ? "stock" : "stocks"} expected to move most on {day(ten.session)}, from prices to {day(ten.barsTo)}.{ten.headline ? ` ${ten.headline}.` : ""}
          </p>
          {ten.stale && <p className="fs-ten__warn">Zerodha was not connected after the last session: this list rests on older prices.</p>}
          <ul className="fs-ten__list">
            {ten.picks.map((p) => (
              <Row key={p.symbol} p={p} deskOf={deskOf} />
            ))}
          </ul>
        </>
      ) : (
        <p className="fs-dim">{ten.why}</p>
      )}
      <p className="fs-picks__rec">
        {r ? (
          <>
            Published lists so far: <b>{r.sessions}</b> session{r.sessions === 1 ? "" : "s"} scored; the ten moved <b>{wide(r.rangePct)}</b> on the day{num(r.allRangePct) ? <>, every liquid stock <b>{wide(r.allRangePct)}</b></> : null}
            {r.leanCalls ? <>; leans right <b>{r.leanRightPct}%</b> of {r.leanCalls}{num(r.leanAnyPct) ? <> (any of the ten went that way {r.leanAnyPct}% of the time)</> : null}</> : null}.
          </>
        ) : (
          "No published list has been scored yet: the record grows with each session."
        )}
        <span> "Up above" and "Down below" are the last session's high and low: levels to watch, not signals. A ranking of evidence, not advice.</span>
      </p>
    </section>
  );
}

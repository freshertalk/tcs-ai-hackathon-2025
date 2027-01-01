// The sniper's board (28 Dec 2026), one slim line above the Watchlist's table (1 Jan 2027; a press opens the rest, a READY stock is always in view): every watched stock with its state, the one thing it still
// waits for, and how far its price is from the trigger. "No shot today" is a normal answer. Reads only; the order is on the popup.
import React, { useState } from "react";
import { api } from "../api";
import { snack } from "../ux/snack";
import { useTick } from "../stock/analyzer/liveTicks";
import { SymbolSearch } from "../stock/analyzer/Watchlist";
import { rs } from "../exitguard/ExitGuard";
import { URL, refresh, useSniper } from "./store";
import ControlsLink from "../controls/ControlsLink";
import "./sniper.css";

const STATES = ["idle", "forming", "armed", "ready"];
const WORDS = { idle: "Waiting", forming: "Forming", armed: "Armed", ready: "Ready" };
const isNum = (x) => typeof x === "number" && Number.isFinite(x);
const hm = (min) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const minOf = (t) => {
  const [h, m] = String(t).split(":").map(Number);
  return h * 60 + m;
};
const R = (x) => (isNum(x) ? `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(2)}R` : "—");
const ENDS = { open: "ready now", taken: "taken", passed: "you passed", expired: "not taken in time", lost: "called off", failed: "not sent" };

function BoardRow({ r, onUnpin }) {
  const [open, setOpen] = useState(false);
  const tick = useTick(r.symbol);
  const last = tick && isNum(tick.last) ? tick.last : r.last;
  const t = r.trigger;
  const away = t && isNum(last) && last > 0 ? Math.abs((t.price - last) / last) * 100 : null;
  const past = away !== null && (r.side === "short" ? last < t.price : last > t.price);
  const at = STATES.indexOf(r.state);
  return (
    <li className={`sn-row is-${r.state}`} style={{ viewTransitionName: `sn-${r.symbol.replace(/[^A-Za-z0-9]/g, "_")}` }}>
      <button type="button" className="sn-line" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="sn-name">
          <b>{r.symbol}</b>
          <small>{r.side ? (r.side === "long" ? "▲ long" : "▼ short") : r.sector || ""}</small>
        </span>
        <span className="sn-steps" role="img" aria-label={`State: ${WORDS[r.state]}`}>
          {STATES.slice(1).map((s, i) => (
            <i key={s} className={at > i ? "is-on" : ""} />
          ))}
          <em>{WORDS[r.state]}</em>
        </span>
        <span className="sn-miss">{r.missing}</span>
        <span className="sn-dist">
          {isNum(last) ? <b>{rs(last)}</b> : null}
          {t && away !== null ? (
            <small>
              {away.toFixed(2)}% {past ? "past" : "to"} {t.name} {rs(t.price)}
            </small>
          ) : r.setup ? (
            <small>
              {r.setup}
              {r.grade ? `, grade ${r.grade}` : ""}
            </small>
          ) : null}
        </span>
      </button>
      {open && (
        <div className="sn-open">
          {r.checks.length ? (
            <ul className="sn-checks">
              {r.checks.map((c) => (
                <li key={c.id} className={c.ok ? "is-ok" : "is-no"}>
                  <b>{c.name}</b> {c.text}
                </li>
              ))}
            </ul>
          ) : (
            <p>{r.missing || "No reading yet."}</p>
          )}
          {onUnpin && (
            <button type="button" className="adm-btn" onClick={() => onUnpin(r.symbol)}>
              Stop watching {r.symbol}
            </button>
          )}
        </div>
      )}
    </li>
  );
}

const FIELDS = [
  ["maxShots", "Shots a day, at most"],
  ["leftMin", "Minutes needed before the square-off"],
  ["chaseR", "How far past the entry it may pay (in risks, R)"],
  ["spreadR", "Widest spread (R)"],
  ["room", "Clear way to the target (share of the way)"],
  ["countdownSec", "Seconds to answer a ready shot"],
  ["fillSec", "Seconds an entry may wait to fill"],
];

export function SniperSettings({ s, range, groups, onSave }) {
  const [d, setD] = useState(s);
  const set = (k, v) => setD((x) => ({ ...x, [k]: v }));
  return (
    <form
      className="sn-set"
      onSubmit={(e) => {
        e.preventDefault();
        const { enabled, ...rest } = d; // its switch is under Controls: an older copy of it is not sent back (1 Jan 2027)
        onSave(rest);
      }}
    >
      <label>
        <span>Watch a group as well (its first stocks, 15 in all)</span>
        <select value={d.group} onChange={(e) => set("group", e.target.value)}>
          <option value="">Only the stocks I pinned</option>
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span>Lowest grade that counts</span>
        <select value={d.grade} onChange={(e) => set("grade", e.target.value)}>
          <option value="A">A</option>
          <option value="B">B</option>
        </select>
      </label>
      {[["fromMin", "No shot before"], ["toMin", "No shot after"]].map(([k, l]) => (
        <label key={k}>
          <span>{l}</span>
          <input type="time" value={hm(d[k])} min={hm(range[k][0])} max={hm(range[k][1])} onChange={(e) => e.target.value && set(k, minOf(e.target.value))} />
        </label>
      ))}
      {FIELDS.map(([k, l]) => (
        <label key={k}>
          <span>{l}</span>
          <input type="number" value={d[k]} min={range[k][0]} max={range[k][1]} step={range[k][1] <= 1 ? 0.01 : 1} onChange={(e) => set(k, e.target.value)} />
        </label>
      ))}
      {[["phone", "Send a ready shot to my phone"], ["practice", "Offer practice shots while the odds are not measured (paper only)"], ["half", "Offer “book half” at 1R on paper before it is measured"]].map(([k, l]) => (
        <label key={k} className="sn-tick">
          <input type="checkbox" checked={d[k]} onChange={(e) => set(k, e.target.checked)} />
          <span>{l}</span>
        </label>
      ))}
      <p className="sn-note">The risk for one trade and the day’s loss limits are not here: they stay in the Trade plan’s risk settings and in the Loss Shield, and both are checked before a shot is offered.</p>
      <ControlsLink on={Boolean(s.enabled)} label="Sniper" />
      <button type="submit" className="adm-btn adm-btn--solid">
        Save
      </button>
    </form>
  );
}

const Record = ({ name, r }) => (
  <div className="sn-rec">
    <dt>{name}</dt>
    <dd>
      {r.graded ? (
        <>
          <b>{R(r.avgR)}</b> a shot · {r.hits} of {r.graded} at target
        </>
      ) : r.ready ? (
        `${r.ready} not graded yet`
      ) : (
        "none yet"
      )}
    </dd>
  </div>
);

/** What the odds said against what then happened, on sessions they had not seen: the test of the sniper's own words. */
const Said = ({ said }) => (
  <>
    <h4 className="sn-h">What the odds said, and what then happened</h4>
    {said.rows.length ? (
      <table className="sn-cal">
        <thead>
          <tr>
            <th>Said</th>
            <th>Happened</th>
            <th>Range</th>
            <th>Shots</th>
          </tr>
        </thead>
        <tbody>
          {said.rows.map((b) => (
            <tr key={b.from}>
              <td>{b.said}%</td>
              <td>
                <b>{b.happened}%</b>
                {b.ok ? "" : " (off)"}
              </td>
              <td>
                {Math.round(b.lo)}–{Math.round(b.hi)}%
              </td>
              <td>{b.n.toLocaleString("en-IN")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    ) : (
      <p className="sn-note">Too few sessions to test the odds on days they had not seen.</p>
    )}
    <p className="sn-note">
      Each shot was judged only from the days before it. “Off” means the odds missed the range chance allows.{" "}
      {said.picked ? `Waiting for odds that clear the bar would have given ${said.picked.n} shots (${said.picked.perWeek} a week): ${said.picked.hitPct}% reached the target, ${R(said.picked.avgR)} each after costs.` : "No shot would have cleared the bar in that time."}
    </p>
  </>
);

/** Ways out, replayed on the same shots: only the ones that paid in both parts of the history are used. */
const Exits = ({ list }) => (
  <>
    <h4 className="sn-h">Ways out, replayed on the same shots</h4>
    <ul className="sn-shots">
      {list.map((x) => (
        <li key={x.id}>
          <b>{x.name}</b> ({x.keep ? "used" : "not used"}): {x.text}. {x.why}
        </li>
      ))}
    </ul>
  </>
);

export default function SniperBoard({ groups = [] }) {
  const v = useSniper();
  const [set, setSet] = useState(false);
  const [open, setOpen] = useState(false);
  if (!v) return null;
  const s = v.settings;
  const save = async (next, done = "Saved") => {
    try {
      await api(`${URL}/settings`, { method: "PUT", body: next });
      snack(done, { tone: "ok" });
      setSet(false);
    } catch (e) {
      snack(e.message, { tone: "error", title: "Not saved" });
    }
    refresh();
  };
  const pin = (sym) => save({ stocks: [...s.stocks, sym] }, `${sym} is watched`);
  const unpin = (sym) => save({ stocks: s.stocks.filter((x) => x !== sym) }, `${sym} is not watched any more`);
  const rows = v.rows.map((r, i) => [r, i]).sort((a, b) => STATES.indexOf(b[0].state) - STATES.indexOf(a[0].state) || a[1] - b[1]).map(([r]) => r);
  const shown = open ? rows : rows.filter((r) => r.state === "ready"); // a ready shot never waits behind the fold
  const n = (st) => v.rows.filter((r) => r.state === st).length;
  const m = v.measured;
  const down = Object.values(v.demoted || {});
  return (
    <section className={`sn sn--slim${open ? " is-open" : ""}`} aria-label="Sniper">
      <header className="sn-top">
        <h3>
          <button type="button" className="sn-fold" aria-expanded={open} onClick={() => setOpen(!open)}>
            Sniper
          </button>
        </h3>
        <p className="sn-sum">
          {v.note || (n("ready") ? `${n("ready")} ready, ${n("armed")} armed` : n("armed") ? `${n("armed")} armed: waiting for the trigger` : "Nothing lines up now. Waiting is the plan.")}
          {v.open && s.enabled ? ` · ${v.today.taken} of ${v.today.max} shots used today` : ""}
        </p>
        {open && s.stocks.length < v.max && <SymbolSearch id="sn-add" onPick={pin} taken={v.rows.map((r) => r.symbol)} label="Watch a stock" placeholder="Watch a stock" />}
        {open && (
          <button type="button" className="adm-btn" aria-expanded={set} onClick={() => setSet(!set)}>
            Limits
          </button>
        )}
      </header>
      {open && set && <SniperSettings s={s} range={v.range} groups={groups.filter((g) => g.kind === "own" || g.kind === "index")} onSave={save} />}
      {shown.length > 0 && <ul className="sn-list">{shown.map((r) => <BoardRow key={r.symbol} r={r} onUnpin={s.stocks.includes(r.symbol) ? unpin : null} />)}</ul>}
      {open && v.suggested.length > 0 && v.rows.length < v.max && (
        <p className="sn-sugg">
          <span>From this morning’s list:</span>
          {v.suggested.map((x) => (
            <button key={x} type="button" onClick={() => pin(x)}>
              + {x}
            </button>
          ))}
        </p>
      )}
      {open && (
      <details className="sn-more-box">
        <summary>
          Today’s shots and the record{v.today.shots.length ? ` (${v.today.shots.length} today)` : ""}
        </summary>
        {v.today.shots.length > 0 && (
          <ul className="sn-shots">
            {v.today.shots.map((x) => (
              <li key={x.id}>
                <b>{x.symbol}</b> {x.side}, {x.setupName}, {new Date(x.at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })}: {ENDS[x.status] || x.status}
                {x.practice ? " (practice)" : ""}
                {x.live ? ` · open, now ${R(x.nowR)}` : x.real ? <> · <span className="xg-money">{rs(x.real.net)}</span> after charges ({R(x.real.r)})</> : ""}
                {x.outcome && isNum(x.outcome.r) ? ` · the plan itself came to ${R(x.outcome.r)}` : ""}
                {x.endWhy ? ` · ${x.endWhy}` : ""}
              </li>
            ))}
          </ul>
        )}
        <dl className="sn-recs">
          <Record name="Every ready shot, 90 days" r={v.record.all} />
          <Record name="Those you took" r={v.record.taken} />
          <Record name="Those you left" r={v.record.left} />
          <Record name="Practice (odds not measured)" r={v.record.practice} />
        </dl>
        <p className="sn-note">
          {m
            ? `Odds measured on ${m.where || "this computer"}, ${new Date(m.at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })}: ${(m.shots || 0).toLocaleString("en-IN")} shots over ${m.days || 0} sessions. ${m.proven} of ${m.kinds} kinds of shot passed the test for luck.`
            : "The odds have not been measured on this server yet, so every ready shot is practice. The nightly bench measures them."}{" "}
          Slippage used in the costs: {v.slippage.used}% a side{v.slippage.from ? `, ${v.slippage.from}` : ""}.
        </p>
        {m && m.enough === false && <p className="sn-note">{m.reason} Read the figures below with that in mind.</p>}
        {m && m.said && <Said said={m.said} />}
        {m && m.exits && m.exits.length > 0 && <Exits list={m.exits} />}
        {v.slippage.byStock.length > 0 && <p className="sn-note">By stock: {v.slippage.byStock.map((x) => `${x.key} ${x.avgPct}% (${x.n})`).join(", ")}. By time: {v.slippage.byTime.map((x) => `${x.key} ${x.avgPct}% (${x.n})`).join(", ")}.</p>}
        {down.length > 0 && <p className="sn-note">Stood down: {down.map((d) => d.why).join(" ")}</p>}
      </details>
      )}
    </section>
  );
}

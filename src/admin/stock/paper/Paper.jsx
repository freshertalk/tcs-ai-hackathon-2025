// Paper trading: the desk’s own live call followed with play money — in today’s market, over past
// sessions, and in an auto mode that does both by itself. Never real money: there is no Buy or
// Sell here and no order can be sent from it. It is a separate system — it does not read or change
// the real trading switch, and real Buy and Sell on the desk work exactly as they always have.

import React, { useCallback, useEffect, useState } from "react";
import { api } from "../../api";
import { Alert, Loading } from "../../ui";
import { isExchangeToday } from "../../clock/exchangeClock";
import { inr, isNum, num, when } from "../analyzer/format";
import { useAuth } from "../../auth";
import { useDialog } from "../../dialog/DialogProvider";
import Robot from "../analysis/Robot";
import "./paper.css";
import { everyVisible } from "../../visible";
import { Flash, useLivePrices } from "../../live/prices";
import { PageBar, PageHead, PagePart, SectionHead, usePageTab } from "../../ux/PageKit";

// The Journal's anatomy (23 Nov 2026): the head card, the sticky bar with the headline figures, and the page's
// sections as tabs. Every section stays mounted behind its tab (PagePart); the activity log stays under them all.
const PARTS = [
  { id: "live", label: "Live market", tip: "Today’s paper trades in the live market, the paper account’s settings and the earlier live-market paper trades." },
  { id: "history", label: "On history", tip: "The setup replayed on past sessions: session by session, stock by stock, and the latest paper trades." },
  { id: "findings", label: "What they show", tip: "What the finished paper trades show, split a few fixed ways — the findings written into the trading-skills file." },
];
// the owner's AI paper trader (from Trade Analysis, 1 Jan 2027): the other play-money system of this desk
const ROBOT = { id: "robot", label: "Robot", tip: "The AI paper trader: it takes the advisor's calls with play money, records every frame, is compared with your day after the close, and corrects its own mistakes." };

const rText = (r) => (isNum(r) ? `${r > 0 ? "+" : ""}${num(r, 2)}R` : "—");
const rs = (x) => (isNum(x) ? `${x < 0 ? "−" : x > 0 ? "+" : ""}₹${Math.abs(Math.round(x)).toLocaleString("en-IN")}` : "—");
const tone = (x) => (isNum(x) ? (x > 0 ? "is-up" : x < 0 ? "is-down" : "") : "");
// the same, as the page bar's tone
const dir = (x) => (isNum(x) ? (x > 0 ? "up" : x < 0 ? "down" : "") : "");
const WHY = { target: "Target", stop: "Stop", "square-off": "square-off", flip: "Opposite call", open: "Open" };

function Tiles({ items }) {
  return (
    <dl className="pp-tiles">
      {items.map(([k, v, cls, tip]) => (
        <div key={k} data-tip={tip}>
          <dt>{k}</dt>
          <dd className={cls || ""}>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function sumTiles(s) {
  return [
    ["Trades", s.trades],
    ["Won", s.finished ? `${s.winPct}%` : "—", "", "Share of finished paper trades that ended above zero after costs."],
    ["Net", rs(s.pnl), tone(s.pnl), "Paper rupees after the assumed costs."],
    ["Net R", rText(s.netR), tone(s.netR), "The same result in multiples of the risk taken per trade."],
    ["Avg / trade", rText(s.avgR), tone(s.avgR)],
    ["Profit factor", isNum(s.profitFactor) ? num(s.profitFactor, 2) : "—", "", "Paper rupees won ÷ paper rupees lost. Above 1 made money."],
    ["Deepest dip", rs(s.deepestDip), tone(s.deepestDip), "The largest fall of the running paper total from an earlier high."],
  ];
}

/**
 * An open paper trade marked to the live price: its P&L moves from the last 5-minute mark by (live − mark) × quantity, in the
 * trade's direction. Closed trades are as they were. (Paper only: nothing here reaches an order.)
 */
function markLive(t, prices) {
  if (!t || t.why !== "open") return t;
  const k = prices[t.symbol];
  const mark = typeof t.exit === "number" ? t.exit : null;
  if (!k || typeof k.last !== "number" || k.last <= 0 || mark === null || typeof t.pnl !== "number") return t;
  const dir = t.side === "long" ? 1 : -1;
  const pnl = Math.round((t.pnl + (k.last - mark) * (t.qty || 0) * dir) * 100) / 100;
  return { ...t, exit: k.last, pnl, live: true };
}

function TradeTable({ rows: rows0, showDate = false }) {
  // live: open trades follow the tick stream between the paper desk's own five-minute steps
  const { prices } = useLivePrices((rows0 || []).filter((t) => t.why === "open").map((t) => t.symbol));
  const rows = (rows0 || []).map((t) => markLive(t, prices));
  if (!rows || rows.length === 0) return <p className="vd-note">No paper trades yet.</p>;
  return (
    <div className="bt__scroll">
      <table className="an-table bt__table pp-table">
        <thead>
          <tr>
            {showDate && <th scope="col">Date</th>}
            <th scope="col">Stock</th>
            <th scope="col">Side</th>
            <th scope="col">In</th>
            <th scope="col" className="is-num">Entry</th>
            <th scope="col" className="is-num">Stop</th>
            <th scope="col" className="is-num">Target</th>
            <th scope="col" className="is-num">Qty</th>
            <th scope="col">Out</th>
            <th scope="col" className="is-num">Exit</th>
            <th scope="col">Why</th>
            <th scope="col" className="is-num">R</th>
            <th scope="col" className="is-num">₹ (paper)</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((t, i) => (
            <tr key={`${t.symbol}-${t.date}-${t.at}-${i}`}>
              {showDate && <td>{t.date}</td>}
              <th scope="row">{t.symbol}</th>
              <td className={t.side === "long" ? "is-up" : "is-down"}>{t.side === "long" ? "Long" : "Short"}</td>
              <td>{t.at}</td>
              <td className="is-num">{inr(t.entry)}</td>
              <td className="is-num">{inr(t.stop)}</td>
              <td className="is-num">{t.target ? inr(t.target) : "—"}</td>
              <td className="is-num" data-tip={t.qty === 0 ? "The paper capital was in other trades at that minute: the call is counted in R, not in rupees." : undefined}>
                {t.qty === 0 ? "—" : num(t.qty, 0)}
              </td>
              <td>{t.exitAt || "—"}</td>
              <td className="is-num">{t.exit ? <Flash value={t.exit}>{inr(t.exit)}</Flash> : "—"}</td>
              <td>{WHY[t.why] || t.why}</td>
              <td className={`is-num ${tone(t.netR)}`}>{rText(t.netR)}</td>
              <td className={`is-num ${tone(t.pnl)}`}>
                {t.why === "open" ? (
                  <>
                    {t.live && <i className="lv-dot" aria-label="live" />}
                    <Flash value={t.pnl}>{rs(t.pnl)}</Flash> open
                  </>
                ) : (
                  rs(t.pnl)
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** One bar per session: the paper result of every call that day. */
function DayBars({ days }) {
  if (!days || days.length === 0) return null;
  const max = Math.max(1, ...days.map((d) => Math.abs(d.netR || 0)));
  let run = 0;
  return (
    <div className="pp-days" role="img" aria-label="Paper result per session">
      {days.map((d) => {
        run += d.netR || 0;
        const h = Math.round((Math.abs(d.netR || 0) / max) * 100);
        return (
          <span key={d.date} className={`pp-day ${d.netR >= 0 ? "is-up" : "is-down"}`} data-tip={`${d.date}: ${d.trades} trades, ${rText(d.netR)}, ${rs(d.pnl)} · running ${rText(Math.round(run * 100) / 100)}`}>
            <i style={{ height: `${Math.max(3, h)}%` }} />
          </span>
        );
      })}
    </div>
  );
}

export default function Paper() {
  const ask = useDialog();
  const [s, setS] = useState(null);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState({ kind: "", text: "" });
  const [busy, setBusy] = useState("");
  const [form, setForm] = useState(null);
  const { user } = useAuth() || {};
  const parts = user && user.role === "superadmin" ? [...PARTS, ROBOT] : PARTS;
  const [part, setPart] = usePageTab(
    "paper",
    parts.map((p) => p.id)
  );

  const load = useCallback(
    () =>
      api("/api/admin/paper")
        .then((d) => {
          setS(d);
          setErr("");
          setForm((f) => f || { capital: d.settings.capital, riskPct: d.settings.riskPct, costPct: d.settings.costPct, sessions: d.settings.sessions, symbols: d.customSymbols ? d.symbols.join(", ") : "" });
        })
        .catch((e) => setErr(e.message)),
    []
  );
  useEffect(() => {
    load();
  }, [load]);
  // follow a run in progress quickly; otherwise every 30 seconds (live paper trades update every five minutes)
  const running = Boolean(s && s.job && s.job.running);
  useEffect(() => {
    return everyVisible(load, running ? 1500 : 30000, { topics: ["paper"] });
  }, [load, running]);

  const act = async (what, path, opts, ok) => {
    setBusy(what);
    setMsg({ kind: "", text: "" });
    try {
      const d = await api(path, opts);
      setS(d);
      if (ok) setMsg({ kind: "ok", text: typeof ok === "function" ? ok(d) : ok });
    } catch (e) {
      setMsg({ kind: "error", text: e.message });
    }
    setBusy("");
  };

  if (!s && !err) return <Loading label="Loading paper trading…" />;
  if (!s) return <Alert>{err}</Alert>;

  const save = (e) => {
    e.preventDefault();
    act("save", "/api/admin/paper/settings", { method: "PUT", body: { ...form, symbols: form.symbols } }, "Saved. The next paper trades use these settings.");
  };
  const t = s.tested;
  const today = s.today.summary;
  // before the first run of the day the server still holds the last session's trades: they are not called "today" (28 Dec 2026)
  const isToday = !s.today.date || isExchangeToday(`${s.today.date}T12:00:00+05:30`);
  const dayWord = isToday ? "Today" : "Last session";

  return (
    <div className="pp">
      <PageHead
        className="pp-head"
        title={
          <>
            Paper trading <span className="pp-badge">Play money only</span>
          </>
        }
        text={
          <>
            The desk’s own live call, followed with paper money: a freshly triggered <b>Long or Short</b> call at a 5-minute close is entered at that close, with the call’s stop and first target,
            and closed on the opposite call or at the square-off — the same engine and rules as the Desk and the Debrief. <b>No order is ever sent.</b>
          </>
        }
        actions={
          <label className={`pp-switch ${s.auto ? "is-on" : ""}`} data-tip="Auto mode: paper-trades today’s market every five minutes while it is open, and after the close tests the setup on past sessions — by itself. It never places an order and has no effect on real trading.">
            <input type="checkbox" checked={s.auto} disabled={Boolean(busy)} onChange={(e) => act("auto", "/api/admin/paper/auto", { method: "PUT", body: { on: e.target.checked } }, (d) => (d.auto ? "Auto mode ON: paper trades in market hours, a history test after each close." : "Auto mode OFF."))} />
            <span>Auto mode {s.auto ? "ON" : "OFF"}</span>
          </label>
        }
      >
        <div className="pp-flags">
          <span className="pp-flag is-safe" data-tip="Paper trading is separate from real trading: no order can be sent from here, and the real trading switch is not read or changed.">No real orders · separate from real trading</span>
          <span className="pp-flag">Setup {s.setup}</span>
          <span className={`pp-flag ${s.connected ? "" : "is-warn"}`}>{s.connected ? "Zerodha connected" : "Zerodha not connected — paper trading needs its prices"}</span>
          {s.autoSince && s.auto && <span className="pp-flag">On since {when(s.autoSince)}</span>}
        </div>
        <div className="pp-actions">
          <button type="button" className="adm-btn adm-btn--solid adm-btn--sm" disabled={Boolean(busy) || !s.connected} onClick={() => act("live", "/api/admin/paper/live", { method: "POST" }, (d) => `Today: ${d.today.trades.length} paper trade${d.today.trades.length === 1 ? "" : "s"} so far.`)}>
            {busy === "live" ? "Reading today…" : "Paper-trade today now"}
          </button>
          <button type="button" className="adm-btn adm-btn--solid adm-btn--sm" disabled={Boolean(busy) || running || !s.connected} onClick={() => act("hist", "/api/admin/paper/history", { method: "POST" }, "Testing the setup on history…")}>
            {running ? `Testing ${s.job.symbol || ""} (${s.job.done}/${s.job.total})…` : `Test last ${s.settings.sessions} sessions`}
          </button>
          <button
            type="button"
            className="adm-btn adm-btn--ghost adm-btn--sm"
            disabled={Boolean(busy)}
            onClick={async () => {
              const yes = await ask({
                tone: "danger",
                title: "Clear the paper record?",
                body: (
                  <>
                    <p>This removes every paper trade — live and on history — and the findings worked out from them.</p>
                    <p>Your paper account settings stay as they are, and real trading is not affected in any way.</p>
                  </>
                ),
                note: "The findings already written into the trading-skills file stay until the next paper test rewrites them.",
                confirmText: "Clear the record",
                cancelText: "Keep it",
              });
              if (yes) act("reset", "/api/admin/paper/reset", { method: "POST" }, "Paper record cleared.");
            }}
          >
            Clear paper record
          </button>
        </div>
        <Alert kind={msg.kind === "ok" ? "ok" : "error"}>{msg.text}</Alert>
        <Alert>{err ? `The page could not be refreshed, so the figures below may be old. ${err}` : ""}</Alert>
        {s.job && s.job.error && <Alert>{s.job.error}</Alert>}
      </PageHead>
      <PageBar
        label="Play money only"
        labelTitle="Paper account"
        kpis={[
          { label: `${dayWord} · net`, value: rs(today.pnl), tone: dir(today.pnl), tip: `${isToday ? "Today’s" : "The last session’s"} finished paper trades, in paper rupees after the assumed costs.` },
          { label: "History net R", value: rText(t.history.netR), tone: dir(t.history.netR), tip: "Paper trades from past sessions replayed through the same engine, in multiples of the risk taken." },
          { label: "Trades on this setup", value: `${num(t.total, 0)} · ${t.live.trades} live`, tip: "Every paper trade counted for the setup running now (engine rules and cost), and how many of them were taken in the live market. A change to either starts a new count." },
          { label: "All · won", value: t.all.finished ? `${t.all.winPct}%` : "—", more: true, tip: "Share of every finished paper trade on this setup that ended above zero after costs." },
          { label: "All · avg", value: rText(t.all.avgR), tone: dir(t.all.avgR), more: true, tip: "The average finished paper trade on this setup, in multiples of the risk taken." },
        ]}
        tabs={parts.map((p) => {
          const count = p.id === "live" ? s.today.trades.length : p.id === "history" ? (s.history ? s.history.summary.trades : 0) : s.findings ? s.findings.findings.length : 0;
          return count ? { ...p, count } : p;
        })}
        tab={part}
        onTab={setPart}
        onRefresh={() => load()}
        loading={Boolean(busy)}
        tabsLabel="Paper trading sections"
      />

      <PagePart id="live" tab={part}>
      <div className="pp-grid">
        <section className="an-card">
          <header className="an-card__head">
            <div>
              <h3>{dayWord} · live market{s.today.date ? ` · ${s.today.date}` : ""}</h3>
              <p>Updated every five minutes while auto mode is on and the market is open. Open trades are marked to the latest 5-minute close.</p>
            </div>
          </header>
          <Tiles items={sumTiles(s.today.summary)} />
          <TradeTable rows={s.today.trades} />
        </section>

        <form className="an-card pp-set" onSubmit={save}>
          <SectionHead title="Paper account" />
          <label>
            <span>Paper capital (₹)</span>
            <input type="number" min="10000" step="1000" value={form.capital} onChange={(e) => setForm({ ...form, capital: e.target.value })} />
          </label>
          <label data-tip="How much of the paper capital one trade may lose at its stop. The number of shares follows from it.">
            <span>Risk per trade (%)</span>
            <input type="number" min="0.1" max="5" step="0.1" value={form.riskPct} onChange={(e) => setForm({ ...form, riskPct: e.target.value })} />
          </label>
          <label data-tip="Brokerage, STT, fees, GST and stamp duty on a round trip, as a share of the position. An assumption.">
            <span>Cost per round trip (%)</span>
            <input type="number" min="0" max="1" step="any" value={form.costPct} onChange={(e) => setForm({ ...form, costPct: e.target.value })} />
          </label>
          <label>
            <span>Sessions to test on history</span>
            <input type="number" min="5" max="60" step="1" value={form.sessions} onChange={(e) => setForm({ ...form, sessions: e.target.value })} />
          </label>
          <label className="pp-wide" data-tip="Up to 15 NSE symbols, comma-separated. Empty: the first 15 of the watchlist.">
            <span>Stocks (empty = watchlist)</span>
            <input value={form.symbols} onChange={(e) => setForm({ ...form, symbols: e.target.value })} placeholder={s.symbols.join(", ")} spellCheck="false" />
          </label>
          <button className="adm-btn adm-btn--solid adm-btn--sm" disabled={Boolean(busy)}>
            {busy === "save" ? "Saving…" : "Save"}
          </button>
          <p className="vd-note">Testing: {s.symbols.join(", ") || "no stocks yet"}.</p>
        </form>
      </div>

      {s.recentLive.length > 0 && (
        <section className="an-card">
          <SectionHead title="Earlier live-market paper trades" />
          <TradeTable rows={s.recentLive} showDate />
        </section>
      )}
      </PagePart>

      <PagePart id="history" tab={part}>
      <section className="an-card">
        <header className="an-card__head">
          <div>
            <h3>On history{s.history ? ` · ${s.history.from || "—"} to ${s.history.to || "—"}` : ""}</h3>
            <p>
              {s.history
                ? `Tested ${when(s.history.at)} on ${s.history.symbols.length} stocks × ${s.history.sessions} sessions${s.history.current ? "" : " — an older setup; run it again for the current one"}. Each session is judged only on what was known before it.`
                : "Not run yet. Press “Test last sessions”, or switch auto mode on and it runs after every close."}
            </p>
          </div>
        </header>
        {s.history && (
          <>
            <Tiles items={sumTiles(s.history.summary)} />
            <DayBars days={s.history.byDay} />
            {s.history.bySymbol.length > 0 && (
              <div className="bt__scroll">
                <table className="an-table bt__table pp-table">
                  <thead>
                    <tr>
                      <th scope="col">Stock</th>
                      <th scope="col" className="is-num">Sessions</th>
                      <th scope="col" className="is-num">Trades</th>
                      <th scope="col" className="is-num">Won</th>
                      <th scope="col" className="is-num">Net R</th>
                      <th scope="col" className="is-num">₹ (paper)</th>
                      <th scope="col" className="is-num">Profit factor</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.history.bySymbol.map((r) => (
                      <tr key={r.symbol}>
                        <th scope="row">{r.symbol}</th>
                        <td className="is-num">{r.sessions}</td>
                        <td className="is-num">{r.trades}</td>
                        <td className="is-num">{r.finished ? `${r.winPct}%` : "—"}</td>
                        <td className={`is-num ${tone(r.netR)}`}>{rText(r.netR)}</td>
                        <td className={`is-num ${tone(r.pnl)}`}>{rs(r.pnl)}</td>
                        <td className="is-num">{isNum(r.profitFactor) ? num(r.profitFactor, 2) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {s.history.failures.length > 0 && <p className="vd-note">Could not test: {s.history.failures.join("; ")}</p>}
            <details className="pp-more">
              <summary>Latest {s.history.trades.length} paper trades on history</summary>
              <TradeTable rows={s.history.trades} showDate />
            </details>
          </>
        )}
      </section>
      </PagePart>

      <PagePart id="findings" tab={part}>
      <section className="an-card">
        <header className="an-card__head">
          <div>
            <h3>What the paper trades show</h3>
            <p>
              Every finished paper trade on this setup, split a few fixed ways. A slice counts as a finding only with {s.findings ? s.findings.minTrades : 30}+ trades and a result far enough from
              zero that luck is an unlikely explanation. Trades of one day count as one piece of evidence: “works” needs 20 sessions and t 3, “loses” only t {s.findings ? s.findings.minT : 2}. Findings are written into the <b>trading-skills file</b> — the file every AI answer
              follows — and rewritten after each test, so the desk learns from what was measured.
            </p>
          </div>
        </header>
        {!s.findings ? (
          <p className="vd-note">Nothing yet: run a test on history first.</p>
        ) : (
          <>
            <p className="vd-note">
              {s.findings.total} finished paper trades · {when(s.findings.at)} ·{" "}
              {s.findings.written ? "written to the trading-skills file ✓" : s.findings.error ? `not written: ${s.findings.error}` : "not written"}
            </p>
            {s.findings.findings.length > 0 && (
              <ul className="pp-findings">
                {s.findings.findings.map((f) => (
                  <li key={f.id} className={f.kind === "works" ? "is-up" : "is-down"}>
                    {f.text}
                  </li>
                ))}
              </ul>
            )}
            <div className="bt__scroll">
              <table className="an-table bt__table pp-table">
                <thead>
                  <tr>
                    <th scope="col">Slice</th>
                    <th scope="col" className="is-num">Trades</th>
                    <th scope="col" className="is-num">Won</th>
                    <th scope="col" className="is-num">Avg</th>
                    <th scope="col" className="is-num">t</th>
                    <th scope="col">Reads as</th>
                  </tr>
                </thead>
                <tbody>
                  {s.findings.slices.map((x) => (
                    <tr key={x.id}>
                      <th scope="row">{x.label}</th>
                      <td className="is-num">{x.n}</td>
                      <td className="is-num">{x.n ? `${x.winPct}%` : "—"}</td>
                      <td className={`is-num ${tone(x.avg)}`}>{rText(x.avg)}</td>
                      <td className="is-num">{isNum(x.t) ? num(x.t, 1) : "—"}</td>
                      <td className={x.verdict === "works" ? "is-up" : x.verdict === "loses" ? "is-down" : ""}>{x.verdict}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        <p className="vd-note">
          Paper results leave out slippage, partial fills and the pressure of real money, so real trading usually does worse. A good paper record is evidence, not a promise.
        </p>
      </section>
      </PagePart>

      {part === "robot" && (
        <div className="ta lab">
          <Robot />
        </div>
      )}

      {s.log.length > 0 && (
        <details className="an-card pp-more">
          <summary>Activity</summary>
          <ul className="pp-log">
            {s.log.map((l) => (
              <li key={l.at + l.text}>
                <time>{when(l.at)}</time> {l.text}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

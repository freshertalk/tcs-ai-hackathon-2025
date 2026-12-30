// The set-up lab on the Research tab: every classic intraday set-up measured on the NIFTY 100's recent
// sessions after costs (server/setuplab.js), and the desk's knowledge base (server/market/knowledge.js)
// that describes them. The earlier sessions choose, the later ones measure (server/market/labproof.js): only what is proven there moves
// the live scanner's score. A record of the past, not a promise.

import React, { useEffect, useState } from "react";
import { api } from "../../api";
import { useAuth } from "../../auth";
import { everyVisible } from "../../visible";
import { when } from "../analyzer/format";
import "./scanner.css";
import { KnowledgeBase } from "../engine/KnowledgeBase";
import { usePartGate } from "../../ux/partGate";

const sg = (x) => (typeof x === "number" ? `${x > 0 ? "+" : ""}${x}R` : "—");
const PROOF = { proven: ["Pays", "is-up"], losing: ["Loses", "is-down"] };
/** A set-up's average on one part of the sessions, with how much is behind it. */
const Part = ({ x }) => (x && x.n ? <span data-tip={`${x.n} trades on ${x.days} sessions, ${x.winPct}% won`}>{sg(x.avgR)} <small>{x.days} days</small></span> : "—");

export function SetupLab() {
  const gate = usePartGate(); // a hidden page tab stops asking (phase 7, P1)
  const { user } = useAuth();
  const owner = Boolean(user && user.role === "superadmin");
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  const [kb, setKb] = useState(false);
  const running = Boolean(d && d.lab && d.lab.running);

  useEffect(() => {
    let alive = true;
    const read = () =>
      api("/api/admin/setups")
        .then((x) => alive && (setD(x), setErr("")))
        .catch((e) => alive && setErr(e.message));
    read();
    // while a run is going its progress is followed; otherwise the record changes once a day
    const stop = everyVisible(read, running ? 3000 : 5 * 60000, { topics: ["scanner", "research"], gate });
    return () => {
      alive = false;
      stop();
    };
  }, [running, gate]);

  const runNow = async () => {
    setErr("");
    try {
      const r = await api("/api/admin/setups/run", { method: "POST" });
      setD((x) => ({ ...(x || {}), lab: r.lab }));
    } catch (e) {
      setErr(e.message);
    }
  };

  const lab = d && d.lab;
  const rows = lab && lab.available && lab.summary ? lab.summary.rows : [];
  const job = lab && lab.job;
  return (
    <section className="an-card sx sx-lab" aria-label="Set-ups measured on this desk">
      <header className="sx-head">
        <div className="sx-head__title">
          <h3 className="sx-title">Set-ups measured on this desk</h3>
          {lab && lab.available && (
            <small className="sx-dim">
              {when(lab.at)} · {lab.sessions} sessions · {lab.stocks} stocks · {lab.trades} trades
            </small>
          )}
        </div>
        {owner && (
          <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={runNow} disabled={running} data-tip="Measure every set-up again now on the NIFTY 100's last ~30 sessions (about a minute; it reads Zerodha's history one stock at a time). It also runs by itself each weekday evening.">
            {running ? `Measuring… ${job ? `${job.done}/${job.total}` : ""}` : "Run now"}
          </button>
        )}
      </header>
      {err && <p className="adm-alert">{err}</p>}
      {running && job && (
        <div className="rs-progress" role="status">
          <div className="rs-progress__bar">
            <i style={{ width: `${Math.round((job.done / Math.max(1, job.total)) * 100)}%` }} />
          </div>
          <small>
            {job.done} of {job.total}
            {job.current ? ` · ${job.current}` : ""}
          </small>
        </div>
      )}
      {lab && !lab.available && <p className="sx-dim">{lab.reason}</p>}
      {lab && lab.available && rows.length === 0 && (
        <p className="sx-dim">
          No set-up fired by its rules on these {lab.sessions} sessions of {lab.stocks} stocks, so there is nothing to measure yet. The lab runs again this evening.
        </p>
      )}
      {job && job.error && <p className="adm-alert">The last run stopped: {job.error}</p>}
      {rows.length > 0 && (
        <div className="bt__scroll">
          <table className="an-table sx-labtable">
            <thead>
              <tr>
                <th scope="col">Set-up</th>
                <th scope="col">Side</th>
                <th scope="col">Proven</th>
                <th scope="col" className="is-num" data-tip="The average result per trade in R (1R = the money at risk), after charges and slippage, on the later sessions. They had no part in choosing.">
                  Later days
                </th>
                <th scope="col" className="is-num sx-hide-sm" data-tip="The same on the earlier sessions, which chose what to ask. A good figure here proves nothing.">
                  Earlier days
                </th>
                <th scope="col" className="is-num sx-hide-sm" data-tip="The last 30 sessions or so: what is happening lately, not a proof.">
                  Lately
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const [word, tone] = PROOF[r.proof] || ["Not proven", ""];
                return (
                  <tr key={r.key} className={tone ? "" : "is-few"}>
                    <th scope="row">{r.name}</th>
                    <td className={r.side === "long" ? "is-up" : "is-down"}>{r.side === "long" ? "▲ long" : "▼ short"}</td>
                    <td className={tone} data-tip={r.words}>
                      {word}
                    </td>
                    <td className={`is-num ${tone}`}>
                      <Part x={r.later} />
                    </td>
                    <td className="is-num sx-hide-sm">
                      <Part x={r.earlier} />
                    </td>
                    <td className="is-num sx-hide-sm" data-tip={`${r.n} trades, ${r.winPct}% won; costs took ${sg(r.avgCostR)} from each`}>
                      {sg(r.avgR)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {lab && lab.available && <p className="sx-foot">{lab.proof ? `${lab.proof.text} ` : ""}Only a proven set-up moves the live scanner's score: one that pays adds weight its way, one that loses lowers its own side. How it is measured: {lab.basis}. {lab.proof && lab.proof.membership}</p>}

      <button type="button" className="sx-more" aria-expanded={kb} onClick={() => setKb((v) => !v)}>
        {kb ? "Hide the desk's knowledge base" : `The desk's knowledge base — what the AI is taught${d && d.knowledge && d.knowledge.count ? ` (${d.knowledge.count} topics)` : ""}`}
      </button>
      {kb && <KnowledgeBase />}
    </section>
  );
}

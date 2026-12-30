// The lessons on trial (30 Dec 2026, server/ai/lessons.js): which are being tried, how their plans did beside the plans
// made without them, which wait, and which were dropped and why. Shown with the trading-skills file.
import React from "react";
import { isNum, num } from "./format";

const rText = (r) => (isNum(r) ? `${r > 0 ? "+" : ""}${num(r, 2)}R` : "—");
const day = (ms) => (isNum(ms) ? new Date(ms).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" }) : "—");
const group = (g) => (g && g.n ? `${g.n} plan${g.n === 1 ? "" : "s"} · ${rText(g.avgR)}` : "none yet");

export function LessonTrials({ t }) {
  if (!t) return null;
  const { trying, waiting, dropped, older } = t;
  if (!trying.length && !waiting.length && !dropped.length && !older) return <p className="vd-note">No lessons yet. {t.rule}</p>;
  return (
    <>
      {trying.length > 0 && (
        <div className="bt__scroll">
          <table className="an-table bt__table">
            <caption className="adm-sr">Lessons being tried</caption>
            <thead>
              <tr>
                <th scope="col">Being tried</th>
                <th scope="col">Since</th>
                <th scope="col" className="is-num">
                  With it
                </th>
                <th scope="col" className="is-num">
                  Without it
                </th>
              </tr>
            </thead>
            <tbody>
              {trying.map((l) => (
                <tr key={l.text}>
                  <td>{l.text}</td>
                  <td>{day(l.since)}</td>
                  <td className="is-num">{group(l.with)}</td>
                  <td className="is-num">{group(l.without)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {waiting.length > 0 && (
        <details>
          <summary>{waiting.length} waiting to be tried</summary>
          <ul className="ai-list">
            {waiting.map((l) => (
              <li key={l.text}>{l.text}</li>
            ))}
          </ul>
        </details>
      )}
      {dropped.length > 0 && (
        <details>
          <summary>{dropped.length} dropped</summary>
          <ul className="ai-list">
            {dropped.map((l) => (
              <li key={l.text}>
                {l.text} <small>{l.why}</small>
              </li>
            ))}
          </ul>
        </details>
      )}
      <p className="vd-note">
        {t.rule}
        {older > 0 && ` ${older} older lesson${older === 1 ? "" : "s"} in the file ${older === 1 ? "is" : "are"} kept as a record and no longer sent.`}
      </p>
    </>
  );
}

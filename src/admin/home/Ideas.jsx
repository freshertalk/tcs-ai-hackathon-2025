// "Ideas for today" (13 Dec 2026, the owner: "delete the not required sections or duplicate sections … use compact view").
// /vdesk had three sections that each list stocks to look at — "AI briefing & picks", "7:30 AM AI analysis" and "Ten at
// 8 AM" — one under the other. They are now one section with a tab each. Nothing was taken out: every panel is the same
// component reading the same data, and all of them stay mounted, so a tab you are not looking at is up to date the moment
// you press it. The tab you chose is kept on this device.

import React, { useState } from "react";

const KEY = "vpt.home.ideas";
const IST = 5.5 * 3600000;

/** The tab to start on: the one chosen last; else the shortlist; without it the morning's ten before the open, the day's picks after it. */
export function startTab(ids, nowMs = Date.now()) {
  let saved = "";
  try {
    saved = window.localStorage.getItem(KEY) || "";
  } catch (_) {
    saved = "";
  }
  if (ids.includes(saved)) return saved;
  if (ids.includes("short")) return "short";
  const minutes = Math.floor(((nowMs + IST) % 86400000) / 60000);
  const first = minutes < 9 * 60 + 15 ? "ten" : "picks";
  return ids.includes(first) ? first : ids[0] || "";
}

/** @param tabs [{ id, label, tip?, node }] the panels, in order; @param now the exchange's clock (ms) */
export default function Ideas({ tabs, now }) {
  const ids = tabs.map((t) => t.id);
  const [tab, setTab] = useState(() => startTab(ids, now));
  if (!tabs.length) return null;
  const cur = ids.includes(tab) ? tab : ids[0];
  const pick = (id) => {
    setTab(id);
    try {
      window.localStorage.setItem(KEY, id);
    } catch (_) {
      /* private mode: the choice lasts for this visit */
    }
  };
  const onKey = (e) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = ids[(ids.indexOf(cur) + step + ids.length) % ids.length];
    pick(next);
    const el = e.currentTarget.querySelector(`[data-tab="${next}"]`);
    if (el) el.focus();
  };
  return (
    <section className="idt" aria-labelledby="idt-h">
      <header className="idt-head">
        <h2 id="idt-h">Ideas for today</h2>
        {tabs.length > 1 && (
          <div className="idt-tabs" role="tablist" aria-label="Today’s ideas" onKeyDown={onKey}>
            {tabs.map((t) => (
              <button key={t.id} type="button" role="tab" id={`idt-t-${t.id}`} data-tab={t.id} aria-selected={t.id === cur} aria-controls={`idt-p-${t.id}`} tabIndex={t.id === cur ? 0 : -1} onClick={() => pick(t.id)} data-tip={t.tip}>
                {t.label}
              </button>
            ))}
          </div>
        )}
      </header>
      {tabs.map((t) => (
        <div key={t.id} className="idt-panel" role="tabpanel" id={`idt-p-${t.id}`} aria-labelledby={`idt-t-${t.id}`} hidden={t.id !== cur}>
          {t.node}
        </div>
      ))}
    </section>
  );
}

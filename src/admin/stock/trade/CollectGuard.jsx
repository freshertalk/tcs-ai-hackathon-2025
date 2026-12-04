// "Collect your profit" (1 Dec 2026). Since 3 Dec 2026 it never opens by itself and never lies over the charts (the owner:
// "this popup again covering the technical analysis area … make an alert or SOS at an appropriate place"):
//
//   THE ALERT   a small button in the top bar, beside the daily goal. It pulses when something needs you ("Book profit",
//               "Profit slipping", "SOS: stop") and rests once you have looked. It takes no room from any analysis.
//   THE CARD    opens under that button only when you press it: today against the day's best, the target and the amount to keep,
//               a line, your own words, "Think it through", and the choices. A press anywhere else, or Esc, closes it.
//
//   Show my positions     opens Positions, where you exit yourself. Nothing is sold for you.
//   I'm done for today    the risk guard refuses NEW orders from this app until tomorrow; exits always go through.
//   Carry on              waits 10 seconds, asks the amount you will stop at, and records the choice for your history.
//
// It never places an order. (The daily goal's own reminders, sound and phone messages are unchanged.)

import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../../api";
import { useLiveGoal } from "./liveBook";
import { LINES, dealLine, dueAgain, reasonOf } from "./collectRules";
import "./collect.css";

const KEY = "vpt.collect.put";
const WAIT_S = 10;
const rs = (x) => `₹${Math.round(Math.abs(Number(x) || 0)).toLocaleString("en-IN")}`;
const signed = (x) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${rs(x)}`;
const clockOf = (ms) => (ms ? new Date(ms).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "");
const dayLabel = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

const readPut = () => {
  try {
    return JSON.parse(window.localStorage.getItem(KEY)) || null;
  } catch (_) {
    return null;
  }
};

const HEAD = {
  collect: ["You are in profit", "It becomes yours when you exit."],
  target: ["Your target is reached", "You set it so you would know when to stop."],
  giveback: ["Your profit is slipping away", "Take what is left before the rest goes too."],
  pledge: ["You reached your own stop", "You promised to stop here."],
  red: ["The green day has turned red", "Stop here. Winning it back is what makes a red day bigger."],
};

// three questions for this moment
const ASK = {
  collect: ["Would you open these positions fresh at today’s price?", "What would make you exit, and has it already happened?", "Is one more trade worth putting this profit at risk?"],
  target: ["Your own plan said to stop at this target.", "What do you expect from one more trade that you do not already have?", "Could you be content to close the screen now?"],
  giveback: ["Where exactly will you exit if it falls further?", "Would you open these positions fresh right now?", "Is hoping for the best back worth the part you still have?"],
  pledge: ["You chose this stop when you were calm. Is anything really different now?", "What does the best you can do from here add?", "Keep the promise you made to yourself."],
  red: ["Would you take this trade if the day were flat?", "A loss is not a reason to trade more. Is this trade in your plan?", "Can you stop now and start fresh tomorrow?"],
};

// the top-bar button's words: short, the amount stands beside it in the daily goal
const ALERT = { collect: "Book profit", target: "Target: book it", giveback: "Profit slipping", pledge: "SOS: your stop", red: "SOS: stop" };

/** Today against the day's best, the amount to keep and the target, on one line. */
function Meter({ g }) {
  const top = Math.max(g.target || 0, g.peak || 0, g.pnl, 1);
  const low = Math.min(0, g.pnl);
  const span = top - low || 1;
  const at = (x) => `${Math.max(0, Math.min(100, ((x - low) / span) * 100))}%`;
  const now = Math.max(low, Math.min(top, g.pnl));
  return (
    <div className="cg-meter" role="img" aria-label={`Today ${signed(g.pnl)}; best ${signed(g.peak)}${g.floor ? `; keep at least ${rs(g.floor)}` : ""}${g.target ? `; target ${rs(g.target)}` : ""}`}>
      <div className="cg-meter__track">
        {g.peak > 0 && <span className="cg-meter__best" style={{ left: at(0), width: `calc(${at(g.peak)} - ${at(0)})` }} />}
        <span className={`cg-meter__now ${g.pnl < 0 ? "is-loss" : ""}`} style={g.pnl >= 0 ? { left: at(0), width: `calc(${at(now)} - ${at(0)})` } : { left: at(now), width: `calc(${at(0)} - ${at(now)})` }} />
        <i className="cg-meter__zero" style={{ left: at(0) }} />
        {g.floor > 0 && <i className="cg-meter__floor" style={{ left: at(g.floor) }} />}
        {g.target > 0 && <i className="cg-meter__target" style={{ left: at(g.target) }} />}
      </div>
      <div className="cg-meter__key">
        <span>0</span>
        {g.floor > 0 && <span className="is-floor">keep {rs(g.floor)}</span>}
        {g.target > 0 && <span className="is-target">target {rs(g.target)}</span>}
      </div>
    </div>
  );
}

export default function CollectGuard({ goal: given, onPositions, onHistory, onChanged }) {
  const goal = useLiveGoal(given);
  const [put, setPut] = useState(readPut);
  const [open, setOpen] = useState(null); // the reason on the card; null: folded
  const [step, setStep] = useState("ask");
  const [pledge, setPledge] = useState("");
  const [wait, setWait] = useState(WAIT_S);
  const [past, setPast] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const line = useRef(LINES[0]);
  const reason = reasonOf(goal);
  const [slot, setSlot] = useState(null); // the top bar's place for the button
  const [top, setTop] = useState(56);
  const button = useRef(null);
  const card = useRef(null);

  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 5000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    const el = document.getElementById("cg-slot");
    if (el !== slot) setSlot(el);
  }, [tick, reason, slot]);

  // the card follows the situation while you have it open; it never opens by itself
  useEffect(() => {
    if (step === "done" || !open) return;
    if (!reason) setOpen(null);
    else if (reason !== open) {
      setOpen(reason);
      setStep("ask");
    }
  }, [open, reason, step]);

  useEffect(() => {
    if (!open || past) return undefined;
    let live = true;
    api("/api/admin/trading/greendays")
      .then((d) => live && d && d.summary && setPast(d))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [open, past]);

  useEffect(() => {
    if (step !== "carry" || wait <= 0) return undefined;
    const id = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(id);
  }, [step, wait]);

  /** Looked at: the button rests for `minutes`, or until the situation changes. */
  const seen = useCallback(
    (why, minutes) => {
      const next = { day: goal.day, reason: why, pnl: goal.pnl, until: Date.now() + minutes * 60000 };
      setPut(next);
      try {
        window.localStorage.setItem(KEY, JSON.stringify(next));
      } catch (_) {
        /* remembered for this visit only */
      }
    },
    [goal]
  );
  const close = useCallback(() => {
    setOpen(null);
    setStep("ask");
  }, []);

  // Esc, or a press anywhere else on the terminal, closes the card (another dialog keeps its own Esc)
  useEffect(() => {
    if (!open) return undefined;
    const key = (e) => {
      if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector('[role="dialog"], [role="alertdialog"]')) close();
    };
    const press = (e) => {
      if ((card.current && card.current.contains(e.target)) || (button.current && button.current.contains(e.target))) return;
      close();
    };
    document.addEventListener("keydown", key);
    document.addEventListener("pointerdown", press);
    return () => {
      document.removeEventListener("keydown", key);
      document.removeEventListener("pointerdown", press);
    };
  }, [open, close]);

  if (!goal || (!open && !reason)) return null;
  const green = goal.pnl > 0;
  const shownReason = open || reason;
  const due = !open && dueAgain(put, goal, shownReason, Date.now());
  const toggle = () => {
    if (open) {
      close();
      return;
    }
    const box = button.current && button.current.getBoundingClientRect();
    if (box) setTop(Math.max(8, Math.round(box.bottom) + 8));
    // dealt from a shuffled deck kept in this browser: no sentence repeats until all have been shown (phase 4, F18)
    let deck = [];
    try {
      deck = JSON.parse(localStorage.getItem("vpt.collect.deck") || "[]");
    } catch (_) {
      deck = [];
    }
    const dealt = dealLine(deck);
    line.current = dealt.line;
    try {
      localStorage.setItem("vpt.collect.deck", JSON.stringify(dealt.deck));
    } catch (_) {
      /* storage blocked: a fresh deck next time */
    }
    setError("");
    setStep("ask");
    setOpen(shownReason);
    seen(shownReason, (goal.config && goal.config.repeatMin) || 10);
  };
  const alert = (
    <button ref={button} type="button" className={`cg-alert cg-alert--${shownReason}${due ? " is-due" : ""}`} aria-expanded={Boolean(open)} aria-label={`${ALERT[shownReason]}: today ${signed(goal.pnl)}. ${open ? "Close" : "Open"} the reminder.`} data-tip={`${HEAD[shownReason][0]}. ${HEAD[shownReason][1]} Press to think it through; nothing covers your charts unless you open it.`} onClick={toggle}>
      <i aria-hidden="true" />
      <span>{ALERT[shownReason]}</span>
    </button>
  );
  const where = slot ? createPortal(alert, slot) : alert;
  if (!open) return where;

  const repeat = (goal.config && goal.config.repeatMin) || 10;
  const note = goal.config && goal.config.note;
  const s = past && past.summary;
  const lost = s ? s.red + s.half : 0;
  const examples = past ? past.days.filter((d) => d.kind === "red").slice(0, 3) : [];
  const gone = Math.max(0, goal.peak - goal.pnl);
  const goneShare = goal.peak > 0 ? Math.round((gone / goal.peak) * 100) : 0;
  const nowClock = new Date().toLocaleTimeString("en-IN", { hour12: false, hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });

  const send = async (body, then) => {
    setBusy(true);
    setError("");
    try {
      await api("/api/admin/trading/collect", { method: "POST", body });
      then();
      if (onChanged) onChanged();
    } catch (e) {
      setError(e.message);
    }
    setBusy(false);
  };
  const toCarry = () => {
    setPledge(green ? String(Math.max(0, Math.floor((goal.pnl * 0.7) / 100) * 100)) : "");
    setWait(WAIT_S);
    setStep("carry");
  };
  const floor = Number(pledge);
  const floorOk = !green || (floor > 0 && floor < goal.pnl);

  const panel = (
    <aside ref={card} className={`cg cg--${open}`} style={{ "--cg-top": `${top}px` }} aria-labelledby="cg-title" aria-live="polite">
      <header className="cg__head">
        <div>
          <h2 id="cg-title">{HEAD[open][0]}</h2>
          <p>{HEAD[open][1]}</p>
        </div>
        <button type="button" className="cg__fold" onClick={close} aria-label="Close this reminder" data-tip="Close (Esc). The button stays in the top bar.">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3.5 6.5l4.5 4.5 4.5-4.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </header>

      <div className="cg__body">
        <div className="cg__now">
          <div>
            <span>Today now</span>
            <b className={green ? "is-up" : goal.pnl < 0 ? "is-down" : ""}>{signed(goal.pnl)}</b>
          </div>
          {goal.peak > 0 && (
            <div className="cg__best">
              <span>
                Best {signed(goal.peak)}
                {goal.peakAt ? ` at ${clockOf(goal.peakAt)}` : ""}
              </span>
              {gone > 0 && (
                <small>
                  {rs(gone)} gone · {100 - goneShare}% of the best left
                </small>
              )}
            </div>
          )}
        </div>
        <Meter g={goal} />

        {step === "done" ? (
          <div className="cg__done-msg" role="status">
            <p>
              <b>Well done.</b> New orders from this app are locked until tomorrow. {goal.open > 0 ? "You still have open positions: exit them to collect the profit. Exits always go through." : "Walk away from the screen."}
            </p>
            <p className="cg__small">This lock cannot stop orders placed in Zerodha’s own app. Close it too.</p>
            <div className="cg__acts">
              <button type="button" className="cg__go" onClick={() => onPositions && onPositions()}>
                {goal.open > 0 ? "Show my positions to exit" : "See my day"}
              </button>
              <button type="button" className="cg__quiet" onClick={close}>
                Close
              </button>
            </div>
          </div>
        ) : (
          <>
            <blockquote className="cg__line">
              {line.current}
              {note ? (
                <small>
                  <span>You told yourself</span> “{note}”
                </small>
              ) : null}
            </blockquote>

            {/* what to think with, folded until you want it so the card stays small */}
            <details className="cg__past">
              <summary>
                Think it through
                {s && s.green > 0 ? (
                  <>
                    {" "}
                    · <b>{lost}</b> of <b>{s.green}</b> green days kept under half
                  </>
                ) : null}
              </summary>
              {s && s.usualPeakClock && (
                <p className="cg__hint">
                  On days you gave it back, your best usually came by <b>{s.usualPeakClock}</b>. It is {nowClock} now.
                </p>
              )}
              <h3>Before the next trade, ask yourself</h3>
              <ul>
                {ASK[open].map((q) => (
                  <li key={q}>{q}</li>
                ))}
              </ul>
              {s && s.green > 0 && (
                <>
                  <h3>Your own record</h3>
                  <p>
                    At their best your green days added up to <b>{signed(s.atPeaks)}</b>; they ended at <b>{signed(s.ended)}</b>. {s.red} ended at zero or in loss.
                  </p>
                  {s.afterBest.trades > 0 && s.afterBest.net < 0 && (
                    <p>
                      The {s.afterBest.trades} trades closed after the best moment on those days lost <b>{rs(s.afterBest.net)}</b>.
                    </p>
                  )}
                  {past.carriedOn.times > 0 && (
                    <p>
                      You carried on <b>{past.carriedOn.times}</b> time{past.carriedOn.times === 1 ? "" : "s"} when asked; the day ended lower <b>{past.carriedOn.endedLower}</b> of them.
                    </p>
                  )}
                  {examples.length > 0 && (
                    <ul>
                      {examples.map((d) => (
                        <li key={d.date}>
                          {dayLabel(d.date)}: was <b className="is-up">{signed(d.peak)}</b>, ended <b className="is-down">{signed(d.final)}</b>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </details>

            {error && (
              <p className="cg__error" role="alert">
                {error}
              </p>
            )}
            {step === "ask" ? (
              <div className="cg__acts">
                <button type="button" className="cg__go" onClick={() => { close(); if (onPositions) onPositions(); }}>
                  {goal.open > 0 ? "Show my positions to exit" : "Show my day"}
                </button>
                <div className="cg__row">
                  <button type="button" className="cg__done" disabled={busy} onClick={() => send({ choice: "done" }, () => setStep("done"))}>
                    I’m done for today
                  </button>
                  <button type="button" className="cg__quiet" onClick={toCarry}>
                    Carry on…
                  </button>
                </div>
              </div>
            ) : (
              <div className="cg__carry">
                {green ? (
                  <label>
                    <span>I will exit everything if today’s profit falls to (₹)</span>
                    <input type="number" inputMode="numeric" min="1" max={goal.pnl} value={pledge} onChange={(e) => setPledge(e.target.value)} />
                  </label>
                ) : (
                  <p>The day is not in profit. Every new trade now risks your capital.</p>
                )}
                {green && !floorOk && <p className="cg__error">Give an amount above zero and below {rs(goal.pnl)}.</p>}
                <div className="cg__row">
                  <button type="button" className="cg__go" onClick={() => setStep("ask")}>
                    Go back
                  </button>
                  <button type="button" className="cg__quiet" disabled={busy || wait > 0 || !floorOk} onClick={() => send({ choice: "continue", pledge: green ? floor : 0 }, close)}>
                    {wait > 0 ? `Think for ${wait} s` : "I accept the risk"}
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      <footer className="cg__foot">
        {onHistory && (
          <button type="button" onClick={() => { close(); onHistory(); }}>
            Every green day
          </button>
        )}
        {step !== "done" && (
          <button type="button" onClick={() => { seen(open, repeat); close(); }}>
            Quiet for {repeat} min
          </button>
        )}
        <span>Nothing is bought or sold for you.</span>
      </footer>
    </aside>
  );
  const root = slot && slot.closest(".adm");
  return (
    <>
      {where}
      {root ? createPortal(panel, root) : panel}
    </>
  );
}

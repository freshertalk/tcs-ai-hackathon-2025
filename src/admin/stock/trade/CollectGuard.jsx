// "Collect your profit" (1 Dec 2026; made non-blocking on 2 Dec 2026, the owner: "don't block my trading terminal … help me think and
// take decisions … more informative and elegant, softer and smoother"). A calm card docked at the side of the screen, above the
// positions bar: the terminal stays fully usable under and around it, nothing is dimmed, no focus is taken, and Esc only folds it.
// It can fold to a small pill that keeps the day's number in view, and it comes back by itself when the situation changes.
//
// What it gives you to think with: today's profit against the day's best, the target and the amount to keep, how much has gone and
// what share of the best is left, when your best usually arrives, three questions for this very moment, and your own record of
// green days in one line (the days behind it a press away).
//
//   Show my positions     opens Positions, where you exit yourself. Nothing is sold for you.
//   I'm done for today    the risk guard refuses NEW orders from this app until tomorrow; exits always go through.
//   Carry on              waits 10 seconds, asks the amount you will stop at, and records the choice for your history.
//
// It never places an order.

import React, { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { useLiveGoal } from "./liveBook";
import { LINES, dueAgain, reasonOf } from "./collectRules";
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

  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 5000);
    return () => clearInterval(id);
  }, []);

  // the card comes up when it is due; it never takes the focus and nothing under it is blocked
  useEffect(() => {
    if (step === "done") return; // the day is over: the closing words stay until you fold them
    if (!reason) {
      if (open) setOpen(null);
      return;
    }
    if (open && reason !== open) {
      setOpen(reason);
      setStep("ask");
      return;
    }
    if (!open && dueAgain(put, goal, reason, Date.now())) {
      line.current = LINES[Math.floor(Math.random() * LINES.length)];
      setStep("ask");
      setError("");
      setOpen(reason);
    }
  }, [open, reason, step, put, goal, tick]);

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

  // Esc folds the card (only while it is on screen; it never closes anything else)
  useEffect(() => {
    if (!open) return undefined;
    const on = (e) => {
      if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector('[role="dialog"], [role="alertdialog"]')) fold(2);
    };
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  /** Fold to the pill for `minutes`; hide = not even the pill until it is due again. */
  const fold = useCallback(
    (minutes, hide = false) => {
      const next = { day: goal.day, reason: open || reason, pnl: goal.pnl, until: Date.now() + minutes * 60000, hide };
      setPut(next);
      try {
        window.localStorage.setItem(KEY, JSON.stringify(next));
      } catch (_) {
        /* remembered for this visit only */
      }
      setOpen(null);
    },
    [goal, open, reason]
  );

  if (!goal || (!open && !reason)) return null;
  const green = goal.pnl > 0;
  const shownReason = open || reason;

  // folded: a small pill that keeps the day's number in view and opens the card on a press
  if (!open) {
    if (put && put.hide) return null;
    return (
      <button type="button" className={`cg-pill cg-pill--${shownReason}`} onClick={() => setOpen(shownReason)} aria-label={`${HEAD[shownReason][0]}: today ${signed(goal.pnl)}. Open the reminder.`}>
        <i aria-hidden="true" />
        <b>{signed(goal.pnl)}</b>
        {goal.peak - goal.pnl > 0 && <span>{rs(goal.peak - goal.pnl)} gone</span>}
        <em>Think</em>
      </button>
    );
  }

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

  return (
    <aside className={`cg cg--${open}`} aria-labelledby="cg-title" aria-live="polite">
      <header className="cg__head">
        <div>
          <h2 id="cg-title">{HEAD[open][0]}</h2>
          <p>{HEAD[open][1]}</p>
        </div>
        <button type="button" className="cg__fold" onClick={() => fold(2)} aria-label="Fold this reminder to a small pill" data-tip="Fold to a small pill (Esc). It stays in view and returns if things change.">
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
              <button type="button" className="cg__quiet" onClick={() => setOpen(null) || setStep("ask")}>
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
                <button type="button" className="cg__go" onClick={() => { fold(3); if (onPositions) onPositions(); }}>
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
                  <button type="button" className="cg__quiet" disabled={busy || wait > 0 || !floorOk} onClick={() => send({ choice: "continue", pledge: green ? floor : 0 }, () => fold(repeat))}>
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
          <button type="button" onClick={() => { fold(3); onHistory(); }}>
            Every green day
          </button>
        )}
        {step !== "done" && (
          <button type="button" onClick={() => fold(repeat, true)}>
            Remind me in {repeat} min
          </button>
        )}
        <span>Nothing is bought or sold for you.</span>
      </footer>
    </aside>
  );
}

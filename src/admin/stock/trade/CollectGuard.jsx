// "Collect your profit" (1 Dec 2026, the owner: "my green days turn red most often … ask me to exit and collect those
// profits"). A full question in the middle of the screen, not a note that closes itself. It shows today's profit, your own
// record of green days, your own words to yourself and one line, and asks: exit now, or carry on with a floor you promise.
//
//   Show my positions     opens Positions, where you exit yourself. Nothing is sold for you.
//   I'm done for today    the risk guard refuses NEW orders from this app until tomorrow; exits always go through.
//   Carry on              waits 10 seconds, asks the amount you will stop at, and records the choice for your history.
//
// It waits while another dialog (an order ticket, a confirmation) is open. It never places an order.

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
  collect: ["Collect your profit", "You are in profit. It becomes yours when you exit."],
  target: ["Target reached. Collect it.", "You set this target so you would know when to stop."],
  giveback: ["Your profit is slipping away", "Take what is left before the rest goes too."],
  pledge: ["You reached your own stop", "You said you would stop here. Keep your word to yourself."],
  red: ["Your green day has turned red", "Stop here. Trying to win it back is what makes a red day bigger."],
};

export default function CollectGuard({ goal: given, onPositions, onHistory, onChanged }) {
  const goal = useLiveGoal(given);
  const [put, setPut] = useState(readPut);
  const [open, setOpen] = useState(null); // the reason on screen
  const [step, setStep] = useState("ask");
  const [pledge, setPledge] = useState("");
  const [wait, setWait] = useState(WAIT_S);
  const [past, setPast] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const first = useRef(null);
  const box = useRef(null);
  const line = useRef(LINES[0]);
  const reason = reasonOf(goal);

  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 5000);
    return () => clearInterval(id);
  }, []);

  // ask when it is due, and only when no other dialog is in the way
  useEffect(() => {
    if (open) {
      if (step === "done") return; // the day is over: the closing words stay until you close them
      if (!reason) setOpen(null);
      else if (reason !== open) {
        setOpen(reason);
        setStep("ask");
      }
      return;
    }
    if (!reason || !dueAgain(put, goal, reason, Date.now())) return;
    if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
    line.current = LINES[Math.floor(Math.random() * LINES.length)];
    setStep("ask");
    setError("");
    setOpen(reason);
  }, [open, reason, step, put, goal, tick]);

  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    api("/api/admin/trading/greendays")
      .then((d) => live && d && d.summary && setPast(d))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [Boolean(open)]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (open && first.current) first.current.focus();
  }, [open, step]);

  useEffect(() => {
    if (step !== "carry" || wait <= 0) return undefined;
    const id = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(id);
  }, [step, wait]);

  const aside = useCallback(
    (minutes) => {
      const next = { day: goal.day, reason: open, pnl: goal.pnl, until: Date.now() + minutes * 60000 };
      setPut(next);
      try {
        window.localStorage.setItem(KEY, JSON.stringify(next));
      } catch (_) {
        /* remembered for this visit only */
      }
      setOpen(null);
    },
    [goal, open]
  );

  if (!open || !goal) return null;
  const repeat = (goal.config && goal.config.repeatMin) || 10;
  const note = goal.config && goal.config.note;
  const s = past && past.summary;
  const lost = s ? s.red + s.half : 0;
  const examples = past ? past.days.filter((d) => d.kind === "red").slice(0, 3) : [];
  const green = goal.pnl > 0;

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

  const onKey = (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      aside(2);
    } else if (e.key === "Tab" && box.current) {
      const items = [...box.current.querySelectorAll("button:not(:disabled), input")];
      const i = items.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) {
        e.preventDefault();
        items[items.length - 1].focus();
      } else if (!e.shiftKey && i === items.length - 1) {
        e.preventDefault();
        items[0].focus();
      }
    }
  };

  return (
    <div className="cg-overlay" onKeyDown={onKey}>
      <div ref={box} className={`cg cg--${open}`} role="alertdialog" aria-modal="true" aria-labelledby="cg-title" aria-describedby="cg-sub">
        <header className="cg__head">
          <h2 id="cg-title">{HEAD[open][0]}</h2>
          <p id="cg-sub">{HEAD[open][1]}</p>
        </header>
        <div className="cg__now">
          <span>Today now</span>
          <b className={green ? "is-up" : goal.pnl < 0 ? "is-down" : ""}>{signed(goal.pnl)}</b>
          {goal.peak > 0 && (
            <small>
              Best today {signed(goal.peak)}
              {goal.peakAt ? ` at ${clockOf(goal.peakAt)}` : ""}
              {goal.peak - goal.pnl > 0 ? ` · ${rs(goal.peak - goal.pnl)} already gone` : ""}
            </small>
          )}
        </div>
        <blockquote className="cg__line">{line.current}</blockquote>
        {note && (
          <p className="cg__note">
            <span>You told yourself</span> “{note}”
          </p>
        )}
        {s && s.green > 0 && (
          <section className="cg__past" aria-label="Your own record">
            <h3>Your own record</h3>
            <p>
              You had <b>{s.green}</b> green day{s.green === 1 ? "" : "s"}. On <b>{lost}</b> of them you kept less than half, and <b>{s.red}</b> ended at zero or in loss.
            </p>
            <p>
              At their best those days added up to <b>{signed(s.atPeaks)}</b>. They ended at <b>{signed(s.ended)}</b>.
            </p>
            {s.afterBest.trades > 0 && s.afterBest.net < 0 && (
              <p>
                On days you gave it back, the {s.afterBest.trades} trades closed after the best moment lost <b>{rs(s.afterBest.net)}</b>.
              </p>
            )}
            {past.carriedOn.times > 0 && (
              <p>
                You chose to carry on <b>{past.carriedOn.times}</b> time{past.carriedOn.times === 1 ? "" : "s"}; the day ended lower <b>{past.carriedOn.endedLower}</b> of them.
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
          </section>
        )}
        {error && (
          <p className="cg__error" role="alert">
            {error}
          </p>
        )}
        {step === "ask" ? (
          <div className="cg__acts">
            <button
              ref={first}
              type="button"
              className="cg__go"
              onClick={() => {
                aside(3);
                if (onPositions) onPositions();
              }}
            >
              {goal.open > 0 ? "Show my positions to exit" : "Show my day"}
            </button>
            <button type="button" className="cg__done" disabled={busy} onClick={() => send({ choice: "done" }, () => setStep("done"))}>
              I’m done for today
            </button>
            {step === "ask" && (
              <button type="button" className="cg__quiet" onClick={toCarry}>
                Carry on trading…
              </button>
            )}
          </div>
        ) : step === "carry" ? (
          <div className="cg__carry">
            {green ? (
              <label>
                <span>I will exit everything if today’s profit falls to (₹)</span>
                <input ref={first} type="number" inputMode="numeric" min="1" max={goal.pnl} value={pledge} onChange={(e) => setPledge(e.target.value)} />
              </label>
            ) : (
              <p>The day is not in profit. Every new trade now risks your capital.</p>
            )}
            {green && !floorOk && <p className="cg__error">Give an amount above zero and below {rs(goal.pnl)}.</p>}
            <div className="cg__acts">
              <button type="button" className="cg__go" onClick={() => setStep("ask")}>
                Go back
              </button>
              <button type="button" className="cg__quiet" disabled={busy || wait > 0 || !floorOk} onClick={() => send({ choice: "continue", pledge: green ? floor : 0 }, () => aside(repeat))}>
                {wait > 0 ? `Think for ${wait} s` : "I accept the risk of losing it"}
              </button>
            </div>
          </div>
        ) : null}
        {step === "done" && (
          <div className="cg__carry" role="status">
            <p>
              <b>Well done.</b> New orders from this app are locked until tomorrow. {goal.open > 0 ? "You still have open positions: exit them now to collect the profit. Exits always go through." : "Walk away from the screen."}
            </p>
            <p className="cg__small">This lock cannot stop orders placed in Zerodha’s own app. Close it too.</p>
            <div className="cg__acts">
              <button
                ref={first}
                type="button"
                className="cg__go"
                onClick={() => {
                  setOpen(null);
                  if (onPositions) onPositions();
                }}
              >
                {goal.open > 0 ? "Show my positions to exit" : "Close"}
              </button>
            </div>
          </div>
        )}
        <footer className="cg__foot">
          {onHistory && (
            <button
              type="button"
              onClick={() => {
                aside(3);
                onHistory();
              }}
            >
              See every green day
            </button>
          )}
          {step !== "done" && (
            <button type="button" onClick={() => aside(2)}>
              Ask me again in 2 minutes
            </button>
          )}
          <span>Nothing is bought or sold for you.</span>
        </footer>
      </div>
    </div>
  );
}

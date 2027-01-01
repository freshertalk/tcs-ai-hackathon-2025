// The order ticket: one form for every Buy and Sell on the Stock Report, laid out the way
// Kite's is — side in the header, product, quantity, price, trigger, order type — and a
// second step that states the order in words before anything is sent.
//
// It sends nothing while trading is switched off (the server refuses too). A fresh
// reference goes with each ticket, so a double click or a retry cannot place it twice.
//
// Two things a broker's ticket does not do for you:
//   • the exit plan — a stop, a target and the money you accept losing give the quantity, the
//     rupees at risk and the reward-to-risk ratio before you buy. The stop is not sent with
//     the order: resting before the entry fills it could open a position the other way. Once the
//     entry fills, one press sends it. 30 Dec 2026: with an intraday share entry the stop is the
//     default: a price is filled in, and going without one is a choice made here in words.
//   • the pre-trade check — the margin and the charges by Zerodha's own calculator, what is
//     available, and whether your per-order limits and the risk guard would let it through.

import React, { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../api";
import { inr, isNum, num } from "../analyzer/format";
import { CASH, describe, lostAnswer, newRef, planNumbers, sizeForRisk, ticketProblem } from "./tradeMath";
import { useLivePrices } from "../../live/prices";
import { bookStore } from "./liveBook";

const AUTO_KEY = "vpt.ticket.autostop"; // "0" when the owner would rather press “Place the stop” by hand
const TYPES = [
  { id: "MARKET", label: "Market" },
  { id: "LIMIT", label: "Limit" },
  { id: "SL", label: "SL" },
  { id: "SL-M", label: "SL-M" },
];

export default function OrderTicket({ prefill, enabled, connected, limits, onClose, onPlaced }) {
  const derivative = prefill.exchange && !CASH.has(prefill.exchange);
  const [t, setT] = useState(() => ({
    exchange: prefill.exchange || "NSE",
    symbol: String(prefill.symbol || "").toUpperCase(),
    side: prefill.side === "SELL" ? "SELL" : "BUY",
    product: prefill.product || (derivative ? "NRML" : "MIS"),
    type: prefill.type || (isNum(prefill.price) ? "LIMIT" : "MARKET"),
    quantity: prefill.quantity ? String(prefill.quantity) : "1",
    price: isNum(prefill.price) ? String(prefill.price) : "",
    trigger: isNum(prefill.trigger) ? String(prefill.trigger) : "",
    validity: "DAY",
    variety: "regular",
    protection: "",
  }));
  const given = prefill.plan || null;
  const [plan, setPlan] = useState(() => ({
    stop: given && isNum(given.stop) ? String(given.stop) : "",
    target: given && isNum(given.target) ? String(given.target) : "",
    risk: given && isNum(given.risk) ? String(given.risk) : "",
  }));
  const [planOpen, setPlanOpen] = useState(Boolean(given));
  const [bare, setBare] = useState(false); // "no stop-loss with this entry", chosen by hand
  // 31 Dec 2026: the stop goes to the exchange by itself when the entry fills, unless this is unticked (the choice is remembered)
  const [auto, setAuto] = useState(() => {
    try {
      return window.localStorage.getItem(AUTO_KEY) !== "0";
    } catch (_) {
      return true;
    }
  });
  const chooseAuto = (on) => {
    setAuto(on);
    try {
      window.localStorage.setItem(AUTO_KEY, on ? "1" : "0");
    } catch (_) {
      /* private mode: the choice lasts for this ticket */
    }
  };
  const [offer, setOffer] = useState(null); // the stop the server offers: { price, from, for }
  const [check, setCheck] = useState(null); // the pre-trade check, or null while there is none
  const [ltp, setLtp] = useState(isNum(prefill.ltp) ? prefill.ltp : null);
  const [step, setStep] = useState("edit"); // edit → confirm → sending
  const [error, setError] = useState("");
  const [more, setMore] = useState(false);
  const ref = useRef(newRef());
  const first = useRef(null);
  const set = (k) => (e) => setT((x) => ({ ...x, [k]: e && e.target ? (e.target.type === "checkbox" ? e.target.checked : e.target.value) : e }));

  // the latest price, for the value shown and for the server's limit check
  const priceOf = useRef(t.symbol);
  useEffect(() => {
    if (derivative || !t.symbol) return undefined;
    if (priceOf.current !== t.symbol) setLtp(null); // another symbol typed: never the old one's price beside the new name
    priceOf.current = t.symbol;
    let alive = true;
    api(`/api/admin/market/quotes?symbols=${encodeURIComponent(t.symbol)}`)
      .then((d) => {
        const q = d && d.quotes && d.quotes[t.symbol];
        if (alive && q && isNum(q.last)) setLtp(q.last);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [t.symbol, derivative]);
  // (6 Dec 2026) ...and kept live while the ticket is open: each tick from the shared stream replaces it, so the value shown
  // and the price sent for the server's limit check are never minutes old. Without the stream the read above stands.
  const { prices: livePx } = useLivePrices(derivative || !t.symbol ? [] : [t.symbol], !derivative && Boolean(t.symbol));
  const tick = t.symbol ? livePx[t.symbol] : null;
  const tickLast = tick && isNum(tick.last) && tick.last > 0 ? tick.last : null;
  useEffect(() => {
    if (tickLast !== null) setLtp(tickLast);
  }, [tickLast]);

  // once, when the ticket opens: a re-render of the page behind it must not pull the cursor out of the price being typed
  useEffect(() => {
    if (first.current) first.current.focus();
  }, []);
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  // The price step of the fields. A browser refuses to submit a number that is off a field's step, silently for anyone
  // not looking at that field — so the step must be the stock's own: the opener's (Zerodha's tick size, as the trade plan
  // gives it), else 5 paise, or 1 paisa when the stock's own prices show it trades in paise (27 Dec 2026: a plan's risk of
  // ₹779 was refused by a "Risk ₹" field that took hundreds only, and a 1-paisa stock's plan would have been refused too)
  const offGrid = (x) => Number(x) > 0 && Math.abs(Math.round(Number(x) / 0.05) * 0.05 - Number(x)) > 1e-6;
  const tickStep = isNum(prefill.tick) && prefill.tick > 0 ? prefill.tick : [prefill.price, ltp, given && given.stop, given && given.target].some(offGrid) ? 0.01 : 0.05;

  const problem = ticketProblem(t);
  // what the order would trade near: its own price, a stop-market order's trigger (never the last price: the risk to the stop
  // is measured from where it fills), else the last price
  const px = t.type === "LIMIT" || t.type === "SL" ? Number(t.price) : t.type === "SL-M" ? Number(t.trigger) || null : ltp;
  const value = isNum(px) && Number(t.quantity) > 0 ? px * Number(t.quantity) : null;
  const overLimit = limits && ((value && value > limits.maxValue) || Number(t.quantity) > limits.maxQty);
  const blocked = !enabled ? "Trading is switched OFF. Turn it on under Controls on the home page to place orders." : !connected ? "Zerodha is not connected. Log in to Kite on the Trading desk." : "";
  const words = useMemo(() => describe(t), [t]);
  // an intraday share order that opens or adds: its exit plan is always open, and needs a stop or the choice to go without
  // (a way out is known at once from the live book, and never asked for a stop; the server's check says it again)
  const held = ((bookStore.get() || {}).positions || []).find((p) => p.symbol === t.symbol && p.exchange === t.exchange && p.product === t.product);
  // 31 Dec 2026: a ticket opened to close a position says so to the server: it is refused when it would close more than is held, and
  // withdrawn when the position is closed another way. Sent as an ordinary order it could open one the other way when it fired.
  const closes = Boolean(prefill.closes) && t.side === prefill.side && t.symbol === prefill.symbol && t.product === (prefill.product || "MIS") && t.exchange === (prefill.exchange || "NSE");
  const closing = check ? check.reduces : Boolean(held && (held.quantity > 0) === (t.side === "SELL") && Math.abs(held.quantity) >= Number(t.quantity) && held.quantity !== 0);
  const entering = t.product === "MIS" && CASH.has(t.exchange) && !closes && !closing;
  // 1 Jan 2027: the stop goes by itself with an NSE order of today only: an after-market entry fills on another day, and BSE takes no
  // stop-market order
  const canAuto = entering && t.exchange === "NSE" && t.variety !== "amo";
  const planning = entering ? !bare : planOpen;
  const pn = planning ? planNumbers({ side: t.side, entry: px, stop: plan.stop, target: plan.target, quantity: t.quantity }) : null;
  const sized = planning ? sizeForRisk(plan.risk, px, plan.stop) : 0;
  const planOut = planning && Number(plan.stop) > 0 && pn && !pn.problem ? { stop: Number(plan.stop), target: Number(plan.target) > 0 ? Number(plan.target) : null } : null;

  // 27 Dec 2026: the stop named in the exit plan goes with the check and with the order. It is not an order: the Loss Shield
  // measures what the trade can lose at it, and the Exit Guard asks to close when the price reaches it.
  const planStop = planOut ? planOut.stop : null;
  const noStop = entering && !bare && !planStop && !problem ? (pn && pn.problem) || "Name your stop-loss price, or choose to enter without one." : "";
  // the pre-trade check, a moment after the ticket stops changing
  const checkBody = useMemo(() => {
    if (problem || !connected) return null;
    const b = { exchange: t.exchange, symbol: t.symbol, side: t.side, product: t.product, type: t.type, quantity: Number(t.quantity), validity: t.validity, variety: t.variety };
    if (t.type === "LIMIT" || t.type === "SL") b.price = t.price;
    if (t.type === "SL" || t.type === "SL-M") b.trigger = t.trigger;
    if (t.protection !== "") b.protection = t.protection;
    if (planStop) b.stop = planStop;
    return b;
  }, [problem, connected, t, planStop]);
  const offerFor = [t.exchange, t.symbol, t.side, t.type, t.price, t.trigger].join("|");
  const ltpNow = useRef(ltp);
  ltpNow.current = ltp;
  useEffect(() => {
    if (!checkBody) {
      setCheck(null);
      return undefined;
    }
    let alive = true;
    const id = setTimeout(() => {
      api("/api/admin/trading/preview", { method: "POST", body: { ...checkBody, refPrice: ltpNow.current || undefined } })
        .then((d) => {
          if (!alive) return;
          setCheck(d);
          if (d && d.stopHint) setOffer({ ...d.stopHint, for: offerFor });
        })
        .catch(() => alive && setCheck(null));
    }, 350);
    return () => {
      alive = false;
      clearTimeout(id);
    };
  }, [checkBody, offerFor]);
  // the offered stop fills the empty field, and follows the side and the price of the order until the field is typed in.
  // 1 Jan 2027: never while the field is being typed in: cleared to write another price, it was filled again under the finger
  const filled = useRef(null);
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    if (typing || !offer || offer.for !== offerFor || (filled.current && filled.current.for === offer.for)) return;
    setPlan((p) => {
      if (p.stop !== "" && !(filled.current && filled.current.text === p.stop)) return p;
      filled.current = { for: offer.for, text: String(offer.price) };
      return { ...p, stop: String(offer.price) };
    });
  }, [offer, offerFor, typing]);
  const nudges = (check && check.nudges) || [];
  const failed = check ? check.checks.filter((c) => !c.ok && c.id !== "switch") : [];
  // 27 Dec 2026: the Loss Shield's verdict when it ALLOWS the order, in the server's own words: what it could lose at the
  // stop, of what one trade may lose. (A refusal is among the failed checks above, with the size that fits.)
  // 30 Dec 2026: the server puts a price on the stock's own step before it is sent; when that moves it, say so before the press
  const stepNote = check ? check.checks.find((c) => c.id === "step") : null;
  const shielded = check && check.shield && check.shield.ok && check.shield.risk ? check.checks.find((c) => c.id === "shield") : null;

  const send = async () => {
    setStep("sending");
    setError("");
    try {
      const body = { ...t, quantity: Number(t.quantity), confirm: true, clientRef: ref.current, refPrice: ltp || undefined };
      if (!(t.type === "LIMIT" || t.type === "SL")) delete body.price;
      if (!(t.type === "SL" || t.type === "SL-M")) delete body.trigger;
      if (body.protection === "") delete body.protection;
      if (closes) body.reduceOnly = true;
      if (planStop) body.stop = planStop;
      const byItself = Boolean(planStop && canAuto && auto);
      if (byItself) body.autoStop = true; // this press approves the stop too: the server sends it when the entry fills
      const r = await api("/api/admin/trading/orders", { method: "POST", body });
      onPlaced(r, t, planOut && byItself ? { ...planOut, auto: true } : planOut);
    } catch (e) {
      if (lostAnswer(e)) {
        // no answer, or an unclear one: the order may be at the exchange. It is not offered for sending again until its
        // absence from the order book has been checked (28 Dec 2026)
        setError(e.message);
        setStep("unknown");
        return;
      }
      // a refused order may be corrected and sent again: it gets a new reference
      ref.current = newRef();
      setError(e.message);
      setStep("edit");
    }
  };

  return (
    <div className="tr-modal" role="dialog" aria-modal="true" aria-label={`${t.side === "BUY" ? "Buy" : "Sell"} ${t.symbol}`} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className={`tr-ticket tr-ticket--${t.side.toLowerCase()}`}
        onSubmit={(e) => {
          e.preventDefault();
          if (step === "edit" && !problem && !blocked && !noStop) setStep("confirm");
        }}
      >
        <header className="tr-ticket__head">
          <div>
            <h3>
              {t.side === "BUY" ? "Buy" : "Sell"} {t.symbol || "—"} <small>{t.exchange}</small>
            </h3>
            <p>
              {derivative ? (
                t.exchange
              ) : (
                <span className="tr-ticket__ex" role="radiogroup" aria-label="Exchange">
                  {["NSE", "BSE"].map((x) => (
                    <label key={x}>
                      <input type="radio" name="tr-ex" checked={t.exchange === x} onChange={() => setT((y) => ({ ...y, exchange: x }))} /> {x}
                    </label>
                  ))}
                </span>
              )}
              {isNum(ltp) && <span className="tr-ticket__ltp"> · LTP {inr(ltp)}</span>}
            </p>
          </div>
          <button
            type="button"
            className="tr-side"
            role="switch"
            aria-checked={t.side === "SELL"}
            aria-label="Buy or sell"
            onClick={() => setT((x) => ({ ...x, side: x.side === "BUY" ? "SELL" : "BUY" }))}
            data-tip="Switch between buying and selling this instrument."
          >
            <i aria-hidden="true" />
          </button>
        </header>

        {step === "unknown" ? (
          <div className="tr-ticket__body tr-confirm">
            <p className="tr-confirm__what">Not known whether this order reached Zerodha.</p>
            <p className="tr-note is-bad" role="alert">
              {error}
            </p>
            <p className="tr-note is-warn">Look for it in the Orders tab, or in Kite, before sending it again: a second press could place it twice.</p>
          </div>
        ) : step !== "confirm" ? (
          <div className="tr-ticket__body">
            {prefill.note && <p className="tr-plan__src">{prefill.note}</p>}
            {!prefill.symbol && (
              <label className="tr-field tr-field--wide">
                <span>Symbol</span>
                <input ref={first} value={t.symbol} onChange={(e) => setT((x) => ({ ...x, symbol: e.target.value.toUpperCase().trim() }))} placeholder="e.g. INFY" autoComplete="off" />
              </label>
            )}
            <div className="tr-row" role="radiogroup" aria-label="Product">
              {(derivative ? [["MIS", "Intraday", "MIS"], ["NRML", "Overnight", "NRML"]] : [["MIS", "Intraday", "MIS"], ["CNC", "Longterm", "CNC"]]).map(([id, label, code]) => (
                <label key={id} className="tr-radio">
                  <input type="radio" name="tr-product" checked={t.product === id} onChange={() => setT((x) => ({ ...x, product: id }))} />
                  {label} <small>{code}</small>
                </label>
              ))}
            </div>
            <div className="tr-grid">
              <label className="tr-field">
                <span>Qty.</span>
                <input ref={prefill.symbol ? first : null} type="number" inputMode="numeric" min="1" step="1" value={t.quantity} onChange={set("quantity")} />
              </label>
              <label className="tr-field">
                <span>Price</span>
                <input type="number" inputMode="decimal" min="0" step={tickStep} value={t.type === "MARKET" || t.type === "SL-M" ? "" : t.price} placeholder={t.type === "MARKET" || t.type === "SL-M" ? "Market" : ""} disabled={t.type === "MARKET" || t.type === "SL-M"} onChange={set("price")} />
              </label>
              <label className="tr-field">
                <span>Trigger price</span>
                <input type="number" inputMode="decimal" min="0" step={tickStep} value={t.type === "SL" || t.type === "SL-M" ? t.trigger : ""} disabled={!(t.type === "SL" || t.type === "SL-M")} onChange={set("trigger")} />
              </label>
            </div>
            <div className="tr-row" role="radiogroup" aria-label="Order type">
              {TYPES.map((x) => (
                <label key={x.id} className="tr-radio">
                  <input type="radio" name="tr-type" checked={t.type === x.id} onChange={() => setT((y) => ({ ...y, type: x.id }))} />
                  {x.label}
                </label>
              ))}
            </div>

            <button type="button" className="tr-more" aria-expanded={more} onClick={() => setMore((m) => !m)}>
              {more ? "Fewer options" : "More options"}
            </button>
            {more && (
              <div className="tr-grid tr-grid--more">
                <label className="tr-field">
                  <span>Validity</span>
                  <select value={t.validity} onChange={set("validity")}>
                    <option value="DAY">Day</option>
                    <option value="IOC">Immediate or cancel</option>
                  </select>
                </label>
                <label className="tr-field">
                  <span>Market protection %</span>
                  <input type="number" step="0.5" placeholder="Auto" value={t.protection} disabled={!(t.type === "MARKET" || t.type === "SL-M")} onChange={set("protection")} />
                </label>
                <label className="tr-check">
                  <input type="checkbox" checked={t.variety === "amo"} onChange={(e) => setT((x) => ({ ...x, variety: e.target.checked ? "amo" : "regular" }))} /> After-market order (AMO)
                </label>
              </div>
            )}

            {entering ? (
              <div className="tr-row" role="radiogroup" aria-label="Stop-loss">
                {[[false, "With a stop-loss", "The usual choice. When the entry fills, the stop-loss order goes to Zerodha: by itself, or with one press if you untick that below."], [true, "Without one", "Nothing at the exchange then limits what this trade can lose."]].map(([v, label, tip]) => (
                  <label key={label} className="tr-radio" data-tip={tip}>
                    <input type="radio" name="tr-stop" checked={bare === v} onChange={() => setBare(v)} />
                    {label}
                  </label>
                ))}
              </div>
            ) : (
              <button type="button" className="tr-more" aria-expanded={planOpen} onClick={() => setPlanOpen((p) => !p)} data-tip="Decide the exit before the entry: a stop, a target, and the money you accept losing. The ticket then shows the rupees at risk, the reward-to-risk ratio and the quantity that fits your risk.">
                {planOpen ? "Hide the exit plan" : "Plan the exit: stop, target, size by risk"}
              </button>
            )}
            {entering && bare && <p className="tr-note is-warn">No stop-loss goes with this entry: nothing at the exchange limits the loss until you place one.</p>}
            {planning && (
              <div className="tr-plan">
                {given && given.source && <p className="tr-plan__src">{given.source}</p>}
                {offer && filled.current && plan.stop === filled.current.text && <p className="tr-plan__src">Stop filled in: {offer.from}. Put your own level when you have one.</p>}
                <div className="tr-grid">
                  <label className="tr-field">
                    <span>Stop</span>
                    <input type="number" inputMode="decimal" min="0" step={tickStep} value={plan.stop} onFocus={() => setTyping(true)} onBlur={() => setTyping(false)} onChange={(e) => setPlan((p) => ({ ...p, stop: e.target.value }))} />
                  </label>
                  <label className="tr-field">
                    <span>Target</span>
                    <input type="number" inputMode="decimal" min="0" step={tickStep} value={plan.target} onChange={(e) => setPlan((p) => ({ ...p, target: e.target.value }))} />
                  </label>
                  <label className="tr-field">
                    <span>Risk ₹</span>
                    <input type="number" inputMode="numeric" min="0" step="any" value={plan.risk} onChange={(e) => setPlan((p) => ({ ...p, risk: e.target.value }))} />
                  </label>
                </div>
                <div className="tr-plan__sum">
                  {pn && pn.risk !== null ? (
                    <span>
                      If stopped <b className="is-down">−{inr(pn.risk)}</b>
                    </span>
                  ) : (
                    <span>{isNum(px) ? "Enter a stop to see the money at risk." : "Waiting for a price."}</span>
                  )}
                  {pn && pn.reward !== null && (
                    <span>
                      At the target <b className="is-up">+{inr(pn.reward)}</b>
                    </span>
                  )}
                  {pn && pn.rr !== null && (
                    <span data-tip="How many rupees the target would make for each rupee the stop would lose.">
                      Reward : risk <b>{pn.rr.toFixed(2)}</b>
                    </span>
                  )}
                  {sized > 0 && String(sized) !== String(t.quantity) && (
                    <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => setT((x) => ({ ...x, quantity: String(sized) }))} data-tip="Set the quantity so that being stopped out loses about the risk you entered: the risk divided by the distance from the entry to the stop.">
                      Use {num(sized, 0)} shares for {inr(Number(plan.risk), 0)}
                    </button>
                  )}
                </div>
                {pn && pn.problem && <p className="tr-note is-warn">{pn.problem}</p>}
                {canAuto && (
                  <label className="tr-check" data-tip="Ticked: the moment this entry fills, the server sends your stop to Zerodha as a stop-market order for the shares that filled. This press approves both. If it cannot be placed you are told at once and “Place the stop” sends it. Unticked: the stop waits for your own press after the fill.">
                    <input type="checkbox" checked={auto} onChange={(e) => chooseAuto(e.target.checked)} /> Place this stop at the exchange as soon as the entry fills
                  </label>
                )}
                <p className="vd-note">
                  {entering
                    ? canAuto && auto
                      ? "The stop is an order of its own, sent for you the moment the entry fills: before the fill it could open a position the other way. If it cannot be placed you are told at once."
                      : "The stop is not sent with this order: before the fill it could open a position the other way. When the entry fills, one press on “Place the stop” sends it."
                    : "The stop and target are not sent with this order. When it fills, one press on “Place the stop” sends the stop-loss order."}
                </p>
              </div>
            )}

            {check && (check.margin !== null || check.available !== null) && (
              <dl className="tr-pre" data-tip="The pre-trade check: Zerodha's own calculator for the margin this order blocks and the charges it costs, against what your account has available. Nothing is reserved by checking.">
                <div>
                  <dt>Margin needed</dt>
                  <dd>{check.reduces ? "None — it closes what you hold" : check.margin !== null ? inr(check.margin) : "—"}</dd>
                </div>
                <div>
                  <dt>Available</dt>
                  <dd className={check.enough === false ? "is-down" : ""}>{check.available !== null ? inr(check.available) : "—"}</dd>
                </div>
                <div>
                  <dt>Charges</dt>
                  <dd>{check.charges ? inr(check.charges.total) : "—"}</dd>
                </div>
              </dl>
            )}
            {failed.map((c) => (
              <p key={c.id} className="tr-note is-warn">
                {c.text}
              </p>
            ))}
            {nudges.filter((x) => x.level === "warn").map((x) => (
              <p key={x.text} className="tr-note is-warn" data-tip="A reminder at the moment of the order. It never blocks it.">
                ⚠ {x.text}
              </p>
            ))}
            {stepNote && <p className="tr-note">{stepNote.text}</p>}
            {shielded && <p className="tr-note">{shielded.text}</p>}
            {nudges.filter((x) => x.level !== "warn").map((x) => (
              <p key={x.text} className="tr-note" data-tip="A reminder at the moment of the order. It never blocks it.">
                {x.text}
              </p>
            ))}
          </div>
        ) : (
          <div className="tr-ticket__body tr-confirm">
            <p className="tr-confirm__what">{words}</p>
            {value && <p>Approximate value: {inr(value)}</p>}
            {check && check.margin !== null && (
              <p>
                {check.reduces ? "Closes or reduces what you hold" : `Margin needed ${inr(check.margin)}`}
                {check.charges ? ` · charges about ${inr(check.charges.total)}` : ""}
                {check.available !== null ? ` · available ${inr(check.available)}` : ""}
              </p>
            )}
            {stepNote && <p className="tr-note">{stepNote.text}</p>}
            {shielded && <p className="tr-note">{shielded.text}</p>}
            {failed.map((c) => (
              <p key={c.id} className="tr-note is-warn">
                {c.text}
              </p>
            ))}
            {nudges.filter((x) => x.level === "warn").map((x) => (
              <p key={x.text} className="tr-note is-warn">
                ⚠ {x.text}
              </p>
            ))}
            {planOut && pn && (
              <p>
                Your plan: stop {inr(planOut.stop)} — about <b className="is-down">−{inr(pn.risk)}</b> if it is hit
                {planOut.target && pn.reward !== null ? (
                  <>
                    ; target {inr(planOut.target)} — about <b className="is-up">+{inr(pn.reward)}</b>
                  </>
                ) : null}
                . {canAuto && auto ? "The stop is a separate order: this press approves it too, and it is sent the moment this one fills." : "The stop is a separate order: once this one fills, one press on “Place the stop” sends it."}
              </p>
            )}
            {entering && !planOut && <p className="tr-note is-warn">No stop-loss goes with this entry. Once it fills, “Place the stop” sends one with one press.</p>}
            <p className="tr-note is-warn">This sends a real order to your Zerodha account. Check the Orders tab afterwards: an order being accepted does not mean it was filled.</p>
          </div>
        )}

        <footer className="tr-ticket__foot">
          {/* why the order cannot go stands with the button it stops, in sight however long the ticket is */}
          {step === "edit" && (problem || blocked || (overLimit && !check) || error || noStop) && (
            <p className={`tr-ticket__why tr-note ${error || blocked ? "is-bad" : "is-warn"}`} role="alert">
              {error || blocked || problem || noStop || `Over your per-order limit (${limits.maxQty} shares / ₹${num(limits.maxValue, 0)}). The server will refuse it unless it only closes an existing position.`}
            </p>
          )}
          <small>{value ? <>Approx. {inr(value)}</> : " "}</small>
          <span>
            {step === "edit" ? (
              <button type="submit" className={`tr-btn tr-btn--${t.side === "BUY" ? "buy" : "sell"} tr-btn--lg`} disabled={Boolean(problem || blocked || noStop)}>
                {t.side === "BUY" ? "Buy" : "Sell"}
              </button>
            ) : step === "unknown" ? (
              <button
                type="button"
                className="adm-btn adm-btn--ghost"
                onClick={() => {
                  ref.current = newRef();
                  setError("");
                  setStep("edit");
                }}
              >
                I checked: it is not there
              </button>
            ) : (
              <button type="button" className={`tr-btn tr-btn--${t.side === "BUY" ? "buy" : "sell"} tr-btn--lg`} disabled={step === "sending" || Boolean(blocked)} onClick={send}>
                {step === "sending" ? "Sending…" : `Yes, place ${t.side === "BUY" ? "buy" : "sell"} order`}
              </button>
            )}
            <button type="button" className="adm-btn adm-btn--ghost" onClick={step === "confirm" ? () => setStep("edit") : onClose} disabled={step === "sending"}>
              {step === "confirm" ? "Back" : step === "unknown" ? "Close" : "Cancel"}
            </button>
          </span>
        </footer>
      </form>
    </div>
  );
}

// Risk Guardian · the "Before Live" tab: what has to be true and set up on the owner's side before the switch, and the
// paper-trading checklist to run for at least two weeks. What the page can check itself is shown as checked; the rest is
// the owner's to tick off with Zerodha.

import React from "react";

const PAPER = [
  "Every position you open, also from Kite's own app, appears on the Now tab within a few seconds with a stop.",
  "The first stop is outside the stock's ordinary wiggles: count how often the paper stop is hit and the price then carries on your way (the Record tab says how each paper stop compared with your real exit).",
  "The stop only ever moves closer. Check the audit log's Trail moved lines for one trade from start to end.",
  "At +1R the stop is at your entry plus charges, and from +2R it keeps more of the gain.",
  "A partial fill, an add to a position and a partial exit each change the quantity the stop covers.",
  "A delivery (CNC) position shows a GTT, an intraday one a stop order, an option an SL-limit.",
  "The day meter matches your own reading of the day: compare Day P&L after charges with Kite's P&L minus the charges on the contract note for three days.",
  "On a day profit passes the switch-on level, the floor appears and only rises. On a losing day, note where the loss limit would have closed everything.",
  "An order that breaks a limit shows a warning with the reason (in Live it would be refused).",
  "Restart the server during market hours once: the positions and their stops are picked up again without a gap in the audit log.",
  "Leave it running across the 6 AM logout: after your morning login it carries on by itself.",
  "The audit log says the chain is intact every day.",
  "After the first weekly calibration, read the Per stock tab: which stocks have tuned dials, which keep the default ones and why.",
  "Count the noise stop-outs over the two weeks. If the paper stop is hit and the price then passes its earlier best in more than about one trade in four, raise the band multiplier on the Limits tab (or for that stock, under Overrides per stock) before going Live.",
];

const SETUP = [
  ["Static IP", "Zerodha accepts API orders only from the static IP you have whitelisted in the Kite developer console. It must be the server's own IP (the VPS). An order from any other address is refused."],
  ["Daily login", "SEBI's framework needs a manual login with 2FA every day; the session ends around 6 AM. Until you have logged in, the engine cannot place or move anything. Overnight positions are covered by GTTs, which live at Zerodha and work without a login."],
  ["Algo tagging", "Every order through the API is treated as an algo order and Zerodha tags it with its own generic algo ID. There is nothing for you to register for orders under 10 a second. The engine's own ceiling is half of that."],
  ["Zerodha's terms", "The Kite Connect terms say the API is not meant for fully automated trading without manual intervention, and NSE's circular has a category of tech-savvy retail clients with an undertaking. Ask Zerodha support in writing whether automatic protective stops and square-offs on your own account need anything from you. Do this before switching to Live."],
  ["DDPI for delivery", "A GTT that sells shares from your demat account needs DDPI (or a POA) on the account. Without it the sell is refused when the GTT fires. Check that DDPI is active if you carry CNC positions."],
  ["Trading switch", "The engine can send orders only while the Trading switch (Controls, on the home page) is ON. With it OFF the engine alerts and sends nothing."],
  ["Limits", "Read every figure on the Limits tab. While the market is open a limit can be tightened but not loosened."],
  ["Zerodha's own square-off", "Zerodha squares off intraday positions itself (3:25 PM for stocks, 3:26 PM for F&O from 7 December 2026) and charges ₹50 plus GST an order. The engine closes them a few minutes earlier; the lead is on the Limits tab."],
  ["Zerodha's Kill Switch", "The Kill Switch in Zerodha Console is a different thing and cannot be pressed through the API. The one under Controls cancels and closes through ordinary orders."],
  ["Audit trail", "Zerodha keeps its own audit trail of your API orders. DrishtiAI's log is in your data and in the daily backup; keep the backups."],
];

export default function BeforeLive({ g }) {
  const checks = [
    [g.connected, "Zerodha is connected today", "Log in to Kite from /vdesk."],
    [g.tradingOn, "The Trading switch is ON", "It is OFF: turn it on when you mean the engine to send orders."],
    [g.mode !== "off", "The engine is running (Paper, trailing stops or Live)", "It is Off."],
    [Boolean(g.day && g.day.capital > 0), "The morning's capital has been read", "Not read yet: Zerodha has not reported funds."],
    [g.health.brokerOk, "Zerodha is answering", "Zerodha is not answering right now."],
  ];
  return (
    <div className="gdn-live">
      <h3 className="gdn__sub">What this page can check right now</h3>
      <ul className="gdn-checks">
        {checks.map(([ok, yes, no]) => (
          <li key={yes} className={ok ? "is-ok" : "is-bad"}>
            <span aria-hidden="true">{ok ? "✓" : "!"}</span>
            {ok ? yes : `${yes}: no. ${no}`}
          </li>
        ))}
      </ul>

      <h3 className="gdn__sub">To set up on your side</h3>
      <dl className="gdn-setup">
        {SETUP.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <p className="gdn-hint">Zerodha's and the exchanges' rules were read on {g.health.rulesAsOf}. They change: check Zerodha's current API documentation and circulars before switching, and again after any notice from them.</p>

      <h3 className="gdn__sub">Paper checklist: at least two weeks of trading days</h3>
      <ol className="gdn-paper">
        {PAPER.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ol>
      <p className="tr-note is-warn">
        Paper cannot show three things: how fast Zerodha really accepts a stop, what a market order really fills at when a stock is falling fast, and how a rejected order reads on your account. Start Live with one small intraday position and watch the Orders tab in Kite beside this card.
      </p>
    </div>
  );
}

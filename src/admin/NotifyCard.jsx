// "Alerts on your phone" — the Telegram card under Settings (superadmin). Price alerts the server
// sees with no page open, the risk guard locking the day, and the 3:45 PM day report arrive as
// Telegram messages. The bot token is typed here by the owner, kept encrypted on the server, and
// never shown again.
//
// 2 Jan 2027: every message speaks to the owner by name, and all of them go out together by e-mail each hour (server/mail-digest.js).

import React, { useEffect, useState } from "react";
import { api } from "./api";
import { Alert } from "./ui";

const KIND_TEXT = [
  ["trades", "Your own orders, from DrishtiAI and from Kite: executed, rejected, stop-loss placed, trailing stop raised, closed with its profit or loss"],
  ["alerts", "Price alerts, and news and NSE filings on the stocks you hold or follow"],
  ["market", "A brief at 8:45 AM, a large NIFTY move, and your open positions every half hour"],
  ["risk", "The guards: day locked, a daily goal or limit, a position without a stop, an exit before a circuit or the square-off"],
  ["dayReport", "The 3:45 PM day report"],
  ["ops", "The desk needs you: login missing, prices stopped, a save or backup failed"],
  ["stops", "An open position comes close to its stop"],
  ["calls", "A watchlist stock's live call turns long or short, or its trigger is touched"],
];

export default function NotifyCard() {
  const [st, setSt] = useState(null);
  const [token, setToken] = useState("");
  const [chat, setChat] = useState("");
  const [kinds, setKinds] = useState({});
  const [name, setName] = useState("");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState({ kind: "", text: "" });
  const [watch, setWatch] = useState(null);

  useEffect(() => {
    api("/api/admin/notify")
      .then((d) => {
        if (!d || typeof d.configured !== "boolean") return; // not this server's answer: show nothing
        setSt(d);
        setChat(d.chatId || "");
        setName(d.name || "");
        if (d.kinds) setKinds(d.kinds);
      })
      .catch(() => setSt(null));
    api("/api/admin/market/alerts/watch").then(setWatch).catch(() => {});
  }, []);

  const run = async (what, fn, ok) => {
    setBusy(what);
    setMsg({ kind: "", text: "" });
    try {
      const d = await fn();
      if (d && typeof d.configured === "boolean") setSt(d);
      setToken("");
      if (ok) setMsg({ kind: "ok", text: ok });
    } catch (e) {
      setMsg({ kind: "error", text: e.message });
    }
    setBusy("");
  };

  if (!st) return null;
  // only what was changed here: a kind nobody touched keeps the server's own default
  const changed = Object.fromEntries(Object.entries(kinds).filter(([k, v]) => !st.kinds || v !== st.kinds[k]));
  const mail = st.mail;
  const at = (iso) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
  return (
    <section className="ntf" aria-labelledby="ntf-h">
      <header className="ntf__head">
        <div>
          <h3 id="ntf-h">Alerts on your phone and by e-mail</h3>
          <p>
            Price alerts are watched by the server on the live prices in market hours — even with no page open{watch ? (watch.running ? "" : " (the watcher is stopped on this server)") : ""}. With a Telegram bot set up, each one, the risk guard locking the day and the 3:45 PM report reach your phone.
          </p>
        </div>
        <span className={`ntf__chip ${st.configured ? "is-on" : ""}`}>{st.configured ? "On" : "Not set up"}</span>
      </header>
      <details className="ntf__how">
        <summary>How to set it up (two minutes)</summary>
        <ol>
          <li>In Telegram, open <b>@BotFather</b>, send <code>/newbot</code>, and follow the steps. It gives you a <b>bot token</b> (digits, a colon, then a long code).</li>
          <li>Open your new bot and press <b>Start</b> (send it any message), so it is allowed to write to you.</li>
          <li>Find your <b>chat id</b>: for example open <b>@userinfobot</b> in Telegram and it replies with your id (a number).</li>
          <li>Enter both below, Save, and press <b>Send a test</b>.</li>
        </ol>
      </details>
      <div className="ntf__grid">
        <label className="mdr-field">
          <span>Bot token {st.tokenHint && <small>(saved: {st.tokenHint} — leave blank to keep it)</small>}</span>
          <input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder={st.tokenHint ? "•••••••• (saved)" : "123456789:AA…"} />
        </label>
        <label className="mdr-field">
          <span>Chat id</span>
          <input value={chat} onChange={(e) => setChat(e.target.value)} placeholder="e.g. 123456789" inputMode="numeric" />
        </label>
        <label className="mdr-field">
          <span>Your name in every message</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="From your sign-in" maxLength={40} />
        </label>
      </div>
      <div className="ntf__kinds" role="group" aria-label="Which messages">
        {KIND_TEXT.map(([k, label]) => (
          <label key={k} className="mdr-check">
            <input type="checkbox" checked={kinds[k] !== false} onChange={(e) => setKinds({ ...kinds, [k]: e.target.checked })} /> {label}
            {k === "calls" && !st.callsProven ? " (these calls are not proven after costs)" : ""}
          </label>
        ))}
      </div>
      {st.lastError && <p className="mdr__err">Last attempt failed: {st.lastError}</p>}
      {st.lastSent && <p className="mdr-dim">Last message sent {new Date(st.lastSent).toLocaleString("en-IN")}.</p>}
      <Alert kind={msg.kind === "ok" ? "ok" : "error"}>{msg.text}</Alert>
      <span className="mdr-actions">
        <button type="button" className="adm-btn adm-btn--solid adm-btn--sm" disabled={Boolean(busy)} onClick={() => run("save", () => api("/api/admin/notify", { method: "PUT", body: { token, chatId: chat, kinds: changed, ...(name.trim() !== (st.name || "") ? { name } : {}) } }), "Saved.")}>
          {busy === "save" ? "Saving…" : "Save"}
        </button>
        <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={Boolean(busy) || !st.configured} onClick={() => run("test", () => api("/api/admin/notify/test", { method: "POST" }), "Sent — look in Telegram.")}>
          {busy === "test" ? "Sending…" : "Send a test"}
        </button>
        {st.configured && (
          <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={Boolean(busy)} onClick={() => run("rm", () => api("/api/admin/notify", { method: "PUT", body: { remove: true } }), "Telegram is switched off and the token is removed.")}>
            Remove
          </button>
        )}
      </span>
      {mail && (
        <div className="ntf__kinds" role="group" aria-label="E-mail updates">
          <label className="mdr-check">
            <input type="checkbox" checked={mail.on} disabled={Boolean(busy)} onChange={(e) => run("mail", () => api("/api/admin/notify", { method: "PUT", body: { mail: { on: e.target.checked } } }), "Saved.")} /> <span><b>E-mail updates</b>: everything above in one e-mail, with the market, your positions, news and NSE filings. Every hour from 8 AM to 4 PM, at 7:30 PM, and at once when something is urgent</span>
          </label>
          <p className={mail.lastError ? "mdr__err" : "mdr-dim"}>
            {!mail.ready
              ? "No e-mail goes out yet: fill in the mail server under Email & sign-in."
              : mail.lastError
                ? `The last e-mail was not taken: ${mail.lastError} It is tried again at ${at(mail.tryAgain)}, with all ${mail.waiting} waiting messages in it.`
                : `${mail.lastSent ? `Last sent ${at(mail.lastSent)}.` : "None sent yet."} ${mail.on ? `Next: ${mail.next}.` : "Switched off."}`}
          </p>
          <span className="mdr-actions">
            <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={Boolean(busy) || !mail.ready} onClick={() => run("now", () => api("/api/admin/notify/test", { method: "POST", body: { channel: "email" } }), "Sent. Look in your inbox.")}>
              {busy === "now" ? "Sending…" : "E-mail me now"}
            </button>
          </span>
        </div>
      )}
      <p className="mdr-dim">Telegram receives only the text of each message. Nothing here can trade.</p>
    </section>
  );
}

// /vdesk's "Trading now" (11 Dec 2026, the owner: "redesign /vdesk page … as per your best intelligence which could be best for
// day trading"). What a day trader looks for the moment the page opens, in one band:
//   THE SESSION   where the clock is in the trading day, in the words every stock's live call uses (market/intraday.js), the
//                 day as a rail with "now" on it, and the next things by the clock: the cut-off for new entries, the
//                 broker's MIS square-off, the close
//   YOUR MONEY    today's P&L with the net after charges, the daily goal, the loss room left, open positions and whether
//                 each has a stop, the margin free, the trading switch — the SAME account object the Account block further
//                 down shows, so no figure can differ on one screen
//   WHAT TO DO    first of all, in three lines at most (doNow.js, 30 Dec 2026): what needs a look, then what this hour is for
//   THE WAYS IN   the workspaces a trading day uses, one press away
// and, under the indices, IN PLAY: the followed stocks with a trade in play by the Desk's own live call, the strongest first,
// with the entry, stop and target — the same calls and scores the Watchlist and the Desk show (server/watchboard.js inPlay).
// Reads only. No AI is asked and no order can be sent from here.

import React, { useState } from "react";
import { useExchangeNow } from "../clock/exchangeClock";
import { countdown } from "../NextSession";
import { moneyTiles, railOf } from "./sessionRail";
import { stepsOf } from "./doNow";
import { num, percent, price, tone } from "./homeData";
import { holdHeight } from "../motion/flow";
import { signed } from "../stock/analyzer/format";
import { istTime } from "./MarketPanels";
import { dailyWords, liveWords, proven, recordOf, sideWord } from "../stock/analyzer/reading";
import Trust, { proofOf } from "../Trust";

const plural = (n, one, many) => `${n} ${n === 1 ? one : many || `${one}s`}`;

/** The day as a bar: each phase a segment (entries allowed or not), with "now" on it and the clock under it. */
function Rail({ rail }) {
  const words = `The trading day from 9:00 AM to ${rail.segments[rail.segments.length - 1].to}: now in “${rail.phase.label}”, ${Math.round(rail.pct)}% of the day gone.`;
  return (
    <div className="ck-rail">
      <div className="ck-bar" role="img" aria-label={words}>
        {rail.segments.map((s) => (
          <span key={s.id} className={`ck-seg is-${s.id}${s.entries ? " is-go" : ""}${s.done ? " is-done" : ""}${s.now ? " is-now" : ""}`} style={{ left: `${s.left}%`, width: `${s.width}%` }} data-tip={`${s.label}: ${s.from} – ${s.to}. ${s.entries ? "The live call may open a trade." : "The live call opens no new trade."}`}>
            <span>{s.short}</span>
          </span>
        ))}
        <i className="ck-now" style={{ left: `${rail.pct}%` }} aria-hidden="true" />
      </div>
      <div className="ck-ticks" aria-hidden="true">
        {rail.ticks.map((t) => (
          <span key={t.id} className={`is-${t.id}`} style={t.left >= 100 ? { right: 0 } : { left: `${t.left}%` }}>
            {t.clock}
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * @param ns        the next-session answer (useNextSession) — the session rail reads its times and phases
 * @param account   homeData.accountNumbers(...) or null; `status` the trading status; `mine` may this person see an account
 * @param inPlay    the watchlist's live calls, and `links` { desk(symbol), positions, review }: for what to do now
 * @param launch    [{ label, href }] the workspaces to open from here
 */
export function Cockpit({ ns, mine = false, status = null, account = null, accountError = "", launch = [], deskHref, inPlay = null, links = {} }) {
  const now = useExchangeNow(15000);
  const [hold] = useState(() => holdHeight("cockpit", 4000, [420, 0])); // the money and what to do now come with the account
  const rail = railOf(ns && ns.data, now);
  const connected = Boolean(status && status.connected);
  const tiles = mine && connected ? moneyTiles(account, status) : [];
  const steps = stepsOf({ rail, mine, status, account: mine && connected ? account : null, inPlay, links });
  if (!rail && !mine && !launch.length) return null;
  const running = rail && rail.state === "running";
  return (
    <section className={`fs-box ck${running ? " is-running" : ""}`} aria-labelledby="ck-h" data-jump="Now" ref={hold}>
      <header className="ck-head">
        <h2 id="ck-h">Trading now</h2>
        {rail && (
          <span className={`ck-phase is-${running ? (rail.entries ? "go" : "hold") : "off"}`} data-tip={running ? "Where the clock is in the trading day: the same phase every stock’s live call on the Desk names." : undefined}>
            <i aria-hidden="true" />
            {running ? rail.phase.label : rail.label}
          </span>
        )}
      </header>
      {steps.length > 0 && (
        <ol className="ck-attn" aria-label="What to do now">
          {steps.map((x) => (
            <li key={x.id} className={`is-${x.level}`}>
              <i aria-hidden="true">{x.level === "danger" ? "!" : x.level === "go" ? "→" : "•"}</i>
              <span>{x.href ? <a href={x.href} target="_blank" rel="noopener noreferrer">{x.text}</a> : x.text}</span>
            </li>
          ))}
        </ol>
      )}
      {/* outside the session the card of the next trading day, just above, has its date, its times and the countdown */}
      {running && (
        <div className="ck-when">
          <p className="ck-note">{rail.phase.note}</p>
          <ul className="ck-next" aria-label="Next, by the clock">
            {rail.events.map((e) => (
              <li key={e.id} className={`is-${e.id}`}>
                <span>{e.label}</span> <b>{e.clock}</b> <em>in {countdown(e.at - now)}</em>
              </li>
            ))}
          </ul>
        </div>
      )}
      {running && <Rail rail={rail} />}
      {mine && !connected && status && (
        <p className="ck-quiet">
          Your Zerodha account is not connected: today’s P&amp;L, the loss room and your positions appear here once you log in, with the Zerodha bar at the top of this page.{" "}
          <a href={deskHref} target="_blank" rel="noopener noreferrer">
            Open the Desk
          </a>
        </p>
      )}
      {mine && connected && !account && <p className="ck-quiet">{accountError ? `Your account could not be read: ${accountError}` : "Reading your account…"}</p>}
      {tiles.length > 0 && (
        <ul className="ck-tiles ck-money" aria-label="Your money today">
          {tiles.map((t) => (
            <li key={t.id} className={`ck-tile is-${t.id}${t.level ? ` is-${t.level}` : ""}`} data-tip={t.tip}>
              <span className="ck-tile__k">{t.k}</span>
              <b className={`ck-tile__v ${t.tone || ""}`}>{t.v}</b>
              <small>{t.sub}</small>
              {num(t.meter) && (
                <span className="ck-meter" role="img" aria-label={`${Math.round(t.meter)}%`}>
                  <i style={{ width: `${Math.max(0, Math.min(100, t.meter))}%` }} />
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {launch.length > 0 && (
        <nav className="ck-launch" aria-label="Open a trading workspace">
          {launch.map((l) => (
            <a key={l.label} href={l.href} target="_blank" rel="noopener noreferrer" data-tip={`${l.text || l.label}. Opens in a new tab.`}>
              {l.label}
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M6 4h6v6M12 4l-8 8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </a>
          ))}
        </nav>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------------------------------------- in play */

const actWords = (live) => {
  const p = live && live.plan;
  const g = live && live.triggers;
  if (p)
    return (
      <>
        <i className={p.side === "short" ? "is-down" : "is-up"}>{sideWord(p.side, proven(live))}</i> {price(p.entry)} <span className="ipl-sep">·</span> SL {price(p.stop)}
        {num(p.target) ? (
          <>
            {" "}
            <span className="ipl-sep">·</span> Target {price(p.target)}
          </>
        ) : null}
      </>
    );
  if (g)
    return (
      <>
        <i className="is-up">Long</i> above {price(g.long)} <span className="ipl-sep">·</span> <i className="is-down">Short</i> below {price(g.short)}
      </>
    );
  return null;
};

function LiveRow({ r, deskOf }) {
  const w = liveWords(r.live);
  const d = r.daily ? dailyWords(r.daily.score, r.daily.label) : null;
  const act = actWords(r.live);
  return (
    <li className={`ipl-row is-${w ? w.tone : "wait"}`}>
      <a className="ipl-sym" href={deskOf(r.symbol)} target="_blank" rel="noopener noreferrer" data-tip={`Open ${r.symbol} on the Desk, in a new tab.`}>
        {r.symbol}
      </a>
      <span className="ipl-px">
        <b>{price(r.last)}</b> <em className={tone(r.changePct)}>{percent(r.changePct)}</em>
      </span>
      <span className="ipl-call">
        {w && <span className={`ipl-chip is-${w.tone}`}>{w.chip}</span>}
        {num(r.live.score) && <small>score {signed(r.live.score, 0)}</small>}
        {(r.live.state === "long" || r.live.state === "short") && <Trust proof={proofOf(r.live.stand)} tip={r.live.stand && `The record: ${r.live.stand.text}.`} />}
      </span>
      <span className="ipl-act" data-tip={act ? "From the Desk’s live call: the prices it works with. A reading, not advice; no order is placed from here." : undefined}>
        {act || <span className="ipl-none">no level yet</span>}
      </span>
      <small className="ipl-more">{d ? `Daily: ${d.word} ${d.score}` : ""}</small>
    </li>
  );
}

function DailyRow({ r, deskOf }) {
  const d = dailyWords(r.daily.score, r.daily.label);
  return (
    <li className={`ipl-row ipl-row--daily is-${d.view}`}>
      <a className="ipl-sym" href={deskOf(r.symbol)} target="_blank" rel="noopener noreferrer" data-tip={`Open ${r.symbol} on the Desk, in a new tab.`}>
        {r.symbol}
      </a>
      <span className="ipl-px">
        <b>{price(r.last)}</b> <em className={tone(r.changePct)}>{percent(r.changePct)}</em>
      </span>
      <span className="ipl-call">
        <span className={`ipl-chip is-${d.view}`}>{d.chip}</span>
        <small>score {d.score}</small>
      </span>
      <span className="ipl-act ipl-name">{r.name}</span>
      <small className="ipl-more">{num(r.daily.rsi) ? `RSI ${Math.round(r.daily.rsi)}` : ""}</small>
    </li>
  );
}

function List({ title, note, rows, none, Row, deskOf }) {
  return (
    <div className="ipl-col">
      <h3>
        {title}
        {note ? <small> · {note}</small> : null}
      </h3>
      {rows.length ? (
        <ul className="ipl-list">
          {rows.map((r) => (
            <Row key={r.symbol} r={r} deskOf={deskOf} />
          ))}
        </ul>
      ) : (
        <p className="ipl-empty">{none}</p>
      )}
    </div>
  );
}

/**
 * @param data   GET /api/admin/market/watchboard/inplay (server/watchboard.js inPlay), or undefined while it is read
 * @param error  why it could not be read, when it could not
 */
export function InPlay({ data, error = "", deskOf, watchlistHref, deskHref }) {
  const c = (data && data.counts) || {};
  const live = data && data.session === "live";
  const daily = data && data.session === "daily";
  // 30 Dec 2026: "in play" only while such calls are proven to make money after charges; until then the list says watch, and why
  const first = live ? [...data.inPlay, ...data.waiting].map((r) => r.live).find((x) => x && x.stand) : null;
  const act = proven(first);
  const more = data && data.followed > data.read ? ` The first ${data.read} of your ${data.followed} followed stocks are read.` : "";
  return (
    <section className="fs-box ipl" aria-labelledby="ipl-h" data-jump="In play">
      <header className="fs-box__head ipl-head">
        <h2 id="ipl-h">{daily ? "For the next session" : act ? "In play on your watchlist" : "Your watchlist now"}</h2>
        {live && (
          <span className="ipl-counts" aria-label="The live calls on your watchlist now">
            <span className="is-up">▲ {c.long} long</span>
            <span className="is-down">▼ {c.short} short</span>
            <span>{c.waitLong + c.waitShort} waiting</span>
            <span>{c.flat} no trade</span>
          </span>
        )}
        <a href={watchlistHref} target="_blank" rel="noopener noreferrer">
          Watchlist
        </a>
      </header>
      {!data ? (
        <p className="fs-dim">{error ? `What is in play could not be read: ${error}` : "Reading the live calls on your watchlist…"}</p>
      ) : live ? (
        <div className="ipl-cols">
          <List title={act ? "In play now" : "Triggered now, watch only"} note={act ? "the strongest first" : "see each one’s record"} rows={data.inPlay} Row={LiveRow} deskOf={deskOf} none={`${act ? "No trade is in play now" : "Nothing has triggered now"}: ${plural(c.waitLong + c.waitShort, "stock")} waiting for a trigger, ${c.flat} with no trade.`} />
          <List title="Waiting for a trigger" note="turns long or short only beyond these prices" rows={data.waiting} Row={LiveRow} deskOf={deskOf} none="No stock is waiting on a side now." />
        </div>
      ) : daily ? (
        <div className="ipl-cols">
          <List title="Strongest daily readings" note="by the daily chart" rows={data.leaders.bullish} Row={DailyRow} deskOf={deskOf} none="No followed stock reads bullish on the daily chart." />
          <List title="Weakest daily readings" note="by the daily chart" rows={data.leaders.bearish} Row={DailyRow} deskOf={deskOf} none="No followed stock reads bearish on the daily chart." />
        </div>
      ) : (
        <p className="fs-empty">
          {data.followed === 0 ? (
            <>
              Your watchlist is empty: add the stocks you trade on the{" "}
              <a href={watchlistHref} target="_blank" rel="noopener noreferrer">
                Watchlist
              </a>
              .
            </>
          ) : data.mode !== "kite" ? (
            <>
              Log in to Zerodha to see which of your stocks have a trade in play.{" "}
              <a href={deskHref} target="_blank" rel="noopener noreferrer">
                Open the Desk
              </a>
            </>
          ) : (
            "The readings for your watchlist are still being worked out; they appear here in a moment."
          )}
        </p>
      )}
      {data && (live || daily) && (
        <p className="ipl-foot">
          {live ? `The Desk’s own live call for each stock you follow, with the prices it works with.${act || !first ? "" : ` On the record: ${recordOf(first)}.`}` : "No live call runs outside the session: these are the daily chart’s scores, the same the Watchlist and the Desk show."} A reading, not advice; no order is placed from here.
          {more}
          {data.at ? ` Read ${istTime(data.at)} IST.` : ""}
          {error ? " The latest reading failed; this is the last one." : ""}
        </p>
      )}
    </section>
  );
}

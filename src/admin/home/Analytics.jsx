// /vdesk's market charts (29 Nov 2026, the owner: "Google like analytics, charts, diagrams, pie charts … vibrant colourful"): breadth,
// sectors, leaders and laggards, unusual volume, futures build-ups, the option walls, world cues and the news mood. Every figure is
// the server's own; a chart without data says why. Reads only.

import React, { Suspense, lazy } from "react";
import { canvasOk } from "../motion/engine";
import { Bars, Donut, Histogram } from "../stock/review/charts";
import "../stock/review/review.css";
import { num, percent, price, tone } from "./homeData";
import { boardBreadth, buildParts, movers, newsMix, sectorMap, sectorRows, worldRows } from "./pulse";

// the sectors as towers, on a screen wide enough for all of them with their names (a phone keeps the bars)
const Skyline = lazy(() => import("../motion/scenes").then((m) => ({ default: m.Skyline })));
const roomy = () => canvasOk() && typeof window.matchMedia === "function" && window.matchMedia("(min-width: 1024px)").matches;

function Card({ title, note, wide, children, href, link }) {
  return (
    <article className={`fs-an__card${wide ? " is-wide" : ""}`} aria-label={title}>
      <header>
        <h3>{title}</h3>
        {note && <small>{note}</small>}
        {href && (
          <a href={href} target="_blank" rel="noopener noreferrer">
            {link}
          </a>
        )}
      </header>
      {children}
    </article>
  );
}

const Missing = ({ children }) => <p className="fs-dim">{children}</p>;

/** The sector heatmap: one tile per sector group, tinted by its average move (the tint, never the words, carries colour). */
function SectorHeat({ groups, onPick }) {
  const peak = Math.max(1, ...groups.map((g) => Math.abs(g.avgPct)));
  return (
    <ul className="fs-heat" aria-label="Sector heatmap">
      {groups.map((g) => {
        const strength = Math.round((Math.min(1, Math.abs(g.avgPct) / peak) * 30 + 6) * 10) / 10;
        const side = g.avgPct > 0 ? "is-up" : g.avgPct < 0 ? "is-down" : "is-flat";
        return (
          <li key={g.name} className={`fs-heat__tile ${side}`} style={{ "--k": `${strength}%` }}>
            <button type="button" onClick={() => g.top && onPick(g.top.symbol)} title={g.top ? `Biggest mover: ${g.top.symbol} ${percent(g.top.changePct)} · opens the Desk` : ""}>
              <span className="fs-heat__name">{g.name}</span>
              <b>{percent(g.avgPct)}</b>
              <small>
                {g.rising} of {g.stocks} rising{g.top ? ` · ${g.top.symbol} ${percent(g.top.changePct)}` : ""}
              </small>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

const moveBars = (list) => list.map((r) => ({ key: r.symbol, label: r.symbol, value: r.changePct, words: percent(r.changePct), note: `${r.symbol} ₹${price(r.last)}${num(r.rsi) ? ` · RSI ${Math.round(r.rsi)}` : ""}${num(r.relTurnover) ? ` · ${r.relTurnover.toFixed(1)}× usual turnover` : ""}` }));

/** The option walls of one index on a line: the put wall, the price, max pain and the call wall. */
function Walls({ name, data }) {
  const w = data && data.walls;
  if (!w || !num(w.put) || !num(w.call) || !num(data.spot)) return null;
  const lo = Math.min(w.put, data.spot, w.maxPain ?? data.spot);
  const hi = Math.max(w.call, data.spot, w.maxPain ?? data.spot);
  const at = (v) => `${(((v - lo) / (hi - lo || 1)) * 100).toFixed(1)}%`;
  return (
    <div className="fs-walls">
      <b>{name}</b>
      <div className="fs-walls__line" role="img" aria-label={`${name}: put wall ${w.put}, price ${price(data.spot)}${num(w.maxPain) ? `, max pain ${w.maxPain}` : ""}, call wall ${w.call}`}>
        <i className="is-put" style={{ left: at(w.put) }} />
        <i className="is-call" style={{ left: at(w.call) }} />
        {num(w.maxPain) && <i className="is-pain" style={{ left: at(w.maxPain) }} />}
        <i className="is-spot" style={{ left: at(data.spot) }} />
      </div>
      <dl>
        <div className="is-put">
          <dt>Put wall</dt>
          <dd>{w.put.toLocaleString("en-IN")}</dd>
        </div>
        <div className="is-spot">
          <dt>Price</dt>
          <dd>{price(data.spot)}</dd>
        </div>
        {num(w.maxPain) && (
          <div className="is-pain">
            <dt>Max pain</dt>
            <dd>{w.maxPain.toLocaleString("en-IN")}</dd>
          </div>
        )}
        <div className="is-call">
          <dt>Call wall</dt>
          <dd>{w.call.toLocaleString("en-IN")}</dd>
        </div>
      </dl>
    </div>
  );
}

export default function Analytics({ context, setup, board, boardError, social, deskOf, screenerHref, setupHref, socialHref }) {
  const breadth = boardBreadth(board);
  const mv = movers(board);
  const sectors = sectorRows(context);
  const tall = roomy();
  const heat = sectorMap(board);
  const builds = buildParts(setup);
  const news = newsMix(social);
  const world = worldRows(context);
  const notes = (context && context.notes) || [];
  const noBoard = boardError ? `The NIFTY 500 board could not be read: ${boardError}` : board && !board.ready ? "The NIFTY 500 board is still being built." : "The NIFTY 500 board appears with the Zerodha connection.";
  const open = (symbol) => window.open(deskOf(symbol), "_blank", "noopener,noreferrer");
  const walls = setup && ((setup.nifty && setup.nifty.walls) || (setup.bank && setup.bank.walls));
  return (
    <section className="fs-an rv-ins" aria-labelledby="fs-an-h" data-jump="Analytics">
      <header className="fs-an__head">
        <h2 id="fs-an-h">Market analytics</h2>
        <p>The NIFTY 500, the sectors, futures, options, the world and the news, at a glance.</p>
      </header>
      <div className="fs-an__grid">
        <Card title="Market breadth" note={breadth ? `NIFTY 500 · ${breadth.total} stocks${breadth.live ? " · live" : " · last session"}` : ""} href={screenerHref} link="Screener">
          {breadth ? (
            <div className="fs-an__donuts">
              <Donut label="Advances and declines" centre={breadth.advances} sub="rising" parts={[{ id: "up", label: "Rising", value: breadth.advances, cls: "is-long" }, { id: "down", label: "Falling", value: breadth.declines, cls: "is-short" }, { id: "flat", label: "Unchanged", value: breadth.unchanged, cls: "is-none" }]} />
              {breadth.aboveVwap + breadth.belowVwap > 0 && <Donut label="Against VWAP" centre={`${Math.round((breadth.aboveVwap / (breadth.aboveVwap + breadth.belowVwap)) * 100)}%`} sub="above VWAP" parts={[{ id: "above", label: "Above VWAP", value: breadth.aboveVwap, cls: "is-b" }, { id: "below", label: "Below VWAP", value: breadth.belowVwap, cls: "is-c" }]} />}
            </div>
          ) : (
            <Missing>{noBoard}</Missing>
          )}
        </Card>
        <Card title="Momentum spread (RSI)" note={breadth && breadth.rsi ? "how many stocks sit in each RSI band" : ""}>
          {breadth && breadth.rsi ? <Histogram label="NIFTY 500 by RSI" buckets={breadth.rsi} /> : <Missing>{breadth ? "RSI needs the screener's daily history (Screener → Update)." : noBoard}</Missing>}
        </Card>
        <Card title="Sectors today" note="NSE sector indices" wide={tall}>
          {sectors.length && tall ? (
            <Suspense fallback={<div style={{ height: 300 }} />}>
              <Skyline bare items={sectors.map((s) => ({ symbol: s.name, changePct: s.changePct }))} what="The sectors in 3D" wide />
            </Suspense>
          ) : sectors.length ? <Bars signed rows={sectors.map((s) => ({ key: s.name, label: s.name, value: s.changePct, words: percent(s.changePct) }))} /> : <Missing>Sector indices appear with the Zerodha connection.</Missing>}
        </Card>
        <Card title="Sector heatmap" wide note={heat.length ? "NIFTY 500 stocks by sector group · equal-weighted average move · press a tile for its biggest mover" : ""}>
          {heat.length ? <SectorHeat groups={heat} onPick={open} /> : <Missing>{breadth ? "The board's rows carry no sector yet (the server tags them since 4 Dec 2026)." : noBoard}</Missing>}
        </Card>
        <Card title="Top gainers" note="NIFTY 500 · today">
          {mv.gainers.length ? <Bars rows={moveBars(mv.gainers).map((r) => ({ ...r, cls: "is-up" }))} onPick={open} /> : <Missing>{breadth ? "No stock is up today." : noBoard}</Missing>}
        </Card>
        <Card title="Top losers" note="NIFTY 500 · today">
          {mv.losers.length ? <Bars rows={moveBars(mv.losers).map((r) => ({ ...r, cls: "is-down" }))} onPick={open} /> : <Missing>{breadth ? "No stock is down today." : noBoard}</Missing>}
        </Card>
        <Card title="Unusual volume" note="turnover against each stock's usual">
          {mv.unusual.length ? <Bars rows={mv.unusual.map((r) => ({ key: r.symbol, label: r.symbol, value: r.relTurnover, words: `${r.relTurnover.toFixed(1)}×`, note: `${r.symbol} ${percent(r.changePct)}` }))} onPick={open} /> : <Missing>{breadth ? "Needs the screener's daily history (Screener → Update)." : noBoard}</Missing>}
        </Card>
        <Card title="Futures build-up" note={builds ? (builds.now ? "every F&O stock, now" : "the last finished session") : ""} href={setupHref} link="Trade setup">
          {builds ? (
            <>
              <Donut label="Futures build-up" parts={builds.parts} sub="stocks" />
              <ul className="fs-an__lead">
                {builds.leaders.slice(0, 4).map((k) => (
                  <li key={k.id} className={k.cls}>
                    <span>{k.label}</span>
                    <b>{k.list.map((x) => x.symbol).join(", ")}</b>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <Missing>Build-ups appear once the morning setup has read the futures' open interest.</Missing>
          )}
        </Card>
        <Card title="Option walls" note={setup && setup.pcr && num(setup.pcr.nifty) ? `PCR: NIFTY ${setup.pcr.nifty.toFixed(2)}${num(setup.pcr.bank) ? ` · BANK ${setup.pcr.bank.toFixed(2)}` : ""}` : ""}>
          {walls ? (
            <>
              <Walls name="NIFTY 50" data={setup.nifty} />
              <Walls name="BANK NIFTY" data={setup.bank} />
              <p className="fs-dim">The strikes with the most open interest, nearest expiry.</p>
            </>
          ) : (
            <Missing>Walls appear once the option chain is read in the morning setup.</Missing>
          )}
        </Card>
        <Card title="World cues" note="front-month futures">
          {world.length ? (
            <ul className="fs-an__world">
              {world.map((x) => (
                <li key={x.id}>
                  <span>{x.name}</span>
                  <b>{price(x.last)}</b>
                  <em className={tone(x.changePct)}>{percent(x.changePct)}</em>
                </li>
              ))}
            </ul>
          ) : (
            <Missing>GIFT Nifty, the rupee, crude and gold appear with the Zerodha connection.</Missing>
          )}
          {notes.length > 0 && (
            <ul className="fs-an__notes" aria-label="What to watch">
              {notes.slice(0, 4).map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="News mood" wide note={news ? `${news.items} items in 24 hours${news.mood ? ` · ${news.mood.label}` : ""}` : ""} href={socialHref} link="Social Media">
          {news ? (
            <div className="fs-an__news">
              <Donut label="News by tone" parts={news.parts} sub="big stories" />
              <div>
                {news.radar.length > 0 && (
                  <ul className="fs-an__radar" aria-label="Most talked about">
                    {news.radar.map((r) => (
                      <li key={r.symbol} className={`is-${r.tone}`}>
                        <a href={deskOf(r.symbol)} target="_blank" rel="noopener noreferrer">
                          {r.symbol}
                        </a>
                        <span>
                          {r.mentions} · {r.tone}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                {news.stories.length > 0 && (
                  <ul className="fs-an__stories">
                    {news.stories.map((s) => (
                      <li key={s.id}>
                        {s.link ? (
                          <a href={s.link} target="_blank" rel="noopener noreferrer">
                            {s.title}
                          </a>
                        ) : (
                          s.title
                        )}
                        <small>{s.source}</small>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          ) : (
            <Missing>News appears once the Social Media feed has read its sources.</Missing>
          )}
        </Card>
      </div>
    </section>
  );
}

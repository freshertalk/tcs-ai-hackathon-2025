"use strict";
// TradeAI's desk verdict (5 Dec 2026): one answer for "forecast SBIN", "levels to trade INFY", "target and stop for TCS",
// written from the SAME engines the rest of DrishtiAI shows — no AI model, nothing paid:
//
//   the call card       server/callcard.js — rest of today (edge-v1 set-ups), next session, week and month (daily-v1/v2,
//                       trend-v1), each with its 68% range, entry zone, stop, targets and the bench's verdict
//   the level map       the same card: supports and resistances, how often levels of that kind HELD against their mirror price
//   the day's range     the same card: the day's high and low lines (half, 68%, 90%)
//   the consensus       server/consensus.js — price, band and chance of a rise 5 and 15 minutes ahead, the level likely touched first
//   the morning call    server/morning.js — open, 9:45 and the day's high and low (8:30–9:45 AM only)
//   the open forecast   server/open-forecast.js — tomorrow's (or this morning's) opening price, final at 9:00
//   the playbook        server/autopilot.js — the lean, the regime and the day's scenarios
//   the snapshot        tradeai.js — the live quote, the multi-timeframe verdict
//
// Each engine speaks only for what it measured; an unproven one is shown as such. The agreement line counts the engines that
// lean, never more. Measured past, not a promise; never an order.

const num = (x) => typeof x === "number" && Number.isFinite(x);
const r2 = (x) => (num(x) ? Math.round(x * 100) / 100 : null);
const rs = (x) => (num(x) ? `₹${Number(x).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "—");
const pc = (x) => (num(x) ? `${x > 0 ? "+" : ""}${x.toFixed(2)}%` : "—");
const pct0 = (p) => (num(p) ? `${Math.round(p * 100)}%` : "—");
const arrow = (d) => (d === "up" ? "▲ up" : d === "down" ? "▼ down" : "◆ no clear lean");
const zone = (z) => (z && num(z.low) && num(z.high) ? (z.low === z.high ? rs(z.low) : `${rs(z.low)} – ${rs(z.high)}`) : "—");
const dirOf = (x) => {
  const s = String(x || "").toLowerCase();
  if (/(^|\b)(up|long|bull|buy|rise|positive)/.test(s)) return "up";
  if (/(^|\b)(down|short|bear|sell|fall|negative)/.test(s)) return "down";
  return null;
};

/** The parts this answer can stand on, read from the gathered data (keys as tradeai.js and agent.js fill them). */
function partsOf(symbol, d) {
  const cc = d[`card_${symbol}`] || null;
  return {
    card: cc && cc.card && cc.card.available ? cc.card : null,
    cardWhy: cc && cc.card && !cc.card.available ? cc.card.reason : "",
    live: cc ? cc.live || null : null,
    fc: d[`forecast_${symbol}`] || null,
    st: d[`stock_${symbol}`] || null,
    morning: d[`morning_${symbol}`] || null,
    play: d[`autopilot_${symbol}`] || null,
  };
}

/** Is there enough for a verdict? (the call card or the consensus forecast) */
function canVerdict(symbol, d) {
  const p = partsOf(symbol, d);
  return Boolean(p.card || (p.fc && Array.isArray(p.fc.horizons) && p.fc.horizons.length));
}

/** Which engines lean, and which way. */
function agreement(p) {
  const votes = [];
  const today = p.card && (p.card.horizons || []).find((h) => h.id === "intraday");
  if (today && today.direction) votes.push({ engine: "Call card (today)", dir: today.direction });
  const f15 = p.fc && (p.fc.horizons || []).find((h) => String(h.key) === "15");
  if (f15 && num(f15.pUp) && Math.abs(f15.pUp - 0.5) >= 0.05) votes.push({ engine: "15-minute consensus", dir: f15.pUp > 0.5 ? "up" : "down" });
  const v = p.st && p.st.verdict;
  if (v && dirOf(v.stance)) votes.push({ engine: "All-timeframe verdict", dir: dirOf(v.stance) });
  const lc = p.st && p.st.liveCall;
  if (lc && dirOf(lc.state || lc.headline)) votes.push({ engine: "Live intraday call", dir: dirOf(lc.state || lc.headline) });
  const pl = p.play && p.play.lean;
  if (pl && dirOf(pl.call)) votes.push({ engine: "Autopilot playbook", dir: dirOf(pl.call) });
  const mc = p.morning && p.morning.morning && p.morning.morning.call;
  if (mc && (mc.side === "long" || mc.side === "short")) votes.push({ engine: "Morning call", dir: mc.side === "long" ? "up" : "down" });
  const up = votes.filter((x) => x.dir === "up").length;
  const down = votes.filter((x) => x.dir === "down").length;
  const lean = up > down && up >= 2 ? "up" : down > up && down >= 2 ? "down" : votes.length ? "mixed" : "none";
  return { votes, up, down, of: votes.length, lean };
}

/** The ladder: resistances above, the price, supports below — with the measured hold rate where there is one. */
function ladderOf(p, each = 3) {
  const lv = p.card && p.card.levels && p.card.levels.available ? p.card.levels : null;
  const out = [];
  if (lv) {
    for (const z of (lv.resistances || []).slice(0, each)) out.push({ side: "resistance", price: z.price, label: (z.names || []).slice(0, 2).join(" · ") || "Resistance", awayPct: z.awayPct, holdPct: z.proven ? z.holdPct : null, mirrorPct: z.proven ? z.mirrorPct ?? null : null, tests: z.tests || 0 });
    for (const z of (lv.supports || []).slice(0, each)) out.push({ side: "support", price: z.price, label: (z.names || []).slice(0, 2).join(" · ") || "Support", awayPct: z.awayPct, holdPct: z.proven ? z.holdPct : null, mirrorPct: z.proven ? z.mirrorPct ?? null : null, tests: z.tests || 0 });
  } else if (p.st && Array.isArray(p.st.levels)) {
    // no level map: the snapshot's ladder (prior highs and lows, VWAP, pivots, moving averages)
    const last = p.st.quote && p.st.quote.last;
    const rows = p.st.levels.filter((l) => num(l.price) && l.name !== "Last price");
    const above = rows.filter((l) => num(last) && l.price > last).sort((a, b) => a.price - b.price).slice(0, each);
    const below = rows.filter((l) => num(last) && l.price <= last).sort((a, b) => b.price - a.price).slice(0, each);
    for (const l of above) out.push({ side: "resistance", price: l.price, label: l.name, awayPct: l.awayPct, holdPct: null, tests: 0 });
    for (const l of below) out.push({ side: "support", price: l.price, label: l.name, awayPct: l.awayPct, holdPct: null, tests: 0 });
  }
  return out.sort((a, b) => b.price - a.price);
}

/**
 * The verdict, as TradeAI's reply (Markdown answer, key numbers, forecast, follow-ups) plus `desk`: the same in a shape
 * the page draws as a card. @returns null when there is not enough to say anything
 */
function deskVerdict(symbol, d, { ask = "forecast" } = {}) {
  if (!symbol || !canVerdict(symbol, d)) return null;
  const p = partsOf(symbol, d);
  const q = p.st && p.st.quote ? p.st.quote : {};
  const price = num(q.last) ? q.last : p.card ? p.card.price : p.fc && p.fc.anchor ? p.fc.anchor.price || null : null;
  const agree = agreement(p);
  const horizons = p.card ? p.card.horizons || [] : [];
  const today = horizons.find((h) => h.id === "intraday") || null;
  const ladder = ladderOf(p);
  const wall = p.card && p.card.wall && p.card.wall.available ? p.card.wall : null;
  const range = p.card && p.card.range && p.card.range.available ? p.card.range : null;
  const next = p.fc && Array.isArray(p.fc.horizons) ? p.fc.horizons.filter((h) => num(h.price)).slice(0, 3) : [];

  const lines = [];
  const leanWord = agree.lean === "up" ? "lean **up**" : agree.lean === "down" ? "lean **down**" : agree.lean === "mixed" ? "are **mixed**" : "show **no clear lean**";
  lines.push(`**${symbol}${num(price) ? ` ${rs(price)}` : ""}${num(q.changePct) ? ` (${pc(q.changePct)})` : ""}: the desk's engines ${leanWord}${agree.of ? ` (${Math.max(agree.up, agree.down)} of ${agree.of} that lean agree)` : ""}.**`);
  if (agree.votes.length) lines.push("", agree.votes.map((v) => `${v.engine} ${v.dir === "up" ? "▲" : "▼"}`).join(" · "));

  if (horizons.length) {
    lines.push("", "### Calls by horizon", "", "| Horizon | Lean | Likely range (68%) | Entry · Stop · Target | Bench |", "|---|---|---|---|---|");
    for (const h of horizons) {
      const plan = h.direction && (h.entry || num(h.stop)) ? `${zone(h.entry)} · ${rs(h.stop)} · ${(h.targets || []).slice(0, 2).map((t) => rs(t.price)).join(" / ") || "—"}` : h.tradeNote || "—";
      lines.push(`| ${h.name} | ${arrow(h.direction)}${num(h.probability) ? ` ${pct0(h.probability)}` : ""} | ${h.range68 ? zone(h.range68) : "—"} | ${plan} | ${h.proven ? "✓ proven" : h.verdict || "not proven"} |`);
    }
    if (today && today.setup) lines.push("", `_Today's set-up: ${today.setup}. ${today.tradeable ? today.tradeNote || "" : today.tradeNote || ""}_`);
  } else if (p.cardWhy) {
    lines.push("", `_The call card: ${p.cardWhy}_`);
  }
  const trend = p.card && p.card.trend && p.card.trend.available ? p.card.trend : null;
  if (trend && Array.isArray(trend.ahead) && trend.ahead.length) {
    lines.push("", `**Trend:** ${trend.state || trend.label || "—"}. ${trend.ahead.map((t) => `${t.name}: ${arrow(t.direction)}${num(t.probability) ? ` ${pct0(t.probability)}` : ""}, ${zone(t.range68)}${t.proven ? " ✓" : " (not proven)"}`).join(" · ")}`);
  }

  if (next.length) {
    lines.push("", "### Next 5 and 15 minutes (consensus forecast)");
    for (const h of next) lines.push(`- **${h.minutesAhead || h.key} min:** ${rs(h.price)} (band ${rs(h.low)} – ${rs(h.high)}), chance of a rise ${pct0(h.pUp)}${h.tier ? `, ${h.tier}` : ""}${h.leads ? ` · led by the ${h.leads}` : ""}${h.record && h.record.checks ? ` · direction right ${num(h.record.blend && h.record.blend.dirAcc) ? `${Math.round(h.record.blend.dirAcc * 100)}%` : "—"} over ${h.record.checks} checks` : ""}`);
    const fu = p.fc.firstUp;
    const fd = p.fc.firstDown;
    if (fu || fd) lines.push(`- **Likely touched first:** ${fu ? `above ${rs(fu.price)}${num(fu.p15) ? ` (${pct0(fu.p15)} in 15 min)` : ""}` : "—"} · ${fd ? `below ${rs(fd.price)}${num(fd.p15) ? ` (${pct0(fd.p15)})` : ""}` : "—"}`);
    if (p.fc.offForm) lines.push("- _The forecasts are missing more than usual today: lower confidence._");
  }

  if (ladder.length) {
    lines.push("", "### Levels that matter", "", "| Level | Price | Away | Held when tested |", "|---|---:|---:|---:|");
    let placed = false;
    for (const l of ladder) {
      if (!placed && l.side === "support" && num(price)) {
        lines.push(`| **Price now** | **${rs(price)}** | | |`);
        placed = true;
      }
      lines.push(`| ${l.side === "resistance" ? "▲" : "▼"} ${l.label} | ${rs(l.price)} | ${pc(l.awayPct)} | ${num(l.holdPct) ? `${Math.round(l.holdPct)}% of ${l.tests}${num(l.mirrorPct) ? `, any price ${Math.round(l.mirrorPct)}%` : ""}` : "not proven"} |`);
    }
    if (!placed && num(price)) lines.push(`| **Price now** | **${rs(price)}** | | |`);
  }
  if (range) {
    const h = range.high || {};
    const l = range.low || {};
    lines.push("", `**Day's range lines (${range.forSession}, from ${range.fromWhat}):** high ${rs(h.p68)} (68%) · ${rs(h.p90)} (90%); low ${rs(l.p68)} (68%) · ${rs(l.p90)} (90%)${range.proven ? " — the method beat the average range on the bench" : ""}.`);
  }
  if (wall) lines.push("", `**99% range (${wall.forSession === "today" ? "from now to the close" : "the next session"}, from ${rs(wall.from)}):** ${rs(wall.low)} to ${rs(wall.high)}. How far it can go on all but the rarest days, up or down alike; it is no direction.${wall.expiry ? " Widened for today's monthly expiry, when the afternoon's moves are larger." : ""}`);

  const mc = p.morning && p.morning.morning && p.morning.morning.available ? p.morning.morning.call : null;
  if (mc) {
    const L = mc.levels || {};
    lines.push("", `### Morning call (${mc.at})`, `- Open ${rs(mc.open && mc.open.price)}${mc.open && mc.open.band ? ` (band ${rs(mc.open.band[0])} – ${rs(mc.open.band[1])})` : ""} · 9:45 ${rs(L.at945 && L.at945.price)} · side **${mc.side}**${mc.held ? ` (its leans were right ${Math.round(mc.held.right * 100)}% of ${mc.held.calls} at this stage, so none is stated)` : ` (${mc.strength})`}${L.day && num(L.day.high) ? ` · day ${rs(L.day.low)} – ${rs(L.day.high)}` : ""}`);
  }
  const of = p.morning && p.morning.open && p.morning.open.available ? p.morning.open : null;
  if (of && of.current && of.phase !== "open") {
    const c = of.current;
    lines.push("", `**Opening price forecast (${of.target}${of.final ? ", final" : ", still updating"}):** ${rs(c.predicted)} (band ${rs(c.band && c.band.low)} – ${rs(c.band && c.band.high)}), gap ${pc(c.gapPct)}${c.usualMissPct ? `, usual miss ${c.usualMissPct}%` : ""}.`);
  }
  const play = p.play && p.play.available ? p.play : null;
  if (play) {
    const entries = (play.scenarios || []).filter((s) => s.kind === "entry" && s.plan).slice(0, 2);
    if (entries.length) {
      lines.push("", "### Playbook scenarios");
      for (const s of entries) lines.push(`- **${s.label}:** entry ${rs(s.plan.entry)}, stop ${rs(s.plan.stop)}, targets ${(s.plan.targets || []).slice(0, 2).map(rs).join(" / ")}${s.status ? ` — ${s.status.state}` : ""}${s.learned && s.learned.n ? ` (learned: ${s.learned.n} trades, win ${Math.round((s.learned.winRate || 0) * (s.learned.winRate <= 1 ? 100 : 1))}%)` : ""}`);
    }
  }
  if (p.live && Array.isArray(p.live.rows) && p.live.rows.some((r) => r.scored)) {
    lines.push("", `_Call card's live record: ${p.live.rows.filter((r) => r.scored).map((r) => `${r.h === 1 ? "next session" : r.h === 5 ? "week" : "month"} ${num(r.hitPct) ? `${r.hitPct}% right` : "—"} of ${r.leaning} leaning calls`).join(" · ")}._`);
  }
  lines.push("", "_From DrishtiAI's own engines (call card, consensus forecast, level map, range lines, morning call, playbook) on Zerodha's prices — no AI model. Measured past, not a promise; not financial advice; nothing here places an order. Ask “why” or “should I…” for the AI's judgement on top._");

  const nearestS = ladder.filter((l) => l.side === "support")[0];
  const nearestR = ladder.filter((l) => l.side === "resistance").slice(-1)[0];
  const f15 = next.find((h) => String(h.key) === "15") || next[next.length - 1];
  const datapoints = [
    num(price) && { label: "Price", value: rs(price) },
    today && { label: "Today", value: today.direction ? `${today.direction === "up" ? "▲" : "▼"} ${today.direction}${num(today.probability) ? ` ${pct0(today.probability)}` : ""}` : "no lean" },
    f15 && { label: "15-min forecast", value: rs(f15.price) },
    nearestR && { label: "Resistance", value: rs(nearestR.price) },
    nearestS && { label: "Support", value: rs(nearestS.price) },
    today && num(today.stop) && { label: "Set-up stop", value: rs(today.stop) },
  ].filter(Boolean);
  const lean = agree.lean === "up" || agree.lean === "down" ? agree.lean : "sideways";
  const scenarios = [nearestR && `Above ${rs(nearestR.price)}: the next resistance opens`, nearestS && `Below ${rs(nearestS.price)}: the lean is cancelled`].filter(Boolean);
  const desk = {
    symbol,
    price: r2(price),
    changePct: r2(q.changePct),
    lean: agree.lean,
    agree: { up: agree.up, down: agree.down, of: agree.of, votes: agree.votes },
    horizons: horizons.map((h) => ({ id: h.id, name: h.name, direction: h.direction || null, probability: num(h.probability) ? h.probability : null, low68: h.range68 ? h.range68.low : null, high68: h.range68 ? h.range68.high : null, entry: h.entry || null, stop: num(h.stop) ? h.stop : null, targets: (h.targets || []).map((t) => t.price).filter(num), tradeable: Boolean(h.tradeable), proven: Boolean(h.proven), verdict: h.verdict || "" })),
    next: next.map((h) => ({ minutes: h.minutesAhead || Number(h.key) || null, price: h.price, low: h.low, high: h.high, pUp: h.pUp })),
    ladder,
    range: range ? { high68: range.high && range.high.p68, high90: range.high && range.high.p90, low68: range.low && range.low.p68, low90: range.low && range.low.p90, proven: Boolean(range.proven) } : null,
  };
  const S = symbol;
  return {
    answer: lines.join("\n"),
    datapoints,
    actions: [],
    forecast: { lean, horizon: today ? "rest of today" : "next 15 minutes", scenarios },
    // "medium" at most: every engine that leans agrees, and at least three lean — the engines' agreement, never a promise
    confidence: agree.of >= 3 && (agree.up === agree.of || agree.down === agree.of) ? "medium" : "low",
    followups: ask === "levels" ? [`Forecast for ${S} today`, `Should I buy ${S} near support?`, `Deep research on ${S}`] : [`Why does the desk lean ${lean === "sideways" ? "nowhere" : lean} on ${S}?`, `Key levels for ${S}`, `Intraday plan for ${S}`, `Deep research on ${S}`],
    desk,
  };
}

module.exports = { deskVerdict, canVerdict, agreement, ladderOf, partsOf };

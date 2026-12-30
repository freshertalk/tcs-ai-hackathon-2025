// "What to do now" (30 December 2026): the one question a trader has on opening the page, answered in at most three lines, the most
// urgent first. Every line comes from what the page already reads (the session, the account, the live calls and their record); nothing
// is worked out a second way, and nothing is sent from here. Pure: no clock of its own, no network.

import { price } from "./homeData";

// only a record that is there and pays: a call without one is not a trade
const pays = (live) => Boolean(live && live.stand && live.stand.act);
const list = (a) => (a.length > 1 ? `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}` : a[0]);

/**
 * @param rail     sessionRail.railOf(…)      @param mine may this person see an account      @param status, account as in Cockpit
 * @param inPlay   the watchlist's live calls (GET …/watchboard/inplay)      @param links { desk(symbol), positions, review }
 * @returns [{ id, level: "danger" | "warn" | "go" | "info", text, href? }], the most urgent first, three at most
 */
export function stepsOf({ rail, mine = false, status = null, account = null, inPlay = null, links = {} }) {
  if (!rail) return [];
  const out = [];
  const running = rail.state === "running";
  const phase = running ? rail.phase.id : "";
  const n = (account && account.numbers) || null;
  const open = (n && n.open) || 0;
  const locked = Boolean(account && account.room && account.room.locked);
  if (mine && status && !status.connected && (running || rail.day === "today")) out.push({ id: "login", level: "warn", text: "Log in to Zerodha, in the bar at the top. Without it there are no live prices, no calls and nothing is recorded." });
  for (const a of ((mine && account && account.attention) || []).slice(0, 2)) out.push({ id: a.id, level: a.level === "danger" ? "danger" : "warn", text: a.text, href: links.positions });
  if (!running) {
    if (rail.label === "Closed for the day")
      out.push({ id: "review", level: "info", text: n && (n.closed || open) ? "Look back at today’s trades while you remember them." : "Nothing to do. The desk learns from today by itself this evening.", href: n && (n.closed || open) ? links.review : undefined });
    else out.push({ id: "wait", level: "info", text: rail.day === "today" ? "Nothing to buy or sell yet. Read the plan; the first calls worth reading come after 9:45 AM." : `The market is closed. The next session is ${rail.day}.` });
  } else if (locked) out.push({ id: "stop", level: "danger", text: `No new trade today: ${account.room.reason || "a limit of yours was reached"}.` });
  else if (!rail.entries) {
    const late = phase === "late" || phase === "squareoff";
    out.push({
      id: "hold",
      level: "info",
      text: late ? (open ? "No new trades now. Look after what is open, and be out before the square-off." : "No new trades now: too little time is left to earn back the charges.") : "Wait. The first minutes are the widest and the hardest to read.",
      href: late && open ? links.positions : undefined,
    });
  } else {
    const calls = inPlay && inPlay.session === "live" ? inPlay.inPlay || [] : null;
    const good = (calls || []).filter((r) => pays(r.live) && r.live.plan).slice(0, 2);
    if (good.length) for (const r of good) out.push({ id: `call:${r.symbol}`, level: "go", text: `Look at ${r.symbol}: ${r.live.plan.side} near ${price(r.live.plan.entry)}, stop ${price(r.live.plan.stop)}.`, href: links.desk && links.desk(r.symbol) });
    else if (calls)
      out.push({ id: "paper", level: "info", text: calls.length ? `No trade with real money: the calls on ${list(calls.slice(0, 3).map((r) => r.symbol))} are not proven to pay after charges. On paper, or one share.` : "No trade now: nothing on your watchlist gives a reason for one." });
  }
  return out.slice(0, 3);
}

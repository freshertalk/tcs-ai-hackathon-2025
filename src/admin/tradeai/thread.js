// One chat for the analyst and the order desk (11 Dec 2026).
//
// A TradeAI conversation has two halves: the analyst's messages (kept with the conversation) and the order desk's turns
// (kept by Chat Trade, with its cards and its audit log). The page shows them as ONE thread, in the order they happened.
// This file is that merge, and the few words the page needs about a turn of the order desk. Pure: no network, no React.

const timeOf = (m) => {
  const t = Date.parse(m && m.at);
  return Number.isFinite(t) ? t : Infinity; // a message still being sent sorts last
};

/**
 * The analyst's messages and the order desk's messages as one list, oldest first.
 * @param ta  the conversation's messages: [{ id, role: "user" | "assistant", text, at, reply? }]
 * @param ct  the linked Chat Trade chats' messages, already in order: [{ id, role: "owner" | "assistant" | "server", at, … }]
 * @returns [{ src: "ta" | "ct", m, ti }]  ti = the message's place in `ta` (an edit or a retry needs it), -1 for the order desk's
 */
export function mergeThread(ta = [], ct = []) {
  const desk = [];
  // what each card itself says was done: the server's note with the very same words is not shown a second time under it
  const said = new Map();
  for (const m of ct) for (const c of (m && m.cards) || []) if (c && typeof c === "object" && c.id && c.result) said.set(c.id, c.result);
  for (let i = 0; i < ct.length; i += 1) {
    const m = ct[i];
    const next = ct[i + 1];
    if (m.role === "server" && m.done && m.cardId && said.get(m.cardId) === m.text) continue;
    // a question handed to the analyst: the same words are the analyst's question a moment later, so they are shown once
    if (m.role === "owner" && next && next.role === "assistant" && next.handoff) continue;
    if (m.role === "assistant" && m.handoff && !m.text && !(m.cards || []).length && !(m.links || []).length) continue;
    desk.push({ src: "ct", m, ti: -1, t: timeOf(m), n: i });
  }
  const mine = ta.map((m, i) => ({ src: "ta", m, ti: i, t: timeOf(m), n: i }));
  const all = [...mine, ...desk];
  // by time; at the same moment each half keeps its own order and the analyst's question comes before the desk's answer
  all.sort((a, b) => a.t - b.t || (a.src === b.src ? a.n - b.n : a.src === "ta" ? -1 : 1));
  return all.map(({ src, m, ti }) => ({ src, m, ti }));
}

/** Is the order desk waiting for the owner in this thread: a question it asked, or a card not yet pressed? */
export function deskWaiting(thread, now = Date.now()) {
  const last = [...thread].reverse().find((x) => !(x.src === "ct" && x.m.role === "server"));
  if (!last || last.src !== "ct" || last.m.role !== "assistant") return { question: false, card: false };
  return { question: Boolean(last.m.question), card: (last.m.cards || []).some((c) => c.status === "waiting" && Date.parse(c.expiresAt) > now) };
}

/** A card that is still open for the owner's press. */
export const cardOpen = (card, now) => Boolean(card && card.status === "waiting" && Date.parse(card.expiresAt) > now);

/** One line of Markdown for a turn of the order desk (the chat's export). */
export function deskLine(m) {
  const parts = [];
  if (m.text) parts.push(m.text);
  if (m.question && m.question.text && m.question.text !== m.text) parts.push(m.question.text);
  if (m.decline && m.decline.text && m.decline.text !== m.text) parts.push(m.decline.text);
  for (const c of m.cards || []) parts.push(`**${c.kind === "control" ? "Control" : c.simulated ? "SIMULATED order" : "Order"}: ${c.title}** — ${c.status}`);
  for (const l of m.links || []) parts.push(`[${l.label}](${l.href})`);
  return parts.join("\n\n");
}

/** What the trader can say in three languages (the welcome screen's "Trade" prompts, and the composer's quick commands). */
export const TRADE_PROMPTS = (s) => [
  `Buy 10 ${s} at market`,
  `${s} ke 10 share kharid lo`,
  `${s} के 10 शेयर खरीदो`,
  `${s} ka stop loss laga do`,
  `Trail my stop on ${s} tighter`,
  "Sab positions nikal do",
  "Are my positions protected?",
  "Cancel all pending orders",
  "Trading band karo",
];

/**
 * The order desk's buttons that need no sentence and no AI model (1 Jan 2027): a press shows the card at once, also while a model
 * is slow or down. The card is checked as any other and nothing is sent before its Confirm. (server/chattrade/engine.js)
 */
export const PRESSES = [
  { action: "exit_all", label: "Exit all", long: "Exit all my positions", tone: "sell" },
  { action: "cancel_all", label: "Cancel all orders", long: "Cancel all my waiting orders" },
];

/** The quick commands in the composer's + menu: each puts words in the box (nothing is sent by the press). */
export const QUICK = [
  { id: "buy", label: "Buy", text: "Buy ", tone: "buy" },
  { id: "sell", label: "Sell", text: "Sell ", tone: "sell" },
  { id: "sl", label: "Stop-loss", text: "Put a stop loss on " },
  { id: "trail", label: "Trail", text: "Trail my stop on " },
  { id: "exit", label: "Exit", text: "Exit " },
  { id: "alert", label: "Alert", text: "Alert me when " },
  { id: "safe", label: "Protected?", text: "Are my positions protected?", send: true },
  ...PRESSES.map((p) => ({ id: p.action, ...p, text: p.long })),
];

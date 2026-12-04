// When to ask "collect your profit", and the words said with it (1 Dec 2026). The lines are the desk's own, not quotations.

export const LINES = [
  "Profit on the screen is a promise. Only an exit makes it money.",
  "A small green day kept is worth more than a big one you only watched.",
  "The market opens again tomorrow. This profit may not wait ten minutes.",
  "Nobody has to catch the last rupee. You have to keep the ones you caught.",
  "The next trade starts with today's profit at stake. Is it worth that?",
  "You already did the hard part: you are in profit. Now finish the job.",
  "Booked and bored beats open and hoping.",
  "A day that ends green protects your capital. Capital is what lets you come back.",
  "‘Just a little more’ is how a green day starts turning red.",
  "Judge yourself by what you kept, not by what you once had on screen.",
  "Closing in profit is never the mistake. Giving it all back is.",
  "If you would not open this position fresh right now, why hold it?",
  "Control your greed today. Tomorrow is another trading day.",
  "Greed is the only thing that can turn a green day red. Book it and let tomorrow come.",
  "Protect your capital first. Profit is what is left once your capital is safe.",
  "The market will offer another trade tomorrow. Your capital will not offer another chance.",
  "You do not need to win every rupee the market is offering today.",
  "A trader who lives to trade tomorrow has already won today.",
  "Capital preserved is opportunity preserved.",
  "Your first job is to protect your capital. Your second job is to book your profit.",
  "The best intraday trade is sometimes the one you close early and walk away from.",
  "Hope is not a plan. A booked profit is.",
  "Stop when you are ahead. Greed never looks like danger until it is too late.",
  "Small profits booked every day build an account. Big profits hoped for empty it.",
];

/**
 * The next reminder sentence (phase 4, F18: "repetition wears off"): all of LINES are kept, dealt from a shuffled deck so none
 * comes back until every one has been shown. `deck` is the indices still to deal (kept by the caller); `rand` is for tests.
 * @returns {{ line: string, deck: number[] }}
 */
export function dealLine(deck, rand = Math.random) {
  let left = Array.isArray(deck) ? deck.filter((i) => Number.isInteger(i) && i >= 0 && i < LINES.length) : [];
  if (!left.length) {
    left = LINES.map((_, i) => i);
    for (let i = left.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rand() * (i + 1));
      [left[i], left[j]] = [left[j], left[i]];
    }
  }
  return { line: LINES[left[0]], deck: left.slice(1) };
}

/** Why you are being asked now, or null: "pledge" (you fell to your own floor) · "red" · "giveback" · "target" · "collect". */
export function reasonOf(g) {
  if (!g || !g.available || !g.enabled || g.done) return null;
  if (g.pledge && g.pnl <= g.pledge) return "pledge";
  if (g.protecting && g.pnl <= 0) return "red";
  if (g.protecting && g.floor && g.pnl > 0 && g.pnl < g.floor) return "giveback";
  if (g.pnl > 0 && g.target && g.pnl >= g.target) return "target";
  if (g.pnl > 0 && g.collectFrom && g.pnl >= g.collectFrom) return "collect";
  return null;
}

/**
 * Is a question that was put aside due again? When its time is up, the reason changed, the profit grew by half the asking
 * level again, or a quarter of what you had when you put it aside is gone.
 */
export function dueAgain(put, g, reason, now) {
  if (!put || put.day !== g.day || put.reason !== reason) return true;
  if (now >= put.until) return true;
  if (g.pnl >= put.pnl + Math.max(500, (g.collectFrom || 0) * 0.5)) return true;
  return put.pnl > 0 && g.pnl <= put.pnl * 0.75;
}

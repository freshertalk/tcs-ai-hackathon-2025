"use strict";
// Every switch that decides what may be traded or sent, in one list (1 Jan 2027, the owner: "Provide all kind of control switches …
// together at one place in /vdesk … synced with all the functionalities in all the pages"; docs/architecture/69-trailing-stops-and-controls.md).
//
// Each entry reads its switch from the part that obeys it and writes it through that part's own setter, with that one field: nothing is
// stored here, so the list cannot disagree with what is obeyed, and a refusal (a locked day, the owner only) is that part's own. The
// figures beside a switch (a limit in rupees, minutes, percent) stay on the page of that feature.

class ControlError extends Error {
  constructor(/** @type {string} */ message, /** @type {string} */ code = "invalid", /** @type {number} */ status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/** @type {{ id: string, label: string }[]} */
const GROUPS = [
  { id: "trading", label: "Trading" },
  { id: "stops", label: "Stops and exits" },
  { id: "limits", label: "Limits on new trades" },
  { id: "ideas", label: "Helpers that propose trades" },
];

/** @returns {Control[]} */
function list(/** @type {Parts} */ p) {
  const t = p.trading;
  const s = t.status();
  const risk = s.risk || {};
  const shield = s.shield || {};
  const goal = t._discipline();
  /** @type {Control[]} */ const out = [
    {
      id: "trading", group: "trading", label: "Trading", on: Boolean(s.enabled), main: true,
      text: s.enabled ? "Orders from this site go to your Zerodha account." : "No order, exit or cancel leaves this site.",
      ask: "From now until it is OFF, every order button here sends real orders to your Zerodha account, and the switches below act on your real positions.",
      set: (on, by) => t.setSwitch(on, by),
    },
    { id: "schedule", group: "trading", label: "On and off by itself", on: Boolean(s.auto.enabled), text: s.auto.enabled ? s.auto.words : "The Trading switch moves only when you press it.", set: (on, by) => t.setAutoSwitch({ enabled: on }, by) },
  ];
  /** @type {Control[]} */ const stops = [];
  /** @type {Control[]} */ const ideas = [];
  if (p.desk) {
    const d = p.desk;
    const g = d.guardian.settings();
    const sends = g.mode === "trail" || g.mode === "live";
    const c = d.chat.settings();
    const x = d.exitGuard.settings();
    const w = d.whatsapp ? d.whatsapp.status() : null;
    const nowOff = "Works only while Trading is ON.";
    out.push({ id: "one-press", group: "trading", label: "One press for small orders in TradeAI", on: Boolean(c.fastConfirm), text: "A small, plain order is sent on the first press of its card.", set: (on, by) => d.chat.setSettings({ fastConfirm: on }, by) });
    if (w) out.push({ id: "whatsapp-trade", group: "trading", label: "Orders from WhatsApp", on: Boolean(w.allowTrading), text: w.pinSet ? "From your own number only, with your PIN." : "Needs WhatsApp and a PIN set up first (Settings).", locked: !w.pinSet && !w.allowTrading, set: (on) => d.whatsapp && d.whatsapp.set({ allowTrading: on }) });
    stops.push(
      {
        id: "trail", group: "stops", label: "Trailing stop on every position", on: sends, mode: g.mode, owner: true,
        text: g.mode === "live" ? "Live: trailing stops, and the Risk Guardian's own limits and square-off too." : g.mode === "trail" ? "A stop rests at Zerodha behind every open intraday position, also one opened in Kite, and follows the price." : g.mode === "paper" ? "Paper: each stop is worked out and recorded; nothing rests at Zerodha." : "Off: nothing trails a stop.",
        needs: sends && !s.enabled ? nowOff : !sends && s.enabled ? "A new position gets no stop from here. Switch it ON." : "",
        set: (on, by, owner) => (on === sends ? g : d.guardian.setMode(on ? "trail" : "off", { owner }, by)),
      },
      { id: "cancel-on-close", group: "stops", label: "Cancel what is left of a closed trade", on: s.cancelOnClose, text: "Once a position is closed, every order still waiting for it is cancelled, Kite's too.", needs: s.cancelOnClose && !s.enabled ? nowOff : "", set: (on, by) => t.setCancelOnClose(on, by) },
      { id: "circuit", group: "stops", label: "Exit before a circuit limit", on: Boolean(c.circuitGuard), text: `Closes an open intraday position ${c.circuitExitPct}% before the limit.`, needs: c.circuitGuard && !s.enabled ? nowOff : "", set: (on, by) => d.chat.setSettings({ circuitGuard: on }, by) },
      { id: "square-off", group: "stops", label: "Square off before Zerodha does", on: Boolean(c.autoSquareOff), text: `Closes what is still open ${c.squareOffMin} minutes before the stock's own square-off time.`, needs: c.autoSquareOff && !s.enabled ? nowOff : "", set: (on, by) => d.chat.setSettings({ autoSquareOff: on }, by) },
      { id: "exit-guard", group: "stops", label: "Exit Guard", on: Boolean(x.enabled), text: "Proposes closing a position in profit that turns back. You approve each exit.", set: (on, by) => d.exitGuard.setSettings({ enabled: on }, by) }
    );
    ideas.push(
      { id: "sniper", group: "ideas", label: "Sniper", on: Boolean(d.sniper.settings().enabled), text: "Watches its stocks and offers a ready shot. You send it.", set: (on) => d.sniper.setSettings({ enabled: on }) },
      { id: "autopilot", group: "ideas", label: "Autopilot", on: Boolean(d.autopilot.settings().on), text: "Prepares entry tickets for your approval. It sends none itself.", set: (on, by) => d.autopilot.setSettings({ on }, by) }
    );
  }
  const shieldRule = (/** @type {"exits" | "noAddToLoser" | "countOpen" | "afterCharges"} */ k, /** @type {string} */ id, /** @type {string} */ label) => /** @type {Control} */ ({ id, group: "limits", parent: "shield", label, on: Boolean(shield[k]), set: (on, by) => t.setShield({ [k]: on }, by) });
  const figures = [risk.dailyLoss, risk.profitLock, risk.maxOrders, risk.maxOpen].some((n) => Number(n) > 0);
  const limits = /** @type {Control[]} */ ([
    { id: "shield", group: "limits", label: "Loss Shield", on: Boolean(shield.enabled), text: "Holds new positions back after the day's or the week's loss, or a run of losses.", set: (on, by) => t.setShield({ enabled: on }, by) },
    shieldRule("noAddToLoser", "shield-no-add", "No adding to a losing position"),
    shieldRule("countOpen", "shield-open", "Keep room for what open positions can still lose"),
    shieldRule("afterCharges", "shield-charges", "Count the day's charges in its loss"),
    ...(p.desk ? [shieldRule("exits", "shield-exits", "Offer a losing position for closing in a popup")] : []),
    { id: "risk", group: "limits", label: "Risk guard", on: Boolean(risk.enabled), text: figures ? "Locks new entries for the day at your own figures." : "Set its figures first, under Positions.", locked: !figures && !risk.enabled, set: (on, by) => t.setRisk({ ...t._risk(), enabled: on }, by) },
    { id: "goal", group: "limits", label: "Daily goal", on: Boolean(goal.enabled), text: "Follows the day against your target and your stop, and reminds you.", set: (on, by) => t.setDiscipline({ enabled: on }, by) },
    { id: "goal-lock", group: "limits", parent: "goal", label: "Lock new trades at the target and the stop", on: Boolean(goal.applyToGuard), set: (on, by) => t.setDiscipline({ applyToGuard: on }, by) },
  ]);
  return [...out, ...stops, ...limits, ...ideas];
}

/** What the page shows: the switches as they stand now, without their setters. */
function view(/** @type {Parts} */ parts) {
  const all = list(parts);
  const st = parts.trading.status();
  const lock = parts.desk ? parts.desk.chat.locked() : null;
  return {
    connected: Boolean(st.connected),
    changedAt: st.changedAt,
    changedBy: st.changedBy,
    kill: Boolean(parts.desk), // the Kill Switch is the site account's
    chatLocked: lock ? { at: lock.at } : null,
    groups: GROUPS.map((g) => ({ ...g, items: all.filter((c) => c.group === g.id).map(({ set, group, ...c }) => c) })).filter((g) => g.items.length),
  };
}

/** One switch, by its id. Its own part decides; what it refuses is said in its own words. */
async function put(/** @type {Parts} */ parts, /** @type {string} */ id, /** @type {unknown} */ on, /** @type {{ by?: string, owner?: boolean }} */ { by = "", owner = false } = {}) {
  if (typeof on !== "boolean") throw new ControlError("Say on or off.");
  const c = list(parts).find((x) => x.id === id);
  if (!c) throw new ControlError("There is no such switch here.", "unknown_switch", 404);
  if (c.owner && !owner) throw new ControlError("Only the owner can change this switch.", "owner_only", 403);
  if (on && c.locked) throw new ControlError(c.text || "It has to be set up first.", "not_set_up", 409);
  await c.set(on, by, owner);
  return view(parts);
}

module.exports = { GROUPS, list, view, put, ControlError };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./service").TradingService>} TradingService */
/** @typedef {{ id: string, group: string, label: string, on: boolean, text?: string, parent?: string, main?: boolean, mode?: string, ask?: string, needs?: string, locked?: boolean, owner?: boolean, set: (on: boolean, by: string, owner: boolean) => unknown }} Control */
/**
 * The parts only the site's own account has.
 * @typedef {{
 *   guardian: InstanceType<typeof import("../riskguardian/engine").RiskGuardian>,
 *   chat: { settings: () => { fastConfirm?: boolean, circuitGuard?: boolean, circuitExitPct?: number, autoSquareOff?: boolean, squareOffMin?: number }, setSettings: (patch: Record<string, boolean>, by: string) => unknown, locked: () => { at: string } | null },
 *   exitGuard: { settings: () => { enabled?: boolean }, setSettings: (patch: { enabled: boolean }, by: string) => unknown },
 *   sniper: { settings: () => { enabled?: unknown }, setSettings: (patch: { enabled: boolean }) => unknown },
 *   autopilot: { settings: () => { on?: unknown }, setSettings: (patch: { on: boolean }, by: string) => unknown },
 *   whatsapp: { status: () => { allowTrading: boolean, pinSet: boolean }, set: (patch: { allowTrading: boolean }) => unknown } | null,
 * }} Desk
 */
/** @typedef {{ trading: TradingService, desk: Desk | null }} Parts */

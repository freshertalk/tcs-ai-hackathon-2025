"use strict";
// Every switch that decides what may be traded or sent, in one list (1 Jan 2027, the owner: "Provide all kind of control switches …
// together at one place in /vdesk … synced with all the functionalities in all the pages"; docs/architecture/69-trailing-stops-and-controls.md).
//
// Each entry reads its switch from the part that obeys it and writes it through that part's own setter, with that one field: nothing is
// stored here, so the list cannot disagree with what is obeyed, and a refusal (a locked day, the owner only) is that part's own. The
// figures beside a switch (a limit in rupees, minutes, percent) stay on the page of that feature.
//
// "all" is every switch in one press (the owner, the same day: "one master Turn OFF button … verify that turning the switch off will
// ensure the switch has been turned off"): each is read again from its own part afterwards, and one that is still ON is named with the
// reason. What was ON is noted, so that the same switches can be turned on again in one press; Trading itself never is that way, and
// not through its schedule either: brought back during a session, the schedule starts Trading from the next one (1 Jan 2027).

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
    back: toTurnBack(parts.trading, all),
    groups: GROUPS.map((g) => ({ ...g, items: all.filter((c) => c.group === g.id).map(({ set, group, ...c }) => c) })).filter((g) => g.items.length),
  };
}

const reason = (/** @type {unknown} */ e) => (e instanceof Error && e.message) || "It did not change.";

/** The noted switches that are off still and can be turned on: one that has to be set up first (no figures, no PIN) is not offered for ever. */
const noted = (/** @type {TradingService} */ trading, /** @type {Control[]} */ all) => {
  const note = trading.allOffNote();
  return note ? all.filter((c) => !c.on && !c.main && !c.locked && note.ids.includes(c.id)) : [];
};

/**
 * What the schedule does with Trading once it is back, said before the press and after it: "" (Trading is ON, or the schedule is not
 * among them), "at" (it turns Trading ON at its time today), "next" (the session has begun: Trading stays OFF today).
 */
function scheduleBack(/** @type {TradingService} */ trading, /** @type {Control[]} */ which) {
  const st = trading.status();
  if (st.enabled || !which.some((c) => c.id === "schedule")) return "";
  const a = st.auto;
  const now = trading.now();
  const at = (/** @type {string} */ hhmm) => Date.parse(`${a.today.day}T${hhmm}:00+05:30`);
  if (!a.today.trading || now >= at(a.off)) return "next";
  return now >= at(a.on) ? "next" : "at";
}
const clock = (/** @type {string} */ hhmm) => `${Number(hhmm.slice(0, 2)) % 12 || 12}:${hhmm.slice(3, 5)} ${Number(hhmm.slice(0, 2)) < 12 ? "AM" : "PM"}`;
const scheduleWords = (/** @type {string} */ how, /** @type {TradingService} */ trading) =>
  how === "at" ? `Its schedule turns Trading ON at ${clock(trading.status().auto.on)} today.` : how === "next" ? "Trading stays OFF today until you switch it ON yourself; its schedule starts it from the next trading day." : "";

/** What "turn all off" switched off and is off still: { at, labels }, or null when there is nothing to turn on again. */
function toTurnBack(/** @type {TradingService} */ trading, /** @type {Control[]} */ all) {
  const note = trading.allOffNote();
  const rest = noted(trading, all);
  if (!note || !rest.length) return null;
  // the Risk Guardian that was Live comes back as trailing stops only: going Live takes its own typed words
  const live = note.was && note.was.trail === "live" && rest.some((c) => c.id === "trail");
  return { at: note.at, labels: rest.map((c) => c.label), trading: scheduleWords(scheduleBack(trading, rest), trading), live: Boolean(live) };
}

/** Sets each of these switches, then reads the whole list again: what does not stand as asked is returned with its reason. */
async function setEach(/** @type {Parts} */ parts, /** @type {Control[]} */ which, /** @type {boolean} */ on, /** @type {Who} */ { by = "", owner = false }) {
  /** @type {Map<string, string>} */ const why = new Map();
  for (const c of which) {
    try {
      if (c.owner && !owner) throw new ControlError("Only the owner can change this switch.", "owner_only", 403);
      if (on && c.locked) throw new ControlError(c.text || "It has to be set up first.", "not_set_up", 409);
      await c.set(on, by, owner);
    } catch (e) {
      why.set(c.id, reason(e)); // the others are still switched
    }
  }
  const now = list(parts);
  const ids = which.map((c) => c.id);
  const missed = now.filter((c) => c.on !== on && ids.includes(c.id)).map((c) => ({ id: c.id, label: c.label, why: why.get(c.id) || "It did not change." }));
  return { done: ids.filter((id) => !missed.some((m) => m.id === id)), missed };
}

/** Every switch OFF. The schedule goes first and Trading next, so that nothing is sent, and nothing turns Trading on, from then on. */
async function allOff(/** @type {Parts} */ parts, /** @type {Who} */ who) {
  const rank = (/** @type {Control} */ c) => (c.id === "schedule" ? 0 : c.main ? 1 : 2);
  const all = list(parts);
  const on = all.filter((c) => c.on).map((c) => c.id);
  const trail = all.find((c) => c.id === "trail");
  // Trading is set even when it is OFF already: OFF by the schedule still lets the stop of a waiting entry go, OFF by hand sends nothing
  const { done, missed } = await setEach(parts, all.filter((c) => c.on || c.main).sort((a, b) => rank(a) - rank(b)), false, who);
  const off = done.filter((id) => id !== "trading" && on.includes(id));
  parts.trading.noteAllOff(off, who.by || "", off.includes("trail") && trail && trail.mode === "live" ? { trail: "live" } : {});
  return { on: false, count: done.filter((id) => on.includes(id)).length, missed };
}

/** What "turn all off" switched off, ON again: all but Trading, which is asked about by itself. */
async function allBack(/** @type {Parts} */ parts, /** @type {Who} */ who) {
  const note = parts.trading.allOffNote();
  const which = noted(parts.trading, list(parts));
  if (!which.length) throw new ControlError("Nothing was turned off in one press that is still off.", "nothing", 409);
  // The schedule brought back after its ON time found Trading OFF and not switched by hand since then, and turned it ON within twenty
  // seconds of a press that says "Trading is not among them". Trading is stamped OFF by this press: the schedule leaves it for today.
  const how = scheduleBack(parts.trading, which);
  if (how === "next") parts.trading.setSwitch(false, who.by || "");
  const { done, missed } = await setEach(parts, which, true, who);
  const live = Boolean(note && note.was && note.was.trail === "live" && done.includes("trail"));
  // only what could not be turned on stays noted: one that is back and switched off by hand later is not offered again
  parts.trading.leftAllOff(missed.map((m) => m.id));
  return { on: true, count: done.length, missed, trading: done.includes("schedule") ? scheduleWords(how, parts.trading) : "", live };
}

/** One switch, by its id, or "all". Its own part decides; what it refuses is said in its own words. */
async function put(/** @type {Parts} */ parts, /** @type {string} */ id, /** @type {unknown} */ on, /** @type {Who} */ { by = "", owner = false } = {}) {
  if (typeof on !== "boolean") throw new ControlError("Say on or off.");
  if (id === "all") {
    const all = await (on ? allBack : allOff)(parts, { by, owner });
    return { ...view(parts), all };
  }
  const c = list(parts).find((x) => x.id === id);
  if (!c) throw new ControlError("There is no such switch here.", "unknown_switch", 404);
  if (c.owner && !owner) throw new ControlError("Only the owner can change this switch.", "owner_only", 403);
  if (on && c.locked) throw new ControlError(c.text || "It has to be set up first.", "not_set_up", 409);
  await c.set(on, by, owner);
  // read again from the part that obeys it: "switched" is said only when it stands so
  if (list(parts).some((x) => x.id === id && x.on !== on)) throw new ControlError(`${c.label} is still ${on ? "OFF" : "ON"}: the change did not take. Press it again.`, "not_taken", 409);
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
/** @typedef {{ by?: string, owner?: boolean }} Who */

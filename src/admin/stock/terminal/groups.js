// The terminal's workspaces as six entries (31 Dec 2026): fourteen names in a row were a list to read, not a bar to use. What a trade needs
// (Watchlist, Desk, Positions, Now) has an entry of its own; the rest stand behind Prepare and Review, whose pages follow in the same row
// once one of them is open. Nothing moved: every address, the keys 1–9, the order and what is hidden under Customize are as they were.

const KEY = "vpt.terminal.group";
const DIRECT = "Trade";

/** @param views the workspaces shown, in order, each with its `group` @returns [{ id, label, view }] or [{ id, label, views }] for a group */
export function entriesOf(views) {
  const out = [];
  const at = new Map();
  for (const v of views) {
    if (!v.group || v.group === DIRECT) out.push({ id: v.id, label: v.label, view: v });
    else if (at.has(v.group)) at.get(v.group).views.push(v);
    else {
      const g = { id: `group-${v.group}`, label: v.group, views: [v] };
      at.set(v.group, g);
      out.push(g);
    }
  }
  // a group left with one page (the others are hidden, or not this person's) is that page
  return out.map((e) => (e.views && e.views.length === 1 ? { id: e.views[0].id, label: e.views[0].label, view: e.views[0] } : e));
}

const kept = () => {
  try {
    const x = JSON.parse(window.localStorage.getItem(KEY) || "{}");
    return x && typeof x === "object" ? x : {};
  } catch (_) {
    return {};
  }
};

/** The page a group opens on: the one used last, else its first. */
export function pageOf(entry) {
  const last = kept()[entry.label];
  return (entry.views.find((v) => v.id === last) || entry.views[0]).id;
}

/** Keep which page of its group is open. @param v the open workspace */
export function rememberPage(v) {
  if (!v || !v.group || v.group === DIRECT) return;
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ ...kept(), [v.group]: v.id }));
  } catch (_) {
    /* private mode: the group opens on its first page */
  }
}

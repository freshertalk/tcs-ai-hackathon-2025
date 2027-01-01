// Sections that moved to the page where they are used (1 Jan 2027, docs/architecture/70). An address saved before the move still opens the
// section: { "view", or "view/part": [the page, its section] }.
const MOVED = {
  advisor: ["research", "advisor"],
  "advisor/record": ["record", "advisor"],
  indices: ["calendar", "indices"],
  "research/scanner": ["screener", "live"],
  "research/autopilot": ["now", "systems"],
  "research/records": ["record", "forecasts"],
  "analyzer/market": ["now", ""],
};

/** @param {URLSearchParams} params the address @returns {URLSearchParams | null} the address it has now, or null when it has not moved */
export function movedTo(params) {
  const view = params.get("view") || "analyzer";
  const to = MOVED[`${view}/${params.get("part") || ""}`] || MOVED[view];
  if (!to) return null;
  const next = new URLSearchParams(params);
  next.set("view", to[0]);
  if (to[1]) next.set("part", to[1]);
  else next.delete("part");
  return next;
}

// The terminal's workspaces, by the id the terminal knows them by — for the pages outside the terminal that list them
// (/vdesk and its Customize card). The terminal itself keeps the full descriptions (stock/StockReport.jsx).
//   superOnly  the owner's alone
//   traderOk   …except for a person who has their own Zerodha account here: they get this one too (it shows THEIR account)

export const WORKSPACE_LIST = [
  // the same order as the terminal's row of tabs (stock/StockReport.jsx, by use since 27 Dec 2026)
  { id: "watchlist", label: "Watchlist" },
  { id: "analyzer", label: "Desk" },
  { id: "account", label: "Positions", superOnly: true, traderOk: true },
  { id: "now", label: "Now" },
  { id: "setup", label: "Trade setup" },
  { id: "research", label: "Research" },
  { id: "screener", label: "Screener" },
  { id: "advisor", label: "Advisor" },
  { id: "journal", label: "Journal", superOnly: true },
  { id: "debrief", label: "Debrief" },
  { id: "analysis", label: "Trade Analysis", superOnly: true },
  { id: "paper", label: "Paper" },
  { id: "indices", label: "Indices" },
  { id: "calendar", label: "Calendar" },
  // opened from /vdesk in their own tab (27 Nov 2026), not in the terminal's row of workspaces
  { id: "learning", label: "Vinaypedia", offNav: true },
  { id: "engine", label: "AI Engine", offNav: true },
  { id: "document", label: "Document", offNav: true },
];

/** May this person open this workspace? (What they have HIDDEN is their preference; this is their right.) */
export const mayOpen = (w, user) => !w.superOnly || Boolean(user && (user.role === "superadmin" || (w.traderOk && user.trader)));

/** The workspaces a person may open. */
export const workspacesFor = (user) => WORKSPACE_LIST.filter((w) => mayOpen(w, user));

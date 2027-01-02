// What the sidebar's groups hold. Each line is words: a press sends them, as if they were typed, so the answer, the card before a
// change and the record are the same either way. tradeai/Brain.test.js checks that TradeAI's rules know every one of them.

/** @returns [{ id, name, items: [{ label, say, tone? }] }] */
export const sideGroups = ({ owner, sym }) =>
  [
    owner && {
      id: "quick",
      name: "Quick actions",
      items: [
        { label: "Positions", say: "Show my positions" },
        { label: "Orders", say: "Today's orders" },
        { label: "Today's P&L", say: "Today's P&L" },
        { label: "Watchlists", say: "Show my watchlist" },
        { label: "Alerts", say: "Show my alerts" },
        { label: "Square off all…", say: "Square off all", tone: "sell" },
      ],
    },
    {
      id: "market",
      name: "Market",
      items: [
        { label: "Status and time to close", say: "Is the market open?" },
        { label: "NIFTY and the market", say: "How is the market?" },
        { label: "Sectors", say: "Which sectors are strong today?" },
        { label: "India VIX", say: "What is India VIX now?" },
        { label: "Top gainers", say: "Top gainers" },
        { label: "Top losers", say: "Top losers" },
        owner && { label: "My open stocks", say: "Show my positions" },
      ].filter(Boolean),
    },
    {
      id: "modules",
      name: "Modules",
      items: [
        { label: "Desk Screen", say: `${sym} price, levels and forecast` },
        { label: "Advisory", say: "Which stocks today?" },
        { label: "Trade Setup", say: "Trade setup" },
        { label: "Research", say: `How has ${sym} behaved over the year?` },
        { label: "Screener", say: "Volume shockers" },
        { label: "News", say: "Latest news" },
      ],
    },
    { id: "saved", name: "Saved questions" },
    { id: "timed", name: "Scheduled questions" },
    {
      id: "reports",
      name: "Reports",
      items: [
        { label: "Daily summary", say: "Today's summary" },
        { label: "Trade journal", say: "My results this month" },
        { label: "Accuracy scorecard", say: "How accurate are the forecasts?" },
      ],
    },
    { id: "status", name: "Status" },
    { id: "prefs", name: "Preferences" },
    { id: "help", name: "Help" },
  ].filter(Boolean);

// one press puts these in the schedule; each is answered from DrishtiAI's own data, no AI
export const TIMED = [
  { time: "09:20", ask: "How is the market?", label: "9:20 briefing" },
  { time: "15:10", ask: "Show my positions", label: "3:10 position review" },
];

export const KEYS = [
  ["Enter", "Send"],
  ["Shift Enter", "New line"],
  ["/", "Go to the box"],
  ["Ctrl Shift O", "New chat"],
  ["Esc", "Stop the answer"],
  ["@", "Pick a stock"],
];

// The canvas scenes, in ONE file so they travel in one small download that arrives after the page has drawn its
// numbers (the pages ask for it with React.lazy): the 3D order book on the Desk, the 3D skyline (the
// Watchlist's stocks, the Now page's sectors) and the day's P&L path on Positions.
export { default as DepthScene } from "./DepthScene";
export { default as Skyline } from "./Skyline";
export { default as DayPath } from "./DayPath";
// 28 Dec 2026: a table of figures as a city you can turn (Journal, Indices, Expenses, Loans, the option chain)
export { default as City } from "./City";

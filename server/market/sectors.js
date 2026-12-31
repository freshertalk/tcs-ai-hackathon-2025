"use strict";
// Which sector a large NSE stock belongs to — for the risk gate's concentration check (do not put the whole book into
// banks, however good each setup looks) and for the correlation hint. Zerodha does not supply sectors, so this is a
// plain table for the NIFTY 200 (the old symbol stays beside the new one after a change of name or a demerger), and
// NSE's own sector indices say the rest (below); anything else is "Other" and is simply not counted as a
// concentration. Group names follow the NSE sector indices.

const GROUPS = {
  Banks: "HDFCBANK ICICIBANK SBIN KOTAKBANK AXISBANK INDUSINDBK BANKBARODA PNB CANBK UNIONBANK IDFCFIRSTB FEDERALBNK AUBANK BANDHANBNK",
  "Financial services": "BAJFINANCE BAJAJFINSV SHRIRAMFIN HDFCLIFE SBILIFE ICICIGI ICICIPRULI CHOLAFIN MUTHOOTFIN PFC RECLTD LICI JIOFIN SBICARD HDFCAMC BAJAJHLDNG IRFC IREDA TATACAP ABCAPITAL LTF M&MFIN 360ONE MOTILALOFS ICICIAMC GROWW MCX BSE PAYTM POLICYBZR",
  IT: "TCS INFY HCLTECH WIPRO TECHM LTIM LTM PERSISTENT COFORGE MPHASIS OFSS",
  Auto: "MARUTI TATAMOTORS TMPV TMCV M&M BAJAJ-AUTO EICHERMOT HEROMOTOCO TVSMOTOR ASHOKLEY BOSCHLTD MOTHERSON HYUNDAI MRF EXIDEIND",
  FMCG: "HINDUNILVR ITC NESTLEIND BRITANNIA TATACONSUM DABUR GODREJCP MARICO COLPAL VBL",
  Pharma: "SUNPHARMA DRREDDY CIPLA DIVISLAB APOLLOHOSP LUPIN TORNTPHARM ZYDUSLIFE MAXHEALTH AUROPHARMA",
  "Metals & mining": "TATASTEEL JSWSTEEL HINDALCO VEDL COALINDIA NMDC JINDALSTEL SAIL HINDCOPPER NATIONALUM",
  "Oil, gas & power": "RELIANCE ONGC BPCL IOC GAIL NTPC POWERGRID ADANIGREEN ADANIPOWER ADANIENSOL TATAPOWER HINDPETRO COALINDIA WAAREEENER PREMIERENE",
  "Infra & capital goods": "LT ADANIPORTS ADANIENT SIEMENS ENRIN ABB POWERINDIA HAL BEL BDL MAZDOCK COCHINSHIP SOLARINDS CGPOWER CUMMINSIND POLYCAB KEI APARINDS RVNL CONCOR GMRAIRPORT ASTRAL SUPREMEIND DLF GODREJPROP LODHA ULTRACEMCO GRASIM AMBUJACEM SHREECEM",
  "Consumer & retail": "TITAN ASIANPAINT TRENT DMART VMM PIDILITIND HAVELLS ZOMATO ETERNAL SWIGGY NYKAA MEESHO LENSKART NAUKRI JUBLFOOD INDHOTEL PAGEIND IRCTC INDIGO",
  Telecom: "BHARTIARTL IDEA INDUSTOWER TATACOMM",
  Chemicals: "SRF PIIND UPL TATACHEM DEEPAKNTR AARTIIND NAVINFLUOR ATUL",
};

/** @type {Map<string, string>} */ const MAP = new Map();
for (const [sector, list] of Object.entries(GROUPS)) for (const s of list.split(" ")) if (!MAP.has(s)) MAP.set(s, sector);

// 31 Dec 2026: the table above names about 120 stocks, and 17 of the NIFTY 100 were not among them (new listings, new symbols
// after a demerger or a change of name): for those the concentration checks counted nothing and the sector's index was not
// read. NSE's own sector indices say the rest (index-snapshots.json, the lists the desk already keeps). The hand table goes
// first; then the narrow indices before the wide ones (Financial Services holds the banks too, Energy holds Oil & Gas).
const BY_INDEX = [
  ["niftypsubank", "Banks"],
  ["niftyprivatebank", "Banks"],
  ["niftybank", "Banks"],
  ["niftyit", "IT"],
  ["niftyauto", "Auto"],
  ["niftyfmcg", "FMCG"],
  ["niftypharma", "Pharma"],
  ["niftyhealthcare", "Pharma"],
  ["niftymetal", "Metals & mining"],
  ["niftyrealty", "Infra & capital goods"],
  ["niftyconsumerdurables", "Consumer & retail"],
  ["niftymedia", "Media"],
  ["niftyoilgas", "Oil, gas & power"],
  ["niftyenergy", "Oil, gas & power"],
  ["niftyfinance", "Financial services"],
];
try {
  const lists = require("./index-snapshots.json").indices || {};
  for (const [id, sector] of BY_INDEX) for (const s of /** @type {Record<string, string[]>} */ (lists)[id] || []) if (!MAP.has(s)) MAP.set(s, sector);
} catch (_) {
  /* the hand table alone */
}

/** The sector of a stock, or "Other". */
const sectorOf = (/** @type {string} */ symbol) => MAP.get(String(symbol || "").toUpperCase()) || "Other";

module.exports = { sectorOf, GROUPS };

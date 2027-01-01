"use strict";
// Chat Trade evaluation · the stocks the mock Kite server lists while the evaluation runs (docs/architecture/28-chat-trade.md,
// section 11). Prices are round fixtures for the mock, not market data. ACMETEX and SHIVPOLY are made-up companies that the mock
// leaves off Zerodha's intraday list, to test the refusal of stocks that cannot be traded intraday. NIFTYBEES is an ETF (off by
// default in chat trading).

/** @type {Record<string, [price: number, leverage: number | null, name: string]>} */
const STOCKS = {
  SBIN: [800, 5, "STATE BANK OF INDIA"],
  HDFCBANK: [1700, 5, "HDFC BANK"],
  HDFCLIFE: [650, 5, "HDFC LIFE INSURANCE COMPANY"],
  ICICIBANK: [1250, 5, "ICICI BANK"],
  AXISBANK: [1150, 5, "AXIS BANK"],
  KOTAKBANK: [1800, 5, "KOTAK MAHINDRA BANK"],
  INFY: [1500, 5, "INFOSYS"],
  TCS: [3400, 5, "TATA CONSULTANCY SERVICES"],
  WIPRO: [260, 5, "WIPRO"],
  HCLTECH: [1600, 5, "HCL TECHNOLOGIES"],
  RELIANCE: [1300, 5, "RELIANCE INDUSTRIES"],
  TATAMOTORS: [700, 5, "TATA MOTORS"],
  TATASTEEL: [150, 5, "TATA STEEL"],
  TATAPOWER: [390, 5, "TATA POWER COMPANY"],
  ITC: [420, 5, "ITC"],
  LT: [3600, 5, "LARSEN & TOUBRO"],
  BAJFINANCE: [900, 5, "BAJAJ FINANCE"],
  BAJAJFINSV: [1900, 5, "BAJAJ FINSERV"],
  MARUTI: [12500, 5, "MARUTI SUZUKI INDIA"],
  BHARTIARTL: [2000, 5, "BHARTI AIRTEL"],
  ADANIENT: [2400, 5, "ADANI ENTERPRISES"],
  ADANIPORTS: [1400, 5, "ADANI PORTS AND SPECIAL ECONOMIC ZONE"],
  SUNPHARMA: [1750, 5, "SUN PHARMACEUTICAL INDUSTRIES"],
  ONGC: [240, 5, "OIL AND NATURAL GAS CORPORATION"],
  NTPC: [340, 5, "NTPC"],
  COALINDIA: [380, 5, "COAL INDIA"],
  IDEA: [9, 5, "VODAFONE IDEA"],
  YESBANK: [20, 5, "YES BANK"],
  NIFTYBEES: [280, 5, "NIPPON INDIA ETF NIFTY BEES"],
  ACMETEX: [55, null, "ACME TEXTILES"],
  SHIVPOLY: [33, null, "SHIV POLYMERS"],
};

/** NSE's tick by price band, as the mock lists it. */
const tickOf = (/** @type {number} */ p) => (p < 250 ? 0.01 : p < 1000 ? 0.05 : p < 5000 ? 0.1 : p < 10000 ? 0.5 : p < 20000 ? 1 : 5);

module.exports = { STOCKS, tickOf };

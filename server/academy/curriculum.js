"use strict";
// Market Academy's curriculum (29 Nov 2026): the owner's teaching plan, from zero to professional level. It is FIXED HERE, in
// code: the AI only writes the text for what is listed, so no model can skip a topic, reorder the course or invent a module.
//
//   module  → numbered 1…16
//   chapter → numbered 1.1, 1.2…      id "m1c1"
//   sub     → numbered 1.1.1…         the headings the chapter's detailed explanation must cover, one section each
//   terms   → the term cards this chapter teaches (each term belongs to exactly one chapter)
//   rules   → topics whose facts CHANGE (lot sizes, expiries, charges, timings, regulations): the chapter carries the
//             "verify at the official source" card (official.js) instead of letting model text state them as current
//   note    → what the writer must not miss in this chapter
//   figures → hand-drawn diagrams the page shows beside the text (src/admin/academy/figures.jsx)
//   fixed   → hand-written tables that are facts of logic, never left to a model
//
// Pure data and lookups: no AI, no network, no clock.

const split = (/** @type {string} */ s) =>
  String(s || "")
    .split("|")
    .map((x) => x.trim())
    .filter(Boolean);

const ch = (/** @type {string} */ title, /** @type {string} */ subs, /** @type {string} */ terms, /** @type {Extra} */ extra = {}) => ({ title, subs: split(subs), terms: split(terms), rules: [], figures: [], note: "", ...extra });

/** The four price / open-interest positions: arithmetic, not opinion, so it is written by hand. */
const FOUR_CASES = {
  title: "The four price and open-interest cases",
  columns: ["Price", "Open interest (OI)", "Name", "What traders are most likely doing", "Usual reading", "Bias"],
  rows: [
    ["Up", "Up", "Long build-up", "New positions are being opened while price rises: buyers are the more eager side", "Fresh buying interest supports the rise", "Bullish"],
    ["Down", "Up", "Short build-up", "New positions are being opened while price falls: sellers are the more eager side", "Fresh selling interest supports the fall", "Bearish"],
    ["Up", "Down", "Short covering", "Old short positions are being bought back to close", "The rise comes from exits, so it can fade once covering ends", "Bullish for now, weaker than a long build-up"],
    ["Down", "Down", "Long unwinding", "Old long positions are being sold to close", "The fall comes from exits, so it can slow once unwinding ends", "Bearish for now, weaker than a short build-up"],
  ],
  note: "Every futures contract has one buyer and one seller, so OI never says on its own who started the trade. These names are the usual interpretation of price and OI together, not a proven fact about any trader. Expiry-week rollover, spreads and hedges can make OI move with no view on direction.",
};

const MODULES = /** @type {ModuleRow[]} */ (/** @type {unknown} */ ([
  {
    id: 1,
    title: "Stock Market Fundamentals",
    goal: "Understand what a share is, how shares come to market, who runs the market and how an order becomes a trade.",
    chapters: [
      ch("What the stock market is", "Stock market, stock, share and equity|What owning a share really means|Why companies issue shares|Why share prices move up and down", "Stock Market|Stock|Share|Equity|Shareholder|Share Price|Demand and Supply"),
      ch("How shares reach investors", "Primary market and secondary market|Initial public offer (IPO) step by step|Follow-on public offer (FPO) and offer for sale (OFS)|SME IPOs and how they differ", "Primary Market|Secondary Market|IPO|FPO|OFS|SME IPO", { rules: ["ipo"] }),
      ch("The institutions of the market", "What a stock exchange does|NSE and BSE|SEBI, the market regulator|Brokers|Depositories: NSDL and CDSL", "Stock Exchange|NSE|BSE|SEBI|Broker|Depository|NSDL|CDSL", { rules: ["regulators"] }),
      ch("Your accounts and your orders", "Demat account and trading account|Ticker symbols|Market orders|Limit orders|Stop-loss orders", "Demat Account|Trading Account|Ticker Symbol|Market Order|Limit Order|Stop-Loss Order", { rules: ["orders"] }),
      ch("Liquidity, volatility and company size", "Liquidity|Volatility|Market capitalisation|Large-cap, mid-cap and small-cap companies|Free-float market capitalisation", "Liquidity|Volatility|Market Capitalisation|Large-Cap|Mid-Cap|Small-Cap|Free-Float Market Capitalisation", { rules: ["indices"] }),
      ch("What a share is worth", "Face value|Book value|Intrinsic value|Market price compared with value", "Face Value|Book Value|Intrinsic Value|Market Price"),
      ch("Corporate actions", "Dividends|Bonus shares|Stock splits|Rights issues|Share buybacks", "Corporate Action|Dividend|Bonus Issue|Stock Split|Rights Issue|Buyback|Record Date|Ex-Date", { rules: ["corporate"] }),
      ch("Circuit breakers and price bands", "Why price limits exist|Upper circuit and lower circuit of a single stock|Market-wide circuit breakers", "Circuit Breaker|Upper Circuit|Lower Circuit|Price Band", { rules: ["circuits"] }),
    ],
  },
  {
    id: 2,
    title: "Indian Indices",
    goal: "Read NIFTY 50, SENSEX and the sector indices: what each one holds, how it is calculated and what its move says.",
    note: "Always write index names in full and keep the word NIFTY (for example NIFTY BANK, never just Bank). For each index say what it represents, what kind of constituents it holds and how they are selected, how it is calculated, what moves it, what it says about the economy, how traders use it and how it relates to NIFTY 50 and SENSEX. Do not state current constituents, weights or the number of stocks as today's fact: they change at index reviews.",
    chapters: [
      ch("How an index works", "What an index is and what it represents|How constituents are selected|Free-float market-capitalisation weighting and the index calculation|Rebalancing, entry and exit|Broad-market, sectoral, thematic, strategy and market-cap indices", "Index|Index Constituent|Index Weight|Index Rebalancing|Broad-Market Index|Sectoral Index|Thematic Index|Strategy Index|Market-Cap Index|Base Value", { rules: ["indices"] }),
      ch("NIFTY 50 and SENSEX", "NIFTY 50|SENSEX|How NIFTY 50 and SENSEX are alike and how they differ|How traders and investors use them", "NIFTY 50|SENSEX|Benchmark Index|Heavyweight Stock|Index Points", { rules: ["indices"] }),
      ch("The wider large-cap indices", "NIFTY NEXT 50|NIFTY 100|NIFTY 200|NIFTY 500", "NIFTY NEXT 50|NIFTY 100|NIFTY 200|NIFTY 500", { rules: ["indices"] }),
      ch("Mid-cap and small-cap indices", "NIFTY MIDCAP 50, NIFTY MIDCAP 100 and NIFTY MIDCAP 150|NIFTY SMALLCAP 50, NIFTY SMALLCAP 100 and NIFTY SMALLCAP 250|What they say about risk appetite", "NIFTY MIDCAP 50|NIFTY MIDCAP 100|NIFTY MIDCAP 150|NIFTY SMALLCAP 50|NIFTY SMALLCAP 100|NIFTY SMALLCAP 250|Risk Appetite", { rules: ["indices"] }),
      ch("Banking and financial indices", "NIFTY BANK|NIFTY FINANCIAL SERVICES and NIFTY FINANCIAL SERVICES 25/50|NIFTY PRIVATE BANK and NIFTY PSU BANK|NIFTY MIDSMALL FINANCIAL SERVICES", "NIFTY BANK|NIFTY FINANCIAL SERVICES|NIFTY FINANCIAL SERVICES 25/50|NIFTY PRIVATE BANK|NIFTY PSU BANK|NIFTY MIDSMALL FINANCIAL SERVICES", { rules: ["indices"] }),
      ch("Technology, auto and health sector indices", "NIFTY IT|NIFTY AUTO|NIFTY PHARMA and NIFTY HEALTHCARE INDEX|NIFTY FMCG|NIFTY CONSUMER DURABLES|NIFTY MEDIA", "NIFTY IT|NIFTY AUTO|NIFTY PHARMA|NIFTY HEALTHCARE INDEX|NIFTY FMCG|NIFTY CONSUMER DURABLES|NIFTY MEDIA", { rules: ["indices"] }),
      ch("Cyclical and resource sector indices", "NIFTY METAL|NIFTY REALTY|NIFTY ENERGY and NIFTY OIL AND GAS|NIFTY CHEMICALS|NIFTY INFRASTRUCTURE|NIFTY COMMODITIES", "NIFTY METAL|NIFTY REALTY|NIFTY ENERGY|NIFTY OIL AND GAS|NIFTY CHEMICALS|NIFTY INFRASTRUCTURE|NIFTY COMMODITIES|Cyclical Sector|Defensive Sector", { rules: ["indices"] }),
      ch("BSE indices and reading sectors together", "BSE broad-market indices|Relevant BSE sector indices such as BSE BANKEX|Comparing NSE and BSE sector indices|Reading the market from many indices at once", "BSE BANKEX|BSE 100|BSE 500|BSE MidCap|BSE SmallCap", { rules: ["indices"], note: "BSE index names have changed over time (for example the removal of the S&P prefix); tell the reader to confirm current names at BSE Indices." }),
    ],
  },
  {
    id: 3,
    title: "Market Participants",
    goal: "Know who trades, why they trade and how their buying and selling moves prices.",
    note: "For every participant say who they are, why they trade, how long they usually hold and how their buying and selling can affect prices. 'Operator' is market slang: explain that manipulation is illegal, how to stay away from it, and never teach how to do it.",
    chapters: [
      ch("Individual investors and traders", "Retail participants|High-net-worth individuals (HNI)|Promoters and public shareholders", "Retail Investor|HNI|Promoter|Public Shareholder|Shareholding Pattern", { rules: ["regulators"] }),
      ch("Institutions and foreign investors", "Institutional investors|Domestic institutional investors (DII) and mutual funds|Foreign institutional investors (FII) and foreign portfolio investors (FPI)|Hedge funds", "Institutional Investor|DII|Mutual Fund|FII|FPI|Hedge Fund|Insurance Company as Investor", { rules: ["regulators"] }),
      ch("Traders and market intermediaries", "Proprietary traders|Market makers|Brokers as participants|Algorithmic traders and high-frequency trading (HFT)|Operators and market manipulation", "Proprietary Trader|Market Maker|Algorithmic Trading|High-Frequency Trading|Operator|Market Manipulation|Pump and Dump", { rules: ["regulators"] }),
    ],
  },
  {
    id: 4,
    title: "Fundamental Analysis",
    goal: "Read a company's numbers and tell a strong business from a weak one.",
    note: "Every ratio needs its formula, a worked rupee example with a hypothetical company, what a high or low value can mean, why it differs by industry (banks differ a lot) and how it can mislead.",
    chapters: [
      ch("The three financial statements", "The balance sheet|The profit and loss statement|The cash flow statement|How the three connect", "Balance Sheet|Profit and Loss Statement|Cash Flow Statement|Assets|Liabilities|Shareholders' Funds"),
      ch("Revenue and profit", "Revenue|Operating profit, EBITDA and EBIT|Net profit|Margins|Earnings per share (EPS)", "Revenue|Operating Profit|EBITDA|EBIT|Net Profit|Profit Margin|EPS"),
      ch("Valuation ratios", "P/E and forward P/E|P/B and book value per share|P/S|Dividend yield|Enterprise value and EV/EBITDA", "P/E Ratio|Forward P/E|P/B Ratio|Book Value Per Share|P/S Ratio|Dividend Yield|Enterprise Value|EV/EBITDA"),
      ch("Returns, debt and liquidity ratios", "Return on equity (ROE)|Return on capital employed (ROCE) and return on assets (ROA)|Debt-to-equity|Current ratio and quick ratio", "ROE|ROCE|ROA|Debt-to-Equity Ratio|Current Ratio|Quick Ratio|Interest Coverage Ratio"),
      ch("Cash flow", "Operating cash flow|Free cash flow|Why profit and cash can differ", "Operating Cash Flow|Free Cash Flow|Capital Expenditure|Working Capital"),
      ch("Ownership and governance", "Promoter holding|Pledged shares|Institutional holding|Corporate governance and warning signs", "Promoter Holding|Pledged Shares|Institutional Holding|Corporate Governance|Related-Party Transaction|Auditor's Report"),
      ch("Results, reports and growth", "Quarterly results and how to read them|Annual reports|Earnings growth: year on year and quarter on quarter|Guidance and the market's expectations", "Quarterly Results|Annual Report|Earnings Growth|YoY Growth|QoQ Growth|Management Guidance|Earnings Surprise", { rules: ["results"] }),
      ch("Judging the company and its price", "Valuation methods in simple words|Intrinsic value and margin of safety|A checklist for a strong company and a weak company|Value traps and expensive quality", "Valuation|Discounted Cash Flow|Margin of Safety|Value Trap|Economic Moat"),
    ],
  },
  {
    id: 5,
    title: "Technical Analysis",
    goal: "Read price charts: candles, trends, levels and patterns — and know when they fail.",
    chapters: [
      ch("Charts and candles", "What technical analysis is and its limits|Open, high, low and close (OHLC)|Green and red candles, bodies and wicks|Time frames", "Technical Analysis|Candlestick|OHLC|Bullish Candle|Bearish Candle|Candle Body|Wick|Time Frame", { figures: ["candle-anatomy"] }),
      ch("Single-candle patterns", "Doji|Hammer and Hanging Man|Inverted Hammer and Shooting Star|Marubozu and Spinning Top", "Doji|Hammer|Hanging Man|Inverted Hammer|Shooting Star|Marubozu|Spinning Top", { figures: ["doji", "hammer", "hanging-man", "inverted-hammer", "shooting-star", "marubozu", "spinning-top"] }),
      ch("Patterns of two and three candles", "Bullish engulfing and bearish engulfing|Morning Star and Evening Star|Inside Bar and Outside Bar|Confirmation and context", "Bullish Engulfing|Bearish Engulfing|Morning Star|Evening Star|Inside Bar|Outside Bar|Confirmation", { figures: ["bullish-engulfing", "bearish-engulfing", "morning-star", "evening-star", "inside-bar", "outside-bar"] }),
      ch("Chart types", "Candlestick, line and bar charts|Heikin Ashi|Renko|Point and Figure", "Line Chart|Bar Chart|Heikin Ashi|Renko Chart|Point and Figure Chart"),
      ch("Support, resistance and trendlines", "Support and resistance|Trendlines|Breakout, breakdown and retest|Pullback and reversal|Consolidation and sideways markets", "Support|Resistance|Trendline|Breakout|Breakdown|Retest|Pullback|Reversal|Consolidation"),
      ch("Trend and market structure", "Higher highs and higher lows|Lower highs and lower lows|Market structure and how it breaks|Using more than one time frame", "Uptrend|Downtrend|Higher High|Higher Low|Lower High|Lower Low|Market Structure|Multi-Time-Frame Analysis"),
      ch("Zones, volume and traps", "Supply and demand zones|Volume with price|Fake breakouts|Liquidity sweeps and stop hunts", "Supply Zone|Demand Zone|Volume Confirmation|Fake Breakout|Liquidity Sweep|Stop Hunt"),
      ch("Reversal chart patterns", "Head and Shoulders and Inverse Head and Shoulders|Double Top and Double Bottom|Triple Top and Triple Bottom|Neckline, target and failure", "Head and Shoulders|Inverse Head and Shoulders|Double Top|Double Bottom|Triple Top|Triple Bottom|Neckline", { figures: ["head-shoulders", "inverse-head-shoulders", "double-top", "double-bottom", "triple-top", "triple-bottom"] }),
      ch("Continuation and range patterns", "Ascending, descending and symmetrical triangles|Flag and pennant|Cup and handle|Wedges|Rectangle", "Ascending Triangle|Descending Triangle|Symmetrical Triangle|Flag Pattern|Pennant|Cup and Handle|Rising Wedge|Falling Wedge|Rectangle Pattern", { figures: ["ascending-triangle", "descending-triangle", "symmetrical-triangle", "flag", "pennant", "cup-handle", "rising-wedge", "falling-wedge", "rectangle"] }),
    ],
  },
  {
    id: 6,
    title: "Technical Indicators",
    goal: "Know what each indicator measures, how it is calculated, what it can and cannot tell you.",
    note: "For EVERY indicator in this chapter give: full form, what it measures, why it was developed, how it is calculated (formula in plain words plus a small numeric example), its values and common thresholds, bullish signals, bearish signals, false signals and limitations, which indicators it combines with, and an NSE-style hypothetical example tying the reading to price movement. An indicator is evidence, never a guaranteed buy or sell signal.",
    chapters: [
      ch("Relative Strength Index (RSI)", "What RSI measures and why it was developed|How RSI is calculated|RSI 30, 50 and 70 and what they do and do not mean|Bullish and bearish divergence|RSI in trending and sideways markets", "RSI|Overbought|Oversold|Bullish Divergence|Bearish Divergence", { note: "Explain RSI 30, 50 and 70 with numbers, why RSI can stay above 70 in a strong uptrend or below 30 in a strong downtrend, and both bullish and bearish divergence with a worked example." }),
      ch("MACD", "MACD line, signal line and histogram|Calculation|Crossovers, zero line and divergence|Lag and false signals", "MACD|MACD Signal Line|MACD Histogram|MACD Crossover"),
      ch("Momentum oscillators", "Stochastic oscillator|Williams %R|Rate of change (ROC) and Momentum|Commodity Channel Index (CCI)", "Stochastic Oscillator|Williams %R|ROC|Momentum Indicator|CCI|Oscillator"),
      ch("Moving averages", "Simple moving average (SMA)|Exponential moving average (EMA)|Weighted moving average (WMA)|Crossovers, dynamic support and common periods", "Moving Average|SMA|EMA|WMA|Golden Cross|Death Cross|Lagging Indicator|Leading Indicator"),
      ch("VWAP", "What VWAP measures and how it is calculated|How intraday traders use it|Price above and below VWAP|Limits of VWAP", "VWAP|VWAP Deviation"),
      ch("Trend and trend-strength tools", "Supertrend|Directional Movement Index (DMI) and ADX|Parabolic SAR|Ichimoku Cloud", "Supertrend|ADX|DMI|Parabolic SAR|Ichimoku Cloud"),
      ch("Volatility bands and channels", "Bollinger Bands|Average True Range (ATR)|Keltner Channel|Donchian Channel", "Bollinger Bands|ATR|Keltner Channel|Donchian Channel|Volatility Squeeze"),
      ch("Volume and money-flow indicators", "Volume and relative volume (RVOL)|On-balance volume (OBV)|Money Flow Index (MFI)|Accumulation/Distribution line and Chaikin Money Flow", "Volume|RVOL|OBV|MFI|Accumulation/Distribution Line|Chaikin Money Flow"),
      ch("Volume Profile and delivery percentage", "Volume Profile|Delivery percentage on NSE and BSE|Reading delivery with price and volume", "Volume Profile|Delivery Percentage|High-Volume Node|Low-Volume Node", { rules: ["data"] }),
    ],
  },
  {
    id: 7,
    title: "Futures and Options",
    goal: "Understand futures, options, the Greeks, volatility and open interest, and read an NSE option chain.",
    note: "Say clearly that most individual F&O traders lose money according to SEBI's own studies, that option sellers can face very large losses, and that lot sizes, expiry days, margins and charges change and must be checked on the exchange. Use hypothetical lot sizes in examples and call them hypothetical.",
    chapters: [
      ch("Futures contracts", "What a futures contract is|Lot size and contract value|Monthly and weekly expiry|Margin and leverage|Mark-to-market (MTM)", "Derivative|Futures Contract|Lot Size|Contract Value|Expiry|Monthly Expiry|Weekly Expiry|Margin|Leverage|Mark-to-Market", { rules: ["lots", "expiry", "margin"] }),
      ch("Futures pricing and rollover", "Spot price and futures price|Basis, premium and discount|Cost of carry|Rollover", "Spot Price|Futures Price|Basis|Cost of Carry|Futures Premium|Futures Discount|Rollover", { rules: ["expiry"] }),
      ch("Option basics", "Call options (CE) and put options (PE)|The option buyer and the option seller|Strike price, premium and expiry|Payoffs with rupee examples", "Option|Call Option|Put Option|Option Buyer|Option Seller|Strike Price|Option Premium", { rules: ["lots", "expiry", "charges"], figures: ["call-payoff", "put-payoff"] }),
      ch("Moneyness and value", "At the money, in the money and out of the money|Intrinsic value of an option|Extrinsic value and time value", "ATM|ITM|OTM|Option Intrinsic Value|Time Value|Extrinsic Value"),
      ch("The Greeks", "Delta|Gamma|Theta and time decay|Vega|Rho", "Option Greeks|Delta|Gamma|Theta|Vega|Rho|Theta Decay", { note: "Give a numeric example for every Greek: the change in premium for a stated change, with its sign for call and put buyers and sellers." }),
      ch("Volatility in options", "Implied volatility (IV) and historical volatility (HV)|IV crush|IV percentile and IV rank|Volatility skew", "Implied Volatility|Historical Volatility|IV Crush|IV Percentile|IV Rank|Volatility Skew"),
      ch("Open interest and volume", "Open interest and volume|Volume compared with OI|Change in OI|Long build-up, short build-up, short covering and long unwinding in brief|Writing and unwinding", "Open Interest|Option Volume|Change in OI|Option Writing|Unwinding|Call Writing|Put Writing|Call Unwinding|Put Unwinding", { rules: ["data"], fixed: [FOUR_CASES] }),
      ch("PCR, Max Pain and OI levels", "Put-call ratio (PCR)|Max Pain|OI support and OI resistance|Why these levels can fail", "Put-Call Ratio|Max Pain|OI Support|OI Resistance"),
      ch("Reading an NSE option chain", "The layout from top to bottom|The call side column by column|The put side column by column|Finding the at-the-money strike|Reading OI, change in OI, volume, IV and prices together|A full worked reading of a hypothetical chain", "Option Chain|Bid Price|Ask Price|Last Traded Price", { rules: ["data", "lots", "expiry"], note: "Walk through an NSE option chain top to bottom. Include a small hypothetical option-chain table with a spot price, five strikes, call OI, change in call OI, call volume, IV and LTP, and the same for puts, then read it step by step." }),
      ch("Hedging flows and expiry behaviour", "Delta hedging|Gamma squeeze|Theta decay near expiry|Expiry-day risks", "Delta Hedging|Gamma Squeeze|Pin Risk|Physical Settlement", { rules: ["expiry", "margin"] }),
    ],
  },
  {
    id: 8,
    title: "Sentiment and Derivatives Data",
    goal: "Read price with open interest, PCR and FII and DII activity, and combine them without over-trusting any one.",
    chapters: [
      ch("The four positions", "Long build-up|Short build-up|Short covering|Long unwinding|All four price and OI cases side by side", "Long Build-Up|Short Build-Up|Short Covering|Long Unwinding", { fixed: [FOUR_CASES], rules: ["data"] }),
      ch("PCR in practice", "PCR rising and PCR falling|PCR above 1 and below 1|OI PCR and volume PCR|Extreme readings and false signals", "OI PCR|Volume PCR|Market Sentiment|Contrarian Reading"),
      ch("Call and put OI changes", "Call OI build-up and call OI unwinding|Put OI build-up and put OI unwinding|Shifting support and resistance strikes|Writers and buyers: what OI cannot tell you", "Call OI Build-Up|Put OI Build-Up|Strike Migration"),
      ch("FII and DII activity", "FII and DII cash-market activity|Index futures and stock futures activity|The FII index-futures long-short ratio|Reading institutional positioning and its limits", "FII Activity|DII Activity|Long-Short Ratio|Institutional Positioning|Provisional Data", { rules: ["data"] }),
      ch("Putting the data together", "Price, OI and volume together|Adding PCR|Adding VWAP and RSI|When the signals disagree|A reading routine for a trading day", "Signal Confluence|Conflicting Signals"),
    ],
  },
  {
    id: 9,
    title: "Market Terminology",
    goal: "Speak the market's language and understand market news.",
    chapters: [
      ch("Market direction words", "Bullish, bearish, bulls and bears|Sideways and range-bound markets|Gap up, gap down and gap filling|Circuits in the news", "Bullish|Bearish|Bull Market|Bear Market|Sideways Market|Range-Bound Market|Gap Up|Gap Down|Gap Filling", { rules: ["circuits"] }),
      ch("Styles of trading", "Intraday and delivery|Swing and positional trading|Scalping and momentum trading|BTST and STBT", "Intraday Trading|Delivery Trading|Swing Trading|Positional Trading|Scalping|Momentum Trading|BTST|STBT", { rules: ["margin", "orders"] }),
      ch("Positions and strategies in words", "Short selling and margin trading|Averaging, averaging down and averaging up|Hedging, arbitrage and speculation", "Short Selling|Margin Trading Facility|Averaging Down|Averaging Up|Hedging|Arbitrage|Speculation", { rules: ["margin"] }),
      ch("Trade management words", "Risk-reward|Stop-loss and trailing stop-loss|Target and drawdown|Slippage", "Risk-Reward Ratio|Stop-Loss|Trailing Stop-Loss|Target Price|Drawdown|Slippage"),
      ch("Costs and the order book", "Brokerage and transaction charges|Market depth, bid, ask and spread|Order book and trade book|Price discovery and circuit limits", "Brokerage|Transaction Charges|Securities Transaction Tax|Market Depth|Bid|Ask|Bid-Ask Spread|Order Book|Trade Book|Price Discovery", { rules: ["charges", "circuits"] }),
      ch("Sentiment words", "Market breadth and the advance-decline ratio|India VIX|Fear and greed|Accumulation, distribution and smart money|Retail trapping, bull traps and bear traps", "Market Breadth|Advance-Decline Ratio|India VIX|Fear and Greed|Accumulation|Distribution|Smart Money|Retail Trapping|Bull Trap|Bear Trap"),
    ],
  },
  {
    id: 10,
    title: "Sector Rotation and Market Breadth",
    goal: "Find which sectors lead and which lag, and judge how broad a market move really is.",
    chapters: [
      ch("Sector rotation", "What sector rotation is|Rotation through the economic cycle|Outperformance and underperformance|Institutional money flow", "Sector Rotation|Economic Cycle|Outperformance|Underperformance|Money Flow"),
      ch("Relative strength", "Relative strength and relative weakness (not the RSI indicator)|Comparing sector indices with NIFTY 50|Finding leading and weak sectors|Finding leading stocks inside a sector", "Relative Strength|Relative Weakness|Ratio Chart|Sector Leader|Sector Laggard"),
      ch("Breadth", "Advancing and declining stocks|52-week highs and 52-week lows|Sector divergence|When the index and breadth disagree", "52-Week High|52-Week Low|Sector Divergence|Breadth Divergence|New High-New Low Count"),
      ch("Spotting sector momentum in practice", "A daily and weekly routine|A worked comparison table of sectors|Common mistakes and false rotation", "Sector Momentum|Heatmap"),
    ],
  },
  {
    id: 11,
    title: "Market Timings and Structure",
    goal: "Know when the market works, how trades settle and which safety rules apply.",
    note: "Session timings, settlement cycles, surveillance rules and holiday lists change. Explain how each session and process works and why it exists, and tell the reader to confirm the current times and rules on the official pages; do not state a clock time or a rule's number as today's fact.",
    chapters: [
      ch("Trading sessions", "The pre-open session|The normal market session|The closing process and the post-market session|NSE and BSE|Equity, F&O and commodity segments|Muhurat trading and market holidays", "Pre-Open Session|Normal Market Session|Post-Market Session|Closing Price|Muhurat Trading|Trading Holiday|Commodity Segment", { rules: ["timings", "holidays"] }),
      ch("Settlement", "The settlement cycle|T+1 and T+0|Auction after a delivery failure|Clearing corporations", "Settlement Cycle|T+1 Settlement|T+0 Settlement|Auction Session|Short Delivery|Clearing Corporation", { rules: ["settlement"] }),
      ch("Large trades and surveillance", "Bulk deals and block deals|Insider trading|Circuit filters|ASM and GSM surveillance lists", "Bulk Deal|Block Deal|Insider Trading|UPSI|Circuit Filter|ASM|GSM|Trade-for-Trade", { rules: ["surveillance", "circuits"] }),
      ch("Who does what", "NSE and BSE|SEBI|NSDL and CDSL|Clearing corporations|Investor complaints and protection", "Market Infrastructure Institution|SCORES|Investor Protection Fund|KYC", { rules: ["regulators"] }),
    ],
  },
  {
    id: 12,
    title: "Risk Management and Trading Psychology",
    goal: "Protect capital first, size positions correctly and manage your own behaviour.",
    chapters: [
      ch("Capital and position sizing", "Capital allocation and capital preservation|Risk per trade|Position sizing with rupee examples|Risk-reward", "Capital Allocation|Capital Preservation|Risk Per Trade|Position Sizing|Risk Capital"),
      ch("Portfolio risk", "Maximum drawdown and the recovery needed|Diversification and correlation risk|Rebalancing|Hedging a portfolio", "Maximum Drawdown|Diversification|Concentration Risk|Portfolio Rebalancing|Portfolio Hedge"),
      ch("Probability and expectancy", "Probability and uncertainty|Win rate and payoff|Expectancy with a worked table|Why a technically correct trade can still lose|Testing a strategy and overfitting", "Probability|Win Rate|Expectancy|Payoff Ratio|Sample Size|Backtesting|Overfitting"),
      ch("Trading psychology", "Fear and greed|Fear of missing out (FOMO)|Overtrading and revenge trading|Common behaviour biases", "FOMO|Overtrading|Revenge Trading|Loss Aversion|Confirmation Bias|Recency Bias"),
      ch("Discipline, journal and strategy", "Writing a trading plan|Keeping a trading journal|Building and reviewing a strategy|Rules for stopping", "Trading Plan|Trading Journal|Trading Discipline|Daily Loss Limit|Trading Edge"),
    ],
  },
  {
    id: 13,
    title: "Professional Market Concepts",
    goal: "Understand advanced schools of analysis, what each claims and where each is weak.",
    note: "Many ideas here (Smart Money Concepts, ICT, Elliott Wave, harmonics) are interpretations, popular in trading communities and not proven facts about institutions. For each one say what it claims, how it is applied, what is observable fact, what is interpretation, and its limitations and how it misleads. Never claim anyone can see institutional orders from a price chart.",
    chapters: [
      ch("Smart Money Concepts and ICT", "What SMC and ICT claim|Order blocks|Fair value gaps (FVG)|Premium and discount zones|Institutional order flow as an idea|Limitations", "Smart Money Concepts|ICT|Order Block|Fair Value Gap|Premium and Discount Zones|Institutional Order Flow"),
      ch("Liquidity and structure in SMC", "Liquidity pools|Buy-side and sell-side liquidity|Inducement|Break of structure (BOS)|Change of character (CHoCH) and market structure shift (MSS)", "Liquidity Pool|Buy-Side Liquidity|Sell-Side Liquidity|Inducement|Break of Structure|Change of Character|Market Structure Shift"),
      ch("Volume spread analysis and Wyckoff", "Volume spread analysis (VSA)|The Wyckoff method|Accumulation phases|Distribution phases|Limitations", "VSA|Wyckoff Method|Wyckoff Accumulation|Wyckoff Distribution|Spring|Upthrust"),
      ch("Market Profile and anchored VWAP", "Market Profile and TPO|Value area high (VAH) and value area low (VAL)|Point of control (POC)|Anchored VWAP", "Market Profile|TPO|Value Area|VAH|VAL|Point of Control|Anchored VWAP"),
      ch("Fibonacci, Elliott Wave and harmonics", "Fibonacci retracement|Fibonacci extension|Elliott Wave|Harmonic patterns|Why hindsight makes them look better than they are", "Fibonacci Retracement|Fibonacci Extension|Elliott Wave|Harmonic Pattern|Hindsight Bias"),
      ch("Divergence, correlation, beta and alpha", "Divergence across indicators and markets|Intermarket analysis|Correlation|Beta|Alpha", "Divergence|Intermarket Analysis|Correlation|Beta|Alpha"),
    ],
  },
  {
    id: 14,
    title: "Macroeconomics and Global Markets",
    goal: "Connect economic news and global markets to Indian stocks and sectors.",
    note: "Explain mechanisms and typical reactions, with the reasons they sometimes do not happen. Never state a current rate, level or reading as fact.",
    chapters: [
      ch("The RBI and interest rates", "The Reserve Bank of India and monetary policy|Repo rate and reverse repo|How rate changes reach sectors", "RBI|Monetary Policy|Repo Rate|Reverse Repo Rate|Liquidity in the Economy", { rules: ["rbi"] }),
      ch("Inflation and growth", "Inflation|CPI and WPI|GDP|How data surprises move markets", "Inflation|CPI|WPI|GDP|Consensus Estimate", { rules: ["data-macro"] }),
      ch("The government's money", "Fiscal deficit|The Union Budget|Bond yields|Why stocks watch bonds", "Fiscal Deficit|Union Budget|Bond Yield|Government Security|Yield Curve", { rules: ["budget", "rbi"] }),
      ch("The United States and currencies", "The US Federal Reserve and interest rates|The dollar index (DXY)|USD/INR and its effect on sectors", "US Federal Reserve|DXY|USD/INR|Currency Depreciation", { rules: ["fed"] }),
      ch("Commodities and global markets", "Crude oil|Gold|Asian markets|Dow Jones, Nasdaq and S&P 500|GIFT NIFTY", "Crude Oil|Gold as a Safe Haven|Dow Jones|Nasdaq|S&P 500|GIFT NIFTY|Global Sentiment", { rules: ["gift"] }),
      ch("Why India reacts the way it does", "Geopolitics|Foreign flows|Why India can fall on good domestic news|A morning routine for global cues", "Geopolitical Risk|Foreign Fund Flows|Priced In|Risk-On and Risk-Off"),
    ],
  },
  {
    id: 15,
    title: "Tools and Market Data",
    goal: "Use market websites and tools well, and know how fresh and reliable each figure is.",
    note: "Describe what each tool is generally used for. Features, plans and prices change: tell the reader to check the tool's own site, and do not recommend one over another or state a price.",
    chapters: [
      ch("Official sources", "The NSE website|The BSE website|The SEBI website|Company filings and exchange announcements", "Exchange Filing|Corporate Announcement|Official Source", { rules: ["regulators", "data"] }),
      ch("Charting and trading platforms", "TradingView|Zerodha Kite|Live charts and market depth|Volume analysis", "Charting Platform|Trading Platform"),
      ch("Options tools", "Sensibull|Opstra|Option chain and OI charts|What an options tool estimates", "OI Chart|Payoff Chart"),
      ch("Research and screening tools", "Chartink|Moneycontrol|Screener.in|Tijori Finance|Financial statements online", "Stock Screener|Scanner|Filter"),
      ch("Kinds of market data", "Live data|Delayed data|Historical data|End-of-day data|Adjusted data and data errors", "Live Data|Delayed Data|Historical Data|End-of-Day Data|Adjusted Price", { rules: ["data"] }),
    ],
  },
  {
    id: 16,
    title: "Practical Scenarios and Signal Relationships",
    goal: "Put everything together: how signals confirm or conflict, and at least fifty worked situations.",
    chapters: [], // filled below from RELATIONSHIPS and SCENARIOS
  },
]));

/* ------------------------------------------------------------------- module 16: how signals relate */

const RELATIONSHIPS = [
  ch("Reading indicators together", "RSI and MACD|RSI and VWAP|RSI and volume|Bollinger Bands and RSI|VWAP and Supertrend|EMA and ADX|Volume and breakout", "Confirmation Signal", {
    kind: "relations",
    note: "For each pair give: what each side adds, when they confirm each other, when they conflict, what a careful reader does then, a hypothetical rupee example, and the false signal to watch for. Include one comparison table of confirmations and conflicts.",
  }),
  ch("Reading market data together", "OI and price|OI and PCR|PCR and Max Pain|India VIX and NIFTY 50|FII data and index futures|Sector rotation and relative strength", "Signal Conflict", {
    kind: "relations",
    fixed: [FOUR_CASES],
    rules: ["data"],
    note: "For each pair give: what each side adds, when they confirm each other, when they conflict, what a careful reader does then, a hypothetical rupee example, and the false signal to watch for. Include one comparison table of confirmations and conflicts.",
  }),
];

/* ------------------------------------------------------------------- module 16: the scenario bank (setups written by hand) */

/** Each setup is hypothetical, written here, so no figure or "history" is ever invented by a model. */
const SCENARIOS = [
  {
    title: "Index, open interest and RSI",
    items: [
      "NIFTY 50 is up 100 points. NIFTY futures open interest is up 4% and volume is above its recent average. RSI on the 15-minute chart is 65.",
      "NIFTY 50 is down 100 points. NIFTY futures open interest is down 3% and the open-interest PCR has risen from 0.90 to 1.10.",
      "NIFTY 50 is up 180 points while NIFTY futures open interest falls 5% in the last two sessions before monthly expiry.",
      "NIFTY 50 is down 150 points with futures open interest up 6% and price staying below VWAP all afternoon.",
      "NIFTY 50 moves in a 40-point range all day. Futures open interest rises 5% and India VIX falls.",
      "NIFTY 50 makes a new day high but RSI makes a lower high and volume is shrinking.",
      "NIFTY 50 opens 200 points higher after strong overnight global cues, then spends an hour filling half the gap on high volume.",
    ],
  },
  {
    title: "Option chain, PCR and Max Pain",
    items: [
      "NIFTY 50 spot is 25,900. Call open interest is building fast at the 26,000 strike and put open interest is building at the 25,800 strike.",
      "Spot is 25,980, just under a 26,000 strike with heavy call open interest. In thirty minutes that call open interest falls sharply while price pushes through 26,000.",
      "The open-interest PCR moves from 0.75 to 1.35 over three sessions while NIFTY 50 rises only slightly.",
      "The PCR is 0.60 after a sharp fall, and puts at lower strikes are being closed.",
      "Max Pain is at 25,800, spot is 26,150 and it is the morning of expiry day while the trend is strongly upward.",
      "An at-the-money option buyer sees NIFTY 50 move 80 points in the expected direction after a scheduled event, but the option premium falls.",
      "At-the-money implied volatility is high compared with its past year just before a company's quarterly results, and a trader is thinking of buying calls and puts together.",
      "Put open interest at 25,500 is the largest on the board; price falls to 25,520 and the put open interest at that strike starts to drop quickly.",
    ],
  },
  {
    title: "Sectors, rotation and breadth",
    items: [
      "NIFTY BANK is up 1.2% while NIFTY IT and NIFTY AUTO are down about 0.8% each. NIFTY 50 is flat.",
      "NIFTY 50 is up 0.6% but 34 of its stocks are down; three heavyweight stocks explain most of the rise.",
      "NIFTY MIDCAP 100 and NIFTY SMALLCAP 100 fall 1.5% on a day when NIFTY 50 is flat.",
      "NIFTY IT rises for a week while USD/INR moves higher and the Nasdaq is firm.",
      "NIFTY PHARMA and NIFTY FMCG rise while NIFTY METAL and NIFTY REALTY fall for several sessions.",
      "NIFTY 50 makes a new high, but the number of stocks at 52-week highs in NIFTY 500 has been shrinking for a month.",
      "NIFTY PSU BANK jumps 3% in a day while NIFTY PRIVATE BANK is flat.",
    ],
  },
  {
    title: "Single stocks: price, momentum and volume",
    items: [
      "A large-cap stock is up 2% on the day while its RSI is falling on the 15-minute chart.",
      "A stock breaks above a three-month resistance at ₹1,500 on volume three times its average and closes at ₹1,528.",
      "A stock breaks above ₹820 resistance on thin volume at midday and is back at ₹812 an hour later.",
      "A stock falls to a long-held support at ₹240, forms a hammer on heavy volume and closes near the day's high.",
      "A stock makes a lower low at ₹365 while RSI makes a higher low and MACD histogram turns up.",
      "A stock in a strong uptrend has RSI above 70 for nine sessions in a row.",
      "A stock rises 6% with delivery percentage far below its usual level and no company announcement.",
      "A mid-cap hits the upper circuit three days running on small volume with only buyers in the order book.",
    ],
  },
  {
    title: "Indicators confirming and conflicting",
    items: [
      "MACD gives a bullish crossover below the zero line while price is still under its 200-day EMA.",
      "Price is above VWAP and Supertrend is green, but ADX is 14 and the day is moving in a narrow range.",
      "EMA 20 crosses above EMA 50 and ADX rises from 18 to 28.",
      "Price walks along the upper Bollinger Band with RSI at 74 and rising volume.",
      "Bollinger Bands are the narrowest in two months, ATR is low and volume is drying up.",
      "RSI shows bearish divergence on the daily chart while the weekly trend is still up.",
      "Price is below VWAP, RSI is 38 and rising, and selling volume is falling near yesterday's low.",
    ],
  },
  {
    title: "FII, DII, news and global cues",
    items: [
      "FIIs are net sellers in the cash market for five sessions while DIIs are net buyers and NIFTY 50 is nearly unchanged.",
      "The FII index-futures long-short ratio is very low after a fall, and NIFTY 50 starts to rise on falling open interest.",
      "A company reports 20% profit growth and its share price falls 7% the same day.",
      "The Union Budget is broadly welcomed, yet NIFTY 50 falls 1% by the close.",
      "Brent crude rises sharply in a week and the rupee weakens. Think about NIFTY OIL AND GAS, paint and airline companies.",
      "The US Federal Reserve signals that rates will stay high for longer; the dollar index and US bond yields rise overnight.",
      "India VIX rises 12% while NIFTY 50 also rises ahead of an election result.",
    ],
  },
  {
    title: "Risk, positions and psychology",
    items: [
      "A trader with ₹2,00,000 of capital risks 1% on a trade with entry at ₹500 and stop-loss at ₹490. How many shares fit, and what changes if the stop is ₹475?",
      "After two losing trades a trader doubles the quantity on the third trade to win the money back.",
      "A trade follows every rule of the plan: trend, level, volume and stop. It still hits the stop-loss on a sudden news item.",
      "A strategy wins 40% of the time, makes ₹3,000 on an average win and loses ₹1,500 on an average loss. Work out its expectancy before and after ₹150 of costs per trade.",
      "A stock has already run up 9% by 11 AM and a trader who missed it wants to buy at market.",
      "A delivery investor keeps averaging down a falling small-cap with rising pledged shares and weak cash flow.",
      "An option buyer holds an out-of-the-money option through a quiet week while the index barely moves.",
      "A futures trader with heavy leverage faces an overnight gap against the position and a margin call.",
    ],
  },
];

const SCENARIOS_PER_UNIT = 4;

/** Module 16's chapters: the two relationship chapters, then one chapter per scenario group. */
function buildModule16() {
  const m = MODULES[15];
  let n = 0;
  m.chapters = /** @type {Chapter[]} */ (/** @type {unknown} */ ([
    ...RELATIONSHIPS,
    ...SCENARIOS.map((g) =>
      ch(`Scenarios: ${g.title}`, "How to work through these scenarios|What these situations test", "", {
        kind: "scenarios",
        scenarios: g.items.map((setup) => {
          n += 1;
          return { n, setup };
        }),
      })
    ),
  ]));
}
buildModule16();

/* ------------------------------------------------------------------- numbering and lookups */

for (const m of MODULES) {
  m.chapters = /** @type {Written[]} */ (/** @type {unknown} */ (m.chapters)).map((c, i) => ({
    ...c,
    kind: c.kind || "lesson",
    fixed: c.fixed || [],
    module: m.id,
    id: `m${m.id}c${i + 1}`,
    number: `${m.id}.${i + 1}`,
    subs: c.subs.map((title, k) => ({ number: `${m.id}.${i + 1}.${k + 1}`, title })),
  }));
}

const CHAPTERS = MODULES.flatMap((m) => m.chapters);
const CHAPTER_BY_ID = new Map(CHAPTERS.map((c) => [c.id, c]));
const moduleOf = (/** @type {string | number} */ id) => MODULES.find((m) => m.id === Number(id)) || null;
const chapterOf = (/** @type {string} */ id) => CHAPTER_BY_ID.get(String(id)) || null;
const SCENARIO_COUNT = SCENARIOS.reduce((a, g) => a + g.items.length, 0);

/** A term's address: "put-call-ratio". */
const slugOf = (/** @type {string} */ term) =>
  String(term)
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/%/g, " percent ")
    .replace(/\+/g, " plus ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

const ALL_TERMS = CHAPTERS.flatMap((c) => c.terms.map((term) => ({ term, slug: slugOf(term), chapter: c.id, module: c.module, number: c.number })));

module.exports = { MODULES, CHAPTERS, ALL_TERMS, SCENARIOS, SCENARIO_COUNT, SCENARIOS_PER_UNIT, FOUR_CASES, moduleOf, chapterOf, slugOf };

// ---------------------------------------------------------------- shapes, for the type check only
/** A chapter's hand-written scenario. @typedef {{ n: number, setup: string }} ChScenario */
/** A hand-written table. @typedef {{ title: string, columns: string[], rows: string[][], note: string }} FixedRow */
/** @typedef {{ rules?: string[], note?: string, figures?: string[], fixed?: FixedRow[], kind?: string, scenarios?: ChScenario[] }} Extra */
/** A chapter as ch() writes it, before it is numbered. @typedef {{ title: string, subs: string[], terms: string[], rules: string[], figures: string[], note: string, fixed?: FixedRow[], kind?: string, scenarios?: ChScenario[] }} Written */
/** A numbered chapter, as everything outside this file sees it. @typedef {{ title: string, subs: { number: string, title: string }[], terms: string[], rules: string[], figures: string[], note: string, kind: string, fixed: FixedRow[], module: number, id: string, number: string, scenarios?: ChScenario[] }} Chapter */
/** @typedef {Chapter} ModuleOfChapter */
/** @typedef {{ id: number, title: string, goal: string, note?: string, chapters: Chapter[] }} ModuleRow */

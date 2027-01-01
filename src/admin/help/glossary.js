// The words behind the hover help: what each label, number and button on the private
// area means, in plain language. One place, so the wording stays consistent.
//
// Each entry is  [labels, help, scope?]:
//   labels  the text as it appears on screen (matched whole, ignoring case and a leading mark)
//   help    one or two short sentences
//   scope   optional CSS selector: the help applies only inside it (for words that mean
//           different things in different places, like "Setups" or "Refresh")
// PATTERNS cover labels with a changing part ("Target 2R", "Build strategy for SBIN").

import { norm } from "./tips";

/** Where labels are looked for. */
export const SELECTOR = [
  "dt",
  "th",
  "h3",
  "h4",
  "h5",
  "label",
  "button",
  "summary b",
  '[role="tab"]',
  ".callchip",
  ".cp__bias",
  ".vd-live__k",
  ".ob__k",
  ".db-filters__k",
  ".vd-factors b",
  ".vd-frames__name b",
  ".vd-horizons small",
  ".vd-band__ends small",
  ".mk__tide small",
  ".adm-btn",
  ".fb-price > span",
  ".fb-tag",
].join(", ");

/** A label as a key: normalised, without a leading tick, cross, arrow or plus. */
export const keyOf = (text) => norm(text).replace(/^[✓✕×◦▲▼◆■…+−⇄⚠-]+\s*/, "");

const VWAP = "VWAP is the average price paid for every share traded today. Above it buyers are in control; below it, sellers.";
const ATR = "ATR is the average high-to-low range of the last 14 days: the size of a normal day for this stock.";
const STOP = "The price that proves the idea wrong. If it trades there the trade is closed — a stop is never moved further away.";
const RISK = "Entry minus stop: what one share loses if the stop is hit. Shares to trade = the money you accept losing ÷ this.";
const CIRCUIT = "The lowest and highest prices the exchange allows today. At a limit, trading can lock with only buyers or only sellers.";
const PIVOT_R = "A pivot resistance level, worked out from the last session’s high, low and close. Rallies often pause here.";
const PIVOT_S = "A pivot support level, worked out from the last session’s high, low and close. Falls often pause here.";
const EMA = "An exponential moving average: the average close of that many days, weighing recent days more. A trend line.";
const TOKENS = "It uses your AI company's tokens, and runs only when you press it.";

const ENTRIES = [
  /* ------------------------------------------------------------ everywhere */
  [["Sign out"], "End this session on this device. You will need to sign in with Google again."],
  [["Light theme", "Dark theme"], "Switch these trading pages between a light and a dark look. Remembered on this device."],
  [["Try again"], "Ask the server again."],
  [["Copy"], "Copy this value to the clipboard."],

  /* ------------------------------------------------- Stock Report sections */

  /* ------------------------------------------------------- data connection */
  [["Log in to Kite"], "Opens Zerodha’s own login page. A Kite session ends at about 6 AM the next day, so this is needed once each trading morning."],
  [["Disconnect"], "End the Zerodha session on this server now. Live prices stop until you log in to Kite again."],
  [["Zerodha setup", "Hide setup"], "Show or hide where the Kite Connect API key and secret are entered."],
  [["Explore with demo data"], "Try every screen with made-up DEMO stocks. Nothing shown in demo mode is a real price."],
  [["Leave demo"], "Leave the made-up demo stocks and go back to real data."],
  [["Save key"], "Store the Kite API key and secret, encrypted on the server. They are never shown again."],

  /* ----------------------------------------------------------- market strip */
  [["Market tide", "Tide at the close"], "One number from −100 to +100 for which way the Nifty is moving: against yesterday’s close, since the open, its 5-minute trend, Bank Nifty and how many sectors are up."],
  [["Market & world"], "Open the detail: how the tide is built, the sectors, and the AI’s world brief."],
  [["Hide"], "Close the market detail.", ".mk"],
  [["Get the world brief"], `Ask the AI to search the web for overseas markets, crude, gold, the dollar and today’s events. ${TOKENS}`],
  [["Refresh (new web search)"], `Search the web again and replace the world brief. ${TOKENS}`],

  /* -------------------------------------------------------------- watchlist */
  [["Rescan"], "Work out the one-line reading and the setup flags again for every stock on the watchlist."],
  [["Add to watchlist"], "Keep this stock on your watchlist, so it is tracked and scanned every day."],

  /* ------------------------------------------------------- the stock's stats */
  [["Prev close"], "Yesterday’s closing price. Today’s change is measured from it."],
  [["Daily reading"], "A score from −100 to +100 for the daily chart: trend, momentum and volume. It describes recent days, not this minute."],
  [["Setups on"], "The rule-based trade setups whose conditions are all met on the latest daily bar."],
  [["Circuit limits"], CIRCUIT],

  /* ------------------------------------------------------- the stock's tabs */
  [["Verdict"], "The desk’s verdict: the live intraday call, the order book, the swing and long-term views and every level.", ".sv__tabs"],
  [["Overview"], "The charts — 1-minute, 5-minute or daily — and the daily technical reading.", ".sv__tabs"],
  [["Setups"], "Seven rule-based trade setups, with each condition ticked or crossed and a plan when one triggers.", ".sv__tabs"],
  [["Levels"], "Pivots, support and resistance, moving averages and the 52-week range.", ".sv__tabs"],
  [["Indicators"], "Every indicator’s latest value, with a line on how to read it.", ".sv__tabs"],
  [["AI strategist"], "Ask the AI for a written plan or a news check on this stock, and see how its past plans turned out.", ".sv__tabs"],
  [["Position size"], "Work out how many shares to trade from the money you are prepared to lose.", ".sv__tabs"],
  [["Backtest"], "How each setup would have done on this stock’s own history, costs included.", ".sv__tabs"],
  [["History"], "What this stock has returned year by year, and how rough the ride was.", ".sv__tabs"],

  /* -------------------------------------------------------------- the charts */
  [["Intraday · 1 min"], "Today in 1-minute candles: the fastest view. It turns first and misleads most.", ".sv__chartbar"],
  [["Intraday · 5 min"], "Today in 5-minute candles — the view the live call is made on.", ".sv__chartbar"],
  [["Daily"], "One candle per day with its moving averages, for the bigger picture.", ".sv__chartbar"],
  [["3M", "6M", "1Y", "2Y"], "How much history the daily chart shows.", ".sv__chartbar"],
  [["Last hour", "Last 2 h", "Full day"], "How much of today the 1-minute chart shows. Less time means wider candles.", ".ic__spans"],
  [["EMA 20 / 50 / 200"], "Show the 20-, 50- and 200-day moving averages: the short, medium and long-term trend lines.", ".pc__toggles"],
  [["Bollinger"], "Show Bollinger Bands: a band two standard deviations around the 20-day average. Price at an edge is stretched.", ".pc__toggles"],
  [["Supertrend"], "Show the Supertrend line, a trailing level built from ATR. Price above it reads as an uptrend, below it as a downtrend.", ".pc__toggles"],
  [["Setups"], "Mark the days on which a rule-based setup triggered.", ".pc__toggles"],

  /* ------------------------------------------------------------ the live call */
  [["Desk verdict"], "One mechanical reading of this stock on three horizons — today, days to weeks, and months to years — with every level it is based on."],
  [["Live intraday call"], "What today’s tape says right now, read again every two seconds in market hours: long, short, wait or no trade — with entry, stop and targets."],
  [["LONG in play"], "The conditions for a long are met now: above VWAP and the opening range, confirmed by a 5-minute close. Said only while such calls have made money after charges."],
  [["SHORT in play"], "The conditions for a short are met now: below VWAP and the opening range, confirmed by a 5-minute close. Said only while such calls have made money after charges."],
  [["LONG · watch"], "The conditions for a long are met now, but such calls have not made money after charges so far. Watch it or take it on paper; do not enter on this alone."],
  [["SHORT · watch"], "The conditions for a short are met now, but such calls have not made money after charges so far. Watch it or take it on paper; do not enter on this alone."],
  [["WAIT · long side"], "The tape leans up, but the trigger has not confirmed. No entry yet."],
  [["WAIT · short side"], "The tape leans down, but the trigger has not confirmed. No entry yet."],
  [["WAIT · no edge"], "The score is too weak either way. The disciplined trade is no trade."],
  [["NO TRADE"], "Standing aside by rule: the first 15 minutes, after 2:45 PM, at a circuit limit, or when the last trade is old."],
  [["Off"], "There is no live call: the market is closed or Zerodha is not connected.", ".sv__ticker"],
  [["Stop-loss", "Stop"], STOP],
  [["Risk / share", "Risk per share"], RISK],
  [["Targets"], "Where a strong run from here ends. The first is reached on about one day in seven, the second on one in twenty; most trades end at the square-off."],
  [["Long only above"], "A long is considered only once price is above this trigger: the opening-range high plus one tick."],
  [["Short only below"], "A short is considered only once price is below this trigger: the opening-range low minus one tick."],
  [["VWAP", "vs VWAP"], VWAP],
  [["Size this trade", "Size this swing trade"], "Open the position-size calculator with this entry and stop already filled in."],
  [["Refresh"], "Read the verdict again now. It refreshes by itself every two seconds in market hours.", ".vd__top"],
  [["Alert me with a sound", "Alerts on — sound"], "Play a sound when the call changes, or when a stop, a target or a trigger is hit. Press again to turn it off."],
  [["Live events · level breaks and call changes"], "A running list, newest first: every time price crosses one of the call’s levels, and every change of the call."],

  /* ------------------------------------------------------------ AI co-pilot */
  [["AI co-pilot"], "A language model’s short second reading of this stock: whether the engine’s call deserves trust right now, and what to watch. It never gives prices of its own."],
  [["Go live", "Live · on"], "Let the co-pilot read again by itself when the call changes, a level breaks or a warning appears — within the limits in AI settings. Press again to stop."],
  [["Ask now"], `Ask the co-pilot for one reading now. ${TOKENS}`],
  [["UP"], "The co-pilot expects the next 10–15 minutes to be up. It is scored against the price ten minutes later.", ".cp"],
  [["DOWN"], "The co-pilot expects the next 10–15 minutes to be down. It is scored against the price ten minutes later.", ".cp"],
  [["UNCLEAR"], "The evidence is mixed or thin, so the co-pilot takes no side. That is a normal, respectable answer.", ".cp"],

  /* -------------------------------------------------------------- order book */
  [["Order book · live"], "The five best buy prices (bids) and sell prices (offers) right now, with the shares waiting and the number of orders at each."],
  [["Pressure · book and trades together"], "One number from −100 (sellers pressing) to +100 (buyers pressing), from the order book and the last minute of trades. Beyond ±50 against a trade it becomes an early warning."],
  [["Near the price"], "Bids against offers in the five best levels, counting the nearest levels most. Positive means more is waiting to buy."],
  [["Whole book"], "Every pending buy order against every pending sell order in this stock. Positive means more buyers are waiting."],
  [["Traded · 30 s", "Traded · 60 s", "Traded · 5 min"], "Shares bought at the offer minus shares sold at the bid in that time. Positive means buyers were the ones in a hurry."],
  [["Average order"], "Average shares per waiting order on each side. Much larger orders on one side can mean bigger players there."],

  /* -------------------------------------------------------- movement right now */
  [["Movement right now"], "How the stock is moving today, from the live price and today’s 5-minute bars."],
  [["Today"], "The change from yesterday’s close.", ".vd-tiles"],
  [["Opening gap"], "How far today’s open was from yesterday’s close. A large gap that holds shows conviction; one that fades shows the opposite."],
  [["Since the open"], "The change from today’s opening price.", ".vd-tiles"],
  [["Last 15 min", "Last 30 min", "Last 1 min", "Last 5 min"], "The price change over that stretch of time."],
  [["Range used"], "Today’s high-to-low range as a share of a normal day’s range (ATR). Above about 150% the move is stretched, and a late entry has less room."],
  [["Volume pace"], "Today’s volume against what is usual by this time of day. The first hours always run high."],
  [["5-min RSI"], "RSI on 5-minute bars: momentum from 0 to 100. Above 70 is short-term overbought, below 30 oversold."],
  [["Opening range", "Opening range (15 min)"], "The high and low of the first 15 minutes. A confirmed break of it often sets the day’s direction.", ".vd-tiles, .an-table, dl"],
  [["1-min trend"], "The 9-minute average against the 21-minute average of 1-minute closes. “Pausing” means price has slipped back between them."],
  [["1-min RSI"], "RSI on 1-minute bars. Above 70 is overbought, below 30 oversold — over minutes, not hours."],
  [["Structure"], "Whether the last two swing highs and lows on the 1-minute chart are rising or falling."],
  [["Last swing low", "Last swing high"], "The most recent turning point on the 1-minute chart. A break of it is the first sign the short-term direction has changed."],
  [["Volume, last 5 min"], "The average minute of the last five against the average minute of the whole session. Above 2× is a burst of activity."],

  /* ------------------------------------------------------- the score's factors */
  [["Why — the score, factor by factor"], "Every part of the intraday score, so the call can be checked rather than trusted."],
  [["Price vs VWAP"], "Up to ±25 points: how far price is above or below VWAP, the day’s average traded price."],
  [["Opening range"], "±20 points: above the first-15-minute high, below its low, or inside it (0).", ".vd-factors"],
  [["5-minute trend"], "Up to ±15 points: the 9-bar average against the 21-bar average on 5-minute bars, and whether price is beyond both."],
  [["Last 30 minutes"], "Up to ±15 points: the price change over the last half hour, against a normal day’s range."],
  [["Place in today's range"], "Up to ±10 points: near the day’s high scores positive, near the low negative."],
  [["Since the open"], "Up to ±10 points: how far price has moved from today’s open.", ".vd-factors"],
  [["Volume behind the move"], "±5 points when the last 15 minutes are clearly busier than the rest of the day, in the direction of the move."],
  [["Market tide (Nifty)"], "Up to ±8 points: a rising Nifty helps longs, a falling one helps shorts."],
  [["Strength vs Nifty since the open"], "Up to ±7 points: a stock doing better than the index shows real strength; doing worse, real weakness."],
  [["The stock's own tape"], "The seven factors above added together, before the adjustment for the market."],
  [["Score used for the call", "Tape score"], "The final score. A side needs ±35 or more — ±45 in the midday lull."],

  /* ------------------------------------------------------ the three horizons */
  [["Intraday · today"], "The live call, for today only. Intraday positions are closed before the square-off."],
  [["Swing · days to weeks"], "The daily-chart verdict for a delivery trade held for days to weeks. Long only."],
  [["Long term · months to years"], "The primary trend, from the 200-day and 30-week averages. For investing rather than trading."],
  [["Entry near"], "Where the swing plan enters: a setup has triggered, so the entry is near the current price."],
  [["Buy above"], "The swing plan enters only if price trades above this level."],
  [["First resistance"], "The nearest level above where sellers have appeared before, and the reward to it in multiples of the risk."],
  [["Bullish case ends"], "Below this level the bullish reading is wrong, and a swing long should be closed."],
  [["Holders: warning below"], "If you already hold the stock: a close below this level is the warning to act on."],
  [["Improves only above"], "The reading turns better only if price gets back above this level."],
  [["Turns bullish above"], "A close above this level would turn the neutral reading bullish."],
  [["Turns bearish below"], "A close below this level would turn the neutral reading bearish."],
  [["Weekly"], "The weekly trend, from the 10- and 30-week averages.", ".vd-frames"],
  [["Daily"], "The daily trend and its score.", ".vd-frames"],
  [["Intraday (5 min)"], "Today’s trend on 5-minute bars.", ".vd-frames"],
  [["What argues against the swing reading"], "Everything in the rules that disagrees with the reading. Always shown, so the case is never one-sided."],

  /* ----------------------------------------------------------------- long term */
  [["200-day average"], "The average close of the last 200 sessions: the classic long-term trend line. The percentage is how far price is from it."],
  [["30-week average"], "The average of the last 30 weekly closes: a slower trend line for the long-term picture."],
  [["52-week range"], "The lowest and highest prices of the past year."],
  [["Highest in this history"], "The highest price in the stored history, and how far below it the stock is now."],
  [["12 months"], "The price change over the last 12 months.", ".vd"],
  [["Worst fall from a peak", "Worst fall (peak to trough)"], "The largest drop from any high to a later low in this history: what a holder had to sit through."],
  [["Yearly volatility", "Volatility (annualised)"], "How much the price swings in a typical year, in percent. Higher means a rougher ride."],

  /* ---------------------------------------------------- circuits, a normal day */
  [["Lower circuit"], "The lowest price the exchange allows today."],
  [["Upper circuit"], "The highest price the exchange allows today."],
  [["A normal day for this stock"], "The stock’s typical daily range, to judge how stretched today’s move is."],
  [["Day's range (ATR)", "ATR (14)", "Typical daily move (ATR 14)"], ATR],
  [["Expected range"], "Where a normal day would be expected to stay, from the typical daily range."],
  [["Volume vs 20-day", "Volume vs 20-day average"], "Today’s volume against the 20-day average. Above 1× is busier than usual."],

  /* -------------------------------------------------------------- every level */
  [["Every level, top to bottom"], "Every price level the desk knows, from highest to lowest, with its distance from the current price."],
  [["Away"], "How far the level is from the current price."],
  [["Pivot"], "The pivot point: the average of the last session’s high, low and close. Above it the day leans up, below it down."],
  [["R1", "R2", "R3"], PIVOT_R],
  [["S1", "S2", "S3"], PIVOT_S],
  [["CPR top", "CPR bottom"], "The Central Pivot Range: a narrow band around the pivot. A narrow band often comes before a trending day."],
  [["Previous day high", "Previous day low"], "Yesterday’s extreme. Breaks of it are watched by many traders."],
  [["Previous close", "Last close", "Reference (last close)"], "The closing price of the last completed session."],
  [["Day high", "Day low", "Day high / low"], "Today’s extreme so far."],
  [["Opening range high", "Opening range low"], "The edge of the first 15 minutes’ range. The long and short triggers sit just beyond these."],
  [["20 EMA", "50 EMA", "200 EMA"], EMA],
  [["52-week high", "52-week low"], "The extreme price of the past year."],
  [["Last price"], "The price of the most recent trade."],
  [["Moving averages"], "Trend lines made from average closes: 20 days (short term), 50 (medium) and 200 (long)."],
  [["Support and resistance"], "Levels where price has turned before: support below, resistance above. More touches make a level stronger."],
  [["Pivot levels for the next session"], "Levels worked out from the latest completed session’s high, low and close, for use in the next one."],
  [["Support"], "A level below the price where buyers have appeared before.", ".an-table, dl"],
  [["Resistance"], "A level above the price where sellers have appeared before.", ".an-table, dl"],
  [["50 DMA", "200 DMA"], "A simple moving average of that many daily closes: the medium-term (50) or long-term (200) trend line."],
  [["Today, intraday"], "Today’s VWAP and opening range, from 5-minute bars."],
  [["Level"], "The name of the level, and what kind it is.", ".vd-ladder"],
  [["Price"], "The price of the level.", ".vd-ladder"],

  /* ------------------------------------------------------- reading and setups */
  [["Technical reading"], "The daily-chart score, shown measure by measure. A checklist, not a forecast."],
  [["Trade setups"], "Seven rule-based setups. Each lists its conditions with a tick or a cross, and gives entry, stop and targets when it triggers."],
  [["Price levels"], "Pivots, support and resistance, moving averages and the 52-week range for this stock."],
  [["Things to be careful about"], "What the daily data warns about for this stock right now."],
  [["Warning signs in the last 5 sessions"], "Bearish signals that appeared on the daily chart in the last five sessions."],

  [["Trend"], "Where the price sits against its 20-, 50- and 200-day averages, and whether those are rising.", ".score__group"],
  [["Momentum"], "How strongly the price is moving: RSI, MACD and the recent change.", ".score__group"],
  [["Volume"], "Whether trading activity is backing the move.", ".score__group"],
  [["Relative strength"], "How the stock is doing against the Nifty 50 over the same period."],
  [["Trend pullback to the 20 EMA"], "A healthy uptrend that has dipped to its 20-day average and turned back up: buying the pause rather than the peak."],
  [["55-day breakout with volume"], "A close at the highest level in 55 trading days on clearly above-average volume. Left when it makes a 20-day low."],
  [["MACD turn-up in an uptrend"], "Momentum turning up (MACD crossing above its signal) while the trend and RSI already favour buyers."],
  [["Supertrend turns bullish"], "The Supertrend (10, 3) has flipped from red to green. Held until it flips back."],
  [["Golden cross (50 over 200 DMA)"], "A slow, long-term signal: the 50-day average is above the 200-day average."],
  [["Short-term dip in an uptrend (RSI-2)"], "In a long-term uptrend, a sharp two-to-three-day sell-off (2-period RSI below 10), sold on the bounce."],
  [["Volatility squeeze breakout"], "After an unusually quiet stretch (Bollinger Bands at their narrowest in about six months), the first strong close above the upper band."],
  [["History"], "What this stock has returned year by year, and how rough the ride was.", ".an-card__head"],
  [["Returns"], "The price change over standard periods."],
  [["Year by year"], "The return of each calendar year in the stored history."],
  [["Risk"], "How far the stock has fallen from its peaks, and how much it swings.", ".an-card"],
  [["Below its peak now"], "How far the price is below the highest point in this history."],
  [["1 month", "3 months", "6 months", "1 year"], "The price change over that period."],
  [["Costs per round trip"], "Brokerage, taxes and slippage for each buy and sell together. The slippage is assumed until enough of your own orders have been measured. It is taken off every trade’s result."],
  [["Set up the AI strategist", "Set up the AI"], "Opens the AI settings, where the AI company, its model and its API key are chosen."],
  [["AI co-pilot · off"], "The co-pilot is a language model’s second reading of the live call. It is off because no API key is set for the AI company in use."],

  /* ------------------------------------------------------------ position size */
  [["Position size"], "Work out how many shares to trade from the money you are prepared to lose.", ".an-card__head"],
  [["Trading capital (₹)"], "The money in your trading account. Remembered on this device only — it is never sent anywhere."],
  [["Risk per trade (%)"], "The share of your capital you accept losing if this one trade hits its stop."],
  [["Entry price (₹)"], "The price you plan to buy at."],
  [["Stop-loss (₹)"], "The price at which you will sell if the trade goes wrong."],
  [["Position value"], "Shares × entry price: the money tied up in the trade."],
  [["Loss if the stop is hit"], "What the trade loses if it is closed at the stop. A gap past the stop can lose more."],
  [["Stop distance"], "Entry minus stop, in rupees and in percent."],

  /* ----------------------------------------------------------------- backtest */
  [["Backtest on this stock"], "How each rule-based setup would have done on this stock’s own history, costs included. Past behaviour, not a promise."],
  [["Setup"], "The rule-based setup that was tested.", ".bt__table"],
  [["Trades"], "How many times the setup traded in this history. A handful of trades proves very little."],
  [["Win rate"], "The share of trades that made money. It means little without the average win and loss beside it."],
  [["Avg win / loss"], "The average gain of the winners against the average loss of the losers."],
  [["Per trade"], "The average result of one trade after costs. This is what the setup is really worth."],
  [["Profit factor"], "Total gains divided by total losses. Above 1 it made money; below 1 it lost."],
  [["Return / yr"], "The compound yearly return of following the setup — compare it with simply holding the stock."],
  [["Worst fall"], "The deepest drop of the setup’s results from a peak. What following it would have felt like at its worst."],
  [["In market"], "The share of days the setup was holding the stock."],
  [["Evidence"], "How far the sample can be trusted. Few trades are weak evidence.", ".bt__table"],
  [["Why it closed"], "What ended the trade: its stop, its exit rule, or the end of the data."],

  /* ------------------------------------------------------------ AI strategist */
  [["Intraday"], "Ask for a same-day plan only.", ".ai-go"],
  [["Swing"], "Ask for a days-to-weeks delivery plan only.", ".ai-go"],
  [["Both"], "Ask for an intraday plan and a swing plan.", ".ai-go"],
  [["Score outcomes & learn"], "Score past plans against the prices that followed and, once at least 20 new plans over 10 days have finished, ask the AI what they teach."],
  [["Check again"], `Search the web again for news on this company. ${TOKENS}`],
  [["Track record and learning"], "Every AI plan is saved and later scored by arithmetic against real prices. Lessons drawn from them are tried, and dropped when plans made with them were no better."],
  [["Plans made"], "AI plans written, not counting “no trade” answers."],
  [["Finished"], "Plans that have ended: target, stop, or time limit."],
  [["Reached target"], "Plans whose first target was reached before the stop."],
  [["Stopped out"], "Plans whose stop was hit first. A bar that touches both stop and target counts as a stop."],
  [["Timed out"], "Plans that reached neither stop nor target before their time limit."],
  [["Never triggered"], "Plans whose entry price was never reached, so no trade happened."],
  [["Rejected by checks"], "Plans that failed the desk’s arithmetic checks, for example a stop on the wrong side or a reward smaller than the risk."],
  [["Average result"], "The average outcome of finished plans, in R: multiples of the planned risk."],
  [["Won"], "The share of finished plans that ended in profit. With fewer than about thirty, it says little."],
  [["Checks"], "Whether the plan passed the desk’s arithmetic checks."],
  [["Trading-skills file"], "The rules the AI strategist follows, and the record of lessons. Only the lessons being tried are sent. You can edit it here."],
  [["Undo changes"], "Put the text back to what is saved.", ".ai-skills"],
  [["Reset to the starting rules"], "Replace the file with the original rules and clear every lesson.", ".ai-skills"],

  /* ------------------------------------------------------------------ screener */
  [["Search"], "List every NSE stock whose RSI is in the range you typed, at this moment.", ".scr"],
  [["RSI now"], "The daily RSI with the live price as today’s bar: its value at this moment."],
  [["RSI at last close"], "The RSI as it stood at the close of the previous session."],
  [["Today"], "The change from yesterday’s close.", ".scr"],
  [["Volume today"], "Shares traded today so far."],
  [["Avg traded value"], "The average rupee value traded per day over the last 20 sessions: how easy the stock is to get in and out of."],
  [["RSI (as found)", "Change today", "Turnover", "Name"], "Sort the results by this.", ".scr"],
  [["Download the NSE stock list"], "Fetch about a year of daily closes for every NSE stock, once — roughly twelve minutes. After that the list keeps itself up to date."],
  [["RSI is"], "How to compare: about a value (within 2), at least, at most, or between two values."],
  [["RSI value", "From", "To"], "RSI runs from 0 to 100. Below 30 is commonly called oversold, above 70 overbought.", ".scr"],
  [["Period"], "How many days the RSI is worked out over. 14 is the standard.", ".scr"],
  [["Traded value"], "Leave out thinly traded stocks: list only those whose average daily traded value is at least this."],
  [["Include ETFs and liquid funds"], "Also list exchange-traded funds, which are otherwise left out."],

  /* --------------------------------------------------------------- day debrief */
  [["Assumed cost of a round trip"], "Brokerage, taxes and fees for buying and selling once, as a share of the position’s value. An assumption — your contract note is the truth."],
  [["None", "0.05%", "0.1%", "0.2%"], "The cost assumed for one round trip. Changing it changes the results, never the calls.", ".db-filters"],
  [["Refresh"], "Replay the watchlist again. Results are kept for a minute while the market is open.", ".db"],
  [["Calls made"], "How many times the replayed engine said “in play”, long or short. Each one is treated as one imaginary trade."],
  [["Reached target"], "Calls that hit their first target before their stop.", ".db"],
  [["Stopped out"], "Calls whose stop was hit first.", ".db"],
  [["Closed at the square-off"], "Calls that reached neither stop nor target and were closed at the square-off."],
  [["Before costs"], "The finished calls added together, in R, before any charges."],
  [["Costs", "Cost"], "The assumed charges, in R. The tighter the stop, the bigger the share of the risk that costs eat."],
  [["After costs"], "Before costs minus costs. This is the number that matters."],
  [["Deepest dip on the way"], "The largest fall of the running total from an earlier high during the day."],
  [["Running total, after costs"], "Every finished call of the day in the order it ended. A step up is a winner; a step down, a loser."],
  [["Stock by stock"], "One row per watchlist stock. Open a row for its price through the day, the side the engine was on, and each call.", ".an-card__head"],
  [["Day"], "The stock’s change on the day, and since its open.", ".db-table"],
  [["Calls"], "How many “in play” calls the replay found, and how they ended.", ".db-table"],
  [["Call"], "The side, the time the call appeared, the engine’s score and whether it went with the daily trend.", ".db-calls"],
  [["Long"], "A call to buy: the engine read the tape as rising.", ".db-calls"],
  [["Short"], "A call to sell first and buy back lower: the engine read the tape as falling. In the cash market a short is closed the same day.", ".db-calls"],
  [["Entry"], "The close of the 5-minute bar at which the call appeared.", ".db-calls"],
  [["Target"], "The call's first target: where a strong run from the entry ends.", ".db-calls"],
  [["How it ended"], "Target, stop, or the square-off — with the time and the price."],
  [["Write the debrief", "Write it again"], `Ask the AI to read these numbers back as a short review. ${TOKENS}`],
  [["Add to the skills file"], "Save this lesson in the trading-skills file. It is tried when there are enough scored plans to compare it with."],
  [["Lessons it suggests"], "At most three, and only when several of the day’s calls support one. Nothing is saved unless you add it."],

  /* --------------------------------------------------------- clocks, holidays */
  [["Check now"], "Ask the server to fetch NASDAQ’s holiday list again. At most once a minute."],
  [["24h", "12h"], "Show the clocks in 24-hour or 12-hour time."],
  [["Year"], "Which year’s market holidays to show."],

  /* ---------------------------------------------------------------- settings */
  [["Default model"], "The one AI model every feature uses: TradeAI, AI Live and AI Research, Social Media, WhatsApp, the brains and the strategist. Claude Sonnet 5.5 unless you pick another.", ".ais"],
  [["AI company"], "The company of the default model: Anthropic, OpenAI, Google Gemini, DeepSeek or Moonshot (Kimi). Each keeps its own saved key; a switch applies to every page at once.", ".ais"],
  [["Fallback", "Fallback (AI)"], "When the default model fails, the other companies whose keys are saved are tried one at a time. Off: only the default model is asked.", ".ais"],
  // Trade Analysis — the Execution Lab
  [["Execution score"], "0–100: 70 to start; the share of the move you kept adds or takes up to 20; each costly habit takes 8, each minor one 3; charges over 40% of the gross take 10.", ".lab"],
  [["Share of the move kept", "Kept"], "Your profit as a share of the best move while you were in the trade (MFE).", ".lab"],
  [["Ran on after your exits", "Ran on"], "How much further the price went your way after you left, up to the square-off.", ".lab"],
  [["Best other exit"], "Of the exit rules replayed on your own entries, the one that would have made the most — and by how much more (or less) than your exits.", ".lab"],
  [["Other exits on the same entries"], "Your entries replayed with a 0.5% stop and 1% target, a 0.5% trailing stop, a break-even stop, and holding to the square-off — after the same charges.", ".lab"],
  [["Habits that showed"], "Revenge trades, trading after the daily stop or target, over-trading, holding losers, cutting winners, against VWAP, chasing, the first 5 and last 30 minutes, costs.", ".lab"],
  [["Run"], "How far the trade went against you (red) and for you (green) while you were in; the mark is where you closed.", ".lab"],
  [["↻ Replay again"], "Work the day out again from Zerodha's 1-minute bars (the replay is kept once worked out).", ".lab"],
  [["Live board"], "Every open position, read on every tick by the desk’s exit coach: HOLD, TIGHTEN, BOOK PART or EXIT NOW, with the price, the stop, the target and the reasons. It never trades.", ".lab"],
  [["Coach"], "Today against your own earlier days: what to prevent (with what it has cost you and a rule), what to keep doing, and the days and trades most like it.", ".lab"],
  [["Take profit at"], "The next place to take profit: the nearest level ahead, just before a wall of orders, or the edge of the pulse’s window.", ".fb"],
  [["Exit now at"], "What a market order would get now: the bid for a long, the offer for a short.", ".fb"],
  [["Next target"], "The nearest level ahead of the price in the trade’s direction — the desk’s ladder, or a target the AI chose and the desk checked.", ".fb"],
  [["Stop"], "The coach’s own stop: a first stop, moved to break-even once the trade has paid, then trailed behind the best price. It is only ever moved towards the price.", ".fb"],
  [["Why leave"], "What speaks for leaving now, the heaviest first. Each one adds to the exit pressure.", ".fb"],
  [["Why stay"], "What speaks for holding. None of it ever moves a stop away.", ".fb"],
  [["Exit levels"], "The price levels around this position, all from the desk’s own data: highs and lows, VWAP, pivots, round numbers, order walls. The AI chooses its targets and stop among them; the desk checks every choice before it is shown.", ".fb"],
  [["T1", "T2"], "A level the AI chose to take profit at. It passed the desk’s check: on the level map, ahead of the price, worth more than the costs, within reach before the square-off.", ".fb-lv"],
  [["STOP"], "Where the trade is proved wrong. Never further from the price than the coach’s own stop — if the AI’s level is further, the coach’s stop stands.", ".fb-lv"],
  [["TURN"], "Where the AI thinks a turn against the position is most likely before the first target, with the order-book sign that would confirm it.", ".fb-lv"],
  [["NOW"], "The last price, in its place among the levels.", ".fb-lv"],
  [["Level"], "T1 and T2: the AI’s targets. STOP: where the trade is wrong. TURN: where a turn is likely. A dot: a level on the desk’s map that the AI did not choose.", ".fb-lv"],
  [["What it is"], "What makes this price a level. Names joined by + sit at the same price: the more of them, the stronger the level.", ".fb-lv"],
  [["Landed today"], "Positions closed today, as the board recorded them: the P&L, the best while in, where the coach said EXIT and where you left.", ".fb"],
  [["Best while you were in"], "The minute with the most profit while you held the trade — the least loss when it never paid — with its time and price.", ".lab"],
  [["Best up to the square-off"], "The best moment from your entry to the square-off, whether or not you were still in.", ".lab"],
  [["Gap"], "Minutes between the trade’s best moment and your exit. Late: you stayed more than two minutes past it.", ".lab"],
  [["Efficiency", "Exit efficiency"], "Your profit as a share of the most that was on offer while you were in the trade.", ".lab"],
  [["To prevent"], "Costly habits seen today or coming back, each with what it has cost in your own numbers and one rule to stop it.", ".lab"],
  [["To keep doing"], "What works for you, in your own numbers: keep to it.", ".lab"],
  [["Today against your usual"], "Today’s figures beside the average of your earlier trading days. Better or worse is said only when the gap is real.", ".lab"],
  [["Days like this one"], "Your earlier days closest to today in trades, timing, habits and result.", ".lab"],
  [["Trades taken the same way before"], "Your earlier trades on the same side, around the same hour and on the same side of VWAP — and how they turned out.", ".lab"],
  [["AI research, shared"], "What the AI has already found on a stock — by any feature: AI Live, AI Research, the position coach, the Live board, TradeAI. Kept once and read everywhere, so nothing is asked twice.", ".shr"],
  [["All stocks"], "Every fresh finding, newest first.", ".shr"],
  [["Learned"], "What the desk has measured by itself after every close: how often each kind of level held when the price tested it, and what a trade from it made after charges. No AI model is asked.", ".shr"],
  [["A trade from it"], "The average result of trading back from this kind of level, after charges and slippage. Proven only from 20 sessions and an average three times its margin of error.", ".shr"],
  [["Kind of level"], "The kinds of level the desk studies: yesterday’s high, low and close, pivots, round numbers, VWAP, the opening range, Bollinger bands, swings, retests of the day’s extremes.", ".shr"],
  [["Held"], "Of the tests that resolved, the share where the price fell back one step before closing beyond the level.", ".shr"],
  [["Tests"], "How many times the price came to a level of this kind and either held or broke. The more tests, the more the share means.", ".shr"],
  [["Study now"], "Study the trading days not yet studied (today after 3:40 PM), from Zerodha’s 1-minute bars. Arithmetic only: it costs no AI tokens.", ".shr"],
  [["Side by side"], "NIFTY 50 and SENSEX together: how closely they move, which did better, and every month of every year with both.", ".ix"],
  [["Points"], "Show every move in index points instead of percent.", ".ix"],
  [["Every year, every month"], "Each cell is the month’s move from the previous month’s close; darker = bigger. The rows beneath sum up each calendar month.", ".ix"],
  [["Each calendar month over the years"], "How each month of the year has behaved over all the years on record: how often it rose, its average and median, its best and worst year.", ".ix"],
  [["Rose"], "How many years the month (or the year) ended above the previous close, out of how many.", ".ix"],
  [["Spread"], "The standard deviation of the month’s moves: about two in three years fell within this of the average.", ".ix"],
  [["Avg day range"], "The average high-to-low range of a session in that month, as a share of the previous close.", ".ix"],
  [["Deepest fall"], "The largest fall from a high to a later low inside the year.", ".ix"],
  [["68% range", "90% range"], "Where the close is expected with that confidence, from the index’s own volatility for the sessions left. A fair 68% range holds about two closes in three.", ".ix"],
  [["Expected close"], "The desk’s central projection for the end of the period, from the history before it began, carried forward with the move so far.", ".ix"],
  [["Lean right"], "How often the projection’s lean (up or down) was right, beside the base rate of always saying “it rises”.", ".ix"],
  [["Inside the 68% range"], "How often the actual close fell inside the projected 68% range. Near 68% = honest; far above = too wide; far below = too narrow.", ".ix"],
  [["Average error"], "The average distance between projected and actual close, against simply expecting no change. Skill above 0% beats “no change”.", ".ix"],
  [["The ledger"], "Every projection frozen when it was made, the desk’s and the AI’s, scored when its period ended. Nothing in it is rewritten.", ".ix"],
  [["Ask the AI for its projection", "Ask the AI again"], "The AI model gives its own projection from the desk’s numbers. The desk checks it against the index’s volatility and keeps it in the ledger to be scored. One paid request.", ".ix"],
  [["Score"], "The points for the stock’s side, from every reason that counted (trend, strength, set-up, volume, the desk’s engines, the world, the sector, the news), out of 99.", ".t10"],
  [["Side"], "LONG or SHORT: the side with more points. A stock whose two sides are close is left off the list.", ".t10"],
  [["Plan"], "The intraday plan’s entry, stop and first target, set from completed bars before the session — and, in the session, where the price stands against them.", ".t10"],
  [["Why"], "The heaviest reason for the trade, or the AI’s thesis when it reviewed the list. Open the row for every reason and the data behind it.", ".t10"],
  [["AI review"], "On need: the AI Engine reviews the list before the open, after the close and when it really changes in the session. It can only order, keep or drop the desk’s candidates.", ".t10"],
  [["Today"], "The change from yesterday’s close.", ".rw"],
  [["RSI"], "The 14-day RSI with today’s live price as the newest bar, and where it was at yesterday’s close.", ".rw"],
  [["Traded a day"], "The average value traded a day over the last 20 sessions, in crore.", ".rw"],
  [["Day book", "Day book saved by itself"], "Every trading day's report — profit, loss, charges, margin, what went well — saved by itself at 3:45 PM, and any missed day within the hour. Nothing is saved by hand.", ".jr-wrap"],
  // Social Media (/vdesk/social)
  [["↻ Read now", "Read now"], "Read every source now. They are also read by themselves every few minutes, with no page open.", ".soc"],
  [["Sources & settings", "⚙ Sources & settings"], "Add or remove sources, choose what to track, the AI's hourly budget and the X API token (superadmin).", ".soc"],
  [["Live feed"], "News and posts from your sources, newest first, read again every 20 seconds. New items slide in highlighted.", ".soc"],
  [["Market-related only"], "Hide items the rules and the AI found unrelated to Indian markets (sport, gossip and the like).", ".soc"],
  [["Organized for trading"], "What the desk's rules and the AI model made of the feed: the brief, the mood, the stocks and sectors in the news, and the alerts. It also feeds the forecast, the Intraday plans and TradeAI.", ".soc"],
  [["AI brief"], "The AI model's summary of the last six hours' market items, written when you press Ask the AI (or by itself every half hour, if switched on). One paid request.", ".soc"],
  [["Desk brief"], "The brief the desk's rules write from the organised items — headline, themes, stocks to watch, sectors, risks and a checklist. Always there, no AI, no cost.", ".soc"],
  [["Ask the AI", "Rewrite with AI"], "Have the AI model write its brief over the last six hours' items: one paid request. The desk's own brief is free and always shown.", ".soc"],
  [["When the AI reads an item"], "Only when needed: the AI reads just the items that matter to you (open positions, tracked stocks, high impact) and that the rules cannot settle. Every item: all market-related ones. Never: the rules only.", ".soc"],
  [["Alerts"], "High-impact news on your open positions and tracked stocks goes to Telegram / WhatsApp the moment it is read — at most one per stock every 30 minutes, 12 a day.", ".soc"],
  [["News mood · 24 h"], "The tone of the last day's market items, from −100 (bearish) to +100 (bullish). Newer and higher-impact items weigh more.", ".soc"],
  [["Stock radar"], "The NSE stocks named most in the last day's market items, with their tone and the latest headline. ★ marks a stock you track.", ".soc"],
  [["Sectors in the news"], "Sectors named in the last day's items, coloured and marked ▲ ▼ ● by their tone. Click one to filter the feed.", ".soc"],
  [["High-impact alerts"], "Items the AI (or the rules) rated high impact, and medium-impact items about stocks you track.", ".soc"],
  [["Batches an hour"], "How many batches of eight items the AI model may read an hour. Each batch is one paid request; 0 leaves the rules alone.", ".soc"],
  [["What to track"], "Sectors, keywords and stocks: they decide which items count as market-related and which become alerts.", ".soc"],
  [["Accounts & keys"], "Official API tokens only — never usernames and passwords, which platforms forbid for automated use.", ".soc"],
  [["Suggestions — one click to add"], "Ready-made sources: news sites, NSE announcements, Reddit communities and X accounts. X needs your API token.", ".soc"],
  [["Social Media"], "Live news and posts that can move NSE and BSE stocks, organised for trading. Opens in a new tab."],
  [["Back to Claude Sonnet 5.5"], "Make Claude Sonnet 5.5 the default model again. Without the Anthropic key saved, the AI waits for it.", ".ais"],
  [["API key", "Save & use"], "The key from the chosen company's developer console. Stored encrypted on the server, never shown again; switching companies keeps it.", ".ais"],
  [["↻ Refresh models", "Refresh models"], "Read the models this key can use from the company now, so the list stays current. Spends no tokens.", ".ais"],
  [["Web search"], "Which company gathers the world brief and the news check. DeepSeek and Kimi have no web search, so another saved company does it.", ".ais"],
  [["Use"], "Make this company's model the default for every page now (its key is already saved).", ".ais"],
  [["Save"], "Store these settings.", ".adm-form"],
  [["Client ID", "Google Client ID"], "The public name of your Google sign-in client. It ends in .apps.googleusercontent.com."],
  [["Client Secret", "Google Client Secret"], "The private half of the Google sign-in client. Stored encrypted; never shown again."],
  [["Save credentials"], "Store the Google credentials. They are used from the next sign-in."],
  [["Measurement ID"], "The Google Analytics ID of the public website, like G-XXXXXXXXXX. Empty turns analytics off."],
  [["Add admin"], "Allow this Google account to sign in to the private area."],
  [["Test the key"], "Send one tiny request to check that the key and the model work."],
  [["Remove the key"], "Delete the stored API key. The AI features switch off; everything else keeps working."],
  [["Save the co-pilot's limits"], "Store these limits. The desk uses them from the next reading."],
  [["Model"], "Which of the chosen company's models writes strategies, debriefs and briefs. A change is saved at once and used from the next request. More capable models cost more.", ".ais"],
  [["Model for the co-pilot"], "The model for live readings. A faster one answers sooner."],
  [["Shortest time between readings (seconds)"], "However much happens, the co-pilot does not read one stock more often than this."],
  [["Most readings in a day"], "A hard daily limit across all stocks. When it is reached the co-pilot stops until tomorrow."],
  [["Look again after this many quiet minutes"], "With “Go live” on and nothing happening, read again after this long. 0 means only when something happens."],
  /* ---- Positions & orders (the account and trading) */
  [["Positions & orders"], "Your Zerodha account: positions with live P&L, holdings, orders, trades and funds — and your limits. Every switch of trading is under Controls on the home page. For the account owner only."],
  [["Positions"], "What you bought or sold today (and F&O carried overnight), with P&L at the live price.", ".tr"],
  [["Holdings"], "Delivery shares in your demat account, with what you paid and what they are worth now.", ".tr"],
  [["Orders"], "Today’s order book: orders still open (they can be changed or cancelled), executed ones, and the trades that filled them.", ".tr"],
  [["Funds"], "Margin and cash as Zerodha reports them, for equity and commodity.", ".tr"],
  [["Product"], "MIS = intraday (squared off by Zerodha before the close), CNC = delivery, NRML = F&O carried overnight.", ".tr"],
  [["Instrument"], "The trading symbol and its exchange.", ".tr"],
  [["Qty.", "Qty"], "Number of shares (or units). Negative means a short position.", ".tr, .tr-ticket"],
  [["Avg.", "Avg. cost"], "The average price you paid (or sold at, for a short).", ".tr"],
  [["LTP"], "Last traded price — live while prices stream, otherwise refreshed every few seconds.", ".tr, .tr-ticket"],
  [["P&L"], "Profit or loss in rupees at the live price. For positions it follows Zerodha’s formula: sold value − bought value + open quantity × price.", ".tr"],
  [["Chg."], "The price change since yesterday’s close.", ".tr"],
  [["Cur. val"], "What the holding is worth at the live price.", ".tr"],
  [["Net chg."], "Profit or loss on the holding as a percentage of what you paid.", ".tr"],
  [["Day chg."], "How much the share has moved since yesterday’s close.", ".tr"],
  [["Exit"], "Close this position with an opposite order. You choose the quantity and confirm. Greyed out while trading is off.", ".tr"],
  [["Modify"], "Change an open order’s quantity, price, trigger or type. Greyed out while trading is off.", ".tr"],
  [["Exit all positions"], "Emergency square-off: an opposite market order (with protection) for every open position, after cancelling pending orders if you tick that. You type EXIT ALL to confirm."],
  [["Open orders", "Executed orders", "Trades"], "Orders still waiting at the exchange, orders that finished (filled, rejected or cancelled), and the individual fills.", ".tr"],
  [["Available margin", "Margin available"], "What Zerodha says you can use for new trades right now."],
  [["Margins used"], "Margin blocked by your open positions and orders, as Zerodha reports it."],
  [["Realised P&L"], "Zerodha's term: what the closed trades made or lost before any cost (sell value − buy value). Charges & taxes are taken off in Net realised P&L."],
  [["Net realised P&L"], "Zerodha's term: Realised P&L − Charges & taxes. The Journal's charges are an estimate from Zerodha's published rates; your contract note is the truth."],
  [["Unrealised P&L"], "Zerodha's term: profit or loss on positions not yet closed, at today's price."],
  [["Other credits & debits"], "Zerodha's term: ledger entries that are not trades (DP charges, AMC, interest, dividends). The API does not give them: read your Console ledger or enter them in the Journal. They are part of Net realised P&L."],
  [["Total P&L"], "Zerodha's term: the whole profit or loss of the positions (today's) or the holdings (since you bought them)."],
  [["Day's P&L"], "Zerodha's term: how much your holdings moved today, against yesterday's close."],
  [["Used margin"], "Margin blocked by open positions and pending orders."],
  [["Ask the coach"], `The AI reads your positions and holdings beside the desk’s live call and levels, and says what it would do with each. It advises only; it cannot place orders. ${TOKENS}`],
  [["Open exit form"], "Opens the exit form for this position, prefilled. You still choose the quantity and confirm."],
  [["Trigger price"], "The price that sets off a stop order. SL: then a limit order at your price. SL-M: then a market order.", ".tr-ticket, .tr-dialog"],
  [["Market protection %"], "Zerodha turns a market order into a limit this far from the price, so it cannot fill at any price. Empty = Zerodha’s automatic limit.", ".tr-ticket"],
  [["Validity"], "Day: the order stays until filled or the close. Immediate or cancel: whatever cannot fill at once is cancelled.", ".tr-ticket"],
  [["After-market order (AMO)"], "Placed now, sent to the exchange when the market next opens."],
  [["Intraday"], "MIS: squared off by Zerodha before the close; needs less margin.", ".tr-ticket"],
  [["Longterm"], "CNC: delivery — the shares go to your demat account.", ".tr-ticket"],
  [["Overnight"], "NRML: an F&O position you can carry to the next day.", ".tr-ticket"],
  [["Market"], "Fill at the best available price now (with market protection).", ".tr-ticket"],
  [["Limit"], "Fill only at your price or better.", ".tr-ticket"],
  [["SL"], "Stop-loss limit: when the trigger is touched, a limit order at your price is sent.", ".tr-ticket"],
  [["SL-M"], "Stop-loss market: when the trigger is touched, a market order is sent.", ".tr-ticket"],

  /* ---- Research */
  [["Research"], "Pre-market and post-market preparation for your watchlist: a data sheet per stock and, with an AI key, a note and a summary."],
  [["Pre-market", "Post-market"], "Before the open the research looks at what to expect today; after the close it reviews today and prepares tomorrow."],
  [["Key levels"], "Resistances above, supports below and the pivot — taken from the desk’s own levels.", ".rs"],
  [["Scenarios for the session"], "If-then plans tied to levels: what it would mean if the stock opens or trades above or below them.", ".rs"],
  [["Long trigger", "Short trigger (intraday)"], "What would have to happen before a trade on that side makes sense.", ".rs"],
  [["Cancels the idea"], "The level or event that would prove the bias wrong.", ".rs"],
  [["Stand aside if"], "Conditions in which the stock is best left alone.", ".rs"],
  [["Data sheet"], "The desk’s raw numbers for the stock: indicators, levels, setups, backtests and the multi-time-frame view.", ".rs"],
  [["AI notes"], "Have the AI write a research note per stock and a summary. Off, you get the data sheets only.", ".rs"],
  [["Open on desk"], "Open this stock on the trading desk.", ".rs"],
  [["Lists disagree: leave it"], "One of the desk’s lists has this stock long and another has it short. It loses its rank on all of them."],
  [["Watch only"], "The record behind this side has not proven a profit after costs over 20 sessions or more. See what it does; it is no reason to trade."],
  [["Its own record"], "What this list’s earlier picks made after costs, counted by whole sessions. It decides how strongly the list is worded."],
  [["Later days"], "The set-up’s result on sessions that had no part in choosing it. Only these can prove it.", ".sx-lab"],
  [["Earlier days"], "The sessions that chose the set-up. A good figure here proves nothing: it was picked for being good.", ".sx-lab"],

  /* ---- Research → Advisor: measured odds */
  [["Advisor"], "Your watchlist read by measured odds: what followed the past days most like today, whether such calls held up when tested forward, and a plan sized for your risk."],
  [["Measured odds"], "Frequencies from this stock’s own past: how the days most like today turned out, and whether calls like this held up when each was made from earlier data only. Not a forecast."],
  [["Risk per trade"], "The money you accept losing if a trade hits its stop. Every quantity on the board is this amount divided by the distance to the stop."],
  [["Does the method work on your watchlist?"], "The forward test of every stock on the board added together. One stock can look good by luck; a method that holds across many is harder to fake."],
  [["Forward record"], "Every favourable call, written down the day it was made and scored later by the engine’s own rules. It starts empty, and hindsight cannot improve it."],
  [["Latest calls"], "The most recent favourable readings and, once known, how each one ended in R."],
  [["How to read this"], "The method in four steps: similar days, two fixed trades, the forward test that decides the grade, and sizing by risk."],
  [["Swing"], "A trade held for up to ten sessions: in at the next open, stop 1.5 ATR away, target 2.25 ATR.", ".av-kind"],
  [["Day"], "A trade for one session: in at the open, stop 0.6 ATR away, out at the close.", ".av-kind"],
  [["The measured odds say"], "What the AI took from the measured odds and their forward test when it made this decision."],
  [["After similar days"], "Where the stock went, close to close, after the days most like today. No stop, no target, no costs."],
  [["Most similar days"], "The past days that looked most like today, and what a swing long taken the next morning did, in R after costs."],
  [["Were its odds honest?"], "Over the forward test: when the similar days said a swing long would win this often, how often did it? Close numbers mean the odds can be believed."],

  /* ---- the ticket's exit plan and pre-trade check */
  [["Stop"], "The price at which you accept the trade is wrong and get out. It is an order of its own: sent for you the moment the entry fills, or by your press on “Place the stop” if you untick that.", ".tr-plan"],
  [["Target"], "The price at which you plan to take the profit. Kept as your plan; not sent as an order.", ".tr-plan"],
  [["Risk ₹"], "The money you accept losing on this trade. With a stop it gives the quantity that fits.", ".tr-plan"],
  [["Margin needed"], "What Zerodha’s calculator says this order would block from your funds.", ".tr-pre"],
  [["Available"], "The margin your account has free right now.", ".tr-pre"],
  [["Charges"], "Brokerage, taxes and exchange fees for this order, by Zerodha’s calculator.", ".tr-pre"],
  [["Place the stop"], "Send the stop-loss order for the entry that has filled: one press, on the other side, for the shares that filled. Needed only when the desk did not place it by itself, and it then says why."],
  [["Place this stop at the exchange as soon as the entry fills"], "Ticked: your press on the entry also approves its stop, and the server sends it as a stop-market order the moment the entry fills. If it cannot be placed you are told at once. Unticked: the stop waits for your own press."],
  [["Place the stop…", "Change…"], "Open the stop-loss order for the entry as a ticket. Nothing is sent until you confirm it."],

  /* ---- the terminal on a phone or tablet */
  [["More"], "The rest of the workspaces, the market clock, the Zerodha connection and the theme.", ".tm-bnav"],
  [["Connect"], "Go to the Desk to log in to Zerodha.", ".tm-sheet"],
  [["Light theme", "Dark theme"], "Switch the whole terminal between dark and light.", ".tm-sheet"],
  [["Open on the Desk"], "Open this stock on the Desk: chart, live call, order book."],

  /* ---- research: the direction */
  [["Long-term owner"], "Is this a stock in a durable uptrend worth owning? Its 200-day line, the long-term checks, its place in the 52-week range and its drawdown.", ".dir"],
  [["Trend follower"], "Is the swing trend up, and is it strong? The swing reading, the 20- and 50-day averages, and ADX.", ".dir"],
  [["Momentum"], "Is buying pressure building or fading? RSI, MACD and the 20-day rate of change.", ".dir"],
  [["Measured odds"], "Did days like today pay, tested forward? The Advisor's grade — the only lens tested on unseen data.", ".dir"],
  [["Habits"], "How this stock usually behaves from here, from its own one-year record.", ".dir"],
  [["Market backdrop"], "Whether the Nifty's tide is with the stock or against it.", ".dir"],
  [["Risk"], "Whether it can be traded sensibly: volatility, liquidity and the room to the next level. It never picks a direction; it lowers the confidence.", ".dir"],
  [["Entry", "Stop", "Targets", "Reward : risk"], "The plan for this direction, taken from the stock's own levels.", ".dir"],
  [["Time zone converter"], "Pick a date and time in one zone and see it in another. Every zone in the world, with daylight saving."],

  /* ---- AI Engine, Mandir, new tools */
  [["AI Engine"], "Everything about the AI: every feature, rule and condition — and, for the superadmin, the AI brains, the real instructions and the skills file. Word download."],
  [["Brains", "+ Add a brain"], "Standing instructions for the AI. From the next request on, every AI feature a brain belongs to follows it. The default AI model writes and places each one; only the superadmin sees them."],
  [["Real instructions"], "Word for word, what each AI feature sends the AI now — its own instructions, then the brains added to it."],
  [["Use my wording"], "Put back the words you wrote, instead of the AI's version."],
  [["Download Word ⤓", "Word ⤓"], "Download this page as a Word file (.docx)."],
  [["Heatmap"], "One tile per stock: size by value traded, colour by today's change. Click a tile to open the stock."],
  [["Custom scanner · NIFTY 500"], "Your own conditions over the Nifty 500's daily closes, with today's live price. All conditions must hold."],
  [["Alerts on your phone (Telegram)"], "Price alerts the server sees with no page open, the risk guard locking the day and the 3:45 PM report, as Telegram messages."],
  [["Seasonality — month by month"], "Each calendar month's return, year by year, with the average and how often it rose. A past frequency, not a forecast."],

  /* ---- Document */
  [["Document", "DrishtiAI — the complete guide"], "The complete guide to this advisor in plain English: every feature, who does what, and every rule — what it does, how and when. Search it, or read it from the top."],
  [["How it works"], "One business rule in full: who does it, when, the steps, and its honest limits."],
  [["Limits & honest notes", "Limits & honest notes."], "What the rule cannot do, and where it is only an estimate."],

  /* ---- Journal: periods and analytics */
  [["Profit and loss by period"], "Every period at once — today, yesterday, this week, month and quarter, the last 6, 9 and 12 months, this financial year, each past one and all time — each trade on the day it was closed, after estimated charges. Click a row to open it.", ".jr"],
  [["Net realised P&L by financial year", "Net P&L by financial year"], "One bar per financial year (1 April to 31 March); the current one so far. Point at a year for its figures, click to open it.", ".jr"],
  [["Every month since the start"], "Each month's net profit or loss, financial years down and April to March across, with the year's total. Deeper colour, larger result.", ".jr"],
  [["Where the history comes from"], "Kite's API gives only today's trades, so the server reads them every 5 minutes on weekdays while Zerodha is connected; earlier years come from Zerodha Console tradebook files, imported once.", ".jr"],
  [["Retrospective analysis"], "What went well, what went wrong, what to keep doing, what to stop and what to try next — worked out from your own trades in the period shown, and saved.", ".jr"],
  [["Trading health"], "A score from 0 to 100 from six simple checks of the period's trades. Higher is better. It looks back; it does not predict.", ".jr"],
  [["Drop tradebook files here, or click to choose"], "Upload Zerodha Console tradebooks (.xlsx or .csv, many at once). Every trade is saved with all its columns, each file is kept as it came, and repeats are ignored.", ".jr"],
  [["Read again"], "Read a kept tradebook file again: only trades the journal does not have yet are added.", ".jr"],
  [["Delete copy"], "Delete the kept copy of an uploaded file. Its trades stay in the journal.", ".jr"],
  [["Read today’s trades now"], "Read today's trades from Kite at once instead of waiting for the next automatic read (every 5 minutes).", ".jr"],
  [["☆ Save this view"], "Save this period (or custom range) and the filters under a name, in the database, to open again in one click.", ".jr"],
  [["Charges & taxes vs realised P&L", "Charges vs gross"], "Charges & taxes as a share of the realised profit: how much of what the trades made the costs took.", ".jr"],
  [["Month by month", "Day by day"], "The open period split into months or days, each with trades, win rate, gross, charges and net. ⤓ CSV downloads it.", ".jr"],

  /* ---- Trade Analysis */
  [["Trade Analysis"], "Every trading day read back: profit, loss, charges and taxes, trades and margin, what went well and what did not. Saved by itself at 3:45 PM IST.", ".ta"],
  [["Save today now", "Save this day"], "Build the report from the journal's trades (Zerodha's fills) and the broker's readings now, and save it. Your notes are kept. Figures are never typed in.", ".ta"],
  [["Total profit", "Total loss"], "Profit is the sum of the trades that closed above zero; loss is the sum of those that closed below zero. Both are before charges.", ".ta"],
  [["Charges & taxes", "Charges and taxes"], "Brokerage, STT, exchange fees, SEBI fee, GST, stamp duty and DP charge: an estimate from Zerodha's published rates. The contract note is the truth.", ".ta"],
  [["Process score"], "From the good and bad practices found in the day's trades: how the day was traded, not what it made. A reminder about habits.", ".ta"],

  /* ---- AI Live and AI Research */
  [["AI Live"], "Ask the AI model to read this stock's live numbers now: where it is more likely to go in the next 15–30 minutes. The desk's own arithmetic answers first, without AI.", ".ab"],
  [["AI Research"], "Ask the AI model to prepare this stock for the next trading session, from the earlier data. The desk's own outlook answers first, without AI.", ".ab"],
  [["Engine + AI analyst", "Engine + AI analysts", "Desk’s own arithmetic — no AI"], "Whether the answer is the desk's arithmetic alone, or that arithmetic weighed together with the AI model's reading.", ".ab"],
  [["% agree", "agree"], "How much of the weight (the desk's engine and the AI analyst, by track record) sits on the winning side. Agreement is not a probability of profit.", ".ab"],
  [["AI, one by one"], "Runs the top stocks of the list shown through the default AI model one after another. Each stock is one of today's AI runs, billed by the AI company. Nothing starts until you press a button.", ".mb"],
  [["Next 30 min", "Next session"], "The desk's read for the next 15–30 minutes, or for the next trading session. Click to show it.", ".ab"],

  /* ---- the daily goal and profit protection */
  [["Daily goal and profit protection"], "Today's target (3% of the morning's available margin by default) and daily stop (half the target), and a guard against giving profits back. Reminders on screen, with a sound, and on your phone. It never trades for you.", ".dg"],
  [["Best today"], "The highest the day's P&L has been today. The guard watches how much of it you give back.", ".dg"],
  [["Keep at least"], "Once the day has been up 1% of your margin, at least half of the day's best should be kept. Falling below it raises a reminder to book and stop.", ".dg"],
  [["Of the target"], "Today's P&L as a share of the daily target. At 80% a reminder says to trail the stops and add nothing new.", ".dg"],
  [["Today"], "Today's P&L on all positions, open and closed, as Zerodha reports it (before charges).", ".dg"],

  /* ---- the Mandir's list */
  [["The list"], "Every uploaded bhajan, in the order they play. Tap one to play it. With Auto ON they play one after another and start again after the last; with Auto OFF the one playing repeats.", ".mdr"],
  [["Show video", "Hide video"], "Show the picture of the video playing, here in the card only. Without it, a video plays as sound in the background like the rest.", ".mdr"],

  /* ---- world markets and the NSE forecast */
  [["What the cues say"], "Every overseas and Indian cue, with which way it points and why: GIFT Nifty, the US, Asia, Europe, the rupee, crude, both VIXes, FII flows, the Nifty option chain and the world-news mood.", ".gm"],
  [["World markets"], "The overseas indices (from your FMP key), GIFT Nifty, the rupee, crude and India VIX (from Zerodha), and figures from the world brief, with whether each market is trading now.", ".gm"],
  [["Sectors in the way"], "The Indian sectors most exposed to tonight's cues: IT to the Nasdaq and the rupee, metals to China, oil-sensitive stocks to crude, banks to foreign flows.", ".gm"],
  [["Market"], "The index or price, with its region and where the number came from.", ".gm-table"],
  [["Status"], "Whether that exchange is trading now, opens later today, or is closed — from its own hours and time zone (holidays are not known).", ".gm-table"],

  /* ---- the option chain */
  [["OI"], "Open interest: how many contracts of that strike are open. Big call OI tends to act as a ceiling, big put OI as a floor.", ".oc"],
  [["OI chg"], "Open interest added (+) or closed (−) since the last reading of the previous session.", ".oc"],
  [["IV"], "Implied volatility in % a year: how much movement the option's price expects. Worked out from the price (Black-76).", ".oc"],
  [["LTP"], "The option's last traded price, with its change on the day below.", ".oc"],
  [["Strike"], "The price at which the option can be exercised. The row inside blue lines is at the money; shaded cells are in the money.", ".oc"],
  [["Calls", "Puts"], "Calls gain when the price rises, puts when it falls. Writers (sellers) of calls cap the upside; writers of puts support the downside.", ".oc"],

  /* ---- TradeAI's answer modes and settings */
  [["How TradeAI answers"], "The default answer mode, whether TradeAI may use the AI model, and at most how many model answers a day.", ".tai-set"],
  [["Models, in order (measured answer time)"], "The default model first, then the fallbacks, with how fast each has actually answered here. The next is asked only if one fails.", ".tai-set"],

  /* ---- the Intraday plan (Desk while the market is shut; Research → Intraday research) */
  [["Intraday research · next session"], "Tomorrow's intraday plan for each stock you pick — the decision, where it may open and trade, and how the same rules did on its past sessions. Arithmetic only: no AI, no tokens."],
  [["Levels for the day"], "The prices that matter tomorrow, highest first: resistances, the long trigger, the previous day's high, close and low, the pivot, the expected open, the short trigger and supports. The number on the right is the distance from the expected open.", ".ip"],
  [["For", "Against"], "The evidence on each side of the plan, with its numbers: the outlook's strongest components, what followed similar days, and how these rules did on this stock.", ".ip"],
  [["Before you trade it"], "Conditions to check at the open before placing the order. Tick them as you go; the ticks are not saved.", ".ip"],
  [["Trigger"], "The price the stock must trade beyond, after 9:30, for the plan to start. Nothing happens before it trades there.", ".ip"],
  [["Rules"], "Which version of the plan was replayed: only the side the chart leaned to, either side (whichever triggered first), or the 9:15–9:30 range break.", ".ip-table"],
  [["Avg R", "Total R"], "Results in R: 1R is the planned risk (entry to stop). +0.30R means a trade made 30% of what it risked, after costs.", ".ip-table"],
  [["Verdict"], "Held up: positive and steady enough that luck is an unlikely explanation. Positive, not proven: positive, but it could be luck. Did not pay: lost after costs. Too few to judge: under eight trades.", ".ip-table"],
  [["Won"], "The share of trades that ended above zero after costs.", ".ip-table"],
  [["Expected open"], "Where the stock may open: GIFT Nifty's overnight move times this stock's measured sensitivity to the Nifty's gaps, when that cue is there; otherwise the last close.", ".ir-table"],
  [["Expected range"], "A normal day's high-to-low span for this stock, placed around the expected open and tilted slightly toward the lean.", ".ir-table"],
  [["Record"], "How the same rules did on this stock's past sessions: share of trades won, number of trades, and the average result in R after costs.", ".ir-table"],
  [["Strength"], "Blends how much of the outlook's evidence agrees with how the same rules did on this stock. Not a probability of profit.", ".ir-table"],

  /* ---- paper trading and the market board */
  [["Paper trading", "Paper"], "The desk's live call followed with play money — in today's market, on past sessions, and in an auto mode. No order is ever sent from it, and it is separate from real trading, which works as before.", ".pp"],
  [["Auto mode ON", "Auto mode OFF"], "Paper-trades the live market every five minutes and re-tests the setup on history after each close, by itself. It has no effect on real trading.", ".pp"],
  [["Paper-trade today now"], "Read today's 5-minute closes now and turn the live calls into paper trades.", ".pp"],
  [["Clear paper record"], "Forget every paper trade and finding. Settings stay.", ".pp"],
  [["Setup"], "A fingerprint of the rules that decide every call and the cost assumed. Paper counts are kept per setup, so a change to the engine starts a new count.", ".pp"],
  [["Top gainers", "Top losers"], "The stocks of the chosen index up or down the most today, by % change against the previous close.", ".mb"],
  [["Most active"], "The most rupees traded today: volume × VWAP.", ".mb"],
  [["Volume surge", "× usual"], "Today's value traded against the stock's 20-day average day; 2× means twice the usual by now.", ".mb"],
  [["RSI overbought", "RSI oversold"], "Daily RSI at or above 70, or at or below 30, with today's price as the newest bar. A description of how far price has run, not a signal.", ".mb"],
  [["Above VWAP", "Below VWAP", "vs VWAP"], "Where the price stands against the day's volume-weighted average price.", ".mb"],
  [["Near 52-wk high", "Near 52-wk low"], "Within 3% of the 52-week high or low (daily closes plus today's range).", ".mb"],

  /* ---- the full chart */
  [["Chart"], "The full chart: every interval from 1 minute to 1 month, live, with indicators, drawing tools, compare, patterns, pivots and a technical summary.", ".sv__chartbar"],
  [["View"], "Candlestick patterns, pivot points and the price scale (auto, log, percent).", ".kc"],
  [["Zoom", "Zoom in", "Zoom out"], "Zoom the chart in or out around the newest bar (keys + and −; 0 resets). The mouse wheel and pinch work too.", ".kc"],
  [["Patterns"], "Marks candlestick patterns on the chart: engulfing, hammer, shooting star, morning and evening star.", ".kc"],
  [["Pivots"], "Classic floor pivots — P, R1 to R3 and S1 to S3 — from the previous session (or the previous bar on daily and longer charts).", ".kc"],
  [["Auto", "Log", "%"], "The price scale: ordinary, logarithmic (equal moves in percent look equal), or percent from the first bar on screen.", ".kc"],
  [["Moving averages", "Oscillators", "Summary"], "Each indicator votes buy, sell or neutral on the latest bar; the gauge shows the tally. A count of readings, not advice.", ".ts"],

  /* ---- price alerts and the palette */
  [["Price alerts"], "Be told when a stock reaches a level: a sound, a note on this page and, if you allow them, a browser notification. Kept in the database; checked while the terminal is open. An alert never trades."],
  [["Set alert"], "Save this alert. Leave the side on “reaches” and it is taken from the price now."],
  [["Fired"], "Alerts whose level was reached, with the time and the price seen.", ".tm-alerts"],
  [["Allow notifications"], "Let this site show a browser notification when an alert fires, even when the tab is in the background."],
];

const PATTERNS = [
  [/^show (all \d+ round trips|only the latest \d+)$/, "The list opens on the latest trades. The figures above always cover every trade in the period."],
  [/^use [\d,]+ shares for /, "Set the quantity so that being stopped out loses about the risk you entered: the risk divided by the distance from the entry to the stop."],
  [/^order limits/, "A guard against a fat finger: an order above these is refused unless it only closes something you already hold."],
  [/^research \d+ stocks?$/, "Run the research for the stocks picked above."],
  [/^plan \d+ stocks? for intraday$/, "Build tomorrow's intraday plan for each picked stock, one after another. No AI is used."],
  [/^how .+ trades inside a day$/, "Measured on this stock's own 5-minute bars: its normal daily range, the opening range, when the high and low come, trend days, VWAP and gaps."],
  [/^the plan's rules, replayed on past sessions$/, "Each past session planned with only the bars before it, by the same rules, then played on that day's bars — the record of exactly what is shown."],
  [/^trading (on|off)$/, "The master switch for trading from this site. OFF: Buy, Sell, Exit, Modify and Cancel do nothing. ON: they send real orders to Zerodha."],
  [/^target [12]$/, "Where a strong run from here ends. The first is reached on about one day in seven, the second on one in twenty; most trades end at the square-off."],
  [/^target \d+(\.\d+)?r$/, "A price target that many times the risk away from the entry. At 1R the trade has made what it risked."],
  [/^level: /, "A nearby price level from the pivots or the previous day, where moves often pause."],
  [/^(at )?\d r( level| — .*)?$/, "The price at which the trade has made that many times what it risked."],
  [/^against /, "The stock’s return minus the index’s over the same period. Positive means it beat the market."],
  [/^open .+ on the trading desk$/, "Go to the trading desk with this stock selected."],
  [/^(buy|sell) (at the current price|on a pullback|on a bounce|after a 5-minute close|only if it trades there)/, "The entry price of this plan, and how it is taken."],
  [/^(weakening —|early warnings —)/, "First signs that the move is changing character. A warning is a reason to tighten up or wait; it never starts a trade by itself."],
  [/^next \d+ seconds · /, "A small model that learns today, on this stock, how the order book relates to the price a little later. Trust it only as far as the hit rate printed with it."],
  [/^1-minute (tape|read) · /, "A quick read of 1-minute bars. It turns before the 5-minute view and is wrong more often: use it for timing, not to overrule the call."],
  [/^swing · days to weeks · /, "The daily-chart reading and its delivery plan: entry, stop, targets and the level that ends the bullish case."],
  [/^long term · months to years$/, "A checklist of long-term trend conditions, the line that ends the trend, and what the stock has actually returned."],
  [/^trend line \(/, "The level that defines the long-term trend. A weekly close below it ends an uptrend."],
  [/^[\d.]+ years?, per year$/, "The compound yearly growth of the price over that period."],
  [/^vs .+, 12 months$/, "The stock’s 12-month return minus the index’s. Positive means it beat the market."],
  [/^(resistance|support) \(\d+×\)$/, "A level where price has turned that many times before. More touches make a stronger level."],
  [/^build strategy for /, `Ask the AI to write a plan for this stock from its live and historical data. Every plan is checked by arithmetic and saved. ${TOKENS}`],
  [/^check the news on /, `A web search on this company: results, contracts, rating changes and what is scheduled. ${TOKENS}`],
  [/^(deeply |very )?(oversold|overbought) [≤≥] \d+$|^mid-range /, "A common search: it fills in the RSI range for you."],
];

const GLOBAL = new Map();
const SCOPED = new Map();
for (const [labels, tip, scope] of ENTRIES) {
  for (const label of labels) {
    const k = keyOf(label);
    if (scope) {
      if (!SCOPED.has(k)) SCOPED.set(k, []);
      SCOPED.get(k).push({ scope, tip });
    } else GLOBAL.set(k, tip);
  }
}

/**
 * The help for a label, or null.
 * @param text  the label's own text
 * @param el    the element it sits in (decides between meanings by where it is)
 */
export function lookup(text, el = null) {
  const k = keyOf(text);
  if (!k || k.length > 60) return null;
  const scoped = SCOPED.get(k);
  if (scoped && el && typeof el.closest === "function") {
    for (const s of scoped) if (el.closest(s.scope)) return s.tip;
  }
  if (GLOBAL.has(k)) return GLOBAL.get(k);
  for (const [re, tip] of PATTERNS) if (re.test(k)) return tip;
  return null;
}

/** For tests and for a count on the page: every entry as written. */
export const ALL = { entries: ENTRIES, patterns: PATTERNS };

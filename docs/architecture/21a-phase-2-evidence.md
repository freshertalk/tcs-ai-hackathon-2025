# Phase 2 evidence: the machine-made lists

This file is the full output behind `21-phase-2-audit.md`. It was written by the scripts in `docs/architecture/audit-tools/` on 3 December 2026 from the working copy (with the phase 2a fixes in place). Nothing in the application was changed. Every list can be made again with the commands at the end.

How to read it: a line here is a **candidate**, not a verdict. The audit document says which candidates were checked by hand and what is proposed for each.

## 1. Code that nothing can reach

A top-level function, component or constant that no file uses, directly or through anything that is used. Found by following every import from the nine entry files, then following uses inside each file.

| File and line | Name | Lines |
|---|---|---|
| `src/admin/stock/analyzer/Watchlist.jsx:116` | `WatchRow` | 61 |
| `src/components/ui/motion.jsx:120` | `ClipReveal` | 56 |
| `src/admin/stock/analyzer/Watchlist.jsx:243` | `Watchlist` | 52 |
| `src/admin/stock/analyzer/Watchlist.jsx:185` | `Lists` | 48 |
| `src/components/ui/motion.jsx:300` | `Tilt` | 37 |
| `src/admin/icons.jsx:31` | `IconGlobe` | 6 |
| `src/admin/icons.jsx:62` | `IconClock` | 6 |
| `server/analysis/retro-days.js:26` | `ordinal` | 5 |
| `src/admin/stock/analyzer/Watchlist.jsx:178` | `ORDERS` | 5 |
| `server/ai/tradeai.js:145` | `short` | 4 |
| `server/robot/history.js:26` | `minOf` | 4 |
| `server/ai/coach.js:31` | `list` | 1 |
| `server/analysis/day.js:31` | `istDate` | 1 |
| `server/analysis/lab.js:31` | `r1` | 1 |
| `server/consensus.js:38` | `r2` | 1 |
| `server/loan-schedule.js:329` | `HEADINGS` | 1 |
| `server/market/ahead.js:42` | `tIndex` | 1 |
| `server/market/horizon.js:83` | `dateOf` | 1 |
| `server/market/horizon.js:814` | `HNAME` | 1 |
| `server/market/indices.js:34` | `r1` | 1 |
| `server/market/morning.js:61` | `dateOf` | 1 |
| `server/market/replay.js:31` | `SQUARE_OFF` | 1 |
| `server/market/setup.js:27` | `r1` | 1 |
| `server/market/setups.js:42` | `EXIT` | 1 |
| `server/market/tapeflow.js:47` | `dateOf` | 1 |
| `server/market/volmodel.js:113` | `seasonOf` | 1 |
| `server/robot/engine.js:31` | `SQUARE` | 1 |
| `server/robot/levels.js:35` | `dateOf` | 1 |
| `server/robot/predict.js:31` | `IST` | 1 |
| `server/robot/predict.js:32` | `dateOf` | 1 |
| `server/vault.js:36` | `num` | 1 |
| `src/admin/stock/analysis/charts.jsx:128` | `COLOR` | 1 |
| `src/admin/stock/analysis/LabExtras.jsx:261` | `useFlights` | 1 |

Total: 33 declarations, 306 lines.

## 2. Code that only tests reach

| File and line | Name | Lines | Note |
|---|---|---|---|
| `server/vault.js:252` | `eachLine` | 10 | used by the command-line restore tool `server/restore.js`: **keep** |
| `server/vault.js:264` | `inspect` | 26 | used by the command-line restore tool `server/restore.js`: **keep** |
| `server/vault.js:297` | `restore` | 44 | used by the command-line restore tool `server/restore.js`: **keep** |
| `server/market/situation.js:434` | `forSide` | 10 |  |
| `server/market/horizon.js:183` | `marketFromStocks` | 22 |  |
| `server/market/evidence.js:686` | `FAMILIES` | 1 |  |
| `server/market/evidence.js:1169` | `LIVE_FAMS` | 1 |  |
| `server/market/replay.js:220` | `replayDay` | 6 |  |
| `server/market/ticker.js:106` | `encodeTicks` | 41 |  |
| `server/market/edge.js:416` | `buildModel` | 6 |  |
| `src/admin/live.js:64` | `announce` | 4 |  |
| `src/admin/live.js:261` | `__reset` | 15 | a test helper: keep |
| `src/admin/clock/exchangeClock.js:122` | `resetExchangeClock` | 4 | a test helper: keep |
| `src/admin/clock/exchangeClock.js:160` | `useClockStatus` | 10 |  |
| `src/admin/aiStatus.js:86` | `keyWords` | 3 |  |
| `src/admin/aiStatus.js:91` | `_resetAiStatus` | 5 | a test helper: keep |
| `src/admin/home/TradingDays.jsx:87` | `monthsOf` | 14 |  |
| `src/admin/help/glossary.js:747` | `ALL` | 1 |  |

## 3. Exports that no file imports

The name is exported, and no other production or test file imports it. Where the function is still used inside its own file, only the word `export` is unneeded.

| File and line | Export |
|---|---|
| `src/admin/brand.js:14` | `default` |
| `src/admin/icons.jsx:31` | `IconGlobe` |
| `src/admin/icons.jsx:62` | `IconClock` |
| `src/admin/loans/Upload.jsx:24` | `shrinkPicture` |
| `src/admin/stock/analysis/LabExtras.jsx:261` | `useFlights` |
| `src/admin/stock/analyzer/Watchlist.jsx:243` | `default` |
| `src/admin/stock/engine/KnowledgeBase.jsx:125` | `default` |
| `src/admin/stock/engine/KnowledgeChecks.jsx:71` | `default` |
| `src/admin/stock/trade/LiveScanner.jsx:588` | `default` |
| `src/admin/stock/trade/SetupLab.jsx:147` | `default` |
| `src/components/ui/motion.jsx:120` | `ClipReveal` |
| `src/components/ui/motion.jsx:300` | `Tilt` |
| `server/accounts.js:368` | `KiteError` |
| `server/ai/brains.js:336` | `providerOf` |
| `server/analysis/lab.js:378` | `exitStats` |
| `server/analysis/retro-days.js:243` | `ordinal` |
| `server/analysis/snapshot.js:428` | `momentsOf` |
| `server/autopilot.js:633` | `sectorOf` |
| `server/index-history.js:531` | `MODEL` |
| `server/loan-merge.js:223` | `BY_KEY` |
| `server/market/ahead.js:482` | `tIndex` |
| `server/market/horizon.js:983` | `dateOf` |
| `server/market/horizon.js:989` | `HNAME` |
| `server/market/indexlist.js:177` | `EXTRA` |
| `server/market/indices.js:797` | `scored` |
| `server/market/morning.js:698` | `dateOf` |
| `server/market/replay.js:284` | `SQUARE_OFF` |
| `server/market/setups.js:454` | `EXIT` |
| `server/market/situation.js:698` | `marketOf` |
| `server/market/tapeflow.js:395` | `dateOf` |
| `server/market/volmodel.js:262` | `seasonOf` |
| `server/paper/service.js:435` | `DEFAULTS` |
| `server/robot/engine.js:345` | `SQUARE` |
| `server/robot/history.js:247` | `minOf` |
| `server/robot/levels.js:390` | `dateOf` |
| `server/robot/predict.js:350` | `dateOf` |
| `server/stock-research.js:155` | `sig` |

Exports that only test files import:

| File and line | Export |
|---|---|
| `src/admin/aiStatus.js:86` | `keyWords` |
| `src/admin/aiStatus.js:91` | `_resetAiStatus` |
| `src/admin/clock/exchangeClock.js:122` | `resetExchangeClock` |
| `src/admin/clock/exchangeClock.js:160` | `useClockStatus` |
| `src/admin/home/TradingDays.jsx:87` | `monthsOf` |
| `src/admin/live.js:64` | `announce` |
| `src/admin/live.js:261` | `__reset` |
| `src/admin/prefs.js:20` | `DEFAULT_PREFS` |
| `server/ai/ensemble.js:825` | `cleanVote` |
| `server/market/edge.js:546` | `buildModel` |
| `server/market/evidence.js:1319` | `FAMILIES` |
| `server/market/evidence.js:1319` | `LIVE_FAMS` |
| `server/market/horizon.js:984` | `marketFromStocks` |
| `server/market/replay.js:284` | `replayDay` |
| `server/market/situation.js:698` | `forSide` |
| `server/market/ticker.js:395` | `encodeTicks` |
| `server/market/verdict.js:450` | `weekStart` |
| `server/trading/journal.js:1773` | `fromConsoleCsv` |

A further 913 exports are used only inside their own file; they are harmless and are not listed.

## 4. Declarations that are written and never read

| File and line | Name | Kind |
|---|---|---|
| `src/admin/SoftToast.jsx:13` | `seq` | let |
| `src/admin/ux/SnackHost.jsx:27` | `seq` | let |
| `server/ai/coach.js:31` | `list` | function |
| `server/ai/decision.js:18` | `AiError` | const |
| `server/ai/tradeai.js:36` | `AttachError` | const |
| `server/analysis/day.js:31` | `istDate` | function |
| `server/analysis/lab.js:31` | `r1` | function |
| `server/consensus.js:38` | `r2` | function |
| `server/horizon.js:26` | `unpack` | const |
| `server/loan-schedule.js:329` | `HEADINGS` | const |
| `server/market/indices.js:34` | `r1` | function |
| `server/market/setup.js:27` | `r1` | function |
| `server/vault.js:36` | `num` | function |

## 5. Class methods whose name appears nowhere else

Matched by name, so a method with a common name (for example `status`) can hide here; this list under-reports.

| File and line | Method | Lines | Note |
|---|---|---|---|
| `src/admin/stock/analyzer/ErrorBoundary.jsx:13` | `ErrorBoundary.getDerivedStateFromError` | 3 | called by React itself: **not dead** |
| `src/admin/stock/analyzer/ErrorBoundary.jsx:17` | `ErrorBoundary.componentDidCatch` | 4 | called by React itself: **not dead** |
| `server/ai/ensemble.js:330` | `Ensemble._lead` | 4 |  |
| `server/ai/spend.js:150` | `SpendGuard.ownerAuto` | 3 |  |
| `server/paper/service.js:161` | `PaperService.isOn` | 3 |  |
| `server/kundali.js:174` | `Kundali.addFile` | 7 | named only in a test |

## 6. Server routes that no page calls

Every `app.get/post/put/delete` path was compared with every address the browser code builds. These 27 had no match and were then checked by hand (searching for the last part of the path in `src/`, `scripts/` and `deploy/`).

| Method | Path | Defined at |
|---|---|---|
| GET | `/api/admin/academy/links` | `server/academy/routes.js:43` |
| GET | `/api/admin/analysis/snapshots` | `server/analysis/routes.js:38` |
| GET | `/api/admin/trading/discipline/watch` | `server/app.js:1205` |
| GET | `/api/admin/social/symbol/:symbol` | `server/app.js:1313` |
| GET | `/api/admin/market/open-forecast` | `server/app.js:1402` |
| POST | `/api/admin/flight/sync` | `server/app.js:1419` |
| GET | `/api/admin/flight/days` | `server/app.js:1423` |
| PUT | `/api/admin/scanner/settings` | `server/app.js:1613` |
| GET | `/api/admin/market/morning` | `server/app.js:1811` |
| GET | `/api/admin/system/memory` | `server/app.js:1831` |
| GET | `/api/admin/market/setup/stock/:symbol` | `server/app.js:1833` |
| GET | `/api/admin/market/consensus` | `server/app.js:1840` |
| GET | `/api/admin/market/delivery/:symbol` | `server/app.js:1842` |
| POST | `/api/admin/market/delivery/refresh` | `server/app.js:1844` |
| GET | `/api/admin/tradeai/activity` | `server/app.js:2223` |
| GET | `/api/admin/market/scan` | `server/market/routes.js:128` |
| GET | `/api/admin/market/behaviour` | `server/market/routes.js:220` |
| GET | `/api/admin/market/replay/:symbol` | `server/market/routes.js:248` |
| GET | `/api/admin/market/strategies` | `server/market/routes.js:51` |
| GET | `/api/admin/robot/history` | `server/robot/routes.js:35` |
| POST | `/api/admin/robot/reset-rules` | `server/robot/routes.js:43` |
| GET | `/api/admin/temple/audio` | `server/temple.js:344` |
| POST | `/api/admin/trading/journal/import` | `server/trading/routes.js:349` |
| GET | `/api/admin/trading/funds` | `server/trading/routes.js:48` |
| GET | `/api/admin/trading/holdings` | `server/trading/routes.js:50` |
| GET | `/api/admin/trading/trades` | `server/trading/routes.js:53` |
| POST | `/api/admin/trading/sell-holding` | `server/trading/routes.js:70` |

The script first reported 57 routes. The other 30 were ruled out by hand: the Loans pages build their addresses from a shared constant, the backup download links are made by the server itself, and a few are called with a computed last part.

## 7. Style rules whose class names no script mentions

Of 4698 class names in 107 stylesheets, 137 appear in no script, page template or test. A rule is listed when every one of its selectors needs such a class. Names that scripts build from parts were left out. Line numbers are the start and end of each rule.

**`src/admin/admin.css`**: 69 rules, 386 of 1579 lines

106-110, 111-116, 117-127, 128-131, 185-191, 193-196, 198-200, 201-203, 209-211, 212-214, 226-229, 353-357, 362-364, 441-445, 446-461, 462-465, 466-469, 470-472, 647-654, 655-661, 662-664, 665-670, 671-681, 682-686, 687-692, 693-696, 697-701, 702-713, 714-717, 718-723, 724-727, 748-755, 756-759, 760-763, 764-768, 769-776, 777-787, 788-793, 794-797, 798-803, 804-807, 810-815, 817-819, 821-824, 825-836, 838-840, 841-852, 853-856, 857-860, 861-863, 864-867, 868-878, 879-882, 883-890, 891-894, 895-898, 899-903, 904-912, 913-915, 916-919, 922-928, 929-931, 932-934, 935-940, 941-944, 946-949, 955-960, 961-968, 969-972

**`src/admin/expenses/expenses.css`**: 31 rules, 179 of 1358 lines

98-104, 105-107, 108-110, 195-199, 200-209, 210-214, 215-224, 225-231, 232-235, 236-240, 242-244, 344-346, 347-356, 361-367, 473-479, 480-495, 496-499, 500-504, 505-511, 512-517, 518-524, 525-527, 528-532, 533-539, 540-547, 548-550, 708-710, 711-713, 714-716, 717-720, 747-752

**`src/styles/site.css`**: 29 rules, 149 of 3438 lines

220-222, 228-230, 242-245, 247-252, 306-308, 312-314, 315-317, 415-419, 420-425, 1075-1081, 1083-1089, 1174-1177, 1178-1184, 1185-1188, 1189-1196, 1199-1202, 1203-1205, 1206-1208, 1209-1212, 1213-1218, 1238-1241, 1504-1515, 1516-1520, 1521-1528, 1529-1543, 2303-2305, 2388-2390, 2792-2794, 2798-2800

**`src/admin/home.css`**: 23 rules, 134 of 1928 lines

29-43, 50-57, 58-64, 65-70, 112-120, 723-726, 727-729, 730-733, 1263-1267, 1268-1272, 1475-1478, 1479-1488, 1856-1858, 1859-1861, 1862-1864, 1865-1876, 1877-1886, 1887-1890, 1891-1894, 1895-1898, 1899-1902, 1903-1905, 1907-1910

**`src/admin/stock/analyzer/analyzer.css`**: 21 rules, 95 of 4516 lines

133-140, 204-209, 1394-1396, 1535-1540, 1541-1544, 1545-1548, 1549-1554, 1555-1559, 1560-1562, 1563-1565, 1566-1569, 1570-1574, 1575-1578, 1579-1583, 1598-1600, 1601-1603, 1604-1607, 1608-1614, 1621-1626, 2528-2530, 2747-2749

**`src/admin/stock/terminal/terminal.css`**: 9 rules, 76 of 1326 lines

50-59, 215-229, 230-234, 235-247, 248-253, 254-257, 258-271, 272-277, 467-469

**`src/admin/ux/look.css`**: 7 rules, 66 of 228 lines

21-34, 35-56, 57-59, 60-63, 64-70, 71-82, 83-86

**`src/admin/stock/analyzer/desk3.css`**: 10 rules, 52 of 443 lines

152-158, 159-167, 168-170, 171-179, 180-184, 185-187, 303-305, 306-312, 313-315, 422-424

**`src/admin/stock/trade/trade.css`**: 11 rules, 48 of 2801 lines

444-450, 1086-1090, 1091-1096, 1125-1129, 1130-1134, 1144-1148, 1149-1151, 1152-1154, 1155-1157, 1158-1160, 1425-1427

**`src/admin/stock/analyzer/desk.css`**: 7 rules, 42 of 572 lines

112-114, 130-132, 136-141, 142-150, 151-162, 163-168, 440-442

**`src/admin/stock/engine/engine.css`**: 4 rules, 30 of 512 lines

11-20, 21-31, 32-37, 38-40

**`src/admin/ux/kite-standard.css`**: 7 rules, 30 of 225 lines

25-30, 39-44, 46-50, 78-81, 101-103, 104-106, 160-162

**`src/admin/stock/trade/scanner.css`**: 6 rules, 28 of 812 lines

784-787, 788-793, 794-798, 799-802, 803-808, 809-811

**`src/admin/stock/terminal/compact.css`**: 7 rules, 25 of 1403 lines

32-35, 518-521, 584-587, 823-826, 940-942, 971-973, 1335-1337

**`src/admin/ux/kite-pages.css`**: 3 rules, 20 of 157 lines

25-30, 119-127, 128-132

**`src/admin/social/social.css`**: 3 rules, 18 of 967 lines

23-29, 30-35, 36-40

**`src/admin/stock/terminal/brandmark.css`**: 2 rules, 15 of 17 lines

2-10, 11-16

**`src/admin/smooth.css`**: 4 rules, 13 of 293 lines

245-247, 248-250, 251-254, 283-285

**`src/admin/tradeai/tradeai.css`**: 2 rules, 13 of 1992 lines

566-575, 1472-1474

**`src/admin/loans/loans.css`**: 2 rules, 12 of 1667 lines

945-952, 968-971

**`src/admin/stock/analyzer/desk4.css`**: 4 rules, 12 of 1150 lines

814-816, 818-820, 830-832, 841-843

**`src/admin/stock/now/now.css`**: 2 rules, 11 of 522 lines

24-30, 31-34

**`src/admin/ux/soft-popups.css`**: 2 rules, 10 of 140 lines

73-79, 136-138

**`src/admin/ux/soft-buttons.css`**: 3 rules, 9 of 272 lines

178-180, 181-183, 184-186

**`src/admin/stock/analyzer/brain.css`**: 1 rules, 8 of 739 lines

657-664

**`src/admin/polish.css`**: 1 rules, 7 of 205 lines

118-124

**`src/admin/kite.css`**: 1 rules, 5 of 163 lines

71-75

**`src/admin/prefs.css`**: 1 rules, 3 of 103 lines

90-92

**`src/admin/signin.css`**: 1 rules, 3 of 476 lines

235-237

**`src/admin/ux/ux.css`**: 1 rules, 3 of 591 lines

75-77

**`src/index.css`**: 1 rules, 1 of 11 lines

10

Total: 275 rules, 1503 lines of 65418.

The unused class names:

`adm-notice` `adm-notice__row` `adm-notice__tag` `adm-brand__logo` `adm-brand__mid` `adm-brand__short` `adm-brand__full` `adm-card--login` `adm-tile` `adm-google` `adm-sep` `adm-tiles` `adm-tile__body` `adm-tile__t` `adm-tile__d` `adm-tile__s` `adm-tile__go` `dash-hello` `dash-hello__k` `dash-hello__d` `dash-chips` `dash-quick` `dash-feature` `dash-feature--blue` `dash-feature--night` `dash-feature__ico` `dash-feature__body` `dash-feature__k` `dash-feature__t` `dash-feature__d` `dash-feature__go` `dash-cat` `sr-jump` `ex-head` `ex-split__row` `ex-tiles` `ex-tile` `ex-tile--hero` `ex-split__name` `ex-chart__y` `ex-chart__grid` `ex-split` `ex-split__cats` `ex-split__bar` `ex-split__bar--thin` `ex-head__acts` `hm-hero` `hm-hero__d` `hm-hero__cta` `hm-hero__art` `hm--panel` `hm-side` `hm-kundali--switch` `hm-switch` `hm-switch__err` `tr-card__head` `lo-filebar` `lo-summary` `hm-box` `sg-wide` `tm-menu` `tm-palette` `dlg` `dlg__veil` `jr-bar` `soc-head` `soc-lead` `soc-head__act` `sr-head` `conn__row` `vd-hero` `vd-hero--bullish` `vd-hero--bearish` `vd-hero__row` `vd-hero__stance` `vd-hero__score` `vd-hero__conv` `vd-calls` `an__theme` `ab-set__list` `dk-range` `dk-range__bar` `dk-side` `dk-towl` `eng-tabs` `eng-grow` `nw-head` `tm-brand__mark--img` `tm-brand__mark` `tm-user__btn` `tm-brand__name` `jr-bdcard` `tm-menu__who` `sx-kb` `jr-file` `jr-two` `jr-eq` `jr-eq__line` `jr-eq__hit` `jp-imports` `tai-comp__hint` `wk-card` `rs-card` `ix-card` `jr-card` `pp-card` `db-card` `st-card` `exp-card` `kc-cal` `ta-card__head` `wk-cmd` `tm-tab` `no-js` `shell--narrow` `section--tight` `hi-d` `mono` `title-xl` `title-md` `title-sm` `wipe` `hero__title--hi` `hero__sub` `whero` `whero__row` `write-hero__cups` `write-hero__cup` `write-hero__cup--b` `write-hero__cup--a` `portrait__scrim` `portrait__name` `portrait__role` `portrait__badge` `qband__q`

## 8. The same small function written out in three or more files

Identical after removing spaces and comments.

| Function | Identical copies | First files |
|---|---|---|
| `num` | 85 | `src/admin/home/homeData.js`, `src/admin/loans/loanData.js`, `src/admin/stock/indices/IndexCharts.jsx` and 82 more |
| `r2` | 59 | `server/ai/copilot.js`, `server/ai/ensemble.js`, `server/ai/service.js` and 56 more |
| `istDate` | 36 | `server/ahead.js`, `server/ai/copilot.js`, `server/ai/debrief.js` and 33 more |
| `fin` | 15 | `src/admin/home/ExitInsights.jsx`, `src/admin/home/RetroDays.jsx`, `src/admin/home/retroPrint.js` and 12 more |
| `clamp` | 14 | `src/admin/help/tips.js`, `src/admin/home/homeData.js`, `server/market/context.js` and 11 more |
| `isNum` | 14 | `src/admin/live/prices.jsx`, `src/admin/stock/analysis/charts.jsx`, `src/admin/stock/analyzer/debriefMath.js` and 11 more |
| `minuteOfDay` | 14 | `server/ahead.js`, `server/consensus.js`, `server/evidence.js` and 11 more |
| `r1` | 14 | `server/analysis/day.js`, `server/analysis/lab.js`, `server/market/analyze.js` and 11 more |
| `pct` | 13 | `src/admin/home/homeData.js`, `server/market/analyze.js`, `server/market/context.js` and 10 more |
| `clamp` | 13 | `src/admin/stock/analyzer/DeskTopVisuals.jsx`, `server/ai/ensemble.js`, `server/analysis/day.js` and 10 more |
| `r4` | 13 | `server/ahead.js`, `server/consensus.js`, `server/evidence.js` and 10 more |
| `r2` | 11 | `src/admin/loans/loanData.js`, `src/admin/stock/advisor/advisorMath.js`, `server/loan-intake.js` and 8 more |
| `iso` | 10 | `server/ahead.js`, `server/consensus.js`, `server/daypicks.js` and 7 more |
| `sleep` | 9 | `src/admin/api.js`, `src/admin/stock/analyzer/MarketBoard.jsx`, `src/admin/tradeai/TradeAI.jsx` and 6 more |
| `weekday` | 9 | `server/ahead.js`, `server/consensus.js`, `server/evidence.js` and 6 more |
| `str` | 9 | `server/ai/coach.js`, `server/ai/copilot.js`, `server/ai/debrief.js` and 6 more |
| `list` | 9 | `server/ai/coach.js`, `server/ai/dayreview.js`, `server/ai/debrief.js` and 6 more |
| `str` | 8 | `server/ai/dayreview.js`, `server/ai/ensemble.js`, `server/ai/indexai.js` and 5 more |
| `clock` | 8 | `server/analysis/day.js`, `server/evidence.js`, `server/flight.js` and 5 more |
| `tone` | 7 | `src/admin/stock/analyzer/Behaviour.jsx`, `src/admin/stock/trade/Journal.jsx`, `src/admin/stock/trade/JournalLedger.jsx` and 4 more |
| `r3` | 7 | `server/daypicks.js`, `server/market/daypicks.js`, `server/market/flow.js` and 4 more |
| `clip` | 7 | `server/evidence.js`, `server/market/ahead.js`, `server/market/consensus.js` and 4 more |
| `tone` | 6 | `src/admin/home/ExitInsights.jsx`, `src/admin/home/RetroDays.jsx`, `src/admin/home/TradingDays.jsx` and 3 more |
| `clock` | 6 | `src/admin/stock/analyzer/AheadCard.jsx`, `src/admin/stock/analyzer/ConsensusCard.jsx`, `src/admin/stock/analyzer/EvidenceCard.jsx` and 3 more |
| `sMoney` | 6 | `src/admin/stock/trade/ConsoleMatch.jsx`, `src/admin/stock/trade/Journal.jsx`, `src/admin/stock/trade/JournalLedger.jsx` and 3 more |
| `tick` | 6 | `server/consensus.js`, `server/daypicks.js`, `server/evidence.js` and 3 more |
| `r2` | 6 | `server/index-history.js`, `server/market/indices.js`, `server/market/picks.js` and 3 more |
| `dateOf` | 6 | `server/market/daypicks.js`, `server/market/horizon.js`, `server/market/tapeflow.js` and 3 more |
| `istIso` | 5 | `server/index-history.js`, `server/market/service.js`, `server/picks.js` and 2 more |
| `minOf` | 5 | `server/market/horizon.js`, `server/market/tapeflow.js`, `server/robot/engine.js` and 2 more |
| `onTick` | 5 | `server/market/intraplan.js`, `server/market/openfc.js`, `server/market/outlook.js` and 2 more |
| `pad` | 4 | `src/admin/DatePicker.jsx`, `src/admin/expenses/ledger.js`, `src/admin/stock/calendar-print/Pages.jsx` and 1 more |
| `tone` | 4 | `src/admin/stock/analysis/charts.jsx`, `src/admin/stock/analyzer/MarketBoard.jsx`, `src/admin/stock/paper/Paper.jsx` and 1 more |
| `todayIst` | 4 | `src/admin/stock/analysis/DayBook.jsx`, `src/admin/stock/analysis/Snapshots.jsx`, `src/admin/stock/analysis/TradeAnalysis.jsx` and 1 more |
| `sgn` | 4 | `src/admin/stock/analyzer/AheadCard.jsx`, `src/admin/stock/analyzer/ConsensusCard.jsx`, `src/admin/stock/analyzer/HorizonCard.jsx` and 1 more |
| `tone` | 4 | `src/admin/stock/analyzer/format.js`, `src/admin/stock/analyzer/HorizonCard.jsx`, `src/admin/stock/analyzer/MarketStrip.jsx` and 1 more |
| `signed` | 4 | `src/admin/stock/trade/CollectGuard.jsx`, `src/admin/stock/trade/DailyGoal.jsx`, `src/admin/stock/trade/GreenDays.jsx` and 1 more |
| `ordinal` | 4 | `src/admin/stock/trade/DayPrint.jsx`, `src/admin/stock/trade/Retrospective.jsx`, `src/admin/stock/trade/StockResearch.jsx` and 1 more |
| `fail` | 4 | `server/academy/generator.js`, `server/academy/progress.js`, `server/academy/routes.js` and 1 more |
| `r2` | 4 | `server/ai/coach.js`, `server/ai/journal.js`, `server/market/edge.js` and 1 more |
| `obj` | 4 | `server/ai/loandesk.js`, `server/ai/pagedesk.js`, `server/ai/retrodesk.js` and 1 more |
| `list` | 4 | `server/ai/loandesk.js`, `server/ai/pagedesk.js`, `server/ai/retrodesk.js` and 1 more |
| `iso` | 4 | `server/calendar-print.js`, `server/market/events.js`, `server/market/expiry.js` and 1 more |
| `clamp` | 4 | `server/market/consensus.js`, `server/market/refine.js`, `server/market/setup.js` and 1 more |
| `iso` | 3 | `src/admin/expenses/ledger.js`, `src/admin/stock/calendar-print/Pages.jsx`, `src/admin/stock/holidays.js` |
| `round2` | 3 | `src/admin/expenses/ledger.js`, `src/admin/stock/trade/tradeMath.js`, `server/trading/service.js` |
| `inr` | 3 | `src/admin/home/ExitInsights.jsx`, `src/admin/home/RetroDays.jsx`, `src/admin/home/retroPrint.js` |
| `signed` | 3 | `src/admin/home/ExitInsights.jsx`, `src/admin/home/RetroDays.jsx`, `src/admin/home/retroPrint.js` |
| `longDay` | 3 | `src/admin/home/TradingDays.jsx`, `src/admin/stock/trade/Journal.jsx`, `src/admin/stock/trade/PnlGrid.jsx` |
| `istToday` | 3 | `src/admin/home/TradingDays.jsx`, `src/admin/stock/analyzer/SessionHistory.jsx`, `src/admin/stock/trade/Retrospective.jsx` |
| `addDays` | 3 | `src/admin/stock/analysis/DayBook.jsx`, `src/admin/stock/analysis/Snapshots.jsx`, `src/admin/stock/analysis/TradeAnalysis.jsx` |
| `shortDay` | 3 | `src/admin/stock/analysis/DayPicks.jsx`, `src/admin/stock/analysis/Robot.jsx`, `src/admin/stock/analysis/Snapshots.jsx` |
| `px` | 3 | `src/admin/stock/analysis/LabExtras.jsx`, `src/admin/stock/analysis/LiveBoard.jsx`, `src/admin/stock/terminal/ResearchPanel.jsx` |
| `day` | 3 | `src/admin/stock/analyzer/AheadCard.jsx`, `src/admin/stock/analyzer/EvidenceCard.jsx`, `src/admin/stock/analyzer/HorizonCard.jsx` |
| `pc` | 3 | `src/admin/stock/analyzer/AheadCard.jsx`, `src/admin/stock/analyzer/EvidenceCard.jsx`, `src/admin/stock/now/NowView.jsx` |
| `Tile` | 3 | `src/admin/stock/analyzer/Debrief.jsx`, `src/admin/stock/analyzer/FastRead.jsx`, `src/admin/stock/analyzer/VerdictPanel.jsx` |
| `rs` | 3 | `src/admin/stock/trade/CollectGuard.jsx`, `src/admin/stock/trade/DailyGoal.jsx`, `src/admin/stock/trade/GreenDays.jsx` |
| `pc` | 3 | `server/ahead.js`, `server/consensus.js`, `server/evidence.js` |
| `sum` | 3 | `server/analysis/compare.js`, `server/robot/compare.js`, `server/robot/improve.js` |
| `istParts` | 3 | `server/analysis/service.js`, `server/paper/service.js`, `server/robot/service.js` |
| `daysBetween` | 3 | `server/expiry.js`, `server/loans.js`, `server/market/horizon.js` |
| `istDate` | 3 | `server/index-history.js`, `server/market/service.js`, `server/picks.js` |
| `pctOf` | 3 | `server/index-history.js`, `server/market/indices.js`, `server/market/tape.js` |
| `mean` | 3 | `server/market/calibrate.js`, `server/market/openfc.js`, `server/market/scenarios.js` |
| `solve` | 3 | `server/market/consensus.js`, `server/market/refine.js`, `server/market/volmodel.js` |
| `istDay` | 3 | `server/market/global.js`, `server/trading/discipline.js`, `server/trading/risk.js` |
| `fx` | 3 | `server/market/intraday.js`, `server/market/longterm.js`, `server/market/verdict.js` |
| `mean` | 3 | `server/market/intraplan.js`, `server/market/premarket.js`, `server/market/profile.js` |
| `msOf` | 3 | `server/market/morning.js`, `server/robot/history.js`, `server/robot/service.js` |
| `r1` | 3 | `server/market/picks.js`, `server/market/scan.js`, `server/market/situation.js` |
| `istMin` | 3 | `server/market/scan.js`, `server/market/setups.js`, `server/setuplab.js` |

The same body under different names:

| Names | Copies | First files |
|---|---|---|
| `minuteOfDay`, `minuteOf`, `minOf`, `istMinute`, `istMin` | 25 | `server/ahead.js`, `server/autopilot.js`, `server/consensus.js` and 22 more |
| `pct`, `pctOf` | 16 | `src/admin/home/homeData.js`, `server/index-history.js`, `server/market/analyze.js` and 13 more |
| `weekday`, `weekdayOf` | 11 | `server/ahead.js`, `server/consensus.js`, `server/evidence.js` and 8 more |
| `tone`, `toneOf` | 9 | `src/admin/stock/analyzer/Behaviour.jsx`, `src/admin/stock/trade/Journal.jsx`, `src/admin/stock/trade/JournalCharts.jsx` and 6 more |
| `signedMoney`, `sMoney`, `rupees` | 8 | `src/admin/stock/trade/Account.jsx`, `src/admin/stock/trade/ConsoleMatch.jsx`, `src/admin/stock/trade/Journal.jsx` and 5 more |
| `when`, `clock` | 7 | `src/admin/AiSpend.jsx`, `src/admin/stock/analyzer/AheadCard.jsx`, `src/admin/stock/analyzer/ConsensusCard.jsx` and 4 more |
| `signed`, `rs` | 5 | `src/admin/home/ExitInsights.jsx`, `src/admin/home/RetroDays.jsx`, `src/admin/home/retroPrint.js` and 2 more |
| `dayLong`, `shortDay`, `longDay` | 5 | `src/admin/home/RetroDays.jsx`, `src/admin/home/retroPrint.js`, `src/admin/home/TradingDays.jsx` and 2 more |
| `price`, `px` | 5 | `src/admin/stock/analysis/DayPicks.jsx`, `src/admin/stock/analysis/LabExtras.jsx`, `src/admin/stock/analysis/LiveBoard.jsx` and 2 more |
| `todayIso`, `istToday` | 4 | `src/admin/DatePicker.jsx`, `src/admin/home/TradingDays.jsx`, `src/admin/stock/analyzer/SessionHistory.jsx` and 1 more |
| `price`, `fx` | 4 | `src/admin/home/homeData.js`, `server/market/intraday.js`, `server/market/longterm.js` and 1 more |
| `shortDay`, `dayLabel` | 4 | `src/admin/stock/analysis/DayPicks.jsx`, `src/admin/stock/analysis/Robot.jsx`, `src/admin/stock/analysis/Snapshots.jsx` and 1 more |
| `when`, `stamp` | 3 | `src/admin/AutomationCard.jsx`, `src/admin/stock/setup/TradeSetup.jsx`, `src/admin/ZerodhaAccounts.jsx` |
| `readKey`, `read` | 3 | `src/admin/stock/analysis/Snapshots.jsx`, `src/admin/stock/analysis/TradeAnalysis.jsx`, `src/admin/stock/indices/Indices.jsx` |
| `sPct`, `sPctText`, `pctText` | 3 | `src/admin/stock/trade/JournalCharts.jsx`, `src/admin/stock/trade/JournalPeriods.jsx`, `src/admin/stock/trade/JournalPro.jsx` |
| `istDate`, `istDay` | 3 | `server/ai/brains.js`, `server/ai/engine.js`, `server/ai/tradeai.js` |
| `pc`, `sgn` | 3 | `server/ai/route.js`, `server/market/picks.js`, `server/trading/exitcoach.js` |
| `tick`, `onTick` | 3 | `server/ai/service.js`, `server/trading/exitcoach.js`, `server/trading/exitlevels.js` |
| `weekday`, `weekdayOf` | 3 | `server/analysis/retro-days.js`, `server/holidays/nse.js`, `server/market/next-session.js` |
| `sg`, `signed` | 3 | `server/analysis/snapshot.js`, `server/flight.js`, `server/robot/compare.js` |

## 9. One name, several different bodies

The same helper name is defined in many files and the bodies are **not** all the same. Each row is a place where two screens can round, format or date the same value differently.

| Name | Copies | Different versions |
|---|---|---|
| `num` | 93 | 8 |
| `r2` | 82 | 6 |
| `istDate` | 42 | 4 |
| `clamp` | 35 | 7 |
| `tone` | 29 | 11 |
| `pct` | 25 | 13 |
| `clock` | 21 | 9 |
| `rs` | 21 | 13 |
| `iso` | 19 | 5 |
| `str` | 19 | 4 |
| `r1` | 19 | 4 |
| `signed` | 17 | 11 |
| `pc` | 17 | 9 |
| `weekday` | 16 | 8 |
| `isNum` | 15 | 2 |
| `r4` | 15 | 3 |
| `list` | 14 | 3 |
| `when` | 11 | 10 |
| `money` | 11 | 10 |
| `onTick` | 11 | 5 |
| `clip` | 11 | 5 |
| `Row` | 10 | 10 |
| `median` | 10 | 9 |
| `sgn` | 10 | 7 |
| `tick` | 10 | 4 |
| `addDays` | 9 | 7 |
| `read` | 9 | 8 |
| `px` | 9 | 6 |
| `mean` | 9 | 4 |
| `day` | 8 | 5 |
| `clockOf` | 8 | 6 |
| `fmt` | 8 | 8 |
| `sum` | 8 | 5 |
| `describe` | 8 | 8 |
| `r3` | 8 | 2 |
| `utc` | 7 | 5 |
| `inr` | 7 | 5 |
| `shortDay` | 7 | 4 |
| `rupees` | 7 | 7 |
| `stamp` | 7 | 7 |

## 10. Server addresses read from three or more places in the browser

| Address | Files that read it |
|---|---|
| `/api/admin/market/status` | `src/admin/Dashboard.jsx`, `src/admin/stock/advisor/Advisor.jsx`, `src/admin/stock/analyzer/Analyzer.jsx`, `src/admin/stock/chart/ChartPage.jsx`, `src/admin/stock/terminal/TopBar.jsx`, `src/admin/stock/watchlist/WatchlistPage.jsx` |
| `/api/admin/market/search` | `src/admin/stock/analyzer/Watchlist.jsx`, `src/admin/stock/chart/ChartPage.jsx`, `src/admin/stock/terminal/Palette.jsx`, `src/admin/stock/trade/StockResearch.jsx`, `src/admin/tradeai/TradeAI.jsx` |
| `/api/admin/market/context` | `src/admin/stock/analyzer/DayBoard.jsx`, `src/admin/stock/analyzer/MarketStrip.jsx`, `src/admin/stock/SensexNow.jsx`, `src/admin/tradeai/TradeAI.jsx` |
| `/api/admin/market/quotes` | `src/admin/stock/chart/ChartPage.jsx`, `src/admin/stock/terminal/AlertsContext.jsx`, `src/admin/stock/trade/OrderTicket.jsx`, `src/admin/stock/trade/PositionDesk.jsx` |
| `/api/admin/settings` | `src/admin/AnalyticsSettings.jsx`, `src/admin/Dashboard.jsx`, `src/admin/GoogleSettings.jsx` |
| `/api/admin/analysis/retro*` | `src/admin/home/ExitInsights.jsx`, `src/admin/home/RetroDays.jsx`, `src/admin/stock/trade/Retrospective.jsx` |

## 11. Packages that no file imports

| Package | Version | Declared in |
|---|---|---|
| `@emotion/react` | ^11.14.0 | root dependency |
| `@emotion/styled` | ^11.14.1 | root dependency |
| `@google/generative-ai` | ^0.24.1 | root dependency |
| `@mui/icons-material` | ^7.3.1 | root dependency |
| `@mui/material` | ^7.3.1 | root dependency |
| `@tanstack/react-query` | ^5.85.5 | root dependency |
| `@testing-library/dom` | ^10.4.1 | root dependency |
| `@testing-library/jest-dom` | ^6.8.0 | root dependency |
| `axios` | ^1.11.0 | root dependency |
| `dompurify` | ^3.2.6 | root dependency |
| `drizzle-orm` | ^0.44.5 | root dependency |
| `rate-limiter-flexible` | ^7.2.0 | root dependency |
| `react-helmet` | ^6.1.0 | root dependency |
| `react-scripts` | 5.0.1 | root dependency |
| `web-vitals` | ^2.1.4 | root dependency |
| `eslint-plugin-jest` | ^29.17.0 | root devDependency |

Checked by hand as well: `@testing-library/dom` is needed by `@testing-library/react` and stays. `dompurify` is only needed by the PDF library for a function this project never calls. `eslint-plugin-jest` is loaded by the lint settings through `react-app/jest` and stays.

## 12. How to make these lists again

From the repository folder. `OUT` is any empty folder outside the repository, so the results are not mixed with the code:

```
node docs/architecture/audit-tools/graph.js . OUT
node docs/architecture/audit-tools/more.js . OUT
node docs/architecture/audit-tools/shake.js . OUT
node docs/architecture/audit-tools/methods.js . OUT
node docs/architecture/audit-tools/cssdead.js . OUT
node docs/architecture/audit-tools/deadcss2.js . OUT
node docs/architecture/audit-tools/appendix.js . OUT
```

`graph.js` must run first (the others read its result), `more.js` second, `appendix.js` last. `deadcss2.js` prints the style rules that only dead code uses (items A2 and A3 of the audit); it writes no file. The scripts only read the code; they skip every `data` folder and never open an `.env` file.

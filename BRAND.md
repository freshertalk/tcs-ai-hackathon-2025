# DrishtiAI — the name, and how to write it

The whole system built in this repository — the private area at `/me`, the trading terminal (Stock
Report), the AI Engine and its brains, TradeAI, Social Media, the Journal and its analytics, WhatsApp
Trading, Telegram alerts, the Mandir, the Document — is called **DrishtiAI**.

| What | How it is written |
|---|---|
| The name | **DrishtiAI** — one word, capital D, capital A and I, no space or hyphen |
| With its line | **DrishtiAI — the AI Trading Advisor for NSE** (an em dash with a space on each side) |
| Short header (narrow screens) | **DrishtiAI — AI Trading Advisor**, then **DrishtiAI** |
| Meaning | Drishti (दृष्टि) means “sight” |
| Logo | The sun in the eye: an eye (drishti = sight) under seven rays of sunrise; its iris is the sun, and in the sun, where the pupil would be, a price path rising — on its own rounded ruby tile with a thin gold rim (ruby #9c2b39/#7a1f2b/#4f111b, gold #ffe7ad/#f0bd55/#c98f2a, saffron #f5b942/#d97f1e, the dark of the eye #3d0a12; since 27 Dec 2026, in the owner's chart's favourable colours only — the green of the earlier drawing is gone; before it the sunrise eye with a green price path (29 Nov 2026), an eye inside a sun of twelve rays on a round badge, and before that a dark-blue badge): `public/drishti-logo.svg` — ONE drawing, used everywhere in the trading area through `src/admin/DrishtiLogo.jsx`. Since 20 Nov 2026 the logo replaces the owner's photo there |
| Brand in a header | the logo, **DrishtiAI** (since 28 Nov 2026 in the logo's colours: light theme name ruby #7a1f2b, “AI” saffron #b45309, line gold #8a6414; dark theme name sandal #f3e7d2, “AI” gold #f0c56a, line saffron #e8935a; `brandmark.css`) and under it the small spaced line **AI Trading Advisor** (`src/admin/BrandMark.jsx`, the line is `BRAND.line`); on a phone the logo alone |
| Where the logo appears | the header of every private page, the terminal's top bar, the dashboard's side column, TradeAI's mark and avatar, the tab icon, the link previews |
| Favicon (private area) | `drishti-logo.svg` with PNG copies `drishti-192.png`, `drishti-512.png`, `drishti-apple-touch.png`; set in `src/admin/AdminApp.jsx` and `scripts/prerender.js` |
| Link previews (private area) | `public/img/og/<page>.png`, the logo beside the page name, drawn by `scripts/og-images.js` from `drishti-512.png` |
| After changing the logo | redraw the PNG copies from the SVG (any browser or image tool; 32, 192 and 512 px with the rounded corners, and 180 px with square corners for Apple, which rounds them itself), bump `?v=` where the logo is named, then run `node scripts/og-images.js` |
| Browser tab | `DrishtiAI` |
| Files it names | `DrishtiAI-complete-guide.docx`, `DrishtiAI-AI-Engine.docx` |

Where the name comes from in code — change it there, and only there:

- `src/admin/brand.js` — everything the private area shows (header, terminal top bar, tab title,
  Document and AI Engine titles and Word files).
- `server/brand.js` — the server's messages (WhatsApp, Telegram, price alerts, the risk guard and the
  3:45 PM report).

Feature names stay as they are: **TradeAI** (the chat), **Social Media**, **AI Engine**, **AI brains**, **Stock Report**
(the trading terminal), **Trade Analysis**, **Journal**, **WhatsApp Trading**, **Mandir**.

The public website at `/` (vinaytiwari.org) is the owner's personal site and keeps its own name, photo and icons.

## Buttons — one system, in `src/admin/buttons.css`

Loaded last by `src/admin/AdminApp.jsx`, so it governs every page of the private area. Do not style
buttons again in a page's own CSS — only place them (margins, width, row height inside a table).

| Kind | Class | Use |
|---|---|---|
| Filled | `adm-btn adm-btn--solid` | the main action of a place (one per card where possible) |
| Outlined | `adm-btn` | everything else |
| Ghost | `adm-btn adm-btn--ghost` | quiet actions in a header or toolbar |
| Danger | `adm-btn adm-btn--danger` | anything that cannot be undone |
| Small | add `adm-btn--sm` | inside cards, tables and tool rows |
| Trading | `tr-btn tr-btn--buy` / `--sell` / `--exit` | Buy (Zerodha blue `#0059c1`), Sell (Kite orange, darkened to `#cf4113` so white text reads), Exit (ink) |
| Chips | `.jp-chips`, `.sv__ranges`, `.sv__tabs`, `.sr-views`, `.pc__toggles` rows | periods, kinds, tabs inside a page |

Heights: 40 px (small 34 px, terminal small 32 px) with a mouse; **44 px (small 40 px) on a touch
screen**. Labels are semibold, centred, and wrap rather than overflow. A disabled button stays
readable (grey fill, secondary ink). Keyboard focus shows a 2 px accent ring.

## Text colours — readable in light and dark

Every piece of text meets WCAG AA (4.5:1, or 3:1 for large text) in **both** themes; checked page by
page on 15 November 2026. Rules that keep it so:

- Take text colours from the tokens (`--ink`, `--ink-2`, `--ink-3`, `--up-ink`, `--down-ink`,
  `--warn-ink`, `--accent`), never from a chart or series colour. Light-theme tokens live in
  `.adm {}` in `src/admin/stock/analyzer/analyzer.css`; dark ones in `.adm[data-desk="dark"]`.
- Text on a filled accent uses `--on-accent` (white on the light theme's Zerodha blue, near-black on the dark
  theme's light blue). Never hard-code white text on `--accent`.
- Gold (Mandir) is `#8a6100` / `#7a5600` on light and `#d9a93a` / `#e8b84a` on dark.
- Numbers drawn on a coloured cell (calendar days, heatmap values) sit on a small surface-coloured
  pill so they read whatever the cell's colour.
- `.adm a { color: inherit }` beats a single class: a link styled as a button needs a `.adm …`
  selector (as `buttons.css` does) to keep its own text colour.

The public homepage (`src/styles/site.css`) was brought to the same standard: `--ink-3` and
`--accent-2` were darkened in its two themes.

## Two palettes: the public site's, and the private area's (20 November 2026)

**The public site (vinaytiwari.org) wears the owner's own colours**, chosen from his birth chart by the traditional
rule (favour the colours of the lord of the ascendant and of the lords of the 1st, 5th and 9th houses). The chart and
the reasoning are on his private Kundali page (`/me/kundali`, superadmins only) — they are not in this repository.

Since 28 December 2026 the page is kept sober, at the owner's word ("corporate enterprises grade UI UX with sober colour. Not too
fancy colors or odd designs", no lamps or sunset pictures). All of it is in `src/styles/page.css`:

| Colour | Value | Where |
|---|---|---|
| White, light grey | `#ffffff`, `#f5f5f5` | the page and cards; every second band (28 Dec 2026: plain white, not cream, the owner's wish) |
| Charcoal | `#1d1d1f`, second `#5e5e5e` | text: never pure black |
| Maroon | `#7a2032`, hover `#611727`, tint `#f8eeee` | the one accent: main button, links, dates, the selected item |
| Pale maroon | `#f7ecee` | every third project card, hover |

- The large-type edition (28 December 2026, the owner: the calm of a product page, professional, "keep existing color", nothing copied):
  very large Inter headlines, 28px tiles, much white space, projects on a shelf that moves sideways. One movement only: a block fades up
  the first time it is reached (`src/hooks/useRise.js`), never the photograph. Layout, words and drawings are this page's own.
- The page says nothing of the private area: a Login in the navbar was tried on 28 December 2026 and taken out the same day at the
  owner's word, for privacy (`loginHref` in `src/pages/Home.jsx`, commented out).
- Inter (open licence) for English, Anek Devanagari for Hindi beside it; the writer's long Hindi text in Tiro Devanagari Hindi.
- Running text is justified (English from 600px wide, Hindi everywhere); no word is ever split across lines, not even at a hyphen or a
  slash: `src/components/ui/whole.js` (the owner's wish, 28 December 2026).
- The only picture is his own photograph (`vinay-portrait`), shown plain and still: no 3D, no motion on it (the owner's wish, 28 December 2026).
- The base tokens in `src/styles/site.css` stay as they were, because the private area builds on them.

**The door, the home and the pages under its header wear the same maroon** (28 December 2026, the owner: "Redesign … /vdesk …
best color combination"): `src/admin/ux/house.css`, loaded last. Light: page `#faf7f3`, cards white, accent `#7a2032`. Dark: page
`#171213`, cards `#201a1b`, accent the logo's gold `#e0b070`, because a light maroon would read as a loss. The trading terminal,
the chart and TradeAI are left in Zerodha's colours below on purpose: there red means a fall and Sell, and maroon beside it
would blur that. An accent chosen under Customize still wins.

**The private area (/me and every page under it) wears Zerodha's theme** (the owner's choice, 21 November 2026:
"same color, same text, same theme"). On 20 November he had tried the Kundali family there and gone back to navy the
same day; a day later he asked for Zerodha's look instead. The values are **Zerodha Kite's own**, read from Kite's
published stylesheet (`:root` and `[data-theme=dark]`), plus Zerodha Console's primary blue `#0059c1`; Kite's font,
Open Sans, was already the private area's.

| Role | Light | Dark | Kite's own value, and why it differs (if it does) |
|---|---|---|---|
| Page / panel | `#ffffff` / `#ffffff`, band `#fafafb` | `#111111` / `#181818`, band `#242424` | the same |
| Text | `#444444` | `#bbbbbb` | the same |
| Second text | `#555555` | `#9e9e9e` | Kite has none between its two greys |
| Muted text | `#6b6b6b` | `#8f8f8f` | Kite's `#9b9b9b` / `#666` are too faint to read (2.8:1, 3.1:1) |
| Lines | `#eeeeee`, `#dddddd` | `#232325`, `#363636` | the same |
| Accent (links, selected, Buy) | `#0059c1` | `#4f8cf0` | Kite's `#4184f3` reads at 3.6:1 on white, so Console's own blue; dark `#4987ee` a touch lighter |
| Orange (active tab, eyebrows, Sell) | `#c73a0e` text, `#ff5722` underline | `#dc6a45` | Kite's `#ff5722` is 3.2:1 as text; it is used exact for the underline |
| Green — up, profit | `#2c7f32` text, `#4caf50` fills | `#62a464` | Kite's `#4caf50` is 2.8:1 as text; exact for bars and candles |
| Red — down, loss | `#c53f3a` text, `#df514c` fills | `#e66a66` | Kite's `#df514c` is 3.9:1 as text; exact for fills |
| Amber — caution | `#ff8f00` fills, `#7a4f00` text | `#ff8f00`, `#ffb547` text | Kite's amber |

Every text shade above is Kite's own colour made just dark (or, in dark, light) enough to read at 4.5:1 or better —
the owner asked on 15 November 2026 that every text be readable in both themes. A page-by-page audit after the change
(Desk, Journal, /me, Expenses, Kundali, Advisor, Research, Admin users; light and dark) found nothing below that.

The look — flat white panels, hairline borders, 3–4px corners, no glows or glass, headings in Open Sans, the selected tab
in orange with an orange underline as in Kite's top bar — is one stylesheet loaded last, `src/admin/kite.css`. Delete it
to bring back the softer shapes; the colours stay with the tokens in `src/admin/stock/analyzer/analyzer.css`. Built-in
accent "blue" is now Zerodha blue; the other accents under Customize still override it.

**Type sizes (2026-11-21).** The private area's text steps are Kite's own ladder, raised from the earlier 10–13px set
that was too small to read comfortably: 12px tags, 13px labels and column heads, 14px dense rows and table cells,
15px body, 17px emphasis, 19px section titles, 24px page titles (`--t-*` in `src/admin/admin.css`; every size in the
private area takes one of them — no hard-coded sizes under 12px). Open Sans, weight 400/600. The Customize text size
(small … larger) still scales all of it.

**No text overflows (2026-11-21).** Text wraps rather than spilling out of its box, being cut off, or ending in "…";
no page scrolls sideways on a phone. The rules that guarantee it sit in `src/admin/fit.css`, loaded after `kite.css`.
A new label that must stay on one line goes in a box that scrolls, never behind `text-overflow: ellipsis`.

**Zerodha's words.** Every profit-and-loss figure uses the terms of Zerodha's own reports: **Realised P&L** (before costs),
**Charges & taxes**, **Other credits & debits**, **Net realised P&L** (after costs), **Unrealised P&L** (open positions),
and on the Positions page Kite's **Total P&L**, **Day's P&L**, **Margin available**, **Margins used**. The Journal opens
with Zerodha's five-figure P&L strip and ends with its per-symbol table (Qty., Buy avg., Buy value, Sell avg., Sell value,
Realised P&L, Unrealised P&L). "Other credits & debits" shows "—": Zerodha's API does not give them.

DrishtiAI keeps its own name and logo; nothing of Zerodha's brand (name, logo) is copied into the private area.

- The public theme sits on the private area's own root element (`<div data-theme="tech" class="adm">`), so the
  private area states its light colours in full in `.adm[data-theme="tech"]`
  (`src/admin/stock/analyzer/analyzer.css`). **Never let a private page take a colour from the public theme**, and do
  not use the public-only `--gold` token in private CSS.
- A change to the public palette must be checked on `/me` in light mode, and the other way round.
- Colours are a traditional observance. They do not change a price, and nothing in the desk's logic reads them.

Named on 15 November 2026, by the owner.

## The experience layer — `src/admin/ux/` (23 November 2026)

Loaded after every other sheet of the private area (`ux/ux.css`). Fonts and colours are unchanged; it adds:

- **Scales**: spacing `--sp-1…--sp-8` (4 px steps; tighter under Customize → Compact), motion `--ux-d1/2/3` with one easing.
- **Type**: titles `text-wrap: balance`, paragraphs `pretty`, numbers `tabular-nums`; no text under 12 px.
- **Focus**: one 2 px accent ring on every control, keyboard only (`:focus-visible`).
- **Targets**: every clickable thing at least 24 px tall (WCAG 2.2), 32–40 px on touch screens; phone fields are 16 px so iOS
  does not zoom.
- **Snackbar** (`ux/SnackHost.jsx`, `ux/snack.js`): `snack(text, { tone, action, ms, key })` from anywhere. Bottom-left on a desktop,
  bottom-centre above the terminal's bar on a phone; three at most, the rest wait; holds while hovered or touched; swipe or ×
  closes; errors announced at once. Going offline is said until the connection is back. Used for copy, the login-icon switch and
  the AI requests.
- **Skeletons** (`ux/Skeleton.jsx`): shimmering bars in place of "Reading…", the words kept for screen readers.
- **Back to top** (`ux/BackToTop.jsx`): after 1.4 screens of scrolling, on whatever area scrolls (hidden where a page has its own).
- **Popups**: the confirmation dialog (`dialog/`) stays as it is; the AI request sits at the top, where permission prompts belong.
- **Checked**: every private page at 390 and 1440 px, dark and light, by a script measuring overflow, text size, target size and
  contrast (alpha-aware): no failures left (native desktop checkboxes excepted).


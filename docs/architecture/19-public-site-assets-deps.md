# 19 — Public personal site, static assets, dependencies, build and deployment

> 1 Jan 2027, the compact edition (the owner: medium, compact, enterprise grade, and like an app on a phone). `src/styles/page.css`
> was written anew: a 1120 px column, a measured type scale (the name 56 px, headings 31 px, text 16 px), ruled boxes instead of
> large tiles, sections 72 px apart; the page is 6,360 px tall at 1440 (it was 10,350) and 8,530 px on a phone (13,110). `Hero.jsx`
> is one grid (words, four figures in a ruled row, the plain photograph beside them; on a phone the photograph comes last).
> `Nav.jsx` takes `tabs`: under 760 px a bar of five places at the bottom (Home, Projects, Experience, Writing, Contact), each
> section a sheet of its own on a grey ground, and the cards of Expertise and Credentials in a row that moves sideways. Links show
> in the bar from 1100 px. The unused rules of the earlier designs left `src/styles/site.css` (649 to 271 lines). Words, pictures,
> colours and the one fade are as they were.
>
> 2 Jan 2027, the projects: no shelf to slide. All eleven stand on the page (`.works`), the current one over two places, so rows of
> four, three and two are full; one below another on a phone. The rows that still move sideways on a phone (Expertise, Credentials,
> the employers) can no longer move down by the few pixels of a card that has not risen yet, which held the finger and the page.
>
> 28 Dec 2026, last: the large-type edition. One fade per block (`hooks/useRise.js`), no 3D; `components/ui/motion.jsx` and `Scene3d.jsx` are gone, `components/ui/Head.jsx` holds the section heading and the arrow.
>
> **28 December 2026, the public page was redesigned.** Gone: `Preloader`, `Cursor`, `Marquee`, `SapCanvas`, `Kulhad`, `redesign.css`, the
> scroll progress bar. New: `src/styles/page.css` (all of the page's look). The 3D portrait of that morning (`src/three/`,
> `Live3D.jsx`, three.js) was taken out the same day at the owner's wish: the photograph is plain and still. Rows below that name the
> removed files describe the page before that day.

Reader 19, Phase 1. Scope: the public personal site (`src/pages`, `src/sections`, `src/components`, `src/hooks`,
`src/data`, `src/analytics`, `src/styles`, plus `src/App.js`, `src/index.js`, `src/index.css`, `src/setupProxy.js`
which belong to the same entry path), everything in `public/`, `scripts/`, `deploy/`, and the root files
`package.json`, `server/package.json`, `.gitignore`, `BRAND.md` (also `.npmrc` and `.gitattributes`, two tiny root
files that change how the install and the shell scripts behave). `README.md` was not read in full.

Privacy note for this document: the public site and `public/` contain the owner's published e-mail addresses and phone
number (they are meant to be public). They are not copied here. Where a file holds one, this document says
"a published e-mail address at `path:line`".

---


> **2 Jan 2027, the small interactions.** The owner sent a list of named interactions. Those that serve this page are in, each
> off under "reduce motion" and none changing what a control does: **search expand** (a glass in the bar opens a field; the
> words go to the page's own assistant by the `vt:ask` event; on a small phone the field is in the menu), **tab pill glide**
> (`hooks/useFeel.js` `useGlide`: one marker slides to the lit link, the lit employer and the lit phone tab), **magnetic
> controls** (`useMagnet`, mouse only, 5 px at most), an **origin-aware menu** (it opens out of its button), **button to
> progress** and a **skeleton handoff** in the assistant (taken out the same night: the answer is found at once, so the 0.45 s
> was an acted wait), **hold to confirm** for clearing the conversation (0.8 s,
> mouse, finger or key), **velocity tilt** on the project shelf (gone the next day with the shelf) and a **shadow** under a card the pointer
> is on. Left out on purpose: a like button ("liquid heart": the page keeps nothing about a visitor), and everything that
> needs a 3D engine (Blender models, PBR, normal maps, instancing, clouds, global illumination, screen-space reflections,
> particles, bloom). The owner's earlier words stand: no 3D on the photograph, "too much animations which are not required",
> and the page's whole script budget is smaller than one 3D engine.
>
> **Fonts (2 Jan 2027).** Until Inter arrives, its words stand in "Inter Stand-in" (`styles/page.css`): Arial drawn to Inter's own
> measure, so no line breaks elsewhere when it does (layout shift on a wide screen 0.041 to 0.001). It is a hair taller than Inter on purpose:
> smaller, and the browser counts the lead paragraph a second time when Inter arrives, which makes Largest Contentful Paint late. The bold Anek Devanagari is a
> second request at the end of the body in `public/index.html`: two plain weights are 185 KB, one file with all of them is 252 KB.
>
> **The same evening, a second list** (the owner asked for what fits of the wider vocabulary; 3D stays out by their word).
> Added: the search **by key** (Ctrl+K, Cmd+K, or `/` outside a field, as a command palette opens), a **number ticker** on
> the four figures (`useCount`; the page's words are the full figures throughout, also for a screen reader; what counts is drawn over
> them from `data-n`, 0.6 s), **copy with its
> confirmation** beside the e-mail address (a drawn tick and a two-second **toast**, also said to a screen reader), a
> **progress ring** around the back-to-top arrow, a **spotlight** where the pointer is on a card, a button that gives a
> little when pressed, an employer's panel that comes in softly, and a felt tap (`tick`, where the device can) on the
> phone's tabs, on a copy and when a hold completes. Already there before: scroll spy, sticky header, reveal on scroll,
> scroll snap on the phone's rows, bottom tab bar, frosted bars, design tokens, fluid type, focus rings, reduced motion,
> lazy and responsive images, safe-area insets, an installable manifest. Not taken: dark mode (the owner asked for a white
> page), parallax, marquee, text reveals, confetti and the like ("too much animations which are not required").

> **1 Jan 2027 (IST), Phase 2 of the design plan: four of these went.** The magnetic controls (`useMagnet`) and the spotlight on
> cards moved things for no reason a visitor has; "hold to clear" made a small thing slow (it is one press, **Clear**, and the
> cursor goes to the field); and the search no longer takes Ctrl+K, Cmd+K or `/`, which are the browser's own. The glass in the
> bar and the field in the phone's menu work as before. The marker of the lit tab takes 0.3 s (it was 0.38 s).

## 1. Purpose

This area is everything a visitor to `https://vinaytiwari.org/` sees *before* signing in, plus the machinery that
builds and ships the whole repository to the production server. The public site is a single-page personal portfolio
for Vinay Kumar Tiwari (SAP BTP Solution Architect and Hindi author): one route, `/`, made of eleven sections, with
an in-browser "ask the portfolio" assistant that answers from local data files (no AI service, no network).
`scripts/prerender.js` turns the Create React App bundle into crawlable HTML and also writes a bare HTML shell for the
private area (`admin.html`, served at `/vdesk`). `deploy/` holds the one-command deployment tool (`stock-deploy`), the
pm2 process file, an nginx example and a cron watchdog. `public/` holds icons, portrait photos, link-preview images for
the private pages and the usual crawler files. `BRAND.md` is the owner's written style guide for the DrishtiAI name,
logo, colours and button system.

---

## 2. File inventory

### 2.1 Public site source

| File | Lines | Role | Key exports | Who imports it |
|---|---|---|---|---|
| `src/index.js` | 15 | Browser entry. `createRoot(...).render(<BrowserRouter><App/></BrowserRouter>)` in `React.StrictMode` (`src/index.js:8-15`). Not `hydrateRoot`. | none | react-scripts (entry) |
| `src/App.js` | 152 | Top-level switch: `/api/*` shows an explanation page, `/vdesk*` loads the private app lazily, everything else is the public site (`App.js:137-152`). Holds the route-change scroll reset and the public shell (preloader, cursor, grain, smooth scroll, analytics). | default `App` | `src/index.js:6`, `scripts/prerender.js:215` |
| `src/index.css` | 10 | Sets `scroll-behavior: auto` and a `html.no-js` rule. | none | `src/index.js:5` |
| `src/setupProxy.js` | 22 | Dev-only proxy of `/api` to `API_TARGET` (default `http://localhost:5000`), `changeOrigin:false` so redirect URIs match (`setupProxy.js:14-21`). | function | react-scripts dev server (auto-loaded) |
| `src/pages/Home.jsx` | 89 | The only page: Seo, skip link, Nav, `<main>` with 11 sections plus a ticker, Footer, back-to-top (`Home.jsx:57-88`). | default `Home` | `src/App.js:10` |
| `src/sections/Hero.jsx` | 182 | Name, role pills, portrait (two `<Picture>` copies), blurb, motto, four counters, two buttons. | default | `Home.jsx:13` |
| `src/sections/About.jsx` | 106 | Quote, summary, by-day/by-night cards, meta grid, `SapCanvas` diagram. | default | `Home.jsx:14` |
| `src/sections/Journey.jsx` | 56 | "The path": five city stops from `JOURNEY`. | default | `Home.jsx:15` |
| `src/sections/Stack.jsx` | 59 | Four skill columns of chips. | default | `Home.jsx:16` |
| `src/sections/Experience.jsx` | 137 | Tabbed employers (ARIA tablist, arrow keys), one panel at a time. | default | `Home.jsx:17` |
| `src/sections/Projects.jsx` | 97 | Accordion list of 11 projects. | default | `Home.jsx:18` |
| `src/sections/Writer.jsx` | 135 | Hindi author band (`data-theme="write"`), novel link, motto, links. | default | `Home.jsx:19` |
| `src/sections/Credentials.jsx` | 76 | Certifications, recognition, education. | default | `Home.jsx:20` |
| `src/sections/Faq.jsx` | 53 | Native `<details>` list from `FAQ`. | default | `Home.jsx:21` |
| `src/sections/Contact.jsx` | 109 | Mail, phone, LinkedIn, Instagram links, avatar. | default | `Home.jsx:22` |
| `src/components/site/Assistant.jsx` | 394 | Keyword-retrieval chat over local data; typewriter output. | default, `retrieve` | `Home.jsx:11`; `retrieve` has no other importer (see 7a) |
| `src/components/site/Nav.jsx` | 194 | Fixed header, scroll progress bar, active-section tracking, burger menu. | default | `Home.jsx:6` |
| `src/components/site/Footer.jsx` | 48 | Copyright, Top, LinkedIn, Instagram, Sitemap links. | default | `Home.jsx:7` |
| `src/components/site/ScrollTop.jsx` | 96 | Back-to-top button (appears on scroll-up). | default | `Home.jsx:8` |
| `src/components/site/Preloader.jsx` | 92 | 1.5 s counter curtain with the Kulhad cup. | default | `App.js:7` |
| `src/components/site/Cursor.jsx` | 53 | Custom dot and ring cursor (fine pointers only). | default | `App.js:8` |
| `src/components/site/Marquee.jsx` | 64 | Scroll-velocity ticker. | default (memo) | `Home.jsx:10` |
| `src/components/site/SapCanvas.jsx` | 196 | Animated SVG "Clean Core" diagram with a typed terminal line. | default | `About.jsx:5` |
| `src/components/site/Kulhad.jsx` | 87 | SVG clay cup with steam. | default | `Preloader.jsx:6`, `Writer.jsx:8` |
| `src/components/seo/Seo.jsx` | 92 | Emits title, meta, Open Graph, Twitter, JSON-LD and a visually hidden summary paragraph; sets `<html lang>`. | default | `Home.jsx:9` |
| `src/components/ui/Picture.jsx` | 46 | `<picture>` with WebP then JPEG sources. | default | `Hero.jsx:15`, `Contact.jsx:4`, `Nav.jsx:9` |
| `src/components/ui/motion.jsx` | 358 | Motion helpers: `Reveal`, `MaskLine`, `SplitWords`, `ClipReveal`, `Stagger`, `riseItem`, `Magnetic`, `Counter`, `Parallax`, `Tilt`, `Arrow`, `EASE`. | those names | sections, `Nav.jsx`, `Assistant.jsx`, `Preloader.jsx` (`ClipReveal` and `Tilt`: no importer found, see 7a) |
| `src/hooks/useSmoothScroll.js` | 146 | Inertial wheel scrolling (lerp) and `scrollToId`. | default hook, `scrollToId` | `App.js:6`, sections, `Nav.jsx`, `Footer.jsx` |
| `src/data/profile.js` | 142 | `PROFILE`, `YEARS`, `SKILLS`, `SKILL_GROUPS`, `EDUCATION`, `LANGUAGES`, `JOURNEY`. | those | sections, `seo.js`, `Assistant.jsx` |
| `src/data/author.js` | 48 | Hindi author copy, novel link, author contact. | `AUTHOR` | `Writer.jsx`, `Contact.jsx`, `Hero.jsx`, `seo.js`, `Assistant.jsx` |
| `src/data/experience.js` | 190 | Four employer blocks (IBM 2026, TCS, IBM 2020-22, Cognizant/Mindtree/Wipro). | `EXPERIENCE` | `Experience.jsx`, `Assistant.jsx` |
| `src/data/projects.js` | 83 | 11 projects, sorted newest first. | `PROJECTS` | `Projects.jsx`, `Assistant.jsx` |
| `src/data/certs.js` | 13 | 7 certifications. | `CERTS` | `Credentials.jsx`, `seo.js`, `Assistant.jsx` |
| `src/data/awards.js` | 11 | 5 recognitions. | `AWARDS` | `Credentials.jsx`, `Assistant.jsx` |
| `src/data/seo.js` | 280 | Every SEO string, JSON-LD builders, `FAQ`. | `SITE`, `PAGES`, `FAQ`, `graphFor`, `url`, ld builders | `Seo.jsx:10`, `Faq.jsx:9` |
| `src/analytics/loadAnalytics.js` | 58 | Loads Google Analytics only on the live public site. | `loadAnalytics`, `isLocalEnvironment` | `App.js:12`, its test |
| `src/analytics/loadAnalytics.test.js` | 108 | 9 jest tests of the above and of `isAdminPath`. | none | jest |
| `src/styles/site.css` | 3,437 | The public site's only stylesheet: tokens, two themes, every section, a "compact layer" and a "justified copy" layer. | none | `App.js:14` |

Search used for the importer column: `grep -rn "from \".*<name>\"" src scripts` for each file; for `Assistant.retrieve`
`grep -rn "retrieve" src --include=*.js --include=*.jsx` outside `Assistant.jsx` returned nothing relevant.

### 2.2 Scripts, deploy, root files

| File | Lines | Role | Who calls it |
|---|---|---|---|
| `scripts/prerender.js` | 263 | Post-build: static HTML for `/`, `sitemap.xml`, bare `admin.html`. | `package.json:33-34` (`npm run build` runs `react-scripts build && npm run prerender`) |
| `scripts/dev.js` | 68 | `npm run dev`: API server with `--watch` plus the CRA dev server. | `package.json:41` |
| `scripts/og-images.js` | 87 | Draws one 1200x630 PNG per private page into `public/img/og/` using ffmpeg. | by hand only (comment `og-images.js:9-10`); no npm script |
| `deploy/stock-deploy.sh` | 723 | The one-command deploy and diagnostic tool. | the owner on the server; `deploy/watchdog.sh:13` only reads its lock |
| `deploy/ecosystem.config.cjs` | 50 | pm2 process definition (app `vinaytiwari`). | pm2; read by `stock-deploy.sh:105-107` and `watchdog.sh:31-32` |
| `deploy/nginx.conf.example` | 69 | Two ways to put nginx in front. All comments except the example server block. | humans |
| `deploy/watchdog.sh` | 131 | Cron job: restart on hang, resurrect on missing. | cron on the server; `stock-deploy.sh:258` calls `--status` |
| `package.json` | 66 | Root (browser + build) manifest. 24 dependencies, 3 devDependencies. | npm |
| `server/package.json` | 23 | Server manifest. 6 dependencies, Node `>=20.0`. | npm (`npm run server:install`) |
| `.gitignore` | 31 | See 4.5. | git |
| `.npmrc` | 3 | `legacy-peer-deps=true` (comment explains CRA 5 versus React 19 and eslint-plugin-jest 29). | npm |
| `.gitattributes` | 4 | `*.sh text eol=lf` so a carriage return cannot break the server scripts. | git |
| `BRAND.md` | 159 | Brand, buttons, colour, type-size, overflow and UX rules (documentation only, no code). | humans; referenced from comments |

### 2.3 `public/` (51 tracked files; sizes and references are in section 7, audit 2)

Crawler and host files: `robots.txt`, `sitemap.xml`, `humans.txt`, `manifest.json`, `_headers`, `_redirects`,
`.htaccess`, `index.html`. Icons and logos: `favicon.ico`, `favicon-512.png`, `apple-touch-icon.png`, `logo192.png`,
`logo512.png`, `drishti-*` (SVG plus four PNG copies), `logo/` (Panchmukhi Hanuman). Photos: `vinay-portrait*`,
`vinay-avatar*`, `og-image.jpg`. Link previews of private pages: `img/og/*.png` (22 files).

---

## 3. How each feature works today

### 3.1 Entry and the public/private switch (`src/index.js`, `src/App.js`)

- `index.js` renders `<App/>` inside `BrowserRouter` using `createRoot` (`index.js:8-15`). It does **not** call
  `hydrateRoot`, so the prerendered HTML in `build/index.html` is thrown away and rebuilt on the client, even though the
  comment in `scripts/prerender.js:17` says "React still hydrates on top" (verified).
- `App()` (`App.js:137-152`) reads `useLocation().pathname`:
  1. `/api/...` renders `ServerAddress`, an explanation that nginx handed out the site instead of passing the request
     to the server (`App.js:117-135`, `140`). This exists because "Login with Google" once landed on the home page.
  2. `isAdminPath(pathname)` (from `src/admin/paths.js`: `"/vdesk"` or `"/vdesk/..."`) renders the private app, loaded
     with `React.lazy(() => import("./admin/AdminApp"))` so public visitors never download it (`App.js:18`, `144-149`).
  3. Anything else renders `PublicSite`.
- `PublicSite` (`App.js:58-110`): keeps a `loading` flag (true until the preloader finishes); calls `useSmoothScroll(!loading)`;
  calls `loadAnalytics()` once on mount; while loading it scrolls to top and adds `is-locked` to `<body>`
  (`App.js:68-75`); wraps everything in framer-motion `MotionConfig reducedMotion="user"`; renders grain overlay,
  `Cursor`, `ScrollTop` (the route-change scroller defined in `App.js:30-55`, not the back-to-top button of the same
  name), the `Preloader` (`App.js:85-91`) and a cross-fade `AnimatePresence` around `Routes`.
- Routes (`App.js:101-105`): `/` is `Home`; every other path is `<Navigate to="/" replace/>`. `/technical` and `/writings`
  are retired; `public/_redirects:1-4` and `public/.htaccess:205` also send them to `/` with a 301.
- Route-change scroll reset (`App.js:30-55`): sets `history.scrollRestoration="manual"`, scrolls to 0 immediately, again
  after one and two animation frames, and again after 120 ms, on every `pathname` change.

### 3.2 Page composition (`src/pages/Home.jsx`)

- Wrapper `<div data-theme="tech">` (`Home.jsx:58`), then `Seo`, a skip link to `#main`, `Nav`, `<main id="main">`
  containing in order: `Hero`, `Marquee` (ticker of 8 phrases, base velocity 22), `About`, `Journey`, `Stack`,
  `Experience`, `Projects`, `Writer`, `Credentials`, `Faq`, `Assistant`, `Contact` (`Home.jsx:70-83`); then `Footer` and
  the back-to-top button.
- Sets `<meta name="theme-color">` to `#f8f4ec` on mount (`Home.jsx:51-55`). The static `public/index.html:6` says
  `#0D1014` and `manifest.json:161` says `#7a1f2b`; three different values.
- Nav links (`Home.jsx:26-37`): Home(`top`), About, Stack, Experience(`work`), Projects, Writing(`writer`),
  Credentials, Ask AI(`assistant`); call-to-action pill "Contact" (`contact`). The sections `journey` and `faq` have no
  nav link.

### 3.3 Sections (all content comes from `src/data/*`, nothing is fetched)

| Section | Anchor | Data | Behaviour |
|---|---|---|---|
| Hero | `#top` | `PROFILE`, `YEARS`, `AUTHOR.motto` | Parallax wash (`y` 0 to 130 px over the section), fade (opacity 1 to 0 over the first 75% scroll) (`Hero.jsx:29-34`). Four counters (`Hero.jsx:20-25`): `YEARS`+, 9, 12+, 2, animated 0 to value over 1.9 s when 60% visible (`motion.jsx:249-262`). Two `<Picture>` copies of the portrait: an inline one for widths up to 1100 px and a column one above (CSS hides the other). Buttons scroll smoothly to `#work` and `#writer` with a 62 px offset. |
| About | `#about` | `PROFILE`, `EDUCATION`, `LANGUAGES` | Quote, `PROFILE.summary`, `longSummary`, by day/by night cards, meta grid; `SapCanvas` is `display:none` at 940 px and below (`site.css:2926-2930`). |
| Journey | `#journey` | `JOURNEY` (5 stops) | Two-column ruled timeline, last stop marked `is-now`. |
| Stack | `#stack` | `SKILLS`, `SKILL_GROUPS` | Four columns (SAP, AI, engineering, architecture), chips. |
| Experience | `#work` | `EXPERIENCE` | `active` index state; tab buttons with roving `tabIndex`; Left/Right/Home/End keys (`Experience.jsx:29-40`); `short()` renames "Tata Consultancy Services" to "TCS"; `span()` regex `(\d{4})\D+?(Present|\d{4})` shows "2022 — 2026" style labels (`Experience.jsx:18-21`). Heading hard-codes "five companies" (`Experience.jsx:53`). |
| Projects | `#projects` | `PROJECTS` | One open row at a time (`open` index); the arrow button shows a link only when a project has `href` (none do today). |
| Writer | `#writer` | `AUTHOR` | Hindi bio, motto card, novel card linking to `hindireadersclub.com` (`author.js:34`), three contact links. |
| Credentials | `#credentials` | `CERTS`, `AWARDS`, `EDUCATION` | Three cards. |
| FAQ | `#faq` | `FAQ` (5 entries) | `<details>`, the first open. The same `FAQ` array feeds the FAQPage JSON-LD, so visible text and structured data cannot drift. |
| Assistant | `#assistant` | all data files | See 3.4. |
| Contact | `#contact` | `PROFILE`, `AUTHOR.connect` | `mailto:` and `tel:` links, avatar. |

### 3.4 The portfolio assistant (`Assistant.jsx`)

- It is not an AI service. It is a keyword scorer over a hard-coded knowledge base `KB` of 10 entries (`Assistant.jsx:18-72`).
  The file header says that with `REACT_APP_GEMINI_API_KEY` present "it upgrades to Gemini" (`Assistant.jsx:4`), but no code
  reads that variable or calls any model (search `REACT_APP_` and `Gemini` in non-admin `src`: only that comment). The
  upgrade does not exist.
- Retrieval (`retrieve`, `Assistant.jsx:156-196`): the question is normalised (NFC, lowercase, apostrophes removed,
  non letter/number/mark characters replaced by spaces, `Assistant.jsx:109-116`), split into tokens, and stopwords are
  dropped (list at `Assistant.jsx:92-105`; "who" is deliberately kept). Each entry's keywords are normalised the same
  way. A keyword containing a space, dot or hyphen is a phrase: it scores `2 x length` if it appears bounded by non-word
  characters (`phraseHit`, `Assistant.jsx:126-135`). A single keyword scores the best `tokenScore`: exact match is
  `length + 2`; the token starting with a keyword of at least 4 letters is `length + 1`; a keyword starting with a token
  of at least 4 letters is `token.length` (`Assistant.jsx:143-148`). An entry's score is the sum over its keywords; the
  highest wins; a tie goes to the entry with the larger single best keyword weight. Below `MIN_SCORE = 2` the answer is the
  fixed fallback text (`Assistant.jsx:82`, `150`, `195`).
- UI: five suggestion chips; submit adds the user line, sets `thinking`, and after a deliberate 620 ms delay appends the
  answer (`Assistant.jsx:261-274`). The answer is "typed" by grapheme (via `Intl.Segmenter` when present, so Devanagari
  does not break), `step = max(1, round(length/220))` graphemes every 12 ms (`Assistant.jsx:217-230`). The log box scrolls
  itself, never the page. `data-lenis-prevent` makes the smooth-scroller leave the box alone (`Assistant.jsx:317`).
- The answers include the published phone number and both e-mail addresses (contact entry, `Assistant.jsx:65-67`; author
  entry, `Assistant.jsx:58`). The answer for the cities entry hard-codes dates (`Assistant.jsx:62`), a second copy of
  the same facts held in `profile.js` and `Journey`.

### 3.5 SEO and answer-engine layer

- `index.html` ships a full set of hand-written tags (title, description, keywords, canonical, robots, Open Graph,
  Twitter, a baseline JSON-LD graph with Person and WebSite, a `<noscript>` biography) (`public/index.html:13-152`).
- `Seo.jsx` re-emits a richer set at render time: title, description, keywords, canonical, `robots` and `googlebot`
  (`index, follow, max-snippet:-1, max-image-preview:large`), Open Graph, Twitter, one JSON-LD `@graph` and a `sr-only`
  paragraph of plain prose (`Seo.jsx:27-90`). React 19 hoists `<title>`, `<meta>`, `<link>` into `<head>` by itself; no
  helmet library is used (comment `Seo.jsx:4-7`). It also sets `document.documentElement.lang` (`Seo.jsx:17-19`).
- The JSON-LD graph (`seo.js:257-278`) has Person (with name variants, birthplace Ghazipur, employer, credentials,
  two contact points, sameAs links), WebSite, ProfilePage, FAQPage, BreadcrumbList. The Person block contains the published
  phone number and e-mail address (`seo.js:153-154`, `186-190`).
- `prerender.js` removes the template's own title, description, keywords, robots, author, og/twitter/profile metas,
  canonical, hreflang and ld+json (`prerender.js:96-104`) so `Seo`'s versions replace them with no duplicates.
- `sitemap.xml` lists only `/` with an image entry for the portrait (`prerender.js:39-51`, `167-198`). `lastmod` is the
  date of the last git commit touching `src` or `public` (`git log -1 --format=%cs -- src public`, `prerender.js:149-162`)
  so it moves only when content does; if git is missing it falls back to today's date.
- `robots.txt` allows everything and names 16 crawlers, including GPTBot, ClaudeBot, PerplexityBot and CCBot, "on
  purpose" (`robots.txt:13-59`); it disallows nothing and says "Nothing on this site is private" (`robots.txt:61`).
- Static facts that go stale: the years of experience. `profile.js:8-13` computes `YEARS = current year - 2015` once, at
  module load. In the browser this is the visitor's year; in the prerender it is the build year. But
  `public/index.html:14,27,111` (description, og:description, noscript text) hard-code "11+", and the noscript block is
  *kept* in the prerendered page. On 1 January 2027 `YEARS` becomes 12 while the noscript text still says 11 until the file
  is edited (verified in the source; the effect in 2027 is predicted). The formula also counts calendar years, not months:
  from January 2026 the career (started September 2015, `profile.js:5`) is just over 10 years but the site says 11+.

### 3.6 Analytics (`src/analytics/loadAnalytics.js`)

- Runs once from `PublicSite` (`App.js:64-66`). It returns at once if: not a browser; `NODE_ENV !== "production"`;
  `isLocalEnvironment()` (hostnames `localhost`, `127.0.0.1`, `[::1]`, `::1`, `0.0.0.0`, empty, `*.localhost`, `*.local`,
  private ranges 10.x, 192.168.x, 172.16-31.x); the path is an admin path; or `window.__gaLoaded` is set
  (`loadAnalytics.js:28-32`).
- Then it fetches `/api/public-config` (same-origin, `Accept: application/json`) (`loadAnalytics.js:35-38`). The server
  answers `{ ga: <measurement id or null> }` and gives `null` on local hosts or for a signed-in visitor
  (`server/app.js:714-719`). The ID must match `^G-[A-Z0-9]{4,20}$` (`loadAnalytics.js:15`, `41`). Only then it creates
  `window.dataLayer`, `window.gtag`, calls `gtag("js", ...)` and `gtag("config", id)`, and appends
  `https://www.googletagmanager.com/gtag/js?id=<encoded id>` (`loadAnalytics.js:43-54`). Any error is swallowed
  (`loadAnalytics.js:55-57`). Static-only hosting therefore never loads analytics.
- Tests: 9 tests cover local hosts, the happy path, no load locally, no load in `/vdesk`, no load in development,
  bad/missing ID and failing server, single load, and that `/media`, `/menu`, `/me.png`, `/meet` are not admin paths
  (`loadAnalytics.test.js:29-108`).

### 3.7 Look, motion and responsiveness

- Two themes by `[data-theme]` custom properties (`site.css:19-101`): `tech` (sandal ivory `#f8f4ec`, ruby maroon `#7a1f2b`,
  copper `#96460f`, gold `#c8962e`) and `write` (deeper sandalwood, saffron copper), the owner's own birth-chart colours
  per `BRAND.md:74-85`.
- Fonts: one Google stylesheet link (`index.html`): Inter and Anek Devanagari for the public page, Tiro Devanagari Hindi for
  its long Hindi text; Bricolage Grotesque, Martel, IBM Plex Mono and Open Sans for the private area. There are no local font
  files in the repository. What each costs: [77](77-the-look-from-one-source.md).
- `site.css` is layered: a base layer (lines 1-2461), "one-page additions" (2463-2754), a "compact layer" that overrides
  the airy layout ("delete this block to get the airy layout back", `site.css:2756-2761`), then justified body copy
  (`site.css:3321-3346`: `text-align: justify`, no hyphenation) and the FAQ.
- Smooth scrolling (`useSmoothScroll.js`): a wheel-driven lerp, `LERP 0.12`, `EPSILON 0.4 px`, `JUMP 80 px`
  (`useSmoothScroll.js:10-13`). It is off for `prefers-reduced-motion` and coarse pointers, ignores wheel events with
  ctrl/meta, when `body.is-locked`, or inside `[data-lenis-prevent]` (`useSmoothScroll.js:20-23`, `86-92`).
  `scrollToId(id, offset)` uses native smooth scroll unless reduced motion is on.
- Back-to-top (`ScrollTop.jsx:13-15`): only after 420 px, only when the reader scrolls up by more than 8 px, hides on
  scrolling down, hides 2,200 ms after stopping.
- Preloader: counter eased `1 - (1-t)^3` over 1,500 ms, then 220 ms later the curtain lifts (`Preloader.jsx:18-33`). The
  pre-rendered HTML contains the `.pre` overlay (verified in `build/index.html`); for visitors without JavaScript this
  fixed full-screen layer would sit on top of the page (inferred; not tested in a browser).
- Marquee: base velocity 22 percent-units/s scaled by scroll velocity, `skewY` up to 4 degrees (`Marquee.jsx:16-39`).

### 3.8 Prerender and the private shell (`scripts/prerender.js`)

Runs after `react-scripts build` (`package.json:33`). Everything is fail-soft: the whole `main()` is in a `try` that prints
`[prerender] skipped:` and leaves the plain SPA in place (`prerender.js:259-263`).

1. Reads `<BUILD>/index.html`, where `BUILD = ROOT/<BUILD_PATH or "build">` (`prerender.js:34`, `202-206`). `BUILD_PATH` is
   how `stock-deploy` builds into `build.next`.
2. `installRequireHooks` makes Node able to `require` the app's own source: it uses **sucrase** to compile `.js` files inside
   `src/` and every `.jsx` file with the `jsx` and `imports` transforms, automatic JSX runtime, production mode; `.css`
   becomes `{}`; `.png/.jpg/.jpeg/.svg/.webp/.avif/.ico/.gif` become the empty string (`prerender.js:54-74`).
3. Sets `NODE_ENV=production`, `PUBLIC_URL=""`, then calls `renderToString(StaticRouter(location "/") > App)` once per entry in
   `ROUTES` (one entry: `/`, `prerender.js:226-242`).
4. React 19 puts `<title>`, `<meta>`, `<link>` and ld+json first in the output. `splitHeadAndBody` peels them off with one
   regular expression and puts them in `<head>` (`prerender.js:81-93`, `237-241`). `<html lang>` is set from the route.
5. Writes `build/index.html` (74 KB in the current build) and logs size.
6. `writeSitemap` writes `build/sitemap.xml` (`prerender.js:167-198`).
7. `writeAdminShell` writes `build/admin.html`: the same template with its icon, manifest and app-name tags removed, the
   DrishtiAI icons added (`prerender.js:112-115`), a `<!--preview--> ... <!--/preview-->` block with the dashboard's
   preview tags (the lines that contain the private path are deliberately filtered out, `prerender.js:119-130`) and the
   `<noscript>` replaced by "This private area needs JavaScript." (`prerender.js:140`). It requires `server/previews.js`
   and `server/config.js` (`prerender.js:122-123`), so the build now depends on server source.
8. The server later injects each page's own preview into `admin.html` at request time (`server/app.js:2702`).

### 3.9 Development (`scripts/dev.js`, `npm run dev`)

- If `server/node_modules` is missing it runs `npm install --prefix server --no-audit --no-fund` first
  (`dev.js:18-26`).
- Starts the API with `node --watch --watch-preserve-output server/index.js` and `PORT=API_PORT` (default 5000)
  (`dev.js:28-34`), and `react-scripts start` (site on `PORT`, default 3000) with `API_TARGET=http://localhost:<apiPort>`
  (`dev.js:36-45`). The proxy file forwards `/api` (`setupProxy.js`).
- Either process exiting stops the other; SIGINT and SIGTERM are handled; a 300 ms delay precedes exit (`dev.js:47-68`).
- `--watch` restarts only on code changes; data files are not watched (`dev.js:28-29`).

### 3.10 Link-preview images (`scripts/og-images.js`)

Draws one 1200x630 PNG per distinct `image` name in `PAGES` of `server/previews.js` (22 files, one per private page
family) with ffmpeg: a gradient background (`#0b0f14` to `#10233a`), the 512 px logo scaled to 430 px at (100,100), a gold kicker, the
page name sized `min(80, floor(510 / (len x 0.58)))`, a gold rule, two description lines, a footer line, then a 256-colour
palette with `sierra2_4a` dither (`og-images.js:33-69`). Needs ffmpeg and Segoe UI fonts (Windows) unless `FFMPEG`,
`OG_FONT`, `OG_FONT_BOLD` are set (`og-images.js:23-26`). Run by hand after a page is added or renamed. The files are
served publicly under `/img/og/` and referenced from server-written meta tags (`server/previews.js:84`, `97-101`).

### 3.11 Deployment, step by step (`deploy/stock-deploy.sh`)

Usage modes (`stock-deploy.sh:2-26`, `48-63`): no argument (deploy), `--check`, `--force`, `--install`, `--doctor`,
`--nginx`, `--nginx-limits`, `--nginx-apply`, `--keepalive`, `--help`. `set -euo pipefail`. Branch default `main`
(`STOCK_DEPLOY_BRANCH`). The app directory is the parent of `deploy/` (`stock-deploy.sh:32-33`).

A normal deploy, in order:

1. **Preflight** (`:95-100`): must be a git checkout; needs `git`, `node`, `npm`. App name, port and public origin are read
   from `deploy/ecosystem.config.cjs` with `node -p` (defaults `vinaytiwari`, `5100`) (`:103-111`); `STOCK_DEPLOY_ORIGIN`
   overrides the origin.
2. **One at a time** (`:524-531`): `mkdir .git/stock-deploy.lock` (atomic); removed on exit; Ctrl-C exits 130.
3. **Code** (`:536-605`): must be on the deploy branch; `git fetch --quiet origin <branch>`; shows nothing else for `--check`
   (`:552-569`). Dirty tracked files: a rewritten `package-lock.json` or `server/package-lock.json` is `git checkout`-ed back;
   any other change stops the deploy (`:571-588`). It then `git merge --ff-only` (never merges, never discards work)
   (`:590-595`). If `deploy/stock-deploy.sh` itself changed it re-executes the new copy once (`STOCK_DEPLOY_HANDOVER`)
   (`:599-605`).
4. **Decide the work** (`:607-630`): `--force` or no record of a previous deploy (`.git/stock-deploy-last`) means everything.
   Otherwise it takes `git diff --name-only <last> <head>` and sets: site packages if `package.json`, `package-lock.json` or
   `.npmrc` changed; server packages if `server/package(-lock).json` changed; **build** if anything under `src/`, `public/`,
   `scripts/`, the root package files, `.npmrc` or `.env*` changed; **restart** if any `server/` file changed other than
   `server/test/` and `server/.env.example`; restart plus a fresh pm2 start if `deploy/ecosystem.config.cjs` changed.
   Missing `build/index.html` forces build and restart; missing `node_modules/.bin/react-scripts` forces site packages;
   missing `server/node_modules` forces server packages. Nothing to do: it records the head and prints "Nothing to rebuild".
5. **Packages** (`:648-657`): `npm ci --no-audit --no-fund` for the site; `npm run server:install` for the server, which is
   `npm install --prefix server` (`package.json:38`), not `npm ci`. Lock files are then put back with `git checkout`.
6. **Build aside** (`:659-673`): `rm -rf build.next`; `CI=false BUILD_PATH=build.next npm run build` (so warnings do not fail
   the build; `react-scripts build` then `prerender` both write to `build.next`); the build must produce
   `build.next/index.html`; then `mv build build.old; mv build.next build; rm -rf build.old`. A failed build leaves the running
   site untouched.
7. **Restart** (`:675-704`): requires pm2; `pm2 restart <app>` (or `delete` plus `start` if the process file changed, or
   `start` if pm2 does not know the app); `pm2 save`; waits up to 30 one-second tries for `http://127.0.0.1:<port>/` to
   answer with status below 500 (`:692-701`). If only site files changed it does not restart: the server serves them from disk.
8. **Finish** (`:706-720`): records the head commit, prints the last 12 commits deployed and a summary line, warns that the
   Zerodha live stream reconnects by itself and an open terminal page may need a refresh, runs `nginx_refresh` (if the installed
   rules file lacks `location ^~ /vdesk/` it runs `--nginx-apply`, `:184-196`) and `public_check` (probes
   `<origin>/api/auth/status`: JSON is good, an HTML answer means nginx does not pass `/api`, `:336-355`).

Other modes:

- `--install` (`:67-93`): writes a small launcher script `stock-deploy` into `~/.local/bin` or `~/bin` if on PATH, else
  `/usr/local/bin` (with sudo when needed), that runs `bash <this script> "$@"`.
- `--doctor` (`:444-522`): checks pm2 registration, whether `127.0.0.1:<port>/api/auth/status` answers JSON, whether the public
  origin does, then pm2 uptime, memory against the limit, restart count and memory restarts counted in `~/.pm2/pm2.log`
  (last 20,000 lines); flags a restart under 2 minutes ago with more than 5 restarts.
- `--keepalive` (`:219-261`): reports the three restart layers (pm2, systemd `pm2-<user>`, cron watchdog) and logrotate. Its
  message says pm2 restarts "above 600 MB" (`:232`) while the process file now says 1 GB (verified stale text).
- `--nginx` prints the pass-through rules (`:133-181`), `--nginx-limits` the flood limits (`:199-209`), and `--nginx-apply`
  writes both, adds one `include snippets/<app>-app.conf;` line after `server_name` in the site's file, runs `nginx -t`, reloads, and
  checks `/api/auth/status`; if any step fails it restores every file and reloads nginx on the old files (`:362-442`).

### 3.12 The pm2 file, nginx and the watchdog

**pm2 (`deploy/ecosystem.config.cjs`)**: one app `vinaytiwari`, `script: server/index.js`, `instances: 1`, `exec_mode: fork`
(one process because "the trading guard rails and the live stream live in its memory", `:17`); `autorestart: true`;
`max_memory_restart: "2G"`; `node_args: --max-old-space-size=1536` (1G and 800 until 28 Dec 2026); `exp_backoff_restart_delay: 200` ms (grows to 15 s);
`min_uptime: "30s"`; `max_restarts: 15`; `wait_ready: true` with `listen_timeout: 20000`; `kill_timeout: 10000`;
`merge_logs`, log date format `YYYY-MM-DD HH:mm:ss Z`. Environment: `NODE_ENV=production`, `PORT=5100`, `HOST=127.0.0.1`,
`PUBLIC_ORIGIN=https://vinaytiwari.org`, `TRUST_PROXY=1` (`:41-47`). The comment records the 21 Nov 2026 incident: a 600 MB
limit made pm2 restart the app every minute and nginx answered 502.

**nginx (`deploy/nginx.conf.example`, and the rules printed by `stock-deploy --nginx`)**: Option A keeps nginx serving the
built files from `.../build` with `try_files $uri /index.html` and passes `/api/`, `/vdesk` and `/vdesk/` to Node on
`127.0.0.1:5100`; Option B proxies everything to Node. The generated rules (`stock-deploy.sh:146-179`): `/api/` with HTTP/1.1,
`Connection ""`, `proxy_buffering off`, `proxy_read_timeout 1h`, `client_max_body_size 8m`, `limit_req ... burst=400 nodelay`,
`limit_conn 200`; `location = /admin.html { return 404; }`; `/vdesk` and `/vdesk/` with `limit_req ... burst=30`. The limits file
defines zones: `api` 40 requests/s per address, `pages` 5 requests/s, a connection zone, status 429 (`:203-207`).

**Watchdog (`deploy/watchdog.sh`)**: cron every minute. Skips if `.git/stock-deploy.lock` exists (`:42-45`). Reads pm2's state: `stopped`
is left alone; `missing` runs `pm2 resurrect`, else `pm2 start deploy/ecosystem.config.cjs` plus `pm2 save`, then starts a 120 s
grace; `errored` runs `pm2 restart` (`:83-107`). Otherwise, outside the grace window (`WATCHDOG_GRACE`, default 120 s), it
requests `http://127.0.0.1:<port>/api/live` with a 10 s limit (curl, else node) (`:63-71`); each failure adds one to a counter in
`~/.local/state/stock-watchdog/fails`; at `WATCHDOG_FAILS` (default 3) consecutive failures it runs `pm2 restart` and starts a grace
period (`:122-130`). `--status` prints what it sees and changes nothing (`:77-81`).

### 3.13 Host-config files in `public/`

- `_redirects` and `_headers` are Netlify/Cloudflare Pages files; `.htaccess` is for Apache. The production server is nginx plus Node,
  which uses none of them; the Node server even answers 404 for `/_headers`, `/_redirects` and `/admin.html`
  (`server/app.js:2655`). The security headers the Node server sets itself (`server/app.js:549-558`) apply only to responses that go
  through Node; under nginx option A the static files are served by nginx without them (inferred from the nginx example; not
  checked on the live server).
- `_redirects:5` has the SPA catch-all `/* /index.html 200`.
- `_headers` sets content types for `sitemap.xml`, `robots.txt`, `humans.txt`, `manifest.json`, one-year immutable cache for
  `/static/*` and four baseline security headers. Express does the same with its own `Cache-Control` (one year immutable for paths
  under `static/`, one hour for the rest) (`server/app.js:2658-2662`).

---

## 4. Interfaces

### 4.1 Routes, pages and tabs (public site)

| Route | Renders | Notes |
|---|---|---|
| `/` | `Home` | The only public page. In-page anchors: `#top`, `#about`, `#journey`, `#stack`, `#work`, `#projects`, `#writer`, `#credentials`, `#faq`, `#assistant`, `#contact`. |
| any other non-admin, non-API path | redirect to `/` | `App.js:104`. |
| `/api/*` (reaching the browser app) | `ServerAddress` explanation | `App.js:140`. |
| `/vdesk`, `/vdesk/...` | lazy `AdminApp` | `App.js:144-149`; covered by other readers. |

Tabs in the public site: only the Experience tablist (4 tabs, `Experience.jsx:66-88`) and the FAQ `<details>` items.

### 4.2 Component tree

`index.js` > `React.StrictMode` > `BrowserRouter` > `App` > (`PublicSite`) > `MotionConfig` > [`grain div`, `Cursor`,
`ScrollTop`(route), `Preloader`(while loading), `AnimatePresence` > `motion.div` > `Routes` > `Home`] where `Home` >
`Seo`, skip link, `Nav`, `main` > [`Hero`, `Marquee`, `About`(> `SapCanvas`), `Journey`, `Stack`, `Experience`, `Projects`,
`Writer`(> `Kulhad`), `Credentials`, `Faq`, `Assistant`, `Contact`], `Footer`, `ScrollTop`(button).

### 4.3 State, storage and API calls

- State is local `useState` only: `loading` (App), `stuck/open/active` (Nav), `active` (Experience), `open` (Projects), chat
  `log/input/thinking` (Assistant), `visible` (ScrollTop), `label/active` (Cursor), `count/leaving` (Preloader), `line/typed`
  (SapCanvas). No contexts, no reducer, no global store (search for `createContext`: none in public code).
- `localStorage`, `sessionStorage`, cookies: none used by the public site (search of `src/pages`, `sections`, `components`, `hooks`,
  `data`, `analytics`, `App.js`).
- API calls: exactly one, `GET /api/public-config` once per page load in production on a non-local host
  (`loadAnalytics.js:35`). No polling, no live topic. Third-party requests: Google Fonts (CSS and font files), and Google Tag Manager
  only if an ID is configured.
- Environment variables read by the browser code: `process.env.NODE_ENV` (`loadAnalytics.js:30`), `process.env.PUBLIC_URL`
  (`Picture.jsx:7`). `REACT_APP_GEMINI_API_KEY` is mentioned in a comment only.

### 4.4 Environment variables in scope

| Variable | Read in | Meaning |
|---|---|---|
| `BUILD_PATH` | `prerender.js:34` (and react-scripts) | Output folder; `stock-deploy` sets `build.next`. |
| `PUBLIC_URL` | `prerender.js:210`, `Picture.jsx:7` | Prefix for image paths; set to `""` in prerender. |
| `NODE_ENV` | `prerender.js:209`, `loadAnalytics.js:30` | Forced to `production` while prerendering. |
| `PORT`, `API_PORT` | `dev.js:16`, `33` | Site and API ports in development (defaults 3000 and 5000). |
| `API_TARGET` | `setupProxy.js:17`, set by `dev.js:43` | Where `/api` is proxied. |
| `FFMPEG`, `OG_FONT`, `OG_FONT_BOLD` | `og-images.js:24-26` | Preview-image generation. |
| `STOCK_DEPLOY_BRANCH`, `STOCK_DEPLOY_ORIGIN`, `STOCK_DEPLOY_NGINX_DIR`, `STOCK_DEPLOY_HANDOVER`, `PM2_HOME` | `stock-deploy.sh:34, 107, 185/265/365, 600, 501` | Deploy tool settings. |
| `WATCHDOG_FAILS`, `WATCHDOG_GRACE`, `XDG_STATE_HOME` | `watchdog.sh:20, 24, 25` | Watchdog thresholds and state folder. |
| pm2 `env` block: `NODE_ENV`, `PORT`, `HOST`, `PUBLIC_ORIGIN`, `TRUST_PROXY` | `ecosystem.config.cjs:41-47` | Production server settings (read by `server/`). |

### 4.5 `.gitignore` (`.gitignore:1-31`)

Ignores `/node_modules`, `/.pnp`, `/coverage`, `/build`, `/build.next`, `/build.old`, `.DS_Store`, `.env.local`,
`.env.development.local`, `.env.test.local`, `.env.production.local`, npm/yarn debug logs, and for the server: `/server/data/`,
`/server/node_modules/`, `/server/.env`. It does **not** ignore a plain root `.env` or `.env.production`; see 7f. `git ls-files` shows
only `server/.env.example` among env-like files and nothing under `server/data` (verified), and `docs/` is untracked.

---

## 5. Calculations, indicators, signals, scores and predictions

This area contains no trading logic: no indicators, signals, scores or forecasts, and nothing that reads market data or the
NSE session. The only calculations are these.

| Calculation | Formula and constants | Where |
|---|---|---|
| Years of experience | `YEARS = max(1, currentYear - 2015)`, evaluated once at module load. Calendar years, not elapsed months. | `profile.js:8-13` |
| Counter animation | Value animates 0 to target, `duration 1.9 s`, ease `[0.16,1,0.3,1]`, rounded to integers, starts when 60% of the element is in view, once. | `motion.jsx:249-262` |
| Assistant relevance | Phrase hit = `2 x keyword length`; token hit = `len+2` exact, `len+1` token-extends-keyword (keyword >= 4 letters), `token.length` keyword-extends-token (token >= 4 letters); entry score is the sum; threshold `MIN_SCORE = 2`; tie broken by best single keyword weight. | `Assistant.jsx:143-196` |
| Typewriter pace | `step = max(1, round(graphemes / 220))` every 12 ms (about 2.6 s for any length). | `Assistant.jsx:220-228` |
| Smooth scroll | Each frame `current += (target - current) x 0.12`; stop when `|delta| < 0.4 px`; `--scroll-velocity = clamp(delta/90, -1, 1)`. | `useSmoothScroll.js:44-67` |
| Marquee speed | `moveBy = dir x 22 x (delta/1000)`, then `moveBy += dir x moveBy x abs(f)` where `f` is the spring-smoothed scroll velocity mapped 0..1200 to 0..4 (not clamped); the track moves `moveBy/12` percent; wraps in `[-50, 0]`. Skew maps velocity `-1600..1600` to `-4..4` degrees. | `Marquee.jsx:20-39` |
| Preloader progress | `eased = 1 - (1-t)^3`, `t = elapsed / 1500 ms`. | `Preloader.jsx:21-26` |
| Preview-image text size (script) | `size = min(80, floor(510 / (nameLength x 0.58)))`; line size `min(30, floor(520 / (longestLine x 0.47)))`. | `og-images.js:43-45` |
| Watchdog | `fails += 1` on each failed 10 s probe; restart at `fails >= 3`; 120 s grace after any restart. | `watchdog.sh:24-25`, `122-130` |
| Deploy readiness wait | up to 30 tries, 1 s apart. | `stock-deploy.sh:693-699` |

Determinism:

- `Date` use: `new Date().getFullYear()` in `profile.js:11` (module load), in `Footer.jsx:7` (render) and `gtag("js", new Date())`
  (`loadAnalytics.js:48`). In the prerender these are evaluated at build time in the build machine's time zone; in the browser, in the
  visitor's. Around New Year the prerendered footer year or `YEARS` can differ from the client's until the next build (inferred from
  the code; because the page is not hydrated, React renders the client value afresh anyway).
- `Math.random`: not used in the public source (searched `src/pages`, `sections`, `components`, `hooks`, `data`, `analytics`).
- No IST handling exists or is needed. All market-session concerns (pre-open, 9:15, 15:30, closing session, holidays, circuit limits,
  look-ahead and survivorship bias) are out of scope: this area has none.
- Sitemap `lastmod` is the git commit date (`%cs`, in the committer's local zone), so it is reproducible for the same commit but falls
  back to today's UTC date outside a git checkout (`prerender.js:149-162`).

---

## 6. External dependencies

### 6.1 npm packages actually imported

Browser, public site: `react`, `react-dom` (client at `index.js:3`; server renderer in `prerender.js:213`), `react-router-dom`
(`App.js:3`, `index.js:4`, `prerender.js:214`), `framer-motion` (`App.js:4` and 7 other files). Browser, private area (other readers'
scope, listed for completeness): `lightweight-charts` (`ProChart.jsx`), `html2canvas` and `jspdf` (dynamic imports, `PrintCalendar.jsx:208`,
`DayPrint.jsx:311`, `loans/exports.js:316`). Tests: `@testing-library/react`, `@testing-library/user-event`. Build and dev:
`react-scripts` (npm scripts and `dev.js:38`), `sucrase` (`prerender.js:55`), `http-proxy-middleware` (`setupProxy.js:12`). Server: `express`,
`mongodb`, `google-auth-library`, `nodemailer`, `ws`, `@anthropic-ai/sdk` (section 7.1 has the exact lines).

### 6.2 Third-party endpoints from this area

| Endpoint | From | When |
|---|---|---|
| `fonts.googleapis.com`, `fonts.gstatic.com` | `public/index.html:47-52` | Every page load (render-blocking stylesheet link, `display=swap`). The same link serves the private area. |
| `www.googletagmanager.com/gtag/js` | `loadAnalytics.js:53` | Only on the live public site when the server returns a valid measurement ID. |
| `github.com` (git remote `origin`) | `stock-deploy.sh:541` | Each deploy. |
| LinkedIn, Instagram, `hindireadersclub.com`, `vinaytiwari.org` | links in `profile.js`, `author.js` | User clicks only. |
| ffmpeg binary | `og-images.js:66` | Manual run. |

### 6.3 Environment variables

See 4.4. None of them holds a secret in this scope.

---

## 7. Observations for later phases

Do not act on these. "Verified" means I read the line or ran the stated read-only search; "suspected" means inferred.

### 7.1 Audit 1 - dependencies

Method: for each package, `grep -rnE "(from|require\(|import\()\s*['\"]<pkg>(/...)?['\"]" src scripts server` (JS, JSX, CJS, MJS,
`node_modules` excluded), then a looser search of the bare package name over `src scripts server public` for any other use.

**Root `package.json` (browser and build): 24 dependencies and 3 devDependencies**

| Package | Result | Evidence or search |
|---|---|---|
| `@emotion/react` | **no import found** | strict grep: no match; loose `grep -rIl "@emotion"` over `src scripts server public`: no file. Only a peer of MUI, which is itself unused. |
| `@emotion/styled` | **no import found** | same search, same result. |
| `@google/generative-ai` | **no import found** | strict grep and loose `generative-ai` / `GoogleGenerativeAI`: none. The only "gemini" mentions are a stale comment (`Assistant.jsx:4`) and server text (`server/ai/providers.js`). A server-side SDK listed in the browser manifest. |
| `@mui/icons-material` | **no import found** | strict grep and loose `@mui`: none. 92.8 MB in `node_modules/@mui` on this machine. |
| `@mui/material` | **no import found** | same. |
| `@tanstack/react-query` | **no import found** | strict grep and loose `tanstack`: none. 7.1 MB installed. |
| `@testing-library/dom` | no direct import (required peer) | `@testing-library/react`'s `peerDependencies` lists `@testing-library/dom ^10.0.0` (`node_modules/@testing-library/react/package.json:65-66`). Needed. |
| `@testing-library/jest-dom` | **no import found** | no `src/setupTests.js` exists and no file under `src` mentions `jest-dom`, so its matchers are never installed. |
| `@testing-library/react` | used | `src/admin/academy/Academy.test.js:2` |
| `@testing-library/user-event` | used | `src/admin/AiSpend.test.js:3` |
| `axios` | **no import found** | strict and loose grep over `src scripts server public`: no source file; only `server/package-lock.json` lists it, as a transitive dependency. 2.1 MB installed. |
| `dompurify` | **no import found** | strict and loose (`dompurify`, `DOMPurify`): none. The only `dangerouslySetInnerHTML` in the repository is `Seo.jsx:74` (a `JSON.stringify` of static data). |
| `drizzle-orm` | **no import found** | strict and loose (`drizzle`): none. The server uses the raw `mongodb` driver. 15.4 MB installed. |
| `framer-motion` | used | `src/App.js:4` |
| `html2canvas` | used (lazy) | `src/admin/stock/calendar-print/PrintCalendar.jsx:208`, `src/admin/stock/trade/DayPrint.jsx:311` |
| `jspdf` | used (lazy) | `src/admin/loans/exports.js:316` |
| `lightweight-charts` | used | `src/admin/stock/chart/ProChart.jsx:20` (the end of the import list) |
| `rate-limiter-flexible` | **no import found** | strict and loose (`rate-limiter`, `RateLimiterMemory`): none. The server has its own `budget()` limiter (`server/app.js:201`, used at `567-569`). A server-only package listed in the browser manifest. |
| `react` | used | `src/App.js:2` |
| `react-dom` | used | `src/index.js:3` (`react-dom/client`); `scripts/prerender.js:213` (`react-dom/server`) |
| `react-helmet` | **no import found** | strict and loose (`react-helmet`, `Helmet`): none. `Seo.jsx:4-7` says helmet is not needed. v6.1.0 predates React 19. |
| `react-router-dom` | used | `src/App.js:3` |
| `react-scripts` | used (by script, not import) | `package.json:32-36` (`react-scripts start/build/test`), `scripts/dev.js:38` |
| `web-vitals` | **no import found** | strict and loose (`web-vitals`, `reportWebVitals`): none. A leftover of the CRA template. |
| `eslint-plugin-jest` (dev) | needed indirectly | `eslintConfig.extends: "react-app/jest"` (`package.json:48-52`) loads it; `eslint-config-react-app` asks for `^25.3.0` (`node_modules/eslint-config-react-app/package.json:32`) while the root lists `^29.17.0`, accepted only because `.npmrc` sets `legacy-peer-deps=true`. |
| `http-proxy-middleware` (dev) | used | `src/setupProxy.js:12` |
| `sucrase` (dev) | used | `scripts/prerender.js:55` |

Total: 13 root packages with no import: `@emotion/react`, `@emotion/styled`, `@google/generative-ai`, `@mui/icons-material`, `@mui/material`,
`@tanstack/react-query`, `@testing-library/jest-dom`, `axios`, `dompurify`, `drizzle-orm`, `rate-limiter-flexible`, `react-helmet`, `web-vitals`.
Server-only packages listed in the browser's `package.json`: `@google/generative-ai`, `drizzle-orm`, `rate-limiter-flexible`, and `axios`
(which neither side imports).

**`server/package.json` (6 dependencies)**

| Package | Result | Evidence |
|---|---|---|
| `@anthropic-ai/sdk` | used | `server/ai/client.js:10` |
| `express` | used | `server/app.js:15` |
| `google-auth-library` | used | `server/google.js:10` |
| `mongodb` | used (lazy) | `server/docs.js:283`, `server/db-check.js:14` |
| `nodemailer` | used | `server/mailer.js:10` |
| `ws` | used (lazy) | `server/market/ticker.js:157` |

A search of every bare `require`/`from` in `server/` (excluding `node_modules` and `data`) found only these six non-built-in modules, so nothing is
imported that is missing from the manifest (verified).

### 7.2 Audit 2 - assets

Method: for each file name, `grep -rnI -F "<name>" src public/index.html public/manifest.json scripts server deploy BRAND.md` (excluding
`node_modules`, `build`, `data`, `README.md`, lock files). "Referenced" gives one location. Sizes are on disk (1 KB = 1,024 bytes). Dimensions were
read from file headers. No font files exist in the repository (all fonts come from Google, see 3.7). Under `src/` there are no images or fonts, only
two JSON test fixtures.

| File | Size | Result |
|---|---|---|
| `public/index.html` | 10.4 KB | referenced: it is the CRA template (react-scripts) and is read by `scripts/prerender.js:202` |
| `public/manifest.json` | 0.9 KB | referenced: `public/index.html:11` |
| `public/robots.txt` | 1.2 KB | no reference found in code (crawlers fetch it by convention; `build/robots.txt` is identical) |
| `public/sitemap.xml` | 0.6 KB | referenced: `public/index.html:21`, `src/components/site/Footer.jsx:41`; overwritten in `build/` by `prerender.js:196` (the committed copy is stale: lastmod 2026-10-19) |
| `public/humans.txt` | 0.6 KB | no reference found (convention file; `_headers` has a rule for it) |
| `public/_headers` | 1.0 KB | no reference found in code; Netlify convention; Node answers 404 for it (`server/app.js:2655`) |
| `public/_redirects` | 0.1 KB | same as `_headers` |
| `public/.htaccess` | 1.9 KB | no reference found; Apache convention, unused on nginx and Node |
| `public/favicon.ico` | 3.9 KB | referenced: `public/index.html:8`, `public/manifest.json:7`. Holds 16 and 32 px images; the manifest declares 16/32/48/64 (mismatch) |
| `public/favicon-512.png` | 99.3 KB | referenced: `public/index.html:9`. Real size 256x256, declared `sizes="512x512"` (mismatch) |
| `public/apple-touch-icon.png` | 64.0 KB | referenced: `public/index.html:10`, `public/manifest.json:12` (180x180) |
| `public/logo192.png` | 70.3 KB | referenced: `public/manifest.json:17` (192x192) |
| `public/logo512.png` | 378.7 KB | referenced: `public/manifest.json:22` (512x512, declared `any maskable`) |
| `public/drishti-logo.svg` | 2.8 KB | referenced: `src/admin/AdminApp.jsx:79`, `scripts/prerender.js:112` |
| `public/drishti-192.png` | 31.5 KB | referenced: `src/admin/AdminApp.jsx:80`, `scripts/prerender.js:113` |
| `public/drishti-512.png` | 160.7 KB | referenced: `src/admin/AdminApp.jsx:81`, `src/admin/stock/trade/DayPrint.jsx:18`, `scripts/og-images.js:22` |
| `public/drishti-apple-touch.png` | 22.8 KB | referenced: `src/admin/AdminApp.jsx:82`, `scripts/prerender.js:115` |
| `public/drishti-32.png` | 2.3 KB | **no reference found** in code (named only in documentation, `BRAND.md:16`) |
| `public/logo/PanchmukhiHanuman_logo-192.png` | 96.2 KB | referenced: `src/admin/temple/TempleCard.jsx:301` |
| `public/logo/PanchmukhiHanuman_logo.png` | 3,595.2 KB (3.5 MB, 1254x1254) | **no reference found** (`grep -rn "PanchmukhiHanuman_logo.png"` over `src server scripts public/index.html BRAND.md`); only the 192 px copy is used. The largest static asset in the repository, copied into every build |
| `public/og-image.jpg` | 73.6 KB (1200x630) | referenced: `public/index.html:29`, `src/data/seo.js:24` |
| `public/vinay-portrait.jpg` | 119.0 KB (1000x1250) | referenced: `src/components/ui/Picture.jsx:34` via `Hero.jsx:77`; also `seo.js:146`, `prerender.js:47` |
| `public/vinay-portrait.webp` | 100.5 KB | referenced: `Picture.jsx:23` via `Hero.jsx:77` |
| `public/vinay-portrait-sm.jpg` | 32.5 KB (520x650) | referenced: `Hero.jsx:78` |
| `public/vinay-portrait-sm.webp` | 26.0 KB | referenced: `Hero.jsx:78` via `Picture.jsx:23` |
| `public/vinay-avatar.jpg` | 20.4 KB (400x400) | referenced: `Contact.jsx:36` |
| `public/vinay-avatar.webp` | 16.5 KB | referenced: `Contact.jsx:36` via `Picture.jsx:23` |
| `public/vinay-avatar-sm.jpg` | 6.8 KB (200x200) | referenced: `Nav.jsx:89`, `Contact.jsx:37` |
| `public/vinay-avatar-sm.webp` | 5.4 KB | referenced: `Nav.jsx:89` via `Picture.jsx:23` |
| `src/admin/stock/indices/indices.fixture.json` | 19.1 KB | referenced: `src/admin/stock/indices/Indices.test.js:4` (test only) |
| `src/admin/stock/trade/__fixtures__/retro-sample.json` | 69.3 KB | referenced: `src/admin/stock/trade/Retrospective.test.js:4` (test only) |

Link-preview images in `public/img/og/` (22 files, 1,545 KB in all, 1,582,386 bytes; each a 1200x630 PNG). Each is referenced by the `image:` field of
one entry of `PAGES` in `server/previews.js` and is generated by `scripts/og-images.js`:

| File | Size (KB) | Reference | File | Size (KB) | Reference |
|---|---|---|---|---|---|
| `access.png` | 68.2 | `previews.js:44` | `journal.png` | 66.3 | `previews.js:29` |
| `admins.png` | 66.6 | `previews.js:43` | `paper.png` | 73.8 | `previews.js:32` |
| `advisor.png` | 70.6 | `previews.js:27` | `positions.png` | 68.5 | `previews.js:28` |
| `ai-engine.png` | 69.5 | `previews.js:36` | `research.png` | 75.2 | `previews.js:30` |
| `ai-model.png` | 72.4 | `previews.js:40` | `screener.png` | 70.2 | `previews.js:31` |
| `analytics.png` | 67.8 | `previews.js:42` | `social.png` | 75.7 | `previews.js:39` |
| `calendar.png` | 69.5 | `previews.js:34` | `stock-report.png` | 68.6 | `previews.js:25` |
| `chart.png` | 71.2 | `previews.js:45` | `trade-analysis.png` | 72.4 | `previews.js:35` |
| `debrief.png` | 68.2 | `previews.js:33` | `tradeai.png` | 67.1 | `previews.js:38` |
| `desk.png` | 67.4 | `previews.js:26` | `drishtiai.png` | 74.3 | `previews.js:24` |
| `document.png` | 68.8 | `previews.js:37` | `google.png` | 73.0 | `previews.js:41` |

All 22 are referenced; there is no orphan preview image. I read only the first 45 lines of the `PAGES` table in `server/previews.js`; if later entries
(a Vinaypedia, Loans or Academy page, say) name an image that is not in this folder, that preview would 404 (suspected, not checked).

### 7.3 Audit 3 - privacy of the private area (`/vdesk`, and the older `/me`, `/avp`)

Search: `grep -nE "vdesk|/me\b|/avp|admin"` over each named public file and over every public-site source file.

| Place | Result |
|---|---|
| `public/robots.txt` | no occurrence (deliberate: a `Disallow` line would publish the address) |
| `public/sitemap.xml` | none |
| `public/index.html` | one comment mentions `/me`: "Open Sans is the private area's (/me)" at `index.html:45-46`. It is an HTML comment, which the production build strips (verified: `build/index.html` has no `/me)` and no `vdesk`). Stale name. |
| `public/_redirects`, `public/_headers`, `public/.htaccess`, `public/humans.txt`, `public/manifest.json` | none |
| Public-site source | **`src/admin/paths.js` is imported by the public entry.** `src/App.js:11` and `src/analytics/loadAnalytics.js:13` both `import { isAdminPath } from "../admin/paths"`, and that file defines `export const ADMIN_BASE = "/vdesk"` (`src/admin/paths.js:3`). Because it is a static import, the string `/vdesk` is inside the public main bundle: `build/static/js/main.aee095ce.js` contains `const r="/vdesk"` (verified by grep on the current build). Anyone who opens the public JavaScript can read the private address. Other occurrences: `src/analytics/loadAnalytics.test.js:57, 98-103` (test, not shipped) and the comment at `App.js:142`. No `/me` or `/avp` string exists in public source. |
| `build/index.html` (prerendered public page) | no `vdesk` occurrence (verified). |
| `build/admin.html` | no `vdesk` occurrence (verified): `prerender.js:119-130` removes the lines that carry the address. It carries `noindex, nofollow, noarchive, nosnippet, noimageindex` in a meta tag; the server also adds `X-Robots-Tag` and `no-store` on admin paths (`server/app.js:578-592`). |
| Other repository files that name the address | `deploy/stock-deploy.sh` (nginx rules and messages, lines 8, 135, 166-173, 182-194), `deploy/ecosystem.config.cjs:2`, `deploy/nginx.conf.example:13`, `BRAND.md:3` (says `/me`), `server/config.js:7`. These are not served (the build receives only `public/` and the bundle). |

Other privacy-relevant facts from this area:

- The private area's JavaScript chunks are ordinary static files under `/static/js/` (12 files in the current build, the largest 2.8 MB), served by
  `express.static` to anyone, without a sign-in (`server/app.js:2658-2662`). They are discoverable from the public main bundle's lazy import (`App.js:18`).
  The code is public, the data is not (the serving behaviour is verified; the content of the chunks is another reader's scope).
- The private pages' link-preview images live at guessable public paths `/img/og/<page>.png`, and their file names list the private page names
  (`access`, `admins`, `google`, `analytics`, `ai-model`, and so on). Link previews are written into the shell at request time even for signed-out visitors
  (`server/app.js:2702`), by design, so shared addresses preview in chat apps.
- `public/humans.txt:4-8` and the noscript block in `index.html:145-150` repeat the owner's published e-mail addresses (public by intent). A phone number and
  both addresses are also in the JSON-LD (`seo.js:153-154`, `186-190`) and in the assistant's answers.

### 7.4 (a) Dead or unused code, files, images, fonts, styles

- **Verified**: 13 root dependencies are never imported (table 7.1). About 120 MB of them sit in `node_modules` on this machine (`@mui` 92.8 MB, `drizzle-orm`
  15.4 MB, `@tanstack` 7.1 MB, `@emotion` 2.3 MB, `axios` 2.1 MB, `dompurify` 1.6 MB). `npm ci` on the server installs them on every package change
  (`stock-deploy.sh:651`), although the front end never bundles them.
- **Verified**: `public/logo/PanchmukhiHanuman_logo.png` (3.5 MB) and `public/drishti-32.png` have no reference; `humans.txt` has none either (convention).
- **Verified**: `motion.jsx` exports `ClipReveal` (`motion.jsx:120`) and `Tilt` (`:300`) with no importer (`grep -rn "ClipReveal\|Tilt" src` outside `motion.jsx`).
  `Assistant.jsx` exports `retrieve` (`:156`), but nothing imports it, and no test of the public components exists.
- **Verified**: unused data fields: `PROFILE.ribbon` (`profile.js:18`), `PROFILE.authorEmail` (`:29`), `AUTHOR.name` and `AUTHOR.nameRoman` (`author.js:11-12`),
  `SITE.twitter`, `SITE.shortName`, `SITE.tagline` (`seo.js:19-29`), `LANGUAGES[].level`. `Footer`'s `note` prop is never passed (`Footer.jsx:6, 12`; `Home.jsx:85`).
- **Verified**: CSS classes in `site.css` with no matching `className` in `src/pages`, `sections`, `components`, `App.js` or `src/admin`: `.portrait` and `.portrait__*`
  (`site.css:1485-1543`), `.whero*` and `.write-hero__*` (`:1174-1242`), `.hero__title--hi` (`:1075`), `.wipe` (`:415`), `.hi-d` (`:242`), `.mono` (`:247`), `.rule` (`:334`),
  `.title-xl`, `.title-md`, `.title-sm`, `.shell--narrow`, `.section--tight`, `.accent`, `.qband__q` (`:2388`), `.foot__hi` (live only if `note` is passed). There is also an empty
  media block (`:3197-3199`) and an empty "browser mock" comment (`:1845`). `.hero__sub` and `.hi` have a few string hits inside `src/admin` that are probably other class names (suspected).
- **Verified**: `html.no-js` (`index.css:10`) can never match: nothing in `src` or `public/index.html` adds a `no-js` class.
- **Verified**: the committed `public/sitemap.xml` is a stale copy of a generated file (lastmod 2026-10-19; the build regenerates it).
- **Verified**: the public `index.html` loads Open Sans (weights 300 to 700, with italics) on every public page, although only the private area uses it (`index.html:50`, comment `:45-46`).

### 7.5 (b) Duplicated logic

- The same facts live in several places: the cities and dates in `profile.js:113-139` (`JOURNEY`), `Assistant.jsx:62`, `seo.js:114-115` and `index.html:109-112`; contact data
  in `profile.js`, `author.js`, `index.html:75`, `humans.txt`, `seo.js:227` (the FAQ answer hard-codes the author e-mail instead of using `AUTHOR.connect.email`) and the noscript block.
  A change must be made in about five places.
- The hero portrait is rendered twice (`Hero.jsx:76-85` and `159-168`), with CSS hiding one; both are in the DOM and in the prerendered HTML.
- Two components are named `ScrollTop`: the route scroller (`App.js:30`) and the button (`components/site/ScrollTop.jsx`).
- Title, description, keywords and JSON-LD are written in `public/index.html:13-92` and again in `Seo.jsx` + `seo.js`; the prerender removes the first set (`prerender.js:96-104`).
- The private path string is in `src/admin/paths.js:3` and `server/config.js:7`, kept in step by a comment only (`paths.js:1-2`).
- The preview-image list: `server/previews.js` `PAGES` and the 22 PNGs must be kept in step by hand (`og-images.js:9-10`).

### 7.6 (c) Redundant or overlapping calls and polling

- Google Fonts is one request but asks for seven families, including Open Sans ranges the public site never uses (`index.html:50`).
- `loadAnalytics` calls `/api/public-config` on every public page load, and `/api` answers `no-store` (`server/app.js:578-592`). One small call; harmless.
- Three layers watch the same process: pm2, systemd and the cron watchdog (`stock-deploy.sh:219-222`), plus `server/heal.js` inside the app (another reader's scope). This is intentional
  (the 21 Nov 2026 502 loop), not a defect; the watchdog and `--doctor` probe two different URLs (`/api/live` and `/api/auth/status`).

### 7.7 (d) Correctness bugs and risks

- **Verified**: there is no hydration. `src/index.js:8-9` uses `createRoot().render`, so the prerendered DOM is discarded and rebuilt; the comment at `prerender.js:17` is wrong.
  Visitors see a flash (prerendered HTML, then the client render with the preloader on top); the prerender's value is only for crawlers.
- **Verified**: the prerendered `build/index.html` contains the `.pre` preloader overlay (a fixed full-screen layer) and two `<h1>` elements (the hero title and the noscript heading,
  `index.html:105`). A human with JavaScript disabled would have the overlay over the page (inferred; not tried).
- **Verified**: three different `theme-color` values: `#0D1014` (`index.html:6`, kept in `build/index.html`), `#f8f4ec` (`Home.jsx:53`, runtime), `#7a1f2b` (`manifest.json:161`).
- **Verified**: the years claim. `profile.js:13` counts calendar years since 2015, while the career started in September 2015 (`profile.js:5`); static texts hard-code "11+"
  (`index.html:14, 27, 111`). The two will disagree from 1 January 2027 (3.5).
- **Verified**: stale text. `stock-deploy.sh:232` says pm2 restarts above 600 MB, but the process file says 1 GB (`ecosystem.config.cjs:26`). `Assistant.jsx:4` promises a Gemini
  upgrade that does not exist. `BRAND.md:3,76,87,133,138` still say `/me`.
- **Verified**: `favicon-512.png` is 256x256 but declared 512x512 (`index.html:9`); `favicon.ico` holds two sizes but the manifest lists four (`manifest.json:9`).
- **Verified**: `server:install` is `npm install --prefix server` (`package.json:38`), not `npm ci`, so the server's installed versions can move within their semver ranges
  between deploys (the lock file is only restored afterwards, `stock-deploy.sh:657`). The site side uses `npm ci`.
- **Verified**: the swap `mv build build.old; mv build.next build` (`stock-deploy.sh:669-671`) is two steps; for a moment `build/` does not exist and the running server, which reads
  files from disk per request, could answer 404 or fall through (inferred; the gap is milliseconds).
- **Verified**: `prerender.js` requires server code (`:122-123`). If `server/previews.js` or `server/config.js` ever failed to load, `main()` would throw after `index.html` and the
  sitemap were written but before `admin.html`, and the build would still succeed ("skipped", `:259-263`). The deploy checks only `build.next/index.html` (`stock-deploy.sh:667`), so a
  missing `admin.html` would not stop it, and the server would then answer `/vdesk` with the public page (`server/app.js:2692`, `!fs.existsSync(adminFile)`).
- **Verified**: `og-images.js:23` hard-codes a Windows path under a user profile for ffmpeg; on any other machine it falls back to `ffmpeg` on the PATH.
- **Suspected**: justified body copy with `hyphens: none` (`site.css:3327-3346`) can make wide word gaps in narrow phone columns (visual, not tested).
- **Suspected**: the custom smooth scroll calls `preventDefault` on every wheel event and `scrollTo` every frame (`useSmoothScroll.js:92`, `57-59`); it can feel heavy on trackpads. Not measured.

### 7.8 (e) Performance risks

- **Verified**: the built `main` chunk is 499 KB and the largest lazy chunk is 2.85 MB (`build/static/js/771.*.chunk.js`, loaded only for the private area); 12 chunk files in all.
- **Verified**: `site.css` (71.5 KB, 3,437 lines) is imported statically by `App.js:14`, so it ships in the main CSS for the private area too. Public rules (global resets, `a { color: inherit }`,
  `h1..h5 { font-weight: 400 }`, `.btn`, `.chip`, `.pill`, `.section`, `.shell`, `.skip`, `:focus-visible`, a fixed full-screen `.grain` layer) therefore exist on `/vdesk` pages. The private
  area's own rules are written to win (`BRAND.md:133-136`); the effect on any one private page was not tested.
- **Verified**: `public/logo/PanchmukhiHanuman_logo.png` is 3.5 MB and is copied into every build although nothing references it.
- **Verified**: the home page runs many continuous animations: the marquee on every frame (`useAnimationFrame`, `Marquee.jsx:32`), cursor springs, the `SapCanvas` SVG animations and its 55 ms typing
  interval, `Kulhad` steam with `repeat: Infinity`, the grain overlay (`contain: strict`, `mix-blend-mode: multiply`) and several `backdrop-filter` surfaces. Nothing pauses them off screen except what
  CSS and framer-motion do themselves.
- **Verified**: Google Fonts is a render-blocking stylesheet (`index.html:49-52`) for seven families.
- **Verified**: `Hero` renders two copies of the portrait; the browser fetches only one because of `sizes`, but the DOM and the prerender carry both.
- The prerendered HTML is 74 KB (`build/index.html`), which is acceptable.

### 7.9 (f) Security concerns

- **Verified**: `robots.txt`, `_headers`, `_redirects` and `.htaccess` do not name the private area (good). The private address is nevertheless in the public main bundle (audit 3).
- **Verified**: the private area's code is downloadable without signing in (audit 3). If any chunk embeds a secret or an owner-specific constant not meant to be public, it is exposed. I did not
  search the chunks for that (other readers cover `src/admin`).
- **Verified**: `.gitignore` does not ignore a root `.env` or `.env.production`, only `.env.local`, `.env.development.local`, `.env.test.local`, `.env.production.local` (`.gitignore:15-18`), although
  CRA reads `.env` files. None is tracked today (`git ls-files` shows only `server/.env.example`). `server/.env` and `server/data/` are ignored (`.gitignore:29-31`).
- **Verified**: `REACT_APP_GEMINI_API_KEY` appears in `Assistant.jsx:4`. Any `REACT_APP_` variable is compiled into the public bundle, so if the described upgrade were ever built, the key would be
  public. It is a comment only today.
- **Verified**: security headers (`nosniff`, `Referrer-Policy`, `Permissions-Policy`, HSTS over HTTPS, COOP) come from Node (`server/app.js:549-558`). Under nginx option A the public static files are
  served by nginx, where the example adds none of them (`deploy/nginx.conf.example:20-33`), and `_headers` is a Netlify file (inferred for the live server; not checked there). `/vdesk` and `/api/` are
  proxied to Node and do get them.
- **Verified**: `stock-deploy --nginx-apply` uses `sudo` to write into `/etc/nginx` and edit the site's file with `sed -i`, with backup and restore on failure (`:362-442`). A normal deploy runs it
  automatically when the installed rules file lacks the `/vdesk/` block (`nginx_refresh`, `:190-196`).
- **Verified**: the `ServerAddress` page (`App.js:117-135`) tells any visitor that `stock-deploy --doctor` exists and that nginx is in use; harmless, but it names the stack.
- **Verified**: `Seo.jsx:74` writes `JSON.stringify(graph)` with `dangerouslySetInnerHTML`. The data are static constants, so there is no injection path today; a `</script>` inside a future string would
  end the tag because `JSON.stringify` does not escape `<`.
- **Verified**: the public site publishes a phone number and two e-mail addresses in HTML, JSON-LD, the noscript block, `humans.txt` and assistant answers. This is the owner's intent, but it also
  invites spam and impersonation.

### 7.10 (g) AI controls, buttons, model pickers and settings screens in this scope

- The public site has exactly one AI-looking control: the "Ask the assistant" form and its five suggestion chips (`Assistant.jsx:363-388`). It is a local keyword matcher that calls no model, spends no
  credit and has no model picker (verified, 3.4). Its header reads "portfolio-assistant · local" and "ready" (`Assistant.jsx:307-309`), which is accurate.
- No settings or configuration screen exists in the public site. The only configuration it reads is the analytics measurement ID, set in the private area and delivered through `/api/public-config`
  (`server/app.js:714`).
- `og-images.js` and `prerender.js` use no AI.

### 7.11 (h) Features of doubtful value to a trader

- The whole public personal site (portfolio, writer's page, assistant, preloader, custom cursor, grain, marquee) is unrelated to trading. It shares the repository, the host, the build and the
  CSS file with the trading application. Its value is as the owner's public profile. The cost is `site.css` weight and the `/vdesk` string in every public page load, and a build and deploy
  pipeline (including the prerender) that is shared with the trading product.
- The in-browser "assistant" imitates an AI with a 620 ms artificial delay and a typewriter (`Assistant.jsx:268-273`); a visitor may take it for a language model although it is a fixed set of 10 answers.
- `scripts/og-images.js` and the 22 preview PNGs serve link previews for a private, login-only area, yet the pictures are public. It is a convenience for sharing the address in chat apps, paid for by
  listing the private page names in a public folder.

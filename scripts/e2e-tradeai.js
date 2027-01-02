// TradeAI's chat in a real browser, end to end (2 January 2027): the built pages on the made-up trading day of server/perf/day.js, which
// talks to a simulator of Zerodha and to nobody else. It fails on any console error, unhandled rejection, server error, missing state,
// or broken layout on a phone, a tablet and a wide screen.
//
//   npm run build && node scripts/e2e-tradeai.js            BUILD_PATH=…  another folder of built pages; SHOTS=…  a folder for pictures
//
// Needs Playwright with Chromium (not a dependency of the site: CI installs it for this job).
const path = require("node:path");
const fs = require("node:fs");
const { chromium } = require("playwright");
const { bootDay } = require("../server/perf/day");

const buildDir = path.resolve(process.env.BUILD_PATH || path.join(__dirname, "..", "build"));
const shots = process.env.SHOTS || "";
const SIZES = [
  ["wide", 1440, 900],
  ["tablet", 820, 1100],
  ["phone", 390, 780],
];
const wrong = [];
let done = 0;
const check = (ok, what) => {
  done += 1;
  if (!ok) wrong.push(what);
  return ok;
};

/** What is wrong with the page's layout: wider than the screen, the question box out of sight, buttons of one row over one another. */
const LAYOUT = () => {
  const out = [];
  const W = window.innerWidth;
  const H = window.innerHeight;
  if (document.documentElement.scrollWidth > W + 1) out.push(`the page is ${document.documentElement.scrollWidth}px wide on a ${W}px screen`);
  const seen = (e) => {
    const s = getComputedStyle(e);
    const r = e.getBoundingClientRect();
    return s.visibility !== "hidden" && s.display !== "none" && r.width > 0 && r.height > 0;
  };
  const scrolls = (e) => {
    for (let p = e.parentElement; p; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth + 1) return true;
    return false;
  };
  const side = document.querySelector(".tai-app.is-side") && W < 1024 ? document.querySelector(".tai-side") : null;
  for (const e of document.querySelectorAll(".tai-app :is(button, p, h1, h2, h3, h4, h5, dt, dd, td, a, input, textarea, select)")) {
    if (!seen(e) || scrolls(e) || (side && !side.contains(e))) continue;
    const r = e.getBoundingClientRect();
    if (r.right > W + 1 || r.left < -1) out.push(`"${(e.textContent || e.getAttribute("aria-label") || e.tagName).trim().slice(0, 40)}" runs off the side (${Math.round(r.left)}–${Math.round(r.right)} of ${W})`);
  }
  const box = document.querySelector(".tai-comp");
  if (box && seen(box) && !side) {
    const r = box.getBoundingClientRect();
    if (r.bottom > H + 1 || r.top < 0) out.push("the question box is out of sight");
    const kids = [...box.querySelectorAll(".tai-comp__row > *")].filter(seen).map((e) => e.getBoundingClientRect());
    for (let i = 0; i < kids.length; i += 1)
      for (let j = i + 1; j < kids.length; j += 1) if (Math.min(kids[i].right, kids[j].right) - Math.max(kids[i].left, kids[j].left) > 2 && Math.min(kids[i].bottom, kids[j].bottom) - Math.max(kids[i].top, kids[j].top) > 2) out.push("two controls of the question box overlap");
  }
  return [...new Set(out)].slice(0, 6);
};

async function visit({ browser, day, jar, size: [name, width, height], theme }) {
  const tag = `${name} ${theme}`;
  const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce", hasTouch: width < 1024 });
  await ctx.addCookies(jar);
  const p = await ctx.newPage();
  p.setDefaultTimeout(8000);
  let expected = null; // while a failure is staged, its own console line is not a fault
  p.on("console", (m) => m.type() === "error" && !(expected && expected.test(m.text())) && wrong.push(`${tag}: console error: ${m.text().slice(0, 200)}`));
  p.on("pageerror", (e) => wrong.push(`${tag}: unhandled: ${String(e).slice(0, 200)}`));
  p.on("response", (r) => r.status() >= 500 && !expected && wrong.push(`${tag}: ${r.status()} from ${new URL(r.url()).pathname}`));
  const box = p.locator(".tai-comp textarea");
  const snap = (as) => (shots ? p.screenshot({ path: path.join(shots, `${name}-${theme}-${as}.png`) }) : null);
  const layout = async (where) => {
    for (const x of await p.evaluate(LAYOUT)) wrong.push(`${tag}, ${where}: ${x}`);
    done += 1;
  };
  const shown = async (sel, what) => check(await p.locator(sel).first().waitFor({ timeout: 8000 }).then(() => true, () => false), `${tag}: ${what} is missing`);
  const ask = async (words) => {
    const n = await p.locator(".tai-msg--ai").count();
    await box.fill(words);
    await box.press("Enter");
    // "Reading your question" is a message too, but no answer: it was taken for one when the button to stop came a moment later (2 Jan 2027)
    const ok = await p.waitForFunction((k) => document.querySelectorAll(".tai-msg--ai:not(.is-working)").length > k && !document.querySelector(".tai-send.is-stop"), n, { timeout: 15000 }).then(() => true, () => false);
    check(ok, `${tag}: no answer to "${words}"`);
    return p.locator(".tai-msg--ai").last();
  };
  const openSide = async () => {
    if (!(await p.locator(".tai-app.is-side").count())) await p.getByRole("button", width < 1024 ? { name: "Chats", exact: true } : { name: "Show the chats" }).click();
    await p.waitForSelector(".tai-app.is-side .tai-groups");
  };

  day.setTime("10:30");
  await p.goto(`http://127.0.0.1:${day.port}/vdesk/tradeai`, { waitUntil: "domcontentloaded" });

  // ---- empty: the greeting, suggested prompts, the state of AI and Trading
  await shown(".tai-welcome h1", "the greeting of an empty chat");
  await shown(".tai-sugg__list:not(.is-loading) button", "a suggested prompt");
  await shown(".tai-state", "the line that says AI is OFF");
  check(/AI is OFF/.test((await p.locator(".tai-state").first().textContent().catch(() => "")) || ""), `${tag}: AI OFF is not said in words`);
  check(/Trading OFF/i.test((await p.locator(".tai-tpill").first().innerText().catch(() => "")) || ""), `${tag}: Trading OFF is not shown`);
  await layout("empty chat");
  await snap("empty");

  // ---- loading: a line while the answer is on its way
  await p.route("**/api/admin/tradeai/ask", async (r) => {
    await new Promise((ok) => setTimeout(ok, 700));
    await r.continue();
  });
  await box.fill("How is the market?");
  await box.press("Enter");
  await shown(".tai-shimmer", "the line shown while an answer is being written");
  await p.waitForFunction(() => document.querySelector(".tai-facts"), null, { timeout: 15000 }).catch(() => {});
  await p.unroute("**/api/admin/tradeai/ask");
  await shown(".tai-facts dd", "the figures of an answer");
  check(/From DrishtiAI data/.test((await p.locator(".tai-from").last().textContent().catch(() => "")) || ""), `${tag}: an answer does not say where it came from`);

  // ---- rich results
  await ask("Top gainers");
  await shown(".tai-table td", "a table in an answer");
  await ask("SBIN price, levels and forecast");
  await layout("an answer");
  await snap("answer");
  const hi = await ask("बाज़ार कैसा है?");
  // the words are written out letter by letter, a moment after the answer stands
  let hindi = (await hi.innerText()) || "";
  for (let i = 0; i < 20 && !/[\u0900-\u097f]/.test(hindi); i += 1) {
    await p.waitForTimeout(150);
    hindi = (await hi.innerText()) || "";
  }
  check(/[\u0900-\u097f]/.test(hindi), `${tag}: a question in Hindi was not answered in Hindi`);
  await ask("What can you do?");
  await shown(".tai-can button", "the list of what can be asked");
  await layout("the help answer");
  await snap("help");

  // ---- a change: its card shows old and new; cancelled, then confirmed
  await ask("My usual quantity is 50");
  await shown(".tai-card.is-open", "the card of a change");
  await layout("a confirmation card");
  await snap("card");
  await p.locator(".tai-card.is-open button", { hasText: "Cancel" }).click();
  await shown(".tai-card__end", "the end of a cancelled card");
  await ask("My usual quantity is 25");
  await p.locator(".tai-card.is-open button", { hasText: "Confirm" }).click();
  await shown(".tai-card__end.is-done", "the end of a confirmed card");

  // ---- a typed order gets the order desk's card, and nothing reaches the broker
  const sent = day.orders.length;
  await ask("buy 5 SBIN at market");
  await shown(".tai-msg--desk", "the order desk's answer to a typed order");
  await layout("an order's card");
  await snap("order");
  check(day.orders.length === sent, `${tag}: an order reached the broker without a press`);

  // ---- an error, then offline
  expected = /Failed to load resource|ERR_/;
  await p.route("**/api/admin/tradeai/ask", (r) => r.fulfill({ status: 500, contentType: "application/json", body: '{"error":"Something went wrong."}' }));
  await box.fill("Top losers");
  await box.press("Enter");
  await shown('.tai-err, [role="alert"]', "a message when the server fails");
  await p.unroute("**/api/admin/tradeai/ask");
  await ctx.setOffline(true);
  await shown(".tai-state.is-off", "the line that says you are offline");
  await layout("offline");
  await snap("offline");
  await ctx.setOffline(false);
  await p.waitForSelector(".tai-state.is-off", { state: "detached", timeout: 5000 }).catch(() => wrong.push(`${tag}: still "offline" after the connection came back`));
  expected = null;

  // ---- the sidebar: every group opens, and a line of it is words in the chat
  await openSide();
  const groups = p.locator(".tai-groups .tai-grp__h");
  const count = await groups.count();
  check(count >= 9, `${tag}: the sidebar has ${count} groups`);
  check((await p.locator(".tai-grp.is-open").count()) === 0, `${tag}: the sidebar's groups are not folded at first`);
  for (let i = 0; i < count; i += 1) {
    await groups.nth(i).click();
    const body = p.locator(".tai-groups > .tai-grp").nth(i).locator(".tai-grp__b");
    await body.locator(":is(button, a, p, form)").first().waitFor({ timeout: 6000 }).catch(() => wrong.push(`${tag}: group ${i + 1} of the sidebar opens empty`));
    if (i === 0 || i === count - 3) await snap(`side-${i}`);
  }
  await p.waitForTimeout(300);
  await layout("the sidebar");
  await p.getByRole("button", { name: "Command list" }).click();
  await shown(".tai-panel .tai-lib button", "the command list");
  await layout("the command list");
  await snap("commands");
  await openSide();
  await p.locator(".tai-line", { hasText: "India VIX" }).click();
  await p.waitForFunction(() => [...document.querySelectorAll(".tai-q")].some((q) => /India VIX/.test(q.textContent)), null, { timeout: 8000 }).catch(() => wrong.push(`${tag}: a line of the sidebar did not reach the chat`));

  // ---- market closed
  day.setTime("17:30");
  await p.reload({ waitUntil: "domcontentloaded" });
  await p.waitForSelector(".tai-comp textarea");
  // the chat in the address opens again first: counted before it is back, its old answers were taken for the new one
  check(await p.waitForSelector(".tai-msg--ai", { timeout: 8000 }).then(() => true, () => false), `${tag}: the chat did not come back after a reload`);
  const closed = await ask("Is the market open?");
  let said = (await closed.innerText()) || "";
  for (let i = 0; i < 20 && !/clos/i.test(said); i += 1) {
    await p.waitForTimeout(150); // the words are written out a moment after the answer stands
    said = (await closed.innerText()) || "";
  }
  check(/clos/i.test(said), `${tag}: a closed market is not said: ${said.replace(/\s+/g, " ").slice(0, 120)}`);
  await layout("market closed");
  await snap("closed");
  await ctx.close();
}

(async () => {
  if (!fs.existsSync(path.join(buildDir, "index.html"))) throw new Error(`No built pages in ${buildDir}: run "npm run build" first.`);
  if (shots) fs.mkdirSync(shots, { recursive: true });
  const t0 = Date.now();
  const browser = await chromium.launch();
  const only = process.env.ONLY || "";
  for (const theme of ["dark", "light"])
    for (const size of theme === "dark" ? SIZES : [SIZES[0], SIZES[2]]) {
      if (only && !`${size[0]}-${theme}`.includes(only)) continue;
      const day = await bootDay({ extra: { buildDir } });
      try {
        const jar = String(day.admin).split(/;\s*/).filter(Boolean).map((c) => ({ name: c.slice(0, c.indexOf("=")), value: c.slice(c.indexOf("=") + 1), domain: "127.0.0.1", path: "/" }));
        await day.req("PUT", "/api/admin/prefs", { cookie: day.admin, body: { theme } });
        await visit({ browser, day, jar, size, theme });
      } catch (e) {
        wrong.push(`${size[0]} ${theme}: stopped: ${String((e && e.message) || e).split("\n").filter((x) => !/scroll|waiting for el|is visible/.test(x)).slice(0, 8).join(" ").slice(0, 900)} ${(String(e.stack).match(/e2e-tradeai\.js:\d+/) || [""])[0]}`);
      } finally {
        await day.close();
      }
    }
  await browser.close();
  console.log(`${done} checks, ${wrong.length} wrong, ${Math.round((Date.now() - t0) / 1000)} s`);
  for (const x of wrong) console.log(`  ${x}`);
  process.exit(wrong.length ? 1 : 0);
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});

// The news hub in a real browser (2 January 2027): the built pages on the made-up day of server/perf/day.js, with the made-up sources of
// server/perf/newsday.js, one of them down, one hanging and one sending rubbish. Nothing outside this computer is asked.
//
//   npm run build && node scripts/e2e-news.js            BUILD_PATH=…  another folder of built pages; SHOTS=…  a folder for pictures
const path = require("node:path");
const fs = require("node:fs");
const { chromium } = require("playwright");
const { bootDay } = require("../server/perf/day");
const { newsFetch } = require("../server/perf/newsday");

const buildDir = path.resolve(process.env.BUILD_PATH || path.join(__dirname, "..", "build"));
const shots = process.env.SHOTS || "";
const wrong = [];
let done = 0;
const check = (ok, what) => {
  done += 1;
  if (!ok) wrong.push(what);
};
const WIDE = () => {
  const W = window.innerWidth;
  const out = document.documentElement.scrollWidth > W + 1 ? [`the page is ${document.documentElement.scrollWidth}px wide on a ${W}px screen`] : [];
  for (const e of document.querySelectorAll(".soc-feed :is(button, a, select, input, p, b, span)")) {
    const r = e.getBoundingClientRect();
    if (r.width > 0 && r.right > W + 1) out.push(`"${(e.textContent || e.tagName).trim().slice(0, 40)}" runs off the side`);
  }
  return out.slice(0, 5);
};

async function visit({ browser, day, wire, jar, size: [name, width, height], theme }) {
  const tag = `${name} ${theme}`;
  const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce", hasTouch: width < 1024 });
  await ctx.addCookies(jar);
  const p = await ctx.newPage();
  p.setDefaultTimeout(8000);
  let quiet = false; // while a refusal is staged, its own console line is not a fault
  p.on("console", (m) => m.type() === "error" && !quiet && wrong.push(`${tag}: console error: ${m.text().slice(0, 200)}`));
  p.on("pageerror", (e) => wrong.push(`${tag}: unhandled: ${String(e).slice(0, 200)}`));
  p.on("response", (r) => r.status() >= 500 && wrong.push(`${tag}: ${r.status()} from ${new URL(r.url()).pathname}`));
  const snap = (what) => shots && p.screenshot({ path: path.join(shots, `news-${name}-${theme}-${what}.png`) });
  const layout = async (where) => {
    done += 1;
    for (const x of await p.evaluate(WIDE)) wrong.push(`${tag}, ${where}: ${x}`);
  };
  const titles = () => p.$$eval(".soc-item__title", (l) => l.map((e) => e.textContent));
  const row = (t) => p.locator(".soc-item", { hasText: t });
  const until = (fn, arg, what) => p.waitForFunction(fn, arg, { timeout: 6000 }).then(() => check(true), () => check(false, `${tag}: ${what}`));
  const count = (n, what) => until((k) => document.querySelectorAll(".soc-item").length === k, n, what);
  const filters = async () => {
    const b = p.getByRole("button", { name: /^Filters/ });
    if ((await b.isVisible()) && (await b.getAttribute("aria-expanded")) === "false") await b.click();
  };

  await p.goto(`http://127.0.0.1:${day.port}/vdesk/social`, { waitUntil: "domcontentloaded" });
  await p.waitForSelector(".soc-item");
  const all = await titles();
  check(all.length >= 10, `${tag}: only ${all.length} headlines`);
  check((await row("SBI Q3 net profit").count()) === 1, `${tag}: a story told by two papers is not one row`);
  check(/\+1 more/.test(await row("SBI Q3 net profit").textContent()), `${tag}: the second paper is not said`);
  check(/10:\d\d\s?am/i.test(await row("Infosys bags").textContent()), `${tag}: the time is not India's`);
  check((await row("Infosys bags").getByRole("link", { name: /^Open link/ }).getAttribute("href")) === "https://economictimes.example/infy-order", `${tag}: the Open button does not lead to the source`);
  await layout("the feed");
  await snap("feed");
  if (width < 1081) {
    await p.locator(".soc-feed").scrollIntoViewIfNeeded();
    await p.evaluate(() => document.querySelector(".soc-feed").scrollIntoView());
    await snap("feed-list");
  }

  // ---- the filters, each asked of the server
  await filters();
  await p.getByLabel("Category").selectOption("management");
  await count(1, "the category filter does not leave one headline");
  await layout("the filters");
  await snap("filtered");
  await p.getByRole("button", { name: /^Clear 1 filter/ }).click();
  await p.getByLabel("Language").selectOption("hi");
  await until(() => document.querySelectorAll(".soc-item").length > 0 && [...document.querySelectorAll(".soc-item__title")].every((e) => /[\u0900-\u097f]/.test(e.textContent)), null, "the language filter lets English through");
  await p.getByRole("button", { name: /^Clear 1 filter/ }).click();
  await p.getByLabel("Search the feed").fill("infosys");
  await count(1, "the search does not leave one headline");
  await p.getByLabel("Search the feed").fill("");
  await until((n) => document.querySelectorAll(".soc-item").length === n, all.length, "clearing the filters does not bring the feed back");

  // ---- unread, saved, muted: kept on the server
  await row("Infosys bags").getByRole("button", { name: "Save" }).click();
  await p.getByRole("button", { name: "Mark all read" }).click();
  await until(() => !document.querySelector(".soc-item.is-unread"), null, "Mark all read leaves unread ones");
  await p.waitForTimeout(300);
  await p.reload({ waitUntil: "domcontentloaded" });
  await p.waitForSelector(".soc-item");
  check((await p.locator(".soc-item.is-unread").count()) === 0, `${tag}: what was read is unread again after a reload`);
  await filters();
  await p.getByLabel("Read or saved").selectOption("saved");
  await count(1, "the saved headline is not alone under Saved");
  await p.getByRole("button", { name: /^Clear 1 filter/ }).click();
  await until((n) => document.querySelectorAll(".soc-item").length === n, all.length, "the feed does not come back after Saved");
  await row("TCS appoints").getByRole("button", { name: "More about this headline" }).click();
  await row("TCS appoints").getByRole("button", { name: /^Mute/ }).click();
  await until(() => ![...document.querySelectorAll(".soc-item__title")].some((e) => /TCS appoints/.test(e.textContent)), null, "a muted source still shows");
  await p.getByRole("button", { name: /^Show NDTV Profit/ }).click();
  await until(() => [...document.querySelectorAll(".soc-item__title")].some((e) => /TCS appoints/.test(e.textContent)), null, "a source let in again does not come back");

  // ---- the AI is off: its button says so in words, and everything else works
  quiet = true;
  if ((await row("SBI Q3").getByRole("button", { name: "More about this headline" }).getAttribute("aria-expanded")) === "false") await row("SBI Q3").getByRole("button", { name: "More about this headline" }).click();
  await row("SBI Q3").getByRole("button", { name: /\(AI\)$/ }).click();
  await row("SBI Q3").locator(".soc-item__more .soc-bad").waitFor();
  await snap("more");
  quiet = false;

  // ---- several links in tabs
  await ctx.route(/\.example\//, (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<p>article</p>" }));
  await row("SBI Q3").getByRole("checkbox").check();
  await row("Infosys bags").getByRole("checkbox").check();
  await p.getByRole("button", { name: "Open selected (2)" }).click();
  await p.waitForTimeout(500);
  check(ctx.pages().length === 3, `${tag}: ${ctx.pages().length - 1} tabs opened for two links`);
  for (const x of ctx.pages()) if (x !== p) await x.close();

  // ---- a new headline comes by itself, pushed: measured from the source's answer to the row on the screen
  const t = `ITC board approves interim dividend for ${name} ${theme}`;
  const due = day.made.market.social.settings().sources.find((x) => /Mint · Companies/.test(x.label));
  wire.more.push(["livemint.com/rss/companies", [0, t, "", `https://mint.example/${name}-${theme}`]]);
  day.made.market.social.updateSource(due.id, { enabled: true });
  const t0 = Date.now();
  const seen = p.waitForFunction((x) => [...document.querySelectorAll(".soc-item__title")].some((e) => e.textContent === x), t, { polling: 20, timeout: 6000 });
  await day.made.market.social.poll();
  await seen.catch(() => wrong.push(`${tag}: a new headline did not come by itself`));
  const ms = Date.now() - t0;
  check(ms < 2000, `${tag}: a new headline took ${ms} ms to reach the screen`);
  check((await row(t).getAttribute("class")).includes("is-unread"), `${tag}: a new headline is not marked unread`);

  // ---- the sources' health
  await p.locator(".soc-health summary").click();
  const health = await p.locator(".soc-health").innerText();
  check(/Financial Express[\s\S]{0,60}(failing|resting)/.test(health) && /SEBI\s*\n?working/.test(health), `${tag}: the health panel does not tell a source that is down from one that works`);
  await p.locator(".soc-health").scrollIntoViewIfNeeded();
  await layout("the health panel");
  await snap("health");
  await ctx.close();
  return ms;
}

(async () => {
  if (!fs.existsSync(path.join(buildDir, "index.html"))) throw new Error(`No built pages in ${buildDir}: run "npm run build" first.`);
  if (shots) fs.mkdirSync(shots, { recursive: true });
  const t0 = Date.now();
  const browser = await chromium.launch();
  const took = [];
  for (const [size, theme] of [[["wide", 1440, 900], "dark"], [["tablet", 820, 1100], "light"], [["phone", 390, 780], "dark"]]) {
    if (process.env.ONLY && !`${size[0]}-${theme}`.includes(process.env.ONLY)) continue;
    let now = () => Date.parse("2026-12-07T05:00:00Z");
    const wire = newsFetch(() => now(), { hangMs: 300 });
    const day = await bootDay({ extra: { buildDir, socialFetch: wire.fetch } });
    try {
      day.setTime("10:30");
      now = () => day.clock.t;
      day.made.market.social.startHub();
      await day.made.market.social.poll();
      const jar = String(day.admin).split(/;\s*/).filter(Boolean).map((c) => ({ name: c.slice(0, c.indexOf("=")), value: c.slice(c.indexOf("=") + 1), domain: "127.0.0.1", path: "/" }));
      await day.req("PUT", "/api/admin/prefs", { cookie: day.admin, body: { theme } });
      took.push(await visit({ browser, day, wire, jar, size, theme }));
    } catch (e) {
      wrong.push(`${size[0]} ${theme}: stopped: ${String((e && e.message) || e).split("\n").slice(0, 6).join(" ").slice(0, 700)} ${(String((e && e.stack) || "").match(/e2e-news\.js:\d+/g) || []).join(" ")}`);
    } finally {
      await day.close();
    }
  }
  await browser.close();
  console.log(`${done} checks, ${wrong.length} wrong, ${Math.round((Date.now() - t0) / 1000)} s; a new headline on the screen after ${took.join(", ")} ms`);
  for (const x of wrong) console.log(`  ${x}`);
  process.exit(wrong.length ? 1 : 0);
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});

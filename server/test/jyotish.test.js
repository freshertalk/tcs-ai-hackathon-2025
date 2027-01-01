"use strict";
// The Kundali's arithmetic against programs that are not ours: the Swiss Ephemeris for the sky, another Jyotish program for
// vargas, ashtakavarga, panchang and arudhas, B. V. Raman's printed example for shadbala. The births are random moments.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const A = require("../jyotish/astro");
const V = require("../jyotish/varga");
const T = require("../jyotish/tables");
const D = require("../jyotish/dasha");
const { buildChart, arudha } = require("../jyotish/chart");
const { searchPlaces, skeleton, latin } = require("../jyotish/places");
const REF = require("./jyotish-ref.json");
const { surely } = require("./helpers/surely");

const NOW = Date.parse("2026-12-29T15:00:00Z");
const gap = (/** @type {number} */ a, /** @type {number} */ b) => Math.abs(((a - b + 540) % 360) - 180) * 3600;
const BIRTH = { name: "परीक्षण", gender: "पुरुष", ymd: [1987, 8, 14], time: "06:20", place: { name: "वाराणसी, उत्तर प्रदेश", lat: 25.3167, lon: 83.0104, zone: "Asia/Kolkata" } };

test("the sky: every graha, the ascendant and the ayanamsa agree with the Swiss Ephemeris to within half a minute of arc", () => {
  for (const r of REF.swiss) {
    const p = A.positions(r.ms);
    for (const [id, [lon, back]] of Object.entries(r.p)) {
      assert.ok(gap(p[id].lon, lon) < 30, `${id} at ${r.ms}: ${gap(p[id].lon, lon).toFixed(1)} arcseconds`);
      assert.equal(p[id].retro, Boolean(back), `${id} at ${r.ms}: direction`);
    }
    assert.ok(gap(p.ke.lon, p.ra.lon + 180) < 1);
    const g = A.angles(r.ms, r.lat, r.lon);
    assert.ok(gap(g.asc, r.asc) < 5 && gap(g.mc, r.mc) < 5, `ascendant at ${r.ms}`);
    assert.ok(gap(A.ayanamsa(A.timeOf(r.ms)), r.ay) < 2);
  }
});

test("clocks: India's own past offsets are used, not today's for every year", () => {
  const at = (/** @type {number} */ year, /** @type {number} */ month, /** @type {number} */ day) => A.utcOf({ year, month, day, hour: 12, minute: 0 }, "Asia/Kolkata").offset;
  assert.equal(at(1990, 1, 1), 330);
  assert.equal(at(1943, 6, 1), 390, "war time: an hour ahead");
  assert.equal(A.utcOf({ year: 1985, month: 7, day: 1, hour: 12, minute: 0 }, "Asia/Kathmandu").offset, 330, "Nepal kept Indian time until 1986");
  assert.equal(A.validZone("Asia/Kolkata"), true);
  assert.equal(A.validZone("Mars/Olympus"), false);
});

test("vargas, ashtakavarga, arudhas and the panchang agree with a second program", () => {
  const TITHI = [...T.TITHIS, "पूर्णिमा", ...T.TITHIS, "अमावस्या"];
  for (const r of REF.second) {
    const [y, m, d, hh, mm] = r.at;
    const c = buildChart({ ...BIRTH, ymd: [y, m, d], time: `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`, place: { ...BIRTH.place, lat: r.lat, lon: r.lon } }, NOW);
    const say = r.at.join("-");
    const signs = Object.fromEntries(c.planets.map((p) => [p.id, p.sign]));
    for (const [n, at] of Object.entries(r.v)) {
      for (const [id, s] of Object.entries(at)) {
        const lon = id === "as" ? c.lagna.lon : surely(c.planets.find((p) => p.id === id)).lon;
        // a graha within a few arcseconds of a part's edge may fall either side of it
        const near = Math.min(...[-1, 1].map((k) => (V.vargaSign(Number(n), lon + k * 0.012) === s ? 0 : 1))) === 0;
        assert.ok(V.vargaSign(Number(n), lon) === s || near || ["ra", "ke"].includes(id), `${say} D${n} ${id}`);
      }
    }
    assert.deepEqual(c.ashtakavarga.total, r.sav, `${say} ashtakavarga`);
    assert.equal(c.ashtakavarga.total.reduce((a, b) => a + b, 0), 337);
    const p = Object.fromEntries(c.panchang);
    assert.equal(p["तिथि"], TITHI[r.tithi - 1], say);
    assert.equal(p["नक्षत्र"], `${T.NAKSHATRAS[r.nak[0] - 1]}, चरण ${r.nak[1]}`, say);
    assert.equal(p["योग"], T.YOGAS[r.yog - 1], say);
    assert.equal(p["करण"], r.kar === 1 ? "किंस्तुघ्न" : r.kar >= 58 ? ["शकुनि", "चतुष्पद", "नाग"][r.kar - 58] : T.KARANAS[(r.kar - 2) % 7], say);
    assert.equal(p["मास"].startsWith("अधिक"), r.masa[1], say);
    const amanta = (/अमांत ([^)]+)/.exec(p["मास"]) || [0, p["मास"].replace("अधिक ", "")])[1];
    assert.equal(amanta, T.MONTHS[/** @type {number} */ (r.masa[0]) - 1], say);
    // that program gives Scorpio and Aquarius a second lord (Ketu, Rahu); this page keeps to one lord a sign
    for (let h = 1; h <= 12; h += 1) if (![8, 11].includes(((c.lagna.sign - 1 + h - 1) % 12) + 1)) assert.equal(arudha(h, c.lagna.sign, signs), r.ar[h - 1], `${say} arudha ${h}`);
  }
});

test("shadbala follows B. V. Raman's printed example (16 October 1918), part by part", () => {
  const dg = (/** @type {number} */ d, /** @type {number} */ m, /** @type {number} */ s) => d + m / 60 + s / 3600;
  const lons = { su: dg(180, 53, 55), mo: dg(311, 17, 19), ma: dg(229, 30, 34), me: dg(181, 31, 34), ju: dg(84, 0, 49), ve: dg(171, 9, 56), sa: dg(124, 22, 41) };
  const ms = Date.UTC(1918, 9, 16, 14, 22, 16) - 5.5 * 3600000;
  const [lat, lon] = [13, 77 + 35 / 60];
  const t = A.timeOf(ms);
  const shift = lons.su - A.longitude("su", t); // his own ayanamsa
  const g = A.angles(ms, lat, lon);
  const rise = A.sunEvent(ms - 0.5 * A.DAY, lat, lon, true);
  const set = A.sunEvent(surely(rise) + 60000, lat, lon, false);
  const s = V.shadbala({ lons, signs: Object.fromEntries(Object.entries(lons).map(([k, v]) => [k, V.signOf(v)])), lagnaLon: g.asc + shift, mc: g.mc + shift, day: true, dayPart: (ms - surely(rise)) / (surely(set) - surely(rise)), nightPart: 0, noonGap: Math.abs(ms - (surely(rise) + surely(set)) / 2) / 3600000, vara: "me", hora: "mo", year: "sa", month: "me", T: t.tt / 36525, ayan: A.ayanamsa(t) - shift });
  const book = { sthana: [198, 126.5, 172.06, 279.5, 157.58, 178.2, 177.3], kaala: [102.98, 202.04, 30.06, 192.79, 211.18, 115.53, 116.97], drik: [15.86, -21.73, 0.95, 15.64, -16.04, 18.47, 7.21], rupa: [7.07, 6.5, 5.1, 8.95, 7.23, 6.27, 6.49] };
  T.SEVEN.forEach((id, i) => {
    assert.ok(Math.abs(s[id].sthana - book.sthana[i]) < 0.3, `${id} sthana`);
    assert.ok(Math.abs(s[id].kaala - book.kaala[i]) < 1, `${id} kaala`);
    assert.ok(Math.abs(s[id].drik - book.drik[i]) < 0.3, `${id} drik`);
    assert.ok(Math.abs(s[id].rupa - book.rupa[i]) < 0.16, `${id} rupas ${s[id].rupa}`); // his dig bala for Mars is printed above its own maximum of 60
  });
});

test("the whole chart: what the page draws is there, agrees with itself, and names the day it was made for", () => {
  const c = buildChart(BIRTH, NOW);
  assert.deepEqual([c.lagna.sign, c.planets.length, c.houses.length, surely(c.vargas).rows.length, c.charts.length], [5, 9, 12, 16, 6]);
  const p = Object.fromEntries(c.panchang);
  assert.deepEqual([p["वार"], p["तिथि"], p["पक्ष"], p["विक्रम / शक संवत"]], ["शुक्रवार", "षष्ठी", "कृष्ण", "2044 / 1909"]);
  for (const g of c.planets) assert.equal(g.house, ((g.sign - c.lagna.sign + 12) % 12) + 1);
  assert.equal(surely(c.summary.find((s) => s.k === "अभी की दशा")).v, "चंद्र–शनि");
  assert.equal(c.sadesati.rows.filter((r) => r[2] === "चल रही है").length, 1);
  // transits are in order, inside their sign, and the running ones began before today
  assert.ok(c.gochar.rows.length >= 8 && c.gochar.rows.every((r) => r.spans.every(([a, b]) => a < b)));
  assert.ok(surely(c.areas).every((a) => a.value >= 0 && a.value <= 100));
  // a gem is only ever "auspicious" for a lord of the first, fifth or ninth
  const good = (c.favourable.find(([k]) => k === "शुभ ग्रह") || [])[1].split(", ");
  for (const r of c.remedies) assert.ok(/शुभ है/.test(r.ratna) ? good.includes(r.planet) : /न पहनें|परामर्श/.test(r.ratna), r.planet);
  // Hindi throughout: no English word reaches the page
  const { source, birth, ...shown } = c;
  assert.ok(!/undefined|NaN/.test(JSON.stringify(c)));
  const said = [...shown.yogas.map((y) => [y.name, y.basis, y.effect, y.strength]), ...shown.doshas.map((d) => [d.name, d.status, d.basis, d.detail, d.remedy]), ...shown.summary.map(Object.values), ...shown.cautions.map(Object.values), shown.favourable, ...shown.remedies.map(({ id, ...r }) => Object.values(r)), birth.rows, source.note];
  assert.deepEqual(said.flat(3).join(" ").match(/[A-Za-z]{2,}/g), null);
});

test("without a birth time nothing that needs one is claimed", () => {
  const c = buildChart({ ...BIRTH, timeKnown: false, time: "" }, NOW);
  assert.equal(c.lagna.sign, surely(c.planets.find((p) => p.id === "mo")).sign, "the Moon's sign stands in for the ascendant");
  assert.deepEqual([c.vargas, c.shadbala, c.areas, c.karakas], [undefined, undefined, undefined, undefined]);
  assert.ok(c.cautions.some((x) => /समय ज्ञात नहीं/.test(x.title)));
  assert.ok(c.planets.every((p) => p.chalit === undefined));
});

test("near an edge of the ascendant the page says by how many minutes it would change", () => {
  let near = null;
  for (let m = 0; m < 180 && !near; m += 3) {
    const c = buildChart({ ...BIRTH, time: `${String(6 + Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}` }, NOW);
    near = c.cautions.find((x) => x.title === "लग्न की सीमा के पास") || null;
  }
  assert.match(surely(near).text, /केवल \d+ मिनट/);
});

test("the dasha is the page's own: the same dates on the server and in the browser", () => {
  const src = fs.readFileSync(path.join(__dirname, "../../src/admin/kundali/jyotish.js"), "utf8").replace(/^export /gm, "");
  const page = new Function(`${src}; return { mahadashas, antardashas, pratyantars, runningOn };`)();
  for (const [lon, birth] of [[42.5, [1985, 3, 14]], [350.02, [1987, 8, 14]], [0.01, [2010, 2, 28]], [199.99, [1961, 12, 31]]]) {
    const d = D.startOf(/** @type {any} */ (lon), /** @type {any} */ (birth));
    const strip = (/** @type {any[]} */ rows) => rows.map((/** @type {{ lord: any; from: any; to: any; }} */ r) => [r.lord, r.from, r.to]);
    assert.deepEqual(strip(D.mahadashas(d)), strip(page.mahadashas(d)));
    const [a, b] = [D.antardashas(D.mahadashas(d)[3]), page.antardashas(page.mahadashas(d)[3])];
    assert.deepEqual(strip(a), strip(b));
    assert.deepEqual(strip(D.pratyantars(a[4])), strip(page.pratyantars(b[4])));
    const day = [2026, 12, 29];
    assert.deepEqual([surely(D.runningOn(d, day).maha).lord, surely(D.runningOn(d, day).antar).lord], [page.runningOn(d, day).maha.lord, page.runningOn(d, day).antar.lord]);
  }
});

test("places: Hindi or English, however it is spelt, down to a village, with the right clock", async () => {
  assert.equal(skeleton("गोरखपुर"), skeleton("Gorakhpur"));
  assert.equal(latin("अलीगढ़"), "aligar");
  const first = async (/** @type {string} */ q) => (await searchPlaces(q))[0];
  for (const [q, name, zone] of [["गोरखपुर", "गोरखपुर, उत्तर प्रदेश", "Asia/Kolkata"], ["gorakpur", "गोरखपुर, उत्तर प्रदेश", "Asia/Kolkata"], ["Kashi", "वाराणसी, उत्तर प्रदेश", "Asia/Kolkata"], ["इलाहाबाद", "प्रयागराज, उत्तर प्रदेश", "Asia/Kolkata"], ["काठमांडू", "काठमांडू, नेपाल", "Asia/Kathmandu"], ["New York", "न्यूयॉर्क, संयुक्त राज्य", "America/New_York"], ["बड़हलगंज", "बड़हलगंज, उत्तर प्रदेश", "Asia/Kolkata"]]) {
    const p = await first(q);
    assert.deepEqual([p.name, p.zone], [name, zone], q);
  }
  // half a name: the town that starts so, not a bigger one that merely sounds alike
  for (const [q, name] of [["बड़हल", "बड़हलगंज"], ["गोरख", "गोरखपुर"], ["देवरि", "देवरिया"], ["आज़मग", "आज़मगढ़"], ["वारा", "वाराणसी"]]) assert.ok((await first(q)).name.startsWith(name), `${q}: ${(await first(q)).name}`);
  assert.match((await first("Rampur, Bihar")).name, /बिहार$/, "a state after a comma narrows it");
  assert.deepEqual(await searchPlaces("x"), []);
  assert.deepEqual(await searchPlaces("<script>"), await searchPlaces("script"));
});

test("the page's test person is what the server makes now: the two cannot drift apart unseen", () => {
  const kept = require("../../src/admin/kundali/person.test-data.json");
  const now = JSON.parse(JSON.stringify(buildChart(kept.input, Date.parse("2026-12-29T15:00:00Z"))));
  for (const k of ["version", "lagna", "planets", "charts", "vargas", "summary", "areas", "karakas", "arudha", "shadbala", "ashtakavarga", "panchang", "avakhada", "favourable"]) assert.deepEqual(kept.chart[/** @type {keyof typeof kept.chart} */ (k)], now[k], k);
  for (const k of Object.keys(now)) assert.ok(k in kept.chart, `${k} is missing from the page's test person`);
});

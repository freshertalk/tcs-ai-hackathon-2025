"use strict";
// Kundalis made on this page (29 Dec 2026, the owner: "take inputs required for Kundali generation … use AI … save that
// kundali … option to select AI company and models … all answers in Hindi only").
//
//   THE CHART      calculated here from the birth's date, time and place (server/jyotish): never by an AI, which would make
//                  positions up. Works with no AI key at all.
//   THE READING    always there: jyotish/phal.js writes it from classical rules over the chart, with no AI. Over it, part by part,
//                  goes what the company and model the owner picks writes, in six parts, each kept the moment it is done; a part
//                  that fails can be asked again alone, and a company that rejects its key or has no credit hands the rest to
//                  the next company with a key. Runs only on the owner's press (the credit guard sees that click).
//   KEPT           one record per person ("kundali_people", in the daily backup). A new one is a draft until "save" is pressed: the
//                  last five drafts are kept, so a reading that was paid for is not lost by closing the page.
//
// The person's name, birth date, time and place are never sent to an AI company; see jyotish/reader.js for what is.
const crypto = require("crypto");
const { buildApart } = require("./jyotish/worker");
const { PARTS, TOPICS, topicsOf, factsOf, readPart } = require("./jyotish/reader");
const { builtIn, SRC } = require("./jyotish/phal");
const { varshOf } = require("./jyotish/varsh");
const { milan } = require("./jyotish/milan");
const { validZone } = require("./jyotish/astro");
const { searchPlaces } = require("./jyotish/places");
const { istDate, dateWords } = require("./jyotish/chart");
const D = require("./jyotish/dasha");
const T = require("./jyotish/tables");
const { PROVIDERS, COMPANY_ORDER, providerOf, isFree } = require("./ai/providers");
const { costOf } = require("./ai/prices");

const NAME = "kundali_people";
const AI_NAME = "kundali/ai.json"; // the Kundali's own choice of company and model, apart from the one the rest of the desk uses
const MAX_SAVED = 100;
const MAX_DRAFTS = 5;
const AT_ONCE = 2; // parts asked side by side: quick, and gentle on a company's rate limit
// A failure that passes by itself: the same part is asked again of the same model, after these waits (ms). Anything else is
// said as it is; a cut-off answer is not asked again unasked (it was paid for in full once already).
const AGAIN = { rate_limited: [30000, 60000], upstream: [5000, 20000], unreachable: [5000, 20000], timeout: [3000], bad_output: [2000] };
// Refusals every other part would meet too (the key, the account, the model, the credit guard): the parts left are not sent.
const STOPS = ["bad_key", "no_credit", "forbidden", "bad_model", "not_asked"];
const GENDERS = ["पुरुष", "स्त्री", "अन्य"];
const MARITAL = ["अविवाहित", "विवाहित", "अन्य"];
const CONCERNS = ["धन और बचत", "ऋण मुक्ति", "नौकरी और पद", "व्यापार", "विवाह", "दांपत्य", "संतान", "शिक्षा और परीक्षा", "स्वास्थ्य", "घर और भूमि", "विदेश यात्रा", "मुक़दमा या विवाद", "मान-सम्मान", "मन की शांति"];
const TOKENS = { input: 62000, output: 42000 }; // what a whole reading takes, for the estimate beside each model

class PeopleError extends Error {
  constructor(message, code = "invalid", status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}
const words = (s, max) => String(s === undefined || s === null ? "" : s).normalize("NFC").replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

/** What the form sent, checked: the birth and what was told about the person. Throws with a sentence for the page. */
function readInput(x, now) {
  const b = x && typeof x === "object" ? x : {};
  const name = words(b.name, 80);
  if (!name) throw new PeopleError("नाम लिखें।");
  if (!GENDERS.includes(b.gender)) throw new PeopleError("लिंग चुनें।");
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(b.date || ""));
  const ymd = m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
  const real = ymd && new Date(Date.UTC(ymd[0], ymd[1] - 1, ymd[2]));
  if (!ymd || real.getUTCMonth() + 1 !== ymd[1] || real.getUTCDate() !== ymd[2]) throw new PeopleError("जन्म तिथि सही नहीं है।");
  if (ymd[0] < 1900) throw new PeopleError("जन्म वर्ष 1900 या उसके बाद का होना चाहिए।");
  const sure = ["exact", "about", "unknown"].includes(b.timeKind) ? b.timeKind : "exact";
  const time = String(b.time || "");
  if (sure !== "unknown" && !/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(time)) throw new PeopleError("जन्म समय लिखें, या “पता नहीं” चुनें।");
  const p = b.place && typeof b.place === "object" ? b.place : {};
  const lat = Number(p.lat);
  const lon = Number(p.lon);
  if (p.lat === "" || p.lon === "" || p.lat === null || p.lon === null || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 66 || Math.abs(lon) > 180) throw new PeopleError("जन्म स्थान सूची से चुनें, या अक्षांश और देशांतर भरें (अक्षांश 66° तक)।");
  const zone = String(p.zone || "");
  if (!validZone(zone)) throw new PeopleError("समय क्षेत्र सही नहीं है।");
  const input = {
    name, gender: b.gender, ymd, time: sure === "unknown" ? "" : time, timeKnown: sure !== "unknown", timeSure: sure === "exact",
    place: { name: words(p.name, 120) || "जन्म स्थान", lat: Math.round(lat * 10000) / 10000, lon: Math.round(lon * 10000) / 10000, zone },
    marital: MARITAL.includes(b.marital) ? b.marital : "", work: words(b.work, 80),
    concerns: (Array.isArray(b.concerns) ? b.concerns : []).filter((c) => CONCERNS.includes(c)).slice(0, 8),
    questions: (Array.isArray(b.questions) ? b.questions : []).map((q) => words(q, 300)).filter(Boolean).slice(0, 3),
  };
  if (real.getTime() > now + 24 * 3600 * 1000) throw new PeopleError("जन्म तिथि भविष्य की है।");
  return input;
}

/** An AI company's refusal, in Hindi, with what to do about it. {c} is the company that was asked. */
const SAYS = {
  bad_key: "{c} ने सहेजी हुई कुंजी (API key) अस्वीकार कर दी, इसलिए एआई कुछ नहीं लिख सका। “एआई की कुंजियाँ” में {c} की नई कुंजी सहेजें और फिर से लिखवाएँ। किसी दूसरे मॉडल से अपने-आप कुछ नहीं लिखवाया जाता।",
  no_credit: "{c} के खाते में राशि समाप्त है। खाते में राशि जोड़ें और फिर से लिखवाएँ।",
  forbidden: "{c} के इस खाते को यह मॉडल चलाने की अनुमति नहीं है। दूसरा मॉडल चुनें।",
  bad_model: "{c} के पास यह मॉडल अब उपलब्ध नहीं है। दूसरा मॉडल चुनें।",
  rate_limited: "{c} ने अभी बहुत अनुरोध बताकर रोका; रुक-रुककर फिर पूछने पर भी यही हुआ। एक-दो मिनट बाद “बचे हुए भाग लिखवाएँ” दबाएँ।",
  timeout: "उत्तर समय पर नहीं आया। फिर से प्रयास करें या तेज़ मॉडल चुनें।",
  unreachable: "{c} तक पहुँच नहीं हो सकी। थोड़ी देर बाद फिर से प्रयास करें।",
  truncated: "उत्तर बीच में कट गया। फिर से प्रयास करें या बड़ा मॉडल चुनें।",
  bad_output: "मॉडल का उत्तर सही रूप में नहीं आया। फिर से प्रयास करें या दूसरा मॉडल चुनें।",
  not_hindi: "यह मॉडल हिंदी में नहीं लिख सका। दूसरा मॉडल चुनें।",
  refused: "मॉडल ने यह भाग लिखने से मना किया। दूसरा मॉडल चुनें।",
  not_configured: "{c} की कुंजी सहेजी नहीं है। “एआई की कुंजियाँ” में कुंजी डालें।",
  free_not_used: "कुंडली का फलादेश निःशुल्क मॉडल से नहीं लिखवाया जाता। सूची से कंपनी और मॉडल चुनें।",
  not_asked: "एआई सुरक्षा ने यह अनुरोध रोका। बटन फिर से दबाएँ।",
  stopped: "सर्वर के दोबारा चालू होने से यह भाग रुक गया। फिर से लिखवाएँ।",
};
const say = (code, company = "") => (SAYS[code] || "यह भाग अभी नहीं लिखा जा सका। फिर से प्रयास करें।").replace(/\{c\}/g, company || "इस कंपनी");

/* ------------------------------------------------------------------ the chart and its reading, as one page */
const byKey = (list) => new Map((list || []).map((x) => [x.key, x]));
/**
 * The chart as the page shows it: its figures, then the reading by rule (jyotish/phal.js: always there, no AI), then whatever
 * an AI wrote, part by part, in the place of the same part. The chart's own figures are never touched.
 */
/** Years completed on a day. */
const ageOn = (ymd, today) => Math.max(0, today[0] - ymd[0] - (today[1] * 100 + today[2] < ymd[1] * 100 + ymd[2] ? 1 : 0));
function withReading(chart, rec, today = istDate(Date.now())) {
  const c = JSON.parse(JSON.stringify(chart));
  const parts = (rec.reading && rec.reading.parts) || {};
  const got = (id) => (parts[id] && parts[id].data) || null;
  const input = rec.input || {};
  const age = ageOn(chart.birth.ymd, today);
  const wanted = PARTS.flatMap((p) => topicsOf(p, { age, timeKnown: chart.birth.timeKnown !== false }).map((t) => [p.id, t]));
  let own = null;
  try {
    own = builtIn(chart, input, today);
  } catch (err) {
    console.error("[kundali] built-in reading", err && err.message); // the page still shows the chart and what an AI wrote
  }
  if (own) {
    c.keyPoints = own.keyPoints;
    c.message = own.message;
    c.houses.forEach((h) => (h.text = own.houses[h.n] || ""));
    c.dasha.detail = own.dasha;
    c.gochar.rows.forEach((r, k) => (r.effect = own.gochar[k] || ""));
    c.year = own.year;
    c.sadesati.text = own.sadesati;
    c.yogas.forEach((y, k) => Object.assign(y, own.yogas[k] || {}));
    c.doshas.forEach((d, k) => (d.detail = [d.detail, own.doshas[k]].filter(Boolean)));
    c.remedies.forEach((r) => (r.aacharan = own.aacharan[r.id] || []));
    c.steps = own.steps;
    c.answers = (input.questions || []).map((q, i) => ({ q, a: own.answers[i] || "" })).filter((a) => a.q && a.a);
    c.rin = own.rin;
    c.grahas = own.grahas; // beside the calculated positions, never in them
  }
  try {
    // the year that holds today, the ten after it and the next thirty days: by calculation and rule, as of noon in India
    const varsh = varshOf(chart, today, Date.UTC(today[0], today[1] - 1, today[2], 6, 30));
    if (varsh) c.varsh = varsh;
  } catch (err) {
    console.error("[kundali] varshphal", err && err.message);
  }
  const saar = got("saar");
  if (saar) {
    c.keyPoints = saar.saar;
    c.message = saar.sandesh;
    if (saar.bhav) c.houses.forEach((h) => (h.text = saar.bhav[`b${h.n}`] || h.text || ""));
  }
  const written = (p, t) => got(p) && got(p)[t] && got(p)[t].paras && got(p)[t].paras.length;
  c.analysis = wanted
    .map(([p, t]) => (written(p, t) ? { id: t, title: TOPICS[t][0], ...got(p)[t], src: "एआई" } : own && own.topics[t] ? { id: t, title: TOPICS[t][0], ...own.topics[t] } : null))
    .filter(Boolean);
  const time = got("samay");
  const from = (time && parts.samay.asOf) || null; // the day this part was written for: its keys count from it
  if (time && from) {
    const run = D.runningOn(c.dasha, from);
    const antar = byKey(time.antar);
    const detail = c.dasha.detail || {};
    if (run.maha && time.maha) detail[run.maha.lord] = { md: [time.maha], ad: { ...((detail[run.maha.lord] || {}).ad || {}) } };
    let i = 0;
    for (const m of run.list) for (const a of D.antardashas(m)) {
      if (D.stamp(a.to) <= D.stamp(from) || D.stamp(a.to) <= D.stamp(chart.birth.ymd)) continue;
      i += 1;
      const said = antar.get(`a${i}`);
      if (!said) continue;
      detail[m.lord] = detail[m.lord] || { md: [], ad: {} };
      detail[m.lord].ad[a.lord] = said.text;
    }
    c.dasha.detail = detail;
    c.dasha.reading = time.aage ? [time.aage] : [];
    const g = byKey(time.gochar);
    c.gochar.rows.forEach((r, k) => (r.effect = (g.get(`g${k + 1}`) || {}).text || r.effect || ""));
    const q = byKey(time.varsh);
    const year = (parts.samay.quarters || []).map((x) => ({ title: x.samay, when: x.antar_pratyantar, text: (q.get(x.key) || {}).text || "" })).filter((x) => x.text);
    if (year.length) c.year = year;
    if (time.sadesati) c.sadesati.text = time.sadesati;
  }
  const upay = got("upay");
  if (upay) {
    const y = byKey(upay.yog);
    c.yogas.forEach((v, k) => {
      const s = y.get(`y${k + 1}`);
      if (s) Object.assign(v, { detail: s.text, when: s.when });
    });
    const d = byKey(upay.dosh);
    c.doshas.forEach((v, k) => {
      const s = d.get(`d${k + 1}`);
      if (s && s.text) v.detail = [].concat(v.detail || [], s.text);
    });
    const gr = byKey(upay.grah);
    c.remedies.forEach((r) => {
      const s = gr.get(r.id);
      if (s && s.aacharan.length) r.aacharan = s.aacharan;
    });
    const kept = c.steps || {};
    c.steps = { rin: (upay.rinmukti || []).length ? upay.rinmukti : kept.rin || [], unnati: (upay.unnati || []).length ? upay.unnati : kept.unnati || [] };
    const said = (upay.uttar || []).map((a) => ({ q: rec.input.questions[Number(String(a.key).slice(1)) - 1] || "", a: a.text })).filter((a) => a.q && a.a);
    if (said.length) c.answers = said;
  }
  c.sadhana = {
    week: T.VARAS.map((day, i) => {
      const id = T.VARA_LORD[i];
      return [day, T.PLANETS[id], `“${T.REMEDY[id].simple}” 108 बार; ${T.REMEDY[id].deity} का स्मरण; दान: ${T.REMEDY[id].daan.split(",")[0]}।`];
    }),
    ...(upay && upay.dincharya && upay.dincharya.length ? { daily: upay.dincharya } : own ? { daily: own.daily } : {}),
    rules: ["एक समय में एक ही उपाय आरंभ करें और उसे कम से कम 40 दिन निभाएँ।", "उपाय कर्म का विकल्प नहीं है: इलाज डॉक्टर से, कानूनी काम वकील से, और ऋण की योजना बैंक से बात करके बनाएँ।", "उधार लेकर कोई पूजा, रत्न या अनुष्ठान न करें।"],
  };
  c.wrote = Object.fromEntries(PARTS.map((p) => [p.id, got(p.id) ? "एआई" : own ? SRC : ""]));
  const checks = Object.values(parts).map((p) => p.checked).filter(Boolean);
  if (checks.length) {
    const claims = checks.reduce((a, x) => a + x.claims, 0);
    const removed = checks.reduce((a, x) => a + x.removed, 0);
    c.cautions.push({ title: "फलादेश की जाँच", text: claims || removed ? `एआई के लिखे हर “ग्रह किस भाव या राशि में” वाले कथन को गणना से मिलाया गया: ${claims} कथन कुंडली से अलग मिले और ठीक करवाए गए; ${removed} वाक्य हटा दिए गए।` : "एआई के लिखे हर “ग्रह किस भाव या राशि में” वाले कथन को गणना से मिलाया गया: कोई कथन कुंडली से अलग नहीं मिला।" });
  }
  return c;
}

class People {
  constructor({ docs, ai = null, now = () => Date.now(), build = buildApart, log = console, wait = (ms) => new Promise((done) => setTimeout(done, ms)) }) {
    this.docs = docs;
    this.ai = ai;
    this.now = now;
    this.build = build;
    this.log = log;
    this.wait = wait; // between two tries of one part
    this.jobs = new Map(); // id → { stop } while a reading is being written
  }

  _all() {
    return this.docs.items(NAME) || [];
  }
  _get(id) {
    const r = this._all().find((x) => x.id === String(id || ""));
    if (!r) throw new PeopleError("यह कुंडली अब यहाँ नहीं है।", "not_found", 404);
    return r;
  }
  _put(r) {
    this.docs.putItems(NAME, [{ ...r, updatedAt: new Date(this.now()).toISOString() }]);
  }

  /* ------------------------------------------------------------------ what the page shows */
  /** The company and, per company, the model last picked on the Kundali page. Nothing else in the desk reads or sets this. */
  _picked() {
    const d = typeof this.docs.read === "function" ? this.docs.read(AI_NAME, null) : null;
    const ok = d && typeof d === "object" && !Array.isArray(d);
    return { provider: ok ? String(d.provider || "") : "", models: ok && d.models && typeof d.models === "object" ? d.models : {} };
  }
  _pick(provider, model) {
    if (typeof this.docs.write !== "function") return;
    const was = this._picked();
    const models = Object.fromEntries(Object.entries({ ...was.models, [provider]: model }).filter(([pid, m]) => providerOf(pid) && !isFree(pid) && typeof m === "string"));
    this.docs.write(AI_NAME, { provider, models });
  }
  /** The model the Kundali uses with a company: the one last picked here, else the first that company offers. */
  _modelFor(pid, picked = this._picked()) {
    const list = this.ai.modelsFor(pid);
    const own = picked.models[pid];
    return own && list.some((m) => m.id === own) ? own : list.length ? list[0].id : "";
  }
  /**
   * The companies and their models; one without a saved key is shown too, switched off. Only the paid ones: a Kundali is not
   * written by a free model (the owner, 29 Dec 2026). The choice is the Kundali's own: the desk's AI settings hold the keys,
   * but the company and model in use there neither set this one nor follow it.
   */
  choices() {
    const ai = this.ai;
    if (!ai || typeof ai.modelsFor !== "function") return { companies: [], provider: "" };
    const picked = this._picked();
    const companies = COMPANY_ORDER.filter((pid) => providerOf(pid) && !isFree(pid)).map((pid) => {
      const models = ai.modelsFor(pid).map((m) => ({ id: m.id, name: m.name || m.id, usd: costOf({ provider: pid, model: m.id, usage: TOKENS }).usd }));
      return { id: pid, name: providerOf(pid).name, ready: Boolean(ai._key(pid)), model: this._modelFor(pid, picked), models };
    });
    const lead = companies.find((c) => c.ready && c.id === picked.provider) || companies.find((c) => c.ready);
    return { companies, provider: lead ? lead.id : "" };
  }
  list() {
    const today = istDate(this.now());
    return this._all()
      .map((r) => ({ id: r.id, name: r.input.name, gender: r.input.gender || "", adult: ageOn(r.input.ymd, today) >= 18, saved: Boolean(r.saved), at: r.createdAt, born: dateWords(r.input.ymd), place: r.input.place.name, lagna: r.input.timeKnown ? T.SIGNS[r.chart.lagna.sign - 1] : "", rashi: T.SIGNS[r.chart.planets.find((p) => p.id === "mo").sign - 1], read: Object.values((r.reading && r.reading.parts) || {}).filter((p) => p.data).length, of: PARTS.length, running: this.jobs.has(r.id) }))
      .sort((a, b) => (a.at < b.at ? 1 : -1));
  }
  /** The state of a reading: each part, and what it cost. */
  _state(r) {
    const live = this.jobs.has(r.id);
    const g = r.reading || {};
    // A reading from before 29 Dec 2026 may name a free company (it took over when the picked one refused). What it wrote
    // stays, with its name; what it only tried and failed is not shown as an attempt of the Kundali's any more.
    const old = Boolean(g.provider && isFree(g.provider));
    const wrote = Object.values(g.parts || {}).some((x) => x && x.data);
    const by = !old || wrote;
    return {
      running: live, company: by ? g.company || "" : "", provider: old ? "" : g.provider || "", model: old ? "" : g.model || "", modelName: by ? g.modelName || "" : "", at: by ? g.at || null : null,
      usd: typeof g.usd === "number" ? g.usd : null, note: by ? g.note || "" : "",
      parts: PARTS.map((p) => {
        const x = (g.parts || {})[p.id] || {};
        const was = x.state === "running" && !live ? "stopped" : x.state || "none";
        const state = old && !x.data && (was === "failed" || was === "stopped") ? "none" : was;
        return { id: p.id, title: p.title, state, has: Boolean(x.data), ...(state === "failed" || state === "stopped" ? { message: say(state === "stopped" ? "stopped" : x.code, g.company) } : {}) };
      }),
    };
  }
  view(id) {
    const r = this._get(id);
    return { id: r.id, saved: Boolean(r.saved), input: r.input, chart: withReading(r.chart, r, istDate(this.now())), reading: this._state(r) };
  }
  /** Two Kundalis held to each other for a marriage (jyotish/milan.js): the 36 gunas, koota by koota. */
  match(id, other) {
    const [a, b] = [this._get(id), this._get(other)];
    if (a.id === b.id) throw new PeopleError("मिलान के लिए दूसरी कुंडली चुनें।");
    const today = istDate(this.now());
    if ([a, b].some((r) => ageOn(r.input.ymd, today) < 18)) throw new PeopleError("विवाह मिलान केवल वयस्कों की कुंडलियों के बीच होता है।", "not_adult", 422);
    const out = milan({ chart: a.chart, input: a.input }, { chart: b.chart, input: b.input });
    if (!out) throw new PeopleError("इन कुंडलियों में चंद्र की गणित से निकली स्थिति नहीं है, इसलिए मिलान नहीं हो सकता।", "no_moon", 422);
    return { ...out, ids: [a.id, b.id] };
  }
  options() {
    return { genders: GENDERS, marital: MARITAL, concerns: CONCERNS, places: "GeoNames (CC BY 4.0)" };
  }
  exportFile(id) {
    const v = this.view(id);
    return { name: "kundali-chart.json", body: Buffer.from(`${JSON.stringify(v.chart, null, 2)}\n`, "utf8") };
  }

  /* ------------------------------------------------------------------ making one */
  /** A new Kundali (or, with `id`, the same one from corrected details: its old reading no longer fits and goes). */
  async create(body, by = "") {
    const input = readInput(body, this.now());
    const old = body && body.id ? this._get(body.id) : null;
    if (old && this.jobs.has(old.id)) throw new PeopleError("फलादेश लिखा जा रहा है। पूरा होने के बाद विवरण बदलें।", "busy", 409);
    const chart = await this.build(input, this.now());
    const at = new Date(this.now()).toISOString();
    const r = { id: old ? old.id : crypto.randomBytes(8).toString("hex"), saved: old ? old.saved : false, createdAt: old ? old.createdAt : at, by, input, chart, reading: null };
    this._put(r);
    // the oldest drafts make room; a saved one is only ever removed by hand
    const drafts = this._all().filter((x) => !x.saved && x.id !== r.id && !this.jobs.has(x.id)).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    const extra = drafts.slice(r.saved ? MAX_DRAFTS : MAX_DRAFTS - 1).map((x) => x.id);
    if (extra.length) this.docs.removeItems(NAME, extra);
    return r.id;
  }
  save(id, { saved, name } = {}) {
    const r = this._get(id);
    const next = { ...r };
    if (name !== undefined) {
      const n = words(name, 80);
      if (!n) throw new PeopleError("नाम लिखें।");
      next.input = { ...r.input, name: n };
      next.chart = { ...r.chart, person: { ...r.chart.person, name: n }, birth: { ...r.chart.birth, rows: r.chart.birth.rows.map(([k, v]) => [k, k === "नाम" ? n : v]) } };
    }
    if (saved !== undefined) {
      if (saved && !r.saved && this._all().filter((x) => x.saved).length >= MAX_SAVED) throw new PeopleError(`अधिकतम ${MAX_SAVED} कुंडलियाँ सहेजी जा सकती हैं। पहले कोई एक हटाएँ।`);
      next.saved = Boolean(saved);
    }
    this._put(next);
  }
  remove(id) {
    const r = this._get(id);
    const job = this.jobs.get(r.id);
    if (job) job.stop = true;
    this.jobs.delete(r.id);
    this.docs.removeItems(NAME, [r.id]);
  }

  /* ------------------------------------------------------------------ the reading */
  /**
   * Start writing. Answers at once; the parts arrive one by one (each publishes the "kundali" topic as it is stored).
   * @param only the parts to write again; by default all of them
   */
  read(id, { provider = "", model = "", only = null } = {}) {
    const r = this._get(id);
    if (this.jobs.has(r.id)) throw new PeopleError("फलादेश पहले से लिखा जा रहा है।", "busy", 409);
    if (this.jobs.size >= 2) throw new PeopleError("एक साथ दो कुंडलियों का फलादेश ही लिखा जा सकता है। थोड़ा रुकें।", "busy", 409);
    const ai = this.ai;
    const p = PROVIDERS.some((x) => x.id === provider) ? providerOf(provider) : null;
    if (p && isFree(provider)) throw new PeopleError(say("free_not_used"), "free_not_used", 400);
    if (!ai || !p || !ai._key(provider)) throw new PeopleError(say("not_configured", p ? p.name : ""), "not_configured", 409);
    // the model picked on this page; when none came with the press, the one the Kundali last used with this company
    const m = model || this._modelFor(provider);
    if (!ai.validModel(provider, m)) throw new PeopleError(say("bad_model"), "bad_model", 400);
    const ids = PARTS.map((x) => x.id).filter((x) => !only || only.includes(x));
    if (!ids.length) throw new PeopleError("कोई भाग नहीं चुना गया।");
    const before = r.reading;
    const known = ai.modelsFor(provider).find((x) => x.id === m);
    const facts = factsOf(r.chart, r.input, istDate(this.now()));
    // what was written before stays on the page, part by part, until its new text is there: a refusal never costs a reading
    const parts = { ...((before && before.parts) || {}) };
    for (const x of ids) parts[x] = { ...(parts[x] || {}), state: "running" };
    const reading = {
      provider, company: p.name, model: m, modelName: (known && known.name) || m, at: new Date(this.now()).toISOString(),
      usd: before ? before.usd : 0, parts, note: "", // the money spent on this Kundali in all
    };
    this._put({ ...r, reading });
    this._pick(provider, m); // remembered for the Kundali alone
    const job = { stop: false };
    this.jobs.set(r.id, job);
    // Only the company and model that were picked write, the first time and every time a part is asked again. Until
    // 29 Dec 2026 another company with a saved key took over when the picked one refused; the owner wants the picked one
    // or nothing, so a refusal is now said as it is and the reading by rule stays in the part's place.
    // started inside the owner's request, so the credit guard counts it as that press
    job.done = this._write(r.id, job, ids, { who: { provider, model: m }, facts }).catch((e) => this.log.error("[kundali]", e && e.message));
    return job.done;
  }

  async _write(id, job, ids, { who, facts }) {
    const queue = ids.slice();
    let dead = ""; // the company refused in a way every part would meet: the parts left are not sent
    const rec = () => this._all().find((x) => x.id === id);
    const keep = (part, value, usage) => {
      const r = rec();
      if (!r || !r.reading || job.stop) return;
      const cost = (usage || []).map((u) => costOf({ provider: who.provider, model: who.model, usage: u })).reduce((a, c) => (a === null || c.usd === null ? null : a + c.usd), 0);
      this._put({ ...r, reading: { ...r.reading, usd: r.reading.usd === null || cost === null ? null : Math.round((r.reading.usd + cost) * 10000) / 10000, parts: { ...r.reading.parts, [part]: value } } });
    };
    const lane = async () => {
      while (queue.length && !job.stop) {
        const pid = queue.shift();
        const part = PARTS.find((p) => p.id === pid);
        const had = ((rec() || {}).reading || { parts: {} }).parts[pid] || {};
        const failed = (code) => keep(pid, { ...had, state: "failed", code }, null);
        for (let tries = 0; ; tries += 1) {
          if (dead) {
            failed(dead);
            break;
          }
          try {
            const chart = (rec() || {}).chart;
            if (!chart) return;
            const a = await readPart({ ai: this.ai, provider: who.provider, model: who.model, chart, facts, part });
            keep(pid, { state: "done", at: new Date(this.now()).toISOString(), data: a.data, checked: a.checked, by: a.model, ...(pid === "samay" ? { asOf: istDate(this.now()), quarters: facts.agle_barah_mahine } : {}) }, a.usage);
            break;
          } catch (err) {
            const code = (err && err.code) || "upstream";
            this.log.error("[kundali] part", pid, who.provider, code);
            const waits = AGAIN[code] || [];
            if (tries < waits.length && !job.stop) {
              await this.wait(waits[tries]); // the same part, the same model, a little later
              if (!job.stop) continue;
            }
            if (STOPS.includes(code)) dead = code;
            failed(code);
            break;
          }
        }
      }
    };
    try {
      await Promise.all(Array.from({ length: AT_ONCE }, lane));
    } finally {
      if (this.jobs.get(id) === job) this.jobs.delete(id);
      const r = rec();
      if (r) this._put(r); // says to an open page that nothing is being written any more
    }
  }

  places(q) {
    return searchPlaces(q);
  }
}

module.exports = { People, PeopleError, withReading, readInput, NAME, CONCERNS, topicsOf };

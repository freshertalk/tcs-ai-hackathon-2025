import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import Kundali from "./Kundali";
import { project, sees, stand } from "./SkyWheel";
import { hover } from "./Sky3D";
import { lonOf, sayTime, weekday } from "./jyotish";

// Making a Kundali on the page and living with it: the form, the AI's choice, the parts arriving, saving, changing, removing.
jest.setTimeout(20000); // each of these draws whole pages: the usual five seconds are too few on a busy machine
const mockApi = jest.fn();
const mockAsk = jest.fn();
let mockTopic = null;
jest.mock("../api", () => ({ api: (...a) => mockApi(...a) }));
jest.mock("../dialog/DialogProvider", () => ({ useDialog: () => mockAsk }));
jest.mock("../stock/analyzer/theme", () => ({ useDeskTheme: () => ["dark", () => {}] }));
jest.mock("../live", () => ({ useTopics: (t, fn) => (mockTopic = fn) }));
jest.mock("react-router-dom", () => {
  const { createElement } = require("react");
  return { Link: ({ to, children, ...rest }) => createElement("a", { href: to, ...rest }, children) };
});

const { _about, ...person } = require("./person.test-data.json");
const ID = person.id;
const ai = {
  provider: "anthropic",
  companies: [
    // as the server lists them for a Kundali: the paid companies only, each with the model the Kundali last used with it
    { id: "anthropic", name: "Anthropic", ready: true, model: "model-a", models: [{ id: "model-a", name: "मॉडल क", usd: 0.54 }, { id: "model-b", name: "मॉडल ख", usd: null }] },
    { id: "gemini", name: "Google", ready: true, model: "g2", models: [{ id: "g1", name: "मॉडल ग", usd: 0.21 }, { id: "g2", name: "मॉडल ङ", usd: 0.9 }] },
    { id: "openai", name: "OpenAI", ready: false, model: "o1", models: [{ id: "o1", name: "मॉडल घ", usd: 1 }] },
  ],
};
const options = { genders: ["पुरुष", "स्त्री", "अन्य"], marital: ["अविवाहित", "विवाहित", "अन्य"], concerns: ["ऋण मुक्ति", "धन और बचत"], places: "GeoNames (CC BY 4.0)" };
const row = (p) => ({ id: p.id, name: p.input.name, gender: p.input.gender, adult: true, saved: p.saved, at: "2026-12-29T15:00:00Z", born: "15 जनवरी 1990", place: p.input.place.name, lagna: "मकर", rashi: "सिंह", read: 6, of: 6, running: false });
const page = (p, over = {}) => ({ chart: null, chartAt: null, documents: [], limits: {}, mine: false, people: p ? [row(p)] : [], ai, options, sky: { at: "2026-12-29T15:00:00Z", lon: { su: 253, mo: 100, sa: 340 } }, ...(p ? { person: p } : {}), ...over });
const parts = (state, more = {}) => person.reading.parts.map((p) => ({ ...p, state, has: false, ...more }));
const sent = (method) => mockApi.mock.calls.filter((c) => c[1] && c[1].method === method);
const at = (url) => window.history.replaceState(null, "", url);

beforeEach(() => {
  mockApi.mockReset();
  mockAsk.mockReset();
  at("/vdesk/kundali");
  window.scrollTo = jest.fn();
  Element.prototype.scrollIntoView = jest.fn();
});

test("the form asks for what is missing, reads the date and time back, and sends the place, the questions and the chosen AI", async () => {
  mockApi.mockImplementation((url, opts) => {
    if (/places/.test(url)) return Promise.resolve({ places: [{ name: "वाराणसी, उत्तर प्रदेश", title: "वाराणसी", detail: "उत्तर प्रदेश · Varanasi", lat: 25.3167, lon: 83.0104, zone: "Asia/Kolkata" }] });
    if (opts && opts.method === "POST") return Promise.resolve({ ...page({ ...person, saved: false }), note: "" });
    return Promise.resolve(page(null));
  });
  const { container } = render(<Kundali />);
  await waitFor(() => expect(screen.getByText("नई कुंडली बनाएँ")).toBeTruthy());
  fireEvent.click(screen.getByText("कुंडली बनाएँ"));
  expect(screen.getByRole("alert").textContent).toBe("यह भरना बाकी है: नाम, लिंग, जन्म तिथि, जन्म समय, जन्म स्थान।");
  expect(sent("POST").length).toBe(0);

  fireEvent.change(screen.getByLabelText("पूरा नाम"), { target: { value: "परीक्षण देवी" } });
  fireEvent.click(screen.getByText("स्त्री"));
  const pick = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  pick("दिन", "31");
  pick("महीना", "4");
  pick("वर्ष", "1990");
  pick("घंटा", "12");
  pick("मिनट", "5");
  pick("दिन का भाग", "am");
  fireEvent.change(screen.getByRole("combobox", { name: "जन्म स्थान" }), { target: { value: "वारा" } });
  await waitFor(() => expect(screen.getByRole("option", { name: /वाराणसी/ })).toBeTruthy(), { timeout: 5000 }); // the search waits a moment after the last key; a busy machine makes that moment long
  // Enter takes nothing by itself: a wrong birthplace would pass unseen
  fireEvent.keyDown(screen.getByRole("combobox", { name: "जन्म स्थान" }), { key: "Enter" });
  expect(container.querySelector(".kd-place__list")).toBeTruthy();
  fireEvent.click(screen.getByRole("option", { name: /वाराणसी/ }));
  expect(screen.getByText("अक्षांश 25.3167, देशांतर 83.0104")).toBeTruthy();
  // 31 April is no day
  fireEvent.click(screen.getByText("कुंडली बनाएँ"));
  expect(screen.getByRole("alert").textContent).toMatch(/उस महीने में होती ही नहीं/);
  pick("दिन", "30");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(container.querySelector(".kd-form__echo").textContent).toMatch(/^30 अप्रैल 1990, सोमवार · रात 12:05 — रात 12 बजे के बाद/);

  fireEvent.click(screen.getByText("ऋण मुक्ति"));
  fireEvent.change(screen.getByLabelText("प्रश्न 1"), { target: { value: "ऋण कब तक उतरेगा?" } });
  // a company without a key is listed, switched off; the estimate follows the choice
  expect(screen.getByRole("option", { name: "OpenAI — कुंजी नहीं है" }).disabled).toBe(true);
  expect(screen.getByText("लगभग $0.54")).toBeTruthy();
  // another company comes with the model the Kundali last used with it; nothing free is on offer, and the choice is said to be the only writer
  pick("एआई कंपनी", "gemini");
  expect(screen.getByLabelText("मॉडल").value).toBe("g2");
  expect(container.querySelector(".kd-pickai__cost").textContent).toMatch(/लगभग \$0\.90/);
  expect(container.querySelector(".kd-pickai").textContent).not.toMatch(/निःशुल्क/);
  expect(container.querySelector(".kd-pickai__own").textContent).toMatch(/केवल इसी चुने हुए मॉडल से लिखा जाएगा, दोबारा लिखवाने पर भी/);
  pick("एआई कंपनी", "anthropic");
  pick("मॉडल", "model-b");
  expect(container.querySelector(".kd-pickai__cost").textContent).toMatch(/खर्च ज्ञात नहीं/);
  expect(screen.getByText("नाम, जन्म तिथि, समय और स्थान नहीं भेजे जाते।")).toBeTruthy();

  fireEvent.click(screen.getByText("कुंडली बनाएँ"));
  await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "परीक्षण देवी" })).toBeTruthy());
  expect(sent("POST")).toEqual([[
    "/api/admin/kundali/people",
    { method: "POST", body: { name: "परीक्षण देवी", gender: "स्त्री", date: "1990-04-30", time: "00:05", timeKind: "exact", place: { name: "वाराणसी, उत्तर प्रदेश", lat: 25.3167, lon: 83.0104, zone: "Asia/Kolkata" }, marital: "", work: "", concerns: ["ऋण मुक्ति"], questions: ["ऋण कब तक उतरेगा?"], read: { provider: "anthropic", model: "model-b" } } },
  ]]);
  expect(window.location.search).toBe(`?id=${ID}`);
});

test("without a birth time, or with a place typed by hand, or without an AI, the form still makes one", async () => {
  mockApi.mockImplementation((url, opts) => (opts && opts.method === "POST" ? Promise.reject(new Error("जन्म तिथि भविष्य की है।")) : Promise.resolve(page(null, { ai: { companies: [], provider: "" } }))));
  render(<Kundali />);
  await waitFor(() => expect(screen.getByText("नई कुंडली बनाएँ")).toBeTruthy());
  fireEvent.change(screen.getByLabelText("पूरा नाम"), { target: { value: "क" } });
  fireEvent.click(screen.getByText("पुरुष"));
  for (const [l, v] of [["दिन", "1"], ["महीना", "2"], ["वर्ष", "2000"]]) fireEvent.change(screen.getByLabelText(l), { target: { value: v } });
  fireEvent.click(screen.getByText("पता नहीं"));
  expect(screen.queryByLabelText("घंटा")).toBeNull();
  expect(screen.getByText(/समय के बिना लग्न, भाव, नवांश और षड्बल नहीं निकलते/)).toBeTruthy();
  fireEvent.click(screen.getByText(/स्थान सूची में नहीं है/));
  fireEvent.change(screen.getByLabelText("अक्षांश"), { target: { value: "-33.9N" } });
  fireEvent.change(screen.getByLabelText("देशांतर"), { target: { value: "18.4" } });
  fireEvent.change(screen.getByLabelText("समय क्षेत्र"), { target: { value: "Asia/Kolkata" } });
  fireEvent.click(screen.getByText("कुंडली बनाएँ"));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("जन्म तिथि भविष्य की है।"));
  const { body } = sent("POST")[0][1];
  expect([body.time, body.timeKind, body.place, body.read]).toEqual(["", "unknown", { name: "जन्म स्थान", lat: -33.9, lon: 18.4, zone: "Asia/Kolkata" }, undefined]);
  // what was typed is still there to be corrected
  expect(screen.getByLabelText("पूरा नाम").value).toBe("क");
});

test("a made Kundali: every part of life in its tab, the calculated parts and the reading, all in Hindi", async () => {
  at(`/vdesk/kundali?id=${ID}`);
  mockApi.mockResolvedValue(page(person));
  const { container } = render(<Kundali />);
  await waitFor(() => expect(container.querySelector(".kd-hero")).toBeTruthy());
  expect(mockApi).toHaveBeenCalledWith(`/api/admin/kundali?id=${ID}`);
  expect([...container.querySelectorAll("[role=tab]")].map((x) => x.textContent)).toEqual(["सार", "कुंडली", "ग्रह और भाव", "योग और दोष", "दशा और समय", "वर्षफल", "धन और उन्नति", "फलादेश", "उपाय", "जाँच", "ऋण और कर्ज़", "विवाह मिलान"]);
  expect(container.querySelector(".kd-hero__born").textContent).toBe("15 जनवरी 1990 · सोमवार · सुबह 9:30 · वाराणसी, उत्तर प्रदेश");
  expect(container.querySelectorAll(".kd-areas li").length).toBe(person.chart.areas.length);
  expect(container.querySelector(".kd-areas").textContent).toMatch(/सफलता की संभावना या प्रतिशत नहीं हैं/);
  // an area opens its own reading, in the tab it lives in; the address remembers the tab
  fireEvent.click(within(container.querySelector(".kd-areas ul")).getByText(/^धन/).closest("button"));
  expect(container.querySelector("#kd-t-dhan").hidden).toBe(false);
  expect(window.location.hash).toBe("#dhan");
  expect([...container.querySelectorAll("#kd-t-dhan .kd-reads h3")].map((x) => x.firstChild.textContent)).toEqual(["धन और आर्थिक स्थिति", "नौकरी, पद और कर्म", "व्यापार और साझेदारी", "भूमि, भवन और वाहन", "सामाजिक प्रतिष्ठा और उन्नति"]);
  expect([...new Set([...container.querySelectorAll("#kd-t-dhan .kd-reads h3 .kd-chip")].map((x) => x.textContent))]).toEqual(["एआई"]);
  expect(container.querySelector("#kd-t-dhan .kd-src").textContent).toMatch(/यह फलादेश Anthropic · मॉडल क ने लिखा है/);
  expect(within(container.querySelector("#kd-t-dhan")).getByText("ऋण मुक्ति की योजना")).toBeTruthy();
  expect(container.querySelector("#kd-t-phal .kd-answer h4").textContent).toBe("ऋण कब तक उतरेगा?");
  expect(container.querySelectorAll("#kd-varsh .kd-yoga").length).toBe(4);
  expect(container.querySelectorAll("#kd-bindu .kd-block").length).toBe(12);
  expect(container.querySelectorAll("#kd-kundali .kd-chart").length).toBe(6);
  // arrows move along the tabs
  fireEvent.keyDown(screen.getByRole("tab", { name: "धन और उन्नति" }), { key: "ArrowRight" });
  expect(screen.getByRole("tab", { name: "फलादेश" }).getAttribute("aria-selected")).toBe("true");
  // the page's own words are Hindi: what is left in Latin letters is the company's name and the vargas' numbers
  const words = container.querySelector(".kd-main").textContent.replace(/PDF|Anthropic|D\d+/g, "");
  expect(words.match(/[A-Za-z]{3,}/g)).toBeNull();
  expect(container.textContent).not.toMatch(/undefined|NaN|\[object/);
});

test("the wheel: a graha chosen says where it is and what it looks at; today's sky can be laid around it", async () => {
  at(`/vdesk/kundali?id=${ID}`);
  mockApi.mockResolvedValue(page(person));
  const { container } = render(<Kundali />);
  await waitFor(() => expect(container.querySelector(".kd-wheel")).toBeTruthy());
  const wheel = container.querySelector(".kd-hero .kd-wheel");
  expect(wheel.querySelectorAll(".kd-wheel__ball").length).toBe(9);
  const sa = person.chart.planets.find((p) => p.id === "sa");
  fireEvent.click(within(wheel.querySelector(".kd-wheel__pick")).getByText("शनि"));
  expect(wheel.querySelector(".kd-wheel__say").textContent).toMatch(new RegExp(`^शनि .*दृष्टि भाव ${sa.aspects.join(", ")} पर$`));
  expect(wheel.querySelectorAll(".kd-wheel__arc").length).toBe(sa.aspects.length);
  expect(wheel.querySelectorAll(".kd-wheel__now").length).toBe(0);
  fireEvent.click(screen.getByText("आज के ग्रह"));
  expect(wheel.querySelectorAll(".kd-wheel__now").length).toBe(3);
});

test("the wheel's geometry: the zodiac runs anticlockwise, nearer is lower and larger; balls keep to their sign and off each other", () => {
  const v = { turn: 15, tilt: 48 };
  const [front, right, back, left] = [15, 105, 195, 285].map((l) => project(l, 150, 0, v));
  expect(front[1]).toBeGreaterThan(back[1]);
  expect(right[0]).toBeGreaterThan(left[0]);
  expect(front[3]).toBeGreaterThan(back[3]);
  expect(project(15, 150, 30, v)[1]).toBeLessThan(front[1]); // higher stands higher
  const close = stand([[116, "su"], [117, "ve"], [118, "me"], [119, "ma"], [119.5, "ju"], [121, "sa"], [355, "mo"]].map(([a, id]) => ({ at: a, id })));
  for (const p of close) expect(Math.floor(p.lon / 30)).toBe(Math.floor(p.at / 30));
  const xy = (p) => [p.r * Math.cos((p.lon * Math.PI) / 180), p.r * Math.sin((p.lon * Math.PI) / 180)];
  for (let i = 0; i < close.length; i += 1) for (let j = 0; j < i; j += 1) expect(Math.hypot(xy(close[i])[0] - xy(close[j])[0], xy(close[i])[1] - xy(close[j])[1])).toBeGreaterThan(17); // a ball is 25 across at most
  expect(sees({ id: "ma", sign: 1, at: 5 }, 1)).toEqual([4, 7, 8]);
  expect(sees({ id: "sa", sign: 12, at: 335 }, 1)).toEqual([2, 6, 9]);
  expect(lonOf({ sign: 4, deg: "10°30′" })).toBe(100.5);
  expect([sayTime("00:05"), sayTime("13:20"), sayTime("19:00"), sayTime("")]).toEqual(["रात 12:05", "दोपहर 1:20", "शाम 7:00", ""]);
  expect([weekday([1990, 1, 15]), weekday([1990, 4, 31])]).toEqual(["सोमवार", ""]);
});

test("a reading being written shows its parts and arrives by itself; what failed says why and is asked for alone", async () => {
  at(`/vdesk/kundali?id=${ID}`);
  const { analysis, keyPoints, message, steps, answers, year, ...bare } = person.chart;
  const busy = { ...person, chart: { ...bare, analysis: [], keyPoints: [] }, reading: { ...person.reading, running: true, parts: parts("running") } };
  mockApi.mockResolvedValue(page(busy));
  const { container } = render(<Kundali />);
  await waitFor(() => expect(screen.getByText("एआई फलादेश लिख रहा है")).toBeTruthy());
  expect(container.querySelectorAll(".kd-read__parts .is-running").length).toBe(6);
  expect(screen.getByText("विवरण बदलें").disabled).toBe(true);
  // the server says something changed: two parts could not be written
  const half = parts("done", { has: true }).map((p, i) => (i === 1 || i === 4 ? { ...p, state: "failed", has: false, message: "इस कंपनी की सीमा पूरी हो गई।" } : p));
  mockApi.mockResolvedValue(page({ ...person, reading: { ...person.reading, running: false, parts: half } }));
  await act(async () => mockTopic());
  expect(screen.getByText("एआई का फलादेश अधूरा है")).toBeTruthy();
  expect(screen.getAllByText("इस कंपनी की सीमा पूरी हो गई।").length).toBe(1);
  // the parts left are asked of the model this reading was picked with, unless another is picked here
  expect([screen.getByLabelText("एआई कंपनी").value, screen.getByLabelText("मॉडल").value]).toEqual(["anthropic", "model-a"]);
  expect(container.querySelector(".kd-read").textContent).not.toMatch(/निःशुल्क/);
  mockApi.mockResolvedValue(page(person));
  fireEvent.change(screen.getByLabelText("मॉडल"), { target: { value: "model-b" } });
  fireEvent.click(screen.getByText("बचे हुए भाग लिखवाएँ"));
  await waitFor(() => expect(container.querySelector(".kd-read__parts")).toBeNull());
  expect(sent("PUT")).toEqual([[`/api/admin/kundali/people/${ID}`, { method: "PUT", body: { read: { provider: "anthropic", model: "model-b", only: ["dhan", "samay"] } } }]]);
  expect(container.querySelector(".kd-read").textContent).toMatch(/Anthropic · मॉडल क · 29 दिसंबर 2026 · खर्च \$0\.42/);
});

test("a Kundali no AI has written yet is offered the Kundali's own company and model, and that pair is what a press sends", async () => {
  at(`/vdesk/kundali?id=${ID}`);
  // as the server sends an old reading a free company only tried: no writer, no attempt
  const bare = {
    ...person,
    chart: { ...person.chart, wrote: Object.fromEntries(Object.keys(person.chart.wrote).map((k) => [k, "शास्त्रीय नियम"])) },
    reading: { ...person.reading, company: "", provider: "", model: "", modelName: "", at: null, usd: 0, parts: parts("none") },
  };
  const mine = { ...ai, provider: "gemini" }; // the company last used for a Kundali, whatever the rest of the desk uses
  mockApi.mockImplementation((url, opts) => Promise.resolve(opts && opts.method === "PUT" ? page(person) : { ...page(bare), ai: mine }));
  const { container } = render(<Kundali />);
  await waitFor(() => expect(container.querySelector(".kd-read")).toBeTruthy());
  expect(container.querySelector(".kd-read").textContent).toMatch(/^शास्त्रीय फलादेश/);
  expect([screen.getByLabelText("एआई कंपनी").value, screen.getByLabelText("मॉडल").value]).toEqual(["gemini", "g2"]);
  expect([...screen.getByLabelText("एआई कंपनी").options].map((o) => o.textContent)).toEqual(["Anthropic", "Google", "OpenAI — कुंजी नहीं है"]);
  fireEvent.click(screen.getAllByText("एआई से विस्तार लिखवाएँ")[0]);
  await waitFor(() => expect(sent("PUT").length).toBe(1));
  expect(sent("PUT")[0]).toEqual([`/api/admin/kundali/people/${ID}`, { method: "PUT", body: { read: { provider: "gemini", model: "g2" } } }]);
});

test("saved, renamed, corrected, exported and removed (asked first); another one is opened from the menu", async () => {
  at(`/vdesk/kundali?id=${ID}#upay`);
  const draft = { ...person, saved: false };
  const other = { ...row(person), id: "f".repeat(16), name: "दूसरा व्यक्ति", saved: true };
  mockApi.mockImplementation((url, opts) => {
    if (opts && opts.method === "PUT") return Promise.resolve(page({ ...person, saved: true, input: { ...person.input, name: opts.body.name || person.input.name } }, { people: [other] }));
    if (opts && opts.method === "DELETE") return Promise.resolve(page(null));
    return Promise.resolve(page(draft, { people: [row(draft), other], mine: true }));
  });
  const { container } = render(<Kundali />);
  await waitFor(() => expect(screen.getByRole("tab", { name: "उपाय" }).getAttribute("aria-selected")).toBe("true"));
  fireEvent.click(container.querySelector(".kd-people__now"));
  expect(container.querySelector(".kd-people__box").textContent).toMatch(/मेरी कुंडली.*दूसरा व्यक्ति.*हाल की, बिना सहेजी/);
  fireEvent.click(screen.getByText("दूसरा व्यक्ति"));
  await waitFor(() => expect(mockApi).toHaveBeenLastCalledWith(`/api/admin/kundali?id=${"f".repeat(16)}`));
  expect(window.location.hash).toBe("");

  fireEvent.click(screen.getByText("सहेजें"));
  await waitFor(() => expect(screen.getByText("सहेजी हुई")).toBeTruthy());
  fireEvent.click(screen.getByText("नाम बदलें"));
  fireEvent.change(screen.getByLabelText("नया नाम"), { target: { value: "नया" } });
  fireEvent.submit(screen.getByLabelText("नया नाम").closest("form"));
  await waitFor(() => expect(container.querySelector(".kd-people__now").textContent).toMatch(/^नया/));
  expect(sent("PUT").map((c) => c[1].body)).toEqual([{ saved: true }, { name: "नया" }]);
  expect(screen.getByText("निर्यात").getAttribute("href")).toBe(`/api/admin/kundali/chart/export?id=${ID}`);

  // corrected: the form holds what was given
  fireEvent.click(screen.getByText("विवरण बदलें"));
  expect([screen.getByLabelText("घंटा").value, screen.getByLabelText("मिनट").value, screen.getByLabelText("दिन का भाग").value, screen.getByLabelText("वर्ष").value]).toEqual(["9", "30", "am", "1990"]);
  fireEvent.click(screen.getByText("रहने दें"));

  mockAsk.mockResolvedValueOnce(false);
  fireEvent.click(screen.getByText("हटाएँ"));
  await waitFor(() => expect(mockAsk).toHaveBeenCalledTimes(1));
  expect(sent("DELETE").length).toBe(0);
  mockAsk.mockResolvedValueOnce(true);
  fireEvent.click(screen.getByText("हटाएँ"));
  await waitFor(() => expect(screen.getByText("कुंडली हटा दी गई।")).toBeTruthy());
  expect(window.location.search).toBe("");
});

test("an address of one that is gone says so and shows what there is", async () => {
  at("/vdesk/kundali?id=gone");
  mockApi.mockImplementation((url) => (/gone/.test(url) ? Promise.reject(new Error("यह कुंडली अब यहाँ नहीं है।")) : Promise.resolve(page(null))));
  render(<Kundali />);
  await waitFor(() => expect(screen.getByText("नई कुंडली बनाएँ")).toBeTruthy());
  expect(screen.getByRole("alert").textContent).toBe("यह कुंडली अब यहाँ नहीं है।");
  expect(window.location.search).toBe("");
});

test("printed in the light colours with every tab opened up; the person's own theme is back afterwards", async () => {
  at(`/vdesk/kundali?id=${ID}`);
  mockApi.mockResolvedValue(page(person));
  const { container } = render(<div className="adm" data-desk="dark"><Kundali /></div>);
  await waitFor(() => expect(container.querySelector(".kd-hero")).toBeTruthy());
  const area = container.querySelector(".adm");
  const shut = container.querySelectorAll(".kd details:not([open])").length;
  expect(shut).toBeGreaterThan(5);
  // a browser may announce the print twice
  window.dispatchEvent(new Event("beforeprint"));
  window.dispatchEvent(new Event("beforeprint"));
  expect(area.getAttribute("data-desk")).toBe("light");
  expect(container.querySelectorAll(".kd details:not([open])").length).toBe(0);
  window.dispatchEvent(new Event("afterprint"));
  expect(area.getAttribute("data-desk")).toBe("dark");
  expect(container.querySelectorAll(".kd details:not([open])").length).toBe(shut);
});

test("anything pressed explains itself in a sheet, closed by Escape; a chosen dasha row is explained in place; a fold stays a fold", async () => {
  at(`/vdesk/kundali?id=${ID}`);
  const asked = [];
  mockApi.mockImplementation((url) => {
    const m = /\/explain\?id=([^&]*)&about=(.*)$/.exec(url);
    if (!m) return Promise.resolve(page(person));
    expect(m[1]).toBe(ID);
    const k = decodeURIComponent(m[2]);
    asked.push(k);
    return Promise.resolve({ title: `अर्थ ${k}`, sub: "उपशीर्षक", blocks: [{ h: "यह क्या है", p: ["पहला अनुच्छेद।"] }, { h: "उपाय", p: [], li: ["एक", "दो"], rows: [["क", "ख"]] }] });
  });
  const { container } = render(<Kundali />);
  await waitFor(() => expect(container.querySelector(".kd-hero")).toBeTruthy());
  // before anything is chosen, what runs today is explained under the dasha lists
  await waitFor(() => expect(container.querySelector("#kd-t-samay .kd-mean h3")).toBeTruthy());
  expect(asked[0]).toMatch(/^dasha:[a-z]{2}-[a-z]{2}$/);
  const opens = async (el, k, how = "click") => {
    if (how === "click") fireEvent.click(el);
    else fireEvent.keyDown(el, { key: "Enter" });
    await waitFor(() => expect(screen.getByRole("dialog").textContent).toMatch(`अर्थ ${k}`));
    expect(within(screen.getByRole("dialog")).getAllByRole("listitem").length).toBe(2);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  };
  await opens(container.querySelector(".kd-tile"), "tile:0");
  await opens(container.querySelector(".kd-areas__n"), `area:${person.chart.areas[0].id}`);
  await opens(container.querySelectorAll("#kd-t-kundali .kd-fig")[1].querySelectorAll(".kd-chart g[data-about]")[6], "cell:D9:7");
  await opens(container.querySelectorAll("#kd-t-kundali .kd-fig")[3].querySelector(".kd-fig__what"), "chart:D10");
  await opens(container.querySelector("#kd-t-grah tbody tr"), `graha:${person.chart.planets[0].id}`);
  await opens(container.querySelectorAll("#kd-t-grah .kd-house")[4], "bhava:5", "key");
  await opens(container.querySelector("#kd-t-yog .kd-yoga"), "yoga:0");
  await opens(container.querySelector("#kd-t-yog .kd-dosh"), "dosha:0");
  await opens(container.querySelector("#kd-t-samay .kd-gochar"), "gochar:0");
  await opens(container.querySelector("#kd-t-upay .kd-upay"), `upay:${person.chart.remedies[0].id}`);
  // every house of every chart can be pressed, and is reachable by key
  expect(container.querySelectorAll("#kd-t-kundali .kd-chart g[data-about][role=button][tabindex='0']").length).toBe(72);
  // the same answer is not asked for twice
  const before = asked.length;
  await opens(container.querySelector(".kd-tile"), "tile:0");
  expect(asked.length).toBe(before);
  // a fold inside a card opens the fold, and a link or a button inside one does its own thing
  fireEvent.click(container.querySelector("#kd-t-yog .kd-yoga summary"));
  expect(screen.queryByRole("dialog")).toBeNull();
  // the dasha: a mahadasha, an antardasha and a pratyantar chosen are each explained under the lists
  const samay = container.querySelector("#kd-t-samay");
  fireEvent.click(samay.querySelectorAll(".kd-md button")[6]);
  await waitFor(() => expect(samay.querySelector(".kd-mean h3").textContent).toMatch(/^अर्थ dasha:[a-z]{2}$/));
  fireEvent.click(samay.querySelectorAll(".kd-ad:not(.kd-ad--pd) button")[2]);
  await waitFor(() => expect(samay.querySelector(".kd-mean h3").textContent).toMatch(/^अर्थ dasha:[a-z]{2}-[a-z]{2}$/));
  fireEvent.click(samay.querySelectorAll(".kd-ad--pd button")[4]);
  await waitFor(() => expect(samay.querySelector(".kd-mean h3").textContent).toMatch(/^अर्थ dasha:[a-z]{2}-[a-z]{2}-[a-z]{2}$/));
  expect(samay.querySelector(".kd-ad--pd li.is-open")).toBeTruthy();
  expect(screen.queryByRole("dialog")).toBeNull();
  // an answer that does not come says so and the page stands
  mockApi.mockImplementation((url) => (/explain/.test(url) ? Promise.reject(new Error("इसका विस्तृत अर्थ इस कुंडली के लिए उपलब्ध नहीं है।")) : Promise.resolve(page(person))));
  fireEvent.click(container.querySelectorAll(".kd-tile")[2]);
  await waitFor(() => expect(screen.getByRole("dialog").textContent).toMatch(/उपलब्ध नहीं/));
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "बंद करें" }));
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("debt has a tab of its own after जाँच: how it stands now, when ease shows, the months ahead, why, the plan and the remedies", async () => {
  at(`/vdesk/kundali?id=${ID}#rin`);
  mockApi.mockImplementation((url) => {
    const m = /\/explain\?id=[^&]*&about=(.*)$/.exec(url);
    return Promise.resolve(m ? { title: `अर्थ ${decodeURIComponent(m[1])}`, sub: "", blocks: [{ h: "क", p: ["ख"] }, { h: "ग", p: ["घ"] }] } : page(person));
  });
  const { container } = render(<Kundali />);
  await waitFor(() => expect(container.querySelector(".kd-hero")).toBeTruthy());
  const r = person.chart.rin;
  const rin = container.querySelector("#kd-t-rin");
  expect(rin.hidden).toBe(false);
  expect(screen.getByRole("tab", { name: "ऋण और कर्ज़" }).getAttribute("aria-selected")).toBe("true");
  // first: now, and when; then the chart's own leaning
  const cards = [...rin.querySelectorAll(".kd-rin__now")];
  expect(cards.map((x) => x.querySelector(".kd-rin__k").textContent)).toEqual(["अभी की स्थिति", "निराकरण के संकेत कब", "जन्म कुंडली में ऋण"]);
  expect(cards[0].textContent).toMatch(r.rows[0].text);
  expect(cards[1].querySelector(".kd-rin__when").textContent).toMatch(r.first.text);
  expect(cards[1].textContent).toMatch(/कोई निश्चित तिथि नहीं/);
  expect(cards[2].textContent).toMatch(r.head);
  expect(cards[2].querySelectorAll(".kd-rin__lv .is-on").length).toBe(r.level + 1);
  // every stretch of the years ahead is a piece of the line and a row; those past the transit table are folded away and say so
  expect(rin.querySelectorAll(".kd-rin__seg").length).toBe(r.rows.length);
  expect(rin.querySelectorAll(".kd-rin__row").length).toBe(r.rows.length);
  expect(rin.querySelectorAll(".kd-fold .kd-rin__row").length).toBe(r.rows.filter((x) => x.far).length);
  expect(rin.querySelector(".kd-fold summary").textContent).toMatch(/केवल दशा से, कम पक्के/);
  expect(rin.querySelector(".kd-rin__time").textContent).toMatch(/ये समय संकेत हैं, निश्चित तिथियाँ नहीं/);
  expect([...rin.querySelectorAll(".kd-rin__sum li b")].reduce((n, x) => n + Number(x.textContent), 0)).toBe(r.rows.filter((x) => !x.far).reduce((n, x) => n + x.months, 0));
  // the reasons, the plan, the remedies, what the AI wrote on debt, and the plain word on what this is
  expect(rin.querySelectorAll(".kd-rin__signs li").length).toBe(r.signs.length + r.upay.length);
  expect(rin.querySelectorAll(".kd-steps li").length).toBe(person.chart.steps.rin.length);
  expect(rin.querySelector("#kd-a-rin h3").firstChild.textContent).toBe("ऋण मुक्ति");
  expect(rin.textContent).toMatch(/उपाय कर्म का विकल्प नहीं हैं/);
  // a stretch, a reason and a remedy each explain themselves
  for (const [el, k] of [[rin.querySelectorAll(".kd-rin__row")[1], "rin:samay:1"], [rin.querySelector(".kd-rin__seg"), "rin:samay:0"], [rin.querySelector(".kd-rin__signs--warn li, .kd-rin__signs--ok li"), "rin:sanket:"], [cards[0], "rin:samay:0"]]) {
    fireEvent.click(el);
    await waitFor(() => expect(screen.getByRole("dialog").textContent).toMatch(`अर्थ ${k}`));
    fireEvent.keyDown(document, { key: "Escape" });
  }
  // the money tab points here and does not repeat the reading; the figure for debt on the first page opens this tab
  fireEvent.click(screen.getByRole("tab", { name: "धन और उन्नति" }));
  expect(container.querySelector("#kd-t-dhan #kd-a-rin")).toBeNull();
  fireEvent.click(within(container.querySelector("#kd-t-dhan")).getByRole("button", { name: "ऋण और कर्ज़ का पूरा विवेचन देखें" }));
  expect(rin.hidden).toBe(false);
  fireEvent.click(screen.getByRole("tab", { name: "सार" }));
  fireEvent.click(within(container.querySelector(".kd-areas ul")).getByText(/^ऋण/).closest("button"));
  expect(rin.hidden).toBe(false);
  expect(window.location.hash).toBe("#rin");
  // a chart with no study of debt (one put in place as a file) has no such tab
  cleanup();
  at("/vdesk/kundali");
  const { rin: _none, ...plain } = person.chart;
  mockApi.mockImplementation(() => Promise.resolve({ ...page(null), chart: { ...plain, made: undefined }, mine: true }));
  render(<Kundali />);
  await waitFor(() => expect(document.querySelector(".kd-hero")).toBeTruthy());
  expect(screen.queryByRole("tab", { name: "ऋण और कर्ज़" })).toBeNull();
});

test("the charts float in the sky: each graha a lit ball over its house, named in turn, inside the ring of the 27 nakshatras; the flat drawing is one press away", async () => {
  at(`/vdesk/kundali?id=${ID}#kundali`);
  window.localStorage.clear();
  mockApi.mockImplementation((url) => {
    const m = /\/explain\?id=[^&]*&about=(.*)$/.exec(url);
    return Promise.resolve(m ? { title: `अर्थ ${decodeURIComponent(m[1])}`, sub: "", blocks: [{ h: "क", p: ["ख"] }, { h: "ग", p: ["घ"] }] } : page(person));
  });
  const { container } = render(<Kundali />);
  await waitFor(() => expect(container.querySelector("#kd-t-kundali .kd-sky")).toBeTruthy());
  const tab = container.querySelector("#kd-t-kundali");
  const skies = [...tab.querySelectorAll(".kd-sky")];
  expect(skies.length).toBe(person.chart.charts.length);
  expect(tab.querySelector(".kd-fig__mode [aria-pressed=true]").textContent).toBe("आकाश में (3D)");
  skies.forEach((sky, k) => {
    const ch = person.chart.charts[k];
    // nine grahas, each over the house its sign falls in, and each said once in the lines below
    expect([...sky.querySelectorAll(".kd-sky__g")].map((x) => x.getAttribute("data-about")).sort()).toEqual(Object.keys(ch.at).map((id) => `graha:${id}`).sort());
    expect(sky.querySelectorAll(".kd-sky__say li").length).toBe(9);
    // the twelve houses carry their signs, the first marked as the ascendant
    expect([...sky.querySelectorAll(".kd-sky__s")].map((x) => parseInt(x.textContent, 10))).toEqual(Array.from({ length: 12 }, (_, i) => ((ch.lagna - 1 + i) % 12) + 1));
    expect(sky.querySelector(".kd-sky__s.is-lagna").textContent).toMatch(/लग्न$/);
    // the ring: 27 nakshatras, 12 signs, and the grahas at their true degrees
    expect(sky.querySelectorAll(".kd-sky__nak").length).toBe(27);
    expect(sky.querySelectorAll(".kd-sky__rashi").length).toBe(12);
    expect(sky.querySelectorAll(".kd-sky__dot").length).toBe(9);
    expect(sky.querySelectorAll(".kd-sky__nak.is-moon").length).toBe(1);
    // the drawing under them is the same one, and every house of it can still be pressed
    expect(sky.querySelectorAll(".kd-chart g[data-about]").length).toBe(12);
  });
  // the birth chart says each graha's nakshatra; a divisional chart has none to say
  const sun = person.chart.planets.find((p) => p.id === "su");
  expect(skies[0].querySelector(".kd-sky__say li").textContent).toMatch(`${sun.nak} नक्षत्र`);
  expect(skies[1].querySelector(".kd-sky__say").textContent).not.toMatch(/नक्षत्र/);
  // the birth nakshatra lit on the ring is the Moon's
  const moon = person.chart.planets.find((p) => p.id === "mo");
  expect([...skies[0].querySelectorAll(".kd-sky__nak")].findIndex((x) => x.classList.contains("is-moon"))).toBe(Math.floor(moon.lon / (360 / 27)));
  // a ball explains its graha; a house explains the house of that chart
  fireEvent.click(skies[1].querySelector(".kd-sky__g i"));
  await waitFor(() => expect(screen.getByRole("dialog").textContent).toMatch(/अर्थ graha:[a-z]{2}/));
  fireEvent.keyDown(document, { key: "Escape" });
  fireEvent.click(skies[1].querySelectorAll(".kd-chart g[data-about]")[3]);
  await waitFor(() => expect(screen.getByRole("dialog").textContent).toMatch("अर्थ cell:D9:4"));
  fireEvent.keyDown(document, { key: "Escape" });
  // turned by its buttons (the angles go on the element itself), and set straight again
  fireEvent.click(within(skies[0]).getByRole("button", { name: /बाईं ओर घुमाएँ/ }));
  expect(skies[0].style.getPropertyValue("--turn")).toBe("30.0deg");
  fireEvent.click(within(skies[0]).getByRole("button", { name: "सीधा करें" }));
  expect(skies[0].style.getPropertyValue("--turn")).toBe("0.0deg");
  expect(within(skies[0]).queryByRole("button", { name: "सीधा करें" })).toBeNull();
  // a drag turns it, and the press that ends the drag opens nothing
  fireEvent.pointerDown(skies[0], { clientX: 100, clientY: 100, button: 0, pointerId: 1 });
  fireEvent.pointerMove(skies[0], { clientX: 160, clientY: 100, pointerId: 1 });
  expect(skies[0].hasAttribute("data-held")).toBe(true);
  fireEvent.pointerUp(skies[0], { clientX: 160, clientY: 100, pointerId: 1 });
  expect(skies[0].hasAttribute("data-held")).toBe(false);
  expect(skies[0].style.getPropertyValue("--turn")).not.toBe("0.0deg");
  fireEvent.click(skies[0].querySelector(".kd-sky__g i"));
  expect(screen.queryByRole("dialog")).toBeNull();
  // the flat drawings: the same charts with no sky, and the choice is kept on this device
  fireEvent.click(within(tab).getByRole("button", { name: "सपाट चित्र" }));
  expect(tab.querySelectorAll(".kd-sky.is-flat .kd-chart").length).toBe(person.chart.charts.length);
  expect(tab.querySelector(".kd-sky__g")).toBeNull();
  expect(window.localStorage.getItem("kd.flat")).toBe("1");
  fireEvent.click(within(tab).getByRole("button", { name: "आकाश में (3D)" }));
  expect(tab.querySelectorAll(".kd-sky__g").length).toBe(9 * person.chart.charts.length);
  expect(window.localStorage.getItem("kd.flat")).toBe("0");
  // where the balls of one house float: none on another, all near the house's own middle
  for (const [house, n] of [[1, 1], [1, 5], [2, 4], [6, 3], [10, 9]]) {
    const at2 = hover(house, n);
    expect(new Set(at2.map((x) => x.join())).size).toBe(n);
    at2.forEach(([x, y], i) => at2.slice(i + 1).forEach(([x2, y2]) => expect(Math.hypot(x - x2, y - y2)).toBeGreaterThanOrEqual(27)));
  }
});

test("the grahas' places are said in words under the table of positions, and each opens its full study", async () => {
  at(`/vdesk/kundali?id=${ID}#grah`);
  mockApi.mockImplementation((url) => {
    const m = /\/explain\?id=[^&]*&about=(.*)$/.exec(url);
    return Promise.resolve(m ? { title: `अर्थ ${decodeURIComponent(m[1])}`, sub: "", blocks: [{ h: "क", p: ["ख"] }, { h: "ग", p: ["घ"] }] } : page(person));
  });
  const { container } = render(<Kundali />);
  await waitFor(() => expect(container.querySelector("#kd-t-grah .kd-gsay")).toBeTruthy());
  const cards = [...container.querySelectorAll("#kd-t-grah .kd-gsay")];
  expect(cards.map((x) => x.getAttribute("data-about"))).toEqual(person.chart.planets.map((p) => `graha:${p.id}`));
  cards.forEach((x, i) => {
    const p = person.chart.planets[i];
    expect([...x.querySelectorAll("p")].map((y) => y.textContent)).toEqual(person.chart.grahas[p.id]);
    expect(x.querySelector("small").textContent).toMatch(p.nak);
  });
  expect(cards[6].querySelector(".kd-house__n").textContent).toBe("श");
  expect(container.querySelector("#kd-grah .kd-sec__head p").textContent).toMatch(/तालिका के नीचे हर ग्रह का अर्थ लिखा है/);
  fireEvent.click(cards[4]);
  await waitFor(() => expect(screen.getByRole("dialog").textContent).toMatch(`अर्थ graha:${person.chart.planets[4].id}`));
});

test("life's strengths stand as pillars, each as tall as its figure, and a figure pressed says how it was made", async () => {
  at(`/vdesk/kundali?id=${ID}`);
  mockApi.mockImplementation((url) => {
    const m = /\/explain\?id=[^&]*&about=(.*)$/.exec(url);
    return Promise.resolve(m ? { title: `अर्थ ${decodeURIComponent(m[1])}`, sub: "", blocks: [{ h: "क", p: ["ख"] }, { h: "ग", p: ["घ"] }] } : page(person));
  });
  const { container } = render(<Kundali />);
  await waitFor(() => expect(container.querySelector(".kd-a3")).toBeTruthy());
  const cols = [...container.querySelectorAll("#kd-t-saar .kd-a3__col")];
  expect(cols.map((x) => Number(x.style.getPropertyValue("--v")))).toEqual(person.chart.areas.map((a) => a.value));
  expect(cols.map((x) => x.querySelector(".kd-a3__n").textContent)).toEqual(person.chart.areas.map((a) => String(a.value)));
  // the same three steps as the rows below: strong, middling, wanting care
  cols.forEach((x, i) => expect(x.className).toMatch(person.chart.areas[i].value >= 60 ? /--strong/ : person.chart.areas[i].value >= 42 ? /--mid/ : /--low/));
  fireEvent.click(cols[1].querySelector(".kd-a3__n"));
  await waitFor(() => expect(screen.getByRole("dialog").textContent).toMatch(`अर्थ area:${person.chart.areas[1].id}`));
  fireEvent.keyDown(document, { key: "Escape" });
  // the pillar itself is pressed as its figure is
  fireEvent.click(cols[2].querySelector(".kd-a3__t"));
  await waitFor(() => expect(screen.getByRole("dialog").textContent).toMatch(`अर्थ area:${person.chart.areas[2].id}`));
});

// ---- 30 Dec 2026: the year's reading and marriage matching
const explained = (url, fallback) => {
  const m = /\/explain\?id=[^&]*&about=(.*)$/.exec(url);
  return Promise.resolve(m ? { title: `अर्थ ${decodeURIComponent(m[1])}`, sub: "", blocks: [{ h: "क", p: ["ख"] }, { h: "ग", p: ["घ"] }] } : fallback());
};

test("वर्षफल has a tab of its own: the year's weight, its chart in the sky, the five office-bearers, nine spans, twelve months, ten years and thirty days", async () => {
  at(`/vdesk/kundali?id=${ID}`);
  mockApi.mockImplementation((url) => explained(url, () => page(person)));
  const { container } = render(<Kundali />);
  await waitFor(() => expect(container.querySelector(".kd-hero")).toBeTruthy());
  const v = person.chart.varsh;
  // the first tab says the year in a line and leads to the whole of it; so does the tab of dashas
  expect(container.querySelector("#kd-t-saar .kd-rin__go").textContent).toMatch(`${v.now.title}, ${v.now.word} (100 में ${v.now.score})`);
  expect(container.querySelector("#kd-t-samay .kd-rin__go")).toBeTruthy();
  fireEvent.click(within(container.querySelector("#kd-t-saar")).getByText("पूरा वर्षफल, बारह मास और आने वाले दस वर्ष देखें"));
  const tab = container.querySelector("#kd-t-varsh");
  expect(tab.hidden).toBe(false);
  expect(window.location.hash).toBe("#varsh");
  expect(tab.querySelector(".kd-vhero__h").textContent).toBe(v.now.title);
  expect(tab.querySelector(".kd-orb__n b").textContent).toBe(String(v.now.score));
  expect(tab.querySelector(".kd-orb").style.getPropertyValue("--p")).toBe(String(v.now.score / 100));
  expect(tab.querySelectorAll(".kd-vhero .kd-tile").length).toBe(4);
  expect(tab.querySelector(".kd-vhero__fig .kd-sky")).toBeTruthy(); // the year's own chart, in the sky
  // the year's line: nine spans, each as wide as its days, named below
  expect(tab.querySelectorAll(".kd-vbar .kd-rin__seg").length).toBe(9);
  expect([...tab.querySelectorAll(".kd-vbar__k span")].map((x) => x.textContent).join("")).toMatch(/^[\u0900-\u097F]+$/);
  expect([...tab.querySelectorAll("#kd-varsh-saar p")].map((x) => x.textContent)).toEqual(v.now.saar);
  expect([...tab.querySelectorAll("#kd-adhikari .kd-yoga")].map((x) => [x.querySelector(".kd-rin__k").textContent, x.querySelector("h3").textContent])).toEqual(v.now.adhikari.map((x) => [x.role, x.name]));
  expect(tab.querySelectorAll("#kd-mudda .kd-rin__row").length).toBe(9);
  // twelve months, each with its weight drawn
  expect([...tab.querySelectorAll("#kd-maas .kd-meter i")].map((x) => x.style.width)).toEqual(v.now.maas.map((m) => `${m.score}%`));
  expect([...tab.querySelectorAll("#kd-maas .kd-yoga > p:last-child")].map((x) => x.textContent)).toEqual(v.now.maas.map((m) => m.text));
  // ten years as pillars, the best and the hardest named beside them
  const cols = [...tab.querySelectorAll("#kd-dashak .kd-a3__col")];
  expect(cols.map((x) => x.querySelector(".kd-a3__n").textContent)).toEqual(v.years.map((y) => String(y.score)));
  const best = v.years.reduce((a, y) => (y.score > a.score ? y : a));
  expect(tab.querySelector("#kd-dashak .kd-tile b").textContent).toBe(best.y);
  expect(tab.querySelectorAll("#kd-dashak .kd-rin__row").length).toBe(10);
  // thirty days on a month's sheet; a day with the Moon eighth says so
  const days = [...tab.querySelectorAll("#kd-din .kd-cal__d")];
  expect(days.length).toBe(30);
  expect(days.map((x) => x.querySelector("small:last-child").textContent.split(" · ")[0])).toEqual(v.days.map((d) => (d.ch === 8 ? "चंद्राष्टम" : d.tara)));
  // a year pressed opens that year's reading; the orb says how the figure was made
  fireEvent.click(cols[3].querySelector(".kd-a3__n"));
  await waitFor(() => expect(screen.getByRole("dialog").textContent).toMatch("अर्थ varsh:3"));
  fireEvent.keyDown(document, { key: "Escape" });
  fireEvent.click(tab.querySelector(".kd-orb"));
  await waitFor(() => expect(screen.getByRole("dialog").textContent).toMatch("अर्थ varsh:ank"));
  fireEvent.keyDown(document, { key: "Escape" });
  // one page, one of each id; and nothing but Hindi in the tab
  const ids = [...container.querySelectorAll("[id]")].map((x) => x.id);
  expect(ids.filter((x, i) => ids.indexOf(x) !== i)).toEqual([]);
  expect(tab.textContent.match(/[A-Za-z]{3,}/g)).toBeNull();
  expect(tab.textContent).not.toMatch(/undefined|NaN|\[object/);
});

test("without a birth time the year's tab keeps to what the Moon alone can say: the ten years and the thirty days", async () => {
  at(`/vdesk/kundali?id=${ID}#varsh`);
  const v = person.chart.varsh;
  mockApi.mockResolvedValue(page({ ...person, chart: { ...person.chart, varsh: { ...v, known: false, now: null, note: "जन्म समय ज्ञात नहीं है।" } } }));
  const { container } = render(<Kundali />);
  await waitFor(() => expect(container.querySelector("#kd-t-varsh")).toBeTruthy());
  const tab = container.querySelector("#kd-t-varsh");
  expect(tab.hidden).toBe(false); // the address opened it
  expect(tab.querySelector(".kd-vhero")).toBeNull();
  expect(tab.querySelector("#kd-varshphal .kd-status").textContent).toBe("जन्म समय ज्ञात नहीं है।");
  expect(tab.querySelectorAll("#kd-dashak .kd-a3__col").length).toBe(10);
  expect(tab.querySelectorAll("#kd-din .kd-cal__d").length).toBe(30);
  expect(container.querySelector("#kd-t-saar .kd-rin__go")).toBeNull();
  cleanup();
  // a Kundali made before this was built has no year in it: no tab for it
  const { varsh, ...old } = person.chart;
  mockApi.mockResolvedValue(page({ ...person, chart: old }));
  const again = render(<Kundali />);
  await waitFor(() => expect(again.container.querySelector(".kd-hero")).toBeTruthy());
  expect(again.container.querySelector("#kd-tab-varsh")).toBeNull();
  expect(again.container.querySelector("#kd-t-saar").hidden).toBe(false);
});

// two made-up people's match, shaped as server/jyotish/milan.js sends one
const KOOTS = [["varna", "वर्ण", 1, 1], ["vashya", "वश्य", 2, 0], ["tara", "तारा", 3, 1.5], ["yoni", "योनि", 4, 2], ["maitri", "ग्रह मैत्री", 5, 5], ["gana", "गण", 6, 6], ["bhakoot", "भकूट", 7, 7], ["nadi", "नाड़ी", 8, 0]];
const side = (name, gender, lon) => ({ name, gender, rashi: "मीन", lord: "गुरु", nakshatra: "रेवती", pada: 4, varna: "ब्राह्मण", vashya: "जलचर", yoni: "गज", gana: "देव", nadi: "अंत्य", mangal: "नहीं", lon });
const match = {
  sides: [side("परीक्षण कुमार", "पुरुष", 356), side("परीक्षण देवी", "स्त्री", 139)],
  labels: ["वर", "वधू"], byGender: true, total: 22.5, max: 36, tone: "mid",
  verdict: { title: "मध्यम मिलान: परंपरा में स्वीकार्य", text: ["36 में से 22.5 गुण मिले।", "नाड़ी दोष बना है।", "गुण मिलान मेल की एक कसौटी है।"] },
  koots: KOOTS.map(([id, name, max, got]) => ({ id, name, max, got, a: "क", b: "ख", tone: got === max ? "strong" : got ? "mid" : "low", what: `${name} कूट की परिभाषा।`, why: `${name} का कारण।`, means: `${name} का अर्थ।`, ...(id === "nadi" ? { fault: "नाड़ी दोष", parihar: "" } : id === "vashya" ? { fault: "वश्य दोष", parihar: "राशि स्वामी मित्र हैं।" } : {}) })),
  mangal: { tone: "ok", text: "दोनों में मंगल दोष नहीं है।" },
  notes: ["गुण जन्म राशि और जन्म नक्षत्र से गिने गए हैं।"],
};

test("विवाह मिलान: another grown person's Kundali is chosen, the 36 gunas come counted, and every koota says why", async () => {
  at(`/vdesk/kundali?id=${ID}`);
  const other = { ...row(person), id: "fedcba9876543210", name: "परीक्षण कुमार", gender: "पुरुष", rashi: "मीन" };
  const child = { ...row(person), id: "aaaaaaaaaaaaaaaa", name: "बाल परीक्षण", adult: false };
  let answer = () => Promise.resolve({ match });
  mockApi.mockImplementation((url) => (/\/match\?/.test(url) ? answer() : Promise.resolve(page(person, { people: [row(person), other, child] }))));
  const { container } = render(<Kundali />);
  await waitFor(() => expect(container.querySelector(".kd-hero")).toBeTruthy());
  fireEvent.click(screen.getByRole("tab", { name: "विवाह मिलान" }));
  const tab = container.querySelector("#kd-t-milan");
  expect(tab.hidden).toBe(false);
  // only grown people are offered, and never the open Kundali itself
  const pick = screen.getByLabelText("परीक्षण देवी की कुंडली का मिलान किससे करें?");
  expect([...pick.options].map((o) => o.value)).toEqual(["", other.id]);
  expect(pick.options[1].textContent).toBe("परीक्षण कुमार (पुरुष) · 15 जनवरी 1990 · राशि मीन");
  expect(mockApi.mock.calls.some((c) => /match/.test(c[0]))).toBe(false); // nothing is asked before a choice
  fireEvent.change(pick, { target: { value: other.id } });
  await waitFor(() => expect(tab.querySelector(".kd-milan__top")).toBeTruthy());
  expect(mockApi).toHaveBeenCalledWith(`/api/admin/kundali/match?id=${ID}&with=${other.id}`);
  expect(tab.querySelector(".kd-milan__say h3").textContent).toBe("36 में से 22.5 गुण");
  expect(tab.querySelector(".kd-milan__say .kd-chip").textContent).toBe(match.verdict.title);
  expect(tab.querySelector(".kd-orb").style.getPropertyValue("--p")).toBe(String(22.5 / 36));
  // eight pillars, each as tall as its share, and eight cards
  const cols = [...tab.querySelectorAll(".kd-a3__col")];
  expect(cols.map((x) => x.querySelector(".kd-a3__n").textContent)).toEqual(["1/1", "0/2", "1.5/3", "2/4", "5/5", "6/6", "7/7", "0/8"]);
  expect(cols.map((x) => Number(x.style.getPropertyValue("--v")))).toEqual([100, 4, 50, 50, 100, 100, 100, 4]);
  expect([...tab.querySelectorAll(".kd-yoga h3")].map((x) => x.textContent.replace(/ कूट.*$/, ""))).toEqual(KOOTS.map((k) => k[1]));
  // a pillar's figure leads to its koota's card
  fireEvent.click(cols[7].querySelector(".kd-a3__n"));
  expect(document.activeElement.id).toBe("kd-koot-nadi");
  // a fault says whether tradition softens it
  expect(tab.querySelector("#kd-koot-nadi .kd-milan__hard").textContent).toMatch(/नाड़ी दोष का कोई परिहार/);
  expect(tab.querySelector("#kd-koot-vashya .kd-milan__soft").textContent).toBe("परिहार: राशि स्वामी मित्र हैं।");
  // the two Moons on the zodiac, the table of both sides, and the cautions
  expect(tab.querySelectorAll('.kd-sky--ring circle[r="4.6"]').length).toBe(2);
  expect(tab.querySelector(".kd-sky--ring .kd-sky__tie")).toBeTruthy();
  expect([...tab.querySelectorAll(".kd-table thead th")].map((x) => x.textContent)).toEqual(["आधार", "वर: परीक्षण कुमार", "वधू: परीक्षण देवी"]);
  expect(tab.textContent).toMatch(/विवाह का निर्णय दोनों की सहमति/);
  expect(tab.textContent.match(/[A-Za-z]{3,}/g)).toBeNull();
  expect(tab.textContent).not.toMatch(/undefined|NaN|\[object/);
  // the choice is remembered for the visit; a refusal is said in the server's words
  cleanup();
  answer = () => Promise.reject(new Error("मिलान केवल वयस्कों की कुंडली का होता है।"));
  const again = render(<Kundali />);
  await waitFor(() => expect(again.container.querySelector(".kd-hero")).toBeTruthy());
  fireEvent.click(screen.getByRole("tab", { name: "विवाह मिलान" }));
  expect(screen.getByLabelText("परीक्षण देवी की कुंडली का मिलान किससे करें?").value).toBe(other.id);
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("मिलान केवल वयस्कों की कुंडली का होता है।"));
  expect(again.container.querySelector(".kd-milan__top")).toBeNull();
});

test("विवाह मिलान is not offered for a child; with nobody else kept, it says so and opens the form for another Kundali", async () => {
  at(`/vdesk/kundali?id=${ID}`);
  mockApi.mockResolvedValue(page(person, { people: [{ ...row(person), adult: false }] }));
  const { container } = render(<Kundali />);
  await waitFor(() => expect(container.querySelector(".kd-hero")).toBeTruthy());
  expect(container.querySelector("#kd-tab-milan")).toBeNull();
  cleanup();
  mockApi.mockResolvedValue(page(person));
  const again = render(<Kundali />);
  await waitFor(() => expect(again.container.querySelector(".kd-hero")).toBeTruthy());
  fireEvent.click(screen.getByRole("tab", { name: "विवाह मिलान" }));
  expect(again.container.querySelector("#kd-milan-with")).toBeNull();
  expect(again.container.querySelector("#kd-t-milan").textContent).toMatch(/अभी यहाँ कोई दूसरी कुंडली नहीं है/);
  fireEvent.click(within(again.container.querySelector("#kd-t-milan")).getByText("दूसरे व्यक्ति की नई कुंडली बनाएँ"));
  await waitFor(() => expect(screen.getByText("नई कुंडली बनाएँ")).toBeTruthy());
});

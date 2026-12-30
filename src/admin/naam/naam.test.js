import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import Naamkaran from "./Naamkaran";
import AnkJyotish from "./AnkJyotish";
import NaamSudhar from "./NaamSudhar";

// नामकरण, अंक ज्योतिष and नाम सुधार: the three pages beside the Kundali. The server's own rules answer here (as the
// Academy's tests read the server's curriculum), so each page is tested against exactly what it will be sent.
const mockApi = jest.fn();
let mockState = null;
jest.mock("../api", () => ({ api: (...a) => mockApi(...a) }));
jest.mock("../stock/analyzer/theme", () => ({ useDeskTheme: () => ["dark", () => {}] }));
jest.mock("react-router-dom", () => {
  const { createElement } = require("react");
  return {
    Link: ({ to, state, children, ...rest }) => createElement("a", { href: to, "data-state": state ? JSON.stringify(state) : undefined, ...rest }, children),
    useLocation: () => ({ state: mockState }),
  };
});

const { naamkaranOf } = require("../../../server/jyotish/naam");
const { ankOf, sudharOf } = require("../../../server/jyotish/ank");
const NOW = Date.UTC(2026, 11, 30, 6);
const TODAY = [2026, 12, 30];
const RULES = { naamkaran: (b) => naamkaranOf(b, NOW), ank: (b) => ankOf(b, TODAY, NOW), sudhar: (b) => sudharOf(b, TODAY, NOW) };
const server = (url, opts) => {
  const kind = url.split("/").pop();
  try {
    return Promise.resolve({ [kind]: RULES[kind](opts.body) });
  } catch (err) {
    return Promise.reject(new Error(err.message));
  }
};
const pick = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const born = (d, m, y) => {
  pick("दिन", d);
  pick("महीना", m);
  pick("वर्ष", y);
};

beforeEach(() => {
  mockApi.mockReset();
  mockApi.mockImplementation(server);
  mockState = null;
  Element.prototype.scrollIntoView = jest.fn();
});
afterEach(cleanup);

test("each page stands beside the Kundali: the same bar, the four pages to move between, and its own name", () => {
  for (const [Page, name, here] of [[Naamkaran, "नामकरण", "/vdesk/naamkaran"], [AnkJyotish, "अंक ज्योतिष", "/vdesk/ank-jyotish"], [NaamSudhar, "नाम सुधार", "/vdesk/naam-sudhar"]]) {
    const { container, unmount } = render(<Page />);
    const nav = screen.getByRole("navigation", { name: "ज्योतिष के पृष्ठ" });
    expect([...nav.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")])).toEqual([["कुंडली", "/vdesk/kundali"], ["नामकरण", "/vdesk/naamkaran"], ["अंक ज्योतिष", "/vdesk/ank-jyotish"], ["नाम सुधार", "/vdesk/naam-sudhar"]]);
    expect(nav.querySelector('[aria-current="page"]').getAttribute("href")).toBe(here);
    expect(container.querySelector(".kd.nj").getAttribute("lang")).toBe("hi");
    expect(container.querySelector(".kd-top__name").textContent).toBe(name);
    expect(document.title).toBe(`${name} · VDesk`);
    expect(container.querySelector(".kd-foot").textContent).toMatch(/कुछ भी सहेजा नहीं जाता/);
    expect(mockApi).not.toHaveBeenCalled(); // nothing is read or stored on arrival
    unmount();
  }
});

test("नामकरण: the form asks for what is missing, then shows the syllable, the names under it, the name in mind and the days", async () => {
  const { container } = render(<Naamkaran />);
  fireEvent.click(screen.getByText("अक्षर और नाम देखें"));
  expect(screen.getByRole("alert").textContent).toBe("यह भरना बाकी है: बालक या बालिका, जन्म तिथि, जन्म समय, जन्म स्थान।");
  expect(mockApi).not.toHaveBeenCalled();

  fireEvent.click(screen.getByText("बालक"));
  born("31", "11", "2026");
  pick("घंटा", "6");
  pick("मिनट", "20");
  pick("दिन का भाग", "am");
  // the place typed by hand: no search is made
  fireEvent.click(screen.getByText("स्थान सूची में नहीं है? अक्षांश–देशांतर भरें"));
  type("स्थान का नाम", "वाराणसी");
  type("अक्षांश", "25.3167");
  type("देशांतर", "83.0104");
  type("उपनाम (अंग्रेज़ी में)", "Sharma");
  type("सोचा हुआ नाम (हिंदी में)", "माधव");
  type("उसकी अंग्रेज़ी वर्तनी", "Madhav");
  // 31 November is no day
  fireEvent.click(screen.getByText("अक्षर और नाम देखें"));
  expect(screen.getByRole("alert").textContent).toMatch(/उस महीने में होती ही नहीं/);
  born("3", "11", "2026");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(container.querySelector(".kd-form__echo").textContent).toBe("3 नवंबर 2026, मंगलवार · सुबह 6:20");

  fireEvent.click(screen.getByText("अक्षर और नाम देखें"));
  await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "नाम का अक्षर “मा”" })).toBeTruthy());
  expect(mockApi.mock.calls).toEqual([[
    "/api/admin/naam/naamkaran",
    { method: "POST", body: { gender: "पुरुष", date: "2026-11-03", time: "06:20", timeKind: "exact", place: { name: "वाराणसी", lat: 25.3167, lon: 83.0104, zone: "Asia/Kolkata" }, surname: "Sharma", idea: "माधव", ideaEn: "Madhav" } },
  ]]);
  // the syllable large, where the Moon stood, and the ring with one Moon on it
  expect(container.querySelector(".nj-coin").textContent).toBe("मा");
  expect(container.querySelector(".nj-hero").textContent).toMatch(/मघा नक्षत्र, चरण 1 · सिंह राशि/);
  expect(container.querySelector(".nj-hero .kd-sky--ring")).toBeTruthy();
  // a gandmool birth is said, gently, and nothing frightening is
  expect(container.querySelector(".kd-caution h3").textContent).toBe("गंडमूल नक्षत्र");
  // the name in mind: its first sound and its number
  const idea = screen.getByRole("region", { name: "सोचा हुआ नाम" });
  expect(idea.textContent).toMatch(/“माधव” का पहला अक्षर “मा” से मिलता है/);
  expect(idea.textContent).toMatch(/नामांक 1/);
  // three rings of names, the birth quarter's first; every name with its English spelling, meaning and number
  expect([...container.querySelectorAll(".nj-ring h3")].map((h) => h.textContent)).toEqual(["जन्म चरण का अक्षर", "नक्षत्र के अन्य अक्षर", "राशि के अन्य अक्षर"]);
  const first = container.querySelector(".nj-ring--pada");
  const names = [...first.querySelectorAll(".nj-name")];
  expect(names.length).toBeGreaterThan(5);
  for (const n of names) {
    expect(n.querySelector("b").textContent).toMatch(/^म(?![िीुूेैोौ])/); // "म" or "मा": one sound in the chakra
    expect(n.querySelector(".nj-name__en").textContent).toMatch(/^[A-Z][a-z]+$/);
    expect(n.querySelector("small").textContent.length).toBeGreaterThan(2);
    expect(n.querySelector(".kd-chip").textContent).toMatch(/^नामांक [1-9] · (अनुकूल|सामान्य|प्रतिकूल)$/);
  }
  // only the ones whose number suits
  const all = container.querySelectorAll(".nj-name").length;
  fireEvent.click(screen.getByText(/^केवल अनुकूल नामांक वाले/));
  const good = container.querySelectorAll(".nj-name");
  expect(good.length).toBeGreaterThan(0);
  expect(good.length).toBeLessThan(all);
  expect([...good].every((n) => / · अनुकूल$/.test(n.querySelector(".kd-chip").textContent))).toBe(true);
  // the ceremony: the 11th and 12th day, then the good days with why
  const sanskar = container.querySelector("#kd-sanskar");
  expect([...sanskar.querySelectorAll(".kd-tile")].map((t) => t.textContent)).toEqual(["ग्यारहवाँ दिन13 नवंबर 2026शुक्रवार", "बारहवाँ दिन14 नवंबर 2026शनिवार"]);
  expect(sanskar.querySelectorAll(".kd-rin__row").length).toBeGreaterThanOrEqual(3);
  expect(sanskar.textContent).toMatch(/अपने पुरोहित से निश्चित कराएँ/);
  expect(screen.getByRole("region", { name: "ध्यान रखें" }).querySelectorAll("li").length).toBe(5);
});

test("नामकरण without a birth time gives every quarter of that day with its hours; a refusal from the server is shown", async () => {
  const { container } = render(<Naamkaran />);
  fireEvent.click(screen.getByText("दोनों"));
  fireEvent.click(screen.getByText("पता नहीं"));
  expect(screen.queryByLabelText("घंटा")).toBeNull();
  born("3", "11", "2026");
  fireEvent.click(screen.getByText("स्थान सूची में नहीं है? अक्षांश–देशांतर भरें"));
  type("अक्षांश", "25.3167");
  type("देशांतर", "83.0104");
  fireEvent.click(screen.getByText("अक्षर और नाम देखें"));
  await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "संभावित अक्षर: डो, मा, मी, मू, मे" })).toBeTruthy());
  expect(mockApi.mock.calls[0][1].body).toMatchObject({ gender: "अन्य", time: "", timeKind: "unknown" });
  expect([...container.querySelectorAll(".nj-coin")].map((c) => c.textContent)).toEqual(["डो", "मा", "मी", "मू", "मे"]);
  expect(container.querySelector(".nj-ring--day").textContent).toMatch(/03:46 रात्रि से 09:39 प्रातः तक/);
  // a syllable with no names in the list says so and points on
  expect(container.querySelector(".nj-syl__none").textContent).toMatch(/प्रचलित नाम इस सूची में नहीं हैं/);
  // both boys' and girls' names, each marked
  expect(container.querySelector(".nj-ring--day").textContent).toMatch(/ · बालक/);
  expect(container.querySelector(".nj-ring--day").textContent).toMatch(/ · बालिका/);
  expect(container.querySelector(".kd-caution h3").textContent).toBe("जन्म समय ज्ञात नहीं");

  // the server says no: its words are shown, and the answer on screen stays
  mockApi.mockImplementation(() => Promise.reject(new Error("जन्म तिथि भविष्य की है।")));
  fireEvent.click(screen.getByText("अक्षर और नाम देखें"));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("जन्म तिथि भविष्य की है।"));
  expect(container.querySelector(".nj-hero")).toBeTruthy();
});

test("अंक ज्योतिष: the name and the date give the three numbers, the name letter by letter, the grid, what suits and the years", async () => {
  const { container } = render(<AnkJyotish />);
  fireEvent.click(screen.getByText("अंक देखें"));
  expect(screen.getByRole("alert").textContent).toBe("यह भरना बाकी है: नाम, जन्म तिथि।");
  type(/^पूरा नाम/, "aarav sharma");
  born("14", "8", "1987");
  fireEvent.click(screen.getByText("अंक देखें"));
  await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "Aarav Sharma" })).toBeTruthy());
  expect(mockApi.mock.calls).toEqual([["/api/admin/naam/ank", { method: "POST", body: { name: "aarav sharma", date: "1987-08-14" } }]]);
  // the three globes carry the numbers themselves, not a score
  expect([...container.querySelectorAll(".nj-orbs .kd-orb")].map((o) => o.getAttribute("aria-label"))).toEqual(["मूलांक 5", "भाग्यांक 2", "नामांक 9"]);
  expect(container.querySelector(".nj-orbs").textContent).not.toMatch(/\//);
  // the two birth numbers, each with its planet, nature, friends and what suits
  expect([...container.querySelectorAll(".nj-num h3")].map((h) => h.textContent)).toEqual(["मूलांक 5 · बुध", "भाग्यांक 2 · चंद्र"]);
  expect(container.querySelector(".nj-num").textContent).toMatch(/मित्र अंक/);
  // the name letter by letter: said in words for a screen reader, drawn as tiles
  expect(container.querySelector(".nj-letters").getAttribute("aria-label")).toBe("Aarav: A 1, A 1, R 2, A 1, V 6; जोड़ 11। Sharma: S 3, H 5, A 1, R 2, M 4, A 1; जोड़ 16");
  expect(container.querySelectorAll(".nj-tile").length).toBe(11);
  expect(container.querySelector(".nj-total").textContent).toMatch(/कुल जोड़ 27 → नामांक 9 \(मंगल\)/);
  // not the best fit, so the way to a better spelling is offered, carrying the name and date along
  const go = screen.getByText(/ऐसी वर्तनी देखें जिसका अंक अधिक अनुकूल हो/);
  expect([go.getAttribute("href"), JSON.parse(go.getAttribute("data-state"))]).toEqual(["/vdesk/naam-sudhar", { name: "aarav sharma", date: "1987-08-14" }]);
  // the Lo Shu square: nine cells, the missing ones told
  const board = container.querySelector(".nj-board");
  expect(board.getAttribute("aria-label")).toBe("लो शू ग्रिड: 4 1 बार, 9 1 बार, 2 1 बार, 3 नहीं है, 5 1 बार, 7 1 बार, 8 2 बार, 1 2 बार, 6 नहीं है");
  expect(board.querySelectorAll(".nj-cell").length).toBe(9);
  expect(board.querySelectorAll(".nj-cell.is-off").length).toBe(2);
  expect(container.querySelector("#kd-loshu").textContent).toMatch(/जो अंक नहीं हैं/);
  expect(container.querySelector("#kd-loshu").querySelectorAll(".nj-rows")[0].querySelectorAll("li").length).toBe(8);
  // what suits; the gem only with advice
  expect(container.querySelector("#kd-shubh").textContent).toMatch(/योग्य ज्योतिषी की सलाह से ही पहनें/);
  // the year running, its twelve months with this one marked, and nine years ahead as pillars and as rows
  const years = container.querySelector("#kd-varsh");
  expect(years.querySelector("h3").textContent).toMatch(/^2026: व्यक्तिगत वर्ष 5 · परिवर्तन और गति/);
  expect(years.querySelectorAll(".nj-month").length).toBe(12);
  expect(years.querySelectorAll('.nj-month[aria-current="true"]').length).toBe(1);
  expect(years.querySelectorAll(".kd-rin__row").length).toBe(9);
  expect(years.querySelector(".kd-a3")).toBeTruthy();
  // said plainly: a belief, not a promise
  expect(screen.getByRole("region", { name: "ध्यान रखें" }).textContent).toMatch(/परंपरागत मान्यता है, विज्ञान से सिद्ध पद्धति नहीं/);
});

test("अंक ज्योतिष refuses a name in Devanagari in the server's own words", async () => {
  render(<AnkJyotish />);
  type(/^पूरा नाम/, "आरव शर्मा");
  born("14", "8", "1987");
  fireEvent.click(screen.getByText("अंक देखें"));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/अंग्रेज़ी अक्षरों में लिखें/));
  // typing again clears the complaint
  type(/^पूरा नाम/, "Aarav");
  expect(screen.queryByRole("alert")).toBeNull();
});

test("नाम सुधार: arrives with the name and date carried over, weighs the spelling, and ranks the ones said the same", async () => {
  mockState = { name: "Aarav Sharma", date: "1987-08-14" };
  const { container } = render(<NaamSudhar />);
  expect(screen.getByLabelText(/^पूरा नाम/).value).toBe("Aarav Sharma");
  expect([screen.getByLabelText("दिन").value, screen.getByLabelText("महीना").value, screen.getByLabelText("वर्ष").value]).toEqual(["14", "8", "1987"]);
  // which word may change: the first, unless the other is picked
  const words = within(screen.getByRole("group", { name: "किस शब्द की वर्तनी बदली जा सकती है" })).getAllByRole("button");
  expect(words.map((b) => [b.textContent, b.getAttribute("aria-pressed")])).toEqual([["Aarav", "true"], ["Sharma", "false"]]);
  fireEvent.click(screen.getByText("वर्तनी जाँचें"));
  await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "Aarav Sharma" })).toBeTruthy());
  expect(mockApi.mock.calls).toEqual([["/api/admin/naam/sudhar", { method: "POST", body: { name: "Aarav Sharma", date: "1987-08-14", part: 0 } }]]);
  expect(container.querySelector(".nj-hero").textContent).toMatch(/मूलांक 5 \(बुध\) · भाग्यांक 2 \(चंद्र\)/);
  expect(container.querySelector(".nj-hero").textContent).toMatch(/अभी का नाम सामान्य/);
  // now and the best suggestion, side by side
  expect([...container.querySelectorAll(".nj-orbs .kd-orb")].map((o) => o.getAttribute("aria-label"))).toEqual(["अभी का नामांक 9", "सुझाई वर्तनी का नामांक 6"]);
  // the suggestions: ranked, each with what changed, its letters and why it suits
  const options = [...container.querySelectorAll(".nj-option")];
  expect(options.length).toBeGreaterThan(0);
  expect(options[0].querySelector("h3").textContent).toBe("Aaravv Sharma");
  expect(options[0].querySelector(".nj-changes").textContent).toBe("“v” को दो बार लिखा (vv)");
  expect(options[0].querySelector(".nj-letters").getAttribute("aria-label")).toMatch(/^Aaravv: A 1, A 1, R 2, A 1, V 6, V 6; जोड़ 17/);
  expect(options[0].textContent).toMatch(/जोड़ 27 से 33 · नामांक 9 से 6 \(शुक्र\)/);
  for (const o of options) expect(o.querySelector("h3").textContent).toMatch(/ Sharma$/); // the family name is left alone
  // a letter added beside the name, and the numbers that suit this birth
  expect(container.querySelector("#kd-akshar .kd-tile").textContent).toMatch(/^[A-Z]\. Aarav Sharma\d+ → \d/);
  expect(container.querySelector("#kd-abhi").textContent).toMatch(/आपके लिए अनुकूल नामांक/);
  // honest about what a spelling change is
  const notes = screen.getByRole("region", { name: "ध्यान रखें" }).textContent;
  expect(notes).toMatch(/उच्चारण वही रहता है/);
  expect(notes).toMatch(/क़ानूनी प्रक्रिया/);
  // the other word instead
  fireEvent.click(words[1]);
  fireEvent.click(screen.getByText("वर्तनी जाँचें"));
  await waitFor(() => expect(mockApi.mock.calls.length).toBe(2));
  expect(mockApi.mock.calls[1][1].body.part).toBe(1);
});

test("नाम सुधार says so when the spelling already suits, and offers no change", async () => {
  // find a name whose number suits this date, by the server's own rule
  const fits = ["Manav", "Rohan", "Kiran", "Anil", "Sunil", "Vivek", "Arjun", "Karan", "Nitin", "Mohan"].find((n) => sudharOf({ name: n, date: "1987-08-14" }, TODAY, NOW).now.tone === "strong");
  expect(fits).toBeTruthy();
  const { container } = render(<NaamSudhar />);
  type(/^पूरा नाम/, fits);
  born("14", "8", "1987");
  // one word only: nothing to choose
  expect(screen.queryByRole("group", { name: "किस शब्द की वर्तनी बदली जा सकती है" })).toBeNull();
  fireEvent.click(screen.getByText("वर्तनी जाँचें"));
  await waitFor(() => expect(container.querySelector(".nj-hero")).toBeTruthy());
  expect(container.querySelector(".nj-hero").textContent).toMatch(/नाम बदलने की आवश्यकता नहीं दिखती/);
  expect(container.querySelectorAll(".nj-option").length).toBe(0);
  expect(container.querySelectorAll(".nj-orbs .kd-orb").length).toBe(1);
});

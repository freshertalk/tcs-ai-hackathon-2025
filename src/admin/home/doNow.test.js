import { stepsOf } from "./doNow";

const rail = (id, entries) => ({ state: "running", phase: { id, label: id, note: "" }, entries });
const links = { positions: "/p", review: "/r", desk: (s) => `/d/${s}` };
const call = (symbol, act) => ({ symbol, live: { stand: act === undefined ? null : { act }, plan: { side: "long", entry: 100, stop: 98, target: 104 } } });

test("the most urgent comes first, three lines at most, and nothing unproven is called a trade", () => {
  expect(stepsOf({ rail: null })).toEqual([]);
  // not logged in on a trading morning
  expect(stepsOf({ rail: rail("morning", true), mine: true, status: { connected: false }, links })[0].id).toBe("login");
  // positions without a stop come before any idea
  const account = {
    numbers: { open: 2, closed: 0 },
    attention: [
      { id: "a", level: "danger", text: "ABC has no stop-loss order." },
      { id: "b", level: "warn", text: "Two." },
      { id: "c", level: "warn", text: "Three." },
    ],
  };
  const s = stepsOf({ rail: rail("morning", true), mine: true, status: { connected: true }, account, inPlay: { session: "live", inPlay: [call("XYZ", false)] }, links });
  expect(s.map((x) => x.id)).toEqual(["a", "b", "paper"]);
  expect(s[0]).toMatchObject({ level: "danger", href: "/p" });
  expect(s[2].text).toMatch(/XYZ are not proven to pay after charges/);
  // the same calls once their record is proven
  expect(stepsOf({ rail: rail("morning", true), inPlay: { session: "live", inPlay: [call("XYZ", true)] }, links })[0]).toMatchObject({ level: "go", href: "/d/XYZ" });
  // a limit reached, the last hour, the first minutes, after the close
  expect(stepsOf({ rail: rail("morning", true), mine: true, status: { connected: true }, account: { numbers: { open: 0 }, room: { locked: true, reason: "the day’s loss limit was reached" } }, links })[0].text).toBe("No new trade today: the day’s loss limit was reached.");
  expect(stepsOf({ rail: rail("late", false), links })[0].text).toMatch(/too little time/);
  expect(stepsOf({ rail: rail("opening", false), links })[0].text).toMatch(/^Wait/);
  expect(stepsOf({ rail: { state: "idle", label: "Closed for the day", day: "tomorrow" }, mine: true, status: { connected: true }, account: { numbers: { open: 0, closed: 3 } }, links })[0].href).toBe("/r");
  expect(stepsOf({ rail: { state: "idle", label: "Weekend · market closed", day: "Mon 4 Jan" }, links })[0].text).toBe("The market is closed. The next session is Mon 4 Jan.");
});

// Critical alerts in a hidden tab (6 Dec 2026, real-time rebuild): the popups wait in order and stay until closed, a desktop
// notification is shown only while the tab is hidden (and only for alerts that ask for one), the title flashes with the count,
// closing marks the alert seen on the server, another tab's "seen" closes the popup here, and old alerts are not popped up.
import React from "react";
import { act, render } from "@testing-library/react";
import CriticalAlerts from "./CriticalAlerts";

const mockApi = jest.fn();
const mockSnack = jest.fn();
const mockClose = jest.fn();
let mockTopic = null;
jest.mock("../api", () => ({ api: (...a) => mockApi(...a) }));
jest.mock("../live", () => ({ onTopics: (t, fn) => ((mockTopic = fn), () => {}), useTopics: () => {} }));
jest.mock("./snack", () => ({ ...jest.requireActual("./snack"), snack: (...a) => mockSnack(...a), closeSnack: (...a) => mockClose(...a) }));
jest.mock("../transport", () => ({ rememberFlags: () => {} }));
jest.mock("../stock/trade/DailyGoal", () => ({ chime: () => {} }));

const flush = async () => {
  for (let i = 0; i < 6; i += 1) await act(async () => Promise.resolve());
};
const setHidden = (hidden) => Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });

let notes;
beforeEach(() => {
  jest.useFakeTimers();
  mockApi.mockReset();
  mockSnack.mockReset();
  mockClose.mockReset();
  notes = [];
  window.Notification = function Notification(title, opts) {
    notes.push({ title, opts });
    this.close = () => {};
  };
  window.Notification.permission = "granted";
  window.localStorage.setItem("drishti.notify.asked", "1");
  document.title = "DrishtiAI";
});
afterEach(() => {
  jest.useRealTimers();
  setHidden(false);
  delete window.Notification;
});

const now = () => new Date().toISOString();

test("a hidden tab: popups queue and stay, one desktop notification for the alert that asks, the title flashes; shown again, it stops", async () => {
  setHidden(true);
  mockApi.mockImplementation((url) => {
    if (url.startsWith("/api/admin/alerts/critical?")) {
      return Promise.resolve({
        on: true,
        seen: 0,
        items: [
          { seq: 1, at: now(), kind: "stop-hit", level: "danger", title: "Stop-loss hit: SBIN", body: "Filled at 812.40.", notify: true },
          { seq: 2, at: now(), kind: "fill", level: "ok", title: "Filled: TCS", body: "Bought 5.", notify: false },
        ],
      });
    }
    return Promise.resolve({ on: {} });
  });
  render(<CriticalAlerts />);
  await flush();
  // both popups, in order; the danger one stays until closed, the fill closes by itself
  expect(mockSnack.mock.calls.map((c) => [c[1].key, c[1].ms])).toEqual([
    ["crit-1", 0],
    ["crit-2", 30000],
  ]);
  // one desktop notification: the stop-loss hit (the fill does not ask for one)
  expect(notes.map((n) => n.title)).toEqual(["Stop-loss hit: SBIN"]);
  expect(notes[0].opts.requireInteraction).toBe(true);
  // the title flashes with the count while hidden
  act(() => jest.advanceTimersByTime(1300));
  expect(document.title).toBe("(2) ⚠ DrishtiAI");
  // shown again: the flashing stops and the title is clean
  setHidden(false);
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await flush();
  expect(document.title).toBe("DrishtiAI");
});

test("closing marks it seen; another tab's 'seen' closes the popup here; a visible tab gets no desktop notification", async () => {
  let seen = 0;
  mockApi.mockImplementation((url, opts) => {
    if (url.startsWith("/api/admin/alerts/critical?")) {
      return Promise.resolve({
        on: true,
        seen,
        items: [
          { seq: 7, at: now(), kind: "rejected", level: "danger", title: "Order rejected: TCS", body: "Insufficient funds.", notify: true },
          { seq: 8, at: now(), kind: "exit-proposed", level: "warn", title: "Exit proposed: INFY", body: "Profit turned.", notify: true },
        ],
      });
    }
    if (url === "/api/admin/alerts/critical/seen") return Promise.resolve({ ok: true, seq: opts.body.seq });
    return Promise.resolve({ on: {} });
  });
  render(<CriticalAlerts />);
  await flush();
  expect(mockSnack).toHaveBeenCalledTimes(2);
  expect(notes).toHaveLength(0); // visible: the popup is enough
  // closing the first popup tells the server
  act(() => mockSnack.mock.calls[0][1].onClose());
  await flush();
  expect(mockApi).toHaveBeenCalledWith("/api/admin/alerts/critical/seen", { method: "POST", body: { seq: 7 } });
  // the other one is closed in another tab: the server's "seen" moves to 8 and the live channel says "critical"
  seen = 8;
  await act(async () => mockTopic());
  await flush();
  expect(mockClose).toHaveBeenCalledWith("crit-8");
  // nothing is popped up twice
  expect(mockSnack).toHaveBeenCalledTimes(2);
});

test("the first read after a long absence: alerts older than 12 hours are counted as seen, not popped up", async () => {
  const old = new Date(Date.now() - 13 * 3600 * 1000).toISOString();
  mockApi.mockImplementation((url) => {
    if (url.startsWith("/api/admin/alerts/critical?")) {
      return Promise.resolve({
        on: true,
        seen: 0,
        items: [
          { seq: 1, at: old, kind: "stop-hit", level: "danger", title: "Old stop", notify: true },
          { seq: 2, at: now(), kind: "loss-limit", level: "danger", title: "Loss limit reached", notify: true },
        ],
      });
    }
    return Promise.resolve({ ok: true, on: {} });
  });
  render(<CriticalAlerts />);
  await flush();
  expect(mockSnack.mock.calls.map((c) => c[1].title)).toEqual(["Loss limit reached"]);
  expect(mockApi).toHaveBeenCalledWith("/api/admin/alerts/critical/seen", { method: "POST", body: { seq: 1 } });
});

test("9 Dec 2026: only today's alerts (IST) pop up, even within 12 hours; yesterday's are counted as seen", async () => {
  jest.setSystemTime(new Date("2026-12-09T01:00:00+05:30")); // ten hours after yesterday's last alerts
  mockApi.mockImplementation((url) => {
    if (url.startsWith("/api/admin/alerts/critical?")) {
      return Promise.resolve({
        on: true,
        seen: 0,
        items: [
          { seq: 1, at: "2026-12-08T15:10:00+05:30", kind: "notice", level: "danger", title: "A green day has turned red", notify: true },
          { seq: 2, at: "2026-12-08T15:20:00+05:30", kind: "notice", level: "warn", title: "BOOK PART — PAYTM long 350", notify: true },
          { seq: 3, at: "2026-12-09T00:30:00+05:30", kind: "login", level: "warn", title: "Zerodha login needed", notify: false },
        ],
      });
    }
    return Promise.resolve({ ok: true, on: {} });
  });
  render(<CriticalAlerts />);
  await flush();
  expect(mockSnack.mock.calls.map((c) => c[1].title)).toEqual(["Zerodha login needed"]);
  expect(mockApi).toHaveBeenCalledWith("/api/admin/alerts/critical/seen", { method: "POST", body: { seq: 2 } });
});

test("9 Dec 2026: a popup still open at midnight IST (a tab left open overnight) is closed and counted as seen", async () => {
  jest.setSystemTime(new Date("2026-12-08T23:58:00+05:30"));
  let items = [{ seq: 4, at: "2026-12-08T15:20:00+05:30", kind: "stop-hit", level: "danger", title: "TCS: stop-loss hit", notify: false }];
  mockApi.mockImplementation((url) => {
    if (url.startsWith("/api/admin/alerts/critical?")) return Promise.resolve({ on: true, seen: 0, items });
    return Promise.resolve({ ok: true, on: {} });
  });
  render(<CriticalAlerts />);
  await flush();
  expect(mockSnack).toHaveBeenCalledTimes(1);
  expect(mockClose).not.toHaveBeenCalledWith("crit-4");
  items = [];
  jest.setSystemTime(new Date("2026-12-09T00:01:00+05:30"));
  await act(async () => {
    jest.advanceTimersByTime(60000);
  });
  await flush();
  expect(mockClose).toHaveBeenCalledWith("crit-4");
  expect(mockApi).toHaveBeenCalledWith("/api/admin/alerts/critical/seen", { method: "POST", body: { seq: 4 } });
});

test("closing a later note leaves an earlier stop-loss popup unread: the seen mark stops below what is still open", async () => {
  mockApi.mockImplementation((url) =>
    Promise.resolve(url.startsWith("/api/admin/alerts/critical?") ? { on: true, seen: 3, items: [4, 5].map((seq) => ({ seq, at: now(), kind: seq === 4 ? "stop-hit" : "fill", level: seq === 4 ? "danger" : "ok", title: `n${seq}`, body: "b" })) } : { on: {} })
  );
  render(<CriticalAlerts />);
  await flush();
  const seen = () => mockApi.mock.calls.filter(([u]) => /critical\/seen/.test(u)).map(([, o]) => o.body.seq);
  const [stop, fill] = mockSnack.mock.calls.map((c) => c[1]);
  fill.onClose();
  expect(seen()).toEqual([]);
  stop.onClose();
  expect(seen()).toEqual([5]);
});

test("the question about desktop alerts leaves by itself, comes at most once a day, and never again once it is answered", async () => {
  mockApi.mockResolvedValue({ on: true, seen: 0, items: [] });
  window.localStorage.clear();
  window.Notification.permission = "default";
  const asked = () => mockSnack.mock.calls.filter((c) => c[1] && c[1].key === "crit-ask");
  const visit = async () => {
    const page = render(<CriticalAlerts />);
    await flush();
    page.unmount();
  };
  await visit();
  expect(asked()).toHaveLength(1);
  expect(asked()[0][1].ms).toBeGreaterThan(0);
  await visit(); // the next page of the same day
  expect(asked()).toHaveLength(1);
  jest.setSystemTime(Date.now() + 24 * 3600 * 1000);
  await visit(); // the next day
  expect(asked()).toHaveLength(2);
  asked()[1][1].actions.find((a) => a.label === "Not now").onClick();
  jest.setSystemTime(Date.now() + 24 * 3600 * 1000);
  await visit();
  expect(asked()).toHaveLength(2);
});

test("28 Dec 2026: one popup per event; a ready shot or a proposed exit has its own card; old advice is not popped up late", async () => {
  const ago = (min) => new Date(Date.now() - min * 60000).toISOString();
  jest.setSystemTime(new Date("2026-12-28T07:30:00Z")); // 1:00 PM IST
  setHidden(true);
  mockApi.mockImplementation((url) =>
    Promise.resolve(
      url.startsWith("/api/admin/alerts/critical?")
        ? {
            on: true,
            seen: 0,
            items: [
              { seq: 1, id: "n1", at: ago(40), kind: "notice", level: "warn", title: "SBIN: TIGHTEN", body: "Old advice." },
              { seq: 2, id: "order:77:COMPLETE", at: ago(1), kind: "stop-hit", level: "danger", title: "TCS: stop-loss hit", body: "SELL 5 TCS filled." },
              { seq: 3, id: "g1", at: ago(12), kind: "goal", level: "warn", title: "Giving back", body: "First." },
              { seq: 4, id: "g2", at: ago(2), kind: "goal", level: "warn", title: "Giving back", body: "Second." },
              { seq: 5, id: "xg:1", at: ago(30), kind: "exit-proposal", level: "warn", title: "INFY: old proposal", notify: true },
              { seq: 6, id: "sniper:1", at: ago(0), kind: "sniper", level: "warn", title: "LT: a long shot is ready", notify: true },
              { seq: 7, id: "price:ab12:2026", at: ago(1), kind: "price-alert", level: "warn", title: "ITC: price alert", body: "ITC is at 400." },
            ],
          }
        : { on: {} }
    )
  );
  render(<CriticalAlerts />);
  await flush();
  // no late advice, no second popup beside a card; one key per order, per price alert, and one for the daily goal
  expect(mockSnack.mock.calls.map((c) => c[1].key)).toEqual(["order:77", "daily-goal", "daily-goal", "price:ab12"]);
  expect(mockSnack.mock.calls.every((c) => c[1].top)).toBe(true);
  expect(mockSnack.mock.calls[0][1].ms).toBe(0); // a stop hit stays until it is closed
  expect(mockSnack.mock.calls[1][1].ms).toBe(15 * 60000); // advice does not
  expect(mockSnack.mock.calls[0][0]).toMatch(/12:59/); // when it happened
  // the shot that is ready now still rings a hidden tab; the half-hour-old proposal does not
  expect(notes.map((n) => n.title)).toEqual(["LT: a long shot is ready"]);
  // three subjects are open, not four
  act(() => jest.advanceTimersByTime(1300));
  expect(document.title).toBe("(3) ⚠ DrishtiAI");
});

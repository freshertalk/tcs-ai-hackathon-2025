// 1 Jan 2027: one line under a Desk card, how far that card's own record carries it, in the trust board's words (point 31 of
// docs/architecture/76). One read serves every card of a page.
import React from "react";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
import CardRecord, { recordLine, forgetTrust, TRUST_URL } from "./CardRecord";

const mockApi = jest.fn();
jest.mock("./api", () => ({ api: (...a) => mockApi(...a) }));
afterEach(() => {
  mockApi.mockReset();
  forgetTrust();
  cleanup();
});

const row = (id, name, over = {}) => ({ id, name, where: "Desk", n: 1204, sessions: 31, net: -0.091, unit: "%", proof: "losing", ...over });

test("the words: proven, not proven, losing; too few; none yet; R to two places", () => {
  expect(recordLine(row("best:15", "Forecast, next 15 minutes"))).toBe("Forecast, next 15 minutes: Losing. 1,204 calls over 31 sessions lost 0.091% each after charges.");
  expect(recordLine(row("call", "Live call on a stock", { net: 0.04, proof: "not proven" }))).toBe("Live call on a stock: Not proven. 1,204 calls over 31 sessions made 0.040% each after charges.");
  expect(recordLine(row("autopilot", "Autopilot's triggers", { n: 260, sessions: 40, net: 0.21, unit: "R", proof: "proven" }))).toBe("Autopilot's triggers: Proven. 260 calls over 40 sessions made 0.21R each after charges.");
  expect(recordLine(row("open", "Opening-price forecast", { n: 12, sessions: 2, few: true, proof: "not proven" }))).toBe("Opening-price forecast: Not proven. 12 calls over 2 sessions: too few to judge.");
  expect(recordLine(row("ten", "Ten at 8 AM, its side", { n: 0, sessions: 0, net: null, proof: "not proven" }))).toBe("Ten at 8 AM, its side: Not proven. No call has been scored yet.");
  expect(recordLine(null)).toBe("");
});

test("a card shows its own rows in the order asked, two cards share one read, and a card with no row shows nothing", async () => {
  mockApi.mockResolvedValue({ trust: { rows: [row("best:15", "Forecast, next 15 minutes"), row("call", "Live call on a stock", { net: 0.04, proof: "not proven" }), row("best:5", "Forecast, next 5 minutes", { proof: "not proven", net: -0.02 })] } });
  const { container } = render(
    <>
      <CardRecord ids={["best:5", "best:15"]} />
      <CardRecord ids={["call"]} />
      <CardRecord ids={["open"]} />
    </>
  );
  expect(container.textContent).toBe(""); // nothing until the read is in
  await waitFor(() => expect(screen.getByText(/Forecast, next 5 minutes: Not proven\..*Forecast, next 15 minutes: Losing\./)).toBeTruthy());
  expect(screen.getByText(/^Its record\. Live call on a stock: Not proven\./).getAttribute("data-tip")).toMatch(/A measured past, not a promise/);
  expect(container.querySelectorAll("p").length).toBe(2);
  expect(mockApi).toHaveBeenCalledTimes(1);
  expect(mockApi).toHaveBeenCalledWith(TRUST_URL);
});

test("a read that fails draws nothing and is tried again by the next card", async () => {
  mockApi.mockRejectedValueOnce(new Error("no"));
  const first = render(<CardRecord ids={["call"]} />);
  await waitFor(() => expect(mockApi).toHaveBeenCalledTimes(1));
  await Promise.resolve();
  expect(first.container.textContent).toBe("");
  first.unmount();
  mockApi.mockResolvedValue({ trust: { rows: [row("call", "Live call on a stock")] } });
  render(<CardRecord ids={["call"]} />);
  await waitFor(() => expect(screen.getByText(/Live call on a stock: Losing/)).toBeTruthy());
  expect(mockApi).toHaveBeenCalledTimes(2);
});

// The e-mail updates beside Telegram on the alerts card (2 Jan 2027): what it says, and that it sends only what was pressed.
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import NotifyCard from "./NotifyCard";
import { api } from "./api";

jest.mock("./api", () => ({ api: jest.fn() }));

const MAIL = { on: true, ready: true, waiting: 0, lastSent: "2027-01-04T04:30:00Z", lastSubject: "x", lastError: "", tryAgain: null, next: "11 AM" };
const show = (mail) => {
  api.mockReset();
  api.mockImplementation(() => Promise.resolve({ configured: true, name: "Asha", kinds: {}, chatId: "1", mail: { ...MAIL, ...mail } }));
  render(<NotifyCard />);
};

test("says when the next e-mail comes, and sends one on a press", async () => {
  show({});
  expect(await screen.findByText(/Next: 11 AM\./)).toBeTruthy();
  expect(screen.getByDisplayValue("Asha")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "E-mail me now" }));
  await waitFor(() => expect(api).toHaveBeenCalledWith("/api/admin/notify/test", { method: "POST", body: { channel: "email" } }));
  await screen.findByText("Sent. Look in your inbox.");
});

test("without a mail server it says so and cannot send", async () => {
  show({ ready: false });
  expect(await screen.findByText(/fill in the mail server under Email & sign-in/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "E-mail me now" }).disabled).toBe(true);
});

test("a failed e-mail: the reason, when it is tried again, and that nothing is lost", async () => {
  show({ lastError: "No answer.", tryAgain: "2027-01-04T05:32:00Z", waiting: 4 });
  expect(await screen.findByText(/not taken: No answer\. It is tried again at .* with all 4 waiting messages/)).toBeTruthy();
});

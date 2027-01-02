import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { webcrypto } from "crypto";
import CloneCard from "./CloneCard";
import FreshBuild from "./FreshBuild";

const mockApi = jest.fn();
const mockAsk = jest.fn();
jest.mock("./api", () => ({ api: (...a) => mockApi(...a) }));
jest.mock("./dialog/DialogProvider", () => ({ useDialog: () => mockAsk }));

const words = { truth: "Lost with the server.", pass: "Write it down.", upload: "One file.", check: "Changes nothing.", test: "Beside.", import: "Everything is replaced.", back: "b", forget: "f", live: "Only one.", retire: "r", wide: "w", steps: ["Step one"], cannot: ["DNS"] };
const base = {
  hold: "",
  pass: "2027-01-02T10:00:00.000Z",
  files: [{ file: "drishtiai-full-2027-01-01-230000.dbk", at: "2027-01-01T17:30:00.000Z", bytes: 9e7, still: true, href: "/api/admin/vault/backups/x.dbk", sent: false }],
  job: null,
  night: { on: true },
  drive: { account: "", folder: "", ok: false, wide: false, refused: false, error: "", free: null, last: null, keepDays: 0, used: 0, copies: 0 },
  plan: null,
  standby: "",
  ready: null,
  words,
};
const calls = () => mockApi.mock.calls.filter(([, o]) => o).map(([p, o]) => [p.replace("/api/admin/vault/", ""), o.body]);
beforeEach(() => {
  mockApi.mockReset();
  mockAsk.mockReset();
  mockApi.mockImplementation(async () => ({ full: base }));
});

test("two buttons side by side; without a passphrase the first asks for one, twice, and then makes the backup", async () => {
  render(<CloneCard full={{ ...base, pass: "", files: [] }} />);
  expect(screen.getByRole("button", { name: "Upload Database" }).disabled).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Backup Database" }));
  expect(calls()).toEqual([]);
  fireEvent.change(screen.getByLabelText("Backup passphrase"), { target: { value: "a made-up passphrase" } });
  fireEvent.change(screen.getByLabelText("Again"), { target: { value: "a made-up passphrase" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(calls().map((c) => c[0])).toEqual(["do/passphrase", "do/full"]));
  expect(screen.queryByLabelText("Backup passphrase")).toBeNull();
});

test("a file goes up in pieces, a broken piece is sent again, and it is looked at before anything changes", async () => {
  const size = 5 * 1024 * 1024;
  const file = new File([new Uint8Array(8)], "b.dbk");
  Object.defineProperty(file, "size", { value: size });
  file.slice = (a, b) => ({ arrayBuffer: async () => new ArrayBuffer(Math.min(b, size) - a) });
  Object.defineProperty(window, "crypto", { value: webcrypto, configurable: true });
  let broken = 0;
  const pieces = [];
  mockApi.mockImplementation(async (p, o) => {
    if (p.endsWith("do/upload")) return { have: 0 };
    if (p.includes("/piece")) {
      const at = Number(new URLSearchParams(p.split("?")[1]).get("at"));
      pieces.push(at);
      if (at > 0 && !broken++) throw Object.assign(new Error("line"), { status: 0 });
      return { have: at + o.body.byteLength };
    }
    return { full: base };
  });
  const { container } = render(<CloneCard full={base} />);
  fireEvent.click(screen.getByRole("button", { name: "Upload Database" }));
  await act(async () => {
    fireEvent.change(container.querySelector('input[type="file"]'), { target: { files: [file] } });
  });
  await waitFor(() => expect(screen.getByRole("button", { name: "Check this file" })).toBeTruthy(), { timeout: 4000 });
  expect(pieces).toEqual([0, 4 * 1024 * 1024, 4 * 1024 * 1024]);
  expect(calls().some(([w]) => w === "do/import")).toBe(false);
});

test("the import asks for the passphrase and the word, and the clone check's lines are shown", async () => {
  const summary = { at: "2027-01-01T17:30:00.000Z", commit: "abc12345", records: 125000, collections: 40, files: 12, settings: ["RATE_USER_PER_MIN"] };
  const done = { what: "The check", kind: "check", step: "", ended: "x", error: "", done: null, result: { ok: true, problems: [], summary, file: "upload.dbk" } };
  const view = render(<CloneCard full={{ ...base, job: done }} />);
  expect(screen.getByText(/1,25,000 records in 40 collections, 12 files, settings RATE_USER_PER_MIN/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Import it" }));
  fireEvent.change(screen.getByLabelText("Backup passphrase"), { target: { value: "p" } });
  fireEvent.change(screen.getByLabelText("Type IMPORT"), { target: { value: "IMPORT" } });
  fireEvent.click(screen.getByRole("button", { name: "Import" }));
  await waitFor(() => expect(calls()).toEqual([["do/import", { file: "upload.dbk", pass: "p", word: "IMPORT" }]]));
  view.rerender(<CloneCard full={{ ...base, job: { ...done, kind: "check", result: { ok: false, problems: ["The disk is too small."], summary, file: "upload.dbk" } } }} />);
  expect(screen.getByText("✗ The disk is too small.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Import it" })).toBeNull();
});

test("in standby: what to look at first, and live only after the owner's yes; the band stands on every page", async () => {
  const ready = [{ what: "Zerodha", ok: false, text: "not signed in on this server yet" }];
  render(<CloneCard full={{ ...base, standby: "This copy was imported.", ready }} />);
  expect(screen.getByText(/not signed in on this server yet/)).toBeTruthy();
  mockAsk.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Make this server live" })));
  expect(calls()).toEqual([]);
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Make this server live" })));
  expect(calls()).toEqual([["do/live", { sure: true }]]);
  mockApi.mockResolvedValue({ build: "1", standby: "It sends no automatic order." });
  render(<FreshBuild reload={() => {}} />);
  expect(await screen.findByText("Standby: this copy is not live.")).toBeTruthy();
});

test("Google Drive: what is missing is listed; the connection, the last copy and a closed folder are said plainly", async () => {
  const view = render(<CloneCard full={base} />);
  expect(screen.getByText("Step one")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Set account and folder" }));
  fireEvent.change(screen.getByLabelText("Google account"), { target: { value: "asha@example.com" } });
  fireEvent.change(screen.getByLabelText("Link of the Backup folder"), { target: { value: "https://drive.google.com/drive/folders/F" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(calls()).toEqual([["do/drive", { account: "asha@example.com", folder: "https://drive.google.com/drive/folders/F" }]]));
  const drive = { ...base.drive, account: "asha@example.com", folder: "F", ok: true, free: 9e9, copies: 3, used: 3e8, last: { at: "2027-01-01T17:35:00.000Z", bytes: 9e7 } };
  view.rerender(<CloneCard full={{ ...base, drive }} />);
  expect(screen.getByText(/last copy 1 Jan, 11:05 pm, 90.0 MB, checked · 3 copies, 300.0 MB · 9.0 GB free/i)).toBeTruthy();
  expect(screen.queryByText("Step one")).toBeNull();
  expect(screen.getByRole("button", { name: "Save to Google Drive" }).disabled).toBe(false);
  view.rerender(<CloneCard full={{ ...base, drive: { ...drive, ok: false, refused: true, error: "The app may not write into that folder." } }} />);
  expect(screen.getByRole("button", { name: "Use the wider permission" }).disabled).toBe(false);
});

import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import AiSettings from "./AiSettings";

const MODELS = [
  { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", note: "Default — fast and strong" },
  { id: "claude-opus-5-5", name: "Claude Opus 5.5", note: "Deeper reasoning" },
];
const NV_MODELS = [
  { id: "nvidia/nemotron-3-ultra-550b-a55b", name: "Nemotron 3 Ultra 550B" },
  { id: "deepseek-ai/deepseek-v4-pro", name: "DeepSeek V4 Pro" },
];
const provider = (id, name, extra = {}) => ({ id, name, family: name, configured: false, keyHint: "", model: "", models: [], listedAt: null, lastTest: null, search: true, keyExample: "sk-…", console: "console", consoleUrl: "https://example.com", steps: ["Sign in."], ...extra });
const status = (model) => ({
  configured: true,
  provider: "anthropic",
  providerName: "Anthropic",
  keyHint: "sk-ant-…abcd",
  model,
  modelName: MODELS.find((m) => m.id === model).name,
  models: MODELS,
  providers: [provider("nvidia", "NVIDIA", { free: true, search: false, model: "nvidia/nemotron-3-ultra-550b-a55b", models: NV_MODELS }), provider("anthropic", "Anthropic", { configured: true, keyHint: "sk-ant-…abcd", model, models: MODELS }), provider("openai", "OpenAI", { configured: true, model: "gpt-5.6-sol", models: [{ id: "gpt-5.6-sol", name: "GPT-5.6 Sol" }] }), provider("deepseek", "DeepSeek", { search: false })],
  names: {},
  searchBy: "anthropic",
  searchByName: "Anthropic",
  defaultModel: { provider: "anthropic", model, name: MODELS.find((m) => m.id === model).name, company: "Anthropic", ready: true },
  recommended: { provider: "anthropic", model: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
  fallback: true,
  chain: [
    { provider: "anthropic", model, name: MODELS.find((m) => m.id === model).name, company: "Anthropic" },
    { provider: "openai", model: "gpt-5.6-sol", name: "GPT-5.6 Sol", company: "OpenAI" },
  ],
  lastTest: null,
  live: null,
  version: 3,
  fallbackProvider: "anthropic",
  freeAuto: true,
});
const freeStatus = () => ({
  ...status("claude-sonnet-5-5"),
  provider: "nvidia",
  providerName: "NVIDIA",
  model: "nvidia/nemotron-3-ultra-550b-a55b",
  modelName: "Nemotron 3 Ultra 550B",
  defaultModel: { provider: "nvidia", model: "nvidia/nemotron-3-ultra-550b-a55b", name: "Nemotron 3 Ultra 550B", company: "NVIDIA", ready: true, free: true },
  chain: [
    { provider: "nvidia", model: "nvidia/nemotron-3-ultra-550b-a55b", name: "Nemotron 3 Ultra 550B", company: "NVIDIA", free: true },
    { provider: "nvidia", model: "deepseek-ai/deepseek-v4-pro", name: "DeepSeek V4 Pro", company: "NVIDIA", free: true },
    { provider: "anthropic", model: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", company: "Anthropic", free: false },
  ],
});
let mockStatus;
const mockCalls = [];
jest.mock("./api", () => ({
  api: (url, opts = {}) => {
    mockCalls.push([url, opts.method || "GET", opts.body]);
    if (url === "/api/admin/ai/settings" && opts.method === "PUT") {
      const b = opts.body || {};
      if (b.model) mockStatus = status(b.model);
      if (typeof b.fallback === "boolean") mockStatus = { ...mockStatus, fallback: b.fallback };
      if (b.fallbackProvider) mockStatus = { ...mockStatus, fallbackProvider: b.fallbackProvider };
      if (typeof b.freeAuto === "boolean") mockStatus = { ...mockStatus, freeAuto: b.freeAuto };
    }
    return Promise.resolve(mockStatus);
  },
}));
jest.mock("./AiUsage", () => () => null); // it reads another address and has its own test
jest.mock("./Shell", () => ({ children }) => <div>{children}</div>);
const settle = () => act(async () => new Promise((r) => setTimeout(r, 20)));
beforeEach(() => {
  mockCalls.length = 0;
});

test("the default model: Claude Sonnet 5.5, marked recommended, with the fallback order", async () => {
  mockStatus = status("claude-sonnet-5-5");
  render(<AiSettings />);
  await settle();
  expect(screen.getByRole("heading", { name: "Default model" })).toBeTruthy();
  expect(screen.getByText("Recommended default")).toBeTruthy();
  expect(screen.getByText("answers on every page")).toBeTruthy();
  expect(screen.getByText(/Order now: Claude Sonnet 5.5 \(Anthropic\) → GPT-5.6 Sol \(OpenAI\)/)).toBeTruthy();
  expect(screen.getByRole("option", { name: "Claude Sonnet 5.5 (recommended)" })).toBeTruthy();
});

test("another default model can be picked, and one click goes back to Sonnet 5.5", async () => {
  mockStatus = status("claude-sonnet-5-5");
  render(<AiSettings />);
  await settle();
  fireEvent.change(document.getElementById("ai-model"), { target: { value: "claude-opus-5-5" } });
  await settle();
  expect(mockCalls.some(([u, m, b]) => u === "/api/admin/ai/settings" && m === "PUT" && b.provider === "anthropic" && b.model === "claude-opus-5-5")).toBe(true);
  const back = screen.getByRole("button", { name: "Back to Claude Sonnet 5.5" });
  fireEvent.click(back);
  await settle();
  expect(mockCalls.some(([u, m, b]) => u === "/api/admin/ai/settings" && m === "PUT" && b.model === "claude-sonnet-5-5")).toBe(true);
  expect(screen.getByText("Recommended default")).toBeTruthy();
});

test("the fallback switch is saved", async () => {
  mockStatus = status("claude-sonnet-5-5");
  render(<AiSettings />);
  await settle();
  fireEvent.click(screen.getByRole("checkbox", { name: /Fallback/ }));
  await settle();
  expect(mockCalls.some(([u, m, b]) => u === "/api/admin/ai/settings" && m === "PUT" && b.fallback === false)).toBe(true);
});

test("no free-first setup: the default model card alone, with the company asked first when it fails", async () => {
  mockStatus = status("claude-sonnet-5-5");
  render(<AiSettings />);
  await settle();
  expect(screen.queryByText(/Free models first/)).toBeNull();
  expect(screen.queryByText(/Free NVIDIA models go first/)).toBeNull();
  expect(document.getElementById("nv-key")).toBeNull();
  expect([...document.getElementById("ai-company").options].some((o) => o.value === "nvidia")).toBe(true); // a company like the others
  // the stand-in is a paid company
  const fb = document.getElementById("ai-fallback-co");
  expect([...fb.options].some((o) => o.value === "nvidia")).toBe(false);
  expect([...fb.options].some((o) => o.value === "anthropic")).toBe(false); // the default itself
  expect(fb.value).toBe("openai"); // the next in the order, as the server has it
  fireEvent.change(fb, { target: { value: "openai" } });
  await settle();
  expect(mockCalls.some(([u, m, b]) => u === "/api/admin/ai/settings" && m === "PUT" && b.fallbackProvider === "openai")).toBe(true);
  expect(screen.getByText("OpenAI is asked first when the default model fails.")).toBeTruthy();
  // no free company has a key: its switch is not shown; with the fallback off there is no stand-in to choose
  expect(screen.queryByRole("checkbox", { name: /A free model may work on its own/ })).toBeNull();
  fireEvent.click(screen.getByRole("checkbox", { name: /Fallback/ }));
  await settle();
  expect(document.getElementById("ai-fallback-co")).toBeNull();
});

test("a free company with a key: whether it may work on its own is saved", async () => {
  mockStatus = freeStatus();
  mockStatus.providers = mockStatus.providers.map((p) => (p.id === "nvidia" ? { ...p, configured: true } : p));
  render(<AiSettings />);
  await settle();
  expect(screen.getByText(/Order now: Nemotron 3 Ultra 550B \(NVIDIA\) → DeepSeek V4 Pro \(NVIDIA\) → Claude Sonnet 5.5 \(Anthropic\)/)).toBeTruthy();
  fireEvent.click(screen.getByRole("checkbox", { name: /A free model may work on its own/ }));
  await settle();
  expect(mockCalls.some(([u, m, b]) => u === "/api/admin/ai/settings" && m === "PUT" && b.freeAuto === false)).toBe(true);
});

test("28 Dec 2026: a failed test does not hide Use, Test and Remove for a key that is saved", async () => {
  const s = status("claude-sonnet-5-5");
  mockStatus = { ...s, providers: s.providers.map((p) => (p.id === "anthropic" ? { ...p, lastTest: { ok: false, at: "2026-12-28T04:00:00Z", error: "overloaded" } } : p)) };
  render(<AiSettings />);
  await settle();
  fireEvent.click([...document.querySelectorAll(".ais-chip")].find((x) => /Anthropic/.test(x.textContent)));
  expect(screen.getByRole("button", { name: "Test" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Remove" })).toBeTruthy();
});

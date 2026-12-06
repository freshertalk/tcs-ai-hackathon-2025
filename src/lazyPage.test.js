// Pages loaded on demand (6 Dec 2026, speed v1): a failed download is tried again by itself, a page that still fails can
// be tried again, a page fetched ahead of time is drawn at once, a page open across a deploy reloads once (never in a
// loop), and the background queue stays off on 2G or when the device asks to save data.
import React, { Suspense } from "react";
import { act, render, screen } from "@testing-library/react";
import { isChunkError, lazyPage, preloadQuietly, reloadOnce, retryFailedPages, withRetry } from "./lazyPage";

const chunkError = (msg = "Loading chunk 42 failed.\n(timeout: https://x/static/js/42.js)") => {
  const e = new Error(msg);
  e.name = "ChunkLoadError";
  e.type = "timeout";
  return e;
};

class Boundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <button
          type="button"
          onClick={() => {
            retryFailedPages();
            this.setState({ error: null });
          }}
        >
          retry: {isChunkError(this.state.error) ? "chunk" : "other"}
        </button>
      );
    }
    return this.props.children;
  }
}

// the retry waits are timers (0 ms here): let them run
const flush = async () => {
  for (let i = 0; i < 5; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
};

let consoleError;
beforeEach(() => {
  consoleError = jest.spyOn(console, "error").mockImplementation(() => {});
  window.sessionStorage.clear();
});
afterEach(() => consoleError.mockRestore());

test("isChunkError knows webpack's script and stylesheet failures, and nothing else", () => {
  expect(isChunkError(chunkError())).toBe(true);
  expect(isChunkError(new Error("Loading CSS chunk 874 failed.\n(/static/css/874.css)"))).toBe(true);
  expect(isChunkError(new Error("Cannot read properties of undefined"))).toBe(false);
  expect(isChunkError(null)).toBe(false);
});

test("withRetry tries a failed download again (and only a download)", async () => {
  let calls = 0;
  const flaky = () => (++calls < 3 ? Promise.reject(chunkError()) : Promise.resolve({ default: "ok" }));
  await expect(withRetry(flaky, [0, 0])).resolves.toEqual({ default: "ok" });
  expect(calls).toBe(3);

  let other = 0;
  const broken = () => {
    other += 1;
    return Promise.reject(new TypeError("a bug, not the network"));
  };
  await expect(withRetry(broken, [0, 0])).rejects.toThrow("a bug");
  expect(other).toBe(1);

  let always = 0;
  await expect(
    withRetry(() => {
      always += 1;
      return Promise.reject(chunkError());
    }, [0, 0])
  ).rejects.toThrow("Loading chunk");
  expect(always).toBe(3);
});

test("a page that still fails shows the error; trying again downloads it afresh and draws it", async () => {
  let ok = false;
  const Page = lazyPage(() => (ok ? Promise.resolve({ default: () => <p>the page</p> }) : Promise.reject(chunkError())), { waits: [0, 0], reload: false });
  render(
    <Boundary>
      <Suspense fallback={<p>loading</p>}>
        <Page />
      </Suspense>
    </Boundary>
  );
  await flush();
  expect(screen.getByRole("button").textContent).toBe("retry: chunk");
  ok = true;
  await act(async () => screen.getByRole("button").click());
  await flush();
  expect(screen.getByText("the page")).toBeTruthy();
});

test("a page fetched ahead of time is drawn at once, without the loading line; props pass through", async () => {
  const Page = lazyPage(() => Promise.resolve({ default: ({ who }) => <p>hello {who}</p> }));
  await Page.preload();
  render(
    <Suspense fallback={<p>loading</p>}>
      <Page who="Vinay" />
    </Suspense>
  );
  expect(screen.queryByText("loading")).toBeNull();
  expect(screen.getByText("hello Vinay")).toBeTruthy();
});

test("preload never rejects, even when the download fails", async () => {
  const Page = lazyPage(() => Promise.reject(chunkError()), { waits: [0, 0], reload: false });
  await expect(Page.preload()).resolves.toBeNull();
});

test("reloadOnce reloads a page open across a deploy once, and not again within two minutes", () => {
  const reload = jest.fn();
  const original = window.location;
  delete window.location;
  window.location = { ...original, reload };
  try {
    expect(reloadOnce(1_000_000)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(reloadOnce(1_000_000 + 60_000)).toBe(false); // a minute later: the error screen instead of a loop
    expect(reload).toHaveBeenCalledTimes(1);
    expect(reloadOnce(1_000_000 + 3 * 60_000)).toBe(true); // much later: allowed again
  } finally {
    window.location = original;
  }
});

test("the background queue fetches one page after another, and stays off when the device saves data or is on 2G", async () => {
  jest.useFakeTimers();
  try {
    const order = [];
    const make = (name) => () => {
      order.push(name);
      return Promise.resolve();
    };
    preloadQuietly([make("a"), make("b"), make("c")], { startAfterMs: 10, gapMs: 10 });
    for (let i = 0; i < 20; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await act(async () => {
        jest.advanceTimersByTime(300);
        await Promise.resolve();
      });
    }
    expect(order).toEqual(["a", "b", "c"]);

    const stopNoop = jest.fn();
    Object.defineProperty(navigator, "connection", { configurable: true, value: { saveData: true } });
    preloadQuietly([stopNoop], { startAfterMs: 0 });
    Object.defineProperty(navigator, "connection", { configurable: true, value: { effectiveType: "slow-2g" } });
    preloadQuietly([stopNoop], { startAfterMs: 0 });
    await act(async () => {
      jest.advanceTimersByTime(5000);
    });
    expect(stopNoop).not.toHaveBeenCalled();
  } finally {
    delete navigator.connection;
    jest.useRealTimers();
  }
});

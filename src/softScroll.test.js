import { glideTo, scrollerOf, softScroll } from "./softScroll";

// jsdom has no layout: the sizes, the frames and the position are given here
let frames;
let now;
let calm;
const size = (el, scrollHeight, clientHeight, at = 0) => {
  let y = at;
  Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => scrollHeight });
  Object.defineProperty(el, "clientHeight", { configurable: true, get: () => clientHeight });
  Object.defineProperty(el, "scrollTop", { configurable: true, get: () => y, set: (v) => (y = Math.round(Math.min(scrollHeight - clientHeight, Math.max(0, v)))) });
  el.scrollTo = (o) => (el.scrollTop = o.top);
};
const page = document.documentElement;
const tick = (ms = 16, n = 1) => {
  for (let i = 0; i < n; i += 1) {
    now += ms;
    const list = frames;
    frames = [];
    list.forEach((f) => f(now));
  }
};
const wheel = (over, target = document.body) => {
  const e = new WheelEvent("wheel", { deltaY: 100, bubbles: true, cancelable: true, ...over });
  target.dispatchEvent(e);
  return e;
};
let off;
beforeEach(() => {
  frames = [];
  now = 1000;
  calm = false;
  Object.defineProperty(document, "scrollingElement", { configurable: true, value: page });
  size(page, 5000, 800);
  window.scrollTo = (o) => (page.scrollTop = o.top);
  window.matchMedia = () => ({ matches: calm });
  jest.spyOn(window, "requestAnimationFrame").mockImplementation((f) => frames.push(f));
  jest.spyOn(window, "cancelAnimationFrame").mockImplementation(() => (frames = []));
  jest.spyOn(window.performance, "now").mockImplementation(() => now);
});
afterEach(() => {
  if (off) off();
  off = null;
  document.body.innerHTML = "";
  document.body.style.overflowY = "";
  jest.restoreAllMocks();
});

test("one turn of the wheel: the page leaves at once, slows down and rests exactly where the browser would have put it", () => {
  off = softScroll({ tau: 360 });
  expect(wheel({ deltaY: 600 }).defaultPrevented).toBe(true);
  tick();
  const first = page.scrollTop;
  expect(first).toBeGreaterThan(10);
  tick(16, 62); // one second
  expect(page.scrollTop).toBeGreaterThan(520);
  expect(page.scrollTop).toBeLessThan(600);
  tick(16, 200);
  expect(page.scrollTop).toBe(600);
  expect(frames).toHaveLength(0); // nothing runs while the page rests
});

test("turns add up, turning back answers at once, and the ends of the page hold", () => {
  off = softScroll({ tau: 200 });
  wheel({ deltaY: 300 });
  tick(16, 3);
  wheel({ deltaY: 300 });
  tick(16, 300);
  expect(page.scrollTop).toBe(600);
  wheel({ deltaY: 900 });
  tick(16, 4);
  const was = page.scrollTop;
  wheel({ deltaY: -200 });
  tick(16, 1);
  expect(page.scrollTop).toBeLessThan(was);
  tick(16, 300);
  expect(page.scrollTop).toBe(Math.round(was - 200));
  for (let i = 0; i < 12; i += 1) wheel({ deltaY: 900 });
  tick(16, 300);
  expect(page.scrollTop).toBe(4200);
});

test("left alone: zoom, sideways, a wheel a chart has taken, less motion, and a page held still by a dialog", () => {
  let on = true;
  off = softScroll({ on: () => on });
  for (const o of [{ ctrlKey: true }, { shiftKey: true }, { deltaX: 200, deltaY: 5 }, { deltaY: 0 }]) expect(wheel(o).defaultPrevented).toBe(false);
  const chart = document.body.appendChild(document.createElement("div"));
  chart.addEventListener("wheel", (e) => e.preventDefault());
  wheel({}, chart);
  expect(frames).toHaveLength(0);
  document.body.style.overflowY = "hidden";
  expect(wheel().defaultPrevented).toBe(false);
  document.body.style.overflowY = "";
  on = false;
  expect(wheel().defaultPrevented).toBe(false);
  expect(page.scrollTop).toBe(0);
});

test("a list with room glides by itself; at its end the page goes on, unless the list keeps the wheel", () => {
  const list = document.body.appendChild(document.createElement("div"));
  list.style.overflowY = "auto";
  size(list, 1000, 300);
  const row = list.appendChild(document.createElement("p"));
  expect(scrollerOf(row, 100)).toBe(list);
  off = softScroll();
  wheel({}, row);
  tick(16, 300);
  expect([list.scrollTop, page.scrollTop]).toEqual([100, 0]);
  list.scrollTop = 700;
  expect(scrollerOf(row, 100)).toBe(page);
  // (jsdom does not know overscroll-behavior: the answer is given)
  const real = window.getComputedStyle.bind(window);
  jest.spyOn(window, "getComputedStyle").mockImplementation((el) => (el === list ? { overflowY: "auto", overscrollBehaviorY: "contain" } : real(el)));
  expect(scrollerOf(row, 100)).toBeNull();
  expect(scrollerOf(row, -100)).toBe(list);
});

test("your own key or press ends the glide; a jump the page makes ends it; a small settling above is followed", () => {
  off = softScroll({ tau: 300 });
  wheel({ deltaY: 900 });
  tick(16, 5);
  const y = page.scrollTop;
  window.dispatchEvent(new Event("pointerdown"));
  tick(16, 50);
  expect(page.scrollTop).toBe(y);
  wheel({ deltaY: 300 });
  tick(16, 3);
  page.scrollTop += 40; // a block above grew: the browser kept what you read in place
  tick(16, 300);
  expect(page.scrollTop).toBe(y + 340);
  wheel({ deltaY: 300 });
  tick(16, 3);
  page.scrollTop = 3000; // a link to another part
  tick(16, 100);
  expect(page.scrollTop).toBe(3000);
});

test("when the frames come slowly the visit goes back to the browser's own scroll, with nothing left undone", () => {
  off = softScroll({ tau: 400 });
  for (let i = 0; i < 6; i += 1) {
    wheel({ deltaY: 300 });
    tick(70, 12);
  }
  tick(70, 40);
  expect(page.scrollTop).toBeGreaterThan(0);
  expect(wheel().defaultPrevented).toBe(false);
});

test("the way to a section arrives exactly; at once for a visitor who asks for less motion; your own wheel ends it", () => {
  glideTo(2000, 800);
  tick(16, 60);
  expect(page.scrollTop).toBe(2000);
  expect(frames).toHaveLength(0);
  calm = true;
  glideTo(500);
  expect(page.scrollTop).toBe(500);
  calm = false;
  glideTo(3000);
  tick(16, 30);
  const y = page.scrollTop;
  window.dispatchEvent(new Event("wheel"));
  tick(16, 60);
  expect(page.scrollTop).toBe(y);
});

test("a pointer moved onto a list while the page still glides scrolls the list; one that rests goes on with the page", () => {
  const list = document.body.appendChild(document.createElement("div"));
  list.style.overflowY = "auto";
  size(list, 1000, 300);
  off = softScroll({ tau: 300 });
  wheel({ deltaY: 400, clientX: 200, clientY: 300 });
  tick(16, 5);
  wheel({ deltaY: 100, clientX: 202, clientY: 300 }, list); // the page brought the list under a resting pointer
  tick(16, 5);
  expect(list.scrollTop).toBe(0);
  wheel({ deltaY: 100, clientX: 600, clientY: 320 }, list);
  tick(16, 300);
  expect(list.scrollTop).toBe(100);
});

test("a touchpad's flick is the browser's own from first to last, its large turns too; and a dialog that opens ends the glide", () => {
  off = softScroll({ tau: 300 });
  for (const dy of [8, 40, 90, 120, 90, 60, 30, 10, 3]) {
    expect(wheel({ deltaY: dy }).defaultPrevented).toBe(false);
    tick(16);
  }
  expect(frames).toHaveLength(0);
  // a flick that opens with a large turn: taken for a wheel only until its first small one
  tick(300);
  expect(wheel({ deltaY: 90 }).defaultPrevented).toBe(true);
  tick(16);
  expect(wheel({ deltaY: 45 }).defaultPrevented).toBe(false);
  expect(frames).toHaveLength(0);
  expect(wheel({ deltaY: 90 }).defaultPrevented).toBe(false);
  // and one of large turns only is known by their uneven sizes, at the second
  tick(300);
  expect(wheel({ deltaY: 120 }).defaultPrevented).toBe(true);
  tick(8);
  expect(wheel({ deltaY: 109 }).defaultPrevented).toBe(false);
  // the notches of a wheel are alike, or come two at once
  tick(300);
  for (const dy of [100, 100, 200, 100]) {
    expect(wheel({ deltaY: dy }).defaultPrevented).toBe(true);
    tick(16);
  }
  window.dispatchEvent(new Event("pointerdown"));
  // the fingers are off: a mouse's wheel is soft again
  tick(300);
  page.scrollTop = 0;
  expect(wheel({ deltaY: 600 }).defaultPrevented).toBe(true);
  tick(16, 4);
  document.body.style.overflowY = "hidden";
  const y = page.scrollTop;
  tick(16, 50);
  expect(page.scrollTop).toBe(y);
});

test("1 Jan 2027, softer: a turn comes in over a few frames (no step in the speed), and the page is put on whole screen pixels", () => {
  off = softScroll({ tau: 420 });
  const seen = [];
  const plain = page.scrollTo;
  page.scrollTo = (o) => {
    seen.push(o.top);
    plain(o);
  };
  Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 2 });
  wheel({ deltaY: 600 });
  tick(16, 40);
  const steps = seen.map((y, i) => y - (seen[i - 1] || 0));
  expect(steps[1]).toBeGreaterThan(steps[0]); // the speed rises first
  expect(steps[39]).toBeLessThan(steps[3]); // and then falls
  expect(seen.every((y) => Number.isInteger(y * 2))).toBe(true); // half a CSS pixel is one pixel of this screen
  tick(16, 400);
  expect(page.scrollTop).toBe(600);
  Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 1 });
  // a longer way to a section takes longer, within bounds
  glideTo(2100);
  tick(16, 50); // 800 ms: a way of 2000 px takes about a second
  expect(page.scrollTop).toBeLessThan(2100);
  tick(16, 20);
  expect(page.scrollTop).toBe(2100);
});

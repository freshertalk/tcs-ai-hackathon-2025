import { arrowTabs, glide, holdHeight, slideTabs, reach } from "./flow";

let anims;
beforeEach(() => {
  jest.useFakeTimers();
  anims = [];
  window.localStorage.clear();
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  window.requestAnimationFrame = (f) => setTimeout(f, 16);
  Element.prototype.animate = function animate(frames, opts) {
    const done = {};
    anims.push({ el: this, frames, opts, done });
    return done;
  };
  document.body.innerHTML =
    '<div class="adm"><div class="wk-tabs"><button aria-selected="true">One</button><button aria-selected="false">Two</button></div><section id="part"></section></div>';
});
afterEach(() => {
  delete Element.prototype.animate;
  jest.useRealTimers();
});
const adm = () => document.querySelector(".adm");

test("scrolling glides only while motion is on", () => {
  expect(glide()).toBe("smooth");
  adm().setAttribute("data-motion", "off");
  expect(glide()).toBe("auto");
});

test("the line slides from the tab that was open to the one pressed, and not with motion off", () => {
  const stop = slideTabs();
  const [one, two] = document.querySelectorAll("button");
  one.getBoundingClientRect = () => ({ left: 0, top: 0, width: 40 });
  two.getBoundingClientRect = () => ({ left: 60, top: 0, width: 80 });
  const press = (from, to) => {
    to.click();
    from.setAttribute("aria-selected", "false");
    to.setAttribute("aria-selected", "true");
    jest.advanceTimersByTime(400);
  };
  press(one, two);
  expect(anims).toHaveLength(1);
  expect(anims[0].el).toBe(two);
  expect(anims[0].opts.pseudoElement).toBe("::after");
  expect(anims[0].frames[0].transform).toBe("translateX(-80px) scaleX(0.5)");
  adm().setAttribute("data-motion", "off");
  press(two, one);
  expect(anims).toHaveLength(1);
  stop();
});

test("the fill of a segmented control slides behind the words, and the button has its own colour again when it is there", () => {
  adm().innerHTML = '<div class="wb-seg"><button aria-pressed="true">One</button><button aria-pressed="false">Two</button></div><div class="jp-chips"><button aria-pressed="true">A</button><button aria-pressed="false">B</button></div>';
  const stop = slideTabs();
  const [one, two, a, b] = document.querySelectorAll("button");
  one.getBoundingClientRect = () => ({ left: 0, top: 0, width: 40 });
  two.getBoundingClientRect = () => ({ left: 40, top: 0, width: 40 });
  one.style.backgroundColor = "transparent";
  two.click();
  one.setAttribute("aria-pressed", "false");
  two.setAttribute("aria-pressed", "true");
  jest.advanceTimersByTime(400);
  expect(anims.map((x) => x.opts.pseudoElement)).toEqual(["::before", undefined]);
  expect(anims[0].el).toBe(two);
  expect(anims[0].frames[0].transform).toBe("translateX(-40px) scaleX(1)");
  expect([two.hasAttribute("data-slides"), two.parentElement.hasAttribute("data-sliding")]).toEqual([true, true]);
  anims[1].done.onfinish();
  expect([two.hasAttribute("data-slides"), two.parentElement.hasAttribute("data-sliding")]).toEqual([false, false]);
  // buttons with a ground of their own, and loose chips, light by themselves
  two.style.backgroundColor = "rgb(255, 255, 255)";
  one.click();
  one.setAttribute("aria-pressed", "true");
  two.setAttribute("aria-pressed", "false");
  jest.advanceTimersByTime(400);
  expect(anims).toHaveLength(2);
  b.click();
  a.setAttribute("aria-pressed", "false");
  b.setAttribute("aria-pressed", "true");
  jest.advanceTimersByTime(400);
  expect(anims).toHaveLength(2);
  stop();
});

test("the arrow keys, Home and End move along a row of tabs without opening one, and leave other keys alone", () => {
  adm().innerHTML = '<div role="tablist"><button role="tab">One</button><button role="tab" disabled>Two</button><button role="tab">Three</button></div><input />';
  const stop = arrowTabs();
  const opened = jest.fn();
  adm().addEventListener("click", opened);
  const [one, , three] = document.querySelectorAll("button");
  const key = (k, more = {}) => document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more }));
  one.focus();
  expect(key("ArrowRight")).toBe(false);
  expect(document.activeElement).toBe(three);
  key("ArrowRight");
  expect(document.activeElement).toBe(one);
  key("End");
  expect(document.activeElement).toBe(three);
  key("Home");
  expect(document.activeElement).toBe(one);
  expect(key("ArrowRight", { ctrlKey: true })).toBe(true);
  expect(key("a")).toBe(true);
  expect(document.activeElement).toBe(one);
  document.querySelector("input").focus();
  expect(key("ArrowLeft")).toBe(true);
  expect(opened).not.toHaveBeenCalled();
  stop();
});

test("a part keeps the height of the last visit until its figures are there, then lets go", () => {
  const el = document.getElementById("part");
  el.getBoundingClientRect = () => ({ height: 503.4 });
  holdHeight("x", 1000)(el);
  expect(el.style.minHeight).toBe("");
  jest.advanceTimersByTime(1000);
  holdHeight("x", 1000)(el);
  expect(el.style.minHeight).toBe("503px");
  jest.advanceTimersByTime(1000);
  expect(el.style.minHeight).toBe("");
});

test("on the very first visit a part keeps the height it is given, by the width of the screen", () => {
  const el = document.getElementById("part");
  window.innerWidth = 390;
  holdHeight("first", 1000, [1100, 560])(el);
  expect(el.style.minHeight).toBe("1100px");
  jest.advanceTimersByTime(1000);
  expect(el.style.minHeight).toBe("");
  window.innerWidth = 1024;
  holdHeight("three", 1000, [800, 1100, 630])(el);
  expect(el.style.minHeight).toBe("1100px");
  window.innerWidth = 1440;
  holdHeight("three", 1000, [800, 1100, 630])(el);
  expect(el.style.minHeight).toBe("630px");
  window.innerWidth = 1024;
});

test("reach: a far part of a long page is gone to at once, put right when it moves, and left alone once you scroll yourself", () => {
  jest.useFakeTimers();
  const el = document.createElement("section");
  document.body.appendChild(el);
  let top = 40000;
  el.getBoundingClientRect = () => ({ top });
  const calls = [];
  el.scrollIntoView = (o) => {
    calls.push(o.behavior);
    top = 0;
  };
  reach(el);
  expect(calls).toEqual(["instant"]);
  top = 5000; // the chapters above it were drawn and are taller than guessed
  jest.advanceTimersByTime(40);
  expect(top).toBe(0);
  expect(calls.length).toBe(2);
  window.dispatchEvent(new Event("wheel"));
  top = 300;
  jest.advanceTimersByTime(2000);
  expect(top).toBe(300);
  el.remove();
  jest.useRealTimers();
});

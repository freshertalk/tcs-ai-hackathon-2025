import { glide, holdHeight, slideTabs } from "./flow";

let anims;
beforeEach(() => {
  jest.useFakeTimers();
  anims = [];
  window.localStorage.clear();
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  window.requestAnimationFrame = (f) => setTimeout(f, 16);
  Element.prototype.animate = function animate(frames, opts) {
    anims.push({ el: this, frames, opts });
    return {};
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

import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { AnimatePresence, Counter, MaskLine, motion, Reveal, SplitWords } from "./motion";

global.IS_REACT_ACT_ENVIRONMENT = true;
let box;
let root;
let runs;
let watched;
beforeEach(() => {
  runs = [];
  watched = [];
  Element.prototype.animate = function animate(frames, opts) {
    const a = { el: this, frames, opts, cancel: jest.fn(), pause: jest.fn(), play: jest.fn(), onfinish: null };
    runs.push(a);
    return a;
  };
  global.IntersectionObserver = class {
    constructor(fn) {
      this.fn = fn;
    }
    observe(el) {
      watched.push([el, () => this.fn([{ isIntersecting: true, target: el }])]);
    }
    unobserve() {}
  };
  window.matchMedia = () => ({ matches: false });
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
  delete Element.prototype.animate;
});
const draw = (el) => act(async () => root.render(el));

test("a reveal starts hidden, plays once it is on screen, and leaves no style or animation behind", async () => {
  await draw(<Reveal y={20}>Words</Reveal>);
  const el = box.firstChild;
  expect(el.style.opacity).toBe("0");
  expect(runs).toHaveLength(0);
  await act(async () => watched.forEach(([, hit]) => hit()));
  expect(runs[0].frames[1]).toMatchObject({ opacity: 1, translate: "0 0px" });
  await act(async () => runs[0].onfinish());
  expect(el.style.opacity).toBe("");
  expect(runs[0].cancel).toHaveBeenCalled();
});

test("a masked line waits for its mask, not for itself", async () => {
  await draw(<MaskLine>Title</MaskLine>);
  expect(watched[0][0].className).toBe("reveal-mask");
  await act(async () => watched[0][1]());
  expect(runs[0].el.className).toContain("reveal-line");
});

test("what is taken away plays its exit with everything in it, then goes, and says so once", async () => {
  const over = jest.fn();
  const Box = ({ on }) => (
    <AnimatePresence onExitComplete={over}>
      {on && (
        <motion.div key="a" className="outer" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <motion.span initial={{ y: 5 }} animate={{ y: 0 }} exit={{ y: 5 }}>
            in
          </motion.span>
          <motion.i initial={{ y: 5 }} animate={{ y: 0 }} />
        </motion.div>
      )}
    </AnimatePresence>
  );
  await draw(<Box on />);
  runs.length = 0;
  await draw(<Box on={false} />);
  expect(box.querySelector(".outer")).not.toBeNull();
  expect(runs).toHaveLength(2);
  await act(async () => runs.find((r) => r.el.tagName === "SPAN").onfinish());
  expect(over).not.toHaveBeenCalled();
  await act(async () => runs.find((r) => r.el.className === "outer").onfinish());
  expect(box.querySelector(".outer")).toBeNull();
  expect(over).toHaveBeenCalledTimes(1);
});

test("less motion asked for: only the opacity changes, and a counter shows its figure at once", async () => {
  window.matchMedia = () => ({ matches: true });
  await draw(
    <>
      <Reveal>Words</Reveal>
      <Counter to={15} suffix="+" />
    </>
  );
  expect(box.firstChild.style.translate || "").toBe("");
  expect(box.firstChild.style.opacity).toBe("0");
  await act(async () => watched.forEach(([, hit]) => hit()));
  expect(Object.keys(runs[0].frames[1])).toEqual(["opacity"]);
  expect(box.textContent).toContain("15+");
});

test("a headline reads as one sentence to a screen reader", async () => {
  await draw(<SplitWords text="Three small words" />);
  expect(box.querySelector('[aria-label="Three small words"]')).not.toBeNull();
  expect(box.querySelectorAll(".word")).toHaveLength(3);
});

test("a child that stood still when its presence first drew stays visible when it is drawn again", async () => {
  const say = (n) => (
    <AnimatePresence initial={false}>
      <motion.div key="a" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}>
        Hello {n}
      </motion.div>
    </AnimatePresence>
  );
  await draw(say(1));
  expect(box.firstChild.style.opacity).not.toBe("0");
  await draw(say(2));
  expect(box.textContent).toBe("Hello 2");
  expect(box.firstChild.style.opacity).not.toBe("0");
});

import React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import Scene3d from "./Scene3d";

global.IS_REACT_ACT_ENVIRONMENT = true;
let host, root, fire;
const draw = () =>
  act(() => {
    root.render(
      <Scene3d as="ol" className="stops">
        <li>
          <div data-solid>one</div>
        </li>
        <li>
          <div data-solid>two</div>
        </li>
      </Scene3d>
    );
  });
beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  window.matchMedia = () => ({ matches: false });
  global.IntersectionObserver = class {
    constructor(fn) {
      fire = fn;
    }
    observe() {}
    disconnect() {}
  };
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  delete global.IntersectionObserver;
});

test("an item plays when it comes on screen, keeps standing while part of it shows, and is ready again once it is off", () => {
  draw();
  const [a, b] = host.querySelectorAll("li");
  expect(host.querySelector("ol").className).toBe("stops is-3d");
  fire([{ target: a, isIntersecting: true, intersectionRatio: 0.5 }]);
  expect(a.className).toBe("is-in");
  expect(b.className).toBe("");
  fire([{ target: a, isIntersecting: true, intersectionRatio: 0.1 }]);
  expect(a.className).toBe("is-in");
  fire([{ target: a, isIntersecting: false, intersectionRatio: 0 }]);
  expect(a.className).toBe("");
});

test("with 'reduce motion' on, nothing is set and the items simply stand there", () => {
  window.matchMedia = () => ({ matches: true });
  draw();
  expect(host.querySelector("ol").className).toBe("stops");
});

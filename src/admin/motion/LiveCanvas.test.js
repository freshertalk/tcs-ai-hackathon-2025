// The canvas host: the true state is drawn the moment the data changes; frames are asked for only while a trail is
// fading and motion is allowed; nothing is drawn (and nothing breaks) where there is no canvas to draw on.
import React from "react";
import { render } from "@testing-library/react";
import LiveCanvas, { readColors } from "./LiveCanvas";
import { governor } from "./engine";

const mockOk = { current: true };
const mockAnimate = jest.fn();
jest.mock("./engine", () => {
  const real = jest.requireActual("./engine");
  return { ...real, canvasOk: () => mockOk.current, animate: (job) => mockAnimate(job) };
});

const ctx = () => ({ clearRect: jest.fn(), setTransform: jest.fn() });
let made;
const size = { w: 320, h: 160 };
const realGet = HTMLCanvasElement.prototype.getContext;

beforeEach(() => {
  mockOk.current = true;
  mockAnimate.mockReset();
  mockAnimate.mockImplementation(() => jest.fn());
  governor.reset();
  made = ctx();
  HTMLCanvasElement.prototype.getContext = jest.fn(() => made);
  Object.defineProperty(HTMLCanvasElement.prototype, "clientWidth", { configurable: true, get: () => size.w });
  Object.defineProperty(HTMLCanvasElement.prototype, "clientHeight", { configurable: true, get: () => size.h });
  window.devicePixelRatio = 1;
});
afterEach(() => {
  HTMLCanvasElement.prototype.getContext = realGet;
  delete HTMLCanvasElement.prototype.clientWidth;
  delete HTMLCanvasElement.prototype.clientHeight;
});

const inAdm = (ui, motion = "on") => (
  <div className="adm" data-motion={motion} data-desk="light">
    {ui}
  </div>
);

test("no canvas to draw on (the test environment, an old browser): nothing is rendered and nothing is asked of it", () => {
  mockOk.current = false;
  const draw = jest.fn();
  const { container } = render(inAdm(<LiveCanvas draw={draw} data={1} label="A picture" />));
  expect(container.querySelector("canvas")).toBeNull();
  expect(draw).not.toHaveBeenCalled();
});

test("it is a picture with its figures in words, drawn once on arrival at the element's own size", () => {
  const draw = jest.fn(() => false);
  const { container } = render(inAdm(<LiveCanvas draw={draw} data={1} label="Bids 2,000, offers 1,350" className="x" />));
  const el = container.querySelector("canvas");
  expect(el.getAttribute("role")).toBe("img");
  expect(el.getAttribute("aria-label")).toBe("Bids 2,000, offers 1,350");
  expect(el.className).toBe("mo-canvas x");
  expect(draw).toHaveBeenCalledTimes(1);
  const view = draw.mock.calls[0][1];
  expect(view).toMatchObject({ width: 320, height: 160, trails: true, level: 0 });
  expect(view.colors.up).toHaveLength(3);
  expect(made.clearRect).toHaveBeenCalledWith(0, 0, 320, 160);
  expect(mockAnimate).not.toHaveBeenCalled(); // nothing is fading: no frame is asked for
});

test("new data is drawn at once, in the same commit; the same data is not drawn again", () => {
  const draw = jest.fn(() => false);
  const { rerender } = render(inAdm(<LiveCanvas draw={draw} data={1} label="x" />));
  rerender(inAdm(<LiveCanvas draw={draw} data={2} label="x" />));
  expect(draw).toHaveBeenCalledTimes(2); // already drawn when the render returns: no frame, no timer in between
  rerender(inAdm(<LiveCanvas draw={draw} data={2} label="x" />));
  expect(draw).toHaveBeenCalledTimes(2);
});

test("a fading trail asks for frames on the one shared loop, once; settling draws the final state without trails", () => {
  const draw = jest.fn(() => true);
  const { rerender } = render(inAdm(<LiveCanvas draw={draw} data={1} label="x" />));
  expect(mockAnimate).toHaveBeenCalledTimes(1);
  rerender(inAdm(<LiveCanvas draw={draw} data={2} label="x" />));
  expect(mockAnimate).toHaveBeenCalledTimes(1); // the loop it is already on carries the new trail
  const job = mockAnimate.mock.calls[0][0];
  expect(job.frame()).toBe(true);
  draw.mockClear();
  job.settle();
  expect(draw).toHaveBeenCalledTimes(1);
  expect(draw.mock.calls[0][1].trails).toBe(false);
});

test("motion off in Customize: the true state is still drawn, with no trail and no frames", () => {
  const draw = jest.fn(() => true);
  render(inAdm(<LiveCanvas draw={draw} data={1} label="x" />, "off"));
  expect(draw).toHaveBeenCalledTimes(1);
  expect(draw.mock.calls[0][1].trails).toBe(false);
  expect(mockAnimate).not.toHaveBeenCalled();
});

test("slow drawing: the governor's level reaches the scene, and the trails are the first to go", () => {
  for (let i = 0; i < 12; i += 1) governor.note(20);
  expect(governor.level()).toBe(1);
  const draw = jest.fn(() => true);
  render(inAdm(<LiveCanvas draw={draw} data={1} label="x" />));
  expect(draw.mock.calls[0][1]).toMatchObject({ trails: false, level: 1 });
  expect(mockAnimate).not.toHaveBeenCalled();
});

test("at most two device pixels for each CSS pixel, however dense the screen", () => {
  window.devicePixelRatio = 3;
  const { container } = render(inAdm(<LiveCanvas draw={() => false} data={1} label="x" />));
  const el = container.querySelector("canvas");
  expect(el.width).toBe(640);
  expect(el.height).toBe(320);
  expect(made.setTransform).toHaveBeenCalledWith(2, 0, 0, 2, 0, 0);
});

test("a hidden tab is not drawn into; the size is told to whoever asked; a scene that throws breaks nothing", () => {
  const spy = jest.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  const draw = jest.fn(() => false);
  const onSize = jest.fn();
  render(inAdm(<LiveCanvas draw={draw} data={1} label="x" onSize={onSize} />));
  expect(draw).not.toHaveBeenCalled();
  expect(onSize).toHaveBeenCalledWith(320, 160);
  spy.mockRestore();
  document.dispatchEvent(new Event("visibilitychange"));
  expect(draw).toHaveBeenCalledTimes(1); // drawn once when it is looked at again

  const bad = jest.fn(() => {
    throw new Error("a scene broke");
  });
  expect(() => render(inAdm(<LiveCanvas draw={bad} data={1} label="x" />))).not.toThrow();
  expect(bad).toHaveBeenCalled();
});

test("the page's colours are read from its tokens; an unreadable token keeps Zerodha's own colour", () => {
  const el = document.createElement("div");
  el.style.setProperty("--up-bright", "#5b9a5d");
  el.style.setProperty("--ink", "rgb(187, 187, 187)");
  document.body.appendChild(el);
  const c = readColors(el);
  expect(c.up).toEqual([91, 154, 93]);
  expect(c.ink).toEqual([187, 187, 187]);
  expect(c.down).toEqual([223, 81, 76]); // not set here: the fallback
  el.remove();
});

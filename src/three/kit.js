// The stage the 3D picture of the public page stands on: canvas, size, frame loop, quality. Colours are written as they
// should look on screen, so three.js converts none of them.
import { ColorManagement, LinearSRGBColorSpace, PerspectiveCamera, Scene, WebGLRenderer } from "three";

/**
 * A stage on a canvas. It draws only while it is on screen and the tab is in front, and it lowers its own sharpness when
 * the computer cannot keep up.
 * @param frame(seconds, dt) called before each draw   @param size(w, h) called when the canvas changes size
 */
export function stage(canvas, { fov = 30, sharp = null, frame, size }) {
  ColorManagement.enabled = false;
  const gl = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "high-performance" });
  gl.outputColorSpace = LinearSRGBColorSpace;
  gl.setClearColor(0x000000, 0);
  const scene = new Scene();
  const camera = new PerspectiveCamera(fov, 1, 0.1, 120);
  const steps = sharp ? [sharp] : [1.75, 1.35, 1, 0.8].map((x) => Math.min(x, window.devicePixelRatio || 1)).filter((x, i, a) => a.indexOf(x) === i);
  let step = 0;
  let w = 0;
  let h = 0;
  const fit = () => {
    const r = canvas.parentElement.getBoundingClientRect();
    if (!r.width || !r.height) return;
    w = r.width;
    h = r.height;
    gl.setPixelRatio(steps[step]);
    gl.setSize(w, h, false);
    camera.aspect = w / h;
    size(w, h, steps[step]);
    camera.updateProjectionMatrix();
  };

  let id = 0;
  let seen = false;
  let last = 0;
  let clock = 0;
  let slow = 0;
  let quick = 0;
  let gone = false;
  const draw = (now) => {
    id = requestAnimationFrame(draw);
    const gap = last ? (now - last) / 1000 : 1 / 60;
    last = now;
    const dt = Math.min(gap, 0.05); // a pause is not caught up with a jump
    clock += dt;
    if (gap < 0.4) {
      if (gap > 0.026) slow += 1;
      else quick += 1;
    }
    if (slow + quick >= 45) {
      if (slow > quick && step < steps.length - 1) {
        step += 1;
        fit();
      }
      slow = 0;
      quick = 0;
    }
    frame(clock, dt);
    gl.render(scene, camera);
  };
  const run = () => {
    const on = seen && !document.hidden && !gone;
    if (on && !id) {
      last = 0;
      id = requestAnimationFrame(draw);
    } else if (!on && id) {
      cancelAnimationFrame(id);
      id = 0;
    }
  };
  const io = new IntersectionObserver(([e]) => {
    seen = e.isIntersecting;
    run();
  });
  const ro = new ResizeObserver(fit);

  return {
    gl,
    scene,
    camera,
    start() {
      fit();
      ro.observe(canvas.parentElement);
      io.observe(canvas);
      document.addEventListener("visibilitychange", run);
    },
    stop() {
      gone = true;
      run();
      io.disconnect();
      ro.disconnect();
      document.removeEventListener("visibilitychange", run);
      scene.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) o.material.dispose();
      });
      gl.dispose();
    },
  };
}

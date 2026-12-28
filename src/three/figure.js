// The picture at the top of the public page: Vinay in relief, in front of the layers of a system standing one behind the
// other, with work passing between them. The page first shows the plain photograph; this takes its place in the same pose,
// then the layers draw apart. He turns a little toward the visitor's pointer.
import {
  BufferAttribute, BufferGeometry, Group, LinearFilter, LinearMipmapLinearFilter, LineSegments, Mesh, PlaneGeometry, Points, ShaderMaterial, Texture,
} from "three";
import { stage } from "./kit";
import { makePortrait, TALL, WIDE } from "./portrait";

const FOV = 24;
const OVER = 1.16; // the photograph is this much wider than its frame, so its own edges stay outside even when he turns
const TOP = 0.07; // and starts this far down it (page.css: .intro__him)
const PLATE = [3.5, 2.5];
const GAP = 1.15;

const load = (src) =>
  new Promise((ok, no) => {
    const i = new Image();
    i.onload = () => ok(i);
    i.onerror = no;
    i.src = src;
  });
const ease = (x) => 1 - (1 - Math.min(1, Math.max(0, x))) ** 3;

export async function mountFigure(canvas, { cutout, depth, onReady, sharp }) {
  const [pic, deep] = await Promise.all([load(cutout), load(depth)]);
  const picture = new Texture(pic);
  picture.minFilter = LinearMipmapLinearFilter;
  picture.magFilter = LinearFilter;
  picture.anisotropy = 8;
  picture.needsUpdate = true;

  const shared = { uOpen: { value: 0 }, uT: { value: 0 }, uPx: { value: 1 } };
  const face = makePortrait({ picture, depthImage: deep });
  const man = new Group();
  man.add(face.him, face.shade);
  const layers = new Group();
  const pointer = { x: 0, y: 0, sx: 0, sy: 0 };
  let base = 0;
  let told = false;

  const st = stage(canvas, {
    fov: FOV,
    sharp,
    size(w, h, px) {
      const wide = WIDE / OVER;
      const tall = (wide * h) / w;
      st.camera.position.set(0, 0, tall / 2 / Math.tan((FOV * Math.PI) / 360));
      base = tall / 2 - TOP * tall - TALL / 2;
      layers.position.set(0, tall * 0.2, -1.5);
      layers.scale.setScalar(Math.max(1, (tall / wide) * 0.86));
      shared.uPx.value = (h * px) / (2 * Math.tan((FOV * Math.PI) / 360));
    },
    frame(t, dt) {
      const k = 1 - Math.exp(-dt * 3.2);
      pointer.sx += (pointer.x - pointer.sx) * k;
      pointer.sy += (pointer.y - pointer.sy) * k;
      const open = ease((t - 0.5) / 2.4);
      const sway = Math.sin(t * 0.45) * 0.075 * open;
      const look = Math.max(-0.17, Math.min(0.17, sway + pointer.sx * 0.13));
      man.rotation.set(pointer.sy * 0.035, look, 0);
      man.position.y = base;
      face.uniforms.uLight.value = [pointer.sx - Math.sin(t * 0.45) * 0.4, -pointer.sy * 0.6];
      layers.rotation.set(0.1 * open + pointer.sy * 0.03, -0.5 * open + pointer.sx * 0.07 + Math.sin(t * 0.3) * 0.03, 0);
      layers.children.forEach((c) => {
        if (c.userData.n !== undefined) c.position.z = -c.userData.n * GAP * (0.12 + 0.88 * open);
      });
      shared.uOpen.value = open;
      shared.uT.value = t;
      if (!told && t > 0.1) {
        told = true;
        onReady && onReady();
      }
    },
  });

  // ---- three layers
  for (let n = 0; n < 3; n += 1) {
    const m = new Mesh(
      new PlaneGeometry(PLATE[0], PLATE[1]),
      new ShaderMaterial({
        uniforms: { ...shared, uN: { value: n } },
        transparent: true,
        depthWrite: false,
        vertexShader: /* glsl */ `varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
        fragmentShader: /* glsl */ `
          uniform float uOpen, uN; varying vec2 vP;
          float box(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
          void main(){
            float d = box(vP, vec2(${(PLATE[0] / 2 - 0.03).toFixed(3)}, ${(PLATE[1] / 2 - 0.03).toFixed(3)}), .1), w = fwidth(d);
            float inside = smoothstep(w, -w, d), rim = smoothstep(w * 1.6, w * .4, abs(d));
            // the modules of the layer: a quiet grid, each layer cut differently
            vec2 cells = uN < .5 ? vec2(4., 3.) : uN < 1.5 ? vec2(3., 3.) : vec2(2., 3.);
            vec2 room = vec2(3.2, 2.2), c = (vP + room / 2.) / room * cells, f = (fract(c) - .5) * room / cells;
            float in_ = step(0., c.x) * step(c.x, cells.x) * step(0., c.y) * step(c.y, cells.y);
            float m = box(f, room / cells / 2. - .05, .05), mr = smoothstep(w * 1.5, w * .4, abs(m)) * in_, mi = smoothstep(w, -w, m) * in_;
            vec3 line = vec3(.43, .11, .17);
            float a = inside * .42 + mi * .2;
            vec3 col = mix(vec3(1., .992, .98), line, clamp(rim * .75 + mr * .3, 0., 1.));
            a = max(a, max(rim * .8, mr * .42));
            gl_FragColor = vec4(col, a * smoothstep(0., .25, uOpen) * (1. - uN * .16));
          }`,
      })
    );
    m.userData.n = n;
    m.renderOrder = 3 - n;
    layers.add(m);
  }

  // ---- the links between them, from the middle of one module to the next layer, and what travels along
  const from = [];
  const spots = [[-1.2, 0.73], [-0.4, 0], [0.4, 0.73], [1.2, 0.73], [1.2, 0], [-1.2, 0], [1.2, -0.73], [-1.2, -0.73]];
  spots.forEach(([x, y]) => [0, 1].forEach((n) => from.push([x, y, n])));
  const line = new Float32Array(from.length * 6);
  from.forEach(([x, y, n], i) => line.set([x, y, n, x, y, n + 1], i * 6));
  const lg = new BufferGeometry();
  lg.setAttribute("position", new BufferAttribute(line, 3));
  const PLACE = /* glsl */ `uniform float uOpen; vec4 place(vec3 p){ return modelViewMatrix * vec4(p.xy, -p.z * ${GAP.toFixed(2)} * (.12 + .88 * uOpen), 1.); }`;
  const links = new LineSegments(
    lg,
    new ShaderMaterial({
      uniforms: shared,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `${PLACE} void main(){ gl_Position = projectionMatrix * place(position); }`,
      fragmentShader: /* glsl */ `uniform float uOpen; void main(){ gl_FragColor = vec4(.43, .11, .17, .38 * smoothstep(.4, 1., uOpen)); }`,
    })
  );
  const pg = new BufferGeometry();
  const at = new Float32Array(from.length * 9);
  const kind = new Float32Array(from.length * 3);
  from.forEach(([x, y, n], i) => {
    at.set([x, y, n, x, y, n + 1, x, y, n], i * 9);
    kind.set([-1, -1, (i * 0.618) % 1], i * 3); // two fixed ends, and one that travels
  });
  pg.setAttribute("position", new BufferAttribute(at, 3));
  pg.setAttribute("kind", new BufferAttribute(kind, 1));
  const dots = new Points(
    pg,
    new ShaderMaterial({
      uniforms: shared,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `attribute float kind; uniform float uT, uPx; varying float vK; ${PLACE}
        void main(){ vec3 p = position; float go = step(0., kind), k = fract(uT * .16 + kind); p.z += go * k; vec4 m = place(p); gl_Position = projectionMatrix * m;
          vK = mix(.75, sin(k * 3.1416), go) * smoothstep(.4, 1., uOpen); gl_PointSize = uPx * mix(.05, .085, go) / -m.z; }`,
      fragmentShader: /* glsl */ `varying float vK; void main(){ float d = length(gl_PointCoord - .5); gl_FragColor = vec4(.43, .11, .17, smoothstep(.5, .36, d) * vK); }`,
    })
  );
  [links, dots].forEach((o) => {
    o.renderOrder = 4;
    o.frustumCulled = false;
    layers.add(o);
  });
  st.scene.add(layers, man);

  const move = (e) => {
    pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.y = (e.clientY / window.innerHeight) * 2 - 1;
  };
  window.addEventListener("pointermove", move, { passive: true });
  st.start();
  return {
    stop() {
      window.removeEventListener("pointermove", move);
      picture.dispose();
      st.stop();
    },
  };
}

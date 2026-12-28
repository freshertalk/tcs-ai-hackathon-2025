// Vinay's photograph as a solid relief: the picture (public/vinay-cutout.webp) laid over a surface shaped by a depth map
// (public/vinay-depth.webp). The depth of the face was measured on the photograph itself, so it turns like a head and not
// like a card. The face in the picture is not altered: the light on it is kept small.
import { Mesh, PlaneGeometry, ShaderMaterial } from "three";

export const TALL = 4.3; // the height of the picture in the scene
export const WIDE = TALL * 0.8;
const UNIT = TALL / 1250; // the depth map is in the photograph's own pixels
const NEAR = -110;
const RANGE = 350;

/** The depth map as numbers. Two channels hold one 16-bit value. */
function readDepth(img) {
  const c = document.createElement("canvas");
  c.width = img.width;
  c.height = img.height;
  const x = c.getContext("2d", { willReadFrequently: true });
  x.drawImage(img, 0, 0);
  const d = x.getImageData(0, 0, c.width, c.height).data;
  const z = new Float32Array(c.width * c.height);
  for (let i = 0; i < z.length; i += 1) z[i] = -(((d[i * 4] * 256 + d[i * 4 + 1]) / 65535) * RANGE + NEAR) * UNIT * 1.15;
  return { z, w: c.width, h: c.height };
}

export function makePortrait({ picture, depthImage }) {
  const depth = readDepth(depthImage);
  const uniforms = { uPic: { value: picture }, uLight: { value: [0, 0] } };
  const g = new PlaneGeometry(WIDE, TALL, depth.w - 1, depth.h - 1);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i += 1) p.setZ(i, depth.z[i]);
  g.computeVertexNormals();
  const him = new Mesh(
    g,
    new ShaderMaterial({
      uniforms,
      transparent: true,
      vertexShader: /* glsl */ `
        varying vec2 vUv; varying vec3 vN;
        void main(){ vUv = uv; vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uPic; uniform vec2 uLight; varying vec2 vUv; varying vec3 vN;
        void main(){
          vec4 t = texture2D(uPic, vUv);
          if (t.a < .02) discard;
          float light = dot(normalize(vN), normalize(vec3(uLight * .9 + vec2(-.2, .3), .9)));
          gl_FragColor = vec4(t.rgb * (.95 + .1 * light), t.a);
        }`,
    })
  );
  him.renderOrder = 6;

  // his own soft shadow on what stands behind: the outline of the picture, read very blurred
  const shade = new Mesh(
    new PlaneGeometry(WIDE * 1.3, TALL * 1.3),
    new ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uPic; varying vec2 vUv;
        void main(){
          vec2 u = (vUv - .5) * 1.3 + .5; float a = 0.;
          for (int i = 0; i < 12; i++) { float r = float(i) * 2.4; a += texture2D(uPic, clamp(u + vec2(cos(r), sin(r)) * .013 * sqrt(float(i)), .01, .99), 4.5).a; }
          gl_FragColor = vec4(.2, .1, .09, a / 12. * .2);
        }`,
    })
  );
  shade.renderOrder = 5;
  shade.position.set(0.22, -0.16, -1.15);
  return { him, shade, uniforms };
}

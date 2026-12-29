// The zodiac in three dimensions, drawn with our own few lines of projection (no 3D library: this is a disc, nine balls and
// twelve blocks). It shows real numbers only:
//
//   mode "grah"    every graha at its own degree on the wheel, the houses counted from the ascendant (the first is nearest to
//                  you). Choose one: its details, and arcs to the houses it looks at. The outer ring can show today's sky.
//   mode "bindu"   the sarvashtakavarga: twelve blocks as tall as the points of their sign, from zero.
//
// Turned by dragging sideways (a finger still scrolls the page up and down), with the arrow keys or with the buttons. Nothing
// moves by itself.
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { ORDINALS, PLANETS, PLANET_COLOUR, PLANET_ORDER, SIGNS, houseOf, lonOf, planetName, signName, signOfLon } from "./jyotish";

const [W, H, CX, CY, FAR] = [448, 404, 224, 206, 900];
const RAD = Math.PI / 180;
const [HUB, BAND, OUT, THICK, LIFT] = [52, 148, 190, 15, 23];
const TILT = 48; // degrees above the disc
const f = (n) => Math.round(n * 10) / 10;

/** A point (longitude, distance from the middle, height) on the screen, for a turn and a tilt. */
export function project(lon, r, z, view) {
  const a = (90 - lon + view.turn) * RAD; // the zodiac runs anticlockwise seen from above
  const [x, y] = [r * Math.cos(a), r * Math.sin(a)];
  const [s, c] = [Math.sin(view.tilt * RAD), Math.cos(view.tilt * RAD)];
  const near = y * c + z * s;
  const k = (FAR / (FAR - near)) * (1 - 0.13 * Math.max(0, (view.tilt - TILT) / (90 - TILT))); // seen from above it is a full circle: a little smaller, to fit
  return [CX + x * k, CY + (y * s - z * c) * k, near, k];
}
const steps = (a, b) => {
  const n = Math.max(1, Math.round(Math.abs(b - a) / 6));
  return Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);
};
const line = (pts) => pts.map((p, i) => `${i ? "L" : "M"}${f(p[0])} ${f(p[1])}`).join("");
/** A piece of a ring between two longitudes. */
const piece = (a, b, r0, r1, z, v) => `${line([...steps(a, b).map((l) => project(l, r1, z, v)), ...steps(b, a).map((l) => project(l, r0, z, v))])}Z`;
/** An upright wall along a longitude line or along an arc. */
const wall = (pts, z0, z1, v) => `${line([...pts.map(([l, r]) => project(l, r, z1, v)), ...pts.slice().reverse().map(([l, r]) => project(l, r, z0, v))])}Z`;
const area = (p) => p.reduce((s, a, i) => s + a[0] * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * a[1], 0);

/**
 * Where each ball stands. Its true degree is always the coloured mark on the band; inside the disc, grahas close together are
 * moved apart a little (never out of their own sign) and stand nearer to and farther from the middle in turn, so none covers another.
 */
export function stand(planets) {
  const list = planets.map((p) => ({ ...p, lon: p.at })).sort((a, b) => a.at - b.at);
  for (let sign = 0; sign < 12; sign += 1) {
    const here = list.filter((p) => Math.floor(p.at / 30) === sign);
    if (!here.length) continue;
    const gap = Math.min(14, 21 / Math.max(1, here.length - 1));
    here.forEach((p, i) => (p.lon = Math.max(p.at, i ? here[i - 1].lon + gap : sign * 30 + 4)));
    const [last, end] = [here[here.length - 1], sign * 30 + 26];
    if (last.lon > end) here.slice().reverse().forEach((p, i, a) => (p.lon = Math.min(p.lon, i ? a[i - 1].lon - gap : end)));
  }
  list.forEach((p, i) => {
    const before = list[i - 1];
    p.r = !before || p.lon - before.lon > 17 ? 110 : before.r > 100 ? 88 : 130;
  });
  // five or more in one sign: two depths no longer keep them apart, three do
  for (let sign = 0; sign < 12; sign += 1) {
    const here = list.filter((p) => Math.floor(p.at / 30) === sign);
    if (here.length > 4) here.forEach((p, i) => (p.r = [80, 107, 134][i % 3]));
  }
  return list;
}

const calm = () => typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The turn and tilt, and every way of changing them. */
function useTurn(start) {
  const [view, setView] = useState({ turn: start, tilt: TILT });
  const now = useRef(view);
  const frame = useRef(0);
  const drag = useRef(null);
  now.current = view;
  const set = useCallback((next) => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => setView(next));
  }, []);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  /** Go there smoothly: a third of a second, at once for someone who asked for less motion. */
  const go = useCallback((to) => {
    cancelAnimationFrame(frame.current);
    const from = now.current;
    const end = { ...from, ...to };
    if (calm()) return setView(end);
    const t0 = performance.now();
    const step = (t) => {
      const k = Math.min(1, Math.max(0, (t - t0) / 340));
      const e = 1 - (1 - k) ** 3;
      setView({ turn: from.turn + (end.turn - from.turn) * e, tilt: from.tilt + (end.tilt - from.tilt) * e });
      if (k < 1) frame.current = requestAnimationFrame(step);
    };
    frame.current = requestAnimationFrame(step);
    return undefined;
  }, []);
  const on = {
    onPointerDown: (e) => {
      if (e.button) return;
      drag.current = { x: e.clientX, y: e.clientY, from: now.current, moved: false, touch: e.pointerType === "touch", id: e.pointerId };
    },
    onPointerMove: (e) => {
      const d = drag.current;
      if (!d) return;
      const [dx, dy] = [e.clientX - d.x, e.clientY - d.y];
      if (!d.moved && Math.hypot(dx, dy) < 5) return;
      if (!d.moved && e.currentTarget.setPointerCapture) e.currentTarget.setPointerCapture(d.id);
      d.moved = true;
      set({ turn: d.from.turn - dx * 0.45, tilt: d.touch ? d.from.tilt : Math.max(18, Math.min(90, d.from.tilt + dy * 0.25)) });
    },
    onPointerUp: () => (drag.current = null),
    onPointerCancel: () => (drag.current = null),
    onKeyDown: (e) => {
      const by = { ArrowLeft: { turn: now.current.turn + 30 }, ArrowRight: { turn: now.current.turn - 30 }, ArrowUp: { tilt: Math.min(90, now.current.tilt + 13) }, ArrowDown: { tilt: Math.max(18, now.current.tilt - 13) } }[e.key];
      if (!by) return;
      e.preventDefault();
      go(by);
    },
  };
  return { view, go, on };
}

function Controls({ view, go, home, children }) {
  const flat = view.tilt > 80;
  return (
    <div className="kd-wheel__acts">
      <button type="button" onClick={() => go({ turn: view.turn + 30 })} aria-label="बाईं ओर घुमाएँ">⟲</button>
      <button type="button" onClick={() => go({ turn: view.turn - 30 })} aria-label="दाईं ओर घुमाएँ">⟳</button>
      <button type="button" onClick={() => go({ tilt: flat ? TILT : 90 })}>{flat ? "तिरछा देखें" : "ऊपर से देखें"}</button>
      {Math.abs(view.turn - home) > 1 && <button type="button" onClick={() => go({ turn: home })}>सीधा करें</button>}
      {children}
    </div>
  );
}

const degrees = (lon) => {
  const m = Math.round((lon % 30) * 60);
  return `${Math.floor(m / 60)}°${String(m % 60).padStart(2, "0")}′`;
};

/** The wheel with the grahas. */
export function SkyWheel({ chart, sky }) {
  const id = useId().replace(/[^a-z0-9]/gi, "");
  const lagna = chart.lagna.sign;
  const home = (lagna - 1) * 30 + 15; // the first house in front
  const { view: v, go, on } = useTurn(home);
  const [pick, setPick] = useState("");
  const [today, setToday] = useState(false);
  const planets = useMemo(() => (chart.planets || []).map((p) => ({ ...p, at: lonOf(p) })).filter((p) => p.at !== null && PLANETS[p.id]), [chart]);
  const spots = useMemo(() => stand(planets), [planets]);
  const asc = lonOf({ lon: chart.lagna.lon, sign: lagna, deg: chart.lagna.deg });
  const known = !(chart.birth && chart.birth.timeKnown === false);
  const chosen = spots.find((p) => p.id === pick) || null;
  const seen = chosen ? sees(chosen, lagna) : [];
  const now = sky && sky.lon ? PLANET_ORDER.filter((x) => Number.isFinite(sky.lon[x])).map((x) => ({ id: x, at: sky.lon[x] })).sort((a, b) => a.at - b.at) : [];
  now.forEach((p, i) => (p.out = i && p.at - now[i - 1].at < 9 && !now[i - 1].out ? 1 : 0)); // two at one place: one behind the other
  const top = (lon, r, z = 0) => project(lon, r, z, v);
  const said = planets.map((p) => `${planetName(p.id)} ${signName(p.sign)} ${degrees(p.at)}`).join(", ");
  // near ones over far ones
  const balls = spots.map((p) => ({ ...p, foot: top(p.lon, p.r), ball: top(p.lon, p.r, LIFT) })).sort((a, b) => a.ball[2] - b.ball[2]);
  return (
    <figure className="kd-wheel">
      <svg className="kd-wheel__svg" viewBox={`0 0 ${W} ${H}`} role="group" tabIndex={0} aria-label={`राशि चक्र। लग्न ${signName(lagna)}। ${said}। बाएँ–दाएँ तीर से घुमाएँ।`} {...on}>
        <defs>
          {PLANET_ORDER.map((x) => (
            <radialGradient key={x} id={`${id}${x}`} cx="34%" cy="28%" r="78%">
              <stop offset="0" stopColor={`color-mix(in srgb, ${PLANET_COLOUR[x]} 45%, #fff)`} />
              <stop offset="0.45" stopColor={PLANET_COLOUR[x]} />
              <stop offset="1" stopColor={`color-mix(in srgb, ${PLANET_COLOUR[x]} 62%, #000)`} />
            </radialGradient>
          ))}
        </defs>
        {/* the disc's edge, below its face */}
        <path className="kd-wheel__edge" d={`${line(steps(0, 360).map((l) => top(l, OUT, -THICK)))}Z`} />
        <path className="kd-wheel__side" d={wall(steps(v.turn - 90, v.turn + 90).map((l) => [l, OUT]), -THICK, 0, v)} />
        {SIGNS.map((name, i) => {
          const sign = i + 1;
          const house = houseOf(sign, lagna);
          const mid = top(i * 30 + 15, (BAND + OUT) / 2);
          return (
            <g key={name} className={`kd-wheel__sign${house === 1 && known ? " is-first" : ""}${seen.includes(house) ? " is-seen" : ""}`}>
              <path className={`kd-wheel__floor${i % 2 ? " is-odd" : ""}`} d={piece(i * 30, i * 30 + 30, HUB, BAND, 0, v)} />
              <path className={`kd-wheel__band kd-wheel__band--${i % 4}`} d={piece(i * 30, i * 30 + 30, BAND, OUT, 0, v)} />
              <text className="kd-wheel__name" x={f(mid[0])} y={f(mid[1] + 4)} textAnchor="middle" fontSize={f(13.5 * mid[3])}>{name}</text>
            </g>
          );
        })}
        <path className="kd-wheel__hub" d={`${line(steps(0, 360).map((l) => top(l, HUB)))}Z`} />
        {known &&
          SIGNS.map((name, i) => {
            const num = top(i * 30 + 15, HUB - 11);
            return (
              <text key={name} className="kd-wheel__house" x={f(num[0])} y={f(num[1] + 4)} textAnchor="middle">
                {houseOf(i + 1, lagna)}
              </text>
            );
          })}
        {/* the 27 nakshatras along the rim */}
        <path className="kd-wheel__nak" d={Array.from({ length: 27 }, (_, i) => line([top((i * 40) / 3, OUT - 5), top((i * 40) / 3, OUT)])).join("")} />
        {known && asc !== null && (
          <g className="kd-wheel__asc">
            <path d={line([top(asc, BAND - 6), top(asc, OUT + 8)])} />
            <text x={f(top(asc, OUT + 21)[0])} y={f(top(asc, OUT + 21)[1] + 5)} textAnchor="middle">लग्न</text>
          </g>
        )}
        {today &&
          now.map((p) => {
            const at = top(p.at, OUT + (p.out ? 32 : 13));
            return (
              <g key={p.id} className="kd-wheel__now">
                <circle cx={f(at[0])} cy={f(at[1])} r="8.5" />
                <text x={f(at[0])} y={f(at[1] + 4)} textAnchor="middle">{PLANETS[p.id].short}</text>
              </g>
            );
          })}
        {/* each graha's own degree on the band, and its shadow on the disc */}
        {balls.map((p) => (
          <g key={p.id} className="kd-wheel__foot">
            <path d={line([p.foot, top(p.at, BAND)])} style={{ stroke: PLANET_COLOUR[p.id] }} />
            <path className="kd-wheel__tick" style={{ stroke: PLANET_COLOUR[p.id] }} d={line([top(p.at, BAND), top(p.at, BAND + 9)])} />
            <ellipse cx={f(p.foot[0])} cy={f(p.foot[1])} rx="9" ry={f(9 * Math.sin(v.tilt * RAD))} />
          </g>
        ))}
        {chosen &&
          known &&
          seen.map((h) => {
            const to = (lagna - 1 + h - 1) * 30 + 15;
            const [a, b] = [flat(chosen.lon, chosen.r), flat(to, 112)];
            const arc = Array.from({ length: 19 }, (_, i) => {
              const k = i / 18;
              const [x, y] = [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
              return top(Math.atan2(y, x) / RAD, Math.hypot(x, y), LIFT * (1 - k) + 95 * k * (1 - k) * 1.6);
            });
            return <path key={h} className="kd-wheel__arc" style={{ stroke: PLANET_COLOUR[chosen.id] }} d={line(arc)} />;
          })}
        {balls.map((p) => {
          const size = f(12.5 * p.ball[3]);
          return (
            <g key={p.id} className={`kd-wheel__ball${pick === p.id ? " is-on" : ""}`} onClick={() => setPick(pick === p.id ? "" : p.id)}>
              <path d={line([p.foot, p.ball])} />
              <circle className="kd-wheel__hit" cx={f(p.ball[0])} cy={f(p.ball[1])} r="20" />
              <circle cx={f(p.ball[0])} cy={f(p.ball[1])} r={size} fill={`url(#${id}${p.id})`} />
              <text x={f(p.ball[0])} y={f(p.ball[1] + 4.5)} textAnchor="middle">{PLANETS[p.id].short}</text>
            </g>
          );
        })}
      </svg>
      <div className="kd-wheel__pick" role="group" aria-label="ग्रह चुनें">
        {planets.map((p) => (
          <button key={p.id} type="button" aria-pressed={pick === p.id} onClick={() => setPick(pick === p.id ? "" : p.id)}>
            <i style={{ background: PLANET_COLOUR[p.id] }} aria-hidden="true" />
            {planetName(p.id)}
          </button>
        ))}
      </div>
      <p className="kd-wheel__say" aria-live="polite">
        {chosen ? (
          <>
            <b>{planetName(chosen.id)}</b> {signName(chosen.sign)} {degrees(chosen.at)} · {chosen.nak} {chosen.pada}
            {known ? ` · ${ORDINALS[(chosen.house || 1) - 1]} भाव` : ""} · {chosen.state}
            {chosen.retro && chosen.id !== "ra" && chosen.id !== "ke" ? " · वक्री" : ""}
            {chosen.combust ? " · अस्त" : ""}
            {known && seen.length ? ` · दृष्टि भाव ${seen.join(", ")} पर` : ""}
          </>
        ) : (
          "ग्रह अपने वास्तविक अंश पर हैं। किसी ग्रह को चुनें; चक्र को खींचकर घुमाएँ।"
        )}
      </p>
      <Controls view={v} go={go} home={home}>
        {now.length > 0 && (
          <button type="button" aria-pressed={today} onClick={() => setToday(!today)}>
            आज के ग्रह
          </button>
        )}
      </Controls>
    </figure>
  );
}
const flat = (lon, r) => [r * Math.cos(lon * RAD), r * Math.sin(lon * RAD)];
/** The houses a graha looks at: as calculated, or by the common rule (all the 7th; Mars 4, 8; Jupiter 5, 9; Saturn 3, 10). */
export function sees(p, lagna) {
  if (Array.isArray(p.aspects)) return p.aspects;
  if (p.id === "ra" || p.id === "ke") return [];
  const own = houseOf(p.sign || signOfLon(p.at), lagna);
  return [7, ...({ ma: [4, 8], ju: [5, 9], sa: [3, 10] }[p.id] || [])].map((n) => ((own + n - 2) % 12) + 1).sort((a, b) => a - b);
}

/** Sarvashtakavarga as twelve blocks. @param total twelve numbers, Aries first */
export function BinduTowers({ total, lagna }) {
  const home = (lagna - 1) * 30 + 15;
  const { view: v, go, on } = useTurn(home);
  const [pick, setPick] = useState(0);
  const UP = 1.5;
  const top = (lon, r, z = 0) => project(lon, r, z, v);
  const blocks = total
    .map((n, i) => ({ n, i, near: top(i * 30 + 15, 118)[2], house: houseOf(i + 1, lagna) }))
    .sort((a, b) => a.near - b.near);
  const tone = (n) => (n >= 30 ? "strong" : n >= 25 ? "mid" : "low");
  const got = pick ? total[pick - 1] : null;
  return (
    <figure className="kd-wheel kd-wheel--bindu">
      <svg className="kd-wheel__svg" viewBox={`0 0 ${W} ${H}`} role="group" tabIndex={0} aria-label={`सर्वाष्टकवर्ग के बिंदु। ${total.map((n, i) => `${signName(i + 1)} ${n}`).join(", ")}`} {...on}>
        <path className="kd-wheel__edge" d={`${line(steps(0, 360).map((l) => top(l, OUT - 4, -8)))}Z`} />
        <path className="kd-wheel__plate" d={`${line(steps(0, 360).map((l) => top(l, OUT - 4)))}Z`} />
        {blocks.map(({ n, i }) => {
          const [a, b, r0, r1, z] = [i * 30 + 2, i * 30 + 28, 62, 156, n * UP];
          // a wall is drawn when it faces the eye; the same four corners, always in the same order, tell which way it faces
          const walls = [
            ["a", [[a, r0], [a, r1]]],
            ["b", [[b, r1], [b, r0]]],
            ["out", steps(a, b).map((l) => [l, r1])],
            ["in", steps(b, a).map((l) => [l, r0])],
          ].filter(([, pts]) => {
            const [p, q] = [pts[0], pts[pts.length - 1]];
            return area([top(p[0], p[1], z), top(q[0], q[1], z), top(q[0], q[1]), top(p[0], p[1])]) > 0;
          });
          const name = top(i * 30 + 15, OUT - 15); // behind the blocks it would be hidden: written for the near half only
          return (
            <g key={i} className={`kd-block kd-block--${tone(n)}${pick === i + 1 ? " is-on" : ""}`} data-about={`bindu:${houseOf(i + 1, lagna)}`} onClick={() => setPick(i + 1)}>
              {name[2] > -20 && <text className="kd-block__sign" x={f(name[0])} y={f(name[1] + 4)} textAnchor="middle">{SIGNS[i]}</text>}
              {walls.map(([k, pts]) => (
                <path key={k} className={`kd-block__wall kd-block__wall--${k}`} d={wall(pts, 0, z, v)} />
              ))}
              <path className="kd-block__top" d={piece(a, b, r0, r1, z, v)} />
            </g>
          );
        })}
        {blocks.map(({ n, i, house }) => {
          const cap = top(i * 30 + 15, 112, n * UP);
          return (
            <g key={i} className="kd-block__say" data-about={`bindu:${house}`} role="button" tabIndex={0} aria-label={`भाव ${house} के ${n} बिंदु: अर्थ जानें`}>
              <text className="kd-block__n" x={f(cap[0])} y={f(cap[1] + 2)} textAnchor="middle">{n}</text>
              <text className="kd-block__house" x={f(cap[0])} y={f(cap[1] + 13)} textAnchor="middle">भाव {house}</text>
            </g>
          );
        })}
      </svg>
      <p className="kd-wheel__say" aria-live="polite">
        {pick ? (
          <>
            <b>{ORDINALS[houseOf(pick, lagna) - 1]} भाव</b> ({signName(pick)}): {got} बिंदु — {got >= 30 ? "बली; यहाँ का गोचर और दशा सहज फल देते हैं।" : got >= 25 ? "सामान्य; फल प्रयास के अनुसार।" : "कम; यहाँ धैर्य, योजना और उपाय अधिक चाहिए।"}
          </>
        ) : (
          "जितनी ऊँचाई उतने बिंदु (औसत 28, कुल 337)। हरा: 30 या अधिक, नीला: 25–29, भूरा: 25 से कम। किसी खंड को चुनें।"
        )}
      </p>
      <Controls view={v} go={go} home={home} />
    </figure>
  );
}

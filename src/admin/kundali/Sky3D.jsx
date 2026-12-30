// The charts and the strengths of life as things seen in space (29 Dec 2026, the owner: "ye sabhi kundaliyan 3D me puri tarah
// se animated roop se honi chahiye jisse lage ki sakshat nakshatron ko antariksh me dekha ja raha hai aur varnit kiya ja raha
// hai … जीवन के क्षेत्र — कुंडली में बल ko bhi 3D engine animation me banaye").
//
//   SkyChart     one chart: the same North Indian drawing, laid on a plane that floats and sways among stars, inside the ring
//                of the 27 nakshatras (which carries the grahas at their true degrees at birth and turns slowly). The grahas
//                hover over their houses as lit balls, and one after another is named below. Drag sideways to turn it.
//   AreaTowers   the strengths of the sides of life as pillars that rise from a floor, each as tall as its figure; the same
//                pillars stand for the ten years ahead and for the eight kootas of a match.
//   Orb          one figure out of its most (a year's weight, the gunas of a match) as a lit globe with a ring round it,
//                as much of the ring lit as the figure is of its most.
//   MoonRing     the circle of the nakshatras alone, with two birth Moons on it (a match).
//
// CSS 3D only: no library, no timer and nothing worked out per frame; the browser's compositor does the moving. Everything
// pressed explains itself as on the rest of the page (data-about). On paper, and for someone who asks for the flat drawing,
// the same chart is shown as before. Motion stops for someone who asked their device for less of it, and while off the screen.
import React, { useEffect, useRef, useState } from "react";
import KundaliChart, { CHART_SIDE, HOUSE_SPOTS } from "./KundaliChart";
import { ORDINALS, PLANETS, PLANET_ORDER, houseOf, signName, SIGNS } from "./jyotish";

const TILT = 50; // degrees the plane leans away
const NAKS = ["अश्विनी", "भरणी", "कृत्तिका", "रोहिणी", "मृगशिरा", "आर्द्रा", "पुनर्वसु", "पुष्य", "आश्लेषा", "मघा", "पू. फाल्गुनी", "उ. फाल्गुनी", "हस्त", "चित्रा", "स्वाति", "विशाखा", "अनुराधा", "ज्येष्ठा", "मूल", "पूर्वाषाढ़ा", "उत्तराषाढ़ा", "श्रवण", "धनिष्ठा", "शतभिषा", "पू. भाद्रपद", "उ. भाद्रपद", "रेवती"];
// the grahas as lights: brighter than the ink the flat drawing uses
const GLOW = { su: "#ffb24a", mo: "#e3ebf7", ma: "#ff6f5b", me: "#62d6a0", ju: "#ffd56b", ve: "#f4b9e8", sa: "#93a8ff", ra: "#b3adc4", ke: "#d09a78" };
const pct = (n) => `${((n / CHART_SIDE) * 100).toFixed(2)}%`;

/** Where the grahas of one house float: rows of three in the four diamonds, of two in the corner triangles, about its middle. */
export function hover(house, n) {
  const [x, y] = HOUSE_SPOTS[house - 1].at;
  const per = [1, 4, 7, 10].includes(house) ? 3 : 2;
  const rows = Math.ceil(n / per);
  return Array.from({ length: n }, (_, k) => {
    const [r, c] = [Math.floor(k / per), k % per];
    const inRow = Math.min(per, n - r * per);
    return [x + (c - (inRow - 1) / 2) * 31, y + (r - (rows - 1) / 2) * 28];
  });
}

const nakOf = (lon) => (Number.isFinite(lon) ? Math.floor((((lon % 360) + 360) % 360) / (360 / 27)) : -1);
/**
 * The circle of the 27 nakshatras and the 12 signs, with the grahas at their true degrees at birth.
 * @param moons  [{ lon, c }] in place of the grahas: birth Moons, each a larger light, its nakshatra lit
 */
function Ring({ lons, moons = null }) {
  const at = (deg, r) => `rotate(${(-deg).toFixed(2)}) translate(0 ${-r})`;
  // the birth nakshatra is the one the Moon stands in: lit on the ring
  const lit = moons ? moons.map((m) => nakOf(m.lon)) : [nakOf(lons && lons.mo)];
  return (
    <svg className="kd-sky__ring" viewBox="-112 -112 224 224" aria-hidden="true" focusable="false">
      <circle className="kd-sky__band" r="96" />
      <circle className="kd-sky__rim" r="107" />
      <circle className="kd-sky__rim" r="85" />
      {NAKS.map((name, i) => (
        <g key={name}>
          <line className="kd-sky__tick" x1="0" y1="-102" x2="0" y2="-107" transform={`rotate(${(-(i * 360) / 27).toFixed(2)})`} />
          <text className={`kd-sky__nak${lit.includes(i) ? " is-moon" : ""}`} transform={at(((i + 0.5) * 360) / 27, 93.6)} textAnchor="middle">
            {name}
          </text>
        </g>
      ))}
      {SIGNS.map((name, i) => (
        <g key={name}>
          <line className="kd-sky__tick kd-sky__tick--sign" x1="0" y1="-85" x2="0" y2="-107" transform={`rotate(${-i * 30})`} />
          <text className="kd-sky__rashi" transform={at(i * 30 + 15, 87.5)} textAnchor="middle">
            {name}
          </text>
        </g>
      ))}
      {lons && PLANET_ORDER.filter((id) => Number.isFinite(lons[id])).map((id) => <circle key={id} className="kd-sky__dot" r="2.4" transform={at(lons[id], 100.5)} style={{ fill: GLOW[id], color: GLOW[id] }} />)}
      {moons && moons.length === 2 && <line className="kd-sky__tie" {...Object.fromEntries(moons.flatMap((m, i) => [[`x${i + 1}`, (-108 * Math.sin((m.lon * Math.PI) / 180)).toFixed(2)], [`y${i + 1}`, (-108 * Math.cos((m.lon * Math.PI) / 180)).toFixed(2)]]))} />}
      {moons && moons.map((m, i) => <circle key={i} className="kd-sky__dot" r="4.6" transform={at(m.lon, 108)} style={{ fill: m.c, color: m.c }} />)}
    </svg>
  );
}

/** Turning by a drag or by the two buttons: the angles go straight onto the element, so nothing is drawn again by React. */
function useSpin() {
  const ref = useRef(null);
  const at = useRef({ turn: 0, tilt: TILT });
  const drag = useRef(null);
  const skip = useRef(false);
  const [turned, setTurned] = useState(false);
  const put = (next, held) => {
    at.current = next;
    const el = ref.current;
    if (!el) return;
    el.style.setProperty("--turn", `${next.turn.toFixed(1)}deg`);
    el.style.setProperty("--tilt", `${next.tilt.toFixed(1)}deg`);
    if (held) el.setAttribute("data-held", "");
    else el.removeAttribute("data-held");
  };
  // off the screen nothing moves
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return undefined;
    const io = new IntersectionObserver(([x]) => (x.isIntersecting ? el.removeAttribute("data-away") : el.setAttribute("data-away", "")), { rootMargin: "120px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const on = {
    onPointerDown: (e) => {
      if (e.button) return;
      drag.current = { x: e.clientX, y: e.clientY, from: at.current, moved: false, touch: e.pointerType === "touch", id: e.pointerId };
    },
    onPointerMove: (e) => {
      const d = drag.current;
      if (!d) return;
      const [dx, dy] = [e.clientX - d.x, e.clientY - d.y];
      if (!d.moved && Math.hypot(dx, dy) < 6) return;
      if (!d.moved && e.currentTarget.setPointerCapture) e.currentTarget.setPointerCapture(d.id);
      d.moved = true;
      // a finger turns it sideways only: up and down still scrolls the page
      put({ turn: d.from.turn - dx * 0.5, tilt: d.touch ? d.from.tilt : Math.max(26, Math.min(72, d.from.tilt - dy * 0.25)) }, true);
    },
    onPointerUp: () => {
      const d = drag.current;
      drag.current = null;
      if (!d || !d.moved) return;
      put(at.current, false);
      setTurned(true);
      // the press that ends a drag is not a press on what lies under it
      skip.current = true;
      requestAnimationFrame(() => requestAnimationFrame(() => (skip.current = false)));
    },
    onPointerCancel: () => {
      drag.current = null;
      put(at.current, false);
    },
    onClickCapture: (e) => {
      if (!skip.current) return;
      skip.current = false;
      e.stopPropagation();
      e.preventDefault();
    },
  };
  const by = (deg) => {
    put({ ...at.current, turn: at.current.turn + deg }, false);
    setTurned(true);
  };
  const home = () => {
    put({ turn: 0, tilt: TILT }, false);
    setTurned(false);
  };
  return { ref, on, by, home, turned };
}

/**
 * @param ch     { id, title, lagna, at: { su: sign … } }
 * @param marks  { sa: "व" } retrograde and combust marks (the birth chart only)
 * @param cell   (house) => what pressing that house explains; without it nothing is pressable
 * @param naks   { su: "मघा" … } each graha's nakshatra, said in its line (the birth chart only)
 * @param lons   { su: 123.4 … } true sidereal degrees at birth, for the ring (the Moon's lights the birth nakshatra)
 * @param flat   the drawing as it always was, without the sky
 */
export function SkyChart({ ch, marks = {}, cell = null, naks = null, lons = null, flat = false }) {
  const { ref, on, by, home, turned } = useSpin();
  const chart = <KundaliChart lagna={ch.lagna} at={ch.at} marks={marks} title={ch.title} cell={cell} />;
  if (flat) return <div className="kd-sky is-flat">{chart}</div>;
  const ids = PLANET_ORDER.filter((id) => Number.isInteger(ch.at[id]));
  const byHouse = Array.from({ length: 12 }, () => []);
  ids.forEach((id) => byHouse[houseOf(ch.at[id], ch.lagna) - 1].push(id));
  const balls = byHouse.flatMap((list, i) => hover(i + 1, list.length).map(([x, y], k) => ({ id: list[k], x, y, house: i + 1 })));
  const line = (id) => `${signName(ch.at[id])} राशि · ${ORDINALS[houseOf(ch.at[id], ch.lagna) - 1]} भाव${naks && naks[id] ? ` · ${naks[id]} नक्षत्र` : ""}`;
  return (
    <div className="kd-sky" ref={ref} style={{ "--n": ids.length }} {...on}>
      <i className="kd-sky__stars" aria-hidden="true" />
      <i className="kd-sky__stars kd-sky__stars--b" aria-hidden="true" />
      <i className="kd-sky__meteor" aria-hidden="true" />
      <div className="kd-sky__space">
        <div className="kd-sky__tilt">
          <Ring lons={lons} />
          <div className="kd-sky__sway">
            <div className="kd-sky__plane">
              {chart}
              {HOUSE_SPOTS.map((h, i) => (
                <span key={i} className={`kd-sky__s${i ? "" : " is-lagna"}`} style={{ left: pct(h.sign[0]), top: pct(h.sign[1] - 5) }} aria-hidden="true">
                  {((ch.lagna - 1 + i) % 12) + 1}
                  {i ? null : <small>लग्न</small>}
                </span>
              ))}
              {balls.map((b) => {
                const press = cell ? { "data-about": `graha:${b.id}`, role: "button", tabIndex: 0, "aria-label": `${PLANETS[b.id].name}: ${line(b.id)}। अर्थ जानें` } : { "aria-hidden": true };
                return (
                  <span key={b.id} className="kd-sky__g" style={{ left: pct(b.x), top: pct(b.y), "--c": GLOW[b.id], "--i": ids.indexOf(b.id) }} {...press}>
                    <i>
                      {PLANETS[b.id].short}
                      {marks[b.id] ? <sup>{marks[b.id]}</sup> : null}
                    </i>
                  </span>
                );
              })}
            </div>
          </div>
        </div>
      </div>
      <ol className="kd-sky__say" aria-hidden="true">
        {ids.map((id, i) => (
          <li key={id} style={{ "--i": i, "--c": GLOW[id] }}>
            <b>{PLANETS[id].name}</b> {line(id)}
          </li>
        ))}
      </ol>
      <div className="kd-sky__acts">
        <button type="button" onClick={() => by(30)} aria-label={`${ch.title}: बाईं ओर घुमाएँ`}>
          ⟲
        </button>
        <button type="button" onClick={() => by(-30)} aria-label={`${ch.title}: दाईं ओर घुमाएँ`}>
          ⟳
        </button>
        {turned && (
          <button type="button" onClick={home}>
            सीधा करें
          </button>
        )}
      </div>
    </div>
  );
}

const SHORT = { swasthya: "स्वास्थ्य", dhan: "धन", karma: "कर्म", bhagya: "भाग्य", shiksha: "शिक्षा", vivah: "दांपत्य", santan: "संतान", sampatti: "संपत्ति", rin: "ऋण", samaj: "यश" };
/**
 * Figures as pillars, each as tall as its figure (0 to 100): the sides of life, the years ahead, the kootas of a match.
 * @param areas  [{ id, title, value, show, short, tone, about }]: `show` is what the pillar says in place of the figure,
 *               `short` its name on the floor, `tone` its own colour, `about` what it explains when pressed ("area:<id>")
 * @param tone   (value) => "strong" | "mid" | "low", for a pillar without a tone of its own
 * @param press  whether the pillars explain themselves in the page's sheet (a made chart)
 * @param onPick (id) => … in place of the sheet: the page shows that one itself
 */
export function AreaTowers({ areas, tone, press = true, onPick = null }) {
  return (
    <div className="kd-a3" style={{ "--n": areas.length }}>
      <i className="kd-sky__stars" aria-hidden="true" />
      <div className="kd-a3__floor">
        {areas.map((a, i) => {
          const key = a.about || `area:${a.id}`;
          const says = a.show === undefined ? a.value : a.show;
          const label = `${a.title}: ${says}। ${onPick ? "विवरण देखें" : "यह अंक कैसे बना, अर्थ जानें"}`;
          return (
            <div key={a.id} className={`kd-a3__col kd-a3__col--${a.tone || tone(a.value)}`} style={{ "--v": Math.max(4, a.value), "--i": i }} {...(press && !onPick ? { "data-about": key } : {})}>
              <i className="kd-a3__f" />
              <i className="kd-a3__l" />
              <i className="kd-a3__r" />
              <i className="kd-a3__t" />
              {onPick ? (
                <button type="button" className="kd-a3__n" onClick={() => onPick(a.id)} aria-label={label}>
                  {says}
                </button>
              ) : press ? (
                <button type="button" className="kd-a3__n" data-about={key} aria-label={label}>
                  {says}
                </button>
              ) : (
                <span className="kd-a3__n">{says}</span>
              )}
              <span className="kd-a3__k" aria-hidden="true">
                {a.short || SHORT[a.id] || String(a.title).split(" ")[0]}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * One figure out of its most, as a lit globe in space with a ring round it: as much of the ring is lit as the figure is of
 * its most.
 * @param value, max  the figure and its most (50 of 100, 22.5 of 36)
 * @param tone        "strong" | "mid" | "low"
 * @param label       what the figure is, said under it and to a screen reader
 * @param about       what pressing it explains (the page's sheet); without it nothing is pressable
 */
export function Orb({ value, max = 100, tone = "mid", label = "", about = "" }) {
  const says = Number.isInteger(value) ? String(value) : Number(value).toFixed(1);
  const press = about ? { "data-about": about, role: "button", tabIndex: 0 } : { role: "img" };
  return (
    <div className={`kd-orb kd-orb--${tone}`} style={{ "--p": Math.max(0, Math.min(1, value / max)) }} aria-label={`${label}: ${max} में से ${says}${about ? "। अर्थ जानें" : ""}`} {...press}>
      <i className="kd-sky__stars" aria-hidden="true" />
      {/* the ring goes behind the globe above its middle and in front of it below: the same ring twice, each half cut */}
      <span className="kd-orb__half" aria-hidden="true">
        <i className="kd-orb__ring" />
      </span>
      <i className="kd-orb__ball" aria-hidden="true" />
      <span className="kd-orb__half kd-orb__half--front" aria-hidden="true">
        <i className="kd-orb__ring" />
      </span>
      <span className="kd-orb__n" aria-hidden="true">
        <b>{says}</b>
        <small>/ {max}</small>
      </span>
    </div>
  );
}

/** The circle of the nakshatras with two birth Moons on it, turning slowly: how far apart the two stand. */
/** The zodiac's ring with one Moon on it (a birth), or two (a match). */
export function MoonRing({ a, b }) {
  return (
    <div className="kd-sky kd-sky--ring" aria-hidden="true">
      <i className="kd-sky__stars" />
      <i className="kd-sky__stars kd-sky__stars--b" />
      <div className="kd-sky__space">
        <div className="kd-sky__tilt">
          <Ring moons={[{ lon: a, c: "#ffd56b" }, ...(Number.isFinite(b) ? [{ lon: b, c: "#f4b9e8" }] : [])]} />
        </div>
      </div>
    </div>
  );
}

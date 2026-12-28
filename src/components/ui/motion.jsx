// src/components/ui/motion.jsx
// Shared motion primitives used across the public site.
//
// 28 Dec 2026: written on what browsers do themselves (the Web Animations API, IntersectionObserver, scroll-linked CSS) in
// place of the framer-motion library. Measured with the CPU slowed four times, the page dropped 41 of 64 frames while
// scrolling: every scrolled frame ran the library's scroll and spring code on the main thread. Now a reveal is one animation
// the browser runs by itself, and whatever follows the scroll (the progress line, the hero, the parallax) is CSS, off the
// main thread. The props kept the names they had, so the sections read as before.

import React, { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";

export const EASE = [0.16, 1, 0.3, 1];
const css = (e) => (Array.isArray(e) ? `cubic-bezier(${e.join(",")})` : e || "ease");
const reduced = () => typeof window !== "undefined" && Boolean(window.matchMedia) && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const useIsoLayout = typeof window === "undefined" ? useEffect : useLayoutEffect;

/* ------------------------------------------------------------------ */
/* seen(el, amount, fn): once, when that share of it is on screen      */
/* ------------------------------------------------------------------ */
const observers = new Map(); // one per amount, shared by the page
function seen(el, amount, fn) {
  if (typeof IntersectionObserver === "undefined") {
    fn();
    return () => {};
  }
  let o = observers.get(amount);
  if (!o) {
    o = { calls: new Map() };
    o.io = new IntersectionObserver(
      (list) => {
        for (const e of list) {
          if (!e.isIntersecting) continue;
          const f = o.calls.get(e.target);
          o.calls.delete(e.target);
          o.io.unobserve(e.target);
          if (f) f();
        }
      },
      { threshold: amount }
    );
    observers.set(amount, o);
  }
  o.calls.set(el, fn);
  o.io.observe(el);
  return () => {
    o.calls.delete(el);
    o.io.unobserve(el);
  };
}

/* ------------------------------------------------------------------ */
/* motion.div, motion.a …: initial → animate, and exit in a presence   */
/* ------------------------------------------------------------------ */
const px = (v) => (typeof v === "number" ? `${v}px` : v);
/** { opacity, y, scale, clipPath, height } as CSS; with reduced motion only the opacity changes */
function styleOf(state, calm) {
  const out = {};
  if (!state) return out;
  if (state.opacity !== undefined) out.opacity = state.opacity;
  if (calm) return out;
  if (state.y !== undefined) out.translate = `0 ${px(state.y)}`;
  if (state.scale !== undefined) out.scale = String(state.scale);
  if (state.clipPath !== undefined) out.clipPath = state.clipPath;
  if (state.height !== undefined) out.height = px(state.height);
  return out;
}

const Presence = createContext(null); // { leaving, quiet, done } from the AnimatePresence above
const Group = createContext(null); // { delay, stagger, wait } from the Stagger above

function play(el, from, to, { duration = 0.5, delay = 0, ease } = {}, after) {
  const calm = reduced();
  const a = styleOf(from, calm);
  const b = styleOf(to, calm);
  if (b.height === "auto") b.height = `${el.scrollHeight}px`;
  if (a.height === "auto") a.height = `${el.scrollHeight}px`;
  if (!el.animate || !Object.keys(b).length) {
    if (after) after();
    return null;
  }
  const run = el.animate([a, b], { duration: duration * 1000, delay: delay * 1000, easing: css(ease), fill: "both" });
  run.onfinish = () => {
    if (after) after(run);
  };
  return run;
}

function make(Tag) {
  return function Motion({ initial, animate, exit, whileInView, viewport, transition = {}, variants, style, ...rest }) {
    const ref = useRef(null);
    const presence = useContext(Presence);
    const group = useContext(Group);
    const from = variants ? variants.hidden : initial;
    const { transition: own, ...to } = (variants ? variants.show : whileInView || animate) || {};
    // decided once, when it appears: asked again on a later draw, a child that stood still from the start was given its hidden
    // starting style and vanished (the assistant's greeting, 28 Dec 2026)
    const [still] = useState(() => from === false || !from || Boolean(presence && presence.quiet));
    const run = useRef(null);
    const last = useRef({ from, to, exit, transition: own || transition, viewport });
    last.current = { from, to, exit, transition: own || transition, viewport };

    useIsoLayout(() => {
      const el = ref.current;
      if (!el || still) return undefined;
      const rest = (keep) => {
        for (const k of Object.keys(styleOf(last.current.from, false))) if (k !== keep) el.style[k] = "";
      };
      if (reduced()) rest("opacity"); // less motion asked for: everything stands in its place from the start, and only fades in
      const go = (extra = 0) => {
        const t = last.current.transition;
        run.current = play(el, last.current.from, last.current.to, { ...t, delay: (t.delay || 0) + extra }, (a) => {
          // the element rests in its own style: no animation is left holding it (that would trap what is inside)
          rest();
          if (a) a.cancel();
        });
      };
      let stop = null;
      if (group && variants) {
        const i = [...el.parentElement.children].indexOf(el);
        stop = group.wait(() => go(group.delay + Math.max(0, i) * group.stagger));
      } else if (whileInView) stop = seen(el, (last.current.viewport || {}).amount || 0.2, () => go());
      else go();
      return () => {
        if (stop) stop();
        if (run.current) run.current.cancel();
      };
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    const leaving = Boolean(presence && presence.leaving);
    const out = useRef(null);
    useIsoLayout(() => {
      if (!leaving) {
        // 28 Dec 2026: it came back before it had finished leaving (the menu button tapped twice quickly). The leaving
        // animation holds its last frame, so it is cancelled here — otherwise the menu stayed open but invisible.
        if (out.current) out.current.cancel();
        out.current = null;
        return;
      }
      const { exit: gone, to: here, transition: t } = last.current;
      const done = presence.done;
      if (gone && ref.current) out.current = play(ref.current, here, gone, { ...t, delay: 0 }, () => done && done());
      else if (done) done();
    }, [leaving]); // eslint-disable-line react-hooks/exhaustive-deps

    const start = still ? null : styleOf(from, false);
    const el = <Tag ref={ref} style={start ? { ...start, ...style } : style} {...rest} />;
    // what sits inside leaves with it, but only this one says when it is over
    return presence && presence.done ? <Presence.Provider value={{ ...presence, done: null }}>{el}</Presence.Provider> : el;
  };
}
const made = {};
export const motion = new Proxy(made, {
  get: (_, tag) => made[tag] || (made[tag] = make(tag)),
});

/** Keeps a child that was taken away on the page until its `exit` has played. */
export function AnimatePresence({ children, initial = true, onExitComplete }) {
  const now = React.Children.toArray(children).filter(React.isValidElement);
  const [shown, setShown] = useState(now);
  const first = useRef(true);
  const over = useRef(onExitComplete);
  over.current = onExitComplete;
  const keys = now.map((c) => c.key).join("|");
  const gone = shown.filter((c) => !now.some((n) => n.key === c.key));
  useEffect(() => {
    first.current = false;
  }, []);
  useIsoLayout(() => {
    setShown((s) => [...now, ...s.filter((c) => !now.some((n) => n.key === c.key))]);
  }, [keys]); // eslint-disable-line react-hooks/exhaustive-deps
  const quiet = initial === false && first.current;
  const end = (key) => {
    setShown((s) => s.filter((c) => c.key !== key));
    if (gone.length <= 1 && over.current) over.current();
  };
  return (
    <>
      {[...now.map((c) => [c, false]), ...gone.map((c) => [c, true])].map(([c, leaving]) => (
        <Presence.Provider key={c.key} value={{ leaving, quiet, done: leaving ? () => end(c.key) : () => {} }}>
          {c}
        </Presence.Provider>
      ))}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Reveal — fades + lifts children once they enter the viewport.       */
/* ------------------------------------------------------------------ */
export function Reveal({ children, delay = 0, y = 34, duration = 0.95, amount = 0.25, as = "div", ...rest }) {
  const Tag = motion[as];
  return (
    <Tag initial={{ opacity: 0, y }} whileInView={{ opacity: 1, y: 0 }} viewport={{ amount }} transition={{ duration, delay, ease: EASE }} {...rest}>
      {children}
    </Tag>
  );
}

/* ------------------------------------------------------------------ */
/* MaskLine — a line of text that slides up from behind a mask.        */
/* ------------------------------------------------------------------ */
export function MaskLine({ children, delay = 0, duration = 1.05, className = "" }) {
  // the group watches the MASK, not the line: the line starts below the mask, which clips it, so watching the line itself
  // would report "not on screen" for ever and the heading would stay hidden
  return (
    <Stagger as="span" className="reveal-mask" amount={0.15} delay={delay}>
      <motion.span className={`reveal-line ${className}`} variants={{ hidden: { y: "125%" }, show: { y: "0%", transition: { duration, ease: EASE } } }}>
        {children}
      </motion.span>
    </Stagger>
  );
}

/* ------------------------------------------------------------------ */
/* SplitWords — word-by-word masked headline reveal                    */
/* ------------------------------------------------------------------ */
export function SplitWords({ text, className = "", delay = 0, stagger = 0.055, amount = 0.2 }) {
  const words = String(text).split(" ");
  const ref = useRef(null);
  useIsoLayout(() => {
    const el = ref.current;
    if (!el || !el.animate) return undefined;
    const list = [...el.querySelectorAll(".word")];
    const calm = reduced();
    const runs = list.map((w, i) =>
      w.animate([calm ? { opacity: 0 } : { opacity: 0, translate: "0 110%" }, calm ? { opacity: 1 } : { opacity: 1, translate: "0 0" }], { duration: 1000, delay: (delay + i * stagger) * 1000, easing: css(EASE), fill: "backwards" })
    );
    runs.forEach((r) => r.pause());
    const stop = seen(el, amount, () => runs.forEach((r) => r.play()));
    return () => {
      stop();
      runs.forEach((r) => r.cancel());
    };
  }, [text, delay, stagger, amount]);
  return (
    <span className={className} ref={ref} aria-label={text}>
      {words.map((w, i) => (
        <span className="word-wrap" key={`${w}-${i}`} aria-hidden="true">
          <span className="word">
            {w}
            {i < words.length - 1 ? "\u00A0" : ""}
          </span>
        </span>
      ))}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Stagger — a list container whose children rise in sequence.         */
/* ------------------------------------------------------------------ */
export function Stagger({ children, className = "", stagger = 0.09, delay = 0, amount = 0.2, as: Tag = "div", ...rest }) {
  const ref = useRef(null);
  const waiting = useRef([]);
  const [group] = useState(() => ({
    delay,
    stagger,
    wait: (fn) => {
      waiting.current.push(fn);
      return () => {
        waiting.current = waiting.current.filter((f) => f !== fn);
      };
    },
  }));
  useIsoLayout(() => {
    if (!ref.current) return undefined;
    return seen(ref.current, amount, () => {
      waiting.current.forEach((f) => f());
      waiting.current = [];
    });
  }, [amount]);
  return (
    <Group.Provider value={group}>
      <Tag ref={ref} className={className} {...rest}>
        {children}
      </Tag>
    </Group.Provider>
  );
}

export const riseItem = {
  hidden: { opacity: 0, y: 28 },
  show: { opacity: 1, y: 0, transition: { duration: 0.85, ease: EASE } },
};

/* ------------------------------------------------------------------ */
/* Magnetic — element leans toward the cursor, springs back on exit.   */
/* ------------------------------------------------------------------ */
export function Magnetic({ children, strength = 0.32, className = "", ...rest }) {
  const ref = useRef(null);
  const lean = (e) => {
    const r = ref.current.getBoundingClientRect();
    ref.current.style.translate = reduced() ? "" : `${(e.clientX - (r.left + r.width / 2)) * strength}px ${(e.clientY - (r.top + r.height / 2)) * strength}px`;
  };
  return (
    <div ref={ref} onMouseMove={lean} onMouseLeave={() => (ref.current.style.translate = "")} className={`magnetic ${className}`} {...rest}>
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Counter — counts up to a number when it scrolls into view.          */
/* ------------------------------------------------------------------ */
export function Counter({ to, duration = 1.9, suffix = "", prefix = "" }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || reduced()) return undefined;
    let id = 0;
    let t0 = 0;
    const say = (v) => (el.textContent = `${prefix}${v}${suffix}`);
    const step = (t) => {
      t0 = t0 || t;
      const p = Math.min(1, (t - t0) / (duration * 1000));
      say(Math.round(to * (1 - (1 - p) ** 4)));
      if (p < 1) id = requestAnimationFrame(step);
    };
    const stop = seen(el, 0.6, () => (id = requestAnimationFrame(step)));
    return () => {
      stop();
      cancelAnimationFrame(id);
      say(to);
    };
  }, [to, duration, prefix, suffix]);
  // the real figure is in the page from the first paint; the count is only how it arrives
  return <span ref={ref}>{`${prefix}${to}${suffix}`}</span>;
}

/* ------------------------------------------------------------------ */
/* Parallax — a layer that moves at another rate than the scroll (CSS) */
/* ------------------------------------------------------------------ */
export function Parallax({ children, distance = 90, className = "", style }) {
  return (
    <div className={`parallax ${className}`} style={{ "--far": `${distance}px`, ...style }}>
      {children}
    </div>
  );
}

/* Small arrow glyph used on buttons/links. */
export function Arrow({ size = 14 }) {
  return (
    <svg
      className="btn__ico"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M3 13L13 3M13 3H5.5M13 3v7.5"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

// Drag to reorder, for a mouse, a pen or a finger (pointer events; HTML drag-and-drop does not work on touch), and the arrow keys
// for a keyboard. The list is re-drawn in its new order while you drag; onDrop is told the final order once.
import { useCallback, useRef, useState } from "react";

/** `id` taken to where `over` stands. */
export function movedTo(list, id, over) {
  const from = list.indexOf(id);
  const to = list.indexOf(over);
  if (from < 0 || to < 0 || from === to) return list;
  const next = list.filter((x) => x !== id);
  next.splice(to, 0, id);
  return next;
}

/** `id` one step back (−1) or on (+1). */
export function nudged(list, id, by) {
  const i = list.indexOf(id);
  const j = i + by;
  return i < 0 || j < 0 || j >= list.length ? list : movedTo(list, id, list[j]);
}

/**
 * @param kind  marks the draggable things: data-drag={kind} data-drag-id={id}
 * @returns { order: what to draw (null: as given), dragging: id, start(id, ids, event), key(id, ids, event), clicked(): was it a drag? }
 */
export function useDragSort(kind, onDrop) {
  const [state, setState] = useState(null);
  const ref = useRef(null);
  const dragged = useRef(false);

  const start = useCallback(
    (id, ids, e) => {
      if (e.button > 0) return;
      // 9 Dec 2026: a list in a scrolling box of its own (data-drag-box, the groups dropdown) scrolls itself near its edges
      const own = e.currentTarget && e.currentTarget.closest ? e.currentTarget.closest(`[data-drag-box="${kind}"]`) : null;
      const from = { id, x: e.clientX, y: e.clientY, order: ids, moved: false, box: own };
      ref.current = from;
      dragged.current = false;
      const move = (ev) => {
        const d = ref.current;
        if (!d) return;
        if (!d.moved && Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < 6) return;
        d.moved = true;
        dragged.current = true;
        ev.preventDefault();
        const under = document.elementFromPoint ? document.elementFromPoint(ev.clientX, ev.clientY) : null;
        const target = under && under.closest(`[data-drag="${kind}"]`);
        if (target) d.order = movedTo(d.order, d.id, target.getAttribute("data-drag-id"));
        // near the top or bottom edge the page scrolls, so a long list can be crossed in one drag
        if (d.box && d.box.getBoundingClientRect) {
          const r = d.box.getBoundingClientRect();
          if (ev.clientY < r.top + 28) d.box.scrollTop -= 12;
          else if (ev.clientY > r.bottom - 28) d.box.scrollTop += 12;
        } else if (ev.clientY < 90) window.scrollBy(0, -14);
        else if (ev.clientY > window.innerHeight - 60) window.scrollBy(0, 14);
        setState({ id: d.id, order: d.order });
      };
      const end = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", end);
        window.removeEventListener("pointercancel", end);
        const d = ref.current;
        ref.current = null;
        setState(null);
        if (d && d.moved && d.order !== ids) onDrop(d.order);
      };
      window.addEventListener("pointermove", move, { passive: false });
      window.addEventListener("pointerup", end);
      window.addEventListener("pointercancel", end);
    },
    [kind, onDrop]
  );

  const key = useCallback(
    (id, ids, e) => {
      const by = e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : 0;
      if (!by) return;
      e.preventDefault();
      const next = nudged(ids, id, by);
      if (next !== ids) onDrop(next);
    },
    [onDrop]
  );

  /** A click that ends a drag is not a click. */
  const clicked = useCallback(() => {
    const was = dragged.current;
    dragged.current = false;
    return was;
  }, []);

  return { order: state ? state.order : null, dragging: state ? state.id : "", start, key, clicked };
}

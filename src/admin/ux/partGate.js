// A hidden tab stops asking (phase 7, P1 of the phase 2 audit, 4 December 2026). Every workspace keeps its tabs mounted
// (PagePart), so a poller inside a hidden tab used to go on asking the server. PagePart now hands its children a gate: while
// the tab is hidden, everyVisible (visible.js) treats it like a background browser tab — no timed reads, a live "poke" is
// remembered — and the moment the tab is shown it catches up at once. Outside a PagePart there is no gate and nothing changes.
import { createContext, useContext, useEffect, useMemo, useRef } from "react";

export const PartGateContext = createContext(null);

/** The gate of the tab this component sits in, or null (always open). Stable for the life of the tab. */
export function usePartGate() {
  return useContext(PartGateContext);
}

/** For PagePart: a stable gate whose state follows `shown`; listeners hear each time it opens. */
export function useGateFor(shown) {
  const state = useRef(shown);
  const listeners = useRef(new Set());
  const gate = useMemo(
    () => ({
      paused: () => !state.current,
      onShow: (fn) => {
        listeners.current.add(fn);
        return () => listeners.current.delete(fn);
      },
    }),
    []
  );
  // set before children's effects read it on first mount
  state.current = shown;
  useEffect(() => {
    if (shown) for (const fn of [...listeners.current]) fn();
  }, [shown]);
  return gate;
}

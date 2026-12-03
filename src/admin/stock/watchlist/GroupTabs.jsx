// The Watchlist's groups as Kite shows its market watches: one strip of tabs — your own groups and NSE's indices (the word NIFTY
// is understood) — dragged into any order, and "+ New group".
import React, { useState } from "react";
import { useDragSort } from "./useDragSort";

export default function GroupTabs({ groups, selected, max, onSelect, onArrange, onCreate }) {
  const [making, setMaking] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [arranging, setArranging] = useState(false); // touch screens: a finger scrolls the strip until this is on
  const drag = useDragSort("tab", onArrange);
  const ids = groups.map((g) => g.id);
  const shown = (drag.order || ids).map((id) => groups.find((g) => g.id === id)).filter(Boolean);
  const own = groups.filter((g) => g.kind === "own").length;

  const create = async (e) => {
    e.preventDefault();
    setError("");
    try {
      await onCreate(name);
      setName("");
      setMaking(false);
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="wb-groups">
      <div className={`wb-tabs${arranging ? " is-arranging" : ""}`} role="tablist" aria-label="Watchlist groups">
        {shown.map((g) => (
          <button
            key={g.id}
            type="button"
            role="tab"
            aria-selected={selected === g.id}
            className={`wb-tab is-${g.kind}${drag.dragging === g.id ? " is-dragging" : ""}`}
            data-drag="tab"
            data-drag-id={g.id}
            data-tip={`${g.kind === "own" ? "Your own group" : g.index} · ${g.count} ${g.kind === "movers" ? "stocks at most, ranked by today's move" : g.kind === "indices" ? "entries" : `stock${g.count === 1 ? "" : "s"}`}${g.active ? " · the Desk, Advisor and Research follow this one" : ""}. Drag to move it (or Alt + arrow keys).`}
            onPointerDown={(e) => (e.pointerType !== "touch" || arranging) && drag.start(g.id, ids, e)}
            onKeyDown={(e) => e.altKey && drag.key(g.id, ids, e)}
            onClick={() => !drag.clicked() && onSelect(g.id)}
          >
            {g.active && <i aria-hidden="true" />}
            {g.name}
            {/* a count only on your own groups: "50 50" would read as nonsense on an index */}
            {g.kind === "own" && <small>{g.count || ""}</small>}
          </button>
        ))}
      </div>
      <div className="wb-groups__acts">
        <button type="button" className="wb-arrange" aria-pressed={arranging} onClick={() => setArranging((a) => !a)}>
          {arranging ? "Done" : "Move tabs"}
        </button>
        <button type="button" className="wb-new" aria-expanded={making} onClick={() => setMaking((m) => !m)} disabled={max > 0 && own >= max}>
          + New group
        </button>
      </div>
      {making && (
        <form className="wb-name" onSubmit={create}>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={30} placeholder="Name, e.g. Swing ideas" aria-label="New group name" autoFocus />
          <button type="submit">Create</button>
          {error && <span role="alert">{error}</span>}
        </form>
      )}
    </div>
  );
}

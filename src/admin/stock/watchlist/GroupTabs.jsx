// The Watchlist's groups — your own groups and NSE's indices (the word NIFTY is understood) — and "+ New group".
//
// 9 Dec 2026 (the owner: "let make all these in dropdown for better space utilization. also the order of the values we can put up
// or down by dragging"): the three rows of tabs became one dropdown. It names the group on show; it opens to the whole list, where
// a row is chosen with a click (or Enter) and moved up or down by dragging its handle (a mouse may drag the whole row; a finger
// uses the handle, so it can still scroll the list) or with Alt + ↑/↓. The order is saved as before (onArrange). A long list
// has a finder; while it filters, rows are not moved (a part of the list has no "above" and "below").
import React, { useEffect, useRef, useState } from "react";
import { useDragSort } from "./useDragSort";

const metaOf = (g) => (g.kind === "own" ? `Your group · ${g.count || 0} stock${g.count === 1 ? "" : "s"}` : g.kind === "movers" ? "Today's movers" : g.kind === "indices" ? `${g.count} indices` : `NSE index · ${g.count} stocks`);

export default function GroupTabs({ groups, selected, max, onSelect, onArrange, onCreate }) {
  const [making, setMaking] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const [find, setFind] = useState("");
  const box = useRef(null);
  const btn = useRef(null);
  const list = useRef(null);
  const drag = useDragSort("tab", onArrange);
  const ids = groups.map((g) => g.id);
  const shown = (drag.order || ids).map((id) => groups.find((g) => g.id === id)).filter(Boolean);
  const own = groups.filter((g) => g.kind === "own").length;
  const current = groups.find((g) => g.id === selected) || groups[0];
  const q = find.trim().toLowerCase().replace(/^nifty\s*/, "");
  const filtering = q.length > 0;
  const rows = filtering ? shown.filter((g) => `${g.name} ${g.index || ""}`.toLowerCase().includes(q)) : shown;

  // a press outside, or Escape, closes the list
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => box.current && !box.current.contains(e.target) && setOpen(false);
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  // opening puts the chosen group in view and the keyboard on it
  useEffect(() => {
    if (!open || !list.current) return;
    const on = list.current.querySelector('[aria-selected="true"]') || list.current.querySelector('[role="option"]');
    if (on) {
      if (on.scrollIntoView) on.scrollIntoView({ block: "nearest" });
      if (groups.length <= 8) on.focus();
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) setFind("");
  }, [open]);

  const close = () => {
    setOpen(false);
    if (btn.current) btn.current.focus();
  };
  const choose = (id) => {
    onSelect(id);
    close();
  };
  const onKey = (g, e) => {
    if (e.altKey && !filtering) return drag.key(g.id, ids, e);
    const items = list.current ? Array.from(list.current.querySelectorAll('[role="option"]')) : [];
    const i = items.indexOf(e.currentTarget);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = items[i + (e.key === "ArrowDown" ? 1 : -1)];
      if (next) next.focus();
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      const next = e.key === "Home" ? items[0] : items[items.length - 1];
      if (next) next.focus();
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      choose(g.id);
    }
  };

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
      <div className="wb-pick" ref={box} onKeyDown={(e) => e.key === "Escape" && open && (e.stopPropagation(), close())}>
        <button
          ref={btn}
          type="button"
          className="wb-pick__btn"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label={`Group ${current ? current.name : "—"} ${current && current.kind === "own" && current.count ? `${current.count} ` : ""}${groups.length} groups: press to choose another or change their order`}
          onClick={() => setOpen((o) => !o)}
        >
          <span className="wb-pick__label">Group</span>{" "}
          {current && current.active && <i aria-hidden="true" />}
          <b>{current ? current.name : "—"}</b>{" "}
          {current && current.kind === "own" && <small>{current.count || ""}</small>}{" "}
          <span className="wb-pick__of">{groups.length} groups</span>
          <span className="wb-pick__caret" aria-hidden="true">
            ▾
          </span>
        </button>
        {open && (
          <div className="wb-pick__menu">
            {groups.length > 8 && (
              <input
                type="search"
                className="wb-pick__find"
                value={find}
                onChange={(e) => setFind(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    const first = list.current && list.current.querySelector('[role="option"]');
                    if (first) first.focus();
                  } else if (e.key === "Enter" && rows.length) {
                    e.preventDefault();
                    choose(rows[0].id);
                  }
                }}
                placeholder="Find a group"
                aria-label="Find a group"
                autoFocus
              />
            )}
            <p className="wb-pick__hint">{filtering ? "Clear the finder to change the order." : "Drag ⠿ to move a group up or down (or Alt + ↑ / ↓). The order is saved."}</p>
            <ul ref={list} className="wb-pick__list" role="listbox" aria-label="Watchlist groups" data-drag-box="tab">
              {rows.map((g) => (
                <li
                  key={g.id}
                  role="option"
                  tabIndex={-1}
                  aria-selected={selected === g.id}
                  className={`wb-opt is-${g.kind}${drag.dragging === g.id ? " is-dragging" : ""}`}
                  data-drag="tab"
                  data-drag-id={g.id}
                  data-tip={`${g.kind === "own" ? "Your own group" : g.index} · ${g.count} ${g.kind === "movers" ? "stocks at most, ranked by today's move" : g.kind === "indices" ? "entries" : `stock${g.count === 1 ? "" : "s"}`}${g.active ? " · the Desk, Advisor and Research follow this one" : ""}. Drag to move it (or Alt + arrow keys).`}
                  onPointerDown={(e) => !filtering && e.pointerType !== "touch" && drag.start(g.id, ids, e)}
                  onKeyDown={(e) => onKey(g, e)}
                  onClick={() => !drag.clicked() && choose(g.id)}
                >
                  {!filtering && (
                    <span
                      className="wb-opt__grip"
                      aria-hidden="true"
                      onPointerDown={(e) => {
                        if (e.pointerType !== "touch") return; // a mouse or pen: the row's own handler starts the drag
                        e.stopPropagation();
                        drag.start(g.id, ids, e);
                      }}
                    >
                      ⠿
                    </span>
                  )}
                  <span className="wb-opt__name">
                    {g.active && <i aria-hidden="true" />}
                    {g.name}
                  </span>
                  <small>{metaOf(g)}</small>
                  {selected === g.id && (
                    <span className="wb-opt__tick" aria-hidden="true">
                      ✓
                    </span>
                  )}
                </li>
              ))}
              {rows.length === 0 && <li className="wb-pick__none">No group has “{find.trim()}” in its name.</li>}
            </ul>
          </div>
        )}
      </div>
      <div className="wb-groups__acts">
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

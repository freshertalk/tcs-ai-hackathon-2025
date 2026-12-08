// The "pick from" dropdown (8 Dec 2026, the owner: "provide a dropdown … NIFTY 50, NIFTY 100, NIFTY 200, NIFTY 500, NIFTY IT,
// NIFTY Banks etc."): the stock groups the server offers (NSE's own index lists), broad indices first, then the sectors.
// The choice is remembered on this device per list (Ten at 8 AM, Stocks of the Day).

import React, { useCallback, useState } from "react";
import "./group-picker.css";

const read = (key, fallback) => {
  try {
    return window.localStorage.getItem(key) || fallback;
  } catch (_) {
    return fallback;
  }
};

/** The remembered group of one list: [value, set]. "" means the list's own default. */
export function useGroupChoice(key) {
  const [v, setV] = useState(() => read(`drishti.group.${key}`, ""));
  const set = useCallback(
    (x) => {
      setV(x);
      try {
        window.localStorage.setItem(`drishti.group.${key}`, x);
      } catch (_) {
        /* private mode: the choice lasts for this visit */
      }
    },
    [key]
  );
  return [v, set];
}

/**
 * @param choices  [{ id, name, group, members, ready, default }] from the server
 * @param value    the chosen id ("" = the default)
 */
export default function GroupPicker({ choices, value, onChange, label = "Pick from", id }) {
  const list = Array.isArray(choices) ? choices : [];
  if (!list.length) return null;
  const def = list.find((c) => c.default) || list[0];
  const chosen = value && list.some((c) => c.id === value) ? value : def.id;
  const groups = [];
  for (const c of list) {
    const g = c.group || "Indices";
    let box = groups.find((x) => x.name === g);
    if (!box) groups.push((box = { name: g, items: [] }));
    box.items.push(c);
  }
  return (
    <label className="grp-pick" htmlFor={id}>
      <span>{label}</span>
      <select id={id} value={chosen} onChange={(e) => onChange(e.target.value === def.id ? "" : e.target.value)}>
        {groups.map((g) => (
          <optgroup key={g.name} label={g.name}>
            {g.items.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.ready === false ? " (ready this evening)" : ""}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </label>
  );
}

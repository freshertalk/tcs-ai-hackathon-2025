import React, { useEffect, useRef, useState } from "react";
import { api } from "../../api";

/** Type-ahead over the NSE instrument list. */
export function SymbolSearch({ onPick, disabled, taken = [], id = "wl-q", label = "Add a stock", placeholder = "Add a stock — name or symbol" }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState([]);
  const [state, setState] = useState("idle"); // idle | loading | done | error
  const [error, setError] = useState("");
  const timer = useRef(null);

  useEffect(() => {
    clearTimeout(timer.current);
    const term = q.trim();
    if (term.length < 2) {
      setResults([]);
      setState("idle");
      return undefined;
    }
    setState("loading");
    let alive = true;
    timer.current = setTimeout(() => {
      api(`/api/admin/market/search?q=${encodeURIComponent(term)}`)
        .then((d) => {
          if (!alive) return;
          setResults(d.results);
          setState("done");
        })
        .catch((e) => {
          if (!alive) return;
          setError(e.message);
          setState("error");
        });
    }, 250);
    return () => {
      alive = false;
      clearTimeout(timer.current);
    };
  }, [q]);

  const pick = (symbol) => {
    onPick(symbol);
    setQ("");
    setResults([]);
  };

  // Enter takes the first match that can be picked; Escape clears the box
  const onKey = (e) => {
    if (e.key === "Enter") {
      const first = results.find((r) => !taken.includes(r.symbol));
      if (first) {
        e.preventDefault();
        pick(first.symbol);
      }
    } else if (e.key === "Escape" && q) {
      e.preventDefault();
      setQ("");
    }
  };

  return (
    <div className="wl__search">
      <label className="adm-sr" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        type="search"
        name="stock-symbol-search"
        role="combobox"
        aria-expanded={results.length > 0}
        aria-controls={`${id}-pop`}
        aria-autocomplete="list"
        value={q}
        onChange={(e) => setQ(notAutofill(e.target.value, q))}
        onKeyDown={onKey}
        placeholder={disabled ? "Connect Zerodha to search stocks" : placeholder}
        disabled={disabled}
        spellCheck="false"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="characters"
        data-lpignore="true"
        data-1p-ignore="true"
        data-form-type="other"
      />
      <div className="wl__pop" id={`${id}-pop`}>
        {state === "loading" && <p className="adm-small">Searching…</p>}
        {state === "error" && <p className="adm-small is-down">{error}</p>}
        {state === "done" && results.length === 0 && <p className="adm-small">Nothing matches “{q.trim()}”.</p>}
        {results.length > 0 && (
          <ul className="wl__results">
            {results.map((r) => (
              <li key={r.symbol}>
                <button type="button" onClick={() => pick(r.symbol)} disabled={taken.includes(r.symbol)}>
                  <b>{r.symbol}</b>
                  <span>
                    {r.name}
                    {r.kind === "INDEX" ? " · index" : ""}
                    {taken.includes(r.symbol) ? " · already added" : ""}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/**
 * What the search box should hold after a change. A browser that mistakes it for a sign-in box pours a saved email into it in
 * one go (seen 24 Nov 2026: "Nothing matches 'name@…'"); a stock name or symbol never has an "@", so such a fill is dropped.
 */
export function notAutofill(next, prev = "") {
  const v = String(next || "");
  return v.includes("@") && v.length - String(prev || "").length > 3 ? prev : v;
}

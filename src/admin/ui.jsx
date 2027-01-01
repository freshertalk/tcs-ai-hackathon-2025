import React, { useEffect, useId, useRef, useState } from "react";
import { snack } from "./ux/snack";

export function Alert({ kind = "error", children }) {
  if (!children) return null;
  return (
    <div className={`adm-alert adm-alert--${kind}`} role={kind === "error" ? "alert" : "status"}>
      {children}
    </div>
  );
}

// a press is under way: words that came under a field now would move the button away from under it, and the press would be lost
let held = false;
if (typeof document !== "undefined") {
  document.addEventListener("pointerdown", () => (held = true), true);
  ["pointerup", "pointercancel"].forEach((n) => document.addEventListener(n, () => (held = false), true));
}

/** What is wrong with a field, by the browser's own check of it. */
function wrong(el) {
  const v = el.validity;
  if (v.valid || !el.willValidate) return "";
  if (v.badInput) return "Only a number goes here.";
  if (v.valueMissing) return "Fill this in.";
  if (v.typeMismatch && el.type === "email") return "Write the full address, like name@example.com.";
  if (v.rangeUnderflow || v.rangeOverflow) return el.max ? `From ${el.min || 0} to ${el.max}.` : `${el.min} or more.`;
  return el.title || el.validationMessage;
}

/**
 * A field that says under itself what is wrong with it (2 Jan 2027): when you leave it, or when the form is sent, never while you
 * type; the words go as soon as it is right. A field left empty is only named on sending. The rules are the input's own
 * (required, type, min, max, pattern); the browser still stops the form, and the first wrong field gets the cursor.
 */
export function Checked({ as: Tag = "div", hint = "", children, ...rest }) {
  const box = useRef(null);
  const [err, setErr] = useState("");
  const id = useId();
  useEffect(() => {
    const el = box.current;
    const look = (e) => {
      const f = e.target;
      if (!f.validity) return undefined;
      if (e.type === "invalid") {
        e.preventDefault(); // no bubble of the browser's: the words stand under the field
        const fold = f.closest("details");
        if (fold) fold.open = true;
        if (f.form && [...f.form.elements].find((x) => x.willValidate && !x.validity.valid) === f) f.focus();
        return setErr(wrong(f));
      }
      const say = () => setErr((was) => (was || (e.type === "focusout" && (f.value || f.validity.badInput)) ? wrong(f) : ""));
      if (e.type === "focusout" && held) return document.addEventListener("pointerup", () => setTimeout(say), { once: true });
      return say();
    };
    const on = ["invalid", "focusout", "input"];
    on.forEach((n) => el.addEventListener(n, look, true));
    return () => on.forEach((n) => el.removeEventListener(n, look, true));
  }, []);
  useEffect(() => {
    const f = box.current.querySelector("input, select, textarea");
    if (!f) return;
    if (f.dataset.by === undefined) f.dataset.by = f.getAttribute("aria-describedby") || "";
    const by = [f.dataset.by, hint && `${id}h`, err && `${id}e`].filter(Boolean).join(" ");
    if (by) f.setAttribute("aria-describedby", by);
    else f.removeAttribute("aria-describedby");
    if (err) f.setAttribute("aria-invalid", "true");
    else f.removeAttribute("aria-invalid");
  }, [err, hint, id]);
  return (
    <Tag ref={box} {...rest}>
      {children}
      {err && (
        <small className="adm-wrong" id={`${id}e`} aria-hidden={Tag === "label" || undefined}>
          {err}
        </small>
      )}
      {hint && (
        <p className="adm-hint" id={`${id}h`}>
          {hint}
        </p>
      )}
    </Tag>
  );
}

export function Field({ label, hint, id, children }) {
  return (
    <Checked className="adm-field" hint={hint}>
      <label htmlFor={id}>{label}</label>
      {children}
    </Checked>
  );
}

/** A read-only value with a Copy button — for the redirect URI to register with Google. */
export function CopyBox({ value }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      snack("Copied to the clipboard.", { tone: "ok", key: "copied", ms: 2500 });
      setDone(true);
      setTimeout(() => setDone(false), 1800);
    } catch (_) {
      /* clipboard blocked: the text is selectable anyway */
    }
  };
  return (
    <div className="adm-copy">
      <code>{value}</code>
      <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={copy}>
        {done ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

export function Loading({ label = "Loading…" }) {
  return (
    <div className="adm-loading" role="status">
      <i aria-hidden="true" />
      {label}
    </div>
  );
}

/**
 * A settings switch as an icon: a gear, with its name on hover and for screen readers.
 * Use it where a "Settings" / "Configure" text button would only take room from the facts beside it.
 */
export function GearButton({ label = "Settings", open = false, onClick, tip, className = "", solid = false }) {
  return (
    <button type="button" className={`adm-gear ${solid ? "adm-gear--solid" : ""} ${className}`.trim()} onClick={onClick} aria-expanded={open} aria-label={label} data-tip={tip || label}>
      <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
      </svg>
    </button>
  );
}

// The icon a button's words call for (24 Nov 2026) — the owner: "for all buttons put appropriate icons". Hundreds of buttons
// across the private area say what they do ("Save", "Refresh", "Download CSV", "Delete", "Write with AI"…); this reads those
// words and names the matching icon in data-ico, and ux/soft-buttons.css draws it before the words, in the button's own
// colour. Only an attribute is written — never the button's own content — so every page keeps working exactly as before.
// A button that already has an icon (an <svg> or an <img> inside), an icon-only button (×, ?, ☾) and the segmented chips are
// left alone; data-ico="none" on a button opts it out.
import { useEffect } from "react";

/** First match wins: [pattern on the button's words, icon]. Pure, for the tests. */
const RULES = [
  [/^(sign out|log ?out)/i, "logout"],
  [/^(sign in|log ?in|connect|log in to kite)/i, "login"],
  [/\b(with ai|ai\b|ask the|write the|review|coach|analy[sz]e|debrief|generate|what do they mean)/i, "sparkle"],
  [/^(save|apply|update|allow|done|got it|ok|yes|confirm|put it back|it has filled)\b/i, "save"],
  [/^(refresh|reload|retry|rescan|re-?read|check now|check sources|sync|scan)/i, "refresh"],
  [/(download|export|\bcsv\b|\bpdf\b|\bword\b file)/i, "download"],
  [/^(upload|import|choose file|add file|read .*(ledger|file|tradebook))/i, "upload"],
  [/^(delete|remove|clear|forget|sure\? delete|reset)/i, "trash"],
  [/^(\+\s?|add\b|new\b|create\b)/i, "plus"],
  [/^(edit|rename|change)\b/i, "edit"],
  [/^(cancel|close|dismiss|not now|keep mine|keep as is|leave|hide)\b/i, "close"],
  [/^(open|view|go to|show)\b/i, "open"],
  [/^(search|find)\b/i, "search"],
  [/^(settings|customi[sz]e|configure|setup|zerodha setup)\b/i, "gear"],
  [/^copy\b/i, "copy"],
  [/^(send|share|email me|invite)\b/i, "send"],
  [/^(start|run|play|measure|test|try|backtest|replay)\b/i, "play"],
  [/^(stop|pause|turn off)\b/i, "pause"],
  [/^print\b/i, "print"],
  [/^(lock|unlock)\b/i, "lock"],
  [/^(alert|set alert|price alert)/i, "bell"],
  [/^(filter|sort)\b/i, "filter"],
  [/^(undo|restore|revert)\b/i, "undo"],
  [/^(star|pin|favou?rite|save this view)/i, "star"],
  [/(chart|forecast|projection|levels)\b/i, "chart"],
];

/** The icon for a button's words, or "" when none fits. */
export function iconFor(text) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (t.length < 2 || t.length > 48) return "";
  if (/^[^a-z0-9+]+$/i.test(t)) return ""; // a symbol only (×, ?, ☾, ‹, ›)
  if (/^[+↻✎✓✕×←↑↓⤓✦★☆]|[⤓↓↻→↗]$/.test(t)) return ""; // the words bring their own sign: one is enough
  for (const [re, ico] of RULES) if (re.test(t)) return ico;
  return "";
}

const SELECTOR = "button.adm-btn, a.adm-btn, .hm .hm-btn:not(.hm-cta), .vd-actions button";

function tag(scope) {
  if (!scope || scope.nodeType !== 1) return;
  const list = scope.matches && scope.matches(SELECTOR) ? [scope] : [];
  list.push(...scope.querySelectorAll(SELECTOR));
  for (const el of list) {
    if (el.getAttribute("data-ico") === "none") continue;
    if (el.querySelector("svg, img")) {
      if (el.hasAttribute("data-ico")) el.removeAttribute("data-ico");
      continue;
    }
    const ico = iconFor(el.textContent);
    const was = el.getAttribute("data-ico") || "";
    if (ico !== was) {
      if (ico) el.setAttribute("data-ico", ico);
      else el.removeAttribute("data-ico");
    }
  }
}

// "Saving…", "Reading today…", "Signing in…": a page writes such words on a button while its request is on its way, and only then
const BUSY = /^\S*ing\b.*…$/i;
const width = new WeakMap(); // how wide a button was when it was pressed

/** A button at work says so (aria-busy; ux/flow.css draws the line along its foot) and keeps the width it had. */
function work(el) {
  const busy = BUSY.test(el.textContent.trim());
  if (busy === el.hasAttribute("data-work")) return;
  el.toggleAttribute("data-work", busy);
  if (busy) el.setAttribute("aria-busy", "true");
  else el.removeAttribute("aria-busy");
  el.style.minWidth = busy && width.get(el) ? `${width.get(el)}px` : "";
}

/** Mounted once (AdminApp). What a page adds is tagged before it is painted (2 Jan 2027): an icon that came later made the button
 *  wider, and on a phone pushed the page below it down by a row. */
export default function ButtonIcons() {
  useEffect(() => {
    if (typeof MutationObserver === "undefined") return undefined;
    const root = document.querySelector(".adm") || document.body;
    tag(root);
    const mo = new MutationObserver((records) => {
      const seen = new Set();
      for (const r of records) {
        const el = r.target.nodeType === 1 ? r.target : r.target.parentElement;
        const button = el && el.closest("button, a.adm-btn");
        if (button) seen.add(button);
        else r.addedNodes.forEach((n) => seen.add(n));
      }
      seen.forEach((el) => {
        if (!el.isConnected || el.nodeType !== 1) return;
        if (el.tagName === "BUTTON") work(el);
        if (!el.hasAttribute("data-work")) tag(el); // at work it keeps the icon it had
      });
    });
    const pressed = (e) => {
      const el = e.target.closest && e.target.closest("button");
      if (el && !el.hasAttribute("data-work")) width.set(el, el.offsetWidth);
    };
    mo.observe(root, { subtree: true, childList: true, characterData: true });
    document.addEventListener("click", pressed, true); // Enter in a form presses its button too
    return () => {
      mo.disconnect();
      document.removeEventListener("click", pressed, true);
    };
  }, []);
  return null;
}

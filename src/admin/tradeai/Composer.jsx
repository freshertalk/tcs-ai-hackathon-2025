// The question box: words, files, a stock after "@", the ready-made prompts, how to answer, the microphone and Send.

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { ACCEPT, LONG_PASTE, MAX_BYTES, MAX_FILES, nameOf, sizeText } from "./attach";
import { IcAt, IcBolt, IcCards, IcChev, IcEdit, IcFile, IcMic, IcPlus, IcSend, IcStop, IcWave, IcX } from "./icons";

// how a question is answered (server/ai/route.js): Auto picks for each question
export const MODES = [
  { id: "auto", label: "Auto", short: "Each question goes the best way" },
  { id: "fast", label: "Fast", short: "The desk's data at once, or a brief answer" },
  { id: "deep", label: "Deep", short: "Longer thinking, a fuller answer; slower" },
];
// the browser's own speech recognition, looked up when it is needed 
export const speech = () => (typeof window !== "undefined" ? window.SpeechRecognition || window.webkitSpeechRecognition || null : null);

/* --------------------------------------------------------------------------------- composer */
/** "@SB…" while typing: NSE stocks to pick from. */
function useMention(value) {
  const [list, setList] = useState([]);
  const m = /(^|\s)@([A-Za-z0-9&-]{1,20})$/.exec(value);
  const term = m ? m[2] : "";
  useEffect(() => {
    if (!term) {
      setList([]);
      return undefined;
    }
    let alive = true;
    const id = setTimeout(() => {
      api(`/api/admin/market/search?q=${encodeURIComponent(term)}`)
        .then((d) => alive && setList(((d && d.results) || []).slice(0, 6)))
        .catch(() => alive && setList([]));
    }, 150);
    return () => {
      alive = false;
      clearTimeout(id);
    };
  }, [term]);
  return { term, list };
}

/** The chips of the attached files: a thumbnail or a file icon, the name, what is happening to it, and a way to take it off. */
function FileChips({ files, onRemove }) {
  if (!files || !files.length) return null;
  return (
    <ul className="tai-files" aria-label="Attached files">
      {files.map((f) => (
        <li key={f.key} className={`tai-file is-${f.status}`}>
          {f.thumb ? <img src={f.thumb} alt="" className="tai-file__thumb" /> : <span className="tai-file__ico" aria-hidden="true"><IcFile /></span>}
          <span className="tai-file__txt">
            <b>{f.name}</b>
            <small>{f.status === "up" ? "Reading…" : f.status === "err" ? f.error : f.kind === "image" ? `Picture · ${sizeText(f.size)}` : `${f.chars ? `${f.chars.toLocaleString("en-IN")} characters` : sizeText(f.size)}${f.truncated ? " · shortened" : ""}`}</small>
          </span>
          {f.status === "up" && <i className="tai-file__spin" aria-hidden="true" />}
          {onRemove && (
            <button type="button" className="tai-file__x" onClick={() => onRemove(f.key)} aria-label={`Remove ${f.name}`}>
              <IcX />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Closes a menu on a click outside it or on Esc. */
export function useOutside(open, setOpen) {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false);
    const esc = (e) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open, setOpen]);
  return ref;
}

/** Where a composer menu opens: toward the larger room, above or below its button, and no taller than that room, so
 * the top bar never covers its first items (the composer sits mid-screen on a new chat and at the foot in a chat). */
function usePlace(open, ref) {
  const [place, setPlace] = useState({ up: true, maxHeight: 420 });
  useLayoutEffect(() => {
    if (!open || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    const bar = document.querySelector(".tai-top");
    const top = bar ? Math.max(0, bar.getBoundingClientRect().bottom) : 0;
    const above = r.top - top - 14;
    const below = window.innerHeight - r.bottom - 14;
    const up = above >= below;
    setPlace({ up, maxHeight: Math.max(160, Math.min(420, Math.floor(up ? above : below))) });
  }, [open, ref]);
  return place;
}

/**
 * How this chat answers, in one menu inside the composer (1 Jan 2027: the mode, the model, the thinking level and the microphone's
 * language were four controls side by side). The button says the mode, and the model when you picked one yourself.
 * The model and the thinking level are the owner's only (their key, their tokens).
 */
function AnswerMenu({ mode, onMode, choices, model, onModel, effort, onEffort, defaultName, lang, onLang }) {
  const [open, setOpen] = useState(false);
  const ref = useOutside(open, setOpen);
  const place = usePlace(open, ref);
  const picked = choices ? choices.models.find((m) => `${m.provider}|${m.model}` === model) : null;
  const eff = choices ? choices.efforts.find((x) => x.id === effort) || choices.efforts[0] || { name: "Auto" } : null;
  const how = MODES.find((x) => x.id === mode) || MODES[0];
  const said = [how.label, choices ? `AI model ${(picked && picked.name) || defaultName || "Default model"}` : "", eff ? `thinking ${eff.name}` : ""].filter(Boolean).join(", ");
  return (
    <span className="tai-mm" ref={ref}>
      <button type="button" className="tai-mm__btn" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open} aria-label={`How to answer: ${said}`} data-tip="How to answer: quick or deep, which AI model, how hard it thinks, and the microphone's language. Data questions never use a model.">
        <span>{how.label}</span>
        {picked && <span className="tai-mm__name">{picked.name.replace(/^Claude /, "")}</span>}
        <IcChev />
      </button>
      {open && (
        <div className={`tai-pop ${place.up ? "tai-pop--up" : ""} tai-pop--right tai-pop--mm`} style={{ maxHeight: place.maxHeight }} role="menu" aria-label="How to answer">
          <h6>Answer</h6>
          {MODES.map((x) => (
            <button key={x.id} type="button" role="menuitemradio" aria-checked={how.id === x.id} onClick={() => onMode(x.id)}>
              <span>{x.label}</span>
              <small>{x.short}</small>
            </button>
          ))}
          {choices && (
            <>
              <h6>Model</h6>
              <button type="button" role="menuitemradio" aria-checked={!picked} onClick={() => onModel("")}>
                <span>Default{defaultName ? ` — ${defaultName}` : ""}</span>
                <small>Picked on the AI page</small>
              </button>
              {choices.models.map((m) => (
                <button key={`${m.provider}|${m.model}`} type="button" role="menuitemradio" aria-checked={picked === m} onClick={() => onModel(`${m.provider}|${m.model}`)}>
                  <span>{m.name}</span>
                  <small>{m.company}</small>
                </button>
              ))}
              <h6>Thinking</h6>
              {choices.efforts.map((x) => (
                <button key={x.id} type="button" role="menuitemradio" aria-checked={x.id === effort} onClick={() => onEffort(x.id)}>
                  <span>{x.name}</span>
                  {x.text ? <small>{x.text}</small> : null}
                </button>
              ))}
            </>
          )}
          {speech() && onLang && (
            <>
              <h6>Microphone</h6>
              {[["en-IN", "English and Hinglish"], ["hi-IN", "हिंदी (Hindi)"]].map(([id, label]) => (
                <button key={id} type="button" role="menuitemradio" aria-checked={(lang === "hi-IN" ? "hi-IN" : "en-IN") === id} onClick={() => onLang(id)}>
                  <span>{label}</span>
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </span>
  );
}

/** "+": an order's first words, files, a stock, a desk prompt, hands-free voice. The file input stays in the composer so a drop, a paste and the picker all reach it. */
function PlusMenu({ onPick, onMention, onPrompt, disabled, full = false, quick = null, onQuick, voice = false, onVoice = null }) {
  const [open, setOpen] = useState(false);
  const ref = useOutside(open, setOpen);
  const place = usePlace(open, ref);
  const act = (fn) => () => {
    setOpen(false);
    fn();
  };
  return (
    <span className="tai-plus" ref={ref}>
      <button type="button" className="tai-icon tai-attach" onClick={() => setOpen((o) => !o)} disabled={disabled} aria-label={quick ? "Orders, files and more" : "Files and more"} aria-haspopup="menu" aria-expanded={open} data-tip={`${quick ? "Start an order, or add" : "Add"} pictures, PDF, Word, Excel, PowerPoint, CSV or text (up to ${MAX_FILES}, ${Math.round(MAX_BYTES / 1048576)} MB each) or a stock — files can also be dropped or pasted here`}>
        <IcPlus />
      </button>
      {open && (
        <div className={`tai-pop ${place.up ? "tai-pop--up" : ""}`} style={{ maxHeight: place.maxHeight }} role="menu" aria-label="Add">
          {quick && (
            // the order desk's first words: a press writes them in the box, nothing is sent by it
            <div className="tai-quick" role="group" aria-label="Quick commands">
              {quick.map((k) => (
                <button key={k.id} type="button" role="menuitem" className={`tai-quick__b ${k.tone ? `is-${k.tone}` : ""}`} onClick={act(() => onQuick(k))}>
                  {k.label}
                </button>
              ))}
            </div>
          )}
          <button type="button" role="menuitem" onClick={act(onPick)} disabled={full}>
            <IcFile /> <span>Add files or photos</span>
          </button>
          <button type="button" role="menuitem" onClick={act(onMention)}>
            <IcAt /> <span>Mention a stock</span>
          </button>
          <button type="button" role="menuitem" onClick={act(() => onPrompt("Desk verdict for @"))}>
            <IcBolt /> <span>Desk verdict for a stock</span>
          </button>
          <button type="button" role="menuitem" onClick={act(() => onPrompt("Stocks of the Day"))}>
            <IcCards /> <span>Stocks of the Day</span>
          </button>
          {onVoice && (
            <button type="button" role="menuitem" onClick={act(onVoice)}>
              <IcWave /> <span>{voice ? "Turn voice mode off" : "Voice mode: ask hands-free"}</span>
            </button>
          )}
        </div>
      )}
    </span>
  );
}

// the ready-made prompts' headings, by where each prompt comes from (server/ai/tradeai.js prompts())
const READY_HEAD = { frequent: "You ask often", recent: "You asked lately", you: "For you", position: "Your positions", watchlist: "Your watchlists", desk: "From the desk" };

export default function Composer({ value, onChange, onSend, onStop, busy, disabled, big, inputRef, mode, onMode, choices = null, model = "", onModel, effort = "auto", onEffort, defaultName = "", files = [], onFiles = null, onRemoveFile = null, voice = false, onVoice = null, prompts = null, quick = null, onPress = null, pill = null, lang = "en-IN", onLang = null, ph = "" }) {
  const [listening, setListening] = useState(false);
  const [drag, setDrag] = useState(false);
  const picker = useRef(null);
  const uploading = files.some((f) => f.status === "up");
  const ready = files.filter((f) => f.status === "ok").length;
  const canSend = !disabled && !uploading && Boolean(value.trim() || ready);
  const [pick, setPick] = useState(0);
  const rec = useRef(null);
  const { term, list } = useMention(value);
  const showList = Boolean(term && list.length);
  // Ready-made prompts (6 Dec 2026): the questions YOU ask most, your last ones, and prompts written from your open positions and
  // the stocks of your watchlists. They open when the box of a NEW chat is pressed, and narrow as you type; one press asks. In a
  // running chat they show only while you type (1 Jan 2027): the box takes the focus back after a question, and the list then
  // covered the very answer it was asked for.
  const [pOpen, setPOpen] = useState(false);
  const [pPick, setPPick] = useState(-1);
  // on a phone the box is one line high until you type: its hint is short enough to fit that line whole
  const [small, setSmall] = useState(() => typeof window !== "undefined" && window.innerWidth < 640);
  useEffect(() => {
    const on = () => setSmall(window.innerWidth < 640);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  const boxRef = useRef(null);
  const typed = value.trim().toLowerCase();
  const pItems = useMemo(() => {
    if (!prompts) return [];
    const words = typed.split(/\s+/).filter(Boolean);
    const seen = new Set();
    const out = [];
    for (const p of [...(prompts.frequent || []), ...(prompts.recent || []), ...(prompts.ready || [])]) {
      const k = String(p.text || "").toLowerCase();
      if (!k || seen.has(k) || k === typed) continue;
      seen.add(k);
      if (words.length && !words.every((w) => k.includes(w))) continue;
      out.push(p);
    }
    return out.slice(0, words.length ? 6 : 8);
  }, [prompts, typed]);
  const pSyms = useMemo(() => {
    if (!prompts || typed) return [];
    const open = (prompts.watchlists || []).find((l) => l.open) || (prompts.watchlists || [])[0];
    const held = (prompts.positions || []).map((s) => ({ s, held: true }));
    const rest = ((open && open.symbols) || []).filter((s) => !(prompts.positions || []).includes(s)).map((s) => ({ s, held: false }));
    return [...held, ...rest].slice(0, 8);
  }, [prompts, typed]);
  const showReady = pOpen && (big || typed) && !busy && !disabled && !showList && !value.includes("\n") && value.length < 70 && (pItems.length > 0 || pSyms.length > 0);
  useEffect(() => setPPick(-1), [typed, pOpen]);
  useEffect(() => {
    if (!pOpen) return undefined;
    const away = (e) => boxRef.current && !boxRef.current.contains(e.target) && setPOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("touchstart", away, { passive: true });
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("touchstart", away);
    };
  }, [pOpen]);
  const askReady = (t) => {
    setPOpen(false);
    if (!busy) onSend(t);
  };
  const editReady = (t) => {
    setPOpen(false);
    onChange(t);
    if (inputRef.current) inputRef.current.focus();
  };
  // the box grows with the text, smoothly (the height is measured, then eased to — CSS transition on height), up to 40% of the screen,
  // and only then scrolls inside
  const fit = useCallback(() => {
    const el = inputRef.current;
    if (!el) return;
    const prev = el.offsetHeight;
    el.style.height = "auto";
    const max = Math.max(120, Math.min(340, Math.round(window.innerHeight * 0.4)));
    const next = Math.min(el.scrollHeight, max);
    el.style.overflowY = el.scrollHeight > max ? "auto" : "hidden";
    if (prev && Math.abs(prev - next) > 1) {
      el.style.height = `${prev}px`;
      void el.offsetHeight; // the starting height is committed before the new one is set, so the change is eased
    }
    el.style.height = `${next}px`;
  }, [inputRef]);
  useLayoutEffect(() => {
    fit();
  }, [value, fit]);
  // the width can change after the text did (the page settling, the window resized, the chats panel opened): fit again
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return undefined;
    let w = el.offsetWidth;
    const again = () => {
      if (el.offsetWidth !== w) {
        w = el.offsetWidth;
        fit();
      }
    };
    window.addEventListener("resize", again);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(again) : null;
    if (ro) ro.observe(el);
    return () => {
      window.removeEventListener("resize", again);
      if (ro) ro.disconnect();
    };
  }, [inputRef, fit]);
  const take = (list) => {
    const picked = [...(list || [])];
    if (picked.length && onFiles) onFiles(picked);
  };
  const onPaste = (e) => {
    const cd = e.clipboardData;
    if (!cd || !onFiles) return;
    const fs = [...(cd.files || [])];
    if (fs.length) {
      e.preventDefault();
      onFiles(fs.map((f, i) => (f.name && !/^image\.(png|jpe?g)$/i.test(f.name) ? f : new File([f], nameOf(f, i), { type: f.type }))));
      return;
    }
    const t = cd.getData ? cd.getData("text") : "";
    if (t && t.length > LONG_PASTE) {
      e.preventDefault();
      onFiles([new File([t], "pasted-text.txt", { type: "text/plain" })]);
    }
  };
  const hasFiles = (e) => Boolean(e.dataTransfer && [...(e.dataTransfer.types || [])].includes("Files"));
  useEffect(() => setPick(0), [term]);
  useEffect(() => () => rec.current && rec.current.abort && rec.current.abort(), []);
  const choose = (sym) => {
    onChange(value.replace(/@([A-Za-z0-9&-]{1,20})$/, `${sym} `));
    if (inputRef.current) inputRef.current.focus();
  };
  const listen = () => {
    const SR = speech();
    if (!SR) return;
    if (listening && rec.current) {
      rec.current.stop();
      return;
    }
    const r = new SR();
    r.lang = lang; // English (India) or Hindi: the owner's choice beside the microphone
    r.interimResults = false;
    r.maxAlternatives = 1;
    r.onresult = (e) => {
      const said = Array.from(e.results)
        .map((x) => x[0].transcript)
        .join(" ")
        .trim();
      if (said) onChange(`${value ? `${value.trim()} ` : ""}${said}`);
    };
    r.onend = () => setListening(false);
    r.onerror = () => setListening(false);
    rec.current = r;
    setListening(true);
    r.start();
  };
  return (
    <div className={`tai-cw ${big ? "tai-cw--big" : ""}`} ref={boxRef}>
    <form
      className={`tai-comp ${big ? "tai-comp--big" : ""} ${drag ? "is-drag" : ""}`}
      onSubmit={(e) => {
        e.preventDefault();
        setPOpen(false);
        if (!busy && canSend) onSend(value);
      }}
      onDragEnter={(e) => {
        if (onFiles && hasFiles(e)) {
          e.preventDefault();
          setDrag(true);
        }
      }}
      onDragOver={(e) => {
        if (onFiles && hasFiles(e)) e.preventDefault();
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setDrag(false);
      }}
      onDrop={(e) => {
        if (!onFiles || !hasFiles(e)) return;
        e.preventDefault();
        setDrag(false);
        take(e.dataTransfer.files);
      }}
    >
      {drag && <div className="tai-drop" aria-hidden="true">Drop to attach — pictures, PDF, Word, Excel, CSV, text</div>}
      <FileChips files={files} onRemove={onRemoveFile} />
      {showList && (
        <ul className="tai-mention" role="listbox" aria-label="Stocks">
          {list.map((x, i) => (
            <li key={x.symbol} role="option" aria-selected={i === pick}>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => choose(x.symbol)}>
                <b>{x.symbol}</b>
                <small>{x.name}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
      {showReady && (
        <div className="tai-ready" role="listbox" aria-label="Ready-made prompts">
          {pSyms.length > 0 && (
            <div className="tai-ready__syms" role="group" aria-label="Desk verdict for one of your stocks">
              <span>Desk verdict</span>
              {pSyms.map((x) => (
                <button key={x.s} type="button" className={x.held ? "is-held" : ""} onMouseDown={(e) => e.preventDefault()} onClick={() => askReady(`Desk verdict for ${x.s}`)} data-tip={x.held ? `${x.s}: you hold it` : `${x.s}: on your watchlist`}>
                  {x.s}
                </button>
              ))}
            </div>
          )}
          <ul>
            {pItems.map((p, i) => (
              <React.Fragment key={p.text}>
                {!typed && (i === 0 || pItems[i - 1].kind !== p.kind) && <li className="tai-ready__h" role="presentation">{READY_HEAD[p.kind] || "Prompts"}</li>}
                <li role="option" aria-selected={i === pPick} className={i === pPick ? "is-pick" : ""}>
                  <button type="button" className="tai-ready__ask" onMouseDown={(e) => e.preventDefault()} onClick={() => askReady(p.text)}>
                    <span className="tai-ready__t">{p.text}</span>
                    {p.n > 1 && <small aria-label={`asked ${p.n} times`}>×{p.n}</small>}
                    {p.instant && (
                      <small className="tai-ready__fast" aria-label="answered at once from the desk's data" data-tip="Answered at once from the desk's data — no AI model">
                        ⚡
                      </small>
                    )}
                  </button>
                  <button type="button" className="tai-ready__edit" onMouseDown={(e) => e.preventDefault()} onClick={() => editReady(p.text)} aria-label={`Edit before asking: ${p.text}`} data-tip="Put it in the box to change it first">
                    <IcEdit />
                  </button>
                </li>
              </React.Fragment>
            ))}
          </ul>
        </div>
      )}
      <textarea
        ref={inputRef}
        rows={1}
        value={value}
        maxLength={4000}
        onChange={(e) => {
          onChange(e.target.value);
          setPOpen(true);
        }}
        onClick={() => big && setPOpen(true)}
        onPaste={onPaste}
        onKeyDown={(e) => {
          if (showReady && e.key === "Escape") {
            e.stopPropagation();
            setPOpen(false);
            return;
          }
          if (showReady && pItems.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            setPPick((p) => (e.key === "ArrowDown" ? (p + 1) % pItems.length : (p <= 0 ? pItems.length : p) - 1));
            return;
          }
          if (showReady && pPick >= 0 && pItems[pPick] && (e.key === "Enter" || e.key === "Tab") && !e.shiftKey) {
            e.preventDefault();
            if (e.key === "Enter") askReady(pItems[pPick].text);
            else editReady(pItems[pPick].text);
            return;
          }
          if (showList && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            setPick((p) => (p + (e.key === "ArrowDown" ? 1 : list.length - 1)) % list.length);
            return;
          }
          if (showList && (e.key === "Enter" || e.key === "Tab")) {
            e.preventDefault();
            choose(list[pick].symbol);
            return;
          }
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            setPOpen(false);
            if (!busy && canSend) onSend(value);
          }
        }}
        placeholder={small ? (big ? (ph ? "Ask, or type an order…" : "Ask TradeAI anything…") : "Reply to TradeAI…") : big ? ph || "Ask about a stock, the market or a level… (@ for a stock)" : ph ? "Ask, or type an order — English, Hinglish or हिंदी" : "Reply to TradeAI… (@ for a stock)"}
        aria-label="Your question"
        disabled={disabled}
      />
      <div className="tai-comp__row">
        {onFiles && (
          <>
            <input ref={picker} type="file" multiple accept={ACCEPT} hidden onChange={(e) => { take(e.target.files); e.target.value = ""; }} />
            <PlusMenu
              disabled={disabled}
              full={files.length >= MAX_FILES}
              quick={quick}
              onQuick={(k) => {
                if (k.action) return onPress && onPress(k);
                if (k.send) return onSend(k.text);
                onChange(k.text);
                if (inputRef.current) inputRef.current.focus();
                return null;
              }}
              voice={voice}
              onVoice={onVoice}
              onPick={() => picker.current && picker.current.click()}
              onMention={() => {
                onChange(`${value}${value && !/\s$/.test(value) ? " " : ""}@`);
                if (inputRef.current) inputRef.current.focus();
              }}
              onPrompt={(t) => {
                onChange(t);
                if (inputRef.current) inputRef.current.focus();
              }}
            />
          </>
        )}
        {/* where a confirmed card would go: always in sight */}
        {pill}
        <span className="tai-comp__spacer" />
        {value.length > 3400 && <span className="tai-comp__count">{value.length}/4000</span>}
        {onMode && <AnswerMenu mode={mode} onMode={onMode} choices={onModel && onEffort ? choices : null} model={model} onModel={onModel} effort={effort} onEffort={onEffort} defaultName={defaultName} lang={lang} onLang={onLang} />}
        {speech() && !busy && (
          <button type="button" className={`tai-icon tai-mic ${listening ? "is-on" : ""}`} onClick={listen} aria-label={listening ? "Stop listening" : "Speak your question"} aria-pressed={listening} data-tip={listening ? "Listening… press to stop" : "Speak your question"}>
            <IcMic />
          </button>
        )}
        {busy ? (
          <button type="button" className="tai-send is-stop" onClick={onStop} aria-label="Stop the answer" data-tip="Stop (Esc)">
            <IcStop />
          </button>
        ) : (
          <button type="submit" className="tai-send" disabled={!canSend} aria-label="Send" data-tip={uploading ? "Reading your files…" : undefined}>
            <IcSend />
          </button>
        )}
      </div>
    </form>
    </div>
  );
}

/* ----------------------------------------------------------------------------- an answer */

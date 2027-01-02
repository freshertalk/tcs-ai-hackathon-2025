// TradeAI: one calm column of conversation, a question box at its foot and a sidebar you can close.
//
// Every message goes to one address. DrishtiAI's rules read it first and answer from its own data, with the AI on or off (server/brain);
// an order goes to the order desk, which prepares a card; the AI, when its switch is on, is asked only for what the data cannot say.
// Each answer says where it came from, and nothing is changed or sent before a press on its card.

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { useAuth } from "../auth";
import { useDialog } from "../dialog/DialogProvider";
import Shell from "../Shell";
import { GoalChip } from "../stock/trade/DailyGoal";
import { MAX_BYTES, MAX_FILES, dropFile, isImage, nameOf, prepareImage, uploadFile } from "./attach";
import "./tradeai.css";
import { snack } from "../ux/snack";
import { everyVisible } from "../visible";
import { useTopics } from "../live";
import { loadAiStatus } from "../aiStatus";
import { usePrefs } from "../prefs";
import ChatTrade from "../chattrade/ChatTrade";
// 11 Dec 2026: one chat for the analyst and the order desk — a command typed here gets its card in this thread
import { DeskTurn, DeskWorking, TradePill, rememberOffer, useTradeSide } from "./TradeSide";
import { QUICK, deskLine, mergeThread } from "./thread";
import { AiOff } from "../AiMaster";
import Composer, { MODES, speech } from "./Composer";
import { ASKING, Answer, Question, Working, reduced } from "./Answer";
import Sidebar, { SidePanel, VoiceBar } from "./Side";
import { hush, speak } from "./speak";
import { IcBolt, IcChat, IcDown, IcExport, IcGear, IcGhost, IcList, IcNew, IcRefresh, IcRetry, IcSide, IcTrade } from "./icons";

/**
 * The market at first sight, in the top bar (27 Nov 2026): NIFTY 50 and Bank Nifty with their change, nothing more (1 Jan 2027,
 * the owner: "only required things on screen"). Read every 5 seconds while the market is open (once a minute after it), and at once when the market changes.
 */
function MarketLine() {
  const [ctx, setCtx] = useState(null);
  useEffect(() => {
    let alive = true;
    const read = () =>
      api("/api/admin/market/context")
        .then((d) => {
          if (!alive) return;
          setCtx(d);
        })
        .catch(() => {});
    read();
    const stop = everyVisible(read, 5000, { topics: ["market"] });
    return () => {
      alive = false;
      if (stop) stop();
    };
  }, []);
  const items = ctx && ctx.available && Array.isArray(ctx.items) ? ctx.items.filter((x) => x.available && /nifty 50|nifty bank|bank nifty/i.test(x.name)).slice(0, 2) : [];
  return (
    <span className="tai-mkt" aria-label="The market now">
      {items.map((x) => (
        <span key={x.id || x.name} className={`tai-mkt__i ${x.changePct > 0 ? "is-up" : x.changePct < 0 ? "is-down" : ""}`}>
          <small>{x.name}</small>
          <b>{Number(x.last).toLocaleString("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: 2 })}</b>
          <em>{typeof x.changePct === "number" ? `${x.changePct > 0 ? "+" : ""}${x.changePct.toFixed(2)}%` : ""}</em>
        </span>
      ))}
    </span>
  );
}

// how many suggestions the empty chat shows; every other prompt is in the Prompt library
const SUGGESTED = 4;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const store = {
  get(k, d) {
    try {
      const v = window.localStorage.getItem(k);
      return v === null ? d : JSON.parse(v);
    } catch (_) {
      return d;
    }
  },
  set(k, v) {
    try {
      window.localStorage.setItem(k, JSON.stringify(v));
    } catch (_) {
      /* a private window: fine */
    }
  },
};

function greeting(d = new Date()) {
  const h = new Date(d.getTime() + 5.5 * 3600000).getUTCHours();
  return h < 5 ? "Working late" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : h < 22 ? "Good evening" : "Good night";
}
function firstName(user) {
  const raw = ((user && user.name) || "").trim().split(/\s+/)[0] || "there";
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}
/* ------------------------------------------------------------------------------------ page */
export default function TradeAI() {
  const { user } = useAuth() || {};
  const ask = useDialog();
  const isOwner = Boolean(user && user.role === "superadmin");
  const [convs, setConvs] = useState(null);
  const [q, setQ] = useState("");
  const [conv, setConv] = useState(null);
  const [text, setText] = useState("");
  const [job, setJob] = useState(null);
  const [err, setErr] = useState("");
  const [fresh, setFresh] = useState(null);
  const [side, setSide] = useState(() => (typeof window !== "undefined" && window.innerWidth < 1024 ? false : store.get("tai.side", true)));
  const [sugg, setSugg] = useState(null);
  const [atBottom, setAtBottom] = useState(true);
  const [titleEdit, setTitleEdit] = useState(false);
  const [top, setTop] = useState(56);
  const [mode, setModeState] = useState(() => store.get("tai.mode", "auto"));
  const [tset, setTset] = useState(null); // how TradeAI answers: settings, the default model and its fallbacks
  const [setOpen, setSetOpen] = useState(false);
  const setMode = (m) => {
    setModeState(m);
    store.set("tai.mode", m);
  };
  // the trader's control over tokens: which model answers, and how hard it thinks (kept on this device)
  const [picked, setPickedState] = useState(() => store.get("tai.model", ""));
  const [effort, setEffortState] = useState(() => store.get("tai.effort", "auto"));
  const setPicked = (m) => {
    setPickedState(m);
    store.set("tai.model", m);
  };
  const setEffort = (e) => {
    setEffortState(e);
    store.set("tai.effort", e);
  };
  useEffect(() => {
    api("/api/admin/tradeai/settings")
      .then(setTset)
      .catch(() => setTset(null));
  }, []);
  // the chat layout of 5 Dec 2026: a private chat (never listed, deleted when you leave it), voice mode, the sidebar's panels,
  // the chats' filter, the prompt chips, and whether Zerodha is connected (the desk's data comes from Kite)
  const [temp, setTemp] = useState(false);
  // "engines" | "cards" | "library" | "trade" (Chat Trade, the owner's only; /vdesk/tradeai?view=trade opens it)
  const [panel, setPanel] = useState(() => (typeof window !== "undefined" && new URLSearchParams(window.location.search).get("view") === "trade" ? "trade" : null));
  const [kite, setKite] = useState(null);
  const [cards, setCards] = useState(null);
  // 11 Dec 2026: the order desk's half of the open chat (a superadmin only), and the language the microphone listens for
  const tside = useTradeSide(conv, isOwner);
  const [vlang, setVlangState] = useState(() => (store.get("tai.voice.lang", "en-IN") === "hi-IN" ? "hi-IN" : "en-IN"));
  const vlangRef = useRef(vlang);
  vlangRef.current = vlang;
  const setVlang = (v) => {
    setVlangState(v);
    store.set("tai.voice.lang", v);
  };
  useEffect(() => {
    let alive = true;
    const read = () =>
      api("/api/admin/market/status")
        .then((d) => alive && d && d.mode && setKite({ connected: d.mode === "kite", demo: d.mode === "demo", open: Boolean(d.marketHours) }))
        .catch(() => {});
    read();
    const stop = everyVisible(read, 60000, { topics: ["market"] });
    return () => {
      alive = false;
      if (stop) stop();
    };
  }, []);
  // what this person keeps here (saved and scheduled questions) and the list of everything TradeAI can do
  const [mine, setMine] = useState(null);
  const loadMine = useCallback(() => {
    api("/api/admin/tradeai/mine")
      .then((d) => setMine(d && Array.isArray(d.prompts) && Array.isArray(d.scheduled) ? d : null))
      .catch(() => {});
  }, []);
  useEffect(() => {
    loadMine();
  }, [loadMine]);
  const { prefs } = usePrefs();
  const aloud = Boolean(prefs.chat && prefs.chat.voice);
  const [online, setOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine !== false);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
      hush();
    };
  }, []);
  const inputRef = useRef(null);
  const scrollRef = useRef(null);
  const openRef = useRef(null);
  const stopRef = useRef(false);
  // 28 Dec 2026: which chat is in front. `loadSeq`: only the chat asked for last is drawn. `viewRef` moves on when another chat
  // (or a new one) takes the screen: an answer still on its way for the one left is kept in ITS chat, never drawn over this one.
  const loadSeq = useRef(0);
  const viewRef = useRef(0);
  const narrow = () => typeof window !== "undefined" && window.innerWidth < 1024;

  // the chat fills the window under the site's header, and the page itself does not scroll
  useLayoutEffect(() => {
    const head = document.querySelector(".adm-head");
    const measure = () => setTop(head ? Math.max(0, Math.round(head.getBoundingClientRect().bottom)) : 56);
    measure();
    document.documentElement.classList.add("tai-lock");
    window.addEventListener("resize", measure);
    let ro = null;
    if (head && typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(measure);
      ro.observe(head);
    }
    return () => {
      document.documentElement.classList.remove("tai-lock");
      window.removeEventListener("resize", measure);
      if (ro) ro.disconnect();
    };
  }, []);

  const setUrl = (id) => {
    try {
      const u = new URL(window.location.href);
      if (id) u.searchParams.set("c", id);
      else u.searchParams.delete("c");
      window.history.replaceState(null, "", u.toString());
    } catch (_) {
      /* fine */
    }
  };

  const loadList = useCallback((query = "") => {
    return api(`/api/admin/tradeai/convs${query ? `?q=${encodeURIComponent(query)}` : ""}`)
      .then((d) => setConvs(Array.isArray(d && d.convs) ? d.convs : []))
      .catch(() => setConvs((c) => c || []));
  }, []);
  const loadSugg = useCallback(() => {
    setSugg(null);
    api("/api/admin/tradeai/suggest")
      .then((d) => setSugg(Array.isArray(d && d.suggestions) ? d : { suggestions: [] }))
      .catch(() => setSugg({ suggestions: [] }));
  }, []);

  // the ready-made prompts of the person signed in: what they ask most, their positions, their watchlists (6 Dec 2026)
  const [prompts, setPrompts] = useState(null);
  const loadPrompts = useCallback(() => {
    api("/api/admin/tradeai/prompts")
      .then((d) => setPrompts(d && (Array.isArray(d.ready) || Array.isArray(d.frequent)) ? d : null))
      .catch(() => {});
  }, []);
  useEffect(() => {
    loadPrompts();
  }, [loadPrompts]);

  // search the chats as you type (titles and messages)
  useEffect(() => {
    const id = setTimeout(() => loadList(q.trim()), q ? 250 : 0);
    return () => clearTimeout(id);
  }, [q, loadList]);
  // 6 Dec 2026: kept current while the page is open — a chat started or renamed in another tab or on another device shows in the
  // list ("tradeai" topic), and the ready-made prompts follow your positions as they open and close ("trading", gently: 5 s apart)
  useTopics(["tradeai"], () => loadList(q.trim()));
  useTopics(["trading"], loadPrompts, { gap: 5000 });

  const follow = useCallback(
    async (j0, convId, opts = {}) => {
      let j = j0;
      const view = viewRef.current;
      const left = () => view !== viewRef.current;
      setJob(j);
      stopRef.current = false;
      let fails = 0;
      let away = false; // the line saying that the connection is gone is on the screen
      while (!j.finishedAt && !stopRef.current && !left()) {
        // ONE request that waits on the server for the job's next step or its end (6 Dec 2026) — the page used to ask every
        // 350–900 ms, so an answer waited for the next look
        const t0 = Date.now();
        try {
          j = await api(`/api/admin/tradeai/job/${j.id}?wait=1&seen=${(j.steps || []).length}`);
          fails = 0;
          if (away) setErr("");
          away = false;
        } catch (e) {
          fails += 1;
          if (left()) break;
          if (e.code === "not_found") {
            setErr("The server was restarted while this answer was being written. Press Retry to ask again.");
            break;
          }
          if ((e.code === "no_connection" || e.status === 502 || e.status === 504) && fails < 60) {
            // the server goes on writing: about two minutes without a connection do not lose the answer (1 Jan 2027)
            if (fails === 2) {
              away = true;
              setErr("No connection just now. The answer is still being written; it is shown when the connection is back.");
            }
            await sleep(fails < 3 ? 400 : 2000);
            continue;
          }
          if (fails > 2) {
            setErr(e.message);
            break;
          }
        }
        if (!j || !j.id || left()) break;
        setJob(j);
        // a server that answers without waiting (an older one, or a proxy that cut the wait): never spin
        if (!j.finishedAt && Date.now() - t0 < 250) await sleep(400);
      }
      if (left()) {
        loadList(); // the answer is saved in its own chat
        return;
      }
      if (j && j.error) setErr(j.error);
      const ok = j && j.finishedAt && j.message && j.reply && !j.cancelled && !j.error && !stopRef.current;
      if (ok && openRef.current === convId && opts.local) {
        // the job carries the saved answer: it is added to the chat as it is, without reading the whole chat again
        setConv((c) => (c && (c.id === convId || !c.id) ? { ...c, id: convId, messages: [...c.messages.filter((x) => x.id !== j.message.id), { ...j.message, reply: j.reply }] } : c));
        setFresh(j.message.id);
      } else {
        const c = await api(`/api/admin/tradeai/convs/${convId}`).catch(() => null);
        if (left()) return;
        if (c && c.messages && openRef.current === convId) {
          setConv(c);
          const lastMsg = c.messages[c.messages.length - 1];
          if (lastMsg && lastMsg.role === "assistant" && j && !j.cancelled && !stopRef.current) setFresh(lastMsg.id);
        }
      }
      setJob(null);
      loadList();
      loadPrompts();
    },
    [loadList, loadPrompts]
  );

  // a private chat is deleted as soon as you leave it (the server also deletes it six hours after its last turn)
  const convRef = useRef(null);
  convRef.current = conv;
  const leaveTemp = useCallback((nextId = null) => {
    const c = convRef.current;
    if (c && c.id && c.temp && c.id !== nextId) api(`/api/admin/tradeai/convs/${c.id}`, { method: "DELETE" }).catch(() => {});
  }, []);
  const openChat = useCallback(
    async (id) => {
      loadSeq.current += 1;
      const mine = loadSeq.current;
      leaveTemp(id);
      setErr("");
      setPanel(null); // a chat picked from the list shows the chat, not a panel left open over it
      if (narrow()) setSide(false);
      try {
        const c = await api(`/api/admin/tradeai/convs/${id}`);
        if (mine !== loadSeq.current) return;
        viewRef.current += 1;
        setJob(null); // the last chat's; this one's own is followed below
        openRef.current = c.id;
        setConv(c);
        setFresh(null);
        setUrl(c.id);
        setAtBottom(true);
        if (c.job) follow({ id: c.job, finishedAt: null, steps: [], startedAt: null }, c.id);
      } catch (e) {
        if (mine !== loadSeq.current) return;
        setErr(e.message);
        setUrl(null);
      }
    },
    [follow, leaveTemp]
  );

  // first load: the chat in the address (?c=), else a new chat with suggestions
  useEffect(() => {
    let id = null;
    try {
      id = new URL(window.location.href).searchParams.get("c");
    } catch (_) {
      id = null;
    }
    if (id && /^[a-f0-9]{6,32}$/.test(id)) openChat(id);
    loadSugg();
  }, [openChat, loadSugg]);

  const fresh0 = () => {
    if (job) return;
    loadSeq.current += 1;
    viewRef.current += 1;
    leaveTemp();
    setTemp(false);
    setPanel(null);
    openRef.current = null;
    setConv(null);
    setErr("");
    setFresh(null);
    setText("");
    setUrl(null);
    tside.clear();
    if (narrow()) setSide(false);
    loadSugg();
    setTimeout(() => inputRef.current && inputRef.current.focus(), 0);
  };

  /* ---- attached files: read by the server as soon as they are added (attach.js); the question carries their ids */
  const [attached, setAttached] = useState([]); // [{ key, name, kind, status: "up" | "ok" | "err", id, size, thumb, chars, truncated, error }]
  const attachedRef = useRef([]);
  attachedRef.current = attached;
  const patchFile = (key, patch) => setAttached((l) => l.map((f) => (f.key === key ? { ...f, ...patch } : f)));
  const addFiles = async (list) => {
    const room = MAX_FILES - attachedRef.current.length;
    const picked = list.slice(0, Math.max(0, room));
    if (list.length > picked.length) snack(`Up to ${MAX_FILES} files go with one question.`, { tone: "warn", key: "attach-max" });
    for (const f0 of picked) {
      const key = `f-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const img = isImage(f0);
      const thumb = img && typeof URL !== "undefined" && URL.createObjectURL ? URL.createObjectURL(f0) : "";
      setAttached((l) => [...l, { key, name: nameOf(f0), kind: img ? "image" : "text", status: "up", size: f0.size, thumb }]);
      if (f0.size > MAX_BYTES) {
        patchFile(key, { status: "err", error: `Larger than ${Math.round(MAX_BYTES / 1048576)} MB` });
        continue;
      }
      (async () => {
        try {
          const f = img ? await prepareImage(f0) : f0;
          const named = f.name === nameOf(f0) ? f : new File([f], nameOf(f0), { type: f.type });
          const d = await uploadFile(named);
          patchFile(key, { status: "ok", id: d.id, kind: d.kind, chars: d.chars, truncated: d.truncated, size: d.bytes || f.size });
        } catch (e) {
          patchFile(key, { status: "err", error: e.message });
        }
      })();
    }
  };
  const removeFile = (key) => {
    const f = attachedRef.current.find((x) => x.key === key);
    if (f && f.thumb && typeof URL !== "undefined" && URL.revokeObjectURL) URL.revokeObjectURL(f.thumb);
    if (f && f.id) dropFile(f.id);
    setAttached((l) => l.filter((x) => x.key !== key));
  };

  /**
   * 11 Dec 2026: a command. The server said these words are for the order desk, so they go to ITS door (the only place a
   * turn of it starts); its card, question or refusal appears in this thread. A question it hands back is asked of the analyst.
   */
  // A new chat has no address until its first answer. An exit pressed meanwhile opens one of its own, and that stays on the screen:
  // an order card that arrives later must not take the place of the exit card (1 Jan 2027).
  const elsewhere = (base, id) => {
    if (base.id || !id || !openRef.current || openRef.current === id) return false;
    loadList();
    return true;
  };
  const lost = (e) => Boolean(e && e.code === "no_connection");
  const sendTrade = async (question, base, action = "", run = "") => {
    const view = viewRef.current;
    try {
      const d = await tside.say(question, base.id, Boolean(base.temp && !base.id), action, run);
      if (view !== viewRef.current) {
        loadList(); // its card waits in the chat it was asked in
        return;
      }
      if (!action && elsewhere(base, d && d.conv)) return snack(`“${question.slice(0, 60)}” is ready in its own chat; what you pressed meanwhile stays on this screen.`, { key: "desk-elsewhere" });
      let next = base;
      if (d && d.conv) {
        openRef.current = d.conv;
        setUrl(d.conv);
        next = { ...base, id: d.conv, ...(d.title && !base.id ? { title: d.title } : {}), ...(d.trade ? { trade: d.trade } : {}) };
        setConv((c) => (c ? { ...c, id: next.id, title: next.title, ...(d.trade ? { trade: d.trade } : {}) } : c));
        if (!base.id) loadList();
      } else if (d && d.trade) {
        // the conversation's record could not be read or written just now: the card is shown all the same
        const trade = { ...d.trade, chats: [...new Set([...((base.trade && base.trade.chats) || []), ...(d.trade.chats || [])])] };
        next = { ...base, trade };
        setConv((c) => (c ? { ...c, trade } : c));
      }
      setAtBottom(true);
      const back = d && d.reply && d.reply.handoff;
      if (back) await sendRef.current(back.question || question, null, { as: "ask", base: next });
      else if (voiceRef.current) listenRef.current();
    } catch (e) {
      if (view !== viewRef.current) {
        snack(`“${question.slice(0, 60)}”: ${e.message}`, { tone: "error", title: "Not answered" });
        return;
      }
      // a turn of the order desk prepares a card and sends nothing: a lost connection cannot have placed an order
      setErr(lost(e) ? `No connection just now. Nothing was sent to Zerodha: a card needs your Confirm. ${action ? "Press it again." : "Send it again."}` : e.message);
      if (!action) setText(question); // the words are back in the box
    }
  };
  /** 1 Jan 2027: a button of the order desk (exit all, cancel all): straight to its door, no AI model, also while an answer is being written. */
  const pressDesk = (p) => {
    setErr("");
    setAtBottom(true);
    const base = conv || { id: null, title: p.long, messages: [], ...(temp ? { temp: true } : {}) };
    if (!conv) setConv(base);
    return sendTrade(p.long, base, p.action);
  };
  const [asking, setAsking] = useState(false); // sent, and not yet answered by the server
  const send = async (raw, from = null, opts = {}) => {
    const files = attachedRef.current.filter((f) => f.status === "ok");
    if (attachedRef.current.some((f) => f.status === "up")) return;
    const question = String(raw || "").trim();
    if ((!question && !files.length) || job || ((tside.busy || asking) && !opts.base)) return;
    loadSeq.current += 1; // a chat still being opened no longer takes the place of the one being written in
    const view = viewRef.current;
    setErr("");
    setText("");
    setAttached([]);
    setFresh(null);
    setAtBottom(true);
    const base = opts.base || conv || { id: null, title: (question || (files[0] && files[0].name) || "Files").slice(0, 60), messages: [], ...(temp ? { temp: true } : {}) };
    const msgs = from !== null ? base.messages.slice(0, from) : base.messages;
    const tmpId = `tmp-${Date.now()}`;
    setConv({ ...base, messages: [...msgs, { id: tmpId, role: "user", text: question, at: new Date().toISOString(), ...(files.length ? { files: files.map((f) => ({ name: f.name, kind: f.kind, chars: f.chars, truncated: f.truncated, thumb: f.thumb })) } : {}) }] });
    let taken = false; // the server has the question
    setAsking(true);
    try {
      const d = await api("/api/admin/tradeai/ask", { method: "POST", body: { v: 2, conv: base.id, text: question, from, mode, ...(opts.as ? { as: opts.as } : {}), ...(base.temp && !base.id ? { temp: true } : {}), ...(files.length ? { attachments: files.map((f) => f.id) } : {}), ...(isOwner ? { effort, ...(picked ? { model: { provider: picked.split("|")[0], model: picked.split("|").slice(1).join("|") } } : {}) } : {}) } });
      setAsking(false);
      if (view !== viewRef.current) {
        // you opened another chat meanwhile: the answer is written in its own. A command is NOT passed to the order desk from a
        // chat you have left, and that is said.
        if (d && d.handoff === "trade") snack(`“${question.slice(0, 60)}” was not passed to the order desk, because you opened another chat. Type it again.`, { tone: "warn", title: "Not sent" });
        loadList();
        return;
      }
      if (d && d.handoff === "trade") {
        // a command (an order, a stop, the Trading switch, an alert…): no analyst job was started. The words shown as a
        // question are taken back, and go to the order desk, which shows them as its own.
        setConv((c) => (c ? { ...c, messages: c.messages.filter((x) => x.id !== tmpId) } : c));
        await sendTrade(question, base, "", d.run);
        return;
      }
      if (elsewhere(base, d.conv)) {
        setConv((c) => (c ? { ...c, messages: c.messages.filter((x) => x.id !== tmpId) } : c));
        return;
      }
      taken = true;
      openRef.current = d.conv;
      setUrl(d.conv);
      // the server's own copy of the question (its id, its time) takes the place of the one shown while it was sent
      setConv((c) => (c ? { ...c, id: d.conv, ...(d.title && !base.id ? { title: d.title } : {}), messages: d.asked ? [...c.messages.slice(0, -1), { ...c.messages[c.messages.length - 1], ...d.asked }] : c.messages } : c));
      if (!base.id) loadList();
      if (!d.job || !d.job.id) throw new Error("TradeAI did not start the answer. Try again.");
      // an answer from the desk's own data is already in this response: follow() shows it without another request
      await follow(d.job, d.conv, { local: Boolean(d.asked) });
    } catch (e) {
      setAsking(false);
      if (view !== viewRef.current) {
        snack(`“${question.slice(0, 60)}”: ${e.message}`, { tone: "error", title: "Not answered" });
        return;
      }
      const gone = !taken && e.code === "not_found"; // deleted in another window: the next press starts a new chat
      setErr(taken ? e.message : lost(e) ? "No connection just now. Your question is back in the box: send it again." : gone ? "This chat was deleted. Your question is back in the box: send it to start a new one." : e.message);
      if (gone) {
        openRef.current = null;
        setUrl(null);
        setConv(null);
        loadList();
      }
      if (!taken) {
        // the question is not on the server, so it is not shown as asked; its words and files are not lost
        setConv((c) => (c && c.messages.some((x) => x.id === tmpId) ? (c.id || c.messages.length > 1 ? { ...c, messages: base.messages } : null) : c)); // a Retry refused keeps the old answer
        if (from === null || !base.messages[from] || base.messages[from].text !== question) setText((t) => t || question);
        if (files.length) setAttached((l) => (l.length ? l : files));
      }
      setJob(null);
    }
  };

  const stop = async () => {
    if (!job) return;
    stopRef.current = true;
    await api(`/api/admin/tradeai/job/${job.id}/stop`, { method: "POST" }).catch(() => null);
  };

  /* ---- voice mode (5 Dec 2026; for asking only since 6 Dec 2026): speak a question, read the answer, speak again — the browser's
     own speech recognition. The answer is shown on the screen and is never read aloud. */
  const [voice, setVoice] = useState(false);
  const [voiceState, setVoiceState] = useState("idle"); // "listening" | "thinking" | "idle"
  const [heard, setHeard] = useState(""); // the words as they are recognised
  const voiceRef = useRef(false);
  const recRef = useRef(null);
  const sendRef = useRef(null);
  sendRef.current = send;
  const listenOnce = useCallback(() => {
    const SR = speech();
    if (!SR || !voiceRef.current) return;
    const r = new SR();
    r.lang = vlangRef.current; // English (India) or Hindi
    r.interimResults = true; // the words appear as they are heard
    r.maxAlternatives = 1;
    let sent = false;
    let last = "";
    const go = () => {
      if (sent || !last || !voiceRef.current) return;
      sent = true;
      setHeard("");
      setVoiceState("thinking");
      sendRef.current(last);
    };
    r.onresult = (e) => {
      const rs = Array.from(e.results);
      last = rs
        .map((x) => x[0].transcript)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      setHeard(last);
      if (rs.length && rs[rs.length - 1].isFinal !== false) go();
    };
    r.onend = () => {
      go(); // some browsers end without a final result: what was heard is asked
      if (!sent) {
        setHeard("");
        setVoiceState("idle");
      }
    };
    r.onerror = () => {
      setHeard("");
      setVoiceState("idle");
    };
    recRef.current = r;
    setHeard("");
    setVoiceState("listening");
    try {
      r.start();
    } catch (_) {
      setVoiceState("idle");
    }
  }, []);
  const listenRef = useRef(listenOnce);
  listenRef.current = listenOnce;
  const voiceOff = useCallback(() => {
    voiceRef.current = false;
    setVoice(false);
    setVoiceState("idle");
    setHeard("");
    if (recRef.current && recRef.current.abort) recRef.current.abort();
  }, []);
  const toggleVoice = () => {
    if (voiceRef.current) return voiceOff();
    voiceRef.current = true;
    setVoice(true);
    listenOnce();
    return null;
  };
  useEffect(() => () => voiceOff(), [voiceOff]);
  // a new answer: what it does on this page (a new chat, a search, a screen) is done once; it is read aloud when Spoken replies are on,
  // and in voice mode the microphone then opens for the next question, hands-free
  const answeredRef = useRef(null);
  const actRef = useRef(null);
  useEffect(() => {
    if (!fresh || answeredRef.current === fresh) return;
    const m = convRef.current && convRef.current.messages.find((x) => x.id === fresh);
    if (!m) return;
    answeredRef.current = fresh;
    const r = m.reply || {};
    if (r.brain && r.brain.do) actRef.current(r.brain.do);
    const next = () => voiceRef.current && listenRef.current();
    if (aloud) speak(r.answer || m.text, next);
    else next();
  }, [fresh, aloud]);
  // a question that failed leaves voice mode waiting, not "working"
  useEffect(() => {
    if (!job && voiceRef.current) setVoiceState((v) => (v === "thinking" ? "idle" : v));
  }, [job]);

  /* ---- the sidebar's Desk cards: the latest card of each stock across your chats */
  const loadCards = () => {
    setCards(null);
    api("/api/admin/tradeai/cards")
      .then((d) => setCards(Array.isArray(d && d.cards) ? d.cards : []))
      .catch(() => setCards([]));
  };

  const fail = (e) => {
    setErr(e.message);
    return null;
  };
  const rename = async (id, title) => {
    const d = await api(`/api/admin/tradeai/convs/${id}`, { method: "PUT", body: { title } }).catch(fail);
    if (d) setConvs(d.convs);
    if (conv && conv.id === id) setConv((c) => ({ ...c, title: title.trim() }));
  };
  const keep = async (id, body) => {
    const d = await api(`/api/admin/tradeai/convs/${id}/pin`, { method: "PUT", body }).catch(fail);
    if (d) setConvs(d.convs);
  };
  const del = async (c) => {
    const yes = await ask({ tone: "danger", title: "Delete this chat?", body: `“${c.title}” is deleted from the database for good.`, confirmText: "Delete the chat", cancelText: "Keep it" });
    if (!yes) return;
    const d = await api(`/api/admin/tradeai/convs/${c.id}`, { method: "DELETE" }).catch(fail);
    if (d) setConvs(d.convs);
    if (conv && conv.id === c.id) fresh0();
  };

  // keyboard: Esc stops (or closes the chats on a phone), Ctrl+Shift+O a new chat, "/" the composer
  useEffect(() => {
    const onKey = (e) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || "");
      if (e.key === "Escape") {
        if (job) stop();
        else if (side && narrow()) setSide(false);
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "O" || e.key === "o")) {
        e.preventDefault();
        fresh0();
      } else if (e.key === "/" && !typing) {
        e.preventDefault();
        if (inputRef.current) inputRef.current.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // follow the conversation down while you are at the bottom
  const msgs = (conv && conv.messages) || [];
  const thread = useMemo(() => mergeThread((conv && conv.messages) || [], tside.msgs), [conv, tside.msgs]);
  useEffect(() => {
    const el = scrollRef.current;
    /* The welcome screen opens at its top (logo and greeting in sight) —
       only a conversation follows its newest line. */
    if (el && atBottom && (thread.length || job)) el.scrollTo({ top: el.scrollHeight, behavior: reduced() ? "auto" : "smooth" });
  }, [thread.length, job, atBottom, tside.busy]);
  useEffect(() => {
    if (!fresh) return undefined;
    const el = scrollRef.current;
    const id = setInterval(() => el && atBottom && (el.scrollTop = el.scrollHeight), 120);
    const off = setTimeout(() => clearInterval(id), 2500);
    return () => {
      clearInterval(id);
      clearTimeout(off);
    };
  }, [fresh, atBottom]);

  const toggleSide = () =>
    setSide((s) => {
      if (!narrow()) store.set("tai.side", !s);
      return !s;
    });

  const busy = Boolean(job) || tside.busy;
  // which place of the app bar is showing (the bar itself is drawn on a phone and a tablet only)
  const tab = side ? "chats" : panel === "library" ? "prompts" : panel === "engines" ? "engines" : panel === "cards" ? "cards" : panel === "trade" ? "trade" : "chat";
  const trading = panel === "trade" && isOwner; // Chat Trade fills the main column in place of the chat
  const lastAi = msgs.map((m) => m.role).lastIndexOf("assistant");
  // the thread's last line decides what is "the last answer" and whether a question was left without one
  const lastItem = thread[thread.length - 1] || null;
  const lastDesk = thread.map((x) => (x.src === "ct" && x.m.role === "assistant" ? 1 : 0)).lastIndexOf(1);
  const dangling = !busy && lastItem && lastItem.src === "ta" && lastItem.m.role === "user" && conv && conv.id;
  const lastAsked = String(([...msgs].reverse().find((m) => m.role === "user" && m.text) || {}).text || "").slice(0, 300);
  actRef.current = (d) => {
    if (d.chat === "new") setTimeout(fresh0, 600);
    else if (d.chat === "search") {
      setQ(d.q);
      setSide(true);
    } else if (d.chat === "export") exportChat();
    else if (d.open) setTimeout(() => window.location.assign(d.open), 700);
  };
  // a card was pressed: what it changed is read again where it shows
  const settled = (r) => {
    if (r.refresh === "mine") loadMine();
    if (r.refresh === "ai") loadAiStatus(true).catch(() => {});
    if (r.status === "done") tside.reload();
  };
  const fill = (words) => {
    setText(words);
    setTimeout(() => inputRef.current && inputRef.current.focus(), 0);
  };
  const retryFrom = (i) => {
    // the question before answer i, asked again
    for (let k = i - 1; k >= 0; k -= 1) if (msgs[k].role === "user") return send(msgs[k].text, k);
    return null;
  };
  /** The chat as a file: the open one as it stands, another one read first (its half at the order desk too). */
  const exportChat = async (c = null) => {
    let list = thread;
    let title = conv && conv.title;
    if (c && (!conv || c.id !== conv.id)) {
      const d = await api(`/api/admin/tradeai/convs/${c.id}`).catch(fail);
      if (!d) return;
      const desk = await Promise.all(((d.trade && d.trade.chats) || []).map((id) => api(`/api/admin/chattrade/chats/${id}`).then((x) => (x.chat && x.chat.messages) || [], () => [])));
      list = mergeThread(d.messages || [], desk.flat());
      title = d.title;
    }
    if (!list.length) return;
    const at = (m) => new Date(m.at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
    const md = [`# ${title}`, "", ...list.map(({ src, m }) => (src === "ct" ? `## ${m.role === "owner" ? "You (to the order desk)" : "Order desk"} · ${at(m)}\n\n${m.role === "owner" ? m.text : deskLine(m)}\n` : `## ${m.role === "user" ? "You" : "TradeAI"} · ${at(m)}\n\n${m.text}\n`))].join("\n");
    const url = URL.createObjectURL(new Blob([md], { type: "text/markdown" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(title || "TradeAI chat").replace(/[^a-z0-9 _-]/gi, "").slice(0, 60) || "TradeAI chat"}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const saveSet = async (patch) => {
    try {
      setTset(await api("/api/admin/tradeai/settings", { method: "PUT", body: patch }));
    } catch (e) {
      setErr(e.message);
    }
  };
  // the stock the prompts are written about: the first one the suggestions name (your positions first), else a liquid name
  const focusSym = (sugg && sugg.suggestions && (sugg.suggestions.find((x) => x.symbol) || {}).symbol) || "RELIANCE";

  const stateLine = online ? (
      <AiOff className="tai-state">AI is OFF. Everything DrishtiAI knows is answered; open questions wait for the AI.</AiOff>
    ) : (
      <p className="tai-state is-off" role="status">
        You are offline. What you type stays in the box.
      </p>
    );

  return (
    <Shell crumb="TradeAI" fluid foot={false}>
      <div className={`tai-app ${side ? "is-side" : ""}`} style={{ top }}>
        <Sidebar
          owner={isOwner}
          sym={focusSym}
          convs={convs}
          q={q}
          onSearch={setQ}
          openId={conv && conv.id}
          busy={busy}
          panel={panel}
          onPanel={(id) => {
            if (id === "cards") loadCards();
            if (id && narrow()) setSide(false);
            setPanel(id);
          }}
          onNew={fresh0}
          onHide={toggleSide}
          onOpen={openChat}
          onRename={rename}
          onPin={(id, pinned) => keep(id, { pinned })}
          onArchive={(id, archived) => keep(id, { archived })}
          onExport={exportChat}
          onDelete={del}
          onAsk={(t) => {
            setPanel(null);
            if (narrow()) setSide(false);
            send(t);
          }}
          mine={mine}
          onMine={setMine}
          lastAsked={lastAsked}
          trading={tside.status}
          kite={kite}
          vlang={vlang}
          onVlang={setVlang}
        />
        <button type="button" className="tai-scrim" aria-label="Close the chats" onClick={() => setSide(false)} tabIndex={-1} />

        <section className="tai-main" aria-label="TradeAI">
          <header className="tai-top">
            {!side && (
              <button type="button" className="tai-icon tai-top__side" onClick={toggleSide} aria-label="Show the chats">
                <IcSide />
              </button>
            )}
            {trading ? (
              <span className="tai-title">Chat Trade</span>
            ) : conv && conv.id && titleEdit ? (
              <input
                className="tai-title-in"
                defaultValue={conv.title}
                autoFocus
                maxLength={80}
                onBlur={() => setTitleEdit(false)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && e.target.value.trim()) {
                    setTitleEdit(false);
                    rename(conv.id, e.target.value);
                  }
                  if (e.key === "Escape") setTitleEdit(false);
                }}
                aria-label="Chat name"
              />
            ) : !conv && side ? null : (
              <button type="button" className="tai-title" onClick={() => conv && conv.id && setTitleEdit(true)} disabled={!conv || !conv.id} data-tip={conv && conv.id ? "Rename" : undefined}>
                {conv ? conv.title : "TradeAI"}
              </button>
            )}
            <span className="tai-grow" />
            {/* the prices' source and the session, in two words; the whole sentence in its hover help */}
            <span className={`tai-status ${kite && !kite.connected ? "is-off" : "is-on"}`} role="status" aria-label={kite ? (kite.connected ? `Kite connected, market ${kite.open ? "open" : "closed"}` : kite.demo ? "Demo prices" : "Kite not connected") : "Kite"} data-tip={kite && !kite.connected ? "Zerodha is not connected: the desk's engines need the morning login on the Desk" : `Prices, bars and the order book come from Zerodha's Kite API. ${tset && !(tset.usePaid && tset.lead) ? "TradeAI answers from the desk's data only: no AI model is used." : "An AI model is used only where a judgement is asked."}`}>
              <i aria-hidden="true" />
              {!kite ? "Kite" : kite.connected ? (kite.open ? "Market open" : "Market closed") : kite.demo ? "Demo prices" : "Kite not connected"}
            </span>
            <MarketLine />
            {isOwner && <GoalChip />}
            {!conv && !trading && (
              <button type="button" className={`tai-icon tai-ghost ${temp ? "is-on" : ""}`} onClick={() => setTemp((t) => !t)} aria-pressed={temp} aria-label={temp ? "Private chat on" : "Start a private chat"} data-tip={temp ? "Private chat: not saved in your chats, deleted when you leave it. Press to turn off." : "Private chat: not saved in your chats"}>
                <IcGhost />
              </button>
            )}
            {conv && thread.length > 0 && (
              <button type="button" className="tai-icon" onClick={() => exportChat()} aria-label="Export this chat" data-tip="Download this chat as a Markdown file">
                <IcExport />
              </button>
            )}
            {isOwner && (
              <span className="tai-setwrap">
                <button
                  type="button"
                  className="tai-icon"
                  onClick={() => {
                    setSetOpen((o) => !o);
                    api("/api/admin/tradeai/settings").then(setTset).catch(() => {});
                  }}
                  aria-expanded={setOpen}
                  aria-label="How TradeAI answers" data-tip="How TradeAI answers: the default mode and the AI model's daily limit">
                  <IcGear />
                </button>
                {setOpen && tset && (
                  <div className="tai-set" role="dialog" aria-label="How TradeAI answers">
                    <h4>How TradeAI answers</h4>
                    <label className="tai-set__row">
                      <span>Default mode</span>
                      <select value={tset.mode} onChange={(e) => saveSet({ mode: e.target.value })}>
                        {MODES.map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="tai-set__row">
                      <span>Thinking level, when a chat picks none</span>
                      <select value={tset.effort || "auto"} onChange={(e) => saveSet({ effort: e.target.value })}>
                        {((tset.choices && tset.choices.efforts) || []).map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="tai-set__row tai-set__check">
                      <input type="checkbox" checked={tset.usePaid} onChange={(e) => saveSet({ usePaid: e.target.checked })} />
                      <span>Use the AI model{tset.lead ? ` (${tset.lead.name}, the default model)` : " — no key saved on the AI page"}; off, TradeAI answers from the desk’s data only</span>
                    </label>
                    <label className="tai-set__row">
                      <span>Model answers a day, at most</span>
                      <input type="number" min="0" max="2000" step="10" defaultValue={tset.paidDailyCap} onBlur={(e) => {
                          // a box left blank is not a limit of 0, and an unchanged one is not a change (28 Dec 2026)
                          if (e.target.value.trim() === "") e.target.value = String(tset.paidDailyCap);
                          else if (Number(e.target.value) !== tset.paidDailyCap) saveSet({ paidDailyCap: Number(e.target.value) });
                        }} />
                    </label>
                    <p className="tai-dim">
                      Model answers today: {tset.paidToday}.
                      {tset.today ? ` ${tset.today.questions} question${tset.today.questions === 1 ? "" : "s"}: ${tset.today.instant} instant, ${tset.today.reused} reused, ${tset.today.model} by the model (${tset.today.agentSteps} agent step${tset.today.agentSteps === 1 ? "" : "s"}) · ${tset.today.tokensIn.toLocaleString("en-IN")} in / ${tset.today.tokensOut.toLocaleString("en-IN")} out tokens.` : ""} The default model is picked on the AI page; a chat can pick another beside the question.
                    </p>
                    <p className="tai-dim">The agent has {tset.readers || 0} readers (the exit coach, the tape, the level map, the Lab, the shared research, the web…). Low thinking asks once; Medium lets it read once more; High up to three times.</p>
                    {tset.models && tset.models.length > 0 && (
                      <>
                        <h5>Models, in order (measured answer time)</h5>
                        <ol className="tai-set__fast">
                          {tset.models.map((f) => (
                            <li key={f.name}>
                              {f.name} <small>{f.fallback ? "fallback · " : "default · "}{f.avgSec !== null ? `${f.avgSec}s` : "not measured yet"}</small>
                            </li>
                          ))}
                        </ol>
                      </>
                    )}
                  </div>
                )}
              </span>
            )}
            {conv && (
              <button type="button" className="tai-icon" onClick={fresh0} disabled={busy} aria-label="New chat" data-tip="New chat">
                <IcNew />
              </button>
            )}
          </header>

          {trading ? (
            <ChatTrade
              onAnalyst={(question) => {
                setPanel(null);
                send(question, null, { as: "ask" });
              }}
            />
          ) : (
          <div
            className="tai-scroll"
            ref={scrollRef}
            onScroll={(e) => {
              const el = e.currentTarget;
              setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
            }}
          >
            {panel && panel !== "trade" ? (
              <SidePanel
                panel={panel}
                onClose={() => setPanel(null)}
                isOwner={isOwner}
                sym={focusSym}
                cards={cards}
                onReload={loadCards}
                onOpen={(id) => {
                  setPanel(null);
                  openChat(id);
                }}
                onUse={(t) => {
                  setPanel(null);
                  setText(t);
                  setTimeout(() => inputRef.current && inputRef.current.focus(), 0);
                }}
                commands={(mine && mine.actions) || []}
                mine={prompts}
                onAsk={(t) => {
                  setPanel(null);
                  send(t);
                }}
              />
            ) : !conv ? (
              <div className={`tai-welcome ${temp ? "is-private" : ""}`}>
                <h1>
                  {greeting()}, {firstName(user)}
                </h1>
                <p className="tai-welcome__sub">{temp ? "Private chat — not saved in your chats, deleted when you leave it." : isOwner ? "Ask, or give an order. Nothing is sent before your Confirm." : "Ask about a stock, the market or a level."}</p>
                {voice && <VoiceBar state={voiceState} heard={heard} onStop={voiceOff} onSpeak={listenOnce} />}
                {stateLine}
                <Composer value={text} onChange={setText} onSend={(v) => send(v)} onStop={stop} busy={busy} big inputRef={inputRef} files={attached} onFiles={addFiles} onRemoveFile={removeFile} mode={mode} onMode={setMode} choices={isOwner && tset ? tset.choices : null} model={picked} onModel={setPicked} effort={effort} onEffort={setEffort} defaultName={tset && tset.lead ? tset.lead.name : ""} voice={voice} onVoice={speech() ? toggleVoice : null} prompts={prompts} quick={isOwner ? QUICK : null} onPress={pressDesk} pill={isOwner ? <TradePill status={tside.status} /> : null} lang={vlang} onLang={setVlang} ph={isOwner ? "Ask, or type an order: “buy 10 SBIN”, “SBIN ka SL 795 laga do”" : ""} />
                <section className="tai-sugg" aria-label="Suggested questions">
                  <header>
                    <h2>{sugg && sugg.positions ? `From your ${sugg.positions} open position${sugg.positions === 1 ? "" : "s"} and the market` : "Suggested now"}</h2>
                    <button type="button" className="tai-icon" onClick={loadSugg} aria-label="Refresh the suggestions" data-tip="Refresh">
                      <IcRefresh />
                    </button>
                  </header>
                  {!sugg ? (
                    <ul className="tai-sugg__list is-loading" aria-hidden="true">
                      {[0, 1, 2, 3].map((i) => (
                        <li key={i} />
                      ))}
                    </ul>
                  ) : (
                    <ul className="tai-sugg__list">
                      {sugg.suggestions.slice(0, SUGGESTED).map((s, i) => (
                        <li key={s.text} style={{ animationDelay: `${i * 50}ms` }}>
                          <button type="button" onClick={() => send(s.text)} className={`is-${s.kind}`}>
                            <span className="tai-sugg__t">{s.text}</span>
                            <span className="tai-sugg__why">{s.why}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <button type="button" className="tai-morep" onClick={() => setPanel("library")}>
                    All prompts
                  </button>
                </section>
              </div>
            ) : (
              <div className="tai-thread">
                {thread.map(({ src, m, ti }, n) =>
                  src === "ct" ? (
                    <DeskTurn key={`d-${m.id || n}`} m={m} follows={n > 0 && thread[n - 1].src === "ct" && thread[n - 1].m.role !== "owner"} last={n === lastDesk && n === thread.length - 1} now={tside.now} busy={busy} onAsk={(t) => send(t)} onDone={tside.reload} onPress={n === thread.length - 1 ? pressDesk : null} onRemember={(offer) => rememberOffer(offer, tside.reload)} />
                  ) : m.role === "user" ? (
                    <Question key={m.id || n} m={m} busy={busy} onEdit={(t) => send(t, ti)} />
                  ) : (
                    <Answer key={m.id || n} m={m} fresh={fresh === m.id} last={ti === lastAi && n === thread.length - 1} busy={busy} onAsk={(t) => send(t)} onRetry={() => retryFrom(ti)} onSettled={settled} onFill={isOwner ? fill : null} />
                  )
                )}
                {job && (!conv.id || job.conv === conv.id) && <Working job={job} />}
                {!job && asking && conv.messages.length > 0 && /^tmp-/.test(String(conv.messages[conv.messages.length - 1].id)) && <Working job={ASKING} />}
                {tside.busy && !job && <DeskWorking />}
                {dangling && (
                  <div className="tai-note">
                    <span>{err ? "No answer yet." : "Stopped before an answer."}</span>
                    <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => send(lastItem.m.text, lastItem.ti)}>
                      <IcRetry /> Retry
                    </button>
                  </div>
                )}
                {err && <p className="tai-err">{err}</p>}
              </div>
            )}
          </div>
          )}

          {conv && !panel && (
            <div className="tai-foot">
              {!atBottom && (
                // inside the foot, so it always sits just above the composer however tall the composer grows
                <button type="button" className="tai-down" onClick={() => setAtBottom(true)} aria-label="Jump to the latest">
                  <IcDown />
                </button>
              )}
              {voice && <VoiceBar state={voiceState} heard={heard} onStop={voiceOff} onSpeak={listenOnce} />}
              {stateLine}
              <Composer value={text} onChange={setText} onSend={(v) => send(v)} onStop={stop} busy={busy} inputRef={inputRef} files={attached} onFiles={addFiles} onRemoveFile={removeFile} mode={mode} onMode={setMode} choices={isOwner && tset ? tset.choices : null} model={picked} onModel={setPicked} effort={effort} onEffort={setEffort} defaultName={tset && tset.lead ? tset.lead.name : ""} voice={voice} onVoice={speech() ? toggleVoice : null} prompts={prompts} quick={isOwner ? QUICK : null} onPress={pressDesk} pill={isOwner ? <TradePill status={tside.status} /> : null} lang={vlang} onLang={setVlang} ph={isOwner ? "Ask, or type an order: “buy 10 SBIN”, “SBIN ka SL 795 laga do”" : ""} />
              <p className="tai-dim">{conv.temp ? "Private chat — not saved, deleted when you leave it. " : ""}{isOwner ? "TradeAI can be wrong: a second opinion, not advice. Nothing is sent before your Confirm." : "TradeAI can be wrong and never places orders: a second opinion, not advice."}</p>
            </div>
          )}
          {!conv && err && <p className="tai-err tai-err--welcome">{err}</p>}
        </section>

        {/* On a phone and a tablet TradeAI is laid out as an app (6 Dec 2026): one bar at the foot, a thumb away, takes you to the
            chat, your ready prompts, the engines, the desk cards and your saved chats. Hidden on a desktop, where the sidebar is. */}
        <nav className={`tai-tabs ${isOwner ? "has-trade" : ""}`} aria-label="TradeAI sections">
          {[
            { id: "chat", label: "Chat", icon: <IcChat />, go: () => { setSide(false); setPanel(null); } },
            { id: "prompts", label: "Prompts", icon: <IcBolt />, go: () => { setSide(false); setPanel("library"); } },
            isOwner && { id: "trade", label: "Trade", icon: <IcTrade size={20} />, go: () => { setSide(false); setPanel("trade"); } },
            { id: "chats", label: "Chats", icon: <IcList />, go: () => setSide((x) => !x) },
          ].filter(Boolean).map((t) => (
            <button key={t.id} type="button" className={tab === t.id ? "is-on" : ""} aria-current={tab === t.id ? "page" : undefined} onClick={t.go}>
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </nav>
      </div>
    </Shell>
  );
}

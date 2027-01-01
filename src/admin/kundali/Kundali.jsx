// जन्म कुंडली — for superadmins only, in Hindi. (29 Dec 2026, the owner: "take inputs required for Kundali generation … use AI …
// save that kundali … option to select AI company and models"; "redesign this page … display everything needed … use 3D".)
//
// The page holds nothing about a person: every chart, its reading and the papers come from the server (server/kundali.js), which
// gives them to a superadmin's session and to nobody else.
//
//   मेरी कुंडली      the owner's own chart, imported as a file, with its papers
//   नई कुंडली       BirthForm: the birth's details → the server calculates the chart → an AI of the owner's choice may write the reading
//   सहेजी हुई        everyone whose Kundali was kept, and the last drafts, under the name in the top bar
//
// A chart is shown in tabs (Tabs.jsx). Every tab is in the page from the start, the others hidden, so printing gives all of it.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { adminPath } from "../paths";
import { useDeskTheme } from "../stock/analyzer/theme";
import { useDialog } from "../dialog/DialogProvider";
import Skeleton from "../ux/Skeleton";
import { useTopics } from "../live";
import { cleanName, printPage } from "../ux/print";
import BirthForm, { firstPick } from "./BirthForm";
import Papers from "./Papers";
import ReadingBar from "./ReadingBar";
import { Dhan, Grah, Jaanch, Janm, Phal, Rin, Saar, Samay, Upay, Yog, lifeOf, moneyOf, tabOf } from "./Tabs";
import Varsh from "./Varsh";
import Milan from "./Milan";
import { Section } from "./parts";
import { MeaningCtx, Sheet, aboutOf } from "./Explain";
import { hindiDate, todayYmd } from "./jyotish";
import "./kundali.css";

const TABS = [
  ["saar", "सार"],
  ["kundali", "कुंडली"],
  ["grah", "ग्रह और भाव"],
  ["yog", "योग और दोष"],
  ["samay", "दशा और समय"],
  ["varsh", "वर्षफल"],
  ["dhan", "धन और उन्नति"],
  ["phal", "फलादेश"],
  ["upay", "उपाय"],
  ["jaanch", "जाँच"],
  ["rin", "ऋण और कर्ज़"],
  ["milan", "विवाह मिलान"],
  ["dastavez", "दस्तावेज़"],
];
const here = () => {
  const q = new URLSearchParams(window.location.search);
  return { id: q.get("id") || "", tab: window.location.hash.slice(1) };
};
/** The address keeps the person and the tab, so a reload or a bookmark comes back to the same place. */
const remember = (id, tab) => {
  const url = `${window.location.pathname}${id ? `?id=${encodeURIComponent(id)}` : ""}${tab && tab !== "saar" ? `#${tab}` : ""}`;
  window.history.replaceState(window.history.state, "", url);
};
const pageUrl = (id) => `/api/admin/kundali${id ? `?id=${encodeURIComponent(id)}` : ""}`;

// its letters are asked for with the reading, and the page waits for them 0.4 s at most: arriving after the form, they moved it
const LETTERS = ["400 16px 'Tiro Devanagari Hindi'", "400 16px Martel", "700 16px Martel"];
const letters = document.fonts && document.fonts.load ? Promise.race([Promise.all(LETTERS.map((f) => document.fonts.load(f, "कुंडली"))).catch(() => {}), new Promise((done) => setTimeout(done, 400))]) : null;

/** Whose Kundali is open, and the way to every other. */
function People({ view, person, onOpen, onNew }) {
  const [open, setOpen] = useState(false);
  const [find, setFind] = useState("");
  const box = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => {
      if (e.type === "keydown" ? e.key === "Escape" : box.current && !box.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", away);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", away);
    };
  }, [open]);
  const list = (view.people || []).filter((p) => !find.trim() || `${p.name} ${p.place}`.toLowerCase().includes(find.trim().toLowerCase()));
  const pick = (id) => {
    setOpen(false);
    onOpen(id);
  };
  const row = (p) => (
    <li key={p.id}>
      <button type="button" aria-current={person && person.id === p.id ? "true" : undefined} onClick={() => pick(p.id)}>
        <b>{p.name}</b>
        <small>
          {p.born} · {p.place}
        </small>
        <small>
          {p.lagna ? `लग्न ${p.lagna} · ` : ""}राशि {p.rashi}
          {p.running ? " · फलादेश लिखा जा रहा है" : p.read ? (p.read === p.of ? " · फलादेश सहित" : ` · फलादेश ${p.read}/${p.of}`) : ""}
        </small>
      </button>
    </li>
  );
  const saved = list.filter((p) => p.saved);
  const drafts = list.filter((p) => !p.saved);
  return (
    <div className="kd-people" ref={box}>
      <button type="button" className="kd-people__now" aria-expanded={open} aria-haspopup="true" onClick={() => setOpen(!open)}>
        <span>{person ? person.input.name : view.mine ? "मेरी कुंडली" : "कुंडलियाँ"}</span>
        <i aria-hidden="true">▾</i>
      </button>
      {open && (
        <div className="kd-people__box">
          {(view.people || []).length > 7 && <input className="kd-people__find" value={find} onChange={(e) => setFind(e.target.value)} placeholder="नाम या स्थान से खोजें" aria-label="कुंडली खोजें" autoFocus />}
          <ul>
            {view.mine && !find && (
              <li>
                <button type="button" aria-current={person ? undefined : "true"} onClick={() => pick("")}>
                  <b>मेरी कुंडली</b>
                  <small>आयात की हुई पत्रिका और दस्तावेज़</small>
                </button>
              </li>
            )}
            {saved.map(row)}
          </ul>
          {drafts.length > 0 && (
            <>
              <p className="kd-people__k">हाल की, बिना सहेजी (केवल पिछली पाँच रहती हैं)</p>
              <ul>{drafts.map(row)}</ul>
            </>
          )}
          {!list.length && !view.mine && <p className="kd-people__k">{find ? "इस नाम की कोई कुंडली नहीं।" : "अभी कोई कुंडली नहीं बनी।"}</p>}
          <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => {
              setOpen(false);
              onNew();
            }}>
            नई कुंडली
          </button>
        </div>
      )}
    </div>
  );
}

export default function Kundali() {
  const [theme, toggleTheme] = useDeskTheme();
  const ask = useDialog();
  const [view, setView] = useState(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState(() => (TABS.some(([t]) => t === here().tab) ? here().tab : "saar"));
  const [form, setForm] = useState(null); // null, "new" or the person whose details are being corrected
  const [naming, setNaming] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState({ kind: "", text: "" });
  const at = useRef(here().id); // the person asked for last: an answer about another one is dropped
  const top = useRef(null);

  useEffect(() => {
    const before = document.title;
    const lang = document.documentElement.lang;
    document.title = "जन्म कुंडली";
    document.documentElement.lang = "hi";
    return () => {
      document.title = before;
      document.documentElement.lang = lang;
    };
  }, []);

  const load = useCallback((id, { quiet = false } = {}) => {
    at.current = id;
    return api(pageUrl(id))
      .then((r) => (letters ? letters.then(() => r) : r))
      .then((r) => {
        if (at.current !== id) return;
        setView(r);
        setError("");
      })
      .catch((e) => {
        if (at.current !== id || quiet) return;
        if (id) {
          // a removed or mistyped one: say so, and show what there is
          setMsg({ kind: "error", text: e.message });
          remember("", "");
          load("");
        } else setError(e.message || "कुंडली पढ़ी नहीं जा सकी।");
      });
  }, []);
  useEffect(() => {
    load(at.current);
  }, [load]);
  useTopics(["kundali"], () => load(at.current, { quiet: true }));

  const person = (view && view.person) || null;
  const c = person ? person.chart : view && view.chart;
  const running = Boolean(person && person.reading && person.reading.running);
  // the live line says when a part is ready; should it be down, the page still asks now and then while one is being written
  useEffect(() => {
    if (!running) return undefined;
    const t = setTimeout(() => load(at.current, { quiet: true }), 12000);
    return () => clearTimeout(t);
  }, [running, view, load]);

  const tabs = useMemo(() => {
    if (!c) return [];
    const has = { yog: (c.yogas || []).length > 0 || Array.isArray(c.doshas), dhan: moneyOf(c).length > 0 || Boolean(c.steps) || Boolean(person), phal: lifeOf(c).length > 0 || Boolean(person), rin: Boolean(c.rin), varsh: Boolean(c.varsh), milan: Boolean(person && (view.people || []).some((p) => p.id === person.id && p.adult)), dastavez: !person };
    return TABS.filter(([id]) => has[id] !== false);
  }, [c, person, view]);
  const shown = tabs.some(([id]) => id === tab) ? tab : "saar";

  const goTab = (id, target) => {
    setTab(id);
    remember(at.current, id);
    requestAnimationFrame(() => {
      const el = target && document.getElementById(target);
      const mine = document.getElementById(`kd-tab-${id}`);
      if (mine && mine.scrollIntoView) mine.scrollIntoView({ inline: "center", block: "nearest" });
      if (el) el.scrollIntoView({ block: "start" });
      else if (top.current && window.scrollY > top.current.offsetTop) window.scrollTo({ top: 0, behavior: "instant" });
    });
  };
  const openPerson = (id) => {
    setForm(null);
    setNaming(null);
    setMsg({ kind: "", text: "" });
    setTab("saar");
    remember(id, "");
    load(id);
    window.scrollTo({ top: 0, behavior: "instant" });
  };
  const newOne = () => {
    setForm("new");
    setMsg({ kind: "", text: "" });
    window.scrollTo({ top: 0, behavior: "instant" });
  };
  const made = (r) => {
    at.current = r.person.id;
    setView(r);
    setForm(null);
    setTab("saar");
    remember(r.person.id, "");
    setMsg(r.note ? { kind: "error", text: `कुंडली बन गई, पर फलादेश शुरू नहीं हुआ: ${r.note}` } : { kind: "", text: "" });
    window.scrollTo({ top: 0, behavior: "instant" });
  };
  /** One change to the open Kundali; the server's answer is the whole page. */
  const change = async (body, said) => {
    setBusy(true);
    setMsg({ kind: "", text: "" });
    try {
      setView(await api(`/api/admin/kundali/people/${person.id}`, { method: "PUT", body }));
      if (said) setMsg({ kind: "ok", text: said });
    } catch (e) {
      setMsg({ kind: "error", text: e.message });
    }
    setBusy(false);
  };
  const remove = async () => {
    const yes = await ask({
      tone: "danger",
      title: "यह कुंडली हटाएँ?",
      body: (
        <p>
          <b>{person.input.name}</b> की कुंडली और उसका फलादेश इस सर्वर से हट जाएगा। रखना हो तो पहले “निर्यात” कर लें।
        </p>
      ),
      confirmText: "हटाएँ",
      cancelText: "रहने दें",
    });
    if (!yes) return;
    try {
      const r = await api(`/api/admin/kundali/people/${person.id}`, { method: "DELETE" });
      at.current = "";
      remember("", "");
      setTab("saar");
      setView(r);
      setMsg({ kind: "ok", text: "कुंडली हटा दी गई।" });
    } catch (e) {
      setMsg({ kind: "error", text: e.message });
    }
  };

  // printing opens every "read more" and takes the light colours (paper is white); both go back afterwards
  useEffect(() => {
    let opened = [];
    let theme = null;
    const area = () => document.querySelector(".adm");
    const before = () => {
      if (area() && theme === null) {
        theme = area().getAttribute("data-desk") || "";
        area().setAttribute("data-desk", "light");
      }
      const shut = [...document.querySelectorAll(".kd details:not([open])")];
      shut.forEach((d) => d.setAttribute("open", ""));
      opened = [...opened, ...shut];
    };
    const after = () => {
      opened.forEach((d) => d.removeAttribute("open"));
      opened = [];
      if (area() && theme) area().setAttribute("data-desk", theme);
      theme = null;
    };
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
    };
  }, []);

  // anything on the page that can explain itself (data-about) opens the sheet; one handler for the whole page
  const [meaning, setMeaning] = useState("");
  const shut = useCallback(() => setMeaning(""), []);
  const explain = (e) => {
    const k = aboutOf(e);
    if (k) setMeaning(k);
  };
  const whose = useMemo(
    () => ({ id: person ? person.id : "", stamp: person ? `${person.reading.at || ""}|${(person.reading.parts || []).map((p) => p.state[0]).join("")}` : "" }),
    [person]
  );

  const showForm = Boolean(view && view.options && (form || (!c && !error)));
  const papers = view && !person && <Papers view={view} onView={(r) => setView((o) => ({ ...o, ...r, mine: Boolean(r.chart) }))} hasChart={Boolean(view.chart)} />;
  const ready = Boolean(view && view.ai && view.ai.provider);
  // who wrote the reading on this tab: the rules (always there) or an AI, and the one press that asks an AI for more
  const wrote = (c && c.wrote) || {};
  const byRule = person && Object.values(wrote).some((w) => w && w !== "एआई");
  const failed = person && !running ? [...new Set((person.reading.parts || []).map((p) => p.message).filter(Boolean))] : [];
  const wait = person && (
    <div className="kd-src">
      <p>
        {running
          ? "एआई फलादेश लिख रहा है; हर भाग तैयार होते ही यहाँ शास्त्रीय फलादेश की जगह ले लेगा।"
          : byRule
          ? "यह फलादेश शास्त्रीय नियमों से, इसी कुंडली की गणना से लिखा गया है: इसलिए यह हमेशा उपलब्ध है। एआई इसे और विस्तार से लिख सकता है।"
          : `यह फलादेश ${[person.reading.company, person.reading.modelName].filter(Boolean).join(" · ") || "एआई"} ने लिखा है; हर कथन कुंडली की गणना से मिलाया गया है।`}
        {failed.length > 0 && ` एआई से नहीं लिखा जा सका: ${failed[0]}`}
      </p>
      {byRule && !running && ready && (
        <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={busy} onClick={() => change({ read: firstPick(view.ai) })}>
          एआई से विस्तार लिखवाएँ
        </button>
      )}
    </div>
  );
  const print = () => printPage({ name: cleanName("जन्म कुंडली", person ? person.input.name : "", hindiDate(todayYmd())), orientation: "portrait", margin: "12mm 12mm" });
  const acts = c && (
              <div className="kd-bar2">
                {naming === null ? (
                  <>
                    {person && person.saved && <span className="kd-chip kd-chip--ok">सहेजी हुई</span>}
                    {/* 6 Dec 2026: "Save as PDF" offers "जन्म कुंडली - 6 दिसंबर 2026" (the transits are as of the day printed), on the part
                        of the sheet A4 and Letter share (ux/print.js); a Kundali made here carries the person's name too */}
                    <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={print}>
                      छापें या PDF
                    </button>
                    {person && (
                      <>
                        <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={busy || running} onClick={() => {
                            setForm(person);
                            window.scrollTo({ top: 0, behavior: "instant" });
                          }}>
                          विवरण बदलें
                        </button>
                        <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={busy} onClick={() => setNaming(person.input.name)}>
                          नाम बदलें
                        </button>
                        <a className="adm-btn adm-btn--ghost adm-btn--sm" href={`/api/admin/kundali/chart/export?id=${person.id}`} download>
                          निर्यात
                        </a>
                        <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={busy} onClick={remove}>
                          हटाएँ
                        </button>
                      </>
                    )}
                  </>
                ) : (
                  <form className="kd-papers__name" onSubmit={(e) => {
                      e.preventDefault();
                      const name = naming.trim();
                      setNaming(null);
                      if (name && name !== person.input.name) change({ name }, "नाम बदल दिया गया।");
                    }}>
                    <input value={naming} maxLength={80} autoFocus aria-label="नया नाम" onChange={(e) => setNaming(e.target.value)} />
                    <button className="adm-btn adm-btn--solid adm-btn--sm">सहेजें</button>
                    <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => setNaming(null)}>
                      रहने दें
                    </button>
                  </form>
                )}
              </div>
  );
  const panel = (id, inside) => (
    <div key={id} role="tabpanel" id={`kd-t-${id}`} aria-labelledby={`kd-tab-${id}`} className="kd-panel" hidden={shown !== id}>
      {inside}
    </div>
  );

  return (
    <div className="kd" lang="hi">
      <header className="kd-top">
        <div className="kd-wrap kd-top__row">
          <Link to={adminPath()} className="kd-back" aria-label="मेरा क्षेत्र">
            <span aria-hidden="true">←</span> <span className="kd-back__t">मेरा क्षेत्र</span>
          </Link>
          <span className="kd-top__title">
            <span className="kd-om" aria-hidden="true">
              ॐ
            </span>
            <span className="kd-top__name">जन्म कुंडली</span>
          </span>
          {view && view.options && <People view={view} person={person} onOpen={openPerson} onNew={newOne} />}
          <span className="kd-top__acts">
            {person && !person.saved && !showForm && (
              <button type="button" className="adm-btn adm-btn--solid adm-btn--sm" disabled={busy} onClick={() => change({ saved: true }, "कुंडली सहेज ली गई।")}>
                सहेजें
              </button>
            )}
            {view && view.options && !showForm && (
              <button type="button" className={`adm-btn adm-btn--sm ${person && !person.saved ? "adm-btn--ghost" : "adm-btn--solid"}`} onClick={newOne} aria-label="नई कुंडली बनाएँ">
                नई<span className="kd-long"> कुंडली</span>
              </button>
            )}
            <button type="button" className="kd-icon" onClick={toggleTheme} aria-label={theme === "dark" ? "दिन का रूप" : "रात का रूप"}>
              {theme === "dark" ? "☀" : "☾"}
            </button>
          </span>
        </div>
        {c && !showForm && (
          <div className="kd-wrap kd-jump" role="tablist" aria-label="कुंडली के भाग">
            {tabs.map(([id, name], i) => (
              <button
                key={id}
                type="button"
                role="tab"
                id={`kd-tab-${id}`}
                aria-controls={`kd-t-${id}`}
                aria-selected={shown === id}
                tabIndex={shown === id ? 0 : -1}
                onClick={() => goTab(id)}
                onKeyDown={(e) => {
                  const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
                  if (!step) return;
                  e.preventDefault();
                  const next = tabs[(i + step + tabs.length) % tabs.length][0];
                  goTab(next);
                  const el = document.getElementById(`kd-tab-${next}`);
                  if (el) el.focus();
                }}
              >
                {name}
              </button>
            ))}
          </div>
        )}
      </header>

      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- one listener for every element that explains itself; each is a button by role and reachable by key */}
      <main className="kd-wrap kd-main" ref={top} onClick={explain} onKeyDown={explain}>
        {error && (
          <p className="kd-status kd-status--error" role="alert">
            {error}
          </p>
        )}
        {msg.text && (
          <p className={`kd-status kd-status--${msg.kind}`} role={msg.kind === "error" ? "alert" : "status"}>
            {msg.text}
          </p>
        )}
        {!view && !error && <Skeleton label="कुंडली खुल रही है…" tiles={4} lines={7} />}

        {showForm && (
          <>
            <BirthForm key={form && form !== "new" ? form.id : "new"} options={view.options} ai={view.ai} edit={form && form !== "new" ? form : null} onDone={made} onCancel={c ? () => setForm(null) : null} />
            {!c && (
              <Section id="dastavez" title="दस्तावेज़ और कुंडली फ़ाइल">
                {papers}
              </Section>
            )}
          </>
        )}
        {view && !c && !showForm && !error && (
          <Section id="dastavez" title="दस्तावेज़">
            {papers}
          </Section>
        )}

        {c && !showForm && (
          <MeaningCtx.Provider value={whose}>
            {c.made && (
              <p className="kd-hint">
                <span aria-hidden="true">◈</span> किसी भी कार्ड, पंक्ति, ग्रह, दशा या कुंडली के खाने को दबाएँ: उसका पूरा अर्थ, जीवन पर प्रभाव और उपाय खुलेंगे।
              </p>
            )}
            {panel(
              "saar",
              <Saar acts={acts} c={c} sky={view.sky} onOpen={(id) => goTab(tabOf(c, id), `kd-a-${id}`)} onVarsh={() => goTab("varsh")}>
                {person && <ReadingBar key={person.id} reading={person.reading} ai={view.ai} busy={busy} onAsk={(read) => change({ read })} />}
              </Saar>
            )}
            {panel("kundali", <Janm c={c} />)}
            {panel("grah", <Grah c={c} />)}
            {tabs.some(([id]) => id === "yog") && panel("yog", <Yog c={c} />)}
            {panel("samay", <Samay c={c} onVarsh={() => goTab("varsh")} />)}
            {tabs.some(([id]) => id === "varsh") && panel("varsh", <Varsh c={c} />)}
            {tabs.some(([id]) => id === "dhan") && panel("dhan", <Dhan c={c} onRin={() => goTab("rin", "kd-rin")}>{wait}</Dhan>)}
            {tabs.some(([id]) => id === "phal") && panel("phal", <Phal c={c}>{wait}</Phal>)}
            {panel("upay", <Upay c={c} />)}
            {panel("jaanch", <Jaanch c={c} />)}
            {tabs.some(([id]) => id === "rin") && panel("rin", <Rin c={c} />)}
            {tabs.some(([id]) => id === "milan") && panel("milan", <Milan key={person.id} person={person} people={view.people} onNew={newOne} />)}
            {!person &&
              panel(
                "dastavez",
                <Section id="dastavez" title="दस्तावेज़">
                  {papers}
                </Section>
              )}
            <Sheet about={meaning} onClose={shut} />
          </MeaningCtx.Provider>
        )}
      </main>
      <footer className="kd-wrap kd-foot">निजी पृष्ठ · केवल सुपरएडमिन · खोज में नहीं आता</footer>
    </div>
  );
}

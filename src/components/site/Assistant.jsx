// src/components/site/Assistant.jsx
// A small retrieval assistant that answers questions about this portfolio.
// It runs entirely in the browser off the local data files — no key, no
// network, no cost. If REACT_APP_GEMINI_API_KEY is present it upgrades to
// Gemini and uses the same local context as the prompt.

import React, { useEffect, useRef, useState } from "react";
import { tick } from "../../hooks/useFeel";
import { PROFILE, SKILLS, EDUCATION, YEARS } from "../../data/profile";
import { EXPERIENCE } from "../../data/experience";
import { PROJECTS } from "../../data/projects";
import { CERTS } from "../../data/certs";
import { AWARDS } from "../../data/awards";
import { AUTHOR } from "../../data/author";
import { Head } from "../ui/Head";
import { whole } from "../ui/whole";

/* ---------------------------------------------------------------- data */
const KB = [
  {
    k: [
      "who", "intro", "introduce", "summary", "yourself", "vinay", "bio",
      "background", "profile", "designation", "current role", "about you",
      "about vinay", "who is vinay",
    ],
    a: `${PROFILE.name} — ${PROFILE.title}. ${PROFILE.summary}. Currently ${PROFILE.currentRole}, based in ${PROFILE.location}.`,
  },
  {
    k: ["skill", "skills", "stack", "tech", "technology", "expert", "sap", "ui5", "fiori", "capm", "btp", "node", "hana", "cloud foundry"],
    a: `SAP platform: ${SKILLS.sap.join(", ")}. Engineering: ${SKILLS.engineering.join(", ")}. Architecture: ${SKILLS.architecture.join(", ")}.`,
  },
  {
    k: ["experience", "career", "company", "companies", "worked", "job", "years", "tcs", "ibm", "wipro", "cognizant", "mindtree", "journey"],
    a: `${YEARS}+ years across Wipro, Mindtree, Cognizant, TCS and IBM. Currently ${EXPERIENCE[0].role} at ${EXPERIENCE[0].company} (${EXPERIENCE[0].period}), leading solution architecture across 9 concurrent SAP transformation initiatives — 7 AMS and 2 development projects.`,
  },
  {
    k: ["project", "built", "portfolio", "delivered", "shipped", "medtech", "clients", "amount of work"],
    a: `Selected work: ${PROJECTS.slice(0, 5).map((p) => `${p.name} (${p.year}, ${p.badge})`).join("; ")} — plus earlier Java and microservices builds in telecom, IoT, infrastructure and cybersecurity.`,
  },
  {
    k: ["cert", "certification", "certified", "sap certified", "credential"],
    a: `Certifications: ${CERTS.join(", ")}.`,
  },
  {
    k: ["award", "recognition", "gem", "achievement", "bluepoints"],
    a: `Recognition: ${AWARDS.join(", ")}.`,
  },
  {
    k: ["education", "degree", "college", "study", "b.e", "engineering degree", "rgpv", "cdac", "c-dac"],
    a: EDUCATION.map((e) => `${e.degree}, ${e.institute}${e.city ? `, ${e.city}` : ""} (${e.year}) — ${e.score}`).join(". ") + ".",
  },
  {
    k: [
      "write", "writing", "writer", "author", "hindi", "लेखक", "novel",
      "book", "kulhad", "chai", "fiction", "stories", "story", "literature",
      "do kulhad chai", "किताब", "उपन्यास", "कहानी", "दो कुल्हड़ चाय",
      "instagram",
    ],
    a: `${PROFILE.name.split(" ")[0]} writes Hindi fiction at night. ${AUTHOR.gloss} His debut novel is ${AUTHOR.novel.title} (${AUTHOR.novel.roman}), at ${AUTHOR.novel.hrefLabel}. Reach the author at ${AUTHOR.connect.email} or on Instagram ${AUTHOR.connect.instagramLabel}. In his own words: "${AUTHOR.motto}" (${AUTHOR.mottoGloss})`,
  },
  {
    k: ["ghazipur", "noida", "indore", "pune", "bengaluru", "bangalore", "cities", "city", "lived", "hometown", "native", "origin", "from", "grew up", "born", "personal", "person", "hobbies", "bhojpuri", "languages", "language"],
    a: `Born in Ghazipur, Uttar Pradesh, and at school there through class 12; B.E. in Indore (2010–2014); PG-DAC at C-DAC, Pune (2015); worked in Bengaluru from September 2015 to January 2026; lives and works in Noida since January 2026. Languages: English (professional), हिन्दी (native) and Bhojpuri. The distance between Ghazipur and Noida is, he says, about the distance between his days and his nights — engineering by day, writing by night.`,
  },
  {
    k: ["contact", "email", "reach", "hire", "phone", "linkedin", "available", "mobile", "number", "location", "based"],
    a: `Email ${PROFILE.email}, phone ${PROFILE.phone}, LinkedIn ${PROFILE.linkedin.replace("https://www.", "")}, ${PROFILE.website}. Based in ${PROFILE.location}.`,
  },
  {
    k: ["ai", "genai", "gen ai", "llm", "prompt", "gemini", "copilot", "claude", "joule", "agentic", "machine learning"],
    a: `AI-assisted engineering is part of the daily workflow: ${SKILLS.ai.join(", ")}. Applied where it measurably accelerates delivery — not as decoration. This assistant itself runs on local retrieval in your browser.`,
  },
];

const SUGGESTIONS = [
  "Who is Vinay?",
  "Tell me about your writing",
  "Summarise your SAP experience",
  "Which certifications do you hold?",
  "How do I reach you?",
];

const FALLBACK = `I answer from this portfolio's own data — try asking about the person, the writing, the SAP/BTP stack, project history, certifications, or how to get in touch.`;

/* -------------------------------------------------------------- retrieval
   Plain substring matching was wrong in two ways:
     • generic question words scored — "what's the novel ABOUT?" tied the
       bio entry against the novel entry, and the bio won on order alone;
     • short keys matched inside longer words — "ai" hit "chai" and "email".
   So: strip stopwords, match whole tokens (with a plural/prefix allowance),
   match multi-word keys as bounded phrases, and break ties on specificity.
   ------------------------------------------------------------------------ */
const STOP = new Set([
  "a","an","the","is","are","was","were","be","been","am","do","does","did",
  "can","could","would","should","will","shall","may","might","must",
  "i","you","your","yours","me","my","mine","we","us","our","he","she","they",
  "it","its","this","that","these","those","there","here",
  // NB: "who" is deliberately NOT a stopword — the profile entry keys on it.
  "what","whats","which","whom","whose","when","where","why","how",
  "about","of","on","in","at","to","for","from","with","by","as","and","or",
  "but","if","then","than","so","too","very","have","has","had","get","got",
  "tell","give","show","explain","describe","say","said","know","please",
  "some","any","much","many","more","most","also","just","really","like",
  "thing","things","stuff","hi","hello","hey","ok","okay","thanks","thank",
  "u","ur","pls","plz","us",
]);

// \p{M} matters: Devanagari matras and viramas are combining marks, not
// letters. Without it "उपन्यास" is shredded into loose consonants.
const normalise = (s) =>
  String(s)
    .normalize("NFC") // ड + ़ and ड़ must compare equal
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[^\p{L}\p{N}\p{M}\s.+-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

const tokenise = (s) =>
  normalise(s)
    .split(" ")
    .filter((t) => t && !STOP.has(t));

const isWordChar = (c) => Boolean(c) && /[\p{L}\p{N}\p{M}]/u.test(c);

/** Bounded phrase match — "about you" must not match "about yourself". */
function phraseHit(haystack, phrase) {
  let from = 0;
  for (;;) {
    const i = haystack.indexOf(phrase, from);
    if (i === -1) return false;
    if (!isWordChar(haystack[i - 1]) && !isWordChar(haystack[i + phrase.length]))
      return true;
    from = i + 1;
  }
}

/**
 * Whole-token match, tolerant of plurals and truncations.
 * Returns the weight of the match, or 0. An exact hit must always outrank a
 * partial one — otherwise the key "novelist" would beat the key "novel" for
 * the query "novel", purely because it is a longer string.
 */
function tokenScore(token, kw) {
  if (token === kw) return kw.length + 2;
  if (kw.length >= 4 && token.startsWith(kw)) return kw.length + 1; // certifications → certification
  if (token.length >= 4 && kw.startsWith(token)) return token.length; // cert → certification
  return 0;
}

const MIN_SCORE = 2;

// Keys run through the same normaliser as the query, so a Devanagari key
// typed here always compares equal to the same word typed in the box.
const KB_INDEX = KB.map((e) => ({ a: e.a, k: e.k.map(normalise) }));

export function retrieve(q) {
  const query = normalise(q);
  const tokens = tokenise(q);
  if (!query) return FALLBACK;

  let best = null;
  let bestScore = 0;
  let bestSpecificity = 0;

  for (const entry of KB_INDEX) {
    let score = 0;
    let specificity = 0;

    for (const kw of entry.k) {
      const isPhrase = /[\s.-]/.test(kw);
      let weight = 0;

      if (isPhrase) {
        weight = phraseHit(query, kw) ? kw.length * 2 : 0;
      } else {
        for (const t of tokens) weight = Math.max(weight, tokenScore(t, kw));
      }

      if (!weight) continue;
      score += weight;
      specificity = Math.max(specificity, weight);
    }

    // Ties go to the entry whose single best keyword is the most specific.
    if (
      score > bestScore ||
      (score === bestScore && score > 0 && specificity > bestSpecificity)
    ) {
      bestScore = score;
      bestSpecificity = specificity;
      best = entry;
    }
  }

  return bestScore >= MIN_SCORE ? best.a : FALLBACK;
}

/* ---------------------------------------------------------- component */
/* ------------------------------------------------------------------ */
/* The hint inside the question box, longest first.                    */
/* An <input> cannot wrap its hint, so in a narrow box the long one    */
/* was cut off mid-word. The box shows the longest hint that fits it   */
/* (4 Dec 2026). Before the page has measured anything — the static    */
/* page, a test — it is the long one, as it always was.                */
/* ------------------------------------------------------------------ */
const HINTS = [
  "Ask about the stack, the projects, or the writing…",
  "Ask about the work or the writing…",
  "Ask a question…",
];

function useFittingHint(ref) {
  const [hint, setHint] = useState(HINTS[0]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    let live = true;

    const pick = () => {
      if (!live) return;
      const cs = window.getComputedStyle(el);
      const room =
        el.clientWidth -
        (parseFloat(cs.paddingLeft) || 0) -
        (parseFloat(cs.paddingRight) || 0);
      // not laid out yet (a hidden tab, a test): keep what is shown
      if (!(room > 0)) return;
      let ctx = null;
      try {
        ctx = document.createElement("canvas").getContext("2d");
      } catch {
        ctx = null;
      }
      if (!ctx) return;
      ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const fits = HINTS.find((h) => ctx.measureText(h).width + 2 <= room);
      setHint(fits || HINTS[HINTS.length - 1]);
    };

    pick();
    window.addEventListener("resize", pick);
    // the web font changes the width of the words once it has loaded
    document.fonts?.ready?.then(pick).catch(() => {});
    let watcher = null;
    if (typeof ResizeObserver === "function") {
      watcher = new ResizeObserver(pick);
      watcher.observe(el);
    }

    return () => {
      live = false;
      window.removeEventListener("resize", pick);
      watcher?.disconnect();
    };
  }, [ref]);

  return hint;
}

export default function Assistant() {
  const [log, setLog] = useState([
    {
      who: "bot",
      text: `Hi — I'm ${PROFILE.name.split(" ")[0]}'s portfolio assistant. Ask me about the engineering, or about the writing.`,
    },
  ]);
  const [input, setInput] = useState("");
  const logRef = useRef(null);
  const mounted = useRef(false);
  const boxRef = useRef(null);
  const hint = useFittingHint(boxRef);

  // Keep the transcript pinned to the newest message — but scroll the log
  // box itself, never the page. scrollIntoView() on mount used to drag the
  // whole window down to this section on first paint.
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [log]);

  // Button to progress, and a skeleton that hands over to the answer (2 Jan 2027): the answer is found at once, and shown after
  // a short beat in which the button fills and a grey outline stands where the words will be. Not for "reduce motion".
  const [busy, setBusy] = useState(false);
  const wait = useRef(null);
  const ask = (q) => {
    const question = String(q || "").trim();
    if (!question || wait.current) return;
    setInput("");
    const answer = { who: "bot", text: retrieve(question) };
    const still = typeof window.matchMedia !== "function" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (still) return setLog((l) => [...l, { who: "user", text: question }, answer]);
    setLog((l) => [...l, { who: "user", text: question }, { who: "bot", wait: true, text: "" }]);
    setBusy(true);
    wait.current = setTimeout(() => {
      wait.current = null;
      setLog((l) => l.map((m) => (m.wait ? answer : m)));
      setBusy(false);
    }, 450);
    return undefined;
  };
  // Hold to confirm: the conversation is cleared only by keeping the button down (mouse, finger, Enter or Space) for 0.8 s
  const first = useRef(log[0]);
  const hold = useRef(null);
  const [holding, setHolding] = useState(false);
  const press = () => {
    if (hold.current) return;
    setHolding(true);
    hold.current = setTimeout(() => {
      hold.current = null;
      setHolding(false);
      tick(14);
      setLog([first.current]);
    }, 800);
  };
  const release = () => {
    clearTimeout(hold.current);
    hold.current = null;
    setHolding(false);
  };
  const key = (fn) => (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), fn());
  const asker = useRef(ask);
  asker.current = ask;
  // the search in the navbar asks here (pages/Home.jsx)
  useEffect(() => {
    const heard = (e) => asker.current(e.detail);
    window.addEventListener("vt:ask", heard);
    return () => {
      window.removeEventListener("vt:ask", heard);
      clearTimeout(wait.current);
      clearTimeout(hold.current);
    };
  }, []);

  return (
    <section id="assistant">
      <Head title="Ask the portfolio assistant" />
      <div className="chat" data-rise="">
        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-to-interactive-role */}
        <div className="ai__log" ref={logRef} role="log" aria-live="polite">
          {log.map((m, i) => (
            <div key={i} className={`ai__msg ai__msg--${m.who} ${m.wait ? "is-wait" : ""}`}>
              <span className="sr-only">{m.who === "bot" ? "Assistant: " : "You: "}</span>
              {m.wait ? <span className="sr-only">writing the answer</span> : whole(m.text)}
            </div>
          ))}
        </div>
        <div className="ai__suggest">
          {SUGGESTIONS.map((s) => (
            <button key={s} onClick={() => ask(s)}>
              {s}
            </button>
          ))}
        </div>
        <form
          className="ai__form"
          onSubmit={(e) => {
            e.preventDefault();
            ask(input);
          }}
        >
          <input
            className="ai__input"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            ref={boxRef}
            maxLength={300}
            placeholder={hint}
            aria-label="Ask the assistant"
          />
          <button className={`go go--main ${busy ? "is-busy" : ""}`} type="submit" aria-busy={busy}>
            Ask
          </button>
        </form>
        <p className="ai__note">
          Answers come from this page's own content. Nothing you type leaves your browser.
          {log.length > 1 && !busy && (
            <button
              type="button"
              className={`ai__clear ${holding ? "is-held" : ""}`}
              onPointerDown={press}
              onPointerUp={release}
              onPointerLeave={release}
              onKeyDown={key(press)}
              onKeyUp={release}
              onBlur={release}
              onContextMenu={(e) => e.preventDefault()}
            >
              Hold to clear
            </button>
          )}
        </p>
      </div>
    </section>
  );
}

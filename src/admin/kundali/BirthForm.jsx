// What a Kundali needs to be made: who, when, where. The date and the time are picked from lists in Hindi (no day/month mix-up,
// no AM/PM slip: the line under them says the weekday and the part of the day back), the place comes from a list of towns and
// villages with its own clock, or from latitude and longitude typed by hand.
import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { adminPath } from "../paths";
import { MONTH_NAMES, dayPart, hindiDate, sayTime, todayYmd, weekday } from "./jyotish";

const two = (n) => String(n).padStart(2, "0");
const range = (a, b) => Array.from({ length: Math.abs(b - a) + 1 }, (_, i) => a + (b >= a ? i : -i));
const ZONES = (() => {
  try {
    return Intl.supportedValuesOf("timeZone");
  } catch (_) {
    return ["Asia/Kolkata", "Asia/Kathmandu", "Asia/Dhaka", "Asia/Karachi", "Asia/Dubai", "Europe/London", "America/New_York"];
  }
})();

/** What a reading by this model would cost, in words. */
export const costWords = (usd) => (Number.isFinite(usd) && usd > 0 ? `लगभग $${usd < 0.1 ? usd.toFixed(3) : usd.toFixed(2)}` : "खर्च ज्ञात नहीं");

/**
 * The company and its model, for the Kundali alone: only the paid ones are offered (the server lists no free model), and what is
 * picked here is the only model that writes. One without a saved key is listed, switched off, so it is clear what a key would give.
 */
export function AiPick({ ai, value, onChange, disabled }) {
  const id = useId();
  const companies = (ai && ai.companies) || [];
  const c = companies.find((x) => x.id === value.provider);
  const m = c && c.models.find((x) => x.id === value.model);
  return (
    <div className="kd-pickai">
      <div className="kd-field">
        <label htmlFor={`${id}c`}>एआई कंपनी</label>
        <select id={`${id}c`} value={value.provider} disabled={disabled} onChange={(e) => {
            const next = companies.find((x) => x.id === e.target.value);
            onChange({ provider: e.target.value, model: next ? next.model : "" });
          }}>
          {!value.provider && <option value="">कंपनी चुनें</option>}
          {companies.map((x) => (
            <option key={x.id} value={x.id} disabled={!x.ready}>
              {x.name}
              {x.ready ? "" : " — कुंजी नहीं है"}
            </option>
          ))}
        </select>
      </div>
      <div className="kd-field">
        <label htmlFor={`${id}m`}>मॉडल</label>
        <select id={`${id}m`} value={value.model} disabled={disabled || !c} onChange={(e) => onChange({ ...value, model: e.target.value })}>
          {!c && <option value="">—</option>}
          {((c && c.models) || []).map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      </div>
      <p className="kd-small kd-pickai__cost">
        {m ? (
          <>
            पूरे फलादेश का खर्च: <b>{costWords(m.usd)}</b> ·
          </>
        ) : companies.some((x) => x.ready) ? (
          "बड़े मॉडल की हिंदी और विवेचना प्रायः बेहतर होती है।"
        ) : (
          "अभी किसी कंपनी की कुंजी नहीं है।"
        )}{" "}
        <Link className="kd-link" to={adminPath("/ai")}>एआई की कुंजियाँ</Link>
      </p>
      {c && <p className="kd-small kd-pickai__own">फलादेश केवल इसी चुने हुए मॉडल से लिखा जाएगा, दोबारा लिखवाने पर भी। यह चुनाव कुंडली का अपना है; बाकी डेस्क के एआई पर इसका असर नहीं पड़ता।</p>}
    </div>
  );
}
/** The first choice: the company and model last used for a Kundali (kept apart from the desk's own AI choice). */
export const firstPick = (ai) => {
  const c = ((ai && ai.companies) || []).find((x) => x.id === ai.provider);
  return c ? { provider: c.id, model: c.model } : { provider: "", model: "" };
};

function PlaceSearch({ value, onPick, onType, credit, children }) {
  const id = useId();
  const [text, setText] = useState(value ? value.name : "");
  const [found, setFound] = useState(null); // null: not asked yet
  const [at, setAt] = useState(-1);
  const [busy, setBusy] = useState(false);
  const turn = useRef(0);
  const typed = useRef(false);
  useEffect(() => {
    if (!typed.current) return undefined;
    const q = text.trim();
    const mine = ++turn.current;
    if (q.length < 2) {
      setFound(null);
      setBusy(false);
      return undefined;
    }
    setBusy(true);
    const t = setTimeout(() => {
      api(`/api/admin/kundali/places?q=${encodeURIComponent(q)}`)
        .then((r) => {
          if (turn.current !== mine) return; // an older search answering late
          setFound(r.places || []);
          setAt(-1); // nothing is chosen for the person: a wrong birthplace would pass unseen
          setBusy(false);
        })
        .catch(() => {
          if (turn.current !== mine) return;
          setFound([]);
          setBusy(false);
        });
    }, 320);
    return () => clearTimeout(t);
  }, [text]);
  const choose = (p) => {
    typed.current = false;
    turn.current += 1;
    setText(p.name);
    setFound(null);
    setBusy(false);
    onPick(p);
  };
  const open = Boolean(found);
  return (
    <div className="kd-field kd-place">
      <label htmlFor={id}>जन्म स्थान</label>
      <input
        id={id}
        value={text}
        placeholder="गाँव, कस्बा या शहर — जैसे वाराणसी"
        autoComplete="off"
        role="combobox"
        aria-expanded={open}
        aria-controls={`${id}l`}
        aria-autocomplete="list"
        aria-activedescendant={open && at >= 0 ? `${id}o${at}` : undefined}
        onChange={(e) => {
          typed.current = true;
          setText(e.target.value);
          if (value) onType();
        }}
        onKeyDown={(e) => {
          if (!open || !found.length) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setAt((n) => (n < 0 ? (e.key === "ArrowDown" ? 0 : found.length - 1) : (n + (e.key === "ArrowDown" ? 1 : -1) + found.length) % found.length));
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (at >= 0) choose(found[at]);
          } else if (e.key === "Escape") setFound(null);
        }}
        onBlur={() => setTimeout(() => setFound(null), 180)}
      />
      {open && (
        <ul className="kd-place__list" id={`${id}l`} role="listbox" aria-label="मिले हुए स्थान">
          {found.map((p, i) => (
            <li key={`${p.name}${p.lat}`} id={`${id}o${i}`} role="option" aria-selected={i === at} onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setAt(i)} onClick={() => choose(p)}>
              <b>{p.title || p.name}</b>
              <small>{p.detail}</small>
            </li>
          ))}
          {!found.length && <li className="is-none">नहीं मिला। वर्तनी बदलें, पास का कस्बा लिखें, या अक्षांश–देशांतर स्वयं भरें।</li>}
        </ul>
      )}
      <small className="kd-field__help">
        {value ? `अक्षांश ${value.lat}, देशांतर ${value.lon}` : busy ? "खोजा जा रहा है…" : "छोटे गाँव के लिए राज्य या ज़िला जोड़ें: “रामपुर, गोरखपुर”"}
        {!value && !busy && credit ? ` · ${credit}` : ""}
      </small>
      {children}
    </div>
  );
}

/**
 * The birth place: found in the list, or typed by hand with its latitude, longitude and clock. `onChange` gets the place
 * ({ name, lat, lon, zone }) or null while there is none. Used by the Kundali's form and by the pages beside it (नामकरण).
 */
export function PlacePick({ value, onChange, credit = "" }) {
  const id = useId();
  const [hand, setHand] = useState(null); // { name, lat, lon, zone } while the place is typed by hand
  const listed = useRef(value);
  const byHand = (h) => {
    setHand(h);
    onChange(h.lat !== "" && h.lon !== "" ? { name: h.name || "जन्म स्थान", lat: Number(h.lat), lon: Number(h.lon), zone: h.zone } : null);
  };
  const swap = (
    <button
      type="button"
      className="kd-link"
      onClick={() => {
        if (hand) {
          setHand(null);
          onChange(listed.current);
        } else {
          listed.current = value;
          setHand({ name: value ? value.name : "", lat: value ? String(value.lat) : "", lon: value ? String(value.lon) : "", zone: value ? value.zone : "Asia/Kolkata" });
        }
      }}
    >
      {hand ? "सूची से चुनें" : "स्थान सूची में नहीं है? अक्षांश–देशांतर भरें"}
    </button>
  );
  if (!hand) {
    return (
      <PlaceSearch value={value} credit={credit} onPick={(p) => onChange({ name: p.name, lat: p.lat, lon: p.lon, zone: p.zone })} onType={() => onChange(null)}>
        {swap}
      </PlaceSearch>
    );
  }
  return (
    <div className="kd-field kd-field--all">
      <span id={`${id}p`}>जन्म स्थान स्वयं भरें</span>
      <div className="kd-hand" role="group" aria-labelledby={`${id}p`}>
        <input aria-label="स्थान का नाम" placeholder="स्थान का नाम" value={hand.name} onChange={(e) => byHand({ ...hand, name: e.target.value })} />
        <input aria-label="अक्षांश" placeholder="अक्षांश 25.3167" inputMode="decimal" value={hand.lat} onChange={(e) => byHand({ ...hand, lat: e.target.value.replace(/[^\d.-]/g, "") })} />
        <input aria-label="देशांतर" placeholder="देशांतर 83.0104" inputMode="decimal" value={hand.lon} onChange={(e) => byHand({ ...hand, lon: e.target.value.replace(/[^\d.-]/g, "") })} />
        <select aria-label="समय क्षेत्र" value={hand.zone} onChange={(e) => byHand({ ...hand, zone: e.target.value })}>
          {[...new Set([hand.zone, ...ZONES])].map((z) => (
            <option key={z} value={z}>
              {z === "Asia/Kolkata" || z === "Asia/Calcutta" ? "भारतीय समय" : z}
            </option>
          ))}
        </select>
      </div>
      <small className="kd-field__help">दक्षिण अक्षांश और पश्चिम देशांतर ऋण (−) में लिखें।</small>
      {swap}
    </div>
  );
}

const startOf = (input, year) => {
  const t = input && input.time ? input.time.split(":").map(Number) : null;
  return {
    name: (input && input.name) || "",
    gender: (input && input.gender) || "",
    y: input ? input.ymd[0] : "",
    m: input ? input.ymd[1] : "",
    d: input ? input.ymd[2] : "",
    hh: t ? t[0] % 12 || 12 : "",
    mm: t ? t[1] : "",
    half: t ? (t[0] < 12 ? "am" : "pm") : "",
    kind: !input ? "exact" : !input.timeKnown ? "unknown" : input.timeSure ? "exact" : "about",
    place: input ? input.place : null,
    marital: (input && input.marital) || "",
    work: (input && input.work) || "",
    concerns: (input && input.concerns) || [],
    questions: input && input.questions && input.questions.length ? input.questions : [""],
    year,
  };
};

/**
 * @param edit  a Kundali already made ({ id, input }) whose details are being corrected
 * @param onDone gets the server's answer: the page with the new Kundali on it
 */
export default function BirthForm({ options = {}, ai, edit = null, onDone, onCancel }) {
  const id = useId();
  const today = useMemo(() => todayYmd(), []);
  const [v, setV] = useState(() => startOf(edit && edit.input, today[0]));
  const [write, setWrite] = useState(Boolean(ai && ai.provider));
  const [pick, setPick] = useState(() => firstPick(ai));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (x) => {
    setError("");
    setV((o) => ({ ...o, ...x }));
  };
  const h24 = v.hh === "" || !v.half ? null : (Number(v.hh) % 12) + (v.half === "pm" ? 12 : 0);
  const time = v.kind !== "unknown" && h24 !== null && v.mm !== "" ? `${two(h24)}:${two(v.mm)}` : "";
  const ymd = v.y && v.m && v.d ? [Number(v.y), Number(v.m), Number(v.d)] : null;
  const day = ymd ? weekday(ymd) : "";
  const place = v.place;
  const ready = v.name.trim() && v.gender && day && (v.kind === "unknown" || time) && place;

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    const missing = [[v.name.trim(), "नाम"], [v.gender, "लिंग"], [ymd, "जन्म तिथि"], [v.kind === "unknown" || time, "जन्म समय"], [place, "जन्म स्थान"]].filter(([x]) => !x).map(([, n]) => n);
    if (missing.length) return setError(`यह भरना बाकी है: ${missing.join(", ")}।`);
    if (!day) return setError("यह तारीख़ उस महीने में होती ही नहीं। दिन और महीना देख लें।");
    setBusy(true);
    setError("");
    try {
      const r = await api("/api/admin/kundali/people", {
        method: "POST",
        body: {
          ...(edit ? { id: edit.id } : {}), name: v.name, gender: v.gender, date: `${ymd[0]}-${two(ymd[1])}-${two(ymd[2])}`, time, timeKind: v.kind,
          place: { name: place.name, lat: place.lat, lon: place.lon, zone: place.zone }, marital: v.marital, work: v.work, concerns: v.concerns, questions: v.questions.filter((q) => q.trim()),
          ...(write && pick.provider ? { read: pick } : {}),
        },
      });
      onDone(r);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
    return undefined;
  };

  const toggle = (c) => set({ concerns: v.concerns.includes(c) ? v.concerns.filter((x) => x !== c) : [...v.concerns, c].slice(-8) });
  return (
    <form className="kd-form" onSubmit={submit} noValidate>
      <header className="kd-form__head">
        <h1>{edit ? "जन्म विवरण बदलें" : "नई कुंडली बनाएँ"}</h1>
        <p className="kd-small">{edit ? "विवरण बदलने पर कुंडली फिर से गिनी जाएगी और पुराना फलादेश हट जाएगा।" : "ग्रहों की गणना इसी सर्वर पर होती है; फलादेश आपकी चुनी हुई एआई कंपनी हिंदी में लिखती है।"}</p>
      </header>
      <fieldset className="kd-form__set" disabled={busy}>
        <legend>1 · जन्म का विवरण</legend>
        <div className="kd-form__grid">
          <div className="kd-field kd-field--wide">
            <label htmlFor={`${id}n`}>पूरा नाम</label>
            <input id={`${id}n`} value={v.name} maxLength={80} autoComplete="off" onChange={(e) => set({ name: e.target.value })} />
          </div>
          <div className="kd-field">
            <span id={`${id}g`}>लिंग</span>
            <div className="kd-seg" role="group" aria-labelledby={`${id}g`}>
              {(options.genders || ["पुरुष", "स्त्री", "अन्य"]).map((g) => (
                <button key={g} type="button" aria-pressed={v.gender === g} onClick={() => set({ gender: g })}>
                  {g}
                </button>
              ))}
            </div>
          </div>
          <div className="kd-field kd-field--wide">
            <span id={`${id}d`}>जन्म तिथि (अंग्रेज़ी कैलेंडर)</span>
            <div className="kd-three" role="group" aria-labelledby={`${id}d`}>
              <select aria-label="दिन" value={v.d} onChange={(e) => set({ d: e.target.value })}>
                <option value="">दिन</option>
                {range(1, 31).map((n) => <option key={n}>{n}</option>)}
              </select>
              <select aria-label="महीना" value={v.m} onChange={(e) => set({ m: e.target.value })}>
                <option value="">महीना</option>
                {MONTH_NAMES.map((n, i) => <option key={n} value={i + 1}>{n}</option>)}
              </select>
              <select aria-label="वर्ष" value={v.y} onChange={(e) => set({ y: e.target.value })}>
                <option value="">वर्ष</option>
                {range(today[0], 1900).map((n) => <option key={n}>{n}</option>)}
              </select>
            </div>
          </div>
          <div className="kd-field">
            <span id={`${id}k`}>समय कितना पक्का है</span>
            <div className="kd-seg" role="group" aria-labelledby={`${id}k`}>
              {[["exact", "पक्का"], ["about", "लगभग"], ["unknown", "पता नहीं"]].map(([k, n]) => (
                <button key={k} type="button" aria-pressed={v.kind === k} onClick={() => set({ kind: k })}>
                  {n}
                </button>
              ))}
            </div>
          </div>
          {v.kind !== "unknown" && (
            <div className="kd-field kd-field--wide">
              <span id={`${id}t`}>जन्म समय (घड़ी का, जन्म स्थान का)</span>
              <div className="kd-three kd-three--time" role="group" aria-labelledby={`${id}t`}>
                <select aria-label="घंटा" value={v.hh} onChange={(e) => set({ hh: e.target.value })}>
                  <option value="">घंटा</option>
                  {[12, ...range(1, 11)].map((n) => <option key={n}>{n}</option>)}
                </select>
                <select aria-label="मिनट" value={v.mm} onChange={(e) => set({ mm: e.target.value })}>
                  <option value="">मिनट</option>
                  {range(0, 59).map((n) => <option key={n} value={n}>{two(n)}</option>)}
                </select>
                <select aria-label="दिन का भाग" value={v.half} onChange={(e) => set({ half: e.target.value })}>
                  <option value="">दिन या रात</option>
                  <option value="am">AM · सुबह</option>
                  <option value="pm">PM · शाम</option>
                </select>
              </div>
            </div>
          )}
          <PlacePick value={v.place} credit={options.places ? `स्थान सूची: ${options.places}` : ""} onChange={(place) => set({ place })} />
        </div>
        {(day || time) && (
          <p className="kd-form__echo" role="status">
            {day ? `${hindiDate(ymd)}, ${day}` : ""}
            {day && time ? " · " : ""}
            {time ? sayTime(time) : ""}
            {time && h24 < 5 && dayPart(h24) === "रात" ? " — रात 12 बजे के बाद अंग्रेज़ी तारीख़ बदल जाती है; ऊपर वही नई तारीख़ हो, यह देख लें।" : ""}
          </p>
        )}
        {v.kind === "unknown" && <p className="kd-form__echo">समय के बिना लग्न, भाव, नवांश और षड्बल नहीं निकलते। चंद्र राशि से कुंडली बनेगी और फल उतने ही लिखे जाएँगे।</p>}
      </fieldset>

      <fieldset className="kd-form__set" disabled={busy}>
        <legend>2 · क्या जानना है (इच्छा हो तो)</legend>
        <div className="kd-form__grid">
          <div className="kd-field">
            <span id={`${id}v`}>वैवाहिक स्थिति</span>
            <div className="kd-seg" role="group" aria-labelledby={`${id}v`}>
              {(options.marital || ["अविवाहित", "विवाहित", "अन्य"]).map((g) => (
                <button key={g} type="button" aria-pressed={v.marital === g} onClick={() => set({ marital: v.marital === g ? "" : g })}>
                  {g}
                </button>
              ))}
            </div>
          </div>
          <div className="kd-field kd-field--wide">
            <label htmlFor={`${id}w`}>काम या पढ़ाई</label>
            <input id={`${id}w`} value={v.work} maxLength={80} placeholder="जैसे: निजी नौकरी, दुकान, छात्र" onChange={(e) => set({ work: e.target.value })} />
          </div>
        </div>
        <div className="kd-chips" role="group" aria-label="किन बातों पर विशेष ध्यान दिया जाए">
          {(options.concerns || []).map((c) => (
            <button key={c} type="button" aria-pressed={v.concerns.includes(c)} onClick={() => toggle(c)}>
              {c}
            </button>
          ))}
        </div>
        <div className="kd-form__qs">
          {v.questions.map((q, i) => (
            <input key={i} value={q} maxLength={300} aria-label={`प्रश्न ${i + 1}`} placeholder={i ? "एक और प्रश्न" : "कोई विशेष प्रश्न? जैसे: ऋण कब तक उतरेगा?"} onChange={(e) => set({ questions: v.questions.map((x, k) => (k === i ? e.target.value : x)) })} />
          ))}
          {v.questions.length < 3 && v.questions[v.questions.length - 1].trim() && (
            <button type="button" className="kd-link" onClick={() => set({ questions: [...v.questions, ""] })}>
              + एक और प्रश्न
            </button>
          )}
        </div>
      </fieldset>

      <fieldset className="kd-form__set" disabled={busy}>
        <legend>3 · फलादेश</legend>
        <div className="kd-seg kd-seg--wide" role="group" aria-label="फलादेश">
          <button type="button" aria-pressed={write} onClick={() => setWrite(true)}>
            एआई से फलादेश भी
          </button>
          <button type="button" aria-pressed={!write} onClick={() => setWrite(false)}>
            केवल गणना की कुंडली
          </button>
        </div>
        {write ? (
          <>
            <AiPick ai={ai} value={pick} onChange={setPick} disabled={busy} />
            <p className="kd-small">
              एआई को भेजा जाता है: ग्रहों की स्थिति, दशा की तिथियाँ, आयु, लिंग, वैवाहिक स्थिति, काम, चुने हुए विषय और प्रश्न। <b>नाम, जन्म तिथि, समय और स्थान नहीं भेजे जाते।</b>
            </p>
          </>
        ) : (
          <p className="kd-small">ग्रह, भाव, योग, दोष, दशा, गोचर और उपाय नियम से निकलेंगे। फलादेश बाद में भी लिखवाया जा सकता है।</p>
        )}
      </fieldset>

      {error && (
        <p className="kd-status kd-status--error" role="alert">
          {error}
        </p>
      )}
      <div className="kd-form__go">
        <button className="adm-btn adm-btn--solid" disabled={busy} data-ready={ready ? "" : undefined}>
          {busy ? "गणना हो रही है…" : edit ? "फिर से बनाएँ" : "कुंडली बनाएँ"}
        </button>
        {onCancel && (
          <button type="button" className="adm-btn adm-btn--ghost" onClick={onCancel} disabled={busy}>
            रहने दें
          </button>
        )}
      </div>
    </form>
  );
}

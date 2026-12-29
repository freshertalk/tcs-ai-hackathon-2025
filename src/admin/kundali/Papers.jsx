// The owner's own papers and chart file: read here, open in a tab, download, add, rename, remove; the chart file itself can be
// exported and imported (that is how it is carried to another server).
import React, { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { useDialog } from "../dialog/DialogProvider";

const PART = 2 * 1024 * 1024; // each upload part (the server takes up to 2.5 MB)
const size = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const hex16 = () => Array.from(window.crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
const when = (iso) => (iso ? new Date(iso).toLocaleDateString("hi-IN", { day: "numeric", month: "long", year: "numeric" }) : "");

/** Bytes to the server (a file's part, or the chart file): not JSON, so not through api(). */
async function sendBytes(url, method, body) {
  const res = await fetch(url, { method, credentials: "same-origin", headers: { "Content-Type": "application/octet-stream", "X-Requested-With": "vpt", Accept: "application/json" }, body });
  let data = null;
  try {
    data = await res.json();
  } catch (_) {
    /* not JSON */
  }
  if (!res.ok) throw new Error((data && data.message) || `सर्वर ने ${res.status} लौटाया`);
  return data;
}

export default function Papers({ view, onView, hasChart }) {
  const ask = useDialog();
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState({ kind: "", text: "" });
  const [shown, setShown] = useState(null); // { id, url, kind }
  const [naming, setNaming] = useState(null); // { id, value } while a paper's name is being changed
  const fileRef = useRef(null);
  const chartRef = useRef(null);
  const docs = view.documents || [];
  const limits = view.limits || {};

  // the paper being read is fetched with the session and shown from memory: its address is never one that can be shared
  const close = useCallback(() => {
    setShown((s) => {
      if (s && s.url) URL.revokeObjectURL(s.url);
      return null;
    });
  }, []);
  useEffect(() => close, [close]);

  const show = async (d) => {
    if (shown && shown.id === d.id) return close();
    close();
    setBusy(`show:${d.id}`);
    setMsg({ kind: "", text: "" });
    try {
      const res = await fetch(`/api/admin/kundali/documents/${d.id}`, { credentials: "same-origin" });
      if (!res.ok) throw new Error(`सर्वर ने ${res.status} लौटाया`);
      const blob = await res.blob();
      setShown({ id: d.id, url: URL.createObjectURL(blob), kind: d.kind, label: d.label });
    } catch (err) {
      setMsg({ kind: "error", text: `दस्तावेज़ खुल नहीं सका: ${err.message}` });
    }
    setBusy("");
  };

  const upload = async (file) => {
    if (!file) return;
    setMsg({ kind: "", text: "" });
    if (!/\.(pdf|jpe?g|png|webp)$/i.test(file.name)) return setMsg({ kind: "error", text: "केवल PDF या चित्र (JPEG, PNG, WEBP) जोड़े जा सकते हैं।" });
    if (limits.maxFile && file.size > limits.maxFile) return setMsg({ kind: "error", text: `फ़ाइल ${size(limits.maxFile)} से बड़ी है।` });
    const id = hex16();
    const of = Math.max(1, Math.ceil(file.size / PART));
    try {
      let last = null;
      for (let i = 0; i < of; i++) {
        setBusy(`भेजा जा रहा है… ${Math.round((i / of) * 100)}%`);
        const q = new URLSearchParams({ id, part: String(i), of: String(of), name: file.name });
        last = await sendBytes(`/api/admin/kundali/upload?${q}`, "POST", file.slice(i * PART, (i + 1) * PART));
      }
      if (last && last.view) onView(last.view);
      setMsg({ kind: "ok", text: `“${file.name}” सुरक्षित रख ली गई।` });
    } catch (err) {
      setMsg({ kind: "error", text: `फ़ाइल जोड़ी नहीं जा सकी: ${err.message}` });
    }
    setBusy("");
  };

  const rename = async (e) => {
    e.preventDefault();
    const { id, value } = naming;
    const label = value.trim();
    setNaming(null);
    if (!label || label === (docs.find((d) => d.id === id) || {}).label) return;
    try {
      onView(await api(`/api/admin/kundali/documents/${id}`, { method: "PUT", body: { label } }));
    } catch (err) {
      setMsg({ kind: "error", text: `नाम बदला नहीं जा सका: ${err.message}` });
    }
  };

  const remove = async (d) => {
    const yes = await ask({
      tone: "danger",
      title: "यह दस्तावेज़ हटाएँ?",
      body: (
        <>
          <p>
            <b>{d.label}</b> इस सर्वर से हमेशा के लिए हट जाएगा।
          </p>
          <p>यदि इसकी प्रति आपके पास नहीं है तो पहले इसे डाउनलोड कर लें। कुंडली का विश्लेषण इससे नहीं हटता।</p>
        </>
      ),
      confirmText: "हटाएँ",
      cancelText: "रहने दें",
    });
    if (!yes) return;
    if (shown && shown.id === d.id) close();
    try {
      onView(await api(`/api/admin/kundali/documents/${d.id}`, { method: "DELETE" }));
      setMsg({ kind: "ok", text: `“${d.label}” हटा दिया गया।` });
    } catch (err) {
      setMsg({ kind: "error", text: `हटाया नहीं जा सका: ${err.message}` });
    }
  };

  const importChart = async (file) => {
    if (!file) return;
    setMsg({ kind: "", text: "" });
    if (limits.maxChart && file.size > limits.maxChart) return setMsg({ kind: "error", text: "यह कुंडली फ़ाइल नहीं लगती (बहुत बड़ी है)।" });
    if (hasChart) {
      const yes = await ask({ title: "कुंडली फ़ाइल बदलें?", body: <p>इस पृष्ठ की कुंडली और विश्लेषण नई फ़ाइल से बदल जाएँगे। दस्तावेज़ वैसे ही रहेंगे।</p>, confirmText: "बदलें", cancelText: "रहने दें" });
      if (!yes) return;
    }
    setBusy("कुंडली फ़ाइल पढ़ी जा रही है…");
    try {
      onView(await sendBytes("/api/admin/kundali/chart", "PUT", file));
      setMsg({ kind: "ok", text: "कुंडली फ़ाइल रख ली गई।" });
    } catch (err) {
      setMsg({ kind: "error", text: `कुंडली फ़ाइल नहीं रखी जा सकी: ${err.message}` });
    }
    setBusy("");
  };

  return (
    <>
      <p className="kd-lead">
        ये काग़ज़ इसी सर्वर पर रखे हैं और केवल सुपरएडमिन को दिखते हैं। इन्हें यहीं पढ़ें, नई टैब में खोलें या डाउनलोड करें। ये वेबसाइट के कोड का हिस्सा नहीं हैं।
      </p>
      {docs.length === 0 && <p className="kd-empty">अभी कोई दस्तावेज़ नहीं रखा गया है।</p>}
      <ul className="kd-papers">
        {docs.map((d) => (
          <li key={d.id}>
            <span className={`kd-papers__ic kd-papers__ic--${d.kind}`} aria-hidden="true">
              {d.kind === "pdf" ? "PDF" : "चित्र"}
            </span>
            <div className="kd-papers__id">
              {naming && naming.id === d.id ? (
                <form className="kd-papers__name" onSubmit={rename}>
                  <input value={naming.value} onChange={(e) => setNaming({ id: d.id, value: e.target.value })} maxLength={90} autoFocus aria-label="दस्तावेज़ का नाम" />
                  <button className="adm-btn adm-btn--solid adm-btn--sm">सहेजें</button>
                  <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => setNaming(null)}>
                    रहने दें
                  </button>
                </form>
              ) : (
                <b>{d.label}</b>
              )}
              <small>
                {size(d.size)} · {when(d.uploadedAt)} को रखा गया
              </small>
            </div>
            <span className="kd-papers__acts">
              <button type="button" className="adm-btn adm-btn--solid adm-btn--sm" onClick={() => show(d)} disabled={busy === `show:${d.id}`} aria-expanded={Boolean(shown && shown.id === d.id)}>
                {shown && shown.id === d.id ? "बंद करें" : "यहीं पढ़ें"}
              </button>
              <a className="adm-btn adm-btn--ghost adm-btn--sm" href={`/api/admin/kundali/documents/${d.id}`} target="_blank" rel="noopener noreferrer">
                नई टैब में खोलें
              </a>
              <a className="adm-btn adm-btn--ghost adm-btn--sm" href={`/api/admin/kundali/documents/${d.id}?download=1`} download>
                डाउनलोड
              </a>
              <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => setNaming({ id: d.id, value: d.label })}>
                नाम बदलें
              </button>
              <button type="button" className="adm-btn adm-btn--danger adm-btn--sm" onClick={() => remove(d)}>
                हटाएँ
              </button>
            </span>
          </li>
        ))}
      </ul>
      {shown && (
        <div className="kd-viewer" role="region" aria-label={`${shown.label} — दस्तावेज़`}>
          {shown.kind === "pdf" ? <iframe title={shown.label} src={shown.url} /> : <img src={shown.url} alt={shown.label} />}
        </div>
      )}
      <div className="kd-papers__add">
        <input ref={fileRef} type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/*" hidden onChange={(e) => {
            upload(e.target.files[0]);
            e.target.value = "";
          }} aria-label="दस्तावेज़ चुनें" />
        <button type="button" className="adm-btn adm-btn--solid" onClick={() => fileRef.current && fileRef.current.click()} disabled={Boolean(busy)}>
          दस्तावेज़ जोड़ें
        </button>
        <span className="kd-small">PDF या चित्र · एक फ़ाइल {limits.maxFile ? size(limits.maxFile) : "60 MB"} तक</span>
      </div>

      <div className="kd-chartfile">
        <h3>कुंडली फ़ाइल</h3>
        <p className="kd-small">
          इस पृष्ठ की कुंडली और विश्लेषण एक फ़ाइल में रखे हैं। उसे निर्यात करके सुरक्षित रखें; दूसरे सर्वर पर यही फ़ाइल आयात करने से यह पृष्ठ वहाँ भी बन जाता है।
          {view.chartAt ? ` पिछली बार ${when(view.chartAt)} को रखी गई।` : ""}
        </p>
        <div className="kd-papers__add">
          {hasChart && (
            <a className="adm-btn adm-btn--ghost" href="/api/admin/kundali/chart/export" download>
              कुंडली फ़ाइल निर्यात करें
            </a>
          )}
          <input ref={chartRef} type="file" accept=".json,application/json" hidden onChange={(e) => {
              importChart(e.target.files[0]);
              e.target.value = "";
            }} aria-label="कुंडली फ़ाइल चुनें" />
          <button type="button" className="adm-btn adm-btn--ghost" onClick={() => chartRef.current && chartRef.current.click()} disabled={Boolean(busy)}>
            कुंडली फ़ाइल आयात करें
          </button>
        </div>
      </div>
      {busy && !busy.startsWith("show:") && (
        <p className="kd-status" role="status">
          {busy}
        </p>
      )}
      {msg.text && (
        <p className={`kd-status kd-status--${msg.kind}`} role={msg.kind === "error" ? "alert" : "status"}>
          {msg.text}
        </p>
      )}
    </>
  );
}

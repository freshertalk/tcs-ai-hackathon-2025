// The whole database in one locked file: Backup Database, Upload Database and the nightly copy in Google Drive
// (server/clone/service.js; docs/architecture/87-backup-and-move.md). Part of Data & backups, for the owner alone.
// The long words come with the answer (`words`), so that they are loaded only when the card is open.
import React, { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { useDialog } from "./dialog/DialogProvider";

const PIECE = 4 * 1024 * 1024;
const when = (iso) => (iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "");
const size = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(0.1, b / 1e6).toFixed(1)} MB`);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const B = ({ big, ...p }) => <button type="button" className={`adm-btn${big ? "" : " adm-btn--ghost adm-btn--sm"}`} {...p} />;
const Field = ({ label, ...p }) => (
  <label className="vault__opt">
    {label} <input className="adm-input" {...p} />
  </label>
);
const Lines = ({ rows }) => (
  <ul className="vault__files">
    {rows.map((l) => (
      <li key={l.what}>
        <b>{l.ok ? "✓" : "✗"}</b>
        <span>
          <b>{l.what}:</b> {l.text}
        </span>
      </li>
    ))}
  </ul>
);

export default function CloneCard({ full }) {
  const ask = useDialog();
  const [f, setF] = useState(full);
  const [err, setErr] = useState("");
  const [form, setForm] = useState(null); // { kind: "pass" | "drive" | "upload" | "open", file?, doing? }
  const [v, setV] = useState({});
  const [up, setUp] = useState(null);
  const [copies, setCopies] = useState(null);
  const stop = useRef(false);
  const pick = useRef(null);
  useEffect(() => setF(full), [full]);
  const job = f.job;
  const busy = Boolean(job && !job.ended) || Boolean(up);

  // while something runs: how far it is, every second and a half
  useEffect(() => {
    if (!job || job.ended) return undefined;
    const t = setTimeout(
      () =>
        api("/api/admin/vault/status")
          .then((x) => setF(x.full))
          .catch(() => setF((x) => ({ ...x }))), // the server is starting again: asked once more
      1500,
    );
    return () => clearTimeout(t);
  }, [f, job]);

  const act = async (what, body = {}) => {
    setErr("");
    try {
      const x = await api(`/api/admin/vault/do/${what}`, { method: "POST", body });
      if (x.url) window.location.assign(x.url);
      if (x.full) setF(x.full);
      if (x.copies) setCopies(x.copies);
      return x;
    } catch (e) {
      setErr(e.message);
      return null;
    }
  };
  const sure = async (title, body, what, more) => (await ask({ tone: "danger", title, body, confirmText: title, cancelText: "Not now" })) && act(what, more);
  const open = (kind, more) => {
    setV(kind === "drive" ? { account: f.drive.account, folder: f.drive.folder } : {});
    setForm(form && form.kind === kind && !more ? null : { kind, ...more });
  };
  const set = (k) => ({ value: v[k] || "", onChange: (e) => setV({ ...v, [k]: e.target.value }) });
  const submit = async (e) => {
    e.preventDefault();
    const { kind, doing, file } = form;
    const x = kind === "pass" ? await act("passphrase", v) : kind === "drive" ? await act("drive", v) : await act(doing, { file, ...v });
    if (!x) return;
    setForm(null);
    setV({});
    if (kind === "pass" && form.then) act("full");
  };
  const send = async (file) => {
    if (!file) return;
    stop.current = false;
    setErr("");
    try {
      let { have } = await api("/api/admin/vault/do/upload", { method: "POST", body: { name: file.name, size: file.size } });
      let bad = 0;
      while (have < file.size && !stop.current) {
        setUp(Math.floor((100 * have) / file.size));
        const body = await file.slice(have, have + PIECE).arrayBuffer();
        const sha = [...new Uint8Array(await crypto.subtle.digest("SHA-256", body))].map((b) => b.toString(16).padStart(2, "0")).join("");
        try {
          const r = await api(`/api/admin/vault/piece?at=${have}&sha=${sha}`, { method: "PUT", body });
          have = r.have;
          bad = 0;
        } catch (e) {
          bad += 1;
          if (bad > 5 || e.code === "kind") throw e;
          await pause(1500 * bad);
        }
      }
      const x = await api("/api/admin/vault/status");
      setF(x.full);
      if (!stop.current) setForm({ kind: "open", doing: "check", file: "upload.dbk" });
    } catch (e) {
      setErr(`${e.message} Choose the same file again: it goes on where it stopped.`);
    }
    setUp(null);
  };

  const d = f.drive;
  const w = f.words;
  const r = job && job.ended && job.result;
  const DOING = { check: "Check this file", test: "Test this backup", import: "Import" };
  return (
    <>
      <h4>The whole database, to keep or to move</h4>
      {f.standby && (
        <div className="adm-alert adm-alert--info">
          <p>{f.standby}</p>
          <Lines rows={f.ready || []} />
          <B big onClick={() => sure("Make this server live", w.live, "live", { sure: true })}>
            Make this server live
          </B>
        </div>
      )}
      <div className="vault__bk">
        <B big disabled={busy} onClick={() => (f.pass ? act("full") : open("pass", { then: true }))}>
          Backup Database
        </B>
        <B big disabled={busy} onClick={() => open("upload")} aria-expanded={Boolean(form && form.kind === "upload")}>
          Upload Database
        </B>
        <span className="auto__dim">{f.hold || (f.night.on && f.pass ? "Made by itself every night at 11:00 PM." : "")}</span>
      </div>
      {err && (
        <p className="adm-alert adm-alert--info" role="alert">
          {err}
        </p>
      )}

      {form && form.kind === "upload" && (
        <div className="vault__bk">
          <B onClick={() => pick.current.click()}>Choose the backup file</B>
          <input ref={pick} type="file" accept=".dbk" hidden onChange={(e) => send(e.target.files[0])} />
          {d.ok && <B onClick={() => act("list")}>Take it from Google Drive</B>}
          {copies && (
            <select aria-label="A copy in Google Drive" className="adm-input" value="" onChange={(e) => act("fetch", { id: e.target.value })}>
              <option value="">{copies.length ? "Which night?" : "No copy there"}</option>
              {copies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} · {size(c.bytes)}
                </option>
              ))}
            </select>
          )}
          <span className="auto__dim">{w.upload}</span>
        </div>
      )}
      {form && form.kind !== "upload" && (
        <form className="vault__bk" onSubmit={submit}>
          {form.kind === "pass" && <p className="auto__dim">{w.pass}</p>}
          {form.kind === "drive" ? (
            <>
              <Field label="Google account" type="email" autoComplete="off" required {...set("account")} />
              <Field label="Link of the Backup folder" required {...set("folder")} />
            </>
          ) : (
            <Field label="Backup passphrase" type="password" autoComplete="off" required {...set("pass")} />
          )}
          {form.kind === "pass" && <Field label="Again" type="password" autoComplete="off" required {...set("again")} />}
          {form.doing === "import" && <Field label="Type IMPORT" autoComplete="off" required {...set("word")} />}
          <button className="adm-btn adm-btn--sm">{DOING[form.doing] || "Save"}</button>
          <B onClick={() => setForm(null)}>Close</B>
          {form.doing && <p className="auto__dim">{w[form.doing]}</p>}
        </form>
      )}

      {(up !== null || (job && !job.ended)) && (
        <div className="vault__bk" role="status">
          <progress max="100" value={up !== null ? up : (job.done ?? undefined)} />
          <span>{up !== null ? `Uploading: ${up}%` : `${job.step}${job.done === null ? "" : `: ${job.done}%`}`}</span>
          <B
            onClick={() => {
              stop.current = true;
              act("cancel");
            }}
          >
            Cancel
          </B>
        </div>
      )}
      {job && job.error && <p className="adm-alert adm-alert--info">{`${job.what}: ${job.error}`}</p>}
      {r && r.summary && (
        <div>
          <p>
            <b>{r.ok ? "This backup is whole and opens." : "This backup cannot be used here."}</b> Made {when(r.summary.at)} by version {r.summary.commit}: {r.summary.records.toLocaleString("en-IN")} records in {r.summary.collections} collections, {r.summary.files} files{r.summary.settings.length ? `, settings ${r.summary.settings.join(", ")}` : ""}.
          </p>
          {(r.problems || []).map((p) => (
            <p key={p}>✗ {p}</p>
          ))}
          {r.ok && job.kind === "check" && (
            <B big onClick={() => open("open", { doing: "import", file: r.file })}>
              Import it
            </B>
          )}
        </div>
      )}
      {r && r.lines && <Lines rows={r.lines} />}

      {f.plan && f.plan.state !== "kept" && (
        <div className="vault__bk">
          <span>
            {f.plan.state === "done" ? `Imported ${when(f.plan.at)}: the backup of ${when(f.plan.made)}. The data from before is kept.` : f.plan.failed || (f.plan.state === "undone" ? "The data from before the import is in use again." : "")}
          </span>
          {f.plan.state === "done" && <B onClick={() => sure("Go back to the data before the import", w.back, "back")}>Go back to the data before the import</B>}
          {["done", "undone"].includes(f.plan.state) && <B onClick={() => sure("Remove it for good", w.forget, "forget")}>{f.plan.state === "done" ? "Remove the old data" : "Remove the imported data"}</B>}
        </div>
      )}

      {f.files.length > 0 && (
        <ul className="vault__files">
          {f.files.map((b) => (
            <li key={b.file}>
              <span>
                <b>{when(b.at)}</b> · {size(b.bytes)} · {b.file === "upload.dbk" ? "uploaded" : b.still ? "checked" : "made while records were being saved: make a new one"}
                {b.sent ? " · in Google Drive" : ""}
              </span>
              <a className="adm-btn adm-btn--ghost adm-btn--sm" href={b.href} download>
                Download
              </a>
              {d.ok && !b.sent && b.file !== "upload.dbk" && (
                <B disabled={busy} onClick={() => act("send", { file: b.file })}>
                  Save to Google Drive
                </B>
              )}
              {["test", "check"].map((doing) => (
                <B key={doing} disabled={busy} onClick={() => open("open", { doing, file: b.file })}>
                  {doing === "test" ? "Test" : "Import…"}
                </B>
              ))}
              <B disabled={busy} aria-label={`Delete the whole backup of ${when(b.at)}`} onClick={() => sure("Delete it", "The copy in Google Drive and the ones you downloaded are not touched.", "remove", { file: b.file })}>
                Delete
              </B>
            </li>
          ))}
        </ul>
      )}
      <p className="auto__dim">{w.truth}</p>

      <h4>Google Drive, every night at 11:00 PM</h4>
      <div className="vault__bk">
        <span>
          <b>{d.ok ? "Connected" : "Not connected"}</b>
          {d.account ? ` · ${d.account}` : ""}
          {d.last ? ` · last copy ${when(d.last.at)}, ${size(d.last.bytes)}, checked` : ""}
          {d.copies ? ` · ${d.copies} copies, ${size(d.used)}` : ""}
          {d.ok && d.free !== null ? ` · ${size(d.free)} free` : ""}
        </span>
        {!d.ok && d.folder && <B big onClick={() => act("connect")}>Connect Google Drive</B>}
        {d.refused && <B onClick={() => sure("Use the wider permission", w.wide, "connect", { wide: true })}>Use the wider permission</B>}
        <B onClick={() => open("drive")}>{d.folder ? "Change account or folder" : "Set account and folder"}</B>
        {d.folder && (
          <a className="adm-btn adm-btn--ghost adm-btn--sm" href={`https://drive.google.com/drive/folders/${d.folder}`} target="_blank" rel="noreferrer">
            Open folder
          </a>
        )}
        {d.ok && <B onClick={() => sure("Disconnect", "The nightly copy stops. What is in Google Drive stays there.", "disconnect")}>Disconnect</B>}
        <label className="vault__opt">
          <input type="checkbox" checked={f.night.on} onChange={(e) => act("drive", { nightly: e.target.checked })} /> Every night
        </label>
        <label className="vault__opt">
          Keep in Drive{" "}
          <select value={d.keepDays} onChange={(e) => act("drive", { keepDays: Number(e.target.value) })}>
            {[0, 30, 60, 90, 180, 365].map((n) => (
              <option key={n} value={n}>
                {n ? `${n} days` : "everything"}
              </option>
            ))}
          </select>
        </label>
      </div>
      {(d.error || f.night.error) && <p className="adm-alert adm-alert--info">{d.error || `The last night: ${f.night.error}`}</p>}
      {(!d.ok || !f.pass) && (
        <ol className="auto__dim">
          {w.steps.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ol>
      )}
      <details>
        <summary>Moving to another server</summary>
        <ul className="auto__dim">
          {w.cannot.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
        <div className="vault__bk">
          <B onClick={() => open("pass")}>{f.pass ? "Change the passphrase" : "Set the passphrase"}</B>
          {!f.standby && <B onClick={() => sure("Retire this server", w.retire, "retire")}>Retire this server</B>}
        </div>
      </details>
    </>
  );
}

// Maintenance (phase 6, 4 December 2026): the server's maintenance switches that had no button (phase 2 audit, B4) and the
// settings page that had no link (B6), behind one door under Site health. Superadmins only; each control says what it does.
//
//   memory          how close the server is to its memory limit (GET system/memory)
//   scanner AI      the scanner's AI check: on when needed or off, and its daily cap (PUT scanner/settings)
//   delivery data   read NSE's delivery file again now (POST market/delivery/refresh)
//   flight deck     re-read the open positions now (POST flight/sync)
//   robot rulebook  set the paper robot's rules back to their starting values (POST robot/reset-rules) — asks first
//   analytics       the public site's analytics settings page (/vdesk/analytics)
//   deploy          what is live, and "Deploy now" from a phone or tablet (GET/POST system/deploy) — asks first
// Nothing here places an order or spends AI credit.
import React, { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import { adminPath } from "./paths";
import { useDialog } from "./dialog/DialogProvider";
import { everyVisible } from "./visible";

const DEPLOY = {
  current: "Up to date. The newest version is live",
  waiting: "A newer version is waiting. It goes live within minutes",
  asked: "Asked. It starts within 2 minutes",
  deploying: "Deploying now. This takes a few minutes",
  retrying: "The last try failed. It is tried once more within 2 minutes",
  failed: "The deploy failed twice. The site still runs the version before it",
  offline: "The server could not reach GitHub. It tries again every 2 minutes",
  "timer-off": "The server's deploy timer is not running. On the VPS, once: stock-deploy --auto-on",
};

export default function MaintenanceCard() {
  const ask = useDialog();
  const [mem, setMem] = useState(null);
  const [scan, setScan] = useState(null);
  const [dep, setDep] = useState(null);
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  const readDeploy = useCallback(() => {
    api("/api/admin/system/deploy")
      .then((d) => d && DEPLOY[d.state] && setDep(d))
      .catch(() => {}); // the server restarts at the end of a deploy: the last answer stays
  }, []);
  const load = useCallback(() => {
    readDeploy();
    api("/api/admin/system/memory")
      .then(setMem)
      .catch(() => setMem(null));
    api("/api/admin/scanner")
      .then((v) => setScan(v && v.settings ? v.settings : null))
      .catch(() => setScan(null));
  }, [readDeploy]);
  useEffect(load, [load]);
  // 6 Dec 2026: the memory gauge moves while the card is open (every 30 s, only while the tab is in view); a failed read keeps it
  useEffect(
    () =>
      everyVisible(
        () => {
          readDeploy();
          api("/api/admin/system/memory")
            .then((m) => m && setMem(m))
            .catch(() => {});
        },
        30000
      ),
    [readDeploy]
  );
  const run = async (id, fn, done) => {
    setBusy(id);
    setNote("");
    try {
      const r = await fn();
      setNote(done(r));
      load();
    } catch (e) {
      setNote(e.message);
    }
    setBusy("");
  };
  const setScanner = (patch) => run("scan", () => api("/api/admin/scanner/settings", { method: "PUT", body: patch }), () => "Scanner settings saved.");
  const resetRobot = async () => {
    const yes = await ask({ tone: "danger", title: "Reset the paper robot's rulebook?", body: "Its rules go back to their starting values and its active self-corrections are reverted. Its trades and history are kept. The robot trades on paper only.", confirmText: "Reset the rules", cancelText: "Keep them" });
    if (yes) run("robot", () => api("/api/admin/robot/reset-rules", { method: "POST" }), () => "The robot's rulebook is back to its starting values.");
  };
  const deployNow = async () => {
    const yes = await ask({ title: "Deploy the newest version now?", body: "What is on GitHub's main goes live within minutes. If the server's own code changed, the site is away for some seconds while it restarts.", confirmText: "Deploy now", cancelText: "Not now" });
    if (yes) run("deploy", () => api("/api/admin/system/deploy", { method: "POST" }), () => "Asked. The server starts the deploy within 2 minutes.");
  };
  return (
    <section className="mnt" aria-labelledby="mnt-h">
      <h4 id="mnt-h">Maintenance</h4>
      <p className="auto__dim">Switches the server already had, now with a button. Nothing here places an order or spends AI credit.</p>
      {note && (
        <p className="adm-alert adm-alert--info" role="status">
          {note}
        </p>
      )}
      <ul className="mnt__list">
        <li>
          <b>Deploy</b>
          <span>{!dep ? "not read" : dep.state === "waiting" && /goes live at/.test(dep.text) ? "A newer version is waiting" : DEPLOY[dep.state]}</span>
          <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={Boolean(busy) || !dep || ["deploying", "asked", "current", "timer-off"].includes(dep.state)} onClick={deployNow}>
            Deploy now
          </button>
          {dep && dep.text && <small>{dep.text}</small>}
        </li>
        <li>
          <b>Server memory</b>
          <span>{mem ? `${mem.level || "ok"} · heap ${mem.heapMB ?? "—"} of ${mem.heapLimitMB} MB · process ${mem.rssMB ?? "—"} of ${mem.rssLimitMB} MB` : "not read"}</span>
          {mem && mem.rule && <small>{mem.rule}</small>}
        </li>
        <li>
          <b>Scanner's AI check</b>
          {scan ? (
            <span className="mnt__ctl">
              <label>
                <span>Mode</span>
                <select value={scan.aiMode} disabled={busy === "scan"} onChange={(e) => setScanner({ aiMode: e.target.value })}>
                  <option value="need">When needed</option>
                  <option value="off">Off</option>
                </select>
              </label>
              <label>
                <span>A day, at most</span>
                <input type="number" min="0" max="40" defaultValue={scan.aiDailyCap} disabled={busy === "scan"} onBlur={(e) => Number(e.target.value) !== scan.aiDailyCap && setScanner({ aiDailyCap: Number(e.target.value) })} />
              </label>
              <small>{scan.aiToday} used today{scan.aiReady ? "" : " · no AI key ready"}</small>
            </span>
          ) : (
            <span>not read</span>
          )}
        </li>
        <li>
          <b>NSE delivery data</b>
          <span>Read NSE's delivery file again now (it is read by itself every evening).</span>
          <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={Boolean(busy)} onClick={() => run("del", () => api("/api/admin/market/delivery/refresh", { method: "POST" }), (r) => (r && r.read ? "Delivery data read again." : "Nothing new to read."))}>
            Read again
          </button>
        </li>
        <li>
          <b>Flight deck</b>
          <span>Re-read the open positions from Zerodha now, instead of at the next 10-second look.</span>
          <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={Boolean(busy)} onClick={() => run("flight", () => api("/api/admin/flight/sync", { method: "POST" }), () => "Open positions re-read.")}>
            Re-read now
          </button>
        </li>
        <li>
          <b>Paper robot's rulebook</b>
          <span>Back to its starting values; its trades and history are kept.</span>
          <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={Boolean(busy)} onClick={resetRobot}>
            Reset the rules
          </button>
        </li>
        <li>
          <b>Analytics settings</b>
          <span>The public site's measurement settings (never loaded on private pages).</span>
          <a className="adm-btn adm-btn--ghost adm-btn--sm" href={adminPath("/analytics")}>
            Open
          </a>
        </li>
      </ul>
    </section>
  );
}

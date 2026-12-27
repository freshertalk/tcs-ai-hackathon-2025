// Risk Guardian · the Limits tab: the three presets, every limit, the trail's dials, overrides per segment and per stock,
// the engine's own timings, and where alerts go. Each group has its own Save. While the market is open a limit can be
// tightened but not loosened: the server says so and the words are shown here.

import React, { useEffect, useState } from "react";
import { api } from "../api";
import { snack } from "../ux/snack";
import { ENGINE_FIELDS, LIMIT_FIELDS, SEGMENT_ORDER, TRAIL_FIELDS, URL } from "./guardianFormat";

const OVERRIDE_FIELDS = [
  { k: "riskPerTradePct", label: "Risk a trade (% of capital)", step: 0.1 },
  { k: "mult", label: "Band multiplier", step: 0.05 },
  { k: "pct", label: "Percentile", step: 0.05 },
  { k: "beAt", label: "Break-even at (R)", step: 0.25 },
  { k: "tightenFrom", label: "Tighten from (R)", step: 0.25 },
];

const text = (v) => (v === undefined || v === null ? "" : String(v));
/** The boxes of a group left blank (28 Dec 2026): a blank figure used to be dropped and "saved" said all the same. */
const blanks = (form, fields) => fields.filter((f) => f.k in form && String(form[f.k]).trim() === "").map((f) => f.label);
const fromForm = (form) => Object.fromEntries(Object.entries(form).filter(([, v]) => v !== ""));

function Num({ f, value, range, onChange, disabled }) {
  return (
    <label className="gdn-field">
      <span>
        {f.label}
        {f.tuned && <em> (tuned per stock when calibrated)</em>}
      </span>
      <input type="number" inputMode="decimal" step={f.step} min={range ? range[0] : undefined} max={range ? range[1] : undefined} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
      <small>
        {f.unit}
        {range ? ` · ${range[0]} to ${range[1].toLocaleString("en-IN")}` : ""}
      </small>
    </label>
  );
}

function Group({ title, note, children, onSave, busy, dirty, saveLabel = "Save" }) {
  return (
    <fieldset className="gdn-group">
      <legend>{title}</legend>
      {note && <p className="gdn-hint">{note}</p>}
      {children}
      {onSave && (
        <div className="gdn-group__foot">
          <button type="button" className="adm-btn adm-btn--solid adm-btn--sm" disabled={busy || !dirty} onClick={onSave}>
            {saveLabel}
          </button>
          {!dirty && <span className="gdn-hint">Nothing changed.</span>}
        </div>
      )}
    </fieldset>
  );
}

export default function GuardianSettings({ g, onSaved }) {
  const s = g.settings;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [limits, setLimits] = useState({});
  const [trail, setTrail] = useState({});
  const [engine, setEngine] = useState({});
  const [segs, setSegs] = useState({});
  const [sym, setSym] = useState({ symbol: "", riskPerTradePct: "", mult: "" });
  const [dirty, setDirty] = useState({});

  // the forms follow the saved settings, except a group the owner is in the middle of changing
  const stampOf = JSON.stringify([s.limits, s.trail, s.engine, s.segments]);
  useEffect(() => {
    if (!dirty.limits) setLimits(Object.fromEntries(Object.entries(s.limits).map(([k, v]) => [k, typeof v === "boolean" ? v : text(v)])));
    if (!dirty.trail) setTrail(Object.fromEntries(Object.entries(s.trail).map(([k, v]) => [k, text(v)])));
    if (!dirty.engine) setEngine(Object.fromEntries(Object.entries(s.engine).map(([k, v]) => [k, text(v)])));
    if (!dirty.segs) setSegs(Object.fromEntries(SEGMENT_ORDER.map((k) => [k, Object.fromEntries(OVERRIDE_FIELDS.map((f) => [f.k, text((s.segments[k] || {})[f.k])]))])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stampOf]);

  const save = async (patch, group, done = "Risk Guardian: saved.") => {
    setBusy(true);
    setErr("");
    try {
      await api(`${URL}/settings`, { method: "PUT", body: patch });
      setDirty((d) => ({ ...d, [group]: false }));
      snack(done, { tone: "ok" });
      await onSaved();
    } catch (e) {
      setErr(e.message || "That could not be saved.");
      snack(e.message || "That could not be saved.", { tone: "error" });
    }
    setBusy(false);
  };
  // a general figure has no "none": a blank one is named and nothing is saved
  const saveFigures = (key, form, fields) => {
    const empty = blanks(form, form.capitalSource === "fixed" ? [...fields, { k: "capitalFixed", label: "Fixed capital" }] : fields);
    if (empty.length) {
      const words = `Not saved: enter a figure in ${empty.join(", ")}.`;
      setErr(words);
      snack(words, { tone: "error" });
      return undefined;
    }
    return save({ [key]: fromForm(form) }, key);
  };
  const touch = (group, set) => (k) => (v) => {
    set((x) => ({ ...x, [k]: v }));
    setDirty((d) => ({ ...d, [group]: true }));
  };
  const tl = touch("limits", setLimits);
  const tt = touch("trail", setTrail);
  const te = touch("engine", setEngine);
  const groupFields = (name) => LIMIT_FIELDS.filter((f) => f.group === name);
  const symbols = Object.entries(s.symbols || {});

  return (
    <div className="gdn-settings">
      {err && (
        <p className="tr-note is-bad" role="alert">
          {err}
        </p>
      )}

      <Group title="Preset" note="A preset lays down the money limits and how eagerly a winning trade is tightened. Your capital source, capital floor and daily target are kept. The four dials the weekly calibration tunes for each stock are left to it.">
        <div className="gdn-presets" role="radiogroup" aria-label="Preset">
          {Object.entries(g.presets).map(([k, p]) => (
            <button key={k} type="button" role="radio" aria-checked={s.preset === k} className="gdn-preset" disabled={busy} onClick={() => save({ preset: k }, "limits", `Preset: ${p.label}.`)}>
              <b>{p.label}</b>
              <span>{p.note}</span>
            </button>
          ))}
        </div>
      </Group>

      <Group title="Every trade" note="An order that would break one of these is refused in Live and let through with a warning in Paper. An order that only closes or reduces a position is never refused." onSave={() => saveFigures("limits", limits, LIMIT_FIELDS)} busy={busy} dirty={dirty.limits}>
        <div className="gdn-form">
          {groupFields("trade").map((f) => (
            <Num key={f.k} f={f} value={text(limits[f.k])} range={g.ranges.limits[f.k]} onChange={tl(f.k)} disabled={busy} />
          ))}
          <label className="gdn-field">
            <span>Capital the percentages are of</span>
            <select value={limits.capitalSource || "margin"} disabled={busy} onChange={(e) => tl("capitalSource")(e.target.value)}>
              <option value="margin">Zerodha's morning margin</option>
              <option value="fixed">A fixed figure</option>
            </select>
            <small>the available margin, read once each morning</small>
          </label>
          {limits.capitalSource === "fixed" && <Num f={{ k: "capitalFixed", label: "Fixed capital", unit: "₹", step: 1000 }} value={text(limits.capitalFixed)} range={g.ranges.limits.capitalFixed} onChange={tl("capitalFixed")} disabled={busy} />}
          <label className="gdn-check">
            <input type="checkbox" checked={Boolean(limits.checkMargin)} disabled={busy} onChange={(e) => tl("checkMargin")(e.target.checked)} /> Refuse an order Zerodha has no margin for
          </label>
        </div>
      </Group>

      <Group title="The day" note="Day P&L is realised plus unrealised, after brokerage, STT, exchange charges, SEBI fees, GST and stamp duty, counting what closing everything now would cost. The floor only rises." onSave={() => saveFigures("limits", limits, LIMIT_FIELDS)} busy={busy} dirty={dirty.limits}>
        <div className="gdn-form">
          {groupFields("day").map((f) => (
            <Num key={f.k} f={f} value={text(limits[f.k])} range={g.ranges.limits[f.k]} onChange={tl(f.k)} disabled={busy} />
          ))}
          <label className="gdn-field">
            <span>When the daily target is hit</span>
            <select value={limits.targetAction || "tighten"} disabled={busy} onChange={(e) => tl("targetAction")(e.target.value)}>
              <option value="tighten">Tighten every trail</option>
              <option value="stop">Close all, stop the day</option>
            </select>
            <small>only when a target is set · tightening lets trading carry on</small>
          </label>
        </div>
      </Group>

      <Group title="The week, the month and the capital floor" note="When a longer limit is hit new entries are refused until the period ends. Below the capital floor they stay refused until the owner resets it by hand." onSave={() => saveFigures("limits", limits, LIMIT_FIELDS)} busy={busy} dirty={dirty.limits}>
        <div className="gdn-form">
          {groupFields("long").map((f) => (
            <Num key={f.k} f={f} value={text(limits[f.k])} range={g.ranges.limits[f.k]} onChange={tl(f.k)} disabled={busy} />
          ))}
        </div>
      </Group>

      <Group title="The trail's dials" note="The distance is never a fixed number: it is the stock's own noise band at this moment, times these dials. They apply to every stock that has no accepted calibration and no override of its own." onSave={() => saveFigures("trail", trail, TRAIL_FIELDS)} busy={busy} dirty={dirty.trail}>
        <div className="gdn-form">
          {TRAIL_FIELDS.map((f) => (
            <Num key={f.k} f={f} value={text(trail[f.k])} range={g.ranges.trail[f.k]} onChange={tt(f.k)} disabled={busy} />
          ))}
        </div>
      </Group>

      <Group
        title="Overrides per segment"
        note="A Zerodha position carries no strategy label, so an override is set per segment here and per stock below. An empty box means the general figure is used."
        onSave={() => save({ segments: Object.fromEntries(SEGMENT_ORDER.map((k) => [k, fromForm(segs[k] || {})])) }, "segs")}
        busy={busy}
        dirty={dirty.segs}
      >
        <div className="gdn-scroll">
          <table className="gdn-over">
            <thead>
              <tr>
                <th>Segment</th>
                {OVERRIDE_FIELDS.map((f) => (
                  <th key={f.k}>{f.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {SEGMENT_ORDER.map((k) => (
                <tr key={k}>
                  <td data-label="Segment">
                    <b>{g.segments[k]}</b>
                  </td>
                  {OVERRIDE_FIELDS.map((f) => (
                    <td key={f.k} data-label={f.label}>
                      <input
                        type="number"
                        inputMode="decimal"
                        step={f.step}
                        aria-label={`${g.segments[k]}: ${f.label}`}
                        placeholder="general"
                        value={text((segs[k] || {})[f.k])}
                        disabled={busy}
                        onChange={(e) => {
                          const v = e.target.value;
                          setSegs((x) => ({ ...x, [k]: { ...(x[k] || {}), [f.k]: v } }));
                          setDirty((d) => ({ ...d, segs: true }));
                        }}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Group>

      <Group title="Overrides per stock" note="For one stock or contract: its own risk per trade and band multiplier. These win over the calibration and the segment.">
        {symbols.length > 0 && (
          <ul className="gdn-syms">
            {symbols.map(([k, o]) => (
              <li key={k}>
                <span>
                  <b>{k}</b>{" "}
                  {Object.entries(o)
                    .map(([n, v]) => `${(OVERRIDE_FIELDS.find((f) => f.k === n) || { label: n }).label} ${v}`)
                    .join(" · ")}
                </span>
                <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={busy} onClick={() => save({ symbols: { [k]: {} } }, "sym", `${k}: override removed.`)}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="gdn-form gdn-form--add">
          <label className="gdn-field">
            <span>Stock or contract</span>
            <input value={sym.symbol} disabled={busy} autoComplete="off" onChange={(e) => setSym((x) => ({ ...x, symbol: e.target.value.toUpperCase() }))} />
            <small>as Zerodha writes it, for example SBIN</small>
          </label>
          <Num f={OVERRIDE_FIELDS[0]} value={sym.riskPerTradePct} range={g.ranges.limits.riskPerTradePct} onChange={(v) => setSym((x) => ({ ...x, riskPerTradePct: v }))} disabled={busy} />
          <Num f={OVERRIDE_FIELDS[1]} value={sym.mult} range={g.ranges.trail.mult} onChange={(v) => setSym((x) => ({ ...x, mult: v }))} disabled={busy} />
          <button
            type="button"
            className="adm-btn adm-btn--solid adm-btn--sm"
            disabled={busy || !sym.symbol.trim() || (sym.riskPerTradePct === "" && sym.mult === "")}
            onClick={async () => {
              const name = sym.symbol.trim();
              await save({ symbols: { [name]: fromForm({ riskPerTradePct: sym.riskPerTradePct, mult: sym.mult }) } }, "sym", `${name}: override saved.`);
              setSym({ symbol: "", riskPerTradePct: "", mult: "" });
            }}
          >
            Add override
          </button>
        </div>
      </Group>

      <Group title="The engine's own timings" note={`Zerodha's limits as checked on ${g.health.rulesAsOf}: ${g.health.limits.zerodhaPerSecond} order requests a second, ${g.health.limits.perMinute} a minute, ${g.health.limits.perDay.toLocaleString("en-IN")} a day, ${g.health.limits.modsPerOrder} changes to one order. The engine keeps under all of them with one limiter for every order, and near a limit only exits go out.`} onSave={() => saveFigures("engine", engine, ENGINE_FIELDS)} busy={busy} dirty={dirty.engine}>
        <div className="gdn-form">
          {ENGINE_FIELDS.map((f) => (
            <Num key={f.k} f={f} value={text(engine[f.k])} range={g.ranges.engine[f.k]} onChange={te(f.k)} disabled={busy} />
          ))}
          <label className="gdn-field">
            <span>A position larger than the risk limit allows</span>
            <select value={engine.oversize || "reduce"} disabled={busy} onChange={(e) => te("oversize")(e.target.value)}>
              <option value="reduce">Cut it down to size</option>
              <option value="alert">Only warn me</option>
            </select>
            <small>Live only · the stop is never tightened into the noise</small>
          </label>
        </div>
      </Group>

      <Group title="Alerts and shadow models" note="Alerts always show on this card. Telegram and email use the channels already set up on /vdesk.">
        <div className="gdn-form">
          {[
            ["telegram", "Also send alerts to Telegram"],
            ["email", "Also send alerts by email"],
          ].map(([k, label]) => (
            <label key={k} className="gdn-check">
              <input type="checkbox" checked={Boolean(s.alerts[k])} disabled={busy} onChange={(e) => save({ alerts: { [k]: e.target.checked } }, "alerts")} /> {label}
            </label>
          ))}
          <label className="gdn-check">
            <input type="checkbox" checked={Boolean(s.shadow.on)} disabled={busy} onChange={(e) => save({ shadow: { on: e.target.checked } }, "shadow")} /> Run the tighter and the wider trail in shadow beside the one in use
          </label>
          <label className="gdn-check">
            <input type="checkbox" checked={Boolean(s.shadow.autoPromote)} disabled={busy} onChange={(e) => save({ shadow: { autoPromote: e.target.checked } }, "shadow")} /> Let a shadow model take over once it is proven
          </label>
        </div>
      </Group>
    </div>
  );
}

// The small pieces every part of the Kundali page is made of, and the dasha (worked out for today; every period opens).
import React, { useMemo, useState } from "react";
import { antardashas, hindiDate, planetName, pratyantars, progress, runningOn, todayYmd } from "./jyotish";

export function Rows({ rows }) {
  return (
    <dl className="kd-dl">
      {(rows || []).map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A reading may be one paragraph or several. */
export const paras = (x) => (Array.isArray(x) ? x.filter(Boolean) : x ? [x] : []);
export const isoOf = (ymd) => `${ymd[0]}-${String(ymd[1]).padStart(2, "0")}-${String(ymd[2]).padStart(2, "0")}`;

/** "Read more": a fold that opens by itself when the page is printed (see the page's beforeprint handler). */
export function Fold({ label = "विस्तार से पढ़ें", children }) {
  return (
    <details className="kd-fold">
      <summary>{label}</summary>
      <div className="kd-fold__body">{children}</div>
    </details>
  );
}

export function Section({ id, title, lead, children }) {
  return (
    <section className="kd-sec" id={`kd-${id}`} aria-labelledby={`kd-${id}-h`}>
      <header className="kd-sec__head">
        <h2 id={`kd-${id}-h`}>{title}</h2>
        {lead && <p>{lead}</p>}
      </header>
      {children}
    </section>
  );
}

/* ------------------------------------------------------------------ दशा */
function Period({ label, row, day, strong }) {
  if (!row) return null;
  const pct = Math.round(progress(row, day) * 100);
  return (
    <div className={`kd-now__p${strong ? " is-strong" : ""}`}>
      <span className="kd-now__k">{label}</span>
      <b>{planetName(row.lord)}</b>
      <small>
        {hindiDate(row.from)} – {hindiDate(row.to)}
      </small>
      <span className="kd-bar" role="img" aria-label={`${pct}% बीत चुका`}>
        <i style={{ width: `${pct}%` }} />
      </span>
    </div>
  );
}

export function Dasha({ dasha, brief = false }) {
  const day = useMemo(() => todayYmd(), []);
  const on = useMemo(() => runningOn(dasha, day), [dasha, day]);
  const [open, setOpen] = useState(null); // the mahadasha whose antardashas are shown (its lord), else the running one
  const [openAd, setOpenAd] = useState(null);
  if (!on.list.length) return null;
  const md = on.list.find((r) => r.lord === open) || on.maha || on.list[0];
  const ads = antardashas(md);
  const ad = ads.find((r) => r.lord === openAd) || (md === on.maha ? on.antar : null);
  const pds = pratyantars(ad);
  const det = dasha.detail && dasha.detail[md.lord]; // the fuller reading of this mahadasha and its antardashas, when written
  const isNow = (row, running) => Boolean(running && row.lord === running.lord && row.from.join() === running.from.join());
  const birthYear = dasha.birth[0];
  const now = on.maha && (
    <div className="kd-now" aria-label="आज की दशा">
      <Period label="महादशा" row={on.maha} day={day} strong />
      <Period label="अंतर्दशा" row={on.antar} day={day} />
      <Period label="प्रत्यंतर" row={on.praty} day={day} />
    </div>
  );
  if (brief) return now || null;
  return (
    <>
      {now}
      <div className="kd-dasha">
        <div className="kd-card">
          <h3>महादशाएँ</h3>
          <ul className="kd-md">
            {on.list.map((r) => (
              <li key={r.lord} className={`${isNow(r, on.maha) ? "is-now" : ""}${r === md ? " is-open" : ""}`}>
                <button type="button" onClick={() => {
                    setOpen(r.lord);
                    setOpenAd(null);
                  }} aria-pressed={r === md}>
                  <b>{planetName(r.lord)}</b>
                  <span>
                    {r.atBirth ? "जन्म" : hindiDate(r.from)} – {hindiDate(r.to)}
                  </span>
                  <small>
                    {r.atBirth ? `जन्म पर शेष ${dasha.balance[0]} वर्ष ${dasha.balance[1]} माह ${dasha.balance[2]} दिन` : `${r.years} वर्ष`} · आयु {Math.max(0, r.from[0] - birthYear)}–{r.to[0] - birthYear}
                    {isNow(r, on.maha) ? " · अभी" : ""}
                  </small>
                </button>
              </li>
            ))}
          </ul>
        </div>
        <div className="kd-card">
          <h3>
            {planetName(md.lord)} महादशा की अंतर्दशाएँ
          </h3>
          {dasha.notes && dasha.notes[md.lord] && <p className="kd-note">{dasha.notes[md.lord]}</p>}
          <ul className="kd-ad">
            {ads.map((r) => (
              <li key={r.lord} className={`${isNow(r, on.antar) && md === on.maha ? "is-now" : ""}${ad && r.lord === ad.lord ? " is-open" : ""}`}>
                <button type="button" onClick={() => setOpenAd(r.lord)} aria-pressed={Boolean(ad && r.lord === ad.lord)}>
                  <b>
                    {planetName(md.lord)}–{planetName(r.lord)}
                  </b>
                  <span>
                    {hindiDate(r.from)} – {hindiDate(r.to)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
        <div className="kd-card">
          <h3>{ad ? `${planetName(md.lord)}–${planetName(ad.lord)} के प्रत्यंतर` : "प्रत्यंतर"}</h3>
          {!ad && <p className="kd-note">किसी अंतर्दशा को चुनें — उसके नौ प्रत्यंतर यहाँ दिखेंगे।</p>}
          <ul className="kd-ad kd-ad--pd">
            {pds.map((r) => (
              <li key={r.lord} className={isNow(r, on.praty) && ad === on.antar ? "is-now" : ""}>
                <span>
                  <b>{planetName(r.lord)}</b>
                  <span>
                    {hindiDate(r.from)} – {hindiDate(r.to)}
                  </span>
                </span>
                {dasha.pd && dasha.pd[r.lord] && <small className="kd-ad__say">{dasha.pd[r.lord]}</small>}
              </li>
            ))}
          </ul>
        </div>
      </div>
      {det && (
        <div className="kd-card kd-prose kd-dasha-read">
          <h3>{planetName(md.lord)} महादशा का फल</h3>
          {paras(det.md).map((t) => (
            <p key={t}>{t}</p>
          ))}
          {det.ad && ads.some((r) => det.ad[r.lord]) && (
            <>
              <h4>अंतर्दशाओं का फल</h4>
              <ol className="kd-adread">
                {ads
                  .filter((r) => det.ad[r.lord])
                  .map((r) => (
                    <li key={r.lord} className={`${isNow(r, on.antar) && md === on.maha ? "is-now" : ""}${ad && r.lord === ad.lord ? " is-open" : ""}`}>
                      <b>
                        {planetName(md.lord)}–{planetName(r.lord)}
                      </b>
                      <small>
                        {hindiDate(r.from)} – {hindiDate(r.to)}
                        {isNow(r, on.antar) && md === on.maha ? " · अभी चल रही है" : ""}
                      </small>
                      <p>{det.ad[r.lord]}</p>
                    </li>
                  ))}
              </ol>
            </>
          )}
        </div>
      )}
    </>
  );
}

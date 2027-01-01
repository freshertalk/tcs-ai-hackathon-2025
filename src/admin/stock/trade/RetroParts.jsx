// The Journal's Retrospective in three (1 Jan 2027): each day's best moments against what you booked, the day against your own history (the
// Coach) and the register of costly habits ("Don't repeat"). The last two stood under Trade Analysis, a page away from what they teach.
import React, { useEffect, useState } from "react";
import { api } from "../../api";
import { DateField } from "../../DatePicker";
import { exchangeDay } from "../../clock/exchangeClock";
import { CoachView } from "../analysis/LabExtras";
import { Learnings } from "../analysis/Snapshots";
import { usePageTab } from "../../ux/PageKit";
import RetroDays from "../../home/RetroDays";
import Retrospective from "./Retrospective";

const PARTS = [
  { id: "days", label: "Day by day", tip: "Each day's best moments against what you booked, with the times." },
  { id: "timing", label: "Exit timing", tip: "What an earlier or later exit would have kept, over any period: month, year or financial year, and ready to print." },
  { id: "coach", label: "Coach", tip: "One day against your own history: what to prevent and what to keep." },
  { id: "repeat", label: "Don't repeat", tip: "The register of costly habits: how often, what each cost, the rule to follow, and your own status on each." },
];
const IDS = PARTS.map((p) => p.id);

/** The newest day with a report; the last day NSE was open when there is none yet. */
function Coach() {
  const [date, setDate] = useState("");
  const today = exchangeDay();
  useEffect(() => {
    let on = true;
    api("/api/admin/analysis/days")
      .then((d) => on && setDate((d && d.days && d.days[0] && d.days[0].date) || today))
      .catch(() => on && setDate(today));
    return () => {
      on = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!date) return null;
  return (
    <div className="ta">
      <div className="lab-bar">
        <DateField value={date} max={today} onChange={(v) => v && setDate(v)} label="Day" />
      </div>
      <CoachView key={date} date={date} />
    </div>
  );
}

export default function RetroParts({ onOpenDay }) {
  const [part, setPart] = usePageTab("retro", IDS);
  return (
    <>
      <nav className="wk-tabs jr-retro" role="tablist" aria-label="Retrospective">
        {PARTS.map((p) => (
          <button key={p.id} type="button" role="tab" aria-selected={part === p.id} onClick={() => setPart(p.id)} data-tip={p.tip}>
            {p.label}
          </button>
        ))}
      </nav>
      {part === "timing" ? (
        <RetroDays />
      ) : part === "coach" ? (
        <Coach />
      ) : part === "repeat" ? (
        <div className="ta">
          <Learnings onOpenDay={onOpenDay} />
        </div>
      ) : (
        <Retrospective />
      )}
    </>
  );
}

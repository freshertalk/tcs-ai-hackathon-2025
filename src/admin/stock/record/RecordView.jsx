// Record: how far to rely on what this desk says (1 Jan 2027). The records stood on four pages (the home, Research, the Advisor, Now), each
// with a part of the answer. Here they are all: every caller in one table, the engines' bench, what the forecasts have learned, the Advisor's.
import React from "react";
import { PageBar, PageHead, usePageTab } from "../../ux/PageKit";
import useRead from "../../useRead";
import TrustBoard, { TRUST_URL } from "../../home/TrustBoard";
import BenchPanel from "../../home/BenchPanel";
import { HorizonBoard } from "../analyzer/HorizonCard";
import { AheadBoard } from "../analyzer/AheadCard";
import { EvidenceBoard } from "../analyzer/EvidenceCard";
import { AdvisorRecord } from "../advisor/Advisor";
import Accuracy from "./Accuracy";
import "./record.css";

const PARTS = [
  { id: "all", label: "Every call", tip: "Every part of this desk that says buy, sell, up or down, with what its calls have been worth after charges." },
  { id: "engines", label: "Engines", tip: "Every trading engine replayed on stored bars after costs, every forecaster's kept calls, the levels and the day's range." },
  { id: "forecasts", label: "Forecasts", tip: "What the 15-minute forecaster, the early calls and the evidence desk have learned, and their measured records." },
  { id: "advisor", label: "Advisor", tip: "Whether the method works on your stocks, and how each kind of call has ended so far." },
  { id: "health", label: "Health and accuracy", tip: "Is it getting better or worse: results by session, time of day, market and sector, the forecasts beside no change, the evening's learning, the models in use and the server." },
];
const IDS = PARTS.map((p) => p.id);

export default function RecordView() {
  const [part, setPart] = usePageTab("record", IDS);
  const { data } = useRead(TRUST_URL, { every: 30 * 60000, topics: ["daypicks"] });
  const t = data && data.trust;
  return (
    <div className="rec">
      <PageHead
        title="Record"
        text="How far to rely on what this desk says. Every call, list and forecast is written down when it is made and scored afterwards, after charges. A part is called proven only when its record could hardly be luck; until then treat it as an opinion. A measured past, not a promise."
      />
      <PageBar
        kpis={[
          { label: "Proven", value: t ? `${t.proven} of ${t.of}` : null, tone: t && t.proven > 0 ? "up" : "", tip: "The parts of this desk whose calls made money after charges on enough sessions that luck is a poor explanation." },
        ]}
        tabs={PARTS}
        tab={part}
        onTab={setPart}
        ariaLabel="The records at a glance"
        tabsLabel="Records"
      />
      {part === "all" && <TrustBoard />}
      {part === "engines" && (
        <div className="an-card">
          <BenchPanel />
        </div>
      )}
      {part === "forecasts" && (
        <>
          <details className="rs-ai rs-hzboard" open>
            <summary>15-minute forecaster — what it has learned and how it has done</summary>
            <HorizonBoard />
          </details>
          <details className="rs-ai rs-hzboard">
            <summary>Early calls (reversal, carry-on, momentum) — what they have learned and how they have done</summary>
            <AheadBoard />
          </details>
          <details className="rs-ai rs-hzboard">
            <summary>Evidence desk (40 techniques, order book, open interest, the world) — what each has measured</summary>
            <EvidenceBoard />
          </details>
        </>
      )}
      {part === "advisor" && <AdvisorRecord />}
      {part === "health" && <Accuracy />}
    </div>
  );
}

// How far to rely on it, in one word (31 Dec 2026): the same three words, in the same dress, wherever the desk lists a stock, a call or an
// engine. The word is the server's (server/market/standing.js), read from the record of such calls after charges; nothing is judged here.
import React from "react";

const WORDS = {
  proven: ["Proven", "is-up", "Such calls have made money after charges, over at least 20 sessions and clear of chance."],
  "not proven": ["Not proven", "", "Such calls have not yet shown a profit after charges that is clear of chance: watch, or take it on paper."],
  losing: ["Losing", "is-down", "Such calls have lost money after charges over at least 20 sessions: watch only."],
};

export const proofOf = (stand) => (stand ? stand.proof || (stand.act ? "proven" : "not proven") : "");

/** @param proof "proven" | "not proven" | "losing"; anything else draws nothing   @param tip the record itself, where it is known; "" where the line round it says it */
export default function Trust({ proof, tip }) {
  const w = WORDS[proof];
  if (!w) return null;
  return (
    <span className={`trust ${w[1]}`} data-tip={tip === "" ? undefined : tip || w[2]}>
      {w[0]}
    </span>
  );
}

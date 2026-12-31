"use strict";
// Stock groups for the "pick from" dropdowns (8 Dec 2026, the owner: "provide a dropdown … NIFTY 50, NIFTY 100, NIFTY 200,
// NIFTY 500, NIFTY IT, NIFTY Banks etc. … the 10 stocks must be picked from that stock group"). The members are NSE's own index
// lists (market/indexlist.js: read from NSE weekly, a bundled copy until then). Pure: no network here.

const ORDER = ["nifty50", "nifty100", "nifty200", "nifty500", "niftynext50", "niftymidcap100", "niftymidcap150", "niftysmallcap100", "niftysmallcap250", "niftymidcapselect"];
const SECTOR_GROUP = "Sectoral indices";
// derivative-eligible indices that are one sector all the same (no "three from one sector" cap inside them)
const ONE_SECTOR = new Set(["niftybank", "niftyfinance"]);

/** Is this group one sector (so a per-sector cap makes no sense inside it)? */
function oneSector(/** @type {Shape} */ g) {
  return Boolean(g && (g.group === SECTOR_GROUP || ONE_SECTOR.has(g.id)));
}

/**
 * The groups on offer: broad indices first (NSE's order of size), then the sector indices by name. Groups with fewer than
 * five known members are left out. @param indexList market.indexList (catalog(), list(id)) Returns [{ id, name, group, symbols }]
 */
/** @param {IndexList} [indexList] */
function groupsOf(indexList) {
  if (!indexList || typeof indexList.catalog !== "function") return [];
  /** @type {{ id: string, name: string, group: string }[]} */ let cat = [];
  try {
    cat = indexList.catalog() || [];
  } catch (_) {
    cat = [];
  }
  /** @type {Shape[]} */ const out = [];
  for (const c of cat) {
    let symbols = [];
    try {
      symbols = (indexList.list(c.id) || []).map((/** @type {string} */ s) => String(s || "").toUpperCase()).filter(Boolean);
    } catch (_) {
      symbols = [];
    }
    if (symbols.length >= 5) out.push({ id: c.id, name: c.name, group: c.group, symbols });
  }
  const rank = (/** @type {Shape} */ g) => {
    const i = ORDER.indexOf(g.id);
    return i >= 0 ? i : g.group === SECTOR_GROUP ? 200 : 100;
  };
  return out.sort((/** @type {Shape} */ a, /** @type {Shape} */ b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

/** A group id as the pages may send it: letters and digits only, or "". */
function cleanGroup(/** @type {string} */ x) {
  const s = String(x || "").toLowerCase();
  return /^[a-z0-9]{2,40}$/.test(s) ? s : "";
}

module.exports = { groupsOf, oneSector, cleanGroup };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./indexlist").IndexList>} IndexList */
/** @typedef {{ id: string, name: string, group: string, symbols: string[] }} Shape */

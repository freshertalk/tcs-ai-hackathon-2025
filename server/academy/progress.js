"use strict";
// What one learner has done: chapters read, bookmarks, notes, quiz results, and a revision deck. One record per person in the
// collection "academy_progress"; nothing here asks an AI.
//
// REVISION is spaced repetition in boxes (Leitner): a question missed, a card not known or a scenario only half answered comes into
// box 0 and is due at once; each time it is answered well it moves up a box and comes back later (1, 3, 7, then 21 days). Answered
// well from the last box, it leaves the deck. Missed again, it goes back to box 0.

const crypto = require("node:crypto");

const COLLECTION = "academy_progress";
const DAYS = [0, 1, 3, 7, 21];
const MAX_NOTES = 600;
const MAX_NOTE = 4000;
const MAX_BOOKMARKS = 600;
const MAX_REVIEW = 1500;
const KEEP_ATTEMPTS = 12;
const DAY = 86400000;

const fail = (/** @type {string} */ message, /** @type {number} */ status = 400, /** @type {string} */ code = "invalid") => Object.assign(new Error(message), { status, code });
const hash = (/** @type {string} */ s) => crypto.createHash("sha256").update(String(s)).digest("hex").slice(0, 12);
const userId = (/** @type {string} */ email) => `u_${hash(String(email || "").trim().toLowerCase())}`;
const copy = (/** @type {Shape} */ v) => JSON.parse(JSON.stringify(v));

const empty = (/** @type {string} */ email) => ({ id: userId(email), read: {}, bookmarks: {}, notes: {}, quiz: {}, review: {}, answers: {}, last: null });

class Progress {
  constructor(/** @type {{ docs: FileDocs, now?: () => number, onChange?: ((name: string) => unknown) | null }} */ { docs, now = () => Date.now(), onChange = null }) {
    this.docs = docs;
    this.now = now;
    this.onChange = onChange;
    this._map = null;
  }

  _load() {
    if (!this._map) this._map = new Map(this.docs.items(COLLECTION).map((r) => [r.id, r]));
    return this._map;
  }

  /** A copy of one person's record. */
  get(/** @type {string} */ email) {
    const r = this._load().get(userId(email));
    return { ...empty(email), ...(r ? copy(r) : {}) };
  }

  _change(/** @type {string} */ email, /** @type {(r: Shape) => void} */ fn) {
    const rec = this.get(email);
    fn(rec);
    this.docs.putItems(COLLECTION, [rec]);
    this._load().set(rec.id, rec);
    if (this.onChange) this.onChange();
    return rec;
  }

  _iso() {
    return new Date(this.now()).toISOString();
  }

  visit(/** @type {string} */ email, /** @type {unknown} */ chapter) {
    return this._change(email, (r) => {
      r.last = { chapter, at: this._iso() };
    });
  }

  markRead(/** @type {string} */ email, /** @type {string} */ chapter, /** @type {boolean} */ on) {
    return this._change(email, (r) => {
      if (on) r.read[chapter] = this._iso();
      else delete r.read[chapter];
    });
  }

  bookmark(/** @type {string} */ email, /** @type {string} */ ref, /** @type {string} */ title, /** @type {boolean} */ on) {
    return this._change(email, (r) => {
      if (!on) delete r.bookmarks[ref];
      else {
        if (!r.bookmarks[ref] && Object.keys(r.bookmarks).length >= MAX_BOOKMARKS) throw fail("There is no room for more bookmarks. Remove some first.", 409, "full");
        r.bookmarks[ref] = { title: String(title || ref).slice(0, 200), at: this._iso() };
      }
    });
  }

  note(/** @type {string} */ email, /** @type {string} */ ref, /** @type {string} */ title, /** @type {string} */ text) {
    const t = String(text || "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim();
    if (t.length > MAX_NOTE) throw fail(`A note can be ${MAX_NOTE} characters at most.`);
    return this._change(email, (r) => {
      if (!t) delete r.notes[ref];
      else {
        if (!r.notes[ref] && Object.keys(r.notes).length >= MAX_NOTES) throw fail("There is no room for more notes. Remove some first.", 409, "full");
        r.notes[ref] = { title: String(title || ref).slice(0, 200), text: t, at: this._iso() };
      }
    });
  }

  /** One answer's effect on the revision deck. `good` false puts the item in (or back to box 0). */
  _deck(/** @type {Shape} */ rec, /** @type {string} */ key, /** @type {boolean} */ good, /** @type {{ kind: string, ref: string, chapter: string }} */ meta) {
    const item = rec.review[key];
    if (!item) {
      if (good) return;
      if (Object.keys(rec.review).length >= MAX_REVIEW) {
        // make room: drop the item that is furthest along
        const best = Object.entries(rec.review).sort((a, b) => b[1].box - a[1].box)[0];
        if (best) delete rec.review[best[0]];
      }
      rec.review[key] = { ...meta, box: 0, due: this._iso(), wrong: 1, right: 0, last: this._iso() };
      return;
    }
    item.last = this._iso();
    if (good) {
      item.right += 1;
      item.box += 1;
      if (item.box >= DAYS.length) delete rec.review[key];
      else item.due = new Date(this.now() + DAYS[item.box] * DAY).toISOString();
    } else {
      item.wrong += 1;
      item.box = 0;
      item.due = this._iso();
    }
  }

  /** The tally that finds weak chapters. */
  _tally(/** @type {Shape} */ rec, /** @type {string} */ chapter, /** @type {boolean} */ good) {
    if (!chapter) return;
    const t = rec.answers[chapter] || { right: 0, wrong: 0, recent: [] };
    t[good ? "right" : "wrong"] += 1;
    t.recent = [...(t.recent || []), good ? 1 : 0].slice(-12);
    rec.answers[chapter] = t;
  }

  /** @param marked - [{ key, good, chapter, kind, ref }] one per question, already graded by the service */
  quiz(/** @type {string} */ email, /** @type {string} */ quizId, /** @type {MarkedRow[]} */ marked) {
    const score = marked.filter((m) => m.good).length;
    return this._change(email, (r) => {
      r.quiz[quizId] = [{ at: this._iso(), score, total: marked.length }, ...(r.quiz[quizId] || [])].slice(0, KEEP_ATTEMPTS);
      for (const m of marked) {
        this._tally(r, m.chapter, m.good);
        this._deck(r, m.key, m.good, { kind: m.kind, ref: m.ref, chapter: m.chapter });
      }
    });
  }

  /** A self-marked answer (knowledge check, scenario, flashcard) or a revision answer. rating: "got" | "partly" | "missed" */
  mark(/** @type {string} */ email, /** @type {{ key: string, rating: string, chapter?: string, kind: string, ref: string }} */ { key, rating, chapter = "", kind, ref }) {
    if (!["got", "partly", "missed"].includes(rating)) throw fail("Say whether you got it.");
    return this._change(email, (r) => {
      const good = rating === "got";
      this._tally(r, chapter, good);
      this._deck(r, key, good, { kind, ref, chapter });
    });
  }

  due(/** @type {Shape} */ rec) {
    const now = this.now();
    return Object.entries(rec.review)
      .filter(([, v]) => Date.parse(v.due) <= now)
      .sort((a, b) => a[1].box - b[1].box || (a[1].due < b[1].due ? -1 : 1))
      .map(([key, v]) => ({ key, ...v }));
  }

  /** Chapters answered often enough to judge, and answered badly lately: under 70% of the last answers. Worst first. */
  weak(/** @type {Shape} */ rec) {
    return Object.entries(rec.answers)
      .map(([chapter, t]) => {
        const recent = t.recent || [];
        return { chapter, asked: t.right + t.wrong, recent: recent.length, score: recent.length ? Math.round((recent.reduce((/** @type {number} */ a, /** @type {number} */ b) => a + b, 0) / recent.length) * 100) : null };
      })
      .filter((x) => x.recent >= 2 && x.score < 70)
      .sort((a, b) => a.score - b.score || b.asked - a.asked);
  }
}

module.exports = { Progress, COLLECTION, DAYS, hash, userId, MAX_NOTE };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("../docs").FileDocs>} FileDocs */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof empty>>["notes"]>} EmptyNotes */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof copy>>["notes"]>} CopyNotes */
/** @typedef {{ id: string, read: CopyRead | EmptyRead, bookmarks: CopyBookmarks | EmptyBookmarks, notes: CopyNotes | EmptyNotes, quiz: CopyQuiz | EmptyQuiz, review: CopyReview | EmptyReview, answers: CopyAnswers | EmptyAnswers, last: number | null }} Shape */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof copy>>["read"]>} CopyRead */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof empty>>["read"]> & { m1c1?: string }} EmptyRead */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof copy>>["bookmarks"]>} CopyBookmarks */
/** @typedef {NonNullable<NonNullable<NonNullable<ReturnType<typeof copy>>["bookmarks"]>["m1c2"]> & { text: string }} CopyBookmarksM1c2 */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof empty>>["bookmarks"]> & { m1c2?: CopyBookmarksM1c2 }} EmptyBookmarks */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof copy>>["quiz"]>} CopyQuiz */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof empty>>["quiz"]> & { m1?: { at: string, score: number, total: number }[] }} EmptyQuiz */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof copy>>["review"]>} CopyReview */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof empty>>["review"]>} EmptyReview */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof copy>>["answers"]>} CopyAnswers */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof empty>>["answers"]> & { m1c1?: { right: number, wrong: number, recent: number[] }, m1c2?: { right: number, wrong: number, recent: number[] }, m1c3?: { right: number, wrong: number, recent: number[] }, m1c4?: { right: number, wrong: number, recent: number[] }, m1c5?: { right: number, wrong: number, recent: number[] }, m1c6?: { right: number, wrong: number, recent: number[] }, m1c7?: { right: number, wrong: number, recent: number[] }, m1c8?: { right: number, wrong: number, recent: number[] } }} EmptyAnswers */
/** @typedef {{ key: string, good: boolean, chapter: string, kind: string, ref: string }} MarkedRow */
/** @typedef {NonNullable<NonNullable<NonNullable<ReturnType<typeof copy>>["quiz"]>["m1"]>[number]} CopyQuizM1Row */

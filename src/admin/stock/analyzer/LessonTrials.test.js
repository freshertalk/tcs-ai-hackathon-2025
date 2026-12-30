import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LessonTrials } from "./LessonTrials";

const html = (t) => renderToStaticMarkup(<LessonTrials t={t} />);
const none = { rule: "The rule.", trying: [], waiting: [], dropped: [], older: 0 };

test("the page says which lessons are being tried, how their plans did, and which were dropped and why", () => {
  expect(html(null)).toBe("");
  expect(html(none)).toContain("No lessons yet. The rule.");
  const h = html({
    ...none,
    trying: [{ text: "Wait for a pullback.", since: Date.parse("2026-12-30T10:00:00+05:30"), with: { n: 3, avgR: 0.4 }, without: { n: 24, avgR: -0.1 } }],
    waiting: [{ text: "Another." }],
    dropped: [{ text: "Chase it.", why: "Not better: 20 plans with it averaged -0.50R, 40 without it +0.30R." }],
    older: 2,
  });
  expect(h).toContain("Being tried");
  expect(h).toContain("3 plans · +0.40R");
  expect(h).toContain("24 plans · -0.10R");
  expect(h).toContain("1 waiting to be tried");
  expect(h).toContain("1 dropped");
  expect(h).toContain("Not better: 20 plans with it");
  expect(h).toContain("2 older lessons in the file are kept as a record and no longer sent.");
});

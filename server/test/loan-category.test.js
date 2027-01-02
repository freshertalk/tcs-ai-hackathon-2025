"use strict";
// Who lent a loan and what it is for (server/loan-category.js), and the owner's own choice staying. Made-up loans.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { FileDocs } = require("../docs");
const { Loans, LoanError } = require("../loans");
const { CATEGORIES, sortOf } = require("../loan-category");

const AT = Date.parse("2026-11-28T10:00:00+05:30");
const of = (/** @type {string} */ name, extra = {}) => sortOf({ type: "bank", name, kind: "other", ...extra });
const make = () => new Loans(/** @type {any} */ ({ docs: new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-sort-"))), now: () => AT, log: { error() {} } }));
const terms = (extra = {}) => (/** @type {any} */ ({ name: "HDFC Bank personal loan", kind: "other", openingDate: "2026-08-20", totalAmount: 500000, rate: 9, emiAmount: 12000, firstEmiDate: "2026-09-05", ...extra }));
const first = (/** @type {InstanceType<typeof Loans>} */ loans) => /** @type {any} */ (loans.view().loans[0]);

test("the lender's name says bank, NBFC or credit card, and the words say what it is for", () => {
  /** @type {[string, string, string][]} */ const cases = [
    ["HDFC Bank personal loan", "bank", "personal"],
    ["SBI home loan", "bank", "home"],
    ["Axis car loan", "bank", "car"],
    ["Bajaj Finserv personal loan", "nbfc", "personal"],
    ["Tata Capital", "nbfc", "other"],
    ["PNB Housing Finance", "nbfc", "home"],
    ["PNB Housing personal loan", "nbfc", "personal"],
    ["Muthoot gold loan", "nbfc", "gold"],
    ["L&T Finance two wheeler", "nbfc", "car"],
    ["HDB Financial Services", "nbfc", "other"],
    ["Home Credit", "nbfc", "other"],
    ["Madeup Fincorp", "nbfc", "other"],
    ["ICICI credit card", "card", "card"],
    ["SBI Card EMI", "card", "card"],
    ["Bajaj Finserv RBL credit card", "card", "card"],
  ];
  for (const [name, category, kind] of cases) assert.deepEqual([of(name).category, of(name).kind], [category, kind], name);
});

test("what no rule knows is left to check, never guessed; a purpose is not a lender", () => {
  for (const name of ["Loan 2", "Car loan", "Car finance", "Working capital", "Asha"]) assert.equal(of(name).category, "other", name);
  assert.match(of("Loan 2").why, /Choose the category/);
});

test("cash from a person, or a family loan, is from friends and relatives whatever its name", () => {
  assert.equal(sortOf({ type: "cash", name: "Asha Bank Colony", kind: "" }).category, "people");
  assert.equal(of("Asha", { kind: "family" }).category, "people");
});

test("the papers speak when the name does not; a bank statement only says where the EMI is paid from", () => {
  assert.equal(of("Loan 2", { documents: [{ name: "scan.pdf", values: { lender: { value: "Bajaj Finance Ltd" } } }] }).category, "nbfc");
  assert.equal(of("Loan 2", { documents: [{ name: "axis-loan-agreement.pdf" }] }).category, "bank");
  assert.equal(of("Loan 2", { documents: [{ name: "axis account statement.pdf" }] }).category, "other");
});

test("the type typed before stays; only “home”, where the form stood by itself, gives way to the name", () => {
  assert.equal(of("SBI gold", { kind: "car" }).kind, "car");
  assert.equal(of("SBI personal loan", { kind: "home" }).kind, "personal");
  assert.equal(of("SBI", { kind: "home" }).kind, "home");
});

test("what the owner chose stays through other changes, goes to History, and can be automatic again", () => {
  const loans = make();
  const id = loans.add(terms(), "me@example.com");
  assert.deepEqual([first(loans).sort.category, first(loans).sort.auto, first(loans).sort.kind], ["bank", true, "personal"]);
  loans.update(id, { category: "nbfc" }, "me@example.com");
  loans.update(id, { kind: "gold" }, "me@example.com");
  loans.update(id, terms({ remarks: "changed", kind: "gold" }), "me@example.com");
  let l = first(loans);
  assert.deepEqual([l.sort.category, l.sort.auto, l.sort.kind, l.sort.kindAuto, l.remarks], ["nbfc", false, "gold", false, "changed"]);
  assert.match(JSON.stringify(loans.view().history), /category NBFC.*|type Gold loan/);
  const before = loans.view().history.length;
  loans.update(id, { category: "nbfc" }, "me@example.com");
  assert.equal(loans.view().history.length, before, "the same choice again is no change");
  loans.update(id, { category: "", kind: "" }, "me@example.com");
  l = first(loans);
  assert.deepEqual([l.sort.category, l.sort.auto, l.sort.kind, l.sort.kindAuto], ["bank", true, "personal", true]);
  assert.throws(() => loans.update(id, { category: "nope" }), LoanError);
  assert.throws(() => loans.update(id, { kind: "nope" }), LoanError);
});

test("choosing a category moves no figure, and the forms can set it too", () => {
  const loans = make();
  const id = loans.add(terms({ category: "nbfc" }), "me@example.com");
  const figures = () => JSON.stringify([loans.view().totals, first(loans).rows, first(loans).summary]);
  const was = figures();
  assert.equal(first(loans).sort.category, "nbfc");
  loans.update(id, { category: "bank", kind: "car" }, "me@example.com");
  assert.equal(figures(), was);
  const cash = loans.add(/** @type {any} */ ({ type: "cash", name: "Asha", openingDate: "2026-10-01", totalAmount: 20000 }), "me@example.com");
  const c = () => /** @type {any} */ (loans.view().loans.find((x) => x.id === cash)).sort;
  assert.equal(c().category, "people");
  loans.update(cash, { category: "bank" }, "me@example.com");
  loans.update(cash, /** @type {any} */ ({ name: "Asha", openingDate: "2026-10-01", totalAmount: 20000, remarks: "x" }), "me@example.com");
  assert.equal(c().category, "bank");
  assert.deepEqual(/** @type {any} */ (loans.view()).categories, CATEGORIES);
});

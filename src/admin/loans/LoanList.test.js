import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import LoanList from "./LoanList";

// made-up loans
const sort = (category, kind, extra = {}) => ({ category, label: "", kind, auto: true, kindAuto: true, why: "Its name says so.", ...extra });
const loan = (id, name, s, extra = {}) => ({ id, type: "bank", name, kind: "other", sort: s, openingDate: "2026-08-20", totalAmount: 500000, rate: 9, emiAmount: 12000, emiDay: 5, method: "principal", remarks: "", documents: [], updatedAt: "2026-11-27T04:30:00.000Z", summary: { outstanding: 400000, interestRemaining: 9000, closed: false, repaidPct: 20, next: { date: "2026-12-05" }, endMonth: "2030-04" }, ...extra });
const data = {
  categories: [{ id: "bank", label: "Bank" }, { id: "nbfc", label: "NBFC" }, { id: "card", label: "Credit card" }, { id: "people", label: "Friends & relatives" }, { id: "other", label: "To check" }],
  kinds: [{ id: "personal", label: "Personal loan" }, { id: "other", label: "Other" }, { id: "family", label: "From family or friends" }],
  loans: [
    loan("a", "HDFC Bank loan", sort("bank", "personal")),
    loan("b", "Loan 2", sort("other", "other", { why: "Choose the category." })),
    loan("c", "Asha", sort("people", ""), { type: "cash", summary: { outstanding: 15000, paidAmount: 5000, closed: false, repaidPct: 25 } }),
    loan("d", "Old loan", sort("bank", "personal"), { summary: { outstanding: 0, interestRemaining: 0, closed: true, repaidPct: 100, next: null, endMonth: null } }),
  ],
};
const show = (fns = {}) => render(<LoanList data={data} onSort={() => {}} onOpen={() => {}} onDocs={() => {}} onUpload={() => {}} onEdit={() => {}} onRemove={() => {}} {...fns} />);

beforeEach(() => window.localStorage.clear());

test("cards stand under who lent them, with what is left, and the last EMI is marked", () => {
  show();
  const bank = screen.getByRole("region", { name: "Bank" });
  expect(bank.textContent).toMatch(/Bank 1 · ₹4,00,000\.00 left/);
  const ends = within(screen.getByRole("article", { name: "HDFC Bank loan" })).getByText("Ends about");
  expect(ends.parentElement.className).toBe("lo-end");
  expect(ends.parentElement.textContent).toMatch(/Apr 2030/);
  expect(screen.getByText("Choose the category.")).toBeTruthy();
});

test("the list has the same loans and actions, and stays chosen", () => {
  const onRemove = jest.fn();
  const view = show({ onRemove });
  fireEvent.click(screen.getByRole("button", { name: "List" }));
  const table = screen.getByRole("table", { name: "Active loans" });
  expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Loan", "Category", "Outstanding", "Interest left", "EMI", "Next EMI", "Ends about", "Repaid", "Actions"]);
  expect(within(table).getByRole("columnheader", { name: "Ends about" }).className).toBe("lo-end");
  expect(within(table).getAllByText("Apr 2030")[0].className).toBe("lo-end");
  fireEvent.click(screen.getByRole("button", { name: "Remove Asha" }));
  expect(onRemove).toHaveBeenCalledWith(data.loans[2]);
  view.unmount();
  show();
  expect(screen.getByRole("table", { name: "Active loans" })).toBeTruthy();
});

test("one category can be looked at alone, and a category or type chosen is sent", () => {
  const onSort = jest.fn();
  show({ onSort });
  fireEvent.click(screen.getByRole("button", { name: "Friends & relatives 1" }));
  expect(screen.getAllByRole("article").filter((x) => !x.closest("details"))).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "All 3" }));
  const pick = screen.getByRole("combobox", { name: "Category of Loan 2" });
  expect(within(pick).getAllByRole("option").map((o) => o.textContent)).toEqual(["To check (auto)", "Bank", "NBFC", "Credit card", "Friends & relatives"]);
  fireEvent.change(pick, { target: { value: "nbfc" } });
  expect(onSort).toHaveBeenLastCalledWith(data.loans[1], { category: "nbfc" });
  fireEvent.change(screen.getByRole("combobox", { name: "Type of HDFC Bank loan" }), { target: { value: "other" } });
  expect(onSort).toHaveBeenLastCalledWith(data.loans[0], { kind: "other" });
});

test("a fully paid loan leaves the active ones and waits below, folded, with the count", () => {
  show();
  const fold = screen.getByText("Closed loans").closest("details");
  expect(fold.open).toBe(false);
  expect(fold.querySelector("summary").textContent).toBe("Closed loans 1");
  expect(screen.getByRole("article", { name: "HDFC Bank loan" }).closest("details")).toBeNull();
  const old = fold.querySelector('article[aria-label="Old loan"]');
  expect(within(old).getByText("Ends about").parentElement.className).toBe("");
  fireEvent.click(screen.getByRole("button", { name: "List" }));
  expect(within(screen.getByRole("table", { name: "Active loans" })).queryByText("Old loan")).toBeNull();
  const table = fold.querySelector('table[aria-label="Closed loans"]');
  expect(within(table).getByText("Old loan")).toBeTruthy();
  expect(within(table).getByText("closed").className).toBe("");
  expect(fold.open).toBe(false);
});

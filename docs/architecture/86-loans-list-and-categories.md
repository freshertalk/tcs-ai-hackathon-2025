# 86. Loans: cards or list, categories, closed loans (2 January 2027)

**Loans tab** (`src/admin/loans/LoanList.jsx`): the same loans as cards or as one table; the choice is kept on the device. Active loans stand under
their category with the count and what is left; a chip shows one category alone. Fully paid loans leave the active ones and wait below in
**Closed loans**, folded at every visit, with their count; a loan unticked again goes back up by itself. The tab's own count is the active loans.
"Ends about" (the last EMI's month) is red, heading and month, while the loan runs.

**Who sorts them:** `server/loan-category.js`, by fixed rules on the loan's own words; no AI, and nothing derived is stored, so a better rule sorts
old loans too. First match wins:

1. what the owner chose (`loan.category`);
2. cash from a person, or the type "family": Friends & relatives;
3. credit-card words: Credit card;
4. a finance or housing-finance company's name: NBFC (before banks, because "PNB Housing" and "Axis Finance" are not banks);
5. a bank's name: Bank; then general words such as "finance" or "fincorp": NBFC;
6. otherwise **To check**, with the reason. Nothing is guessed.

The words are read from the loan's name, then the lender its documents name, then the documents' file names (an account statement is skipped: it names
the bank the EMI is paid from). The type (home, car, gold …) is the one typed; "Other", and "Home" when the name plainly says something else, give way
to the name's own words.

**Changing it:** on the card, in the list or in the form: `PUT /api/admin/loans/:id` with only `{ category }` or `{ kind }`; `""` is automatic again and
brings back the type that stood before. Each change is in History, and moves no figure. The downloads carry the category and the last EMI's month.

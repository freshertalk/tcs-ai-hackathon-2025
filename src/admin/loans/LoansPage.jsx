// The loan book on its own page (29 Nov 2026, the owner: "remove Loans from the navbar and place them in /vdesk along with
// Expenses … a new page in a new tab"). The book itself is Loans.jsx, unchanged; this is only its frame: the same header as
// Expenses, and the wrapper the loan styles and "Hide amounts" already know.
import React, { useEffect } from "react";
import Shell from "../Shell";
import Loans from "./Loans";
import "../stock/terminal/pages.css";

export default function LoansPage() {
  useEffect(() => {
    const before = document.title;
    document.title = "Loans";
    return () => {
      document.title = before;
    };
  }, []);
  return (
    <Shell crumb="Loans" wide>
      <div className="tm-page" data-view="loans">
        <Loans />
      </div>
    </Shell>
  );
}

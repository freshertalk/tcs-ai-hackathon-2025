// The navbar's contact icons (5 Dec 2026): LinkedIn, call, WhatsApp and e-mail, each naming its value.
import React from "react";
import { render, screen } from "@testing-library/react";
import { ContactIcons, NAV_CONTACTS } from "./ContactIcons";

describe("ContactIcons", () => {
  it("shows the owner's four, each naming its value", () => {
    render(<ContactIcons items={NAV_CONTACTS} />);
    expect(screen.getByRole("link", { name: /LinkedIn: linkedin\.com\/in\/vinay-tiwari-sap/ }).getAttribute("href")).toBe("https://www.linkedin.com/in/vinay-tiwari-sap");
    expect(screen.getByRole("link", { name: "Call: +91 7392062233" }).getAttribute("href")).toBe("tel:+917392062233");
    expect(screen.getByRole("link", { name: "WhatsApp: +91 7392062233" }).getAttribute("href")).toBe("https://wa.me/917392062233");
    expect(screen.getByRole("link", { name: "Email: vinay.tiwari.sap@gmail.com" }).getAttribute("href")).toBe("mailto:vinay.tiwari.sap@gmail.com");
  });
  it("writes the values out when asked (the phone menu)", () => {
    render(<ContactIcons items={NAV_CONTACTS} withLabels />);
    expect(screen.getByText("vinay.tiwari.sap@gmail.com")).toBeTruthy();
    expect(screen.getAllByText("+91 7392062233")).toHaveLength(2);
  });
});

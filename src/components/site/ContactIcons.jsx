// src/components/site/ContactIcons.jsx
// The four ways to reach Vinay, as icons for the navbar (5 Dec 2026, the owner: LinkedIn, call, WhatsApp, e-mail,
// each with its own value). Each icon says what it opens when pointed at or focused, and to a screen reader.

import React from "react";
import { PROFILE } from "../../data/profile";

const Svg = ({ children, fill = false }) => (
  <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false" {...(fill ? { fill: "currentColor" } : { fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" })}>
    {children}
  </svg>
);

export const IconLinkedIn = () => (
  <Svg fill>
    <path d="M6.94 8.5H3.56V20h3.38V8.5ZM5.25 3A1.97 1.97 0 1 0 5.25 6.94 1.97 1.97 0 0 0 5.25 3ZM20.44 13.4c0-3.1-1.66-5.15-4.43-5.15-1.6 0-2.62.86-3.06 1.66V8.5H9.7V20h3.38v-6.08c0-1.6.6-2.73 2.03-2.73 1.38 0 1.95 1.07 1.95 2.73V20h3.38v-6.6Z" />
  </Svg>
);
export const IconPhone = () => (
  <Svg>
    <path d="M5.2 3.5h3.1l1.6 4.1-2 1.3a11.2 11.2 0 0 0 5.2 5.2l1.3-2 4.1 1.6v3.1a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 3.2 5.7a2 2 0 0 1 2-2.2Z" />
  </Svg>
);
export const IconWhatsApp = () => (
  <Svg fill>
    <path d="M12.04 2.5a9.42 9.42 0 0 0-8.1 14.22L2.6 21.5l4.9-1.29a9.42 9.42 0 1 0 4.54-17.71Zm0 17.2a7.8 7.8 0 0 1-3.98-1.09l-.28-.17-2.91.76.78-2.83-.19-.29a7.81 7.81 0 1 1 6.58 3.62Zm4.28-5.84c-.23-.12-1.38-.68-1.6-.76-.21-.08-.37-.12-.52.12-.16.23-.6.76-.74.91-.13.16-.27.18-.5.06-.24-.12-.99-.37-1.89-1.17-.7-.62-1.17-1.39-1.31-1.62-.14-.24-.01-.36.1-.48.11-.1.24-.27.36-.4.12-.14.16-.24.24-.4.08-.16.04-.3-.02-.42-.06-.12-.52-1.26-.72-1.72-.19-.45-.38-.39-.52-.4h-.45a.86.86 0 0 0-.62.3c-.21.22-.82.8-.82 1.95s.84 2.27.96 2.42c.12.16 1.65 2.52 4 3.53.56.24 1 .39 1.34.5.56.18 1.08.15 1.48.09.45-.07 1.38-.56 1.58-1.11.2-.55.2-1.02.13-1.11-.06-.1-.21-.16-.45-.28Z" />
  </Svg>
);
export const IconMail = () => (
  <Svg>
    <rect x="3" y="5" width="18" height="14" rx="2.2" />
    <path d="m3.8 6.5 8.2 6.1 8.2-6.1" />
  </Svg>
);

/** Login: a person, and the lock that opens for them. */
export const IconLogin = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="10" cy="7.6" r="3.9" />
    <path d="M3 20.200c0-3.700 3-6.200 7-6.200.7 0 1.400.1 2 .2" />
    <path d="M16.200 16.200v-1.500a1.900 1.900 0 0 1 3.800 0v1.500" />
    <rect x="14.600" y="16.200" width="7" height="5" rx="1.300" fill="currentColor" stroke="none" />
  </svg>
);

/** The navbar's four, with the values the owner gave. */
export const NAV_CONTACTS = [
  { id: "linkedin", label: "LinkedIn", value: "linkedin.com/in/vinay-tiwari-sap", href: PROFILE.linkedin, Icon: IconLinkedIn, ext: true },
  { id: "call", label: "Call", value: "+91 7392062233", href: "tel:+917392062233", Icon: IconPhone },
  { id: "whatsapp", label: "WhatsApp", value: "+91 7392062233", href: PROFILE.whatsapp, Icon: IconWhatsApp, ext: true },
  { id: "email", label: "Email", value: PROFILE.email, href: `mailto:${PROFILE.email}`, Icon: IconMail },
];

export function ContactIcons({ items = NAV_CONTACTS, className = "", withLabels = false }) {
  return (
    <ul className={`cicons ${className}`} aria-label="Contact">
      {items.map(({ id, label, value, href, Icon, ext }) => (
        <li key={id}>
          <a
            className={`cicon cicon--${id}`}
            href={href}
            aria-label={`${label}: ${value}`}
            data-tip={`${label} · ${value}`}
            {...(ext ? { target: "_blank", rel: "noreferrer" } : {})}
          >
            <Icon />
            {withLabels && (
              <span className="cicon__text">
                <b>{label}</b>
                <small>{value}</small>
              </span>
            )}
          </a>
        </li>
      ))}
    </ul>
  );
}

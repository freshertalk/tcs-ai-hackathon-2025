// "ON · change in Controls": how a switch is shown on every page but the one that has it (1 Jan 2027, the owner: "all controls will be
// only one place in /vdesk"). It states, and leads there; it switches nothing. Its look is in ux/ux.css.

import React from "react";
import { CONTROLS_HREF } from "./useControls";

export default function ControlsLink({ on, label = "" }) {
  return (
    <a className={`ctl-link ${on === undefined ? "" : on ? "is-on" : "is-off"}`} href={CONTROLS_HREF} data-tip="Every switch of trading is in one place: Controls, at the top of the home page.">
      {on === undefined ? null : (
        <>
          <i aria-hidden="true" />
          <b>
            {label ? `${label} ` : ""}
            {on ? "ON" : "OFF"}
          </b>
        </>
      )}
      <span>{on === undefined ? label || "Controls" : "Controls"}</span>
    </a>
  );
}

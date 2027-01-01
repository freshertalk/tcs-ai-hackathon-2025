# 71. The soft scroll (1 January 2027)

**Asked by the owner:** scrolling as smooth as on pidilite.com, on the public site and in all of `/vdesk`, with no change of content, images,
design or logic.

## What that site does (read from its own scripts and measured in a browser)

A turn of the wheel does not jump the page: the page follows it and slows to rest. Of 600 px it has gone 55% after 0.5 s, 86% after 1 s and
95% after 1.5 s. Touch is left to the phone. Sections fade in once, half a second each, one shortly after the other.

## What is here

`src/softScroll.js`, no library. `softScroll({ tau, on })` eases the page's **real** position, `glideTo(top)` is the way to a section.

| | tau | after 0.5 s | after 1 s | rests exactly |
| --- | --- | --- | --- | --- |
| pidilite.com | 430 ms | 55% | 86% | after about 2 s |
| public site | 360 ms | 71% | 93% | after about 2 s |
| `/vdesk` | 200 ms | 90% | 99% | after about 1 s |

`/vdesk` is quicker on purpose: a price further down must not be waited for.

- The browser's own: touch, keys, the scrollbar, Ctrl + wheel, sideways turns, a chart that zooms with the wheel, and all of it with "reduce
  motion" or with motion switched off in Customize. Any key or press ends a glide at once.
- A touchpad's small turns (under 50 px) ease with 120 ms, so the page stays close to the fingers.
- The page keeps the wheel while it glides under a resting pointer; a pointer that has moved chooses again what scrolls. A dialog that opens
  ends the glide.
- A list that scrolls by itself glides too, and the page goes on at its end, unless the list or a dialog keeps the wheel.
- **Never heavier:** if the frames of a glide come slower than 24 a second, that visit goes back to the plain scroll. An earlier wheel engine was
  taken out on 28 December 2026 because it dropped frames on a slower computer; this is the guard it lacked.
- Public site: cards side by side arrive 90 ms after one another. The photograph is not touched.

**Left out on purpose:** the header that hides while scrolling down, and pictures that drift against the page. Both change the design.

Checked by `src/softScroll.test.js` and in a real browser with the wheel: steady 17 ms frames.

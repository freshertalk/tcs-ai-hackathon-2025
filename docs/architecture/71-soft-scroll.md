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
| public site | 320 ms | 77% | 95% | after about 2 s |
| `/vdesk` | 240 ms | 86% | 98% | after about 1.3 s |

1 Jan 2027, evening, the owner: "softer, solid aur smoother". Three changes, the rest as before. A notch of the wheel no longer
puts the page at full speed in its first frame: the place it is going to is itself reached over about 30 ms (`ONSET`), so the speed
rises over two or three frames and then falls. The page is put on
whole pixels of the screen (`devicePixelRatio`), so text does not shimmer while it moves. And `glideTo` takes 0.7 to 1.5 s by the
length of the way instead of always one second. The two tau values went from 360 and 200 to 420 and 240; on 2 Jan 2027 the public site's went to 320, so the page does not trail
a turned wheel.

`/vdesk` is quicker on purpose: a price further down must not be waited for.

- The browser's own: touch, keys, the scrollbar, Ctrl + wheel, sideways turns, a chart that zooms with the wheel, and all of it with "reduce
  motion" or with motion switched off in Customize. Any key or press ends a glide at once.
- **A touchpad is the browser's own (2 Jan 2027).** It sends its own coasting, large turns first and then small ones. The large ones were
  taken for a wheel: the page crept 2 to 12 px a frame behind the fingers, then leapt 50 at the first small one ("page is getting stuck").
  A run of turns that holds one under 50 px, or turns of uneven size (a wheel's notches are alike), is now left alone until 250 ms pass without a turn.
- The page keeps the wheel while it glides under a resting pointer; a pointer that has moved chooses again what scrolls. A dialog that opens
  ends the glide.
- A list that scrolls by itself glides too, and the page goes on at its end, unless the list or a dialog keeps the wheel.
- **Never heavier:** if the frames of a glide come slower than 24 a second, that visit goes back to the plain scroll. An earlier wheel engine was
  taken out on 28 December 2026 because it dropped frames on a slower computer; this is the guard it lacked.
- Public site: a block fades up 14 px over 0.6 s the first time it is reached. The photograph is not touched.

**Left out on purpose:** the header that hides while scrolling down, and pictures that drift against the page. Both change the design.

Checked by `src/softScroll.test.js` and in a real browser with the wheel: steady 17 ms frames.

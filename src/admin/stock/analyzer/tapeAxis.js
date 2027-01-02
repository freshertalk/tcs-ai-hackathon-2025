// The session's time axis, for the charts drawn on 1-minute and 5-minute bars.
// Pure arithmetic on "HH:MM" strings and minutes since midnight (India time).

export const OPEN_MIN = 9 * 60 + 15;
export const CLOSE_MIN = 15 * 60 + 30;

export const minOf = (hhmm) => {
  const [h, m] = String(hhmm).split(":").map(Number);
  return h * 60 + m;
};

const label = (min, withMinutes) => {
  const h = Math.floor(min / 60);
  const m = min % 60;
  const h12 = h > 12 ? h - 12 : h;
  return m === 0 && !withMinutes ? String(h12) : `${h12}:${String(m).padStart(2, "0")}`;
};

/**
 * Round times worth a label between `from` and `to`.
 * @returns [{ min, label }]
 */
export function timeLabels(from, to, narrow = false) {
  const span = to - from;
  if (from === OPEN_MIN && to === CLOSE_MIN) {
    const all = [OPEN_MIN, 600, 660, 720, 780, 840, 900, CLOSE_MIN];
    // on a narrow chart "3" would sit on top of "3:30"
    const picked = narrow ? [OPEN_MIN, 660, 780, CLOSE_MIN] : all;
    return picked.map((min) => ({ min, label: label(min, false) }));
  }
  let every = span > 180 ? 60 : span > 90 ? 30 : span > 45 ? 15 : 10;
  if (narrow) every *= 2;
  const out = [];
  for (let min = Math.ceil(from / every) * every; min <= to; min += every) out.push({ min, label: label(min, every < 60) });
  return out;
}

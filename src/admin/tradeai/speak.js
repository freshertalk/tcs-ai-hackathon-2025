// Spoken replies (2 January 2027), with the browser's own voices: no AI and nothing sent anywhere. Off until the person turns them on.

const engine = () => (typeof window !== "undefined" && window.speechSynthesis && typeof window.SpeechSynthesisUtterance === "function" ? window.speechSynthesis : null);
export const canSpeak = () => Boolean(engine());

/** What is read: the sentence without its marks. */
export const plainOf = (md) =>
  String(md || "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s*[#>|-]+\s*/gm, "")
    .replace(/[*_`|]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 900);

/** Reads `text` aloud; `after` runs when it has ended, whatever the way. Devanagari is read by a Hindi voice, the rest by an Indian English one. */
export function speak(text, after = () => {}) {
  const s = engine();
  const words = plainOf(text);
  if (!s || !words) {
    after();
    return;
  }
  s.cancel();
  const u = new window.SpeechSynthesisUtterance(words);
  u.lang = /[\u0900-\u097f]/.test(words) ? "hi-IN" : "en-IN";
  const v = s.getVoices().find((x) => String(x.lang).replace("_", "-") === u.lang);
  if (v) u.voice = v;
  u.onend = after;
  u.onerror = after;
  s.speak(u);
}
export function hush() {
  const s = engine();
  if (s) s.cancel();
}

import { renderToStaticMarkup } from "react-dom/server";
import { whole } from "./whole";

test("a word with a hyphen or a slash is kept in one piece, and the text itself does not change", () => {
  const says = "AI-assisted Fiori/UI5 apps, पले-बढ़े — and rest";
  const html = renderToStaticMarkup(<p>{whole(says)}</p>);
  expect(html.match(/<span class="w">[^<]*<\/span>/g)).toEqual(['<span class="w">AI-assisted</span>', '<span class="w">Fiori/UI5</span>', '<span class="w">पले-बढ़े</span>']);
  expect(html.replace(/<[^>]+>/g, "")).toBe(says);
  expect(whole(undefined)).toBeUndefined();
});

test("a web address may go on after a slash, never inside a word", () => {
  const html = renderToStaticMarkup(<p>{whole("see linkedin.com/in/a-b-c,")}</p>);
  expect(html).toBe('<p>see <span class="w">linkedin.com/</span><wbr/><span class="w">in/</span><wbr/><span class="w">a-b-c,</span></p>');
});

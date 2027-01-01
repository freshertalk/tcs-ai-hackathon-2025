import { act, fireEvent, render, screen } from "@testing-library/react";
import { Checked, Field } from "./ui";

const form = (children, onSubmit = jest.fn((e) => e.preventDefault())) => {
  render(
    <form onSubmit={onSubmit}>
      {children}
      <button>Save it</button>
    </form>
  );
  return onSubmit;
};
// jsdom does not check a form before sending it, as every browser does: the same check is asked for here
const send = () => {
  let ok;
  act(() => {
    ok = document.querySelector("form").reportValidity();
  });
  if (ok) fireEvent.click(screen.getByText("Save it"));
};
const words = () => [...document.querySelectorAll(".adm-wrong")].map((x) => x.textContent);

test("a wrong entry is named under its field when you leave it, tied to the field, and goes once it is right", () => {
  form(
    <Field label="Email" id="a" hint="Where the mail goes.">
      <input id="a" type="email" required />
    </Field>
  );
  const f = screen.getByLabelText("Email");
  fireEvent.input(f, { target: { value: "ravi@" } });
  expect(words()).toEqual([]); // nothing while you type
  fireEvent.focusOut(f);
  expect(words()).toEqual(["Write the full address, like name@example.com."]);
  expect(f.getAttribute("aria-invalid")).toBe("true");
  const by = f.getAttribute("aria-describedby").split(" ").map((i) => document.getElementById(i).textContent);
  expect(by).toEqual(["Where the mail goes.", "Write the full address, like name@example.com."]);
  fireEvent.input(f, { target: { value: "ravi@example.com" } });
  expect(words()).toEqual([]);
  expect(f.hasAttribute("aria-invalid")).toBe(false);
});

test("an empty field is named only when the form is sent; the form stays and the first wrong field gets the cursor", () => {
  const sent = form(
    <>
      <Checked as="label">
        Name <input required />
      </Checked>
      <Field label="Port" id="p">
        <input id="p" type="number" min="1" max="65535" required />
      </Field>
    </>
  );
  const name = screen.getByLabelText(/Name/);
  fireEvent.focusOut(name);
  expect(words()).toEqual([]);
  fireEvent.input(screen.getByLabelText("Port"), { target: { value: "99999" } });
  send();
  expect(words()).toEqual(["Fill this in.", "From 1 to 65535."]);
  expect(document.activeElement).toBe(name);
  expect(sent).not.toHaveBeenCalled();
  fireEvent.input(name, { target: { value: "x" } });
  fireEvent.input(screen.getByLabelText("Port"), { target: { value: "587" } });
  send();
  expect(sent).toHaveBeenCalledTimes(1);
});

test("while a press is under way no words come in and move the button; they come when it is let go", () => {
  jest.useFakeTimers();
  form(
    <Field label="Email" id="b">
      <input id="b" type="email" />
    </Field>
  );
  const f = screen.getByLabelText("Email");
  fireEvent.input(f, { target: { value: "x" } });
  fireEvent.pointerDown(screen.getByText("Save it"));
  fireEvent.focusOut(f);
  expect(words()).toEqual([]);
  fireEvent.pointerUp(document.body);
  act(() => jest.runAllTimers());
  expect(words()).toHaveLength(1);
  jest.useRealTimers();
});

test("a wrong field inside a folded part opens the fold", () => {
  form(
    <details>
      <summary>More</summary>
      <Field label="Host" id="h">
        <input id="h" required />
      </Field>
    </details>
  );
  send();
  expect(document.querySelector("details").open).toBe(true);
});

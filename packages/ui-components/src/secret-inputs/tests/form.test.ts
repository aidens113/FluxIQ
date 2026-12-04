// The form that gives a run its secret inputs again: masked fields labelled by their input, one press that sends them
// once, and nothing of what was typed left anywhere after it.

import assert from "node:assert/strict";
import { test } from "vitest";
import { fake, withFakeDocument, type FakeElement } from "../../testing/index.ts";
import { createSecretInputsForm, type SecretInputsAnswer } from "../index.ts";

const SECRET = "hunter22-secret";
const NEEDED = [{ name: "password", takes: "text" }, { name: "rows", takes: "json" }] as const;

function mounted(answer: () => Promise<SecretInputsAnswer> | SecretInputsAnswer = () => ({ ok: true })) {
  const sent: Array<Record<string, unknown>> = [];
  const form = createSecretInputsForm({ send: async (inputs) => (sent.push(structuredClone(inputs)), await answer()) });
  form.show(NEEDED, "Carry on");
  return { form, sent, root: fake(form.element) };
}

const fields = (root: FakeElement): FakeElement[] => root.byClass("secret-input");
const press = (root: FakeElement): void => root.byClass("secret-inputs-send")[0]!.dispatch("click");
const said = (root: FakeElement): string => root.byClass("secret-inputs-said")[0]!.textContent;
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Everything the DOM holds: text, every attribute, and every property a page could read back. */
function held(root: FakeElement): string {
  return JSON.stringify([root, ...root.descendants()].map((element) => [element.tagName, element.id, element.className, element.value, element.placeholder, element.title, [...element.attributes], element.dataset, element.style, element.textContent]));
}

test("asks for exactly what is needed, in password fields labelled with the input's name", async () => {
  await withFakeDocument(() => {
    const { root } = mounted();
    assert.equal(root.hidden, false);
    assert.deepEqual(root.byClass("secret-input-label").map((label) => label.textContent), ["password", "rows"]);
    assert.deepEqual(fields(root).map((field) => [field.tagName, field.getAttribute("type"), field.getAttribute("autocomplete"), field.getAttribute("spellcheck")]), [["INPUT", "password", "off", "false"], ["INPUT", "password", "off", "false"]]);
    assert.deepEqual(root.byClass("secret-input-label").map((label) => label.getAttribute("for")), fields(root).map((field) => field.id));
    assert.equal(root.byClass("secret-input-hint").length, 1, "only JSON is explained");
    assert.equal(root.byClass("secret-inputs-send")[0]!.textContent, "Carry on");
    const nothing = createSecretInputsForm({ send: async () => ({ ok: true }) });
    nothing.show(undefined, "Carry on");
    assert.equal(fake(nothing.element).hidden, true);
  });
});

test("one press sends the typed inputs once and empties the fields before the answer comes", async () => {
  await withFakeDocument(async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const { root, sent } = mounted(async () => (await gate, { ok: true }));
    fields(root)[0]!.value = SECRET;
    fields(root)[1]!.value = `[{"user":"ann","password":"${SECRET}"}]`;
    press(root);
    press(root);
    assert.deepEqual(sent, [{ password: SECRET, rows: [{ user: "ann", password: SECRET }] }]);
    assert.ok(!held(root).includes(SECRET), "nothing is left while it is sent");
    assert.equal(fields(root).every((field) => field.disabled), true);
    release();
    await settle();
    assert.equal(said(root), "Carrying on.");
    assert.equal(fields(root).every((field) => !field.disabled && field.value === ""), true);
    assert.ok(!held(root).includes(SECRET));
  });
});

test("a refusal says what is wrong and leaves the fields empty; a throw never says what was thrown", async () => {
  await withFakeDocument(async () => {
    const refused = mounted(() => ({ ok: false, sentence: 'Give the input "rows" as it was when this run started. Only its secret values may differ.' }));
    fields(refused.root)[0]!.value = SECRET;
    fields(refused.root)[1]!.value = `"${SECRET}"`;
    press(refused.root);
    await settle();
    assert.match(said(refused.root), /as it was when this run started/u);
    assert.equal(refused.root.byClass("secret-inputs-said")[0]!.getAttribute("role"), "alert");
    assert.equal(fields(refused.root).every((field) => field.value === ""), true);
    const broke = mounted(() => { throw new Error(`lost ${SECRET}`); });
    fields(broke.root)[0]!.value = SECRET;
    fields(broke.root)[1]!.value = "1";
    press(broke.root);
    await settle();
    assert.equal(said(broke.root), "Something went wrong. Try again.");
    assert.ok(!held(broke.root).includes(SECRET));
  });
});

test("an empty field or JSON that does not read sends nothing, and its words never quote what was typed", async () => {
  await withFakeDocument(async () => {
    const { root, sent } = mounted();
    press(root);
    assert.equal(said(root), "Fill in password first.");
    fields(root)[0]!.value = SECRET;
    fields(root)[1]!.value = `{"password": ${SECRET}}`;
    press(root);
    await settle();
    assert.match(said(root), /^What is in rows is not JSON\./u);
    assert.deepEqual(sent, []);
    assert.ok(![...root.byClass("secret-inputs-said"), ...root.byClass("secret-input-label"), ...root.byClass("secret-input-hint")].some((element) => element.textContent.includes(SECRET)));
  });
});

test("text is sent exactly as typed, and Enter sends as the button does", async () => {
  await withFakeDocument(async () => {
    const { root, sent } = mounted();
    fields(root)[0]!.value = `  ${SECRET} `;
    fields(root)[1]!.value = "{}";
    fields(root)[0]!.dispatch("keydown", { key: "Enter" });
    await settle();
    assert.deepEqual(sent, [{ password: `  ${SECRET} `, rows: {} }]);
  });
});

test("a secret of several lines keeps its line breaks, masked, and is forgotten like any other", async () => {
  await withFakeDocument(async () => {
    const { root, sent } = mounted();
    let prevented = false;
    const key = `-----BEGIN-----\n${SECRET}\n-----END-----\n`;
    fields(root)[0]!.dispatch("paste", { clipboardData: { getData: () => key.replaceAll("\n", "\r\n") }, preventDefault: () => { prevented = true; } });
    assert.equal(prevented, true);
    const lines = root.byClass("secret-input-lines")[0]!;
    assert.equal(lines.tagName, "TEXTAREA");
    fields(root)[1]!.value = "1";
    press(root);
    assert.deepEqual(sent, [{ password: key, rows: 1 }]);
    assert.equal(lines.value, "");
    assert.equal(root.byClass("secret-input-lines").length, 0, "back to one line");
    assert.ok(!held(root).includes(SECRET));
    // One line, with the break a copy often ends with, stays in the field.
    prevented = false;
    fields(root)[0]!.dispatch("paste", { clipboardData: { getData: () => `${SECRET}\n` }, preventDefault: () => { prevented = true; } });
    assert.equal(prevented, false);
    await settle();
  });
});

test("asking for the same keeps what is typed; asking for something else, for nothing, or clearing forgets it", async () => {
  await withFakeDocument(() => {
    const { form, root } = mounted();
    const first = fields(root)[0]!;
    first.value = SECRET;
    form.show([...NEEDED], "Add $0.25 and carry on");
    assert.equal(fields(root)[0], first);
    assert.equal(first.value, SECRET);
    assert.equal(root.byClass("secret-inputs-send")[0]!.textContent, "Add $0.25 and carry on");
    form.clear();
    assert.equal(first.value, "");
    first.value = SECRET;
    form.show([{ name: "password", takes: "text" }], "Carry on");
    assert.equal(first.value, "", "the field taken away holds nothing");
    fields(root)[0]!.value = SECRET;
    const gone = fields(root)[0]!;
    form.show(undefined, "Carry on");
    assert.equal(gone.value, "");
    assert.equal(root.hidden, true);
    assert.ok(!held(root).includes(SECRET));
  });
});

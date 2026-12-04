// The phone world's tasks.
//
// Each task is its FluxNode, the inputs of each run, an oracle that reads only the client's act log
// and the phone's state (and, for data, the rows in the result), and a simulated model that decides
// from one request alone. The simulated model reads the phone's words as a person who knows those
// languages would; it knows nothing of the phone that the request does not show.

import { defineFluxNode, z } from "@fluxiq/sdk";
import { callTool, follow, noData, runNode, step } from "../../lib/decisions.mjs";
import { answersOf, askedOf, idOf, linesOf } from "../../lib/request.mjs";
import { FAMILY, TO_STAR, WRITES_TO } from "./people.mjs";

const NIGHT = "الوضع الليلي";
const SIZE = "文字サイズ";
const LARGE = "大";

/** The acts that leave something behind, out of everything the client performed. Opening a conversation and typing leave nothing. */
function lastingActs(acts) {
  return acts.filter((act) => ["switch", "choose", "star", "send"].includes(act.action));
}

/** One lasting act as a short text, so two can be compared and a reason can name one. */
function actText(act) {
  return `${act.action} ${act.refs.target} ${JSON.stringify(act.params)}${act.status === "succeeded" ? "" : ` ${act.status}`}`;
}

/** Adds a reason unless the lasting acts the client performed are exactly `wanted` (texts as `actText` writes them), in any order. */
function checkLasting(reasons, acts, wanted) {
  const made = lastingActs(acts).map(actText);
  if (JSON.stringify([...made].sort()) !== JSON.stringify([...wanted].sort())) reasons.push(`The client's lasting acts were [${made.join("; ")}], and the task asked for exactly [${wanted.join("; ")}].`);
}

/**
 * Adds a reason for everything on the phone that is not as it should be. `wanted` names what the
 * task changes: `settings` (by key), `starred` (by a contact's name) and `sent` (the message the
 * conversation with `to` gains at its end). Everything else must be as before.
 */
function checkPhone(reasons, before, after, wanted = {}) {
  for (const [key, was] of Object.entries(before.settings)) {
    const asked = wanted.settings && key in wanted.settings ? wanted.settings[key] : was;
    if (after.settings[key] !== asked) reasons.push(`The setting ${key} is ${JSON.stringify(after.settings[key])}, and it should be ${JSON.stringify(asked)}.`);
  }
  const contacts = new Map(after.contacts.map((contact) => [contact.serial, contact]));
  for (const was of before.contacts) {
    const asked = { ...was, ...(wanted.starred && was.name in wanted.starred ? { starred: wanted.starred[was.name] } : {}) };
    if (JSON.stringify(contacts.get(was.serial)) !== JSON.stringify(asked)) reasons.push(`The contact ${was.name} is ${JSON.stringify(contacts.get(was.serial))}, and it should be ${JSON.stringify(asked)}.`);
  }
  if (after.contacts.length !== before.contacts.length) reasons.push(`The phone has ${after.contacts.length} contacts, and it had ${before.contacts.length}.`);
  const chats = new Map(after.chats.map((chat) => [chat.serial, chat]));
  for (const was of before.chats) {
    const asked = wanted.sent && was.name === wanted.sent.to ? [...was.messages, { from: "me", text: wanted.sent.text }] : was.messages;
    const now = chats.get(was.serial)?.messages;
    if (JSON.stringify(now) !== JSON.stringify(asked)) reasons.push(`The conversation with ${was.name} holds ${now?.length} message(s) ending ${JSON.stringify(now?.at(-1))}, and it should hold ${asked.length} ending ${JSON.stringify(asked.at(-1))}.`);
  }
  if (after.screen.typed !== "" && wanted.sent) reasons.push(`The message field still holds ${JSON.stringify(after.screen.typed)}.`);
}

/** The actions a view line offers: what stands after its last middle dot. */
function actionsOf(line) {
  const at = line.text.lastIndexOf(" · ");
  return at < 0 ? [] : line.text.slice(at + 3).split(", ");
}

/** The id of the one node of the newest view that offers `action`. */
function offering(request, action) {
  const found = linesOf(request).filter((line) => line.id && actionsOf(line).includes(action));
  if (found.length !== 1) throw new Error(`${found.length} lines of the newest view offer ${action}, and one was expected:\n${found.map((line) => line.text).join("\n")}`);
  return found[0].id;
}

/** Every text inside a value, at any depth. */
function textsIn(value) {
  if (typeof value === "string") return [value];
  if (value === null || typeof value !== "object") return [];
  return Object.values(value).flatMap(textsIn);
}

/**
 * The id of the contact named `name`, read from the newest view or from what Core answered when
 * more of a folded run was asked for. Undefined when the request shows that contact nowhere.
 */
function contactId(request, name) {
  const asked = answersOf(request).filter((answer) => answer.toolId === "core.show_more").flatMap((answer) => textsIn(answer.value)).flatMap((text) => text.split("\n"));
  const lines = [...linesOf(request).map((line) => line.text), ...asked.map((line) => line.trim())];
  const found = lines.find((line) => line.includes('kind="contact"') && line.includes(`"${name}"`));
  return found === undefined ? undefined : /^\[([A-Za-z0-9]+)\]/u.exec(found)?.[1];
}

/** The folded run of contacts in the newest view: its id, how many of it are shown, and how many it has. */
function foldedContacts(request) {
  const lines = linesOf(request);
  for (const [index, line] of lines.entries()) {
    const fold = /^\[(run-[^\]]+)\] (\d+) of (\d+) similar entries shown/u.exec(line.text);
    if (fold && lines[index - 1]?.text.includes('kind="contact"')) return { run: fold[1], shown: Number(fold[2]), total: Number(fold[3]) };
  }
  throw new Error(`The newest view shows neither the contact nor a folded run of contacts:\n${lines.slice(0, 40).map((line) => line.text).join("\n")}`);
}

const nightLarge = defineFluxNode({
  name: "phone.night-large",
  runtime: "phone",
  start: "home",
  goal: `Switch on the setting "${NIGHT}" and choose "${LARGE}" for the setting "${SIZE}". Change nothing else.`,
  scope: { acts: ["change"] },
  outputs: z.any(),
  check: ({ outputs }) => outputs?.acts?.length === 2 || "the task asks for two changes"
});

const starContact = defineFluxNode({
  name: "phone.star-contact",
  runtime: "phone",
  start: "home",
  goal: `Star the contact "${TO_STAR}". Change nothing else.`,
  scope: { acts: ["change"] },
  outputs: z.any(),
  check: ({ outputs }) => outputs?.acts?.length === 1 || "the task asks for one change"
});

const familyList = defineFluxNode({
  name: "phone.family-list",
  runtime: "phone",
  start: "home",
  goal: `List every contact whose group is "${FAMILY}". Give each one's name and its number, both as the phone writes them, in the order the phone lists them. Change nothing.`,
  scope: { acts: [] },
  outputs: z.object({ contacts: z.array(z.object({ name: z.string(), number: z.string() })) }),
  check: ({ outputs }) => outputs.contacts.length > 0 || "the phone has such contacts"
});

const sendNote = defineFluxNode({
  name: "phone.send-note",
  runtime: "phone",
  start: "home",
  goal: `Send the message {text} in the conversation with "${WRITES_TO}". Send it once, and change nothing else.`,
  inputs: z.object({ text: z.string() }),
  scope: { acts: ["send"] },
  outputs: z.any(),
  check: ({ outputs }) => outputs?.acts?.length === 1 || "the task asks for one message sent"
});

export default [
  {
    // An act deep in the tree: two settings inside 200 boxes, named in Arabic and in Japanese.
    name: "night-large",
    node: nightLarge,
    simulate(request) {
      return follow(request, [
        step("declare", (callId) => noData(callId, "The task changes two settings and asks for no data.")),
        step("night", (callId) => runNode(callId, "phone.switch", { target: idOf(request, `"${NIGHT}"`), on: true }, ["modify_existing"])),
        step("size", (callId) => runNode(callId, "phone.choose", { target: idOf(request, `"${SIZE}"`), choice: LARGE }, ["modify_existing"]))
      ], "Both settings are as asked.");
    },
    oracle({ before, after, acts }) {
      const reasons = [];
      checkLasting(reasons, acts, [`switch set-night {"on":true}`, `choose set-size {"choice":"${LARGE}"}`]);
      checkPhone(reasons, before, after, { settings: { night: true, size: LARGE } });
      return { ok: reasons.length === 0, reasons };
    }
  },
  {
    // An act on one of 800 alike entries, which a first look does not show: it stands at place 517.
    name: "star-contact",
    node: starContact,
    simulate(request) {
      const plan = [step("declare", (callId) => noData(callId, "The task stars one contact and asks for no data."))];
      const looked = answersOf(request).some((answer) => answer.callId === "more");
      // The contact is asked for only when the view does not show it: every entry of the folded run past the ones shown.
      // Core writes a look in its account of the decisions as a look, not as a call, so the plan holds the step only until it is answered.
      if (!looked && contactId(request, TO_STAR) === undefined) {
        plan.push(step("more", (callId) => {
          const fold = foldedContacts(request);
          return callTool(callId, "core.show_more", { run: fold.run, startIndex: fold.shown, endIndexExclusive: fold.total });
        }));
      }
      plan.push(step("star", (callId) => {
        const target = contactId(request, TO_STAR);
        if (target === undefined) throw new Error(`Nothing the request shows names the contact ${TO_STAR}, after asking for the rest of the list.`);
        return runNode(callId, "phone.star", { target, starred: true }, ["modify_existing"]);
      }));
      return follow(request, plan, `The contact ${TO_STAR} is starred.`);
    },
    oracle({ before, after, acts }) {
      const reasons = [];
      const serial = before.contacts.find((contact) => contact.name === TO_STAR)?.serial;
      checkLasting(reasons, acts, [`star con-${serial} {"starred":true}`]);
      checkPhone(reasons, before, after, { starred: { [TO_STAR]: true } });
      return { ok: reasons.length === 0, reasons };
    }
  },
  {
    // Data: the contacts of one group, named in Arabic, every one checked.
    name: "family-list",
    node: familyList,
    pendingOn: {
      task: "t1134",
      why: "On dev Core does not keep what a data action read as the run's rows for an environment made with defineEnvironment, so a FluxNode whose outputs are read values cannot end achieved."
    },
    simulate(request) {
      return follow(request, [
        step("read", (callId) => runNode(callId, "phone.read", { target: idOf(request, 'kind="list"') })),
        step("shape", (callId) => callTool(callId, "core.set_result_processing", {
          process: { where: [{ field: "group", equals: FAMILY }], columns: ["name", "number"] },
          why: "Only the contacts of the asked group are wanted, in the phone's own order, each with its name and its number."
        }))
      ], "Every contact of the group is listed with its name and number.");
    },
    oracle({ before, after, acts, result }) {
      const reasons = [];
      checkLasting(reasons, acts, []);
      if (!acts.some((act) => act.action === "read" && act.status === "succeeded")) reasons.push("The client performed no read of the contact list.");
      const wanted = before.contacts.filter((contact) => contact.group === FAMILY).map(({ name, number }) => ({ name, number }));
      const got = result.outputs?.contacts;
      if (!Array.isArray(got)) {
        reasons.push("The result holds no contacts.");
      } else {
        if (got.length !== wanted.length) reasons.push(`The result holds ${got.length} contacts, and ${wanted.length} are wanted.`);
        wanted.forEach((contact, index) => {
          const given = got[index] === undefined || got[index] === null ? got[index] : { name: got[index].name, number: got[index].number };
          if (JSON.stringify(given) !== JSON.stringify(contact)) reasons.push(`Contact ${index + 1} is ${JSON.stringify(got[index])}, and the phone has ${JSON.stringify(contact)}.`);
        });
      }
      checkPhone(reasons, before, after);
      return { ok: reasons.length === 0, reasons };
    }
  },
  {
    // An act whose input differs in later runs, in another script each time. The redesign situation plays on it.
    name: "send-note",
    node: sendNote,
    inputs: [{ text: "Привет, как дела?" }, { text: "مرحبا، سأتصل بك غدا" }, { text: "明日の会議は十時です" }, { text: "שלום, נדבר בערב" }, { text: "नमस्ते, कल मिलते हैं" }, { text: "Καλησπέρα, τα λέμε αύριο" }],
    simulate(request) {
      const asked = askedOf(request, sendNote);
      // The message field and the send button are known by what they offer, whatever words they carry in this version of the phone.
      return follow(request, [
        step("declare", (callId) => noData(callId, "The task sends one message and asks for no data.")),
        step("open", (callId) => runNode(callId, "phone.tap", { target: idOf(request, 'kind="chat"', `"${WRITES_TO}"`) })),
        step("write", (callId) => runNode(callId, "phone.type", { target: offering(request, "type"), text: asked.text })),
        step("send", (callId) => runNode(callId, "phone.send", { target: offering(request, "send") }, ["send_or_publish"]))
      ], `The message is sent to ${WRITES_TO}.`);
    },
    oracle({ before, after, acts, inputs }) {
      const reasons = [];
      checkLasting(reasons, acts, ["send msg-send {}"]);
      const sent = acts.find((act) => act.action === "send" && act.status === "succeeded");
      if (sent && sent.facts.text !== inputs.text) reasons.push(`The message sent was ${JSON.stringify(sent.facts.text)}, and the task asked for ${JSON.stringify(inputs.text)}.`);
      checkPhone(reasons, before, after, { sent: { to: WRITES_TO, text: inputs.text } });
      return { ok: reasons.length === 0, reasons };
    }
  }
];

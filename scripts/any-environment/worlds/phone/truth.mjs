// The phone world's truth: a pretend phone held in memory.
//
// The truth is the settings, the contacts with their stars, the conversations with every message,
// which conversation is open, and what the message field holds. One view shows all of it:
//
//   settings      two settings at the top, and two more inside 200 boxes, one inside the other
//   contacts      one list of 800
//   conversations twelve of them, and the open one with its newest messages
//
// **Version 2 is the same phone after a redesign.** The message field and the send button leave the
// open conversation for a bar of their own at the top of the view, and both get new words. Nothing
// else changes, and the truth is untouched: only what the program looks like.
//
// `ANY_ENVIRONMENT_PHONE_BARE_BOXES=1` makes the 200 boxes show nothing, as layout boxes on a real
// device do, so the model reads the two settings inside them as if they stood at the top.

import { startingChats, startingContacts } from "./people.mjs";

/** How many boxes sit one inside the other around the deep settings. */
export const BOXES = 200;
/** How many of the open conversation's newest messages the view shows. */
const BUBBLES_SHOWN = 12;
const BARE_BOXES = process.env.ANY_ENVIRONMENT_PHONE_BARE_BOXES === "1";

/** The settings: where each is kept, what it is called on the phone, and what it can be. */
export const SETTINGS = [
  { key: "wifi", label: "Wi-Fi", kind: "switch", deep: false },
  { key: "sound", label: "เสียงเรียกเข้า", kind: "choice", choices: ["เงียบ", "สั่น", "ดัง"], deep: false },
  { key: "night", label: "الوضع الليلي", kind: "switch", deep: true },
  { key: "size", label: "文字サイズ", kind: "choice", choices: ["小", "中", "大"], deep: true }
];
const START_SETTINGS = { wifi: true, sound: "สั่น", night: false, size: "中" };

/** The words of the message field and the send button, and where they sit, in each version. */
const COMPOSER = {
  1: { field: "Сообщение", send: "Отправить", fieldSeat: "zone-thread/slot-9", sendSeat: "zone-thread/slot-10" },
  2: { field: "Текст", send: "Готово ➤", fieldSeat: "zone-bar/slot-2", sendSeat: "zone-bar/slot-1" }
};

/** The phone: what `runWorldClient` asks of a world (`capture`, `perform`, `state`, `setVersion`). */
export function makePhone({ saved, version: startsAt = 1 }) {
  const settings = { ...START_SETTINGS, ...saved?.settings };
  const contacts = saved?.contacts ?? startingContacts();
  const chats = saved?.chats ?? startingChats();
  const screen = { open: null, typed: "", ...saved?.screen };
  let version = startsAt;

  function settingNode(setting) {
    return {
      ref: `set-${setting.key}`,
      attributes: { kind: setting.kind, label: setting.label, value: settings[setting.key], ...(setting.choices ? { choices: setting.choices } : {}) },
      actions: [setting.kind === "switch" ? "switch" : "choose"]
    };
  }

  /** The deep settings inside their boxes: box 1 holds box 2, and so on down to the settings. */
  function boxed() {
    let inside = SETTINGS.filter((setting) => setting.deep).map(settingNode);
    for (let box = BOXES; box >= 1; box -= 1) {
      inside = [{ ref: `box-${box}`, attributes: BARE_BOXES ? {} : { kind: "box", label: `層 ${box}` }, children: inside }];
    }
    return inside;
  }

  function composer() {
    const words = COMPOSER[version];
    return [
      { ref: "msg-field", attributes: { kind: "field", label: words.field, seat: words.fieldSeat, value: screen.typed }, actions: screen.open === null ? [] : ["type"] },
      { ref: "msg-send", attributes: { kind: "button", label: words.send, seat: words.sendSeat }, actions: screen.open === null ? [] : ["send"] }
    ];
  }

  function capture() {
    const open = chats.find((chat) => chat.serial === screen.open);
    const bubbles = (open?.messages ?? []).slice(-BUBBLES_SHOWN);
    const from = (open?.messages.length ?? 0) - bubbles.length;
    const thread = {
      ref: "msg-thread",
      attributes: { kind: "thread", label: open ? open.name : "—" },
      children: [
        ...bubbles.map((message, index) => ({ ref: `bubble-${from + index + 1}`, attributes: { kind: "bubble", label: message.text, from: message.from } })),
        ...(version === 1 ? composer() : [])
      ]
    };
    return {
      settled: true,
      nodes: [
        ...(version === 2 ? [{ ref: "msg-bar", attributes: { kind: "bar", label: "⌨" }, children: composer().reverse() }] : []),
        { ref: "sec-settings", attributes: { kind: "section", label: "設定" }, children: [...SETTINGS.filter((setting) => !setting.deep).map(settingNode), ...boxed()] },
        {
          ref: "sec-contacts",
          attributes: { kind: "section", label: "Контакты" },
          children: [{
            ref: "lst-contacts",
            attributes: { kind: "list", label: "Все контакты" },
            actions: ["read"],
            children: contacts.map((contact) => ({ ref: `con-${contact.serial}`, attributes: { kind: "contact", label: contact.name, number: contact.number, group: contact.group, starred: contact.starred }, actions: ["star"] }))
          }]
        },
        {
          ref: "sec-messages",
          attributes: { kind: "section", label: "رسائل" },
          children: [
            ...chats.map((chat) => ({ ref: `chat-${chat.serial}`, attributes: { kind: "chat", label: chat.name, newest: chat.messages.at(-1)?.text ?? "" }, actions: ["tap"] })),
            thread
          ]
        }
      ]
    };
  }

  function settingOf(ref) {
    const setting = SETTINGS.find((each) => `set-${each.key}` === ref);
    if (!setting) throw new Error("That is not a setting.");
    return setting;
  }

  const acts = {
    tap({ target }) {
      const chat = chats.find((each) => `chat-${each.serial}` === target);
      if (!chat) throw new Error("That is not a conversation.");
      if (screen.open !== chat.serial) screen.typed = "";
      screen.open = chat.serial;
      return { facts: { chat: chat.serial, name: chat.name } };
    },
    switch({ target }, { on }) {
      const setting = settingOf(target);
      if (setting.kind !== "switch") throw new Error("That setting is a choice, not a switch.");
      const before = settings[setting.key];
      settings[setting.key] = on;
      return { facts: { setting: setting.key, before, after: on } };
    },
    choose({ target }, { choice }) {
      const setting = settingOf(target);
      if (setting.kind !== "choice") throw new Error("That setting is a switch, not a choice.");
      if (!setting.choices.includes(choice)) throw new Error("That setting has no such choice.");
      const before = settings[setting.key];
      settings[setting.key] = choice;
      return { facts: { setting: setting.key, before, after: choice } };
    },
    star({ target }, { starred }) {
      const contact = contacts.find((each) => `con-${each.serial}` === target);
      if (!contact) throw new Error("That is not a contact.");
      const before = contact.starred;
      contact.starred = starred;
      return { facts: { contact: contact.serial, name: contact.name, before, after: starred } };
    },
    type({ target }, { text }) {
      if (target !== "msg-field") throw new Error("Text can be typed only into the message field.");
      if (screen.open === null) throw new Error("No conversation is open.");
      screen.typed = text;
      return { facts: { chat: screen.open, text } };
    },
    send({ target }) {
      if (target !== "msg-send") throw new Error("Only the send button sends.");
      const chat = chats.find((each) => each.serial === screen.open);
      if (!chat) throw new Error("No conversation is open.");
      if (screen.typed === "") throw new Error("There is nothing to send.");
      const text = screen.typed;
      chat.messages.push({ from: "me", text });
      screen.typed = "";
      return { facts: { chat: chat.serial, name: chat.name, text, messages: chat.messages.length } };
    },
    read({ target }) {
      if (target !== "lst-contacts") throw new Error("Only the contact list can be read.");
      return {
        data: {
          columns: [
            { key: "name", label: "Name", valueType: "string", semanticType: "text", identifies: true },
            { key: "number", label: "Number", valueType: "string", semanticType: "text" },
            { key: "group", label: "Group", valueType: "string", semanticType: "text" },
            { key: "starred", label: "Starred", valueType: "boolean", semanticType: "flag" }
          ],
          rows: contacts.map((contact) => ({ name: contact.name, number: contact.number, group: contact.group, starred: contact.starred })),
          coverage: { complete: true },
          list: { key: "phone.contacts" }
        },
        facts: { rows: contacts.length }
      };
    }
  };

  const truth = () => ({ settings: { ...settings }, contacts: structuredClone(contacts), chats: structuredClone(chats), screen: { ...screen } });
  return {
    capture,
    state: () => ({ ...truth(), version }),
    save: truth,
    setVersion(next) {
      if (!COMPOSER[next]) throw new Error(`The phone has versions 1 and 2, not ${next}.`);
      version = next;
    },
    perform: (action, refs, params) => acts[action](refs, params)
  };
}

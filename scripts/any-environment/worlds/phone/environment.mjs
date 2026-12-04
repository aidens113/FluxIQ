// The phone world's environment: a phone-like program whose words are not English. One view holds
// everything it shows: its settings, 200 boxes deep; its 800 contacts; its conversations.
//
// A control has nothing that names it but what it shows and where it sits, as on a real device
// whose controls carry no id of their own. So a control that is renamed and moved in a newer
// version of the program is, to anything that knew the old one, gone.

import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";

export default defineEnvironment({
  id: "phone",
  runtime: "phone",
  title: "Phone",

  attributes: {
    // What sort of thing this is: a section, a box, a switch, a choice, the list, a contact, a chat, a thread, a bubble, a field, a button.
    kind: { weight: 10, showToModel: true },
    // The words on it, in the language its owner set.
    label: { weight: 60, showToModel: true, modelFormat: "quoted" },
    // Where a control sits on the device. Never shown; it moves when the program is redesigned.
    seat: { weight: 15, compare: "path" },
    // What a switch, a choice or a field holds now. No weight, because it changes.
    value: { showToModel: true },
    choices: { showToModel: true },
    // A contact's number, group and star; a chat's newest message; who a bubble is from.
    number: { showToModel: true },
    group: { showToModel: true },
    starred: { showToModel: true },
    newest: { showToModel: true },
    from: { showToModel: true }
  },

  identity: { idFrom: ["kind", "label"] },

  actions: {
    tap: {
      description: "Tap a conversation to open it.",
      params: z.object({ target: environmentNodeId() })
    },
    switch: {
      description: "Switch a setting on or off.",
      params: z.object({ target: environmentNodeId(), on: z.boolean() }),
      lasting: "change"
    },
    choose: {
      description: "Choose one of a setting's listed choices.",
      params: z.object({ target: environmentNodeId(), choice: z.string().min(1) }),
      lasting: "change"
    },
    star: {
      description: "Star a contact, or take its star off.",
      params: z.object({ target: environmentNodeId(), starred: z.boolean() }),
      lasting: "change"
    },
    type: {
      description: "Type text into the message field of the open conversation, in place of what it holds. Nothing is sent.",
      params: z.object({ target: environmentNodeId(), text: z.string() })
    },
    send: {
      description: "Send what the message field holds to the open conversation.",
      params: z.object({ target: environmentNodeId() }),
      lasting: "send"
    },
    read: {
      description: "Read the contact list: every contact, with its name, number, group and star.",
      params: z.object({ target: environmentNodeId() }),
      returns: "data"
    }
  },

  // A person's own acts on the phone, as its client reports them: each event carries the node the person used.
  recording: {
    "chat.opened": (event) => (event.payload?.node ? { action: "tap", params: { target: event.payload.node } } : null),
    "text.entered": (event) => (event.payload?.node && typeof event.payload.text === "string" ? { action: "type", params: { target: event.payload.node, text: event.payload.text } } : null),
    "message.sent": (event) => (event.payload?.node ? { action: "send", params: { target: event.payload.node } } : null)
  },

  guidance: {
    instructions: "You are using a phone. Its words are in the languages its owner uses, several of them, some written right to left. One view holds its settings, its contacts and its conversations. Settings sit inside boxes inside boxes. A conversation is opened by tapping it; a message is typed into the message field and then sent."
  }
});

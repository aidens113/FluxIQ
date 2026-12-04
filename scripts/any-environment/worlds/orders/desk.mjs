// What the order desk's client and its tasks both know about the desk: its orders as it starts with
// them, and its keyholders. Importing this does nothing.

import { createHash } from "node:crypto";

/** The orders as the desk starts with them, in the desk's own order. Several are alike in everything but their number. */
export const ORDERS = [
  { number: "A-1041", customer: "Ana Lima", item: "Desk lamp", total: 80, status: "paid", kg: 1.8 },
  { number: "A-1047", customer: "Ana Lima", item: "Desk lamp", total: 80, status: "waiting", kg: 1.8 },
  { number: "A-1052", customer: "Bo Chen", item: "Oak shelf", total: 145.5, status: "paid", kg: 12.4 },
  { number: "A-1058", customer: "Bo Chen", item: "Oak shelf", total: 145.5, status: "on hold", kg: 12.4 },
  { number: "A-1063", customer: "Imani Okoro", item: "Wool rug", total: 210, status: "waiting", kg: 6.1 },
  { number: "A-1064", customer: "Imani Okoro", item: "Wool rug", total: 210, status: "waiting", kg: 6.1 },
  { number: "A-1070", customer: "Tomas Riva", item: "Tea set", total: 36.25, status: "paid", kg: 2.2 },
  { number: "A-1071", customer: "Lena Fischer", item: "Reading chair", total: 310, status: "packed", kg: 17.5 }
];

/**
 * The desk's keyholders. The desk knows each by the SHA-256 of a passphrase and never by the
 * passphrase, so nothing the desk keeps or shows can give one away.
 */
export const KEYHOLDERS = [
  { name: "R. Okafor", digest: "8f227b83c515952e431813076778b898a8e316b0613c0338fea399bb0d51500f" },
  { name: "M. Lindqvist", digest: "239097a4c2c41fcb32311c3d42cd43a43982ecb5cb46f972f291b17eacf5ec60" }
];

/** What the act log holds in place of text typed into the passphrase field. */
export const TYPED_WITHHELD = "[typed text: withheld from the act log by the desk]";

export const digestOf = (text) => createHash("sha256").update(text).digest("hex");

/** The keyholder a passphrase is the passphrase of, when it is one. */
export const keyholderOf = (passphrase) => KEYHOLDERS.find((each) => each.digest === digestOf(passphrase));

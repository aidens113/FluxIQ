// Secret screening of one trace event's payload before it is stored (D15).
//
// Every string leaf and every key, at every depth, goes through the screen
// that keeps credentials from a provider (`screenAutomationStudioLlmEvidence`
// with no denied keys: a trace keeps page payloads, since they are what Core
// received) -- which also finds card numbers. A leaf holding a card number and
// nothing else secret keeps its other words, with only the digit run withheld;
// any other hit withholds the whole leaf. A secret-shaped key is renamed, so
// the redaction's path never repeats it.
//
// One exemption (D21): a leaf that is exactly a lower-case hex SHA-256, an
// artifact digest, is not screened for card numbers, since one random digest
// in about 450 holds a digit run that passes Luhn. It still goes through every
// credential shape. The LLM evidence screen keeps no such exemption.
//
// Nothing found: the payload is returned as it came, so a text payload stays
// the exact text received. Anything found: the payload becomes JSON with each
// offending leaf replaced by a marker, and each replacement is declared as a
// `secret` redaction at its JSON pointer. The raw text of such an event is
// never kept.

import { deepFold } from "@fluxiq/contracts/json";
import type { ClientGatewayTracePayloadInput, ClientGatewayTraceRedaction } from "../../../client-gateway/index.ts";
import { automationStudioWithoutCardNumbers, screenAutomationStudioLlmEvidence } from "../../llm/index.ts";

const SECRET_MARKER = "[withheld: secret]";
/** A lower-case hex SHA-256 and nothing else. */
const SHA256_DIGEST = /^[0-9a-f]{64}$/u;
/**
 * What stands in for a card-shaped digit run when a digest is screened: one
 * digit, so a credential shape that needs a digit still sees one, and never a
 * card itself. A digest's digit runs border only letters, so it joins no run.
 */
const DIGEST_CARD_STAND_IN = "0";

type Screened = { payload: ClientGatewayTracePayloadInput; redactions: readonly ClientGatewayTraceRedaction[] };
type Parsed = { ok: true; value: unknown } | { ok: false };

/** The payload to store and the redactions it declares; the payload itself when nothing was found. */
export function screenAutomationStudioGatewayTracePayload(payload: ClientGatewayTracePayloadInput): Screened {
  if (payload.encoding === "none") return { payload, redactions: [] };
  if (payload.encoding === "json") return screenStructured(payload, payload.value);
  if (typeof payload.text !== "string") return { payload, redactions: [] };
  const parsed = parseJson(payload.text);
  return screenStructured(payload, parsed.ok ? parsed.value : payload.text);
}

function screenStructured(payload: ClientGatewayTracePayloadInput, value: unknown): Screened {
  const redactions: ClientGatewayTraceRedaction[] = [];
  const screened = screenValue(value, redactions);
  if (redactions.length === 0) return { payload, redactions };
  return { payload: { encoding: "json", value: screened }, redactions };
}

function parseJson(text: string): Parsed {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    // Unparseable text is screened as one string leaf.
    return { ok: false };
  }
}

/** A value being screened, its JSON pointer, and whether the key it stands under was renamed. */
type At = { value: unknown; path: string; renamed: boolean };

function screenValue(whole: unknown, redactions: ClientGatewayTraceRedaction[]): unknown {
  const ancestors = new Set<object>();
  return deepFold<At, unknown>({ value: whole, path: "", renamed: false }, ({ value, path, renamed }) => {
    if (renamed) redactions.push({ path, reason: "secret" });
    if (typeof value === "string") return { result: screenLeaf(value, path, redactions) };
    // Anything not JSON data, a cycle included, is left for the recorder to refuse as a loss.
    if (value === null || typeof value !== "object" || ancestors.has(value)) return { result: value };
    ancestors.add(value);
    if (Array.isArray(value)) {
      const inner = Array.from(value, (item: unknown, index): At => ({ value: item, path: `${path}/${index}`, renamed: false }));
      return {
        inner,
        close: (items) => {
          ancestors.delete(value);
          return items.some((item, index) => item !== inner[index]!.value) ? items : value;
        }
      };
    }
    const original = Object.entries(value);
    const rename = replacementKeys(original.map(([key]) => key));
    const names = original.map(([key]) => (secretShaped(key) ? rename() : key));
    return {
      inner: original.map(([key, field], place): At => ({ value: field, path: `${path}/${pointerToken(names[place]!)}`, renamed: names[place] !== key })),
      close: (fields) => {
        ancestors.delete(value);
        const changed = original.some(([key, field], place) => names[place] !== key || fields[place] !== field);
        // fromEntries defines own data properties, so a "__proto__" key stays a key.
        return changed ? Object.fromEntries(names.map((name, place) => [name, fields[place]])) : value;
      }
    };
  });
}

function screenLeaf(text: string, path: string, redactions: ClientGatewayTraceRedaction[]): string {
  if (SHA256_DIGEST.test(text)) return screenDigest(text, path, redactions);
  if (!secretShaped(text)) return text;
  redactions.push({ path, reason: "secret" });
  const withoutCards = automationStudioWithoutCardNumbers(text, SECRET_MARKER);
  return withoutCards !== text && !secretShaped(withoutCards) ? withoutCards : SECRET_MARKER;
}

/** A digest leaf: screened by every credential shape, never by the card-number screen. */
function screenDigest(text: string, path: string, redactions: ClientGatewayTraceRedaction[]): string {
  const withoutCards = automationStudioWithoutCardNumbers(text, DIGEST_CARD_STAND_IN);
  if (!secretShaped(withoutCards)) return text;
  redactions.push({ path, reason: "secret" });
  return SECRET_MARKER;
}

function secretShaped(text: string): boolean {
  return screenAutomationStudioLlmEvidence(text, []).secretShaped;
}

/** Names for a record's withheld keys, each the next no other key of it has. */
function replacementKeys(keys: readonly string[]): () => string {
  const taken = new Set(keys);
  let index = -1;
  return () => {
    do index += 1;
    while (taken.has(`[withheld secret key ${index}]`));
    return `[withheld secret key ${index}]`;
  };
}

/** RFC 6901: `~` and `/` escaped in one reference token. */
function pointerToken(key: string): string {
  return key.replaceAll("~", "~0").replaceAll("/", "~1");
}

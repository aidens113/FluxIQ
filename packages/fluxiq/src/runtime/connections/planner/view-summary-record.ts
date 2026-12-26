import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import { extractCurrencies, extractDates, extractRatings } from "../grounding/index.ts";
import type { WorkingMemoryNodeSnapshot, WorkingMemoryState } from "../working-memory/index.ts";
import { normalizeFieldKey, type FieldAliasIndex } from "./constraints.ts";
import { resolveRecordFieldValue } from "./extraction-field-match.ts";

const wordsSet = (text: string): ReadonlySet<string> => new Set(text.split(" "));

const HEADING_TEXT_ATTRS = ["text", "label", "title"] as const;
const PROSE_TEXT_ATTRS = ["text", "label"] as const;
const PROSE_NODE_KINDS = wordsSet("text paragraph p section");
const EXCLUDED_PROSE_ROLES = wordsSet(
  "link button nav nav_item navigation control menuitem menuitemcheckbox menuitemradio option checkbox radio switch textbox combobox searchbox listbox grid table row columnheader rowheader heading"
);
const EXCLUDED_SUBTREE_TOKENS = wordsSet(
  "nav navigation nav_item menu menubar toolbar footer contentinfo breadcrumb breadcrumbs"
);
const EXCLUDED_INTERACTIVE_ROLES = new Set<string>([
  ...EXCLUDED_SUBTREE_TOKENS,
  ...wordsSet("button control menuitem menuitemcheckbox menuitemradio option checkbox radio switch textbox combobox searchbox listbox")
]);
const EXCLUDED_INTERACTIVE_KINDS = new Set<string>([
  ...EXCLUDED_SUBTREE_TOKENS,
  ...wordsSet("button control input select textarea option checkbox radio switch img image svg icon script style")
]);
const EXCLUDED_PROSE_ACTIONS = wordsSet("activate type select read_list");
const BOILERPLATE_PREFIXES = ["skip to", "report a problem"] as const;
const SUMMARY_PROSE_CHARS = 24;
const SUMMARY_PROSE_WORDS = 4;
const METADATA_KEY_PARTS = 4;
const METADATA_KEY_CHARS = 32;
const METADATA_VALUE_CHARS = 160;
const SECTION_HEADING_WORDS = 3;
const SECTION_BODY_CHARS = 240;
const DEFINITION_CHARS = 12;
const DEFINITION_WORDS = 2;
const BYLINE_LINE_CHARS = 120;
const BYLINE_NAME_CHARS = 60;
const BYLINE_NAME_WORDS = 6;
const METADATA_TOKEN_CHARS = 120;
const TERM_KINDS = wordsSet("dt term");
const DEFINITION_KINDS = wordsSet("dd definition");
const DEFINITION_LIST_KINDS = wordsSet("li listitem list_item dd definition");
const CONTENT_LEAF_CONTAINER_KINDS = wordsSet("li listitem list_item dd definition dt term p paragraph text label th rowheader columnheader");
const LABEL_NODE_KINDS = wordsSet("label th rowheader columnheader strong b");
const LABEL_NODE_ROLES = wordsSet("rowheader columnheader label");
const PART_OF_SPEECH_WORDS = wordsSet("noun verb adjective adverb pronoun preposition conjunction interjection");
const PROSE_VALUE_KEYS = wordsSet("description summary overview abstract definition specifications specs technicalSpecs technicalSpecifications details features productDetails itemDetails highlights properties attributes authors");
const SPEC_SECTION_KEYS = wordsSet("specs specifications technicalSpecs technicalSpecifications details features productDetails itemDetails highlights properties attributes");
const FORBIDDEN_KEYS = wordsSet("__proto__ constructor prototype");
const IGNORED_METADATA_KEYS = wordsSet(
  "http https ftp mailto tel note warning tip example seeAlso readMore learnMore share menu home search skipTo copyright back next previous prev close open signIn logIn signUp logOut help support contact privacy terms about aboutUs followUs navigation contents tableOfContents edit view download print reply comment comments follow subscribe newsletter related relatedArticles relatedStories moreStories references externalLinks furtherReading footnotes acknowledgements explore discover trending popular recommended sponsored advertisement ads footer"
);
const METADATA_LABEL_KEYS = wordsSet(
  "license licenses status author authors byline publisher editor creator maintainer maintainers owner version currentVersion latestVersion stableVersion release released releaseDate published publishedDate updated updatedDate created createdDate date price cost msrp rating score reviews brand manufacturer vendor model modelNumber partNumber product sku upc ean isbn doi issn asin id identifier code category categories type kind format language edition series volume issue pages duration runtime weight dimensions capacity size length width height depth color material style origin location address region department agency organization affiliation availability stock quantity condition warranty shipping homepage repository source documentation docs platform platforms architecture os compatibility interface connectivity developer studio dependencies dependsOn conflictsWith requirements install command usage formula cask tap topic topics tag tags keywords subject subjects genre specs specifications details features highlights properties attributes overview summary description abstract definition pronunciation etymology partOfSpeech synonyms antonyms mission target objective phase stage tier plan email phone"
);
const NON_AUTHOR_FIRST_WORDS = wordsSet(
  "default date name price rating newest oldest relevance popularity most best low high ascending descending title status category type version author authors all any your our this that the monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec"
);
const PRICE_FAMILY_KEYS = wordsSet("price cost msrp amount total fee rate sale salePrice regularPrice listPrice unitPrice retailPrice currentPrice ourPrice specialPrice offerPrice discountPrice subtotal");
const VERSION_FAMILY_KEYS = wordsSet("version currentVersion latestVersion stableVersion release");
const RATING_FAMILY_KEYS = wordsSet("rating score stars review reviews");
const DATE_FAMILY_KEYS = wordsSet(
  "date published publishedAt publishedDate updated updatedAt updatedDate released releaseDate created createdAt createdDate posted postedAt modified lastUpdated launchDate"
);
const NON_ACTION_VALUE_PHRASES = new Set<string>(["learn more", "read more", "view all", "see all", "show more", "show less"]);
const DETAIL_HEADING_FIELDS = wordsSet("model title name product formula module");
const DETAIL_MAKER_FIELDS = ["brand", "manufacturer", "vendor", "publisher", "author"] as const;
const DETAIL_PRICE_FIELDS = ["price", "cost", "msrp", "salePrice", "regularPrice", "listPrice", "currentPrice", "unitPrice", "retailPrice", "ourPrice", "specialPrice", "offerPrice", "discountPrice"] as const;
const DETAIL_RATING_FIELDS = ["rating", "score"] as const;
const DETAIL_PLATFORM_FIELDS = ["platform", "platforms", "os", "system", "compatibility"] as const;
const DETAIL_SPEC_FIELDS = ["specs", "specifications", "technicalSpecs", "technicalSpecifications", "details", "features", "productDetails", "itemDetails", "highlights", "properties", "attributes"] as const;
const DETAIL_PROSE_FIELDS = ["summary", "description", "overview", "abstract", "definition", "primaryDefinition"] as const;
const DETAIL_ADDRESS_FIELDS = ["url", "address"] as const;
const SPEC_META_EXCLUDED_KEYS = new Set<string>([
  ...wordsSet("title heading summary description byline url address screen rating score author brand manufacturer vendor publisher date published publishedDate updated updatedDate sku upc ean isbn id identifier"),
  ...DETAIL_PRICE_FIELDS
]);
const TRAILING_CURRENCY_RE = /(?<![\w])(\d{1,3}(?:[ \u00a0.,]\d{3})*(?:[.,]\d{2})?|\d+)\s*([$€£¥])(?![\w])/;

const ALLOWED_NAME_SUFFIX_RE = /\b(?:jr|sr|ph\.d|m\.d|inc|corp|ltd|llc)\.$/i;
const WHITESPACE_RUN_RE = /\s+/g;
const LINE_SPLIT_RE = /\r?\n/;
const METADATA_SEGMENT_SPLIT_RE =
  /\s+[|·•]\s+(?=[A-Za-z][A-Za-z0-9 _-]{0,30}:\s|(?:by|written\s+by|authored\s+by|reported\s+by|edited\s+by)\s+)/i;
const HAS_ALNUM_RE = /[\p{L}\p{N}]/u;
const HAS_DIGIT_RE = /\d/;
const ASCII_ALPHA_START_RE = /^[A-Za-z]/;
const KEY_PART_SPLIT_RE = /[^A-Za-z0-9]+/;
const DISALLOWED_LABEL_CHARS_RE = /[?!;,"'@#$%=+()[\]{}/\\]/;
const HEADING_KIND_RE = /^h([1-6])$/;
const INLINE_KV_RE = /^([A-Za-z][A-Za-z0-9 _-]{0,31}):\s+(.+)$/;
const TRAILING_EDGE_PUNCT_RE = /^[\s•·\-*]+|[\s:—–\-.]+$/g;
const BYLINE_PREFIX_RE = /^(?:(?:written|authored|reported|edited)\s+by|by)\s+(.+)$/i;
const AUTHOR_PREFIX_RE = /^author:\s+(.+)$/i;
const BYLINE_TRAILING_SEP_RE = /\s+(?:[|·•—–]|-\s+)/;
const BYLINE_ON_DATE_RE = /\s+on\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|\d{4}-)/i;
const NAME_START_RE = /^[A-Z@]/;
const SEMVER_TOKEN_RE =
  /(?<![\w./-])(v?\d{1,4}\.\d{1,4}\.\d{1,4}(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)(?![\w./-])/;

function normalizeWhitespace(value: string): string {
  return value.trim().replace(WHITESPACE_RUN_RE, " ");
}
function normalizeToken(value: JsonValue | undefined): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}
function readNodeStringAttr(attributes: Readonly<Record<string, JsonValue>>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const raw = attributes[key];
    if (typeof raw !== "string") continue;
    const cleaned = normalizeWhitespace(raw);
    if (cleaned.length > 0) return cleaned;
  }
  return undefined;
}
function hasSubstantiveText(text: string, charFloor: number, wordFloor: number): boolean {
  if (text.length < charFloor) return false;
  return text.split(WHITESPACE_RUN_RE).filter((token) => HAS_ALNUM_RE.test(token)).length >= wordFloor;
}
function isBoilerplate(text: string, normHeading: string | undefined): boolean {
  const lowered = text.toLowerCase();
  if (normHeading !== undefined && lowered === normHeading) return true;
  return BOILERPLATE_PREFIXES.some((prefix) => lowered.startsWith(prefix));
}

function normalizeMetadataKey(rawLabel: string): string | undefined {
  const cleaned = normalizeWhitespace(rawLabel).replace(TRAILING_EDGE_PUNCT_RE, "");
  if (cleaned.length === 0 || cleaned.length > METADATA_KEY_CHARS) return undefined;
  if (!ASCII_ALPHA_START_RE.test(cleaned) || DISALLOWED_LABEL_CHARS_RE.test(cleaned)) return undefined;
  const parts = cleaned.split(KEY_PART_SPLIT_RE).filter((part) => part.length > 0);
  if (parts.length === 0 || parts.length > METADATA_KEY_PARTS) return undefined;
  const firstPart = parts[0];
  if (firstPart === undefined || !ASCII_ALPHA_START_RE.test(firstPart)) return undefined;
  const key = [
    firstPart.toLowerCase(),
    ...parts.slice(1).map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1).toLowerCase()}`)
  ].join("");
  if (FORBIDDEN_KEYS.has(key) || IGNORED_METADATA_KEYS.has(key)) return undefined;
  return key;
}

function isValidMetadataValue(key: string, value: string): boolean {
  if (value.length === 0 || !HAS_ALNUM_RE.test(value)) return false;
  if (NON_ACTION_VALUE_PHRASES.has(value.toLowerCase())) return false;
  return value.length <= (PROSE_VALUE_KEYS.has(key) ? SECTION_BODY_CHARS : METADATA_VALUE_CHARS);
}

function getHeadingLevel(node: WorkingMemoryNodeSnapshot): number | undefined {
  const kind = normalizeToken(node.attributes.kind);
  const role = normalizeToken(node.attributes.role);
  const match = HEADING_KIND_RE.exec(kind);
  if (match !== null && match[1] !== undefined) return Number(match[1]);
  if (kind !== "heading" && role !== "heading") return undefined;
  const rawLevel = node.attributes.level;
  const numeric = typeof rawLevel === "number" ? rawLevel : typeof rawLevel === "string" ? Number(rawLevel) : NaN;
  return Number.isInteger(numeric) && numeric >= 1 && numeric <= 6 ? numeric : 0;
}

function isSecondaryHeading(node: WorkingMemoryNodeSnapshot): boolean {
  const level = getHeadingLevel(node);
  return level !== undefined && level !== 1 && (level === 0 || level <= 4);
}

function collectExcludedSubtreeNodeIds(workingMemory: WorkingMemoryState): ReadonlySet<string> {
  const excluded = new Set<string>();
  for (const node of workingMemory.nodes.values()) {
    const kind = normalizeToken(node.attributes.kind);
    const role = normalizeToken(node.attributes.role);
    if (!EXCLUDED_SUBTREE_TOKENS.has(kind) && !EXCLUDED_SUBTREE_TOKENS.has(role)) continue;
    for (const id of collectSubtreeNodeIds(workingMemory, node.nodeId)) excluded.add(id);
  }
  return excluded;
}

function getOrderedNodes(workingMemory: WorkingMemoryState): readonly WorkingMemoryNodeSnapshot[] {
  const ordered: WorkingMemoryNodeSnapshot[] = [];
  const seen = new Set<string>();
  const appendId = (id: string): void => {
    if (seen.has(id)) return;
    seen.add(id);
    const node = workingMemory.nodes.get(id);
    if (node !== undefined) ordered.push(node);
  };
  for (const rootId of workingMemory.rootNodeIds) {
    for (const id of collectSubtreeNodeIds(workingMemory, rootId)) appendId(id);
  }
  for (const node of workingMemory.nodes.values()) appendId(node.nodeId);
  return ordered;
}

function isInteractiveOrExcludedNode(
  node: WorkingMemoryNodeSnapshot,
  excludedSubtreeIds: ReadonlySet<string>,
  disallowLink: boolean
): boolean {
  if (excludedSubtreeIds.has(node.nodeId)) return true;
  const role = normalizeToken(node.attributes.role);
  const kind = normalizeToken(node.attributes.kind);
  if (EXCLUDED_INTERACTIVE_ROLES.has(role) || EXCLUDED_INTERACTIVE_KINDS.has(kind)) return true;
  return disallowLink && (role === "link" || kind === "link" || kind === "a");
}

function readNodeOrDescendantText(
  workingMemory: WorkingMemoryState,
  node: WorkingMemoryNodeSnapshot,
  excludedSubtreeIds: ReadonlySet<string>
): string | undefined {
  const own = readNodeStringAttr(node.attributes, PROSE_TEXT_ATTRS);
  if (own !== undefined) return own;
  const parts: string[] = [];
  const stack: string[] = [...node.childIds].reverse();
  const seen = new Set<string>([node.nodeId]);
  while (stack.length > 0) {
    const childId = stack.pop();
    if (childId === undefined || seen.has(childId) || excludedSubtreeIds.has(childId)) continue;
    seen.add(childId);
    const child = workingMemory.nodes.get(childId);
    if (child === undefined || isInteractiveOrExcludedNode(child, excludedSubtreeIds, false)) continue;
    const childText = readNodeStringAttr(child.attributes, PROSE_TEXT_ATTRS);
    if (childText !== undefined) {
      parts.push(childText);
      continue;
    }
    for (let index = child.childIds.length - 1; index >= 0; index -= 1) {
      const grandChildId = child.childIds[index];
      if (grandChildId !== undefined) stack.push(grandChildId);
    }
  }
  return parts.length === 0 ? undefined : normalizeWhitespace(parts.join(" "));
}

function splitMetadataSegments(rawText: string): readonly string[] {
  const segments: string[] = [];
  for (const line of rawText.split(LINE_SPLIT_RE)) {
    const trimmed = normalizeWhitespace(line);
    if (trimmed.length === 0) continue;
    for (const part of trimmed.split(METADATA_SEGMENT_SPLIT_RE)) {
      const cleaned = normalizeWhitespace(part);
      if (cleaned.length > 0) segments.push(cleaned);
    }
  }
  return segments;
}

function isLikelyBylineName(candidate: string): boolean {
  if (candidate.length === 0 || candidate.length > BYLINE_NAME_CHARS) return false;
  if (!NAME_START_RE.test(candidate) || /[?!;"']/.test(candidate) || /^https?:/i.test(candidate)) return false;
  if (candidate.includes("@") && !candidate.startsWith("@")) return false;
  const words = candidate.split(WHITESPACE_RUN_RE);
  if (words.length === 0 || words.length > BYLINE_NAME_WORDS) return false;
  const firstWord = words[0];
  if (firstWord === undefined) return false;
  const normalizedFirst = firstWord.replace(/^@/, "").replace(/[.,:]+$/, "").toLowerCase();
  if (NON_AUTHOR_FIRST_WORDS.has(normalizedFirst)) return false;
  if (candidate.includes(",")) {
    const afterComma = candidate.slice(candidate.indexOf(",") + 1).trim();
    if (afterComma.length > 0 && !/^[A-Z]/.test(afterComma)) return false;
  }
  if (candidate.endsWith(".") && !ALLOWED_NAME_SUFFIX_RE.test(candidate)) {
    if (!/^[A-Z]\.$/.test(words[words.length - 1] ?? "")) return false;
  }
  return words.some((word) => word.replace(/[^A-Za-z]/g, "").length >= 2);
}

function parseBylineSegment(
  segment: string
): { readonly author: string; readonly byline: string } | undefined {
  if (segment.length === 0 || segment.length > BYLINE_LINE_CHARS) return undefined;
  const byMatch = BYLINE_PREFIX_RE.exec(segment);
  const authorMatch = byMatch === null ? AUTHOR_PREFIX_RE.exec(segment) : null;
  const rawName = byMatch?.[1] ?? authorMatch?.[1];
  if (rawName === undefined) return undefined;
  let cleanedName = normalizeWhitespace(rawName);
  const sepIndex = cleanedName.search(BYLINE_TRAILING_SEP_RE);
  if (sepIndex > 0) cleanedName = normalizeWhitespace(cleanedName.slice(0, sepIndex));
  const onDateIndex = cleanedName.search(BYLINE_ON_DATE_RE);
  if (onDateIndex > 0) cleanedName = normalizeWhitespace(cleanedName.slice(0, onDateIndex));
  cleanedName = cleanedName.replace(/,+$/, "").trim();
  if (!isLikelyBylineName(cleanedName)) return undefined;
  const cleanedByline =
    sepIndex > 0
      ? normalizeWhitespace(segment.slice(0, segment.indexOf(rawName) + cleanedName.length))
      : segment;
  return { author: cleanedName, byline: cleanedByline };
}

function isTokenAllowedForNodeLabels(
  labels: ReadonlySet<string> | undefined,
  familyKeys: ReadonlySet<string>
): boolean {
  if (labels === undefined || labels.size === 0) return true;
  for (const label of labels) {
    if (familyKeys.has(label)) return true;
  }
  return false;
}

function isConciseMetadataLabelNode(
  node: WorkingMemoryNodeSnapshot,
  text: string,
  normHeading: string | undefined,
  excludedSubtreeIds: ReadonlySet<string>
): string | undefined {
  if (isInteractiveOrExcludedNode(node, excludedSubtreeIds, true) || node.actions.includes("activate")) return undefined;
  if (getHeadingLevel(node) !== undefined || isBoilerplate(text, normHeading)) return undefined;
  if (INLINE_KV_RE.test(text) || BYLINE_PREFIX_RE.test(text) || HAS_DIGIT_RE.test(text)) return undefined;
  const key = normalizeMetadataKey(text);
  if (key === undefined) return undefined;
  const kind = normalizeToken(node.attributes.kind);
  const role = normalizeToken(node.attributes.role);
  if (text.trimEnd().endsWith(":") || LABEL_NODE_KINDS.has(kind) || LABEL_NODE_ROLES.has(role) || METADATA_LABEL_KEYS.has(key)) {
    return key;
  }
  return undefined;
}

function collectAdjacentSiblingGroups(
  workingMemory: WorkingMemoryState,
  orderedNodes: readonly WorkingMemoryNodeSnapshot[]
): readonly (readonly WorkingMemoryNodeSnapshot[])[] {
  const resolveNodes = (ids: readonly string[]): WorkingMemoryNodeSnapshot[] =>
    ids.map((id) => workingMemory.nodes.get(id)).filter((n): n is WorkingMemoryNodeSnapshot => n !== undefined);
  const groups: WorkingMemoryNodeSnapshot[][] = [];
  for (const node of workingMemory.nodes.values()) {
    if (node.childIds.length < 2) continue;
    const children = resolveNodes(node.childIds);
    if (children.length >= 2) groups.push(children);
  }
  if (workingMemory.rootNodeIds.length >= 2) {
    const roots = resolveNodes(workingMemory.rootNodeIds);
    if (roots.length >= 2) groups.push(roots);
  } else if (workingMemory.rootNodeIds.length === 0 && orderedNodes.length >= 2) {
    groups.push([...orderedNodes]);
  }
  return groups;
}

function recordNodeLabel(nodeLabels: Map<string, Set<string>>, nodeId: string, key: string): void {
  let set = nodeLabels.get(nodeId);
  if (set === undefined) {
    set = new Set<string>();
    nodeLabels.set(nodeId, set);
  }
  set.add(key);
}

/** Collects node IDs in deterministic pre-order traversal starting at `rootNodeId`. */
export function collectSubtreeNodeIds(
  workingMemory: WorkingMemoryState,
  rootNodeId: string
): readonly string[] {
  const ordered: string[] = [];
  const stack: string[] = [rootNodeId];
  const seen = new Set<string>();
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined || seen.has(current)) continue;
    seen.add(current);
    ordered.push(current);
    const node = workingMemory.nodes.get(current);
    if (node === undefined) continue;
    for (let index = node.childIds.length - 1; index >= 0; index -= 1) {
      const childId = node.childIds[index];
      if (childId !== undefined) stack.push(childId);
    }
  }
  return ordered;
}

function extractInlineKeyValuePairs(
  orderedNodes: readonly WorkingMemoryNodeSnapshot[], excludedSubtreeIds: ReadonlySet<string>,
  normHeading: string | undefined, nodeLabels: Map<string, Set<string>>, setIfUnset: (key: string, value: string) => void
): void {
  for (const node of orderedNodes) {
    if (isInteractiveOrExcludedNode(node, excludedSubtreeIds, true) || getHeadingLevel(node) !== undefined) continue;
    const rawText = readNodeStringAttr(node.attributes, PROSE_TEXT_ATTRS);
    if (rawText === undefined || isBoilerplate(rawText, normHeading)) continue;
    for (const segment of splitMetadataSegments(rawText)) {
      const match = INLINE_KV_RE.exec(segment);
      if (match === null || match[1] === undefined || match[2] === undefined) continue;
      const key = normalizeMetadataKey(match[1]);
      if (key === undefined) continue;
      const value = normalizeWhitespace(match[2]);
      if (!isValidMetadataValue(key, value)) continue;
      recordNodeLabel(nodeLabels, node.nodeId, key);
      setIfUnset(key, value);
    }
  }
}

function extractAdjacentLabelValuePairs(
  workingMemory: WorkingMemoryState, orderedNodes: readonly WorkingMemoryNodeSnapshot[], excludedSubtreeIds: ReadonlySet<string>,
  normHeading: string | undefined, nodeLabels: Map<string, Set<string>>, setIfUnset: (key: string, value: string) => void
): void {
  for (const group of collectAdjacentSiblingGroups(workingMemory, orderedNodes)) {
    const visible = group.filter((node) => !excludedSubtreeIds.has(node.nodeId));
    for (let index = 0; index + 1 < visible.length; index += 1) {
      const prev = visible[index];
      const next = visible[index + 1];
      if (prev === undefined || next === undefined) continue;
      const prevKind = normalizeToken(prev.attributes.kind);
      const prevRole = normalizeToken(prev.attributes.role);
      const nextKind = normalizeToken(next.attributes.kind);
      const nextRole = normalizeToken(next.attributes.role);
      const prevText = readNodeOrDescendantText(workingMemory, prev, excludedSubtreeIds);
      if (prevText === undefined || isBoilerplate(prevText, normHeading)) continue;
      const isExplicitTermDef =
        (TERM_KINDS.has(prevKind) || prevRole === "term") &&
        (DEFINITION_KINDS.has(nextKind) || nextRole === "definition");
      const key = isExplicitTermDef
        ? normalizeMetadataKey(prevText)
        : isConciseMetadataLabelNode(prev, prevText, normHeading, excludedSubtreeIds);
      if (key === undefined || isInteractiveOrExcludedNode(next, excludedSubtreeIds, false)) continue;
      if (getHeadingLevel(next) !== undefined) continue;
      const nextText = readNodeOrDescendantText(workingMemory, next, excludedSubtreeIds);
      if (nextText === undefined || isBoilerplate(nextText, normHeading) || !isValidMetadataValue(key, nextText)) continue;
      if (!isExplicitTermDef) {
        if (INLINE_KV_RE.test(nextText) || BYLINE_PREFIX_RE.test(nextText)) continue;
        const nextAsKey = normalizeMetadataKey(nextText);
        if (nextAsKey !== undefined && METADATA_LABEL_KEYS.has(nextAsKey)) continue;
      }
      recordNodeLabel(nodeLabels, next.nodeId, key);
      setIfUnset(key, nextText);
    }
  }
}

function readSectionFollowerText(
  workingMemory: WorkingMemoryState,
  follower: WorkingMemoryNodeSnapshot,
  excludedSubtreeIds: ReadonlySet<string>
): string | undefined {
  const own = readNodeStringAttr(follower.attributes, PROSE_TEXT_ATTRS);
  if (own !== undefined) return own;
  const kind = normalizeToken(follower.attributes.kind);
  return CONTENT_LEAF_CONTAINER_KINDS.has(kind)
    ? readNodeOrDescendantText(workingMemory, follower, excludedSubtreeIds)
    : undefined;
}

function extractHeadingBodyPairs(
  workingMemory: WorkingMemoryState, orderedNodes: readonly WorkingMemoryNodeSnapshot[], excludedSubtreeIds: ReadonlySet<string>,
  normHeading: string | undefined, nodeLabels: Map<string, Set<string>>, setIfUnset: (key: string, value: string) => void
): void {
  for (let index = 0; index < orderedNodes.length; index += 1) {
    const headingNode = orderedNodes[index];
    if (headingNode === undefined || excludedSubtreeIds.has(headingNode.nodeId) || !isSecondaryHeading(headingNode)) continue;
    const headingText = readNodeOrDescendantText(workingMemory, headingNode, excludedSubtreeIds);
    if (headingText === undefined || isBoilerplate(headingText, normHeading)) continue;
    const headingLower = headingText.toLowerCase();

    if (PART_OF_SPEECH_WORDS.has(headingLower)) {
      setIfUnset("partOfSpeech", headingText);
      let firstListDef: string | undefined;
      let firstProseDef: string | undefined;
      for (let cursor = index + 1; cursor < orderedNodes.length; cursor += 1) {
        const follower = orderedNodes[cursor];
        if (follower === undefined) continue;
        if (getHeadingLevel(follower) !== undefined) break;
        if (isInteractiveOrExcludedNode(follower, excludedSubtreeIds, false)) continue;
        const followerText = readSectionFollowerText(workingMemory, follower, excludedSubtreeIds);
        if (followerText === undefined || isBoilerplate(followerText, normHeading) || !hasSubstantiveText(followerText, DEFINITION_CHARS, DEFINITION_WORDS)) continue;
        if (DEFINITION_LIST_KINDS.has(normalizeToken(follower.attributes.kind))) {
          firstListDef = followerText;
          break;
        }
        if (firstProseDef === undefined && !isInteractiveOrExcludedNode(follower, excludedSubtreeIds, true)) {
          firstProseDef = followerText;
        }
      }
      const chosenDef = firstListDef ?? firstProseDef;
      if (chosenDef !== undefined) {
        setIfUnset("primaryDefinition", chosenDef);
        setIfUnset("definition", chosenDef);
      }
      continue;
    }

    const headingWords = headingText.split(WHITESPACE_RUN_RE).filter((word) => HAS_ALNUM_RE.test(word));
    if (headingWords.length === 0 || headingWords.length > SECTION_HEADING_WORDS) continue;
    const key = normalizeMetadataKey(headingText);
    if (key === undefined) continue;
    const collectMultiple = SPEC_SECTION_KEYS.has(key);
    const parts: string[] = [];
    const seenParts = new Set<string>();
    const claimedIds = new Set<string>();
    let joinedLength = 0;
    for (let cursor = index + 1; cursor < orderedNodes.length; cursor += 1) {
      const follower = orderedNodes[cursor];
      if (follower === undefined) continue;
      if (getHeadingLevel(follower) !== undefined) break;
      if (claimedIds.has(follower.nodeId) || isInteractiveOrExcludedNode(follower, excludedSubtreeIds, false)) continue;
      const ownText = readNodeStringAttr(follower.attributes, PROSE_TEXT_ATTRS);
      const followerText = ownText ?? readSectionFollowerText(workingMemory, follower, excludedSubtreeIds);
      if (followerText === undefined || isBoilerplate(followerText, normHeading)) continue;
      const followerLower = followerText.toLowerCase();
      if (followerLower === headingLower || seenParts.has(followerLower)) continue;
      if (ownText === undefined && collectMultiple) {
        for (const descId of collectSubtreeNodeIds(workingMemory, follower.nodeId)) claimedIds.add(descId);
      }
      if (!collectMultiple) {
        if (followerText.length > SECTION_BODY_CHARS) break;
        recordNodeLabel(nodeLabels, follower.nodeId, key);
        setIfUnset(key, followerText);
        break;
      }
      const nextLength = joinedLength + (parts.length > 0 ? 2 : 0) + followerText.length;
      if (parts.length > 0 && nextLength > SECTION_BODY_CHARS) break;
      if (parts.length === 0 && followerText.length > SECTION_BODY_CHARS) break;
      seenParts.add(followerLower);
      parts.push(followerText);
      joinedLength = nextLength;
      recordNodeLabel(nodeLabels, follower.nodeId, key);
    }
    if (collectMultiple && parts.length > 0) setIfUnset(key, parts.join("; "));
  }
}

function extractBylineMetadata(
  orderedNodes: readonly WorkingMemoryNodeSnapshot[], excludedSubtreeIds: ReadonlySet<string>,
  normHeading: string | undefined, nodeLabels: Map<string, Set<string>>, setIfUnset: (key: string, value: string) => void
): void {
  for (const node of orderedNodes) {
    if (isInteractiveOrExcludedNode(node, excludedSubtreeIds, false) || getHeadingLevel(node) !== undefined) continue;
    const rawText = readNodeStringAttr(node.attributes, PROSE_TEXT_ATTRS);
    if (rawText === undefined || isBoilerplate(rawText, normHeading)) continue;
    for (const segment of splitMetadataSegments(rawText)) {
      const parsed = parseBylineSegment(segment);
      if (parsed === undefined) continue;
      recordNodeLabel(nodeLabels, node.nodeId, "author");
      setIfUnset("author", parsed.author);
      setIfUnset("byline", parsed.byline);
      return;
    }
  }
}

function extractTypedMetadataFallbacks(
  orderedNodes: readonly WorkingMemoryNodeSnapshot[], excludedSubtreeIds: ReadonlySet<string>,
  normHeading: string | undefined, nodeLabels: ReadonlyMap<string, ReadonlySet<string>>,
  record: Record<string, JsonValue>, setIfUnset: (key: string, value: string) => void
): void {
  let passedSecondaryHeading = false;
  for (const node of orderedNodes) {
    if (excludedSubtreeIds.has(node.nodeId)) continue;
    const headingLevel = getHeadingLevel(node);
    if (headingLevel !== undefined && headingLevel !== 1) passedSecondaryHeading = true;
    if (isInteractiveOrExcludedNode(node, excludedSubtreeIds, false)) continue;
    const rawText = readNodeStringAttr(node.attributes, PROSE_TEXT_ATTRS);
    if (rawText === undefined || isBoilerplate(rawText, normHeading) || rawText.length > METADATA_TOKEN_CHARS) continue;
    const labels = nodeLabels.get(node.nodeId);
    if (!passedSecondaryHeading && !Object.hasOwn(record, "version") && isTokenAllowedForNodeLabels(labels, VERSION_FAMILY_KEYS)) {
      const versionMatch = SEMVER_TOKEN_RE.exec(rawText);
      if (versionMatch?.[1] !== undefined) setIfUnset("version", versionMatch[1]);
    }
    if (headingLevel !== undefined) continue;
    if (!Object.hasOwn(record, "price") && isTokenAllowedForNodeLabels(labels, PRICE_FAMILY_KEYS)) {
      const firstPrice = extractCurrencies(rawText)[0]?.raw ?? TRAILING_CURRENCY_RE.exec(rawText)?.[0];
      if (firstPrice !== undefined) setIfUnset("price", firstPrice);
    }
    if (!Object.hasOwn(record, "rating") && isTokenAllowedForNodeLabels(labels, RATING_FAMILY_KEYS)) {
      const firstRating = extractRatings(rawText)[0];
      if (firstRating !== undefined) setIfUnset("rating", firstRating.raw);
    }
    if (!Object.hasOwn(record, "date") && isTokenAllowedForNodeLabels(labels, DATE_FAMILY_KEYS)) {
      const firstDate = extractDates(rawText).find((entry) => entry.year > 0);
      if (firstDate !== undefined) setIfUnset("date", firstDate.raw);
    }
  }
}

/**
 * Synthesizes a domain-neutral single-view summary record from primary heading, opening
 * substantive prose, non-empty string entries of `workingMemory.context`, and structural
 * detail metadata (inline key-value pairs, adjacent label-value and heading-body pairs,
 * byline/author cues, and concise typed token fallbacks).
 */
export function extractViewSummaryRecord(
  workingMemory: WorkingMemoryState
): JsonObject | undefined {
  const orderedNodes = getOrderedNodes(workingMemory);
  const excludedSubtreeIds = collectExcludedSubtreeNodeIds(workingMemory);

  let primaryH1: string | undefined;
  let fallbackHeading: string | undefined;
  for (const node of orderedNodes) {
    if (excludedSubtreeIds.has(node.nodeId)) continue;
    const kind = normalizeToken(node.attributes.kind);
    const role = normalizeToken(node.attributes.role);
    if (primaryH1 === undefined && kind === "h1") {
      const candidate =
        readNodeStringAttr(node.attributes, HEADING_TEXT_ATTRS) ??
        readNodeOrDescendantText(workingMemory, node, excludedSubtreeIds);
      if (candidate !== undefined) primaryH1 = candidate;
    }
    if (fallbackHeading === undefined && (kind === "heading" || role === "heading")) {
      const candidate =
        readNodeStringAttr(node.attributes, HEADING_TEXT_ATTRS) ??
        readNodeOrDescendantText(workingMemory, node, excludedSubtreeIds);
      if (candidate !== undefined) fallbackHeading = candidate;
    }
    if (primaryH1 !== undefined) break;
  }
  const contextTitleRaw = workingMemory.context.title;
  const contextTitle =
    typeof contextTitleRaw === "string" && contextTitleRaw.trim().length > 0
      ? normalizeWhitespace(contextTitleRaw)
      : undefined;
  const heading = primaryH1 ?? fallbackHeading ?? contextTitle;
  const normHeading = heading?.toLowerCase();

  let summary: string | undefined;
  let bulletSummary: string | undefined;
  for (const node of orderedNodes) {
    if (excludedSubtreeIds.has(node.nodeId)) continue;
    const kind = normalizeToken(node.attributes.kind);
    const role = normalizeToken(node.attributes.role);
    if (role.length > 0 && EXCLUDED_PROSE_ROLES.has(role)) continue;
    if (node.actions.some((action) => EXCLUDED_PROSE_ACTIONS.has(action))) continue;
    if (PROSE_NODE_KINDS.has(kind)) {
      const candidate =
        readNodeStringAttr(node.attributes, PROSE_TEXT_ATTRS) ??
        (kind !== "section" ? readNodeOrDescendantText(workingMemory, node, excludedSubtreeIds) : undefined);
      if (candidate === undefined || isBoilerplate(candidate, normHeading) || !hasSubstantiveText(candidate, SUMMARY_PROSE_CHARS, SUMMARY_PROSE_WORDS)) continue;
      summary = candidate;
      break;
    }
    if (bulletSummary === undefined && DEFINITION_LIST_KINDS.has(kind) && !isInteractiveOrExcludedNode(node, excludedSubtreeIds, true)) {
      const candidate = readNodeStringAttr(node.attributes, PROSE_TEXT_ATTRS);
      if (candidate !== undefined && !isBoilerplate(candidate, normHeading) && hasSubstantiveText(candidate, SUMMARY_PROSE_CHARS, SUMMARY_PROSE_WORDS)) {
        bulletSummary = candidate;
      }
    }
  }
  summary ??= bulletSummary;

  const record: Record<string, JsonValue> = {};
  if (heading !== undefined) {
    record.title = heading;
    record.heading = heading;
  }
  if (summary !== undefined) {
    record.summary = summary;
    record.description = summary;
  }
  for (const [key, rawValue] of Object.entries(workingMemory.context)) {
    if (typeof rawValue !== "string") continue;
    const trimmed = rawValue.trim();
    if (trimmed.length === 0 || Object.hasOwn(record, key)) continue;
    record[key] = trimmed;
  }

  let hasStructuredField = false;
  const setIfUnset = (key: string, value: string): void => {
    if (FORBIDDEN_KEYS.has(key) || Object.hasOwn(record, key)) return;
    record[key] = value;
    hasStructuredField = true;
  };

  const nodeLabels = new Map<string, Set<string>>();
  extractInlineKeyValuePairs(orderedNodes, excludedSubtreeIds, normHeading, nodeLabels, setIfUnset);
  extractAdjacentLabelValuePairs(workingMemory, orderedNodes, excludedSubtreeIds, normHeading, nodeLabels, setIfUnset);
  extractHeadingBodyPairs(workingMemory, orderedNodes, excludedSubtreeIds, normHeading, nodeLabels, setIfUnset);
  extractBylineMetadata(orderedNodes, excludedSubtreeIds, normHeading, nodeLabels, setIfUnset);
  extractTypedMetadataFallbacks(orderedNodes, excludedSubtreeIds, normHeading, nodeLabels, record, setIfUnset);

  if (heading === undefined && summary === undefined && !hasStructuredField) return undefined;
  return record;
}

function pickFirstStringField(record: JsonObject, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const val = record[key];
    if (typeof val === "string" && val.trim().length > 0) return val;
  }
  return undefined;
}

function buildJoinedSpecFallback(record: JsonObject): string | undefined {
  const parts: string[] = [];
  let length = 0;
  for (const [key, value] of Object.entries(record)) {
    if (SPEC_META_EXCLUDED_KEYS.has(key) || typeof value !== "string") continue;
    const trimmed = value.trim();
    if (trimmed.length === 0) continue;
    const label = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2");
    const entry = `${label}: ${trimmed}`;
    const nextLength = length + (parts.length > 0 ? 2 : 0) + entry.length;
    if (parts.length > 0 && nextLength > SECTION_BODY_CHARS) break;
    parts.push(entry);
    length = nextLength;
  }
  return parts.length > 0 ? parts.join("; ") : undefined;
}

function enrichSummaryForRequestedFields(
  summary: JsonObject,
  requestedFields: readonly string[] | undefined,
  aliasIndex: FieldAliasIndex | undefined
): JsonObject {
  if (requestedFields === undefined || requestedFields.length === 0) return summary;
  let enriched: Record<string, JsonValue> | undefined;
  const target = () => (enriched ??= { ...summary });
  const headingVal = pickFirstStringField(summary, ["title", "heading"]);
  const makerSet = new Set<string>(DETAIL_MAKER_FIELDS);
  const specSet = new Set<string>(DETAIL_SPEC_FIELDS.map((key) => normalizeFieldKey(key)));
  const addressSet = new Set<string>(DETAIL_ADDRESS_FIELDS);
  const proseSet = new Set<string>(["summary", "description"]);

  for (const field of requestedFields) {
    if (FORBIDDEN_KEYS.has(field) || resolveRecordFieldValue(enriched ?? summary, field, aliasIndex).found) continue;
    const norm = normalizeFieldKey(field);
    let candidate: string | undefined;
    if (DETAIL_HEADING_FIELDS.has(norm)) {
      candidate = headingVal;
    } else if (makerSet.has(norm)) {
      candidate = pickFirstStringField(summary, DETAIL_MAKER_FIELDS);
    } else if (norm === "price" || norm === "cost") {
      candidate = pickFirstStringField(summary, DETAIL_PRICE_FIELDS);
    } else if (norm === "rating" || norm === "score") {
      candidate = pickFirstStringField(summary, DETAIL_RATING_FIELDS);
    } else if (norm === "platform") {
      candidate = pickFirstStringField(summary, DETAIL_PLATFORM_FIELDS);
    } else if (specSet.has(norm)) {
      candidate =
        pickFirstStringField(summary, DETAIL_SPEC_FIELDS) ??
        buildJoinedSpecFallback(summary) ??
        pickFirstStringField(summary, DETAIL_PROSE_FIELDS);
    } else if (proseSet.has(norm)) {
      candidate = pickFirstStringField(summary, [...DETAIL_PROSE_FIELDS, ...DETAIL_SPEC_FIELDS]);
    } else if (addressSet.has(norm)) {
      candidate = pickFirstStringField(summary, DETAIL_ADDRESS_FIELDS);
    }
    if (candidate !== undefined) target()[field] = candidate;
  }
  return enriched ?? summary;
}

function countMissingRequestedFields(
  records: readonly JsonObject[],
  requestedFields: readonly string[],
  aliasIndex: FieldAliasIndex | undefined
): number {
  if (records.length === 0) return requestedFields.length;
  let missing = 0;
  for (const field of requestedFields) {
    let present = 0;
    for (const record of records) {
      if (resolveRecordFieldValue(record, field, aliasIndex).found) present += 1;
    }
    if (present === 0 || present * 2 < records.length) missing += 1;
  }
  return missing;
}

/**
 * Keeps regular working-memory records when they cover `requestedFields`, or falls back
 * to the single-view summary record when regular rows are absent or miss requested fields.
 */
export function selectWorkingMemoryWithViewSummary(
  regularRecords: readonly JsonObject[],
  workingMemory: WorkingMemoryState,
  requestedFields: readonly string[] | undefined,
  aliasIndex: FieldAliasIndex | undefined
): readonly JsonObject[] {
  if (
    regularRecords.length > 0 &&
    requestedFields !== undefined &&
    requestedFields.length > 0 &&
    countMissingRequestedFields(regularRecords, requestedFields, aliasIndex) === 0
  ) {
    return regularRecords;
  }
  const rawSummary = extractViewSummaryRecord(workingMemory);
  if (rawSummary === undefined) return regularRecords;
  const summary = enrichSummaryForRequestedFields(rawSummary, requestedFields, aliasIndex);
  if (regularRecords.length === 0) return [summary];
  if (requestedFields === undefined || requestedFields.length === 0) return regularRecords;
  const regularMissing = countMissingRequestedFields(regularRecords, requestedFields, aliasIndex);
  const summaryMissing = countMissingRequestedFields([summary], requestedFields, aliasIndex);
  return summaryMissing < regularMissing ? [summary] : regularRecords;
}

/** Builds a `for_each` result entry preferring explicit item payloads and falling back to shaped detail rows. */
export function buildForEachDetailResultEntry(
  activeItemId: string,
  itemPayloads: readonly JsonValue[],
  extractedRows: readonly JsonObject[]
): JsonObject {
  const resultData: readonly JsonValue[] = itemPayloads.length > 0 ? itemPayloads : extractedRows;
  return {
    itemId: activeItemId,
    ...(resultData.length > 0 ? { data: [...resultData] } : {})
  };
}

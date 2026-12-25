import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { conceptLexiconEntrySchema, knowledgeFactSchema } from "../../../packages/contracts/src/connections.ts";
import type { ConceptLexiconEntry, KnowledgeFact, KnowledgeLayer } from "../../../packages/contracts/src/connections.ts";
import { filterDomainNeutralFacts, filterDomainNeutralLexicon, splitIdentifierWords } from "../dataset-assembly/index.ts";
import { openZipBuffer } from "./zip-reader.ts";

export const VERBNET_3_4_ARCHIVE_URL = "https://github.com/cu-clear/verbnet/archive/refs/heads/master.zip" as const;
export const VERBNET_3_4_SOURCE = "verbnet-3.4" as const;
export const VERBNET_3_X_LICENSE = "VerbNet 3.x License (University of Colorado)" as const;

type XmlNode = { readonly name: string; readonly attrs: Readonly<Record<string, string>>; readonly children: XmlNode[] };
export type VerbNetXmlDocument = { readonly name: string; readonly xml: string };
export type VerbNetOptions = { readonly layer?: KnowledgeLayer };
export type VerbNetResult = {
  readonly facts: readonly KnowledgeFact[];
  readonly lexicon: readonly ConceptLexiconEntry[];
  readonly stats: { readonly classes: number; readonly frames: number; readonly members: number; readonly semanticPredicates: number; readonly filteredFacts: number };
};
export type FetchVerbNetOptions = { readonly url?: string; readonly cacheDir?: string; readonly forceRefresh?: boolean; readonly fetchImpl?: typeof fetch };

function isMissingFileError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

function decodeXml(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, digits: string) => String.fromCodePoint(Number.parseInt(digits, 16)))
    .replace(/&#([0-9]+);/g, (_, digits: string) => String.fromCodePoint(Number.parseInt(digits, 10)))
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function tagEnd(xml: string, start: number): number {
  let quote = "";
  for (let index = start; index < xml.length; index += 1) {
    const character = xml[index];
    if (quote.length > 0) {
      if (character === quote) quote = "";
    } else if (character === "\"" || character === "'") {
      quote = character;
    } else if (character === ">") {
      return index;
    }
  }
  throw new Error("verbnet.invalid_xml:unterminated_tag");
}

function parseXmlDocument(xml: string): XmlNode {
  const root: XmlNode = { name: "#document", attrs: {}, children: [] };
  const stack: XmlNode[] = [root];
  let cursor = 0;
  while (cursor < xml.length) {
    const start = xml.indexOf("<", cursor);
    if (start < 0) break;
    if (xml.startsWith("<!--", start)) {
      const end = xml.indexOf("-->", start + 4);
      if (end < 0) throw new Error("verbnet.invalid_xml:unterminated_comment");
      cursor = end + 3;
      continue;
    }
    if (xml.startsWith("<![CDATA[", start)) {
      const end = xml.indexOf("]]>", start + 9);
      if (end < 0) throw new Error("verbnet.invalid_xml:unterminated_cdata");
      cursor = end + 3;
      continue;
    }
    if (xml.startsWith("<?", start) || xml.startsWith("<!", start)) {
      const end = tagEnd(xml, start + 2);
      cursor = end + 1;
      continue;
    }

    const end = tagEnd(xml, start + 1);
    const raw = xml.slice(start + 1, end).trim();
    cursor = end + 1;
    if (raw.startsWith("/")) {
      const expected = raw.slice(1).trim().split(/\s/u)[0];
      const open = stack.pop();
      if (open === undefined || open.name !== expected) throw new Error("verbnet.invalid_xml:mismatched_tag");
      continue;
    }
    const selfClosing = raw.endsWith("/");
    const openTag = selfClosing ? raw.slice(0, -1).trim() : raw;
    const nameMatch = /^([\w:.-]+)/u.exec(openTag);
    const name = nameMatch?.[1];
    if (name === undefined) throw new Error("verbnet.invalid_xml:missing_tag_name");
    const attrs: Record<string, string> = {};
    const attributeText = openTag.slice(name.length);
    const attributePattern = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/gu;
    for (const match of attributeText.matchAll(attributePattern)) {
      const key = match[1];
      const value = match[2] ?? match[3];
      if (key !== undefined && value !== undefined) attrs[key] = decodeXml(value);
    }
    const node: XmlNode = { name, attrs, children: [] };
    const parent = stack[stack.length - 1];
    if (parent === undefined) throw new Error("verbnet.invalid_xml:missing_parent");
    parent.children.push(node);
    if (!selfClosing) stack.push(node);
  }
  if (stack.length !== 1) throw new Error("verbnet.invalid_xml:unclosed_tag");
  return root;
}

function childrenNamed(node: XmlNode, name: string): readonly XmlNode[] {
  return node.children.filter((child) => child.name === name);
}

function childNamed(node: XmlNode, name: string): XmlNode | undefined {
  return node.children.find((child) => child.name === name);
}

function descendantsNamed(node: XmlNode, name: string): XmlNode[] {
  const result: XmlNode[] = [];
  for (const child of node.children) {
    if (child.name === name) result.push(child);
    result.push(...descendantsNamed(child, name));
  }
  return result;
}

function toConcept(raw: string): string {
  return splitIdentifierWords(raw.replace(/_/g, " ")).join("_");
}

function stableId(prefix: string, identity: string): string {
  return `${prefix}.${createHash("sha256").update(identity).digest("hex").slice(0, 20)}`;
}

type EventPhase = "start" | "during" | "end" | "unspecified";

interface ParsedEventArg {
  readonly normalized: string;
  readonly index?: number;
  readonly isExtended: boolean;
}

interface ParsedPredicate {
  readonly predicateName: string;
  readonly signedName: string;
  readonly args: readonly string[];
  readonly eventArgs: readonly ParsedEventArg[];
}

const META_EVENT_PREDICATES = new Set<string>(["cause", "co-temporal"]);
const COMBINING_MARKS_PATTERN = /\p{M}/gu;
const COMBINING_DIAERESIS_PATTERN = /\u0308/u;
const INDEXED_EVENT_PATTERN = /^e(\d+)$/iu;
const LEGACY_PHASE_PATTERN = /\b(start|during|end)\s*\(/iu;

function normalizeEventValue(raw: string): ParsedEventArg {
  const decomposed = raw.trim().normalize("NFD");
  const isExtended = COMBINING_DIAERESIS_PATTERN.test(decomposed);
  const normalized = decomposed.replace(COMBINING_MARKS_PATTERN, "");
  const indexMatch = INDEXED_EVENT_PATTERN.exec(normalized);
  if (indexMatch?.[1] !== undefined) {
    return {
      normalized,
      index: Number.parseInt(indexMatch[1], 10),
      isExtended
    };
  }
  return { normalized, isExtended };
}

function legacyEventPhase(args: readonly string[]): EventPhase | undefined {
  for (const value of args) {
    const phase = LEGACY_PHASE_PATTERN.exec(value)?.[1]?.toLowerCase();
    if (phase === "start" || phase === "during" || phase === "end") return phase;
  }
  return undefined;
}

interface FrameEventTimeline {
  readonly hasIndexedTimeline: boolean;
  readonly minIndex: number;
  readonly maxIndex: number;
  readonly processEvents: ReadonlySet<number>;
  readonly causeTargets: ReadonlySet<number>;
  readonly minProcessIndex?: number;
  readonly maxProcessIndex?: number;
}

function buildFrameEventTimeline(predicates: readonly ParsedPredicate[]): FrameEventTimeline {
  const eventIndices = new Set<number>();
  const processEvents = new Set<number>();
  const causeTargets = new Set<number>();

  for (const predicate of predicates) {
    if (predicate.predicateName === "cause") {
      const source = predicate.eventArgs[0]?.index;
      const target = predicate.eventArgs[1]?.index;
      if (source !== undefined && target !== undefined && source < target) {
        eventIndices.add(source);
        eventIndices.add(target);
        processEvents.add(source);
        causeTargets.add(target);
      }
      continue;
    }
    if (META_EVENT_PREDICATES.has(predicate.predicateName)) {
      continue;
    }
    for (const eventArg of predicate.eventArgs) {
      if (eventArg.index === undefined) continue;
      eventIndices.add(eventArg.index);
      if (eventArg.isExtended) {
        processEvents.add(eventArg.index);
      }
    }
  }

  if (eventIndices.size < 2) {
    return {
      hasIndexedTimeline: false,
      minIndex: 0,
      maxIndex: 0,
      processEvents,
      causeTargets
    };
  }

  const sortedIndices = [...eventIndices].sort((left, right) => left - right);
  const minIndex = sortedIndices[0] ?? 0;
  const maxIndex = sortedIndices[sortedIndices.length - 1] ?? 0;

  if (processEvents.size === 0) {
    return {
      hasIndexedTimeline: true,
      minIndex,
      maxIndex,
      processEvents,
      causeTargets
    };
  }

  const sortedProcess = [...processEvents].sort((left, right) => left - right);
  return {
    hasIndexedTimeline: true,
    minIndex,
    maxIndex,
    processEvents,
    causeTargets,
    minProcessIndex: sortedProcess[0]!,
    maxProcessIndex: sortedProcess[sortedProcess.length - 1]!
  };
}

function resolvePredicatePhase(predicate: ParsedPredicate, timeline: FrameEventTimeline): EventPhase {
  const legacy = legacyEventPhase(predicate.args);
  if (legacy !== undefined) return legacy;
  if (META_EVENT_PREDICATES.has(predicate.predicateName) || !timeline.hasIndexedTimeline) {
    return "unspecified";
  }

  const indexedArgs = predicate.eventArgs
    .map((eventArg) => eventArg.index)
    .filter((index): index is number => index !== undefined);
  if (indexedArgs.length === 0) return "unspecified";

  if (timeline.minProcessIndex !== undefined && timeline.maxProcessIndex !== undefined) {
    if (indexedArgs.some((index) => timeline.processEvents.has(index))) {
      return "during";
    }
    if (indexedArgs.every((index) => index < timeline.minProcessIndex! && !timeline.causeTargets.has(index))) {
      return "start";
    }
    if (indexedArgs.every((index) => index > timeline.maxProcessIndex! || timeline.causeTargets.has(index))) {
      return "end";
    }
    return "during";
  }

  if (indexedArgs.every((index) => index === timeline.minIndex)) return "start";
  if (indexedArgs.every((index) => index === timeline.maxIndex)) return "end";
  return "during";
}

/** Extracts VerbNet classes, role slots, syntactic frames, and state-transition predicates. */
export function parseVerbNetXmlDocuments(documents: readonly VerbNetXmlDocument[], options: VerbNetOptions = {}): VerbNetResult {
  const layer = options.layer ?? "l1_global";
  const facts: KnowledgeFact[] = [];
  const lexicalForms = new Map<string, Set<string>>();
  const seenFactIds = new Set<string>();
  let classCount = 0;
  let frameCount = 0;
  let memberCount = 0;
  let semanticPredicateCount = 0;

  const addFact = (predicate: string, args: readonly (string | boolean)[], identity: string): void => {
    const id = stableId("l1.verbnet", `${predicate}|${identity}`);
    if (seenFactIds.has(id)) return;
    seenFactIds.add(id);
    facts.push(knowledgeFactSchema.parse({
      id,
      predicate,
      args: args.map((value) => ({ kind: "literal", value })),
      layer,
      evidenceGrade: "corroborated",
      source: VERBNET_3_4_SOURCE,
      license: VERBNET_3_X_LICENSE
    }));
  };

  const visitClass = (node: XmlNode, parentId?: string): void => {
    const classId = node.attrs.ID;
    if (classId === undefined) return;
    classCount += 1;
    if (parentId !== undefined) addFact("is_a", [classId, parentId], `class-parent|${classId}|${parentId}`);
    const members = childrenNamed(childNamed(node, "MEMBERS") ?? node, "MEMBER");
    const memberConcepts: string[] = [];
    for (const member of members) {
      const rawName = member.attrs.name;
      if (rawName === undefined) continue;
      const concept = toConcept(rawName);
      if (concept.length === 0) continue;
      memberCount += 1;
      memberConcepts.push(concept);
      const forms = lexicalForms.get(concept) ?? new Set<string>();
      forms.add(rawName.replace(/_/g, " "));
      lexicalForms.set(concept, forms);
      addFact("is_a", [concept, "action_concept"], `member-kind|${concept}`);
    }

    const thematicRoles = new Map<string, string>();
    const roleRoot = childNamed(node, "THEMROLES");
    for (const role of childrenNamed(roleRoot ?? node, "THEMROLE")) {
      const roleName = role.attrs.type;
      if (roleName === undefined) continue;
      const restrictions = descendantsNamed(childNamed(role, "SELRESTRS") ?? role, "SELRESTR")
        .map((restriction) => `${restriction.attrs.type ?? ""}:${restriction.attrs.Value ?? restriction.attrs.value ?? ""}`)
        .filter((entry) => entry !== ":")
        .sort();
      thematicRoles.set(roleName, restrictions.join("&"));
    }

    const frameRoot = childNamed(node, "FRAMES");
    const frames = childrenNamed(frameRoot ?? node, "FRAME");
    for (let index = 0; index < frames.length; index += 1) {
      const frame = frames[index];
      if (frame === undefined) continue;
      frameCount += 1;
      const frameId = `${classId}.frame_${String(index + 1).padStart(2, "0")}`;
      for (const memberConcept of memberConcepts) addFact("action_frame", [memberConcept, frameId], `action-frame|${memberConcept}|${frameId}`);

      const syntax = childNamed(frame, "SYNTAX");
      const rolesInSyntax = new Set(descendantsNamed(syntax ?? frame, "NP")
        .map((phrase) => phrase.attrs.value)
        .filter((value): value is string => value !== undefined));
      for (const [role, restriction] of thematicRoles) {
        addFact("action_frame_role", [frameId, role, rolesInSyntax.has(role), restriction], `frame-role|${frameId}|${role}`);
      }
      for (const role of rolesInSyntax) {
        if (!thematicRoles.has(role)) addFact("action_frame_role", [frameId, role, true, ""], `frame-role|${frameId}|${role}`);
      }
      for (const phrase of descendantsNamed(syntax ?? frame, "PREP")) {
        const role = phrase.attrs.value;
        const preposition = phrase.attrs.pt;
        if (role !== undefined) addFact("action_frame_role", [frameId, role, true, preposition ?? ""], `frame-role|${frameId}|${role}`);
      }

      const semantics = childNamed(frame, "SEMANTICS");
      const parsedPredicates: ParsedPredicate[] = [];
      for (const predicateNode of childrenNamed(semantics ?? frame, "PRED")) {
        const predicateName = predicateNode.attrs.value?.trim();
        if (predicateName === undefined || predicateName.length === 0) continue;
        const negated = predicateNode.attrs.bool?.trim() === "!";
        const signedName = negated ? `!${predicateName}` : predicateName;
        const eventArgs: ParsedEventArg[] = [];
        const args = descendantsNamed(predicateNode, "ARG")
          .map((arg) => {
            const argType = (arg.attrs.type ?? "").trim();
            const rawArgValue = (arg.attrs.value ?? "").trim();
            if (argType === "Event") {
              const parsedEvent = normalizeEventValue(rawArgValue);
              eventArgs.push(parsedEvent);
              return `${argType}:${parsedEvent.normalized}`;
            }
            return `${argType}:${rawArgValue}`;
          })
          .sort();
        parsedPredicates.push({ predicateName, signedName, args, eventArgs });
      }
      const timeline = buildFrameEventTimeline(parsedPredicates);
      for (const predicate of parsedPredicates) {
        const phase = resolvePredicatePhase(predicate, timeline);
        const argsText = predicate.args.join(",");
        semanticPredicateCount += 1;
        addFact("action_frame_semantics", [frameId, predicate.signedName, argsText, phase], `semantics|${frameId}|${predicate.signedName}|${argsText}|${phase}`);
        if (phase === "start") addFact("action_frame_precondition", [frameId, predicate.signedName, argsText], `precondition|${frameId}|${predicate.signedName}|${argsText}`);
        if (phase === "end") addFact("action_frame_effect", [frameId, predicate.signedName, argsText], `effect|${frameId}|${predicate.signedName}|${argsText}`);
      }
    }

    for (const subclass of childrenNamed(childNamed(node, "SUBCLASSES") ?? node, "VNSUBCLASS")) visitClass(subclass, classId);
  };

  for (const document of documents) {
    const root = parseXmlDocument(document.xml);
    for (const node of root.children) {
      if (node.name === "VNCLASS" && node.attrs.ID !== undefined) visitClass(node);
    }
  }

  const lexicon = [...lexicalForms.entries()].map(([concept, forms]) => conceptLexiconEntrySchema.parse({
    id: `l1.verbnet.lex.${createHash("sha256").update(concept).digest("hex").slice(0, 20)}`,
    concept,
    surfaceForms: [...forms].sort(),
    polarity: "neutral",
    partOfSpeech: "verb",
    layer,
    evidenceGrade: "corroborated",
    matchWeight: 0.9,
    source: VERBNET_3_4_SOURCE,
    license: VERBNET_3_X_LICENSE
  }));
  const cleanFacts = filterDomainNeutralFacts(facts);
  const cleanLexicon = filterDomainNeutralLexicon(lexicon);

  return {
    facts: cleanFacts.kept,
    lexicon: cleanLexicon.kept,
    stats: { classes: classCount, frames: frameCount, members: memberCount, semanticPredicates: semanticPredicateCount, filteredFacts: facts.length - cleanFacts.kept.length }
  };
}

/** Adds the requested purchase slot and state transition in FluxIQ's canonical relation format. */
export function buildCuratedPurchaseFrame(layer: KnowledgeLayer = "l1_global"): readonly KnowledgeFact[] {
  const frameId = "purchase.standard";
  const source = "fluxiq-curated-action-frames";
  const values: readonly { readonly predicate: string; readonly args: readonly (string | boolean)[] }[] = [
    { predicate: "action_frame", args: ["purchase", frameId] },
    { predicate: "action_frame_role", args: [frameId, "Buyer", true, ""] },
    { predicate: "action_frame_role", args: [frameId, "Item", true, ""] },
    { predicate: "action_frame_role", args: [frameId, "Price", true, ""] },
    { predicate: "action_frame_precondition", args: [frameId, "item_available", "Item"] },
    { predicate: "action_frame_precondition", args: [frameId, "price_present", "Price"] },
    { predicate: "action_frame_effect", args: [frameId, "owned", "Item"] },
    { predicate: "action_frame_effect", args: [frameId, "purchased_by", "Item,Buyer"] }
  ];
  return values.map(({ predicate, args }) => knowledgeFactSchema.parse({
    id: stableId("l1.action-frame.curated", `${predicate}|${JSON.stringify(args)}`),
    predicate,
    args: args.map((value) => ({ kind: "literal", value })),
    layer,
    evidenceGrade: "promoted",
    source,
    license: "Apache-2.0"
  }));
}

/** Reads the cached VerbNet 3.4 archive if present without creating directories or hitting the network. */
export async function readCachedVerbNetArchive(cacheDir?: string): Promise<Buffer | undefined> {
  const resolvedDir = cacheDir ?? path.resolve(process.cwd(), ".tmp", "knowledge-trainer-cache");
  const cachePath = path.join(resolvedDir, "verbnet-3.4.zip");
  try {
    if ((await stat(cachePath)).size > 0) return await readFile(cachePath);
    return undefined;
  } catch (error) {
    if (isMissingFileError(error)) return undefined;
    throw error;
  }
}

/** Downloads and caches CU's publicly available VerbNet 3.4 repository snapshot. */
export async function fetchVerbNetArchive(options: FetchVerbNetOptions = {}): Promise<Buffer> {
  const url = options.url ?? VERBNET_3_4_ARCHIVE_URL;
  const cacheDir = options.cacheDir ?? path.resolve(process.cwd(), ".tmp", "knowledge-trainer-cache");
  const cachePath = path.join(cacheDir, "verbnet-3.4.zip");
  if (options.forceRefresh !== true) {
    try {
      if ((await stat(cachePath)).size > 0) return await readFile(cachePath);
      throw new Error("verbnet.invalid_cache:empty_file");
    } catch (error) {
      if (!isMissingFileError(error)) throw error;
    }
  }
  await mkdir(cacheDir, { recursive: true });
  const response = await (options.fetchImpl ?? fetch)(url);
  if (!response.ok) throw new Error(`verbnet.download_failed:${String(response.status)}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  await writeFile(cachePath, bytes);
  return bytes;
}

/** Parses all XML classes under `verbnet3.4/` in the cached CU archive. */
export function parseVerbNetArchiveBuffer(buffer: Uint8Array, options: VerbNetOptions = {}): VerbNetResult {
  const archive = openZipBuffer(buffer);
  const documents = archive.listEntries()
    .filter((entry) => !entry.isDirectory && entry.name.toLowerCase().endsWith(".xml") && /(?:^|\/)verbnet3\.4\//iu.test(entry.name))
    .sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0)
    .map((entry) => ({ name: entry.name, xml: archive.readEntryText(entry.name) }));
  if (documents.length === 0) throw new Error("verbnet.invalid_archive:no_3_4_xml");
  return parseVerbNetXmlDocuments(documents, options);
}

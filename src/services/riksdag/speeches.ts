/** @fileoverview Complete speech candidates and exact retrieval-ID detail. @module services/riksdag/speeches */
import { z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, McpError, validationError } from '@cyanheads/mcp-ts-core/errors';
import { DOMParser, MIME_TYPE, Node, onWarningStopParsing } from '@xmldom/xmldom';
import { canonicalParty, canonicalRecordId, normalizeSpeechId } from './normalize.js';
import type { RiksdagService } from './riksdag-service.js';
import { htmlToMarkdown, revisionOf } from './text.js';
import type { ToolBudget } from './transport.js';
import {
  assertCompleteCount,
  collectionOf,
  optionalWireString,
  schemaInvalid,
  sourceUrl,
  wireCount,
} from './wire.js';

const wireSpeech = z.object({
  dok_id: z.string().min(1),
  anforande_nummer: z.string().regex(/^[1-9]\d*$/),
  dok_rm: optionalWireString,
  dok_titel: optionalWireString,
  dok_datum: optionalWireString,
  avsnittsrubrik: optionalWireString,
  underrubrik: optionalWireString,
  kammaraktivitet: optionalWireString,
  anforande_id: optionalWireString,
  talare: optionalWireString,
  parti: optionalWireString,
  intressent_id: optionalWireString,
  rel_dok_id: optionalWireString,
  replik: z.enum(['Y', 'N', '']).nullish(),
  anforandetext: optionalWireString,
  anforande_url_xml: optionalWireString,
  anforande_url_html: optionalWireString,
  protokoll_url_www: optionalWireString,
});
type WireSpeech = z.output<typeof wireSpeech>;
const listSchema = z.object({
  anforandelista: z.object({
    '@antal': wireCount,
    anforande: collectionOf(wireSpeech),
  }),
});
/** One JSON record, or every record of a doubled XML body; never none. */
const detailSchema = z.object({
  anforande: z.union([
    z.tuple([wireSpeech], wireSpeech),
    wireSpeech.transform((row): [WireSpeech] => [row]),
  ]),
});

/**
 * Strict XML 1.0: any parser warning or error stops the parse, so a body cut mid-record fails rather
 * than yielding the record read so far. Line ends follow XML 1.0; the parser's default also folds
 * U+0085, U+2028 and U+2029 into line feeds, which would alter published text.
 */
const xmlParser = new DOMParser({
  onError: onWarningStopParsing,
  normalizeLineEndings: (source) => source.replaceAll('\r\n', '\n').replaceAll('\r', '\n'),
});

/** Element children of a node, or `undefined` when it also holds anything but blank layout text. */
function childElements(node: Node | null): Node[] | undefined {
  const elements: Node[] = [];
  for (const child of node?.childNodes ?? []) {
    if (child.nodeType === Node.ELEMENT_NODE) elements.push(child);
    else if (child.nodeType !== Node.TEXT_NODE || child.textContent?.trim()) return undefined;
  }
  return elements;
}

/** One record's fields as published strings, or `undefined` unless every field is a distinct leaf. */
function xmlRecord(element: Node): Record<string, string> | undefined {
  const fields = new Map<string, string>();
  for (const field of childElements(element) ?? []) {
    const nested = Array.from(field.childNodes).some(
      (child) => child.nodeType === Node.ELEMENT_NODE,
    );
    if (nested || fields.has(field.nodeName)) return undefined;
    fields.set(field.nodeName, field.textContent ?? '');
  }
  return fields.size ? Object.fromEntries(fields) : undefined;
}

/**
 * Decodes the body the source serves for a speech it publishes twice: concatenated `<anforande>`
 * XML records under a JSON content type, read inside one wrapping root. Any other body returns
 * `undefined` and keeps the invalid-JSON failure; a malformed record body fails as malformed XML.
 */
function decodeSpeechXml(text: string): { anforande: Record<string, string>[] } | undefined {
  if (!text.trimStart().startsWith('<anforande>')) return undefined;
  let parsed: ReturnType<DOMParser['parseFromString']>;
  try {
    parsed = xmlParser.parseFromString(`<records>${text}</records>`, MIME_TYPE.XML_TEXT);
  } catch (cause) {
    throw new McpError(
      JsonRpcErrorCode.SerializationError,
      'Riksdagen returned malformed speech XML.',
      { reason: 'upstream_schema_invalid', retryable: false },
      { cause },
    );
  }
  const records = childElements(parsed.documentElement)?.map((element) =>
    element.nodeName === 'anforande' ? xmlRecord(element) : undefined,
  );
  return records?.length && records.every((record) => record !== undefined)
    ? { anforande: records }
    : undefined;
}

/** Source metadata preserves missing values and separates retrieval IDs from source UUIDs. */
export const speechSchema = z.object({
  speechId: z
    .string()
    .describe('Retrieval ID for get mode; protocol document ID and speech number.'),
  sourceSpeechId: z
    .string()
    .optional()
    .describe(
      'Source speech UUID, distinct from the retrieval ID; get mode selects with it when several speeches share one speechId.',
    ),
  protocolDocumentId: z.string().describe('Document ID of the chamber protocol.'),
  session: z.string().optional().describe('Published parliamentary session.'),
  protocolTitle: z.string().optional().describe('Published protocol title.'),
  memberId: z.string().optional().describe('Published member IID, including leading zeros.'),
  speaker: z.string().optional().describe('Published speaker name and title.'),
  party: z
    .string()
    .optional()
    .describe(
      'Party code in its riksdag_list_reference spelling or the published unlisted value. Omitted when the source supplies an office title in place of a party.',
    ),
  date: z.string().optional().describe('Published date or date-time with source precision.'),
  heading: z.string().optional().describe('Published debate heading.'),
  subheading: z.string().optional().describe('Published debate subheading.'),
  activity: z.string().optional().describe('Published chamber activity.'),
  reply: z.boolean().optional().describe('Whether the source explicitly marks this as a reply.'),
  relatedDocumentId: z
    .string()
    .optional()
    .describe(
      'Source-linked related document ID in canonical form, or a ", "-separated list for joint debates.',
    ),
  sourceUrl: z.string().describe('Fixed-origin speech detail source link.'),
  sourceHtmlUrl: z.string().optional().describe('Published speech HTML link.'),
  protocolUrl: z.string().optional().describe('Published protocol link and speech anchor.'),
});
/** Normalized speech metadata without text hydration. */
export type Speech = z.infer<typeof speechSchema>;

const OFFICE_TITLES: ReadonlySet<string> = new Set([
  'TALMANNEN',
  'FÖRSTE VICE TALMANNEN',
  'ANDRE VICE TALMANNEN',
  'TREDJE VICE TALMANNEN',
  'ÅLDERSPRESIDENTEN',
  'TJÄNSTGÖRANDE ÅLDERSPRESIDENTEN',
  'HANS MAJESTÄT KONUNGEN',
]);

/** Apply after identity checks and duplicate comparison have used the original canonical party. */
function omitOfficeParty(record: Speech): void {
  if (record.party !== undefined && OFFICE_TITLES.has(record.party.toUpperCase()))
    delete record.party;
}

function identityMismatch(): never {
  throw new McpError(
    JsonRpcErrorCode.SerializationError,
    'The source speech identity contradicts the requested identity.',
    { reason: 'upstream_identity_mismatch', retryable: false },
  );
}

/** Joint interpellation debates link several documents in one source `rel_dok_id` list. */
const RELATED_SEPARATOR = ', ';

/** Canonical record ID, or the source text of an element that is not one: a link never fails a search. */
function relatedElement(element: string): string {
  return canonicalRecordId(element) ?? element;
}

/** Whether any element of a speech's related-document list equals this canonical document ID. */
export function linksDocument(speech: Speech, documentId: string): boolean {
  return speech.relatedDocumentId?.split(RELATED_SEPARATOR).includes(documentId) ?? false;
}

function normalize(row: WireSpeech): Speech {
  const protocolDocumentId = row.dok_id.toUpperCase();
  const rawId = `${protocolDocumentId}-${row.anforande_nummer}`;
  let speechId: string;
  try {
    speechId = normalizeSpeechId(rawId);
  } catch {
    throw schemaInvalid('The source supplied an invalid speech retrieval identity.');
  }
  if (row.anforande_url_xml) {
    const url = new URL(sourceUrl(row.anforande_url_xml));
    if (
      url.origin !== 'https://data.riksdagen.se' ||
      url.pathname.toUpperCase() !== `/ANFORANDE/${speechId}`
    )
      identityMismatch();
  }
  if (row.intressent_id && !/^\d+$/.test(row.intressent_id))
    throw schemaInvalid('The source supplied an invalid member IID.');
  return {
    speechId,
    protocolDocumentId,
    sourceUrl: `https://data.riksdagen.se/anforande/${speechId}`,
    sourceSpeechId: row.anforande_id,
    session: row.dok_rm,
    protocolTitle: row.dok_titel,
    memberId: row.intressent_id,
    speaker: row.talare,
    // 1993/94 through 2009/10 publish every code in lowercase; copies then compare canonical codes.
    party: row.parti === undefined ? undefined : canonicalParty(row.parti),
    date: row.dok_datum,
    heading: row.avsnittsrubrik,
    subheading: row.underrubrik,
    activity: row.kammaraktivitet,
    reply: row.replik === 'Y' ? true : row.replik === 'N' ? false : undefined,
    relatedDocumentId: row.rel_dok_id
      ?.split(RELATED_SEPARATOR)
      .map(relatedElement)
      .join(RELATED_SEPARATOR),
    sourceHtmlUrl: row.anforande_url_html && sourceUrl(row.anforande_url_html),
    protocolUrl: row.protokoll_url_www && sourceUrl(row.protokoll_url_www),
  };
}

/** One published copy of a speech; a detail copy also carries the body get mode reads. */
interface SpeechCopy {
  body?: string | undefined;
  record: Speech;
}

/** Fields two copies of one speech must share: every normalized field except the source UUID. */
const SHARED_FIELDS = Object.keys(speechSchema.shape).filter(
  (key): key is Exclude<keyof Speech, 'sourceSpeechId'> => key !== 'sourceSpeechId',
);

/**
 * Whether two copies under one retrieval ID are the same speech: equal in their body and every read
 * field, except that one copy may leave out the related document the other links.
 */
function sameSpeech(a: SpeechCopy, b: SpeechCopy): boolean {
  return (
    a.body === b.body &&
    SHARED_FIELDS.every(
      (key) =>
        a.record[key] === b.record[key] ||
        (key === 'relatedDocumentId' &&
          (a.record[key] === undefined || b.record[key] === undefined)),
    )
  );
}

/** Case-insensitive comparison key for source speech UUIDs. */
function sourceSpeechIdKey(value: string): string {
  return value.toUpperCase();
}

/** Whether two optional source UUIDs name the same speech, ignoring case; absent values never match. */
export function sameSourceSpeechId(a: string | undefined, b: string | undefined): boolean {
  return a !== undefined && b !== undefined && sourceSpeechIdKey(a) === sourceSpeechIdKey(b);
}

/** Case-insensitive string order of source UUIDs (source spelling breaks ties), an absent UUID last. */
function bySourceSpeechId(a: Speech, b: Speech): number {
  const [left, right] = [a.sourceSpeechId, b.sourceSpeechId];
  if (left === right) return 0;
  if (left === undefined) return 1;
  if (right === undefined) return -1;
  const [leftKey, rightKey] = [sourceSpeechIdKey(left), sourceSpeechIdKey(right)];
  if (leftKey !== rightKey) return leftKey < rightKey ? -1 : 1;
  return left < right ? -1 : 1;
}

/**
 * The distinct speeches among the copies published under one retrieval ID, by source UUID. A copy
 * of a kept speech merges into it, keeping the lower UUID and the related document either copy
 * links, so the result, and every revision over it, is independent of row order. Distinct speeches
 * each need their own source UUID, the only value that tells them apart. `unlinkedCount` counts the
 * copies that leave out the related document a merged copy links, in any row order.
 */
function distinctSpeeches(copies: SpeechCopy[]): { speeches: SpeechCopy[]; unlinkedCount: number } {
  const kept: SpeechCopy[] = [];
  const merged: SpeechCopy[][] = [];
  for (const copy of copies.toSorted((a, b) => bySourceSpeechId(a.record, b.record))) {
    const index = kept.findIndex((speech) => sameSpeech(speech, copy));
    const speech = kept[index];
    if (speech === undefined) {
      kept.push(copy);
      merged.push([copy]);
      continue;
    }
    merged[index]?.push(copy);
    if (speech.record.relatedDocumentId === undefined && copy.record.relatedDocumentId)
      kept[index] = {
        ...speech,
        record: { ...speech.record, relatedDocumentId: copy.record.relatedDocumentId },
      };
  }
  const sourceIds = new Set(
    kept.map(({ record }) =>
      record.sourceSpeechId === undefined ? undefined : sourceSpeechIdKey(record.sourceSpeechId),
    ),
  );
  if (kept.length > 1 && (sourceIds.has(undefined) || sourceIds.size < kept.length))
    throw schemaInvalid('The source returned conflicting records under one speech retrieval ID.');
  const unlinkedCount = kept.reduce(
    (count, { record }, index) =>
      record.relatedDocumentId === undefined
        ? count
        : count +
          (merged[index] ?? []).filter((copy) => copy.record.relatedDocumentId === undefined)
            .length,
    0,
  );
  return { speeches: kept, unlinkedCount };
}

/** Verified narrowing applied before complete candidate acquisition. */
export interface SpeechFilters {
  memberId?: string;
  /** A `normalizeCode` result, compared with each row's canonical code. */
  party?: string;
  session: string;
  speechType: 'all' | 'speech';
}

/**
 * The most rows `anforandelista` returns for one list, whatever `sz` asks: a larger list arrives
 * cut to exactly this many with `@antal` equal to it.
 */
const SPEECH_LIST_ROW_CAP = 20_000;
const speechIdOrder = new Intl.Collator('en', { numeric: true });

/**
 * Validates the raw rows (count and saturation included), then collapses speeches the source lists
 * twice, so every reader of the candidate set sees each speech once, ordered by retrieval ID and
 * source UUID. `sharedSpeechIds` holds the retrieval IDs that list several distinct speeches.
 * `collapsedCount` counts copies identical apart from the source UUID; `unlinkedCount` counts the
 * copies merged into one that links the related document they leave out.
 */
function validateList(data: z.output<typeof listSchema>, filters: SpeechFilters) {
  const rows = data.anforandelista.anforande;
  assertCompleteCount(rows, data.anforandelista['@antal'], SPEECH_LIST_ROW_CAP);
  const copies = new Map<string, SpeechCopy[]>();
  for (const row of rows.map(normalize)) {
    if (
      (row.session !== undefined && row.session !== filters.session) ||
      (filters.memberId !== undefined &&
        row.memberId !== undefined &&
        row.memberId !== filters.memberId) ||
      (filters.party !== undefined && row.party !== undefined && row.party !== filters.party) ||
      (filters.speechType === 'speech' && row.reply === true)
    )
      identityMismatch();
    const group = copies.get(row.speechId);
    if (group) group.push({ record: row });
    else copies.set(row.speechId, [{ record: row }]);
  }
  const records: Speech[] = [];
  const sharedSpeechIds = new Set<string>();
  let unlinkedCount = 0;
  for (const [speechId, group] of copies) {
    const distinct =
      group.length > 1 ? distinctSpeeches(group) : { speeches: group, unlinkedCount: 0 };
    unlinkedCount += distinct.unlinkedCount;
    if (distinct.speeches.length > 1) sharedSpeechIds.add(speechId);
    for (const { record } of distinct.speeches) records.push(record);
  }
  records.sort((a, b) => speechIdOrder.compare(a.speechId, b.speechId) || bySourceSpeechId(a, b));
  return {
    records,
    collapsedCount: rows.length - records.length - unlinkedCount,
    unlinkedCount,
    sharedSpeechIds,
  };
}

/** Immutable, ordered candidate set and the digest used by all its local pages. */
export interface PreparedSpeechList {
  readonly collapsedCount: number;
  readonly isSharedSpeechId: (id: string) => boolean;
  readonly narrowedUpstream: boolean;
  readonly records: readonly Readonly<Speech>[];
  readonly revision: string;
  readonly unlinkedCount: number;
}

/** Estimate retained memory for string payloads, including UTF-16, headers and alignment. */
const retainedStringBytes = (value: string) => 40 + 2 * value.length;

async function prepareList(wire: z.output<typeof listSchema>, filters: SpeechFilters) {
  // Cloning detaches strings from the large parsed response, whose JSON can back sliced strings.
  const { records, collapsedCount, unlinkedCount, sharedSpeechIds } = structuredClone(
    validateList(wire, filters),
  );
  // Include the array, snapshot, cache metadata and set, even when there are no rows.
  let sizeBytes = 1024;
  for (const record of records) {
    omitOfficeParty(record);
    Object.freeze(record);
    // Object header and array slot, plus storage for each own property and string.
    sizeBytes += 48;
    for (const value of Object.values(record))
      sizeBytes += 16 + (typeof value === 'string' ? retainedStringBytes(value) : 0);
  }
  for (const id of sharedSpeechIds) sizeBytes += 48 + retainedStringBytes(id);

  const revision = await revisionOf(records);
  const data: PreparedSpeechList = Object.freeze({
    records: Object.freeze(records),
    collapsedCount,
    unlinkedCount,
    revision,
    isSharedSpeechId: sharedSpeechIds.has.bind(sharedSpeechIds),
    narrowedUpstream: Boolean(filters.memberId || filters.party || filters.speechType === 'speech'),
  });
  return { data, sizeBytes: sizeBytes + retainedStringBytes(revision) };
}

/** Fetches one complete bounded candidate set; ignored remote paging is never attempted. */
export async function loadSpeechCandidates(
  service: RiksdagService,
  budget: ToolBudget,
  filters: SpeechFilters,
) {
  const loaded = await service.loadPreparedSpeechList(
    {
      path: '/anforandelista/',
      query: {
        utformat: 'json',
        rm: filters.session,
        iid: filters.memberId,
        parti: filters.party,
        anftyp: filters.speechType === 'speech' ? 'Nej' : undefined,
        sz: 50000,
      },
      schema: listSchema,
      ttlMs: 120000,
    },
    budget,
    (data) => prepareList(data, filters),
  );
  if (!loaded.found)
    throw schemaInvalid('The speech candidate endpoint did not return its list wrapper.');
  return { ...loaded.data, retrievedAt: loaded.retrievedAt };
}

/** Every record must be the requested speech; copies collapse under the list's rule, body included. */
function validateDetail(data: z.output<typeof detailSchema>, speechId: string): SpeechCopy[] {
  const copies = data.anforande.map((row): SpeechCopy => {
    const record = normalize(row);
    if (record.speechId !== speechId) identityMismatch();
    return { record, body: row.anforandetext };
  });
  return copies.length > 1 ? distinctSpeeches(copies).speeches : copies;
}

/** Returns one of a detail's distinct records, or `undefined` when none answers the caller. */
type SpeechSelector = (records: readonly Speech[]) => Speech | undefined;

/** A detail's selected record and body, or a miss that lists the source UUIDs `select` passed over. */
export type SpeechDetail =
  | { found: false; retrievedAt: string; sourceSpeechIds?: string[] }
  | { found: true; record: Speech; text?: string; recordCount: number; retrievedAt: string };

/** The only record of a detail; several distinct speeches need the caller's source UUID. */
function soleRecord(records: readonly Speech[], speechId: string): Speech {
  const [only, ...others] = records;
  if (only && !others.length) return only;
  const sourceIds = records.flatMap(({ sourceSpeechId }) => sourceSpeechId ?? []);
  throw validationError(
    `The source lists ${records.length} distinct speeches under speechId ${speechId}; sourceSpeechId selects one: ${sourceIds.join(', ')}.`,
    { reason: 'ambiguous_speech_id', retryable: false },
    { literals: [speechId, ...sourceIds] },
  );
}

/**
 * Resolves only fixed-route retrieval IDs and converts the selected record's published body once.
 * A speech the source publishes twice arrives as doubled XML on this route and collapses like its
 * list rows; distinct speeches under one retrieval ID stay apart, and `select` picks one, by
 * default the only one (several fail `ambiguous_speech_id`).
 */
export async function loadSpeechDetail(
  service: RiksdagService,
  budget: ToolBudget,
  speechId: string,
  select?: SpeechSelector,
): Promise<SpeechDetail> {
  const loaded = await service.loadJson(
    {
      path: `/anforande/${speechId}.json`,
      schema: detailSchema,
      decodeNonJson: decodeSpeechXml,
      expected404: true,
      expectedEmpty200: true,
      ttlMs: 300000,
      cacheable: (data) => {
        validateDetail(data, speechId);
        return true;
      },
    },
    budget,
  );
  if (!loaded.found) return loaded;
  const copies = validateDetail(loaded.data, speechId);
  budget.check();
  const records = copies.map(({ record }) => record);
  const selected = select ? select(records) : soleRecord(records, speechId);
  const copy = copies.find(({ record }) => record === selected);
  if (!copy)
    return {
      found: false,
      retrievedAt: loaded.retrievedAt,
      sourceSpeechIds: records.flatMap(({ sourceSpeechId }) => sourceSpeechId ?? []),
    };
  const text = copy.body === undefined ? undefined : htmlToMarkdown(copy.body);
  budget.check();
  omitOfficeParty(copy.record);
  return {
    found: true,
    record: copy.record,
    ...(text === undefined ? {} : { text }),
    recordCount: copies.length,
    retrievedAt: loaded.retrievedAt,
  };
}

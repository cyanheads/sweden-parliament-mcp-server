/** @fileoverview Strict source identifier and local filter normalization. @module services/riksdag/normalize */
import { z } from '@cyanheads/mcp-ts-core';
import { validationError } from '@cyanheads/mcp-ts-core/errors';
import { REFERENCE_TABLES, type ReferenceEntry, type ReferenceTopic } from './reference-data.js';

/** Trim optional input; whitespace-only values are unset. */
export function optionalString(value: string | undefined): string | undefined {
  return value?.trim() || undefined;
}

/**
 * The message a normalizer raises for a format, shared with that format's `formatString` schema.
 * `field` names the caller's input field where it differs from the format name.
 */
function formatMessage(format: string, field = format): string {
  return format === 'session'
    ? `Invalid ${field}; use YYYY/YY, consecutive YYYY/YYYY, or a calendar year YYYY.`
    : format === 'date'
      ? `Invalid ${field}; use a valid Gregorian date in YYYY-MM-DD format.`
      : format === 'date range'
        ? 'Invalid date range; dateFrom must be on or before dateTo.'
        : `Invalid ${field}; use riksdag_list_reference to check its format or code.`;
}

function invalid(format: string, field = format): never {
  throw validationError(formatMessage(format, field), { reason: 'invalid_filter', field });
}

/** Caller-input formats that carry a raw-input JSON Schema pattern. */
export type InputFormat = 'session' | 'date' | 'memberId' | 'documentId' | 'speechId' | 'report';

/**
 * Pattern sources are plain string literals with doubled backslashes so the advertised pattern stays
 * ASCII: vitest's transform rewrites a `\uXXXX` escape inside `String.raw` or a regex literal to the
 * literal character.
 */
const SWEDISH_LETTERS = 'A-Za-z\\u00C5\\u00C4\\u00D6\\u00E5\\u00E4\\u00F6';
/** Combining diaeresis and ring above: decomposed ä, ö and å, which NFC composes. */
const COMBINING_MARKS = '\\u0308\\u030A';
/** KELVIN SIGN and ANGSTROM SIGN, which NFC maps to K and Å. */
const NFC_LETTERS = '\\u212A\\u212B';
/** Document IDs also admit LONG S, which the `iu` normalizer matches by case folding to s. */
const DOCUMENT_LETTERS = `${SWEDISH_LETTERS}${NFC_LETTERS}\\u017F`;
const REPORT_LETTERS = `${SWEDISH_LETTERS}${NFC_LETTERS}`;
/** Vote-record prefixes are ASCII; KELVIN SIGN is the one character NFC maps to an ASCII letter. */
const VOTE_RECORD_LETTERS = 'A-Za-z\\u212A';
const SESSION_CORE = '[1-9]\\d{3}(?:/(?:\\d{2}|[1-9]\\d{3}))?';

/**
 * Each format's accepted forms as written by the caller, before trim and NFC. Case is spelled out
 * because Zod emits `regex.source` without flags. A core admits every value its normalizer accepts;
 * the value checks (session arithmetic, calendar dates, report-session agreement, which composed
 * letters are Swedish) stay with the normalizer.
 */
const FORMAT_CORES: Record<InputFormat, string> = {
  session: SESSION_CORE,
  date: '[1-9]\\d{3}-\\d{2}-\\d{2}',
  memberId: '\\d+',
  speechId: '[A-Za-z][A-Za-z0-9]09\\d+-[1-9]\\d*',
  documentId: `[${DOCUMENT_LETTERS}][${DOCUMENT_LETTERS}0-9${COMBINING_MARKS}]{3,}|[${VOTE_RECORD_LETTERS}][${VOTE_RECORD_LETTERS}0-9]19\\d{4}-[1-9]\\d*|[Ss][Ff][Ss]-[Nn]?[1-9]\\d{3}-[1-9]\\d*|(?:[Ss][Ff][Ss]\\s+)?[Nn]?[1-9]\\d{3}:[1-9]\\d*`,
  report: `(?:${SESSION_CORE}\\s*:\\s*)?[${REPORT_LETTERS}][${REPORT_LETTERS}${COMBINING_MARKS}]*[1-9]\\d*`,
};

/**
 * A string schema whose flag-free `pattern` admits every raw value the format's normalizer accepts,
 * surrounding whitespace included (JS `\s` is exactly the `trim()` set). `blank` also admits `''` and
 * whitespace-only values. A mismatch carries the normalizer's format message, naming `field` when
 * the caller's field is not named for its format. The body owns its trailing whitespace so a
 * blank-admitting pattern never runs two adjacent `\s*`; normalize-pattern-timing.test.ts pins the
 * CPU bound.
 */
export function formatString(
  format: InputFormat,
  options: { blank: boolean; field?: string },
): z.ZodString {
  const core = FORMAT_CORES[format];
  const pattern = options.blank ? `^\\s*(?:(?:${core})\\s*)?$` : `^\\s*(?:${core})\\s*$`;
  return z.string().regex(new RegExp(pattern), formatMessage(format, options.field));
}

function exactKey(value: string): string {
  return value.trim().normalize('NFC').toLocaleLowerCase('sv-SE');
}

/** Canonical decomposition without combining marks: FöU becomes FoU. */
function withoutDiacritics(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '');
}

/**
 * The committee code each ASCII spelling of a Swedish-letter code stands for, keyed like
 * `exactKey` (fou → FöU, ufou → UFöU). Derived from the bundled table; normalize.test.ts pins that
 * every spelling is ASCII, unique, and equal to no ASCII code.
 */
const COMMITTEE_FOLDS: ReadonlyMap<string, string> = new Map(
  REFERENCE_TABLES.committees.flatMap((row) => {
    const ascii = withoutDiacritics(row.code);
    return ascii === row.code ? [] : [[exactKey(ascii), row.code] as const];
  }),
);

function uniqueCode(rows: readonly ReferenceEntry[]): string | undefined {
  const codes = new Set(rows.map((row) => row.code));
  return codes.size === 1 ? [...codes][0] : undefined;
}

/**
 * Resolve a code or unique exact Swedish/available English label, preserving official code
 * spelling. A committee code typed without its Swedish letter resolves to that code (fou → FöU).
 * `field` names the caller's input field in the rejection.
 */
export function normalizeCode(
  value: string,
  topic: 'document_types' | 'committees' | 'parties' | 'constituencies',
  field: string = topic,
): string {
  const key = exactKey(value);
  const rows = REFERENCE_TABLES[topic];
  return (
    uniqueCode(rows.filter((row) => exactKey(row.code) === key)) ??
    (topic === 'committees' ? COMMITTEE_FOLDS.get(key) : undefined) ??
    uniqueCode(
      rows.filter(
        (row) =>
          // The catalog lists sfst as a top-level type with the SFS label, but document
          // search publishes it as a subtype. Its code still resolves in the first lookup.
          (topic !== 'document_types' || (row.subtype === '' && row.code !== 'sfst')) &&
          [row.labelSv, row.labelEn].some(
            (label) => label !== undefined && exactKey(label) === key,
          ),
      ),
    ) ??
    invalid(topic, field)
  );
}

/** Each bundled party code by its `exactKey`, the key `normalizeCode` matches a filter code by. */
const PARTY_CODES: ReadonlyMap<string, string> = new Map(
  REFERENCE_TABLES.parties.map((row) => [exactKey(row.code), row.code]),
);

/**
 * A published party code in the bundled table's spelling (`fp` → `FP`, `kds` → `KDS`); a code
 * outside the table keeps its published spelling, so an unlisted code never fails a call.
 *
 * Every check of a requested party against a row compares this canonical row code with the filter
 * `normalizeCode` returned. That equality holds only while no non-canonical form of the filter can
 * reach it: every party filter passes through `normalizeCode`, which returns table spellings only,
 * and the speech, vote and register routes answer a code only with rows carrying it, in either
 * case. A route answering one code with another code's rows would break it; `dokumentlista` does
 * (Folkpartiet under L), so document search maps its filter ({@link documentSearchParty}) and its
 * rows carry no party to compare.
 */
export function canonicalParty(value: string): string {
  return PARTY_CODES.get(exactKey(value)) ?? value;
}

/** The Swedish name of a bundled party code. */
function partyLabel(code: string): string {
  const row = REFERENCE_TABLES.parties.find((entry) => entry.code === code);
  if (!row) throw new Error(`Party ${code} is missing from the bundled reference table.`);
  return row.labelSv;
}

/** A party code and its Swedish name, `FP (Folkpartiet liberalerna)`. */
function partyName(code: string): string {
  return `${code} (${partyLabel(code)})`;
}

/** The sources a party filter reaches, as rename notices name them. */
type PartyRoute = 'speeches' | 'votes' | 'register';

/**
 * A rename the sources keep as two codes: rows carry `before` in sessions starting through
 * `beforeThrough` and `after` in sessions starting from `afterFrom`, so 2015/16 carries both FP and
 * L. `routes` are the sources holding rows under both codes: the member register keeps each
 * member's latest code, FP on members who left before the rename and L on those who stayed, and KDS
 * predates vote coverage and the register.
 */
interface PartyRename {
  after: string;
  afterFrom: number;
  before: string;
  beforeThrough: number;
  routes: readonly PartyRoute[];
}
const PARTY_RENAMES: readonly PartyRename[] = [
  {
    before: 'FP',
    after: 'L',
    beforeThrough: 2015,
    afterFrom: 2015,
    routes: ['speeches', 'votes', 'register'],
  },
  { before: 'KDS', after: 'KD', beforeThrough: 1995, afterFrom: 1996, routes: ['speeches'] },
];

/** The `YYYY/YY` session starting in `year`. */
function sessionStarting(year: number): string {
  return `${year}/${String((year + 1) % 100).padStart(2, '0')}`;
}

/**
 * A notice naming the other code of a renamed party when the filter misses rows published under
 * it: the new code in a session that still carries the old one, the old code in a session that
 * already carries the new one, either code in an all-register member search, and the old code in a
 * service-register search, which holds no record under it. `party` is a `normalizeCode` result and
 * `session` a `normalizeSession` result, which starts with its year.
 */
export function partyRenameNotice(
  party: string,
  scope:
    | { route: 'speeches' | 'votes'; session: string }
    | { route: 'register'; register: 'service' | 'all' },
): string | undefined {
  const rename = PARTY_RENAMES.find(
    ({ before, after, routes }) =>
      (party === before || party === after) && routes.includes(scope.route),
  );
  if (rename === undefined) return undefined;
  const { before, after, beforeThrough, afterFrom } = rename;
  if (scope.route === 'register') {
    if (scope.register === 'service')
      return party === before
        ? `The service register holds no record under the former code ${partyName(before)}: ${partyLabel(before)}'s serving members carry the new code ${partyName(after)}; repeat the call with party ${after}.`
        : undefined;
    return party === after
      ? `The register keeps one party code per member, the latest: ${partyLabel(after)}'s members who left before its rename carry the former code ${partyName(before)}; repeat the call with party ${before} for them.`
      : `The register keeps one party code per member, the latest: ${partyLabel(before)}'s members who stayed through its rename carry the new code ${partyName(after)}; repeat the call with party ${after} for them.`;
  }
  const start = Number(scope.session.slice(0, 4));
  const rows = scope.route === 'speeches' ? 'speeches' : 'main votes';
  if (party === after && start <= beforeThrough)
    return `${partyLabel(after)}'s ${rows} from before its rename carry the former code ${partyName(before)}, in sessions through ${sessionStarting(beforeThrough)}; repeat the call with party ${before} for them.`;
  if (party === before && start >= afterFrom)
    return `${partyLabel(before)}'s ${rows} from after its rename carry the new code ${partyName(after)}, from ${sessionStarting(afterFrom)} on; repeat the call with party ${after} for them.`;
  return undefined;
}

/**
 * Party codes `dokumentlista` files under another code: Folkpartiet under L and KDS under KD, while
 * NYD and VPK keep their own. Per code, never "historical to successor".
 */
const DOCUMENT_SEARCH_PARTIES: ReadonlyMap<string, string> = new Map([
  ['FP', 'L'],
  ['KDS', 'KD'],
]);

/** The code document search sends for a `normalizeCode` party filter, with a notice when it differs. */
export function documentSearchParty(code: string): { code: string; notice?: string } {
  const sent = DOCUMENT_SEARCH_PARTIES.get(code);
  return sent === undefined
    ? { code }
    : {
        code: sent,
        notice: `Document search files the documents of party ${partyName(code)} under its successor ${partyName(sent)}, so the search sent party ${sent}; ${sent} also covers the party's documents from after the rename.`,
      };
}

/** Normalize published sessions, permitting well-formed sessions newer than the snapshot. */
export function normalizeSession(value: string): string {
  const session = value.trim();
  if (/^[1-9]\d{3}$/.test(session)) return session;
  const match = /^([1-9]\d{3})\/(\d{2}|[1-9]\d{3})$/.exec(session);
  if (!match) return invalid('session');
  const [, startYear = '', end = ''] = match;
  const start = Number(startYear);
  if (start === 1999 && (end === '00' || end === '2000')) return '1999/2000';
  const expectedEnd = end.length === 4 ? start + 1 : (start + 1) % 100;
  if (Number(end) !== expectedEnd) return invalid('session');
  return `${startYear}/${String((start + 1) % 100).padStart(2, '0')}`;
}

/** An ordinary document ID: a letter, then three or more letters or digits, Swedish letters included. */
const ORDINARY_DOCUMENT_ID = /^[a-zåäö][a-zåäö0-9]{3,}$/iu;

/**
 * The canonical spelling of an ordinary document ID, a vote-record ID (session code, series 19,
 * four digits and a positive number: `H6190118-1`) or an unambiguous SFS alias (`sfs-YYYY-N`,
 * `SFS YYYY:N`, `YYYY:N`), including the source's N-prefixed SFS numbers (`sfs-N2026-7`,
 * `SFS N2026:7`, `N2026:7`); undefined for any other value. This is the caller-input grammar.
 */
export function canonicalDocumentId(value: string): string | undefined {
  const id = value.trim().normalize('NFC');
  const sfs =
    /^sfs-(n?)([1-9]\d{3})-([1-9]\d*)$/i.exec(id) ??
    /^(?:sfs\s+)?(n?)([1-9]\d{3}):([1-9]\d*)$/i.exec(id);
  if (sfs) {
    const [, series, year, number] = sfs;
    return `sfs-${series ? 'N' : ''}${year}-${number}`;
  }
  return ORDINARY_DOCUMENT_ID.test(id) || /^[a-z][a-z0-9]19\d{4}-[1-9]\d*$/i.test(id)
    ? id.toUpperCase()
    : undefined;
}

/**
 * Pre-1912 SFS record IDs the source publishes outside the caller grammar: leading-zero numbers
 * (`sfs-1757-0119`), part numbers (`sfs-1736-0123 1`), page refs (`sfs-1904-48s1`,
 * `sfs-1904-48 s.1`, `sfs-1829-49 s. 279`), and supplements (`sfs-1899-bih. 25`,
 * `sfs-1901-bih. 56 s. 1`). Disjoint branch starts keep matching strictly linear-time; spelled-out
 * ASCII letters exclude non-ASCII case folds such as LONG S.
 */
const HISTORICAL_SFS_ID =
  /^[Ss][Ff][Ss]-[1-9]\d{3}-(?:0\d+(?: [1-9]\d*)?|[1-9]\d*(?: [1-9]\d*| ?[Ss]\.? ?[1-9]\d*)|[Bb][Ii][Hh]\. [1-9]\d*(?: [Ss]\. ?[1-9]\d*)?)$/;

/**
 * The canonical spelling of a document ID as source records carry it: every
 * {@link canonicalDocumentId} form, a pre-1912 historical SFS record ID (lowercased, preserving
 * exact spacing and dots), or an ordinary document ID followed by one `-` or `_` and ASCII
 * letters or digits (`H3C120160205ur-fs`, `H4A4170517-1`, `GU0L39_5OOQ`), uppercased; undefined for
 * any other value. The extra forms are wider than the caller-input grammar, which
 * `normalizeDocumentId` and the advertised input pattern keep.
 */
export function canonicalRecordId(value: string): string | undefined {
  const canonical = canonicalDocumentId(value);
  if (canonical !== undefined) return canonical;
  const id = value.trim().normalize('NFC');
  if (HISTORICAL_SFS_ID.test(id)) return id.toLowerCase();
  const separator = id.search(/[-_]/);
  return separator !== -1 &&
    ORDINARY_DOCUMENT_ID.test(id.slice(0, separator)) &&
    // Spelled-out ASCII ranges: an `iu` class would also admit LONG S, which case-folds to s.
    /^[A-Za-z0-9]+$/.test(id.slice(separator + 1))
    ? id.toUpperCase()
    : undefined;
}

/** {@link canonicalDocumentId} for caller input; `field` names the caller's input field in the rejection. */
export function normalizeDocumentId(value: string, field = 'documentId'): string {
  return canonicalDocumentId(value) ?? invalid('documentId', field);
}

/** Preserve numeric member identifiers byte-for-byte after trimming, including leading zeros. */
export function normalizeMemberId(value: string): string {
  const id = value.trim();
  if (!/^\d+$/.test(id)) return invalid('memberId');
  return id;
}

/** Accept retrieval IDs only: protocol document ID followed by a positive speech number. */
export function normalizeSpeechId(value: string): string {
  const match = /^([a-z][a-z0-9]{3,})-([1-9]\d*)$/i.exec(value.trim());
  const protocolId = match?.[1];
  if (protocolId === undefined || !/^[a-z0-9]{2}09\d+$/i.test(protocolId))
    return invalid('speechId');
  return `${protocolId.toUpperCase()}-${match?.[2]}`;
}

/** An NFC designation's letter prefix and number, each part trimmed, after the session-prefix check. */
function reportParts(value: string, session: string): { prefix: string; number: string } {
  const parts = value
    .normalize('NFC')
    .split(':')
    .map((part) => part.trim());
  if (parts.length > 2) return invalid('report');
  const firstPart = parts[0] ?? invalid('report');
  if (parts.length === 2 && normalizeSession(firstPart) !== normalizeSession(session))
    return invalid('report session');
  const match = /^([a-zåäö]+)([1-9]\d*)$/i.exec(parts.at(-1) ?? '');
  if (!match) return invalid('report');
  const [, prefix = '', number = ''] = match;
  return { prefix, number };
}

/**
 * The comparable key of a report designation as written (FöU1 → FÖU1), rejecting a disagreeing
 * composite session prefix. Source designations compare through this, never folded.
 */
export function reportDesignationKey(value: string, session: string): string {
  const { prefix, number } = reportParts(value, session);
  return `${prefix.toUpperCase()}${number}`;
}

/**
 * {@link reportDesignationKey} for caller input, where a committee prefix typed without its
 * Swedish letter keys as that committee's designation (fou17 → FÖU17, as föu17 does).
 */
export function normalizeReport(value: string, session: string): string {
  const { prefix, number } = reportParts(value, session);
  return `${(COMMITTEE_FOLDS.get(exactKey(prefix)) ?? prefix).toUpperCase()}${number}`;
}

/** Validate an actual Gregorian ISO date (YYYY-MM-DD) without JS date overflow; undefined if invalid. */
export function parseIsoDate(value: string): string | undefined {
  const date = value.trim();
  const match = /^([1-9]\d{3})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const lengths = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const monthLength = lengths[month - 1];
  if (monthLength === undefined || day < 1 || day > monthLength) return undefined;
  return date;
}

/** Validate an actual Gregorian ISO date without JavaScript date overflow; `field` names the caller's input field in the rejection. */
export function normalizeDate(value: string, field = 'date'): string {
  return parseIsoDate(value) ?? invalid('date', field);
}

/** Normalize optional inclusive date bounds and reject reversed intervals. */
export function normalizeDateRange(
  from: string | undefined,
  to: string | undefined,
): { dateFrom?: string; dateTo?: string } {
  const trimmedFrom = optionalString(from);
  const trimmedTo = optionalString(to);
  const dateFrom = trimmedFrom === undefined ? undefined : normalizeDate(trimmedFrom, 'dateFrom');
  const dateTo = trimmedTo === undefined ? undefined : normalizeDate(trimmedTo, 'dateTo');
  if (dateFrom !== undefined && dateTo !== undefined && dateFrom > dateTo)
    return invalid('date range');
  return {
    ...(dateFrom === undefined ? {} : { dateFrom }),
    ...(dateTo === undefined ? {} : { dateTo }),
  };
}

function searchable(value: string): string {
  return withoutDiacritics(value)
    .toLocaleLowerCase('sv-SE')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Normalize case/diacritics and punctuation into deduplicated tokens; reject punctuation-only filters. */
export function normalizeTokens(value: string): string[] {
  const tokens = [...new Set(searchable(value).split(/\s+/u).filter(Boolean))];
  if (tokens.length === 0) return invalid('name or heading filter');
  return tokens;
}

/** Match every normalized token as a substring of the combined name or heading text. */
export function matchesAllTokens(value: string, tokens: readonly string[]): boolean {
  const normalized = searchable(value);
  return tokens.every((token) => normalized.includes(token));
}

/** Runtime guard for topic names used by callers without an input schema. */
export function isReferenceTopic(value: string): value is ReferenceTopic {
  return Object.hasOwn(REFERENCE_TABLES, value);
}

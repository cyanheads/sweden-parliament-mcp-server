/** @fileoverview Complete-session speech discovery and canonical text retrieval. @module mcp-server/tools/definitions/search-speeches.tool */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import {
  formatString,
  matchesAllTokens,
  normalizeCode,
  normalizeDocumentId,
  normalizeMemberId,
  normalizeSession,
  normalizeSpeechId,
  normalizeTokens,
  optionalString,
  partyRenameNotice,
} from '../../../services/riksdag/normalize.js';
import {
  effectiveQuery,
  formatExact,
  type SuccessEnrichment,
  successEnrichment,
  successEnrichmentTrailer,
  toolCallSchema,
} from '../../../services/riksdag/output.js';
import { pageText } from '../../../services/riksdag/pagination.js';
import {
  getRiksdagService,
  type RiksdagService,
} from '../../../services/riksdag/riksdag-service.js';
import {
  linksDocument,
  loadSpeechCandidates,
  loadSpeechDetail,
  type Speech,
  type SpeechDetail,
  sameSourceSpeechId,
  speechSchema,
} from '../../../services/riksdag/speeches.js';
import { assertRevision, codePointLength, revisionOf } from '../../../services/riksdag/text.js';
import { createToolBudget, type ToolBudget } from '../../../services/riksdag/transport.js';

const argsSchema = z.object({
  mode: z
    .enum(['search', 'get'])
    .optional()
    .describe('Search by default; get reads one retrieval speechId.'),
  session: formatString('session', { blank: true })
    .optional()
    .describe('Required in search mode; parliamentary session such as 2024/25.'),
  headingContains: z
    .string()
    .optional()
    .describe(
      'Search only: all-token local heading and subheading filter, ignoring case and diacritics; never body search.',
    ),
  relatedDocumentId: formatString('documentId', { blank: true, field: 'relatedDocumentId' })
    .optional()
    .describe(
      'Search only: report (bet) or interpellation (ip) document ID; returns the speeches the source links to it, case-insensitively, including joint debates linking several documents. A resumed debate’s later segments can lack the link; check headingContains with the report title.',
    ),
  memberId: formatString('memberId', { blank: true })
    .optional()
    .describe('Search only: numeric memberId from riksdag_search_members, keeping leading zeros.'),
  party: z
    .string()
    .optional()
    .describe(
      'Search only: party code or exact reference label from riksdag_list_reference parties, historical codes such as FP included; a renamed party’s rows keep the code of their time.',
    ),
  speechType: z
    .enum(['all', 'speech'])
    .optional()
    .describe('Search only: all by default; speech excludes replies.'),
  offset: z.number().int().min(0).optional().describe('Search only: local row offset, default 0.'),
  limit: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe('Search only: requested rows, default 5 and applied maximum 100.'),
  textCount: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe(
      'Search only: speeches to hydrate with text, default 1, maximum 5; 0 for metadata only.',
    ),
  speechId: formatString('speechId', { blank: true })
    .optional()
    .describe(
      'Required in get mode: retrieval ID copied from a search item, never the source UUID.',
    ),
  sourceSpeechId: z
    .string()
    .optional()
    .describe(
      'Get only: sourceSpeechId copied from a search item, selecting one of several distinct speeches that share its speechId.',
    ),
  textOffset: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe('Get only: Unicode code-point offset, default 0.'),
  textLength: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe('Get only: Unicode code points per text page, default 8000.'),
  revision: z
    .string()
    .optional()
    .describe('Search candidate revision or get textRevision copied from the preceding page.'),
});
const textFields = {
  textState: z
    .enum(['included', 'not_requested', 'unavailable', 'failed'])
    .describe('Whether text is included, deferred, unpublished or failed to load.'),
  text: z.string().optional().describe('Canonical Markdown body page, code-point exact.'),
  textOffset: z.number().optional().describe('Applied code-point offset.'),
  textTotalLength: z.number().optional().describe('Total canonical body length, code points.'),
  textReturnedLength: z.number().optional().describe('Code points returned in this page.'),
  textHasMore: z.boolean().optional().describe('Whether canonical body text remains.'),
  textRevision: z
    .string()
    .optional()
    .describe('Revision of the normalized detail record and canonical body.'),
  nextTextCall: toolCallSchema('riksdag_search_speeches')
    .optional()
    .describe('Get call for deferred or remaining body text.'),
  textFailure: z
    .object({
      code: z.number().describe('Transient upstream error code.'),
      reason: z.string().describe('Stable transient failure reason.'),
      recovery: z.string().describe('How to retry this speech detail.'),
    })
    .optional()
    .describe('Explicit transient detail failure; never an empty-body assertion.'),
};
/** Output-only and shared by `item` and `items[]`; the id emits it once under `$defs`. */
const itemSchema = speechSchema.extend(textFields).meta({
  id: 'RiksdagSpeechItem',
  description: 'Speech metadata and explicit text retrieval state.',
});
type Item = z.infer<typeof itemSchema>;

/** A get call; optional arguments appear only when set, after the retrieval ID. */
function getCall(
  speechId: string,
  {
    sourceSpeechId,
    textOffset,
    revision,
    textLength,
  }: {
    revision?: string;
    sourceSpeechId?: string | undefined;
    textLength?: number | undefined;
    textOffset?: number;
  } = {},
) {
  return {
    toolName: 'riksdag_search_speeches' as const,
    args: {
      mode: 'get' as const,
      speechId,
      ...(sourceSpeechId === undefined ? {} : { sourceSpeechId }),
      ...(textOffset === undefined ? {} : { textOffset }),
      ...(revision === undefined ? {} : { revision }),
      ...(textLength === undefined ? {} : { textLength }),
    },
  };
}

/** A text page request; a set `sourceSpeechId` rides the page's continuation. */
interface TextPage {
  expectedRevision?: string | undefined;
  length?: number | undefined;
  offset: number;
  sourceSpeechId?: string | undefined;
}

/**
 * One canonical body page of a found detail record on a metadata base: the detail record in get
 * mode, the search row in hydration. The revision always covers the detail record and body, the
 * value get mode recomputes, so a hydrated `nextTextCall` continues unchanged.
 */
async function detailPage(
  metadata: Speech,
  loaded: Extract<SpeechDetail, { found: true }>,
  { offset, length, expectedRevision, sourceSpeechId }: TextPage,
  enrichment: SuccessEnrichment,
  budget: ToolBudget,
): Promise<Item> {
  const revision = await revisionOf({ ...loaded.record, text: loaded.text });
  assertRevision(expectedRevision, revision);
  budget.check();
  if (loaded.text === undefined || loaded.text.trim() === '')
    return { ...metadata, textState: 'unavailable', textRevision: revision };
  const total = codePointLength(loaded.text);
  return pageText({
    text: loaded.text,
    offset,
    ...(length === undefined ? {} : { length }),
    enrichment,
    budget,
    build: (text, returnedLength): Item => {
      const hasMore = offset + returnedLength < total;
      return {
        ...metadata,
        textState: 'included',
        text,
        textOffset: offset,
        textTotalLength: total,
        textReturnedLength: returnedLength,
        textHasMore: hasMore,
        textRevision: revision,
        ...(hasMore
          ? {
              nextTextCall: getCall(loaded.record.speechId, {
                sourceSpeechId,
                textOffset: offset + returnedLength,
                revision,
                textLength: length,
              }),
            }
          : {}),
      };
    },
  });
}

function transient(error: unknown): error is McpError {
  return (
    error instanceof McpError &&
    [
      JsonRpcErrorCode.ServiceUnavailable,
      JsonRpcErrorCode.RateLimited,
      JsonRpcErrorCode.Timeout,
    ].includes(error.code) &&
    error.data?.retryable !== false
  );
}

/**
 * A search row before hydration, with the get call that reads its text; `selected` adds the row's
 * sourceSpeechId, which get mode needs once several speeches share the speechId or an upstream
 * filter could hide a sibling speech on the detail route.
 */
function deferredItem(row: Speech, selected: boolean): Item {
  return {
    ...row,
    textState: 'not_requested',
    nextTextCall: getCall(row.speechId, {
      sourceSpeechId: selected ? row.sourceSpeechId : undefined,
    }),
  };
}

/**
 * Hydrates one search row with its first text page. The row keeps its own metadata; the detail
 * supplies only text fields. A lone detail record serves a row whose speechId no other candidate
 * shares; otherwise only the record carrying the row's sourceSpeechId does (ignoring case), so a
 * row never shows a sibling speech's text. A transient detail failure becomes an explicit item
 * state whose follow-up carries sourceSpeechId when shared or upstream-narrowed.
 */
async function hydrated(
  service: RiksdagService,
  row: Speech,
  { shared, narrowedUpstream }: { narrowedUpstream: boolean; shared: boolean },
  enrichment: SuccessEnrichment,
  budget: ToolBudget,
): Promise<Item> {
  budget.check();
  try {
    const detail = await loadSpeechDetail(service, budget, row.speechId, (records) =>
      records.length === 1 && !shared
        ? records[0]
        : records.find((record) => sameSourceSpeechId(record.sourceSpeechId, row.sourceSpeechId)),
    );
    if (!detail.found)
      return {
        ...deferredItem(row, shared || detail.sourceSpeechIds !== undefined),
        textState: 'unavailable',
      };
    const selected = shared || detail.recordCount > 1;
    return await detailPage(
      row,
      detail,
      { offset: 0, sourceSpeechId: selected ? detail.record.sourceSpeechId : undefined },
      enrichment,
      budget,
    );
  } catch (error) {
    budget.check();
    if (!transient(error)) throw error;
    return {
      ...deferredItem(row, shared || narrowedUpstream),
      textState: 'failed',
      textFailure: {
        code: error.code,
        reason: typeof error.data?.reason === 'string' ? error.data.reason : 'upstream_unavailable',
        recovery: 'Retry the included get-mode nextTextCall to retrieve this speech body.',
      },
    };
  }
}

/** Searches complete scoped speech candidates or retrieves one speech's canonical body. */
export const riksdagSearchSpeeches = tool('riksdag_search_speeches', {
  title: 'Search and read parliamentary speeches',
  description:
    'Search speeches within a required parliamentary session, optionally by member, party, reply exclusion, heading tokens or related document. Heading matching covers debate headings only, never body text. relatedDocumentId returns the speeches the source links to a report or interpellation (riksdag_get_document supplies that search as relatedSpeechesCall); a resumed debate’s later segments can lack the link. Search hydrates one text page by default; use get mode with an item speechId to read all remaining text, keeping the returned revision for continuation, and add the item sourceSpeechId when several distinct speeches share that speechId.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: argsSchema,
  output: z.object({
    mode: z.enum(['search', 'get']).describe('Applied search or detail mode.'),
    found: z.boolean().optional().describe('Get mode: whether the retrieval ID exists.'),
    speechId: z.string().optional().describe('Get mode: requested retrieval ID.'),
    guidance: z.string().optional().describe('Recovery guidance for an expected detail miss.'),
    item: itemSchema.optional().describe('Get mode: exact speech metadata and text page.'),
    items: z
      .array(itemSchema)
      .optional()
      .describe('Search mode: speech page after local heading and related-document filters.'),
    candidateCount: z
      .number()
      .optional()
      .describe(
        'Validated upstream candidate count: each distinct source speech once, identical copies collapsed.',
      ),
    totalCount: z
      .number()
      .optional()
      .describe('Exact count after local heading and related-document filters.'),
    returnedCount: z.number().optional().describe('Speech rows on this page.'),
    offset: z.number().optional().describe('Applied local row offset.'),
    requestedLimit: z.number().optional().describe('Requested search page size.'),
    limit: z.number().optional().describe('Applied search page size after clamp.'),
    textCount: z.number().optional().describe('Applied maximum speeches hydrated with text.'),
    hasMore: z.boolean().optional().describe('Whether filtered speech rows remain.'),
    revision: z
      .string()
      .optional()
      .describe('Search candidate-set revision or get detail revision.'),
    nextCall: toolCallSchema('riksdag_search_speeches')
      .optional()
      .describe('Next local search-page call.'),
  }),
  enrichment: successEnrichment,
  enrichmentTrailer: successEnrichmentTrailer,
  errors: [
    {
      reason: 'invalid_filter',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Unknown party code, nonconsecutive session, punctuation-only headingContains or conflicting mode fields.',
      recovery:
        'Use riksdag_list_reference to check codes and identifier formats, then retry the same tool with corrected filters.',
      thrownBy: 'service',
    },
    {
      reason: 'ambiguous_speech_id',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Get mode speechId names several distinct speeches and no sourceSpeechId selects one.',
      recovery:
        'Retry get mode with the same speechId and sourceSpeechId set to one of the values the error lists.',
      retryable: false,
      thrownBy: 'service',
    },
    {
      reason: 'revision_changed',
      code: JsonRpcErrorCode.Conflict,
      when: 'Revision no longer matches.',
      recovery:
        'Restart the same tool without revision and begin at the first page to read one consistent record.',
      thrownBy: 'service',
    },
    {
      reason: 'upstream_identity_mismatch',
      code: JsonRpcErrorCode.SerializationError,
      when: 'Source rows contradict the required identity.',
      recovery:
        'Check memberId with riksdag_search_members or copy speechId from riksdag_search_speeches search mode, then retry; report repeated mismatches with the request identifier.',
      thrownBy: 'service',
    },
    {
      reason: 'upstream_schema_invalid',
      code: JsonRpcErrorCode.SerializationError,
      when: 'Payload violates the wire contract.',
      recovery:
        'Retrying the identical call helps only if the source served a cut or temporary response; otherwise change the selection and report the request identifier.',
      retryable: false,
      thrownBy: 'service',
    },
    {
      reason: 'upstream_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'Source unavailable after retries.',
      recovery:
        'Retry riksdag_search_speeches after the source becomes available; narrow search mode with memberId, party or speechType.',
      thrownBy: 'service',
    },
    {
      reason: 'upstream_queue_full',
      code: JsonRpcErrorCode.RateLimited,
      when: 'Upstream queue is full.',
      recovery: 'Wait before retrying the same tool, and request fewer simultaneous searches.',
      thrownBy: 'service',
    },
    {
      reason: 'candidate_limit_reached',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The speech list reached the source’s 20,000-row cap, so it may be cut short.',
      recovery:
        'Retry riksdag_search_speeches with memberId, party or speechType; if no narrower scope is available, this source cannot provide complete traversal for that selection.',
      thrownBy: 'service',
    },
  ],
  async handler(input, ctx) {
    using budget = createToolBudget(ctx.signal);
    const mode = input.mode ?? 'search';
    const searchKeys = [
      'session',
      'headingContains',
      'relatedDocumentId',
      'memberId',
      'party',
      'speechType',
      'offset',
      'limit',
      'textCount',
    ] as const;
    const required = mode === 'get' ? 'speechId' : 'session';
    const missing = !optionalString(input[required]);
    const forbidden =
      mode === 'get' ? searchKeys : (['speechId', 'textOffset', 'textLength'] as const);
    const sourceSpeechId = optionalString(input.sourceSpeechId);
    const conflicting: string[] = forbidden.filter((key) => input[key] !== undefined);
    if (mode === 'search' && sourceSpeechId !== undefined) conflicting.push('sourceSpeechId');
    if (missing || conflicting.length) {
      const fields = conflicting.join(', ');
      const repairs = [];
      if (missing) repairs.push(`Supply ${required}.`);
      if (fields) repairs.push(`Omit ${fields}.`);
      throw ctx.fail(
        'invalid_filter',
        `Invalid speech ${mode} mode. Missing required fields: ${missing ? required : 'none'}. Conflicting supplied fields: ${fields || 'none'}.`,
        { recovery: { hint: repairs.join(' ') } },
      );
    }
    const service = getRiksdagService();
    if (mode === 'get') {
      const speechId = normalizeSpeechId(input.speechId ?? '');
      const filters = {
        mode: 'get',
        speechId,
        ...(sourceSpeechId === undefined ? {} : { sourceSpeechId }),
        textOffset: input.textOffset ?? 0,
        ...(input.textLength === undefined ? {} : { textLength: input.textLength }),
      };
      const loaded = await loadSpeechDetail(
        service,
        budget,
        speechId,
        sourceSpeechId === undefined
          ? undefined
          : (records) =>
              records.find((record) => sameSourceSpeechId(record.sourceSpeechId, sourceSpeechId)),
      );
      const enrichment: SuccessEnrichment = {
        effectiveQuery: effectiveQuery(filters),
        source: 'Source: The Swedish Parliament',
        retrievedAt: loaded.retrievedAt,
        notices: [],
      };
      if (!loaded.found) {
        budget.check();
        ctx.enrich(enrichment);
        return {
          mode: 'get' as const,
          found: false,
          speechId,
          guidance:
            loaded.sourceSpeechIds === undefined
              ? 'Retry riksdag_search_speeches in search mode and copy speechId from a returned item.'
              : loaded.sourceSpeechIds.length
                ? `No record of this speechId carries that sourceSpeechId; retry get mode with sourceSpeechId ${loaded.sourceSpeechIds.join(' or ')}.`
                : 'No record of this speechId carries a sourceSpeechId; retry get mode without sourceSpeechId.',
        };
      }
      const item = await detailPage(
        loaded.record,
        loaded,
        {
          offset: filters.textOffset,
          length: input.textLength,
          expectedRevision: optionalString(input.revision),
          sourceSpeechId: sourceSpeechId === undefined ? undefined : loaded.record.sourceSpeechId,
        },
        enrichment,
        budget,
      );
      budget.check();
      ctx.enrich(enrichment);
      return { mode: 'get' as const, found: true, speechId, item, revision: item.textRevision };
    }
    const heading = optionalString(input.headingContains),
      related = optionalString(input.relatedDocumentId),
      member = optionalString(input.memberId),
      party = optionalString(input.party);
    const filters = {
      mode: 'search' as const,
      session: normalizeSession(input.session ?? ''),
      ...(heading ? { headingContains: heading } : {}),
      ...(related ? { relatedDocumentId: normalizeDocumentId(related, 'relatedDocumentId') } : {}),
      ...(member ? { memberId: normalizeMemberId(member) } : {}),
      ...(party ? { party: normalizeCode(party, 'parties', 'party') } : {}),
      speechType: input.speechType ?? 'all',
      offset: input.offset ?? 0,
      limit: Math.min(input.limit ?? 5, 100),
      textCount: Math.min(input.textCount ?? 1, 5),
    };
    const tokens = heading ? normalizeTokens(heading) : [];
    const loaded = await loadSpeechCandidates(service, budget, filters);
    const { revision, isSharedSpeechId, narrowedUpstream } = loaded;
    assertRevision(optionalString(input.revision), revision);
    const page: Readonly<Speech>[] = [];
    const sharedIds = new Set<string>();
    let totalCount = 0;
    for (const row of loaded.records) {
      if (heading && !matchesAllTokens(`${row.heading ?? ''} ${row.subheading ?? ''}`, tokens))
        continue;
      if (filters.relatedDocumentId !== undefined && !linksDocument(row, filters.relatedDocumentId))
        continue;
      if (isSharedSpeechId(row.speechId)) sharedIds.add(row.speechId);
      if (totalCount >= filters.offset && page.length < filters.limit) page.push(row);
      totalCount++;
    }
    const enrichment: SuccessEnrichment = {
      effectiveQuery: effectiveQuery(filters),
      source: 'Source: The Swedish Parliament',
      retrievedAt: loaded.retrievedAt,
      notices: [
        'headingContains matches heading and subheading tokens locally; speech body text is not searched. The total describes the complete validated source candidate response.',
      ],
    };
    if ((input.limit ?? 5) > 100) enrichment.notices.push('Requested limit was clamped to 100.');
    if ((input.textCount ?? 1) > 5)
      enrichment.notices.push('Requested textCount was clamped to 5.');
    const renamed =
      filters.party &&
      partyRenameNotice(filters.party, { route: 'speeches', session: filters.session });
    if (renamed) enrichment.notices.push(renamed);
    if (loaded.collapsedCount > 0)
      enrichment.notices.push(
        `Collapsed ${loaded.collapsedCount} duplicate source ${loaded.collapsedCount === 1 ? 'row' : 'rows'}: the source publishes some speeches twice under one speechId, identical apart from the source UUID; each is counted and listed once, keeping the lowest sourceSpeechId.`,
      );
    if (loaded.unlinkedCount > 0)
      enrichment.notices.push(
        `Merged ${loaded.unlinkedCount} duplicate source ${loaded.unlinkedCount === 1 ? 'row that leaves' : 'rows that leave'} out the related document another copy of the same speech links; each speech is counted and listed once, keeping that relatedDocumentId.`,
      );
    if (sharedIds.size)
      enrichment.notices.push(
        `${sharedIds.size} ${sharedIds.size === 1 ? 'speechId names' : 'speechIds each name'} several distinct source speeches: ${[...sharedIds].join(', ')}. Each speech is its own item, counted in candidateCount and totalCount and ordered by sourceSpeechId; get mode reads one with its speechId and sourceSpeechId.`,
      );
    if (!totalCount)
      enrichment.notices.push(
        filters.relatedDocumentId === undefined
          ? 'No speeches matched these session and heading filters. Remove headingContains to browse the session, check memberId with riksdag_search_members, or check speech types with riksdag_list_reference.'
          : 'No speeches in this session link to relatedDocumentId under these filters. A report decided without debate has no speeches; check the document ID and its session with riksdag_get_document, or remove relatedDocumentId to browse the session.',
      );
    budget.check();
    const items: Item[] = [];
    for (const [index, row] of page.entries())
      items.push(
        index < filters.textCount
          ? await hydrated(
              service,
              row,
              { shared: isSharedSpeechId(row.speechId), narrowedUpstream },
              enrichment,
              budget,
            )
          : deferredItem(row, isSharedSpeechId(row.speechId) || narrowedUpstream),
      );
    const hasMore = filters.offset + items.length < totalCount;
    budget.check();
    ctx.enrich(enrichment);
    return {
      mode: 'search' as const,
      items,
      candidateCount: loaded.records.length,
      totalCount,
      returnedCount: items.length,
      offset: filters.offset,
      requestedLimit: input.limit ?? 5,
      limit: filters.limit,
      textCount: Math.min(filters.textCount, items.length),
      revision,
      hasMore,
      ...(hasMore
        ? {
            nextCall: {
              toolName: 'riksdag_search_speeches' as const,
              args: { ...filters, offset: filters.offset + items.length, revision },
            },
          }
        : {}),
    };
  },
  format: formatExact,
});

/** @fileoverview Speech endpoint completeness, identities and cache admission. @module tests/services/riksdag/speeches */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { describe, expect, it, vi } from 'vitest';
import { RiksdagService } from '@/services/riksdag/riksdag-service.js';
import {
  loadSpeechCandidates,
  loadSpeechDetail,
  type Speech,
  sameSourceSpeechId,
  speechSchema,
} from '@/services/riksdag/speeches.js';
import { htmlToMarkdown } from '@/services/riksdag/text.js';
import { createToolBudget } from '@/services/riksdag/transport.js';
import { sharedRows, sharedUuids } from './shared-speech-fixtures.js';
import {
  doubledXmlResponse,
  duplicatedRows,
  duplicateUuids,
  lowercaseEraRow,
  speechList,
  speechRow,
  speechXml,
  xmlDetailRecord,
} from './speech-fixtures.js';

const filters = { session: '2024/25', speechType: 'all' as const };

/** Read fields derived from the retrieval ID itself, so copies of one speech cannot differ in them. */
const RETRIEVAL_IDENTITY = ['speechId', 'protocolDocumentId', 'sourceUrl'] as const;
type SharedField = Exclude<keyof Speech, 'sourceSpeechId' | (typeof RETRIEVAL_IDENTITY)[number]>;
/** The wire field behind every other read field, with the value both copies carry and another. */
const sharedFieldWire = {
  session: ['dok_rm', '2024/25', '2023/24'],
  protocolTitle: ['dok_titel', 'Protokoll 2024/25:1', 'Protokoll 2024/25:2'],
  memberId: ['intressent_id', '0001', '0002'],
  speaker: ['talare', 'Synthetic Speaker', 'Other Speaker'],
  party: ['parti', 'S', 'M'],
  date: ['dok_datum', '2024-09-10', '2024-09-11'],
  heading: ['avsnittsrubrik', 'Åtgärder för miljön', 'Annan rubrik'],
  subheading: ['underrubrik', 'Östersjön och klimat', 'Annan underrubrik'],
  activity: ['kammaraktivitet', 'ärendedebatt', 'interpellationsdebatt'],
  reply: ['replik', 'N', 'Y'],
  relatedDocumentId: ['rel_dok_id', 'HC01KU1', 'HC01KU2'],
  sourceHtmlUrl: [
    'anforande_url_html',
    '//data.riksdagen.se/anforande/HC091-1/html',
    '//data.riksdagen.se/anforande/HC091-1/html?v=2',
  ],
  protocolUrl: [
    'protokoll_url_www',
    '//www.riksdagen.se/sv/dokument-och-lagar/protokoll/#1',
    '//www.riksdagen.se/sv/dokument-och-lagar/protokoll/#2',
  ],
} satisfies Record<SharedField, readonly [field: string, kept: string, other: string]>;
/** Every read field two copies must share, taken from the output schema so a new field needs a row above. */
const sharedFields = Object.keys(speechSchema.shape).filter(
  (key): key is SharedField =>
    key !== 'sourceSpeechId' && !RETRIEVAL_IDENTITY.some((identity) => identity === key),
);
/** How the second copy departs from the first in one shared field. */
const fieldChanges = ['differs', 'is absent from one copy'] as const;

/** Two copies of one speech, alike except `key`, whose value differs or is absent on the second. */
function conflictingCopies(
  copies: Record<string, string>[],
  key: SharedField,
  change: (typeof fieldChanges)[number],
) {
  const [field, kept, other] = sharedFieldWire[key];
  return copies.map(({ [field]: _, ...copy }, index) => {
    const value = index === 0 ? kept : change === 'differs' ? other : undefined;
    return value === undefined ? copy : { ...copy, [field]: value };
  });
}

/** Loads one candidate response on a fresh service, so no cached list answers the call. */
async function loadList(antal: string, anforande: unknown[]) {
  const service = new RiksdagService({
    fetch: async () => Response.json({ anforandelista: { '@antal': antal, anforande } }),
  });
  using budget = createToolBudget();
  try {
    return await loadSpeechCandidates(service, budget, filters);
  } finally {
    service.dispose();
  }
}

describe('speech endpoint contracts', () => {
  it('returns frozen cached rows and isolates distinct upstream queries', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (url) => {
      const { searchParams } = new URL(String(url));
      const row = {
        ...speechRow(),
        dok_rm: searchParams.get('rm'),
        intressent_id: searchParams.get('iid') ?? '0001',
        parti: searchParams.get('parti') ?? 'S',
        replik: searchParams.has('anftyp') ? 'N' : 'Y',
      };
      return Response.json({ anforandelista: { '@antal': '1', anforande: row } });
    });
    const service = new RiksdagService({ fetch });
    using budget = createToolBudget();
    try {
      const first = await loadSpeechCandidates(service, budget, filters);
      expect(Object.isFrozen(first.records)).toBe(true);
      expect(Object.isFrozen(first.records[0])).toBe(true);
      expect(Reflect.set(first.records[0]!, 'speaker', 'Mutated')).toBe(false);
      for (const adjustment of [
        { session: '2023/24' },
        { memberId: '0021' },
        { party: 'M' },
        { speechType: 'speech' },
      ] as const) {
        const changed = await loadSpeechCandidates(service, budget, { ...filters, ...adjustment });
        expect(changed.revision).not.toBe(first.revision);
      }
      const warm = await loadSpeechCandidates(service, budget, filters);
      expect(warm.records).toBe(first.records);
      expect(warm.records[0]?.speaker).toBe('Synthetic Speaker');
      expect(fetch).toHaveBeenCalledTimes(5);
    } finally {
      service.dispose();
    }
  });
  it('treats only zero-byte successful detail as an uncached miss', async () => {
    const network = vi.fn<typeof fetch>().mockImplementation(async () => new Response(''));
    const service = new RiksdagService({ fetch: network });
    using budget = createToolBudget();
    try {
      for (let i = 0; i < 2; i++)
        await expect(loadSpeechDetail(service, budget, 'HC091-9999')).resolves.toMatchObject({
          found: false,
        });
      expect(network).toHaveBeenCalledTimes(2);
      await expect(loadSpeechCandidates(service, budget, filters)).rejects.toMatchObject({
        data: { reason: 'upstream_schema_invalid' },
      });
    } finally {
      service.dispose();
    }
  });
  it.each([' ', '{'])('retains malformed nonempty detail failure for %j', async (body) => {
    const service = new RiksdagService({ fetch: async () => new Response(body) });
    using budget = createToolBudget();
    try {
      await expect(loadSpeechDetail(service, budget, 'HC091-9999')).rejects.toMatchObject({
        data: { reason: 'upstream_schema_invalid', retryable: false },
      });
    } finally {
      service.dispose();
    }
  });
  it('maps verified filters only and preserves retrieval identity separately from source UUID', async () => {
    const network = vi
      .fn<typeof fetch>()
      .mockImplementation(async () =>
        Response.json({ anforandelista: { '@antal': '1', anforande: speechRow() } }),
      );
    const service = new RiksdagService({ fetch: network });
    using budget = createToolBudget();
    try {
      const result = await loadSpeechCandidates(service, budget, {
        ...filters,
        memberId: '0001',
        party: 'S',
        speechType: 'speech',
      });
      expect(result.records).toMatchObject([
        {
          speechId: 'HC091-1',
          sourceSpeechId: 'synthetic-uuid-1',
          memberId: '0001',
          reply: false,
          sourceUrl: 'https://data.riksdagen.se/anforande/HC091-1',
          sourceHtmlUrl: 'https://data.riksdagen.se/anforande/HC091-1/html',
        },
      ]);
      expect(String(network.mock.calls[0]?.[0])).toBe(
        'https://data.riksdagen.se/anforandelista/?anftyp=Nej&iid=0001&parti=S&rm=2024%2F25&sz=50000&utformat=json',
      );
    } finally {
      service.dispose();
    }
  });
  it('normalizes each related document ID element and preserves elements that are not IDs', async () => {
    const related = [
      'HC01FöU1',
      'HC01FöU1',
      'hc10134, HC10150, hc01föu1, HC10488, sfs 2000:100',
      'HC10447, okänd länk, X, HC10450',
      'X',
      '',
      undefined,
    ];
    const fixture = speechList(related.length);
    for (const [index, value] of related.entries())
      Object.assign(fixture.anforandelista.anforande[index]!, { rel_dok_id: value });
    const network = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => Response.json(fixture))
      .mockImplementationOnce(async () =>
        Response.json({ anforande: { ...speechRow(3), rel_dok_id: related[2] } }),
      );
    const service = new RiksdagService({ fetch: network });
    using budget = createToolBudget();
    try {
      const { records } = await loadSpeechCandidates(service, budget, filters);
      expect(records.map((record) => record.relatedDocumentId)).toEqual([
        'HC01FÖU1',
        'HC01FÖU1',
        'HC10134, HC10150, HC01FÖU1, HC10488, sfs-2000-100',
        'HC10447, okänd länk, X, HC10450',
        'X',
        undefined,
        undefined,
      ]);
      await expect(loadSpeechDetail(service, budget, 'HC091-3')).resolves.toMatchObject({
        record: { relatedDocumentId: 'HC10134, HC10150, HC01FÖU1, HC10488, sfs-2000-100' },
      });
    } finally {
      service.dispose();
    }
  });
  it.each([undefined, null, []])('normalizes empty children %j', async (anforande) => {
    const service = new RiksdagService({
      fetch: async () => Response.json({ anforandelista: { '@antal': '0', anforande } }),
    });
    using budget = createToolBudget();
    try {
      await expect(loadSpeechCandidates(service, budget, filters)).resolves.toMatchObject({
        records: [],
      });
    } finally {
      service.dispose();
    }
  });
  it.each([
    'missing-wrapper',
    'count',
    'saturated',
    'party',
    'session',
    'member',
    'reply',
    'xml-id',
  ])('rejects %s before caching or local filtering', async (kind) => {
    const fixture = speechList(1);
    if (kind === 'count') fixture.anforandelista['@antal'] = '2';
    if (kind === 'saturated') fixture.anforandelista['@antal'] = '20000';
    const row = fixture.anforandelista.anforande[0]!;
    if (kind === 'party') row.parti = 'M';
    if (kind === 'session') row.dok_rm = '2023/24';
    if (kind === 'member') row.intressent_id = '0002';
    if (kind === 'reply') row.replik = 'Y';
    if (kind === 'xml-id') row.anforande_url_xml = '//data.riksdagen.se/anforande/HC091-2';
    const network = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => Response.json(kind === 'missing-wrapper' ? {} : fixture));
    const service = new RiksdagService({ fetch: network });
    using budget = createToolBudget();
    const reason =
      kind === 'saturated'
        ? 'candidate_limit_reached'
        : ['party', 'session', 'member', 'reply', 'xml-id'].includes(kind)
          ? 'upstream_identity_mismatch'
          : 'upstream_schema_invalid';
    try {
      for (let attempt = 0; attempt < 2; attempt++)
        await expect(
          loadSpeechCandidates(service, budget, {
            ...filters,
            party: 'S',
            memberId: '0001',
            speechType: 'speech',
          }),
        ).rejects.toMatchObject({ data: { reason } });
      expect(network).toHaveBeenCalledTimes(2);
    } finally {
      service.dispose();
    }
  });
  it('rejects exactly 20000 actual rows, the source list cap, even when count claims fewer', async () => {
    const fixture = speechList(20000);
    fixture.anforandelista['@antal'] = '19999';
    const service = new RiksdagService({ fetch: async () => Response.json(fixture) });
    using budget = createToolBudget();
    try {
      await expect(loadSpeechCandidates(service, budget, filters)).rejects.toMatchObject({
        data: { reason: 'candidate_limit_reached' },
      });
    } finally {
      service.dispose();
    }
  });
  it('sorts speech numbers numerically and keeps the revision stable across source order', async () => {
    const rows = [10, 2, 100, 1].map((number) => speechRow(number));
    const ordered = await loadList('4', rows);
    expect(ordered.records.map((row) => row.speechId)).toEqual([
      'HC091-1',
      'HC091-2',
      'HC091-10',
      'HC091-100',
    ]);
    expect((await loadList('4', rows.toReversed())).revision).toBe(ordered.revision);
  });
  it('accepts a complete 19999-row list, one row below the cap', async () => {
    // Count distinct retrieval IDs at the boundary, including rows without optional metadata.
    const rows = Array.from({ length: 19999 }, (_, index) =>
      index === 0 || index === 19998
        ? speechRow(index + 1)
        : { dok_id: 'HC091', anforande_nummer: String(index + 1) },
    );
    const result = await loadList('19999', rows);
    expect(result).toMatchObject({ records: { length: 19999 }, collapsedCount: 0 });
    expect(result.records[0]).toMatchObject({ speechId: 'HC091-1', memberId: '0001' });
    expect(result.records[1]).toMatchObject({ speechId: 'HC091-2' });
    expect(result.records.at(-1)).toMatchObject({ speechId: 'HC091-19999', memberId: '0001' });
  });
  it('collapses rows identical except unread fields to the lowest source UUID in either row order', async () => {
    const [inOrder, reversed] = await Promise.all(
      [false, true].map((highestFirst) =>
        loadList('6', [
          speechRow(1),
          ...duplicatedRows(2, highestFirst),
          speechRow(3),
          ...duplicatedRows(4, !highestFirst),
        ]),
      ),
    );
    expect(inOrder?.records.map((record) => [record.speechId, record.sourceSpeechId])).toEqual([
      ['HC091-1', 'synthetic-uuid-1'],
      ['HC091-2', duplicateUuids(2).lowest],
      ['HC091-3', 'synthetic-uuid-3'],
      ['HC091-4', duplicateUuids(4).lowest],
    ]);
    expect(inOrder?.collapsedCount).toBe(2);
    expect(reversed).toEqual({
      ...inOrder,
      retrievedAt: reversed?.retrievedAt,
      isSharedSpeechId: expect.any(Function),
    });
  });
  it('checks @antal and the 20000-row cap against raw rows before collapsing', async () => {
    const rows = [speechRow(1), ...duplicatedRows(2)];
    await expect(loadList('3', rows)).resolves.toMatchObject({
      collapsedCount: 1,
      records: [{ speechId: 'HC091-1' }, { speechId: 'HC091-2' }],
    });
    await expect(loadList('2', rows)).rejects.toMatchObject({
      data: { reason: 'upstream_schema_invalid' },
    });
    // 20,000 raw rows that collapse to 10,000 speeches, below the cap.
    const saturated = Array.from({ length: 10000 }, (_, index) => duplicatedRows(index + 1)).flat();
    await expect(loadList('19999', saturated)).rejects.toMatchObject({
      data: { reason: 'candidate_limit_reached' },
    });
  });
  it('keeps the copy that has a source UUID over one without, in either row order', async () => {
    const copies = duplicatedRows(1).map(({ anforande_id, ...copy }, index) =>
      index === 0 ? { ...copy, anforande_id } : copy,
    );
    for (const rows of [copies, [...copies].reverse()])
      await expect(loadList('2', rows)).resolves.toMatchObject({
        collapsedCount: 1,
        records: [{ speechId: 'HC091-1', sourceSpeechId: duplicateUuids(1).lowest }],
      });
  });
  it.each(
    sharedFields.flatMap((key) =>
      fieldChanges
        // Another session fails the session filter as an identity mismatch before copies compare.
        .filter((change) => key !== 'session' || change !== 'differs')
        .map((change) => ({ key, change })),
    ),
  )(
    'keeps both copies of a repeated speechId whose $key $change as distinct speeches, caching the list',
    async ({ key, change }) => {
      const network = vi.fn<typeof fetch>().mockImplementation(async () =>
        Response.json({
          anforandelista: {
            '@antal': '2',
            anforande: conflictingCopies(duplicatedRows(1, true), key, change),
          },
        }),
      );
      const service = new RiksdagService({ fetch: network });
      using budget = createToolBudget();
      // One copy publishing the related document and one leaving it out are the same speech.
      const linkedCopy = key === 'relatedDocumentId' && change === 'is absent from one copy';
      try {
        for (let attempt = 0; attempt < 2; attempt++) {
          const { records, collapsedCount, unlinkedCount, isSharedSpeechId } =
            await loadSpeechCandidates(service, budget, filters);
          const { lowest, highest } = duplicateUuids(1);
          expect(records.map((record) => record.sourceSpeechId)).toEqual(
            linkedCopy ? [lowest] : [lowest, highest],
          );
          expect([collapsedCount, unlinkedCount, isSharedSpeechId('HC091-1')]).toEqual(
            linkedCopy ? [0, 1, false] : [0, 0, true],
          );
          if (linkedCopy) expect(records[0]?.relatedDocumentId).toBe('HC01KU1');
          else expect(records[0]?.[key]).not.toEqual(records[1]?.[key]);
        }
        expect(network).toHaveBeenCalledTimes(1);
      } finally {
        service.dispose();
      }
    },
  );
  it('keeps distinct speeches the source lists under one speechId, ordered by source UUID in either row order', async () => {
    const [inOrder, reversed] = await Promise.all(
      [false, true].map((highestFirst) =>
        loadList('4', [speechRow(1), ...sharedRows(2, highestFirst), speechRow(3)]),
      ),
    );
    expect(
      inOrder?.records.map((record) => [record.speechId, record.sourceSpeechId, record.speaker]),
    ).toEqual([
      ['HC091-1', 'synthetic-uuid-1', 'Synthetic Speaker'],
      ['HC091-2', sharedUuids(2).lowest, 'Synthetic Speaker'],
      ['HC091-2', sharedUuids(2).highest, 'Other Speaker'],
      ['HC091-3', 'synthetic-uuid-3', 'Synthetic Speaker'],
    ]);
    expect(inOrder?.collapsedCount).toBe(0);
    expect(
      inOrder?.records
        .filter(({ speechId }) => inOrder.isSharedSpeechId(speechId))
        .map(({ speechId }) => speechId),
    ).toEqual(['HC091-2', 'HC091-2']);
    expect(reversed).toEqual({
      ...inOrder,
      retrievedAt: reversed?.retrievedAt,
      isSharedSpeechId: expect.any(Function),
    });
  });
  it('collapses an identical copy beside a distinct speech under one speechId in any row order', async () => {
    const [own, other] = sharedRows(2);
    const copy = { ...own!, anforande_id: `50${own!.anforande_id.slice(2)}` };
    const orders = [
      [own, other, copy],
      [copy, other, own],
      [other, copy, own],
    ];
    const results = await Promise.all(orders.map((rows) => loadList('3', rows)));
    for (const result of results) {
      expect(result.records.map((record) => record.sourceSpeechId)).toEqual([
        sharedUuids(2).lowest,
        sharedUuids(2).highest,
      ]);
      expect(result.collapsedCount).toBe(1);
      expect(result).toEqual({
        ...results[0],
        retrievedAt: result.retrievedAt,
        isSharedSpeechId: expect.any(Function),
      });
    }
  });
  it.each([false, true])(
    'collapses copies sharing a source UUID when only one links a document, keeping the link (linked first: %s)',
    async (linkedFirst) => {
      const linked = { ...speechRow(1), rel_dok_id: 'H110447' };
      const unlinked = { ...speechRow(1), rel_dok_id: '' };
      const result = await loadList(
        '3',
        linkedFirst ? [linked, unlinked, speechRow(2)] : [unlinked, linked, speechRow(2)],
      );
      expect(result).toMatchObject({
        collapsedCount: 0,
        unlinkedCount: 1,
        records: [
          { speechId: 'HC091-1', sourceSpeechId: 'synthetic-uuid-1', relatedDocumentId: 'H110447' },
          { speechId: 'HC091-2', relatedDocumentId: undefined },
        ],
      });
      expect(result.isSharedSpeechId('HC091-1')).toBe(false);
      expect(result.isSharedSpeechId('HC091-2')).toBe(false);
    },
  );
  it.each([
    ['unfiltered session', {}, false],
    ['memberId', { memberId: '0001' }, true],
    ['party', { party: 'S' }, true],
    ['speechType speech', { speechType: 'speech' as const }, true],
  ])(
    'reports narrowedUpstream=%s for %s and preserves it on cache hit',
    async (_label, extra, expected) => {
      const network = vi
        .fn<typeof fetch>()
        .mockImplementation(async () =>
          Response.json({ anforandelista: { '@antal': '1', anforande: speechRow() } }),
        );
      const service = new RiksdagService({ fetch: network });
      using budget = createToolBudget();
      try {
        const first = await loadSpeechCandidates(service, budget, { ...filters, ...extra });
        const warm = await loadSpeechCandidates(service, budget, { ...filters, ...extra });
        expect(first.narrowedUpstream).toBe(expected);
        expect(warm.narrowedUpstream).toBe(expected);
        expect(network).toHaveBeenCalledTimes(1);
      } finally {
        service.dispose();
      }
    },
  );
  it('compares sourceSpeechId case-insensitively and never matches absent values', () => {
    expect(sameSourceSpeechId('8CFCD698-C1D3', '8cfcd698-c1d3')).toBe(true);
    expect(sameSourceSpeechId('8CFCD698-C1D3', '8CFCD698-C1D3')).toBe(true);
    expect(sameSourceSpeechId('8CFCD698-C1D3', 'F00A5EE3-312D')).toBe(false);
    expect(sameSourceSpeechId(undefined, undefined)).toBe(false);
    expect(sameSourceSpeechId(undefined, '8CFCD698-C1D3')).toBe(false);
    expect(sameSourceSpeechId('8CFCD698-C1D3', undefined)).toBe(false);
  });
  it('orders distinct speeches case-insensitively by source UUID in either row order', async () => {
    const [own, other] = sharedRows(2);
    const rows = [
      { ...own!, anforande_id: 'aa000002-4b1d-4a2e-9c3f-0e5d1f2a3b4c' },
      { ...other!, anforande_id: 'BB000002-4b1d-4a2e-9c3f-0e5d1f2a3b4c' },
    ];
    const [inOrder, reversed] = await Promise.all([
      loadList('2', rows),
      loadList('2', [...rows].reverse()),
    ]);
    expect(inOrder.records.map((record) => record.sourceSpeechId)).toEqual([
      'aa000002-4b1d-4a2e-9c3f-0e5d1f2a3b4c',
      'BB000002-4b1d-4a2e-9c3f-0e5d1f2a3b4c',
    ]);
    expect(reversed.records).toEqual(inOrder.records);
    expect(reversed.revision).toBe(inOrder.revision);
  });
  it('collapses identical copies whose source UUIDs differ only in case deterministically', async () => {
    const upper = '1A000001-4B1D-4A2E-9C3F-0E5D1F2A3B4C';
    const lower = upper.toLowerCase();
    const rows = [
      { ...speechRow(1), anforande_id: lower },
      { ...speechRow(1), anforande_id: upper },
    ];
    const [lowerFirst, upperFirst] = await Promise.all([
      loadList('2', rows),
      loadList('2', [...rows].reverse()),
    ]);
    expect(lowerFirst.collapsedCount).toBe(1);
    expect(lowerFirst.records).toMatchObject([{ sourceSpeechId: upper }]);
    expect(upperFirst.records).toEqual(lowerFirst.records);
  });
  it.each([
    ['share a source UUID', { anforande_id: duplicateUuids(1).lowest }],
    [
      'share a source UUID differing only in case',
      { anforande_id: duplicateUuids(1).lowest.toUpperCase() },
    ],
    ['share a source UUID but link different documents', { rel_dok_id: 'HC01KU2' }],
    ['lack a source UUID on one copy', { anforande_id: undefined }],
  ])('rejects distinct copies that %s, before caching', async (_case, change) => {
    const [first, second] = duplicatedRows(1).map((row) => ({ ...row, rel_dok_id: 'HC01KU1' }));
    const copy = {
      ...second!,
      anforande_id: first!.anforande_id,
      talare: 'Other Speaker',
      ...change,
    };
    if ('rel_dok_id' in change) copy.talare = first!.talare;
    const network = vi
      .fn<typeof fetch>()
      .mockImplementation(async () =>
        Response.json({ anforandelista: { '@antal': '2', anforande: [first, copy] } }),
      );
    const service = new RiksdagService({ fetch: network });
    using budget = createToolBudget();
    try {
      for (let attempt = 0; attempt < 2; attempt++)
        await expect(loadSpeechCandidates(service, budget, filters)).rejects.toMatchObject({
          message: 'The source returned conflicting records under one speech retrieval ID.',
          data: { reason: 'upstream_schema_invalid', retryable: false },
        });
      expect(network).toHaveBeenCalledTimes(2);
    } finally {
      service.dispose();
    }
  });
  it('keeps the invalid-JSON failure for XML on the candidate list route', async () => {
    const xml = speechXml(duplicatedRows(1).map((row) => xmlDetailRecord(row, '')));
    const service = new RiksdagService({ fetch: async () => new Response(xml) });
    using budget = createToolBudget();
    try {
      await expect(loadSpeechCandidates(service, budget, filters)).rejects.toMatchObject({
        message: 'Riksdagen returned invalid JSON.',
        data: { reason: 'upstream_schema_invalid' },
      });
    } finally {
      service.dispose();
    }
  });
  it('distinguishes absent detail from present blank body and rejects different detail identity', async () => {
    const network = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => new Response('', { status: 404 }))
      .mockImplementationOnce(async () => Response.json({ anforande: speechRow() }))
      .mockImplementationOnce(async () => Response.json({ anforande: speechRow(3) }));
    const service = new RiksdagService({ fetch: network });
    using budget = createToolBudget();
    try {
      await expect(loadSpeechDetail(service, budget, 'HC091-1')).resolves.toMatchObject({
        found: false,
      });
      await expect(loadSpeechDetail(service, budget, 'HC091-1')).resolves.toMatchObject({
        found: true,
        record: { speechId: 'HC091-1' },
      });
      await expect(loadSpeechDetail(service, budget, 'HC091-2')).rejects.toMatchObject({
        data: { reason: 'upstream_identity_mismatch' },
      });
      expect(network).toHaveBeenCalledTimes(3);
    } finally {
      service.dispose();
    }
  });
  it('rejects a detail answer that holds no record', async () => {
    const service = new RiksdagService({ fetch: async () => Response.json({ anforande: [] }) });
    using budget = createToolBudget();
    try {
      await expect(loadSpeechDetail(service, budget, 'HC091-1')).rejects.toMatchObject({
        data: { reason: 'upstream_schema_invalid' },
      });
    } finally {
      service.dispose();
    }
  });
});

describe('doubled speech detail', () => {
  const body = '<p>Fru talman! Räksmörgås &amp; 😀 &lt;3</p><p>Andra stycket.</p>';
  /** The two XML detail records of speech 1, with a subheading whose surrounding spaces must survive. */
  function doubled(highestFirst = false) {
    return duplicatedRows(1, highestFirst).map((row) =>
      xmlDetailRecord({ ...row, underrubrik: '  Östersjön och klimat ' }, body),
    );
  }
  /** Loads speech 1 twice from one service answering with this body. */
  const loadTwice = (response: string) => loadEach(response, [undefined, undefined]);

  it.each([false, true])(
    'decodes the doubled XML body like its JSON record and keeps the lowest source UUID (highest first: %s)',
    async (highestFirst) => {
      const json = new RiksdagService({
        fetch: async () => Response.json({ anforande: doubled()[0] }),
      });
      using budget = createToolBudget();
      try {
        const expected = await loadSpeechDetail(json, budget, 'HC091-1');
        const { outcomes, requests } = await loadTwice(speechXml(doubled(highestFirst)));
        const [decoded, cached] = outcomes;
        if (!expected.found || !decoded?.found) throw new Error('Expected both details.');
        expect(decoded.record).toEqual(expected.record);
        expect(decoded.text).toBe(expected.text);
        expect(decoded.text).toBe(htmlToMarkdown(body));
        expect(decoded.record).toMatchObject({
          sourceSpeechId: duplicateUuids(1).lowest,
          memberId: '0001',
          subheading: '  Östersjön och klimat ',
        });
        expect(cached).toEqual(decoded);
        expect(requests).toBe(1);
      } finally {
        json.dispose();
      }
    },
  );
  it('decodes numeric character references and compares copies by decoded value', async () => {
    const xml = speechXml(doubled())
      .replace('Synthetic Speaker', 'Synthetic&#32;Speaker')
      .replace('&lt;p&gt;', '&#60;p&#x3E;');
    const { outcomes } = await loadTwice(xml);
    expect(outcomes[0]).toMatchObject({
      found: true,
      record: { speaker: 'Synthetic Speaker' },
      text: htmlToMarkdown(body),
    });
  });
  it.each([
    ['dok_id', 'HC092', 'upstream_identity_mismatch'],
    ['anforande_nummer', '2', 'upstream_identity_mismatch'],
  ])('rejects doubled records that differ in %s without caching', async (field, value, reason) => {
    const [first, second] = doubled();
    const { outcomes, requests } = await loadTwice(
      speechXml([first!, { ...second!, [field]: value }]),
    );
    for (const outcome of outcomes) expect(outcome).toMatchObject({ data: { reason } });
    expect(requests).toBe(2);
  });
  /** Loads speech 1 once per selection from one service: `undefined` asks for the sole record. */
  async function loadEach(response: string, selections: (string | undefined)[]) {
    const network = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => doubledXmlResponse(response));
    const service = new RiksdagService({ fetch: network });
    using budget = createToolBudget();
    try {
      const outcomes = [];
      for (const uuid of selections)
        outcomes.push(
          await loadSpeechDetail(
            service,
            budget,
            'HC091-1',
            uuid === undefined
              ? undefined
              : (records) => records.find((record) => record.sourceSpeechId === uuid),
          ).catch((error) => error),
        );
      return { outcomes, requests: network.mock.calls.length };
    } finally {
      service.dispose();
    }
  }
  /** Speech 1 read from a JSON detail holding only this record. */
  async function soleRead(record: Record<string, string>) {
    const service = new RiksdagService({ fetch: async () => Response.json({ anforande: record }) });
    using budget = createToolBudget();
    try {
      const loaded = await loadSpeechDetail(service, budget, 'HC091-1');
      if (!loaded.found) throw new Error('Expected the sole record.');
      return loaded;
    } finally {
      service.dispose();
    }
  }
  /** Doubled records alike except `key`, or except their bodies. */
  const distinctRecords = [
    ...sharedFields.flatMap((key) =>
      fieldChanges.map((change) => ({
        name: `${key} ${change}`,
        records: conflictingCopies(doubled(), key, change),
      })),
    ),
    {
      name: 'anforandetext differs',
      records: doubled().map((record, index) =>
        index === 0 ? record : { ...record, anforandetext: '<p>Annan text</p>' },
      ),
    },
  ].filter(({ name }) => name !== 'relatedDocumentId is absent from one copy');

  it.each(distinctRecords)(
    'keeps doubled records whose $name as distinct speeches, each read by source UUID from one request',
    async ({ records }) => {
      const { lowest, highest } = duplicateUuids(1);
      const { outcomes, requests } = await loadEach(speechXml(records), [
        undefined,
        highest,
        lowest,
        'absent-uuid',
      ]);
      const [sole, high, low, absent] = outcomes;
      expect(sole).toMatchObject({
        code: JsonRpcErrorCode.ValidationError,
        message: `The source lists 2 distinct speeches under speechId HC091-1; sourceSpeechId selects one: ${lowest}, ${highest}.`,
        data: { reason: 'ambiguous_speech_id', retryable: false },
      });
      // Each selection reads exactly what a JSON detail holding only that record returns.
      const [ownLow, ownHigh] = await Promise.all(records.map(soleRead));
      expect([low?.record, low?.text]).toEqual([ownLow?.record, ownLow?.text]);
      expect([high?.record, high?.text]).toEqual([ownHigh?.record, ownHigh?.text]);
      expect([low?.record?.sourceSpeechId, high?.record?.sourceSpeechId]).toEqual([
        lowest,
        highest,
      ]);
      expect([high?.recordCount, low?.recordCount]).toEqual([2, 2]);
      expect(absent).toEqual({
        found: false,
        retrievedAt: expect.any(String),
        sourceSpeechIds: [lowest, highest],
      });
      expect(requests).toBe(1);
    },
  );
  it('reads the only record by its source UUID and misses any other', async () => {
    const { lowest } = duplicateUuids(1);
    const { outcomes, requests } = await loadEach(speechXml(doubled()), [lowest, 'absent-uuid']);
    expect(outcomes[0]).toMatchObject({
      found: true,
      recordCount: 1,
      record: { sourceSpeechId: lowest },
      text: htmlToMarkdown(body),
    });
    expect(outcomes[1]).toMatchObject({ found: false, sourceSpeechIds: [lowest] });
    expect(requests).toBe(1);
  });
  it('rejects distinct detail copies whose source UUIDs differ only in case, before caching', async () => {
    const [first, second] = doubled();
    const colliding = [
      { ...first!, anforande_id: duplicateUuids(1).lowest.toUpperCase() },
      { ...second!, anforande_id: duplicateUuids(1).lowest.toLowerCase(), talare: 'Other Speaker' },
    ];
    const { outcomes, requests } = await loadTwice(speechXml(colliding));
    for (const outcome of outcomes)
      expect(outcome).toMatchObject({
        message: 'The source returned conflicting records under one speech retrieval ID.',
        data: { reason: 'upstream_schema_invalid', retryable: false },
      });
    expect(requests).toBe(2);
  });
  it('orders distinct detail copies case-insensitively in ambiguous_speech_id and miss guidance', async () => {
    const [first, second] = doubled();
    const lowerA = 'aa000001-4b1d-4a2e-9c3f-0e5d1f2a3b4c';
    const upperB = 'BB000001-4b1d-4a2e-9c3f-0e5d1f2a3b4c';
    const records = [
      { ...second!, anforande_id: upperB, talare: 'Other Speaker' },
      { ...first!, anforande_id: lowerA },
    ];
    const { outcomes, requests } = await loadEach(speechXml(records), [undefined, 'absent-uuid']);
    expect(outcomes[0]).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      message: `The source lists 2 distinct speeches under speechId HC091-1; sourceSpeechId selects one: ${lowerA}, ${upperB}.`,
      data: { reason: 'ambiguous_speech_id', retryable: false },
    });
    expect(outcomes[1]).toMatchObject({ found: false, sourceSpeechIds: [lowerA, upperB] });
    expect(requests).toBe(1);
  });
  it.each([false, true])(
    'collapses doubled records sharing a source UUID when only one links a document (linked first: %s)',
    async (linkedFirst) => {
      const [linked, unlinked] = doubled().map((record, index) => ({
        ...record,
        anforande_id: duplicateUuids(1).lowest,
        rel_dok_id: index === 0 ? 'H110447' : '',
      }));
      const { outcomes } = await loadEach(
        speechXml(linkedFirst ? [linked!, unlinked!] : [unlinked!, linked!]),
        [undefined],
      );
      expect(outcomes[0]).toMatchObject({
        found: true,
        recordCount: 1,
        record: { sourceSpeechId: duplicateUuids(1).lowest, relatedDocumentId: 'H110447' },
      });
    },
  );
  it.each([
    ['inside the second record', (xml: string) => xml.slice(0, xml.lastIndexOf('</anforande>'))],
    ['between two fields', (xml: string) => xml.slice(0, xml.indexOf('<parti>'))],
    ['inside a tag name', (xml: string) => xml.slice(0, xml.indexOf('<parti>') + 3)],
    ['inside a field value', (xml: string) => xml.slice(0, xml.indexOf('Synthetic Speaker') + 4)],
    ['inside a closing tag', (xml: string) => xml.slice(0, xml.indexOf('</anforande>') + 5)],
  ])('rejects a doubled body cut %s', async (_cut, cut) => {
    const { outcomes } = await loadTwice(cut(speechXml(doubled())));
    for (const outcome of outcomes)
      expect(outcome).toMatchObject({
        message: 'Riksdagen returned malformed speech XML.',
        data: { reason: 'upstream_schema_invalid', retryable: false },
      });
  });
  it('normalizes XML line ends and keeps published line and paragraph separators', async () => {
    const xml = speechXml(
      duplicatedRows(1).map((row) =>
        xmlDetailRecord({ ...row, underrubrik: 'Första\r\nandra\rtredje fjärde ' }, body),
      ),
    );
    const { outcomes } = await loadTwice(xml);
    expect(outcomes[0]).toMatchObject({
      found: true,
      record: { subheading: 'Första\nandra\ntredje fjärde ' },
    });
  });
  it.each([
    ['the source error element', '<anforande not="felaktigt anrop. 5"> </anforande>'],
    [
      'another root element',
      '<dokumentstatus><dokument><dok_id>HC091</dok_id></dokument></dokumentstatus>',
    ],
    ['records beside another element', `${speechXml(doubled())}<sammanfattning>x</sammanfattning>`],
    [
      'text between records',
      speechXml(doubled()).replace(
        '</anforande>\r\n<anforande>',
        '</anforande>\r\nlös\r\n<anforande>',
      ),
    ],
    [
      'text inside a record',
      speechXml(doubled()).replace(
        '<anforande>\r\n<dok_hangar_id>',
        '<anforande>lös<dok_hangar_id>',
      ),
    ],
    [
      'a field published twice in a record',
      speechXml(doubled()).replace('<parti>S</parti>', '<parti>S</parti><parti>M</parti>'),
    ],
    [
      'an element inside a field',
      speechXml(doubled()).replace('<parti>S</parti>', '<parti><kod>S</kod></parti>'),
    ],
    ['a cut body of another element', '<dokumentstatus><dokument><dok_id>HC091'],
    [
      'records behind a DOCTYPE entity declaration',
      `<!DOCTYPE anforande [<!ENTITY talare "Synthetic Speaker">]>${speechXml(doubled()).replaceAll(
        '<talare>Synthetic Speaker</talare>',
        '<talare>&talare;</talare>',
      )}`,
    ],
    ['a whitespace body', '\r\n'],
  ])('keeps the invalid-JSON failure for %s', async (_case, response) => {
    const { outcomes } = await loadTwice(response);
    for (const outcome of outcomes)
      expect(outcome).toMatchObject({
        message: 'Riksdagen returned invalid JSON.',
        data: { reason: 'upstream_schema_invalid', retryable: false },
      });
  });
  it('refuses an undeclared entity in a doubled body', async () => {
    const { outcomes } = await loadTwice(
      speechXml(doubled()).replaceAll('Synthetic Speaker', 'Synthetic&nbsp;Speaker'),
    );
    for (const outcome of outcomes)
      expect(outcome).toMatchObject({
        message: 'Riksdagen returned malformed speech XML.',
        data: { reason: 'upstream_schema_invalid' },
      });
  });
});

describe('published party codes', () => {
  /** One session's candidate list on a fresh service, filtered by `party` when given. */
  async function loadSession(rows: unknown[], session: string, party?: string) {
    const service = new RiksdagService({
      fetch: async () =>
        Response.json({ anforandelista: { '@antal': String(rows.length), anforande: rows } }),
    });
    using budget = createToolBudget();
    try {
      return await loadSpeechCandidates(service, budget, {
        session,
        speechType: 'all',
        ...(party === undefined ? {} : { party }),
      });
    } finally {
      service.dispose();
    }
  }
  it('keeps uppercase codes from 2010/11 on, under a filter and without one', async () => {
    const rows = [1, 2].map((number) => ({
      ...lowercaseEraRow(number, 'M', '2010/11'),
      talare: `SYNTHETIC SPEAKER ${number} (M)`,
    }));
    for (const party of [undefined, 'M'])
      await expect(loadSession(rows, '2010/11', party)).resolves.toMatchObject({
        records: [{ party: 'M' }, { party: 'M' }],
      });
  });
  it('keeps a code outside the reference table as published and never fails an unfiltered search', async () => {
    const { records } = await loadSession([lowercaseEraRow(1, 'xyz')], '2005/06');
    expect(records).toMatchObject([{ party: 'xyz', speaker: 'SYNTHETIC SPEAKER 1 (xyz)' }]);
  });
  it('passes a lowercase-era party filter and returns the reference spelling', async () => {
    const rows = [1, 2, 3].map((number) => lowercaseEraRow(number, 's'));
    const { records } = await loadSession(rows, '2005/06', 'S');
    expect(records.map((record) => record.party)).toEqual(['S', 'S', 'S']);
    // The published speaker text keeps its source spelling.
    expect(records[0]?.speaker).toBe('SYNTHETIC SPEAKER 1 (s)');
  });
  it('still fails a filtered search whose row carries another canonical code', async () => {
    const rows = [lowercaseEraRow(1, 's'), lowercaseEraRow(2, 'm')];
    await expect(loadSession(rows, '2005/06', 'S')).rejects.toMatchObject({
      data: { reason: 'upstream_identity_mismatch' },
    });
    await expect(loadSession([lowercaseEraRow(1, 'fp')], '2005/06', 'L')).rejects.toMatchObject({
      data: { reason: 'upstream_identity_mismatch' },
    });
  });
  it('canonicalizes every 1993/94 code in an unfiltered search and in get mode', async () => {
    const published = ['s', 'fp', 'kds', 'nyd', 'm', '-'];
    const rows = published.map((parti, index) => lowercaseEraRow(index + 1, parti, '1993/94'));
    const { records } = await loadSession(rows, '1993/94');
    expect(records.map((record) => record.party)).toEqual(['S', 'FP', 'KDS', 'NYD', 'M', '-']);
    const detail = lowercaseEraRow(3, 'kds', '1993/94');
    const service = new RiksdagService({
      fetch: async () => Response.json({ anforande: { ...detail, anforandetext: '<p>Text</p>' } }),
    });
    using budget = createToolBudget();
    try {
      await expect(loadSpeechDetail(service, budget, 'GH09124-3')).resolves.toMatchObject({
        found: true,
        record: { party: 'KDS', speaker: 'SYNTHETIC SPEAKER 3 (kds)' },
      });
    } finally {
      service.dispose();
    }
  });
  it('collapses two copies that differ only in the case of their party code', async () => {
    const [copy, other] = duplicatedRows(1);
    const { records, collapsedCount } = await loadList('2', [
      { ...copy, parti: 's' },
      { ...other, parti: 'S' },
    ]);
    expect(collapsedCount).toBe(1);
    expect(records).toMatchObject([{ party: 'S' }]);
  });
});

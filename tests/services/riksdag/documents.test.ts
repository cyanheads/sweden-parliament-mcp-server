/** @fileoverview Endpoint parsing and exact report resolution through injected Fetch. @module tests/services/riksdag/documents */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  documentStatusUrl,
  loadDocumentStatus,
  parseStatusradRepeal,
  resolveReport,
  searchDocuments,
} from '@/services/riksdag/documents.js';
import { RiksdagService } from '@/services/riksdag/riksdag-service.js';
import { htmlToMarkdown } from '@/services/riksdag/text.js';
import { createToolBudget } from '@/services/riksdag/transport.js';
import { loadVoteReport } from '@/services/riksdag/votes.js';
import { convertedReport, convertedReportRevision, reportFixture } from './document-fixtures.js';

/** Counts converter calls below the service cache; every call still runs the real converter. */
vi.mock('@/services/riksdag/text.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/riksdag/text.js')>();
  return { ...actual, htmlToMarkdown: vi.fn(actual.htmlToMarkdown) };
});
const converter = vi.mocked(htmlToMarkdown);
const { htmlToMarkdown: convert } = await vi.importActual<
  typeof import('@/services/riksdag/text.js')
>('@/services/riksdag/text.js');

describe('status conversions memoized with the cached record', () => {
  /** Serves `convertedReport` bodies by document ID; `bodies` overrides a record's HTML. */
  function statusSource(bodies = new Map<string, string>()) {
    return vi.fn<typeof fetch>().mockImplementation(async (request) => {
      const id = /\/dokumentstatus\/(.+)\.json$/.exec(new URL(String(request)).pathname)?.[1];
      if (!id) throw new Error(`Unexpected synthetic route ${String(request)}`);
      return Response.json(convertedReport(id, bodies.get(id)));
    });
  }
  async function load(service: RiksdagService, id = 'HC01KU1', signal?: AbortSignal) {
    using budget = createToolBudget(signal);
    const result = await loadDocumentStatus(service, id, budget);
    if (!result.found) throw new Error('Expected a synthetic record.');
    return result;
  }
  const services: RiksdagService[] = [];
  function service(network: typeof fetch) {
    const created = new RiksdagService({ fetch: network });
    services.push(created);
    return created;
  }
  /** Results from different services differ only in their per-fetch source time. */
  function withoutFetchTime<T extends { retrievedAt: string }>({ retrievedAt: _, ...rest }: T) {
    return rest;
  }
  beforeEach(() => {
    converter.mockClear();
  });
  afterEach(() => {
    for (const created of services.splice(0)) created.dispose();
    converter.mockImplementation(convert);
    vi.useRealTimers();
  });

  it('converts a record once and returns identical results on warm calls', async () => {
    const network = statusSource();
    const cached = service(network);
    const cold = await load(cached);
    // One body, two proposals and one notice property.
    expect(converter).toHaveBeenCalledTimes(4);
    expect(cold.record.revision).toBe(convertedReportRevision);
    for (let i = 0; i < 3; i++) expect(await load(cached, 'hc01ku1')).toEqual(cold);
    expect(converter).toHaveBeenCalledTimes(4);
    expect(network).toHaveBeenCalledTimes(1);
  });
  it('serves riksdag_get_votes report loads from the same memo with an unchanged revision', async () => {
    const cached = service(statusSource());
    const fresh = service(statusSource());
    using budget = createToolBudget();
    const expected = await loadVoteReport(fresh, '2024/25', undefined, 'HC01KU1', budget);
    converter.mockClear();
    await load(cached);
    expect(converter).toHaveBeenCalledTimes(4);
    const primed = await loadVoteReport(cached, '2024/25', undefined, 'HC01KU1', budget);
    const repeated = await loadVoteReport(cached, '2024/25', undefined, 'HC01KU1', budget);
    expect(converter).toHaveBeenCalledTimes(4);
    expect(repeated).toEqual(primed);
    expect(withoutFetchTime(primed)).toEqual(withoutFetchTime(expected));
  });
  it('returns the same record on a fresh service and after priming calls on other records', async () => {
    const bodies = new Map([['HC01KU2', '<h2>Annan</h2><p>Helt <em>annan</em> text.</p>']]);
    const primed = service(statusSource(bodies));
    await load(primed, 'HC01KU2');
    const cold = await load(primed);
    await load(primed, 'HC01KU2');
    const warm = await load(primed);
    const fresh = withoutFetchTime(await load(service(statusSource(bodies))));
    expect(withoutFetchTime(cold)).toEqual(fresh);
    expect(withoutFetchTime(warm)).toEqual(fresh);
    expect(fresh.record.revision).toBe(convertedReportRevision);
    expect((await load(primed, 'HC01KU2')).record.text).toBe('## Annan\n\nHelt _annan_ text.');
  });
  it('converts changed HTML afresh after the TTL and rejects the prior revision', async () => {
    vi.useFakeTimers();
    const bodies = new Map([['HC01KU1', '<p>Före</p>']]);
    const network = statusSource(bodies);
    const cached = service(network);
    const before = await load(cached);
    vi.advanceTimersByTime(300000);
    bodies.set('HC01KU1', '<p>Efter</p>');
    converter.mockClear();
    const after = await load(cached);
    expect(network).toHaveBeenCalledTimes(2);
    expect(converter.mock.calls.map(([html]) => html)).toContain('<p>Efter</p>');
    expect(after.record.text).toBe('Efter');
    expect(after.record.revision).not.toBe(before.record.revision);
  });
  it('converts changed HTML afresh after eviction', async () => {
    const bodies = new Map([['HC01KU1', '<p>Före</p>']]);
    const network = statusSource(bodies);
    const cached = service(network);
    expect((await load(cached)).record.text).toBe('Före');
    for (let i = 2; i <= 65; i++) await load(cached, `HC01KU${i}`);
    bodies.set('HC01KU1', '<p>Efter</p>');
    expect((await load(cached)).record.text).toBe('Efter');
    expect(network).toHaveBeenCalledTimes(66);
  });
  it('leaves a complete memo when the caller cancels during conversion', async () => {
    const body = convertedReport().dokumentstatus.dokument.html;
    const cached = service(statusSource());
    const controller = new AbortController();
    converter.mockImplementation((html) => {
      if (html === body) controller.abort();
      return convert(html);
    });
    await expect(load(cached, 'HC01KU1', controller.signal)).rejects.toMatchObject({
      code: JsonRpcErrorCode.RequestCancelled,
    });
    expect(converter).toHaveBeenCalledTimes(4);
    const next = await load(cached);
    expect(converter).toHaveBeenCalledTimes(4);
    const fresh = await load(service(statusSource()));
    expect(withoutFetchTime(next)).toEqual(withoutFetchTime(fresh));
  });
  it('never converts SFS HTML, whose published text is returned instead', async () => {
    const html = '<p>Lagtext i <b>HTML</b></p>';
    const network = vi.fn<typeof fetch>().mockImplementation(async () =>
      Response.json({
        dokumentstatus: {
          dokument: { dok_id: 'sfs-2000-100', doktyp: 'sfs', html, text: 'Lagtext\r\n1 §' },
        },
      }),
    );
    const result = await load(service(network), 'sfs-2000-100');
    expect(result.record.text).toBe('Lagtext\r\n1 §');
    expect(converter.mock.calls.map(([source]) => source)).not.toContain(html);
  });
  it('aligns each converted proposal with its own decision point', async () => {
    const report = convertedReport();
    const points = report.dokumentstatus.dokutskottsforslag.utskottsforslag.map(
      ({ forslag: _, ...point }, i) => (i === 0 ? point : { ...point, forslag: '<p>B</p>' }),
    );
    const network = vi.fn<typeof fetch>().mockImplementation(async () =>
      Response.json({
        dokumentstatus: {
          ...report.dokumentstatus,
          dokutskottsforslag: { utskottsforslag: points },
        },
      }),
    );
    const { decisions } = (await load(service(network))).record;
    expect(decisions.map(({ point, proposal }) => [point, proposal])).toEqual([
      [1, undefined],
      [2, 'B'],
    ]);
  });
});

describe('document endpoint contracts', () => {
  it('normalizes missing and singleton status children without fabricating values', async () => {
    const network = vi.fn<typeof fetch>().mockImplementation(async () =>
      Response.json({
        dokumentstatus: {
          dokument: { dok_id: 'HC01KU1' },
          dokaktivitet: { aktivitet: { kod: 'A' } },
          dokmotforslag: null,
          dokbilaga: { bilaga: null },
        },
      }),
    );
    const service = new RiksdagService({ fetch: network });
    using budget = createToolBudget();
    try {
      const result = await loadDocumentStatus(service, 'HC01KU1', budget);
      expect(result).toMatchObject({
        found: true,
        record: {
          decisions: [],
          reservations: [],
          activities: [{ code: 'A' }],
          properties: [],
          attachments: [],
          references: [],
        },
      });
      if (!result.found) throw new Error('Expected synthetic report.');
      expect(result.record.text).toBeUndefined();
      expect(result.record.metadata.publicationStatus).toBeUndefined();
      expect(result.record.metadata.chamberStatus).toBeUndefined();
    } finally {
      service.dispose();
    }
  });
  it.each([{ doktyp: 'mot' }, { rm: '2025/26' }, { organ: 'FiU' }])(
    'rejects search filter contradictions %j',
    async (contradiction) => {
      const service = new RiksdagService({
        fetch: async () =>
          Response.json({
            dokumentlista: {
              dokument: {
                dok_id: 'HC01KU1',
                doktyp: 'bet',
                rm: '2024/25',
                organ: 'KU',
                ...contradiction,
              },
            },
          }),
      });
      using budget = createToolBudget();
      try {
        await expect(
          searchDocuments(
            service,
            { page: 1, pageSize: 10, documentType: 'bet', session: '2024/25', committee: 'KU' },
            budget,
          ),
        ).rejects.toMatchObject({ data: { reason: 'upstream_identity_mismatch' } });
      } finally {
        service.dispose();
      }
    },
  );
  it('accepts a row whose organ differs from the committee filter only in case', async () => {
    const service = new RiksdagService({
      fetch: async () =>
        Response.json({
          dokumentlista: {
            '@traffar': '2',
            dokument: [
              { dok_id: 'HC01KU1', doktyp: 'bet', organ: 'ku' },
              { dok_id: 'HC01KU2', doktyp: 'bet', organ: 'KU' },
            ],
          },
        }),
    });
    using budget = createToolBudget();
    try {
      const page = await searchDocuments(
        service,
        { page: 1, pageSize: 10, documentType: 'bet', committee: 'KU' },
        budget,
      );
      expect(page.items.map(({ committee }) => committee)).toEqual(['ku', 'KU']);
    } finally {
      service.dispose();
    }
  });
  describe('ministry filter', () => {
    /** Serves one list page of directive rows with the given organs and records each request. */
    function directives(...organs: (string | undefined)[]) {
      return vi.fn<typeof fetch>().mockImplementation(async () =>
        Response.json({
          dokumentlista: {
            '@traffar': String(organs.length),
            dokument: organs.map((organ, i) => ({
              dok_id: `HD03${i + 1}`,
              doktyp: 'dir',
              rm: '2025/26',
              ...(organ === undefined ? {} : { organ }),
            })),
          },
        }),
      );
    }
    async function search(network: typeof fetch, ministry: string) {
      const service = new RiksdagService({ fetch: network });
      using budget = createToolBudget();
      try {
        return await searchDocuments(
          service,
          { page: 1, pageSize: 10, documentType: 'dir', ministry },
          budget,
        );
      } finally {
        service.dispose();
      }
    }
    it('sends the value unchanged as org and keeps rows whose organ differs only in case or is absent', async () => {
      const network = directives('Fi-dep', 'fI-dep', undefined);
      const page = await search(network, 'Fi-dep');
      expect(network).toHaveBeenCalledTimes(1);
      expect(new URL(String(network.mock.calls[0]?.[0])).searchParams.get('org')).toBe('Fi-dep');
      expect(page.items.map(({ committee }) => committee)).toEqual(['Fi-dep', 'fI-dep', undefined]);
    });
    it('matches a non-ASCII organ ignoring case', async () => {
      const network = directives('Klimat- och näringslivsdepartementet');
      const page = await search(network, 'KLIMAT- OCH NÄRINGSLIVSDEPARTEMENTET');
      expect(new URL(String(network.mock.calls[0]?.[0])).searchParams.get('org')).toBe(
        'KLIMAT- OCH NÄRINGSLIVSDEPARTEMENTET',
      );
      expect(page.returnedCount).toBe(1);
    });
    it('fails a row published by another organ as an identity mismatch, past the first row', async () => {
      await expect(
        search(directives('Fi-dep', 'Fi-dep', 'Ju-dep'), 'Fi-dep'),
      ).rejects.toMatchObject({
        code: JsonRpcErrorCode.SerializationError,
        data: { reason: 'upstream_identity_mismatch' },
      });
    });
  });
  it('finds an exact report on a later page despite broad nonmatching rows and hit counts', async () => {
    const network = vi.fn<typeof fetch>().mockImplementation(async (request) => {
      const url = new URL(String(request));
      if (url.pathname !== '/dokumentlista/') return Response.json(reportFixture());
      return Response.json({
        dokumentlista:
          url.searchParams.get('p') === '1'
            ? {
                '@traffar': '6',
                '@nasta_sida': 'https://data.riksdagen.se/dokumentlista/?p=2',
                dokument: [
                  { dok_id: 'HC01KU2', doktyp: 'bet', rm: '2024/25', beteckning: 'KU2' },
                  { dok_id: 'HC01KU3', doktyp: 'mot', rm: '2024/25', beteckning: 'KU1' },
                ],
              }
            : {
                '@traffar': '6',
                dokument: { dok_id: 'HC01KU1', doktyp: 'bet', rm: '2024/25', beteckning: 'KU1' },
              },
      });
    });
    const service = new RiksdagService({ fetch: network });
    using budget = createToolBudget();
    try {
      await expect(resolveReport(service, '2024/25', 'KU1', budget)).resolves.toMatchObject({
        found: true,
        documentId: 'HC01KU1',
      });
      expect(network).toHaveBeenCalledTimes(3);
      const second = new URL(String(network.mock.calls[1]?.[0]));
      expect(Object.fromEntries(second.searchParams)).toEqual({
        bet: 'KU1',
        doktyp: 'bet',
        p: '2',
        rm: '2024/25',
        sz: '2',
        utformat: 'json',
      });
    } finally {
      service.dispose();
    }
  });
  it('normalizes every nested collection and retains publication and chamber state separately', async () => {
    const network = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => Response.json(reportFixture()));
    const service = new RiksdagService({ fetch: network });
    using budget = createToolBudget();
    try {
      const result = await loadDocumentStatus(service, 'hc01ku1', budget);
      expect(result.found).toBe(true);
      if (!result.found) throw new Error('Expected synthetic report.');
      expect(result.record.metadata).toMatchObject({
        documentId: 'HC01KU1',
        publicationStatus: 'Publicerad',
        chamberStatus: 'Avgjort',
        sourceUrl: 'https://data.riksdagen.se/dokument/HC01KU1',
        sourceTextUrl: 'https://data.riksdagen.se/dokument/HC01KU1.text',
        publishedAt: '2025-01-02 12:00:00',
      });
      expect(result.record.decisions[2]).toMatchObject({
        point: 3,
        heading: 'Punkt 3',
        proposal: 'Förslag 3',
        proposalSourceHtml: '<p>Förslag 3</p>',
        decisionType: 'röstning',
        voteId: 'VOTE-3',
        winner: 'utskottet',
        session: '2024/25',
        report: 'KU1',
        sourceUrl: 'https://data.riksdagen.se/votering/3',
      });
      expect(result.record.reservations[2]).toEqual({
        number: '3',
        heading: 'Reservation 3',
        parties: 'S, M',
        type: 'reservation',
        point: '3',
      });
      expect(result.record.activities[2]).toEqual({
        code: 'A3',
        name: 'Händelse 3',
        date: '2025-01-02 12:00',
        status: 'publicerad',
        process: 'beredning',
      });
      expect(result.record.properties[2]).toEqual({
        code: 'P3',
        name: 'Egenskap 3',
        text: 'Värde 3',
      });
      expect(result.record.attachments[2]).toMatchObject({
        title: 'Bilaga 3',
        filename: 'synthetic-3.pdf',
        type: 'pdf',
        sizeBytes: '00042',
        sourceUrl: 'https://example.test/attachment-3.pdf',
      });
      expect(result.record.references[2]).toEqual({
        relationship: 'behandlar',
        description: 'Källrelation',
        documentId: 'HC02MOT3',
        documentType: 'mot',
        session: '2024/25',
        designation: '3',
        title: 'Motion 3',
        subtitle: 'Underrubrik',
      });
      expect(result.record.text).toBe('# Rubrik 😀\n\nFörsta stycket.\n\nAndra stycket.');
      expect(network).toHaveBeenCalledTimes(1);
    } finally {
      service.dispose();
    }
  });
  it.each([
    'wrong-id',
    'duplicate-point',
    'wrong-session',
    'wrong-report',
    'missing-wrapper',
    'primitive-child',
  ])('rejects malformed status %s before caching', async (kind) => {
    const fixture = reportFixture();
    let payload: unknown = fixture;
    if (kind === 'wrong-id') fixture.dokumentstatus.dokument.dok_id = 'HC01KU2';
    if (kind === 'duplicate-point')
      fixture.dokumentstatus.dokutskottsforslag.utskottsforslag[1]!.punkt = '1';
    if (kind === 'wrong-session')
      fixture.dokumentstatus.dokutskottsforslag.utskottsforslag[0]!.rm = '2025/26';
    if (kind === 'wrong-report')
      fixture.dokumentstatus.dokutskottsforslag.utskottsforslag[0]!.bet = 'KU2';
    if (kind === 'missing-wrapper') payload = {};
    if (kind === 'primitive-child')
      payload = {
        dokumentstatus: { dokument: { dok_id: 'HC01KU1' }, dokaktivitet: { aktivitet: 'bad' } },
      };
    const network = vi.fn<typeof fetch>().mockImplementation(async () => Response.json(payload));
    const service = new RiksdagService({ fetch: network });
    using budget = createToolBudget();
    try {
      for (let i = 0; i < 2; i++)
        await expect(loadDocumentStatus(service, 'HC01KU1', budget)).rejects.toMatchObject({
          data: {
            reason: ['wrong-id', 'wrong-session', 'wrong-report'].includes(kind)
              ? 'upstream_identity_mismatch'
              : 'upstream_schema_invalid',
          },
        });
      expect(network).toHaveBeenCalledTimes(2);
    } finally {
      service.dispose();
    }
  });
  it.each([
    { '@sida': '2', dokument: [] },
    { '@traffar': '2', dokument: [{ dok_id: 'HC01KU1' }] },
    { dokument: [{ dok_id: 'HC01KU1' }, { dok_id: 'hc01ku1' }] },
    { '@nasta_sida': 'https://example.test/dokumentlista/?p=2', dokument: [] },
  ])('rejects inconsistent search page identities', async (root) => {
    const service = new RiksdagService({
      fetch: async () => Response.json({ dokumentlista: root }),
    });
    using budget = createToolBudget();
    try {
      await expect(
        searchDocuments(service, { page: 1, pageSize: 2 }, budget),
      ).rejects.toMatchObject({
        data: { reason: expect.stringMatching(/upstream_(schema_invalid|identity_mismatch)/) },
      });
    } finally {
      service.dispose();
    }
  });
  describe('member-profile rows in search pages', () => {
    const profile = { database: 'ledamot', dok_id: '', doktyp: '', rm: '', titel: 'Syntetisk (L)' };
    const row = (i: number) => ({ database: 'dokument', dok_id: `HD02${i}`, doktyp: 'mot' });
    async function search(root: Record<string, unknown>, pageSize = 10) {
      const service = new RiksdagService({
        fetch: async () => Response.json({ dokumentlista: root }),
      });
      using budget = createToolBudget();
      try {
        return await searchDocuments(service, { page: 1, pageSize, query: 'klimat' }, budget);
      } finally {
        service.dispose();
      }
    }
    it('skips them, keeps source order and counts them apart from documents', async () => {
      const result = await search({
        '@traffar': '22581',
        dokument: [row(1), profile, row(2), profile, ...[3, 4, 5, 6, 7, 8].map(row)],
      });
      expect(result).toMatchObject({ returnedCount: 8, totalCount: 22581, hasMore: true });
      expect(result.skippedMemberRows).toBe(2);
      expect(result.items.map((item) => item.documentId)).toEqual(
        [1, 2, 3, 4, 5, 6, 7, 8].map((i) => `HD02${i}`),
      );
    });
    it('reads a singleton member-profile row as an empty document page', async () => {
      const result = await search({ '@traffar': '1', dokument: profile });
      expect(result).toMatchObject({ items: [], returnedCount: 0, hasMore: false });
      expect(result.skippedMemberRows).toBe(1);
    });
    it('reports zero skipped rows on a page without them', async () => {
      const result = await search({ '@traffar': '2', dokument: [row(1), row(2)] });
      expect(result.skippedMemberRows).toBe(0);
    });
    it.each([
      { name: 'a document row', blank: { database: 'dokument', dok_id: '' } },
      { name: 'a row without database', blank: { dok_id: '' } },
      { name: 'a whitespace identity', blank: { database: 'alla', dok_id: ' ' } },
      { name: 'a calendar row', blank: { database: 'kalender', dok_id: ' ' } },
    ])('still rejects $name with a blank document ID', async ({ blank }) => {
      await expect(
        search({ '@traffar': '3', dokument: [row(1), profile, blank] }),
      ).rejects.toMatchObject({ data: { reason: 'upstream_schema_invalid' } });
    });
    it('checks the page length against raw rows, member profiles included', async () => {
      await expect(
        search({
          '@traffar': '10',
          dokument: [row(1), profile, profile, ...[2, 3, 4, 5, 6, 7].map(row)],
        }),
      ).rejects.toMatchObject({
        message: 'Document search page length contradicts the published hit count.',
        data: { reason: 'upstream_schema_invalid' },
      });
      const full = await search({
        '@traffar': '10',
        dokument: [row(1), profile, profile, ...[2, 3, 4, 5, 6, 7, 8].map(row)],
      });
      expect(full).toMatchObject({ returnedCount: 8, skippedMemberRows: 2, hasMore: false });
    });
    it('still rejects duplicate document IDs beside member profiles', async () => {
      await expect(
        search({ '@traffar': '4', dokument: [row(1), profile, profile, row(1)] }),
      ).rejects.toMatchObject({
        message: 'Document search returned duplicate document IDs.',
        data: { reason: 'upstream_schema_invalid' },
      });
    });
    it('still rejects one record listed twice by two numbered hits outside the calendar', async () => {
      await expect(
        search({
          '@traffar': '2',
          dokument: [
            { ...row(1), traff: '1' },
            { ...row(1), traff: '2' },
          ],
        }),
      ).rejects.toMatchObject({
        message: 'Document search returned duplicate document IDs.',
        data: { reason: 'upstream_schema_invalid' },
      });
    });
    it('skips a member-profile row during exact report resolution', async () => {
      const network = vi.fn<typeof fetch>().mockImplementation(async (request) =>
        new URL(String(request)).pathname === '/dokumentlista/'
          ? Response.json({
              dokumentlista: {
                '@traffar': '2',
                dokument: [
                  profile,
                  { dok_id: 'HC01KU1', doktyp: 'bet', rm: '2024/25', beteckning: 'KU1' },
                ],
              },
            })
          : Response.json(reportFixture()),
      );
      const service = new RiksdagService({ fetch: network });
      using budget = createToolBudget();
      try {
        await expect(resolveReport(service, '2024/25', 'KU1', budget)).resolves.toMatchObject({
          found: true,
          documentId: 'HC01KU1',
        });
      } finally {
        service.dispose();
      }
    });
  });
  /**
   * Row shapes of the source's unfiltered and session listings: it numbers hits (`traff`), repeats a
   * recurring calendar event once per occurrence date under one hit, lists some records again as a
   * calendar entry under a second hit, and mixes in web pages and per-occurrence calendar rows.
   */
  describe('calendar and web-page rows in search pages', () => {
    const record = (id: string, traff: number) => ({
      database: 'dokument',
      dok_id: id,
      doktyp: 'utskottsmöte',
      rm: '2025/26',
      beteckning: id.slice(4),
      datum: '2026-10-20 11:00:00',
      dokument_url_html: `//data.riksdagen.se/dokument/${id}.htm`,
      traff: String(traff),
    });
    const calendar = (id: string, traff: number, datum: string) => ({
      database: 'kalender',
      dok_id: id,
      doktyp: 'kal-vi',
      rm: '2025/26',
      beteckning: '',
      datum,
      dokument_url_html: null,
      traff: String(traff),
    });
    const webPage = (traff: number, titel: string) => ({
      database: 'episerver',
      dok_id: '515a17de-c53e-4f2f-9372-077d1e6b3e7e',
      doktyp: '',
      typ: '',
      titel,
      traff: String(traff),
    });
    async function search(dokument: unknown[], traffar: number, input = { page: 1, pageSize: 10 }) {
      const service = new RiksdagService({
        fetch: async () =>
          Response.json({ dokumentlista: { '@traffar': String(traffar), dokument } }),
      });
      using budget = createToolBudget();
      try {
        return await searchDocuments(service, { ...input, session: '2025/26' }, budget);
      } finally {
        service.dispose();
      }
    }
    it('lists a recurring event once, at its first occurrence, and counts it as one hit', async () => {
      const result = await search(
        [
          record('HDA3UU1', 1),
          calendar('HDC420260425vi4', 2, '2026-04-25 15:30:00'),
          record('HDA3UU2', 3),
          calendar('HDC420260425vi4', 2, '2026-04-26 15:30:00'),
          calendar('HDC420260425vi4', 2, '2026-05-02 15:30:00'),
        ],
        3,
      );
      expect(result.items.map((item) => [item.documentId, item.date])).toEqual([
        ['HDA3UU1', '2026-10-20 11:00:00'],
        ['HDC420260425VI4', '2026-04-25 15:30:00'],
        ['HDA3UU2', '2026-10-20 11:00:00'],
      ]);
      expect(result).toMatchObject({ returnedCount: 3, mergedRows: 2, hasMore: false });
    });
    it.each([
      { order: 'before', rows: [record('HDA3UU3', 1), calendar('HDA3UU3', 2, '2026-10-20')] },
      { order: 'after', rows: [calendar('HDA3UU3', 1, '2026-10-20'), record('HDA3UU3', 2)] },
    ])(
      'returns a record once, with its own metadata, when its calendar entry comes $order it',
      async ({ rows }) => {
        const result = await search([...rows, record('HDA3UU4', 3)], 3);
        expect(result.items).toEqual([
          expect.objectContaining({
            documentId: 'HDA3UU3',
            designation: 'UU3',
            date: '2026-10-20 11:00:00',
            sourceUrl: 'https://data.riksdagen.se/dokument/HDA3UU3.htm',
          }),
          expect.objectContaining({ documentId: 'HDA3UU4' }),
        ]);
        expect(result).toMatchObject({ returnedCount: 2, mergedRows: 1 });
      },
    );
    it('skips web-page rows and counts them apart from documents', async () => {
      const result = await search(
        [
          record('HDA3UU1', 1),
          webPage(2, 'Nu räknas rösterna'),
          webPage(3, 'The votes are being counted'),
          record('HDA3UU2', 4),
        ],
        4,
      );
      expect(result.items.map((item) => item.documentId)).toEqual(['HDA3UU1', 'HDA3UU2']);
      expect(result).toMatchObject({ skippedWebPageRows: 2, skippedMemberRows: 0, mergedRows: 0 });
    });
    it("lists calendar rows for single event occurrences under their event's record, once, at the first occurrence", async () => {
      const result = await search(
        [
          record('HDA3UU1', 1),
          calendar('HEC420261102vi1-u26348', 2, '2026-12-14 17:15:00'),
          record('HDA3UU2', 3),
          calendar('HEC420261102vi1-u26349', 4, '2026-12-15 17:15:00'),
        ],
        4,
      );
      expect(result.items.map((item) => [item.documentId, item.date])).toEqual([
        ['HDA3UU1', '2026-10-20 11:00:00'],
        ['HEC420261102VI1', '2026-12-14 17:15:00'],
        ['HDA3UU2', '2026-10-20 11:00:00'],
      ]);
      expect(result.items[1]).toMatchObject({
        sourceUrl: 'https://data.riksdagen.se/dokument/HEC420261102VI1',
        statusUrl: 'https://data.riksdagen.se/dokumentstatus/HEC420261102VI1.json',
      });
      expect(result).toMatchObject({
        occurrenceRows: 2,
        mergedRows: 1,
        skippedCalendarRows: 0,
        returnedCount: 3,
      });
    });
    it('checks a single-occurrence calendar row against the filters like any record row', async () => {
      await expect(
        search([{ ...calendar('HEC420261102vi1-u26348', 1, '2026-12-14'), rm: '2026/27' }], 1),
      ).rejects.toMatchObject({ data: { reason: 'upstream_identity_mismatch' } });
    });
    it('skips calendar rows with no record ID, such as cancelled entries, and counts them as hits', async () => {
      const cancelled = {
        database: 'kalender',
        dok_id: '',
        id: 'rd',
        doktyp: 'kam-ip',
        rm: '2025/26',
        titel: 'INSTÄLLT - Interpellationsdebatt',
        traff: '2',
      };
      const result = await search([record('HDA3UU1', 1), cancelled, record('HDA3UU2', 3)], 3);
      expect(result.items.map((item) => item.documentId)).toEqual(['HDA3UU1', 'HDA3UU2']);
      expect(result).toMatchObject({
        skippedCalendarRows: 1,
        occurrenceRows: 0,
        returnedCount: 2,
        hasMore: false,
      });
    });
    it('checks the page length against hits, not repeated occurrence rows', async () => {
      const occurrences = [
        calendar('HDC420260425vi4', 2, '2026-04-25'),
        calendar('HDC420260425vi4', 2, '2026-04-26'),
      ];
      await expect(
        search([record('HDA3UU1', 1), ...occurrences], 10, { page: 1, pageSize: 3 }),
      ).rejects.toMatchObject({
        message: 'Document search page length contradicts the published hit count.',
      });
      await expect(
        search([record('HDA3UU1', 1), ...occurrences, record('HDA3UU2', 3)], 10, {
          page: 1,
          pageSize: 3,
        }),
      ).resolves.toMatchObject({ returnedCount: 3, mergedRows: 1, hasMore: true });
    });
    it.each([
      {
        name: 'name different records',
        rows: [
          calendar('HDC420260425vi4', 1, '2026-04-25'),
          calendar('HDC420260425vi5', 1, '2026-04-25'),
        ],
      },
      { name: 'repeat a record row', rows: [record('HDA3UU1', 1), record('HDA3UU1', 1)] },
    ])('rejects rows of one hit that $name', async ({ rows }) => {
      await expect(search(rows, 1)).rejects.toMatchObject({
        message: 'Document search rows of one hit contradict each other.',
        data: { reason: 'upstream_schema_invalid' },
      });
    });
    it('drops whole leading hits, occurrence rows included, from a page read through the window edge', async () => {
      const requests: URL[] = [];
      const service = new RiksdagService({
        fetch: async (request) => {
          requests.push(new URL(String(request)));
          return Response.json({
            dokumentlista: {
              '@traffar': '12345',
              '@sida': '2500',
              dokument: [
                calendar('HDC420260425vi4', 9997, '2026-04-25'),
                record('HDA3UU1', 9998),
                calendar('HDC420260425vi4', 9997, '2026-04-26'),
                record('HDA3UU2', 9999),
                record('HDA3UU3', 10_000),
              ],
            },
          });
        },
      });
      using budget = createToolBudget();
      try {
        const result = await searchDocuments(service, { page: 770, pageSize: 13 }, budget);
        expect(
          requests.map((url) => [url.searchParams.get('p'), url.searchParams.get('sz')]),
        ).toEqual([['2500', '4']]);
        expect(result.items.map((item) => item.documentId)).toEqual([
          'HDA3UU1',
          'HDA3UU2',
          'HDA3UU3',
        ]);
        expect(result).toMatchObject({ mergedRows: 0, rowWindow: 'end', hasMore: false });
      } finally {
        service.dispose();
      }
    });
    it('drops leading hits by their number when the source lists the page out of hit order', async () => {
      // The source lists some pages by ascending date, so their highest-numbered hits come first.
      const service = new RiksdagService({
        fetch: async () =>
          Response.json({
            dokumentlista: {
              '@traffar': '12345',
              '@sida': '2500',
              dokument: [
                record('HDA3UU4', 10_000),
                record('HDA3UU3', 9999),
                record('HDA3UU2', 9998),
                calendar('HDC420260425vi4', 9997, '2026-04-25'),
                calendar('HDC420260425vi4', 9997, '2026-04-26'),
              ],
            },
          }),
      });
      using budget = createToolBudget();
      try {
        const result = await searchDocuments(service, { page: 770, pageSize: 13 }, budget);
        expect(result.items.map((item) => item.documentId)).toEqual([
          'HDA3UU4',
          'HDA3UU3',
          'HDA3UU2',
        ]);
        expect(result).toMatchObject({ returnedCount: 3, mergedRows: 0, rowWindow: 'end' });
      } finally {
        service.dispose();
      }
    });
  });
  it('resolves a single exact report with a fixed allowlist and fetches complete decisions', async () => {
    const network = vi.fn<typeof fetch>().mockImplementation(async (request) =>
      new URL(String(request)).pathname === '/dokumentlista/'
        ? Response.json({
            dokumentlista: {
              '@traffar': '1',
              dokument: { dok_id: 'HC01KU1', doktyp: 'bet', rm: '2024/25', beteckning: 'KU1' },
            },
          })
        : Response.json(reportFixture()),
    );
    const service = new RiksdagService({ fetch: network });
    using budget = createToolBudget();
    try {
      const result = await resolveReport(service, '2024/25', '2024/25:ku1', budget);
      expect(result).toMatchObject({
        found: true,
        documentId: 'HC01KU1',
        record: { decisions: [{ point: 1 }, { point: 2 }, { point: 3 }] },
      });
      expect(String(network.mock.calls[0]?.[0])).toBe(
        'https://data.riksdagen.se/dokumentlista/?bet=KU1&doktyp=bet&p=1&rm=2024%2F25&sz=2&utformat=json',
      );
      expect(String(network.mock.calls[1]?.[0])).toBe(
        'https://data.riksdagen.se/dokumentstatus/HC01KU1.json',
      );
    } finally {
      service.dispose();
    }
  });
  it('returns a report miss and distinguishes ambiguous exact identities', async () => {
    for (const count of [0, 2]) {
      const service = new RiksdagService({
        fetch: async () =>
          Response.json({
            dokumentlista: {
              '@traffar': String(count),
              dokument: Array.from({ length: count }, (_, i) => ({
                dok_id: `HC01KU${i + 1}`,
                doktyp: 'bet',
                rm: '2024/25',
                beteckning: 'KU1',
              })),
            },
          }),
      });
      using budget = createToolBudget();
      try {
        if (count === 0)
          await expect(resolveReport(service, '2024/25', 'KU1', budget)).resolves.toMatchObject({
            found: false,
            documentId: '2024/25:KU1',
          });
        else
          await expect(resolveReport(service, '2024/25', 'KU1', budget)).rejects.toMatchObject({
            data: { reason: 'ambiguous_report' },
          });
      } finally {
        service.dispose();
      }
    }
  });
  it('traverses report resolution continuation before declaring a unique report ambiguous', async () => {
    const network = vi.fn<typeof fetch>().mockImplementation(async (request) => {
      const url = new URL(String(request));
      if (url.pathname !== '/dokumentlista/') return Response.json(reportFixture());
      return Response.json({
        dokumentlista:
          url.searchParams.get('p') === '1'
            ? {
                '@nasta_sida': 'https://data.riksdagen.se/dokumentlista/?p=2',
                dokument: { dok_id: 'HC01KU1', doktyp: 'bet', rm: '2024/25', beteckning: 'KU1' },
              }
            : { dokument: [] },
      });
    });
    const service = new RiksdagService({ fetch: network });
    using budget = createToolBudget();
    try {
      await expect(resolveReport(service, '2024/25', 'KU1', budget)).resolves.toMatchObject({
        found: true,
        documentId: 'HC01KU1',
      });
      expect(network).toHaveBeenCalledTimes(3);
    } finally {
      service.dispose();
    }
  });
});

/**
 * Each source-ID site's wiring to the record grammar (tabled in normalize.test.ts): one case per side.
 * Search rows and status records read `-`/`_` suffixed record IDs; report resolution keeps the
 * caller grammar, since its row is read back through `loadDocumentStatus`.
 */
describe('suffixed record IDs at each source site', () => {
  async function withService<T>(
    network: typeof fetch,
    run: (service: RiksdagService) => Promise<T>,
  ) {
    const service = new RiksdagService({ fetch: network });
    try {
      return await run(service);
    } finally {
      service.dispose();
    }
  }
  /** One `kal-ur` hit as the source lists it: an `alla` row, then the same record's calendar row. */
  const listed = (database: 'alla' | 'kalender', id: string, traff: number) => ({
    database,
    dok_id: id,
    doktyp: 'kal-ur',
    rm: '2015/16',
    titel: 'Riksdagens öppna hus',
    datum: '2016-02-05 10:00:00',
    ...(database === 'alla'
      ? { dokument_url_html: `//data.riksdagen.se/dokument/${id}.html` }
      : {}),
    traff: String(traff),
  });
  const searchPage = (dokument: unknown[]) =>
    withService(
      async () =>
        Response.json({ dokumentlista: { '@traffar': String(dokument.length), dokument } }),
      async (service) => {
        using budget = createToolBudget();
        return await searchDocuments(service, { page: 1, pageSize: 50 }, budget);
      },
    );

  it('lists hyphen and underscore record IDs of search rows uppercased, with their links', async () => {
    const result = await searchPage([
      listed('alla', 'H3C120160205ur-fs', 1),
      listed('kalender', 'H3C120160205ur-av', 2),
      listed('alla', 'GU0L39_5OOQ', 3),
      listed('kalender', 'H3C120160205ur-fs', 4),
    ]);
    expect(result.items).toEqual([
      expect.objectContaining({
        documentId: 'H3C120160205UR-FS',
        sourceUrl: 'https://data.riksdagen.se/dokument/H3C120160205ur-fs.html',
        statusUrl: 'https://data.riksdagen.se/dokumentstatus/H3C120160205UR-FS.json',
      }),
      expect.objectContaining({
        documentId: 'H3C120160205UR-AV',
        sourceUrl: 'https://data.riksdagen.se/dokument/H3C120160205UR-AV',
        statusUrl: 'https://data.riksdagen.se/dokumentstatus/H3C120160205UR-AV.json',
      }),
      expect.objectContaining({ documentId: 'GU0L39_5OOQ' }),
    ]);
    expect(result).toMatchObject({ returnedCount: 3, mergedRows: 1, occurrenceRows: 0 });
  });
  it("strips a calendar occurrence suffix before reading a suffixed event's record ID", async () => {
    const result = await searchPage([
      listed('alla', 'H3C120160205ur-fs', 1),
      listed('kalender', 'H3C120160205ur-fs-u2', 2),
    ]);
    expect(result.items.map((item) => item.documentId)).toEqual(['H3C120160205UR-FS']);
    expect(result).toMatchObject({ occurrenceRows: 1, mergedRows: 1 });
  });
  it.each(['H3C120160205ur-fs-u2', 'HC01-FöU1', 'GU0L39__5OOQ'])(
    'still fails a whole page when a non-calendar row carries %j',
    async (id) => {
      await expect(
        searchPage([listed('alla', 'HDA3UU1', 1), listed('alla', id, 2)]),
      ).rejects.toMatchObject({
        message: 'The source supplied a malformed parliamentary identifier.',
        data: { reason: 'upstream_schema_invalid' },
      });
    },
  );

  const status =
    (dokument: Record<string, unknown>, referens: string[] = []) =>
    async () =>
      Response.json({
        dokumentstatus: {
          dokument: { doktyp: 'kf-lista', rm: '2006/07', ...dokument },
          dokreferens: {
            referens: referens.map((ref_dok_id) => ({ referenstyp: 'kompletterar', ref_dok_id })),
          },
        },
      });
  const loadStatus = (network: typeof fetch, id: string) =>
    withService(network, async (service) => {
      using budget = createToolBudget();
      return await loadDocumentStatus(service, id, budget);
    });

  it('reads suffixed IDs in status references and keeps ordinary ones', async () => {
    const result = await loadStatus(
      status({ dok_id: 'gu0l39' }, ['gu0l39_5ooq', 'H4A4170517-1', 'hc01ku1']),
      'GU0L39',
    );
    if (!result.found) throw new Error('Expected a synthetic record.');
    expect(result.record.metadata.documentId).toBe('GU0L39');
    expect(result.record.references.map((row) => row.documentId)).toEqual([
      'GU0L39_5OOQ',
      'H4A4170517-1',
      'HC01KU1',
    ]);
  });
  it('still fails a status record whose reference ID is malformed', async () => {
    await expect(
      loadStatus(status({ dok_id: 'GU0L39' }, ['HC01-FöU1']), 'GU0L39'),
    ).rejects.toMatchObject({ data: { reason: 'upstream_schema_invalid' } });
  });
  it('fails a status record serving a suffixed ID for an ordinary request as an identity mismatch', async () => {
    await expect(loadStatus(status({ dok_id: 'GU0L39_5OOQ' }), 'GU0L39')).rejects.toMatchObject({
      data: { reason: 'upstream_identity_mismatch' },
    });
  });
  it('keeps report resolution on the caller grammar its status read takes', async () => {
    await expect(
      withService(
        async () =>
          Response.json({
            dokumentlista: {
              '@traffar': '1',
              dokument: { dok_id: 'HC01KU1-2', doktyp: 'bet', rm: '2024/25', beteckning: 'KU1' },
            },
          }),
        async (service) => {
          using budget = createToolBudget();
          return await resolveReport(service, '2024/25', 'KU1', budget);
        },
      ),
    ).rejects.toMatchObject({
      message: 'The source supplied a malformed parliamentary identifier.',
      data: { reason: 'upstream_schema_invalid' },
    });
  });
});

describe('in-document anchors in converted status text', () => {
  it('keeps footnote and table-of-contents link text without links to the portal home page', async () => {
    const fixture = reportFixture(1);
    fixture.dokumentstatus.dokument.html =
      '<p><a href="#_Toc183087346">Utskottets förslag till riksdagsbeslut</a></p><p>Figur 2 Hushållens syn på egen ekonomi<a href="#_ftn1" name="_ftnref1">[1]</a></p><p><a href="/dokument/HC01KU2">Betänkande</a></p><div id="_ftn1"><p><a href=" #_ftnref1 " name="_ftn1">[1]</a> Källa.</p></div>';
    const service = new RiksdagService({ fetch: async () => Response.json(fixture) });
    using budget = createToolBudget();
    try {
      const result = await loadDocumentStatus(service, 'HC01KU1', budget);
      if (!result.found) throw new Error('Expected a synthetic record.');
      expect(result.record.text).toBe(
        'Utskottets förslag till riksdagsbeslut\n\nFigur 2 Hushållens syn på egen ekonomi\\[1\\]\n\n[Betänkande](<https://data.riksdagen.se/dokument/HC01KU2>)\n\n\\[1\\] Källa.',
      );
    } finally {
      service.dispose();
    }
  });
});

describe('historical SFS record IDs and percent-encoded document links', () => {
  const sfsRow = (dok_id: string, traff: number, extra: Record<string, unknown> = {}) => ({
    database: 'dokument',
    dok_id,
    doktyp: 'sfs',
    subtyp: 'sfst',
    rm: dok_id.slice(4, 8),
    titel: `Historisk författning ${dok_id}`,
    traff: String(traff),
    ...extra,
  });

  it('lists all four pre-1912 SFS shapes without colliding 48s1 and 48 s.1 and percent-encodes space links', async () => {
    const rows = [
      sfsRow('sfs-1757-0119', 1, {
        dokument_url_html: '//data.riksdagen.se/dokument/sfs-1757-0119.html',
      }),
      sfsRow('sfs-1736-0123 1', 2),
      sfsRow('sfs-1904-48s1', 3, {
        dokument_url_html: '//data.riksdagen.se/dokument/sfs-1904-48s1.html',
      }),
      sfsRow('sfs-1904-48 s.1', 4, {
        dokument_url_html: '//data.riksdagen.se/dokument/sfs-1904-48 s.1.html',
      }),
      sfsRow('sfs-1899-bih. 25', 5),
      sfsRow('sfs-1901-bih. 56 s. 1', 6),
    ];
    const network = vi
      .fn<typeof fetch>()
      .mockImplementation(async () =>
        Response.json({ dokumentlista: { '@traffar': String(rows.length), dokument: rows } }),
      );
    const service = new RiksdagService({ fetch: network });
    using budget = createToolBudget();
    try {
      const page = await searchDocuments(
        service,
        { page: 1, pageSize: 10, documentType: 'sfs' },
        budget,
      );
      expect(network).toHaveBeenCalledTimes(1);
      expect(page.items.map((item) => item.documentId)).toEqual([
        'sfs-1757-0119',
        'sfs-1736-0123 1',
        'sfs-1904-48s1',
        'sfs-1904-48 s.1',
        'sfs-1899-bih. 25',
        'sfs-1901-bih. 56 s. 1',
      ]);
      expect(page.items[3]).toMatchObject({
        sourceUrl: 'https://data.riksdagen.se/dokument/sfs-1904-48%20s.1.html',
        statusUrl: 'https://data.riksdagen.se/dokumentstatus/sfs-1904-48%20s.1.json',
      });
      expect(page.items[5]).toMatchObject({
        sourceUrl: 'https://data.riksdagen.se/dokument/sfs-1901-bih.%2056%20s.%201',
        statusUrl: 'https://data.riksdagen.se/dokumentstatus/sfs-1901-bih.%2056%20s.%201.json',
      });
    } finally {
      service.dispose();
    }
  });

  it('percent-encodes both space-bearing historical SFS IDs and Swedish non-ASCII IDs in documentStatusUrl', () => {
    expect(documentStatusUrl('sfs-1901-bih. 56 s. 1')).toBe(
      'https://data.riksdagen.se/dokumentstatus/sfs-1901-bih.%2056%20s.%201.json',
    );
    expect(documentStatusUrl('HC01FÖU1')).toBe(
      'https://data.riksdagen.se/dokumentstatus/HC01F%C3%96U1.json',
    );
    expect(documentStatusUrl('HC01KU1')).toBe(
      'https://data.riksdagen.se/dokumentstatus/HC01KU1.json',
    );
  });

  it.each(['sfs-N2026-07', 'sfs-1901-bih.  56 s. 1', 'sfs-1900-../secret', 'sfs-1904-48 s.'])(
    'still fails a search page carrying malformed historical SFS ID %j',
    async (badId) => {
      const service = new RiksdagService({
        fetch: async () =>
          Response.json({
            dokumentlista: { '@traffar': '1', dokument: [sfsRow(badId, 1)] },
          }),
      });
      using budget = createToolBudget();
      try {
        await expect(
          searchDocuments(service, { page: 1, pageSize: 10, documentType: 'sfs' }, budget),
        ).rejects.toMatchObject({ data: { reason: 'upstream_schema_invalid' } });
      } finally {
        service.dispose();
      }
    },
  );

  it('reads historical SFS record IDs in status references', async () => {
    const service = new RiksdagService({
      fetch: async () =>
        Response.json({
          dokumentstatus: {
            dokument: { dok_id: 'sfs-2000-100', doktyp: 'sfs' },
            dokreferens: {
              referens: [
                { referenstyp: 'upphäver', ref_dok_id: 'sfs-1901-bih. 56 s. 1' },
                { referenstyp: 'ändrar', ref_dok_id: 'sfs-1904-48s1' },
              ],
            },
          },
        }),
    });
    using budget = createToolBudget();
    try {
      const result = await loadDocumentStatus(service, 'sfs-2000-100', budget);
      if (!result.found) throw new Error('Expected synthetic record.');
      expect(result.record.references.map((ref) => ref.documentId)).toEqual([
        'sfs-1901-bih. 56 s. 1',
        'sfs-1904-48s1',
      ]);
    } finally {
      service.dispose();
    }
  });
});

describe('SFS repeal status in search and detail', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('characterizes in-force SFS search and detail rows omitting repeal metadata with one request each', async () => {
    const searchFetch = vi.fn<typeof fetch>().mockImplementation(async () =>
      Response.json({
        dokumentlista: {
          '@traffar': '1',
          dokument: [
            {
              dok_id: 'sfs-2018-218',
              doktyp: 'sfs',
              subtyp: 'sfst',
              rm: '2018',
              beteckning: '2018:218',
              titel: 'Lag med kompletterande bestämmelser till EU:s dataskyddsförordning',
              sokdata: {
                statusrad:
                  '<dl><dt>Utfärdad</dt><dd>2018-04-19</dd><dt>Ändrad</dt><dd>t.o.m. SFS 2026:1</dd></dl>',
              },
            },
          ],
        },
      }),
    );
    const statusFetch = vi.fn<typeof fetch>().mockImplementation(async () =>
      Response.json({
        dokumentstatus: {
          dokument: { dok_id: 'sfs-2018-218', doktyp: 'sfs', subtyp: 'sfst', text: '1 §' },
          dokuppgift: {
            uppgift: [{ kod: 'utfardad', namn: 'utfardad', text: '2018-04-19 00:00:00' }],
          },
        },
      }),
    );
    const searchService = new RiksdagService({ fetch: searchFetch });
    const statusService = new RiksdagService({ fetch: statusFetch });
    using budget = createToolBudget();
    try {
      const page = await searchDocuments(
        searchService,
        { page: 1, pageSize: 10, documentType: 'sfs' },
        budget,
      );
      expect(searchFetch).toHaveBeenCalledTimes(1);
      expect(page.items[0]).not.toHaveProperty('repealed');
      expect(page.items[0]).not.toHaveProperty('repealedAt');
      expect(page.items[0]).not.toHaveProperty('repealedBy');

      const detail = await loadDocumentStatus(statusService, 'sfs-2018-218', budget);
      expect(statusFetch).toHaveBeenCalledTimes(1);
      if (!detail.found) throw new Error('Expected synthetic record.');
      expect(detail.record.metadata).not.toHaveProperty('repealed');
      expect(detail.record.metadata).not.toHaveProperty('repealedAt');
      expect(detail.record.metadata).not.toHaveProperty('repealedBy');
    } finally {
      searchService.dispose();
      statusService.dispose();
    }
  });

  it('extracts SFS repeal status from search sokdata.statusrad using retrievedAt UTC date with zero extra requests', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-13T13:00:00.000Z'));
    const rows = [
      {
        dok_id: 'sfs-1998-204',
        doktyp: 'sfs',
        sokdata: { statusrad: '<dl><dt>Författningen är upphävd</dt></dl>' },
      },
      {
        dok_id: 'sfs-2024-925',
        doktyp: 'sfs',
        sokdata: { statusrad: '<dl><dt>Författningen är upphävd</dt><dd>2025-07-01</dd></dl>' },
      },
      {
        dok_id: 'sfs-2026-100',
        doktyp: 'sfs',
        sokdata: { statusrad: '<dl><dt>Författningen är upphävd</dt><dd>2026-12-13</dd></dl>' },
      },
      {
        dok_id: 'sfs-2018-1520',
        doktyp: 'sfs',
        sokdata: { statusrad: '<dl><dt>Författningen är upphävd</dt><dd>2027-01-01</dd></dl>' },
      },
      {
        dok_id: 'sfs-2018-218',
        doktyp: 'sfs',
        sokdata: {
          statusrad: '<dl><dt>Utfärdad</dt><dd>2018-04-19</dd></dl>',
        },
      },
      {
        dok_id: 'sfs-1999-1',
        doktyp: 'sfs',
        sokdata: {
          statusrad:
            '<dl><dt>Författningen är upphävd</dt><dt>Utfärdad</dt><dd>1999-01-01</dd></dl>',
        },
      },
      {
        dok_id: 'sfs-1999-2',
        doktyp: 'sfs',
        sokdata: {
          statusrad: '<dl><dt>Författningen är upphävd</dt><dd>2025-02-30</dd></dl>',
        },
      },
      {
        dok_id: 'sfs-1999-3',
        doktyp: 'sfs',
        sokdata: null,
      },
      {
        dok_id: 'HC031',
        doktyp: 'prop',
        sokdata: { statusrad: '<dl><dt>Författningen är upphävd</dt><dd>2020-01-01</dd></dl>' },
      },
    ];
    const network = vi
      .fn<typeof fetch>()
      .mockImplementation(async () =>
        Response.json({ dokumentlista: { '@traffar': String(rows.length), dokument: rows } }),
      );
    const service = new RiksdagService({ fetch: network });
    using budget = createToolBudget();
    try {
      const page = await searchDocuments(service, { page: 1, pageSize: 20 }, budget);
      expect(network).toHaveBeenCalledTimes(1);
      const byId = new Map(page.items.map((item) => [item.documentId, item]));
      expect(byId.get('sfs-1998-204')).toMatchObject({ repealed: true });
      expect(byId.get('sfs-1998-204')).not.toHaveProperty('repealedAt');
      expect(byId.get('sfs-1998-204')).not.toHaveProperty('repealedBy');

      expect(byId.get('sfs-2024-925')).toMatchObject({ repealed: true, repealedAt: '2025-07-01' });
      expect(byId.get('sfs-2024-925')).not.toHaveProperty('repealedBy');

      expect(byId.get('sfs-2026-100')).toMatchObject({ repealed: true, repealedAt: '2026-12-13' });

      expect(byId.get('sfs-2018-1520')).toMatchObject({ repealedAt: '2027-01-01' });
      expect(byId.get('sfs-2018-1520')).not.toHaveProperty('repealed');

      expect(byId.get('sfs-2018-218')).not.toHaveProperty('repealed');
      expect(byId.get('sfs-2018-218')).not.toHaveProperty('repealedAt');

      expect(byId.get('sfs-1999-1')).toMatchObject({ repealed: true });
      expect(byId.get('sfs-1999-1')).not.toHaveProperty('repealedAt');

      expect(byId.get('sfs-1999-2')).not.toHaveProperty('repealed');
      expect(byId.get('sfs-1999-2')).not.toHaveProperty('repealedAt');

      expect(byId.get('sfs-1999-3')).not.toHaveProperty('repealed');

      expect(byId.get('HC031')).not.toHaveProperty('repealed');
      expect(byId.get('HC031')).not.toHaveProperty('repealedAt');
    } finally {
      service.dispose();
    }
  });

  it('handles statusrad HTML whitespace, attributes, unclosed tags and intervening text safely', () => {
    const retrievedAt = '2026-12-13T13:00:00.000Z';
    expect(
      parseStatusradRepeal(
        '<DL><DT class="x">\n  Författningen är upphävd \n</DT>\n  <DD class="y">\n  2025-07-01 \n</DD></DL>',
        retrievedAt,
      ),
    ).toEqual({ repealed: true, repealedAt: '2025-07-01' });
    expect(
      parseStatusradRepeal('<dl><dt>Författningen är upphävd</dt><dd>2027-01-01', retrievedAt),
    ).toEqual({});
    expect(
      parseStatusradRepeal(
        '<dl><dt>Författningen är upphävd</dt>extra<dd>2025-07-01</dd></dl>',
        retrievedAt,
      ),
    ).toEqual({ repealed: true });
    expect(
      parseStatusradRepeal('<dl><dt>Författningen är upphävd</dt><dd>  </dd></dl>', retrievedAt),
    ).toEqual({ repealed: true });
  });

  it.each([
    {
      name: 'past ISO datetime and spaced upphnr',
      doktyp: 'sfs',
      dok_id: 'sfs-1998-204',
      props: [
        { kod: 'upphavd', namn: 'upphavd', text: '2018-05-25 00:00:00' },
        { kod: 'upphnr', namn: 'upphnr', text: ' SFS 2018:218 ' },
      ],
      expected: { repealed: true, repealedAt: '2018-05-25', repealedBy: 'SFS 2018:218' },
      omitted: [] as string[],
    },
    {
      name: 'future ISO datetime (scheduled repeal)',
      doktyp: 'sfs',
      dok_id: 'sfs-2018-1520',
      props: [
        { kod: 'upphavd', namn: 'upphavd', text: '2027-01-01 00:00:00' },
        { kod: 'upphnr', namn: 'upphnr', text: 'SFS 2026:1522' },
      ],
      expected: { repealedAt: '2027-01-01', repealedBy: 'SFS 2026:1522' },
      omitted: ['repealed'],
    },
    {
      name: 'same-day UTC boundary',
      doktyp: 'sfs',
      dok_id: 'sfs-2026-100',
      props: [{ kod: 'upphavd', namn: 'upphavd', text: '2026-12-13 00:00:00' }],
      expected: { repealed: true, repealedAt: '2026-12-13' },
      omitted: ['repealedBy'],
    },
    {
      name: 'date-only upphavd and spaceless upphnr',
      doktyp: 'sfs',
      dok_id: 'sfs-1989-1077',
      props: [
        { kod: 'upphavd', namn: 'upphavd', text: '1991-11-06' },
        { kod: 'upphnr', namn: 'upphnr', text: 'SFS1991:1384' },
      ],
      expected: { repealed: true, repealedAt: '1991-11-06', repealedBy: 'SFS1991:1384' },
      omitted: [],
    },
    {
      name: 'non-ISO upphavd text',
      doktyp: 'sfs',
      dok_id: 'sfs-1999-10',
      props: [
        { kod: 'upphavd', namn: 'upphavd', text: ' Enligt särskild lag ' },
        { kod: 'upphnr', namn: 'upphnr', text: 'SFS 2020:1' },
      ],
      expected: { repealedAt: 'Enligt särskild lag', repealedBy: 'SFS 2020:1' },
      omitted: ['repealed'],
    },
    {
      name: 'impossible Gregorian upphavd date',
      doktyp: 'sfs',
      dok_id: 'sfs-1999-11',
      props: [{ kod: 'upphavd', namn: 'upphavd', text: '2025-02-30 00:00:00' }],
      expected: { repealedAt: '2025-02-30 00:00:00' },
      omitted: ['repealed', 'repealedBy'],
    },
    {
      name: 'upphnr without upphavd',
      doktyp: 'sfs',
      dok_id: 'sfs-1999-12',
      props: [{ kod: 'upphnr', namn: 'upphnr', text: 'SFS 2018:218' }],
      expected: { repealedBy: 'SFS 2018:218' },
      omitted: ['repealed', 'repealedAt'],
    },
    {
      name: 'non-SFS document carrying upphavd and upphnr',
      doktyp: 'bet',
      dok_id: 'HC01KU1',
      props: [
        { kod: 'upphavd', namn: 'upphavd', text: '2018-05-25 00:00:00' },
        { kod: 'upphnr', namn: 'upphnr', text: 'SFS 2018:218' },
      ],
      expected: {},
      omitted: ['repealed', 'repealedAt', 'repealedBy'],
    },
  ])(
    'normalizes detail repeal metadata for $name with one request',
    async ({ doktyp, dok_id, props, expected, omitted }) => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-13T13:00:00.000Z'));
      const network = vi.fn<typeof fetch>().mockImplementation(async () =>
        Response.json({
          dokumentstatus: {
            dokument: { dok_id, doktyp, text: '1 §' },
            dokuppgift: { uppgift: props },
          },
        }),
      );
      const service = new RiksdagService({ fetch: network });
      using budget = createToolBudget();
      try {
        const result = await loadDocumentStatus(service, dok_id, budget);
        expect(network).toHaveBeenCalledTimes(1);
        if (!result.found) throw new Error('Expected synthetic record.');
        expect(result.record.metadata).toMatchObject(expected);
        for (const key of omitted) expect(result.record.metadata).not.toHaveProperty(key);
      } finally {
        service.dispose();
      }
    },
  );
});

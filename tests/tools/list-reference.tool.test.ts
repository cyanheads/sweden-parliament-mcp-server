/** @fileoverview Offline reference pagination and declared tool inputs. @module tests/tools/list-reference.tool */
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { describe, expect, it } from 'vitest';
import { listReference } from '@/mcp-server/tools/definitions/list-reference.tool.js';

/** The current organ catalog's party rows, in code-unit order. */
const CURRENT_PARTY_ROWS = [
  {
    code: '-',
    labelSv: 'Utan partibeteckning',
    labelEn: 'Politically Independent',
    explanation: '',
  },
  { code: 'C', labelSv: 'Centerpartiet', labelEn: 'The Centre Party', explanation: '' },
  { code: 'KD', labelSv: 'Kristdemokraterna', labelEn: 'The Christian Democrats', explanation: '' },
  { code: 'L', labelSv: 'Liberalerna', labelEn: 'The Liberal Party', explanation: '' },
  {
    code: 'M',
    labelSv: 'Moderata samlingspartiet',
    labelEn: 'The Moderate Party',
    explanation: '',
  },
  { code: 'MP', labelSv: 'Miljöpartiet', labelEn: 'The Green Party', explanation: '' },
  {
    code: 'S',
    labelSv: 'Socialdemokraterna',
    labelEn: 'The Social Democratic Party',
    explanation: '',
  },
  { code: 'SD', labelSv: 'Sverigedemokraterna', labelEn: 'The Sweden Democrats', explanation: '' },
  { code: 'V', labelSv: 'Vänsterpartiet', labelEn: 'The Left Party', explanation: '' },
];
/** Historical codes source rows carry: Swedish name, and the successor code the explanation names. */
const HISTORICAL_PARTY_ROWS = [
  ['FP', 'Folkpartiet liberalerna', 'Successor: L (Liberalerna)'],
  ['KDS', 'Kristdemokratiska samhällspartiet', 'Successor: KD (Kristdemokraterna)'],
  ['NYD', 'Ny demokrati', 'No successor code.'],
  ['VPK', 'Vänsterpartiet kommunisterna', 'Successor: V (Vänsterpartiet)'],
  [
    'K - VPK',
    'Sveriges kommunistiska parti – Vänsterpartiet kommunisterna',
    'Successor: VPK, then V',
  ],
  ['BF - C', 'Bondeförbundet – Centerpartiet', 'Successor: C (Centerpartiet)'],
  ['H - M', 'Högerpartiet – Moderata samlingspartiet', 'Successor: M (Moderata samlingspartiet)'],
  ['FI', 'Feministiskt initiativ', 'No successor code.'],
  ['JL', 'Junilistan', 'No successor code.'],
  ['PP', 'Piratpartiet', 'No successor code.'],
] as const;

describe('riksdag_list_reference parties', () => {
  it('keeps the nine current catalog rows unchanged', async () => {
    const page = await listReference.handler(
      listReference.input.parse({ topic: 'parties', limit: 100 }),
      createMockContext(),
    );
    expect(page.entries.filter((entry) => entry.labelEn !== undefined)).toEqual(CURRENT_PARTY_ROWS);
  });
  it('lists the ten historical codes beside them on one default page, on both surfaces', async () => {
    const result = await runToolContract(listReference, { topic: 'parties' });
    expect(result.isError).not.toBe(true);
    const page = listReference.output.parse(result.structuredContent);
    expect(page).toMatchObject({ totalCount: 19, returnedCount: 19, hasMore: false });
    const historical = page.entries.filter((entry) => entry.labelEn === undefined);
    expect(historical.map(({ code, labelSv }) => [code, labelSv]).sort()).toEqual(
      HISTORICAL_PARTY_ROWS.map(([code, labelSv]) => [code, labelSv]).sort(),
    );
    for (const [code, , successor] of HISTORICAL_PARTY_ROWS) {
      const explanation = historical.find((entry) => entry.code === code)?.explanation ?? '';
      expect(explanation, code).toMatch(/^Historical code, absent from the current party catalog/);
      expect(explanation, code).toContain(successor);
      expect(explanation, code).toMatch(/speech|register|document search/i);
    }
    const first = result.content[0];
    if (first?.type !== 'text') throw new Error('Expected the domain text block.');
    const json = first.text.slice(first.text.indexOf('\n') + 1, first.text.indexOf('\n```\n'));
    expect(JSON.parse(json)).toEqual(page);
  });
});

describe('riksdag_list_reference', () => {
  it.each([
    'document_types',
    'committees',
    'parties',
    'constituencies',
    'speech_types',
    'sessions',
    'identifiers',
    'coverage',
  ] as const)('traverses every %s entry with complete continuation arguments', async (topic) => {
    let input = listReference.input.parse({ topic, limit: 3 });
    let returned = 0;
    const identities = new Set<string>();
    for (;;) {
      const page = await listReference.handler(input, createMockContext());
      expect(listReference.output.safeParse(page).success).toBe(true);
      expect(page.offset).toBe(returned);
      expect(page.returnedCount).toBe(page.entries.length);
      for (const entry of page.entries) {
        const identity = JSON.stringify(entry);
        expect(identities.has(identity)).toBe(false);
        identities.add(identity);
      }
      returned += page.entries.length;
      if (!page.hasMore) {
        expect(page.nextCall).toBeUndefined();
        expect(returned).toBe(page.totalCount);
        break;
      }
      expect(page.nextCall).toEqual({
        toolName: 'riksdag_list_reference',
        args: { topic, offset: returned, limit: 3 },
      });
      input = listReference.input.parse(page.nextCall?.args);
      expect(input).toEqual(page.nextCall?.args);
    }
    expect(returned).toBeGreaterThan(0);
  });
  it('returns a terminal empty page past the end and clamps excessive requests', async () => {
    const page = await listReference.handler(
      listReference.input.parse({ topic: 'parties', offset: 10000, limit: 101 }),
      createMockContext(),
    );
    expect(page).toMatchObject({
      entries: [],
      offset: 10000,
      limit: 100,
      requestedLimit: 101,
      returnedCount: 0,
      hasMore: false,
    });
    expect(page).not.toHaveProperty('truncated');
    expect(page.nextCall).toBeUndefined();
  });
  it.each([
    [100, 100],
    [101, 100],
  ])(
    'returns min(limit %i, remaining) document types and continues with the applied %i',
    async (limit, applied) => {
      const page = await listReference.handler(
        listReference.input.parse({ topic: 'document_types', limit }),
        createMockContext(),
      );
      expect(page).toMatchObject({
        totalCount: 132,
        returnedCount: applied,
        limit: applied,
        requestedLimit: limit,
        hasMore: true,
      });
      expect(page.entries).toHaveLength(applied);
      expect(page).not.toHaveProperty('truncated');
      expect(page.nextCall).toEqual({
        toolName: 'riksdag_list_reference',
        args: { topic: 'document_types', offset: applied, limit: applied },
      });
      const rest = await listReference.handler(
        listReference.input.parse(page.nextCall?.args),
        createMockContext(),
      );
      expect(rest).toMatchObject({ offset: applied, returnedCount: 32, hasMore: false });
      expect(rest.nextCall).toBeUndefined();
    },
  );
  it('rejects unknown topics, non-integer offsets and impossible limits', () => {
    for (const args of [
      { topic: 'other' },
      { topic: 'parties', offset: -1 },
      { topic: 'parties', offset: 0.5 },
      { topic: 'parties', limit: 0 },
    ])
      expect(listReference.input.safeParse(args).success).toBe(false);
  });
  it('dates main-vote coverage from the first session the vote source returns rows for', async () => {
    const page = await listReference.handler(
      listReference.input.parse({ topic: 'coverage' }),
      createMockContext(),
    );
    const votes = page.entries.find((entry) => entry.code === 'votes')?.explanation;
    expect(votes).toMatch(/^Main votes begin in 2002\/03;/);
    expect(votes).not.toContain('1993/94');
  });
  it('documents historical SFS record IDs and SFS repeal metadata semantics', async () => {
    const identifiers = await listReference.handler(
      listReference.input.parse({ topic: 'identifiers' }),
      createMockContext(),
    );
    for (const code of ['documentId', 'sfs']) {
      const text = identifiers.entries.find((entry) => entry.code === code)?.explanation ?? '';
      expect(text, code).toContain('sfs-1757-0119');
      expect(text, code).toContain('sfs-1901-bih. 56 s. 1');
      expect(text, code).toContain('percent-encoded statusUrl or sourceUrl');
    }
    const coverage = await listReference.handler(
      listReference.input.parse({ topic: 'coverage' }),
      createMockContext(),
    );
    const sfsCoverage = coverage.entries.find((entry) => entry.code === 'sfs')?.explanation ?? '';
    expect(sfsCoverage).toContain('repealed, repealedAt, and repealedBy');
    expect(sfsCoverage).toContain('absent repeal fields do not establish');
  });
  it('retains distinct document subtype values and source series leading zeros', async () => {
    const entries = [];
    let input = listReference.input.parse({ topic: 'document_types', limit: 100 });
    for (;;) {
      const page = await listReference.handler(input, createMockContext());
      entries.push(...page.entries);
      if (!page.nextCall) break;
      input = listReference.input.parse(page.nextCall.args);
    }
    expect(entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'bet',
          subtype: '',
          seriesCode: '01',
          labelSv: 'Betänkande',
        }),
        expect.objectContaining({ code: 'bet', subtype: 'utl', labelSv: 'Utlåtande' }),
        expect.objectContaining({ code: 'utskottsdokument', subtype: 'EU-frågor' }),
        expect.objectContaining({ code: 'utskottsdokument', subtype: 'Uppföljningsaktivite' }),
      ]),
    );
  });
});

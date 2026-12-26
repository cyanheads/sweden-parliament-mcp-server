/** @fileoverview Flat vote-mode validation before defaults or upstream calls. @module tests/tools/votes.tool */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { describe, expect, it, vi } from 'vitest';
import { riksdagGetVotes } from '@/mcp-server/tools/definitions/get-votes.tool.js';
import { getRiksdagService, initRiksdagService } from '@/services/riksdag/riksdag-service.js';
import { lowercaseEraVoteRow } from '../services/riksdag/vote-fixtures.js';

describe('vote mode contracts', () => {
  it('treats blank mode fields as omitted before paging member rows', async () => {
    const network = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => Response.json({ voteringlista: { '@antal': '0' } }));
    initRiksdagService({ fetch: network });
    try {
      const result = await runToolContract(riksdagGetVotes, {
        mode: 'member',
        session: '2024/25',
        memberId: ' 0001 ',
        documentId: ' ',
        ballotRevision: ' ',
        offset: 0,
        limit: 20,
      });
      expect(result.structuredContent).toMatchObject({
        found: true,
        memberId: '0001',
        offset: 0,
        limit: 20,
        votes: [],
        hasMore: false,
      });
      expect(network).toHaveBeenCalledTimes(1);
    } finally {
      getRiksdagService().dispose();
    }
  });
  const report = { mode: 'report', report: 'KU1' } as const;
  const member = { mode: 'member', memberId: '0001' } as const;
  it.each([
    [{ mode: 'report' }, 'report or documentId', 'Supply report or documentId'],
    [{ ...report, memberId: '0001' }, 'memberId', 'Omit memberId'],
    [{ ...report, party: 'S' }, 'party', 'Omit party'],
    [{ ...report, offset: 0 }, 'offset', 'Omit offset'],
    [{ ...report, limit: 20 }, 'limit', 'Omit limit'],
    [{ ...report, point: 1, pointOffset: 0 }, 'pointOffset', 'Omit pointOffset'],
    [{ ...report, point: 1, pointLimit: 5 }, 'pointLimit', 'Omit pointLimit'],
    [{ mode: 'member' }, 'memberId', 'Supply memberId'],
    [{ ...member, documentId: 'HC01KU1' }, 'documentId', 'Omit documentId'],
    [{ ...member, report: 'KU1', documentId: 'HC01KU1' }, 'documentId', 'Omit documentId'],
    [{ ...member, point: 1 }, 'point requires report', 'Supply report or omit point'],
    [{ ...member, report: 'KU1', pointOffset: 0 }, 'pointOffset', 'Omit pointOffset'],
    [{ ...member, pointOffset: 0 }, 'pointOffset', 'Omit pointOffset'],
    [{ ...member, pointLimit: 5 }, 'pointLimit', 'Omit pointLimit'],
    [{ ...member, ballots: false }, 'ballots', 'Omit ballots'],
    [{ ...member, ballotRevision: 'old' }, 'ballotRevision', 'Omit ballotRevision'],
  ] as const)(
    'identifies the conflict and repair before fetching %j',
    async (args, problem, fix) => {
      const network = vi.fn<typeof fetch>();
      initRiksdagService({ fetch: network });
      try {
        const result = await runToolContract(riksdagGetVotes, { ...args, session: '2024/25' });
        expect(result).toMatchObject({
          isError: true,
          structuredContent: {
            error: {
              code: JsonRpcErrorCode.ValidationError,
              message: expect.stringContaining(problem),
              data: { reason: 'invalid_filter', recovery: { hint: expect.stringContaining(fix) } },
            },
          },
        });
        const text = JSON.stringify(result.content);
        expect(text).toContain(problem);
        expect(text).toContain(fix);
        expect(text).not.toContain('riksdag_list_reference');
        expect(network).not.toHaveBeenCalled();
      } finally {
        getRiksdagService().dispose();
      }
    },
  );
  it.each([
    [
      { mode: 'report', report: 'FiU1', limit: 3 },
      'Report mode requires ballots: true and a point to use limit.',
      'Omit limit or set ballots: true and supply point.',
    ],
    [
      { ...report, pointLimit: 5, offset: 0 },
      'Report mode requires ballots: true and a point to use offset.',
      'Omit offset to keep point pagination.',
    ],
    [
      { ...report, ballots: true, pointOffset: 0, limit: 3 },
      'Report mode requires a point for ballots: true.',
      'Omit ballots, limit to keep point pagination.',
    ],
    [
      { ...report, ballots: true, pointLimit: 5 },
      'Report mode requires a point for ballots: true.',
      'Omit ballots to keep point pagination.',
    ],
    [
      { ...report, ballots: true, offset: 0 },
      'Report mode requires a point for ballots: true.',
      'Supply point.',
    ],
    [
      {
        ...report,
        report: ' ',
        party: 'S',
        memberId: '0001',
        point: 1,
        limit: 3,
        offset: 0,
        ballotRevision: 'old',
        pointOffset: 0,
        pointLimit: 5,
      },
      'Report mode requires report or documentId. Report mode does not accept memberId, party. Report mode requires ballots: true to use offset, limit, ballotRevision. An explicit point cannot be combined with pointOffset, pointLimit.',
      'Supply report or documentId. Omit memberId, party. Omit offset, limit, ballotRevision or set ballots: true. Omit pointOffset, pointLimit.',
    ],
    [
      {
        mode: 'member',
        memberId: ' ',
        report: '',
        point: 1,
        ballots: false,
        documentId: 'HC01KU1',
      },
      'Member mode requires memberId. In member mode, point requires report. Member mode does not accept documentId, ballots.',
      'Supply memberId from riksdag_search_members. Supply report or omit point. Omit documentId, ballots.',
    ],
  ] as const)('reports only the failed rules for %j', async (args, message, hint) => {
    const network = vi.fn<typeof fetch>();
    initRiksdagService({ fetch: network });
    try {
      const result = await runToolContract(riksdagGetVotes, { session: '2023/24', ...args });
      expect(result).toMatchObject({
        isError: true,
        structuredContent: {
          error: { message, data: { reason: 'invalid_filter', recovery: { hint } } },
        },
      });
      const text = JSON.stringify(result.content);
      expect(text).toContain(message);
      expect(text).toContain(hint);
      expect(network).not.toHaveBeenCalled();
    } finally {
      getRiksdagService().dispose();
    }
  });
  it.each([
    { mode: 'member' as const, memberId: '0001', report: '2025/26:KU1' },
    { mode: 'report' as const, report: '2025/26:KU1' },
    // A decomposed ü matches the raw pattern; NFC then yields a non-Swedish letter.
    { mode: 'report' as const, documentId: 'HC01FüU1' },
  ])('retains reference guidance for invalid identifiers %j', async (args) => {
    const network = vi.fn<typeof fetch>();
    initRiksdagService({ fetch: network });
    try {
      const result = await runToolContract(riksdagGetVotes, { ...args, session: '2024/25' });
      expect(result).toMatchObject({
        isError: true,
        structuredContent: {
          error: { code: JsonRpcErrorCode.ValidationError, data: { reason: 'invalid_filter' } },
        },
      });
      expect(result.content).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: 'text',
            text: expect.stringContaining('riksdag_list_reference'),
          }),
        ]),
      );
      expect(network).not.toHaveBeenCalled();
    } finally {
      getRiksdagService().dispose();
    }
  });
  it.each([
    { field: 'memberId', input: { mode: 'member', memberId: 'source-uuid' } },
    { field: 'report', input: { mode: 'member', memberId: '0001', report: 'KU' } },
    { field: 'report', input: { mode: 'report', report: 'KU1:2' } },
    { field: 'documentId', input: { mode: 'report', documentId: 'KU1' } },
    { field: 'session', input: { mode: 'report', report: 'KU1', session: ' ' } },
    { field: 'session', input: { mode: 'report', report: 'KU1', session: '2024-25' } },
  ] as const)(
    'rejects a malformed $field at the schema with its format message %j',
    async ({ field, input }) => {
      const network = vi.fn<typeof fetch>();
      initRiksdagService({ fetch: network });
      try {
        const result = await runToolContract(riksdagGetVotes, { session: '2024/25', ...input });
        const message =
          field === 'session'
            ? 'Invalid session; use YYYY/YY, consecutive YYYY/YYYY, or a calendar year YYYY.'
            : `Invalid ${field}; use riksdag_list_reference to check its format or code.`;
        expect(result).toMatchObject({
          isError: true,
          structuredContent: { error: { code: JsonRpcErrorCode.InvalidParams } },
        });
        expect(JSON.stringify(result.structuredContent)).toContain(message);
        expect(JSON.stringify(result.content)).toContain(message);
        expect(network).not.toHaveBeenCalled();
      } finally {
        getRiksdagService().dispose();
      }
    },
  );
  it('names the party field when a member-mode party code is unknown', async () => {
    const network = vi.fn<typeof fetch>();
    initRiksdagService({ fetch: network });
    try {
      const result = await runToolContract(riksdagGetVotes, {
        mode: 'member',
        session: '2024/25',
        memberId: '0001',
        party: 'xyz',
      });
      expect(result).toMatchObject({
        isError: true,
        structuredContent: {
          error: {
            message: 'Invalid party; use riksdag_list_reference to check its format or code.',
            data: { reason: 'invalid_filter', field: 'party' },
          },
        },
      });
      expect(JSON.stringify(result.content)).toContain('Invalid party;');
      expect(network).not.toHaveBeenCalled();
    } finally {
      getRiksdagService().dispose();
    }
  });
  it('keeps session arithmetic a handler invalid_filter behind a matching pattern', async () => {
    const network = vi.fn<typeof fetch>();
    initRiksdagService({ fetch: network });
    try {
      const result = await runToolContract(riksdagGetVotes, {
        mode: 'report',
        session: '2024/26',
        report: 'KU1',
      });
      expect(result).toMatchObject({
        isError: true,
        structuredContent: { error: { data: { reason: 'invalid_filter' } } },
      });
      expect(network).not.toHaveBeenCalled();
    } finally {
      getRiksdagService().dispose();
    }
  });
  it('advertises flag-free patterns that admit every raw form the handler accepts', () => {
    const schema = (
      riksdagGetVotes.input as unknown as {
        '~standard': { jsonSchema: { input: (options: object) => unknown } };
      }
    )['~standard'].jsonSchema.input({ target: 'draft-2020-12' }) as {
      properties: Record<string, { pattern?: string }>;
    };
    const accepted: Record<string, string[]> = {
      session: [' 2024/25 ', '2024/2025', '1999/00', '2024'],
      report: ['', ' ', 'FöU1', 'föu1', '2024/25:FöU1', '2024/25 :KU1', '2024/25: FöU1'],
      documentId: ['', ' ', 'HC01FÖU1', 'hc01föu9', ' HC01KU1 '],
      memberId: ['', ' ', '098412828516', ' 0103624617217 '],
    };
    for (const [field, values] of Object.entries(accepted)) {
      const pattern = schema.properties[field]?.pattern;
      expect(pattern, field).toBeDefined();
      const regex = new RegExp(pattern ?? '');
      for (const value of values) {
        expect(regex.test(value), `${field} ${JSON.stringify(value)}`).toBe(true);
        expect(
          riksdagGetVotes.input.safeParse({ mode: 'report', session: '2024/25', [field]: value })
            .success,
        ).toBe(true);
      }
    }
    expect(new RegExp(schema.properties.session?.pattern ?? '').test(' ')).toBe(false);
  });
  it('accepts a member-mode report and point with one member/session request', async () => {
    const network = vi.fn<typeof fetch>().mockImplementation(async () =>
      Response.json({
        voteringlista: {
          '@antal': '1',
          votering: {
            votering_id: 'v1',
            intressent_id: '0001',
            rm: '2024/25',
            beteckning: 'KU1',
            punkt: '1',
          },
        },
      }),
    );
    initRiksdagService({ fetch: network });
    try {
      const result = await runToolContract(riksdagGetVotes, {
        mode: 'member',
        session: '2024/25',
        memberId: '0001',
        report: 'KU1',
        point: 1,
      });
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toMatchObject({ totalCount: 1, votes: [{ voteId: 'V1' }] });
      expect(network).toHaveBeenCalledTimes(1);
    } finally {
      getRiksdagService().dispose();
    }
  });
  it('requires session and mode and rejects invalid numeric values at input parsing', () => {
    for (const args of [
      {},
      { mode: 'report' },
      { session: '2024/25' },
      { mode: 'report', session: '2024/25', point: 0 },
      { mode: 'member', session: '2024/25', limit: 0 },
      { mode: 'report', session: '2024/25', pointOffset: -1 },
    ])
      expect(riksdagGetVotes.input.safeParse(args).success).toBe(false);
    expect(
      riksdagGetVotes.input.parse({
        mode: 'report',
        session: '2024/25',
        report: ' ',
        documentId: ' HC01KU1 ',
        memberId: '',
      }),
    ).toEqual({
      mode: 'report',
      session: '2024/25',
      report: undefined,
      documentId: 'HC01KU1',
      memberId: undefined,
    });
  });
});

/** The rename table itself is pinned in normalize.test.ts; these cases prove the member-mode wiring. */
describe('member-mode party filters across a rename', () => {
  it.each([
    [
      '2015/16',
      "Liberalerna's main votes from before its rename carry the former code FP (Folkpartiet liberalerna), in sessions through 2015/16; repeat the call with party FP for them.",
    ],
    ['2016/17', undefined],
  ] as const)('an L search in %s carries the rename notice %j', async (session, expected) => {
    const network = vi.fn<typeof fetch>().mockImplementation(async () =>
      Response.json({
        voteringlista: {
          '@antal': '1',
          votering: [lowercaseEraVoteRow(1, 'L', { rm: session, intressent_id: '0001' })],
        },
      }),
    );
    initRiksdagService({ fetch: network });
    try {
      const result = await runToolContract(riksdagGetVotes, {
        mode: 'member',
        session,
        memberId: '0001',
        party: 'l',
      });
      expect(result.isError).not.toBe(true);
      expect(new URL(String(network.mock.calls[0]?.[0])).searchParams.get('parti')).toBe('L');
      const structured = result.structuredContent as { notices: string[]; votes: unknown[] };
      expect(structured.votes).toEqual([expect.objectContaining({ party: 'L' })]);
      const notice = structured.notices.find((entry) => entry.includes('rename'));
      const text = result.content
        .map((block) => (block.type === 'text' ? block.text : ''))
        .join('\n');
      expect(notice).toBe(expected);
      if (expected) expect(text).toContain(expected);
      else expect(text).not.toContain('rename');
    } finally {
      getRiksdagService().dispose();
    }
  });
});

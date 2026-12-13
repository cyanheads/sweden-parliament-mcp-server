/** @fileoverview Member input validation and source-free rejection boundaries. @module tests/tools/members.tool */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { describe, expect, it, vi } from 'vitest';
import { riksdagGetMember } from '@/mcp-server/tools/definitions/get-member.tool.js';
import { riksdagSearchMembers } from '@/mcp-server/tools/definitions/search-members.tool.js';
import { getRiksdagService, initRiksdagService } from '@/services/riksdag/riksdag-service.js';
import { registerPayload } from '../services/riksdag/member-fixtures.js';

describe('member tool inputs', () => {
  it('applies defaults and rejects invalid numeric boundaries', () => {
    expect(riksdagSearchMembers.input.parse({})).toEqual({
      register: 'service',
      sitting: 'all',
      offset: 0,
      limit: 20,
    });
    expect(riksdagGetMember.input.parse({ memberId: '0001' })).toEqual({
      memberId: '0001',
      assignmentOffset: 0,
      assignmentLimit: 20,
    });
    for (const input of [
      { limit: 0 },
      { offset: -1 },
      { offset: 0.5 },
      { sitting: 'elected' },
      { register: 'historical' },
    ])
      expect(riksdagSearchMembers.input.safeParse(input).success).toBe(false);
    for (const input of [
      { memberId: '' },
      { memberId: '1', assignmentLimit: 0 },
      { memberId: '1', assignmentOffset: -1 },
    ])
      expect(riksdagGetMember.input.safeParse(input).success).toBe(false);
  });
  it('rejects punctuation-only names, unknown codes and source UUIDs before HTTP', async () => {
    const network = vi.fn<typeof fetch>();
    initRiksdagService({ fetch: network });
    try {
      for (const input of [
        { nameContains: '--' },
        { party: 'unknown' },
        { constituency: 'unknown' },
      ]) {
        const result = await runToolContract(riksdagSearchMembers, input);
        expect(result).toMatchObject({
          isError: true,
          structuredContent: { error: { data: { reason: 'invalid_filter' } } },
        });
        expect(result.content).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              type: 'text',
              text: expect.stringContaining('riksdag_list_reference'),
            }),
          ]),
        );
      }
      const badLimit = await runToolContract(riksdagSearchMembers, { limit: 0 });
      expect(badLimit).toMatchObject({
        isError: true,
        structuredContent: { error: { code: JsonRpcErrorCode.InvalidParams } },
      });
      expect(network).not.toHaveBeenCalled();
    } finally {
      getRiksdagService().dispose();
    }
  });
  it('keeps committee and familyNamePrefix as optional inputs', () => {
    expect(
      riksdagSearchMembers.input.parse({ committee: 'FiU', familyNamePrefix: 'Pal' }),
    ).toMatchObject({ committee: 'FiU', familyNamePrefix: 'Pal' });
  });
  it.each(['unknown', 'S', 'kam', 'Fi', 'NR', 'KD'])(
    'rejects committee %s as invalid_filter before HTTP',
    async (committee) => {
      const network = vi.fn<typeof fetch>();
      initRiksdagService({ fetch: network });
      try {
        const result = await runToolContract(riksdagSearchMembers, { committee });
        expect(result).toMatchObject({
          isError: true,
          structuredContent: {
            error: {
              code: JsonRpcErrorCode.ValidationError,
              data: { reason: 'invalid_filter' },
            },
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
    },
  );
  it.each([
    ['committee', 'XyU'],
    ['party', 'unknown'],
    ['constituency', 'unknown'],
  ])('names the %s field in an unknown-code rejection', async (field, value) => {
    const network = vi.fn<typeof fetch>();
    initRiksdagService({ fetch: network });
    try {
      const result = await runToolContract(riksdagSearchMembers, { [field]: value });
      const message = `Invalid ${field}; use riksdag_list_reference to check its format or code.`;
      expect(result).toMatchObject({
        isError: true,
        structuredContent: { error: { message, data: { reason: 'invalid_filter', field } } },
      });
      expect(
        result.content
          .filter((block) => block.type === 'text')
          .map((block) => block.text)
          .join('\n'),
      ).toContain(message);
      expect(network).not.toHaveBeenCalled();
    } finally {
      getRiksdagService().dispose();
    }
  });
  it('keeps familyNamePrefix as an optional plain string schema with no pattern', () => {
    const schema = riksdagSearchMembers.input['~standard'].jsonSchema.input({
      target: 'draft-2020-12',
    }) as {
      properties: { familyNamePrefix: { type?: string; pattern?: string } };
      required?: string[];
    };
    expect(schema.properties.familyNamePrefix.type).toBe('string');
    expect(schema.properties.familyNamePrefix.pattern).toBeUndefined();
    expect(schema.required ?? []).not.toContain('familyNamePrefix');
  });
  it.each([
    ['Palme', 'Palme'],
    ['Åkesson', 'Åkesson'],
    ['Sydow', 'Sydow'],
    ["O'Brien", "O'Brien"],
    ['von ', 'von'],
    ['A-B', 'A-B'],
    ['St.', 'St.'],
    ['A\u030akesson', 'Åkesson'],
    ['', null],
    ['   ', null],
  ] as const)(
    'preserves valid familyNamePrefix %j transformations and sends enamn=%j upstream',
    async (familyNamePrefix, expectedEnamn) => {
      const network = vi
        .fn<typeof fetch>()
        .mockImplementation(async () => Response.json(registerPayload([])));
      initRiksdagService({ fetch: network });
      try {
        const result = await runToolContract(riksdagSearchMembers, {
          register: 'all',
          familyNamePrefix,
        });
        expect(result.isError).not.toBe(true);
        expect(network).toHaveBeenCalledTimes(1);
        const sent = new URL(String(network.mock.calls[0]?.[0])).searchParams.get('enamn');
        expect(sent).toBe(expectedEnamn);
        const query = JSON.parse(
          (result.structuredContent as { effectiveQuery: string }).effectiveQuery,
        ) as { familyNamePrefix?: string };
        expect(query.familyNamePrefix).toBe(expectedEnamn ?? undefined);
        const text = result.content
          .filter((block) => block.type === 'text')
          .map((block) => block.text)
          .join('\n');
        if (expectedEnamn === null) expect(text).not.toContain('familyNamePrefix');
        else expect(text).toContain(expectedEnamn);
      } finally {
        getRiksdagService().dispose();
      }
    },
  );
  it.each([
    'Pal%',
    '_alme',
    'Sydow,B',
    '%',
    '[AE]',
    '[E]milsson',
    'Emil[s]son',
    '[^A]',
    '[A-C]',
    '[',
    ']',
    '*',
    'A*son',
    ' [AE] ',
    '"',
    ';',
    '<',
    '>',
    'Emil<sson',
    'Emil"sson',
    'Emil;sson',
    'Emil>sson',
  ])('rejects familyNamePrefix %j as invalid_filter before HTTP', async (familyNamePrefix) => {
    const expectedMessage = 'familyNamePrefix cannot contain %, _, *, [, ], ", ;, <, > or a comma.';
    expect(riksdagSearchMembers.input.safeParse({ familyNamePrefix }).success).toBe(true);
    const network = vi.fn<typeof fetch>();
    initRiksdagService({ fetch: network });
    try {
      const result = await runToolContract(riksdagSearchMembers, {
        register: 'all',
        familyNamePrefix,
      });
      expect(result).toMatchObject({
        isError: true,
        structuredContent: {
          error: {
            code: JsonRpcErrorCode.ValidationError,
            message: expectedMessage,
            data: {
              reason: 'invalid_filter',
              field: 'familyNamePrefix',
              recovery: {
                hint: expect.stringMatching(/familyNamePrefix.*nameContains/),
              },
            },
          },
        },
      });
      const text = result.content
        .filter((block) => block.type === 'text')
        .map((block) => block.text)
        .join('\n');
      expect(text).toContain(
        'Error: familyNamePrefix cannot contain %, \\_, \\*, \\[, \\], ", ;, <, > or a comma.',
      );
      expect(text).toContain('familyNamePrefix');
      expect(text).toContain('nameContains');
      expect(network).not.toHaveBeenCalled();
    } finally {
      getRiksdagService().dispose();
    }
  });
  it('rejects a malformed memberId at the schema with the format message on both surfaces', async () => {
    const message = 'Invalid memberId; use riksdag_list_reference to check its format or code.';
    const network = vi.fn<typeof fetch>();
    initRiksdagService({ fetch: network });
    try {
      for (const memberId of [
        'synthetic-source-uuid',
        '12345678-1234-4234-8234-123456789abc',
        '00 01',
        '０００１',
        '   ',
      ]) {
        expect(riksdagGetMember.input.safeParse({ memberId }).success).toBe(false);
        const result = await runToolContract(riksdagGetMember, { memberId });
        expect(result).toMatchObject({
          isError: true,
          structuredContent: { error: { code: JsonRpcErrorCode.InvalidParams } },
        });
        expect(JSON.stringify(result.structuredContent)).toContain(message);
        expect(
          result.content
            .filter((block) => block.type === 'text')
            .map((block) => block.text)
            .join('\n'),
        ).toContain(message);
      }
      expect(network).not.toHaveBeenCalled();
    } finally {
      getRiksdagService().dispose();
    }
  });
  it('advertises a flag-free memberId pattern that admits padded digit IDs normalized by the handler', async () => {
    const schema = riksdagGetMember.input['~standard'].jsonSchema.input({
      target: 'draft-2020-12',
    }) as { properties: { memberId: { pattern?: string; minLength?: number } } };
    const pattern = schema.properties.memberId.pattern;
    expect(pattern).toEqual(expect.any(String));
    for (const id of ['0001', ' 0001 ', '\t0103624617217\n', '098412828516'])
      expect(new RegExp(pattern!).test(id)).toBe(true);
    for (const id of ['', 'synthetic-source-uuid', '0001a'])
      expect(new RegExp(pattern!).test(id)).toBe(false);
    initRiksdagService({ fetch: async () => Response.json({ personlista: { '@hits': '0' } }) });
    try {
      const padded = await runToolContract(riksdagGetMember, { memberId: ' 0001 ' });
      expect(padded.isError).not.toBe(true);
      expect(padded.structuredContent).toMatchObject({ found: false, memberId: '0001' });
    } finally {
      getRiksdagService().dispose();
    }
  });
});

describe('member search notices for empty upstream filters', () => {
  /** One search against an empty register response; its notices and its text surface. */
  async function search(input: Record<string, unknown>) {
    const network = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => Response.json(registerPayload([])));
    initRiksdagService({ fetch: network });
    try {
      const result = await runToolContract<Parameters<typeof runToolContract>[0]>(
        riksdagSearchMembers,
        input,
      );
      expect(result.isError).not.toBe(true);
      expect(network).toHaveBeenCalledTimes(1);
      return {
        notices: (result.structuredContent as { notices: string[] }).notices,
        text: result.content.map((block) => (block.type === 'text' ? block.text : '')).join('\n'),
      };
    } finally {
      getRiksdagService().dispose();
    }
  }
  /** The rename table itself is pinned in normalize.test.ts; these cases prove the wiring. */
  it.each([
    ['all', 'L', 'FP'],
    ['all', 'FP', 'L'],
    ['service', 'L', undefined],
    ['service', 'FP', 'L'],
  ] as const)('a %s-register %s search names %s', async (register, party, other) => {
    const { notices, text } = await search({ register, party });
    const notice = notices.find(
      (entry) => entry.includes('rename') || entry.includes('former code'),
    );
    if (other === undefined) {
      expect(notice).toBeUndefined();
      expect(text).not.toContain('former code');
      return;
    }
    expect(notice).toContain(`repeat the call with party ${other}`);
    expect(text).toContain(notice);
    // The rename notice explains the empty response; the generic party notice stays out.
    expect(notices.join('\n')).not.toContain('explains where each historical code occurs');
  });
  it.each([
    [{ party: 'L' }, 'party L', 'party'],
    [{ committee: 'fiu' }, 'committee FiU', 'committee'],
    [{ party: 'L', committee: 'FiU' }, 'party L and committee FiU', 'party and committee'],
  ] as const)(
    'names the combined filters when familyNamePrefix with %j returns nothing',
    async (filters, combined, levers) => {
      const expected = `The source returned no records for this familyNamePrefix combined with ${combined}; repeat the call without ${levers} to check the prefix alone. Matching keeps accents (Åkesson, not akesson) and uses the sort name (Family,Given), which can drop particles such as von; nameContains with register all matches any part of a name.`;
      const { notices, text } = await search({
        register: 'all',
        familyNamePrefix: 'Pilsäter',
        ...filters,
      });
      expect(notices).toContain(expected);
      expect(notices.join('\n')).not.toContain(
        'The source returned no records for this familyNamePrefix. ',
      );
      expect(text).toContain(expected);
    },
  );
  it('blames the party code, not local filters, when the party alone empties the register', async () => {
    const expected =
      'The source returned no all-register records under party KDS; riksdag_list_reference with topic parties explains where each historical code occurs.';
    const { notices, text } = await search({ register: 'all', party: 'KDS' });
    expect(notices).toContain(expected);
    expect(notices.join('\n')).not.toContain('local filters');
    expect(text).toContain(expected);
  });
});

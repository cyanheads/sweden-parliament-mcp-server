/** @fileoverview Complete ballot identity and disambiguated party counts. @module tests/services/riksdag/point-ballots */
import { describe, expect, it } from 'vitest';
import { RiksdagService } from '@/services/riksdag/riksdag-service.js';
import { createToolBudget } from '@/services/riksdag/transport.js';
import { hydrateVotePoint, loadMemberVotes } from '@/services/riksdag/votes.js';
import { lowercaseEraVoteRow } from './vote-fixtures.js';

const ballot = (avser: string, rost = 'Ja') => ({
  votering_id: 'v1',
  intressent_id: '0001',
  rm: '2024/25',
  beteckning: 'KU1',
  punkt: '1',
  dok_id: 'HC01KU1',
  parti: 'S',
  avser,
  rost,
});

describe('complete ballot records', () => {
  it('uses published ballots for availability without inventing a party or subject', async () => {
    const source = { ...ballot('sakfrågan'), parti: undefined, avser: undefined };
    const service = new RiksdagService({
      fetch: async () => Response.json({ voteringlista: { '@antal': '1', votering: source } }),
    });
    using budget = createToolBudget();
    try {
      const result = await hydrateVotePoint(
        service,
        '2024/25',
        'KU1',
        'HC01KU1',
        { point: 1, decisionType: 'röstning' },
        budget,
      );
      expect(result).toMatchObject({ rollCallState: 'available', parties: [] });
    } finally {
      service.dispose();
    }
  });
  it('keeps complete substantive and motivation totals separate across every ballot', async () => {
    const selections = [
      ['sakfrågan', [190, 127, 0, 32]],
      ['motivfrågan', [139, 62, 116, 32]],
    ] as const;
    const rows = selections.flatMap(([avser, counts]) =>
      counts.flatMap((count, label) =>
        Array.from({ length: count }, (_, index) => ({
          ...ballot(avser, ['Ja', 'Nej', 'Avstår', 'Frånvarande'][label]),
          intressent_id: `0${label}${String(index).padStart(3, '0')}`,
        })),
      ),
    );
    const service = new RiksdagService({
      fetch: async () => Response.json({ voteringlista: { '@antal': '698', votering: rows } }),
    });
    using budget = createToolBudget();
    try {
      const result = await hydrateVotePoint(
        service,
        '2024/25',
        'KU1',
        'HC01KU1',
        { point: 1 },
        budget,
      );
      // Ballots order by voteId, memberId, then avser, so member 00000's motivation ballot leads.
      expect(result.parties).toEqual([
        {
          party: 'S',
          avser: 'motivfrågan',
          yes: 139,
          no: 62,
          abstain: 116,
          absent: 32,
          otherVotes: [],
        },
        {
          party: 'S',
          avser: 'sakfrågan',
          yes: 190,
          no: 127,
          abstain: 0,
          absent: 32,
          otherVotes: [],
        },
      ]);
    } finally {
      service.dispose();
    }
  });
  it('keeps positive points and the source timestamp without inventing a vote date', async () => {
    const service = new RiksdagService({
      fetch: async () =>
        Response.json({
          voteringlista: {
            '@antal': '1',
            votering: {
              ...ballot('sakfrågan'),
              datum: '2025-01-02',
              systemdatum: '2025-01-02 12:00:00',
            },
          },
        }),
    });
    using budget = createToolBudget();
    try {
      const row = (await loadMemberVotes(service, '2024/25', '0001', undefined, budget)).rows[0];
      expect(row).toMatchObject({ point: 1, systemDate: '2025-01-02 12:00:00' });
      expect(row).not.toHaveProperty('date');
    } finally {
      service.dispose();
    }
  });
  it('omits source point zero without dropping its linked document', async () => {
    const service = new RiksdagService({
      fetch: async () =>
        Response.json({
          voteringlista: { '@antal': '1', votering: { ...ballot('frågan'), punkt: '0' } },
        }),
    });
    using budget = createToolBudget();
    try {
      const row = (await loadMemberVotes(service, '2024/25', '0001', undefined, budget)).rows[0];
      expect(row).toMatchObject({ documentId: 'HC01KU1', report: 'KU1' });
      expect(row?.point).toBeUndefined();
    } finally {
      service.dispose();
    }
  });
  it.each([
    ['substantive first', ['sakfrågan', 'motivfrågan']],
    ['motivation first', ['motivfrågan', 'sakfrågan']],
  ])(
    'orders shared vote/member IDs by avser whatever the source order (%s) and counts each subject separately',
    async (_, sourceOrder) => {
      const rows = sourceOrder.map((avser) => ballot(avser, avser === 'sakfrågan' ? 'Ja' : 'Nej'));
      const service = new RiksdagService({
        fetch: async () => Response.json({ voteringlista: { '@antal': '2', votering: rows } }),
      });
      using budget = createToolBudget();
      try {
        expect(
          (await loadMemberVotes(service, '2024/25', '0001', undefined, budget)).rows.map(
            (row) => row.avser,
          ),
        ).toEqual(['motivfrågan', 'sakfrågan']);
        expect(
          (await hydrateVotePoint(service, '2024/25', 'KU1', 'HC01KU1', { point: 1 }, budget))
            .parties,
        ).toEqual([
          {
            party: 'S',
            avser: 'motivfrågan',
            yes: 0,
            no: 1,
            abstain: 0,
            absent: 0,
            otherVotes: [],
          },
          { party: 'S', avser: 'sakfrågan', yes: 1, no: 0, abstain: 0, absent: 0, otherVotes: [] },
        ]);
      } finally {
        service.dispose();
      }
    },
  );
  it.each([
    ['empty', ''],
    ['absent', undefined],
  ])(
    'counts ballots that publish an %s dok_id when report, point and session match',
    async (_, dokId) => {
      const rows = [
        { ...ballot('sakfrågan'), dok_id: dokId },
        { ...ballot('sakfrågan', 'Nej'), intressent_id: '0002', dok_id: dokId },
      ];
      const service = new RiksdagService({
        fetch: async () => Response.json({ voteringlista: { '@antal': '2', votering: rows } }),
      });
      using budget = createToolBudget();
      try {
        const result = await hydrateVotePoint(
          service,
          '2024/25',
          'KU1',
          'HC01KU1',
          { point: 1 },
          budget,
        );
        expect(result).toMatchObject({
          rollCallState: 'available',
          parties: [{ party: 'S', avser: 'sakfrågan', yes: 1, no: 1, abstain: 0, absent: 0 }],
        });
      } finally {
        service.dispose();
      }
    },
  );
  it('names the report status record as the decision source', async () => {
    const service = new RiksdagService({
      fetch: async () =>
        Response.json({ voteringlista: { '@antal': '1', votering: ballot('sakfrågan') } }),
    });
    using budget = createToolBudget();
    try {
      const result = await hydrateVotePoint(
        service,
        '2024/25',
        'KU1',
        'HC01KU1',
        { point: 1 },
        budget,
      );
      expect(result.provenance.decisionSourceUrl).toBe(
        'https://data.riksdagen.se/dokumentstatus/HC01KU1.json',
      );
    } finally {
      service.dispose();
    }
  });
  it('keeps a ballot linked to another document an upstream identity mismatch', async () => {
    const service = new RiksdagService({
      fetch: async () =>
        Response.json({
          voteringlista: { '@antal': '1', votering: { ...ballot('sakfrågan'), dok_id: 'HC01KU2' } },
        }),
    });
    using budget = createToolBudget();
    try {
      await expect(
        hydrateVotePoint(service, '2024/25', 'KU1', 'HC01KU1', { point: 1 }, budget),
      ).rejects.toMatchObject({ data: { reason: 'upstream_identity_mismatch' } });
    } finally {
      service.dispose();
    }
  });
});

describe('lowercase-era party codes', () => {
  /** A 2009/10 vote list as published: lowercase codes and the `: rm=2009/10 ` query echo. */
  function serviceFor(rows: ReturnType<typeof lowercaseEraVoteRow>[]) {
    return new RiksdagService({
      fetch: async () =>
        Response.json({
          voteringlista: {
            '@villkor': ': rm=2009/10 ',
            '@antal': String(rows.length),
            votering: rows,
          },
        }),
    });
  }
  it('keeps passing a member-mode party filter over lowercase rows', async () => {
    const service = serviceFor([1, 2, 3].map((index) => lowercaseEraVoteRow(index, 'fp')));
    using budget = createToolBudget();
    try {
      const result = await loadMemberVotes(service, '2009/10', '0001', 'FP', budget);
      expect(result).toMatchObject({ candidateCount: 3 });
      expect(result.rows).toHaveLength(3);
    } finally {
      service.dispose();
    }
  });
  it('returns member-mode rows in the reference spelling, filtered or not', async () => {
    const rows = [lowercaseEraVoteRow(1, 'fp'), lowercaseEraVoteRow(2, 'fp')];
    for (const party of [undefined, 'FP']) {
      const service = serviceFor(rows);
      using budget = createToolBudget();
      try {
        const result = await loadMemberVotes(service, '2009/10', '0001', party, budget);
        expect(result.rows.map((row) => row.party)).toEqual(['FP', 'FP']);
      } finally {
        service.dispose();
      }
    }
  });
  it('still fails a member-mode row carrying another canonical code', async () => {
    const service = serviceFor([lowercaseEraVoteRow(1, 's'), lowercaseEraVoteRow(2, 'm')]);
    using budget = createToolBudget();
    try {
      await expect(loadMemberVotes(service, '2009/10', '0001', 'S', budget)).rejects.toMatchObject({
        data: { reason: 'upstream_identity_mismatch' },
      });
    } finally {
      service.dispose();
    }
  });
  it('groups a point’s lowercase ballots under reference codes with unchanged counts', async () => {
    const published = ['fp', 's', 'v', 'm', 'c', 'kd', 'mp', '-'];
    const rows = published.flatMap((parti, group) =>
      [0, 1, 2].map((member) =>
        lowercaseEraVoteRow(group * 3 + member, parti, {
          intressent_id: String(group * 3 + member).padStart(4, '0'),
        }),
      ),
    );
    // One votering_id per point: every ballot of the point shares it.
    const ballots = rows.map((row) => ({ ...row, votering_id: 'E9002155-5C3F-49CC-B061-POINT2' }));
    const service = serviceFor(ballots);
    using budget = createToolBudget();
    try {
      const result = await hydrateVotePoint(
        service,
        '2009/10',
        'AU1',
        'GX01AU1',
        { point: 2 },
        budget,
      );
      expect(result.parties.map(({ party, yes, no }) => [party, yes, no]).sort()).toEqual(
        [
          ['FP', 2, 1],
          ['S', 1, 2],
          ['V', 2, 1],
          ['M', 1, 2],
          ['C', 2, 1],
          ['KD', 1, 2],
          ['MP', 2, 1],
          ['-', 1, 2],
        ].sort(),
      );
    } finally {
      service.dispose();
    }
  });
  it('merges ballots whose party code differs only in case into one group', async () => {
    const ballots = [
      lowercaseEraVoteRow(1, 's', { intressent_id: '0001' }),
      { ...lowercaseEraVoteRow(2, 'S', { intressent_id: '0002' }), rost: 'Ja' },
    ].map((row) => ({ ...row, votering_id: 'E9002155-5C3F-49CC-B061-POINT2' }));
    const service = serviceFor(ballots);
    using budget = createToolBudget();
    try {
      const result = await hydrateVotePoint(
        service,
        '2009/10',
        'AU1',
        'GX01AU1',
        { point: 2 },
        budget,
      );
      expect(result.parties).toEqual([
        { party: 'S', avser: 'sakfrågan', yes: 1, no: 1, abstain: 0, absent: 0, otherVotes: [] },
      ]);
    } finally {
      service.dispose();
    }
  });
});

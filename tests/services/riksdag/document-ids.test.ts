/**
 * @fileoverview Vote and speech rows spell linked record IDs as document search does; one case per
 * side of each site's branch (the grammar itself is tabled in normalize.test.ts).
 * @module tests/services/riksdag/document-ids
 */
import { describe, expect, it } from 'vitest';
import { RiksdagService } from '@/services/riksdag/riksdag-service.js';
import { loadSpeechCandidates } from '@/services/riksdag/speeches.js';
import { createToolBudget } from '@/services/riksdag/transport.js';
import { loadMemberVotes, loadPointBallots } from '@/services/riksdag/votes.js';
import { speechRow } from './speech-fixtures.js';
import { memberVoteRows } from './vote-fixtures.js';

async function withService<T>(body: unknown, run: (service: RiksdagService) => Promise<T>) {
  const service = new RiksdagService({ fetch: async () => Response.json(body) });
  try {
    return await run(service);
  } finally {
    service.dispose();
  }
}

describe('vote rows', () => {
  const memberVotes = (dokIds: string[]) => {
    const rows = memberVoteRows(dokIds.length).map((row, i) => ({ ...row, dok_id: dokIds[i] }));
    return withService(
      { voteringlista: { '@antal': String(rows.length), votering: rows } },
      async (service) => {
        using budget = createToolBudget();
        return (await loadMemberVotes(service, '2024/25', '0001', undefined, budget)).rows;
      },
    );
  };
  it('spells a suffixed record ID as document search does', async () => {
    const rows = await memberVotes(['h4a4170817-1', 'gu0l39_5ooq']);
    expect(rows.map((row) => row.documentId).sort()).toEqual(['GU0L39_5OOQ', 'H4A4170817-1']);
  });
  it('keeps the canonical spelling of an ordinary ID and the published spelling of a non-ID', async () => {
    const rows = await memberVotes(['hc01ku1', 'HC01-FöU1']);
    expect(rows.map((row) => row.documentId).sort()).toEqual(['HC01-FöU1', 'HC01KU1']);
  });
  it("still fails a point's ballots whose document ID is outside the report's grammar", async () => {
    const ballot = { ...memberVoteRows(1)[0], beteckning: 'KU1', punkt: '1', dok_id: 'HC01KU1-2' };
    await expect(
      withService({ voteringlista: { '@antal': '1', votering: [ballot] } }, async (service) => {
        using budget = createToolBudget();
        return await loadPointBallots(service, '2024/25', 'KU1', 'HC01KU1', 1, budget);
      }),
    ).rejects.toMatchObject({
      message: 'The source supplied a malformed parliamentary identifier.',
      data: { reason: 'upstream_schema_invalid' },
    });
  });
});

describe('speech related-document elements', () => {
  const related = (relDokId: string) =>
    withService(
      { anforandelista: { '@antal': '1', anforande: [{ ...speechRow(1), rel_dok_id: relDokId }] } },
      async (service) => {
        using budget = createToolBudget();
        const { records } = await loadSpeechCandidates(service, budget, {
          session: '2024/25',
          speechType: 'all',
        });
        return records[0]?.relatedDocumentId;
      },
    );
  it('spells a suffixed record ID as document search does, beside an ordinary one', async () => {
    expect(await related('h4a4170817-1, hc01ku1')).toBe('H4A4170817-1, HC01KU1');
  });
  it('keeps the published spelling of an element outside the record grammar', async () => {
    expect(await related('HC01-FöU1, gu0l39__5ooq')).toBe('HC01-FöU1, gu0l39__5ooq');
  });
});

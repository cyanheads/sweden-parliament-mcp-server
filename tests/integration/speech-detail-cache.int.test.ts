/**
 * @fileoverview Shared-state matrix for the speech detail cache: one speechId whose detail holds two
 * distinct speeches, A and B, read through get mode and search hydration, alone and in either
 * order, on a fresh service and after unrelated cache traffic. Every answer equals the matching
 * fresh call on both surfaces, and the shared detail is fetched once per sequence.
 * @module tests/integration/speech-detail-cache.int
 */
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { riksdagSearchSpeeches } from '@/mcp-server/tools/definitions/search-speeches.tool.js';
import { getRiksdagService, initRiksdagService } from '@/services/riksdag/riksdag-service.js';
import {
  sharedDetail,
  sharedRows,
  sharedUuids,
} from '../services/riksdag/shared-speech-fixtures.js';
import { speechRow } from '../services/riksdag/speech-fixtures.js';

const NUMBER = 7;
const SPEECH_ID = `HC091-${NUMBER}`;
const DETAIL_PATH = `/anforande/${SPEECH_ID}.json`;
const { lowest: A, highest: B } = sharedUuids(NUMBER);
/** A is member 0001's party-S speech under the lower UUID; B is member 0002's party-M speech. */
const SHARED = sharedRows(NUMBER);
const BODIES = [
  '<p>Anförande A om miljön i Östersjön.</p>',
  '<p>Anförande B, ett annat anförande, om kammarens arbete.</p>',
] as const;

/** Rows the priming calls read: another session, and another party in the shared speech's session. */
const OTHER_SESSION_ROW = {
  ...speechRow(1),
  dok_id: 'HB091',
  dok_rm: '2023/24',
  parti: 'V',
  intressent_id: '0003',
  anforande_url_xml: '//data.riksdagen.se/anforande/HB091-1',
  anforande_url_html: '//data.riksdagen.se/anforande/HB091-1/html',
};
const OTHER_PARTY_ROW = { ...speechRow(8), parti: 'V', intressent_id: '0003' };
const UNRELATED = [OTHER_SESSION_ROW, OTHER_PARTY_ROW];
const PRIMING = [
  { session: '2023/24', party: 'V' },
  { session: '2024/25', party: 'V' },
] as const;

/**
 * The selections: get mode by sourceSpeechId, with a text page short enough to leave a
 * continuation, and search hydration through a party filter that lists one of the two rows.
 */
const CALLS = {
  getA: { mode: 'get', speechId: SPEECH_ID, sourceSpeechId: A, textLength: 11 },
  getB: { mode: 'get', speechId: SPEECH_ID, sourceSpeechId: B, textLength: 11 },
  searchA: { session: '2024/25', party: 'S' },
  searchB: { session: '2024/25', party: 'M' },
} as const;
type CallName = keyof typeof CALLS;

/** Lists each session's rows under the requested party; serves each detail from its own rows. */
function sourceNetwork() {
  return vi.fn<typeof fetch>().mockImplementation(async (request) => {
    const url = new URL(String(request));
    if (url.pathname === '/anforandelista/') {
      const party = url.searchParams.get('parti');
      const rows = [...SHARED, ...UNRELATED].filter(
        (row) =>
          row.dok_rm === url.searchParams.get('rm') && (party === null || row.parti === party),
      );
      return Response.json({ anforandelista: { '@antal': String(rows.length), anforande: rows } });
    }
    if (url.pathname === DETAIL_PATH) return sharedDetail(SHARED, BODIES);
    const row = UNRELATED.find(
      (candidate) =>
        url.pathname === `/anforande/${candidate.dok_id}-${candidate.anforande_nummer}.json`,
    );
    return row
      ? Response.json({ anforande: { ...row, anforandetext: '<p>Unrelated</p>' } })
      : new Response('', { status: 404 });
  });
}

/** Requested paths, in order. */
function paths(network: ReturnType<typeof sourceNetwork>) {
  return network.mock.calls.map(([request]) => new URL(String(request)).pathname);
}

/** Runs `steps` on a fresh service, after the priming calls when `primed`. */
async function runSequence(steps: readonly CallName[], primed: boolean) {
  const network = sourceNetwork();
  initRiksdagService({ fetch: network });
  if (primed) {
    for (const args of PRIMING)
      expect((await runToolContract(riksdagSearchSpeeches, args)).isError).not.toBe(true);
    expect(paths(network)).toEqual([
      '/anforandelista/',
      '/anforande/HB091-1.json',
      '/anforandelista/',
      '/anforande/HC091-8.json',
    ]);
  }
  const results: Awaited<ReturnType<typeof runToolContract>>[] = [];
  for (const name of steps) results.push(await runToolContract(riksdagSearchSpeeches, CALLS[name]));
  return {
    results,
    detailFetches: paths(network).filter((path) => path === DETAIL_PATH).length,
  };
}

/** The answer a fresh service gives one selection. */
async function fresh(name: CallName) {
  const { results } = await runSequence([name], false);
  return results[0]!;
}

beforeEach(() => {
  // One fixed clock: a cached answer's retrievedAt then equals a fresh fetch's.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-03-02T09:00:00.000Z'));
});
afterEach(() => {
  vi.useRealTimers();
  getRiksdagService().dispose();
});

describe('speech detail cache shared by two distinct speeches under one speechId', () => {
  it.each([
    ['getA', A, '0001', 'Anförande A'],
    ['getB', B, '0002', 'Anförande B'],
  ] as const)(
    '%s reads its own record and continues with its sourceSpeechId',
    async (name, uuid, memberId, text) => {
      const result = await fresh(name);
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toMatchObject({
        mode: 'get',
        found: true,
        speechId: SPEECH_ID,
        item: {
          sourceSpeechId: uuid,
          memberId,
          textState: 'included',
          text,
          textHasMore: true,
          nextTextCall: { args: { mode: 'get', speechId: SPEECH_ID, sourceSpeechId: uuid } },
        },
      });
    },
  );
  it.each([
    ['searchA', A, '0001', 'Anförande A om miljön i Östersjön.'],
    ['searchB', B, '0002', 'Anförande B, ett annat anförande, om kammarens arbete.'],
  ] as const)('%s hydrates its own row with its own body', async (name, uuid, memberId, text) => {
    const result = await fresh(name);
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({
      mode: 'search',
      candidateCount: 1,
      items: [{ speechId: SPEECH_ID, sourceSpeechId: uuid, memberId, textState: 'included', text }],
    });
  });

  const towardA: CallName[] = ['getA', 'searchA'];
  const towardB: CallName[] = ['getB', 'searchB'];
  const sequences: CallName[][] = [
    ...[...towardA, ...towardB].map((name) => [name]),
    ...towardA.flatMap((a) =>
      towardB.flatMap((b) => [
        [a, b],
        [b, a],
      ]),
    ),
  ];
  it('covers every single selection and every ordered A/B pair', () => {
    expect(sequences).toHaveLength(12);
  });
  describe.each([
    ['on a fresh service', false],
    ['after priming another session and party', true],
  ] as const)('%s', (_label, primed) => {
    it.each(sequences.map((steps) => [steps.join(' then '), steps] as const))(
      '%s answers as fresh calls do and fetches the shared detail once',
      async (_name, steps) => {
        const { results, detailFetches } = await runSequence(steps, primed);
        expect(detailFetches).toBe(1);
        for (const [index, name] of steps.entries()) {
          const expected = await fresh(name);
          expect(results[index]?.structuredContent).toEqual(expected.structuredContent);
          expect(results[index]?.content).toEqual(expected.content);
          expect(results[index]?.isError).toBe(expected.isError);
        }
      },
    );
  });
});

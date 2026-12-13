/** @fileoverview Strict normalization of published vocabulary and identifiers. @module tests/services/riksdag/normalize */
import { describe, expect, it } from 'vitest';
import {
  canonicalParty,
  canonicalRecordId,
  documentSearchParty,
  isReferenceTopic,
  matchesAllTokens,
  normalizeCode,
  normalizeDate,
  normalizeDateRange,
  normalizeDocumentId,
  normalizeMemberId,
  normalizeReport,
  normalizeSession,
  normalizeSpeechId,
  normalizeTokens,
  optionalString,
  partyRenameNotice,
  reportDesignationKey,
} from '@/services/riksdag/normalize.js';
import { COMMITTEES, REFERENCE_TABLES } from '@/services/riksdag/reference-data.js';

describe('source identifiers and filters', () => {
  it.each(['sfs-2000-100', 'SFS 2000:100', '2000:100'])(
    'canonicalizes %s without guessing a designation',
    (id) => {
      expect(normalizeDocumentId(id)).toBe('sfs-2000-100');
    },
  );
  it('preserves significant identifier bytes and published code spelling', () => {
    expect(normalizeDocumentId(' hc01ku1 ')).toBe('HC01KU1');
    expect(normalizeMemberId(' 000123 ')).toBe('000123');
    expect(normalizeSpeechId(' hc0910-12 ')).toBe('HC0910-12');
    expect(normalizeCode(' bet ', 'document_types')).toBe('bet');
    expect(normalizeCode('Konstitutionsutskottet', 'committees')).toBe('KU');
    expect(normalizeCode('s', 'parties')).toBe('S');
  });
  it.each(['1999/00', '1999/2000'])('accepts exceptional millennium session %s', (session) => {
    expect(normalizeSession(session)).toBe('1999/2000');
  });
  it('accepts historical calendar years and future sessions outside the snapshot', () => {
    expect(normalizeSession('1867')).toBe('1867');
    expect(normalizeSession('2030/31')).toBe('2030/31');
    expect(normalizeReport('1999/00:ku1', '1999/2000')).toBe('KU1');
  });
  it.each(['2025/2027', '2025/27', '1999/99', '25/26', '0000'])(
    'rejects invalid session %s',
    (session) => {
      expect(() => normalizeSession(session)).toThrow();
    },
  );
  it('normalizes consecutive full-year sessions and composite report prefixes', () => {
    expect(normalizeSession(' 2024/2025 ')).toBe('2024/25');
    expect(normalizeSession('2099/2100')).toBe('2099/00');
    expect(normalizeReport('2024/2025:KU1', '2024/25')).toBe('KU1');
    expect(() => normalizeReport('2024/2025:KU1', '2025/26')).toThrow();
  });
  it('names the accepted date and session forms and the date ordering constraint', () => {
    expect(() => normalizeSession('2024/2026')).toThrow('YYYY/YY');
    expect(() => normalizeDate('2024/13/01')).toThrow('YYYY-MM-DD');
    expect(() => normalizeDate('2024-02-30')).toThrow('YYYY-MM-DD');
    expect(() => normalizeDateRange('2025-01-02', '2025-01-01')).toThrow(
      'dateFrom must be on or before dateTo',
    );
  });
  it('rejects unknown codes, subtype labels, arbitrary URLs and disagreeing report sessions', () => {
    for (const run of [
      () => normalizeCode('unknown', 'parties'),
      () => normalizeCode('Utlåtande', 'document_types'),
      () => normalizeMemberId('abc-123'),
      () => normalizeSpeechId('https://data.riksdagen.se/anforande/HC0910-12'),
      () => normalizeSpeechId('HC01KU1-1'),
      () => normalizeReport('2024/25:KU1', '2025/26'),
    ])
      expect(run).toThrow();
  });
  it('validates calendar leap rules and date ordering', () => {
    expect(normalizeDate('2000-02-29')).toBe('2000-02-29');
    for (const date of ['1900-02-29', '2025-02-29', '2024-04-31', '2024-00-01', '2024-01-00'])
      expect(() => normalizeDate(date)).toThrow();
    expect(normalizeDateRange(' ', undefined)).toEqual({});
    expect(normalizeDateRange('2024-02-29', '2024-02-29')).toEqual({
      dateFrom: '2024-02-29',
      dateTo: '2024-02-29',
    });
    expect(() => normalizeDateRange('2025-01-02', '2025-01-01')).toThrow();
  });
  it('matches all diacritic-insensitive tokens without broadening punctuation-only input', () => {
    expect(normalizeTokens('Åsa, ÅSA—Öberg')).toEqual(['asa', 'oberg']);
    expect(matchesAllTokens('ÖBERG, Åsa', ['asa', 'oberg'])).toBe(true);
    expect(matchesAllTokens('Åsa Andersson', ['asa', 'oberg'])).toBe(false);
    expect(() => normalizeTokens(' -- ')).toThrow();
    expect(optionalString('  ')).toBeUndefined();
    expect(optionalString(' x ')).toBe('x');
    expect(isReferenceTopic('coverage')).toBe(true);
    expect(isReferenceTopic('constructor')).toBe(false);
    expect(isReferenceTopic('__proto__')).toBe(false);
  });
});

describe('rare identifier forms', () => {
  it.each([
    ['hc01föu9', 'HC01FÖU9'],
    ['HC01FÅU1', 'HC01FÅU1'],
    ['HC01FKU1', 'HC01FKU1'],
    ['HC01FÅU1', 'HC01FÅU1'],
    ['HC01FſU1', 'HC01FSU1'],
    ['﻿HC01FöU1　', 'HC01FÖU1'],
    [' SFS\t2018:218 ', 'sfs-2018-218'],
    ['sfs  2018:218', 'sfs-2018-218'],
  ])('keeps document ID %j canonical as %s', (input, canonical) => {
    expect(normalizeDocumentId(input)).toBe(canonical);
  });
  it.each(['SFS2018:218', 'sfs 2018-218', 'sfs-2018-0218', '2018:0218', 'HC01-FöU1', 'HC01FüU1'])(
    'rejects document ID %j',
    (input) => {
      expect(() => normalizeDocumentId(input)).toThrow('Invalid documentId');
    },
  );
  it.each([
    ['2024/25 :FöU1', '2024/25', 'FÖU1'],
    [' föu1 ', '2024/25', 'FÖU1'],
    ['1999/2000:KU1', '1999/00', 'KU1'],
  ])('keeps report %j in %s canonical as %s', (input, session, canonical) => {
    expect(normalizeReport(input, session)).toBe(canonical);
  });
  it.each(['FſU1', 'FöU01', 'Fö U1', 'FöU', 'a:b:c', '2024/25:'])('rejects report %j', (input) => {
    expect(() => normalizeReport(input, '2024/25')).toThrow('Invalid report');
  });
  it('names a disagreeing report session even around whitespace', () => {
    expect(() => normalizeReport(' 2023/24 : FöU1 ', '2024/25')).toThrow('Invalid report session');
  });
});

describe('vote-record document IDs', () => {
  it.each([
    ['H6190118-1', 'H6190118-1'],
    ['h6190118-1', 'H6190118-1'],
    [' HA191017-1 ', 'HA191017-1'],
    ['hc191124-12', 'HC191124-12'],
    ['K6190118-1', 'K6190118-1'],
  ])('canonicalizes %j to %s', (input, canonical) => {
    expect(normalizeDocumentId(input)).toBe(canonical);
    expect(normalizeDocumentId(canonical)).toBe(canonical);
  });
  it.each([
    'H6190118-01',
    'H6190118-0',
    'H619118-1',
    'H61901180-1',
    'H6090118-1',
    'H6190118-1-2',
    'Hö190118-1',
    '6H190118-1',
    'H6190118‑1',
    'H6190118-',
    'H6190118 -1',
    'ſ6190118-1',
  ])('rejects %j', (input) => {
    expect(() => normalizeDocumentId(input)).toThrow('Invalid documentId');
  });
  it('names the caller field in a rejection', () => {
    expect(() => normalizeDocumentId('H6190118-0', 'relatedDocumentId')).toThrow(
      'Invalid relatedDocumentId',
    );
  });
  it('is documented in the identifiers topic in the spelling the normalizer returns', () => {
    const explanation =
      REFERENCE_TABLES.identifiers.find((row) => row.code === 'documentId')?.explanation ?? '';
    expect(explanation).toContain(normalizeDocumentId('h6190118-1'));
  });
});

describe('report designation normalization', () => {
  it.each([
    ['FöU1', '2024/25'],
    ['2024/25:föu1', '2024/25'],
  ])('accepts decomposed %j like the composed designation', (input, session) => {
    expect(normalizeReport(input, session)).toBe('FÖU1');
  });
  it.each(['2024/25: FöU1', ' 2024/25 : FöU1 ', '2024/2025:\tFöU1'])(
    'trims each part of %j',
    (input) => {
      expect(normalizeReport(input, '2024/25')).toBe('FÖU1');
    },
  );
});

describe('committee codes typed without their Swedish letter', () => {
  it.each([
    ['fou17', '2025/26', 'FÖU17'],
    ['FOU17', '2025/26', 'FÖU17'],
    ['2025/26:fou17', '2025/26', 'FÖU17'],
    [' 2025/2026 : Fou17 ', '2025/26', 'FÖU17'],
    ['ufou1', '2025/26', 'UFÖU1'],
    ['UFOU1', '2025/26', 'UFÖU1'],
  ])('keys caller report %j in %s as %s', (input, session, key) => {
    expect(normalizeReport(input, session)).toBe(key);
  });
  it.each(['FöU17', 'föu17', 'FÖU17', 'Föu17', 'FöU17', '2025/26:FöU17', ' FöU17 '])(
    'keeps the key of %j',
    (input) => {
      expect(normalizeReport(input, '2025/26')).toBe('FÖU17');
    },
  );
  it.each([
    ['saru1', 'SARU1'],
    ['xyz1', 'XYZ1'],
    ['KU1', 'KU1'],
    ['mju2', 'MJU2'],
  ])('keeps a prefix with no fold %j as %s', (input, key) => {
    expect(normalizeReport(input, '2025/26')).toBe(key);
  });
  it('rejects a disagreeing session prefix before folding', () => {
    expect(() => normalizeReport('2024/25:fou17', '2025/26')).toThrow('Invalid report session');
  });
  it('compares source designations as written', () => {
    expect(reportDesignationKey('FOU17', '2025/26')).toBe('FOU17');
    expect(reportDesignationKey('ufou1', '2025/26')).toBe('UFOU1');
    expect(reportDesignationKey('2025/26:föu17', '2025/26')).toBe('FÖU17');
    expect(() => reportDesignationKey('2024/25:FöU17', '2025/26')).toThrow(
      'Invalid report session',
    );
  });
  it.each([
    ['fou', 'FöU'],
    ['FOU', 'FöU'],
    ['Fou', 'FöU'],
    ['ufou', 'UFöU'],
    ['UFOU', 'UFöU'],
    ['FöU', 'FöU'],
    ['föu', 'FöU'],
    ['FÖU', 'FöU'],
    ['Försvarsutskottet', 'FöU'],
    ['mju', 'MjU'],
    ['MJU', 'MjU'],
  ])('resolves committee %j to %s', (input, code) => {
    expect(normalizeCode(input, 'committees')).toBe(code);
  });
  it.each(['saru', 'Säru', 'Forsvarsutskottet', 'fo', 'foux'])(
    'keeps rejecting committee %j',
    (input) => {
      expect(() => normalizeCode(input, 'committees', 'committee')).toThrow('Invalid committee;');
    },
  );
  it('folds only committees', () => {
    expect(() => normalizeCode('fou', 'parties')).toThrow('Invalid parties');
  });
  it('derives every fold from the committee table, unique and distinct from every ASCII code', () => {
    const ascii = (code: string) => /^[\x20-\x7E]*$/.test(code);
    const folds = COMMITTEES.filter((row) => !ascii(row.code)).map((row) => ({
      code: row.code,
      fold: row.code.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase(),
    }));
    expect(folds.length).toBeGreaterThan(0);
    const asciiCodes = COMMITTEES.filter((row) => ascii(row.code)).map((row) =>
      row.code.toUpperCase(),
    );
    expect(new Set(folds.map(({ fold }) => fold)).size).toBe(folds.length);
    for (const { code, fold } of folds) {
      expect(ascii(fold), fold).toBe(true);
      expect(asciiCodes).not.toContain(fold);
      expect(normalizeCode(fold, 'committees')).toBe(code);
      expect(normalizeCode(fold.toLowerCase(), 'committees')).toBe(code);
      expect(normalizeReport(`${fold.toLowerCase()}3`, '2025/26')).toBe(`${code.toUpperCase()}3`);
      expect(reportDesignationKey(`${fold}3`, '2025/26')).toBe(`${fold}3`);
    }
  });
});

describe('code rejections name the caller field', () => {
  it.each([
    ['committees', 'committee', 'xyz'],
    ['document_types', 'documentType', 'unknown'],
    ['parties', 'party', 'unknown'],
    ['constituencies', 'constituency', 'unknown'],
  ] as const)('names %s input as %s', (topic, field, value) => {
    let thrown: unknown;
    try {
      normalizeCode(value, topic, field);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toMatchObject({
      message: `Invalid ${field}; use riksdag_list_reference to check its format or code.`,
      data: { reason: 'invalid_filter', field },
    });
  });
  it('names the topic when no field is given', () => {
    expect(() => normalizeCode('xyz', 'committees')).toThrow('Invalid committees;');
  });
});

/** The current catalog's party codes. */
const CURRENT_PARTIES = ['S', 'M', 'SD', 'MP', 'C', 'V', 'L', 'KD', '-'] as const;
/** Codes the sources publish on rows that the current catalog omits, with their Swedish names. */
const HISTORICAL_PARTIES = [
  ['FP', 'Folkpartiet liberalerna'],
  ['KDS', 'Kristdemokratiska samhällspartiet'],
  ['NYD', 'Ny demokrati'],
  ['VPK', 'Vänsterpartiet kommunisterna'],
  ['K - VPK', 'Sveriges kommunistiska parti – Vänsterpartiet kommunisterna'],
  ['BF - C', 'Bondeförbundet – Centerpartiet'],
  ['H - M', 'Högerpartiet – Moderata samlingspartiet'],
  ['FI', 'Feministiskt initiativ'],
  ['JL', 'Junilistan'],
  ['PP', 'Piratpartiet'],
] as const;

describe('party codes', () => {
  it('resolves current codes and labels to the catalog spelling', () => {
    expect(normalizeCode('l', 'parties', 'party')).toBe('L');
    expect(normalizeCode('Liberalerna', 'parties', 'party')).toBe('L');
    expect(normalizeCode('The Christian Democrats', 'parties', 'party')).toBe('KD');
  });
  it.each(HISTORICAL_PARTIES)(
    'accepts historical code %s, any case, and its Swedish name %s as a filter',
    (code, label) => {
      expect(normalizeCode(code, 'parties', 'party')).toBe(code);
      expect(normalizeCode(` ${code.toLowerCase()} `, 'parties', 'party')).toBe(code);
      expect(normalizeCode(label, 'parties', 'party')).toBe(code);
    },
  );
  it.each(['XYZ', 'F P', 'Folkpartiet', 'Liberalerna FP'])(
    'still rejects %j, in neither the catalog nor the historical rows',
    (value) => {
      expect(() => normalizeCode(value, 'parties', 'party')).toThrow('Invalid party;');
    },
  );
  it.each([...CURRENT_PARTIES, ...HISTORICAL_PARTIES.map(([code]) => code)])(
    'canonicalizes every published spelling of %s',
    (code) => {
      for (const published of [code, code.toLowerCase(), ` ${code.toLowerCase()}\t`])
        expect(canonicalParty(published), JSON.stringify(published)).toBe(code);
    },
  );
  it.each(['X', 'fp2', 'Liberalerna', 'k-vpk'])(
    'keeps %j, outside the table, as published',
    (published) => {
      expect(canonicalParty(published)).toBe(published);
    },
  );
});

describe('party rename notices', () => {
  const RENAME_LABELS: Record<string, string> = {
    FP: 'Folkpartiet liberalerna',
    L: 'Liberalerna',
    KDS: 'Kristdemokratiska samhällspartiet',
    KD: 'Kristdemokraterna',
  };
  /** [party, route, session, the other code the notice names, or undefined for none]. */
  const cases: [string, 'speeches' | 'votes', string, string | undefined][] = [
    ['L', 'speeches', '1993/94', 'FP'],
    ['L', 'speeches', '2013/14', 'FP'],
    ['L', 'speeches', '2015/16', 'FP'],
    ['L', 'speeches', '2016/17', undefined],
    ['FP', 'speeches', '2014/15', undefined],
    ['FP', 'speeches', '2015/16', 'L'],
    ['FP', 'speeches', '2016/17', 'L'],
    ['L', 'votes', '2014/15', 'FP'],
    ['L', 'votes', '2015/16', 'FP'],
    ['L', 'votes', '2016/17', undefined],
    ['FP', 'votes', '2014/15', undefined],
    ['FP', 'votes', '2015/16', 'L'],
    ['KD', 'speeches', '1993/94', 'KDS'],
    ['KD', 'speeches', '1995/96', 'KDS'],
    ['KD', 'speeches', '1996/97', undefined],
    ['KDS', 'speeches', '1995/96', undefined],
    ['KDS', 'speeches', '1996/97', 'KD'],
    ['KDS', 'speeches', '1997/98', 'KD'],
    ['KD', 'votes', '1995/96', undefined],
    ['KDS', 'votes', '2002/03', undefined],
    ['S', 'speeches', '2013/14', undefined],
    ['NYD', 'speeches', '1993/94', undefined],
    ['VPK', 'speeches', '1993/94', undefined],
  ];
  it.each(cases)('%s in %s %s names %s', (party, route, session, other) => {
    const notice = partyRenameNotice(party, { route, session });
    if (other === undefined) {
      expect(notice).toBeUndefined();
      return;
    }
    expect(notice).toContain(`repeat the call with party ${other} for them`);
    expect(notice).toContain(`${other} (${RENAME_LABELS[other]})`);
  });
  it('names the session range on each side of a rename', () => {
    expect(partyRenameNotice('L', { route: 'speeches', session: '2013/14' })).toContain(
      'in sessions through 2015/16',
    );
    expect(partyRenameNotice('FP', { route: 'votes', session: '2016/17' })).toContain(
      'from 2015/16 on',
    );
    expect(partyRenameNotice('KD', { route: 'speeches', session: '1994/95' })).toContain(
      'in sessions through 1995/96',
    );
    expect(partyRenameNotice('KDS', { route: 'speeches', session: '2001/02' })).toContain(
      'from 1996/97 on',
    );
    expect(partyRenameNotice('L', { route: 'votes', session: '2009/10' })).toMatch(
      /^Liberalerna's main votes/,
    );
  });
  /**
   * The register keeps one code per person, the latest: FP on members who left before the rename,
   * L on those who stayed, and the service register holds no FP record at all.
   */
  it.each([
    ['L', 'all', 'FP'],
    ['FP', 'all', 'L'],
    ['L', 'service', undefined],
    ['FP', 'service', 'L'],
    ['KD', 'all', undefined],
    ['KDS', 'all', undefined],
    ['KDS', 'service', undefined],
    ['S', 'all', undefined],
    ['S', 'service', undefined],
  ] as const)('%s in a %s register search names %s', (party, register, other) => {
    const notice = partyRenameNotice(party, { route: 'register', register });
    if (other === undefined) expect(notice).toBeUndefined();
    else {
      expect(notice).toContain(`repeat the call with party ${other}`);
      expect(notice).toContain(`${other} (${RENAME_LABELS[other]})`);
    }
  });
  it('names who carries each code in the register', () => {
    expect(partyRenameNotice('L', { route: 'register', register: 'all' })).toContain(
      'carry the former code FP (Folkpartiet liberalerna)',
    );
    expect(partyRenameNotice('FP', { route: 'register', register: 'all' })).toContain(
      'stayed through its rename carry the new code L (Liberalerna)',
    );
    expect(partyRenameNotice('FP', { route: 'register', register: 'service' })).toMatch(
      /^The service register holds no record under the former code FP/,
    );
  });
});

describe('document search party codes', () => {
  it.each([
    ['FP', 'L'],
    ['KDS', 'KD'],
  ] as const)('sends %s as %s, with a notice naming both', (code, sent) => {
    const mapped = documentSearchParty(code);
    expect(mapped.code).toBe(sent);
    expect(mapped.notice).toContain(`party ${code}`);
    expect(mapped.notice).toContain(`sent party ${sent}`);
  });
  it.each([...CURRENT_PARTIES, 'NYD', 'VPK', 'K - VPK', 'BF - C', 'H - M', 'FI', 'JL', 'PP'])(
    'sends %s as given, without a notice',
    (code) => {
      expect(documentSearchParty(code)).toEqual({ code });
    },
  );
});

describe('N-series SFS identifiers', () => {
  it.each(['sfs-N2026-7', 'sfs-n2026-7', 'SFS N2026:7', 'sfs\tn2026:7', 'N2026:7', ' n2026:7 '])(
    'canonicalizes %j to sfs-N2026-7',
    (input) => {
      expect(normalizeDocumentId(input)).toBe('sfs-N2026-7');
    },
  );
  it.each([
    'sfs-N2026-07',
    'sfsN2026:7',
    'SFS N 2026:7',
    'N2026-7',
    'sfs-NN2026-7',
    'sfs-X2026-7',
    'N0999:7',
  ])('rejects %j', (input) => {
    expect(() => normalizeDocumentId(input)).toThrow('Invalid documentId');
  });
  it('is documented in the identifiers topic with the spellings the normalizers return', () => {
    const explanation = (code: string) =>
      REFERENCE_TABLES.identifiers.find((row) => row.code === code)?.explanation ?? '';
    for (const alias of ['sfs-N2026-7', 'SFS N2026:7', 'N2026:7']) {
      expect(explanation('sfs')).toContain(alias);
      expect(normalizeDocumentId(alias)).toBe('sfs-N2026-7');
    }
    expect(explanation('sfs')).toContain('resolve to sfs-N2026-7');
    expect(explanation('documentId')).toContain(`uppercase (${normalizeDocumentId('hc01föu1')})`);
    expect(explanation('report')).toContain('returned as published (FöU1)');
  });
  it('re-normalizes every canonical SFS form to itself', () => {
    for (const id of ['sfs-N2026-7', 'sfs-2000-100'])
      expect(normalizeDocumentId(normalizeDocumentId(id))).toBe(id);
  });
});

/** Published record IDs with one `-` or `_` suffix: calendar sub-events, EU consultations, supplements. */
const SUFFIXED_RECORD_IDS = [
  ['H3C120160205ur-fs', 'H3C120160205UR-FS'],
  ['GZC120120316ur-pu', 'GZC120120316UR-PU'],
  ['H4A4170517-1', 'H4A4170517-1'],
  ['h4a4170817-12', 'H4A4170817-12'],
  ['GU0L39_5OOQ', 'GU0L39_5OOQ'],
  ['gu0l39_5ooq', 'GU0L39_5OOQ'],
  [' H3C120160205ur-fs\n', 'H3C120160205UR-FS'],
  ['hc01föu1-2', 'HC01FÖU1-2'],
] as const;

describe('source record document IDs', () => {
  it.each(SUFFIXED_RECORD_IDS)('canonicalizes record ID %j as %s', (input, canonical) => {
    expect(canonicalRecordId(input)).toBe(canonical);
    expect(canonicalRecordId(canonical)).toBe(canonical);
  });
  it.each([
    'hc01ku1',
    ' HC01FöU9 ',
    'H6190118-1',
    'hc191124-12',
    'SFS 2000:100',
    'sfs-N2026-7',
    'N2026:7',
  ])('reads caller-grammar ID %j exactly as normalizeDocumentId does', (input) => {
    expect(canonicalRecordId(input)).toBe(normalizeDocumentId(input));
  });
  it.each([
    ['two separators', 'H3C120160205ur-fs-u2'],
    ['two underscores', 'GU0L39_5OOQ_1'],
    ['mixed separators', 'GU0L39_5OOQ-1'],
    ['a doubled separator', 'H4A4170517--1'],
    ['a doubled mixed separator', 'GU0L39-_5OOQ'],
    ['a leading separator', '-H4A4170517'],
    ['a leading underscore', '_GU0L39'],
    ['a trailing separator', 'H4A4170517-'],
    ['a trailing underscore', 'GU0L39_'],
    ['a non-ASCII suffix', 'HC01-FöU1'],
    ['a long-s suffix', 'HC01-1ſ'],
    ['a base too short for a document ID', 'HC0-1'],
    ['a base starting with a digit', '4A4170517-1'],
    ['a space before the separator', 'H4A4170517 -1'],
    ['a space after the separator', 'H4A4170517- 1'],
    ['a non-ASCII hyphen', 'H4A4170517‑1'],
    ['an empty value', ''],
  ])('rejects a record ID with %s', (_, input) => {
    expect(canonicalRecordId(input)).toBeUndefined();
  });
  it.each(SUFFIXED_RECORD_IDS)(
    'keeps the caller grammar narrower: normalizeDocumentId still rejects %j',
    (input) => {
      expect(() => normalizeDocumentId(input)).toThrow('Invalid documentId');
    },
  );
  it('is documented in the identifiers topic, in the spelling search returns, with where to read it', () => {
    const explanation =
      REFERENCE_TABLES.identifiers.find((row) => row.code === 'documentId')?.explanation ?? '';
    for (const id of ['H3C120160205ur-fs', 'H4A4170517-1', 'GU0L39_5OOQ']) {
      expect(explanation).toContain(canonicalRecordId(id) ?? `canonical ${id}`);
      expect(() => normalizeDocumentId(id)).toThrow('Invalid documentId');
    }
    expect(explanation).toContain('riksdag_get_document does not accept');
    expect(explanation).toMatch(/statusUrl or sourceUrl/);
  });
});

/** All 62 live pre-1912 historical SFS record IDs across all four published shapes. */
const HISTORICAL_SFS_IDS = [
  // Leading-zero number
  'sfs-1686-0903',
  'sfs-1757-0119',
  'sfs-1810-0403',
  'sfs-1810-0926',
  // Number + space + part
  'sfs-1723-1016 1',
  'sfs-1736-0123 1',
  'sfs-1736-0123 2',
  // Number + page ref
  'sfs-1827-60 s.1007',
  'sfs-1828-79 s.1553',
  'sfs-1829-49 s. 279',
  'sfs-1834-30 s. 3',
  'sfs-1844-50 s.2',
  'sfs-1845-50 s.1',
  'sfs-1848-61 s.2',
  'sfs-1851-55 s.4',
  'sfs-1855-82 s.1',
  'sfs-1860-49 s. 3',
  'sfs-1861-23 s.1',
  'sfs-1861-29 s. 1',
  'sfs-1863-83 s.6',
  'sfs-1864-11 s. 101',
  'sfs-1866-37 s.1',
  'sfs-1867-9 s.7',
  'sfs-1870-10 s. 1',
  'sfs-1870-37 s.1',
  'sfs-1872-55 s.2',
  'sfs-1874-26 s.11',
  'sfs-1880-48 s. 1',
  'sfs-1884-13 s.2',
  'sfs-1885-56 s.1',
  'sfs-1891-35 s.1',
  'sfs-1898-50 s.2',
  'sfs-1898-64 s.10',
  'sfs-1899-12 s.9',
  'sfs-1900-63 s.25',
  'sfs-1902-71 s.1',
  'sfs-1904-12 s.3',
  'sfs-1904-26 s.1',
  'sfs-1904-48 s.1',
  'sfs-1904-48s1',
  'sfs-1904-60 s. 1',
  'sfs-1905-31 s.1',
  'sfs-1906-12 s. 1',
  'sfs-1906-60 s. 1',
  'sfs-1907-15 s.1',
  'sfs-1907-36 s. 22',
  'sfs-1908-128 s.1',
  'sfs-1908-74 s.1',
  'sfs-1909-24 s.1',
  'sfs-1909-53 s. 7',
  'sfs-1910-103 s.1',
  'sfs-1910-30 s.1',
  'sfs-1910-72 s.1',
  'sfs-1911-53 s.1',
  // Supplement (bih.)
  'sfs-1878-bih. 56 s. 1',
  'sfs-1883-bih. 39 s. 1',
  'sfs-1895-bih. 10 s. 1',
  'sfs-1895-bih. 52 s. 1',
  'sfs-1899-bih. 25',
  'sfs-1899-bih. 40 s. 3',
  'sfs-1901-bih. 56 s. 1',
  'sfs-1909-bih. 29 s.1',
] as const;

describe('historical SFS record IDs', () => {
  it('admits all 62 live pre-1912 SFS IDs verbatim and idempotently', () => {
    expect(HISTORICAL_SFS_IDS).toHaveLength(62);
    for (const id of HISTORICAL_SFS_IDS) {
      expect(canonicalRecordId(id), id).toBe(id);
      expect(canonicalRecordId(` ${id.toUpperCase()}\n`), id).toBe(id);
    }
  });
  it('keeps sfs-1904-48s1 and sfs-1904-48 s.1 distinct without normalizing spacing or dots', () => {
    expect(canonicalRecordId('SFS-1904-48S1')).toBe('sfs-1904-48s1');
    expect(canonicalRecordId('SFS-1904-48 S.1')).toBe('sfs-1904-48 s.1');
    expect(canonicalRecordId('sfs-1904-48s1')).not.toBe(canonicalRecordId('sfs-1904-48 s.1'));
  });
  it.each([
    ['N-series leading zero', 'sfs-N2026-07'],
    ['empty tail', 'sfs-1900-'],
    ['bare zero number', 'sfs-1900-0'],
    ['bare zero part base', 'sfs-1900-0 1'],
    ['leading zero part number', 'sfs-1736-0123 01'],
    ['double space after number', 'sfs-1736-0123  1'],
    ['double space in page ref', 'sfs-1904-48  s.1'],
    ['double space after s.', 'sfs-1829-49 s.  279'],
    ['double space in bih.', 'sfs-1901-bih.  56 s. 1'],
    ['double space before s. in bih.', 'sfs-1901-bih. 56  s. 1'],
    ['trailing dot on page ref', 'sfs-1904-48 s.'],
    ['trailing dot on bih.', 'sfs-1899-bih. 25.'],
    ['missing bih. number', 'sfs-1899-bih.'],
    ['missing dot on bih', 'sfs-1899-bih 25'],
    ['leading zero bih. number', 'sfs-1899-bih. 05'],
    ['leading zero bih. page', 'sfs-1901-bih. 56 s. 01'],
    ['leading zero page number', 'sfs-1904-48 s.01'],
    ['path traversal', 'sfs-1900-../secret'],
    ['slash in tail', 'sfs-1900-1/2'],
    ['tab instead of space', 'sfs-1736-0123\t1'],
    ['long-s non-ASCII in page ref', 'sfs-1904-48ſ1'],
    ['non-ASCII letter in tail', 'sfs-1904-48 s.1ö'],
    ['year starting with zero', 'sfs-0900-0119'],
  ])('rejects malformed historical SFS ID with %s (%s)', (_, input) => {
    expect(canonicalRecordId(input)).toBeUndefined();
  });
  it.each([
    'sfs-1757-0119',
    'sfs-1736-0123 1',
    'sfs-1829-49 s. 279',
    'sfs-1904-48s1',
    'sfs-1904-48 s.1',
    'sfs-1899-bih. 25',
    'sfs-1909-bih. 29 s.1',
    'sfs-1901-bih. 56 s. 1',
  ])('keeps caller grammar narrower: normalizeDocumentId still rejects %j', (input) => {
    expect(() => normalizeDocumentId(input)).toThrow('Invalid documentId');
  });
});

/** Least per-call thread CPU time over several batches; a GC pause only ever adds time. */
function leastCpuUs(run: () => void, calls: number): number {
  let least = Number.POSITIVE_INFINITY;
  for (let sample = 0; sample < 3; sample++) {
    const start = process.threadCpuUsage();
    for (let call = 0; call < calls; call++) run();
    const usage = process.threadCpuUsage(start);
    least = Math.min(least, (usage.user + usage.system) / calls);
  }
  return least;
}

/** Upstream-sized `dok_id` shapes against each quantifier the record grammar runs. */
const RECORD_ID_SHAPES: [name: string, make: (size: number) => string][] = [
  ['terminal break', (size) => `${'§1 x'.repeat(Math.ceil(size / 4)).slice(0, size)}\ny`],
  ['interspersed breaks', (size) => '  \r\n'.repeat(Math.ceil(size / 4)).slice(0, size)],
  ['spaces then x', (size) => `${' '.repeat(size)}x`],
  ['base letter run before a non-ASCII suffix', (size) => `H${'a'.repeat(size)}-ö`],
  ['suffix digit run ending non-ASCII', (size) => `H4A4170517-${'1'.repeat(size)}ö`],
  ['separator run', (size) => `HC01${'-'.repeat(size)}1`],
  ['alternating separators', (size) => `HC01${'-1'.repeat(size / 2)}`],
  ['vote-record number run', (size) => `H6190118-${'1'.repeat(size)}x`],
  ['SFS whitespace gap', (size) => `sfs${' '.repeat(size)}x`],
  ['SFS number run', (size) => `sfs-2000-${'1'.repeat(size)}x`],
  ['historical SFS leading-zero run', (size) => `sfs-1757-${'0'.repeat(size)}x`],
  ['historical SFS number run', (size) => `sfs-1904-${'1'.repeat(size)} s.1x`],
  ['historical SFS bih number run', (size) => `sfs-1901-bih. ${'1'.repeat(size)} s. 1x`],
  [
    'historical SFS repeated s. segments',
    (size) => `sfs-1904-48${' s. 1'.repeat(Math.ceil(size / 5)).slice(0, size)}x`,
  ],
];

describe('source record ID CPU growth', () => {
  it.each(RECORD_ID_SHAPES)(
    'keeps canonicalRecordId linear on a %s across a 64x span',
    (shape, make) => {
      const BASE = 5000;
      const parse = (input: string) => () => {
        canonicalRecordId(input);
      };
      const baseInput = make(BASE);
      for (let size = BASE * 2; size <= BASE * 64; size *= 2) {
        const input = make(size);
        const pairs: number[] = [];
        for (let pair = 0; pair < 3; pair++) {
          const baseUs = leastCpuUs(parse(baseInput), 16);
          const sizeUs = leastCpuUs(parse(input), Math.max(1, Math.round((BASE * 16) / size)));
          expect(sizeUs, `${shape} ${size}`).toBeLessThan(50_000);
          pairs.push(sizeUs / Math.max(baseUs, 1));
        }
        expect(Math.min(...pairs), `${shape} ${size}/${BASE}`).toBeLessThan(256);
      }
    },
    0,
  );
});

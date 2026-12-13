/** @fileoverview Synthetic distinct speeches the source lists under one retrieval ID; no live person records. @module tests/services/riksdag/shared-speech-fixtures */
import { doubledXmlResponse, speechRow, speechXml, xmlDetailRecord } from './speech-fixtures.js';

/** The source UUIDs of two distinct speeches listed under one speechId, apart from the duplicate UUIDs. */
export function sharedUuids(number: number) {
  const suffix = `${number.toString(16).padStart(6, '0')}-4b1d-4a2e-9c3f-0e5d1f2a3b4c`;
  return { lowest: `1A${suffix}`, highest: `9F${suffix}` };
}

/**
 * Two different speeches the source lists under one retrieval ID: member `0001`'s speech with the
 * lower source UUID, and member `0002`'s under another heading with the higher. `highestFirst`
 * lists the higher source UUID first.
 */
export function sharedRows(number: number, highestFirst = false) {
  const { lowest, highest } = sharedUuids(number);
  const rows = [
    { ...speechRow(number), anforande_id: lowest },
    {
      ...speechRow(number),
      anforande_id: highest,
      intressent_id: '0002',
      talare: 'Other Speaker',
      parti: 'M',
      avsnittsrubrik: 'Kammaren åtskildes',
    },
  ];
  return highestFirst ? rows.reverse() : rows;
}

/** The doubled XML detail body the source serves for those rows, each record with its own body. */
export function sharedDetail(
  rows: ReturnType<typeof sharedRows>,
  bodies: readonly string[],
): Response {
  return doubledXmlResponse(
    speechXml(rows.map((row, index) => xmlDetailRecord(row, bodies[index]!))),
  );
}

/**
 * Two distinct speeches under one retrieval ID for the same member and party, differing by reply
 * flag: the non-reply (`replik: 'N'`) carries the lower source UUID and the reply (`replik: 'Y'`)
 * carries the higher, so `speechType: 'speech'` (`anftyp=Nej`) lists only the non-reply while the
 * detail route still holds both.
 */
export function sharedReplyRows(number: number, highestFirst = false) {
  const { lowest, highest } = sharedUuids(number);
  const rows = [
    { ...speechRow(number), anforande_id: lowest, replik: 'N' },
    {
      ...speechRow(number),
      anforande_id: highest,
      talare: 'Synthetic Speaker replik',
      avsnittsrubrik: 'Åtgärder för miljön — replik',
      replik: 'Y',
    },
  ];
  return highestFirst ? rows.reverse() : rows;
}

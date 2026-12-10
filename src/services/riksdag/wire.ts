/**
 * @fileoverview Shared sparse-wire normalization and complete-set invariants.
 * @module services/riksdag/wire
 */
import { z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';

/** Empty source strings carry no published value; nonempty text retains its bytes. */
export const optionalWireString = z
  .string()
  .nullish()
  .transform((value) =>
    value === null || value === undefined || value.trim() === '' ? undefined : value,
  );

/** Source counts are decimal strings, never truthiness or numeric coercion. */
export const wireCount = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .refine(Number.isSafeInteger, 'Count exceeds the safe integer range.');

/** Normalizes optional child collections without accepting primitives as rows. */
export function collectionOf<S extends z.ZodType>(schema: S) {
  return z
    .union([z.array(schema), schema, z.null()])
    .optional()
    .transform((value) =>
      value === null || value === undefined ? [] : Array.isArray(value) ? value : [value],
    );
}

/** Classifies deterministic malformed upstream data without exposing its payload. */
export function schemaInvalid(message: string): McpError {
  return new McpError(JsonRpcErrorCode.SerializationError, message, {
    reason: 'upstream_schema_invalid',
    retryable: false,
  });
}

/** Reuses identifier rules at the source boundary without blaming valid caller input. */
export function parseSourceIdentity<T>(value: string, parse: (value: string) => T): T {
  try {
    return parse(value);
  } catch (cause) {
    if (cause instanceof McpError && cause.data?.reason === 'invalid_filter')
      throw new McpError(
        JsonRpcErrorCode.SerializationError,
        'The source supplied a malformed parliamentary identifier.',
        { reason: 'upstream_schema_invalid', retryable: false },
        { cause },
      );
    throw cause;
  }
}

/** Resolves source-relative links and upgrades Riksdagen vote links; links are never fetched. */
export function sourceUrl(value: string, kind?: 'vote'): string {
  let url: URL;
  try {
    url = new URL(value, 'https://data.riksdagen.se');
  } catch {
    throw schemaInvalid('The source supplied a malformed link.');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    throw schemaInvalid('The source supplied an unsupported link protocol.');
  if (url.username || url.password)
    throw schemaInvalid('The source supplied a credential-bearing link.');
  if (kind === 'vote' && url.host === 'data.riksdagen.se') url.protocol = 'https:';
  return url.href;
}

/**
 * Validates the raw rows of a complete candidate response against saturation and its returned-row
 * count. `rowCap` is the most rows the route returns for one list: a larger list arrives cut to
 * exactly `rowCap` rows with a returned count of `rowCap`, so reaching it is saturation.
 */
export function assertCompleteCount(
  rows: readonly unknown[],
  returnedCount: number | undefined,
  rowCap: number,
): void {
  if (rows.length >= rowCap || (returnedCount !== undefined && returnedCount >= rowCap)) {
    throw new McpError(
      JsonRpcErrorCode.ValidationError,
      `The source returns at most ${rowCap.toLocaleString('en-US')} rows for one list, and this selection reached that cap; a narrower selection is required for complete traversal.`,
      { reason: 'candidate_limit_reached' },
    );
  }
  if (returnedCount === undefined || returnedCount !== rows.length)
    throw schemaInvalid(
      'The source returned-row count does not match the complete candidate response.',
    );
}

/** Validates completeness and unique stable identities before filtering or caching. */
export function assertCompleteCandidates<T>(
  rows: T[],
  returnedCount: number | undefined,
  rowCap: number,
  identity: (row: T) => string,
): void {
  assertCompleteCount(rows, returnedCount, rowCap);
  const identities = new Set<string>();
  for (const row of rows) {
    const key = identity(row);
    if (identities.has(key))
      throw schemaInvalid('The source returned duplicate stable row identities.');
    identities.add(key);
  }
}

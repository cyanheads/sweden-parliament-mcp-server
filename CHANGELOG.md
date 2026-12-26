# Changelog

All notable changes to this project. Each entry links to its full per-version file in [changelog/](changelog/).

## [0.2.5](changelog/0.2.x/0.2.5.md) — 2026-12-26

Vote mode errors identify the conflicting fields, and vote and speech mode errors tell callers how to correct them.

## [0.2.4](changelog/0.2.x/0.2.4.md) — 2026-12-13

Admit pre-1912 SFS IDs, surface SFS repeal status, fix speech sourceSpeechId matching and narrowed follow-ups, reject additional familyNamePrefix wildcards and stripped characters, and update vote join guidance.

## [0.2.3](changelog/0.2.x/0.2.3.md) — 2026-12-10

Speech searches reuse prepared results, and vote and member records follow consistent identifiers and service classifications.

## [0.2.2](changelog/0.2.x/0.2.2.md) — 2026-11-28

Party filters accept ten historical codes and lowercase party codes are canonicalized, speeches that share one speechId no longer fail a session, record IDs with a hyphen or underscore suffix no longer fail document search pages, and document search gains a ministry filter.

## [0.2.1](changelog/0.2.x/0.2.1.md) — 2026-11-23 · 🛡️ Security

riksdag_search_members gains committee rosters and a family-name prefix, report-mode votes carry chamberStatus and decisionDate, page ceilings rise to 200 documents and 100 speeches, and searches no longer fail on duplicated speeches or mixed document rows.

## [0.2.0](changelog/0.2.x/0.2.0.md) — 2026-11-15 · ⚠️ Breaking

Pages end at the caller's limit, tools/list is lighter, identifier and date inputs validate at the schema, and the server publishes a sweden-parliament-guide skill. Response-fitting `truncated` fields and member-vote `date` are removed.

## [0.1.2](changelog/0.1.x/0.1.2.md) — 2026-10-25

Parliamentary discovery and complete vote records.

## [0.1.1](changelog/0.1.x/0.1.1.md) — 2026-10-25

Swedish parliamentary records and votes through seven read-only tools.

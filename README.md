<div align="center">
  <h1>@cyanheads/sweden-parliament-mcp-server</h1>
  <p><b>Search Swedish parliamentary documents, speeches, votes, members, and statutes via MCP. STDIO or Streamable HTTP.</b>
  <div>7 Tools</div>
  </p>
</div>

<div align="center">

[![Version](https://img.shields.io/badge/Version-0.2.3-blue.svg?style=flat-square)](./CHANGELOG.md) [![License](https://img.shields.io/badge/License-Apache%202.0-orange.svg?style=flat-square)](./LICENSE) [![Docker](https://img.shields.io/badge/Docker-ghcr.io-2496ED?style=flat-square&logo=docker&logoColor=white)](https://github.com/users/cyanheads/packages/container/package/sweden-parliament-mcp-server) [![MCP SDK](https://img.shields.io/badge/MCP%20SDK-^2.4.0-green.svg?style=flat-square)](https://modelcontextprotocol.io/) [![npm](https://img.shields.io/npm/v/@cyanheads/sweden-parliament-mcp-server?style=flat-square&logo=npm&logoColor=white)](https://www.npmjs.com/package/@cyanheads/sweden-parliament-mcp-server) [![TypeScript](https://img.shields.io/badge/TypeScript-^7.0.2-3178C6.svg?style=flat-square)](https://www.typescriptlang.org/) [![Bun](https://img.shields.io/badge/Bun-v1.4.4-blueviolet.svg?style=flat-square)](https://bun.sh/)

</div>

<div align="center">

[![Install in Claude Desktop](https://img.shields.io/badge/Install_in-Claude_Desktop-D97757?style=for-the-badge&logo=anthropic&logoColor=white)](https://github.com/cyanheads/sweden-parliament-mcp-server/releases/latest/download/sweden-parliament-mcp-server.mcpb) [![Install in Codex](https://img.shields.io/badge/Install_in-Codex-000000?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyByb2xlPSJpbWciIHZpZXdCb3g9IjAgMCAyNCAyNCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48dGl0bGU%2BT3BlbkFJPC90aXRsZT48cGF0aCBmaWxsPSJ3aGl0ZSIgZD0iTTIyLjI4MTkgOS44MjExYTUuOTg0NyA1Ljk4NDcgMCAwIDAtLjUxNTctNC45MTA4IDYuMDQ2MiA2LjA0NjIgMCAwIDAtNi41MDk4LTIuOUE2LjA2NTEgNi4wNjUxIDAgMCAwIDQuOTgwNyA0LjE4MThhNS45ODQ3IDUuOTg0NyAwIDAgMC0zLjk5NzcgMi45IDYuMDQ2MiA2LjA0NjIgMCAwIDAgLjc0MjcgNy4wOTY2IDUuOTggNS45OCAwIDAgMCAuNTExIDQuOTEwNyA2LjA1MSA2LjA1MSAwIDAgMCA2LjUxNDYgMi45MDAxQTUuOTg0NyA1Ljk4NDcgMCAwIDAgMTMuMjU5OSAyNGE2LjA1NTcgNi4wNTU3IDAgMCAwIDUuNzcxOC00LjIwNTggNS45ODk0IDUuOTg5NCAwIDAgMCAzLjk5NzctMi45MDAxIDYuMDU1NyA2LjA1NTcgMCAwIDAtLjc0NzUtNy4wNzI5em0tOS4wMjIgMTIuNjA4MWE0LjQ3NTUgNC40NzU1IDAgMCAxLTIuODc2NC0xLjA0MDhsLjE0MTktLjA4MDQgNC43NzgzLTIuNzU4MmEuNzk0OC43OTQ4IDAgMCAwIC4zOTI3LS42ODEzdi02LjczNjlsMi4wMiAxLjE2ODZhLjA3MS4wNzEgMCAwIDEgLjAzOC4wNTJ2NS41ODI2YTQuNTA0IDQuNTA0IDAgMCAxLTQuNDk0NSA0LjQ5NDR6bS05LjY2MDctNC4xMjU0YTQuNDcwOCA0LjQ3MDggMCAwIDEtLjUzNDYtMy4wMTM3bC4xNDIuMDg1MiA0Ljc4MyAyLjc1ODJhLjc3MTIuNzcxMiAwIDAgMCAuNzgwNiAwbDUuODQyOC0zLjM2ODV2Mi4zMzI0YS4wODA0LjA4MDQgMCAwIDEtLjAzMzIuMDYxNUw5Ljc0IDE5Ljk1MDJhNC40OTkyIDQuNDk5MiAwIDAgMS02LjE0MDgtMS42NDY0ek0yLjM0MDggNy44OTU2YTQuNDg1IDQuNDg1IDAgMCAxIDIuMzY1NS0xLjk3MjhWMTEuNmEuNzY2NC43NjY0IDAgMCAwIC4zODc5LjY3NjVsNS44MTQ0IDMuMzU0My0yLjAyMDEgMS4xNjg1YS4wNzU3LjA3NTcgMCAwIDEtLjA3MSAwbC00LjgzMDMtMi43ODY1QTQuNTA0IDQuNTA0IDAgMCAxIDIuMzQwOCA3Ljg3MnptMTYuNTk2MyAzLjg1NThMMTMuMTAzOCA4LjM2NCAxNS4xMTkyIDcuMmEuMDc1Ny4wNzU3IDAgMCAxIC4wNzEgMGw0LjgzMDMgMi43OTEzYTQuNDk0NCA0LjQ5NDQgMCAwIDEtLjY3NjUgOC4xMDQydi01LjY3NzJhLjc5Ljc5IDAgMCAwLS40MDctLjY2N3ptMi4wMTA3LTMuMDIzMWwtLjE0Mi0uMDg1Mi00Ljc3MzUtMi43ODE4YS43NzU5Ljc3NTkgMCAwIDAtLjc4NTQgMEw5LjQwOSA5LjIyOTdWNi44OTc0YS4wNjYyLjA2NjIgMCAwIDEgLjAyODQtLjA2MTVsNC44MzAzLTIuNzg2NmE0LjQ5OTIgNC40OTkyIDAgMCAxIDYuNjgwMiA0LjY2ek04LjMwNjUgMTIuODYzbC0yLjAyLTEuMTYzOGEuMDgwNC4wODA0IDAgMCAxLS4wMzgtLjA1NjdWNi4wNzQyYTQuNDk5MiA0LjQ5OTIgMCAwIDEgNy4zNzU3LTMuNDUzN2wtLjE0Mi4wODA1TDguNzA0IDUuNDU5YS43OTQ4Ljc5NDggMCAwIDAtLjM5MjcuNjgxM3ptMS4wOTc2LTIuMzY1NGwyLjYwMi0xLjQ5OTggMi42MDY5IDEuNDk5OHYyLjk5OTRsLTIuNTk3NCAxLjQ5OTctMi42MDY3LTEuNDk5N1oiLz48L3N2Zz4%3D)](https://developers.openai.com/codex/mcp) [![Install in GitHub Copilot](https://img.shields.io/badge/Install_in-GitHub_Copilot-000000?style=for-the-badge&logo=githubcopilot&logoColor=white)](https://vscode.dev/redirect?url=vscode:mcp/install?%7B%22name%22%3A%22sweden-parliament-mcp-server%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40cyanheads%2Fsweden-parliament-mcp-server%22%5D%7D)

[![Framework](https://img.shields.io/badge/Built%20on-@cyanheads/mcp--ts--core-67E8F9?style=flat-square)](https://www.npmjs.com/package/@cyanheads/mcp-ts-core)

</div>

<div align="center">

**Public Hosted Server:** [https://sweden-parliament.caseyjhand.com/mcp](https://sweden-parliament.caseyjhand.com/mcp)

</div>

---

## Overview

Swedish parliamentary records from [Riksdagen Open Data](https://www.riksdagen.se/sv/dokument-och-lagar/riksdagens-oppna-data/). Find proposals and committee reports, follow published decisions and main votes, read speeches, explore member assignments, and retrieve consolidated SFS statutes. Runs as a stdio process, a local Streamable HTTP server, or the public hosted endpoint above; no API key required.

Source: The Swedish Parliament. This independent service is not operated or endorsed by Sveriges riksdag. Swedish titles, labels, decisions, and text retain their source wording; English labels appear only where the source supplies them.

### Tools

| Tool | Description |
|:---|:---|
| `riksdag_list_reference` | Browse official document types, committees, parties, constituencies, sessions, and identifier and coverage guidance |
| `riksdag_search_documents` | Search parliamentary documents and consolidated SFS statutes by words, type, session, committee, ministry, party, member, or dates |
| `riksdag_get_document` | Read publication metadata, decisions, reservations, activities, links, and paginated text |
| `riksdag_search_speeches` | Find speeches within a session by debate heading, member, party, or related document; retrieve full text through get mode |
| `riksdag_get_votes` | Read report decisions, party main-vote totals, individual ballots for a point, or one member's session main votes, optionally narrowed to a report or point |
| `riksdag_search_members` | Find register entries by name, family-name prefix, party, committee, constituency, and source service classification; a committee returns its current holders |
| `riksdag_get_member` | Read an exact member IID and its published assignment history |

## Capability reference

### `riksdag_list_reference` <sub>tool</sub>

- `topic`: `document_types`, `committees`, `parties`, `constituencies`, `speech_types`, `sessions`, `identifiers`, or `coverage`
- Dated offline snapshot (`referenceVerifiedAt`) with Swedish labels and source-supplied English labels; the session catalog can lag current sessions, and newer well-formed sessions are still accepted
- Sessions accept `YYYY/YY`, consecutive `YYYY/YYYY`, or a historical calendar year; `1999/00` retains the published `1999/2000` form
- `offset` pagination; `limit` defaults to 20, clamped to 100, with `totalCount` and `nextCall`

---

### `riksdag_search_documents` <sub>tool</sub>

- Optional `query`, `documentType`, `session`, `committee`, `ministry`, `party`, `memberId`, `dateFrom`, and `dateTo`; dates use `YYYY-MM-DD`, and codes or exact reference labels are accepted, and a committee code typed without its Swedish letter resolves (`fou` is `FöU`). `ministry` takes the publishing ministry exactly as a returned `prop`, `dir` or `komm` row gives it in `committee` (passed through, matched whole and ignoring case, no rows otherwise); it cannot contain `*`, `?` or a comma and cannot be combined with `committee`. `party` accepts the historical codes `riksdag_list_reference` lists, but `FP` and `KDS` are sent as `L` and `KD`, where the source files those parties' documents, with a notice. `memberId` selects source-linked participants, without inferring authorship
- `sort` is `relevance` for a nonblank query and `date` otherwise; either can be selected explicitly. Source subtitles include available author and SFS consolidation labels
- Remote `page` starts at 1; `pageSize` defaults to 10 and is clamped to 200. A call returns the whole fetched remote page and `nextCall` advances `page`; each record appears once: member-profile, web-page and empty-ID calendar rows (such as cancelled entries) the source mixes into results are skipped, calendar rows for single event occurrences are listed under their event's record ID, and calendar rows repeating a record are merged into it, each with a notice that counts them, and `offset` indexes the records returned; the `offset` and `revision` inputs still resolve within a page, and a changed page fails with `revision_changed`
- The source serves the first 10,000 rows of a search. The page that reaches row 10,000 ends the continuation with a notice to narrow by `session`, `documentType`, or dates when more rows match, and a page starting after row 10,000 returns empty without a request, with a notice that page 1 shows how many rows match
- Use `documentType: "sfs"` for consolidated statutes, including N-series numbers; search also lists pre-1912 historical SFS record IDs (leading-zero numbers, part numbers, page references, and `bih.` supplements), which `riksdag_get_document` does not accept yet (read via their percent-encoded `statusUrl` or `sourceUrl`; some 21-char `bih.` supplement IDs return 404 upstream), and parses `sokdata.statusrad` for optional `repealed` and `repealedAt` with zero extra upstream requests (`repealed: true` only when effective on or before the UTC retrieval date or undated; absence does not establish in-force status). `sfst` and `Svensk författningssamling` reach the same records. Use `documentType: "votering"` for vote records and narrow slow full-text searches with `session` or `documentType`

---

### `riksdag_get_document` <sub>tool</sub>

- Required `documentId` from search (except record IDs a search notice flags as unaccepted — `-`/`_` suffixed IDs and pre-1912 historical SFS record IDs — which are read from their percent-encoded `statusUrl` or `sourceUrl`; some 21-char `bih.` supplement IDs return 404 upstream), an SFS identifier (`1974:152`, `SFS 1974:152`, `sfs-1974-152`; N-series numbers such as `N2026:7` resolve to `sfs-N2026-7`), or a vote-record ID (`H6190118-1`) from a member's vote row; misses return `found: false`. Ordinary IDs come back uppercase. Omit `sections` for metadata, the outline, and the first text page, or select from `metadata`, `decisions`, `reservations`, `activities`, `properties`, `attachments`, `references`, `stakeholders`, `text`, `source_html`; `[]` returns the outline only
- Text and HTML page by Unicode code point (`textOffset` / `textLength`, `htmlOffset` / `htmlLength`), 8,000 by default; explicit lengths are honored. Array sections use `sectionOffset` / `sectionLimit` (default 20, clamped to 100); `truncated` is true when any selected section has more entries. Follow `nextTextCall`, `nextHtmlCall`, or `sectionPages[].nextCall` with `revision`; a changed record fails with `revision_changed`
- For a committee report (`bet`) or interpellation (`ip`) with a session, `relatedSpeechesCall` is a ready `riksdag_search_speeches` call for the speeches the source links to that document, whatever `sections` selects. It can return none, and a debate resumed later in the protocol can carry the link on its first segment only
- Decisions and notice properties expose readable Markdown alongside original HTML. Published summary tables retain every table and its totals; stakeholders retain source names, parties, roles, order, and available numeric member IDs
- SFS text is the published consolidation (`versionKind: "consolidated"`) and can include future-effective provisions; it is not an as-enacted or point-in-time version. SFS metadata exposes optional `repealed`, `repealedAt`, and `repealedBy` parsed from `dokuppgift` `upphavd`/`upphnr` with zero extra upstream requests, and emits effective, scheduled, or neutral repeal notices beside the consolidation notice on every section selection (including text continuations): `repealed: true` is set only when repeal is effective on or before the UTC retrieval date, future `repealedAt` omits `repealed`, and absent repeal fields do not establish that a statute is in force. Attachments are returned as links, never downloaded

---

### `riksdag_search_speeches` <sub>tool</sub>

- `mode: "search"` (default) requires `session`; optional `memberId`, `party` (historical codes such as `FP`, `KDS` and `NYD` are accepted; rows keep the code of their time, and a notice names the other code of a rename: Folkpartiet `FP` becomes Liberalerna `L` in 2015/16, `KDS` becomes `KD` from 1996/97), `speechType: "all" | "speech"` (`speech` excludes replies), `headingContains`, which matches all tokens in headings and subheadings, never body text, and `relatedDocumentId`, a report or interpellation document ID that keeps the speeches the source links to it (any element of a joint debate's list). Riksdagen links a speech to its debate's document only on the segment where the debate starts, so a debate interrupted and resumed later can return just its first segment; check `headingContains` with the report title for the rest. `limit` defaults to 5 (max 100); `textCount` defaults to 1 (max 5, `0` for metadata only), and each hydrated speech returns a full default text page
- The source publishes some speeches twice under one `speechId`, identical apart from its UUID; search lists each once, keeps the lowest `sourceSpeechId`, and says so in a notice. Distinct speeches that share a `speechId` are separate items ordered by `sourceSpeechId`, named in a notice. A presiding title stays in `speaker` and is omitted from `party` when the source puts it there. Hydrated items keep their list-row metadata, and get mode reads a speech the source serves as two concatenated XML records as one record
- `mode: "get"` reads one `speechId` copied from a search item (the retrieval ID, never the source UUID); when several speeches share it, the item's `sourceSpeechId` selects one beside it (matched case-insensitively while preserving source spelling in outputs and `nextTextCall`), and without it the call fails `ambiguous_speech_id` and lists the values. Upstream-narrowed searches (`memberId`, `party`, `speechType: "speech"`) also carry `sourceSpeechId` in `nextTextCall` on deferred (`not_requested`) and transiently `failed` rows when present (zero extra requests), while unfiltered/local-filter-only searches and single-record hydrated items keep it omitted. It pages the body with `textOffset` / `textLength` and `nextTextCall`. Default text pages are 8,000 code points; explicit lengths are honored
- `textState` is `included`, `not_requested`, `unavailable`, or `failed`, with recovery details on transient failures; retain `revision` on continuations
- A missing detail, including an exact zero-byte HTTP 200 source response, returns `found: false` in get mode or `textState: "unavailable"` during search hydration

---

### `riksdag_get_votes` <sub>tool</sub>

- Required `mode` and `session`. `mode: "report"` takes `report` (`FiU20` or `2024/25:FiU20`) or a report `documentId`, plus one `point` or `pointOffset` / `pointLimit` (default 5, max 10); a `documentId` that names a non-report, another session's report, or a report other than `report` fails with `invalid_filter`. `mode: "member"` takes `memberId`, optional `party` (a notice names the other code of the `FP`/`L` rename), `report`, and `point` (only with `report`), and `offset` / `limit` (default 20, max 500). Report and point narrow the member's rows locally with no extra upstream request, and a match-free filter succeeds with a notice
- Report mode also returns `chamberStatus` (the published `Beslutat`) and `decisionDate` when the source publishes them. A notice identifies a scheduled chamber decision and gives its date when available. If the source publishes zero decision points, follow the report’s activities and text. Published decisions and ballots retain uppercase `voteId` values, but `decision.voteId` can name only one of a point's two roll calls: join a decision to its ballots by `(session, report, point)` and group by `avser` while keeping each `voteId`. A committee prefix typed without its Swedish letter resolves in `report` (`fou17` is `FöU17`)
- Member rows come in source-record timestamp order (`systemDate` ascending, then report, point, avser, `voteId`), not vote-date order; the source publishes no vote date in bulk, so rows carry none. Reports return as published (`FöU1`) and document IDs uppercase; matching ignores case
- Report points carry the authoritative decision and party aggregates separated by source `avser`; `rollCallState` is `available`, `acclamation`, `not_published`, or `unknown`, and acclamation requires explicit decision evidence, never just empty vote rows. Incomplete groups retain unknown counts and observed labels; extra vote labels land in `otherVotes`
- With an explicit report `point`, `ballots: true` adds individual `votes` and independent `ballotPage` pagination using `offset` / `limit`. Follow `ballotPage.nextCall` with both `revision` and `ballotRevision`; report-point counts keep their existing meaning
- Published main votes only, not every ballot round; follow `nextCall` with `revision` for remaining points or rows

---

### `riksdag_search_members` <sub>tool</sub>

- `register: "service"` (default) searches current members plus recent former members, substitutes, and ministers; `register: "all"` includes earlier records. A cold all-register request without `committee` or `familyNamePrefix` is substantially larger and can reach the normal timeout
- Optional `nameContains` matches all tokens as substrings, ignoring case and diacritics. `familyNamePrefix` is matched by the source in either register against the start of the sort name (`Family,Given`, so von Sydow sorts as Sydow), ignoring case but not accents (`Åkesson`, not `akesson`), with V and W treated alike; the handler rejects `%`, `_`, `*`, `[`, `]`, `"`, `;`, `<`, `>`, or a comma with `invalid_filter` (SQL LIKE wildcards/character classes, given-name separator, and upstream-stripped characters; apostrophes remain allowed). `party`, `committee`, and `constituency` accept codes or exact labels. The register keeps each person's latest party code, so an all-register `party` search with `FP` or `L`, or a service-register search with `FP`, carries a notice naming the other code of the rename. `sitting: "all" | "serving" | "not_serving"` (default `all`) filters source service labels, including serving substitutes. Members on leave, resigned members and deceased members fall under `not_serving`. Service classification describes the published label and cannot establish elected membership
- `committee` lists that committee's current holders in either register, each with `committeeAssignments`: the assignments in that committee whose interval contains the source time, in source order, with a date-only end counting through that day. Source-reported hits count assignments, so they can exceed the returned member records; a notice discloses the difference and any member whose assignment is not current. The roster covers current holders only; use `riksdag_get_member` for assignment history
- `offset` pagination; `limit` defaults to 20, clamped to 100. Returns actual `candidateCount`, filtered `totalCount`, `sourceReportedCount`, `revision`, and `nextCall`. Source-reported hits can differ from returned all-register records; a notice discloses this, and neither count is an independent historical census
- `memberId` keeps leading zeros. Entries without an IID return `detailAvailable: false`; their `sourceRecordId` is a different identifier and can't be passed to `riksdag_get_member`

---

### `riksdag_get_member` <sub>tool</sub>

- Required numeric-string `memberId`, leading zeros included; copy it from a member search result with `detailAvailable: true`. Misses return `found: false` with guidance
- Register metadata and assignments in source order; `assignmentOffset` / `assignmentLimit` default to 0 / 20 (max 100), with `assignmentTotal`, `nextCall`, and `revision`
- Assignment dates keep source precision and don't establish historical sitting status; contact details and photographs are excluded

## Features

Built on [`@cyanheads/mcp-ts-core`](https://github.com/cyanheads/mcp-ts-core): stdio and Streamable HTTP transports, pluggable auth (`none` / `jwt` / `oauth`), swappable storage (`in-memory`, `filesystem`, `Supabase`, `Cloudflare KV/R2/D1`), structured logging with optional OpenTelemetry tracing.

Riksdag-specific:

- Keyless access to official document, speech, vote, and member endpoints, plus dated official reference tables
- Document text as canonical Markdown or SFS source text, with separately selectable original HTML
- Shared upstream concurrency, bounded public-response caching (Markdown conversions are memoized beside the cached status response they derive from), and one 55-second deadline across queueing, retries, and text hydration
- Historical coverage varies by record type; speeches start in 1993/94 and main votes in 2002/03; the source returns no vote rows for earlier sessions

Agent-friendly output:

- Source attribution, retrieval time, effective filters, and source warnings on both `content[]` and `structuredContent`
- Complete continuation calls for rows, sections, and text, with revision checks on local continuations; a changing remote document search is not a frozen snapshot
- Page size is the caller's `limit` (up to each tool's documented maximum, clamped with a notice); the server applies no response-size budget, and an oversized row returns whole
- Explicit misses, unavailable text, unknown counts, and source service classifications; candidate saturation fails as `candidate_limit_reached` instead of returning an incomplete traversal
- Identifier, session, and date inputs advertise JSON Schema patterns that admit raw untrimmed values; a malformed value fails at the schema with a message naming the field

## Agent skill

The server publishes one skill, `sweden-parliament-guide` (`skills/sweden-parliament-guide/SKILL.md`), covering identifier chains and gates across the `riksdag_*` tools. MCP clients read it as `skill://sweden-parliament-guide/SKILL.md` from `resources/list`; it also ships in the npm package, the Docker image, plugin installs, and the `.mcpb` bundle.

## Getting started

Connect to the hosted instance, no install:

```sh
claude mcp add --transport http sweden-parliament-mcp-server https://sweden-parliament.caseyjhand.com/mcp
```

Or run it locally:

```sh
claude mcp add sweden-parliament-mcp-server -- npx -y @cyanheads/sweden-parliament-mcp-server
```

For other MCP clients, add this to your configuration:

```json
{
  "mcpServers": {
    "sweden-parliament-mcp-server": {
      "command": "npx",
      "args": ["-y", "@cyanheads/sweden-parliament-mcp-server"]
    }
  }
}
```

Riksdagen Open Data requires no API key or account. For Docker or a source build, see [Running the server](#running-the-server).

## Configuration

| Variable | Description | Default |
|:---|:---|:---|
| `MCP_TRANSPORT_TYPE` | Transport: `stdio` or `http`. | `stdio` |
| `MCP_HTTP_PORT` | HTTP server port. | `3010` |
| `MCP_SESSION_MODE` | HTTP session mode: `stateless`, `stateful`, or `auto`. | `stateless` |
| `MCP_AUTH_MODE` | Authentication: `none`, `jwt`, or `oauth`. | `none` |
| `MCP_LOG_LEVEL` | Log level (`debug`, `info`, `warning`, `error`, etc.). | `info` |
| `LOGS_DIR` | Directory for log files (Node.js only). | `<app-root>/logs` |
| `STORAGE_PROVIDER_TYPE` | Storage backend: `in-memory`, `filesystem`, `supabase`, `cloudflare-kv/r2/d1`. | `in-memory` |
| `OTEL_ENABLED` | Enable [OpenTelemetry](https://github.com/cyanheads/mcp-ts-core/tree/main/docs/telemetry). | `false` |
| `MCP_USAGE_REPORTING` | Set to `true` to share a daily summary of tool-call counts, failure types, and latency. Respects `DO_NOT_TRACK`. See [Usage reports](#usage-reports). | unset (off) |

See [`.env.example`](./.env.example) for every server setting and the common framework overrides.

### Usage reports

Usage reports are **off by default**. Set `MCP_USAGE_REPORTING=true` to opt in. A nonblank `DO_NOT_TRACK` value other than `0`, `false`, `no`, or `off` keeps reporting disabled.

When enabled, the server sends tool-call counts, failure types, latency buckets, server and runtime versions, OS, and CPU architecture to `https://telemetry.cyanheads.com/v1/reports` once a day and at shutdown. Reports identify each installation by a keyed hash of a random ID and exclude argument values, results, error messages, environment values, and hostnames. Set `MCP_USAGE_REPORTING_ENDPOINT` to use your own receiver. [Full report format](https://github.com/cyanheads/mcp-ts-core/blob/main/framework-skills/api-telemetry/SKILL.md#usage-reports).

## Running the server

### Local development

Requires [Bun v1.4.4](https://bun.sh/) or higher (or Node.js v24+).

```sh
git clone https://github.com/cyanheads/sweden-parliament-mcp-server.git
cd sweden-parliament-mcp-server && bun install
cp .env.example .env
```

The environment file is optional; edit it for transport, authentication, or logging overrides.

- **Build and run the production version**:

  ```sh
  # One-time build
  bun run rebuild

  # Run the built server
  bun run start:http
  # or
  bun run start:stdio
  ```

- **Run checks and tests**:
  ```sh
  bun run devcheck  # Lints, formats, type-checks, and more
  bun run test      # Runs the test suite
  ```

### Docker

```sh
docker run --rm -p 3010:3010 ghcr.io/cyanheads/sweden-parliament-mcp-server:latest
```

The image uses stateless HTTP and writes logs to `/var/log/sweden-parliament-mcp-server`. For stdio, use `docker run -i --rm -e MCP_TRANSPORT_TYPE=stdio ghcr.io/cyanheads/sweden-parliament-mcp-server:latest` as the client launch command. Build locally with `docker build -t sweden-parliament-mcp-server .`; add `--build-arg OTEL_ENABLED=false` to omit the optional OpenTelemetry dependencies.

## Project structure

| Directory | Purpose |
|:---|:---|
| `src/index.ts` | Registers seven tools, initializes the service, and selects stateless HTTP sessions. |
| `src/mcp-server/tools/definitions` | Seven read-only tool definitions; no resources or prompts of its own. |
| `skills/` | The published `sweden-parliament-guide` skill. |
| `src/services/riksdag` | Riksdagen endpoint parsing, reference tables, transport, cache, text conversion, and continuation. |
| `tests/` | Unit and integration tests, mirroring the `src/` structure. |

See [`docs/tree.md`](./docs/tree.md) for the full file tree.

## Development guide

See [`CLAUDE.md`](./CLAUDE.md) for development guidelines and architectural rules. The short version:

- Handlers throw, framework catches — no `try/catch` in tool logic
- Use `ctx.log` for logging, `ctx.state` for storage
- Register new tools and resources in the `createApp()` arrays in `src/index.ts`
- Wrap external API calls: validate raw → normalize to domain type → return output schema; never fabricate missing fields

## Contributing

Issues are welcome. Run checks and tests before submitting:

```sh
bun run devcheck
bun run test
```

## License

Apache-2.0 — see [LICENSE](LICENSE) for details.

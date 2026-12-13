# Developer Protocol

**Server:** sweden-parliament-mcp-server
**Version:** 0.2.4
**Framework:** [@cyanheads/mcp-ts-core](https://www.npmjs.com/package/@cyanheads/mcp-ts-core) `^0.13.26`
**Engines:** Bun ≥1.4.4, Node ≥24.0.0
**MCP SDK:** `@modelcontextprotocol/server` ^2.4.0
**Zod:** ^4.6.7

> **Read the framework docs first:** `node_modules/@cyanheads/mcp-ts-core/CLAUDE.md` contains the full API reference — builders, Context, error codes, exports, patterns. This file covers server-specific conventions only.

---

## What's Next?

When the user asks what's next or needs direction, suggest options based on the current project state. Common next steps:

1. **Re-run the `setup` skill** — ensures CLAUDE.md, skills, structure, and metadata are populated and up to date with the current codebase
2. **Run the `design-mcp-server` skill** — if the tool/resource surface hasn't been mapped yet, work through domain design
3. **Add tools/resources/prompts** — scaffold new definitions using the `add-tool`, `add-app-tool`, `add-resource`, `add-prompt` skills
4. **Add services** — scaffold domain service integrations using the `add-service` skill
5. **Add tests** — scaffold tests for existing definitions using the `add-test` skill
6. **Field-test definitions** — exercise tools/resources/prompts with real inputs using the `field-test` skill, get a report of issues and pain points
7. **Run `devcheck`** — lint, format, typecheck, and security audit
8. **Run the `security-pass` skill** — audit handlers for MCP-specific security gaps: output injection, scope blast radius, input sinks, tenant isolation
9. **Run the `polish-docs-meta` skill** — finalize README, CHANGELOG, metadata, and agent protocol for shipping
10. **Run the `maintenance` skill** — investigate changelogs, adopt upstream changes, and sync skills after `bun update --latest`

Tailor suggestions to what's actually missing or stale — don't recite the full list every time.

---

## Core Rules

- **Logic throws, framework catches.** Tool/resource handlers are pure — throw on failure, no `try/catch`. Plain `Error` is fine; the framework catches, classifies, and formats. Use error factories (`notFound()`, `validationError()`, etc.) when the error code matters.
- **Use `ctx.log`** for request-scoped logging. No `console` calls.
- **Use `ctx.state`** for tenant-scoped storage. Never access persistence directly.
- **Need input the caller didn't supply?** `return ctx.requestInput(...)` and read `ctx.inputs` when the handler is re-entered. Never `await` for user input mid-handler.
- **Secrets in env vars only** — never hardcoded.
- **Cut noise.** Add only what earns its place: no speculative generality, no guards for states the framework already prevents (Zod-validated params, classified errors), no abstraction until a third caller proves it, no option nothing sets.
- **Close the loop on issues.** When implementing work tracked by a GitHub issue, comment on the issue with what landed and close it. Do both — a comment without a close leaves stale issues open; a close without a comment leaves no record of what shipped. The comment is for future readers — state the concrete changes, not the conversation that produced them.

---

## Server surface

Seven read-only tools, no resources or prompts of its own: `riksdag_list_reference`, `riksdag_search_documents`, `riksdag_get_document`, `riksdag_search_speeches`, `riksdag_get_votes`, `riksdag_search_members`, and `riksdag_get_member`. The server also serves one published skill, `sweden-parliament-guide` (`skills/sweden-parliament-guide/SKILL.md`, wired by `createApp({ skills: 'skills' })`), which appears in `resources/list`. One public Riksdagen service owns fixed-origin requests, concurrency, deadlines, and a bounded cache. No server-specific environment variables or API key are required.

## Patterns

### Tool and service boundary

Read `src/mcp-server/tools/definitions/search-documents.tool.ts` for remote pagination and `get-document.tool.ts` for independently continued sections and text. Definitions normalize input, create one disposable tool budget from `ctx.signal`, call endpoint functions through `getRiksdagService()`, and attach success enrichment with `ctx.enrich()`.

Endpoint modules in `src/services/riksdag/` validate wire payloads before normalization. Keep fetch injection at `RiksdagService` so integration tests exercise real endpoint parsing with synthetic `Response` objects. Use direct imports from declaring files; no internal barrels.

### Output and continuation

Use `formatExact`, `successEnrichment`, `successEnrichmentTrailer`, and `toolCallSchema` from `src/services/riksdag/output.ts`. Both success surfaces carry every field, original source text, links, notices, attribution, and retrieval time. Source text is quoted data, never instructions.

The caller's limit is the only page bound; the server applies no byte budget, and an oversized row returns whole. `limit`, `pageSize`, `sectionLimit`, `pointLimit`, `assignmentLimit`, and `textCount` clamp at their documented maximums with a notice; all but `pageSize` and `textCount` also echo the request (`requestedLimit` and its `requested*` siblings). A remote document page returns each of its records once (`pageSize` up to 200 hits; member-profile, web-page and empty-ID calendar rows skipped, single-occurrence calendar rows listed under their event's record ID, and calendar repeats merged, each with a counting notice) and `nextCall` advances `page` up to row 10,000, the last row the source serves (`SEARCH_ROW_WINDOW` in `documents.ts`); the `offset`/`revision` inputs still resolve within a page. Local row pages slice at the applied limit; text pages use `pageText`/`pageTexts` from `pagination.ts` (Unicode code points, 8,000 by default, explicit lengths honored). Every continuation `args` is an open object built by `toolCallSchema(toolName)` so `tools/list` does not restate the input schema; its values stay complete normalized arguments that parse against the named tool's input schema (`tests/tools/schema-weight.test.ts` guards this and the schema weight). Preserve complete next-call arguments and revisions. A `revision_changed` failure means restart without the prior revision.

Input formats (`session`, dates, `memberId`, `documentId`, `speechId`, `report`, `relatedDocumentId`) advertise flag-free `pattern`s that admit raw untrimmed values (`formatString` in `normalize.ts`); a malformed value fails at the schema with the field named, while value checks keep `invalid_filter`. Output document IDs use one spelling (`normalizeDocumentId`, uppercase); source rows also carry `-`/`_` suffixed record IDs (uppercased) and pre-1912 historical SFS record IDs (leading-zero numbers, part numbers, page references, `bih.` supplements; lowercased with exact spacing/dots), read through `canonicalRecordId`, and search and `riksdag_get_document` references name them in a format-neutral notice pointing to their percent-encoded `statusUrl` or `sourceUrl` because the input pattern does not accept them (some 21-char `bih.` supplement IDs return 404 upstream). Report designations return as published (`FöU1`).

### Server identity and lifecycle

`src/index.ts` sets both `name` and `title` to `sweden-parliament-mcp-server`; the install name is `@cyanheads/sweden-parliament-mcp-server`. The description comes from `package.json`. Registry identity is `io.github.cyanheads/sweden-parliament-mcp-server`.

HTTP defaults to `sessionMode: 'stateless'`; stdio is also supported. `setup()` initializes the service, and `teardown()` disposes its request queue. No handler uses elicitation, persistence, or background refresh.

### Source constraints

- Speech search requires `session`; `headingContains` searches headings and subheadings only. `relatedDocumentId` matches speeches that link a document, locally after the session load (`anforandelista` ignores `rel_dok_id`); the source links a debate's document only on the segment where it starts, so a resumed debate's later segments can lack the link. Get mode retrieves published body text by retrieval `speechId`. The source publishes some speeches twice under one `speechId`: identical copies collapse to the lowest `sourceSpeechId` with a notice, and a detail the source doubles in XML decodes through the same rule. Distinct speeches under one `speechId` are separate items ordered case-insensitively by `sourceSpeechId` (source spelling breaks ties), named in a notice; get mode and hydration match `sourceSpeechId` case-insensitively while preserving source spelling in outputs and paginated `nextTextCall`, get mode fails `ambiguous_speech_id` without it, and distinct copies lacking a case-insensitively unique `sourceSpeechId` fail `upstream_schema_invalid`. Upstream-narrowed searches (`memberId`, `party`, `speechType: "speech"`) include `sourceSpeechId` in `nextTextCall` on deferred (`not_requested`) and transiently `failed` rows when present (zero extra requests), while unfiltered/local-filter-only searches and single-record hydrated items keep it omitted. Speech search caches the prepared candidate set and revision per upstream query. Presiding-office titles in the source party slot stay out of the optional party field. Hydrated search items keep their list-row metadata. `limit` clamps at 100.
- Document search `ministry` passes the published organ through as `org` (no ministry code table exists; names change by government and document type); it is exclusive with `committee`, rows are identity-checked against it ignoring case, and an empty first page with it set carries a notice to copy the value from a returned row's `committee`.
- Party filters accept the 19 reference codes, ten of them historical; every output surface returns the reference spelling (`fp` → `FP`), and an unlisted row code keeps its published spelling. Rows keep the code of their time: the FP→L and KDS→KD renames get a notice naming the other code (speeches, member-mode votes, register, where the register keeps each person's latest code), and document search sends FP as L and KDS as KD. List caps: `anforandelista` 20,000 rows, `voteringlista` 10,000, `personlista` 50,000; reaching one fails `candidate_limit_reached`.
- Votes cover main votes only, from 2002/03 (earlier sessions return no vote rows). Party totals derive from complete point ballots, separated by source `avser`; incomplete groups retain unknown counts. Report `ballots: true` requires an explicit point and supplies independent `ballotPage` continuation. `decision.voteId` can name only one of a point's two roll calls (distinct IDs on `2024/25:NU1` point 2 vs one shared ID on `2018/19:NU9` point 2): join a decision to its ballots by session, report, and point, separate by `avser`, and retain each uppercase `voteId`. Acclamation requires explicit authoritative decision evidence. Member mode orders rows by source timestamp (`systemDate`), not vote date, and member rows carry no `date`; it accepts `report` and `point` as local filters. Report mode returns `chamberStatus` and `decisionDate` when published, and a notice for a report whose decision is only planned. An ASCII committee code (`fou`) resolves through folds derived from the bundled committee table, in `committee` filters and report prefixes alike; an unknown code's error names the caller's field.
- Member discovery defaults to the service register; explicit `register: all` reaches earlier records at a higher cold-request cost under the same deadline/cache bounds. Source-reported hits and returned candidate counts remain separate. Service labels and assignment dates do not establish elected membership. `committee` returns the committee's current holders in either register, each with `committeeAssignments` current at the source time, and source hits count assignments; `familyNamePrefix` matches the source's sort name and rejects `%`, `_`, `*`, `[`, `]`, `"`, `;`, `<`, `>`, and a comma in the handler with `invalid_filter` (SQL LIKE wildcards/character classes, separator, and upstream-stripped characters; apostrophe stays allowed; no `inputSchema` `pattern`). Keep leading zeros in IIDs; historical UUID identities use `sourceRecordId` with `detailAvailable: false`.
- Markdown conversions run once per cached status response and are memoized beside it; the memo counts toward the 32 MiB cache bound and lives and dies with its entry. A link keeps its URL only when it resolves to an http(s) URL without credentials; an empty or fragment `href` renders its text alone (`anchorTranslator` in `text.ts`).
- SFS text is published consolidation, can include future-effective provisions, and is not a point-in-time legal version. SFS metadata carries optional `repealed`, `repealedAt`, and `repealedBy` with zero extra upstream requests (search parses `sokdata.statusrad` for `repealed`/`repealedAt`; detail parses `dokuppgift` `upphavd`/`upphnr` and emits effective, scheduled, or neutral repeal notices beside the consolidation notice on every section selection, including text continuations); `repealed: true` is set only when repeal is effective on or before the UTC retrieval date (or undated in search `statusrad`), future `repealedAt` omits `repealed`, and absent repeal fields do not establish in-force status.
- Preserve Swedish source wording and sparse fields. Attribute responses as `Source: The Swedish Parliament`; this service is independent and not endorsed by Sveriges riksdag.
- Keep all upstream fetches on the fixed HTTPS origin. Attachments and source links are returned, not fetched.

---

## Context

| Property | Use |
|:---|:---|
| `ctx.signal` | Caller cancellation passed through the tool budget to every upstream exchange. |
| `ctx.enrich` | Effective filters, attribution, retrieval time, notices, and source warnings on both surfaces. |
| `ctx.fail` | Typed tool-specific errors declared inline on the definition. |
| `ctx.log` | Request-scoped logging when needed; treat it as client-visible. |

---

## Errors

Handlers throw — the framework catches, classifies, and formats.

**Recommended: typed error contract.** Declare `errors: [{ reason, code, when, recovery, retryable?, severity?, thrownBy? }]` on `tool()` / `resource()` to receive `ctx.fail(reason, …)` typed against the reason union. TypeScript catches typos at compile time, `data.reason` is auto-populated for observability, linter enforces conformance against the handler body. `recovery` is required (≥ 5 words, lint-validated) — the single source of truth for the agent's next move. The framework puts it on the wire whenever a failure carrying that `reason` arrives without a hint — a bare `ctx.fail('reason')` or a service throw with `data: { reason }` — as `data.recovery.hint`, mirrored into `content[]` text unless the message already contains it verbatim; override with an explicit `{ recovery: { hint: '...' } }` when dynamic runtime context matters. A declared `retryable` reaches the same failures the same way, as `data.retryable`, unless the throw sets its own. Every error envelope also carries `data.requestId`, the id the server's log records for that call carry, and `content[]` closes with `(reason … · request <id>)`. Mark an entry the service layer throws with `thrownBy: 'service'` so `error-contract-unthrown` skips it — lint-only metadata, nothing at runtime reads it. Baseline codes (`InternalError`, `ServiceUnavailable`, `Timeout`, `ValidationError`, `SerializationError`, `RequestCancelled`) bubble freely and don't need declaring.

```ts
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';

errors: [
  { reason: 'no_match', code: JsonRpcErrorCode.NotFound,
    when: 'No item matched the query',
    recovery: 'Broaden the query or check the spelling and try again.' },
],
async handler(input, ctx) {
  const item = await db.find(input.id);
  if (!item) throw ctx.fail('no_match', `No item ${input.id}`);
  return item;
}
```

**Declare contracts inline on each tool.** The contract is part of the tool's public surface — one file should give the full picture. Don't extract a shared `errors[]` constant; per-tool repetition is the intended cost of locality.

**Fallback (no contract entry fits):** throw via factories or plain `Error`.

```ts
// Error factories — explicit code
import { notFound, serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
throw notFound('Item not found', { itemId });
throw serviceUnavailable('API unavailable', { url }, { cause: err });

// Plain Error — framework auto-classifies from message patterns
throw new Error('Item not found');           // → NotFound
throw new Error('Invalid query format');     // → ValidationError

// McpError — when no factory exists for the code
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
throw new McpError(JsonRpcErrorCode.InitializationFailed, 'Connection failed', { pool: 'primary' });
```

See framework CLAUDE.md and the `api-errors` skill for the full auto-classification table, all available factories, and the contract reference.

---

## Structure

```text
src/
  index.ts                              # createApp(), seven tools, service lifecycle
  mcp-server/tools/definitions/
    list-reference.tool.ts              # Dated official vocabulary
    search-documents.tool.ts            # Remote document search
    get-document.tool.ts                # Sections, Markdown/source text, original HTML
    search-speeches.tool.ts              # Scoped search and get-mode body retrieval
    get-votes.tool.ts                   # Report points and member main votes
    search-members.tool.ts              # Register discovery
    get-member.tool.ts                  # Exact IID and assignment history
  services/riksdag/                      # Endpoint modules and shared transport/text/output
skills/
  sweden-parliament-guide/SKILL.md      # Published skill: identifier chains and gates across the tools
tests/                                  # Synthetic unit and integration fixtures
```

---

## Naming

| What | Convention | Example |
|:-----|:-----------|:--------|
| Files | kebab-case with suffix | `search-docs.tool.ts` |
| Tool/resource/prompt names | snake_case | `search_docs` |
| Directories | kebab-case | `src/services/doc-search/` |
| Descriptions | Single string or template literal, no `+` concatenation | `'Search items by query and filter.'` |

---

## Skills

Two skill trees live at the project root, written for different readers:

| Tree | For | Written by |
|:-----|:----|:-----------|
| `framework-skills/` | The agent developing this server — framework skills (`metadata.audience: external`) plus any development-time skills of the server's own | `init` and the `maintenance` sync (framework skills); you (your own) |
| `skills/` | The agents that install the server and call its tools — tool chains, identifier sources, gates | You, deliberately, with the `add-skill` skill. Absent by default; usually none is needed. This server publishes `sweden-parliament-guide` |

Development skills are modular instructions. Read them directly when a task matches — e.g., `framework-skills/add-tool/SKILL.md` when adding a tool. `bun run list-skills` prints the full registry. Their directory is deliberately not `skills/`: Claude Code and Codex auto-load a plugin's root `skills/`, so a server that ships `.claude-plugin/` or `.codex-plugin/` would hand them to every agent that installs it.

A published skill in root `skills/` reaches plugin installs and the `.mcpb` bundle as-is, ships in the npm package and the Docker image, and reaches MCP clients when the server opts in with `createApp({ skills: 'skills' })`. `lint:packaging` validates the tree.

**Agent skill directory:** Copy `framework-skills/` into the directory your agent discovers (Claude Code: `.claude/skills/`, others: equivalent). Skills then load as context without referencing `framework-skills/` paths. After framework updates, run the `maintenance` skill — Phase B re-syncs the agent directory.

Available skills:

| Skill | Purpose |
|:------|:--------|
| `setup` | Post-init project orientation |
| `design-mcp-server` | Design tool surface, resources, and services for a new server |
| `add-tool` | Scaffold a new tool definition |
| `add-app-tool` | Scaffold an MCP App tool + paired UI resource |
| `add-resource` | Scaffold a new resource definition |
| `add-prompt` | Scaffold a new prompt definition |
| `add-skill` | Author a skill the server publishes in root `skills/` for the agents that use it — when one earns its place, structure, validation, delivery |
| `add-service` | Scaffold a new service integration |
| `add-test` | Scaffold test file for a tool, resource, or service |
| `field-test` | Exercise tools/resources/prompts with real inputs, verify behavior, report issues |
| `tool-defs-analysis` | Read-only audit of MCP definition language across the surface — voice, leaks, defaults, recovery hints, output descriptions |
| `security-pass` | Audit server for MCP-flavored security gaps: output injection, scope blast radius, input sinks, tenant isolation |
| `code-simplifier` | Post-session cleanup against `git diff` — modernize syntax, consolidate duplication, align with the codebase |
| `polish-docs-meta` | Finalize docs, README, metadata, and agent protocol for shipping |
| `git-wrapup` | Land working-tree changes as a commit stack — version bump, changelog, verify, commit by concern, release commit on top. No tag, no push to main; opens the release PR when the project declares release PR mode |
| `release-pr-review` | Review pass on an open release PR — simplifier + correctness review, fixes as ordinary commits on top of the stack, PR body kept in sync. Release PR mode only |
| `release-and-publish` | Fast-forward merge (release PR mode) + tag + push + npm + MCP Registry + GH Release + Docker. Picks up from `git-wrapup` |
| `maintenance` | Investigate changelogs, adopt upstream changes, sync skills to agent dirs |
| `orchestrations` | Chain task skills into a gated multi-phase pipeline — build-out, QA-fix, update-ship — when you can spawn sub-agents |
| `report-issue-framework` | File a bug or feature request against `@cyanheads/mcp-ts-core` via `gh` CLI |
| `report-issue-local` | File a bug or feature request against this server's own repo via `gh` CLI |
| `techniques` | Catalog of response/data-shaping techniques — overflow handling, payload shaping, retrieval patterns |
| `api-auth` | Auth modes, scopes, JWT/OAuth |
| `api-canvas` | DataCanvas: register tabular data, run SQL, export, plus the `spillover()` helper for big result sets — Tier 3 opt-in |
| `api-config` | AppConfig, parseConfig, env vars |
| `api-context` | Context interface, RequestContext, logger, state, multi-round-trip input |
| `api-errors` | McpError, JsonRpcErrorCode, error patterns |
| `api-linter` | Definition linter rule catalog — invoked by `bun run lint:mcp` and `devcheck` |
| `api-mirror` | MirrorService: persistent self-refreshing local mirror (embedded SQLite + FTS5) of a bulk upstream dataset — Tier 3 opt-in |
| `api-services` | LLM, Speech, Graph services |
| `api-testing` | createMockContext, test patterns |
| `api-utils` | Formatting, parsing, security, pagination, scheduling, telemetry helpers |
| `api-telemetry` | OTel catalog: spans, metrics, completion logs, env config, cardinality rules |
| `api-workers` | Cloudflare Workers runtime |

**Chaining skills into pipelines.** When the user wants a multi-phase effort — build this server out, QA-and-fix the surface, update-and-ship — *and you can spawn sub-agents*, `framework-skills/orchestrations/SKILL.md` sequences the task skills above into a gated pipeline with verification at each step. Read it to drive the run. Optional: skip it if you can't orchestrate sub-agents, and ignore it entirely if you were *spawned* as one — you've already been scoped to a single phase.

Keep framework skill files unchanged; record task outcomes in the task report.

---

## Commands

**Runtime:** Scripts use Bun's native TypeScript execution — `bun run <cmd>` is the standard invocation. `npm run <cmd>` also works (npm delegates to bun).

| Command | Purpose |
|:--------|:--------|
| `bun run build` | Compile TypeScript |
| `bun run rebuild` | Clean + build |
| `bun run clean` | Remove build artifacts |
| `bun run devcheck` | Lint + format + typecheck + security + changelog sync |
| `bun run audit:fix` | `bun audit fix` — upgrade vulnerable packages to the lowest safe version within existing ranges (`--dry-run` previews, `--latest` rewrites ranges). First response when `devcheck` flags a transitive advisory; then `bun update <name>`, then `bun dedupe` |
| `bun run audit:refresh` | Delete `bun.lock` and reinstall. Last resort after `audit:fix`, `bun update <name>`, and `bun dedupe` — re-resolves every ranged dep (the framework pin included) and rewrites the lockfile as `lockfileVersion: 2` |
| `bun run lint:mcp` | Run the MCP definition linter standalone (rule catalog: `api-linter` skill) |
| `bun run lint:packaging` | Packaging surface checks — `package.json` author, `server.json`/`manifest.json` env-var parity, `.mcpbignore` coverage, plugin manifests, the published `skills/` tree (run by devcheck) |
| `bun run list-skills` | Print the skill registry |
| `bun run tree` | Generate directory structure doc |
| `bun run format` | Auto-fix formatting (safe fixes only) |
| `bun run format:unsafe` | Also apply Biome's unsafe autofixes — review the diff; they can change behavior |
| `bun run test` | Run tests (Vitest — use `bun run test`, not `bun test`) |
| `bun run test:coverage` | Run tests with coverage |
| `bun run start` | Run the built entry point (`dist/index.js`) |
| `bun run start:stdio` | Production mode (stdio) |
| `bun run start:http` | Production mode (HTTP) |
| `bun run changelog:build` | Regenerate `CHANGELOG.md` from `changelog/*.md` |
| `bun run changelog:check` | Verify `CHANGELOG.md` is in sync (used by devcheck) |
| `bun run bundle` | Build, pack, and clean a `.mcpb` for one-click Claude Desktop install |
| `bun run release:github` | Create the GitHub Release from the annotated tag; release workflow only |
| `bun run publish-mcp` | Publish to the MCP Registry using Keychain credentials; release workflow only |

**CI is one file.** `.github/workflows/codeql.yml` (scaffolded) is the only GitHub Actions workflow: CodeQL is GitHub-owned end to end, and the file runs only while the repo's CodeQL *default setup* is turned off. Verification — `devcheck`, tests, the release gates — runs locally; don't add a workflow that re-runs it.

---

## Bundling

`bun run bundle` produces a `.mcpb` extension bundle for one-click install in Claude Desktop. `mcpb pack` reads `.mcpbignore`, not `.gitignore`, so every root path the bundle must not ship — source, tests, docs, caches, logs, agent docs, plugin manifests, gitignored local files — needs a root-anchored line there (`/docs/`, never `docs/`, which also strips `node_modules/*/docs/`); `lint:packaging` names each missing or unanchored line. Root `skills/` ships on purpose. The pack step is followed by `scripts/clean-mcpb.ts`, which prunes dev dependencies (`mcpb clean`) and strips `node_modules/**` content that root-anchored `.mcpbignore` patterns cannot reach: dependency-shipped agent docs — `framework-skills/`, `skills/`, `.claude/`, `.agents/`, `AGENTS.md`, and `CLAUDE.md` at a package's root, and `SKILL.md` anywhere (a `skills/` deeper in a package is runtime code and stays); platform-specific native bindings, which would otherwise lock the bundle to the platform it was packed on; node-gyp build output beside a `binding.gyp` (`config.gypi`, Makefiles, `obj.target/`, `.deps/`, object files and debug symbols), which records the packing machine's paths — compiled `*.node` addons stay; and build-only package files — the framework's `changelog/`, `scripts/`, `templates/`, and config bases (`biome.json`, `vitest.config.base.mjs`, `config/tsconfig.base.json`), and `better-sqlite3`'s `deps/` and `src/` C sources. A server using DataCanvas therefore ships a portable bundle without the DuckDB native — `@duckdb/node-api` is an optional peer loaded lazily, so canvas tools report an actionable install hint and every other tool works normally. MCPB is stdio-only — HTTP and Cloudflare Workers deployments are unaffected. Consumers who don't need it can delete `manifest.json` and `.mcpbignore`; `lint:packaging` skips cleanly.

The bundle cleanup also strips dependency test suites at package roots and JavaScript or TypeScript test scripts elsewhere under `node_modules/`. Nested runtime directories named `tests` and published server skills stay in the bundle.

**Adding an env var requires both files:** `server.json` (registry discovery, `environmentVariables[]`) and `manifest.json` (bundle install UX, `mcp_config.env` + `user_config`). `lint:packaging` (run by `devcheck`) verifies the env var names match, that every `user_config` option is wired into `mcp_config.env` as `"X": "${user_config.X}"` (the host substitutes nothing else — `"${X}"` reaches the server as that literal string), and that an optional string option carries `"default": ""`.

**README install badges** (Claude Desktop `.mcpb`, Codex, GitHub Copilot) and the `encodeURIComponent` config-generation command are ship-time concerns. See `framework-skills/polish-docs-meta/references/readme.md`.

---

## Changelog

Directory-based, grouped by minor series via the `.x` semver-wildcard convention. Source of truth: `changelog/<major.minor>.x/<version>.md` (e.g. `changelog/0.1.x/0.1.0.md`) — one file per release, shipped in the npm package. At release, author the per-version file with a concrete version and date, then run `npm run changelog:build` to regenerate the rollup. `changelog/template.md` is a **pristine format reference** — never edited or moved; read it for the frontmatter + section layout when scaffolding. `CHANGELOG.md` is a **navigation index** (header + link + summary per version), regenerated by `npm run changelog:build` — devcheck hard-fails on drift; never hand-edit it.

Each per-version file opens with YAML frontmatter:

```markdown
---
summary: "One-line headline, ≤350 chars"  # required — powers the rollup index
breaking: false                            # optional — true flags breaking changes
security: false                            # optional — true ONLY for a source-code security fix, never a dependency CVE bump
---

# 0.1.0 — YYYY-MM-DD
...
```

`breaking: true` renders a `· ⚠️ Breaking` badge — use it when consumers must update code on upgrade (signature changes, removed APIs, config renames). `security: true` renders a `· 🛡️ Security` badge and pairs with a `## Security` body section — set it only for a security fix in this server's *own source code*, never for a routine dependency or transitive CVE bump (record those under `## Dependencies`). When both are set, badges render `· ⚠️ Breaking · 🛡️ Security`.

`agent-notes` is an optional free-form field for maintenance agents processing the release downstream. Content here won't appear in the rendered CHANGELOG — it's consumed by agents running the `maintenance` skill. Use it for adoption instructions that don't fit the human-facing sections: new files to create, fields to populate, one-time migration steps. Omit entirely when there's nothing to say.

**Section order:** the Keep a Changelog sequence — Added, Changed, Deprecated, Removed, Fixed, Security — then `Dependencies` last. Include only sections with entries — don't ship empty headers.

**Tag annotations** render as GitHub Release bodies via `--notes-from-tag`. They must be structured markdown — never a flat comma-separated string. Subject omits the version number (GitHub prepends it). See `changelog/template.md` for the full format reference.

---

## Publishing

Every release uses `git-wrapup`'s "Release PR mode", mode `straight-through`. `git-wrapup` prepares `release/<version>` and opens its PR against `main`, then `release-and-publish` owns the release commands and local fast-forward merge. Never squash or rebase the release branch. Follow `framework-skills/git-wrapup/SKILL.md` and `framework-skills/release-and-publish/SKILL.md` for the commands and gates.

---

## Imports

```ts
// Framework — z is re-exported, no separate zod import needed
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';

// Server's own code — via path alias
import { getRiksdagService } from '@/services/riksdag/riksdag-service.js';
```

---

## Checklist

- [ ] Zod schemas: all fields have `.describe()`, only JSON-Schema-serializable types (no `z.custom()`, `z.date()`, `z.bigint()`, `z.symbol()`, `z.void()`, `z.map()`, `z.set()`, `z.function()`, `z.nan()`; no `.transform()` in `output`; a transform in `input` lists as its input type)
- [ ] Optional nested objects: handler guards for empty inner values from form-based clients (`if (input.obj?.field && ...)`, not just `if (input.obj)`). When regex/length constraints matter, use `z.union([z.literal(''), z.string().regex(...).describe(...)])` — literal variants are exempt from `describe-on-fields`.
- [ ] JSDoc `@fileoverview` + `@module` on every file
- [ ] `ctx.signal` reaches every request through one total tool budget; success enrichment reaches both surfaces
- [ ] Handlers throw on failure — error factories or plain `Error`, no try/catch
- [ ] `format()` renders all data the LLM needs — different clients forward different surfaces (Claude Code → `structuredContent`, Claude Desktop → `content[]`); both must carry the same data
- [ ] If wrapping external API: raw/domain/output schemas reviewed against real upstream sparsity/nullability before finalizing required vs optional fields
- [ ] If wrapping external API: normalization and `format()` preserve uncertainty; do not fabricate facts from missing upstream data
- [ ] If wrapping external API: tests include at least one sparse payload case with omitted upstream fields
- [ ] Seven read-only tools registered directly in `src/index.ts`; no resources or prompts of its own, one published skill (`skills/sweden-parliament-guide/`)
- [ ] Tests use `createMockContext()` from `@cyanheads/mcp-ts-core/testing`
- [ ] `plugin.json` + `mcp.json` (Agent Plugins 1.0.0 — read by Codex, Cursor, GitHub Copilot, VS Code, Kiro) populated — `plugin.json` `name` = the unscoped repo name (lowercase `a-z`, `0-9`, `-`, `.` only); `version`, `description`, `author`, `homepage`, `repository`, `license`, `keywords` from `package.json`; no other top-level field, `extensions` included. `mcp.json` holds one `"type": "stdio"` entry keyed by the unscoped name, `npx -y <full package name>`, and the same fixed `env` as `.codex-plugin/mcp.json`. Neither file carries a user-supplied variable (no `""`, no `${…}` besides `${PLUGIN_ROOT}`/`${PLUGIN_DATA}`): keys reach Codex through `.codex-plugin/mcp.json` `env_vars`, which works only while `.codex-plugin/plugin.json` keeps `"mcpServers": "./.codex-plugin/mcp.json"`
- [ ] `.codex-plugin/plugin.json` populated — `name`, `version`, `description`, `repository`, `license` from `package.json`; `interface.displayName` = the unscoped repo name (never the npm scope — `lint:packaging` enforces this); `interface.shortDescription` from `package.json` description
- [ ] `.codex-plugin/mcp.json` updated — server name key is the unscoped repo name; every user-supplied variable (API key, contact email, instance URL) is listed in `env_vars` so Codex forwards it from the user's environment. Never write `"KEY": ""` into `env` — an empty value replaces the user's exported key and is read as unset
- [ ] `.claude-plugin/plugin.json` populated — `name`, `version`, `description`, `author`, `repository`, `license`, `keywords` from `package.json`; inline `mcpServers` entry keyed by the unscoped repo name. Every user-supplied variable is declared under `userConfig` (`type`, `title`, `description`; `sensitive: true` for keys and tokens; `required: true` or `default: ""`) and referenced from `env` as `"KEY": "${user_config.<option>}"` — mirror the `user_config` block in `manifest.json`. Never write `"KEY": ""` into `env`
- [ ] Any new root dev path has a root-anchored line in `.mcpbignore`; `bun run bundle` and `lint:packaging` pass
- [ ] If the server publishes a skill in root `skills/`: `lint:packaging` passes, and `field-test` verified every gate and identifier claim in it against live tool behavior
- [ ] `bun run devcheck` passes with zero warnings; `bun run test` passes

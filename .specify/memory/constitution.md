<!--
Sync Impact Report
===================
Version change: N/A → 1.0.0
Modified principles: N/A (initial constitution)
Added sections:
  - Core Principles (4 principles)
  - Adapter Contract Standards
  - Development Workflow
  - Governance
Removed sections: None
Templates requiring updates:
  - .specify/templates/plan-template.md — ✅ compatible (Constitution Check section present)
  - .specify/templates/spec-template.md — ✅ compatible (requirements and success criteria align)
  - .specify/templates/tasks-template.md — ✅ compatible (test and checkpoint structure aligns)
Follow-up TODOs: None
-->

# Music Intelligence MCP Server Constitution

## Core Principles

### I. Type-Safe Code Quality

All source code MUST be written in strict-mode TypeScript with
explicit type annotations on function signatures, return types,
and public interfaces. No use of `any` — use `unknown` with
runtime narrowing where types cannot be statically determined.

- Zod schemas MUST validate all data at system boundaries:
  environment variables, external API responses, adapter outputs,
  and MCP tool inputs.
- Drizzle MUST be used for all database queries to preserve
  end-to-end type safety from schema to query result.
- Biome MUST enforce linting and formatting rules. Code that
  does not pass `pnpm lint` MUST NOT be merged.
- Dead code, unused imports, and unreachable branches MUST be
  removed — not commented out or prefixed with underscores.
- Types should always have a named definition. For example:

Instead of:

```typescript
function xyz(params: { x: number; y: string; z?: object }): string {}
```

do:

```typescript
type XyzParams = {
  x: number;
  y: string;
  z?: object;
};

function zyx(params: XyzParams): string {}
```

**Rationale**: The adapter architecture multiplies the surface
area for type mismatches between sources, the unified DB, and
MCP tool outputs. Static + runtime type safety catches these
at the boundary rather than at query time.

### II. Testing Standards

Every adapter implementation MUST have contract tests that
verify it conforms to its interface (`LibrarySource`,
`ListeningSource`, or `EnrichmentSource`). Contract tests
validate the shape and invariants of returned data, not the
specific content of any external source.

- Unit tests MUST cover pure logic: data transformations,
  query builders, schema mappings, and enrichment merging.
- Integration tests MUST run against a real SQLite database
  (in-memory or temp file) — never against mocks of
  `better-sqlite3` or Drizzle.
- External API calls (Tautulli, MusicBrainz, Last.fm, etc.)
  MUST be stubbed in tests using recorded response fixtures,
  not live network calls.
- All tests MUST run via `pnpm test` using Vitest with no
  external service dependencies.
- Test files MUST be co-located with source or in a parallel
  `tests/` directory matching the `src/` structure.

**Rationale**: Adapters are the primary extension point. Contract
tests ensure new adapters are drop-in compatible. Real-database
integration tests catch SQL and schema drift that mocks hide.

### III. MCP Tool Output Consistency

All MCP tools MUST return structured JSON objects — never
prose, markdown, or unstructured text. Claude is the
presentation layer; the server provides data.

- Every tool response MUST include a top-level `status` field
  (`"ok"` or `"error"`) and a `data` field for the payload.
- Error responses MUST include a machine-readable `code` field
  and a human-readable `message` field. Error shapes MUST be
  uniform across all tools.
- Field names MUST use `snake_case` consistently. MusicBrainz
  IDs MUST appear as `mbid` in all contexts.
- List responses MUST include `total_count` and support
  `limit`/`offset` pagination parameters where applicable.
- Enrichment data MUST carry a `source` field indicating
  provenance (e.g., `"musicbrainz"`, `"lastfm"`,
  `"listenbrainz"`) so Claude can weigh evidence quality.

**Rationale**: Claude interprets raw tool output to form
recommendations. Inconsistent shapes force per-tool parsing
logic in prompts, degrade response quality, and make it
harder to add new tools that compose with existing ones.

### IV. Performance and Rate Discipline

External API calls MUST be rate-limited to respect upstream
policies. MusicBrainz: max 1 request per second. Other sources
MUST document and enforce their rate limits via `p-queue`.

- Sync operations MUST be incremental where the source API
  supports it — full re-syncs MUST only run on explicit user
  request or first-time setup.
- SQLite queries served by MCP tools MUST complete in under
  100ms for single-entity lookups and under 500ms for
  aggregate/search queries under normal library sizes
  (up to 50,000 tracks).
- Long-running sync operations MUST log progress at regular
  intervals via pino and MUST NOT block MCP tool responses.
  Sync runs in the background; tools query the DB as-is.
- The unified DB schema MUST have indexes on all columns
  used in WHERE clauses, JOIN conditions, and ORDER BY
  clauses of MCP tool queries.

**Rationale**: This server runs on a home LXC container with
limited resources. Rate discipline prevents upstream bans.
Query latency targets ensure Claude gets responsive tool
results over SSE without timeouts.

## Adapter Contract Standards

Each adapter type (`LibrarySource`, `ListeningSource`,
`EnrichmentSource`) defines a TypeScript interface that serves
as its contract. All implementations MUST satisfy these rules:

- Adapter constructors MUST accept a validated configuration
  object (Zod-parsed) — never raw environment variables.
- Adapters MUST NOT write to the unified DB directly. They
  return structured data; the sync orchestrator writes it.
- Adapters MUST handle their own retries for transient network
  errors (with exponential backoff) and surface permanent
  failures as typed error objects.
- New adapter implementations MUST pass the existing contract
  test suite for their interface before being considered
  complete.
- Adapter resolution MUST go through the factory
  (`adapters/factory.ts`) — no direct instantiation of
  concrete adapters outside of tests.

## Development Workflow

- All changes MUST pass `pnpm typecheck`, `pnpm lint`, and
  `pnpm test` before merge.
- Commits MUST be atomic: one logical change per commit.
  Sync adapter changes MUST NOT be bundled with MCP tool
  changes in the same commit.
- Database schema changes MUST be accompanied by a Drizzle
  migration generated via `pnpm db:generate`.
- Environment variable additions MUST be reflected in
  `.env.example` with a descriptive comment.
- Structured logging via pino MUST be used for all operational
  output. No `console.log` in production code.

## Governance

This constitution defines the non-negotiable standards for the
Music Intelligence MCP Server. All code contributions MUST
comply with these principles.

- **Amendments** require documenting the change rationale,
  updating the version, and verifying that all dependent
  templates (plan, spec, tasks) remain consistent.
- **Versioning** follows semantic versioning: MAJOR for
  principle removals or backward-incompatible redefinitions,
  MINOR for new principles or material expansions, PATCH for
  clarifications and wording fixes.
- **Compliance review**: each PR MUST be checked against the
  Constitution Check section in the implementation plan before
  merge.

**Version**: 1.0.0 | **Ratified**: 2026-05-30 | **Last Amended**: 2026-05-30

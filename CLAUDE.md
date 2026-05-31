# Music Intelligence MCP Server

## Project Overview

MCP server that exposes a music library and listening data as tools for Claude, enabling deep library exploration and music recommendations. Designed with a pluggable adapter architecture — any library source (beets, Lidarr), listening source (Tautulli, ListenBrainz), or enrichment source (MusicBrainz, Last.fm, Deej-AI) can be swapped without changing the tool layer.

Runs in an LXC container on a home server. Claude Desktop connects via SSE over LAN (WireGuard VPN for remote access).

## Architecture

- **MCP server** (TypeScript, `@modelcontextprotocol/sdk`) — SSE transport on port 8765
- **Unified SQLite DB** (`better-sqlite3`) — single database with our own schema, decoupled from any source's internals
- **Sync adapters** — pull data from external sources into the unified DB (library, listening, enrichment)
- **MCP tools** — query the unified DB only, never talk to external sources directly

### Data Flow

```
External Sources → Sync Adapters → Unified SQLite DB → MCP Tools → Claude
```

### Adapter Interfaces

Each source type has a TypeScript interface. Concrete implementations are resolved by a factory from config. No dynamic plugin loading — just interface boundaries that enable future swaps.

- `LibrarySource` — syncs library metadata (beets, Lidarr, etc.)
- `ListeningSource` — syncs play history (Tautulli, ListenBrainz scrobbles, etc.)
- `EnrichmentSource` — enriches artist data (MusicBrainz, Last.fm, ListenBrainz, Spotify, Deej-AI, etc.)

## Key Design Decisions

- Claude is the reasoning layer — no ML model, no hardcoded recommendation logic
- MusicBrainz IDs (from beets) are the foreign key into all external data
- All data synced into a unified DB with our own MB-inspired schema — not coupled to beets or any other source's schema
- Library depth (albums owned) is the primary taste signal, not play counts
- All enrichment data carries source provenance so Claude can weigh evidence quality
- All MCP tools return structured JSON, not prose
- Enrichment runs as on-demand sync + optional periodic background job

## Tech Stack

- Node.js (LTS)
- TypeScript (strict mode)
- `@modelcontextprotocol/sdk` — MCP server framework (reference implementation)
- Hono — HTTP framework (MCP SDK has built-in middleware)
- `better-sqlite3` + Drizzle — SQLite driver + type-safe query/ORM
- Zod — runtime validation (also used by MCP SDK for tool schemas)
- dotenvx — env var management
- pino — structured JSON logging
- p-queue — rate limiting for enrichment APIs
- node-cron — periodic sync scheduling
- Vitest — testing
- Biome — linting/formatting
- tsx (dev) + esbuild (production build)

## Environment

- Runs in LXC container on home server
- Beets config: `~/.config/beets/config.yaml`
- Beets DB: check config for `library` path (usually `~/.config/beets/library.db`)
- Tautulli API: `http://localhost:8181/api/v2?apikey=<KEY>`
- Plex is the media server, Plexamp is the player
- No public internet exposure needed — LAN only + WireGuard

## File Structure

```
music-mcp/
├── src/
│   ├── index.ts                  # MCP server entry point
│   ├── config.ts                 # Configuration from env
│   ├── db/
│   │   ├── schema.sql            # Full DDL
│   │   ├── database.ts           # DB initialization + connection
│   │   └── queries.ts            # Reusable query builders
│   ├── adapters/
│   │   ├── types.ts              # LibrarySource, ListeningSource, EnrichmentSource interfaces
│   │   ├── factory.ts            # Adapter resolution from config
│   │   ├── library/
│   │   │   └── beets.ts
│   │   ├── listening/
│   │   │   └── tautulli.ts
│   │   └── enrichment/
│   │       ├── musicbrainz.ts
│   │       ├── lastfm.ts
│   │       └── listenbrainz.ts
│   ├── tools/
│   │   ├── library.ts            # search, library_stats, sync_library
│   │   ├── listening.ts          # listening_history, artist_play_history, sync_listening
│   │   └── enrichment.ts         # artist_graph, enrich_artist, taste_profile, discovery_gaps
│   ├── enrichment/
│   │   └── worker.ts             # Background enrichment queue processor
│   └── models/
│       └── types.ts              # Track, Album, Artist, etc. shared types
├── .env.example
├── package.json
├── tsconfig.json
└── CLAUDE.md
```

## Implementation Phases

1. **Library Foundation** — MCP server, unified DB, beets sync adapter, `search` + `library_stats` + `sync_library`
2. **Listening Data** — Tautulli sync adapter, `listening_history` + `artist_play_history` + `sync_listening`
3. **Enrichment + Recommendations** — MusicBrainz/Last.fm/ListenBrainz adapters, enrichment worker, `artist_graph` + `enrich_artist` + `taste_profile` + `discovery_gaps`
4. **Digest + Extensions** — automated digest via Claude routines, FTS5, Spotify/Discogs/Deej-AI sources

## Style Notes

- Strict TypeScript with type hints everywhere
- Tools return JSON, not formatted text
- Rate limit external API calls (especially MusicBrainz: 1 req/sec)
- Log sync/enrichment progress to stdout

<!-- SPECKIT START -->
For additional context about technologies to be used, project structure,
shell commands, and other important information, read the current plan
at specs/001-tautulli-listening-adapter/plan.md
<!-- SPECKIT END -->

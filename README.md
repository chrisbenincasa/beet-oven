# Music Intelligence MCP Server

MCP server that exposes a music library and listening data as tools for Claude, enabling deep library exploration and music recommendations.

Designed with a pluggable adapter architecture — any library source (beets, Lidarr), listening source (Tautulli, ListenBrainz), or enrichment source (MusicBrainz, Last.fm, Deej-AI) can be swapped without changing the tool layer.

## How it works

```
External Sources → Sync Adapters → Unified SQLite DB → MCP Tools → Claude
```

Claude is the reasoning layer. The server syncs data from external sources into a unified SQLite database with its own MusicBrainz-inspired schema, then exposes query tools over MCP. No recommendation logic lives in the server — Claude interprets the data directly.

### Adapter types

- **Library** — syncs metadata from beets, Lidarr, etc.
- **Listening** — syncs play history from Tautulli, ListenBrainz, etc.
- **Enrichment** — pulls artist relationships, tags, and similarity data from MusicBrainz, Last.fm, ListenBrainz, Spotify, etc.

### MCP tools

- `search`, `library_stats`, `sync_library` — library queries and sync
- `listening_history`, `artist_play_history`, `sync_listening` — play data
- `artist_graph`, `enrich_artist`, `taste_profile`, `discovery_gaps` — enrichment and recommendations

## Setup

Requires Node.js (LTS) and pnpm.

```sh
pnpm install
cp .env.example .env
# Edit .env with your paths and API keys
```

### Configuration

| Variable | Description | Default |
|---|---|---|
| `MCP_PORT` | SSE server port | `8765` |
| `DB_PATH` | Unified SQLite database path | `./data/music-mcp.db` |
| `BEETS_DB_PATH` | Path to beets `library.db` | — |
| `BEETS_CONFIG_PATH` | Path to beets `config.yaml` | — |
| `TAUTULLI_URL` | Tautulli base URL | — |
| `TAUTULLI_API_KEY` | Tautulli API key | — |
| `LASTFM_API_KEY` | Last.fm API key | — |
| `LISTENBRAINZ_TOKEN` | ListenBrainz user token | — |
| `SPOTIFY_CLIENT_ID` | Spotify app client ID | — |
| `SPOTIFY_CLIENT_SECRET` | Spotify app client secret | — |
| `SYNC_INTERVAL_MINUTES` | Periodic sync interval (0 = disabled) | `0` |

## Development

```sh
pnpm dev          # Start dev server with tsx
pnpm build        # Bundle with esbuild
pnpm start        # Run production build
pnpm test         # Run tests
pnpm typecheck    # Type-check with tsgo
pnpm lint         # Lint with Biome
pnpm lint:fix     # Auto-fix lint issues
pnpm format       # Format with Biome
pnpm db:generate  # Generate Drizzle migrations
pnpm db:migrate   # Run Drizzle migrations
```

## Tech stack

TypeScript, `@modelcontextprotocol/sdk`, Hono, `better-sqlite3` + Drizzle, Zod, pino, esbuild, Vitest, Biome.

## Deployment

Designed to run in an LXC container on a home server. Claude Desktop connects via SSE over LAN (WireGuard VPN for remote access). No public internet exposure needed.

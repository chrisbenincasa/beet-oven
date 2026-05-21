# Design: Music Intelligence MCP Server (v2)

## Context

Redesign of the Beets Music Intelligence MCP Server. The original design was Python-based with tools tightly coupled to beets and Tautulli. This redesign:
- Moves to **TypeScript + Node.js** for the reference MCP SDK, native JSON handling, and fast iteration
- Introduces a **pluggable adapter architecture** so every data source (library, listening, enrichment) is swappable
- Uses a **unified SQLite database** with a schema we control, decoupled from beets internals
- Weights **library depth over play counts** for taste signals — what you chose to own matters more than recency
- Preserves **source provenance** on all enrichment data so Claude can weigh evidence quality
- Designs for eventual public release, though immediate use is personal

### Core Use Cases
1. **Interactive query**: "I've been loving XYZ — give me similar artists/albums" — Claude pulls enrichment data with provenance and synthesizes recommendations
2. **Automated digest** (Phase 4): periodic recommendations with explanations and "where to start" guidance

---

## Tech Stack

- **Runtime**: Node.js (LTS)
- **Language**: TypeScript (strict mode)
- **MCP SDK**: `@modelcontextprotocol/sdk` — reference implementation, SSE + Streamable HTTP transport
- **HTTP Framework**: Hono — MCP SDK has built-in middleware
- **SQLite**: `better-sqlite3` — synchronous C bindings, includes FTS5
- **Query/ORM**: Drizzle — type-safe SQL, schema-as-code, supports better-sqlite3
- **Validation**: Zod — runtime validation, used by MCP SDK for tool input schemas
- **Config**: dotenvx — env var management (successor to dotenv)
- **HTTP Client**: native `fetch` (Node 18+)
- **Logging**: pino — structured JSON logging
- **Rate Limiting**: p-queue — concurrency-limited promise queue for enrichment APIs
- **Scheduling**: node-cron — periodic sync jobs
- **Testing**: Vitest
- **Linting/Formatting**: Biome
- **Dev Runner**: tsx
- **Production Build**: esbuild
- **Package Manager**: npm

---

## Architecture

```
┌──────────────────────────────────────────────────────┐
│                   MCP Tools Layer                     │
│  search · library_stats · listening_history ·  ...    │
└────────────────────────┬─────────────────────────────┘
                         │ queries
                         ▼
┌──────────────────────────────────────────────────────┐
│              Unified SQLite Database                   │
│  known_artists · library_artists · albums · tracks    │
│  artist_tags · artist_similarities · artist_relations │
│  listening_history · audio_features · sync_state      │
└────────────┬───────────┬───────────┬─────────────────┘
             │           │           │
        sync adapters    │      sync adapters
             │           │           │
     ┌───────┴──┐   ┌────┴────┐   ┌─┴──────────────┐
     │ Library  │   │Listening│   │  Enrichment     │
     │ Sources  │   │ Sources │   │  Sources        │
     ├──────────┤   ├─────────┤   ├─────────────────┤
     │ Beets*   │   │Tautulli*│   │ MusicBrainz*    │
     │ Lidarr   │   │LB scr.  │   │ Last.fm*        │
     │ ...      │   │ ...     │   │ ListenBrainz*   │
     └──────────┘   └─────────┘   │ Spotify         │
                                  │ Discogs          │
                                  │ Deej-AI          │
                                  │ ...              │
                                  └─────────────────┘
                                  (* = Phase 1-3 impl)
```

**Key principle**: MCP tools never talk to external sources directly. They query the unified DB. Sync adapters populate the DB from external sources on their own schedule (on-demand + periodic).

### Adapter Pattern

Adapters are TypeScript interfaces with concrete implementations. A factory resolves the configured adapter by name. No dynamic plugin loading — just a switch statement in the factory. The interface boundary exists from day one; the plugin machinery can be extracted if/when there are enough adapters to justify it.

```typescript
interface LibrarySource {
  name: string
  sync(db: Database, options: SyncOptions): Promise<SyncResult>
}

interface ListeningSource {
  name: string
  sync(db: Database, options: SyncOptions): Promise<SyncResult>
}

interface EnrichmentSource {
  name: string
  enrichArtist(db: Database, artistId: number): Promise<EnrichResult>
}
```

---

## Database Schema

MusicBrainz-inspired conceptual model, simplified for this use case. `known_artists` is the superset table for any artist the system encounters; `library_artists` marks which ones are in your collection. All enrichment data carries source provenance.

### Core Library Tables

```sql
CREATE TABLE known_artists (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    mbid TEXT UNIQUE,
    name TEXT NOT NULL,
    sort_name TEXT,
    type TEXT,                           -- 'person', 'group', 'orchestra', etc.
    area TEXT,                           -- origin country/city
    begin_year INTEGER,
    end_year INTEGER,
    disambiguation TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX idx_known_artists_name ON known_artists(name);
CREATE INDEX idx_known_artists_mbid ON known_artists(mbid);

CREATE TABLE library_artists (
    artist_id INTEGER PRIMARY KEY REFERENCES known_artists(id),
    first_imported_at TEXT,
    source TEXT NOT NULL                 -- 'beets', 'lidarr', etc.
);

CREATE TABLE albums (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    release_group_mbid TEXT,             -- MB release group (the album concept)
    release_mbid TEXT,                   -- MB release (the specific pressing owned)
    title TEXT NOT NULL,
    artist_id INTEGER NOT NULL REFERENCES known_artists(id),
    year INTEGER,
    original_year INTEGER,
    label TEXT,
    catalog_number TEXT,
    genre TEXT,                          -- convenience column from beets; tags are the real model
    total_tracks INTEGER,
    total_discs INTEGER,
    format TEXT,                         -- predominant format (FLAC, MP3, etc.)
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX idx_albums_artist ON albums(artist_id);
CREATE INDEX idx_albums_year ON albums(year);
CREATE INDEX idx_albums_genre ON albums(genre);
CREATE INDEX idx_albums_label ON albums(label);
CREATE INDEX idx_albums_rg_mbid ON albums(release_group_mbid);

CREATE TABLE tracks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    recording_mbid TEXT,
    title TEXT NOT NULL,
    artist_id INTEGER NOT NULL REFERENCES known_artists(id),
    album_id INTEGER REFERENCES albums(id),
    disc_number INTEGER DEFAULT 1,
    track_number INTEGER,
    duration REAL,                       -- seconds
    genre TEXT,
    format TEXT,                         -- FLAC, MP3, AAC, etc.
    bitrate INTEGER,
    sample_rate INTEGER,
    channels INTEGER,
    file_path TEXT,
    file_size INTEGER,                   -- bytes
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX idx_tracks_artist ON tracks(artist_id);
CREATE INDEX idx_tracks_album ON tracks(album_id);
CREATE INDEX idx_tracks_recording_mbid ON tracks(recording_mbid);
```

### Enrichment Tables

```sql
CREATE TABLE artist_relations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_artist_id INTEGER NOT NULL REFERENCES known_artists(id),
    target_artist_id INTEGER REFERENCES known_artists(id),
    target_mbid TEXT,
    target_name TEXT NOT NULL,
    relation_type TEXT NOT NULL,          -- 'influenced_by', 'member_of', 'collaboration', 'associated_with'
    direction TEXT NOT NULL,              -- 'forward', 'backward'
    attributes TEXT,                      -- JSON
    source TEXT NOT NULL,                 -- 'musicbrainz'
    created_at TEXT DEFAULT (datetime('now')),
    UNIQUE(source_artist_id, target_name, relation_type, source)
);
CREATE INDEX idx_artist_relations_source ON artist_relations(source_artist_id);
CREATE INDEX idx_artist_relations_target ON artist_relations(target_artist_id);

CREATE TABLE artist_tags (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    artist_id INTEGER NOT NULL REFERENCES known_artists(id),
    tag TEXT NOT NULL,
    weight REAL,                          -- 0.0-1.0 normalized
    source TEXT NOT NULL,                 -- 'lastfm', 'musicbrainz'
    created_at TEXT DEFAULT (datetime('now')),
    UNIQUE(artist_id, tag, source)
);
CREATE INDEX idx_artist_tags_artist ON artist_tags(artist_id);
CREATE INDEX idx_artist_tags_tag ON artist_tags(tag);

CREATE TABLE artist_similarities (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    artist_id INTEGER NOT NULL REFERENCES known_artists(id),
    similar_artist_id INTEGER REFERENCES known_artists(id),
    similar_mbid TEXT,
    similar_name TEXT NOT NULL,
    score REAL,                           -- 0.0-1.0 normalized
    source TEXT NOT NULL,                 -- 'lastfm', 'listenbrainz', 'deej_ai'
    created_at TEXT DEFAULT (datetime('now')),
    UNIQUE(artist_id, similar_name, source)
);
CREATE INDEX idx_artist_sim_artist ON artist_similarities(artist_id);
CREATE INDEX idx_artist_sim_similar ON artist_similarities(similar_artist_id);

CREATE TABLE audio_features (
    track_id INTEGER PRIMARY KEY REFERENCES tracks(id),
    spotify_id TEXT,
    energy REAL,
    valence REAL,
    danceability REAL,
    acousticness REAL,
    instrumentalness REAL,
    tempo REAL,
    musical_key INTEGER,                  -- 0-11 pitch class
    mode INTEGER,                         -- 0 = minor, 1 = major
    loudness REAL,
    speechiness REAL,
    source TEXT NOT NULL,                 -- 'spotify', 'essentia'
    created_at TEXT DEFAULT (datetime('now'))
);
```

### Listening Tables

Denormalized — stores names alongside FK for resilience and non-library play queryability.

```sql
CREATE TABLE listening_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    track_id INTEGER REFERENCES tracks(id),
    track_title TEXT NOT NULL,
    artist_name TEXT NOT NULL,
    album_title TEXT,
    played_at TEXT NOT NULL,              -- ISO 8601 timestamp
    duration_played REAL,                 -- seconds
    completion_pct REAL,
    source TEXT NOT NULL,                 -- 'tautulli', 'listenbrainz'
    created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX idx_listening_played_at ON listening_history(played_at);
CREATE INDEX idx_listening_artist ON listening_history(artist_name);
CREATE INDEX idx_listening_track ON listening_history(track_id);
```

### Operational Tables

```sql
CREATE TABLE sync_state (
    source TEXT PRIMARY KEY,              -- 'beets', 'tautulli', 'musicbrainz', etc.
    last_sync_at TEXT,
    records_synced INTEGER DEFAULT 0,
    status TEXT,                          -- 'success', 'error', 'in_progress'
    error_message TEXT,
    updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE enrichment_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    artist_id INTEGER NOT NULL REFERENCES known_artists(id),
    source TEXT NOT NULL,
    priority INTEGER DEFAULT 0,           -- higher = process first
    status TEXT DEFAULT 'pending',        -- 'pending', 'in_progress', 'completed', 'failed'
    attempts INTEGER DEFAULT 0,
    last_attempt_at TEXT,
    error_message TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    UNIQUE(artist_id, source)
);
```

---

## Tool Specifications

9 tools across 3 phases, down from 16 in the original design. Several original tools (`genre_distribution`, `decade_distribution`, `artist_catalog`, `track_metadata`) are subsumed by `search` + `library_stats` + Claude's own aggregation.

### Phase 1: Library Tools

#### `search`
Flexible library query with structured filters or raw beets passthrough.

**Input:**
| Param | Type | Default | Notes |
|-------|------|---------|-------|
| `query` | string? | — | Raw beets query syntax (passthrough, beets adapter only) |
| `filters` | object? | — | `{ artist?, album?, title?, genre?, year?: { min?, max? }, format?, label?, tags?: string[] }` |
| `mode` | string | required | `'track' \| 'album' \| 'artist'` |
| `limit` | number? | 50 | |
| `offset` | number? | 0 | |
| `sort` | object? | — | `{ field: string, direction: 'asc' \| 'desc' }` |

**Output:** `{ results: Track[] | Album[] | ArtistSummary[], total: number, limit: number, offset: number }`

The `tags` filter searches enrichment tags, enabling queries like "find shoegaze artists in my library" even though beets has no concept of Last.fm tags.

#### `library_stats`
Aggregate library overview.

**Input:** none

**Output:** `{ totalTracks, totalAlbums, totalArtists, formats: Record<string, number>, totalDuration, totalSize, topGenres: { genre, count }[], decadeDistribution: Record<string, number> }`

#### `sync_library`
Trigger library sync (beets → unified DB).

**Input:** `{ full?: boolean }` — full re-sync vs incremental (default: incremental)

**Output:** `{ source, recordsProcessed, newArtists, newAlbums, newTracks, updatedRecords, duration }`

### Phase 2: Listening Tools

#### `listening_history`
Flexible listening data query. Consolidates `most_played`, `recent_listens`, `listening_timeline` from original design.

**Input:**
| Param | Type | Default | Notes |
|-------|------|---------|-------|
| `artist` | string? | — | Filter by artist |
| `album` | string? | — | Filter by album |
| `period` | string? | `'month'` | `'week' \| 'month' \| 'quarter' \| 'year' \| 'all'` |
| `limit` | number? | 50 | |
| `offset` | number? | 0 | |
| `group_by` | string? | — | `'track' \| 'album' \| 'artist'` |
| `sort` | string? | `'recent'` | `'recent' \| 'most_played'` |

**Output (no group_by):** `{ plays: { trackTitle, artistName, albumTitle, playedAt, durationPlayed, completionPct, inLibrary }[], total }`

**Output (with group_by):** `{ groups: { name, playCount, totalDuration, lastPlayed, inLibrary }[], total }`

#### `artist_play_history`
Deep listening data for a specific artist.

**Input:** `{ artist: string, period?: string }` — name or MBID, default period `'year'`

**Output:** `{ artist: { name, mbid? }, totalPlays, totalDuration, firstPlayed, lastPlayed, topTracks[], topAlbums[], playsByMonth[] }`

#### `sync_listening`
Trigger Tautulli → unified DB sync.

**Input:** `{ days?: number }` — default: since last sync

**Output:** `{ source, playsImported, matchedToLibrary, unmatched, duration }`

### Phase 3: Enrichment + Recommendation Tools

#### `artist_graph`
Network view around an artist with full source provenance.

**Input:** `{ artist: string }` — name or MBID

**Output:**
```typescript
{
  artist: { name, mbid, area, type, beginYear }
  influences: {
    influencedBy: { name, mbid, inLibrary, source }[]
    influenced: { name, mbid, inLibrary, source }[]
  }
  members: { name, mbid, role, otherProjects: string[], inLibrary }[]
  collaborators: { name, mbid, context: string, inLibrary }[]
  similar: { name, mbid, score, source, inLibrary, tags: string[] }[]
  tags: { tag, weight, source }[]
}
```

Every edge carries `inLibrary` (what you already own) and `source` (evidence provenance).

#### `enrich_artist`
Trigger on-demand enrichment for a specific artist.

**Input:** `{ artist: string, sources?: string[], force?: boolean }`

**Output:** `{ artist: { name, mbid }, results: { source, status, dataPoints, error? }[] }`

#### `taste_profile`
Library-weighted taste snapshot. Primary signal is collection depth (albums owned), not play counts.

**Input:** none

**Output:**
```typescript
{
  topArtists: { name, albumsOwned, recentPlays?, score }[]
  topTags: { tag, weight, sources: string[] }[]
  collectionProfile: {
    totalArtists: number
    deepArtists: number          // 3+ albums owned
    singleAlbumArtists: number
    topLabels: { label, count }[]
    decadeDistribution: Record<string, number>
  }
  listeningTrend?: {             // only if listening data synced
    recentlyHeavy: string[]
    recentlyQuiet: string[]
  }
}
```

#### `discovery_gaps`
Artists similar to favorites but absent from library, with provenance.

**Input:** `{ limit?: number, sources?: string[], min_score?: number }`

**Output:** `{ recommendations: { artist: { name, mbid }, score, similarTo: { name, score, source }[], tags?: string[], area?: string }[] }`

---

## Enrichment Pipeline

### Source Layers

| Layer | Source | Data | Auth | Phase |
|-------|--------|------|------|-------|
| 1 | MusicBrainz | Artist metadata, relationships (influences, members, collaborations) | None (1 req/sec rate limit) | 3 |
| 2 | Last.fm | Similar artists (algorithmic), user-generated tags | Free API key | 3 |
| 2 | ListenBrainz | Similar artists (collaborative filtering from real listening data) | Free, open API | 3 |
| 3 | Spotify | Audio features per track (energy, valence, danceability, etc.) | OAuth | 4 |
| 4 | Discogs | Granular styles, label catalogs | Free API key | 4 |
| 4 | Deej-AI | Audio embedding similarity (ML) | Self-hosted | 4 |

### Pipeline Behavior

1. On library sync: queue new/unresolved artists in `enrichment_queue`
2. Background worker processes queue respecting per-source rate limits
3. On-demand via `enrich_artist` tool: immediate processing, bypasses queue
4. Staleness: re-enrich if data is older than 90 days
5. All results tracked in `enrichment_queue` with status and retry count

---

## Implementation Phases

### Phase 1: Library Foundation
- MCP server with SSE transport on port 8765
- Unified SQLite DB with schema initialization
- `BeetsLibrarySource` adapter (hybrid: direct SQLite for structured queries, CLI for raw beets passthrough)
- Tools: `search`, `library_stats`, `sync_library`
- Config management (env vars / .env)
- **Milestone**: Claude can explore and query the full beets library

### Phase 2: Listening Data
- `TautulliListeningSource` adapter
- Tools: `listening_history`, `artist_play_history`, `sync_listening`
- **Milestone**: Claude can cross-reference library ownership with listening habits

### Phase 3: Enrichment + Recommendations
- Enrichment source adapters: `MusicBrainzSource`, `LastFmSource`, `ListenBrainzSource`
- Enrichment queue + background worker with rate limiting
- Tools: `artist_graph`, `enrich_artist`, `taste_profile`, `discovery_gaps`
- **Milestone**: Claude can make informed recommendations with provenance

### Phase 4: Digest + Extensions
- Automated digest as a Claude workflow (Claude composes across existing tools, not a separate tool)
- Scheduling via Claude Code routines
- Additional enrichment sources (Spotify, Discogs, Deej-AI)
- FTS5 for full-text search across the unified DB

---

## Configuration

```typescript
interface Config {
  mcpPort: number                       // default 8765
  dbPath: string                        // unified SQLite DB path

  library: {
    type: 'beets'
    dbPath?: string                     // beets library.db path
    configPath?: string                 // beets config.yaml
  }

  listening?: {
    type: 'tautulli'
    url: string
    apiKey: string
  }

  enrichment?: {
    musicbrainz?: { enabled: boolean }
    lastfm?: { apiKey: string }
    listenbrainz?: { token?: string }
    spotify?: { clientId: string, clientSecret: string }
  }

  sync?: {
    periodicInterval?: number           // minutes, 0 = disabled
  }
}
```

All secrets via environment variables. No hardcoded keys.

---

## Verification

### Phase 1
1. Start MCP server, connect from Claude Desktop over SSE
2. `sync_library` — verify beets data appears in unified DB
3. `search` with structured filters: `{ filters: { artist: "Radiohead" }, mode: "album" }`
4. `search` with raw passthrough: `{ query: "artist:radiohead year:2000..2010", mode: "track" }`
5. `library_stats` — verify totals match beets library
6. Pagination: `search` with `limit: 10` then `offset: 10` — verify no overlap

### Phase 2
7. `sync_listening` — verify Tautulli plays appear in DB
8. `listening_history` with `sort: 'recent'` — verify recent plays
9. `listening_history` with `group_by: 'artist', sort: 'most_played'` — verify aggregation
10. `artist_play_history` for a known artist — verify play data

### Phase 3
11. `enrich_artist` for a known artist — verify MB + Last.fm data populates
12. `artist_graph` — verify influences, similar, tags all carry `source` fields
13. `taste_profile` — verify library depth weighting (artist with 5 albums scores higher than artist with 1 album and more plays)
14. `discovery_gaps` — verify recommended artists are NOT in library and have provenance

# MCP Tool Contracts: Phase 2 Listening Tools

## `sync_listening`

Triggers on-demand sync of play history from Tautulli into the unified database.

### Input Schema

```typescript
{
  days?: number    // Limit sync to plays from the last N days. Default: since last sync (incremental).
  full?: boolean   // Force full re-sync, ignoring last sync timestamp. Default: false.
}
```

### Output (success)

```json
{
  "source": "tautulli",
  "playsImported": 142,
  "matchedToLibrary": 128,
  "unmatched": 14,
  "duplicatesSkipped": 3,
  "durationMs": 2340
}
```

### Output (error)

```json
{
  "error": "Tautulli connection failed: ECONNREFUSED http://localhost:8181"
}
```

### Behavior

- Default: incremental sync — fetches plays after the last successful sync timestamp
- `days` parameter overrides: fetches plays from `now - days` regardless of last sync
- `full: true`: re-syncs all available history, upserting to avoid duplicates
- Sets `sync_state.status = 'in_progress'` at start
- On success: updates `sync_state` with new timestamp and `'success'` status
- On error: leaves `last_sync_at` unchanged, sets `'error'` status with message
- Returns structured JSON, never prose

---

## `listening_history`

Flexible query over synced listening data. Supports filtering, grouping, sorting, and pagination.

### Input Schema

```typescript
{
  artist?: string           // Filter by artist name (case-insensitive partial match)
  album?: string            // Filter by album title (case-insensitive partial match)
  period?: 'week' | 'month' | 'quarter' | 'year' | 'all'  // Time window. Default: 'month'
  group_by?: 'track' | 'album' | 'artist'                  // Aggregate results
  sort?: 'recent' | 'most_played'                           // Sort order. Default: 'recent'
  limit?: number            // Max results. Default: 50. Max: 500.
  offset?: number           // Pagination offset. Default: 0.
}
```

### Output (ungrouped — no `group_by`)

```json
{
  "plays": [
    {
      "trackTitle": "Everything In Its Right Place",
      "artistName": "Radiohead",
      "albumTitle": "Kid A",
      "playedAt": "2026-05-28T14:30:00Z",
      "durationPlayed": 258.4,
      "completionPct": 100,
      "inLibrary": true
    }
  ],
  "total": 142,
  "limit": 50,
  "offset": 0
}
```

### Output (grouped — with `group_by`)

```json
{
  "groups": [
    {
      "name": "Radiohead",
      "playCount": 47,
      "totalDuration": 12840.5,
      "lastPlayed": "2026-05-28T14:30:00Z",
      "inLibrary": true
    }
  ],
  "total": 85,
  "limit": 50,
  "offset": 0
}
```

### Behavior

- Queries the `listening_history` table in the unified DB, never Tautulli directly
- `period` computes a start date relative to now: `week` = 7 days, `month` = 30 days, `quarter` = 90 days, `year` = 365 days, `all` = no filter
- `inLibrary` is derived from `track_id IS NOT NULL`
- `sort: 'recent'` orders by `played_at DESC`; `sort: 'most_played'` orders by `COUNT(*) DESC` (requires `group_by`)
- When `sort: 'most_played'` is used without `group_by`, falls back to `sort: 'recent'`
- Artist/album filters use `LIKE %term%` for partial matching, case-insensitive via SQLite `COLLATE NOCASE`
- Returns structured JSON, never prose

---

## `artist_play_history`

Deep-dive into a specific artist's play profile over time.

### Input Schema

```typescript
{
  artist: string            // Artist name (required, case-insensitive match)
  period?: 'week' | 'month' | 'quarter' | 'year' | 'all'  // Default: 'all'
}
```

### Output (success)

```json
{
  "artist": {
    "name": "Radiohead",
    "mbid": "a74b1b7f-71a5-4011-9441-d0b5e4122711"
  },
  "totalPlays": 247,
  "totalDuration": 63420.5,
  "firstPlayed": "2024-03-15T09:12:00Z",
  "lastPlayed": "2026-05-28T14:30:00Z",
  "topTracks": [
    { "title": "Everything In Its Right Place", "playCount": 18, "albumTitle": "Kid A" },
    { "title": "Idioteque", "playCount": 15, "albumTitle": "Kid A" }
  ],
  "topAlbums": [
    { "title": "Kid A", "playCount": 52 },
    { "title": "In Rainbows", "playCount": 41 }
  ],
  "playsByMonth": [
    { "month": "2026-05", "playCount": 12 },
    { "month": "2026-04", "playCount": 8 }
  ]
}
```

### Output (no plays found)

```json
{
  "artist": { "name": "Unknown Artist", "mbid": null },
  "totalPlays": 0,
  "totalDuration": 0,
  "firstPlayed": null,
  "lastPlayed": null,
  "topTracks": [],
  "topAlbums": [],
  "playsByMonth": []
}
```

### Behavior

- Matches artist name case-insensitively against `listening_history.artist_name`
- If the artist exists in `known_artists`, includes their MBID
- `topTracks` and `topAlbums` return up to 10 entries each, sorted by play count descending
- `playsByMonth` returns all months with at least one play, sorted chronologically
- When `period` is specified, all aggregated stats reflect only plays within that window
- Returns empty result (not an error) when no plays are found
- Returns structured JSON, never prose

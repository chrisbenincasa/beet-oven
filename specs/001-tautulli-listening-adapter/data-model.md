# Data Model: Tautulli Listening Adapter

## Entities

### Play Record (existing table: `listening_history`)

A single listening event from Tautulli, stored in the unified database.

| Field | Type | Nullable | Source | Notes |
|-------|------|----------|--------|-------|
| `id` | INTEGER PK | No | Auto | Autoincrement |
| `track_id` | INTEGER FK → tracks | Yes | Derived | Resolved via MBID or name matching; null if no library match |
| `track_title` | TEXT | No | Tautulli `title` | Always stored regardless of track_id match |
| `artist_name` | TEXT | No | Tautulli `grandparent_title` | Always stored regardless of track_id match |
| `album_title` | TEXT | Yes | Tautulli `parent_title` | Null if Tautulli doesn't provide it |
| `played_at` | TEXT (ISO 8601) | No | Tautulli `date` (unix → ISO) | Converted from unix timestamp |
| `duration_played` | REAL | Yes | Tautulli `duration` | Seconds of actual playback |
| `completion_pct` | REAL | Yes | Tautulli `percent_complete` | 0-100 scale from Tautulli |
| `source` | TEXT | No | Literal `'tautulli'` | Source provenance |
| `created_at` | TEXT (ISO 8601) | No | Auto | Row creation time |

**Uniqueness constraint** (new): `UNIQUE(artist_name, track_title, played_at)` — enforces deduplication at the DB level.

**Indexes** (existing):
- `idx_listening_played_at` on `played_at`
- `idx_listening_artist` on `artist_name`
- `idx_listening_track` on `track_id`

### Sync State (existing table: `sync_state`)

Tracks sync progress and enables incremental sync.

| Field | Type | Source | Notes |
|-------|------|--------|-------|
| `source` | TEXT PK | Literal `'tautulli'` | Adapter identifier |
| `last_sync_at` | TEXT (ISO 8601) | Set on success | Used to derive `after` param for incremental sync |
| `records_synced` | INTEGER | Computed | Total plays imported in last sync |
| `status` | TEXT | Set by adapter | `'in_progress'`, `'success'`, `'error'` |
| `error_message` | TEXT | Set on error | Null on success |
| `updated_at` | TEXT (ISO 8601) | Auto | Last state change |

### MBID Cache (in-memory, per-sync-run)

Caches MusicBrainz IDs and resolved library track IDs by Plex rating key to avoid redundant `get_metadata` API calls.

| Field | Type | Notes |
|-------|------|-------|
| `ratingKey` | number (Map key) | Plex track rating key |
| `recordingMbid` | string \| null | MusicBrainz recording ID extracted from `get_metadata` |
| `artistMbid` | string \| null | MusicBrainz artist ID |
| `trackId` | number \| null | Resolved `tracks.id` from the unified DB |

Not persisted — rebuilt each sync run. Justified because the cache is O(unique tracks) not O(total plays), and Tautulli is local (fast API calls).

## Relationships

```
listening_history.track_id ──→ tracks.id (optional FK)
                                  │
                                  ├──→ tracks.artist_id ──→ known_artists.id
                                  └──→ tracks.album_id ──→ albums.id

sync_state.source = 'tautulli' (no FK, just a convention)
```

- A play record **may** link to a library track (`track_id` is nullable)
- Plays for tracks **not** in the library are still queryable via `artist_name` and `track_title` text fields
- The `inLibrary` flag in query results is derived from `track_id IS NOT NULL`

## State Transitions

### Sync State Machine

```
[no row] ──sync start──→ in_progress ──success──→ success
                              │                      │
                              └──error──→ error       │
                                           │          │
                                           └──retry───┘
```

- `last_sync_at` only updates on `success`
- `error_message` clears on next successful sync
- `records_synced` reflects the most recent sync count

## Validation Rules

- `track_title` and `artist_name` are required — plays missing either are skipped during import and logged as warnings (per spec edge case)
- `album_title` is optional — null if Tautulli doesn't provide it
- `played_at` must be a valid ISO 8601 timestamp
- `duration_played` and `completion_pct` are optional — null if Tautulli doesn't provide them
- `source` is always `'tautulli'` for this adapter
- Duplicate detection uses case-insensitive comparison on `artist_name` and `track_title` with exact match on `played_at`

## Schema Migration

One migration needed: add a unique index on `listening_history` for deduplication support.

```sql
CREATE UNIQUE INDEX idx_listening_dedup
  ON listening_history(artist_name, track_title, played_at);
```

This is the only schema change. All required columns already exist in the Drizzle schema (`src/db/schema.ts`).

# Research: Tautulli Listening Adapter

## Decision 1: Tautulli API Interaction Pattern

**Decision**: Use `get_history` with `media_type=track` as the primary endpoint, paginating via `start`/`length` parameters. Use `after` parameter for incremental sync (ISO date string of last sync).

**Rationale**: `get_history` returns all the metadata we need per play (track title, artist name, album title, timestamps, duration, completion percentage) in a single paginated call. The `media_type=track` filter excludes video content at the API level, avoiding client-side filtering. The `after` parameter supports date-based incremental sync natively.

**Alternatives considered**:
- Polling `get_activity` for real-time tracking — overkill for on-demand sync, adds complexity
- Using `get_recently_added` — wrong endpoint, tracks library additions not play history

## Decision 2: MusicBrainz ID Extraction Strategy

**Decision**: Extract MBIDs from Tautulli's `get_metadata` endpoint using `rating_key` per unique track. Cache lookups in a Map keyed by `rating_key` to avoid redundant API calls during a single sync run.

**Rationale**: The `get_history` response includes `guid` (Plex's internal GUID like `plex://track/...`) but does not reliably include the `guids` array with external identifiers (MusicBrainz, etc.). The `get_metadata` endpoint returns a `guids` array for any item, which contains entries like `mbid://recording/<uuid>` for tracks. Since the same track appears in many play records, caching by `rating_key` means we only call `get_metadata` once per unique track, not once per play.

**Alternatives considered**:
- Parsing the Plex `guid` field directly — format is `plex://track/<hash>`, not a MusicBrainz ID
- Skipping MBID extraction entirely and relying only on name matching — loses the primary matching advantage outlined in the spec
- Batch MBID resolution as a post-sync step — adds a second pass and complicates error handling; inline resolution with caching is simpler

## Decision 3: Deduplication Strategy

**Decision**: Use `(artist_name, track_title, played_at)` as the composite uniqueness key. Before inserting, check for an existing row with these three fields matching (case-insensitive for names, exact for timestamp). On full re-sync, use `INSERT ... ON CONFLICT DO UPDATE` via a unique index on these columns.

**Rationale**: Tautulli does not expose a stable, unique play ID that persists across API calls. The combination of who played what and when is the natural unique identifier for a listening event. The spec explicitly confirms this: "deduplication is based on the unique combination of track title, artist name, and played-at timestamp." Adding a unique index enforces this at the database level and enables efficient upsert for full re-syncs.

**Alternatives considered**:
- Using Tautulli's `row_id` or `reference_id` — these are internal to Tautulli and could change across Tautulli DB rebuilds
- Hash-based dedup (hash of artist+track+timestamp) — adds a column and hashing step without clear benefit over the composite index
- Time-window dedup (skip plays within N seconds of each other) — the spec explicitly says rapid successive plays should each be recorded

## Decision 4: Library Track Matching Strategy

**Decision**: Two-tier matching executed inline during sync:
1. **Primary (MBID)**: Extract `recording_mbid` from Tautulli metadata → match against `tracks.recording_mbid` in the unified DB
2. **Fallback (name)**: Case-insensitive exact match on `artist_name = known_artists.name` AND `track_title = tracks.title`, joining through `tracks.artist_id`

Cache resolved `track_id` values by `rating_key` alongside MBID lookups.

**Rationale**: MBIDs are the canonical foreign key per the project's design decisions. Name matching handles tracks where Plex doesn't have MusicBrainz metadata. Case-insensitive exact match (not fuzzy) avoids false positives — the beets library has authoritative names, and Plex metadata should be close enough for exact matching to work in most cases.

**Alternatives considered**:
- Fuzzy matching (Levenshtein distance, trigrams) — high false positive risk, complexity not justified for Phase 2
- Matching only on MBID — would leave too many plays unmatched if Plex metadata is incomplete
- Deferred matching (import first, match later) — complicates the data model and query layer; inline matching keeps the sync self-contained

## Decision 5: Sync State and Error Handling

**Decision**: Use the existing `sync_state` table with source `'tautulli'`. Set status to `'in_progress'` at sync start, update to `'success'` or `'error'` on completion. On error, preserve the previous `last_sync_at` so the next incremental sync retries from the same point. Wrap the entire sync in a transaction so partial failures don't corrupt data.

**Rationale**: The existing `sync_state` infrastructure (used by the beets adapter) provides exactly what we need. The spec requires that errors "do not update the last-sync timestamp" and "leave existing data intact" — a transaction with rollback-on-error achieves both.

**Alternatives considered**:
- Per-page checkpointing (update sync state after each API page) — adds complexity, and Tautulli is local so full-sync speed is not a concern
- Separate error log table — overkill for Phase 2; the `error_message` field in `sync_state` is sufficient

## Decision 6: Schema Changes

**Decision**: Add a unique index on `listening_history(artist_name, track_title, played_at)` to enforce deduplication at the DB level. No new tables needed — the existing `listening_history` and `sync_state` tables already have the required columns.

**Rationale**: The Drizzle schema already defines `listening_history` with all needed columns (track_id, track_title, artist_name, album_title, played_at, duration_played, completion_pct, source). The only missing piece is the uniqueness constraint for upsert support. Adding a unique index is a non-breaking migration.

**Alternatives considered**:
- Adding a `tautulli_row_id` column for external ID tracking — fragile, tied to Tautulli internals
- Creating a separate `tautulli_plays` staging table — unnecessary indirection; the unified schema already handles this

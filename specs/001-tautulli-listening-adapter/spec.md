# Feature Specification: Tautulli Listening Adapter

**Feature Branch**: `001-tautulli-listening-adapter`

**Created**: 2026-05-22

**Status**: Draft

**Input**: User description: "Implement the first listening adapter using Tautulli as the source for Phase 2 of the Music Intelligence MCP Server."

## User Scenarios & Testing

### User Story 1 - Sync Listening History from Tautulli (Priority: P1)

As a music library owner using Plex/Plexamp, I want to import my listening history from Tautulli into the unified database so that Claude can reference what I've actually been playing when making recommendations and answering questions about my habits.

**Why this priority**: Without synced listening data, none of the other listening tools have data to operate on. This is the foundational capability that enables all Phase 2 features.

**Independent Test**: Trigger a sync, then query the database directly to confirm play records were imported with correct metadata (track title, artist, album, timestamps, duration, completion percentage).

**Acceptance Scenarios**:

1. **Given** a configured Tautulli instance with play history, **When** the user triggers a listening sync for the first time, **Then** the system imports all available play records into the unified database with track title, artist name, album title, played-at timestamp, duration played, and completion percentage.
2. **Given** a previous sync has already been performed, **When** the user triggers an incremental sync, **Then** only plays newer than the last sync are imported, and no duplicate records are created.
3. **Given** a previously synced database, **When** the user triggers a full sync, **Then** all available play records are re-imported, updating existing records without creating duplicates.
4. **Given** Tautulli contains plays for tracks that exist in the library, **When** a sync completes, **Then** those play records are linked to the corresponding library track by matching MusicBrainz IDs extracted from Plex metadata, falling back to case-insensitive artist name + track title when MBIDs are unavailable.
5. **Given** Tautulli contains plays for tracks not in the library (e.g., played via shared libraries or since-removed media), **When** a sync completes, **Then** those plays are still imported with their text metadata (artist name, track title, album title) but without a library track link.

---

### User Story 2 - Browse Recent and Most-Played Listening History (Priority: P1)

As a user conversing with Claude about my music, I want to query my listening history flexibly — by recency, by play count, filtered by artist or album, and grouped by track/album/artist — so Claude can answer questions like "what have I been listening to this week?" or "who are my most-played artists this year?"

**Why this priority**: This is the primary user-facing value of Phase 2. Without a flexible query tool, the synced data is inaccessible to Claude.

**Independent Test**: After syncing, ask Claude to show recent listens, most-played artists this month, and listening history for a specific album. Verify results match expected data from Tautulli.

**Acceptance Scenarios**:

1. **Given** listening data has been synced, **When** the user queries recent listens with no filters, **Then** the system returns the most recent plays sorted by played-at timestamp descending, with pagination support.
2. **Given** listening data has been synced, **When** the user queries with `group_by: 'artist'` and `sort: 'most_played'`, **Then** the system returns artists ranked by total play count within the specified period, including play count, total duration, and last-played date.
3. **Given** listening data has been synced, **When** the user filters by a specific artist name, **Then** only plays matching that artist are returned.
4. **Given** listening data has been synced, **When** the user queries with a period filter (e.g., `'week'`, `'month'`, `'year'`), **Then** only plays within that time window are returned.
5. **Given** grouped results are returned, **When** a result corresponds to an artist/album/track in the library, **Then** the result includes an `inLibrary` flag set to true.

---

### User Story 3 - Deep-Dive into a Specific Artist's Play History (Priority: P2)

As a user exploring my relationship with a particular artist, I want to see a comprehensive play profile — total plays, first and last played dates, top tracks, top albums, and plays over time — so Claude can reason about how my listening to that artist has evolved.

**Why this priority**: This enriches the conversational experience but depends on the foundational sync and query capabilities from P1 stories. It enables more nuanced questions like "when did I start listening to this artist?" or "what's my most-played album by them?"

**Independent Test**: Request play history for a known artist and verify the response includes all expected fields: total plays, duration, first/last played, top tracks with play counts, top albums with play counts, and monthly play breakdown.

**Acceptance Scenarios**:

1. **Given** listening data for an artist exists, **When** the user requests that artist's play history by name, **Then** the system returns total plays, total duration, first-played date, last-played date, top tracks (ranked by play count), top albums (ranked by play count), and a month-by-month play breakdown.
2. **Given** listening data exists for an artist who is also in the library, **When** the user requests that artist's play history, **Then** the response includes the artist's MBID if available.
3. **Given** no listening data exists for the requested artist, **When** the user requests that artist's play history, **Then** the system returns an empty result indicating no plays found, rather than an error.
4. **Given** listening data for an artist spans multiple years, **When** the user specifies a period filter, **Then** only plays within that period are included in the aggregated statistics and monthly breakdown.

---

### Edge Cases

- What happens when Tautulli is unreachable during a sync attempt? The system reports a clear error with connection details, does not update the last-sync timestamp, and leaves existing data intact.
- What happens when Tautulli returns plays with missing or malformed metadata (e.g., no artist name)? Plays missing required fields (track title, artist name) are skipped and logged as warnings. Plays missing optional fields (album title, duration) are imported with those fields null.
- What happens when the same track is played multiple times in rapid succession? Each play is recorded as a separate entry — deduplication is based on the unique combination of track title, artist name, and played-at timestamp.
- What happens when the Tautulli API key is invalid or expired? The sync fails immediately with a clear authentication error message and does not update sync state.
- What happens when the configured Tautulli instance has no music history (only video)? The sync completes successfully with zero plays imported, since the adapter filters to music media type only.

## Requirements

### Functional Requirements

- **FR-001**: System MUST sync all play history from Tautulli into the unified database regardless of completion percentage, importing track title, artist name, album title, played-at timestamp, duration played, and completion percentage for each play. No minimum threshold is applied — completion data is preserved for downstream interpretation.
- **FR-002**: System MUST support incremental sync (only new plays since last sync) as the default behavior, and full re-sync as an explicit option.
- **FR-003**: System MUST filter Tautulli history to music media only, excluding video and other media types.
- **FR-004**: System MUST match imported plays to existing library tracks by extracting MusicBrainz IDs from Tautulli/Plex metadata and matching against the unified DB's MBIDs (recording MBID for tracks, artist MBID for artists). When MBIDs are unavailable, the system MUST fall back to case-insensitive exact match on artist name + track title. Text metadata (artist name, track title, album title) is always preserved regardless of match outcome.
- **FR-005**: System MUST track sync state (last sync timestamp, records synced, status, errors) so incremental syncs and diagnostics are reliable.
- **FR-006**: System MUST provide a `listening_history` tool that supports filtering by artist, album, and time period; grouping by track, album, or artist; sorting by recency or play count; and pagination.
- **FR-007**: System MUST provide an `artist_play_history` tool that returns a comprehensive play profile for a given artist, including total plays, total duration, first/last played dates, top tracks, top albums, and monthly play breakdown.
- **FR-008**: System MUST provide a `sync_listening` tool that triggers on-demand sync from Tautulli, accepting an optional `days` parameter to limit the sync window.
- **FR-009**: System MUST record the source provenance (`'tautulli'`) on all imported listening records.
- **FR-010**: System MUST handle Tautulli API errors gracefully, reporting clear error messages without corrupting existing data or sync state.

### Key Entities

- **Play Record**: A single listening event — links a track (by title/artist text and optionally by library track ID) to a point in time, with duration and completion data. Carries source provenance.
- **Sync State**: Tracks when each source was last synced, how many records were processed, and whether the last sync succeeded or failed. Used to drive incremental sync logic.
- **Artist Play Profile**: An aggregated view of all plays for a given artist — total counts, date range, top tracks/albums, and temporal distribution. Computed at query time, not stored.

## Success Criteria

### Measurable Outcomes

- **SC-001**: Users can import their full Tautulli listening history in a single sync operation and see all plays reflected in query results.
- **SC-002**: Incremental syncs complete without importing duplicate records — running sync twice in a row with no new plays produces zero new imports on the second run.
- **SC-003**: Users can retrieve their most-played artists, albums, or tracks for any time period (week, month, quarter, year, all-time) within a single tool call.
- **SC-004**: Users can ask Claude about a specific artist's play history and receive a complete profile (total plays, date range, top tracks, monthly trend) in one response.
- **SC-005**: Plays for tracks in the user's library are correctly linked, enabling cross-referencing between library data and listening data (e.g., "artists I own albums by but never play").
- **SC-006**: Plays for tracks not in the library are still queryable by artist and track name, so no listening data is lost due to library mismatches.

## Clarifications

### Session 2026-05-22

- Q: How should imported plays be matched to library tracks — string comparison or something more robust? → A: Derive MusicBrainz IDs from Tautulli/Plex metadata and match against the unified DB's MBIDs. Fall back to case-insensitive name matching only when MBIDs are unavailable.
- Q: Should there be a minimum play completion threshold to filter out skips during import? → A: No threshold — import all plays regardless of completion. Store completion_pct and let Claude interpret play quality contextually.
- Q: Should the listening adapter support periodic background sync in Phase 2, or is on-demand sufficient? → A: On-demand only for Phase 2. Claude or the user triggers sync explicitly via the `sync_listening` tool. Periodic background sync deferred to a later phase.

## Assumptions

- Tautulli is running and accessible over the local network at the URL specified in configuration, with a valid API key.
- Tautulli's `get_history` API endpoint provides sufficient metadata per play: track title, artist name, album title, timestamp, duration, and media type.
- Plex stores MusicBrainz GUIDs in its track/artist metadata, and Tautulli exposes these in its API responses. These are the primary matching key against the unified DB. For tracks without MBIDs, Plex metadata is assumed consistent enough with beets metadata for case-insensitive name matching.
- Tautulli retains full play history (no automatic pruning) — the system does not need to handle partial history windows.
- A single Tautulli instance is in use — multi-server federation is out of scope.
- Rate limiting is not a concern for the Tautulli API since it is self-hosted on the local network.
- Periodic background sync is out of scope for Phase 2 — all syncs are triggered on-demand via the `sync_listening` tool.

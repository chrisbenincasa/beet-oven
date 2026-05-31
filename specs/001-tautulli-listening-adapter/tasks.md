# Tasks: Tautulli Listening Adapter

**Input**: Design documents from `/specs/001-tautulli-listening-adapter/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/

**Tests**: Not explicitly requested in the feature specification. Test tasks are not included.

**Organization**: Tasks are grouped by user story to enable independent implementation and testing of each story.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (e.g., US1, US2, US3)
- Include exact file paths in descriptions

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Schema migration and shared types needed across all user stories

- [ ] T001 Add unique dedup index on `listening_history(artist_name, track_title, played_at)` in src/db/schema.ts
- [ ] T002 [P] Add listening-related types (TautulliHistoryItem, TautulliMetadata, sync result types) in src/models/types.ts
- [ ] T003 [P] Generate Drizzle migration for the unique dedup index in drizzle/

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Tautulli API client and adapter implementation — MUST be complete before any MCP tool can work

**CRITICAL**: No user story work can begin until this phase is complete

- [ ] T004 Implement TautulliClient (getHistory, getMetadata) with fetch-based HTTP calls in src/adapters/listening/tautulli.ts
- [ ] T005 Implement MBID extraction logic (parse `mbid://recording/<uuid>` and `mbid://artist/<uuid>` from guids array) in src/adapters/listening/tautulli.ts
- [ ] T006 Implement library track matching (MBID match against tracks.recording_mbid, fallback to case-insensitive artist_name + track_title) in src/adapters/listening/tautulli.ts
- [ ] T007 Implement in-memory MBID cache (Map keyed by rating_key storing recordingMbid, artistMbid, trackId) in src/adapters/listening/tautulli.ts
- [ ] T008 Implement TautulliListeningSource.sync() method with pagination, dedup via ON CONFLICT DO UPDATE, sync state management, and transaction wrapping in src/adapters/listening/tautulli.ts
- [ ] T009 Update createListeningSource factory to instantiate TautulliListeningSource with logger parameter in src/adapters/factory.ts

**Checkpoint**: Tautulli adapter is functional — can sync plays into the unified DB via direct function call

---

## Phase 3: User Story 1 - Sync Listening History from Tautulli (Priority: P1) MVP

**Goal**: Users can trigger an on-demand sync from Tautulli via the `sync_listening` MCP tool, importing play records into the unified database with library track matching

**Independent Test**: Call `sync_listening` tool via MCP client, then query `listening_history` table directly to confirm plays were imported with correct metadata, deduplication works on re-sync, and library matches are resolved

### Implementation for User Story 1

- [ ] T010 [US1] Implement `sync_listening` MCP tool (accepts `days` and `full` params, delegates to ListeningSource.sync(), returns structured JSON result) in src/tools/listening.ts
- [ ] T011 [US1] Wire listening source creation and registerListeningTools into MCP server startup in src/index.ts

**Checkpoint**: `sync_listening` tool is callable via MCP. Full sync, incremental sync, and days-limited sync all work. Duplicate plays are upserted, not duplicated.

---

## Phase 4: User Story 2 - Browse Recent and Most-Played Listening History (Priority: P1)

**Goal**: Users can query listening data flexibly — by recency, play count, filtered by artist/album, grouped by track/album/artist — via the `listening_history` MCP tool

**Independent Test**: After syncing, call `listening_history` with various filter/group/sort combinations and verify results match expected data. Test ungrouped recent plays, grouped by artist sorted by most_played, artist filter, and period filter.

### Implementation for User Story 2

- [ ] T012 [US2] Implement `listening_history` MCP tool with Zod input schema (artist, album, period, group_by, sort, limit, offset) in src/tools/listening.ts
- [ ] T013 [US2] Implement ungrouped query path: filter by artist/album (LIKE + COLLATE NOCASE), period (week/month/quarter/year/all), sort by recent, paginate, derive inLibrary flag in src/tools/listening.ts
- [ ] T014 [US2] Implement grouped query path: GROUP BY track/album/artist, COUNT + SUM aggregations, sort by most_played or recent, derive inLibrary flag in src/tools/listening.ts

**Checkpoint**: `listening_history` tool returns correct results for all filter/group/sort combinations. `most_played` without `group_by` falls back to `recent`.

---

## Phase 5: User Story 3 - Deep-Dive Artist Play History (Priority: P2)

**Goal**: Users can request a comprehensive play profile for any artist — total plays, date range, top tracks, top albums, monthly breakdown — via the `artist_play_history` MCP tool

**Independent Test**: Call `artist_play_history` for a known artist and verify response includes all expected fields. Test with period filter and with an unknown artist (should return empty result, not error).

### Implementation for User Story 3

- [ ] T015 [US3] Implement `artist_play_history` MCP tool with Zod input schema (artist required, period optional) in src/tools/listening.ts
- [ ] T016 [US3] Implement artist profile aggregation: total plays, total duration, first/last played, MBID lookup from known_artists in src/tools/listening.ts
- [ ] T017 [US3] Implement top tracks (top 10 by play count with album title) and top albums (top 10 by play count) sub-queries in src/tools/listening.ts
- [ ] T018 [US3] Implement plays-by-month breakdown (strftime grouping, chronological sort) in src/tools/listening.ts

**Checkpoint**: `artist_play_history` returns a complete profile for known artists, respects period filter, and returns empty result (not error) for unknown artists.

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Validation, error handling edge cases, and end-to-end verification

- [ ] T019 [P] Verify Tautulli connection error handling — unreachable server returns clear error message, does not update sync state in src/adapters/listening/tautulli.ts
- [ ] T020 [P] Verify invalid API key handling — authentication failure returns clear error, does not update sync state in src/adapters/listening/tautulli.ts
- [ ] T021 [P] Verify skip-and-warn behavior for plays missing required fields (track_title, artist_name) in src/adapters/listening/tautulli.ts
- [ ] T022 Run quickstart.md validation — start server, sync listening data, query with all three tools, verify expected outputs

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — can start immediately
- **Foundational (Phase 2)**: Depends on Phase 1 (T001 for dedup index, T002 for types) — BLOCKS all user stories
- **User Story 1 (Phase 3)**: Depends on Phase 2 (adapter must exist before tool can delegate to it)
- **User Story 2 (Phase 4)**: Depends on Phase 2 (needs data in DB). Independent of US1 (can query even with manually inserted test data), but in practice US1 provides the data
- **User Story 3 (Phase 5)**: Depends on Phase 2. Independent of US1/US2 but uses same data
- **Polish (Phase 6)**: Depends on all user stories being complete

### User Story Dependencies

- **User Story 1 (P1)**: Depends on Foundational only. No dependencies on other stories.
- **User Story 2 (P1)**: Depends on Foundational only. Logically follows US1 (needs synced data) but is independently testable.
- **User Story 3 (P2)**: Depends on Foundational only. Logically follows US1 but is independently testable.

### Within Each User Story

- Models/types before services
- Services before tools
- Core implementation before integration
- Story complete before moving to next priority

### Parallel Opportunities

- T001, T002, T003 can all run in parallel (Phase 1)
- T019, T020, T021 can all run in parallel (Phase 6)
- US2 and US3 tools are in the same file but different functions — implement sequentially within the file
- Phase 2 tasks (T004-T008) are in the same file and build on each other — implement sequentially

---

## Parallel Example: Phase 1

```bash
# Launch all setup tasks together:
Task: "Add unique dedup index in src/db/schema.ts"
Task: "Add listening-related types in src/models/types.ts"
Task: "Generate Drizzle migration in drizzle/"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1: Setup (T001-T003)
2. Complete Phase 2: Foundational (T004-T009)
3. Complete Phase 3: User Story 1 (T010-T011)
4. **STOP and VALIDATE**: Trigger sync via MCP client, verify plays in DB
5. Deploy/demo if ready — sync capability alone is valuable

### Incremental Delivery

1. Setup + Foundational -> Adapter ready
2. Add User Story 1 -> Sync works -> Deploy (MVP!)
3. Add User Story 2 -> Flexible queries work -> Deploy
4. Add User Story 3 -> Artist deep-dive works -> Deploy
5. Each story adds value without breaking previous stories

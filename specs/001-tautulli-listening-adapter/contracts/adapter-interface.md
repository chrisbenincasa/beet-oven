# Adapter Interface Contract: ListeningSource

## Interface (existing, in `src/adapters/types.ts`)

```typescript
export interface ListeningSource {
  name: string;
  sync(
    db: Db,
    options: SyncOptions & { days?: number },
  ): Promise<{
    source: string;
    playsImported: number;
    matchedToLibrary: number;
    unmatched: number;
    durationMs: number;
  }>;
}
```

The interface is already defined. The Tautulli implementation must conform to it.

## TautulliListeningSource Implementation

### Constructor

```typescript
class TautulliListeningSource implements ListeningSource {
  readonly name = 'tautulli';

  constructor(
    private baseUrl: string,   // e.g., "http://localhost:8181"
    private apiKey: string,
    private logger: Logger,
  ) {}
}
```

### sync() Method

**Inputs**:
- `db: Db` — Drizzle database instance
- `options.full?: boolean` — Force full re-sync
- `options.days?: number` — Limit sync window to last N days

**Behavior**:
1. Set `sync_state` to `'in_progress'`
2. Determine start date: `options.days` → `now - days`; otherwise `sync_state.last_sync_at`; `options.full` → no date filter
3. Paginate through `get_history?media_type=track&after=<date>&length=100`
4. For each page of plays:
   a. Skip plays missing `title` or `grandparent_title` (log warning)
   b. For each unique `rating_key`, call `get_metadata` to extract MBIDs (cached per sync run)
   c. Resolve library `track_id` via MBID match → name fallback
   d. Insert into `listening_history` with `ON CONFLICT DO UPDATE`
5. On success: update `sync_state` with timestamp and counts
6. On error: rollback, set `sync_state` to `'error'` with message

**Returns**: `{ source, playsImported, matchedToLibrary, unmatched, durationMs }`

## Tautulli API Client (internal)

Not a public interface — internal to the adapter implementation. Wraps Tautulli HTTP calls.

### Methods

```typescript
interface TautulliClient {
  getHistory(params: {
    mediaType: 'track';
    after?: string;       // ISO date string
    start?: number;       // Pagination offset
    length?: number;      // Page size (default 100)
  }): Promise<{
    recordsTotal: number;
    data: TautulliHistoryItem[];
  }>;

  getMetadata(ratingKey: number): Promise<TautulliMetadata>;
}
```

### TautulliHistoryItem (API response shape)

```typescript
interface TautulliHistoryItem {
  date: number;                    // Unix timestamp
  duration: number;                // Seconds played
  media_type: string;              // "track"
  rating_key: number;              // Plex track ID
  parent_rating_key: number;       // Plex album ID
  grandparent_rating_key: number;  // Plex artist ID
  title: string;                   // Track title
  parent_title: string;            // Album title
  grandparent_title: string;       // Artist name
  guid: string;                    // Plex GUID
  percent_complete: number;        // 0-100
}
```

### TautulliMetadata (API response shape, relevant fields)

```typescript
interface TautulliMetadata {
  rating_key: string;
  title: string;
  guids: string[];    // e.g., ["mbid://recording/<uuid>", "mbid://artist/<uuid>"]
}
```

## Factory Integration

Update `src/adapters/factory.ts`:

```typescript
export function createListeningSource(config: Config, logger: Logger): ListeningSource | undefined {
  if (!config.listening) return undefined;

  switch (config.listening.type) {
    case 'tautulli':
      return new TautulliListeningSource(
        config.listening.url,
        config.listening.apiKey,
        logger,
      );
    default:
      throw new Error(`Unknown listening source type: ${config.listening.type}`);
  }
}
```

Note: the factory function signature needs `logger` added as a parameter.

# Quickstart: Tautulli Listening Adapter

## Prerequisites

- Phase 1 (Library Foundation) complete — MCP server running, beets library synced
- Tautulli running and accessible on the local network
- Tautulli API key (Settings → Web Interface → API key)
- Music play history in Tautulli (from Plex/Plexamp playback)

## Configuration

Add to your `.env` file:

```bash
TAUTULLI_URL=http://localhost:8181
TAUTULLI_API_KEY=your_api_key_here
```

## Verify Connection

Start the MCP server:

```bash
pnpm dev
```

Trigger a sync via Claude Desktop (or any MCP client):

```
Use the sync_listening tool to import my listening history
```

Or for a targeted sync:

```
Sync my last 7 days of listening history
```

## Expected First-Run Output

```json
{
  "source": "tautulli",
  "playsImported": 1247,
  "matchedToLibrary": 1089,
  "unmatched": 158,
  "duplicatesSkipped": 0,
  "durationMs": 4520
}
```

## Query Listening Data

After syncing, use the listening tools:

```
What have I been listening to this week?
→ listening_history { period: "week", sort: "recent" }

Who are my most-played artists this month?
→ listening_history { period: "month", group_by: "artist", sort: "most_played" }

Tell me about my Radiohead listening history
→ artist_play_history { artist: "Radiohead" }
```

## Troubleshooting

| Symptom | Cause | Fix |
|---------|-------|-----|
| `Tautulli connection failed` | Server unreachable | Verify `TAUTULLI_URL` and that Tautulli is running |
| `Authentication failed` | Invalid API key | Check `TAUTULLI_API_KEY` in Tautulli settings |
| `0 playsImported` | No music history | Verify music plays exist in Tautulli (not just video) |
| Low `matchedToLibrary` count | Missing MBIDs in Plex | Ensure beets-tagged music has MusicBrainz IDs; name fallback handles the rest |

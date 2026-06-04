import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Logger } from 'pino';
import { z } from 'zod';
import type { ListeningSource } from '../adapters/types.js';
import type { Db } from '../db/database.js';

const syncInputSchema = z.object({
	days: z
		.number()
		.min(1)
		.optional()
		.describe('Limit sync to plays from the last N days. Default: since last sync (incremental).'),
	full: z.boolean().default(false).describe('Force full re-sync, ignoring last sync timestamp.'),
});

const listeningHistoryInputSchema = z.object({
	artist: z.string().optional().describe('Filter by artist name (case-insensitive partial match)'),
	album: z.string().optional().describe('Filter by album title (case-insensitive partial match)'),
	period: z
		.enum(['week', 'month', 'quarter', 'year', 'all'])
		.default('month')
		.describe('Time window'),
	group_by: z
		.enum(['track', 'album', 'artist'])
		.optional()
		.describe('Aggregate results by track, album, or artist'),
	sort: z.enum(['recent', 'most_played']).default('recent').describe('Sort order'),
	limit: z.number().min(1).max(500).default(50),
	offset: z.number().min(0).default(0),
});

const artistPlayHistoryInputSchema = z.object({
	artist: z.string().describe('Artist name (required, case-insensitive match)'),
	period: z
		.enum(['week', 'month', 'quarter', 'year', 'all'])
		.default('all')
		.describe('Time window filter'),
});

function periodToDate(period: string): string | null {
	if (period === 'all') return null;
	const now = new Date();
	const days = { week: 7, month: 30, quarter: 90, year: 365 }[period];
	if (!days) return null;
	now.setDate(now.getDate() - days);
	return now.toISOString();
}

export function registerListeningTools(
	mcp: McpServer,
	db: Db,
	logger: Logger,
	listeningSource?: ListeningSource,
) {
	// --- sync_listening ---

	mcp.registerTool(
		'sync_listening',
		{
			title: 'Sync Listening History',
			description:
				'Trigger on-demand sync of play history from the configured listening source (e.g. Tautulli) into the unified database.',
			inputSchema: syncInputSchema,
		},
		async (args) => {
			if (!listeningSource) {
				return {
					content: [
						{
							type: 'text',
							text: JSON.stringify({
								error:
									'No listening source configured. Set TAUTULLI_URL and TAUTULLI_API_KEY to enable sync.',
							}),
						},
					],
					isError: true,
				};
			}

			logger.info(
				{ days: args.days, full: args.full, source: listeningSource.name },
				'sync_listening triggered',
			);

			try {
				const result = await listeningSource.sync(db, {
					full: args.full,
					days: args.days,
				});
				return {
					content: [{ type: 'text', text: JSON.stringify(result) }],
				};
			} catch (err) {
				const message = err instanceof Error ? err.message : String(err);
				logger.error({ err }, 'sync_listening failed');
				return {
					content: [{ type: 'text', text: JSON.stringify({ error: message }) }],
					isError: true,
				};
			}
		},
	);

	// --- listening_history ---

	mcp.registerTool(
		'listening_history',
		{
			title: 'Listening History',
			description:
				'Flexible query over synced listening data. Supports filtering by artist/album, time period, grouping by track/album/artist, and sorting by recent or most-played.',
			inputSchema: listeningHistoryInputSchema,
		},
		async (args) => {
			logger.debug(args, 'listening_history query');

			try {
				if (args.group_by) {
					const result = queryGrouped(db, args);
					return {
						content: [{ type: 'text', text: JSON.stringify(result) }],
					};
				}

				const result = queryUngrouped(db, args);
				return {
					content: [{ type: 'text', text: JSON.stringify(result) }],
				};
			} catch (err) {
				logger.error({ err }, 'listening_history failed');
				return {
					content: [{ type: 'text', text: JSON.stringify({ error: String(err) }) }],
					isError: true,
				};
			}
		},
	);

	// --- artist_play_history ---

	mcp.registerTool(
		'artist_play_history',
		{
			title: 'Artist Play History',
			description:
				"Deep-dive into a specific artist's play profile: total plays, date range, top tracks, top albums, and monthly breakdown.",
			inputSchema: artistPlayHistoryInputSchema,
		},
		async (args) => {
			logger.debug(args, 'artist_play_history query');

			try {
				const result = queryArtistProfile(db, args.artist, args.period);
				return {
					content: [{ type: 'text', text: JSON.stringify(result) }],
				};
			} catch (err) {
				logger.error({ err }, 'artist_play_history failed');
				return {
					content: [{ type: 'text', text: JSON.stringify({ error: String(err) }) }],
					isError: true,
				};
			}
		},
	);
}

// --- Ungrouped query (listening_history without group_by) ---

function queryUngrouped(db: Db, args: z.infer<typeof listeningHistoryInputSchema>) {
	const periodStart = periodToDate(args.period);
	// If sort is most_played without group_by, fall back to recent
	const effectiveSort = args.sort === 'most_played' ? 'recent' : args.sort;

	const conditions: string[] = [];
	const params: unknown[] = [];

	if (args.artist) {
		conditions.push(`lh.artist_name LIKE ? COLLATE NOCASE`);
		params.push(`%${args.artist}%`);
	}
	if (args.album) {
		conditions.push(`lh.album_title LIKE ? COLLATE NOCASE`);
		params.push(`%${args.album}%`);
	}
	if (periodStart) {
		conditions.push(`lh.played_at >= ?`);
		params.push(periodStart);
	}

	const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
	const orderClause =
		effectiveSort === 'recent' ? 'ORDER BY lh.played_at DESC' : 'ORDER BY lh.played_at DESC';

	const dataQuery = `
		SELECT
			lh.track_title,
			lh.artist_name,
			lh.album_title,
			lh.played_at,
			lh.duration_played,
			lh.completion_pct,
			CASE WHEN lh.track_id IS NOT NULL THEN 1 ELSE 0 END AS in_library
		FROM listening_history lh
		${whereClause}
		${orderClause}
		LIMIT ? OFFSET ?
	`;

	const countQuery = `
		SELECT COUNT(*) AS total
		FROM listening_history lh
		${whereClause}
	`;

	// Access the underlying better-sqlite3 instance via Drizzle's $client
	const rawDb = (
		db as unknown as {
			$client: {
				prepare: (sql: string) => {
					all: (...args: unknown[]) => Record<string, unknown>[];
					get: (...args: unknown[]) => Record<string, unknown>;
				};
			};
		}
	).$client;

	const rows = rawDb.prepare(dataQuery).all(...params, args.limit, args.offset);
	const totalRow = rawDb.prepare(countQuery).get(...params) as { total: number };

	const plays = rows.map((r) => ({
		trackTitle: r.track_title,
		artistName: r.artist_name,
		albumTitle: r.album_title ?? null,
		playedAt: r.played_at,
		durationPlayed: r.duration_played ?? null,
		completionPct: r.completion_pct ?? null,
		inLibrary: r.in_library === 1,
	}));

	return {
		plays,
		total: totalRow.total,
		limit: args.limit,
		offset: args.offset,
	};
}

// --- Grouped query (listening_history with group_by) ---

function queryGrouped(db: Db, args: z.infer<typeof listeningHistoryInputSchema>) {
	const periodStart = periodToDate(args.period);
	const groupBy = args.group_by ?? 'artist';

	const conditions: string[] = [];
	const params: unknown[] = [];

	if (args.artist) {
		conditions.push(`lh.artist_name LIKE ? COLLATE NOCASE`);
		params.push(`%${args.artist}%`);
	}
	if (args.album) {
		conditions.push(`lh.album_title LIKE ? COLLATE NOCASE`);
		params.push(`%${args.album}%`);
	}
	if (periodStart) {
		conditions.push(`lh.played_at >= ?`);
		params.push(periodStart);
	}

	const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

	let groupCol: string;
	switch (groupBy) {
		case 'artist':
			groupCol = 'lh.artist_name';
			break;
		case 'album':
			groupCol = 'lh.album_title';
			break;
		case 'track':
			groupCol = 'lh.track_title, lh.artist_name';
			break;
	}

	const nameSelect =
		groupBy === 'track'
			? `lh.track_title || ' - ' || lh.artist_name AS name`
			: `${groupCol} AS name`;

	const orderClause =
		args.sort === 'most_played' ? 'ORDER BY play_count DESC' : 'ORDER BY last_played DESC';

	const dataQuery = `
		SELECT
			${nameSelect},
			COUNT(*) AS play_count,
			COALESCE(SUM(lh.duration_played), 0) AS total_duration,
			MAX(lh.played_at) AS last_played,
			MAX(CASE WHEN lh.track_id IS NOT NULL THEN 1 ELSE 0 END) AS in_library
		FROM listening_history lh
		${whereClause}
		GROUP BY ${groupCol}
		${orderClause}
		LIMIT ? OFFSET ?
	`;

	const countQuery = `
		SELECT COUNT(*) AS total FROM (
			SELECT 1
			FROM listening_history lh
			${whereClause}
			GROUP BY ${groupCol}
		)
	`;

	const rawDb = (
		db as unknown as {
			$client: {
				prepare: (sql: string) => {
					all: (...args: unknown[]) => Record<string, unknown>[];
					get: (...args: unknown[]) => Record<string, unknown>;
				};
			};
		}
	).$client;

	const rows = rawDb.prepare(dataQuery).all(...params, args.limit, args.offset);
	const totalRow = rawDb.prepare(countQuery).get(...params) as { total: number };

	const groups = rows.map((r) => ({
		name: r.name as string,
		playCount: r.play_count as number,
		totalDuration: r.total_duration as number,
		lastPlayed: r.last_played as string,
		inLibrary: r.in_library === 1,
	}));

	return {
		groups,
		total: totalRow.total,
		limit: args.limit,
		offset: args.offset,
	};
}

// --- Artist play profile (artist_play_history) ---

function queryArtistProfile(db: Db, artistName: string, period: string) {
	const periodStart = periodToDate(period);

	const periodCondition = periodStart ? `AND lh.played_at >= ?` : '';
	const periodParams = periodStart ? [periodStart] : [];

	const rawDb = (
		db as unknown as {
			$client: {
				prepare: (sql: string) => {
					all: (...args: unknown[]) => Record<string, unknown>[];
					get: (...args: unknown[]) => Record<string, unknown> | undefined;
				};
			};
		}
	).$client;

	// Look up artist MBID from known_artists
	const artistRow = rawDb
		.prepare(`SELECT mbid FROM known_artists WHERE name = ? COLLATE NOCASE LIMIT 1`)
		.get(artistName) as { mbid: string | null } | undefined;

	// Summary stats
	const summary = rawDb
		.prepare(
			`SELECT
				COUNT(*) AS total_plays,
				COALESCE(SUM(lh.duration_played), 0) AS total_duration,
				MIN(lh.played_at) AS first_played,
				MAX(lh.played_at) AS last_played
			FROM listening_history lh
			WHERE lh.artist_name = ? COLLATE NOCASE
			${periodCondition}`,
		)
		.get(artistName, ...periodParams) as {
		total_plays: number;
		total_duration: number;
		first_played: string | null;
		last_played: string | null;
	};

	if (summary.total_plays === 0) {
		return {
			artist: { name: artistName, mbid: artistRow?.mbid ?? null },
			totalPlays: 0,
			totalDuration: 0,
			firstPlayed: null,
			lastPlayed: null,
			topTracks: [],
			topAlbums: [],
			playsByMonth: [],
		};
	}

	// Top tracks (top 10)
	const topTracks = rawDb
		.prepare(
			`SELECT
				lh.track_title AS title,
				COUNT(*) AS play_count,
				lh.album_title
			FROM listening_history lh
			WHERE lh.artist_name = ? COLLATE NOCASE
			${periodCondition}
			GROUP BY lh.track_title
			ORDER BY play_count DESC
			LIMIT 10`,
		)
		.all(artistName, ...periodParams) as {
		title: string;
		play_count: number;
		album_title: string | null;
	}[];

	// Top albums (top 10)
	const topAlbums = rawDb
		.prepare(
			`SELECT
				lh.album_title AS title,
				COUNT(*) AS play_count
			FROM listening_history lh
			WHERE lh.artist_name = ? COLLATE NOCASE
			AND lh.album_title IS NOT NULL
			${periodCondition}
			GROUP BY lh.album_title
			ORDER BY play_count DESC
			LIMIT 10`,
		)
		.all(artistName, ...periodParams) as {
		title: string;
		play_count: number;
	}[];

	// Plays by month
	const playsByMonth = rawDb
		.prepare(
			`SELECT
				strftime('%Y-%m', lh.played_at) AS month,
				COUNT(*) AS play_count
			FROM listening_history lh
			WHERE lh.artist_name = ? COLLATE NOCASE
			${periodCondition}
			GROUP BY month
			ORDER BY month ASC`,
		)
		.all(artistName, ...periodParams) as {
		month: string;
		play_count: number;
	}[];

	return {
		artist: { name: artistName, mbid: artistRow?.mbid ?? null },
		totalPlays: summary.total_plays,
		totalDuration: summary.total_duration,
		firstPlayed: summary.first_played,
		lastPlayed: summary.last_played,
		topTracks: topTracks.map((t) => ({
			title: t.title,
			playCount: t.play_count,
			albumTitle: t.album_title ?? null,
		})),
		topAlbums: topAlbums.map((a) => ({
			title: a.title,
			playCount: a.play_count,
		})),
		playsByMonth: playsByMonth.map((m) => ({
			month: m.month,
			playCount: m.play_count,
		})),
	};
}

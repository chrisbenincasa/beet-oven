import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { and, count, eq, gte, like, lte, sql, sum } from 'drizzle-orm';
import type { Logger } from 'pino';
import { z } from 'zod';
import type { LibrarySource } from '../adapters/types.js';
import type { Config } from '../config.js';
import type { Db } from '../db/database.js';
import { albums, knownArtists, libraryArtists, tracks } from '../db/schema.js';
import type {
	Album,
	ArtistSummary,
	LibraryStats,
	PaginatedResult,
	Track,
} from '../models/types.js';

const searchInputSchema = z.object({
	query: z.string().optional().describe('Raw beets query syntax (passthrough, beets adapter only)'),
	filters: z
		.object({
			artist: z.string().optional(),
			album: z.string().optional(),
			title: z.string().optional(),
			genre: z.string().optional(),
			year: z
				.object({
					min: z.number().optional(),
					max: z.number().optional(),
				})
				.optional(),
			format: z.string().optional(),
			label: z.string().optional(),
		})
		.optional()
		.describe('Structured search filters'),
	mode: z.enum(['track', 'album', 'artist']).describe('Search result type'),
	limit: z.number().min(1).max(500).default(50),
	offset: z.number().min(0).default(0),
	sort: z
		.object({
			field: z.string(),
			direction: z.enum(['asc', 'desc']),
		})
		.optional(),
});

const syncInputSchema = z.object({
	full: z.boolean().default(false).describe('Full re-sync vs incremental'),
});

export function registerLibraryTools(
	mcp: McpServer,
	db: Db,
	_config: Config,
	logger: Logger,
	librarySource?: LibrarySource,
) {
	mcp.registerTool(
		'search',
		{
			title: 'Search Library',
			description:
				'Flexible library query with structured filters or raw beets passthrough. Returns tracks, albums, or artists.',
			inputSchema: searchInputSchema,
		},
		async (args) => {
			const { filters, mode, limit, offset } = args;
			logger.debug({ filters, mode, limit, offset }, 'search');

			try {
				let result: PaginatedResult<Track | Album | ArtistSummary>;

				switch (mode) {
					case 'track':
						result = searchTracks(db, filters, limit, offset);
						break;
					case 'album':
						result = searchAlbums(db, filters, limit, offset);
						break;
					case 'artist':
						result = searchArtists(db, filters, limit, offset);
						break;
				}

				return {
					content: [{ type: 'text', text: JSON.stringify(result) }],
				};
			} catch (err) {
				logger.error({ err }, 'search failed');
				return {
					content: [{ type: 'text', text: JSON.stringify({ error: String(err) }) }],
					isError: true,
				};
			}
		},
	);

	mcp.registerTool(
		'library_stats',
		{
			title: 'Library Statistics',
			description:
				'Aggregate library overview: totals, format breakdown, top genres, decade distribution.',
		},
		async () => {
			try {
				const stats = getLibraryStats(db);
				return {
					content: [{ type: 'text', text: JSON.stringify(stats) }],
				};
			} catch (err) {
				logger.error({ err }, 'library_stats failed');
				return {
					content: [{ type: 'text', text: JSON.stringify({ error: String(err) }) }],
					isError: true,
				};
			}
		},
	);

	mcp.registerTool(
		'sync_library',
		{
			title: 'Sync Library',
			description:
				'Trigger library sync from the configured source (e.g. beets) into the unified database.',
			inputSchema: syncInputSchema,
		},
		async (args) => {
			if (!librarySource) {
				return {
					content: [
						{
							type: 'text',
							text: JSON.stringify({
								error: 'No library source configured. Set BEETS_DB_PATH to enable sync.',
							}),
						},
					],
					isError: true,
				};
			}

			logger.info({ full: args.full, source: librarySource.name }, 'sync_library triggered');

			try {
				const result = await librarySource.sync(db, { full: args.full });
				return {
					content: [{ type: 'text', text: JSON.stringify(result) }],
				};
			} catch (err) {
				logger.error({ err }, 'sync_library failed');
				return {
					content: [{ type: 'text', text: JSON.stringify({ error: String(err) }) }],
					isError: true,
				};
			}
		},
	);
}

function buildTrackConditions(filters?: z.infer<typeof searchInputSchema>['filters']) {
	const conditions = [];

	if (filters?.artist) {
		conditions.push(like(knownArtists.name, `%${filters.artist}%`));
	}
	if (filters?.album) {
		conditions.push(like(albums.title, `%${filters.album}%`));
	}
	if (filters?.title) {
		conditions.push(like(tracks.title, `%${filters.title}%`));
	}
	if (filters?.genre) {
		conditions.push(eq(tracks.genre, filters.genre));
	}
	if (filters?.format) {
		conditions.push(eq(tracks.format, filters.format));
	}
	if (filters?.year?.min) {
		conditions.push(gte(albums.year, filters.year.min));
	}
	if (filters?.year?.max) {
		conditions.push(lte(albums.year, filters.year.max));
	}
	if (filters?.label) {
		conditions.push(like(albums.label, `%${filters.label}%`));
	}

	return conditions.length > 0 ? and(...conditions) : undefined;
}

function searchTracks(
	db: Db,
	filters: z.infer<typeof searchInputSchema>['filters'],
	limit: number,
	offset: number,
): PaginatedResult<Track> {
	const where = buildTrackConditions(filters);

	const rows = db
		.select({
			id: tracks.id,
			recordingMbid: tracks.recordingMbid,
			title: tracks.title,
			artistId: knownArtists.id,
			artistName: knownArtists.name,
			artistMbid: knownArtists.mbid,
			albumId: albums.id,
			albumTitle: albums.title,
			albumMbid: albums.releaseGroupMbid,
			albumYear: albums.year,
			discNumber: tracks.discNumber,
			trackNumber: tracks.trackNumber,
			duration: tracks.duration,
			genre: tracks.genre,
			format: tracks.format,
			bitrate: tracks.bitrate,
		})
		.from(tracks)
		.innerJoin(knownArtists, eq(tracks.artistId, knownArtists.id))
		.leftJoin(albums, eq(tracks.albumId, albums.id))
		.where(where)
		.limit(limit)
		.offset(offset)
		.all();

	const [totalRow] = db
		.select({ count: count() })
		.from(tracks)
		.innerJoin(knownArtists, eq(tracks.artistId, knownArtists.id))
		.leftJoin(albums, eq(tracks.albumId, albums.id))
		.where(where)
		.all();

	const results: Track[] = rows.map((r) => ({
		id: r.id,
		recordingMbid: r.recordingMbid,
		title: r.title,
		artist: { id: r.artistId, name: r.artistName, mbid: r.artistMbid },
		album: r.albumId
			? { id: r.albumId, title: r.albumTitle ?? '', mbid: r.albumMbid, year: r.albumYear }
			: null,
		discNumber: r.discNumber,
		trackNumber: r.trackNumber,
		duration: r.duration,
		genre: r.genre,
		format: r.format,
		bitrate: r.bitrate,
	}));

	return { results, total: totalRow?.count ?? 0, limit, offset };
}

function searchAlbums(
	db: Db,
	filters: z.infer<typeof searchInputSchema>['filters'],
	limit: number,
	offset: number,
): PaginatedResult<Album> {
	const conditions = [];

	if (filters?.artist) {
		conditions.push(like(knownArtists.name, `%${filters.artist}%`));
	}
	if (filters?.album) {
		conditions.push(like(albums.title, `%${filters.album}%`));
	}
	if (filters?.genre) {
		conditions.push(eq(albums.genre, filters.genre));
	}
	if (filters?.format) {
		conditions.push(eq(albums.format, filters.format));
	}
	if (filters?.year?.min) {
		conditions.push(gte(albums.year, filters.year.min));
	}
	if (filters?.year?.max) {
		conditions.push(lte(albums.year, filters.year.max));
	}
	if (filters?.label) {
		conditions.push(like(albums.label, `%${filters.label}%`));
	}

	const where = conditions.length > 0 ? and(...conditions) : undefined;

	const rows = db
		.select({
			id: albums.id,
			releaseGroupMbid: albums.releaseGroupMbid,
			releaseMbid: albums.releaseMbid,
			title: albums.title,
			artistId: knownArtists.id,
			artistName: knownArtists.name,
			artistMbid: knownArtists.mbid,
			year: albums.year,
			originalYear: albums.originalYear,
			label: albums.label,
			catalogNumber: albums.catalogNumber,
			genre: albums.genre,
			totalTracks: albums.totalTracks,
			totalDiscs: albums.totalDiscs,
			format: albums.format,
		})
		.from(albums)
		.innerJoin(knownArtists, eq(albums.artistId, knownArtists.id))
		.where(where)
		.limit(limit)
		.offset(offset)
		.all();

	const [totalRow] = db
		.select({ count: count() })
		.from(albums)
		.innerJoin(knownArtists, eq(albums.artistId, knownArtists.id))
		.where(where)
		.all();

	const results: Album[] = rows.map((r) => ({
		id: r.id,
		releaseGroupMbid: r.releaseGroupMbid,
		releaseMbid: r.releaseMbid,
		title: r.title,
		artist: { id: r.artistId, name: r.artistName, mbid: r.artistMbid },
		year: r.year,
		originalYear: r.originalYear,
		label: r.label,
		catalogNumber: r.catalogNumber,
		genre: r.genre,
		totalTracks: r.totalTracks,
		totalDiscs: r.totalDiscs,
		format: r.format,
	}));

	return { results, total: totalRow?.count ?? 0, limit, offset };
}

function searchArtists(
	db: Db,
	filters: z.infer<typeof searchInputSchema>['filters'],
	limit: number,
	offset: number,
): PaginatedResult<ArtistSummary> {
	const conditions = [];

	if (filters?.artist) {
		conditions.push(like(knownArtists.name, `%${filters.artist}%`));
	}
	if (filters?.genre) {
		conditions.push(eq(albums.genre, filters.genre));
	}
	if (filters?.label) {
		conditions.push(like(albums.label, `%${filters.label}%`));
	}

	const where = conditions.length > 0 ? and(...conditions) : undefined;

	const rows = db
		.select({
			id: knownArtists.id,
			mbid: knownArtists.mbid,
			name: knownArtists.name,
			sortName: knownArtists.sortName,
			type: knownArtists.type,
			area: knownArtists.area,
			beginYear: knownArtists.beginYear,
			endYear: knownArtists.endYear,
			albumCount: count(albums.id),
			trackCount: sql<number>`(SELECT COUNT(*) FROM tracks WHERE tracks.artist_id = ${knownArtists.id})`,
		})
		.from(knownArtists)
		.innerJoin(libraryArtists, eq(knownArtists.id, libraryArtists.artistId))
		.leftJoin(albums, eq(knownArtists.id, albums.artistId))
		.where(where)
		.groupBy(knownArtists.id)
		.limit(limit)
		.offset(offset)
		.all();

	const [totalRow] = db
		.select({ count: sql<number>`COUNT(DISTINCT ${knownArtists.id})` })
		.from(knownArtists)
		.innerJoin(libraryArtists, eq(knownArtists.id, libraryArtists.artistId))
		.leftJoin(albums, eq(knownArtists.id, albums.artistId))
		.where(where)
		.all();

	const results: ArtistSummary[] = rows.map((r) => ({
		id: r.id,
		mbid: r.mbid,
		name: r.name,
		sortName: r.sortName,
		type: r.type,
		area: r.area,
		beginYear: r.beginYear,
		endYear: r.endYear,
		albumCount: r.albumCount,
		trackCount: r.trackCount,
	}));

	return { results, total: totalRow?.count ?? 0, limit, offset };
}

function getLibraryStats(db: Db): LibraryStats {
	const [trackStats] = db
		.select({
			totalTracks: count(),
			totalDuration: sum(tracks.duration),
			totalSize: sum(tracks.fileSize),
		})
		.from(tracks)
		.all();

	const [albumStats] = db.select({ totalAlbums: count() }).from(albums).all();

	const [artistStats] = db.select({ totalArtists: count() }).from(libraryArtists).all();

	const formatRows = db
		.select({
			format: tracks.format,
			count: count(),
		})
		.from(tracks)
		.groupBy(tracks.format)
		.all();

	const formats: Record<string, number> = {};
	for (const row of formatRows) {
		if (row.format) {
			formats[row.format] = row.count;
		}
	}

	const genreRows = db
		.select({
			genre: albums.genre,
			count: count(),
		})
		.from(albums)
		.where(sql`${albums.genre} IS NOT NULL AND ${albums.genre} != ''`)
		.groupBy(albums.genre)
		.orderBy(sql`count(*) DESC`)
		.limit(50)
		.all();

	const topGenres = genreRows
		.filter((r) => r.genre != null)
		.map((r) => ({ genre: r.genre as string, count: r.count }));

	const decadeRows = db
		.select({
			decade: sql<string>`(CAST(${albums.year} / 10 AS INTEGER) * 10) || 's'`,
			count: count(),
		})
		.from(albums)
		.where(sql`${albums.year} IS NOT NULL`)
		.groupBy(sql`CAST(${albums.year} / 10 AS INTEGER)`)
		.orderBy(sql`CAST(${albums.year} / 10 AS INTEGER)`)
		.all();

	const decadeDistribution: Record<string, number> = {};
	for (const row of decadeRows) {
		if (row.decade) {
			decadeDistribution[row.decade] = row.count;
		}
	}

	return {
		totalTracks: trackStats?.totalTracks ?? 0,
		totalAlbums: albumStats?.totalAlbums ?? 0,
		totalArtists: artistStats?.totalArtists ?? 0,
		formats,
		totalDuration: Number(trackStats?.totalDuration ?? 0),
		totalSize: Number(trackStats?.totalSize ?? 0),
		topGenres,
		decadeDistribution,
	};
}

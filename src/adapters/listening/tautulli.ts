import { eq, sql } from 'drizzle-orm';
import type { Logger } from 'pino';
import type { Db } from '../../db/database.js';
import { knownArtists, listeningHistory, syncState, tracks } from '../../db/schema.js';
import type { MbidCacheEntry, TautulliHistoryItem, TautulliMetadata } from '../../models/types.js';
import type { ListeningSource, SyncOptions } from '../types.js';

const PAGE_SIZE = 100;

// --- Tautulli API Client ---

interface TautulliHistoryResponse {
	response: {
		result: string;
		message: string | null;
		data: {
			recordsTotal: number;
			data: TautulliHistoryItem[];
		};
	};
}

interface TautulliMetadataResponse {
	response: {
		result: string;
		message: string | null;
		data: TautulliMetadata;
	};
}

class TautulliClient {
	constructor(
		private baseUrl: string,
		private apiKey: string,
	) {}

	async getHistory(params: {
		after?: string;
		start?: number;
		length?: number;
	}): Promise<{ recordsTotal: number; data: TautulliHistoryItem[] }> {
		const url = new URL('/api/v2', this.baseUrl);
		url.searchParams.set('apikey', this.apiKey);
		url.searchParams.set('cmd', 'get_history');
		url.searchParams.set('media_type', 'track');
		url.searchParams.set('length', String(params.length ?? PAGE_SIZE));
		if (params.start !== undefined) {
			url.searchParams.set('start', String(params.start));
		}
		if (params.after) {
			url.searchParams.set('after', params.after);
		}

		const res = await fetch(url.toString());
		if (!res.ok) {
			throw new Error(`Tautulli API error: ${res.status} ${res.statusText}`);
		}

		const json = (await res.json()) as TautulliHistoryResponse;
		if (json.response.result !== 'success') {
			throw new Error(`Tautulli API error: ${json.response.message ?? 'unknown error'}`);
		}

		return json.response.data;
	}

	async getMetadata(ratingKey: number): Promise<TautulliMetadata> {
		const url = new URL('/api/v2', this.baseUrl);
		url.searchParams.set('apikey', this.apiKey);
		url.searchParams.set('cmd', 'get_metadata');
		url.searchParams.set('rating_key', String(ratingKey));

		const res = await fetch(url.toString());
		if (!res.ok) {
			throw new Error(`Tautulli metadata API error: ${res.status} ${res.statusText}`);
		}

		const json = (await res.json()) as TautulliMetadataResponse;
		if (json.response.result !== 'success') {
			throw new Error(`Tautulli metadata API error: ${json.response.message ?? 'unknown error'}`);
		}

		return json.response.data;
	}
}

// --- MBID Extraction ---

function extractMbids(guids: string[]): {
	recordingMbid: string | null;
	artistMbid: string | null;
} {
	let recordingMbid: string | null = null;
	let artistMbid: string | null = null;

	for (const guid of guids) {
		const recordingMatch = guid.match(/^mbid:\/\/recording\/([0-9a-f-]{36})$/);
		if (recordingMatch?.[1]) {
			recordingMbid = recordingMatch[1];
		}
		const artistMatch = guid.match(/^mbid:\/\/artist\/([0-9a-f-]{36})$/);
		if (artistMatch?.[1]) {
			artistMbid = artistMatch[1];
		}
	}

	return { recordingMbid, artistMbid };
}

// --- Library Track Matching ---

function resolveTrackId(
	db: Db,
	recordingMbid: string | null,
	artistName: string,
	trackTitle: string,
): number | null {
	// Primary: MBID match
	if (recordingMbid) {
		const [row] = db
			.select({ id: tracks.id })
			.from(tracks)
			.where(eq(tracks.recordingMbid, recordingMbid))
			.all();
		if (row) return row.id;
	}

	// Fallback: case-insensitive name match
	const [row] = db
		.select({ id: tracks.id })
		.from(tracks)
		.innerJoin(knownArtists, eq(tracks.artistId, knownArtists.id))
		.where(
			sql`${knownArtists.name} = ${artistName} COLLATE NOCASE AND ${tracks.title} = ${trackTitle} COLLATE NOCASE`,
		)
		.limit(1)
		.all();

	return row?.id ?? null;
}

// --- TautulliListeningSource ---

export class TautulliListeningSource implements ListeningSource {
	readonly name = 'tautulli';
	private client: TautulliClient;

	constructor(
		baseUrl: string,
		apiKey: string,
		private logger: Logger,
	) {
		this.client = new TautulliClient(baseUrl, apiKey);
	}

	async sync(
		db: Db,
		options: SyncOptions & { days?: number },
	): Promise<{
		source: string;
		playsImported: number;
		matchedToLibrary: number;
		unmatched: number;
		durationMs: number;
	}> {
		const start = performance.now();
		const mbidCache = new Map<number, MbidCacheEntry>();
		let playsImported = 0;
		let matchedToLibrary = 0;
		let unmatched = 0;
		let skipped = 0;

		// Set sync state to in_progress
		this.setSyncStatus(db, 'in_progress');

		try {
			// Determine the "after" date
			const afterDate = this.resolveAfterDate(db, options);
			this.logger.info(
				{
					full: options.full,
					days: options.days,
					after: afterDate ?? 'all',
				},
				'starting tautulli sync',
			);

			// Paginate through all history
			let offset = 0;
			let totalRecords = 0;
			let fetchedSoFar = 0;

			do {
				const page = await this.client.getHistory({
					after: afterDate ?? undefined,
					start: offset,
					length: PAGE_SIZE,
				});

				totalRecords = page.recordsTotal;

				for (const item of page.data) {
					// Validate required fields
					if (!item.title || !item.grandparent_title) {
						this.logger.warn(
							{
								rating_key: item.rating_key,
								title: item.title,
								artist: item.grandparent_title,
							},
							'skipping play with missing required fields',
						);
						skipped++;
						continue;
					}

					// Resolve MBID + track_id (cached by rating_key)
					const cacheEntry = await this.resolveCacheEntry(db, mbidCache, item);

					// Insert with ON CONFLICT DO UPDATE
					const playedAt = new Date(item.date * 1000).toISOString();

					db.insert(listeningHistory)
						.values({
							trackId: cacheEntry.trackId,
							trackTitle: item.title,
							artistName: item.grandparent_title,
							albumTitle: item.parent_title || null,
							playedAt,
							durationPlayed: item.duration ?? null,
							completionPct: item.percent_complete ?? null,
							source: 'tautulli',
						})
						.onConflictDoUpdate({
							target: [
								listeningHistory.artistName,
								listeningHistory.trackTitle,
								listeningHistory.playedAt,
							],
							set: {
								trackId: cacheEntry.trackId,
								albumTitle: item.parent_title || null,
								durationPlayed: item.duration ?? null,
								completionPct: item.percent_complete ?? null,
							},
						})
						.run();

					playsImported++;
					if (cacheEntry.trackId !== null) {
						matchedToLibrary++;
					} else {
						unmatched++;
					}
				}

				fetchedSoFar += page.data.length;
				offset += PAGE_SIZE;

				this.logger.debug({ fetched: fetchedSoFar, total: totalRecords }, 'tautulli sync progress');
			} while (fetchedSoFar < totalRecords);

			// Update sync state on success
			const durationMs = Math.round(performance.now() - start);
			this.setSyncSuccess(db, playsImported);

			this.logger.info(
				{ playsImported, matchedToLibrary, unmatched, skipped, durationMs },
				'tautulli sync complete',
			);

			return { source: 'tautulli', playsImported, matchedToLibrary, unmatched, durationMs };
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			this.setSyncError(db, message);
			throw err;
		}
	}

	private resolveAfterDate(db: Db, options: SyncOptions & { days?: number }): string | null {
		if (options.full) return null;

		if (options.days) {
			const d = new Date();
			d.setDate(d.getDate() - options.days);
			return d.toISOString();
		}

		// Incremental: use last sync timestamp
		const [row] = db
			.select({ lastSyncAt: syncState.lastSyncAt })
			.from(syncState)
			.where(eq(syncState.source, 'tautulli'))
			.all();

		return row?.lastSyncAt ?? null;
	}

	private async resolveCacheEntry(
		db: Db,
		cache: Map<number, MbidCacheEntry>,
		item: TautulliHistoryItem,
	): Promise<MbidCacheEntry> {
		const cached = cache.get(item.rating_key);
		if (cached) return cached;

		let recordingMbid: string | null = null;
		let artistMbid: string | null = null;

		try {
			const metadata = await this.client.getMetadata(item.rating_key);
			if (metadata.guids) {
				const mbids = extractMbids(metadata.guids);
				recordingMbid = mbids.recordingMbid;
				artistMbid = mbids.artistMbid;
			}
		} catch (err) {
			this.logger.debug(
				{ rating_key: item.rating_key, err },
				'failed to fetch metadata, proceeding without MBID',
			);
		}

		const trackId = resolveTrackId(db, recordingMbid, item.grandparent_title, item.title);

		const entry: MbidCacheEntry = { recordingMbid, artistMbid, trackId };
		cache.set(item.rating_key, entry);
		return entry;
	}

	private setSyncStatus(db: Db, status: string) {
		const now = new Date().toISOString();
		db.insert(syncState)
			.values({
				source: 'tautulli',
				status,
				updatedAt: now,
			})
			.onConflictDoUpdate({
				target: syncState.source,
				set: { status, updatedAt: now },
			})
			.run();
	}

	private setSyncSuccess(db: Db, recordsSynced: number) {
		const now = new Date().toISOString();
		db.insert(syncState)
			.values({
				source: 'tautulli',
				lastSyncAt: now,
				recordsSynced,
				status: 'success',
				updatedAt: now,
			})
			.onConflictDoUpdate({
				target: syncState.source,
				set: {
					lastSyncAt: now,
					recordsSynced,
					status: 'success',
					errorMessage: null,
					updatedAt: now,
				},
			})
			.run();
	}

	private setSyncError(db: Db, message: string) {
		const now = new Date().toISOString();
		db.insert(syncState)
			.values({
				source: 'tautulli',
				status: 'error',
				errorMessage: message,
				updatedAt: now,
			})
			.onConflictDoUpdate({
				target: syncState.source,
				set: {
					status: 'error',
					errorMessage: message,
					updatedAt: now,
				},
			})
			.run();
	}
}

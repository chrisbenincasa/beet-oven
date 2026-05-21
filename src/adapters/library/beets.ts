import Database from 'better-sqlite3';
import { eq } from 'drizzle-orm';
import type { Logger } from 'pino';
import type { Db } from '../../db/database.js';
import { albums, knownArtists, libraryArtists, syncState, tracks } from '../../db/schema.js';
import type { LibrarySource, SyncOptions, SyncResult } from '../types.js';

interface BeetsItem {
	id: number;
	title: string;
	artist: string;
	artist_sort: string | null;
	album: string | null;
	album_id: number | null;
	genre: string | null;
	track: number | null;
	disc: number | null;
	length: number | null;
	format: string | null;
	bitrate: number | null;
	samplerate: number | null;
	channels: number | null;
	filesize: number | null;
	path: Buffer | string | null;
	mb_trackid: string | null;
	mb_artistid: string | null;
	mb_albumartistid: string | null;
	added: number;
}

interface BeetsAlbum {
	id: number;
	album: string;
	albumartist: string;
	albumartist_sort: string | null;
	genre: string | null;
	year: number | null;
	original_year: number | null;
	label: string | null;
	catalognum: string | null;
	disctotal: number | null;
	comp: number | null;
	mb_albumid: string | null;
	mb_albumartistid: string | null;
	mb_releasegroupid: string | null;
	added: number;
}

export class BeetsLibrarySource implements LibrarySource {
	readonly name = 'beets';

	constructor(
		private beetsDbPath: string,
		private logger: Logger,
	) {}

	async sync(db: Db, options: SyncOptions): Promise<SyncResult> {
		const start = performance.now();
		let newArtists = 0;
		let newAlbums = 0;
		let newTracks = 0;
		let updatedRecords = 0;

		const beetsDb = new Database(this.beetsDbPath, { readonly: true });

		try {
			const lastSyncAt = options.full ? 0 : this.getLastSyncTime(db);
			this.logger.info(
				{
					full: options.full,
					lastSyncAt: lastSyncAt ? new Date(lastSyncAt * 1000).toISOString() : 'never',
				},
				'starting beets sync',
			);

			const artistCache = new Map<string, number>();

			const beetsAlbums = this.fetchAlbums(beetsDb, lastSyncAt);
			this.logger.info({ count: beetsAlbums.length }, 'fetched albums from beets');

			for (const beetsAlbum of beetsAlbums) {
				const artistId = this.upsertArtist(db, artistCache, {
					name: beetsAlbum.albumartist,
					sortName: beetsAlbum.albumartist_sort,
					mbid: cleanMbid(beetsAlbum.mb_albumartistid),
				});

				if (artistCache.size > newArtists + updatedRecords) {
					// New cache entry was just added by upsertArtist
				}

				const albumResult = this.upsertAlbum(db, beetsAlbum, artistId);
				if (albumResult.isNew) newAlbums++;
				else updatedRecords++;
			}

			const beetsItems = this.fetchItems(beetsDb, lastSyncAt);
			this.logger.info({ count: beetsItems.length }, 'fetched items from beets');

			for (const item of beetsItems) {
				const artistMbid = cleanMbid(item.mb_artistid);
				const albumArtistMbid = cleanMbid(item.mb_albumartistid);

				const artistId = this.upsertArtist(db, artistCache, {
					name: item.artist,
					sortName: item.artist_sort,
					mbid: artistMbid ?? albumArtistMbid,
				});

				const albumId = item.album_id ? this.findAlbumByBeetsId(db, beetsDb, item.album_id) : null;

				const trackResult = this.upsertTrack(db, item, artistId, albumId);
				if (trackResult.isNew) newTracks++;
				else updatedRecords++;
			}

			newArtists = artistCache.size;

			this.updateSyncState(db, beetsAlbums.length + beetsItems.length);

			const durationMs = Math.round(performance.now() - start);
			this.logger.info(
				{ newArtists, newAlbums, newTracks, updatedRecords, durationMs },
				'beets sync complete',
			);

			return {
				source: 'beets',
				recordsProcessed: beetsAlbums.length + beetsItems.length,
				newArtists,
				newAlbums,
				newTracks,
				updatedRecords,
				durationMs,
			};
		} finally {
			beetsDb.close();
		}
	}

	private getLastSyncTime(db: Db): number {
		const [row] = db
			.select({ lastSyncAt: syncState.lastSyncAt })
			.from(syncState)
			.where(eq(syncState.source, 'beets'))
			.all();

		if (!row?.lastSyncAt) return 0;
		return new Date(row.lastSyncAt).getTime() / 1000;
	}

	private updateSyncState(db: Db, recordsSynced: number) {
		const now = new Date().toISOString();
		db.insert(syncState)
			.values({
				source: 'beets',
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

	private fetchAlbums(beetsDb: Database.Database, sinceTimestamp: number): BeetsAlbum[] {
		const stmt = beetsDb.prepare(`
			SELECT id, album, albumartist, albumartist_sort, genre, year, original_year,
				   label, catalognum, disctotal, comp, mb_albumid, mb_albumartistid,
				   mb_releasegroupid, added
			FROM albums
			WHERE added > ?
			ORDER BY added ASC
		`);
		return stmt.all(sinceTimestamp) as BeetsAlbum[];
	}

	private fetchItems(beetsDb: Database.Database, sinceTimestamp: number): BeetsItem[] {
		const stmt = beetsDb.prepare(`
			SELECT id, title, artist, artist_sort, album, album_id, genre, track, disc,
				   length, format, bitrate, samplerate, channels, filesize, path,
				   mb_trackid, mb_artistid, mb_albumartistid, added
			FROM items
			WHERE added > ?
			ORDER BY added ASC
		`);
		return stmt.all(sinceTimestamp) as BeetsItem[];
	}

	private upsertArtist(
		db: Db,
		cache: Map<string, number>,
		artist: { name: string; sortName: string | null; mbid: string | null },
	): number {
		const cacheKey = artist.mbid ?? artist.name.toLowerCase();
		const cached = cache.get(cacheKey);
		if (cached !== undefined) return cached;

		let existing: { id: number } | undefined;

		if (artist.mbid) {
			[existing] = db
				.select({ id: knownArtists.id })
				.from(knownArtists)
				.where(eq(knownArtists.mbid, artist.mbid))
				.all();
		}

		if (!existing) {
			[existing] = db
				.select({ id: knownArtists.id })
				.from(knownArtists)
				.where(eq(knownArtists.name, artist.name))
				.all();
		}

		if (existing) {
			if (artist.mbid) {
				db.update(knownArtists)
					.set({
						mbid: artist.mbid,
						sortName: artist.sortName ?? undefined,
						updatedAt: new Date().toISOString(),
					})
					.where(eq(knownArtists.id, existing.id))
					.run();
			}

			this.ensureLibraryArtist(db, existing.id);
			cache.set(cacheKey, existing.id);
			return existing.id;
		}

		const result = db
			.insert(knownArtists)
			.values({
				name: artist.name,
				sortName: artist.sortName,
				mbid: artist.mbid,
			})
			.returning({ id: knownArtists.id })
			.get();

		this.ensureLibraryArtist(db, result.id);
		cache.set(cacheKey, result.id);
		return result.id;
	}

	private ensureLibraryArtist(db: Db, artistId: number) {
		db.insert(libraryArtists)
			.values({
				artistId,
				firstImportedAt: new Date().toISOString(),
				source: 'beets',
			})
			.onConflictDoNothing()
			.run();
	}

	private upsertAlbum(
		db: Db,
		beetsAlbum: BeetsAlbum,
		artistId: number,
	): { id: number; isNew: boolean } {
		const releaseMbid = cleanMbid(beetsAlbum.mb_albumid);
		const releaseGroupMbid = cleanMbid(beetsAlbum.mb_releasegroupid);

		let existing: { id: number } | undefined;

		if (releaseGroupMbid) {
			[existing] = db
				.select({ id: albums.id })
				.from(albums)
				.where(eq(albums.releaseGroupMbid, releaseGroupMbid))
				.all();
		}

		if (!existing && releaseMbid) {
			[existing] = db
				.select({ id: albums.id })
				.from(albums)
				.where(eq(albums.releaseMbid, releaseMbid))
				.all();
		}

		if (existing) {
			db.update(albums)
				.set({
					title: beetsAlbum.album,
					artistId,
					year: beetsAlbum.year,
					originalYear: beetsAlbum.original_year,
					label: beetsAlbum.label,
					catalogNumber: beetsAlbum.catalognum,
					genre: beetsAlbum.genre,
					totalDiscs: beetsAlbum.disctotal,
					releaseGroupMbid,
					releaseMbid,
					updatedAt: new Date().toISOString(),
				})
				.where(eq(albums.id, existing.id))
				.run();

			return { id: existing.id, isNew: false };
		}

		const result = db
			.insert(albums)
			.values({
				title: beetsAlbum.album,
				artistId,
				year: beetsAlbum.year,
				originalYear: beetsAlbum.original_year,
				label: beetsAlbum.label,
				catalogNumber: beetsAlbum.catalognum,
				genre: beetsAlbum.genre,
				totalDiscs: beetsAlbum.disctotal,
				releaseGroupMbid,
				releaseMbid,
			})
			.returning({ id: albums.id })
			.get();

		return { id: result.id, isNew: true };
	}

	private findAlbumByBeetsId(
		db: Db,
		beetsDb: Database.Database,
		beetsAlbumId: number,
	): number | null {
		const beetsAlbum = beetsDb
			.prepare('SELECT mb_releasegroupid, mb_albumid, album FROM albums WHERE id = ?')
			.get(beetsAlbumId) as
			| { mb_releasegroupid: string | null; mb_albumid: string | null; album: string }
			| undefined;

		if (!beetsAlbum) return null;

		const rgMbid = cleanMbid(beetsAlbum.mb_releasegroupid);
		const relMbid = cleanMbid(beetsAlbum.mb_albumid);

		let row: { id: number } | undefined;

		if (rgMbid) {
			[row] = db
				.select({ id: albums.id })
				.from(albums)
				.where(eq(albums.releaseGroupMbid, rgMbid))
				.all();
		}

		if (!row && relMbid) {
			[row] = db
				.select({ id: albums.id })
				.from(albums)
				.where(eq(albums.releaseMbid, relMbid))
				.all();
		}

		return row?.id ?? null;
	}

	private upsertTrack(
		db: Db,
		item: BeetsItem,
		artistId: number,
		albumId: number | null,
	): { id: number; isNew: boolean } {
		const recordingMbid = cleanMbid(item.mb_trackid);
		const filePath = decodePath(item.path);

		let existing: { id: number } | undefined;

		if (recordingMbid && albumId) {
			[existing] = db
				.select({ id: tracks.id })
				.from(tracks)
				.where(eq(tracks.recordingMbid, recordingMbid))
				.all();
		}

		if (existing) {
			db.update(tracks)
				.set({
					title: item.title,
					artistId,
					albumId,
					discNumber: item.disc,
					trackNumber: item.track,
					duration: item.length,
					genre: item.genre,
					format: item.format,
					bitrate: item.bitrate,
					sampleRate: item.samplerate,
					channels: item.channels,
					fileSize: item.filesize,
					filePath,
					updatedAt: new Date().toISOString(),
				})
				.where(eq(tracks.id, existing.id))
				.run();

			return { id: existing.id, isNew: false };
		}

		const result = db
			.insert(tracks)
			.values({
				title: item.title,
				artistId,
				albumId,
				discNumber: item.disc,
				trackNumber: item.track,
				duration: item.length,
				genre: item.genre,
				format: item.format,
				bitrate: item.bitrate,
				sampleRate: item.samplerate,
				channels: item.channels,
				fileSize: item.filesize,
				filePath,
				recordingMbid,
			})
			.returning({ id: tracks.id })
			.get();

		return { id: result.id, isNew: true };
	}
}

function cleanMbid(value: string | null | undefined): string | null {
	if (!value || value.trim() === '') return null;
	return value.trim();
}

function decodePath(value: Buffer | string | null): string | null {
	if (value == null) return null;
	if (typeof value === 'string') return value;
	return value.toString('utf-8');
}

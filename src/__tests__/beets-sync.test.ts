import { existsSync, mkdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { count, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import pino from 'pino';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BeetsLibrarySource } from '../adapters/library/beets.js';
import * as schema from '../db/schema.js';

const logger = pino({ level: 'silent' });

let beetsDbPath: string;
let appDbPath: string;
let appDb: ReturnType<typeof drizzle>;

function createBeetsDb(path: string) {
	const db = new Database(path);
	db.exec(`
		CREATE TABLE albums (
			id INTEGER PRIMARY KEY,
			album TEXT, albumartist TEXT, albumartist_sort TEXT, genre TEXT,
			year INTEGER, original_year INTEGER, label TEXT, catalognum TEXT,
			disctotal INTEGER, comp INTEGER,
			mb_albumid TEXT, mb_albumartistid TEXT, mb_releasegroupid TEXT,
			added REAL
		);
		CREATE TABLE items (
			id INTEGER PRIMARY KEY,
			title TEXT, artist TEXT, artist_sort TEXT, album TEXT, album_id INTEGER,
			genre TEXT, track INTEGER, disc INTEGER, length REAL,
			format TEXT, bitrate INTEGER, samplerate INTEGER, channels INTEGER,
			filesize INTEGER, path TEXT,
			mb_trackid TEXT, mb_artistid TEXT, mb_albumartistid TEXT,
			added REAL
		);
	`);
	return db;
}

function seedBeetsDb(db: Database.Database) {
	db.prepare(`
		INSERT INTO albums (id, album, albumartist, albumartist_sort, genre, year, original_year,
			label, catalognum, disctotal, comp, mb_albumid, mb_albumartistid, mb_releasegroupid, added)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`).run(
		1,
		'Kid A',
		'Radiohead',
		'Radiohead',
		'Electronic',
		2000,
		2000,
		'Parlophone',
		'CDKIDA1',
		1,
		0,
		'b1f35418-f598-38d5-893a-cee31b37b3c6',
		'a74b1b7f-71a5-4011-9441-d0b5e4122711',
		'fbc9da5c-0717-3f3c-98b4-d72e8e0e8b9b',
		1700000000.0,
	);

	db.prepare(`
		INSERT INTO albums (id, album, albumartist, albumartist_sort, genre, year, original_year,
			label, catalognum, disctotal, comp, mb_albumid, mb_albumartistid, mb_releasegroupid, added)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`).run(
		2,
		'Selected Ambient Works 85-92',
		'Aphex Twin',
		'Aphex Twin',
		'Electronic',
		1992,
		1992,
		'Apollo',
		'AMB3922LP',
		1,
		0,
		'dc8b2e2b-5ae3-39e2-804e-2c05c1f2e4f2',
		'f22942a1-6f70-4f48-866e-238cb2308fbd',
		'50c5c006-93ae-3e10-9e02-5e99a7a6e271',
		1700000100.0,
	);

	const insertItem = db.prepare(`
		INSERT INTO items (id, title, artist, artist_sort, album, album_id, genre, track, disc,
			length, format, bitrate, samplerate, channels, filesize, path,
			mb_trackid, mb_artistid, mb_albumartistid, added)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`);

	insertItem.run(
		1,
		'Everything In Its Right Place',
		'Radiohead',
		'Radiohead',
		'Kid A',
		1,
		'Electronic',
		1,
		1,
		250.5,
		'FLAC',
		1033000,
		44100,
		2,
		45000000,
		'/music/radiohead/kid_a/01.flac',
		'e33bd5e2-aaa3-4b06-be6a-7bd2bf7a7d3c',
		'a74b1b7f-71a5-4011-9441-d0b5e4122711',
		'a74b1b7f-71a5-4011-9441-d0b5e4122711',
		1700000000.0,
	);

	insertItem.run(
		2,
		'Kid A',
		'Radiohead',
		'Radiohead',
		'Kid A',
		1,
		'Electronic',
		2,
		1,
		281.2,
		'FLAC',
		1033000,
		44100,
		2,
		48000000,
		'/music/radiohead/kid_a/02.flac',
		'f1e8c1a7-4b5d-4a9e-9f7c-3b2d1e5a8c6f',
		'a74b1b7f-71a5-4011-9441-d0b5e4122711',
		'a74b1b7f-71a5-4011-9441-d0b5e4122711',
		1700000000.0,
	);

	insertItem.run(
		3,
		'Xtal',
		'Aphex Twin',
		'Aphex Twin',
		'Selected Ambient Works 85-92',
		2,
		'Electronic',
		1,
		1,
		296.0,
		'FLAC',
		950000,
		44100,
		2,
		42000000,
		'/music/aphex_twin/saw85-92/01.flac',
		'a1b2c3d4-5e6f-7890-abcd-ef1234567890',
		'f22942a1-6f70-4f48-866e-238cb2308fbd',
		'f22942a1-6f70-4f48-866e-238cb2308fbd',
		1700000100.0,
	);
}

beforeEach(() => {
	const tmpDir = join(tmpdir(), 'music-mcp-test');
	if (!existsSync(tmpDir)) mkdirSync(tmpDir, { recursive: true });

	beetsDbPath = join(tmpDir, `beets-${Date.now()}.db`);
	appDbPath = join(tmpDir, `app-${Date.now()}.db`);

	const sqlite = new Database(appDbPath);
	sqlite.pragma('journal_mode = WAL');
	sqlite.pragma('foreign_keys = ON');
	appDb = drizzle(sqlite, { schema });
	migrate(appDb, { migrationsFolder: './drizzle' });
});

afterEach(() => {
	try {
		if (existsSync(beetsDbPath)) unlinkSync(beetsDbPath);
		if (existsSync(appDbPath)) unlinkSync(appDbPath);
	} catch {}
});

describe('BeetsLibrarySource', () => {
	it('syncs albums, artists, and tracks from beets', async () => {
		const beetsDb = createBeetsDb(beetsDbPath);
		seedBeetsDb(beetsDb);
		beetsDb.close();

		const source = new BeetsLibrarySource(beetsDbPath, logger);
		const result = await source.sync(appDb, { full: true });

		expect(result.source).toBe('beets');
		expect(result.newAlbums).toBe(2);
		expect(result.newTracks).toBe(3);
		expect(result.recordsProcessed).toBe(5); // 2 albums + 3 items

		const [artistCount] = appDb.select({ count: count() }).from(schema.knownArtists).all();
		expect(artistCount?.count).toBe(2); // Radiohead, Aphex Twin

		const [libraryArtistCount] = appDb.select({ count: count() }).from(schema.libraryArtists).all();
		expect(libraryArtistCount?.count).toBe(2);

		const [albumCount] = appDb.select({ count: count() }).from(schema.albums).all();
		expect(albumCount?.count).toBe(2);

		const [trackCount] = appDb.select({ count: count() }).from(schema.tracks).all();
		expect(trackCount?.count).toBe(3);
	});

	it('maps MusicBrainz IDs correctly', async () => {
		const beetsDb = createBeetsDb(beetsDbPath);
		seedBeetsDb(beetsDb);
		beetsDb.close();

		const source = new BeetsLibrarySource(beetsDbPath, logger);
		await source.sync(appDb, { full: true });

		const [radiohead] = appDb
			.select()
			.from(schema.knownArtists)
			.where(eq(schema.knownArtists.name, 'Radiohead'))
			.all();

		expect(radiohead?.mbid).toBe('a74b1b7f-71a5-4011-9441-d0b5e4122711');

		const [kidA] = appDb.select().from(schema.albums).where(eq(schema.albums.title, 'Kid A')).all();

		expect(kidA?.releaseGroupMbid).toBe('fbc9da5c-0717-3f3c-98b4-d72e8e0e8b9b');
		expect(kidA?.releaseMbid).toBe('b1f35418-f598-38d5-893a-cee31b37b3c6');
	});

	it('incremental sync only picks up new records', async () => {
		const beetsDb = createBeetsDb(beetsDbPath);
		seedBeetsDb(beetsDb);
		beetsDb.close();

		const source = new BeetsLibrarySource(beetsDbPath, logger);

		const first = await source.sync(appDb, { full: true });
		expect(first.newAlbums).toBe(2);
		expect(first.newTracks).toBe(3);

		const second = await source.sync(appDb, { full: false });
		expect(second.newAlbums).toBe(0);
		expect(second.newTracks).toBe(0);
		expect(second.recordsProcessed).toBe(0);
	});

	it('handles re-sync without duplicating records', async () => {
		const beetsDb = createBeetsDb(beetsDbPath);
		seedBeetsDb(beetsDb);
		beetsDb.close();

		const source = new BeetsLibrarySource(beetsDbPath, logger);

		await source.sync(appDb, { full: true });
		await source.sync(appDb, { full: true });

		const [artistCount] = appDb.select({ count: count() }).from(schema.knownArtists).all();
		expect(artistCount?.count).toBe(2);

		const [albumCount] = appDb.select({ count: count() }).from(schema.albums).all();
		expect(albumCount?.count).toBe(2);

		const [trackCount] = appDb.select({ count: count() }).from(schema.tracks).all();
		expect(trackCount?.count).toBe(3);
	});
});

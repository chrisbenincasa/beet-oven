import { index, integer, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

// --- Core Library Tables ---

export const knownArtists = sqliteTable(
	'known_artists',
	{
		id: integer('id').primaryKey({ autoIncrement: true }),
		mbid: text('mbid').unique(),
		name: text('name').notNull(),
		sortName: text('sort_name'),
		type: text('type'), // 'person', 'group', 'orchestra', etc.
		area: text('area'),
		beginYear: integer('begin_year'),
		endYear: integer('end_year'),
		disambiguation: text('disambiguation'),
		createdAt: text('created_at')
			.notNull()
			.$defaultFn(() => new Date().toISOString()),
		updatedAt: text('updated_at')
			.notNull()
			.$defaultFn(() => new Date().toISOString()),
	},
	(table) => [
		index('idx_known_artists_name').on(table.name),
		uniqueIndex('idx_known_artists_mbid').on(table.mbid),
	],
);

export const libraryArtists = sqliteTable('library_artists', {
	artistId: integer('artist_id')
		.primaryKey()
		.references(() => knownArtists.id),
	firstImportedAt: text('first_imported_at'),
	source: text('source').notNull(), // 'beets', 'lidarr', etc.
});

export const albums = sqliteTable(
	'albums',
	{
		id: integer('id').primaryKey({ autoIncrement: true }),
		releaseGroupMbid: text('release_group_mbid'),
		releaseMbid: text('release_mbid'),
		title: text('title').notNull(),
		artistId: integer('artist_id')
			.notNull()
			.references(() => knownArtists.id),
		year: integer('year'),
		originalYear: integer('original_year'),
		label: text('label'),
		catalogNumber: text('catalog_number'),
		genre: text('genre'),
		totalTracks: integer('total_tracks'),
		totalDiscs: integer('total_discs'),
		format: text('format'),
		createdAt: text('created_at')
			.notNull()
			.$defaultFn(() => new Date().toISOString()),
		updatedAt: text('updated_at')
			.notNull()
			.$defaultFn(() => new Date().toISOString()),
	},
	(table) => [
		index('idx_albums_artist').on(table.artistId),
		index('idx_albums_year').on(table.year),
		index('idx_albums_genre').on(table.genre),
		index('idx_albums_label').on(table.label),
		index('idx_albums_rg_mbid').on(table.releaseGroupMbid),
	],
);

export const tracks = sqliteTable(
	'tracks',
	{
		id: integer('id').primaryKey({ autoIncrement: true }),
		recordingMbid: text('recording_mbid'),
		title: text('title').notNull(),
		artistId: integer('artist_id')
			.notNull()
			.references(() => knownArtists.id),
		albumId: integer('album_id').references(() => albums.id),
		discNumber: integer('disc_number').default(1),
		trackNumber: integer('track_number'),
		duration: real('duration'), // seconds
		genre: text('genre'),
		format: text('format'),
		bitrate: integer('bitrate'),
		sampleRate: integer('sample_rate'),
		channels: integer('channels'),
		filePath: text('file_path'),
		fileSize: integer('file_size'),
		createdAt: text('created_at')
			.notNull()
			.$defaultFn(() => new Date().toISOString()),
		updatedAt: text('updated_at')
			.notNull()
			.$defaultFn(() => new Date().toISOString()),
	},
	(table) => [
		index('idx_tracks_artist').on(table.artistId),
		index('idx_tracks_album').on(table.albumId),
		index('idx_tracks_recording_mbid').on(table.recordingMbid),
	],
);

// --- Enrichment Tables ---

export const artistRelations = sqliteTable(
	'artist_relations',
	{
		id: integer('id').primaryKey({ autoIncrement: true }),
		sourceArtistId: integer('source_artist_id')
			.notNull()
			.references(() => knownArtists.id),
		targetArtistId: integer('target_artist_id').references(() => knownArtists.id),
		targetMbid: text('target_mbid'),
		targetName: text('target_name').notNull(),
		relationType: text('relation_type').notNull(), // 'influenced_by', 'member_of', 'collaboration', 'associated_with'
		direction: text('direction').notNull(), // 'forward', 'backward'
		attributes: text('attributes'), // JSON
		source: text('source').notNull(), // 'musicbrainz'
		createdAt: text('created_at')
			.notNull()
			.$defaultFn(() => new Date().toISOString()),
	},
	(table) => [
		index('idx_artist_relations_source').on(table.sourceArtistId),
		index('idx_artist_relations_target').on(table.targetArtistId),
	],
);

export const artistTags = sqliteTable(
	'artist_tags',
	{
		id: integer('id').primaryKey({ autoIncrement: true }),
		artistId: integer('artist_id')
			.notNull()
			.references(() => knownArtists.id),
		tag: text('tag').notNull(),
		weight: real('weight'), // 0.0-1.0 normalized
		source: text('source').notNull(), // 'lastfm', 'musicbrainz'
		createdAt: text('created_at')
			.notNull()
			.$defaultFn(() => new Date().toISOString()),
	},
	(table) => [
		index('idx_artist_tags_artist').on(table.artistId),
		index('idx_artist_tags_tag').on(table.tag),
	],
);

export const artistSimilarities = sqliteTable(
	'artist_similarities',
	{
		id: integer('id').primaryKey({ autoIncrement: true }),
		artistId: integer('artist_id')
			.notNull()
			.references(() => knownArtists.id),
		similarArtistId: integer('similar_artist_id').references(() => knownArtists.id),
		similarMbid: text('similar_mbid'),
		similarName: text('similar_name').notNull(),
		score: real('score'), // 0.0-1.0 normalized
		source: text('source').notNull(), // 'lastfm', 'listenbrainz', 'deej_ai'
		createdAt: text('created_at')
			.notNull()
			.$defaultFn(() => new Date().toISOString()),
	},
	(table) => [
		index('idx_artist_sim_artist').on(table.artistId),
		index('idx_artist_sim_similar').on(table.similarArtistId),
	],
);

export const audioFeatures = sqliteTable('audio_features', {
	trackId: integer('track_id')
		.primaryKey()
		.references(() => tracks.id),
	spotifyId: text('spotify_id'),
	energy: real('energy'),
	valence: real('valence'),
	danceability: real('danceability'),
	acousticness: real('acousticness'),
	instrumentalness: real('instrumentalness'),
	tempo: real('tempo'),
	musicalKey: integer('musical_key'), // 0-11 pitch class
	mode: integer('mode'), // 0 = minor, 1 = major
	loudness: real('loudness'),
	speechiness: real('speechiness'),
	source: text('source').notNull(), // 'spotify', 'essentia'
	createdAt: text('created_at')
		.notNull()
		.$defaultFn(() => new Date().toISOString()),
});

// --- Listening Tables ---

export const listeningHistory = sqliteTable(
	'listening_history',
	{
		id: integer('id').primaryKey({ autoIncrement: true }),
		trackId: integer('track_id').references(() => tracks.id),
		trackTitle: text('track_title').notNull(),
		artistName: text('artist_name').notNull(),
		albumTitle: text('album_title'),
		playedAt: text('played_at').notNull(),
		durationPlayed: real('duration_played'),
		completionPct: real('completion_pct'),
		source: text('source').notNull(), // 'tautulli', 'listenbrainz'
		createdAt: text('created_at')
			.notNull()
			.$defaultFn(() => new Date().toISOString()),
	},
	(table) => [
		index('idx_listening_played_at').on(table.playedAt),
		index('idx_listening_artist').on(table.artistName),
		index('idx_listening_track').on(table.trackId),
		uniqueIndex('idx_listening_dedup').on(table.artistName, table.trackTitle, table.playedAt),
	],
);

// --- Operational Tables ---

export const syncState = sqliteTable('sync_state', {
	source: text('source').primaryKey(), // 'beets', 'tautulli', 'musicbrainz', etc.
	lastSyncAt: text('last_sync_at'),
	recordsSynced: integer('records_synced').default(0),
	status: text('status'), // 'success', 'error', 'in_progress'
	errorMessage: text('error_message'),
	updatedAt: text('updated_at')
		.notNull()
		.$defaultFn(() => new Date().toISOString()),
});

export const enrichmentQueue = sqliteTable(
	'enrichment_queue',
	{
		id: integer('id').primaryKey({ autoIncrement: true }),
		artistId: integer('artist_id')
			.notNull()
			.references(() => knownArtists.id),
		source: text('source').notNull(),
		priority: integer('priority').default(0),
		status: text('status').notNull().default('pending'), // 'pending', 'in_progress', 'completed', 'failed'
		attempts: integer('attempts').default(0),
		lastAttemptAt: text('last_attempt_at'),
		errorMessage: text('error_message'),
		createdAt: text('created_at')
			.notNull()
			.$defaultFn(() => new Date().toISOString()),
	},
	(table) => [
		index('idx_enrichment_queue_status').on(table.status),
		index('idx_enrichment_queue_artist').on(table.artistId),
	],
);

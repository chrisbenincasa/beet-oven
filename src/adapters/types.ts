import type { Db } from '../db/database.js';

export interface SyncOptions {
	full?: boolean;
}

export interface SyncResult {
	source: string;
	recordsProcessed: number;
	newArtists: number;
	newAlbums: number;
	newTracks: number;
	updatedRecords: number;
	durationMs: number;
}

export interface EnrichResult {
	source: string;
	status: 'success' | 'not_found' | 'error' | 'rate_limited' | 'skipped';
	dataPoints: number;
	error?: string;
}

export interface LibrarySource {
	name: string;
	sync(db: Db, options: SyncOptions): Promise<SyncResult>;
}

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

export interface EnrichmentSource {
	name: string;
	enrichArtist(db: Db, artistId: number): Promise<EnrichResult>;
}

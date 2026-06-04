import type { Logger } from 'pino';
import type { Config } from '../config.js';
import { BeetsLibrarySource } from './library/beets.js';
import { TautulliListeningSource } from './listening/tautulli.js';
import type { EnrichmentSource, LibrarySource, ListeningSource } from './types.js';

export function createLibrarySource(config: Config, logger: Logger): LibrarySource {
	switch (config.library.type) {
		case 'beets': {
			if (!config.library.dbPath) {
				throw new Error('BEETS_DB_PATH is required for beets library source');
			}
			return new BeetsLibrarySource(config.library.dbPath, logger);
		}
		default:
			throw new Error(`Unknown library source type: ${config.library.type}`);
	}
}

export function createListeningSource(config: Config, logger: Logger): ListeningSource | undefined {
	if (!config.listening) return undefined;

	switch (config.listening.type) {
		case 'tautulli':
			return new TautulliListeningSource(config.listening.url, config.listening.apiKey, logger);
		default:
			throw new Error(`Unknown listening source type: ${config.listening.type}`);
	}
}

export function createEnrichmentSources(config: Config): EnrichmentSource[] {
	const sources: EnrichmentSource[] = [];

	if (config.enrichment?.musicbrainz?.enabled) {
		// TODO: Phase 3 implementation
	}

	if (config.enrichment?.lastfm) {
		// TODO: Phase 3 implementation
	}

	if (config.enrichment?.listenbrainz) {
		// TODO: Phase 3 implementation
	}

	return sources;
}

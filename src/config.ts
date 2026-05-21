import { z } from 'zod';

const configSchema = z.object({
	mcpPort: z.coerce.number().default(8765),
	dbPath: z.string().default('./data/music-mcp.db'),

	library: z.object({
		type: z.literal('beets').default('beets'),
		dbPath: z.string().optional(),
		configPath: z.string().optional(),
	}),

	listening: z
		.object({
			type: z.literal('tautulli').default('tautulli'),
			url: z.string().url(),
			apiKey: z.string().min(1),
		})
		.optional(),

	enrichment: z
		.object({
			musicbrainz: z.object({ enabled: z.boolean().default(true) }).optional(),
			lastfm: z.object({ apiKey: z.string().min(1) }).optional(),
			listenbrainz: z.object({ token: z.string().optional() }).optional(),
			spotify: z
				.object({
					clientId: z.string().min(1),
					clientSecret: z.string().min(1),
				})
				.optional(),
		})
		.optional(),

	sync: z
		.object({
			periodicIntervalMinutes: z.coerce.number().default(0),
		})
		.optional(),
});

export type Config = z.infer<typeof configSchema>;

export function loadConfig(): Config {
	return configSchema.parse({
		mcpPort: process.env.MCP_PORT,
		dbPath: process.env.DB_PATH,

		library: {
			type: 'beets',
			dbPath: process.env.BEETS_DB_PATH,
			configPath: process.env.BEETS_CONFIG_PATH,
		},

		listening: process.env.TAUTULLI_URL
			? {
					type: 'tautulli',
					url: process.env.TAUTULLI_URL,
					apiKey: process.env.TAUTULLI_API_KEY,
				}
			: undefined,

		enrichment:
			process.env.LASTFM_API_KEY || process.env.LISTENBRAINZ_TOKEN
				? {
						musicbrainz: { enabled: true },
						lastfm: process.env.LASTFM_API_KEY ? { apiKey: process.env.LASTFM_API_KEY } : undefined,
						listenbrainz: process.env.LISTENBRAINZ_TOKEN
							? { token: process.env.LISTENBRAINZ_TOKEN }
							: undefined,
						spotify:
							process.env.SPOTIFY_CLIENT_ID && process.env.SPOTIFY_CLIENT_SECRET
								? {
										clientId: process.env.SPOTIFY_CLIENT_ID,
										clientSecret: process.env.SPOTIFY_CLIENT_SECRET,
									}
								: undefined,
					}
				: undefined,

		sync: {
			periodicIntervalMinutes: process.env.SYNC_INTERVAL_MINUTES,
		},
	});
}

import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import type { Logger } from 'pino';
import * as schema from './schema.js';

export type Db = ReturnType<typeof createDatabase>;

export function createDatabase(dbPath: string, logger: Logger) {
	const dir = dirname(dbPath);
	if (!existsSync(dir)) {
		mkdirSync(dir, { recursive: true });
	}

	const sqlite = new Database(dbPath);
	sqlite.pragma('journal_mode = WAL');
	sqlite.pragma('foreign_keys = ON');

	const db = drizzle(sqlite, { schema });

	logger.info({ dbPath }, 'database connected');

	return db;
}

export function migrateDatabase(db: Db, logger: Logger) {
	migrate(db, { migrationsFolder: './drizzle' });
	logger.info('database migrations applied');
}

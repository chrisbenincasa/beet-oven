CREATE TABLE `albums` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`release_group_mbid` text,
	`release_mbid` text,
	`title` text NOT NULL,
	`artist_id` integer NOT NULL,
	`year` integer,
	`original_year` integer,
	`label` text,
	`catalog_number` text,
	`genre` text,
	`total_tracks` integer,
	`total_discs` integer,
	`format` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`artist_id`) REFERENCES `known_artists`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_albums_artist` ON `albums` (`artist_id`);--> statement-breakpoint
CREATE INDEX `idx_albums_year` ON `albums` (`year`);--> statement-breakpoint
CREATE INDEX `idx_albums_genre` ON `albums` (`genre`);--> statement-breakpoint
CREATE INDEX `idx_albums_label` ON `albums` (`label`);--> statement-breakpoint
CREATE INDEX `idx_albums_rg_mbid` ON `albums` (`release_group_mbid`);--> statement-breakpoint
CREATE TABLE `artist_relations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`source_artist_id` integer NOT NULL,
	`target_artist_id` integer,
	`target_mbid` text,
	`target_name` text NOT NULL,
	`relation_type` text NOT NULL,
	`direction` text NOT NULL,
	`attributes` text,
	`source` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`source_artist_id`) REFERENCES `known_artists`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`target_artist_id`) REFERENCES `known_artists`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_artist_relations_source` ON `artist_relations` (`source_artist_id`);--> statement-breakpoint
CREATE INDEX `idx_artist_relations_target` ON `artist_relations` (`target_artist_id`);--> statement-breakpoint
CREATE TABLE `artist_similarities` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`artist_id` integer NOT NULL,
	`similar_artist_id` integer,
	`similar_mbid` text,
	`similar_name` text NOT NULL,
	`score` real,
	`source` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`artist_id`) REFERENCES `known_artists`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`similar_artist_id`) REFERENCES `known_artists`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_artist_sim_artist` ON `artist_similarities` (`artist_id`);--> statement-breakpoint
CREATE INDEX `idx_artist_sim_similar` ON `artist_similarities` (`similar_artist_id`);--> statement-breakpoint
CREATE TABLE `artist_tags` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`artist_id` integer NOT NULL,
	`tag` text NOT NULL,
	`weight` real,
	`source` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`artist_id`) REFERENCES `known_artists`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_artist_tags_artist` ON `artist_tags` (`artist_id`);--> statement-breakpoint
CREATE INDEX `idx_artist_tags_tag` ON `artist_tags` (`tag`);--> statement-breakpoint
CREATE TABLE `audio_features` (
	`track_id` integer PRIMARY KEY NOT NULL,
	`spotify_id` text,
	`energy` real,
	`valence` real,
	`danceability` real,
	`acousticness` real,
	`instrumentalness` real,
	`tempo` real,
	`musical_key` integer,
	`mode` integer,
	`loudness` real,
	`speechiness` real,
	`source` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`track_id`) REFERENCES `tracks`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `enrichment_queue` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`artist_id` integer NOT NULL,
	`source` text NOT NULL,
	`priority` integer DEFAULT 0,
	`status` text DEFAULT 'pending' NOT NULL,
	`attempts` integer DEFAULT 0,
	`last_attempt_at` text,
	`error_message` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`artist_id`) REFERENCES `known_artists`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_enrichment_queue_status` ON `enrichment_queue` (`status`);--> statement-breakpoint
CREATE INDEX `idx_enrichment_queue_artist` ON `enrichment_queue` (`artist_id`);--> statement-breakpoint
CREATE TABLE `known_artists` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`mbid` text,
	`name` text NOT NULL,
	`sort_name` text,
	`type` text,
	`area` text,
	`begin_year` integer,
	`end_year` integer,
	`disambiguation` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `known_artists_mbid_unique` ON `known_artists` (`mbid`);--> statement-breakpoint
CREATE INDEX `idx_known_artists_name` ON `known_artists` (`name`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_known_artists_mbid` ON `known_artists` (`mbid`);--> statement-breakpoint
CREATE TABLE `library_artists` (
	`artist_id` integer PRIMARY KEY NOT NULL,
	`first_imported_at` text,
	`source` text NOT NULL,
	FOREIGN KEY (`artist_id`) REFERENCES `known_artists`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `listening_history` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`track_id` integer,
	`track_title` text NOT NULL,
	`artist_name` text NOT NULL,
	`album_title` text,
	`played_at` text NOT NULL,
	`duration_played` real,
	`completion_pct` real,
	`source` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`track_id`) REFERENCES `tracks`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_listening_played_at` ON `listening_history` (`played_at`);--> statement-breakpoint
CREATE INDEX `idx_listening_artist` ON `listening_history` (`artist_name`);--> statement-breakpoint
CREATE INDEX `idx_listening_track` ON `listening_history` (`track_id`);--> statement-breakpoint
CREATE TABLE `sync_state` (
	`source` text PRIMARY KEY NOT NULL,
	`last_sync_at` text,
	`records_synced` integer DEFAULT 0,
	`status` text,
	`error_message` text,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `tracks` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`recording_mbid` text,
	`title` text NOT NULL,
	`artist_id` integer NOT NULL,
	`album_id` integer,
	`disc_number` integer DEFAULT 1,
	`track_number` integer,
	`duration` real,
	`genre` text,
	`format` text,
	`bitrate` integer,
	`sample_rate` integer,
	`channels` integer,
	`file_path` text,
	`file_size` integer,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`artist_id`) REFERENCES `known_artists`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`album_id`) REFERENCES `albums`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_tracks_artist` ON `tracks` (`artist_id`);--> statement-breakpoint
CREATE INDEX `idx_tracks_album` ON `tracks` (`album_id`);--> statement-breakpoint
CREATE INDEX `idx_tracks_recording_mbid` ON `tracks` (`recording_mbid`);
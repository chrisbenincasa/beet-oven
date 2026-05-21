export interface ArtistSummary {
	id: number;
	mbid: string | null;
	name: string;
	sortName: string | null;
	type: string | null;
	area: string | null;
	beginYear: number | null;
	endYear: number | null;
	albumCount: number;
	trackCount: number;
}

export interface Album {
	id: number;
	releaseGroupMbid: string | null;
	releaseMbid: string | null;
	title: string;
	artist: { id: number; name: string; mbid: string | null };
	year: number | null;
	originalYear: number | null;
	label: string | null;
	catalogNumber: string | null;
	genre: string | null;
	totalTracks: number | null;
	totalDiscs: number | null;
	format: string | null;
}

export interface Track {
	id: number;
	recordingMbid: string | null;
	title: string;
	artist: { id: number; name: string; mbid: string | null };
	album: { id: number; title: string; mbid: string | null; year: number | null } | null;
	discNumber: number | null;
	trackNumber: number | null;
	duration: number | null;
	genre: string | null;
	format: string | null;
	bitrate: number | null;
}

export interface SearchFilters {
	artist?: string;
	album?: string;
	title?: string;
	genre?: string;
	year?: { min?: number; max?: number };
	format?: string;
	label?: string;
	tags?: string[];
}

export interface SearchSort {
	field: string;
	direction: 'asc' | 'desc';
}

export interface PaginatedResult<T> {
	results: T[];
	total: number;
	limit: number;
	offset: number;
}

export interface LibraryStats {
	totalTracks: number;
	totalAlbums: number;
	totalArtists: number;
	formats: Record<string, number>;
	totalDuration: number;
	totalSize: number;
	topGenres: { genre: string; count: number }[];
	decadeDistribution: Record<string, number>;
}

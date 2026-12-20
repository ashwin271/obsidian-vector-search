import type { ChunkingStrategy } from './core/chunking';

export interface VectorSearchSettings {
	ollamaUrl: string;
	modelName: string;
	/** Keep the index up to date automatically (on startup and when notes change). */
	autoIndex: boolean;
	/** Folder paths (vault-relative) whose notes are never indexed. */
	excludedFolders: string[];
	minSimilarity: number;
	maxResults: number;
	chunkingStrategy: ChunkingStrategy;
	chunkSize: number;
	chunkOverlap: number;
}

export const DEFAULT_SETTINGS: VectorSearchSettings = {
	ollamaUrl: 'http://localhost:11434',
	modelName: 'nomic-embed-text:latest',
	autoIndex: true,
	excludedFolders: [],
	minSimilarity: 0.4,
	maxResults: 20,
	chunkingStrategy: 'paragraph',
	chunkSize: 1000,
	chunkOverlap: 100,
};

/**
 * Builds settings from whatever is stored in data.json, including the
 * 0.1–0.3 format (`ollamaURL`, `searchThreshold`, inline `vectors`, …).
 */
export function migrateSettings(raw: unknown): VectorSearchSettings {
	const data = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
	const settings: VectorSearchSettings = { ...DEFAULT_SETTINGS, excludedFolders: [] };

	const pickString = (key: string): string | undefined => {
		const value = data[key];
		return typeof value === 'string' && value.trim() ? value : undefined;
	};
	const pickNumber = (key: string): number | undefined => {
		const value = data[key];
		return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
	};

	settings.ollamaUrl = pickString('ollamaUrl') ?? pickString('ollamaURL') ?? settings.ollamaUrl;
	settings.modelName = pickString('modelName') ?? settings.modelName;
	if (typeof data.autoIndex === 'boolean') {
		settings.autoIndex = data.autoIndex;
	}
	if (Array.isArray(data.excludedFolders)) {
		settings.excludedFolders = data.excludedFolders.filter((f): f is string => typeof f === 'string');
	}
	settings.minSimilarity = clamp(pickNumber('minSimilarity') ?? settings.minSimilarity, 0, 1);
	settings.maxResults = clamp(Math.round(pickNumber('maxResults') ?? settings.maxResults), 1, 100);
	if (data.chunkingStrategy === 'paragraph' || data.chunkingStrategy === 'character') {
		settings.chunkingStrategy = data.chunkingStrategy;
	}
	settings.chunkSize = clamp(Math.round(pickNumber('chunkSize') ?? settings.chunkSize), 0, 8000);
	settings.chunkOverlap = clamp(Math.round(pickNumber('chunkOverlap') ?? settings.chunkOverlap), 0, 1000);
	return settings;
}

export function isExcluded(path: string, excludedFolders: string[]): boolean {
	return excludedFolders.some((folder) => path === folder || path.startsWith(`${folder}/`));
}

function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}

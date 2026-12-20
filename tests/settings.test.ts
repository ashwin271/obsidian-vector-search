import { describe, expect, it } from 'vitest';
import { getModelPrefixes, isSameModel, normalizeModelName } from '../src/core/model-prefixes';
import { DEFAULT_SETTINGS, isExcluded, migrateSettings } from '../src/settings';

describe('migrateSettings', () => {
	it('uses defaults for empty data', () => {
		expect(migrateSettings(null)).toEqual(DEFAULT_SETTINGS);
		expect(migrateSettings('garbage')).toEqual(DEFAULT_SETTINGS);
	});

	it('migrates the 0.3.0 format and drops removed fields', () => {
		const migrated = migrateSettings({
			ollamaURL: 'http://gpu-box:11434',
			searchThreshold: 0.8,
			maxResults: 10,
			chunkSize: 500,
			chunkOverlap: 100,
			chunkingStrategy: 'character',
			debounceTime: 300,
			fileProcessingDebounceTime: 2000,
			modelName: 'nomic-embed-text:latest',
			vectors: [{ path: 'a.md', embedding: [1] }],
			lastIndexTime: 123,
			lastIndexCount: 4,
		});
		expect(migrated).toEqual({
			...DEFAULT_SETTINGS,
			ollamaUrl: 'http://gpu-box:11434',
			maxResults: 10,
			chunkSize: 500,
			chunkingStrategy: 'character',
		});
		expect(migrated).not.toHaveProperty('vectors');
	});

	it('clamps out-of-range values', () => {
		const migrated = migrateSettings({ minSimilarity: 4, maxResults: -3, chunkSize: 1e9 });
		expect(migrated.minSimilarity).toBe(1);
		expect(migrated.maxResults).toBe(1);
		expect(migrated.chunkSize).toBe(8000);
	});
});

describe('isExcluded', () => {
	it('matches folders and their descendants only', () => {
		expect(isExcluded('Templates/daily.md', ['Templates'])).toBe(true);
		expect(isExcluded('Templates/sub/x.md', ['Templates'])).toBe(true);
		expect(isExcluded('TemplatesOld/x.md', ['Templates'])).toBe(false);
		expect(isExcluded('notes/x.md', [])).toBe(false);
	});
});

describe('model names', () => {
	it('treats a missing tag as :latest', () => {
		expect(normalizeModelName(' nomic-embed-text ')).toBe('nomic-embed-text:latest');
		expect(normalizeModelName('bge-m3:567m')).toBe('bge-m3:567m');
		expect(isSameModel('nomic-embed-text', 'nomic-embed-text:latest')).toBe(true);
		expect(isSameModel('nomic-embed-text:v1.5', 'nomic-embed-text:latest')).toBe(false);
	});

	it('knows task prefixes for popular models', () => {
		expect(getModelPrefixes('nomic-embed-text:latest')).toEqual({
			query: 'search_query: ',
			document: 'search_document: ',
		});
		expect(getModelPrefixes('mxbai-embed-large').query).toMatch(/^Represent/);
		expect(getModelPrefixes('bge-m3')).toEqual({ query: '', document: '' });
	});
});

import { describe, expect, it } from 'vitest';
import { hasFilters, makeFilter, parseQuery } from '../src/core/query';

describe('parseQuery', () => {
	it('separates filters from the search text', () => {
		expect(parseQuery('path:Projects docker setup tag:#infra')).toEqual({
			text: 'docker setup',
			paths: ['projects'],
			excludedPaths: [],
			tags: ['infra'],
			excludedTags: [],
		});
	});

	it('supports quoted values and exclusions', () => {
		const q = parseQuery('chat bug path:"Vital View" -path:Archive -tag:draft');
		expect(q.text).toBe('chat bug');
		expect(q.paths).toEqual(['vital view']);
		expect(q.excludedPaths).toEqual(['archive']);
		expect(q.excludedTags).toEqual(['draft']);
	});

	it('leaves plain text and words containing colons alone', () => {
		expect(parseQuery('how do I fix a merge conflict')).toMatchObject({ text: 'how do I fix a merge conflict' });
		expect(hasFilters(parseQuery('http://example.com notes'))).toBe(false);
	});
});

describe('makeFilter', () => {
	const tags: Record<string, string[]> = {
		'Projects/api/Readme.md': ['#infra', '#rust/async'],
		'Projects/Archive/old.md': ['#infra'],
		'Daily/2025-01-01.md': [],
	};
	const tagsOf = (path: string) => tags[path] ?? [];

	it('returns undefined without filters', () => {
		expect(makeFilter(parseQuery('just words'), tagsOf)).toBeUndefined();
	});

	it('filters by path, case-insensitively, with exclusions', () => {
		const filter = makeFilter(parseQuery('x path:projects -path:archive'), tagsOf);
		expect(Object.keys(tags).filter((p) => filter?.(p))).toEqual(['Projects/api/Readme.md']);
	});

	it('filters by tag, including nested tags', () => {
		const filter = makeFilter(parseQuery('x tag:rust'), tagsOf);
		expect(Object.keys(tags).filter((p) => filter?.(p))).toEqual(['Projects/api/Readme.md']);
		const notInfra = makeFilter(parseQuery('x -tag:#infra'), tagsOf);
		expect(Object.keys(tags).filter((p) => notInfra?.(p))).toEqual(['Daily/2025-01-01.md']);
	});
});

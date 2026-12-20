import { describe, expect, it } from 'vitest';
import { VectorIndex, makePreview, type IndexSignature } from '../src/core/vector-index';
import { normalize } from '../src/core/vector-math';

const signature: IndexSignature = {
	model: 'nomic-embed-text:latest',
	chunking: { strategy: 'paragraph', size: 1000, overlap: 100 },
};

function chunk(vector: number[], startLine = 0, preview = '') {
	return { startLine, endLine: startLine, preview, vector: normalize(vector) };
}

function sampleIndex(): VectorIndex {
	const index = new VectorIndex();
	index.reset(signature);
	index.set('a.md', { mtime: 1, chunks: [chunk([1, 0, 0]), chunk([0.9, 0.1, 0], 5)] });
	index.set('b.md', { mtime: 2, chunks: [chunk([0, 1, 0])] });
	index.set('folder/c.md', { mtime: 3, chunks: [chunk([0.7, 0.7, 0], 2, 'mixed')] });
	return index;
}

describe('VectorIndex', () => {
	it('counts files and chunks', () => {
		const index = sampleIndex();
		expect(index.fileCount).toBe(3);
		expect(index.chunkCount).toBe(4);
	});

	it('returns one best chunk per note, ranked by score', () => {
		const results = sampleIndex().search(normalize([1, 0, 0]), { limit: 10, minScore: 0 });
		expect(results.map((r) => r.path)).toEqual(['a.md', 'folder/c.md', 'b.md']);
		expect(results[0]?.score).toBeCloseTo(1);
		expect(results[0]?.chunk.startLine).toBe(0);
	});

	it('applies the minimum score and limit', () => {
		const index = sampleIndex();
		expect(index.search(normalize([1, 0, 0]), { limit: 10, minScore: 0.5 }).map((r) => r.path)).toEqual([
			'a.md',
			'folder/c.md',
		]);
		expect(index.search(normalize([1, 0, 0]), { limit: 1, minScore: 0 })).toHaveLength(1);
	});

	it('finds related notes and excludes the note itself', () => {
		const related = sampleIndex().related('a.md', { limit: 10, minScore: 0 });
		expect(related?.map((r) => r.path)).toEqual(['folder/c.md', 'b.md']);
		expect(sampleIndex().related('missing.md', { limit: 10, minScore: 0 })).toBeNull();
	});

	it('renames and deletes entries', () => {
		const index = sampleIndex();
		expect(index.rename('b.md', 'renamed.md')).toBe(true);
		expect(index.files.has('renamed.md')).toBe(true);
		expect(index.rename('nope.md', 'x.md')).toBe(false);
		expect(index.delete('renamed.md')).toBe(true);
		expect(index.fileCount).toBe(2);
	});

	it('detects settings changes through the signature', () => {
		const index = sampleIndex();
		expect(index.matches(signature)).toBe(true);
		expect(index.matches({ ...signature, model: 'nomic-embed-text' })).toBe(true);
		expect(index.matches({ ...signature, model: 'mxbai-embed-large' })).toBe(false);
		expect(index.matches({ ...signature, chunking: { ...signature.chunking, size: 500 } })).toBe(false);
		expect(new VectorIndex().matches(signature)).toBe(false);
	});

	it('serializes and restores', () => {
		const index = sampleIndex();
		const restored = VectorIndex.fromJSON(JSON.parse(JSON.stringify(index.toJSON())));
		expect(restored).not.toBeNull();
		expect(restored?.signature).toEqual(signature);
		expect(restored?.chunkCount).toBe(4);
		const query = normalize([1, 0, 0]);
		expect(restored?.search(query, { limit: 10, minScore: 0 })).toEqual(
			index.search(query, { limit: 10, minScore: 0 }),
		);
	});

	it('rejects legacy and unknown formats', () => {
		expect(VectorIndex.fromJSON([{ path: 'a.md', embedding: [1, 2] }])).toBeNull();
		expect(VectorIndex.fromJSON({ version: 99, files: {} })).toBeNull();
		expect(VectorIndex.fromJSON(null)).toBeNull();
	});
});

describe('makePreview', () => {
	it('strips markdown noise and collapses whitespace', () => {
		expect(makePreview('# Heading\n\nSome **bold** [[Target|alias]] and [link](http://x).')).toBe(
			'Heading Some bold alias and link.',
		);
	});

	it('truncates long text', () => {
		const preview = makePreview('word '.repeat(100), 20);
		expect(preview.length).toBeLessThanOrEqual(20);
		expect(preview.endsWith('…')).toBe(true);
	});
});

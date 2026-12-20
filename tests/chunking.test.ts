import { describe, expect, it } from 'vitest';
import { bodyStart, cleanForEmbedding, isDrawingFile, splitIntoChunks, type ChunkingOptions } from '../src/core/chunking';

const paragraph = (size: number, overlap = 0): ChunkingOptions => ({ strategy: 'paragraph', size, overlap });
const character = (size: number, overlap = 0): ChunkingOptions => ({ strategy: 'character', size, overlap });

describe('bodyStart', () => {
	it('skips YAML frontmatter', () => {
		const note = '---\ntags: [a]\n---\nBody';
		expect(note.slice(bodyStart(note))).toBe('Body');
	});

	it('returns 0 without frontmatter', () => {
		expect(bodyStart('Just text\n---\n')).toBe(0);
	});
});

describe('splitIntoChunks', () => {
	it('embeds the whole body when size is 0', () => {
		const chunks = splitIntoChunks('---\na: 1\n---\nHello\n\nWorld', paragraph(0));
		expect(chunks).toHaveLength(1);
		expect(chunks[0]?.text).toBe('Hello\n\nWorld');
		expect(chunks[0]?.startLine).toBe(3);
		expect(chunks[0]?.endLine).toBe(5);
	});

	it('returns nothing for empty or whitespace-only notes', () => {
		expect(splitIntoChunks('', paragraph(500))).toEqual([]);
		expect(splitIntoChunks('  \n\n \n', paragraph(500))).toEqual([]);
		expect(splitIntoChunks('---\ntitle: x\n---\n', paragraph(500))).toEqual([]);
	});

	it('groups paragraphs up to the size limit', () => {
		const note = ['aaaa', 'bbbb', 'cccc'].join('\n\n');
		const chunks = splitIntoChunks(note, paragraph(10));
		expect(chunks.map((c) => c.text)).toEqual(['aaaa\n\nbbbb', 'cccc']);
		expect(chunks.map((c) => [c.startLine, c.endLine])).toEqual([
			[0, 2],
			[4, 4],
		]);
	});

	it('windows a paragraph that is larger than the limit', () => {
		const chunks = splitIntoChunks('x'.repeat(25), paragraph(10));
		expect(chunks.map((c) => c.text.length)).toEqual([10, 10, 5]);
	});

	it('keeps offsets pointing into the original note', () => {
		const note = '---\nk: v\n---\n# Title\n\nFirst para.\n\nSecond para.';
		for (const chunk of splitIntoChunks(note, paragraph(15))) {
			expect(note.slice(chunk.start, chunk.end)).toBe(chunk.text);
		}
	});

	it('uses overlapping character windows', () => {
		const chunks = splitIntoChunks('abcdefghij', character(4, 2));
		expect(chunks.map((c) => c.text)).toEqual(['abcd', 'cdef', 'efgh', 'ghij']);
	});

	it('terminates even when overlap is not smaller than size', () => {
		const chunks = splitIntoChunks('a'.repeat(1000), character(100, 100));
		expect(chunks.length).toBeGreaterThan(0);
		expect(chunks.length).toBeLessThan(25);
	});

	it('reports line numbers for character windows', () => {
		const note = 'line0\nline1\nline2\nline3';
		const chunks = splitIntoChunks(note, character(12));
		expect(chunks[0]).toMatchObject({ startLine: 0, endLine: 1 });
		expect(chunks[1]).toMatchObject({ startLine: 2, endLine: 3 });
	});
});

describe('cleanForEmbedding', () => {
	it('drops long encoded blobs but keeps normal text and code', () => {
		const blob = 'A'.repeat(200);
		expect(cleanForEmbedding(`Image: data:image/png;base64,${blob} done`)).toBe('Image: done');
		expect(cleanForEmbedding('const x = foo(bar);')).toBe('const x = foo(bar);');
		expect(cleanForEmbedding(blob)).toBe('');
	});
});

describe('isDrawingFile', () => {
	it('detects Excalidraw drawings by name or frontmatter', () => {
		expect(isDrawingFile('Excalidraw/Drawing 1.excalidraw.md')).toBe(true);
		expect(isDrawingFile('notes/sketch.md', { 'excalidraw-plugin': 'parsed' })).toBe(true);
		expect(isDrawingFile('notes/plain.md', { tags: ['x'] })).toBe(false);
	});
});

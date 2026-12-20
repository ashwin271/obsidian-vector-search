export type ChunkingStrategy = 'paragraph' | 'character';

export interface ChunkingOptions {
	strategy: ChunkingStrategy;
	/** Target chunk size in characters. 0 embeds the whole note as one chunk. */
	size: number;
	/** Characters shared between neighbouring chunks (character windows only). */
	overlap: number;
}

export interface TextChunk {
	text: string;
	/** Offset of the first character in the original note. */
	start: number;
	/** Offset just past the last character in the original note. */
	end: number;
	/** 0-based line of `start`. */
	startLine: number;
	/** 0-based line of the last character. */
	endLine: number;
}

interface Span {
	start: number;
	end: number;
}

const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;

/** Runs of 80+ non-space characters: base64 images, data URIs, minified code, hashes. */
const BLOB = /\S{80,}/g;

/** Text sent to the embedding model: drops encoded blobs that carry no meaning. */
export function cleanForEmbedding(text: string): string {
	return text.replace(BLOB, ' ').replace(/[ \t]{2,}/g, ' ').trim();
}

/** Excalidraw drawings are stored as Markdown but contain encoded drawing data. */
export function isDrawingFile(path: string, frontmatter?: Record<string, unknown> | null): boolean {
	return path.toLowerCase().endsWith('.excalidraw.md') || Boolean(frontmatter?.['excalidraw-plugin']);
}

/** Returns the offset where the note body starts (after YAML frontmatter). */
export function bodyStart(content: string): number {
	const match = FRONTMATTER.exec(content);
	return match ? match[0].length : 0;
}

/**
 * Splits a note into chunks for embedding. Offsets and line numbers always
 * refer to the original content so results can link back to the source.
 */
export function splitIntoChunks(content: string, options: ChunkingOptions): TextChunk[] {
	const start = bodyStart(content);
	const size = Math.max(0, Math.floor(options.size));
	let spans: Span[];

	if (size === 0) {
		spans = [{ start, end: content.length }];
	} else if (options.strategy === 'character') {
		spans = characterWindows(start, content.length, size, options.overlap);
	} else {
		spans = paragraphChunks(content, start, size, options.overlap);
	}

	const lineStarts = computeLineStarts(content);
	const chunks: TextChunk[] = [];
	for (const span of spans) {
		const trimmed = trimSpan(content, span);
		if (!trimmed) {
			continue;
		}
		chunks.push({
			text: content.slice(trimmed.start, trimmed.end),
			start: trimmed.start,
			end: trimmed.end,
			startLine: lineAt(lineStarts, trimmed.start),
			endLine: lineAt(lineStarts, trimmed.end - 1),
		});
	}
	return chunks;
}

function characterWindows(start: number, end: number, size: number, overlap: number): Span[] {
	// Overlap must leave room to move forward, otherwise we'd loop forever.
	const safeOverlap = Math.min(Math.max(0, Math.floor(overlap)), Math.floor(size / 2));
	const step = size - safeOverlap;
	const spans: Span[] = [];
	for (let i = start; i < end; i += step) {
		spans.push({ start: i, end: Math.min(i + size, end) });
		if (i + size >= end) {
			break;
		}
	}
	return spans;
}

function paragraphChunks(content: string, start: number, size: number, overlap: number): Span[] {
	const paragraphs = findParagraphs(content, start);
	const spans: Span[] = [];
	let current: Span | null = null;

	const flush = () => {
		if (current) {
			spans.push(current);
			current = null;
		}
	};

	for (const paragraph of paragraphs) {
		const length = paragraph.end - paragraph.start;
		if (length > size) {
			// A single huge paragraph would be truncated by the model; window it.
			flush();
			spans.push(...characterWindows(paragraph.start, paragraph.end, size, overlap));
			continue;
		}
		if (current && paragraph.end - current.start > size) {
			flush();
		}
		if (current) {
			current.end = paragraph.end;
		} else {
			current = { start: paragraph.start, end: paragraph.end };
		}
	}
	flush();
	return spans;
}

function findParagraphs(content: string, start: number): Span[] {
	const paragraphs: Span[] = [];
	let paragraphStart = -1;
	let paragraphEnd = -1;
	let offset = start;
	while (offset <= content.length) {
		const newline = content.indexOf('\n', offset);
		const lineEnd = newline === -1 ? content.length : newline;
		const isBlank = content.slice(offset, lineEnd).trim().length === 0;
		if (isBlank) {
			if (paragraphStart !== -1) {
				paragraphs.push({ start: paragraphStart, end: paragraphEnd });
				paragraphStart = -1;
			}
		} else {
			if (paragraphStart === -1) {
				paragraphStart = offset;
			}
			paragraphEnd = lineEnd;
		}
		if (newline === -1) {
			break;
		}
		offset = newline + 1;
	}
	if (paragraphStart !== -1) {
		paragraphs.push({ start: paragraphStart, end: paragraphEnd });
	}
	return paragraphs;
}

function trimSpan(content: string, span: Span): Span | null {
	let { start, end } = span;
	while (start < end && /\s/.test(content.charAt(start))) start++;
	while (end > start && /\s/.test(content.charAt(end - 1))) end--;
	return start < end ? { start, end } : null;
}

function computeLineStarts(content: string): number[] {
	const starts = [0];
	for (let i = 0; i < content.length; i++) {
		if (content.charCodeAt(i) === 10) {
			starts.push(i + 1);
		}
	}
	return starts;
}

function lineAt(lineStarts: number[], offset: number): number {
	let low = 0;
	let high = lineStarts.length - 1;
	while (low < high) {
		const mid = (low + high + 1) >> 1;
		if ((lineStarts[mid] as number) <= offset) {
			low = mid;
		} else {
			high = mid - 1;
		}
	}
	return low;
}

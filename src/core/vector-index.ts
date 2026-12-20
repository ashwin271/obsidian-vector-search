import { cleanForEmbedding, type ChunkingOptions } from './chunking';
import { isSameModel } from './model-prefixes';
import { centroid, decodeVector, dot, encodeVector } from './vector-math';

/** Bump when the stored format or how text is embedded changes; older indexes are rebuilt. */
export const INDEX_FORMAT_VERSION = 3;

export interface IndexedChunk {
	startLine: number;
	endLine: number;
	/** Short plain-text excerpt shown in search results. */
	preview: string;
	/** Headings the passage sits under, outermost first. */
	headings?: string[];
	/** L2-normalized embedding. */
	vector: Float32Array;
}

export interface IndexedFile {
	/** File modification time when it was embedded; used to skip unchanged notes. */
	mtime: number;
	chunks: IndexedChunk[];
}

/** Settings that determine whether stored vectors are still usable. */
export interface IndexSignature {
	model: string;
	chunking: ChunkingOptions;
}

export interface SearchResult {
	path: string;
	score: number;
	chunk: IndexedChunk;
}

export interface SearchOptions {
	limit: number;
	minScore: number;
	excludePaths?: ReadonlySet<string>;
	/** Return false to leave a note out (e.g. `path:` / `tag:` filters). */
	filter?: (path: string) => boolean;
}

interface SerializedChunk {
	s: number;
	e: number;
	p: string;
	v: string;
	h?: string[];
}

interface SerializedIndex {
	version: number;
	signature: IndexSignature | null;
	files: Record<string, { mtime: number; chunks: SerializedChunk[] }>;
}

export class VectorIndex {
	signature: IndexSignature | null = null;
	readonly files = new Map<string, IndexedFile>();

	get fileCount(): number {
		return this.files.size;
	}

	get chunkCount(): number {
		let count = 0;
		for (const file of this.files.values()) {
			count += file.chunks.length;
		}
		return count;
	}

	/** True when the stored vectors were produced with the given settings. */
	matches(signature: IndexSignature): boolean {
		const current = this.signature;
		if (!current) {
			return false;
		}
		return (
			isSameModel(current.model, signature.model) &&
			current.chunking.strategy === signature.chunking.strategy &&
			current.chunking.size === signature.chunking.size &&
			current.chunking.overlap === signature.chunking.overlap
		);
	}

	reset(signature: IndexSignature | null): void {
		this.signature = signature ? structuredCloneSignature(signature) : null;
		this.files.clear();
	}

	set(path: string, file: IndexedFile): void {
		this.files.set(path, file);
	}

	delete(path: string): boolean {
		return this.files.delete(path);
	}

	rename(oldPath: string, newPath: string): boolean {
		const entry = this.files.get(oldPath);
		if (!entry) {
			return false;
		}
		this.files.delete(oldPath);
		this.files.set(newPath, entry);
		return true;
	}

	/** Best-matching notes for a normalized query vector (one result per note). */
	search(query: Float32Array, options: SearchOptions): SearchResult[] {
		const best = new Map<string, SearchResult>();
		for (const [path, file] of this.files) {
			if (options.excludePaths?.has(path) || (options.filter && !options.filter(path))) {
				continue;
			}
			for (const chunk of file.chunks) {
				const score = dot(query, chunk.vector);
				if (score < options.minScore) {
					continue;
				}
				const existing = best.get(path);
				if (!existing || score > existing.score) {
					best.set(path, { path, score, chunk });
				}
			}
		}
		return Array.from(best.values())
			.sort((a, b) => b.score - a.score)
			.slice(0, options.limit);
	}

	/** Notes most similar to the note at `path`, or null if it isn't indexed. */
	related(path: string, options: SearchOptions): SearchResult[] | null {
		const file = this.files.get(path);
		if (!file || file.chunks.length === 0) {
			return null;
		}
		const query = centroid(file.chunks.map((chunk) => chunk.vector));
		if (!query) {
			return null;
		}
		const exclude = new Set(options.excludePaths ?? []);
		exclude.add(path);
		return this.search(query, { ...options, excludePaths: exclude });
	}

	toJSON(): SerializedIndex {
		const files: SerializedIndex['files'] = {};
		for (const [path, file] of this.files) {
			files[path] = {
				mtime: file.mtime,
				chunks: file.chunks.map((chunk) => ({
					s: chunk.startLine,
					e: chunk.endLine,
					p: chunk.preview,
					v: encodeVector(chunk.vector),
					...(chunk.headings?.length ? { h: chunk.headings } : {}),
				})),
			};
		}
		return { version: INDEX_FORMAT_VERSION, signature: this.signature, files };
	}

	/** Restores an index; returns null for unknown or legacy formats. */
	static fromJSON(data: unknown): VectorIndex | null {
		if (!isSerializedIndex(data)) {
			return null;
		}
		const index = new VectorIndex();
		index.signature = data.signature;
		for (const [path, file] of Object.entries(data.files)) {
			index.files.set(path, {
				mtime: file.mtime,
				chunks: file.chunks.map((chunk) => ({
					startLine: chunk.s,
					endLine: chunk.e,
					preview: chunk.p,
					vector: decodeVector(chunk.v),
					...(chunk.h?.length ? { headings: chunk.h } : {}),
				})),
			});
		}
		return index;
	}
}

/** Collapses whitespace and strips the most distracting Markdown syntax. */
export function makePreview(text: string, maxLength = 240): string {
	const plain = cleanForEmbedding(text)
		.replace(/!?\[\[([^\]|]+)\|?([^\]]*)\]\]/g, (_m, target: string, alias: string) => alias || target)
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/^#{1,6}\s+/gm, '')
		.replace(/[*_`>]+/g, '')
		.replace(/\s+/g, ' ')
		.trim();
	return plain.length > maxLength ? `${plain.slice(0, maxLength - 1).trimEnd()}…` : plain;
}

function structuredCloneSignature(signature: IndexSignature): IndexSignature {
	return { model: signature.model, chunking: { ...signature.chunking } };
}

function isSerializedIndex(data: unknown): data is SerializedIndex {
	if (typeof data !== 'object' || data === null) {
		return false;
	}
	const candidate = data as Partial<SerializedIndex>;
	return (
		candidate.version === INDEX_FORMAT_VERSION &&
		typeof candidate.files === 'object' &&
		candidate.files !== null
	);
}

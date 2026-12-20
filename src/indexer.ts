import { Events, TFile, debounce, getAllTags, normalizePath } from 'obsidian';
import { cleanForEmbedding, isDrawingFile, splitIntoChunks } from './core/chunking';
import { getModelPrefixes } from './core/model-prefixes';
import { makeFilter, parseQuery } from './core/query';
import { EmbeddingError, describeError } from './core/ollama-client';
import { VectorIndex, makePreview, type IndexSignature, type SearchResult } from './core/vector-index';
import { normalize } from './core/vector-math';
import type VectorSearchPlugin from './main';
import { isExcluded } from './settings';

const INDEX_FILE = 'index.json';
const LEGACY_INDEX_FILE = 'vectors.json';
const EMBED_BATCH_SIZE = 16;
const FILE_CHANGE_DELAY_MS = 2000;
const SAVE_DELAY_MS = 5000;
const QUERY_CACHE_SIZE = 50;

export type IndexerState =
	| { kind: 'idle' }
	| { kind: 'indexing'; done: number; total: number }
	| { kind: 'error'; message: string; reason: EmbeddingError['reason'] | 'unknown' };

/**
 * Owns the vector index: keeps it in sync with the vault, persists it, and
 * answers queries. Emits a `changed` event whenever state or contents change.
 */
export class Indexer extends Events {
	readonly index = new VectorIndex();
	state: IndexerState = { kind: 'idle' };

	private readonly queue = new Set<string>();
	private running = false;
	private currentRun: Promise<void> | null = null;
	private cancelRequested = false;
	private dirty = false;
	private done = 0;
	private readonly queryCache = new Map<string, Float32Array>();

	private readonly scheduleRun = debounce(() => void this.run(), FILE_CHANGE_DELAY_MS, true);
	private readonly scheduleSave = debounce(() => void this.saveIfDirty(), SAVE_DELAY_MS, true);

	constructor(private readonly plugin: VectorSearchPlugin) {
		super();
	}

	get isIndexing(): boolean {
		return this.running;
	}

	/** The settings the index must have been built with to be usable. */
	get signature(): IndexSignature {
		const { modelName, chunkingStrategy, chunkSize, chunkOverlap } = this.plugin.settings;
		return {
			model: modelName,
			chunking: { strategy: chunkingStrategy, size: chunkSize, overlap: chunkOverlap },
		};
	}

	/** True when notes are indexed but with a different model or chunking settings. */
	get isOutdated(): boolean {
		return this.index.fileCount > 0 && !this.index.matches(this.signature);
	}

	private get indexPath(): string {
		return normalizePath(`${this.plugin.manifest.dir ?? ''}/${INDEX_FILE}`);
	}

	async load(): Promise<void> {
		const adapter = this.plugin.app.vault.adapter;
		try {
			if (await adapter.exists(this.indexPath)) {
				const restored = VectorIndex.fromJSON(JSON.parse(await adapter.read(this.indexPath)));
				if (restored) {
					this.index.signature = restored.signature;
					for (const [path, file] of restored.files) {
						this.index.set(path, file);
					}
				}
			}
			// 0.3.x stored vectors in an incompatible format; they get rebuilt.
			const legacyPath = normalizePath(`${this.plugin.manifest.dir ?? ''}/${LEGACY_INDEX_FILE}`);
			if (await adapter.exists(legacyPath)) {
				await adapter.remove(legacyPath);
			}
		} catch (error) {
			console.error('[Vector Search] Could not load the index; it will be rebuilt.', error);
			this.index.reset(null);
		}
		this.trigger('changed');
	}

	async saveIfDirty(): Promise<void> {
		if (!this.dirty) {
			return;
		}
		this.dirty = false;
		try {
			await this.plugin.app.vault.adapter.write(this.indexPath, JSON.stringify(this.index.toJSON()));
		} catch (error) {
			this.dirty = true;
			console.error('[Vector Search] Could not save the index.', error);
		}
	}

	isIndexable(file: TFile): boolean {
		if (file.extension !== 'md' || isExcluded(file.path, this.plugin.settings.excludedFolders)) {
			return false;
		}
		// Excalidraw drawings are mostly encoded drawing data that matches everything.
		const frontmatter = this.plugin.app.metadataCache?.getFileCache(file)?.frontmatter;
		return !isDrawingFile(file.path, frontmatter);
	}

	/** Embeds new and changed notes and forgets deleted or excluded ones. */
	async update(): Promise<void> {
		if (!this.index.matches(this.signature)) {
			this.index.reset(this.signature);
			this.dirty = true;
		}
		const files = this.plugin.app.vault.getMarkdownFiles().filter((file) => this.isIndexable(file));
		const present = new Set(files.map((file) => file.path));
		for (const path of Array.from(this.index.files.keys())) {
			if (!present.has(path)) {
				this.index.delete(path);
				this.dirty = true;
			}
		}
		for (const file of files) {
			if (this.index.files.get(file.path)?.mtime !== file.stat.mtime) {
				this.queue.add(file.path);
			}
		}
		await this.run();
	}

	/** Throws away all vectors and embeds every note again. */
	async rebuild(): Promise<void> {
		this.cancel();
		await this.currentRun;
		this.index.reset(this.signature);
		this.dirty = true;
		this.trigger('changed');
		await this.update();
	}

	async clear(): Promise<void> {
		this.cancel();
		await this.currentRun;
		this.index.reset(null);
		this.dirty = true;
		await this.saveIfDirty();
		this.trigger('changed');
	}

	cancel(): void {
		this.queue.clear();
		if (this.running) {
			this.cancelRequested = true;
		}
	}

	/** Queues a changed note; it's embedded shortly after edits stop. */
	onFileChanged(file: TFile): void {
		if (!this.plugin.settings.autoIndex || !this.isIndexable(file)) {
			return;
		}
		this.queue.add(file.path);
		this.scheduleRun();
	}

	onFileRenamed(file: TFile, oldPath: string): void {
		if (this.queue.delete(oldPath)) {
			this.queue.add(file.path);
		}
		const moved = this.index.rename(oldPath, file.path);
		if (moved && !this.isIndexable(file)) {
			this.index.delete(file.path);
		} else if (!moved) {
			this.onFileChanged(file);
		}
		if (moved) {
			this.markChanged();
		}
	}

	onFileDeleted(path: string): void {
		this.queue.delete(path);
		if (this.index.delete(path)) {
			this.markChanged();
		}
	}

	/**
	 * Semantic search. Supports `path:` and `tag:` filters (see {@link parseQuery}).
	 * Throws {@link EmbeddingError} if the embedding server is unavailable.
	 */
	async search(query: string, excludePaths?: ReadonlySet<string>): Promise<SearchResult[]> {
		const parsed = parseQuery(query);
		if (!parsed.text) {
			return [];
		}
		const vector = await this.embedQuery(parsed.text);
		const { maxResults, minSimilarity } = this.plugin.settings;
		return this.index.search(vector, {
			limit: maxResults,
			minScore: minSimilarity,
			excludePaths,
			filter: makeFilter(parsed, (path) => this.tagsOf(path)),
		});
	}

	/** Notes related to an indexed note. Works offline; returns null if the note isn't indexed. */
	related(path: string, excludePaths?: ReadonlySet<string>): SearchResult[] | null {
		const { maxResults, minSimilarity } = this.plugin.settings;
		return this.index.related(path, { limit: maxResults, minScore: minSimilarity, excludePaths });
	}

	/** Notes linking to or linked from `path`. */
	linkedNotes(path: string): Set<string> {
		const resolved = this.plugin.app.metadataCache.resolvedLinks;
		const linked = new Set(Object.keys(resolved[path] ?? {}));
		for (const [source, targets] of Object.entries(resolved)) {
			if (targets[path]) {
				linked.add(source);
			}
		}
		linked.delete(path);
		return linked;
	}

	private tagsOf(path: string): string[] {
		const file = this.plugin.app.vault.getFileByPath(path);
		const cache = file ? this.plugin.app.metadataCache.getFileCache(file) : null;
		return cache ? (getAllTags(cache) ?? []) : [];
	}

	private async embedQuery(query: string): Promise<Float32Array> {
		const key = `${this.plugin.settings.modelName}\u0000${query}`;
		const cached = this.queryCache.get(key);
		if (cached) {
			return cached;
		}
		const prefix = getModelPrefixes(this.plugin.settings.modelName).query;
		const [raw] = await this.plugin.embedder.embed([`${prefix}${query}`]);
		const vector = normalize(raw ?? []);
		this.queryCache.set(key, vector);
		if (this.queryCache.size > QUERY_CACHE_SIZE) {
			const oldest = this.queryCache.keys().next().value;
			if (oldest !== undefined) {
				this.queryCache.delete(oldest);
			}
		}
		return vector;
	}

	private markChanged(): void {
		this.dirty = true;
		this.scheduleSave();
		this.trigger('changed');
	}

	private setState(state: IndexerState): void {
		this.state = state;
		this.trigger('changed');
	}

	private async run(): Promise<void> {
		if (this.running) {
			return; // The active loop picks up newly queued notes.
		}
		if (!this.index.matches(this.signature)) {
			if (this.index.fileCount > 0) {
				return; // Outdated index: wait for an explicit update or rebuild.
			}
			this.index.reset(this.signature);
		}
		if (this.queue.size === 0) {
			this.setState({ kind: 'idle' });
			await this.saveIfDirty();
			return;
		}

		this.currentRun = this.processQueue();
		try {
			await this.currentRun;
		} finally {
			this.currentRun = null;
		}
	}

	private async processQueue(): Promise<void> {
		this.running = true;
		this.cancelRequested = false;
		this.done = 0;
		this.setState({ kind: 'indexing', done: 0, total: this.queue.size });
		let failure: IndexerState | null = null;

		try {
			while (this.queue.size > 0 && !this.cancelRequested) {
				const path = this.queue.values().next().value as string;
				this.queue.delete(path);
				try {
					await this.indexFile(path);
				} catch (error) {
					if (error instanceof EmbeddingError && error.reason !== 'bad-response') {
						// The server is down or the model is missing: stop and retry later.
						this.queue.add(path);
						failure = { kind: 'error', message: error.message, reason: error.reason };
						break;
					}
					console.error(`[Vector Search] Skipping ${path}: ${describeError(error)}`);
				}
				this.done++;
				this.setState({ kind: 'indexing', done: this.done, total: this.done + this.queue.size });
				if (this.done % 50 === 0) {
					await this.saveIfDirty();
				}
			}
		} finally {
			this.running = false;
			this.cancelRequested = false;
			await this.saveIfDirty();
			this.setState(failure ?? { kind: 'idle' });
		}
	}

	private async indexFile(path: string): Promise<void> {
		const file = this.plugin.app.vault.getFileByPath(path);
		if (!file || !this.isIndexable(file)) {
			if (this.index.delete(path)) {
				this.dirty = true;
			}
			return;
		}

		const mtime = file.stat.mtime;
		const content = await this.plugin.app.vault.cachedRead(file);
		const chunks = splitIntoChunks(content, this.signature.chunking).filter(
			(chunk) => cleanForEmbedding(chunk.text).length > 0,
		);
		const prefix = getModelPrefixes(this.plugin.settings.modelName).document;
		// "Title › Heading › Subheading" gives each passage its context.
		const texts = chunks.map(
			(chunk) => `${prefix}${[file.basename, ...chunk.headings].join(' › ')}\n\n${cleanForEmbedding(chunk.text)}`,
		);

		const vectors: number[][] = [];
		for (let i = 0; i < texts.length; i += EMBED_BATCH_SIZE) {
			if (this.cancelRequested) {
				return;
			}
			vectors.push(...(await this.plugin.embedder.embed(texts.slice(i, i + EMBED_BATCH_SIZE))));
		}

		this.index.set(path, {
			mtime,
			chunks: chunks.map((chunk, i) => ({
				startLine: chunk.startLine,
				endLine: chunk.endLine,
				preview: makePreview(chunk.text),
				vector: normalize(vectors[i] ?? []),
				...(chunk.headings.length ? { headings: chunk.headings } : {}),
			})),
		});
		this.dirty = true;
	}
}

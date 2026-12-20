import type { TFile as ObsidianFile } from 'obsidian';
import { TFile } from './mocks/obsidian';
import { beforeEach, describe, expect, it } from 'vitest';
import { EmbeddingError } from '../src/core/ollama-client';
import { Indexer } from '../src/indexer';
import type VectorSearchPlugin from '../src/main';
import { DEFAULT_SETTINGS, type VectorSearchSettings } from '../src/settings';

/** In-memory vault + fake Ollama that embeds text as letter frequencies. */
class FakeEnvironment {
	files = new Map<string, { file: TFile; content: string }>();
	disk = new Map<string, string>();
	embedCalls = 0;
	embeddedTexts: string[] = [];
	ollamaDown = false;
	links: Record<string, Record<string, number>> = {};
	tags: Record<string, string[]> = {};
	settings: VectorSearchSettings = { ...DEFAULT_SETTINGS, excludedFolders: [], minSimilarity: 0 };
	private clock = 1;

	write(path: string, content: string): ObsidianFile {
		const file = new TFile(path, ++this.clock);
		this.files.set(path, { file, content });
		return asObsidianFile(file);
	}

	plugin(): VectorSearchPlugin {
		const env = this;
		const plugin = {
			settings: env.settings,
			manifest: { id: 'vector-search', dir: '.obsidian/plugins/vector-search' },
			app: {
				metadataCache: {
					resolvedLinks: env.links,
					getFileCache: (file: TFile) => ({ tags: (env.tags[file.path] ?? []).map((tag) => ({ tag })) }),
				},
				vault: {
					getMarkdownFiles: () => Array.from(env.files.values(), (entry) => entry.file),
					getFileByPath: (path: string) => env.files.get(path)?.file ?? null,
					cachedRead: async (file: TFile) => env.files.get(file.path)?.content ?? '',
					adapter: {
						exists: async (path: string) => env.disk.has(path),
						read: async (path: string) => env.disk.get(path) ?? '',
						write: async (path: string, data: string) => void env.disk.set(path, data),
						remove: async (path: string) => void env.disk.delete(path),
					},
				},
			},
			embedder: {
				embed: async (texts: string[]) => {
					if (env.ollamaDown) {
						throw new EmbeddingError('Could not reach Ollama', 'unreachable');
					}
					env.embedCalls++;
					env.embeddedTexts.push(...texts);
					return texts.map(letterHistogram);
				},
			},
		};
		return plugin as unknown as VectorSearchPlugin;
	}
}

/** The mock only implements what the indexer uses. */
function asObsidianFile(file: TFile): ObsidianFile {
	return file as unknown as ObsidianFile;
}

function letterHistogram(text: string): number[] {
	const vector = new Array<number>(26).fill(0);
	for (const char of text.toLowerCase()) {
		const code = char.charCodeAt(0) - 97;
		if (code >= 0 && code < 26) vector[code] = (vector[code] ?? 0) + 1;
	}
	return vector;
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 20));

describe('Indexer', () => {
	let env: FakeEnvironment;
	let indexer: Indexer;

	beforeEach(() => {
		env = new FakeEnvironment();
		env.write('a.md', 'apples and apricots');
		env.write('b.md', 'zebra zoo buzz');
		env.write('Templates/t.md', 'template text');
		indexer = new Indexer(env.plugin());
	});

	it('indexes every note and persists the result', async () => {
		await indexer.update();
		expect(indexer.index.fileCount).toBe(3);
		expect(indexer.state.kind).toBe('idle');
		expect(env.disk.has('.obsidian/plugins/vector-search/index.json')).toBe(true);

		const reloaded = new Indexer(env.plugin());
		await reloaded.load();
		expect(reloaded.index.fileCount).toBe(3);
	});

	it('prefixes document text and includes the note title', async () => {
		await indexer.update();
		expect(env.embeddedTexts).toContain('search_document: a\n\napples and apricots');
	});

	it('adds the heading path to embedded text', async () => {
		env.write('h.md', '# Fruit\n\n## Citrus\nlemons and limes');
		await indexer.update();
		expect(env.embeddedTexts).toContain('search_document: h › Fruit › Citrus\n\n## Citrus\nlemons and limes');
		expect(indexer.index.files.get('h.md')?.chunks.at(-1)?.headings).toEqual(['Fruit', 'Citrus']);
	});

	it('only re-embeds notes that changed', async () => {
		await indexer.update();
		const calls = env.embedCalls;
		await indexer.update();
		expect(env.embedCalls).toBe(calls);

		env.write('a.md', 'apples changed');
		await indexer.update();
		expect(env.embedCalls).toBe(calls + 1);
	});

	it('skips excluded folders and drops notes that become excluded', async () => {
		await indexer.update();
		env.settings.excludedFolders = ['Templates'];
		await indexer.update();
		expect(indexer.index.files.has('Templates/t.md')).toBe(false);
		expect(indexer.index.fileCount).toBe(2);
	});

	it('removes deleted notes on update', async () => {
		await indexer.update();
		env.files.delete('b.md');
		await indexer.update();
		expect(indexer.index.files.has('b.md')).toBe(false);
	});

	it('processes every changed file, not just the last one', async () => {
		await indexer.update();
		const a = env.write('a.md', 'aaa new');
		const b = env.write('b.md', 'bbb new');
		indexer.onFileChanged(a);
		indexer.onFileChanged(b);
		await flush();
		expect(indexer.index.files.get('a.md')?.mtime).toBe(a.stat.mtime);
		expect(indexer.index.files.get('b.md')?.mtime).toBe(b.stat.mtime);
	});

	it('moves vectors on rename without re-embedding', async () => {
		await indexer.update();
		const calls = env.embedCalls;
		const entry = env.files.get('a.md');
		env.files.delete('a.md');
		const renamed = new TFile('notes/a.md', entry?.file.stat.mtime);
		env.files.set('notes/a.md', { file: renamed, content: entry?.content ?? '' });
		indexer.onFileRenamed(asObsidianFile(renamed), 'a.md');
		expect(indexer.index.files.has('notes/a.md')).toBe(true);
		expect(indexer.index.files.has('a.md')).toBe(false);
		expect(env.embedCalls).toBe(calls);
	});

	it('forgets deleted notes immediately', async () => {
		await indexer.update();
		indexer.onFileDeleted('a.md');
		expect(indexer.index.files.has('a.md')).toBe(false);
	});

	it('stops with an error when Ollama goes away and resumes later', async () => {
		env.ollamaDown = true;
		await indexer.update();
		expect(indexer.state).toMatchObject({ kind: 'error', reason: 'unreachable' });
		expect(indexer.index.fileCount).toBe(0);

		env.ollamaDown = false;
		await indexer.update();
		expect(indexer.state.kind).toBe('idle');
		expect(indexer.index.fileCount).toBe(3);
	});

	it('flags the index as outdated when the model changes and rebuilds it', async () => {
		await indexer.update();
		env.settings.modelName = 'mxbai-embed-large';
		expect(indexer.isOutdated).toBe(true);

		// Edits must not mix vectors from different models.
		indexer.onFileChanged(env.write('a.md', 'edited'));
		await flush();
		expect(indexer.index.signature?.model).toBe('nomic-embed-text:latest');

		await indexer.rebuild();
		expect(indexer.isOutdated).toBe(false);
		expect(indexer.index.signature?.model).toBe('mxbai-embed-large');
		expect(indexer.index.fileCount).toBe(3);
	});

	it('cancels a running update and keeps what was finished', async () => {
		for (let i = 0; i < 20; i++) env.write(`bulk/${i}.md`, `note number ${i}`);
		const run = indexer.update();
		await Promise.resolve();
		indexer.cancel();
		await run;
		expect(indexer.isIndexing).toBe(false);
		expect(indexer.index.fileCount).toBeLessThan(23);
	});

	it('searches and finds related notes', async () => {
		env.write('c.md', 'apples apples apricots');
		await indexer.update();
		const related = indexer.related('a.md');
		expect(related?.[0]?.path).toBe('c.md');
		const results = await indexer.search('zebra');
		expect(results[0]?.path).toBe('b.md');
	});
});

describe('Indexer search filters and links', () => {
	it('applies path and tag filters', async () => {
		const env = new FakeEnvironment();
		env.write('Projects/zoo.md', 'zebra zoo');
		env.write('Archive/zoo.md', 'zebra zoo');
		env.write('Other/zoo.md', 'zebra zoo');
		env.tags['Other/zoo.md'] = ['#animals'];
		const indexer = new Indexer(env.plugin());
		await indexer.update();

		expect((await indexer.search('zebra path:projects')).map((r) => r.path)).toEqual(['Projects/zoo.md']);
		expect((await indexer.search('zebra -path:archive')).map((r) => r.path).sort()).toEqual([
			'Other/zoo.md',
			'Projects/zoo.md',
		]);
		expect((await indexer.search('zebra tag:animals')).map((r) => r.path)).toEqual(['Other/zoo.md']);
		expect(await indexer.search('path:projects')).toEqual([]);
		expect(env.embeddedTexts).toContain('search_query: zebra');
	});

	it('finds links in both directions and can hide linked notes', async () => {
		const env = new FakeEnvironment();
		env.write('a.md', 'apples');
		env.write('b.md', 'apples too');
		env.write('c.md', 'apples three');
		env.write('d.md', 'apples four');
		env.links['a.md'] = { 'b.md': 1 };
		env.links['c.md'] = { 'a.md': 2 };
		const indexer = new Indexer(env.plugin());
		await indexer.update();

		const linked = indexer.linkedNotes('a.md');
		expect([...linked].sort()).toEqual(['b.md', 'c.md']);
		expect(indexer.related('a.md', linked)?.map((r) => r.path)).toEqual(['d.md']);
	});
});

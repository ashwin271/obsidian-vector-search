/**
 * End-to-end check against a real Ollama server. Skipped unless OLLAMA_URL is set:
 *   OLLAMA_URL=http://localhost:11434 npm test
 */
import { describe, expect, it } from 'vitest';
import { splitIntoChunks } from '../src/core/chunking';
import { getModelPrefixes } from '../src/core/model-prefixes';
import { OllamaClient, type HttpClient } from '../src/core/ollama-client';
import { OpenAICompatibleClient } from '../src/core/openai-client';
import { VectorIndex, makePreview } from '../src/core/vector-index';
import { normalize } from '../src/core/vector-math';

const baseUrl = process.env.OLLAMA_URL;
const model = process.env.OLLAMA_MODEL ?? 'nomic-embed-text';

const fetchHttp: HttpClient = async ({ url, method, body, contentType, headers }) => {
	const response = await fetch(url, {
		method,
		body,
		headers: { ...(contentType ? { 'Content-Type': contentType } : {}), ...headers },
	});
	return { status: response.status, text: await response.text() };
};

const notes: Record<string, string> = {
	'Cooking/Sourdough.md': '# Sourdough\n\nFeed the starter with flour and water, let the dough rise overnight, then bake in a hot dutch oven.',
	'Cooking/Pasta.md': '# Fresh pasta\n\nMix eggs and semolina, knead the dough, roll it thin and cut tagliatelle.',
	'Tech/Kubernetes.md': '# Kubernetes\n\nDeployments manage replica sets of pods. Services expose pods inside the cluster.',
	'Tech/Postgres.md': '# Postgres tuning\n\nIncrease shared_buffers and add indexes to slow queries found with EXPLAIN ANALYZE.',
	'Life/Running.md': '# Marathon training\n\nLong runs on weekends, intervals on Tuesday, and rest days to avoid injury.',
};

describe.skipIf(!baseUrl)('live Ollama', () => {
	const client = new OllamaClient(fetchHttp, () => ({ baseUrl: baseUrl ?? '', model }));
	const prefixes = getModelPrefixes(model);

	it('connects and finds the model', async () => {
		expect((await client.status()).kind).toBe('ready');
	});

	it('ranks the relevant note first for natural-language queries', { timeout: 60_000 }, async () => {
		const index = new VectorIndex();
		index.reset({ model, chunking: { strategy: 'paragraph', size: 1000, overlap: 100 } });
		for (const [path, content] of Object.entries(notes)) {
			const chunks = splitIntoChunks(content, { strategy: 'paragraph', size: 1000, overlap: 100 });
			const title = path.split('/').pop()?.replace('.md', '') ?? '';
			const vectors = await client.embed(chunks.map((c) => `${prefixes.document}${title}\n\n${c.text}`));
			index.set(path, {
				mtime: 0,
				chunks: chunks.map((c, i) => ({ ...c, preview: makePreview(c.text), vector: normalize(vectors[i] ?? []) })),
			});
		}

		const expectations: Array<[string, string]> = [
			['how do I bake bread at home', 'Cooking/Sourdough.md'],
			['my database queries are slow', 'Tech/Postgres.md'],
			['container orchestration', 'Tech/Kubernetes.md'],
			['preparing for a long distance race', 'Life/Running.md'],
		];
		for (const [query, expected] of expectations) {
			const [vector] = await client.embed([`${prefixes.query}${query}`]);
			const results = index.search(normalize(vector ?? []), { limit: 5, minScore: 0 });
			console.log(query, '→', results.map((r) => `${r.path} ${r.score.toFixed(3)}`).join(', '));
			expect(results[0]?.path).toBe(expected);
		}

		const related = index.related('Cooking/Sourdough.md', { limit: 5, minScore: 0 });
		console.log('related to Sourdough →', related?.map((r) => `${r.path} ${r.score.toFixed(3)}`).join(', '));
		expect(related?.[0]?.path).toBe('Cooking/Pasta.md');
	});
});

describe.skipIf(!baseUrl)('live OpenAI-compatible API (Ollama /v1)', () => {
	const client = new OpenAICompatibleClient(fetchHttp, () => ({
		baseUrl: `${baseUrl ?? ''}/v1`,
		model: `${model}:latest`,
		apiKey: 'unused-by-ollama',
	}));

	it('connects, finds the model and returns embeddings matching the native API', async () => {
		expect((await client.status()).kind).toBe('ready');
		const native = new OllamaClient(fetchHttp, () => ({ baseUrl: baseUrl ?? '', model }));
		const [viaOpenAI] = await client.embed(['search_query: hello world']);
		const [viaNative] = await native.embed(['search_query: hello world']);
		expect(viaOpenAI?.length).toBe(viaNative?.length);
		const cos = (a: number[], b: number[]) => {
			let d = 0, x = 0, y = 0;
			a.forEach((v, i) => { d += v * (b[i] ?? 0); x += v * v; y += (b[i] ?? 0) ** 2; });
			return d / Math.sqrt(x * y);
		};
		expect(cos(viaOpenAI ?? [], viaNative ?? [])).toBeGreaterThan(0.99);
	});
});

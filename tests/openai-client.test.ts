import { describe, expect, it } from 'vitest';
import type { HttpClient, HttpRequest } from '../src/core/ollama-client';
import { OpenAICompatibleClient, normalizeOpenAIUrl } from '../src/core/openai-client';

function fake(route: (req: HttpRequest) => { status: number; body: unknown }) {
	const calls: HttpRequest[] = [];
	const http: HttpClient = async (req) => {
		calls.push(req);
		const res = route(req);
		return { status: res.status, text: JSON.stringify(res.body) };
	};
	return { http, calls };
}

const config = (apiKey: string | null = null, model = 'text-embedding-nomic-embed-text-v1.5') => () => ({
	baseUrl: 'http://localhost:1234/v1/',
	model,
	apiKey,
});

describe('normalizeOpenAIUrl', () => {
	it('keeps the /v1 path and trims slashes', () => {
		expect(normalizeOpenAIUrl('localhost:1234/v1/')).toBe('http://localhost:1234/v1');
		expect(normalizeOpenAIUrl('')).toBe('http://localhost:1234/v1');
	});
});

describe('OpenAICompatibleClient', () => {
	const models = { data: [{ id: 'text-embedding-nomic-embed-text-v1.5' }, { id: 'qwen2.5-7b-instruct' }] };

	it('lists models and flags the embedding ones', async () => {
		const { http, calls } = fake(() => ({ status: 200, body: models }));
		const status = await new OpenAICompatibleClient(http, config()).status();
		expect(status.kind).toBe('ready');
		expect(status.kind !== 'unreachable' && status.models).toEqual([
			{ name: 'text-embedding-nomic-embed-text-v1.5', canEmbed: true },
			{ name: 'qwen2.5-7b-instruct', canEmbed: false },
		]);
		expect(calls[0]?.url).toBe('http://localhost:1234/v1/models');
	});

	it('reports a missing model', async () => {
		const { http } = fake(() => ({ status: 200, body: models }));
		expect((await new OpenAICompatibleClient(http, config(null, 'other')).status()).kind).toBe('model-missing');
	});

	it('sends the API key and returns embeddings in input order', async () => {
		const { http, calls } = fake(() => ({
			status: 200,
			body: { data: [{ index: 1, embedding: [2] }, { index: 0, embedding: [1] }] },
		}));
		const vectors = await new OpenAICompatibleClient(http, config('sk-test')).embed(['a', 'b']);
		expect(vectors).toEqual([[1], [2]]);
		expect(calls[0]?.headers).toEqual({ Authorization: 'Bearer sk-test' });
		expect(JSON.parse(calls[0]?.body ?? '')).toEqual({ model: 'text-embedding-nomic-embed-text-v1.5', input: ['a', 'b'] });
	});

	it('explains a rejected API key', async () => {
		const { http } = fake(() => ({ status: 401, body: { error: { message: 'Incorrect API key' } } }));
		const status = await new OpenAICompatibleClient(http, config('bad')).status();
		expect(status).toMatchObject({ kind: 'unreachable' });
		expect(status.kind === 'unreachable' && status.message).toContain('API key');
	});

	it('surfaces OpenAI-style error messages', async () => {
		const { http } = fake(() => ({ status: 400, body: { error: { message: 'input too long' } } }));
		await expect(new OpenAICompatibleClient(http, config()).embed(['a'])).rejects.toThrow('input too long');
	});
});

import { describe, expect, it } from 'vitest';
import {
	OllamaClient,
	EmbeddingError,
	normalizeBaseUrl,
	type HttpClient,
	type HttpRequest,
} from '../src/core/ollama-client';

type Route = (request: HttpRequest) => { status: number; body: unknown } | Error;

function fakeHttp(route: Route): { http: HttpClient; calls: HttpRequest[] } {
	const calls: HttpRequest[] = [];
	const http: HttpClient = async (request) => {
		calls.push(request);
		const result = route(request);
		if (result instanceof Error) {
			throw result;
		}
		return { status: result.status, text: typeof result.body === 'string' ? result.body : JSON.stringify(result.body) };
	};
	return { http, calls };
}

const config = (model = 'nomic-embed-text') => () => ({ baseUrl: 'http://localhost:11434/', model });

describe('normalizeBaseUrl', () => {
	it('fixes common URL typos', () => {
		expect(normalizeBaseUrl('http://localhost:11434/')).toBe('http://localhost:11434');
		expect(normalizeBaseUrl('localhost:11434//')).toBe('http://localhost:11434');
		expect(normalizeBaseUrl('  ')).toBe('http://localhost:11434');
		expect(normalizeBaseUrl('https://ollama.example.com')).toBe('https://ollama.example.com');
	});
});

describe('OllamaClient.status', () => {
	const tags = {
		models: [
			{ name: 'nomic-embed-text:latest', capabilities: ['embedding'] },
			{ name: 'llama3:8b', capabilities: ['completion'] },
		],
	};

	it('reports ready when the model is installed (tag optional)', async () => {
		const { http, calls } = fakeHttp((req) =>
			req.url.endsWith('/api/version') ? { status: 200, body: { version: '0.34.4' } } : { status: 200, body: tags },
		);
		const status = await new OllamaClient(http, config()).status();
		expect(status).toMatchObject({ kind: 'ready', version: 'Ollama 0.34.4' });
		expect(status.kind !== 'unreachable' && status.models.map((m) => m.canEmbed)).toEqual([true, false]);
		expect(calls[0]?.url).toBe('http://localhost:11434/api/version');
	});

	it('reports a missing model', async () => {
		const { http } = fakeHttp((req) =>
			req.url.endsWith('/api/version') ? { status: 200, body: { version: '1' } } : { status: 200, body: tags },
		);
		expect((await new OllamaClient(http, config('bge-m3')).status()).kind).toBe('model-missing');
	});

	it('reports unreachable on network errors', async () => {
		const { http } = fakeHttp(() => new Error('net::ERR_CONNECTION_REFUSED'));
		const status = await new OllamaClient(http, config()).status();
		expect(status.kind).toBe('unreachable');
	});
});

describe('OllamaClient.embed', () => {
	it('batches requests through /api/embed', async () => {
		const { http, calls } = fakeHttp(() => ({ status: 200, body: { embeddings: [[1, 2], [3, 4]] } }));
		const vectors = await new OllamaClient(http, config()).embed(['a', 'b']);
		expect(vectors).toEqual([[1, 2], [3, 4]]);
		expect(calls).toHaveLength(1);
		expect(JSON.parse(calls[0]?.body ?? '')).toEqual({ model: 'nomic-embed-text', input: ['a', 'b'], truncate: true });
	});

	it('falls back to /api/embeddings on old servers', async () => {
		const { http, calls } = fakeHttp((req) =>
			req.url.endsWith('/api/embed')
				? { status: 404, body: '404 page not found' }
				: { status: 200, body: { embedding: [0.5, 0.5] } },
		);
		const client = new OllamaClient(http, config());
		expect(await client.embed(['a', 'b'])).toEqual([[0.5, 0.5], [0.5, 0.5]]);
		expect(await client.embed(['c'])).toEqual([[0.5, 0.5]]);
		expect(calls.filter((c) => c.url.endsWith('/api/embed'))).toHaveLength(1);
	});

	it('raises a model-missing error with instructions', async () => {
		const { http } = fakeHttp(() => ({ status: 404, body: { error: 'model "nomic-embed-text" not found, try pulling it first' } }));
		const error = await new OllamaClient(http, config()).embed(['a']).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(EmbeddingError);
		expect((error as EmbeddingError).reason).toBe('model-missing');
		expect((error as EmbeddingError).message).toContain('ollama pull nomic-embed-text');
	});

	it('surfaces server errors instead of failing silently', async () => {
		const { http } = fakeHttp(() => ({ status: 500, body: { error: 'input length exceeds context' } }));
		const error = (await new OllamaClient(http, config()).embed(['a']).catch((e: unknown) => e)) as EmbeddingError;
		expect(error.reason).toBe('bad-response');
		expect(error.message).toContain('input length exceeds context');
	});

	it('marks connection failures as unreachable', async () => {
		const { http } = fakeHttp(() => new Error('ECONNREFUSED'));
		const error = (await new OllamaClient(http, config()).embed(['a']).catch((e: unknown) => e)) as EmbeddingError;
		expect(error.reason).toBe('unreachable');
	});
});

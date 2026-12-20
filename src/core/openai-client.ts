import { isSameModel } from './model-prefixes';
import {
	EmbeddingError,
	describeError,
	extractError,
	type EmbeddingProvider,
	type HttpClient,
	type HttpResponse,
	type OllamaModel,
	type ServerStatus,
} from './ollama-client';

/** Model ids that look like embedding models (servers also list chat models). */
const EMBEDDING_MODEL = /embed|bge|e5-|gte|minilm|nomic|mxbai|arctic|jina/i;

/** Removes trailing slashes; adds a scheme when missing. Keeps any `/v1` path. */
export function normalizeOpenAIUrl(url: string): string {
	let trimmed = url.trim().replace(/\/+$/, '');
	if (trimmed.length === 0) {
		return 'http://localhost:1234/v1';
	}
	if (!/^https?:\/\//i.test(trimmed)) {
		trimmed = `http://${trimmed}`;
	}
	return trimmed;
}

/**
 * Client for servers that implement the OpenAI embeddings API:
 * LM Studio, llama.cpp, LocalAI, vLLM, Ollama's /v1, or OpenAI itself.
 */
export class OpenAICompatibleClient implements EmbeddingProvider {
	constructor(
		private readonly http: HttpClient,
		private readonly config: () => { baseUrl: string; model: string; apiKey: string | null },
	) {}

	private get baseUrl(): string {
		return normalizeOpenAIUrl(this.config().baseUrl);
	}

	private get model(): string {
		return this.config().model.trim();
	}

	async status(): Promise<ServerStatus> {
		let models: OllamaModel[];
		try {
			models = await this.listModels();
		} catch (error) {
			return { kind: 'unreachable', message: describeError(error) };
		}
		const installed = models.some((model) => isSameModel(model.name, this.model) || model.name === this.model);
		return { kind: installed ? 'ready' : 'model-missing', version: 'OpenAI-compatible server', models };
	}

	async listModels(): Promise<OllamaModel[]> {
		const response = await this.request('GET', '/models');
		const data = this.parseOk<{ data?: Array<{ id?: string }> }>(response);
		const ids = (data.data ?? []).map((model) => model.id).filter((id): id is string => typeof id === 'string');
		const looksLikeEmbedding = ids.some((id) => EMBEDDING_MODEL.test(id));
		return ids.map((id) => ({ name: id, canEmbed: looksLikeEmbedding ? EMBEDDING_MODEL.test(id) : true }));
	}

	async embed(texts: string[]): Promise<number[][]> {
		if (texts.length === 0) {
			return [];
		}
		const response = await this.request('POST', '/embeddings', { model: this.model, input: texts });
		if (response.status === 404 && /model/i.test(extractError(response.text))) {
			throw new EmbeddingError(`Model "${this.model}" isn't available on the server. Load it, then try again.`, 'model-missing');
		}
		const data = this.parseOk<{ data?: Array<{ embedding?: number[]; index?: number }> }>(response);
		const items = data.data;
		if (!Array.isArray(items) || items.length !== texts.length) {
			throw new EmbeddingError('The server returned an unexpected embedding response.', 'bad-response');
		}
		const sorted = [...items].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
		return sorted.map((item) => {
			if (!Array.isArray(item.embedding) || item.embedding.length === 0) {
				throw new EmbeddingError('The server returned an empty embedding.', 'bad-response');
			}
			return item.embedding;
		});
	}

	private async request(method: 'GET' | 'POST', path: string, body?: unknown): Promise<HttpResponse> {
		const apiKey = this.config().apiKey;
		try {
			return await this.http({
				url: `${this.baseUrl}${path}`,
				method,
				body: body === undefined ? undefined : JSON.stringify(body),
				contentType: body === undefined ? undefined : 'application/json',
				headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined,
			});
		} catch (error) {
			throw new EmbeddingError(`Could not reach the server at ${this.baseUrl} (${describeError(error)}).`, 'unreachable');
		}
	}

	private parseOk<T>(response: HttpResponse): T {
		if (response.status === 401 || response.status === 403) {
			throw new EmbeddingError('The server rejected the API key. Check it in the plugin settings.', 'unreachable');
		}
		if (response.status < 200 || response.status >= 300) {
			const detail = extractError(response.text);
			throw new EmbeddingError(`The server returned ${response.status}${detail ? `: ${detail}` : ''}`, 'bad-response');
		}
		try {
			return JSON.parse(response.text) as T;
		} catch {
			throw new EmbeddingError('The server returned a response that is not valid JSON.', 'bad-response');
		}
	}
}

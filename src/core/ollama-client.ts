import { isSameModel, normalizeModelName } from './model-prefixes';

/** Minimal HTTP contract; in the plugin this is Obsidian's `requestUrl`, which avoids CORS. */
export interface HttpRequest {
	url: string;
	method: 'GET' | 'POST';
	body?: string;
	contentType?: string;
}

export interface HttpResponse {
	status: number;
	text: string;
}

export type HttpClient = (request: HttpRequest) => Promise<HttpResponse>;

export interface OllamaModel {
	name: string;
	/** True when Ollama reports the model can produce embeddings (or doesn't say). */
	canEmbed: boolean;
}

export type OllamaStatus =
	| { kind: 'ready'; version: string; models: OllamaModel[] }
	| { kind: 'model-missing'; version: string; models: OllamaModel[] }
	| { kind: 'unreachable'; message: string };

export class OllamaError extends Error {
	constructor(
		message: string,
		readonly reason: 'unreachable' | 'model-missing' | 'bad-response',
	) {
		super(message);
		this.name = 'OllamaError';
	}
}

/** Removes trailing slashes and adds a scheme when the user left it out. */
export function normalizeBaseUrl(url: string): string {
	let trimmed = url.trim().replace(/\/+$/, '');
	if (trimmed.length === 0) {
		return 'http://localhost:11434';
	}
	if (!/^https?:\/\//i.test(trimmed)) {
		trimmed = `http://${trimmed}`;
	}
	return trimmed;
}

export class OllamaClient {
	/** Set when the server doesn't support the batched `/api/embed` endpoint (Ollama < 0.3). */
	private useLegacyEndpoint = false;

	constructor(
		private readonly http: HttpClient,
		private readonly config: () => { baseUrl: string; model: string },
	) {}

	private get baseUrl(): string {
		return normalizeBaseUrl(this.config().baseUrl);
	}

	private get model(): string {
		return this.config().model.trim();
	}

	async status(): Promise<OllamaStatus> {
		let version: string;
		let models: OllamaModel[];
		try {
			version = (await this.getJson<{ version?: string }>('/api/version')).version ?? 'unknown';
			models = await this.listModels();
		} catch (error) {
			return { kind: 'unreachable', message: describeError(error) };
		}
		const installed = models.some((model) => isSameModel(model.name, this.model));
		return { kind: installed ? 'ready' : 'model-missing', version, models };
	}

	async listModels(): Promise<OllamaModel[]> {
		const data = await this.getJson<{ models?: Array<{ name: string; capabilities?: string[] }> }>(
			'/api/tags',
		);
		return (data.models ?? []).map((model) => ({
			name: model.name,
			canEmbed: model.capabilities ? model.capabilities.includes('embedding') : true,
		}));
	}

	/** Embeds a batch of texts, returning one raw vector per input. */
	async embed(texts: string[]): Promise<number[][]> {
		if (texts.length === 0) {
			return [];
		}
		if (!this.useLegacyEndpoint) {
			const response = await this.post('/api/embed', {
				model: this.model,
				input: texts,
				truncate: true,
			});
			if (response.status === 404 && !isModelNotFound(response.text)) {
				this.useLegacyEndpoint = true;
			} else {
				const data = this.parseOk<{ embeddings?: number[][] }>(response);
				const embeddings = data.embeddings;
				if (!Array.isArray(embeddings) || embeddings.length !== texts.length) {
					throw new OllamaError('Ollama returned an unexpected embedding response.', 'bad-response');
				}
				return embeddings;
			}
		}

		const vectors: number[][] = [];
		for (const text of texts) {
			const response = await this.post('/api/embeddings', { model: this.model, prompt: text });
			const data = this.parseOk<{ embedding?: number[] }>(response);
			if (!Array.isArray(data.embedding) || data.embedding.length === 0) {
				throw new OllamaError('Ollama returned an empty embedding.', 'bad-response');
			}
			vectors.push(data.embedding);
		}
		return vectors;
	}

	/** Downloads the configured model. Blocks until the download finishes. */
	async pullModel(): Promise<void> {
		const response = await this.post('/api/pull', {
			model: normalizeModelName(this.model),
			stream: false,
		});
		this.parseOk(response);
	}

	private async getJson<T>(path: string): Promise<T> {
		let response: HttpResponse;
		try {
			response = await this.http({ url: `${this.baseUrl}${path}`, method: 'GET' });
		} catch (error) {
			throw new OllamaError(`Could not reach Ollama at ${this.baseUrl} (${describeError(error)}).`, 'unreachable');
		}
		return this.parseOk<T>(response);
	}

	private async post(path: string, body: unknown): Promise<HttpResponse> {
		try {
			return await this.http({
				url: `${this.baseUrl}${path}`,
				method: 'POST',
				contentType: 'application/json',
				body: JSON.stringify(body),
			});
		} catch (error) {
			throw new OllamaError(`Could not reach Ollama at ${this.baseUrl} (${describeError(error)}).`, 'unreachable');
		}
	}

	private parseOk<T>(response: HttpResponse): T {
		if (response.status < 200 || response.status >= 300) {
			const detail = extractError(response.text);
			if (isModelNotFound(response.text)) {
				throw new OllamaError(
					`Model "${this.model}" isn't installed in Ollama. Run: ollama pull ${this.model}`,
					'model-missing',
				);
			}
			throw new OllamaError(`Ollama returned ${response.status}${detail ? `: ${detail}` : ''}`, 'bad-response');
		}
		try {
			return JSON.parse(response.text) as T;
		} catch {
			throw new OllamaError('Ollama returned a response that is not valid JSON.', 'bad-response');
		}
	}
}

function extractError(text: string): string {
	try {
		const parsed = JSON.parse(text) as { error?: unknown };
		if (typeof parsed.error === 'string') {
			return parsed.error;
		}
	} catch {
		// Not JSON; fall through to the raw text.
	}
	return text.trim().slice(0, 200);
}

function isModelNotFound(text: string): boolean {
	const message = extractError(text).toLowerCase();
	return message.includes('model') && message.includes('not found');
}

export function describeError(error: unknown): string {
	if (error instanceof Error) {
		return error.message;
	}
	return String(error);
}

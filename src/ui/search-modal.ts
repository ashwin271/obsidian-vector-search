import { SuggestModal, type App } from 'obsidian';
import { describeError } from '../core/ollama-client';
import { hasFilters, parseQuery } from '../core/query';
import type { SearchResult } from '../core/vector-index';
import type VectorSearchPlugin from '../main';
import { openResult, renderResult } from './results';

const TYPING_DELAY_MS = 300;
const MIN_QUERY_LENGTH = 3;

/**
 * Quick semantic search. With an empty query it shows notes related to the
 * active note; typing searches the whole vault by meaning.
 */
export class SearchModal extends SuggestModal<SearchResult> {
	private latestRequest = 0;
	private latestResults: SearchResult[] = [];

	constructor(
		app: App,
		private readonly plugin: VectorSearchPlugin,
		private readonly initialQuery = '',
		private readonly excludePath?: string,
	) {
		super(app);
		this.setPlaceholder('Search notes by meaning… (path: tag: to filter)');
		this.setInstructions([
			{ command: '↑↓', purpose: 'to navigate' },
			{ command: '↵', purpose: 'to open' },
			{ command: 'esc', purpose: 'to dismiss' },
		]);
		this.limit = plugin.settings.maxResults;
		this.modalEl.addClass('vector-search-modal');
	}

	onOpen(): void {
		void super.onOpen();
		if (this.initialQuery) {
			this.inputEl.value = this.initialQuery;
			this.inputEl.dispatchEvent(new Event('input'));
		}
	}

	async getSuggestions(query: string): Promise<SearchResult[]> {
		const request = ++this.latestRequest;
		const trimmed = query.trim();
		const problem = this.plugin.searchProblem();
		if (problem) {
			this.emptyStateText = problem;
			return this.remember(request, []);
		}

		const parsed = parseQuery(trimmed);
		if (parsed.text.length < MIN_QUERY_LENGTH && hasFilters(parsed)) {
			this.emptyStateText = 'Add a few words to search for, e.g. “path:Projects docker setup”.';
			return this.remember(request, []);
		}
		if (parsed.text.length < MIN_QUERY_LENGTH) {
			const active = this.app.workspace.getActiveFile();
			const related = active ? this.plugin.indexer.related(active.path) : null;
			this.emptyStateText = active
				? 'Type to search, or wait for this note to be indexed to see related notes.'
				: 'Type at least 3 characters to search.';
			return this.remember(request, related ?? []);
		}

		await sleep(TYPING_DELAY_MS);
		if (request !== this.latestRequest) {
			return this.latestResults; // A newer keystroke superseded this one.
		}
		try {
			const exclude = this.excludePath ? new Set([this.excludePath]) : undefined;
			const results = await this.plugin.indexer.search(trimmed, exclude);
			this.emptyStateText = 'No similar notes found. Try lowering the minimum similarity in settings.';
			return this.remember(request, results);
		} catch (error) {
			this.emptyStateText = describeError(error);
			return this.remember(request, []);
		}
	}

	renderSuggestion(result: SearchResult, el: HTMLElement): void {
		renderResult(el, result);
	}

	onChooseSuggestion(result: SearchResult, event: MouseEvent | KeyboardEvent): void {
		void openResult(this.app, result, event);
	}

	private remember(request: number, results: SearchResult[]): SearchResult[] {
		if (request === this.latestRequest) {
			this.latestResults = results;
		}
		return this.latestResults;
	}
}

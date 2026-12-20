import { ItemView, SearchComponent, debounce, type HoverParent, type HoverPopover, type WorkspaceLeaf } from 'obsidian';
import { describeError } from '../core/ollama-client';
import type { SearchResult } from '../core/vector-index';
import type VectorSearchPlugin from '../main';
import { renderResultList } from './results';

export const RELATED_VIEW_TYPE = 'vector-search-related';

const MIN_QUERY_LENGTH = 3;

/**
 * Sidebar panel. Shows notes related to the active note, or semantic search
 * results while the search box has text.
 */
export class RelatedNotesView extends ItemView implements HoverParent {
	hoverPopover: HoverPopover | null = null;
	private search!: SearchComponent;
	private headerEl!: HTMLElement;
	private bodyEl!: HTMLElement;
	private renderToken = 0;

	private readonly refreshSoon = debounce(() => void this.refresh(), 400, true);

	constructor(
		leaf: WorkspaceLeaf,
		private readonly plugin: VectorSearchPlugin,
	) {
		super(leaf);
	}

	getViewType(): string {
		return RELATED_VIEW_TYPE;
	}

	getDisplayText(): string {
		return 'Related notes';
	}

	getIcon(): string {
		return 'scan-search';
	}

	async onOpen(): Promise<void> {
		const root = this.contentEl;
		root.empty();
		root.addClass('vector-search-view');

		this.search = new SearchComponent(root.createDiv({ cls: 'vector-search-view-search' }));
		this.search.setPlaceholder('Search notes by meaning…');
		this.search.onChange(() => this.refreshSoon());

		this.headerEl = root.createDiv({ cls: 'vector-search-view-header' });
		this.bodyEl = root.createDiv({ cls: 'vector-search-view-body' });

		this.registerEvent(this.app.workspace.on('file-open', () => this.refreshSoon()));
		this.registerEvent(
			this.plugin.indexer.on('changed', () => {
				// Avoid re-rendering on every progress tick; refresh once indexing settles.
				if (!this.plugin.indexer.isIndexing) {
					this.refreshSoon();
				}
			}),
		);
		await this.refresh();
	}

	async onClose(): Promise<void> {
		this.contentEl.empty();
	}

	async refresh(): Promise<void> {
		const token = ++this.renderToken;
		const query = this.search.getValue().trim();
		const problem = this.plugin.searchProblem();
		if (problem) {
			this.show(problem, null);
			return;
		}

		if (query.length >= MIN_QUERY_LENGTH) {
			this.headerEl.setText('Searching…');
			try {
				const results = await this.plugin.indexer.search(query);
				if (token === this.renderToken) {
					this.show(`Results for “${query}”`, results);
				}
			} catch (error) {
				if (token === this.renderToken) {
					this.show(describeError(error), null);
				}
			}
			return;
		}

		const file = this.app.workspace.getActiveFile();
		if (!file || file.extension !== 'md') {
			this.show('Open a note to see related notes.', null);
			return;
		}
		const related = this.plugin.indexer.related(file.path);
		if (related === null) {
			const reason = this.plugin.indexer.isIndexable(file)
				? 'This note hasn’t been indexed yet.'
				: 'This note is in an excluded folder.';
			this.show(reason, null);
			return;
		}
		this.show(`Related to ${file.basename}`, related);
	}

	private show(header: string, results: SearchResult[] | null): void {
		this.headerEl.setText(header);
		this.bodyEl.empty();
		if (results === null) {
			return;
		}
		if (results.length === 0) {
			this.bodyEl.createDiv({
				cls: 'vector-search-empty',
				text: 'No similar notes found. Try lowering the minimum similarity in settings.',
			});
			return;
		}
		renderResultList(this.bodyEl, results, { app: this.app, hoverParent: this });
	}
}

import {
	ItemView,
	MarkdownView,
	Notice,
	SearchComponent,
	debounce,
	setIcon,
	setTooltip,
	type HoverParent,
	type HoverPopover,
	type WorkspaceLeaf,
} from 'obsidian';
import { describeError } from '../core/ollama-client';
import { parseQuery } from '../core/query';
import type { SearchResult } from '../core/vector-index';
import type VectorSearchPlugin from '../main';
import { renderResultList } from './results';

export const RELATED_VIEW_TYPE = 'vector-search-related';

const MIN_QUERY_LENGTH = 3;

/**
 * Sidebar panel. Shows notes related to the active note, or semantic search
 * results while the search box has text. Results can be linked into the
 * current note with a button or by dragging them into the editor.
 */
export class RelatedNotesView extends ItemView implements HoverParent {
	hoverPopover: HoverPopover | null = null;
	private search!: SearchComponent;
	private headerTextEl!: HTMLElement;
	private hideLinkedButton!: HTMLElement;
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
		this.search.setPlaceholder('Search by meaning…');
		setTooltip(this.search.inputEl, 'Filter with path:Folder or tag:#tag', { placement: 'bottom' });
		this.search.onChange(() => this.refreshSoon());

		const header = root.createDiv({ cls: 'vector-search-view-header' });
		this.headerTextEl = header.createDiv({ cls: 'vector-search-view-header-text' });
		this.hideLinkedButton = header.createDiv({ cls: 'clickable-icon vector-search-hide-linked' });
		this.hideLinkedButton.addEventListener('click', () => void this.toggleHideLinked());
		this.updateHideLinkedButton();

		this.bodyEl = root.createDiv({ cls: 'vector-search-view-body' });

		this.registerEvent(this.app.workspace.on('file-open', () => this.refreshSoon()));
		// Links changed (e.g. one was just inserted): update "Linked" markers.
		this.registerEvent(
			this.app.metadataCache.on('resolved', () => {
				if (!this.isSearching()) {
					this.refreshSoon();
				}
			}),
		);
		this.registerEvent(
			this.plugin.indexer.on('changed', () => {
				// Avoid re-rendering on every progress tick; refresh once indexing settles.
				if (!this.plugin.indexer.isIndexing) {
					this.updateHideLinkedButton();
					this.refreshSoon();
				}
			}),
		);
		await this.refresh();
	}

	async onClose(): Promise<void> {
		this.contentEl.empty();
	}

	private isSearching(): boolean {
		return parseQuery(this.search.getValue()).text.length >= MIN_QUERY_LENGTH;
	}

	async refresh(): Promise<void> {
		const token = ++this.renderToken;
		const query = this.search.getValue().trim();
		const problem = this.plugin.searchProblem();
		if (problem) {
			this.show(problem, null);
			return;
		}

		const file = this.app.workspace.getActiveFile();
		const sourcePath = file?.extension === 'md' ? file.path : null;
		const linked = sourcePath ? this.plugin.indexer.linkedNotes(sourcePath) : new Set<string>();
		this.hideLinkedButton.toggleClass('is-hidden', this.isSearching());

		if (query && !this.isSearching()) {
			this.show('Add a few words to search for.', null);
			return;
		}

		if (this.isSearching()) {
			this.headerTextEl.setText('Searching…');
			try {
				const exclude = sourcePath ? new Set([sourcePath]) : undefined;
				const results = await this.plugin.indexer.search(query, exclude);
				if (token === this.renderToken) {
					this.show(`Results for “${query}”`, results, sourcePath, linked);
				}
			} catch (error) {
				if (token === this.renderToken) {
					this.show(describeError(error), null);
				}
			}
			return;
		}

		if (!file || !sourcePath) {
			this.show('Open a note to see related notes.', null);
			return;
		}
		const hideLinked = this.plugin.settings.hideLinkedNotes;
		const related = this.plugin.indexer.related(sourcePath, hideLinked ? linked : undefined);
		if (related === null) {
			const reason = this.plugin.indexer.isIndexable(file)
				? 'This note hasn’t been indexed yet.'
				: 'This note is in an excluded folder.';
			this.show(reason, null);
			return;
		}
		const header = hideLinked ? `Not yet linked with ${file.basename}` : `Related to ${file.basename}`;
		this.show(header, related, sourcePath, linked);
	}

	private show(
		header: string,
		results: SearchResult[] | null,
		sourcePath: string | null = null,
		linked: ReadonlySet<string> = new Set(),
	): void {
		this.headerTextEl.setText(header);
		this.bodyEl.empty();
		if (results === null) {
			return;
		}
		if (results.length === 0) {
			this.bodyEl.createDiv({
				cls: 'vector-search-empty',
				text: this.plugin.settings.hideLinkedNotes && !this.isSearching()
					? 'No unlinked similar notes found.'
					: 'No similar notes found. Try lowering the minimum similarity in settings.',
			});
			return;
		}
		renderResultList(this.bodyEl, results, {
			app: this.app,
			hoverParent: this,
			linked,
			makeLink: sourcePath ? (result) => this.makeLink(result, sourcePath) : undefined,
			onInsertLink: sourcePath ? (result) => this.insertLink(result, sourcePath) : undefined,
		});
	}

	private makeLink(result: SearchResult, sourcePath: string): string | null {
		const target = this.app.vault.getFileByPath(result.path);
		return target ? this.app.fileManager.generateMarkdownLink(target, sourcePath) : null;
	}

	/** Inserts a link at the cursor of the editor showing `sourcePath`. */
	private insertLink(result: SearchResult, sourcePath: string): void {
		const link = this.makeLink(result, sourcePath);
		const view = this.findEditor(sourcePath);
		if (!link || !view) {
			new Notice('Open the note in an editor to insert a link.');
			return;
		}
		if (view.getMode() !== 'source') {
			new Notice('Switch the note to editing view to insert a link.');
			return;
		}
		view.editor.replaceSelection(link);
		new Notice(`Linked ${link}`);
	}

	private findEditor(sourcePath: string): MarkdownView | null {
		const recent = this.app.workspace.getMostRecentLeaf()?.view;
		if (recent instanceof MarkdownView && recent.file?.path === sourcePath) {
			return recent;
		}
		for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
			if (leaf.view instanceof MarkdownView && leaf.view.file?.path === sourcePath) {
				return leaf.view;
			}
		}
		return null;
	}

	private async toggleHideLinked(): Promise<void> {
		this.plugin.settings.hideLinkedNotes = !this.plugin.settings.hideLinkedNotes;
		await this.plugin.saveSettings();
		this.updateHideLinkedButton();
		await this.refresh();
	}

	private updateHideLinkedButton(): void {
		const hiding = this.plugin.settings.hideLinkedNotes;
		this.hideLinkedButton.toggleClass('is-active', hiding);
		setIcon(this.hideLinkedButton, hiding ? 'unlink' : 'link');
		setTooltip(this.hideLinkedButton, hiding ? 'Show linked notes' : 'Hide notes that are already linked');
	}
}

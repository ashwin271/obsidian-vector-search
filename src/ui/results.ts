import { App, Keymap, type HoverParent, type UserEvent } from 'obsidian';
import type { SearchResult } from '../core/vector-index';

export const HOVER_SOURCE_ID = 'vector-search';

/** Opens a result's note and scrolls to the matching passage. */
export async function openResult(app: App, result: SearchResult, event?: UserEvent): Promise<void> {
	const file = app.vault.getFileByPath(result.path);
	if (!file) {
		return;
	}
	const leaf = app.workspace.getLeaf(event ? Keymap.isModEvent(event) : false);
	await leaf.openFile(file, { eState: { line: result.chunk.startLine } });
}

/** Renders the contents of a single result (title, folder, score, excerpt). */
export function renderResult(el: HTMLElement, result: SearchResult): void {
	el.addClass('vector-search-result');
	const header = el.createDiv({ cls: 'vector-search-result-header' });
	header.createSpan({ cls: 'vector-search-result-title', text: basename(result.path) });
	header.createSpan({
		cls: 'vector-search-result-score',
		text: `${Math.round(result.score * 100)}%`,
		attr: { 'aria-label': 'Similarity' },
	});
	const folder = folderOf(result.path);
	if (folder) {
		el.createDiv({ cls: 'vector-search-result-path', text: folder });
	}
	if (result.chunk.preview) {
		el.createDiv({ cls: 'vector-search-result-preview', text: result.chunk.preview });
	}
}

export interface ResultListOptions {
	app: App;
	/** Owner used for page-preview popovers (usually the view). */
	hoverParent: HoverParent;
}

/** Renders a clickable list of results into `container`. */
export function renderResultList(container: HTMLElement, results: SearchResult[], options: ResultListOptions): void {
	const list = container.createDiv({ cls: 'vector-search-result-list' });
	for (const result of results) {
		const item = list.createDiv({ cls: 'tree-item-self is-clickable' });
		renderResult(item, result);
		item.addEventListener('click', (event) => {
			void openResult(options.app, result, event);
		});
		item.addEventListener('mouseover', (event) => {
			options.app.workspace.trigger('hover-link', {
				event,
				source: HOVER_SOURCE_ID,
				hoverParent: options.hoverParent,
				targetEl: item,
				linktext: result.path,
				state: { scroll: result.chunk.startLine },
			});
		});
	}
}

function basename(path: string): string {
	const name = path.split('/').pop() ?? path;
	return name.replace(/\.md$/i, '');
}

function folderOf(path: string): string {
	const index = path.lastIndexOf('/');
	return index === -1 ? '' : path.slice(0, index);
}

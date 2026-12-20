import { App, Keymap, setIcon, setTooltip, type HoverParent, type UserEvent } from 'obsidian';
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

/** Renders the contents of a single result (title, section, folder, score, excerpt). */
export function renderResult(el: HTMLElement, result: SearchResult): HTMLElement {
	el.addClass('vector-search-result');
	const header = el.createDiv({ cls: 'vector-search-result-header' });
	header.createSpan({ cls: 'vector-search-result-title', text: basename(result.path) });
	header.createSpan({
		cls: 'vector-search-result-score',
		text: `${Math.round(result.score * 100)}%`,
		attr: { 'aria-label': 'Similarity' },
	});
	// Second line: folder and the section the passage is in, e.g. "Projects/api · #Setup".
	const folder = folderOf(result.path);
	const section = result.chunk.headings?.[result.chunk.headings.length - 1];
	if (folder || section) {
		const location = el.createDiv({ cls: 'vector-search-result-path' });
		if (folder) {
			location.createSpan({ text: folder });
		}
		if (section) {
			location.createSpan({ cls: 'vector-search-result-section', text: `${folder ? ' · ' : ''}#${section}` });
		}
	}
	if (result.chunk.preview) {
		el.createDiv({ cls: 'vector-search-result-preview', text: result.chunk.preview });
	}
	return header;
}

export interface ResultListOptions {
	app: App;
	/** Owner used for page-preview popovers (usually the view). */
	hoverParent: HoverParent;
	/** Notes already linked with the current note; they get a "Linked" marker. */
	linked?: ReadonlySet<string>;
	/** Markdown link to a result, for drag-and-drop into the editor. */
	makeLink?: (result: SearchResult) => string | null;
	/** Adds a "link" button that inserts a link to the result. */
	onInsertLink?: (result: SearchResult) => void;
}

/** Renders a clickable list of results into `container`. */
export function renderResultList(container: HTMLElement, results: SearchResult[], options: ResultListOptions): void {
	const list = container.createDiv({ cls: 'vector-search-result-list' });
	for (const result of results) {
		const item = list.createDiv({ cls: 'tree-item-self is-clickable' });
		const header = renderResult(item, result);

		if (options.linked?.has(result.path)) {
			item.addClass('is-linked');
			const badge = header.createSpan({ cls: 'vector-search-result-linked' });
			setIcon(badge, 'link');
			setTooltip(badge, 'Already linked with this note');
		}

		if (options.onInsertLink) {
			const insert = options.onInsertLink;
			const button = header.createDiv({ cls: 'clickable-icon vector-search-insert-link' });
			setIcon(button, 'link-2');
			setTooltip(button, 'Insert link at cursor');
			button.addEventListener('click', (event) => {
				event.stopPropagation();
				insert(result);
			});
		}

		if (options.makeLink) {
			const makeLink = options.makeLink;
			item.draggable = true;
			item.addEventListener('dragstart', (event) => {
				const link = makeLink(result);
				if (link && event.dataTransfer) {
					event.dataTransfer.setData('text/plain', link);
					event.dataTransfer.effectAllowed = 'copy';
				}
			});
		}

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

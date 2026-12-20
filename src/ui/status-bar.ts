import { Menu, setIcon, setTooltip } from 'obsidian';
import type VectorSearchPlugin from '../main';

/** Status bar item showing index progress and health; click for quick actions. */
export class StatusBar {
	private readonly iconEl: HTMLElement;
	private readonly textEl: HTMLElement;

	constructor(
		private readonly plugin: VectorSearchPlugin,
		private readonly el: HTMLElement,
	) {
		el.addClass('vector-search-status', 'mod-clickable');
		this.iconEl = el.createSpan({ cls: 'vector-search-status-icon' });
		this.textEl = el.createSpan();
		plugin.registerDomEvent(el, 'click', (event) => this.openMenu(event));
		plugin.registerEvent(plugin.indexer.on('changed', () => this.update()));
		this.update();
	}

	update(): void {
		const { indexer } = this.plugin;
		const state = indexer.state;
		let icon = 'scan-search';
		let text: string;
		let tooltip: string;

		if (state.kind === 'indexing') {
			icon = 'loader';
			text = `Indexing ${state.done}/${state.total}`;
			tooltip = 'Building the vector index. Click to cancel.';
		} else if (state.kind === 'error') {
			icon = 'alert-triangle';
			const server = this.plugin.settings.serverType === 'ollama' ? 'Ollama' : 'Server';
			text = state.reason === 'model-missing' ? 'Model missing' : `${server} offline`;
			tooltip = `${state.message}\nClick for options.`;
		} else if (indexer.isOutdated) {
			icon = 'alert-triangle';
			text = 'Index outdated';
			tooltip = 'Settings changed since the index was built. Click to rebuild.';
		} else {
			text = `${indexer.index.fileCount.toLocaleString()} notes`;
			tooltip = 'Vector search index';
		}

		setIcon(this.iconEl, icon);
		this.textEl.setText(text);
		setTooltip(this.el, tooltip, { placement: 'top' });
	}

	private openMenu(event: MouseEvent): void {
		const { plugin } = this;
		const menu = new Menu();
		menu.addItem((item) =>
			item.setTitle('Search notes by meaning').setIcon('search').onClick(() => plugin.openSearch()),
		);
		menu.addItem((item) =>
			item.setTitle('Open related notes').setIcon('scan-search').onClick(() => void plugin.openRelatedView()),
		);
		menu.addSeparator();
		if (plugin.indexer.isIndexing) {
			menu.addItem((item) =>
				item.setTitle('Cancel indexing').setIcon('x').onClick(() => plugin.indexer.cancel()),
			);
		} else {
			menu.addItem((item) =>
				item.setTitle('Update index').setIcon('refresh-cw').onClick(() => void plugin.updateIndex()),
			);
			menu.addItem((item) =>
				item.setTitle('Rebuild index').setIcon('rotate-ccw').onClick(() => void plugin.rebuildIndex()),
			);
		}
		menu.addSeparator();
		menu.addItem((item) =>
			item.setTitle('Settings').setIcon('settings').onClick(() => plugin.openSettings()),
		);
		menu.showAtMouseEvent(event);
	}
}

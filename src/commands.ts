import type VectorSearchPlugin from './main';

/** Command IDs are public API (users bind hotkeys to them); never rename them. */
export function registerCommands(plugin: VectorSearchPlugin): void {
	plugin.addCommand({
		id: 'search-similar-notes',
		name: 'Search notes by meaning',
		callback: () => plugin.openSearch(),
	});

	plugin.addCommand({
		id: 'search-selection',
		name: 'Find notes similar to selection',
		editorCheckCallback: (checking, editor) => {
			const selection = editor.getSelection().trim();
			if (selection.length === 0) {
				return false;
			}
			if (!checking) {
				plugin.openSearch(selection);
			}
			return true;
		},
	});

	plugin.addCommand({
		id: 'open-related-notes',
		name: 'Open related notes',
		callback: () => void plugin.openRelatedView(),
	});

	plugin.addCommand({
		id: 'update-index',
		name: 'Update index',
		callback: () => void plugin.updateIndex(),
	});

	plugin.addCommand({
		id: 'rebuild-index',
		name: 'Rebuild index',
		callback: () => void plugin.rebuildIndex(),
	});

	plugin.addCommand({
		id: 'cancel-vector-index',
		name: 'Cancel indexing',
		checkCallback: (checking) => {
			if (!plugin.indexer.isIndexing) {
				return false;
			}
			if (!checking) {
				plugin.indexer.cancel();
			}
			return true;
		},
	});
}

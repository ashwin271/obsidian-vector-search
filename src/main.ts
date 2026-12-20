import { Notice, Plugin, TFile, requestUrl } from 'obsidian';
import { registerCommands } from './commands';
import { OllamaClient, type HttpClient, type OllamaStatus } from './core/ollama-client';
import { Indexer } from './indexer';
import { migrateSettings, type VectorSearchSettings } from './settings';
import { RELATED_VIEW_TYPE, RelatedNotesView } from './ui/related-view';
import { HOVER_SOURCE_ID } from './ui/results';
import { SearchModal } from './ui/search-modal';
import { VectorSearchSettingTab } from './ui/settings-tab';
import { StatusBar } from './ui/status-bar';

/** Obsidian's requestUrl isn't subject to CORS, unlike fetch from app://obsidian.md. */
const obsidianHttp: HttpClient = async ({ url, method, body, contentType }) => {
	const response = await requestUrl({ url, method, body, contentType, throw: false });
	return { status: response.status, text: response.text };
};

export default class VectorSearchPlugin extends Plugin {
	settings!: VectorSearchSettings;
	ollama!: OllamaClient;
	indexer!: Indexer;
	/** Result of the most recent connection check, if any. */
	ollamaStatus: OllamaStatus | null = null;

	async onload(): Promise<void> {
		const stored: unknown = await this.loadData();
		this.settings = migrateSettings(stored);
		if (stored && typeof stored === 'object' && 'vectors' in stored) {
			await this.saveSettings(); // Drop 0.x leftovers such as inline vectors.
		}

		this.ollama = new OllamaClient(obsidianHttp, () => ({
			baseUrl: this.settings.ollamaUrl,
			model: this.settings.modelName,
		}));
		this.indexer = new Indexer(this);

		this.registerView(RELATED_VIEW_TYPE, (leaf) => new RelatedNotesView(leaf, this));
		this.registerHoverLinkSource(HOVER_SOURCE_ID, { display: 'Vector search', defaultMod: true });
		this.addRibbonIcon('scan-search', 'Search notes by meaning', () => this.openSearch());
		registerCommands(this);
		this.addSettingTab(new VectorSearchSettingTab(this.app, this));

		this.app.workspace.onLayoutReady(() => void this.start());
	}

	onunload(): void {
		this.indexer.cancel();
		void this.indexer.saveIfDirty();
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	/** Deferred startup work, so it doesn't slow down opening the vault. */
	private async start(): Promise<void> {
		await this.indexer.load();
		new StatusBar(this, this.addStatusBarItem());

		this.registerEvent(
			this.app.vault.on('create', (file) => file instanceof TFile && this.indexer.onFileChanged(file)),
		);
		this.registerEvent(
			this.app.vault.on('modify', (file) => file instanceof TFile && this.indexer.onFileChanged(file)),
		);
		this.registerEvent(
			this.app.vault.on('rename', (file, oldPath) => {
				if (file instanceof TFile) {
					this.indexer.onFileRenamed(file, oldPath);
				}
			}),
		);
		this.registerEvent(this.app.vault.on('delete', (file) => this.indexer.onFileDeleted(file.path)));

		if (this.settings.autoIndex) {
			await this.updateIndex({ quiet: true });
		}
	}

	async checkConnection(): Promise<OllamaStatus> {
		this.ollamaStatus = await this.ollama.status();
		return this.ollamaStatus;
	}

	/** Embeds new and changed notes. `quiet` suppresses notices for background runs. */
	async updateIndex({ quiet = false } = {}): Promise<void> {
		if (this.indexer.isIndexing) {
			if (!quiet) new Notice('Indexing is already running.');
			return;
		}
		if (!(await this.ensureReady(quiet))) {
			return;
		}
		const firstRun = this.indexer.index.fileCount === 0;
		if (firstRun) {
			new Notice('Vector search is indexing your notes. You can keep working; progress is shown in the status bar.');
		}
		await this.indexer.update();
		if (!quiet || firstRun) {
			this.notifyFinished();
		}
	}

	async rebuildIndex(): Promise<void> {
		if (!(await this.ensureReady(false))) {
			return;
		}
		new Notice('Rebuilding the vector index. Progress is shown in the status bar.');
		await this.indexer.rebuild();
		this.notifyFinished();
	}

	/** Opens the search window. `excludePath` hides a note, e.g. the one the selection came from. */
	openSearch(initialQuery = '', excludePath?: string): void {
		new SearchModal(this.app, this, initialQuery, excludePath).open();
	}

	async openRelatedView(): Promise<void> {
		const { workspace } = this.app;
		let leaf = workspace.getLeavesOfType(RELATED_VIEW_TYPE)[0];
		if (!leaf) {
			leaf = workspace.getRightLeaf(false) ?? workspace.getLeaf('split');
			await leaf.setViewState({ type: RELATED_VIEW_TYPE, active: true });
		}
		await workspace.revealLeaf(leaf);
	}

	openSettings(): void {
		this.app.setting.open();
		this.app.setting.openTabById(this.manifest.id);
	}

	/** Explains why search can't run right now, or returns null when it can. */
	searchProblem(): string | null {
		const { indexer } = this;
		if (indexer.isOutdated) {
			return 'Settings changed since the index was built. Rebuild the index to search again.';
		}
		if (indexer.index.fileCount === 0) {
			if (indexer.state.kind === 'indexing') {
				return `Indexing your notes (${indexer.state.done} of ${indexer.state.total})… Results appear when it finishes.`;
			}
			if (indexer.state.kind === 'error') {
				return indexer.state.message;
			}
			return 'Your notes aren’t indexed yet. Run “Update index” from the command palette or the status bar.';
		}
		return null;
	}

	private async ensureReady(quiet: boolean): Promise<boolean> {
		const status = await this.checkConnection();
		if (status.kind === 'ready') {
			return true;
		}
		const message =
			status.kind === 'unreachable'
				? 'Vector search can’t reach Ollama. Make sure it’s running, then try again.'
				: `Vector search needs the “${this.settings.modelName}” model. Download it from the plugin settings.`;
		this.indexer.state = {
			kind: 'error',
			message,
			reason: status.kind === 'unreachable' ? 'unreachable' : 'model-missing',
		};
		this.indexer.trigger('changed');
		// Background runs stay silent, except on first use when nothing works yet.
		if (!quiet || this.indexer.index.fileCount === 0) {
			new Notice(message);
		}
		return false;
	}

	private notifyFinished(): void {
		const state = this.indexer.state;
		if (state.kind === 'error') {
			new Notice(`Indexing stopped: ${state.message}`);
		} else {
			new Notice(`Vector index ready: ${this.indexer.index.fileCount.toLocaleString()} notes.`);
		}
	}
}

declare module 'obsidian' {
	interface App {
		setting: {
			open(): void;
			openTabById(id: string): void;
		};
	}
}

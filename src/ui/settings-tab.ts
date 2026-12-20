import {
	Notice,
	PluginSettingTab,
	Setting,
	debounce,
	type App,
	type SettingDefinitionItem,
} from 'obsidian';
import { isSameModel } from '../core/model-prefixes';
import { describeError, type ServerStatus } from '../core/ollama-client';
import type VectorSearchPlugin from '../main';
import type { VectorSearchSettings } from '../settings';
import { FolderSuggestModal } from './folder-suggest-modal';

const RECOMMENDED_MODEL = 'nomic-embed-text:latest';
const REBUILD_NOTE = 'Changing this requires rebuilding the index.';

type SettingKey = keyof VectorSearchSettings;

/**
 * Declarative settings (Obsidian 1.13+), so every option is findable through
 * Obsidian's settings search. Live rows (connection, model, index status) are
 * rendered imperatively and refresh themselves.
 */
export class VectorSearchSettingTab extends PluginSettingTab {
	private connectionRow: Setting | null = null;
	private modelRow: Setting | null = null;
	private downloading = false;

	private readonly recheckSoon = debounce(() => void this.checkConnection(), 800, true);

	constructor(
		app: App,
		private readonly plugin: VectorSearchPlugin,
	) {
		super(app, plugin);
	}

	getControlValue(key: string): unknown {
		return this.plugin.settings[key as SettingKey];
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		const settings = this.plugin.settings as unknown as Record<string, unknown>;
		settings[key] = value;
		await this.plugin.saveSettings();

		if (key === 'serverType') {
			// Different server, different models and connection state.
			this.plugin.serverStatus = null;
			this.plugin.indexer.trigger('changed');
			this.update();
			this.refreshDomState(); // Show the URL/API key fields for this server type.
			void this.checkConnection();
		} else if (key === 'ollamaUrl' || key === 'openaiUrl' || key === 'apiKeySecret') {
			this.recheckSoon();
		} else if (key === 'hideLinkedNotes') {
			this.plugin.indexer.trigger('changed'); // Refreshes the related notes panel.
		} else if (key === 'autoIndex' && value === true) {
			void this.plugin.updateIndex();
		} else if (key === 'chunkingStrategy' || key === 'chunkSize' || key === 'chunkOverlap') {
			// Lets the status row, status bar and "Advanced" badge show the index is outdated.
			this.plugin.indexer.trigger('changed');
			this.update();
		}
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		const { settings, indexer } = this.plugin;
		const isOllama = () => settings.serverType === 'ollama';
		return [
			{
				name: 'Embedding server',
				desc: 'Ollama, or any server with an OpenAI-compatible embeddings API such as LM Studio, llama.cpp or OpenAI.',
				aliases: ['provider', 'lm studio', 'openai', 'llama.cpp'],
				control: {
					type: 'dropdown',
					key: 'serverType',
					options: { ollama: 'Ollama', openai: 'OpenAI-compatible' },
				},
			},
			{
				name: 'Connection',
				aliases: ['ollama', 'server', 'status'],
				render: (setting) => {
					this.connectionRow = setting;
					
					this.drawConnection(this.plugin.serverStatus);
					void this.checkConnection();
					return () => {
						this.connectionRow = null;
					};
				},
			},
			{
				name: 'Ollama URL',
				desc: 'Where your Ollama server is running.',
				visible: isOllama,
				control: { type: 'text', key: 'ollamaUrl', placeholder: 'http://localhost:11434' },
			},
			{
				name: 'Server URL',
				desc: 'Base URL of the API, including /v1. LM Studio: http://localhost:1234/v1. OpenAI: https://api.openai.com/v1.',
				visible: () => !isOllama(),
				control: { type: 'text', key: 'openaiUrl', placeholder: 'http://localhost:1234/v1' },
			},
			{
				name: 'API key',
				desc: createFragment((frag) => {
					frag.appendText('Only needed for cloud services. Stored in Obsidian’s Keychain. ');
					frag.createEl('strong', {
						text: 'With a cloud service, your notes are sent to that provider to be embedded.',
					});
				}),
				visible: () => !isOllama(),
				control: { type: 'secret', key: 'apiKeySecret' },
			},
			{
				name: 'Embedding model',
				desc: `The model that reads your notes. “nomic-embed-text” is a good default. ${REBUILD_NOTE}`,
				render: (setting) => {
					this.modelRow = setting;
					this.drawModel(this.plugin.serverStatus);
					return () => {
						this.modelRow = null;
					};
				},
			},
			{
				type: 'group',
				heading: 'Index',
				items: [
					{
						name: 'Status',
						aliases: ['rebuild', 'update', 'delete index'],
						render: (setting) => {
							const draw = () => this.drawIndexStatus(setting);
							draw();
							const ref = indexer.on('changed', draw);
							return () => indexer.offref(ref);
						},
					},
					{
						name: 'Index automatically',
						desc: 'Keep the index up to date when Obsidian starts and whenever notes change.',
						control: { type: 'toggle', key: 'autoIndex' },
					},
				],
			},
			{
				type: 'list',
				heading: 'Excluded folders',
				emptyState: 'All folders are indexed.',
				items: settings.excludedFolders.map((folder) => ({ name: folder, id: folder })),
				onDelete: (index) => {
					settings.excludedFolders.splice(index, 1);
					void this.saveFoldersAndUpdate();
				},
				addItem: {
					name: 'Exclude a folder',
					action: () => {
						new FolderSuggestModal(this.app, new Set(settings.excludedFolders), (folder) => {
							settings.excludedFolders.push(folder.path);
							void this.saveFoldersAndUpdate();
						}).open();
					},
				},
			},
			{
				type: 'group',
				heading: 'Search',
				items: [
					{
						name: 'Minimum similarity',
						desc: 'Hide results below this score. Lower it if you get too few results.',
						control: {
							type: 'slider',
							key: 'minSimilarity',
							min: 0,
							max: 1,
							step: 0.05,
							displayFormat: (value) => `${Math.round(value * 100)}%`,
						},
					},
					{
						name: 'Maximum results',
						control: { type: 'slider', key: 'maxResults', min: 5, max: 50, step: 5 },
					},
					{
						name: 'Hide linked notes',
						desc: 'In the related notes panel, only show notes that aren’t linked with the current note yet. Also available as a button in the panel.',
						control: { type: 'toggle', key: 'hideLinkedNotes' },
					},
				],
			},
			{
				type: 'page',
				name: 'Advanced',
				desc: 'How notes are split into passages before embedding.',
				status: () => (indexer.isOutdated ? 'warning' : null),
				items: [
					{
						type: 'group',
						items: [
							{
								name: 'Chunking strategy',
								desc: REBUILD_NOTE,
								control: {
									type: 'dropdown',
									key: 'chunkingStrategy',
									options: { paragraph: 'By paragraph', character: 'By character count' },
								},
							},
							{
								name: 'Passage size',
								desc: `Approximate characters per passage; 0 embeds each note as a whole. ${REBUILD_NOTE}`,
								control: { type: 'slider', key: 'chunkSize', min: 0, max: 4000, step: 100 },
							},
							{
								name: 'Passage overlap',
								desc: `Characters shared between neighbouring passages when long text is split. ${REBUILD_NOTE}`,
								control: { type: 'slider', key: 'chunkOverlap', min: 0, max: 500, step: 50 },
							},
						],
					},
				],
			},
		];
	}

	private async saveFoldersAndUpdate(): Promise<void> {
		await this.plugin.saveSettings();
		this.update();
		if (this.plugin.settings.autoIndex) {
			void this.plugin.updateIndex({ quiet: true });
		}
	}

	private async checkConnection(): Promise<void> {
		const status = await this.plugin.checkConnection();
		this.drawConnection(status);
		this.drawModel(status);
	}

	private drawConnection(status: ServerStatus | null): void {
		const setting = this.connectionRow;
		if (!setting) {
			return;
		}
		setting.clear();
		setting.settingEl.toggleClass('vector-search-warning', status !== null && status.kind !== 'ready');

		const ollama = this.plugin.settings.serverType === 'ollama';
		const model = this.plugin.settings.modelName;
		if (!status) {
			setting.setDesc('Checking connection…');
		} else if (status.kind === 'unreachable') {
			setting.setDesc(
				ollama
					? createFragment((frag) => {
							frag.appendText('Can’t reach Ollama. Make sure it is installed and running. ');
							frag.createEl('a', { text: 'Download Ollama', href: 'https://ollama.com/download' });
						})
					: `Can’t reach the server: ${status.message}`,
			);
		} else if (status.kind === 'model-missing') {
			if (ollama) {
				setting.setDesc(`Connected (${status.version}), but “${model}” isn’t installed.`);
				setting.addButton((button) =>
					button
						.setButtonText(this.downloading ? 'Downloading…' : 'Download model')
						.setCta()
						.setDisabled(this.downloading)
						.onClick(() => void this.downloadModel()),
				);
			} else {
				setting.setDesc(`Connected, but the server doesn’t list “${model}”. Load it on the server or pick another model below.`);
			}
		} else {
			setting.setDesc(`Connected (${status.version}). Model ready.`);
		}
		setting.addExtraButton((button) =>
			button
				.setIcon('refresh-cw')
				.setTooltip('Check again')
				.onClick(() => void this.checkConnection()),
		);
	}

	private drawModel(status: ServerStatus | null): void {
		const setting = this.modelRow;
		if (!setting) {
			return;
		}
		setting.clear();
		const current = this.plugin.settings.modelName;
		const installed = status && status.kind !== 'unreachable' ? status.models.filter((m) => m.canEmbed) : [];
		const onChange = async (value: string) => {
			this.plugin.settings.modelName = value;
			await this.plugin.saveSettings();
			this.plugin.indexer.trigger('changed');
			this.update();
			this.recheckSoon();
		};

		if (installed.length === 0) {
			setting.addText((text) => text.setPlaceholder(RECOMMENDED_MODEL).setValue(current).onChange(onChange));
			return;
		}
		setting.addDropdown((dropdown) => {
			for (const model of installed) {
				dropdown.addOption(model.name, model.name);
			}
			if (current && !installed.some((model) => isSameModel(model.name, current))) {
				dropdown.addOption(current, `${current} (not installed)`);
			}
			if (
				this.plugin.settings.serverType === 'ollama' &&
				!isSameModel(current, RECOMMENDED_MODEL) &&
				!installed.some((model) => isSameModel(model.name, RECOMMENDED_MODEL))
			) {
				dropdown.addOption(RECOMMENDED_MODEL, `${RECOMMENDED_MODEL} (recommended, not installed)`);
			}
			const match = installed.find((model) => isSameModel(model.name, current));
			dropdown.setValue(match ? match.name : current).onChange(onChange);
		});
	}

	private async downloadModel(): Promise<void> {
		const model = this.plugin.settings.modelName;
		this.downloading = true;
		this.drawConnection(this.plugin.serverStatus);
		const notice = new Notice(`Downloading ${model}… This can take a few minutes.`, 0);
		try {
			await this.plugin.ollama.pullModel();
			new Notice(`Downloaded ${model}.`);
		} catch (error) {
			new Notice(`Couldn’t download ${model}: ${describeError(error)}`);
		} finally {
			notice.hide();
			this.downloading = false;
		}
		await this.checkConnection();
		if (this.plugin.serverStatus?.kind === 'ready' && this.plugin.settings.autoIndex) {
			void this.plugin.updateIndex();
		}
	}

	private drawIndexStatus(setting: Setting): void {
		setting.clear();
		const { indexer } = this.plugin;
		const state = indexer.state;
		setting.settingEl.toggleClass('vector-search-warning', indexer.isOutdated);

		if (state.kind === 'indexing') {
			setting.setDesc(`Indexing notes: ${state.done} of ${state.total}…`);
			setting.addButton((button) => button.setButtonText('Cancel').onClick(() => indexer.cancel()));
			return;
		}

		const notes = indexer.index.fileCount.toLocaleString();
		const passages = indexer.index.chunkCount.toLocaleString();
		let desc = `${notes} notes indexed (${passages} passages).`;
		if (state.kind === 'error') {
			desc += ` Last run stopped: ${state.message}`;
		}
		if (indexer.isOutdated) {
			desc += ' Settings changed since the index was built. Rebuild to apply them.';
		}
		setting.setDesc(desc);

		if (indexer.isOutdated) {
			setting.addButton((button) =>
				button
					.setButtonText('Rebuild')
					.setCta()
					.onClick(() => void this.plugin.rebuildIndex()),
			);
		} else {
			setting.addButton((button) => button.setButtonText('Update').onClick(() => void this.plugin.updateIndex()));
			setting.addExtraButton((button) =>
				button
					.setIcon('rotate-ccw')
					.setTooltip('Rebuild from scratch')
					.onClick(() => void this.plugin.rebuildIndex()),
			);
		}
		setting.addExtraButton((button) =>
			button
				.setIcon('trash-2')
				.setTooltip('Delete index')
				.onClick(async () => {
					await indexer.clear();
					new Notice('Vector index deleted.');
				}),
		);
	}
}

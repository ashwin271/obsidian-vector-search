import { FuzzySuggestModal, type App, type TFolder } from 'obsidian';

/** Lets the user pick a vault folder. */
export class FolderSuggestModal extends FuzzySuggestModal<TFolder> {
	constructor(
		app: App,
		private readonly exclude: ReadonlySet<string>,
		private readonly onPick: (folder: TFolder) => void,
	) {
		super(app);
		this.setPlaceholder('Choose a folder to exclude…');
	}

	getItems(): TFolder[] {
		return this.app.vault
			.getAllFolders(false)
			.filter((folder) => !this.exclude.has(folder.path))
			.sort((a, b) => a.path.localeCompare(b.path));
	}

	getItemText(folder: TFolder): string {
		return folder.path;
	}

	onChooseItem(folder: TFolder): void {
		this.onPick(folder);
	}
}

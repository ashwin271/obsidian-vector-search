/**
 * Minimal stand-ins for the parts of the Obsidian API used by non-UI modules.
 * The real `obsidian` package only ships type definitions.
 */
type Callback = (...args: unknown[]) => unknown;

export interface EventRef {
	name: string;
	callback: Callback;
}

export class Events {
	private handlers = new Map<string, Set<Callback>>();

	on(name: string, callback: Callback): EventRef {
		if (!this.handlers.has(name)) this.handlers.set(name, new Set());
		this.handlers.get(name)?.add(callback);
		return { name, callback };
	}

	offref(ref: EventRef): void {
		this.handlers.get(ref.name)?.delete(ref.callback);
	}

	trigger(name: string, ...args: unknown[]): void {
		for (const callback of this.handlers.get(name) ?? []) callback(...args);
	}
}

export class TFile {
	stat: { mtime: number; ctime: number; size: number };
	basename: string;
	extension: string;

	constructor(
		public path: string,
		mtime = 1,
	) {
		const name = path.split('/').pop() ?? path;
		const dot = name.lastIndexOf('.');
		this.basename = dot === -1 ? name : name.slice(0, dot);
		this.extension = dot === -1 ? '' : name.slice(dot + 1);
		this.stat = { mtime, ctime: mtime, size: 0 };
	}
}

/** Runs immediately-ish so tests can await `flush()`; supports cancel/run like Obsidian's Debouncer. */
export function debounce<T extends unknown[]>(fn: (...args: T) => unknown, wait = 0) {
	let timer: ReturnType<typeof setTimeout> | null = null;
	let lastArgs: T | null = null;
	const debounced = (...args: T) => {
		lastArgs = args;
		if (timer) clearTimeout(timer);
		timer = setTimeout(() => {
			timer = null;
			fn(...args);
		}, Math.min(wait, 5));
		return debounced;
	};
	debounced.cancel = () => {
		if (timer) clearTimeout(timer);
		timer = null;
		return debounced;
	};
	debounced.run = () => {
		if (timer && lastArgs) {
			clearTimeout(timer);
			timer = null;
			fn(...lastArgs);
		}
	};
	return debounced;
}

export function normalizePath(path: string): string {
	return path.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/|\/$/g, '');
}

/** Mirrors Obsidian's getAllTags for the subset of metadata the tests use. */
export function getAllTags(cache: { tags?: Array<{ tag: string }>; frontmatter?: { tags?: string[] } }): string[] {
	const inline = (cache.tags ?? []).map((t) => t.tag);
	const front = (cache.frontmatter?.tags ?? []).map((t) => (t.startsWith('#') ? t : `#${t}`));
	return [...inline, ...front];
}

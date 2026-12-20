/**
 * Search query with optional filters, using the same `path:` / `tag:` style
 * as Obsidian's core search. Prefix a filter with `-` to exclude matches.
 *
 *   path:Projects docker setup
 *   tag:#rust -path:Archive ownership
 *   path:"Vital View" chat bug
 */
export interface ParsedQuery {
	/** The free text to search for by meaning. */
	text: string;
	paths: string[];
	excludedPaths: string[];
	tags: string[];
	excludedTags: string[];
}

const FILTER = /(^|\s)(-?)(path|tag):(?:"([^"]*)"|(\S+))/gi;

export function parseQuery(input: string): ParsedQuery {
	const query: ParsedQuery = { text: '', paths: [], excludedPaths: [], tags: [], excludedTags: [] };
	const text = input.replace(
		FILTER,
		(_match, lead: string, negate: string, key: string, quoted: string | undefined, bare: string | undefined) => {
			const value = (quoted ?? bare ?? '').trim();
			if (value) {
				if (key.toLowerCase() === 'path') {
					(negate ? query.excludedPaths : query.paths).push(value.toLowerCase());
				} else {
					(negate ? query.excludedTags : query.tags).push(normalizeTag(value));
				}
			}
			return lead;
		},
	);
	query.text = text.replace(/\s+/g, ' ').trim();
	return query;
}

export function hasFilters(query: ParsedQuery): boolean {
	return (
		query.paths.length + query.excludedPaths.length + query.tags.length + query.excludedTags.length > 0
	);
}

/**
 * Builds a predicate for note paths. `tagsOf` returns a note's tags
 * (with or without `#`); it's only called when tag filters are present.
 */
export function makeFilter(
	query: ParsedQuery,
	tagsOf: (path: string) => string[],
): ((path: string) => boolean) | undefined {
	if (!hasFilters(query)) {
		return undefined;
	}
	const needsTags = query.tags.length + query.excludedTags.length > 0;
	return (path: string) => {
		const lowerPath = path.toLowerCase();
		if (query.paths.some((p) => !lowerPath.includes(p))) {
			return false;
		}
		if (query.excludedPaths.some((p) => lowerPath.includes(p))) {
			return false;
		}
		if (!needsTags) {
			return true;
		}
		const tags = tagsOf(path).map(normalizeTag);
		if (query.tags.some((wanted) => !tags.some((tag) => tagMatches(tag, wanted)))) {
			return false;
		}
		return !query.excludedTags.some((unwanted) => tags.some((tag) => tagMatches(tag, unwanted)));
	};
}

function normalizeTag(tag: string): string {
	return tag.replace(/^#/, '').toLowerCase();
}

/** `#rust` matches `#rust` and nested tags like `#rust/async`, as in Obsidian. */
function tagMatches(tag: string, wanted: string): boolean {
	return tag === wanted || tag.startsWith(`${wanted}/`);
}

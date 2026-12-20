/**
 * Some embedding models are trained with task prefixes and give noticeably
 * better search results when the prefixes are used. Unknown models get none.
 */
export interface ModelPrefixes {
	query: string;
	document: string;
}

const NO_PREFIXES: ModelPrefixes = { query: '', document: '' };

const KNOWN_PREFIXES: Array<{ match: RegExp; prefixes: ModelPrefixes }> = [
	{
		match: /nomic-embed-text/i,
		prefixes: { query: 'search_query: ', document: 'search_document: ' },
	},
	{
		match: /mxbai-embed-large/i,
		prefixes: {
			query: 'Represent this sentence for searching relevant passages: ',
			document: '',
		},
	},
	{
		match: /snowflake-arctic-embed/i,
		prefixes: {
			query: 'Represent this sentence for searching relevant passages: ',
			document: '',
		},
	},
];

export function getModelPrefixes(modelName: string): ModelPrefixes {
	return KNOWN_PREFIXES.find((entry) => entry.match.test(modelName))?.prefixes ?? NO_PREFIXES;
}

/** `nomic-embed-text` and `nomic-embed-text:latest` refer to the same model. */
export function normalizeModelName(modelName: string): string {
	const trimmed = modelName.trim();
	if (trimmed.length === 0) {
		return trimmed;
	}
	return trimmed.includes(':') ? trimmed : `${trimmed}:latest`;
}

export function isSameModel(a: string, b: string): boolean {
	return normalizeModelName(a) === normalizeModelName(b);
}

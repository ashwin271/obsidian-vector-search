/**
 * Small, dependency-free helpers for working with embedding vectors.
 * Vectors are stored L2-normalized so cosine similarity becomes a dot product.
 */

/** Returns a new L2-normalized copy of `values`. A zero vector stays zero. */
export function normalize(values: ArrayLike<number>): Float32Array {
	const out = new Float32Array(values.length);
	let sumSquares = 0;
	for (let i = 0; i < values.length; i++) {
		const v = values[i] ?? 0;
		sumSquares += v * v;
	}
	const magnitude = Math.sqrt(sumSquares);
	if (magnitude === 0 || !Number.isFinite(magnitude)) {
		return out;
	}
	for (let i = 0; i < values.length; i++) {
		out[i] = (values[i] ?? 0) / magnitude;
	}
	return out;
}

/** Dot product. Returns 0 when the vectors have different lengths. */
export function dot(a: Float32Array, b: Float32Array): number {
	if (a.length !== b.length) {
		return 0;
	}
	let sum = 0;
	for (let i = 0; i < a.length; i++) {
		sum += (a[i] as number) * (b[i] as number);
	}
	return sum;
}

/** Cosine similarity for vectors that are not necessarily normalized. */
export function cosineSimilarity(a: ArrayLike<number>, b: ArrayLike<number>): number {
	if (a.length === 0 || a.length !== b.length) {
		return 0;
	}
	return dot(normalize(a), normalize(b));
}

/** Normalized average of several vectors of the same length. */
export function centroid(vectors: Float32Array[]): Float32Array | null {
	const first = vectors[0];
	if (!first) {
		return null;
	}
	const sum = new Float32Array(first.length);
	for (const vector of vectors) {
		if (vector.length !== sum.length) {
			continue;
		}
		for (let i = 0; i < sum.length; i++) {
			sum[i] = (sum[i] as number) + (vector[i] as number);
		}
	}
	return normalize(sum);
}

/** Encodes a Float32Array as base64 (about 4x smaller than JSON numbers). */
export function encodeVector(vector: Float32Array): string {
	const bytes = new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength);
	let binary = '';
	const step = 0x8000;
	for (let i = 0; i < bytes.length; i += step) {
		binary += String.fromCharCode(...bytes.subarray(i, i + step));
	}
	return btoa(binary);
}

/** Decodes a vector produced by {@link encodeVector}. */
export function decodeVector(encoded: string): Float32Array {
	const binary = atob(encoded);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) {
		bytes[i] = binary.charCodeAt(i);
	}
	return new Float32Array(bytes.buffer);
}

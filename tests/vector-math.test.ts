import { describe, expect, it } from 'vitest';
import { centroid, cosineSimilarity, decodeVector, dot, encodeVector, normalize } from '../src/core/vector-math';

describe('vector math', () => {
	it('normalizes to unit length and leaves zero vectors alone', () => {
		const v = normalize([3, 4]);
		expect(v[0]).toBeCloseTo(0.6);
		expect(v[1]).toBeCloseTo(0.8);
		expect(Array.from(normalize([0, 0]))).toEqual([0, 0]);
	});

	it('computes cosine similarity with edge cases', () => {
		expect(cosineSimilarity([1, 0], [1, 0])).toBeCloseTo(1);
		expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0);
		expect(cosineSimilarity([1, 0], [-1, 0])).toBeCloseTo(-1);
		expect(cosineSimilarity([], [])).toBe(0);
		expect(cosineSimilarity([1, 2], [1, 2, 3])).toBe(0);
		expect(cosineSimilarity([0, 0], [1, 1])).toBe(0);
	});

	it('returns 0 for mismatched dot products', () => {
		expect(dot(new Float32Array(2), new Float32Array(3))).toBe(0);
	});

	it('averages vectors into a normalized centroid', () => {
		const c = centroid([normalize([1, 0]), normalize([0, 1])]);
		expect(c?.[0]).toBeCloseTo(Math.SQRT1_2);
		expect(c?.[1]).toBeCloseTo(Math.SQRT1_2);
		expect(centroid([])).toBeNull();
	});

	it('round-trips vectors through base64', () => {
		const original = normalize(Array.from({ length: 768 }, (_, i) => Math.sin(i)));
		const decoded = decodeVector(encodeVector(original));
		expect(Array.from(decoded)).toEqual(Array.from(original));
	});
});

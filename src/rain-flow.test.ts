import { describe, expect, it } from 'vitest';
import {
	findSteepestDownhillNeighbor,
	traceDownhillFlow,
	type ElevationGrid,
} from './rain-flow';

function grid(rows: readonly (readonly number[])[]): ElevationGrid {
	return {
		width: rows[0].length,
		height: rows.length,
		spacingMeters: 10,
		elevations: rows.flat(),
	};
}

describe('findSteepestDownhillNeighbor', () => {
	it('chooses the greatest downhill slope rather than the lowest diagonal', () => {
		const terrain = grid([
			[9, 9, 9],
			[9, 10, 4],
			[9, 3, 2],
		]);

		expect(findSteepestDownhillNeighbor(terrain, { x: 1, y: 1 })).toEqual({
			x: 1,
			y: 2,
		});
	});

	it('ignores missing and uphill samples', () => {
		const terrain = grid([
			[Number.NaN, 11, 12],
			[11, 10, 11],
			[12, 11, Number.NaN],
		]);

		expect(
			findSteepestDownhillNeighbor(terrain, { x: 1, y: 1 }),
		).toBeUndefined();
	});
});

describe('traceDownhillFlow', () => {
	it('follows deterministic steepest descent to sea level', () => {
		const terrain = grid([
			[12, 12, 12, 12, 12],
			[12, 10, 9, 8, 12],
			[12, 11, 7, 4, 12],
			[12, 12, 6, 1, 12],
			[12, 12, 12, 12, 12],
		]);

		const trace = traceDownhillFlow(terrain, { x: 1, y: 1 });

		expect(trace.outcome).toBe('sea');
		expect(trace.cells).toEqual([
			{ x: 1, y: 1 },
			{ x: 2, y: 2 },
			{ x: 3, y: 3 },
		]);
		expect(trace.dropMeters).toBe(9);
	});

	it('reports a local low without inventing a route', () => {
		const terrain = grid([
			[12, 12, 12],
			[12, 8, 12],
			[12, 12, 12],
		]);

		expect(traceDownhillFlow(terrain, { x: 1, y: 1 }).outcome).toBe('sink');
	});

	it('reports when flow leaves the sampled terrain grid', () => {
		const terrain = grid([
			[1, 2, 3, 4, 5],
			[2, 3, 4, 5, 6],
			[3, 4, 5, 6, 7],
			[4, 5, 6, 7, 8],
			[5, 6, 7, 8, 9],
		]);

		const trace = traceDownhillFlow(
			terrain,
			{ x: 2, y: 2 },
			{ seaLevelMeters: 0 },
		);
		expect(trace.outcome).toBe('edge');
		expect(trace.cells.at(-1)).toEqual({ x: 0, y: 0 });
	});

	it('stops cleanly when the starting DEM sample is missing', () => {
		const terrain = grid([
			[4, 3, 2],
			[3, Number.NaN, 1],
			[2, 1, 0],
		]);

		expect(traceDownhillFlow(terrain, { x: 1, y: 1 })).toEqual({
			cells: [],
			outcome: 'missing',
			dropMeters: 0,
		});
	});
});

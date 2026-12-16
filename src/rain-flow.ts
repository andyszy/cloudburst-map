export type DrainageOutcome = 'edge' | 'sea' | 'sink' | 'missing';

export interface ElevationGrid {
	readonly width: number;
	readonly height: number;
	readonly spacingMeters: number;
	readonly elevations: readonly number[];
}

export interface GridCell {
	readonly x: number;
	readonly y: number;
}

export interface DrainageTrace {
	readonly cells: readonly GridCell[];
	readonly outcome: DrainageOutcome;
	readonly dropMeters: number;
}

const NEIGHBOR_OFFSETS = [
	[-1, -1],
	[0, -1],
	[1, -1],
	[-1, 0],
	[1, 0],
	[-1, 1],
	[0, 1],
	[1, 1],
] as const;

const MINIMUM_DROP_METERS = 0.05;

export function elevationAt(
	grid: ElevationGrid,
	cell: GridCell,
): number | undefined {
	if (
		cell.x < 0 ||
		cell.y < 0 ||
		cell.x >= grid.width ||
		cell.y >= grid.height
	) {
		return undefined;
	}

	const elevation = grid.elevations[cell.y * grid.width + cell.x];
	return Number.isFinite(elevation) ? elevation : undefined;
}

export function findSteepestDownhillNeighbor(
	grid: ElevationGrid,
	cell: GridCell,
): GridCell | undefined {
	const currentElevation = elevationAt(grid, cell);
	if (currentElevation === undefined) {
		return undefined;
	}

	let steepestSlope = 0;
	let result: GridCell | undefined;

	for (const [dx, dy] of NEIGHBOR_OFFSETS) {
		const candidate = { x: cell.x + dx, y: cell.y + dy };
		const candidateElevation = elevationAt(grid, candidate);
		if (candidateElevation === undefined) {
			continue;
		}

		const drop = currentElevation - candidateElevation;
		if (drop < MINIMUM_DROP_METERS) {
			continue;
		}

		const distance =
			grid.spacingMeters * (dx !== 0 && dy !== 0 ? Math.SQRT2 : 1);
		const slope = drop / distance;
		if (slope > steepestSlope) {
			steepestSlope = slope;
			result = candidate;
		}
	}

	return result;
}

export function traceDownhillFlow(
	grid: ElevationGrid,
	start: GridCell,
	options: {
		readonly seaLevelMeters?: number;
		readonly maxSteps?: number;
	} = {},
): DrainageTrace {
	const seaLevelMeters = options.seaLevelMeters ?? 1.5;
	const maxSteps = options.maxSteps ?? grid.width * grid.height;
	const startElevation = elevationAt(grid, start);
	if (startElevation === undefined) {
		return { cells: [], outcome: 'missing', dropMeters: 0 };
	}

	const cells: GridCell[] = [start];
	let current = start;
	let currentElevation = startElevation;
	let outcome: DrainageOutcome = 'sink';

	for (let step = 0; step < maxSteps; step += 1) {
		if (currentElevation <= seaLevelMeters) {
			outcome = 'sea';
			break;
		}

		if (
			current.x === 0 ||
			current.y === 0 ||
			current.x === grid.width - 1 ||
			current.y === grid.height - 1
		) {
			outcome = 'edge';
			break;
		}

		const next = findSteepestDownhillNeighbor(grid, current);
		if (!next) {
			outcome = 'sink';
			break;
		}

		current = next;
		currentElevation = elevationAt(grid, current) ?? currentElevation;
		cells.push(current);
	}

	return {
		cells,
		outcome,
		dropMeters: Math.max(0, startElevation - currentElevation),
	};
}

import mapboxgl, {
	type LngLat,
	type Map as MapboxMap,
} from 'mapbox-gl';
import './rain.css';

import {
	traceDownhillFlow,
	type DrainageOutcome,
	type ElevationGrid,
	type GridCell,
} from './rain-flow';

const DEM_SOURCE_ID = 'onion-rain-dem';
const GRID_SIZE = 45;
const GRID_SPACING_METERS = 32;
const GRID_REUSE_DISTANCE_METERS = 280;
const HOLD_DELAY_MS = 430;
const DROP_INTERVAL_MS = 320;
const METERS_PER_DEGREE = 111_320;
const DROP_OFFSETS: readonly GridCell[] = [
	{ x: 0, y: 0 },
	{ x: 1, y: 0 },
	{ x: 0, y: 1 },
	{ x: -1, y: 0 },
	{ x: 0, y: -1 },
	{ x: 1, y: 1 },
	{ x: -1, y: -1 },
	{ x: 1, y: -1 },
	{ x: -1, y: 1 },
];

interface SampledGrid extends ElevationGrid {
	readonly center: LngLat;
}

interface Trail {
	readonly path: readonly LngLat[];
	readonly outcome: DrainageOutcome;
	readonly startedAt: number;
	readonly durationMs: number;
}

interface RainUi {
	readonly root: HTMLElement;
	readonly canvas: HTMLCanvasElement;
	readonly status: HTMLElement;
	readonly centerButton: HTMLButtonElement;
	readonly clearButton: HTMLButtonElement;
}

export interface RainExperiment {
	destroy(): void;
}

export async function enableRainExperiment(
	map: MapboxMap,
): Promise<RainExperiment> {
	configureTerrain(map);
	const ui = createRainUi(map.getContainer());
	const context = ui.canvas.getContext('2d');
	if (!context) {
		ui.root.remove();
		throw new Error('This browser cannot draw the rain experiment canvas.');
	}
	const drawingContext = context;

	if (map.getPitch() < 35) {
		map.easeTo({
			pitch: 48,
			bearing: map.getBearing() || -16,
			duration: 1_300,
		});
	}

	let cachedGrid: SampledGrid | undefined;
	let pendingGrid: Promise<SampledGrid> | undefined;
	let dropIndex = 0;
	let trails: Trail[] = [];
	let animationFrame = 0;
	let destroyed = false;
	let activePointerId: number | undefined;
	let pressPoint: { readonly x: number; readonly y: number } | undefined;
	let pressLocation: LngLat | undefined;
	let holdTimer = 0;
	let dropTimer = 0;
	let dragPanWasEnabled = false;

	const canvas = map.getCanvas();

	function setStatus(message: string, kind: 'ready' | 'loading' | 'error' = 'ready'): void {
		ui.status.textContent = message;
		ui.status.dataset.kind = kind;
	}

	function requestDraw(): void {
		if (!animationFrame && !destroyed) {
			animationFrame = requestAnimationFrame(draw);
		}
	}

	function draw(now: number): void {
		animationFrame = 0;
		resizeCanvas(ui.canvas, drawingContext);
		drawingContext.clearRect(
			0,
			0,
			ui.canvas.clientWidth,
			ui.canvas.clientHeight,
		);

		trails = trails.filter((trail) => now - trail.startedAt < trail.durationMs + 1_500);
		for (const trail of trails) {
			drawTrail(drawingContext, map, trail, now);
		}

		if (trails.length > 0) {
			requestDraw();
		}
	}

	async function getGrid(location: LngLat): Promise<SampledGrid> {
		if (
			cachedGrid &&
			cachedGrid.center.distanceTo(location) <= GRID_REUSE_DISTANCE_METERS
		) {
			return cachedGrid;
		}
		if (pendingGrid) {
			return pendingGrid;
		}

		setStatus('Reading Mapbox terrain elevation…', 'loading');
		pendingGrid = sampleElevationGrid(map, location);
		try {
			cachedGrid = await pendingGrid;
			return cachedGrid;
		} finally {
			pendingGrid = undefined;
		}
	}

	async function dropAt(location: LngLat): Promise<void> {
		const sampled = await getGrid(location);
		const centerCell = lngLatToCell(sampled, location);
		const offset = DROP_OFFSETS[dropIndex % DROP_OFFSETS.length];
		dropIndex += 1;
		const start = {
			x: clamp(centerCell.x + offset.x, 1, sampled.width - 2),
			y: clamp(centerCell.y + offset.y, 1, sampled.height - 2),
		};
		const trace = traceDownhillFlow(sampled, start);
		if (trace.cells.length < 2) {
			setStatus(outcomeMessage(trace.outcome, trace.dropMeters));
			return;
		}

		const path = trace.cells.map((cell) => cellToLngLat(sampled, cell));
		trails.push({
			path,
			outcome: trace.outcome,
			startedAt: performance.now(),
			durationMs: clamp(path.length * 52, 1_250, 4_800),
		});
		setStatus(outcomeMessage(trace.outcome, trace.dropMeters));
		requestDraw();
	}

	function runDrop(location: LngLat): void {
		void dropAt(location).catch((error: unknown) => {
			const message =
				error instanceof Error ? error.message : 'Terrain sampling failed.';
			setStatus(message, 'error');
		});
	}

	function cancelPress(): void {
		if (holdTimer) {
			window.clearTimeout(holdTimer);
			holdTimer = 0;
		}
		if (dropTimer) {
			window.clearInterval(dropTimer);
			dropTimer = 0;
		}
		if (dragPanWasEnabled) {
			map.dragPan.enable();
			dragPanWasEnabled = false;
		}
		activePointerId = undefined;
		pressPoint = undefined;
		pressLocation = undefined;
		ui.root.classList.remove('rain-is-pressing');
	}

	function activatePress(): void {
		holdTimer = 0;
		if (!pressLocation) {
			return;
		}
		dragPanWasEnabled = map.dragPan.isEnabled();
		if (dragPanWasEnabled) {
			map.dragPan.disable();
		}
		ui.root.classList.add('rain-is-pressing');
		runDrop(pressLocation);
		dropTimer = window.setInterval(() => {
			if (pressLocation) {
				runDrop(pressLocation);
			}
		}, DROP_INTERVAL_MS);
	}

	function onPointerDown(event: PointerEvent): void {
		if (!event.isPrimary || event.button > 0) {
			return;
		}
		activePointerId = event.pointerId;
		pressPoint = { x: event.clientX, y: event.clientY };
		pressLocation = map.unproject([
			event.clientX - canvas.getBoundingClientRect().left,
			event.clientY - canvas.getBoundingClientRect().top,
		]);
		ui.root.classList.add('rain-is-arming');
		holdTimer = window.setTimeout(activatePress, HOLD_DELAY_MS);
	}

	function onPointerMove(event: PointerEvent): void {
		if (
			event.pointerId !== activePointerId ||
			!pressPoint ||
			!holdTimer
		) {
			return;
		}
		if (
			Math.hypot(
				event.clientX - pressPoint.x,
				event.clientY - pressPoint.y,
			) > 12
		) {
			cancelPress();
			ui.root.classList.remove('rain-is-arming');
		}
	}

	function onPointerEnd(event: PointerEvent): void {
		if (event.pointerId === activePointerId) {
			cancelPress();
			ui.root.classList.remove('rain-is-arming');
		}
	}

	function onContextMenu(event: MouseEvent): void {
		if (activePointerId !== undefined) {
			event.preventDefault();
		}
	}

	canvas.addEventListener('pointerdown', onPointerDown);
	canvas.addEventListener('pointermove', onPointerMove);
	canvas.addEventListener('pointerup', onPointerEnd);
	canvas.addEventListener('pointercancel', onPointerEnd);
	canvas.addEventListener('contextmenu', onContextMenu);
	map.on('move', requestDraw);
	map.on('resize', requestDraw);

	ui.centerButton.addEventListener('click', () => runDrop(map.getCenter()));
	ui.clearButton.addEventListener('click', () => {
		trails = [];
		drawingContext.clearRect(
			0,
			0,
			ui.canvas.clientWidth,
			ui.canvas.clientHeight,
		);
		setStatus('Trails cleared. Hold anywhere to make it rain.');
	});

	setStatus('Hold anywhere on the map to release terrain-following drops.');

	return {
		destroy(): void {
			destroyed = true;
			cancelPress();
			cancelAnimationFrame(animationFrame);
			canvas.removeEventListener('pointerdown', onPointerDown);
			canvas.removeEventListener('pointermove', onPointerMove);
			canvas.removeEventListener('pointerup', onPointerEnd);
			canvas.removeEventListener('pointercancel', onPointerEnd);
			canvas.removeEventListener('contextmenu', onContextMenu);
			map.off('move', requestDraw);
			map.off('resize', requestDraw);
			ui.root.remove();
			ui.canvas.remove();
		},
	};
}

function configureTerrain(map: MapboxMap): void {
	if (!map.getSource(DEM_SOURCE_ID)) {
		map.addSource(DEM_SOURCE_ID, {
			type: 'raster-dem',
			url: 'mapbox://mapbox.mapbox-terrain-dem-v1',
			tileSize: 512,
			maxzoom: 14,
		});
	}
	if (!map.getTerrain()) {
		map.setTerrain({ source: DEM_SOURCE_ID, exaggeration: 1 });
	}
	map.setFog({
		color: 'rgb(214, 235, 244)',
		'high-color': 'rgb(83, 132, 166)',
		'horizon-blend': 0.18,
		'space-color': 'rgb(20, 33, 48)',
		'star-intensity': 0,
	});
}

function createRainUi(parent: HTMLElement): RainUi {
	const canvas = document.createElement('canvas');
	canvas.className = 'rain-canvas';
	canvas.setAttribute('aria-hidden', 'true');

	const root = document.createElement('aside');
	root.className = 'rain-panel';
	root.setAttribute('aria-label', 'Rain terrain flow experiment');
	root.innerHTML = `
		<p class="rain-kicker">RAIN / TERRAIN FLOW</p>
		<p class="rain-title">Press + hold the city.<br>Watch gravity take over.</p>
		<p class="rain-instruction">Touch or hold anywhere to release more drops. Drag normally to keep exploring.</p>
	`;

	const actions = document.createElement('div');
	actions.className = 'rain-actions';
	const centerButton = document.createElement('button');
	centerButton.type = 'button';
	centerButton.textContent = 'Drop at center';
	const clearButton = document.createElement('button');
	clearButton.type = 'button';
	clearButton.textContent = 'Clear';
	actions.append(centerButton, clearButton);

	const status = document.createElement('p');
	status.className = 'rain-status';
	status.setAttribute('role', 'status');
	status.setAttribute('aria-live', 'polite');

	const limits = document.createElement('p');
	limits.className = 'rain-limits';
	limits.textContent =
		'Approximate terrain-only flow from Mapbox DEM. Buildings, storm drains, culverts, soil, tides, and rainfall volume are not modeled.';

	root.append(actions, status, limits);
	parent.append(canvas, root);
	return { root, canvas, status, centerButton, clearButton };
}

async function sampleElevationGrid(
	map: MapboxMap,
	center: LngLat,
): Promise<SampledGrid> {
	await waitForElevation(map, center);
	const elevations: number[] = [];

	for (let y = 0; y < GRID_SIZE; y += 1) {
		for (let x = 0; x < GRID_SIZE; x += 1) {
			const location = cellToLngLat(
				{
					center,
					width: GRID_SIZE,
					height: GRID_SIZE,
					spacingMeters: GRID_SPACING_METERS,
					elevations,
				},
				{ x, y },
			);
			const elevation = map.queryTerrainElevation(location, {
				exaggerated: false,
			});
			elevations.push(elevation ?? Number.NaN);
		}
		if (y % 6 === 5) {
			await nextFrame();
		}
	}

	const validSamples = elevations.reduce(
		(count, elevation) => count + (Number.isFinite(elevation) ? 1 : 0),
		0,
	);
	if (validSamples < elevations.length * 0.65) {
		throw new Error(
			'Elevation tiles are still loading here. Wait a moment, then hold again.',
		);
	}

	return {
		center,
		width: GRID_SIZE,
		height: GRID_SIZE,
		spacingMeters: GRID_SPACING_METERS,
		elevations,
	};
}

async function waitForElevation(map: MapboxMap, location: LngLat): Promise<void> {
	for (let attempt = 0; attempt < 30; attempt += 1) {
		const elevation = map.queryTerrainElevation(location, {
			exaggerated: false,
		});
		if (elevation !== null && elevation !== undefined) {
			return;
		}
		await delay(100);
	}
	throw new Error('Mapbox terrain elevation did not load for this location.');
}

function cellToLngLat(grid: SampledGrid, cell: GridCell): LngLat {
	const halfX = (grid.width - 1) / 2;
	const halfY = (grid.height - 1) / 2;
	const eastMeters = (cell.x - halfX) * grid.spacingMeters;
	const northMeters = (halfY - cell.y) * grid.spacingMeters;
	const latitude = grid.center.lat + northMeters / METERS_PER_DEGREE;
	const longitude =
		grid.center.lng +
		eastMeters /
			(METERS_PER_DEGREE * Math.cos((grid.center.lat * Math.PI) / 180));
	return new mapboxgl.LngLat(longitude, latitude);
}

function lngLatToCell(grid: SampledGrid, location: LngLat): GridCell {
	const halfX = (grid.width - 1) / 2;
	const halfY = (grid.height - 1) / 2;
	const eastMeters =
		(location.lng - grid.center.lng) *
		METERS_PER_DEGREE *
		Math.cos((grid.center.lat * Math.PI) / 180);
	const northMeters =
		(location.lat - grid.center.lat) * METERS_PER_DEGREE;
	return {
		x: Math.round(halfX + eastMeters / grid.spacingMeters),
		y: Math.round(halfY - northMeters / grid.spacingMeters),
	};
}

function drawTrail(
	context: CanvasRenderingContext2D,
	map: MapboxMap,
	trail: Trail,
	now: number,
): void {
	const elapsed = now - trail.startedAt;
	const travel = clamp(elapsed / trail.durationMs, 0, 1);
	const fade = clamp(
		1 - Math.max(0, elapsed - trail.durationMs) / 1_500,
		0,
		1,
	);
	const lastIndex = Math.max(1, Math.ceil(travel * (trail.path.length - 1)));
	const projected = trail.path
		.slice(0, lastIndex + 1)
		.map((location) => map.project(location));
	if (projected.length < 2) {
		return;
	}

	context.save();
	context.globalAlpha = fade;
	context.lineCap = 'round';
	context.lineJoin = 'round';
	context.beginPath();
	context.moveTo(projected[0].x, projected[0].y);
	for (const point of projected.slice(1)) {
		context.lineTo(point.x, point.y);
	}
	context.shadowColor = 'rgba(25, 167, 255, 0.9)';
	context.shadowBlur = 12;
	context.strokeStyle = 'rgba(32, 180, 255, 0.9)';
	context.lineWidth = 3.2;
	context.stroke();

	const head = projected.at(-1);
	if (head) {
		context.beginPath();
		context.arc(head.x, head.y, trail.outcome === 'sea' ? 5 : 4, 0, Math.PI * 2);
		context.fillStyle =
			trail.outcome === 'sink'
				? 'rgba(106, 222, 255, 0.95)'
				: 'rgba(228, 250, 255, 0.98)';
		context.fill();
	}
	context.restore();
}

function resizeCanvas(
	canvas: HTMLCanvasElement,
	context: CanvasRenderingContext2D,
): void {
	const width = canvas.clientWidth;
	const height = canvas.clientHeight;
	const ratio = Math.min(window.devicePixelRatio || 1, 2);
	const targetWidth = Math.round(width * ratio);
	const targetHeight = Math.round(height * ratio);
	if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
		canvas.width = targetWidth;
		canvas.height = targetHeight;
		context.setTransform(ratio, 0, 0, ratio, 0, 0);
	}
}

function outcomeMessage(outcome: DrainageOutcome, dropMeters: number): string {
	const drop = `${Math.round(dropMeters)} m descent`;
	switch (outcome) {
		case 'sea':
			return `Reached sea level · ${drop}`;
		case 'edge':
			return `Continues beyond the sampled terrain · ${drop}`;
		case 'sink':
			return `Settled in a local terrain low · ${drop}`;
		case 'missing':
			return 'No DEM elevation was available at that point.';
	}
}

function clamp(value: number, minimum: number, maximum: number): number {
	return Math.min(maximum, Math.max(minimum, value));
}

function delay(milliseconds: number): Promise<void> {
	return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
}

function nextFrame(): Promise<void> {
	return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

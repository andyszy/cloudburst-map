/**
 * Pure terrain/contour presentation logic for Onion Map.
 *
 * Takes observed contour elevations and produces a safe, strictly ascending
 * set of 8 step thresholds plus matching colors suitable for Mapbox `step`
 * expressions and an 8-cell legend. No DOM or Mapbox access happens here.
 */

/** Number of color bands (Mapbox step thresholds and legend cells). */
export const CONTOUR_STEP_COUNT = 8;

/** Thresholds are rounded to this increment, matching the contour data resolution (meters). */
export const CONTOUR_DISPLAY_INCREMENT = 10;

/** Range used while loading or when no valid elevations are available (approx. SF). */
export const CONTOUR_FALLBACK_RANGE: Readonly<ElevationRange> = Object.freeze({
	min: 0,
	max: 250,
	source: 'fallback',
});

/** Property name that contour features store elevation under. */
export const CONTOUR_ELEVATION_PROPERTY = 'ele';

/** Transparent base used below the first step for fill color. */
export const CONTOUR_FILL_BASE_COLOR = 'hsla(45, 100%, 100%,0%)';

/** Opaque base used below the first step for line, label and halo colors. */
export const CONTOUR_OPAQUE_BASE_COLOR = 'hsl(45, 100%, 100%)';

export interface ElevationRange {
	readonly min: number;
	readonly max: number;
	readonly source: 'observed' | 'fallback';
}

export interface ContourLegendCell {
	readonly threshold: number;
	readonly label: string;
	readonly color: string;
}

export interface ContourPresentation {
	readonly range: ElevationRange;
	readonly increment: number;
	/** Exactly CONTOUR_STEP_COUNT strictly ascending multiples of CONTOUR_DISPLAY_INCREMENT. */
	readonly thresholds: readonly number[];
	readonly legend: readonly ContourLegendCell[];
	readonly fillColors: readonly string[];
	readonly lineColors: readonly string[];
	readonly labelColors: readonly string[];
	readonly haloColors: readonly string[];
	/** Mapbox `match` filter selecting features whose elevation is exactly a threshold. */
	readonly labelFilter: readonly unknown[];
	readonly fillColorExpression: StepExpression;
	readonly lineColorExpression: StepExpression;
	readonly labelColorExpression: StepExpression;
	readonly haloColorExpression: StepExpression;
}

/** Mapbox `step` expression: `['step', ['get', prop], base, t1, c1, t2, c2, ...]`. */
export type StepExpression = ['step', ['get', string], string, ...Array<number | string>];

/**
 * Returns the finite numeric value of an elevation, or undefined when it is missing or invalid.
 * Numeric strings (as commonly found in OSM `ele` tags) are accepted.
 */
export function toFiniteElevation(value: unknown): number | undefined {
	if (typeof value === 'number') {
		return Number.isFinite(value) ? value : undefined;
	}
	if (typeof value === 'string' && value.trim() !== '') {
		const parsed = Number(value);
		return Number.isFinite(parsed) ? parsed : undefined;
	}
	return undefined;
}

/**
 * Resolves the elevation range of observed contours. Invalid entries are ignored.
 * Returns CONTOUR_FALLBACK_RANGE when there are no valid elevations (loading, no features).
 * Negative minimums are kept here; they are clamped to sea level when building the presentation.
 */
export function resolveElevationRange(elevations: readonly unknown[] | null | undefined): ElevationRange {
	if (!elevations || elevations.length === 0) {
		return CONTOUR_FALLBACK_RANGE;
	}

	let min = Infinity;
	let max = -Infinity;
	for (const raw of elevations) {
		const value = toFiniteElevation(raw);
		if (value === undefined) {
			continue;
		}
		if (value < min) min = value;
		if (value > max) max = value;
	}

	if (min === Infinity || max === -Infinity) {
		return CONTOUR_FALLBACK_RANGE;
	}
	return { min, max, source: 'observed' };
}

/** Clamps to [0, 1]; non-finite input maps to 0. */
export function clampUnit(value: number): number {
	if (!Number.isFinite(value)) return 0;
	return Math.min(1, Math.max(0, value));
}

/**
 * Historical golden contour ramp. Hue shifts from 45 toward 29 at high elevations,
 * saturation 68→77 and lightness 85→65. `lightnessDelta` offsets lightness (clamped to 0..100).
 */
export function getContourColor(pct: number, lightnessDelta = 0): string {
	const t = clampUnit(pct);
	const hue = 45 + t * t * -16;
	const saturation = 68 + t * 9;
	let lightness = 85 + t * -20;
	if (lightnessDelta) {
		lightness = Math.min(100, Math.max(0, lightness + lightnessDelta));
	}
	return `hsl(${Number(hue).toFixed(0)}, ${Number(saturation).toFixed(0)}%, ${Number(lightness).toFixed(0)}%)`;
}

/** Picks the smallest "nice" multiple of CONTOUR_DISPLAY_INCREMENT (10, 20, 50, 100, ...) that is >= raw. */
export function chooseStepIncrement(raw: number): number {
	if (!Number.isFinite(raw) || raw <= CONTOUR_DISPLAY_INCREMENT) {
		return CONTOUR_DISPLAY_INCREMENT;
	}
	let magnitude = CONTOUR_DISPLAY_INCREMENT;
	for (;;) {
		for (const multiplier of [1, 2, 5]) {
			const candidate = magnitude * multiplier;
			if (candidate >= raw) return candidate;
		}
		magnitude *= 10;
	}
}

/**
 * Builds a Mapbox `step` expression over the `ele` property.
 * Thresholds and colors must be the same length and thresholds must be strictly ascending.
 */
export function buildStepExpression(
	thresholds: readonly number[],
	colors: readonly string[],
	base: string,
	property: string = CONTOUR_ELEVATION_PROPERTY,
): StepExpression {
	if (thresholds.length !== colors.length) {
		throw new RangeError('thresholds and colors must have the same length');
	}
	const stops: Array<number | string> = [];
	thresholds.forEach((threshold, i) => {
		stops.push(threshold, colors[i]);
	});
	return ['step', ['get', property], base, ...stops];
}

/**
 * Builds the full contour presentation for an elevation range.
 *
 * Rules:
 * - min is clamped to sea level (0) and rounded down to the display increment.
 * - max is rounded up to the display increment and is at least one increment above min (flat ranges).
 * - The span is divided into CONTOUR_STEP_COUNT bands using a nice increment, so thresholds never repeat.
 * - Non-finite input falls back to CONTOUR_FALLBACK_RANGE.
 */
export function buildContourPresentation(range: { readonly min: number; readonly max: number }): ContourPresentation {
	const isValid = Number.isFinite(range.min) && Number.isFinite(range.max);
	const source: { readonly min: number; readonly max: number } = isValid ? range : CONTOUR_FALLBACK_RANGE;
	const sourceTag: ElevationRange['source'] = isValid
		? (range as Partial<ElevationRange>).source ?? 'observed'
		: 'fallback';

	const low = Math.max(0, Math.floor(source.min / CONTOUR_DISPLAY_INCREMENT) * CONTOUR_DISPLAY_INCREMENT);
	const high = Math.max(
		Math.ceil(source.max / CONTOUR_DISPLAY_INCREMENT) * CONTOUR_DISPLAY_INCREMENT,
		low + CONTOUR_DISPLAY_INCREMENT,
	);

	const increment = chooseStepIncrement((high - low) / CONTOUR_STEP_COUNT);
	const thresholds: number[] = [];
	for (let i = 0; i < CONTOUR_STEP_COUNT; i++) {
		thresholds.push(low + i * increment);
	}

	const last = CONTOUR_STEP_COUNT - 1;
	const fillColors: string[] = [];
	const lineColors: string[] = [];
	const labelColors: string[] = [];
	const haloColors: string[] = [];
	for (let i = 0; i < CONTOUR_STEP_COUNT; i++) {
		fillColors.push(getContourColor(i / last));
		// Lines use the color of the next step up; the top step has no next, so it reuses its own.
		const nextPct = Math.min(i + 1, last) / last;
		lineColors.push(getContourColor(nextPct));
		labelColors.push(getContourColor(nextPct, -10));
		haloColors.push(getContourColor(nextPct, +20));
	}

	const legend: ContourLegendCell[] = thresholds.map((threshold, i) => ({
		threshold,
		label: String(threshold),
		color: fillColors[i],
	}));

	return {
		range: { min: low, max: high, source: sourceTag },
		increment,
		thresholds,
		legend,
		fillColors,
		lineColors,
		labelColors,
		haloColors,
		labelFilter: ['match', ['get', CONTOUR_ELEVATION_PROPERTY], thresholds, true, false],
		fillColorExpression: buildStepExpression(thresholds, fillColors, CONTOUR_FILL_BASE_COLOR),
		lineColorExpression: buildStepExpression(thresholds, lineColors, CONTOUR_OPAQUE_BASE_COLOR),
		labelColorExpression: buildStepExpression(thresholds, labelColors, CONTOUR_OPAQUE_BASE_COLOR),
		haloColorExpression: buildStepExpression(thresholds, haloColors, CONTOUR_OPAQUE_BASE_COLOR),
	};
}

/** Convenience: observed contour elevations (or nothing while loading) to a full presentation. */
export function buildContourPresentationFromElevations(
	elevations: readonly unknown[] | null | undefined,
): ContourPresentation {
	return buildContourPresentation(resolveElevationRange(elevations));
}

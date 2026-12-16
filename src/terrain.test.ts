import { describe, expect, it } from 'vitest';
import {
	CONTOUR_FALLBACK_RANGE,
	CONTOUR_STEP_COUNT,
	buildContourPresentation,
	buildContourPresentationFromElevations,
	buildStepExpression,
	chooseStepIncrement,
	getContourColor,
	resolveElevationRange,
	toFiniteElevation,
} from './terrain';

function expectSafeStrings(values: readonly string[]): void {
	for (const value of values) {
		expect(value).not.toMatch(/NaN|Infinity|undefined/);
	}
}

function expectStrictlyAscendingThresholds(thresholds: readonly number[]): void {
	expect(thresholds).toHaveLength(CONTOUR_STEP_COUNT);
	for (const threshold of thresholds) {
		expect(Number.isFinite(threshold)).toBe(true);
		expect(threshold % 10).toBe(0);
	}
	for (let i = 1; i < thresholds.length; i++) {
		expect(thresholds[i]).toBeGreaterThan(thresholds[i - 1]);
	}
}

describe('getContourColor (golden ramp)', () => {
	it('matches the historical endpoints', () => {
		expect(getContourColor(0)).toBe('hsl(45, 68%, 85%)');
		expect(getContourColor(1)).toBe('hsl(29, 77%, 65%)');
	});

	it('applies lightness deltas with clamping to 0..100', () => {
		expect(getContourColor(1, -10)).toBe('hsl(29, 77%, 55%)');
		expect(getContourColor(0, 20)).toBe('hsl(45, 68%, 100%)');
		expect(getContourColor(1, -100)).toBe('hsl(29, 77%, 0%)');
	});

	it('clamps out-of-range and non-finite input', () => {
		expect(getContourColor(2)).toBe(getContourColor(1));
		expect(getContourColor(-1)).toBe(getContourColor(0));
		expect(getContourColor(Number.NaN)).toBe(getContourColor(0));
	});
});

describe('toFiniteElevation and resolveElevationRange', () => {
	it('ignores missing and non-finite values', () => {
		expect(toFiniteElevation(undefined)).toBeUndefined();
		expect(toFiniteElevation(null)).toBeUndefined();
		expect(toFiniteElevation(Number.NaN)).toBeUndefined();
		expect(toFiniteElevation(Infinity)).toBeUndefined();
		expect(toFiniteElevation('abc')).toBeUndefined();
		expect(toFiniteElevation('  ')).toBeUndefined();
	});

	it('accepts numeric strings from OSM tags', () => {
		expect(toFiniteElevation(' 120 ')).toBe(120);
		expect(resolveElevationRange(['120', ' 80 '])).toEqual({ min: 80, max: 120, source: 'observed' });
	});

	it('falls back to SF range for loading, empty, or all-invalid input', () => {
		expect(resolveElevationRange(undefined)).toEqual(CONTOUR_FALLBACK_RANGE);
		expect(resolveElevationRange(null)).toEqual(CONTOUR_FALLBACK_RANGE);
		expect(resolveElevationRange([])).toEqual(CONTOUR_FALLBACK_RANGE);
		expect(resolveElevationRange([Number.NaN, Infinity, null, 'x', undefined])).toEqual(CONTOUR_FALLBACK_RANGE);
	});

	it('keeps negative minimums in the resolved range for later clamping', () => {
		expect(resolveElevationRange([-86, 120, 40])).toEqual({ min: -86, max: 120, source: 'observed' });
	});
});

describe('buildContourPresentation', () => {
	it('handles normal positive ranges with 8 ascending unique thresholds', () => {
		const presentation = buildContourPresentation({ min: 0, max: 250 });
		expect(presentation.range).toEqual({ min: 0, max: 250, source: 'observed' });
		expect(presentation.increment).toBe(50);
		expect(presentation.thresholds).toEqual([0, 50, 100, 150, 200, 250, 300, 350]);
		expectStrictlyAscendingThresholds(presentation.thresholds);
		expect(presentation.legend).toHaveLength(CONTOUR_STEP_COUNT);
		expect(presentation.legend.map((cell) => cell.label)).toEqual(['0', '50', '100', '150', '200', '250', '300', '350']);
		expect(presentation.fillColors).toHaveLength(CONTOUR_STEP_COUNT);
		expect(presentation.fillColors[0]).toBe('hsl(45, 68%, 85%)');
		expect(presentation.fillColors[CONTOUR_STEP_COUNT - 1]).toBe('hsl(29, 77%, 65%)');
		expectSafeStrings([...presentation.fillColors, ...presentation.lineColors, ...presentation.labelColors, ...presentation.haloColors]);
	});

	it('derives line and label colors from the next step', () => {
		const presentation = buildContourPresentation({ min: 0, max: 250 });
		expect(presentation.lineColors[0]).toBe(presentation.fillColors[1]);
		expect(presentation.labelColors[0]).toBe(getContourColor(1 / 7, -10));
		expect(presentation.haloColors[0]).toBe(getContourColor(1 / 7, 20));
		expect(presentation.lineColors[CONTOUR_STEP_COUNT - 1]).toBe(presentation.fillColors[CONTOUR_STEP_COUNT - 1]);
	});

	it('clamps negative minimums to sea level while keeping the positive max', () => {
		const presentation = buildContourPresentation({ min: -86, max: 120 });
		expect(presentation.range.min).toBe(0);
		expect(presentation.range.max).toBe(120);
		expect(presentation.thresholds[0]).toBe(0);
		expectStrictlyAscendingThresholds(presentation.thresholds);
	});

	it('handles all-negative ranges without NaN or duplicate thresholds', () => {
		const presentation = buildContourPresentation({ min: -120, max: -10 });
		expect(presentation.range).toEqual({ min: 0, max: 10, source: 'observed' });
		expect(presentation.thresholds).toEqual([0, 10, 20, 30, 40, 50, 60, 70]);
		expectStrictlyAscendingThresholds(presentation.thresholds);
	});

	it('handles flat ranges by widening to one display increment', () => {
		const presentation = buildContourPresentation({ min: 100, max: 100 });
		expect(presentation.range).toEqual({ min: 100, max: 110, source: 'observed' });
		expect(presentation.increment).toBe(10);
		expect(presentation.thresholds).toEqual([100, 110, 120, 130, 140, 150, 160, 170]);
		expectStrictlyAscendingThresholds(presentation.thresholds);
	});

	it('handles flat sea-level ranges', () => {
		const presentation = buildContourPresentation({ min: 0, max: 0 });
		expectStrictlyAscendingThresholds(presentation.thresholds);
		expect(presentation.range.min).toBe(0);
	});

	it('scales increments for large spans', () => {
		const presentation = buildContourPresentation({ min: 0, max: 5000 });
		expect(presentation.increment).toBe(1000);
		expect(presentation.thresholds[CONTOUR_STEP_COUNT - 1]).toBe(7000);
		expectStrictlyAscendingThresholds(presentation.thresholds);
	});

	it('falls back to SF range when given non-finite bounds', () => {
		const presentation = buildContourPresentation({ min: Number.NaN, max: Infinity });
		expect(presentation.range).toEqual({ min: 0, max: 250, source: 'fallback' });
		expect(presentation.thresholds).toEqual(buildContourPresentationFromElevations(undefined).thresholds);
	});

	it('produces identical fallback output for loading and no features', () => {
		const loading = buildContourPresentationFromElevations(undefined);
		const empty = buildContourPresentationFromElevations([]);
		expect(loading).toEqual(empty);
		expect(loading.range.source).toBe('fallback');
		expectStrictlyAscendingThresholds(loading.thresholds);
	});
});

describe('chooseStepIncrement', () => {
	it('returns the smallest nice multiple of 10 at or above the raw step', () => {
		expect(chooseStepIncrement(0)).toBe(10);
		expect(chooseStepIncrement(10)).toBe(10);
		expect(chooseStepIncrement(11)).toBe(20);
		expect(chooseStepIncrement(31.25)).toBe(50);
		expect(chooseStepIncrement(Number.NaN)).toBe(10);
	});
});

describe('buildStepExpression', () => {
	it('builds a Mapbox step expression with base and ascending stops', () => {
		expect(buildStepExpression([0, 50], ['a', 'b'], 'base')).toEqual(['step', ['get', 'ele'], 'base', 0, 'a', 50, 'b']);
	});

	it('rejects mismatched thresholds and colors', () => {
		expect(() => buildStepExpression([0, 50], ['a'], 'base')).toThrow(RangeError);
	});

	it('is wired into the presentation for fill, line, label and halo', () => {
		const presentation = buildContourPresentation({ min: 0, max: 250 });
		expect(presentation.fillColorExpression[0]).toBe('step');
		expect(presentation.fillColorExpression).toHaveLength(3 + CONTOUR_STEP_COUNT * 2);
		expect(presentation.lineColorExpression[2]).toBe('hsl(45, 100%, 100%)');
		expect(presentation.labelColorExpression[2]).toBe('hsl(45, 100%, 100%)');
		expect(presentation.haloColorExpression[2]).toBe('hsl(45, 100%, 100%)');
		expect(presentation.labelFilter).toEqual(['match', ['get', 'ele'], presentation.thresholds, true, false]);
	});
});

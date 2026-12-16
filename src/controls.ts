/**
 * Accessible overlay controls for Onion Map: the Layers legend (elevation
 * swatches and layer checkboxes) and the About link.
 *
 * Framework-free and independent of Mapbox. main.ts owns the map and reacts to
 * the visibility callback; this module only builds and updates DOM.
 */

export interface LayerOption {
	/** Stable identifier passed back to onLayerVisibilityChange. */
	id: string;
	/** Visible checkbox label. */
	label: string;
	/** Mapbox layer ids controlled by this checkbox. Not used by this module; main.ts applies them. */
	layerIds: string[];
	/** Initial checked state. */
	defaultVisible: boolean;
}

export interface LegendEntry {
	/** Any CSS color string, e.g. "hsl(45, 68%, 85%)". */
	color: string;
	/** Text shown inside the swatch, usually an elevation in meters. */
	label: string;
}

export interface ControlsOptions {
	/** Element the controls are appended to. Must be positioned; the map container works. */
	parent: HTMLElement;
	/** Layer checkboxes, in display order. */
	layers: LayerOption[];
	/** Called when the user toggles a checkbox. Not called for initial state. */
	onLayerVisibilityChange: (id: string, visible: boolean) => void;
	/** Destination of the About link. Defaults to "../#onion-map". */
	aboutHref?: string;
}

export interface Controls {
	/** Replaces the elevation swatches. Pass [] to hide the scale. */
	updateLegend(entries: LegendEntry[]): void;
}

export type StatusKind = 'loading' | 'error';

const LAYERS_ICON_SRC = new URL('../layers.png', import.meta.url).href;
const DEFAULT_ABOUT_HREF = 'https://andy.bigwhitebox.org/#onion-map';
const DEFAULT_STATUS_MESSAGES: Record<StatusKind, string> = {
	loading: 'Loading map…',
	error: 'The map could not be loaded.',
};

let instanceCount = 0;

function el<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	className?: string,
	text?: string
): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	if (className) node.className = className;
	if (text !== undefined) node.textContent = text;
	return node;
}

export function createControls({
	parent,
	layers,
	onLayerVisibilityChange,
	aboutHref = DEFAULT_ABOUT_HREF,
}: ControlsOptions): Controls {
	const uid = `om-${++instanceCount}`;
	const panelId = `${uid}-legend-panel`;
	const elevationTitleId = `${uid}-elevation-title`;

	const root = el('div', 'om-controls');

	const legend = el('div', 'om-control om-legend');
	const toggle = el('button', 'om-legend-toggle');
	toggle.type = 'button';
	toggle.setAttribute('aria-controls', panelId);

	const icon = el('img', 'om-legend-icon');
	icon.src = LAYERS_ICON_SRC;
	icon.alt = '';
	icon.width = 17;
	icon.height = 17;
	icon.decoding = 'async';
	toggle.append(icon, el('span', 'om-legend-label', 'Layers'));

	const panel = el('div', 'om-legend-panel');
	panel.id = panelId;

	const elevation = el('section', 'om-elevation');
	elevation.setAttribute('aria-labelledby', elevationTitleId);
	const elevationTitle = el('p', 'om-subhead');
	elevationTitle.id = elevationTitleId;
	elevationTitle.append('Elevation', el('span', 'om-unit', ' (m)'));
	const scale = el('ol', 'om-scale');
	elevation.append(elevationTitle, scale);

	const layerSet = el('fieldset', 'om-layers');
	layerSet.append(el('legend', 'om-subhead', 'Show:'));
	for (const layer of layers) {
		const row = el('div', 'om-layer');
		const label = el('label');
		const checkbox = el('input');
		checkbox.type = 'checkbox';
		checkbox.checked = layer.defaultVisible;
		checkbox.addEventListener('change', () => {
			onLayerVisibilityChange(layer.id, checkbox.checked);
		});
		label.append(checkbox, el('span', 'om-layer-label', layer.label));
		row.appendChild(label);
		layerSet.appendChild(row);
	}

	panel.append(elevation, layerSet);
	legend.append(toggle, panel);

	const about = el('a', 'om-control om-about', 'About Onion Map');
	about.href = aboutHref;

	root.append(legend, about);
	parent.appendChild(root);

	function setLegendOpen(open: boolean): void {
		panel.hidden = !open;
		toggle.setAttribute('aria-expanded', String(open));
		legend.classList.toggle('om-open', open);
	}

	setLegendOpen(false);
	toggle.addEventListener('click', () => setLegendOpen(panel.hidden));

	// Escape closes the legend from anywhere inside it and returns focus to the toggle.
	legend.addEventListener('keydown', (event) => {
		if (event.key === 'Escape' && !panel.hidden) {
			event.stopPropagation();
			setLegendOpen(false);
			toggle.focus();
		}
	});

	return {
		updateLegend(entries: LegendEntry[]): void {
			scale.replaceChildren(
				...entries.map((entry) => {
					const item = el('li', 'om-swatch', entry.label);
					item.style.backgroundColor = entry.color;
					return item;
				})
			);
			elevation.hidden = entries.length === 0;
		},
	};
}

/**
 * Shows or hides the map loading/error overlay inside `parent`.
 * Pass no kind to hide it. Kept separate so createControls' return value stays minimal.
 */
export function setMapStatus(parent: HTMLElement, kind?: StatusKind, message?: string): void {
	let status = parent.querySelector<HTMLElement>(':scope > .om-status');
	if (!kind) {
		status?.remove();
		return;
	}
	if (!status) {
		status = el('div', 'om-status');
		status.setAttribute('role', 'status');
		parent.appendChild(status);
	}
	status.dataset.kind = kind;
	status.setAttribute('aria-live', kind === 'error' ? 'assertive' : 'polite');
	status.textContent = message || DEFAULT_STATUS_MESSAGES[kind];
}

<script module lang="ts">
	export interface ChartSeries {
		key: string;
		label: string;
		/** Any CSS colour, e.g. `var(--chart-1)`. */
		color: string;
		values: number[];
		/** Emphasised series draw last, thicker, with a fill under the line. */
		emphasize?: boolean;
		dashed?: boolean;
		/**
		 * Colour the line by the sign of its value instead of one flat colour: green
		 * above zero, grey at zero, red below it. The line is drawn as one path per
		 * colour run, and a segment that crosses zero is cut at the crossing.
		 */
		signColors?: { positive: string; negative: string; zero: string };
	}
</script>

<script lang="ts">
	import { formatIDR } from "$lib/logic/bills";
	import { t } from "svelte-i18n";
	import { axisScale, formatCompactIDR, signPieces, signRuns, xAxisLayout, type SignTone } from "$lib/logic/finance";

	// Self-contained inline SVG line chart: no charting dependency and no canvas,
	// so the static adapter build keeps working.
	let {
		labels,
		series,
		formatAxis = formatCompactIDR,
		formatValue = formatIDR,
		ariaLabel,
	}: {
		labels: string[];
		series: ChartSeries[];
		formatAxis?: (value: number) => string;
		formatValue?: (value: number) => string;
		ariaLabel?: string;
	} = $props();

	const chartLabel = $derived(ariaLabel ?? $t("chart.cashFlow"));

	let containerWidth = $state(0);
	// 16:9 plot area at the measured container width; the fallback only covers
	// the first paint (and a hidden tab) before the width is known.
	const chartWidth = $derived(Math.max(1, containerWidth || 640));
	// 16:9 while the container is narrow (phones), capped on a wide card so the
	// chart stays a card element instead of dominating the page.
	const CHART_MAX_HEIGHT = 300;
	const chartHeight = $derived(Math.min(Math.round((chartWidth * 9) / 16), CHART_MAX_HEIGHT));

	// Narrow screens keep the same gutter but a smaller label size, so the y-axis
	// text ("-Rp 400 rb") fits inside the SVG instead of being clipped.
	const narrow = $derived(chartWidth < 420);
	const labelSize = $derived(narrow ? 9 : 10);

	const count = $derived(labels.length);
	// The left gutter holds the y-axis money labels; it never depends on the day
	// labels, so the layout can be worked out from the plot width alone.
	const leftPad = $derived(narrow ? 58 : 60);
	const plotWidth = $derived(chartWidth - leftPad - 16);

	// The longest label decides both the space each label needs on the axis and
	// the extra height a diagonal axis takes: it drops by `width × sin 45°` below
	// its anchor. 0.6 em per character is a safe width for Inter at this size.
	const longestLabel = $derived(labels.reduce((longest, label) => Math.max(longest, label.length), 0));
	const labelWidth = $derived(Math.ceil(longestLabel * labelSize * 0.6));
	const axis = $derived(
		xAxisLayout(count, plotWidth, {
			horizontal: labelWidth + 14,
			diagonal: Math.round(labelSize * Math.SQRT2) + 4,
		}),
	);
	// A diagonal label sits on its anchor's baseline and its glyphs rise about
	// `1 em` above it, which rotated 45° puts the top of the text `0.71 em` above
	// the anchor. Without clearing that, the labels cross the bottom grid line.
	const xLabelGap = $derived(axis.rotated ? Math.ceil(labelSize * Math.SQRT1_2) + 3 : 0);
	const xLabelSpace = $derived(axis.rotated ? xLabelGap + Math.ceil(labelWidth * Math.SQRT1_2) + 4 : 30);

	const PAD = $derived({ top: 16, right: 16, bottom: xLabelSpace, left: leftPad });
	const plotHeight = $derived(chartHeight - PAD.top - PAD.bottom);
	// Baseline of the day labels: a diagonal label starts just below the axis so
	// it never touches the bottom grid line, a horizontal one keeps the old offset.
	const xLabelBaseline = $derived(axis.rotated ? PAD.top + plotHeight + xLabelGap : chartHeight - 10);
	const ticksX = $derived(new Set(axis.ticks));

	const allValues = $derived(series.flatMap((s) => s.values));
	const scale = $derived(axisScale(allValues));

	const stepX = $derived(count > 1 ? plotWidth / (count - 1) : 0);

	function xAt(index: number): number {
		if (count <= 1) return PAD.left + plotWidth / 2;
		return PAD.left + index * stepX;
	}

	/**
	 * Where a day label is anchored. Diagonal labels are anchored at their end
	 * point and grow down-left, so they never leave the plot. A horizontal label
	 * is centred on its point, which would push the widest one past the right
	 * edge, so it is nudged back inside the chart.
	 */
	function xLabelAt(index: number): number {
		const x = xAt(index);
		if (axis.rotated) return x;
		// Half a label, but never more than half the chart: on a card narrower than
		// the label the clamp range would otherwise invert.
		const half = Math.min(labelWidth / 2, chartWidth / 2);
		return Math.min(Math.max(x, half), chartWidth - half);
	}

	function yAt(value: number): number {
		const span = scale.max - scale.min || 1;
		return PAD.top + plotHeight - ((value - scale.min) / span) * plotHeight;
	}

	const zeroY = $derived(yAt(0));

	const colorAt = (item: ChartSeries, value: number): string => {
		if (!item.signColors) return item.color;
		if (value > 0) return item.signColors.positive;
		if (value < 0) return item.signColors.negative;
		return item.signColors.zero;
	};
	const legendBackground = (item: ChartSeries): string => {
		if (!item.signColors) return item.color;
		const { positive, negative, zero } = item.signColors;
		return `linear-gradient(to right, ${positive} 0%, ${positive} 32%, ${zero} 50%, ${negative} 68%, ${negative} 100%)`;
	};

	/**
	 * Split a sign-coloured series into one path per colour run, so each part of the
	 * line takes the colour of its own value: green above zero, grey at zero, red
	 * below it. `signPieces` does the cutting, including at a zero crossing;
	 * consecutive pieces of the same tone share one path.
	 */
	function signSegments(item: ChartSeries): { d: string; color: string }[] {
		const colors = item.signColors;
		if (!colors) return [];
		const toneColor = toneColors(item);
		const xy = signXY(item);

		const runs: { d: string; color: string }[] = [];
		let current: { d: string; color: string } | null = null;
		for (const piece of signPieces(item.values)) {
			const a = xy(piece.a);
			const b = xy(piece.b);
			const color = toneColor[piece.tone];
			if (current && current.color === color) {
				current.d += ` L${b.x},${b.y}`;
				continue;
			}
			current = { color, d: `M${a.x},${a.y} L${b.x},${b.y}` };
			runs.push(current);
		}
		return runs;
	}

	const toneColors = (item: ChartSeries): Record<SignTone, string> => ({
		positive: item.signColors?.positive ?? item.color,
		negative: item.signColors?.negative ?? item.color,
		zero: item.signColors?.zero ?? item.color,
	});

	/** Map a point on the series (index + fraction) to its pixel position. */
	function signXY(item: ChartSeries) {
		return (point: { index: number; t: number }) => {
			const x = xAt(point.index) + (xAt(point.index + 1) - xAt(point.index)) * point.t;
			const value = item.values[point.index] * (1 - point.t) + item.values[point.index + 1] * point.t;
			return { x, y: yAt(value) };
		};
	}

	/**
	 * Area under a sign-coloured line: one closed shape per same-sign run, between
	 * the line and the zero baseline, filled with the colour that run's line has
	 * (green above zero, red below). A zero run has no height, so it gets no shape.
	 */
	function signAreas(item: ChartSeries): { d: string; color: string }[] {
		if (!item.signColors) return [];
		const toneColor = toneColors(item);
		const xy = signXY(item);
		const areas: { d: string; color: string }[] = [];
		for (const run of signRuns(item.values)) {
			if (run.tone === "zero" || run.points.length < 2) continue;
			const points = run.points.map(xy);
			const first = points[0];
			const last = points[points.length - 1];
			const line = points.map((p) => `${p.x},${p.y}`).join(" L");
			areas.push({ d: `M${first.x},${zeroY} L${line} L${last.x},${zeroY} Z`, color: toneColor[run.tone] });
		}
		return areas;
	}

	function pathFor(values: number[]): string {
		return values.map((v, i) => `${i === 0 ? "M" : "L"}${xAt(i)},${yAt(v)}`).join(" ");
	}

	function areaFor(values: number[]): string {
		if (count === 0) return "";
		return `${pathFor(values)} L${xAt(count - 1)},${zeroY} L${xAt(0)},${zeroY} Z`;
	}

	// Hover / click / keyboard active month. The tooltip and the guide line react
	// to it; nothing is drawn for it until the user points at the plot.
	let active = $state<number | null>(null);

	function indexFromClientX(clientX: number, target: Element): number {
		const rect = target.getBoundingClientRect();
		const rel = clientX - rect.left;
		const ratio = plotWidth === 0 ? 0 : (rel - PAD.left) / plotWidth;
		const index = count <= 1 ? 0 : Math.round(ratio * (count - 1));
		return Math.min(count - 1, Math.max(0, index));
	}

	function handlePointer(event: PointerEvent) {
		if (count === 0) return;
		active = indexFromClientX(event.clientX, event.currentTarget as Element);
	}

	function handleKeydown(event: KeyboardEvent) {
		if (count === 0) return;
		const current = active ?? count - 1;
		let next = current;
		if (event.key === "ArrowRight") next = Math.min(count - 1, current + 1);
		else if (event.key === "ArrowLeft") next = Math.max(0, current - 1);
		else if (event.key === "Home") next = 0;
		else if (event.key === "End") next = count - 1;
		else if (event.key === "Escape") {
			active = null;
			return;
		} else return;
		event.preventDefault();
		active = next;
	}

	const activeLabel = $derived(active === null ? "" : (labels[active] ?? ""));
	const tooltipLeft = $derived(active === null ? 0 : Math.min(Math.max(xAt(active), 88), chartWidth - 88));
	// Screen readers get the same exact values as the tooltip, announced politely.
	const announcement = $derived.by(() => {
		if (active === null) return chartLabel;
		const index = active;
		const values = series.map((s) => `${s.label} ${formatValue(s.values[index] ?? 0)}`).join(", ");
		return `${activeLabel}: ${values}`;
	});
</script>

<div class="w-full" bind:clientWidth={containerWidth}>
	<div
		class="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground"
		data-testid="line-chart-legend"
	>
		{#each series as s (s.key)}
			<span class="flex items-center gap-1.5">
				<span class="h-0.5 w-4 rounded-full" style="background: {legendBackground(s)}"></span>
				{s.label}
			</span>
		{/each}
		<span class="ml-auto hidden sm:inline">{$t("chart.hint")}</span>
	</div>

	{#if count === 0 || series.length === 0}
		<div class="flex h-40 items-center justify-center border border-dashed text-sm text-muted-foreground">
			{$t("chart.empty")}
		</div>
	{:else}
		<div class="relative">
			<!-- The chart is itself the control: arrows/Home/End step through months
			and the tooltip values are announced politely. -->
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
			<svg
				width={chartWidth}
				height={chartHeight}
				viewBox="0 0 {chartWidth} {chartHeight}"
				class="block w-full touch-pan-y overflow-visible"
				role="group"
				aria-label={chartLabel}
				data-testid="line-chart"
				tabindex="0"
				onpointermove={handlePointer}
				onpointerdown={handlePointer}
				onpointerleave={() => (active = null)}
				onkeydown={handleKeydown}
			>
				<!-- horizontal grid + y labels -->
				{#each scale.ticks as tick (tick)}
					<line
						x1={PAD.left}
						x2={chartWidth - PAD.right}
						y1={yAt(tick)}
						y2={yAt(tick)}
						class={tick === 0 ? "stroke-foreground/30" : "stroke-border"}
						stroke-width={tick === 0 ? 1.25 : 1}
						stroke-dasharray={tick === 0 ? undefined : "3 4"}
					/>
					<text
						x={PAD.left - 8}
						y={yAt(tick)}
						text-anchor="end"
						dominant-baseline="middle"
						class="fill-muted-foreground"
						font-size={labelSize}
					>
						{formatAxis(tick)}
					</text>
				{/each}

				<!-- areas first so the lines stay on top: a sign-coloured series fills the
				     space between its line and the zero baseline in the same green / red -->
				{#each series as s (s.key)}
					{#if s.emphasize && s.signColors}
						{#each signAreas(s) as area, i (i)}
							<path d={area.d} data-testid="chart-area" style="fill: {area.color}" opacity="0.08" />
						{/each}
					{:else if s.emphasize}
						<path d={areaFor(s.values)} data-testid="chart-area" style="fill: {s.color}" opacity="0.08" />
					{/if}
				{/each}

				<!-- lines, draw-in animation disabled under prefers-reduced-motion -->
				{#each series as s (s.key)}
					{#if s.signColors}
						{#each signSegments(s) as segment, i (i)}
							<path
								class="chart-line"
								data-testid="chart-line"
								pathLength="1"
								d={segment.d}
								fill="none"
								style="stroke: {segment.color}"
								stroke-width={s.emphasize ? 2.5 : 1.75}
								stroke-linecap="round"
								stroke-linejoin="round"
							/>
						{/each}
					{:else}
						<path
							class="chart-line"
							data-testid="chart-line"
							class:dashed={s.dashed}
							pathLength="1"
							d={pathFor(s.values)}
							fill="none"
							style="stroke: {s.color}"
							stroke-width={s.emphasize ? 2.5 : 1.75}
							stroke-linecap="round"
							stroke-linejoin="round"
						/>
					{/if}
				{/each}

				<!-- a one-day window has no line to draw, so show its single point -->
				{#if count === 1}
					{#each series as s (s.key)}
						<circle
							cx={xAt(0)}
							cy={yAt(s.values[0] ?? 0)}
							r="4"
							style="fill: {colorAt(s, s.values[0] ?? 0)}"
							class="stroke-background"
							stroke-width="1.5"
						/>
					{/each}
				{/if}

				<!-- day labels: one per tick from the layout, horizontal while the
				     window is short and diagonal once the labels would crowd -->
				{#each labels as label, i (label + i)}
					{#if ticksX.has(i)}
						<text
							x={xLabelAt(i)}
							y={xLabelBaseline}
							text-anchor={axis.rotated ? "end" : "middle"}
							transform={axis.rotated ? `rotate(-45 ${xAt(i)} ${xLabelBaseline})` : undefined}
							class="fill-muted-foreground"
							font-size={labelSize}
						>
							{label}
						</text>
					{/if}
				{/each}

				<!-- active month: guide line + point markers -->
				{#if active !== null}
					<line
						x1={xAt(active)}
						x2={xAt(active)}
						y1={PAD.top}
						y2={PAD.top + plotHeight}
						class="stroke-foreground/25"
						stroke-width="1"
					/>
					{#each series as s (s.key)}
						<circle
							cx={xAt(active)}
							cy={yAt(s.values[active] ?? 0)}
							r="4"
							style="fill: {colorAt(s, s.values[active] ?? 0)}"
							class="stroke-background"
							stroke-width="1.5"
						/>
					{/each}
				{/if}
			</svg>

			{#if active !== null}
				<div
					class="pointer-events-none absolute top-0 z-10 min-w-40 border bg-popover px-3 py-2 text-xs shadow-md"
					data-testid="line-chart-tooltip"
					style="left: {tooltipLeft}px; transform: translateX(-50%)"
					aria-hidden="true"
				>
					<p class="mb-1 font-medium">{activeLabel}</p>
					{#each series as s (s.key)}
						<p class="flex items-center justify-between gap-4">
							<span class="flex items-center gap-1.5 text-muted-foreground">
								<span class="h-1.5 w-1.5 rounded-full" style="background: {legendBackground(s)}"></span>
								{s.label}
							</span>
							<span class="tabular-nums">{formatValue(s.values[active] ?? 0)}</span>
						</p>
					{/each}
				</div>
			{/if}
		</div>

		<p class="sr-only" aria-live="polite">
			{announcement}
		</p>
	{/if}
</div>

<style>
	.chart-line {
		stroke-dasharray: 1;
		stroke-dashoffset: 1;
		animation: chart-draw 700ms ease-out forwards;
	}

	@keyframes chart-draw {
		to {
			stroke-dashoffset: 0;
		}
	}

	/* A dashed series must keep its dash pattern, so only plain lines animate. */
	.chart-line.dashed {
		animation: none;
		stroke-dasharray: 5 4;
		stroke-dashoffset: 0;
	}

	@media (prefers-reduced-motion: reduce) {
		.chart-line {
			animation: none;
			stroke-dasharray: none;
			stroke-dashoffset: 0;
		}

		.chart-line.dashed {
			stroke-dasharray: 5 4;
		}
	}
</style>

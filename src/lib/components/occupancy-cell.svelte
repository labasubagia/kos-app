<script lang="ts">
	// Occupancy as a percentage with a small bar, plus the raw room counts.
	// Shared by the Locations and Buildings lists so both read the same way.
	let { occupied = 0, total = 0 }: { occupied?: number; total?: number } = $props();

	const pct = $derived(total === 0 ? 0 : Math.round((occupied / total) * 100));
</script>

<div class="flex items-center gap-2" data-testid="occupancy-cell" data-pct={pct}>
	<span class="w-9 shrink-0 text-right text-sm font-medium tabular-nums">{pct}%</span>
	<div class="hidden h-1.5 w-16 overflow-hidden rounded-full bg-muted sm:block" aria-hidden="true">
		<div class="h-full rounded-full bg-primary" style="width: {pct}%"></div>
	</div>
	<span class="hidden whitespace-nowrap text-xs text-muted-foreground tabular-nums lg:inline">{occupied}/{total}</span>
</div>

<script lang="ts">
	// Occupancy timeline (issue #246): rows are the location → building → room
	// hierarchy, columns are the months of the window, and each contract renders
	// as a positioned bar. Pure positioning math lives in `$lib/logic/timeline`;
	// this component only lays it out.
	import { dateLabel, monthLabel, todayPct, type TimelineRow, type TimelineWindow } from "$lib/logic/timeline";
	import { formatIDR } from "$lib/logic/bills";

	let {
		rows,
		range,
		today,
	}: {
		rows: TimelineRow[];
		/** The visible month window the bars are positioned against. */
		range: TimelineWindow;
		/** The business day (Asia/Jakarta) the current-date line is drawn at. */
		today: string;
	} = $props();

	// Fixed column widths keep bars comparable across window sizes: the name
	// column is constant and every month gets the same track, so the whole grid
	// scrolls horizontally on narrow screens with the names pinned left.
	const NAME_PX = 208;
	const MONTH_PX = 132;

	type RenderItem =
		| { kind: "location"; label: string; key: string }
		| { kind: "building"; label: string; key: string }
		| { kind: "room"; row: TimelineRow; key: string };

	// Flatten rows into render items, emitting a location header and a building
	// header whenever the group changes while walking the sorted rows.
	const items = $derived.by(() => {
		const out: RenderItem[] = [];
		let location = "";
		let building = "";
		for (const row of rows) {
			if (row.location_name !== location) {
				location = row.location_name;
				building = "";
				out.push({ kind: "location", label: location, key: `loc:${location}` });
			}
			if (row.building_name !== building) {
				building = row.building_name;
				out.push({ kind: "building", label: building, key: `bld:${location}/${building}` });
			}
			out.push({ kind: "room", row, key: row.room_id });
		}
		return out;
	});

	const todayPosition = $derived(todayPct(range, today));

	const barClass = {
		active: "bg-emerald-600/85 text-white border-emerald-700/40",
		ended: "bg-muted-foreground/25 text-muted-foreground border-muted-foreground/30",
		upcoming: "bg-background text-foreground border-primary/50 border-dashed",
	} as const;

	function barTitle(bar: TimelineRow["bars"][number]): string {
		const period = bar.start === bar.end ? dateLabel(bar.start) : `${dateLabel(bar.start)} – ${dateLabel(bar.end)}`;
		return `${bar.renter_name} · ${period} · ${formatIDR(bar.monthly_rent)}/month`;
	}
</script>

{#if rows.length === 0}
	<div class="p-10 text-center text-sm text-muted-foreground">
		No rooms yet. Add a location, building and room first.
	</div>
{:else}
	<div class="overflow-x-auto rounded-lg border bg-card">
		<div class="min-w-fit" style={`width:${NAME_PX + range.months.length * MONTH_PX}px`}>
			<!-- Month header -->
			<div class="flex border-b bg-muted/40 text-xs font-medium text-muted-foreground">
				<div class="sticky left-0 z-20 shrink-0 bg-muted px-3 py-2" style={`width:${NAME_PX}px`}>Room</div>
				{#each range.months as month (month)}
					<div class="shrink-0 border-l px-2 py-2 text-center" style={`width:${MONTH_PX}px`}>
						{monthLabel(month)}
					</div>
				{/each}
			</div>

			<div class="relative">
				<!-- Current-date line, drawn across every row lane -->
				{#if todayPosition !== null}
					<div
						class="pointer-events-none absolute bottom-0 top-0 z-10 w-px bg-red-500/70"
						style={`left:${NAME_PX + (todayPosition / 100) * range.months.length * MONTH_PX}px`}
						aria-hidden="true"
						data-testid="today-marker"
					>
						<span
							class="absolute left-1 top-0 rounded-b bg-red-500/70 px-1 text-[10px] font-medium leading-4 text-white"
							>Today</span
						>
					</div>
				{/if}

				{#each items as item (item.key)}
					{#if item.kind === "location"}
						<div class="flex border-b bg-muted/20">
							<div
								class="sticky left-0 z-20 px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground"
							>
								{item.label}
							</div>
						</div>
					{:else if item.kind === "building"}
						<div class="flex border-b bg-muted/10">
							<div class="sticky left-0 z-20 py-1.5 pl-6 pr-3 text-xs font-medium text-muted-foreground">
								{item.label}
							</div>
						</div>
					{:else}
						<div class="flex border-b hover:bg-muted/30 last:border-b-0">
							<div
								class="sticky left-0 z-20 shrink-0 truncate border-r bg-card px-3 py-2 text-sm"
								style={`width:${NAME_PX}px`}
								title={item.row.room_name}
							>
								{item.row.room_name}
							</div>
							<div class="relative h-9 flex-1" role="img" aria-label={`${item.row.room_name} occupancy`}>
								{#each item.row.bars as bar (bar.contract_id)}
									<div
										class="absolute top-1.5 bottom-1.5 flex items-center overflow-hidden rounded border px-1.5 whitespace-nowrap text-xs {barClass[
											bar.state
										]}"
										style={`left:${bar.left_pct}%;width:${bar.width_pct}%;min-width:2px`}
										title={barTitle(bar)}
									>
										{#if bar.state === "ended"}
											<!-- Checkout marker: a darker tick at the bar's right edge,
										     which for an ended bar is the checkout date. -->
											<span
												class="absolute inset-y-0 right-0 w-1 rounded-r-[inherit] bg-current opacity-50"
												aria-hidden="true"
											></span>
										{/if}
										{bar.renter_name}
									</div>
								{/each}
							</div>
						</div>
					{/if}
				{/each}
			</div>
		</div>
	</div>

	<p class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
		<span class="inline-flex items-center gap-1.5">
			<span class="inline-block size-2.5 rounded-sm bg-emerald-600/85"></span> Active
		</span>
		<span class="inline-flex items-center gap-1.5">
			<span class="inline-block size-2.5 rounded-sm bg-muted-foreground/25"></span> Checked out
		</span>
		<span class="inline-flex items-center gap-1.5">
			<span class="inline-block size-2.5 rounded-sm border border-dashed border-primary/50"></span> Upcoming
		</span>
		<span class="inline-flex items-center gap-1.5">
			<span class="inline-block h-3 w-px bg-red-500/70"></span> Today
		</span>
	</p>
{/if}

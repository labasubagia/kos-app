<script lang="ts">
	// Occupancy timeline page (issue #246): a read-only Gantt view of who
	// occupies which room over a rolling month window. The room/contract data is
	// loaded once; moving the window only recomputes bar positions client-side.
	import { onMount } from "svelte";
	import { ChevronLeft, ChevronRight } from "@lucide/svelte";
	import { listTimelineRooms } from "$lib/db";
	import { monthWindow, shiftMonth, timelineRows, type TimelineRoom } from "$lib/logic/timeline";
	import { businessToday } from "$lib/stores/auth.svelte";
	import { Button } from "$lib/components/ui/button";
	import { Skeleton } from "$lib/components/ui/skeleton";
	import OccupancyTimeline from "$lib/components/app/occupancy-timeline.svelte";

	const MONTHS_BACK = 3;
	const MONTHS_FORWARD = 3;

	let rooms: TimelineRoom[] = $state([]);
	let loading = $state(true);
	let error = $state("");
	// The window is anchored on the middle month, so the initial view centers
	// the current month between three past and three future ones.
	let anchor = $state(($businessToday ?? "").slice(0, 7));

	const range = $derived(monthWindow(anchor, MONTHS_BACK, MONTHS_FORWARD));
	const rows = $derived($businessToday ? timelineRows(rooms, range, $businessToday) : []);

	async function load(): Promise<void> {
		loading = true;
		error = "";
		try {
			rooms = await listTimelineRooms();
		} catch {
			error = "Could not load the timeline. Check your connection and try again.";
		} finally {
			loading = false;
		}
	}

	onMount(() => {
		void load();
	});
</script>

<svelte:head><title>Timeline</title></svelte:head>

<div class="space-y-6">
	<div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
		<div>
			<h1 class="text-3xl font-bold tracking-tight">Timeline</h1>
			<p class="text-sm text-muted-foreground">Who occupies which room, month by month</p>
		</div>
		<div class="flex items-center gap-2">
			<Button variant="outline" size="sm" onclick={() => (anchor = shiftMonth(anchor, -1))} aria-label="Previous month">
				<ChevronLeft class="size-4" />
			</Button>
			<Button variant="outline" size="sm" onclick={() => (anchor = ($businessToday ?? "").slice(0, 7))}>Today</Button>
			<Button variant="outline" size="sm" onclick={() => (anchor = shiftMonth(anchor, 1))} aria-label="Next month">
				<ChevronRight class="size-4" />
			</Button>
		</div>
	</div>

	{#if error}
		<div class="rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
			{error}
			<Button variant="outline" size="sm" class="ml-2" onclick={() => void load()}>Retry</Button>
		</div>
	{:else if loading}
		<div class="space-y-2">
			{#each Array(8) as _, i (i)}
				<Skeleton class="h-9 w-full" />
			{/each}
		</div>
	{:else}
		<OccupancyTimeline {rows} {range} today={$businessToday ?? ""} />
	{/if}
</div>

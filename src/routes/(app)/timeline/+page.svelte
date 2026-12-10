<script lang="ts">
	// Occupancy timeline (issue #246): who occupies which room, month by month.
	// Rooms and contracts load once; moving the window or changing its span only
	// recomputes bar positions client-side. Bills load once too — the hover card
	// shows arrears and the running month's bill, which do not move with the
	// window.
	import { onMount } from "svelte";
	import { t } from "svelte-i18n";
	import { ChevronLeft, ChevronRight } from "@lucide/svelte";
	import { listTimelineBills, listTimelineRooms } from "$lib/db";
	import { monthWindow, shiftMonth, timelineRows, type TimelineBill, type TimelineRoom } from "$lib/logic/timeline";
	import { businessToday } from "$lib/stores/auth.svelte";
	import { Button } from "$lib/components/ui/button";
	import { Skeleton } from "$lib/components/ui/skeleton";
	import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "$lib/components/ui/select";
	import OccupancyTimeline from "$lib/components/app/occupancy-timeline.svelte";

	// Window spans the chart offers, in months. The last month is the one after the
	// anchor, so a stay that continues into next month is drawn whole (#419); a bar
	// that still runs past that month carries a marker at the cut edge.
	const SPAN_OPTIONS = [3, 6, 12] as const;

	let rooms: TimelineRoom[] = $state([]);
	let bills: TimelineBill[] = $state([]);
	let loading = $state(true);
	let error = $state("");
	let spanPicker = $state("3");
	// The window is pinned to the business month: prev/next shift it, Today and the
	// span control bring it back.
	let anchor = $state(($businessToday ?? "").slice(0, 7));

	const spanMonths = $derived(Number(spanPicker));
	// The anchor month is the second-to-last of the window, so the window shows one
	// month ahead of the running one (#419).
	const range = $derived(monthWindow(anchor, spanMonths - 2, 1));
	const rows = $derived($businessToday ? timelineRows(rooms, range, $businessToday) : []);
	const currentPeriod = $derived(($businessToday ?? "").slice(0, 7));

	async function load(): Promise<void> {
		loading = true;
		error = "";
		try {
			const [roomList, billList] = await Promise.all([listTimelineRooms(), listTimelineBills()]);
			rooms = roomList;
			bills = billList;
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

<svelte:head><title>{$t("timeline.title")}</title></svelte:head>

<div class="space-y-6">
	<div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
		<div>
			<h1 class="text-3xl font-bold tracking-tight">{$t("timeline.title")}</h1>
			<p class="text-sm text-muted-foreground">{$t("timeline.subtitle")}</p>
		</div>
		<div class="flex items-center gap-2">
			<Select type="single" bind:value={spanPicker}>
				<SelectTrigger class="w-32" size="sm" aria-label={$t("timeline.range")}>
					<SelectValue>{$t("timeline.months", { values: { count: spanPicker } })}</SelectValue>
				</SelectTrigger>
				<SelectContent>
					{#each SPAN_OPTIONS as option (option)}
						<SelectItem value={String(option)} label={$t("timeline.months", { values: { count: option } })}
							>{$t("timeline.months", { values: { count: option } })}</SelectItem
						>
					{/each}
				</SelectContent>
			</Select>
			<Button
				variant="outline"
				size="sm"
				onclick={() => (anchor = shiftMonth(anchor, -1))}
				aria-label={$t("timeline.previousMonth")}
			>
				<ChevronLeft class="size-4" />
			</Button>
			<Button variant="outline" size="sm" onclick={() => (anchor = ($businessToday ?? "").slice(0, 7))}
				>{$t("timeline.today")}</Button
			>
			<Button
				variant="outline"
				size="sm"
				onclick={() => (anchor = shiftMonth(anchor, 1))}
				aria-label={$t("timeline.nextMonth")}
			>
				<ChevronRight class="size-4" />
			</Button>
		</div>
	</div>

	{#if error}
		<div class="rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
			{error}
			<Button variant="outline" size="sm" class="ml-2" onclick={() => void load()}
				>{$t("app.businessDate.retry")}</Button
			>
		</div>
	{:else if loading}
		<div class="space-y-2">
			{#each Array(8) as _, i (i)}
				<Skeleton class="h-9 w-full" />
			{/each}
		</div>
	{:else}
		<OccupancyTimeline {rows} {range} today={$businessToday ?? ""} {bills} {currentPeriod} />
	{/if}
</div>

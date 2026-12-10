<script lang="ts">
	import { CalendarDate, getLocalTimeZone, type DateValue } from "@internationalized/date";
	import * as Popover from "$lib/components/ui/popover";
	import { RangeCalendar } from "$lib/components/ui/range-calendar";
	import { businessToday } from "$lib/stores/auth.svelte";
	import { locale, t } from "svelte-i18n";
	import { calendarTag, intlTag } from "$lib/i18n";
	import CalendarDaysIcon from "@lucide/svelte/icons/calendar-days";
	import XIcon from "@lucide/svelte/icons/x";
	import { Button } from "$lib/components/ui/button";

	// Two-ended date range in one calendar: the first click starts the range, the
	// second ends it. `from`/`to` are YYYY-MM-DD strings and only change once the
	// range completes, or when the clear button or the calendar empties a
	// published one, so a filter never fires on a half-finished selection.
	let {
		from = $bindable(""),
		to = $bindable(""),
		open = $bindable(false),
		class: klass = "",
		id = undefined,
	}: {
		from?: string;
		to?: string;
		/** Lets the page open the calendar from another control (the range menu). */
		open?: boolean;
		class?: string;
		id?: string;
	} = $props();

	function isoToCal(iso: string): CalendarDate | undefined {
		if (!iso) return undefined;
		const [y, m, d] = iso.split("-").map(Number);
		return new CalendarDate(y, m, d);
	}

	const ym = (n: number) => String(n).padStart(2, "0");
	const calToIso = (d: DateValue) => `${d.year}-${ym(d.month)}-${ym(d.day)}`;

	// The calendar's own selection, so a started range is visible before it ends.
	let picked = $state<{ start: DateValue | undefined; end: DateValue | undefined }>({
		start: undefined,
		end: undefined,
	});
	let synced = "";

	// A preset (or the initial window) moves the calendar with it.
	$effect(() => {
		const key = `${from}|${to}`;
		if (synced === key) return;
		synced = key;
		picked = { start: isoToCal(from), end: isoToCal(to) };
	});

	// Publish a complete pick, and publish its clear. The effect reads only the
	// calendar's pick, never the published props: an outside clear of `from`/`to`
	// cannot restore the old range from a stale pick (#424). A half-finished pick
	// holds the published range, so a filter never fires on it.
	let lastPublished = false;
	$effect(() => {
		if (picked.start && picked.end) {
			from = calToIso(picked.start);
			to = calToIso(picked.end);
			lastPublished = true;
		} else if (!picked.start && !picked.end && lastPublished) {
			from = "";
			to = "";
			lastPublished = false;
		}
	});

	function clearPick(): void {
		picked = { start: undefined, end: undefined };
	}

	const fmt = $derived(new Intl.DateTimeFormat(intlTag($locale), { day: "2-digit", month: "short", year: "numeric" }));
	// An empty range opens on the business month, not the browser's (#224).
	const businessDate = $derived(isoToCal($businessToday ?? ""));
	const label = $derived.by(() => {
		const start = isoToCal(from);
		const end = isoToCal(to);
		if (!start || !end) return $t("picker.pickRange");
		return `${fmt.format(start.toDate(getLocalTimeZone()))} – ${fmt.format(end.toDate(getLocalTimeZone()))}`;
	});
</script>

<Popover.Root bind:open>
	<Popover.Trigger
		data-slot="date-range-trigger"
		data-testid="date-range-trigger"
		class="inline-flex h-8 shrink-0 items-center justify-start gap-2 rounded-none border border-input bg-background px-3 text-sm transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none data-[state=open]:bg-accent {klass}"
	>
		<CalendarDaysIcon class="size-4 opacity-50" />
		<span class="whitespace-nowrap">{label}</span>
	</Popover.Trigger>
	<Popover.Content align="end" class="w-auto max-w-[calc(100vw-2rem)] overflow-x-auto p-0">
		{#if from || to}
			<div class="flex items-center justify-end border-b px-2 py-1.5">
				<Button
					variant="ghost"
					size="sm"
					class="h-7 gap-1.5 px-2 text-muted-foreground"
					onclick={clearPick}
					aria-label={$t("picker.clearRange")}
				>
					<XIcon class="size-3.5" />
					{$t("picker.clearRange")}
				</Button>
			</div>
		{/if}
		<RangeCalendar
			data-slot="range-calendar"
			bind:value={picked}
			numberOfMonths={2}
			class="[--cell-size:--spacing(8)]"
			captionLayout="dropdown"
			placeholder={isoToCal(from) ?? businessDate}
			locale={calendarTag($locale)}
		/>
	</Popover.Content>
</Popover.Root>
